#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used))]

pub mod redacted;
pub mod secrets;

use std::collections::BTreeMap;
use std::io::Write;
use std::path::{Path, PathBuf};

use engine_protocol::{AgentPreset, ProjectInfo};
use parking_lot::Mutex;
pub use redacted::RedactedString;
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
pub use secrets::ProviderSecretStatus;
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
    #[error(transparent)]
    Credential(#[from] keel_auth::Error),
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
    pub dictation: String,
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
            dictation: "Alt+Space".into(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct AgentsConfig {
    pub default_surface: String,
    pub default_agent: String,
    pub disabled_agents: Vec<String>,
    pub permission_default: String,
    pub permission_overrides: BTreeMap<String, String>,
    pub cmd_overrides: BTreeMap<String, String>,
    pub default_args: BTreeMap<String, String>,
    pub default_env: BTreeMap<String, BTreeMap<String, String>>,
    pub status_hooks_enabled: bool,
    pub check_cli_updates: bool,
    pub claude_subagent_navigation: bool,
    pub workspace_trust_enabled: bool,
    pub codex_share_history: bool,
    pub codex_terminal_isolation: bool,
    pub codex_shared_server_warning: bool,
    pub auto_generate_tab_titles: bool,
    pub delete_agent_history_with_workspace: bool,
    pub computer_awake_mode: String,
    pub prompt_cache_timer_enabled: bool,
    pub prompt_cache_ttl_ms: u64,
    pub local_runtime: String,
    pub wsl_distro: Option<String>,
}

impl Default for AgentsConfig {
    fn default() -> Self {
        Self {
            default_surface: "terminal".into(),
            default_agent: "auto".into(),
            disabled_agents: Vec::new(),
            permission_default: "ask".into(),
            permission_overrides: BTreeMap::new(),
            cmd_overrides: BTreeMap::new(),
            default_args: BTreeMap::new(),
            default_env: BTreeMap::new(),
            status_hooks_enabled: true,
            check_cli_updates: true,
            claude_subagent_navigation: true,
            workspace_trust_enabled: true,
            codex_share_history: false,
            codex_terminal_isolation: true,
            codex_shared_server_warning: true,
            auto_generate_tab_titles: true,
            delete_agent_history_with_workspace: false,
            computer_awake_mode: "off".into(),
            prompt_cache_timer_enabled: false,
            prompt_cache_ttl_ms: 300_000,
            local_runtime: "windows-host".into(),
            wsl_distro: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct AccountsConfig {
    pub automatic_switching: bool,
    pub local_runtime: String,
    pub wsl_distro: Option<String>,
    pub provider_order: BTreeMap<String, Vec<String>>,
    pub active_managed_ids: BTreeMap<String, String>,
    pub managed_display_names: BTreeMap<String, BTreeMap<String, String>>,
    pub claude_usage_polling: bool,
    pub claude_switch_running_sessions: String,
    pub minimax_endpoint: String,
    pub minimax_group_id: String,
    pub minimax_usage_models: String,
    pub opencode_workspace_id: String,
    pub zcode_plan_site: String,
}

impl Default for AccountsConfig {
    fn default() -> Self {
        Self {
            automatic_switching: false,
            local_runtime: "auto".into(),
            wsl_distro: None,
            provider_order: BTreeMap::new(),
            active_managed_ids: BTreeMap::new(),
            managed_display_names: BTreeMap::new(),
            claude_usage_polling: true,
            claude_switch_running_sessions: "ask".into(),
            minimax_endpoint: "overseas".into(),
            minimax_group_id: String::new(),
            minimax_usage_models: String::new(),
            opencode_workspace_id: String::new(),
            zcode_plan_site: "zai".into(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct OrchestrationConfig {
    pub nested_worker_max_depth: u32,
    pub worker_auto_release_enabled: bool,
    pub coordinator_approvals_enabled: bool,
}

impl Default for OrchestrationConfig {
    fn default() -> Self {
        Self {
            nested_worker_max_depth: 4,
            worker_auto_release_enabled: true,
            coordinator_approvals_enabled: false,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct VoiceDictationTerm {
    pub term: String,
    pub heard_as: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct VoiceConfig {
    pub enabled: bool,
    pub mode: String,
    pub model_source: String,
    pub stt_model: String,
    pub dictation_language: String,
    pub microphone_device_id: Option<String>,
    pub microphone_device_label: Option<String>,
    pub stop_after_silence_seconds: Option<u32>,
    pub remove_filler_words: bool,
    pub dictation_repo_name_hint: bool,
    pub dictation_terms: Vec<VoiceDictationTerm>,
    pub ai_cleanup: bool,
    pub ai_cleanup_agent: Option<String>,
    pub ai_cleanup_consent_agent: Option<String>,
    pub ai_cleanup_instructions: String,
    pub dictation_correction_word: String,
    pub speech_gpu: String,
    pub unload_model_after_minutes: Option<i32>,
    pub openai_compatible_base_url: String,
    pub openai_compatible_model: String,
}

impl Default for VoiceConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            mode: "auto".into(),
            model_source: "local".into(),
            stt_model: "parakeet-tdt-0.6b-v3-int8".into(),
            dictation_language: "auto".into(),
            microphone_device_id: None,
            microphone_device_label: None,
            stop_after_silence_seconds: Some(60),
            remove_filler_words: true,
            dictation_repo_name_hint: true,
            dictation_terms: Vec::new(),
            ai_cleanup: false,
            ai_cleanup_agent: Some("claude".into()),
            ai_cleanup_consent_agent: None,
            ai_cleanup_instructions: String::new(),
            dictation_correction_word: "scratch that".into(),
            speech_gpu: "auto".into(),
            unload_model_after_minutes: Some(15),
            openai_compatible_base_url: String::new(),
            openai_compatible_model: String::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct OnboardingConfig {
    pub completed_steps: Vec<String>,
    pub dismissed_sidebar_prompt: bool,
    pub workspace_setup_script: String,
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
    pub terminal_right_click_action: String,
    pub terminal_copy_on_select: bool,
    pub terminal_confirm_multiline_paste: bool,
    pub keybindings: KeybindingsConfig,
    pub agent_presets: Vec<AgentPreset>,
    pub agents: AgentsConfig,
    pub accounts: AccountsConfig,
    pub orchestration: OrchestrationConfig,
    pub voice: VoiceConfig,
    pub onboarding: OnboardingConfig,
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
            terminal_right_click_action: "menu".into(),
            terminal_copy_on_select: false,
            terminal_confirm_multiline_paste: true,
            keybindings: KeybindingsConfig::default(),
            agent_presets: Vec::new(),
            agents: AgentsConfig::default(),
            accounts: AccountsConfig::default(),
            orchestration: OrchestrationConfig::default(),
            voice: VoiceConfig::default(),
            onboarding: OnboardingConfig::default(),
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
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("config.toml");
    let tmp_path = path.with_file_name(format!(".{file_name}.tmp.{}", Uuid::new_v4()));
    let write_result = (|| -> Result<(), StoreError> {
        let mut tmp_file = std::fs::File::create(&tmp_path)?;
        tmp_file.write_all(text.as_bytes())?;
        tmp_file.sync_all()?;
        drop(tmp_file);
        std::fs::rename(&tmp_path, path)?;
        Ok(())
    })();
    if write_result.is_err() {
        let _ = std::fs::remove_file(&tmp_path);
    }
    write_result
}

fn init_schema(conn: &Connection) -> Result<(), StoreError> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS projects (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            path TEXT NOT NULL UNIQUE,
            last_opened_ms INTEGER NOT NULL,
            kind TEXT NOT NULL DEFAULT 'git'
        );
        CREATE TABLE IF NOT EXISTS worktree_meta (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL,
            label TEXT NOT NULL,
            path TEXT NOT NULL UNIQUE,
            last_opened_ms INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS hub_records (
            scope TEXT NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL,
            title TEXT NOT NULL, body TEXT NOT NULL, updated INTEGER NOT NULL,
            PRIMARY KEY(scope,kind,id)
        );
        CREATE INDEX IF NOT EXISTS hub_recent ON hub_records(scope,kind,updated DESC);
        CREATE TABLE IF NOT EXISTS layouts (
            worktree_id TEXT PRIMARY KEY,
            layout_json TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS provider_secrets (
            secret_key TEXT PRIMARY KEY,
            stored_value TEXT NOT NULL,
            protection TEXT NOT NULL,
            hint TEXT NOT NULL,
            updated_ms INTEGER NOT NULL
        );",
    )?;
    ensure_projects_kind_column(conn)?;
    Ok(())
}

fn ensure_projects_kind_column(conn: &Connection) -> Result<(), StoreError> {
    let mut stmt = conn.prepare("PRAGMA table_info(projects)")?;
    let cols = stmt.query_map([], |row| row.get::<_, String>(1))?;
    let mut has_kind = false;
    for col in cols {
        if col?.eq_ignore_ascii_case("kind") {
            has_kind = true;
            break;
        }
    }
    if !has_kind {
        conn.execute(
            "ALTER TABLE projects ADD COLUMN kind TEXT NOT NULL DEFAULT 'git'",
            [],
        )?;
    }
    Ok(())
}

pub fn open_state_db(path: &Path) -> Result<Connection, StoreError> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let conn = Connection::open(path)?;
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.pragma_update(None, "secure_delete", true)?;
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
        kind: &str,
        now_ms: i64,
    ) -> Result<ProjectInfo, StoreError> {
        let conn = self.conn.lock();
        let new_id = Uuid::new_v4().to_string();
        let norm_kind = if kind == "folder" { "folder" } else { "git" };
        conn.execute(
            "INSERT INTO projects (id, name, path, kind, last_opened_ms)
             VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(path) DO UPDATE SET
               name = excluded.name,
               kind = excluded.kind,
               last_opened_ms = excluded.last_opened_ms",
            params![new_id, name, path, norm_kind, now_ms],
        )?;
        let project = conn.query_row(
            "SELECT id, name, path, last_opened_ms, kind FROM projects WHERE path = ?1",
            params![path],
            |row| {
                Ok(ProjectInfo {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    path: row.get(2)?,
                    last_opened_ms: row.get(3)?,
                    kind: row.get(4)?,
                })
            },
        )?;
        Ok(project)
    }

    pub fn list_projects(&self) -> Result<Vec<ProjectInfo>, StoreError> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            "SELECT id, name, path, last_opened_ms, kind
             FROM projects
             ORDER BY last_opened_ms DESC, name ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(ProjectInfo {
                id: row.get(0)?,
                name: row.get(1)?,
                path: row.get(2)?,
                last_opened_ms: row.get(3)?,
                kind: row.get(4)?,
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
            "SELECT id, name, path, last_opened_ms, kind FROM projects WHERE id = ?1",
            params![project_id],
            |row| {
                Ok(ProjectInfo {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    path: row.get(2)?,
                    last_opened_ms: row.get(3)?,
                    kind: row.get(4)?,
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

    pub fn hub_save(&self, scope:&str, kind:&str, id:&str, title:&str, body:&str) -> Result<(), StoreError> {
        let conn=self.conn.lock();
        conn.execute("INSERT INTO hub_records VALUES (?1,?2,?3,?4,?5,CAST(unixepoch('subsec')*1000 AS INTEGER))
        ON CONFLICT(scope,kind,id) DO UPDATE SET title=excluded.title, body=excluded.body, updated=excluded.updated",
        params![scope,kind,id,title,body])?;
        Ok(())
    }

    pub fn hub_get(&self, scope:&str, kind:&str, id:&str) -> Result<Option<String>, StoreError> {
        Ok(self.conn.lock().query_row("SELECT body FROM hub_records WHERE scope=?1 AND kind=?2 AND id=?3",
            params![scope,kind,id],|r|r.get(0)).optional()?)
    }

    pub fn hub_delete(&self, scope:&str, kind:&str, id:&str) -> Result<(), StoreError> {
        self.conn.lock().execute("DELETE FROM hub_records WHERE scope=?1 AND kind=?2 AND id=?3",params![scope,kind,id])?;
        Ok(())
    }

    // Only small task and mail records include bodies in list views.
    pub fn hub_list(&self, scope:&str, kind:&str) -> Result<Vec<(String,String,i64,String)>, StoreError> {
        let conn=self.conn.lock();
        let mut query=conn.prepare("SELECT id,title,updated,CASE WHEN kind IN ('task','mail') THEN body ELSE '' END
            FROM hub_records WHERE scope=?1 AND kind=?2 ORDER BY updated DESC,rowid DESC LIMIT 100")?;
        let rows=query.query_map(params![scope,kind],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?)))?;
        Ok(rows.collect::<Result<Vec<_>,_>>()?)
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

    pub fn set_provider_secret(
        &self,
        key: &str,
        plaintext: &str,
        now_ms: i64,
    ) -> Result<ProviderSecretStatus, StoreError> {
        let secret = keel_auth::validate(keel_auth::Secret::new(plaintext.to_owned()))?;
        let hint = secrets::hint(&secret);
        let mut conn = self.conn.lock();
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let previous = provider_secret_record(&tx, key)?;
        let stored = secrets::save(&secret)?;
        let result = tx.execute(
            "INSERT INTO provider_secrets (secret_key, stored_value, protection, hint, updated_ms)
             VALUES (?1, ?2, 'keyring', ?3, ?4)
             ON CONFLICT(secret_key) DO UPDATE SET
               stored_value = excluded.stored_value,
               protection = excluded.protection,
               hint = excluded.hint,
               updated_ms = excluded.updated_ms",
            params![key, stored, hint, now_ms],
        ).and_then(|_| tx.commit());
        if let Err(error) = result {
            let _ = secrets::delete(&stored);
            return Err(error.into());
        }
        if let Some(previous) = previous {
            retire_secret_record(&conn, &previous);
        }
        Ok(ProviderSecretStatus {
            key: key.to_owned(),
            configured: true,
            hint: Some(hint),
            protection: "keyring".to_owned(),
        })
    }

    pub fn get_provider_secret(&self, key: &str) -> Result<Option<String>, StoreError> {
        let mut conn = self.conn.lock();
        let Some(current) = provider_secret_record(&conn, key)? else {
            return Ok(None);
        };
        if secrets::is_current(&current) {
            return Ok(secrets::load(&current)?.map(|secret| secret.to_string()));
        }

        // Re-read under a write transaction. Another Keel process may have updated the
        // row since the initial lookup, and a migration must never overwrite a new key.
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let Some(previous) = provider_secret_record(&tx, key)? else {
            return Ok(None);
        };
        let Some(secret) = secrets::load(&previous)? else {
            return Ok(None);
        };
        if !secrets::is_current(&previous) {
            let stored = secrets::save(&secret)?;
            let result = tx.execute(
                "UPDATE provider_secrets SET stored_value = ?1, protection = 'keyring', hint = ?2
                 WHERE secret_key = ?3",
                params![stored, secrets::hint(&secret), key],
            ).and_then(|_| tx.commit());
            if let Err(error) = result {
                let _ = secrets::delete(&stored);
                return Err(error.into());
            }
            retire_secret_record(&conn, &previous);
        }
        Ok(Some(secret.to_string()))
    }

    pub fn get_provider_secret_redacted(
        &self,
        key: &str,
    ) -> Result<Option<RedactedString>, StoreError> {
        Ok(self.get_provider_secret(key)?.map(RedactedString::new))
    }

    pub fn delete_provider_secret(&self, key: &str) -> Result<bool, StoreError> {
        let mut conn = self.conn.lock();
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let Some(previous) = provider_secret_record(&tx, key)? else {
            return Ok(false);
        };
        secrets::delete(&previous)?;
        let deleted = tx.execute(
            "DELETE FROM provider_secrets WHERE secret_key = ?1",
            params![key],
        )?;
        tx.commit()?;
        checkpoint_legacy_secret(&conn, &previous);
        Ok(deleted > 0)
    }

    pub fn list_provider_secret_statuses(&self) -> Result<Vec<ProviderSecretStatus>, StoreError> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            "SELECT secret_key, hint, protection FROM provider_secrets ORDER BY secret_key ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(ProviderSecretStatus {
                key: row.get(0)?,
                configured: true,
                hint: Some(row.get(1)?),
                protection: row.get(2)?,
            })
        })?;
        let mut out = Vec::new();
        for item in rows {
            out.push(item?);
        }
        Ok(out)
    }
}

fn provider_secret_record(conn: &Connection, key: &str) -> rusqlite::Result<Option<String>> {
    conn.query_row(
        "SELECT stored_value FROM provider_secrets WHERE secret_key = ?1",
        params![key],
        |row| row.get(0),
    )
    .optional()
}

fn retire_secret_record(conn: &Connection, record: &str) {
    let _ = secrets::delete(record);
    checkpoint_legacy_secret(conn, record);
}

fn checkpoint_legacy_secret(conn: &Connection, record: &str) {
    if !secrets::is_current(record) {
        let _ = conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn hub_records_survive_restart_and_are_scoped() {
        let tmp = tempdir().unwrap();
        let path = tmp.path().join("hub.sqlite");
        {
            let db = StateStore::open(&path).unwrap();
            db.hub_save("first", "history", "turn", "Title", "original").unwrap();
            db.hub_save("first", "history", "turn", "Title", "updated").unwrap();
            db.hub_save("first", "task", "turn", "Title", "task").unwrap();
        }
        let db = StateStore::open(&path).unwrap();
        assert_eq!(db.hub_get("first","history","turn").unwrap().as_deref(), Some("updated"));
        assert!(db.hub_get("other","history","turn").unwrap().is_none());
        let rows = db.hub_list("first","history").unwrap();
        assert_eq!(rows.len(),1);
        assert!(rows[0].3.is_empty());
        db.hub_delete("first","history","turn").unwrap();
        assert!(db.hub_list("first","history").unwrap().is_empty());
        assert_eq!(db.hub_list("first","task").unwrap()[0].3,"task");
    }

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
            .upsert_project("alpha", "/repos/alpha", "git", 100)
            .expect("p1");
        let p2 = store
            .upsert_project("beta", "/repos/beta", "folder", 200)
            .expect("p2");

        let ordered = store.list_projects().expect("list projects");
        assert_eq!(ordered[0].id, p2.id);
        assert_eq!(ordered[0].kind, "folder");
        assert_eq!(ordered[1].id, p1.id);
        assert_eq!(ordered[1].kind, "git");

        // Re-opening alpha bumps it to first.
        let p1_again = store
            .upsert_project("alpha", "/repos/alpha", "git", 300)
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

    #[cfg(windows)]
    #[test]
    fn provider_secret_store_round_trips_and_cleans_up() {
        let store = StateStore::open_in_memory().expect("in-memory store");
        let status = store
            .set_provider_secret("openai_api_key", "sk-keel-native-dpapi-9999", 100)
            .expect("set provider secret");
        assert!(status.configured);
        assert_eq!(status.protection, "keyring");
        assert_eq!(
            store
                .get_provider_secret("openai_api_key")
                .expect("get secret")
                .as_deref(),
            Some("sk-keel-native-dpapi-9999")
        );
        let redacted = store
            .get_provider_secret_redacted("openai_api_key")
            .expect("get redacted")
            .expect("present");
        assert_eq!(format!("{redacted:?}"), "[REDACTED]");
        assert!(store
            .delete_provider_secret("openai_api_key")
            .expect("delete"));
        assert!(store
            .get_provider_secret("openai_api_key")
            .expect("gone")
            .is_none());
    }
    #[cfg(windows)]
    #[test]
    fn migrates_a_legacy_voice_key_to_credential_manager_on_first_read() {
        let store = StateStore::open_in_memory().expect("in-memory store");
        let key = "legacy_test";
        store
            .conn
            .lock()
            .execute(
                "INSERT INTO provider_secrets VALUES (?1, ?2, 'unsealed', 'old hint', 0)",
                rusqlite::params![key, "plain:fixture-migration-key"],
            )
            .expect("insert legacy record");
        assert_eq!(
            store.get_provider_secret(key).expect("migrate").as_deref(),
            Some("fixture-migration-key")
        );
        let record = provider_secret_record(&store.conn.lock(), key)
            .expect("read")
            .expect("present");
        assert!(secrets::is_current(&record));
        assert!(!record.contains("fixture-migration-key"));
        assert_eq!(
            store.list_provider_secret_statuses().expect("list")[0]
                .hint
                .as_deref(),
            Some("••••-key")
        );
        assert!(store
            .delete_provider_secret(key)
            .expect("remove temp credential"));
    }
}
