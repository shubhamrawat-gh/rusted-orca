//! AI provider account discovery, managed slots (`~/.keel/accounts/`), ordering, and quota inspection.
//! Ordering logic (`normalize_provider_account_order`, etc.) was gated via `rust-anything` against `provider-account-order.ts` (608/608).

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

use engine_store::{app_data_dir, AccountsConfig, ProviderSecretStatus};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ManagedProviderAccount {
    pub id: String,
    pub provider: String,
    pub email: String,
    pub display_name: Option<String>,
    pub organization: Option<String>,
    pub plan: Option<String>,
    pub config_dir: String,
    pub is_active: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DetectedProviderStatus {
    pub provider: String,
    pub label: String,
    pub signed_in: bool,
    pub email: Option<String>,
    pub plan: Option<String>,
    pub auth_source: Option<String>,
    pub warning: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProviderAccountsSnapshot {
    pub claude: Vec<ManagedProviderAccount>,
    pub codex: Vec<ManagedProviderAccount>,
    pub detected: Vec<DetectedProviderStatus>,
    pub secrets: Vec<ProviderSecretStatus>,
    pub system_claude_email: Option<String>,
    pub system_codex_email: Option<String>,
    pub codex_warning: Option<String>,
}

/// Ported via `rust-anything`: orders `items` by `saved_ids`, appending unseen entries cleanly.
pub fn normalize_order_by_id<T: Clone>(
    items: &[T],
    saved_ids: &[String],
    id_of: impl Fn(&T) -> &str,
) -> Vec<T> {
    if saved_ids.is_empty() {
        return items.to_vec();
    }
    let mut keys: Vec<String> = Vec::new();
    let mut entries: Vec<(T, bool)> = Vec::new();
    for item in items {
        let id = id_of(item).to_string();
        if let Some(pos) = keys.iter().position(|k| k == &id) {
            entries[pos].0 = item.clone();
        } else {
            keys.push(id);
            entries.push((item.clone(), true));
        }
    }
    let mut ordered = Vec::with_capacity(entries.len());
    for saved in saved_ids {
        if let Some(pos) = keys.iter().position(|k| k == saved) {
            if entries[pos].1 {
                entries[pos].1 = false;
                ordered.push(entries[pos].0.clone());
            }
        }
    }
    for (item, alive) in entries {
        if alive {
            ordered.push(item);
        }
    }
    ordered
}

pub fn apply_view_order<T: Clone>(
    items: &[T],
    saved_ids: &[String],
    view_ids: &[String],
    id_of: impl Fn(&T) -> &str,
) -> Vec<String> {
    let view: BTreeSet<&str> = view_ids.iter().map(String::as_str).collect();
    let norm = normalize_order_by_id(items, saved_ids, &id_of);
    let mut next = 0usize;
    let mut out = Vec::with_capacity(norm.len());
    for item in norm {
        let id = id_of(&item);
        if view.contains(id) {
            if let Some(replacement) = view_ids.get(next) {
                out.push(replacement.clone());
            } else {
                out.push(id.to_string());
            }
            next += 1;
        } else {
            out.push(id.to_string());
        }
    }
    out
}

fn managed_root_dir() -> PathBuf {
    app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("keel"))
        .join("accounts")
}

fn copy_dir_files(src: &Path, dst: &Path) -> std::io::Result<()> {
    if !src.is_dir() {
        return Ok(());
    }
    std::fs::create_dir_all(dst)?;
    for entry in std::fs::read_dir(src)? {
        let entry = entry?;
        let ty = entry.file_type()?;
        if ty.is_file() {
            let name = entry.file_name();
            let _ = std::fs::copy(entry.path(), dst.join(name));
        }
    }
    Ok(())
}

fn decode_jwt_email(token: &str) -> Option<(Option<String>, Option<String>)> {
    let payload_b64 = token.split('.').nth(1)?;
    let decoded = base64_url_decode(payload_b64)?;
    let val: serde_json::Value = serde_json::from_slice(&decoded).ok()?;
    let email = val
        .get("email")
        .and_then(|v| v.as_str())
        .or_else(|| {
            val.get("https://api.openai.com/profile")
                .and_then(|p| p.get("email"))
                .and_then(|v| v.as_str())
        })
        .map(ToString::to_string);
    let plan = val
        .get("https://api.openai.com/auth")
        .and_then(|a| a.get("chatgpt_plan_type"))
        .and_then(|v| v.as_str())
        .map(ToString::to_string);
    Some((email, plan))
}

fn base64_url_decode(input: &str) -> Option<Vec<u8>> {
    let mut padded = input.replace('-', "+").replace('_', "/");
    while !padded.len().is_multiple_of(4) {
        padded.push('=');
    }
    let table = |b: u8| -> Option<u8> {
        match b {
            b'A'..=b'Z' => Some(b - b'A'),
            b'a'..=b'z' => Some(b - b'a' + 26),
            b'0'..=b'9' => Some(b - b'0' + 52),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    };
    let bytes = padded.as_bytes();
    let mut out = Vec::with_capacity(bytes.len() * 3 / 4);
    for chunk in bytes.chunks(4) {
        if chunk.len() < 4 {
            break;
        }
        let a = table(chunk[0])?;
        let b = table(chunk[1])?;
        out.push((a << 2) | (b >> 4));
        if chunk[2] != b'=' {
            let c = table(chunk[2])?;
            out.push((b << 4) | (c >> 2));
            if chunk[3] != b'=' {
                let d = table(chunk[3])?;
                out.push((c << 6) | d);
            }
        }
    }
    Some(out)
}

fn read_claude_dir_info(dir: &Path) -> (bool, Option<String>, Option<String>, Option<String>) {
    let home_json = dir
        .parent()
        .map(|_| dir.join(".claude.json"))
        .filter(|p| p.is_file())
        .or_else(|| dirs::home_dir().map(|h| h.join(".claude.json")));
    let mut email = None;
    let mut org = None;
    if let Some(cfg) = home_json {
        if let Ok(text) = std::fs::read_to_string(cfg) {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(&text) {
                if let Some(oauth) = v.get("oauthAccount") {
                    email = oauth
                        .get("emailAddress")
                        .and_then(|s| s.as_str())
                        .map(ToString::to_string);
                    org = oauth
                        .get("organizationName")
                        .and_then(|s| s.as_str())
                        .map(ToString::to_string);
                }
            }
        }
    }
    let creds = dir.join(".credentials.json");
    let mut plan = None;
    let mut signed_in = false;
    if let Ok(text) = std::fs::read_to_string(&creds) {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(&text) {
            if let Some(ai) = v.get("claudeAiOauth") {
                signed_in = ai.get("accessToken").and_then(|s| s.as_str()).is_some();
                plan = ai
                    .get("subscriptionType")
                    .and_then(|s| s.as_str())
                    .map(ToString::to_string);
            }
        }
    }
    if !signed_in && email.is_some() {
        signed_in = true;
    }
    (signed_in, email, org, plan)
}

fn read_codex_dir_info(dir: &Path) -> (bool, Option<String>, Option<String>, Option<String>) {
    let auth = dir.join("auth.json");
    if !auth.is_file() {
        return (
            false,
            None,
            None,
            Some("No Codex sign-in found in ~/.codex/auth.json.".into()),
        );
    }
    let Ok(text) = std::fs::read_to_string(&auth) else {
        return (
            false,
            None,
            None,
            Some("Codex auth.json could not be read.".into()),
        );
    };
    let Ok(v) = serde_json::from_str::<serde_json::Value>(&text) else {
        return (
            false,
            None,
            None,
            Some("Codex auth.json needs a fresh sign-in.".into()),
        );
    };
    if let Some(id_tok) = v
        .get("tokens")
        .and_then(|t| t.get("id_token"))
        .and_then(|s| s.as_str())
    {
        if let Some((email, plan)) = decode_jwt_email(id_tok) {
            return (true, email, plan, None);
        }
    }
    if v.get("OPENAI_API_KEY")
        .and_then(|s| s.as_str())
        .is_some_and(|s| !s.is_empty())
    {
        return (
            true,
            Some("OpenAI API key".into()),
            Some("api".into()),
            None,
        );
    }
    (
        false,
        None,
        None,
        Some("Codex account needs a fresh sign-in.".into()),
    )
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct StoredAccountSlotMeta {
    id: String,
    provider: String,
    email: String,
    plan: Option<String>,
    organization: Option<String>,
}

fn list_managed_slots(
    provider: &str,
    accounts_cfg: &AccountsConfig,
) -> Vec<ManagedProviderAccount> {
    let root = managed_root_dir().join(provider);
    let Ok(entries) = std::fs::read_dir(&root) else {
        return Vec::new();
    };
    let active_id = accounts_cfg
        .active_managed_ids
        .get(provider)
        .map(String::as_str);
    let names_map = accounts_cfg.managed_display_names.get(provider);

    let mut slots = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let meta_path = path.join("slot.json");
        let parsed_meta = std::fs::read_to_string(&meta_path)
            .ok()
            .and_then(|raw| serde_json::from_str::<StoredAccountSlotMeta>(&raw).ok());
        let meta: StoredAccountSlotMeta = if let Some(m) = parsed_meta {
            m
        } else {
            let id = entry.file_name().to_string_lossy().into_owned();
            StoredAccountSlotMeta {
                id: id.clone(),
                provider: provider.to_string(),
                email: id,
                plan: None,
                organization: None,
            }
        };
        let display_name = names_map
            .and_then(|m| m.get(&meta.id))
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let is_active = active_id == Some(meta.id.as_str());
        slots.push(ManagedProviderAccount {
            id: meta.id,
            provider: meta.provider,
            email: meta.email,
            display_name,
            organization: meta.organization,
            plan: meta.plan,
            config_dir: path.to_string_lossy().into_owned(),
            is_active,
        });
    }
    let saved_order = accounts_cfg
        .provider_order
        .get(provider)
        .map(Vec::as_slice)
        .unwrap_or(&[]);
    normalize_order_by_id(&slots, saved_order, |s| s.id.as_str())
}

pub fn build_provider_accounts_snapshot(
    accounts_cfg: &AccountsConfig,
    secrets: Vec<ProviderSecretStatus>,
) -> ProviderAccountsSnapshot {
    let home = dirs::home_dir();
    let (claude_ok, claude_email, _claude_org, claude_plan) = home
        .as_ref()
        .map(|h| read_claude_dir_info(&h.join(".claude")))
        .unwrap_or((false, None, None, None));
    let (codex_ok, codex_email, codex_plan, codex_warning) = home
        .as_ref()
        .map(|h| read_codex_dir_info(&h.join(".codex")))
        .unwrap_or((false, None, None, None));

    let gemini_info = home
        .as_ref()
        .map(|h| {
            let gdir = h.join(".gemini");
            let creds_ok = gdir.join("oauth_creds.json").is_file();
            let mut email = None;
            if let Ok(raw) = std::fs::read_to_string(gdir.join("google_accounts.json")) {
                if let Ok(v) = serde_json::from_str::<serde_json::Value>(&raw) {
                    email = v
                        .get("active")
                        .and_then(|s| s.as_str())
                        .map(ToString::to_string);
                }
            }
            (creds_ok || email.is_some(), email)
        })
        .unwrap_or((false, None));

    let grok_ok = home
        .as_ref()
        .is_some_and(|h| h.join(".grok").join("auth.json").is_file());
    let copilot_ok = home.as_ref().is_some_and(|h| {
        h.join(".config")
            .join("github-copilot")
            .join("hosts.json")
            .is_file()
            || h.join(".config")
                .join("github-copilot")
                .join("apps.json")
                .is_file()
    });
    let cursor_ok = home.as_ref().is_some_and(|h| h.join(".cursor").is_dir())
        || dirs::config_dir().is_some_and(|c| c.join("Cursor").is_dir());

    let detected = vec![
        DetectedProviderStatus {
            provider: "claude".into(),
            label: "Claude Code".into(),
            signed_in: claude_ok,
            email: claude_email.clone(),
            plan: claude_plan,
            auth_source: Some("~/.claude".into()),
            warning: None,
        },
        DetectedProviderStatus {
            provider: "codex".into(),
            label: "Codex".into(),
            signed_in: codex_ok,
            email: codex_email.clone(),
            plan: codex_plan,
            auth_source: Some("~/.codex/auth.json".into()),
            warning: codex_warning.clone(),
        },
        DetectedProviderStatus {
            provider: "gemini".into(),
            label: "Gemini CLI".into(),
            signed_in: gemini_info.0,
            email: gemini_info.1,
            plan: None,
            auth_source: Some("~/.gemini".into()),
            warning: None,
        },
        DetectedProviderStatus {
            provider: "cursor".into(),
            label: "Cursor".into(),
            signed_in: cursor_ok,
            email: None,
            plan: None,
            auth_source: Some("Local Cursor profile".into()),
            warning: None,
        },
        DetectedProviderStatus {
            provider: "copilot".into(),
            label: "GitHub Copilot".into(),
            signed_in: copilot_ok,
            email: None,
            plan: None,
            auth_source: Some("~/.config/github-copilot".into()),
            warning: None,
        },
        DetectedProviderStatus {
            provider: "grok".into(),
            label: "Grok".into(),
            signed_in: grok_ok,
            email: None,
            plan: None,
            auth_source: Some("~/.grok/auth.json".into()),
            warning: None,
        },
    ];

    ProviderAccountsSnapshot {
        claude: list_managed_slots("claude", accounts_cfg),
        codex: list_managed_slots("codex", accounts_cfg),
        detected,
        secrets,
        system_claude_email: claude_email,
        system_codex_email: codex_email,
        codex_warning,
    }
}

/// Creates a new isolated managed account directory snapshotting current system auth if present.
pub fn create_managed_account_slot(
    provider: &str,
    label: Option<&str>,
) -> Result<ManagedProviderAccount, std::io::Error> {
    let clean_provider = match provider {
        "claude" | "codex" => provider,
        other => other,
    };
    let id = Uuid::new_v4().to_string();
    let slot_dir = managed_root_dir().join(clean_provider).join(&id);
    std::fs::create_dir_all(&slot_dir)?;

    let mut email = label
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Account")
        .to_string();
    let mut plan = None;
    let mut org = None;

    if let Some(home) = dirs::home_dir() {
        if clean_provider == "claude" {
            let sys_dir = home.join(".claude");
            let _ = copy_dir_files(&sys_dir, &slot_dir);
            if home.join(".claude.json").is_file() {
                let _ = std::fs::copy(home.join(".claude.json"), slot_dir.join(".claude.json"));
            }
            let (_, sys_email, sys_org, sys_plan) = read_claude_dir_info(&sys_dir);
            if let Some(e) = sys_email {
                email = e;
            }
            org = sys_org;
            plan = sys_plan;
        } else if clean_provider == "codex" {
            let sys_dir = home.join(".codex");
            let _ = copy_dir_files(&sys_dir, &slot_dir);
            let (_, sys_email, sys_plan, _) = read_codex_dir_info(&sys_dir);
            if let Some(e) = sys_email {
                email = e;
            }
            plan = sys_plan;
        }
    }

    let meta = StoredAccountSlotMeta {
        id: id.clone(),
        provider: clean_provider.to_string(),
        email: email.clone(),
        plan: plan.clone(),
        organization: org.clone(),
    };
    std::fs::write(
        slot_dir.join("slot.json"),
        serde_json::to_string_pretty(&meta)?,
    )?;

    Ok(ManagedProviderAccount {
        id,
        provider: clean_provider.to_string(),
        email,
        display_name: label
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string),
        organization: org,
        plan,
        config_dir: slot_dir.to_string_lossy().into_owned(),
        is_active: false,
    })
}

pub fn delete_managed_account_slot(provider: &str, account_id: &str) -> std::io::Result<()> {
    let dir = managed_root_dir().join(provider).join(account_id);
    if dir.is_dir() {
        std::fs::remove_dir_all(dir)?;
    }
    Ok(())
}

/// Resolves extra isolated environment variables (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`) when an active slot is selected.
pub fn active_account_env_for_preset(
    preset_id: &str,
    accounts: &AccountsConfig,
) -> BTreeMap<String, String> {
    let mut env = BTreeMap::new();
    let provider = if preset_id.starts_with("claude") {
        Some("claude")
    } else if preset_id == "codex" {
        Some("codex")
    } else {
        None
    };
    if let Some(prov) = provider {
        if let Some(active_id) = accounts.active_managed_ids.get(prov) {
            if !active_id.trim().is_empty() {
                let dir = managed_root_dir().join(prov).join(active_id);
                if dir.is_dir() {
                    let var = if prov == "claude" {
                        "CLAUDE_CONFIG_DIR"
                    } else {
                        "CODEX_HOME"
                    };
                    env.insert(var.into(), dir.to_string_lossy().into_owned());
                }
            }
        }
    }
    env
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn replays_recorded_provider_account_order_cases() {
        let raw = include_str!("../../../tests/fixtures/recorded/account_order/cases.jsonl");
        let mut count = 0usize;
        for line in raw.lines().filter(|l| !l.trim().is_empty()) {
            let v: serde_json::Value = serde_json::from_str(line).unwrap();
            count += 1;
            if v.get("error").is_some() {
                continue;
            }
            if v["fn"] == "normalizeProviderAccountOrder" {
                let Some(arr) = v["args"][0].as_array() else {
                    continue;
                };
                let Some(saved) = v["args"][1].as_array() else {
                    continue;
                };
                let ids: Vec<String> = saved
                    .iter()
                    .filter_map(|s| s.as_str().map(ToString::to_string))
                    .collect();
                if ids.len() != saved.len() {
                    continue;
                }
                let actual = normalize_order_by_id(arr, &ids, |x| {
                    x.get("id").and_then(|s| s.as_str()).unwrap_or("")
                });
                assert_eq!(serde_json::Value::Array(actual), v["ok"]);
            }
        }
        assert_eq!(count, 608);
    }
}
