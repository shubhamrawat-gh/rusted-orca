use super::codex_rpc::{run, Control};
use parking_lot::Mutex;
use serde_json::Value;
use std::collections::HashMap;
use tauri::{ipc::Channel, State};
use tokio::sync::mpsc;

#[derive(Default)]
pub struct Sessions(Mutex<HashMap<String, mpsc::Sender<Control>>>);

#[tauri::command]
pub fn codex_control(
    id: String,
    action: String,
    value: Option<Value>,
    sessions: State<'_, Sessions>,
) -> Result<(), String> {
    let mut sessions = sessions.0.lock();
    if action == "close" {
        sessions.remove(&id);
        return Ok(());
    }
    let tx = sessions.get(&id).ok_or("Turn no longer active")?;
    let control = match (action.as_str(), value) {
        ("stop", _) => Control::Stop,
        ("steer", Some(Value::String(s))) if !s.trim().is_empty() => Control::Steer(s),
        ("approve" | "decline", Some(id)) => Control::Decide(id, action == "approve"),
        _ => return Err("Invalid Codex action".into()),
    };
    tx.try_send(control)
        .map_err(|_| "Codex busy or disconnected".to_string())
}

#[tauri::command]
pub async fn codex_turn(
    id: String,
    worktree_id: String,
    thread: Option<String>,
    text: String,
    output: Channel<Value>,
    state: State<'_, super::AppState>,
    sessions: State<'_, Sessions>,
) -> Result<(), String> {
    if text.trim().is_empty() {
        return Err("Empty prompt".into());
    }
    let (tx, rx) = mpsc::channel(16);
    {
        let mut map = sessions.0.lock();
        if map.contains_key(&id) {
            return Err("Already running".into());
        }
        map.insert(id.clone(), tx);
    }
    let engine = state.engine.clone();
    let result = async {
        let (exe, cwd, text) = tokio::task::spawn_blocking(move || {
            let cwd = engine
                .worktree_path_by_id(&worktree_id)
                .map_err(|e| e.to_string())?;
            let text = engine
                .with_project_memory(&worktree_id, text)
                .map_err(|e| e.to_string())?;
            let path = engine_platform::real_user_path_os();
            let exe = engine_protocol::resolve_executable_path_with_search(
                if cfg!(windows) { "codex.exe" } else { "codex" },
                Some(&path),
            )
            .filter(|p| p.is_absolute())
            .ok_or("Native Chat requires the Codex executable on PATH. Try Terminal Mode.")?;
            Ok::<_, String>((exe, cwd.to_string_lossy().into_owned(), text))
        })
        .await
        .map_err(|e| e.to_string())??;
        if rx.is_closed() {
            return Err("Closed".into());
        }
        run(
            tokio::process::Command::new(exe),
            &cwd,
            thread,
            text,
            rx,
            |e| output.send(e).map_err(|e| e.to_string()),
        )
        .await
    }
    .await;
    sessions.0.lock().remove(&id);
    result
}
