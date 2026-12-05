#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used))]

use std::collections::HashMap;
use std::path::PathBuf;

use engine_core::Engine;
use engine_ipc::{start_ipc_server, IpcServerHandle};
use engine_protocol::{
    AgentPreset, AgentStatus, EngineEvent, FanOutResult, FileDiff, FileDocument, FileTreeEntry,
    GitWorktreeDetails, ProjectInfo, ResourceHudSnapshot, ShellOption, TerminalSessionInfo,
    WorktreeInfo, PROTOCOL_VERSION,
};
use engine_store::{app_config_dir, load_or_create_config, AppConfig};
use mimalloc::MiMalloc;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use tauri::async_runtime::JoinHandle;
use tauri::ipc::{Channel, InvokeBody, Request, Response};
use tauri::{Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_notification::NotificationExt;
use tracing::{error, info, warn};

#[global_allocator]
static GLOBAL: MiMalloc = MiMalloc;

const REPLAY_CHUNK_BYTES: usize = 256 * 1024;

struct AppState {
    engine: Engine,
    attach_tasks: Mutex<HashMap<String, JoinHandle<()>>>,
    ipc_server: Mutex<Option<IpcServerHandle>>,
}

#[derive(Debug, Serialize)]
struct BootstrapPayload {
    app_name: &'static str,
    protocol_version: u32,
    theme: String,
    notifications_muted: bool,
    config: AppConfig,
    config_path: Option<String>,
    hud: ResourceHudSnapshot,
    shells: Vec<ShellOption>,
    presets: Vec<AgentPreset>,
    projects: Vec<ProjectInfo>,
    worktrees: Vec<WorktreeInfo>,
    sessions: Vec<TerminalSessionInfo>,
    layouts: HashMap<String, String>,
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
    let presets = state.engine.presets();
    let projects = state.engine.list_projects().unwrap_or_default();
    let worktrees = state.engine.list_worktrees(None).unwrap_or_default();
    let sessions = state.engine.list_terminals(None);
    let layouts = state.engine.list_layouts().unwrap_or_default();
    info!(
        shell_count = shells.len(),
        preset_count = presets.len(),
        project_count = projects.len(),
        worktree_count = worktrees.len(),
        session_count = sessions.len(),
        "bootstrap requested"
    );
    let config_path = state.engine.config_path();
    BootstrapPayload {
        app_name: "Keel",
        protocol_version: PROTOCOL_VERSION,
        theme: theme.to_string(),
        notifications_muted: cfg.notifications_muted,
        config: cfg,
        config_path,
        hud: state.engine.hud_snapshot(),
        shells,
        presets,
        projects,
        worktrees,
        sessions,
        layouts,
    }
}

#[tauri::command]
fn get_hud_snapshot(state: State<'_, AppState>) -> ResourceHudSnapshot {
    state.engine.hud_snapshot()
}

#[tauri::command]
async fn pick_project_folder(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<Option<String>, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title("Select Git Repository")
        .set_parent(&window)
        .pick_folder(move |folder| {
            let path_str = folder
                .and_then(|fp| fp.into_path().ok())
                .map(|p| p.to_string_lossy().into_owned());
            let _ = tx.send(path_str);
        });
    rx.await.map_err(|_| "folder picker closed".to_string())
}

#[tauri::command]
fn add_project(state: State<'_, AppState>, path: String) -> Result<ProjectInfo, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("repository path cannot be empty".into());
    }
    state
        .engine
        .add_project(PathBuf::from(trimmed))
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn list_projects(state: State<'_, AppState>) -> Result<Vec<ProjectInfo>, String> {
    state.engine.list_projects().map_err(|e| e.to_string())
}

#[tauri::command]
fn touch_project(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<Vec<ProjectInfo>, String> {
    state
        .engine
        .touch_project(&project_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn remove_project(state: State<'_, AppState>, project_id: String) -> Result<(), String> {
    state
        .engine
        .remove_project(&project_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn list_worktrees(
    state: State<'_, AppState>,
    project_id: Option<String>,
) -> Result<Vec<WorktreeInfo>, String> {
    state
        .engine
        .list_worktrees(project_id.as_deref())
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn list_project_branches(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<Vec<String>, String> {
    state
        .engine
        .list_project_branches(&project_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn create_worktree(
    state: State<'_, AppState>,
    project_id: String,
    branch: String,
    base_ref: Option<String>,
    label: Option<String>,
) -> Result<WorktreeInfo, String> {
    state
        .engine
        .create_worktree(&project_id, &branch, base_ref, label)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn rename_worktree(
    state: State<'_, AppState>,
    worktree_id: String,
    label: String,
) -> Result<WorktreeInfo, String> {
    state
        .engine
        .rename_worktree(&worktree_id, &label)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn refresh_worktree(
    state: State<'_, AppState>,
    worktree_id: String,
) -> Result<WorktreeInfo, String> {
    state
        .engine
        .refresh_worktree_status(&worktree_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn delete_worktree(
    state: State<'_, AppState>,
    worktree_id: String,
    force: bool,
) -> Result<(), String> {
    if let Err(err) = state.engine.delete_worktree(&worktree_id, force) {
        if let Some(count) = err.dirty_worktree_changes() {
            return Err(format!("DIRTY_WORKTREE:{count}:{err}"));
        }
        return Err(err.to_string());
    }
    Ok(())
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
            info!(session_id = %info.id, shell = %info.shell, worktree_id = %info.worktree_id, "created terminal session");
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

#[tauri::command]
fn save_worktree_layout(
    state: State<'_, AppState>,
    worktree_id: String,
    layout_json: String,
) -> Result<(), String> {
    state
        .engine
        .save_layout(&worktree_id, &layout_json)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn list_agent_presets(state: State<'_, AppState>) -> Vec<AgentPreset> {
    state.engine.presets()
}

#[tauri::command]
async fn launch_agent(
    state: State<'_, AppState>,
    worktree_id: String,
    preset_id: String,
    prompt: Option<String>,
    cols: u16,
    rows: u16,
) -> Result<TerminalSessionInfo, String> {
    let engine = state.engine.clone();
    tauri::async_runtime::spawn_blocking(move || {
        engine
            .launch_agent(&worktree_id, &preset_id, prompt, cols, rows)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("launch task failed: {e}"))?
}

#[tauri::command]
async fn fan_out_agents(
    state: State<'_, AppState>,
    project_id: String,
    preset_ids: Vec<String>,
    prompt: String,
    base_ref: Option<String>,
    cols: u16,
    rows: u16,
) -> Result<FanOutResult, String> {
    let engine = state.engine.clone();
    tauri::async_runtime::spawn_blocking(move || {
        engine
            .fan_out_agents(&project_id, preset_ids, prompt, base_ref, cols, rows)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("fan-out task failed: {e}"))?
}

#[derive(Debug, Serialize)]
struct GitCommitResult {
    summary: String,
    details: GitWorktreeDetails,
}

async fn run_engine_blocking<T, F>(
    engine: Engine,
    task_name: &'static str,
    op: F,
) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce(Engine) -> Result<T, engine_core::EngineError> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(move || op(engine).map_err(|e| e.to_string()))
        .await
        .map_err(|e| format!("{task_name} failed: {e}"))?
}

#[tauri::command]
fn set_notifications_muted(state: State<'_, AppState>, muted: bool) -> Result<bool, String> {
    state
        .engine
        .set_notifications_muted(muted)
        .map(|cfg| cfg.notifications_muted)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn watch_worktree(state: State<'_, AppState>, worktree_id: Option<String>) -> Result<(), String> {
    state
        .engine
        .watch_worktree(worktree_id.as_deref())
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn git_details(
    state: State<'_, AppState>,
    worktree_id: String,
) -> Result<GitWorktreeDetails, String> {
    run_engine_blocking(state.engine.clone(), "git_details", move |eng| {
        eng.git_details(&worktree_id)
    })
    .await
}

#[tauri::command]
async fn git_file_diff(
    state: State<'_, AppState>,
    worktree_id: String,
    rel_path: String,
    staged: bool,
    untracked: bool,
) -> Result<FileDiff, String> {
    run_engine_blocking(state.engine.clone(), "git_file_diff", move |eng| {
        eng.git_file_diff(&worktree_id, &rel_path, staged, untracked)
    })
    .await
}

#[tauri::command]
async fn git_stage_file(
    state: State<'_, AppState>,
    worktree_id: String,
    rel_path: String,
) -> Result<GitWorktreeDetails, String> {
    run_engine_blocking(state.engine.clone(), "git_stage_file", move |eng| {
        eng.git_stage_file(&worktree_id, &rel_path)
    })
    .await
}

#[tauri::command]
async fn git_unstage_file(
    state: State<'_, AppState>,
    worktree_id: String,
    rel_path: String,
) -> Result<GitWorktreeDetails, String> {
    run_engine_blocking(state.engine.clone(), "git_unstage_file", move |eng| {
        eng.git_unstage_file(&worktree_id, &rel_path)
    })
    .await
}

#[tauri::command]
async fn git_discard_file(
    state: State<'_, AppState>,
    worktree_id: String,
    rel_path: String,
    untracked: bool,
) -> Result<GitWorktreeDetails, String> {
    run_engine_blocking(state.engine.clone(), "git_discard_file", move |eng| {
        eng.git_discard_file(&worktree_id, &rel_path, untracked)
    })
    .await
}

#[tauri::command]
async fn git_stage_hunk(
    state: State<'_, AppState>,
    worktree_id: String,
    patch: String,
) -> Result<GitWorktreeDetails, String> {
    run_engine_blocking(state.engine.clone(), "git_stage_hunk", move |eng| {
        eng.git_stage_hunk(&worktree_id, &patch)
    })
    .await
}

#[tauri::command]
async fn git_unstage_hunk(
    state: State<'_, AppState>,
    worktree_id: String,
    patch: String,
) -> Result<GitWorktreeDetails, String> {
    run_engine_blocking(state.engine.clone(), "git_unstage_hunk", move |eng| {
        eng.git_unstage_hunk(&worktree_id, &patch)
    })
    .await
}

#[tauri::command]
async fn git_discard_hunk(
    state: State<'_, AppState>,
    worktree_id: String,
    patch: String,
) -> Result<GitWorktreeDetails, String> {
    run_engine_blocking(state.engine.clone(), "git_discard_hunk", move |eng| {
        eng.git_discard_hunk(&worktree_id, &patch)
    })
    .await
}

#[tauri::command]
async fn git_commit(
    state: State<'_, AppState>,
    worktree_id: String,
    message: String,
) -> Result<GitCommitResult, String> {
    let (summary, details) = run_engine_blocking(state.engine.clone(), "git_commit", move |eng| {
        eng.git_commit(&worktree_id, &message)
    })
    .await?;
    Ok(GitCommitResult { summary, details })
}

#[tauri::command]
async fn list_worktree_dir(
    state: State<'_, AppState>,
    worktree_id: String,
    rel_dir: String,
) -> Result<Vec<FileTreeEntry>, String> {
    run_engine_blocking(state.engine.clone(), "list_worktree_dir", move |eng| {
        eng.list_dir(&worktree_id, &rel_dir)
    })
    .await
}

#[tauri::command]
async fn read_worktree_file(
    state: State<'_, AppState>,
    worktree_id: String,
    rel_path: String,
) -> Result<FileDocument, String> {
    run_engine_blocking(state.engine.clone(), "read_worktree_file", move |eng| {
        eng.read_file(&worktree_id, &rel_path)
    })
    .await
}

#[tauri::command]
async fn write_worktree_file(
    state: State<'_, AppState>,
    worktree_id: String,
    rel_path: String,
    content: String,
) -> Result<FileDocument, String> {
    run_engine_blocking(state.engine.clone(), "write_worktree_file", move |eng| {
        eng.write_file(&worktree_id, &rel_path, &content)
    })
    .await
}

#[tauri::command]
async fn list_worktree_files(
    state: State<'_, AppState>,
    worktree_id: String,
    limit: Option<usize>,
) -> Result<Vec<FileTreeEntry>, String> {
    let cap = limit.unwrap_or(2500);
    run_engine_blocking(state.engine.clone(), "list_worktree_files", move |eng| {
        eng.list_worktree_files(&worktree_id, cap)
    })
    .await
}

#[tauri::command]
fn get_config(state: State<'_, AppState>) -> AppConfig {
    state.engine.config()
}

#[tauri::command]
fn update_config(state: State<'_, AppState>, config: AppConfig) -> Result<AppConfig, String> {
    state
        .engine
        .update_config(config)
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
                    match &event {
                        EngineEvent::SessionClosed { session_id, .. } => {
                            if let Some(state) = app_handle.try_state::<AppState>() {
                                if let Some(task) = state.attach_tasks.lock().remove(session_id) {
                                    task.abort();
                                }
                            }
                        }
                        EngineEvent::AgentNotification {
                            status,
                            title,
                            body,
                            ..
                        } => {
                            let prefix = match status {
                                AgentStatus::NeedsInput => "Needs Input",
                                AgentStatus::Done => "Agent Finished",
                                _ => "Keel",
                            };
                            let notif_title = if title.trim().is_empty() {
                                format!("Keel: {prefix}")
                            } else {
                                format!("{prefix} — {title}")
                            };
                            let _ = app_handle
                                .notification()
                                .builder()
                                .title(notif_title)
                                .body(body.clone())
                                .show();
                        }
                        _ => {}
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
    let ipc_engine = engine.clone();
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState {
            engine,
            attach_tasks: Mutex::new(HashMap::new()),
            ipc_server: Mutex::new(None),
        })
        .setup(move |app| {
            let handle = app.handle().clone();
            spawn_event_forwarder(handle.clone(), event_engine);
            tauri::async_runtime::spawn(async move {
                match start_ipc_server(ipc_engine, None) {
                    Ok(server) => {
                        info!(endpoint = %server.endpoint(), "local IPC server listening");
                        if let Some(state) = handle.try_state::<AppState>() {
                            *state.ipc_server.lock() = Some(server);
                        }
                    }
                    Err(err) => {
                        warn!("local IPC server unavailable: {err}");
                    }
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_bootstrap,
            get_hud_snapshot,
            pick_project_folder,
            add_project,
            list_projects,
            touch_project,
            remove_project,
            list_worktrees,
            list_project_branches,
            create_worktree,
            rename_worktree,
            refresh_worktree,
            delete_worktree,
            list_shells,
            list_terminals,
            create_terminal,
            write_terminal,
            resize_terminal,
            attach_terminal,
            detach_terminal,
            close_terminal,
            save_worktree_layout,
            list_agent_presets,
            launch_agent,
            fan_out_agents,
            set_notifications_muted,
            watch_worktree,
            git_details,
            git_file_diff,
            git_stage_file,
            git_unstage_file,
            git_discard_file,
            git_stage_hunk,
            git_unstage_hunk,
            git_discard_hunk,
            git_commit,
            list_worktree_dir,
            read_worktree_file,
            write_worktree_file,
            list_worktree_files,
            get_config,
            update_config,
        ]);

    if let Err(err) = builder.run(tauri::generate_context!()) {
        eprintln!("keel runtime error: {err}");
        std::process::exit(1);
    }
}
