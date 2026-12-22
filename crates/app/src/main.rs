#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used))]

mod branch_menu;
mod chat;
mod chat_context;
mod slash;
mod codex_rpc;
mod native_codex;

use std::collections::HashMap;
use std::path::PathBuf;

use engine_core::{
    accounts::ProviderAccountsSnapshot,
    computer_use::ComputerUseStatus,
    onboarding::OnboardingProgressSnapshot,
    skills::AgentSkillStatus,
    voice::{DictationProcessResult, SpeechModelInfo},
    Engine,
};
use engine_ipc::{start_ipc_server, IpcServerHandle};
use engine_protocol::{
    AgentPreset, AgentStatus, EngineEvent, FanOutResult, FileDiff, FileDocument, FileTreeEntry,
    GitWorktreeDetails, ProjectInfo, QuickOpenSearchResult, ResourceHudSnapshot, ShellOption,
    TerminalSessionInfo, WorktreeInfo, PROTOCOL_VERSION,
};
use engine_store::{app_config_dir, load_or_create_config, AppConfig, ProviderSecretStatus};
use mimalloc::MiMalloc;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use tauri::async_runtime::JoinHandle;
use tauri::ipc::{Channel, InvokeBody, Request, Response};
use tauri::{Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_notification::NotificationExt;
use tracing::{error, info, warn};

#[tauri::command]
fn branch_menu_layout(groups: Vec<(u32, Option<u32>)>) -> Result<(String, String, Option<u32>), String> {
    branch_menu::branch_menu(groups)
}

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
async fn get_hud_snapshot(state: State<'_, AppState>) -> Result<ResourceHudSnapshot, String> {
    let engine = state.engine.clone();
    tauri::async_runtime::spawn_blocking(move || engine.hud_snapshot())
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn pick_project_folder(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<Option<String>, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title("Select Project Folder or Git Repository")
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
fn terminal_diagnostics(
    state: State<'_, AppState>,
    session_id: String,
) -> Result<engine_protocol::TerminalDiagnostics, String> {
    state
        .engine
        .terminal_diagnostics(&session_id)
        .map_err(|e| e.to_string())
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
async fn launch_agent(
    state: State<'_, AppState>,
    worktree_id: String,
    preset_id: String,
    prompt: Option<String>,
    resume: Option<bool>,
    yolo: Option<bool>,
    launch_mode: Option<engine_protocol::LaunchMode>,
    cols: u16,
    rows: u16,
) -> Result<TerminalSessionInfo, String> {
    let engine = state.engine.clone();
    tauri::async_runtime::spawn_blocking(move || {
        engine
            .launch_agent_with_options(
                &worktree_id,
                &preset_id,
                prompt,
                resume.unwrap_or(false),
                yolo.unwrap_or(false),
                launch_mode,
                cols,
                rows,
            )
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("launch task failed: {e}"))?
}

#[tauri::command]
async fn install_agent_cli(
    state: State<'_, AppState>,
    worktree_id: Option<String>,
    preset_id: String,
    cols: u16,
    rows: u16,
) -> Result<TerminalSessionInfo, String> {
    let engine = state.engine.clone();
    tauri::async_runtime::spawn_blocking(move || {
        engine
            .install_agent_cli(worktree_id.as_deref(), &preset_id, cols, rows)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("install task failed: {e}"))?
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
async fn list_file_locks(
    state: State<'_, AppState>,
    worktree_id: String,
) -> Result<Vec<engine_protocol::FileLock>, String> {
    run_engine_blocking(state.engine.clone(), "list_file_locks", move |eng| {
        eng.list_file_locks(&worktree_id)
    })
    .await
}

#[tauri::command]
async fn acquire_file_lock(
    state: State<'_, AppState>,
    worktree_id: String,
    path: String,
    session_id: Option<String>,
) -> Result<(), String> {
    run_engine_blocking(state.engine.clone(), "acquire_file_lock", move |eng| {
        eng.acquire_file_lock(&worktree_id, &path, session_id.as_deref())
    })
    .await
}

#[tauri::command]
async fn release_file_lock(
    state: State<'_, AppState>,
    worktree_id: String,
    id: String,
) -> Result<(), String> {
    run_engine_blocking(state.engine.clone(), "release_file_lock", move |eng| {
        eng.release_file_lock(&worktree_id, &id)
    })
    .await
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
    original: Option<String>,
) -> Result<FileDocument, String> {
    run_engine_blocking(state.engine.clone(), "write_worktree_file", move |eng| {
        eng.write_file_checked(&worktree_id, &rel_path, &content, original.as_deref())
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
async fn hub(state:State<'_,AppState>,worktree_id:String,action:engine_core::hub::Action) -> Result<serde_json::Value,String> {
    run_engine_blocking(state.engine.clone(),"hub",move |eng| eng.hub(&worktree_id,action)).await
}

#[tauri::command]
async fn search_contents(
    state: State<'_, AppState>,
    worktree_id: String,
    query: String,
) -> Result<(Vec<(String, usize, String)>, bool), String> {
    run_engine_blocking(state.engine.clone(), "search_contents", move |eng| {
        eng.search_contents(&worktree_id, &query)
    }).await
}

#[tauri::command]
async fn search_worktree_files(
    state: State<'_, AppState>,
    worktree_id: String,
    query: String,
    limit: Option<usize>,
) -> Result<QuickOpenSearchResult, String> {
    let cap = limit.unwrap_or(80);
    run_engine_blocking(state.engine.clone(), "search_worktree_files", move |eng| {
        eng.search_worktree_files(&worktree_id, &query, cap)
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

#[derive(Debug, Serialize)]
struct AgentCatalogResponse {
    catalog: Vec<engine_core::AgentCatalogStatus>,
    wsl_supported: bool,
    wsl_distros: Vec<String>,
}

#[tauri::command]
async fn get_onboarding_status(
    state: State<'_, AppState>,
) -> Result<OnboardingProgressSnapshot, String> {
    run_engine_blocking(state.engine.clone(), "get_onboarding_status", |eng| {
        Ok(eng.onboarding_status())
    })
    .await
}

#[tauri::command]
async fn mark_onboarding_step(
    state: State<'_, AppState>,
    step_id: String,
    done: bool,
) -> Result<OnboardingProgressSnapshot, String> {
    run_engine_blocking(state.engine.clone(), "mark_onboarding_step", move |eng| {
        eng.mark_onboarding_step(&step_id, done)
    })
    .await
}

#[tauri::command]
async fn detect_agent_catalog(state: State<'_, AppState>) -> Result<AgentCatalogResponse, String> {
    run_engine_blocking(state.engine.clone(), "detect_agent_catalog", |eng| {
        let (catalog, wsl_supported, wsl_distros) = eng.detect_agent_catalog_with_wsl();
        Ok(AgentCatalogResponse {
            catalog,
            wsl_supported,
            wsl_distros,
        })
    })
    .await
}

#[tauri::command]
async fn get_provider_accounts(
    state: State<'_, AppState>,
) -> Result<ProviderAccountsSnapshot, String> {
    run_engine_blocking(state.engine.clone(), "get_provider_accounts", |eng| {
        Ok(eng.provider_accounts_snapshot())
    })
    .await
}

#[tauri::command]
async fn add_managed_account(
    state: State<'_, AppState>,
    provider: String,
    label: Option<String>,
) -> Result<ProviderAccountsSnapshot, String> {
    run_engine_blocking(state.engine.clone(), "add_managed_account", move |eng| {
        eng.add_managed_account(&provider, label)
    })
    .await
}

#[tauri::command]
async fn select_managed_account(
    state: State<'_, AppState>,
    provider: String,
    account_id: Option<String>,
) -> Result<ProviderAccountsSnapshot, String> {
    run_engine_blocking(state.engine.clone(), "select_managed_account", move |eng| {
        eng.select_managed_account(&provider, account_id)
    })
    .await
}

#[tauri::command]
async fn rename_managed_account(
    state: State<'_, AppState>,
    provider: String,
    account_id: String,
    display_name: Option<String>,
) -> Result<ProviderAccountsSnapshot, String> {
    run_engine_blocking(state.engine.clone(), "rename_managed_account", move |eng| {
        eng.rename_managed_account(&provider, &account_id, display_name)
    })
    .await
}

#[tauri::command]
async fn remove_managed_account(
    state: State<'_, AppState>,
    provider: String,
    account_id: String,
) -> Result<ProviderAccountsSnapshot, String> {
    run_engine_blocking(state.engine.clone(), "remove_managed_account", move |eng| {
        eng.remove_managed_account(&provider, &account_id)
    })
    .await
}

#[tauri::command]
async fn reorder_managed_accounts(
    state: State<'_, AppState>,
    provider: String,
    ordered_ids: Vec<String>,
) -> Result<ProviderAccountsSnapshot, String> {
    run_engine_blocking(
        state.engine.clone(),
        "reorder_managed_accounts",
        move |eng| eng.reorder_managed_accounts(&provider, ordered_ids),
    )
    .await
}

#[tauri::command]
async fn save_provider_secret(
    state: State<'_, AppState>,
    key: String,
    plaintext: String,
) -> Result<ProviderSecretStatus, String> {
    run_engine_blocking(state.engine.clone(), "save_provider_secret", move |eng| {
        eng.save_provider_secret(&key, &plaintext)
    })
    .await
}

#[tauri::command]
async fn delete_provider_secret(state: State<'_, AppState>, key: String) -> Result<bool, String> {
    run_engine_blocking(state.engine.clone(), "delete_provider_secret", move |eng| {
        eng.delete_provider_secret(&key)
    })
    .await
}

#[tauri::command]
async fn list_skill_statuses(state: State<'_, AppState>) -> Result<Vec<AgentSkillStatus>, String> {
    run_engine_blocking(state.engine.clone(), "list_skill_statuses", |eng| {
        Ok(eng.list_skill_statuses())
    })
    .await
}

#[tauri::command]
async fn install_agent_skill(
    state: State<'_, AppState>,
    skill_id: String,
) -> Result<AgentSkillStatus, String> {
    run_engine_blocking(state.engine.clone(), "install_agent_skill", move |eng| {
        eng.install_skill(&skill_id)
    })
    .await
}

#[tauri::command]
async fn get_computer_use_status(
    state: State<'_, AppState>,
    live_probe: Option<bool>,
) -> Result<ComputerUseStatus, String> {
    let live = live_probe.unwrap_or(false);
    run_engine_blocking(
        state.engine.clone(),
        "get_computer_use_status",
        move |eng| Ok(eng.computer_use_status(live)),
    )
    .await
}

#[tauri::command]
async fn get_voice_catalog(state: State<'_, AppState>) -> Result<Vec<SpeechModelInfo>, String> {
    run_engine_blocking(state.engine.clone(), "get_voice_catalog", |eng| {
        Ok(eng.voice_model_catalog())
    })
    .await
}

#[tauri::command]
async fn download_voice_model(
    state: State<'_, AppState>,
    model_id: String,
) -> Result<SpeechModelInfo, String> {
    run_engine_blocking(state.engine.clone(), "download_voice_model", move |eng| {
        eng.download_voice_model(&model_id)
    })
    .await
}

#[tauri::command]
async fn delete_voice_model(state: State<'_, AppState>, model_id: String) -> Result<bool, String> {
    run_engine_blocking(state.engine.clone(), "delete_voice_model", move |eng| {
        eng.delete_voice_model(&model_id)
    })
    .await
}

#[tauri::command]
async fn process_dictation_test(
    state: State<'_, AppState>,
    samples: Vec<f32>,
    sample_rate: u32,
    sample_text: Option<String>,
) -> Result<DictationProcessResult, String> {
    run_engine_blocking(state.engine.clone(), "process_dictation_test", move |eng| {
        eng.process_dictation_test(samples, sample_rate, sample_text)
    })
    .await
}

#[tauri::command]
fn validate_openai_compatible_url(
    state: State<'_, AppState>,
    base_url: String,
) -> Result<String, String> {
    state
        .engine
        .validate_openai_compatible_url(&base_url)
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
    engine_platform::pre_main_hardening();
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
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(chat::ActiveChats::default())
        .manage(native_codex::Sessions::default())
        .manage(AppState {
            engine,
            attach_tasks: Mutex::new(HashMap::new()),
            ipc_server: Mutex::new(None),
        })
        .setup(move |app| {
            if let Some(window) = app.get_webview_window("main") {
                if let Ok(Some(monitor)) = window
                    .current_monitor()
                    .or_else(|_| window.primary_monitor())
                {
                    let work = monitor.work_area();
                    if let Ok(cur) = window.outer_size() {
                        let max_w = work.size.width.saturating_sub(24).max(900);
                        let max_h = work.size.height.saturating_sub(24).max(520);
                        let target_w = cur.width.min(max_w);
                        let target_h = cur.height.min(max_h);
                        if target_w != cur.width || target_h != cur.height {
                            let _ = window.set_size(tauri::Size::Physical(
                                tauri::PhysicalSize::new(target_w, target_h),
                            ));
                        }
                        let x = work.position.x
                            + ((work.size.width.saturating_sub(target_w)) / 2) as i32;
                        let y = work.position.y
                            + ((work.size.height.saturating_sub(target_h)) / 2) as i32;
                        let _ = window.set_position(tauri::Position::Physical(
                            tauri::PhysicalPosition::new(x, y),
                        ));
                    }
                }
            }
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
            chat::chat_catalog,
            chat::chat_commands,
            chat::chat_models,
            chat::chat_credentials,
            branch_menu_layout,
            chat::chat_send,
            chat::chat_stop,
            native_codex::codex_turn,
            native_codex::codex_control,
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
            terminal_diagnostics,
            save_worktree_layout,
            list_agent_presets,
            launch_agent,
            install_agent_cli,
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
            list_file_locks,
            acquire_file_lock,
            release_file_lock,
            list_worktree_dir,
            read_worktree_file,
            write_worktree_file,
            list_worktree_files,
            hub,
            search_contents,
            search_worktree_files,
            get_config,
            update_config,
            get_onboarding_status,
            mark_onboarding_step,
            detect_agent_catalog,
            get_provider_accounts,
            add_managed_account,
            select_managed_account,
            rename_managed_account,
            remove_managed_account,
            reorder_managed_accounts,
            save_provider_secret,
            delete_provider_secret,
            list_skill_statuses,
            install_agent_skill,
            get_computer_use_status,
            get_voice_catalog,
            download_voice_model,
            delete_voice_model,
            process_dictation_test,
            validate_openai_compatible_url,
        ]);

    if let Err(err) = builder.run(tauri::generate_context!()) {
        eprintln!("keel runtime error: {err}");
        std::process::exit(1);
    }
}
