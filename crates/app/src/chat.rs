//! Desktop access to the same catalog, credential store and transport as keel run.
use keel_providers::{
    catalog::{Catalog, Connection},
    ChatCompletions, Delta, Message, Role,
};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use tauri::{ipc::Channel, State};
use tokio::sync::oneshot;

#[derive(Default)]
pub struct ActiveChats(Mutex<HashMap<String, oneshot::Sender<()>>>);

#[derive(Deserialize)]
pub struct Target {
    id: String,
    url: String,
}

impl Target {
    fn connection(&self) -> Result<Connection, String> {
        // Bind credentials to the exact URL the user saw, even if config changed.
        Catalog::open()
            .and_then(|c| c.connection(&self.id, Some(&self.url)))
            .map_err(|e| e.to_string())
    }
}

#[derive(Serialize)]
pub struct Service {
    id: String,
    name: String,
    url: String,
    ready: bool,
    saved: bool,
}

fn service(id: String, name: String, connection: &Connection) -> Service {
    let saved = matches!(keel_auth::load(&connection.account), Ok(Some(_)));
    Service {
        id,
        name,
        url: connection.endpoint.as_str().to_owned(),
        saved,
        ready: saved
            || connection.endpoint.is_local()
            || matches!(connection.environment_key(), Ok(Some(_))),
    }
}

#[derive(Serialize)]
pub struct ProjectCommand {
    name: String,
    description: String,
    template: String,
}

