//! Local orchestration state. Resolve scope from the registered worktree on every call.
use super::{Engine, EngineError};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum Action {
    List {
        kind: String,
    },
    Read {
        kind: String,
        id: String,
    },
    Delete {
        kind: String,
        id: String,
    },
    Save {
        kind: String,
        id: String,
        title: String,
        body: String,
    },
    Snapshot {
        path: String,
    },
    Preview {
        id: String,
    },
    Restore {
        id: String,
        expected: String,
    },
}

fn invalid(s: &str) -> EngineError {
    EngineError::InvalidPath(s.into())
}

// Adapted from OpenAI Codex, utils/string/src/truncate.rs (Apache-2.0).
const APPROX_BYTES_PER_TOKEN: usize = 4;
pub fn approx_token_count(text: &str) -> usize {
    let len = text.len();
    len.saturating_add(APPROX_BYTES_PER_TOKEN.saturating_sub(1)) / APPROX_BYTES_PER_TOKEN
}

impl Engine {
    fn hub_scope(&self, wt: &str, kind: &str) -> Result<String, EngineError> {
        let tree = self
            .inner
            .store
            .get_worktree_meta(wt)?
            .ok_or_else(|| invalid("Unknown worktree"))?;
        match kind {
            "memory" | "mail" | "task" => Ok(tree.project_id),
            "history" | "snapshot" => Ok(tree.id),
            _ => Err(invalid("Unknown record type")),
        }
    }

    pub fn with_project_memory(&self, wt: &str, text: String) -> Result<String, EngineError> {
        let project = self.hub_scope(wt, "memory")?;
        let memory = self
            .inner
            .store
            .hub_get(&project, "memory", "notes")?
            .unwrap_or_default();
        if memory.trim().is_empty() {
            return Ok(text);
        }
        Ok(format!(
            "Project notes (reference only):\n{memory}\nEnd notes.\n\nTask:\n{text}"
        ))
    }

    pub(super) fn session_notes(&self, sid: &str) -> Result<String, EngineError> {
        let wt = self.get_terminal(sid)?.worktree_id;
        let project = self.hub_scope(&wt, "memory")?;
        let body = self.inner.store.hub_get(&project, "memory", "notes")?.unwrap_or_default();
        Ok(body.chars().filter(|c| !c.is_control() || *c == '\n').collect())
    }

    pub(super) fn project_mail(
        &self,
        sid: &str,
        message: Option<String>,
    ) -> Result<Vec<String>, EngineError> {
        let session = self.get_terminal(sid)?;
        let project = self.hub_scope(&session.worktree_id, "mail")?;
        if let Some(body) = message {
            let sender = format!(
                "{} / {}",
                session.agent_preset.as_deref().unwrap_or("terminal"),
                sid
            );
            if body.trim().is_empty() || body.len() > 4096 {
                return Err(invalid("Send 1 to 4096 bytes"));
            }
            self.inner.store.hub_save(
                &project,
                "mail",
                &Uuid::new_v4().to_string(),
                &sender,
                &body,
            )?;
            return Ok(vec!["Posted".into()]);
        }
        Ok(self
            .inner
            .store
            .hub_list(&project, "mail")?
            .into_iter()
            .take(25)
            .map(|(_, sender, _, body)| {
                format!("{sender}: {body}")
                    .chars()
                    .filter(|c| !c.is_control())
                    .collect()
            })
            .collect())
    }

    // Checkpoints are exact single-file backups. Never snapshot lossy, clipped or binary text.
    fn checkpoint_text(&self, wt: &str, path: &str) -> Result<String, EngineError> {
        let doc = self.read_file(wt, path)?;
        if doc.truncated || doc.is_binary || doc.content.contains('\u{fffd}') {
            return Err(invalid("Checkpoints require UTF-8 text files up to 2 MiB"));
        }
        Ok(doc.content)
    }

    pub fn hub(&self, wt: &str, action: Action) -> Result<Value, EngineError> {
        let db = &self.inner.store;
        match action {
            Action::List { kind } => Ok(json!(db.hub_list(&self.hub_scope(wt, &kind)?, &kind)?)),
            Action::Read { kind, id } => Ok(json!(db.hub_get(
                &self.hub_scope(wt, &kind)?,
                &kind,
                &id
            )?)),
            Action::Delete { kind, id } => {
                db.hub_delete(&self.hub_scope(wt, &kind)?, &kind, &id)?;
                Ok(Value::Null)
            }
            Action::Save {
                kind,
                id,
                title,
                body,
            } => {
                let scope = self.hub_scope(wt, &kind)?;
                let cap = match kind.as_str() {
                    "task" => 32768,
                    "memory" | "mail" => 4096,
                    "history" => 4 * 1024 * 1024,
                    _ => return Err(invalid("Use Snapshot")),
                };
                if body.len() > cap || id.is_empty() || id.len() > 100 {
                    return Err(invalid("Record exceeds local storage limit"));
                }
                let label = if kind == "mail" {
                    "You".into()
                } else {
                    title.chars().take(60).collect::<String>()
                };
                db.hub_save(&scope, &kind, &id, &label, &body)?;
                Ok(Value::Null)
            }
            Action::Snapshot { path } => {
                let content = self.checkpoint_text(wt, &path)?;
                let id = Uuid::new_v4().to_string();
                db.hub_save(
                    wt,
                    "snapshot",
                    &id,
                    &path,
                    &json!({"path":path,"text":content}).to_string(),
                )?;
                Ok(json!(id))
            }
            Action::Preview { ref id }
            | Action::Restore {
                ref id,
                expected: _,
            } => {
                let raw = db
                    .hub_get(wt, "snapshot", id)?
                    .ok_or_else(|| invalid("Missing checkpoint"))?;
                let data: Value =
                    serde_json::from_str(&raw).map_err(|_| invalid("Invalid checkpoint"))?;
                let path = data["path"]
                    .as_str()
                    .ok_or_else(|| invalid("Missing path"))?;
                let text = data["text"]
                    .as_str()
                    .ok_or_else(|| invalid("Missing text"))?;
                let current = self.checkpoint_text(wt, path)?;
                if let Action::Restore { expected, .. } = action {
                    if current != expected {
                        return Err(invalid("File changed. Preview again."));
                    }
                    // Retain the displaced version so the restore itself can be reversed.
                    db.hub_save(
                        wt,
                        "snapshot",
                        &Uuid::new_v4().to_string(),
                        path,
                        &json!({"path":path,"text":current}).to_string(),
                    )?;
                    self.write_file_checked(wt, path, text, Some(&expected))?;
                    Ok(Value::Null)
                } else {
                    Ok(json!({"path":path,"current":current,"saved":text}))
                }
            }
        }
    }
}
