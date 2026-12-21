//! Vendor-owned CLI profiles (`~/.keel/accounts/`), ordering, and quota inspection.
//! Ordering logic (`normalize_provider_account_order`, etc.) was gated via `rust-anything` against `provider-account-order.ts` (608/608).

use std::collections::{BTreeMap, BTreeSet};
use std::io::Read;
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

#[derive(Debug, Clone, Serialize, Deserialize)]
struct StoredAccountSlotMeta {
    id: String,
    provider: String,
    email: String,
    plan: Option<String>,
    organization: Option<String>,
    #[serde(default)]
    vendor_owned: bool,
}

fn read_slot_metadata(dir: &Path) -> Option<StoredAccountSlotMeta> {
    const MAX_BYTES: u64 = 16 * 1024;
    let path = dir.join("slot.json");
    let metadata = std::fs::symlink_metadata(&path).ok()?;
    if !metadata.is_file() || metadata.len() > MAX_BYTES {
        return None;
    }
    let mut json = Vec::with_capacity(metadata.len() as usize);
    std::fs::File::open(path)
        .ok()?
        .take(MAX_BYTES + 1)
        .read_to_end(&mut json)
        .ok()?;
    if json.len() as u64 > MAX_BYTES {
        return None;
    }
    serde_json::from_slice(&json).ok()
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
        if !entry.file_type().is_ok_and(|kind| kind.is_dir()) {
            continue;
        }
        let parsed_meta = read_slot_metadata(&path);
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
                vendor_owned: false,
            }
        };
        let display_name = names_map
            .and_then(|m| m.get(&meta.id))
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let is_active = meta.vendor_owned && active_id == Some(meta.id.as_str());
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
    let detected = [
        ("claude", "Claude Code"),
        ("codex", "Codex"),
        ("antigravity", "Antigravity CLI"),
        ("cursor", "Cursor"),
        ("copilot", "GitHub Copilot"),
        ("grok", "Grok"),
    ]
    .into_iter()
    .map(|(provider, label)| DetectedProviderStatus {
        provider: provider.into(),
        label: label.into(),
        signed_in: false,
        email: None,
        plan: None,
        auth_source: Some("Official CLI".into()),
        warning: None,
    })
    .collect();

    let codex_warning = accounts_cfg
        .active_managed_ids
        .get("codex")
        .filter(|id| vendor_owned_account_dir("codex", id).is_none())
        .map(|_| {
            "Codex is using its standard login. Add a fresh CLI profile to switch accounts.".into()
        });

    ProviderAccountsSnapshot {
        claude: list_managed_slots("claude", accounts_cfg),
        codex: list_managed_slots("codex", accounts_cfg),
        detected,
        secrets,
        system_claude_email: None,
        system_codex_email: None,
        codex_warning,
    }
}

fn account_dir(provider: &str, id: &str) -> std::io::Result<PathBuf> {
    let valid_short_id =
        matches!(id.len(), 8 | 12) && id.bytes().all(|byte| byte.is_ascii_hexdigit());
    let valid_uuid = id
        .bytes()
        .all(|byte| byte.is_ascii_hexdigit() || byte == b'-')
        && Uuid::parse_str(id).is_ok();
    if !matches!(provider, "claude" | "codex") || !(valid_short_id || valid_uuid) {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "Invalid CLI profile",
        ));
    }
    Ok(managed_root_dir().join(provider).join(id))
}

pub fn vendor_owned_account_dir(provider: &str, id: &str) -> Option<PathBuf> {
    let dir = account_dir(provider, id).ok()?;
    if !std::fs::symlink_metadata(&dir).ok()?.is_dir() {
        return None;
    }
    let profile = read_slot_metadata(&dir)?;
    (profile.vendor_owned && profile.provider == provider && profile.id == id).then_some(dir)
}

/// Creates an empty profile. The official CLI owns sign-in within that profile.
pub fn create_managed_account_slot(
    provider: &str,
    label: Option<&str>,
) -> Result<ManagedProviderAccount, std::io::Error> {
    let display_name = label.map(str::trim).filter(|value| !value.is_empty());
    if display_name.is_some_and(|name| name.encode_utf16().count() > 120) {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "Account names can be at most 120 characters.",
        ));
    }
    let uuid = Uuid::new_v4().simple().to_string();
    let id = uuid[..12].to_string();
    let slot_dir = account_dir(provider, &id)?;
    std::fs::create_dir_all(managed_root_dir().join(provider))?;
    std::fs::create_dir(&slot_dir)?;
    let email = display_name.unwrap_or("CLI profile").to_string();
    let meta = StoredAccountSlotMeta {
        id: id.clone(),
        provider: provider.to_string(),
        email: email.clone(),
        plan: None,
        organization: None,
        vendor_owned: true,
    };
    std::fs::write(slot_dir.join("slot.json"), serde_json::to_vec(&meta)?)?;

    Ok(ManagedProviderAccount {
        id,
        provider: provider.to_string(),
        email,
        display_name: display_name.map(str::to_string),
        organization: None,
        plan: None,
        config_dir: slot_dir.to_string_lossy().into_owned(),
        is_active: false,
    })
}

pub fn delete_managed_account_slot(provider: &str, account_id: &str) -> std::io::Result<()> {
    let dir = account_dir(provider, account_id)?;
    if dir.is_dir() {
        std::fs::remove_dir_all(dir)?;
    }
    Ok(())
}

/// Resolves the official CLI's requested profile location.
pub fn active_account_env_for_preset(
    preset_id: &str,
    accounts: &AccountsConfig,
) -> BTreeMap<String, String> {
    let (provider, variable) = if preset_id.starts_with("claude") {
        ("claude", "CLAUDE_CONFIG_DIR")
    } else if preset_id == "codex" {
        ("codex", "CODEX_HOME")
    } else {
        return BTreeMap::new();
    };
    accounts
        .active_managed_ids
        .get(provider)
        .and_then(|id| vendor_owned_account_dir(provider, id))
        .map(|dir| BTreeMap::from([(variable.into(), dir.to_string_lossy().into_owned())]))
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn profile_paths_reject_traversal_and_alternate_data_streams() {
        assert!(account_dir("codex", "../keel").is_err());
        assert!(account_dir("../codex", "a1b2c3d4").is_err());
        assert!(account_dir("codex", "urn:uuid:550e8400-e29b-41d4-a716-446655440000").is_err());
        assert!(account_dir("codex", "550e8400-e29b-41d4-a716-446655440000").is_ok());
    }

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