#[tauri::command]
pub async fn chat_commands(
    state: State<'_, super::AppState>,
    worktree_id: String,
) -> Result<Vec<ProjectCommand>, String> {
    let engine = state.engine.clone();
    tokio::task::spawn_blocking(move || {
        let mut result = Vec::new();
        for folder in [".keel/commands", ".opencode/commands", ".opencode/command"] {
            let Ok(entries) = engine.list_dir(&worktree_id, folder) else {
                continue;
            };
            for entry in entries {
                if result.len() >= 100 {
                    return result;
                }
                if entry.is_dir || entry.size > 16 * 1024 {
                    continue;
                }
                let Some(name) = entry.name.strip_suffix(".md") else {
                    continue;
                };
                if !super::slash::valid_name(name) {
                    continue;
                }
                let Ok(file) = engine.read_file(&worktree_id, &entry.path) else {
                    continue;
                };
                if file.is_binary || file.truncated || file.size > 16 * 1024 {
                    continue;
                }
                if let Some((description, template)) = super::slash::parse(&file.content) {
                    result.push(ProjectCommand {
                        name: name.to_ascii_lowercase(),
                        description,
                        template,
                    });
                }
            }
        }
        result
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn chat_catalog() -> Result<Vec<Service>, String> {
    tokio::task::spawn_blocking(|| {
        let catalog = Catalog::open().map_err(|e| e.to_string())?;
        let mut routes: HashMap<_, _> = catalog
            .connections()
            .map_err(|e| e.to_string())?
            .into_iter()
            .collect();
        Ok(catalog
            .providers()
            .map_err(|e| e.to_string())?
            .into_iter()
            .map(|p| {
                if let Some(connection) = routes.remove(&p.id) {
                    service(p.id, p.name, &connection)
                } else {
                    // Cloud accounts and vendor sign-in cannot be reduced to one API key.
                    Service {
                        id: p.id,
                        name: p.name,
                        url: String::new(),
                        saved: false,
                        ready: false,
                    }
                }
            })
            .collect())
    })
    .await
    .map_err(|_| "Could not read the model catalog".to_owned())?
}

#[derive(Serialize)]
pub struct Choice {
    id: String,
    name: String,
    context: u64,
    reasoning: bool,
}

#[tauri::command]
pub async fn chat_models(target: Target) -> Result<Vec<Choice>, String> {
    if target.id == "keel-custom" {
        return client(&target)?
            .0
            .model_ids()
            .await
            .map_err(|e| e.to_string())
            .map(|ids| {
                ids.into_iter()
                    .map(|id| Choice {
                        name: id.clone(),
                        id,
                        context: 0,
                        reasoning: false,
                    })
                    .collect()
            });
    }
    let messages_api = target.connection()?.messages_api;
    let models = Catalog::open()
        .and_then(|c| c.models(&target.id))
        .map_err(|e| e.to_string())?;
    Ok(models
        .into_iter()
        .filter(|(_, m)| {
            m.modalities.as_ref().is_none_or(|m| {
                m.input.iter().any(|t| t == "text") && m.output.iter().any(|t| t == "text")
            })
        })
        .map(|(id, m)| Choice {
            id,
            name: m.name,
            context: m.limit.context,
            reasoning: m.reasoning && !messages_api,
        })
        .collect())
}

#[tauri::command]
pub async fn chat_credentials(
    target: Target,
    name: String,
    key: Option<String>,
    forget: bool,
) -> Result<Service, String> {
    let connection = target.connection()?;
    if forget {
        keel_auth::delete(&connection.account).map_err(|e| e.to_string())?;
    } else if let Some(key) = key {
        if matches!(connection.environment_key(), Ok(Some(_))) {
            return Err(
                "An environment key is already in use. Unset it before saving another key.".into(),
            );
        }
        let secret = keel_auth::validate(keel_auth::Secret::new(key)).map_err(|e| e.to_string())?;
        keel_auth::save(&connection.account, &secret).map_err(|e| e.to_string())?;
    }
    Ok(service(target.id, name, &connection))
}

fn client(target: &Target) -> Result<(ChatCompletions, Option<keel_auth::Secret>), String> {
    let connection = target.connection()?;
    let secret = connection
        .key()
        .map_err(|_| "Connect this provider with an API key first.".to_string())?;
    let client = ChatCompletions::with_protocol(
        connection.endpoint,
        secret.as_ref().map(|k| k.as_str()),
        connection.include_usage,
        connection.messages_api,
    )
    .map_err(|e| e.to_string())?;
    Ok((client, secret))
}

#[derive(Deserialize)]
pub struct Turn {
    role: Role,
    content: String,
}

#[derive(Deserialize)]
pub struct ProjectContext {
    project_id: String,
    worktree_id: String,
}

#[derive(Deserialize)]
pub struct Request {
    context: Option<ProjectContext>,
    window: Option<usize>,
    id: String,
    target: Target,
    model: String,
    effort: Option<String>,
    messages: Vec<Turn>,
}

#[tauri::command]
pub fn chat_stop(id: String, active: State<'_, ActiveChats>) {
    if let Some(cancel) = active.0.lock().remove(&id) {
        let _ = cancel.send(());
    }
}

#[tauri::command]
pub async fn chat_send(
    mut request: Request,
    state: State<'_, super::AppState>,
    output: Channel<String>,
    active: State<'_, ActiveChats>,
) -> Result<(), String> {
    if request.model.trim().is_empty()
        || !matches!(request.messages.last().map(|m| m.role), Some(Role::User))
        || !matches!(
            request.effort.as_deref(),
            None | Some("low" | "medium" | "high")
        )
    {
        return Err("Choose a model and enter a message.".into());
    }
    let (client, key) = client(&request.target)?;
    let mut redactor = keel_providers::redact::Redactor::new(key.as_ref().map(|k| k.as_str()));
    let (cancel, stopped) = oneshot::channel();
    {
        let mut chats = active.0.lock();
        if chats.contains_key(&request.id) {
            return Err("This chat is already running.".into());
        }
        chats.insert(request.id.clone(), cancel);
    }
    let send = async {
        if let Some(context) = request.context.take() {
            let engine = state.engine.clone();
            let turn = request.messages.last_mut().ok_or("Missing question")?;
            let question = turn.content.clone();
            let sample = tokio::task::spawn_blocking(move || {
                let project = engine
                    .list_projects()
                    .map_err(|e| e.to_string())?
                    .into_iter()
                    .find(|p| p.id == context.project_id)
                    .ok_or("Project is no longer available")?;
                let tree = engine
                    .list_worktrees(Some(&project.id))
                    .map_err(|e| e.to_string())?
                    .into_iter()
                    .find(|t| t.id == context.worktree_id)
                    .ok_or("Worktree is no longer available")?;
                let paths = engine
                    .list_worktree_files(&tree.id, 2400)
                    .map_err(|e| e.to_string())?
                    .into_iter()
                    .filter(|f| f.size <= 256 * 1024 && !f.is_dir)
                    .map(|f| f.path)
                    .collect();
                let memory = engine
                    .with_project_memory(&tree.id, String::new())
                    .map_err(|e| e.to_string())?;
                Ok::<_, String>(
                    memory
                        + &super::chat_context::build(
                            &project.name,
                            &tree.branch,
                            &question,
                            paths,
                            |path| {
                                engine
                                    .read_file(&tree.id, path)
                                    .ok()
                                    .filter(|file| !file.is_binary)
                                    .map(|file| file.content)
                            },
                        ),
                )
            })
            .await
            .map_err(|e| e.to_string())??;
            turn.content = format!(
                "{sample}\nEnd of project sample.\n\nUser question:\n{}",
                turn.content
            );
        }
        compact_history(&mut request.messages, request.window.unwrap_or_default())?;
        let messages: Vec<_> = request
            .messages
            .iter()
            .map(|m| Message {
                role: m.role,
                content: &m.content,
            })
            .collect();
        let mut received = false;
        let result = client
            .stream_with_effort(
                &request.model,
                &messages,
                None,
                request.effort.as_deref(),
                |delta| {
                    if let Delta::Text(text) = delta {
                        received |= !text.is_empty();
                        let clean = redactor.apply(text);
                        if !clean.is_empty() {
                            output
                                .send(clean)
                                .map_err(|_| std::io::Error::other("Chat closed"))?;
                        }
                    }
                    Ok(())
                },
            )
            .await;
        match result {
            Ok(()) if !received => {
                Err("The provider returned no text. Try a different model.".into())
            }
            other => other.map_err(|e| e.to_string()),
        }
    };
    let result = tokio::select! {
        _ = stopped => Ok(()),
        result = send => result,
    };
    active.0.lock().remove(&request.id);
    let tail = redactor.finish();
    if result.is_ok() && !tail.is_empty() {
        output.send(tail).map_err(|_| "Chat closed".to_owned())?;
    }
    result
}

// Preserve the stored transcript. Only reduce the request sent to the model.
// Keep whole recent exchanges, plus bounded excerpts of older user instructions.
fn compact_history(turns: &mut Vec<Turn>, window: usize) -> Result<(), String> {
    use engine_core::hub::approx_token_count;
    let budget = if window == 0 {
        24000
    } else {
        window.saturating_mul(3) / 4
    };
    let cost = |m: &Turn| approx_token_count(&m.content) + 6;
    let mut used = turns.last().map_or(0, cost);
    if used > budget {
        return Err("Latest prompt exceeds the estimated context budget. Reduce attachments or disable project context.".into());
    }
    let mut start = turns.len().saturating_sub(1);
    while start >= 2 {
        let pair = cost(&turns[start - 1]) + cost(&turns[start - 2]);
        if used + pair > budget {
            break;
        }
        used += pair;
        start -= 2;
    }
    if start > 0 {
        let mut notes = String::new();
        for msg in turns
            .drain(..start)
            .rev()
            .filter(|m| matches!(m.role, Role::User))
            .take(6)
        {
            notes.extend(msg.content.chars().take(180));
            notes.push('\n');
        }
        let brief = format!("Earlier requests (abbreviated, newest first):\n{notes}\n");
        if used + approx_token_count(&brief) <= budget {
            turns[0].content.insert_str(0, &brief);
        }
    }
    Ok(())
}

#[test]
fn compaction_preserves_latest_question() {
    let mut turns = vec![
        Turn {
            role: Role::User,
            content: "old".repeat(500),
        },
        Turn {
            role: Role::Assistant,
            content: "result".repeat(500),
        },
        Turn {
            role: Role::User,
            content: "latest".into(),
        },
    ];
    compact_history(&mut turns, 1024).unwrap();
    assert_eq!(turns.len(), 1);
    assert!(turns[0].content.ends_with("latest"));
}
