#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used))]

use std::collections::HashMap;
use std::path::PathBuf;

use engine_core::Engine;
use engine_protocol::{
    EngineEvent, ResourceHudSnapshot, ShellOption, TerminalSessionInfo, PROTOCOL_VERSION,
};
use engine_store::{app_config_dir, load_or_create_config, AppConfig};
use mimalloc::MiMalloc;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use tauri::async_runtime::JoinHandle;
use tauri::ipc::{Channel, InvokeBody, Request, Response};
use tauri::{Emitter, Manager, State};
use tracing::{error, info};

#[global_allocator]
static GLOBAL: MiMalloc = MiMalloc;

const REPLAY_CHUNK_BYTES: usize = 256 * 1024;

struct AppState {
    engine: Engine,
    attach_tasks: Mutex<HashMap<String, JoinHandle<()>>>,
}

#[derive(Debug, Serialize)]
struct BootstrapPayload {
    app_name: &'static str,
    protocol_version: u32,
    theme: String,
    hud: ResourceHudSnapshot,
    shells: Vec<ShellOption>,
    sessions: Vec<TerminalSessionInfo>,
}

#[derive(Debug, Deserialize)]
struct CreateTerminalArgs {
    worktree_id: Option<String>,
    cwd: Option<String>,
    shell_id: Option<String>,
    cols: u16,
    rows: u16,
    title: Option<String>,
}

#[tauri::command]
fn get_bootstrap(state: State<'_, AppState>) -> BootstrapPayload {
    let cfg = state.engine.config();
    let theme = match cfg.theme {
        engine_store::ThemeMode::Dark => "dark",
        engine_store::ThemeMode::Light => "light",
    };
    let shells = state.engine.list_shells();
    let sessions = state.engine.list_terminals(None);
    info!(
        shell_count = shells.len(),
        session_count = sessions.len(),
        "bootstrap requested"
    );
    BootstrapPayload {
        app_name: "Keel",
        protocol_version: PROTOCOL_VERSION,
        theme: theme.to_string(),
        hud: state.engine.hud_snapshot(),
        shells,
        sessions,
    }
}

#[tauri::command]
fn get_hud_snapshot(state: State<'_, AppState>) -> ResourceHudSnapshot {
    state.engine.hud_snapshot()
}

#[tauri::command]
fn list_shells(state: State<'_, AppState>) -> Vec<ShellOption> {
    state.engine.list_shells()
}

#[tauri::command]
fn list_terminals(
    state: State<'_, AppState>,
    worktree_id: Option<String>,
) -> Vec<TerminalSessionInfo> {
    state.engine.list_terminals(worktree_id.as_deref())
}

#[tauri::command]
fn create_terminal(
    state: State<'_, AppState>,
    args: CreateTerminalArgs,
) -> Result<TerminalSessionInfo, String> {
    let cwd = args.cwd.filter(|s| !s.trim().is_empty()).map(PathBuf::from);
    match state.engine.spawn_terminal(
        args.worktree_id,
        cwd,
        args.shell_id,
        args.cols,
        args.rows,
        args.title,
    ) {
        Ok(info) => {
            info!(session_id = %info.id, shell = %info.shell, "created terminal session");
            Ok(info)
        }
        Err(err) => {
            error!("create_terminal failed: {err}");
            Err(err.to_string())
        }
    }
}

#[tauri::command]
fn write_terminal(state: State<'_, AppState>, request: Request<'_>) -> Result<usize, String> {
    let session_id = request
        .headers()
        .get("x-session-id")
        .and_then(|v| v.to_str().ok())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "missing x-session-id header".to_string())?;

    match request.body() {
        InvokeBody::Raw(bytes) => state
            .engine
            .write_terminal(session_id, bytes)
            .map_err(|e| e.to_string()),
        InvokeBody::Json(val) => {
            if let Some(text) = val.as_str() {
                state
                    .engine
                    .write_terminal(session_id, text.as_bytes())
                    .map_err(|e| e.to_string())
            } else {
                Err("write_terminal expects raw byte payload".to_string())
            }
        }
    }
}

