#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used))]

use std::path::{Path, PathBuf};

use engine_protocol::{AgentPreset, ProjectInfo};
use parking_lot::Mutex;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use thiserror::Error;
use uuid::Uuid;

#[derive(Debug, Error)]
pub enum StoreError {
    #[error("io error: {0}")]
    Io(#[from] std::io::Error),
    #[error("toml parse error: {0}")]
    TomlRead(#[from] toml::de::Error),
    #[error("toml serialize error: {0}")]
    TomlWrite(#[from] toml::ser::Error),
    #[error("sqlite error: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("missing config directory")]
    MissingAppDir,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ThemeMode {
    Dark,
    Light,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct KeybindingsConfig {
    pub command_palette: String,
    pub new_tab: String,
    pub close_pane: String,
    pub split_right: String,
    pub split_down: String,
    pub zoom_pane: String,
    pub open_settings: String,
    pub toggle_git: String,
    pub toggle_files: String,
}

impl Default for KeybindingsConfig {
    fn default() -> Self {
        Self {
            command_palette: "Mod+K".into(),
            new_tab: "Mod+Shift+T".into(),
            close_pane: "Mod+Shift+W".into(),
            split_right: "Mod+Shift+D".into(),
            split_down: "Mod+Shift+E".into(),
            zoom_pane: "Mod+Shift+Z".into(),
            open_settings: "Mod+,".into(),
            toggle_git: "Mod+Shift+G".into(),
            toggle_files: "Mod+Shift+B".into(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct AppConfig {
    pub theme: ThemeMode,
    pub font_family: String,
    pub font_size: u16,
    pub scrollback_cap_bytes: usize,
    pub notifications_muted: bool,
    pub default_shell: Option<String>,
    pub keybindings: KeybindingsConfig,
    pub agent_presets: Vec<AgentPreset>,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            theme: ThemeMode::Dark,
            font_family: "JetBrains Mono, Cascadia Code, Consolas, monospace".into(),
            font_size: 13,
            scrollback_cap_bytes: 4 * 1024 * 1024,
            notifications_muted: false,
            default_shell: None,
            keybindings: KeybindingsConfig::default(),
            agent_presets: Vec::new(),
        }
    }
}

pub fn app_config_dir() -> Result<PathBuf, StoreError> {
    dirs::config_dir()
        .map(|d| d.join("keel"))
        .ok_or(StoreError::MissingAppDir)
}

pub fn app_data_dir() -> Result<PathBuf, StoreError> {
    dirs::data_local_dir()
        .map(|d| d.join("keel"))
        .ok_or(StoreError::MissingAppDir)
}

pub fn load_or_create_config(path: &Path) -> Result<AppConfig, StoreError> {
    if !path.exists() {
        let cfg = AppConfig::default();
        save_config(path, &cfg)?;
        return Ok(cfg);
    }
    let raw = std::fs::read_to_string(path)?;
    Ok(toml::from_str(&raw)?)
}

pub fn save_config(path: &Path, cfg: &AppConfig) -> Result<(), StoreError> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let text = toml::to_string_pretty(cfg)?;
    std::fs::write(path, text)?;
    Ok(())
}

fn init_schema(conn: &Connection) -> Result<(), StoreError> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS projects (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            path TEXT NOT NULL UNIQUE,
            last_opened_ms INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS worktree_meta (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL,
            label TEXT NOT NULL,
            path TEXT NOT NULL UNIQUE,
            last_opened_ms INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS layouts (
            worktree_id TEXT PRIMARY KEY,
            layout_json TEXT NOT NULL
        );",
    )?;
    Ok(())
}

pub fn open_state_db(path: &Path) -> Result<Connection, StoreError> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let conn = Connection::open(path)?;
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.pragma_update(None, "synchronous", "NORMAL")?;
    init_schema(&conn)?;
    Ok(conn)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WorktreeMetaRecord {
    pub id: String,
    pub project_id: String,
    pub label: String,
    pub path: String,
    pub last_opened_ms: i64,
}

/// Thread-safe persistence wrapper backed by WAL-mode SQLite.
pub struct StateStore {
    conn: Mutex<Connection>,
}

impl std::fmt::Debug for StateStore {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("StateStore").finish()
    }
}

impl StateStore {
    pub fn open(path: &Path) -> Result<Self, StoreError> {
        let conn = open_state_db(path)?;
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    pub fn open_in_memory() -> Result<Self, StoreError> {
        let conn = Connection::open_in_memory()?;
        init_schema(&conn)?;
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    pub fn upsert_project(
        &self,
        name: &str,
        path: &str,
        now_ms: i64,
    ) -> Result<ProjectInfo, StoreError> {
        let conn = self.conn.lock();
        let new_id = Uuid::new_v4().to_string();
        conn.execute(
            "INSERT INTO projects (id, name, path, last_opened_ms)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(path) DO UPDATE SET
               name = excluded.name,
               last_opened_ms = excluded.last_opened_ms",
            params![new_id, name, path, now_ms],
        )?;
        let project = conn.query_row(
            "SELECT id, name, path, last_opened_ms FROM projects WHERE path = ?1",
            params![path],
            |row| {
                Ok(ProjectInfo {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    path: row.get(2)?,
                    last_opened_ms: row.get(3)?,
                })
            },
        )?;
        Ok(project)
    }

    pub fn list_projects(&self) -> Result<Vec<ProjectInfo>, StoreError> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            "SELECT id, name, path, last_opened_ms
             FROM projects
             ORDER BY last_opened_ms DESC, name ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(ProjectInfo {
                id: row.get(0)?,
                name: row.get(1)?,
                path: row.get(2)?,
                last_opened_ms: row.get(3)?,
            })
        })?;
        let mut out = Vec::new();
        for item in rows {
            out.push(item?);
        }
        Ok(out)
    }

    pub fn get_project(&self, project_id: &str) -> Result<Option<ProjectInfo>, StoreError> {
        let conn = self.conn.lock();
        conn.query_row(
            "SELECT id, name, path, last_opened_ms FROM projects WHERE id = ?1",
            params![project_id],
            |row| {
                Ok(ProjectInfo {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    path: row.get(2)?,
                    last_opened_ms: row.get(3)?,
                })
            },
        )
        .optional()
        .map_err(Into::into)
    }

    pub fn touch_project(&self, project_id: &str, now_ms: i64) -> Result<bool, StoreError> {
        let conn = self.conn.lock();
        let updated = conn.execute(
            "UPDATE projects SET last_opened_ms = ?2 WHERE id = ?1",
            params![project_id, now_ms],
        )?;
        Ok(updated > 0)
    }

    pub fn remove_project(&self, project_id: &str) -> Result<bool, StoreError> {
        let conn = self.conn.lock();
        conn.execute(
            "DELETE FROM layouts WHERE worktree_id IN (
                 SELECT id FROM worktree_meta WHERE project_id = ?1
             )",
            params![project_id],
        )?;
        conn.execute(
            "DELETE FROM worktree_meta WHERE project_id = ?1",
            params![project_id],
        )?;
        let deleted = conn.execute("DELETE FROM projects WHERE id = ?1", params![project_id])?;
        Ok(deleted > 0)
    }

    pub fn ensure_worktree_meta(
        &self,
        project_id: &str,
        default_label: &str,
        path: &str,
        now_ms: i64,
    ) -> Result<WorktreeMetaRecord, StoreError> {
        let conn = self.conn.lock();
        let new_id = Uuid::new_v4().to_string();
        conn.execute(
            "INSERT INTO worktree_meta (id, project_id, label, path, last_opened_ms)
             VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(path) DO UPDATE SET
               project_id = excluded.project_id,
               last_opened_ms = excluded.last_opened_ms",
            params![new_id, project_id, default_label, path, now_ms],
        )?;
        let rec = conn.query_row(
            "SELECT id, project_id, label, path, last_opened_ms
             FROM worktree_meta WHERE path = ?1",
            params![path],
            |row| {
                Ok(WorktreeMetaRecord {
                    id: row.get(0)?,
                    project_id: row.get(1)?,
                    label: row.get(2)?,
                    path: row.get(3)?,
                    last_opened_ms: row.get(4)?,
                })
            },
        )?;
        Ok(rec)
    }

    pub fn get_worktree_meta(
        &self,
        worktree_id: &str,
    ) -> Result<Option<WorktreeMetaRecord>, StoreError> {
        let conn = self.conn.lock();
        conn.query_row(
            "SELECT id, project_id, label, path, last_opened_ms
             FROM worktree_meta WHERE id = ?1",
            params![worktree_id],
            |row| {
                Ok(WorktreeMetaRecord {
                    id: row.get(0)?,
                    project_id: row.get(1)?,
                    label: row.get(2)?,
                    path: row.get(3)?,
                    last_opened_ms: row.get(4)?,
                })
            },
        )
        .optional()
        .map_err(Into::into)
    }

    pub fn rename_worktree_label(
        &self,
        worktree_id: &str,
        label: &str,
    ) -> Result<bool, StoreError> {
        let conn = self.conn.lock();
        let updated = conn.execute(
            "UPDATE worktree_meta SET label = ?2 WHERE id = ?1",
            params![worktree_id, label],
        )?;
        Ok(updated > 0)
    }

    pub fn delete_worktree_meta(&self, worktree_id: &str) -> Result<bool, StoreError> {
        let conn = self.conn.lock();
        conn.execute(
            "DELETE FROM layouts WHERE worktree_id = ?1",
            params![worktree_id],
        )?;
        let deleted = conn.execute(
            "DELETE FROM worktree_meta WHERE id = ?1",
            params![worktree_id],
        )?;
        Ok(deleted > 0)
    }

    pub fn save_layout(&self, worktree_id: &str, layout_json: &str) -> Result<(), StoreError> {
        let conn = self.conn.lock();
        conn.execute(
            "INSERT INTO layouts (worktree_id, layout_json)
             VALUES (?1, ?2)
             ON CONFLICT(worktree_id) DO UPDATE SET layout_json = excluded.layout_json",
            params![worktree_id, layout_json],
        )?;
        Ok(())
    }

    pub fn get_layout(&self, worktree_id: &str) -> Result<Option<String>, StoreError> {
        let conn = self.conn.lock();
        conn.query_row(
            "SELECT layout_json FROM layouts WHERE worktree_id = ?1",
            params![worktree_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(Into::into)
    }

    pub fn list_layouts(&self) -> Result<std::collections::HashMap<String, String>, StoreError> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare("SELECT worktree_id, layout_json FROM layouts")?;
        let rows = stmt.query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?;
        let mut map = std::collections::HashMap::new();
        for item in rows {
            let (k, v) = item?;
            map.insert(k, v);
        }
        Ok(map)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn config_round_trip_and_db_wal() {
        let dir = tempdir().expect("tempdir");
        let cfg_path = dir.path().join("config.toml");
        let cfg = load_or_create_config(&cfg_path).expect("create config");
        assert_eq!(cfg, AppConfig::default());

        let db_path = dir.path().join("state.sqlite");
        let conn = open_state_db(&db_path).expect("open db");
        let mode: String = conn
            .pragma_query_value(None, "journal_mode", |row| row.get(0))
            .expect("query journal mode");
        assert_eq!(mode.to_lowercase(), "wal");
    }

    #[test]
    fn persists_recent_first_projects_and_worktree_labels() {
        let store = StateStore::open_in_memory().expect("in-memory store");
        let p1 = store
            .upsert_project("alpha", "/repos/alpha", 100)
            .expect("p1");
        let p2 = store
            .upsert_project("beta", "/repos/beta", 200)
            .expect("p2");

        let ordered = store.list_projects().expect("list projects");
        assert_eq!(ordered[0].id, p2.id);
        assert_eq!(ordered[1].id, p1.id);

        // Re-opening alpha bumps it to first.
        let p1_again = store
            .upsert_project("alpha", "/repos/alpha", 300)
            .expect("reopen p1");
        assert_eq!(p1_again.id, p1.id);
        let ordered = store.list_projects().expect("list projects again");
        assert_eq!(ordered[0].id, p1.id);

        // Worktree custom label persists across metadata refresh calls.
        let wt = store
            .ensure_worktree_meta(&p1.id, "feat/one", "/wt/feat-one", 300)
            .expect("wt meta");
        assert!(store
            .rename_worktree_label(&wt.id, "Agent Fix")
            .expect("rename"));
        let refreshed = store
            .ensure_worktree_meta(&p1.id, "ignored-default", "/wt/feat-one", 400)
            .expect("refresh wt meta");
        assert_eq!(refreshed.id, wt.id);
        assert_eq!(refreshed.label, "Agent Fix");

        store
            .save_layout(&wt.id, r#"{"tabs":[]}"#)
            .expect("save layout");
        assert_eq!(
            store.get_layout(&wt.id).expect("get layout").as_deref(),
            Some(r#"{"tabs":[]}"#)
        );
        assert_eq!(store.list_layouts().expect("list layouts").len(), 1);

        assert!(store.remove_project(&p1.id).expect("remove project"));
        assert!(store
            .get_worktree_meta(&wt.id)
            .expect("meta gone")
            .is_none());
        assert!(store.get_layout(&wt.id).expect("layout cleaned").is_none());
    }
}
