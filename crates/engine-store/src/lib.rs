#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used))]

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use thiserror::Error;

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
pub struct AppConfig {
    pub theme: ThemeMode,
    pub font_family: String,
    pub font_size: u16,
    pub scrollback_cap_bytes: usize,
    pub notifications_muted: bool,
    pub default_shell: Option<String>,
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
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let cfg = AppConfig::default();
        let text = toml::to_string_pretty(&cfg)?;
        std::fs::write(path, text)?;
        return Ok(cfg);
    }
    let raw = std::fs::read_to_string(path)?;
    Ok(toml::from_str(&raw)?)
}

pub fn open_state_db(path: &Path) -> Result<rusqlite::Connection, StoreError> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let conn = rusqlite::Connection::open(path)?;
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.pragma_update(None, "synchronous", "NORMAL")?;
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
    Ok(conn)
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
}