#[tauri::command]
fn resize_terminal(
    state: State<'_, AppState>,
    session_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    state
        .engine
        .resize_terminal(&session_id, cols, rows)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn attach_terminal(
    state: State<'_, AppState>,
    session_id: String,
    on_data: Channel<Response>,
) -> Result<u64, String> {
    if let Some(prev) = state.attach_tasks.lock().remove(&session_id) {
        prev.abort();
    }

    let mut attached = state
        .engine
        .attach_terminal(&session_id)
        .map_err(|e| e.to_string())?;

    if !attached.replay.is_empty() {
        for chunk in attached.replay.chunks(REPLAY_CHUNK_BYTES) {
            on_data
                .send(Response::new(chunk.to_vec()))
                .map_err(|e| e.to_string())?;
        }
    }

    let subscriber_id = attached.subscriber_id;
    let engine = state.engine.clone();
    let sid = session_id.clone();
    let task = tauri::async_runtime::spawn(async move {
        while let Some(frame) = attached.receiver.recv().await {
            if on_data.send(Response::new(frame)).is_err() {
                let _ = engine.detach_terminal(&sid, Some(subscriber_id));
                break;
            }
        }
    });

    state.attach_tasks.lock().insert(session_id, task);
    Ok(subscriber_id)
}

#[tauri::command]
fn detach_terminal(
    state: State<'_, AppState>,
    session_id: String,
    subscriber_id: Option<u64>,
) -> Result<(), String> {
    if let Some(prev) = state.attach_tasks.lock().remove(&session_id) {
        prev.abort();
    }
    state
        .engine
        .detach_terminal(&session_id, subscriber_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn close_terminal(state: State<'_, AppState>, session_id: String) -> Result<(), String> {
    if let Some(prev) = state.attach_tasks.lock().remove(&session_id) {
        prev.abort();
    }
    state
        .engine
        .close_terminal(&session_id)
        .map_err(|e| e.to_string())
}

fn load_config_safely() -> AppConfig {
    let Ok(dir) = app_config_dir() else {
        return AppConfig::default();
    };
    load_or_create_config(&dir.join("config.toml")).unwrap_or_default()
}

fn spawn_event_forwarder(app_handle: tauri::AppHandle, engine: Engine) {
    let mut rx = engine.subscribe_events();
    tauri::async_runtime::spawn(async move {
        loop {
            match rx.recv().await {
                Ok(event) => {
                    if let EngineEvent::SessionClosed { ref session_id, .. } = event {
                        if let Some(state) = app_handle.try_state::<AppState>() {
                            if let Some(task) = state.attach_tasks.lock().remove(session_id) {
                                task.abort();
                            }
                        }
                    }
                    let _ = app_handle.emit("keel://engine-event", event);
                }
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
            }
        }
    });
}

fn main() {
    let env_filter = tracing_subscriber::EnvFilter::try_from_env("KEEL_LOG")
        .or_else(|_| tracing_subscriber::EnvFilter::try_from_default_env())
        .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info"));
    let _ = tracing_subscriber::fmt()
        .with_env_filter(env_filter)
        .with_target(false)
        .try_init();

    let config = load_config_safely();
    let engine = match Engine::new(config) {
        Ok(engine) => engine,
        Err(err) => {
            eprintln!("failed to initialize engine: {err}");
            std::process::exit(1);
        }
    };

    let event_engine = engine.clone();
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .manage(AppState {
            engine,
            attach_tasks: Mutex::new(HashMap::new()),
        })
        .setup(move |app| {
            spawn_event_forwarder(app.handle().clone(), event_engine);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_bootstrap,
            get_hud_snapshot,
            list_shells,
            list_terminals,
            create_terminal,
            write_terminal,
            resize_terminal,
            attach_terminal,
            detach_terminal,
            close_terminal,
        ]);

    if let Err(err) = builder.run(tauri::generate_context!()) {
        eprintln!("keel runtime error: {err}");
        std::process::exit(1);
    }
}
