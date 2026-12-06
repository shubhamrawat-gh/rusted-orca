//! OS-backed secret storage helpers:
//! - Windows: native CurrentUser DPAPI via `engine_platform::dpapi` (zero subprocess spawning)
//! - macOS/Linux/BSD: OS keyring / Secret Service via `keyring` (`apple-native` / pure-Rust `zbus`)
//! - Headless/sandbox fallback: explicit `unsealed` indicator so secrets are never dropped silently.

use std::fmt;

use serde::{Deserialize, Serialize};
use thiserror::Error;
use zeroize::Zeroize;

pub const KEYRING_SERVICE_NAME: &str = "keel.provider_secrets";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProviderSecretStatus {
    pub key: String,
    pub configured: bool,
    pub hint: Option<String>,
    pub protection: String,
}

#[derive(Clone)]
pub struct SealedSecretRecord {
    pub stored_value: String,
    pub protection: String,
    pub hint: String,
}

impl fmt::Debug for SealedSecretRecord {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("SealedSecretRecord")
            .field("stored_value", &"[REDACTED]")
            .field("protection", &self.protection)
            .field("hint", &self.hint)
            .finish()
    }
}

#[derive(Debug, Error)]
pub enum KeyringStoreError {
    #[error("os keyring unavailable on this platform or session")]
    Unavailable,
    #[error("keyring operation failed: {0}")]
    Backend(String),
}

/// Abstract OS credential backend so tests can validate `keyring:` sealing logic
/// portably across hosts without requiring an interactive keyring daemon.
pub trait KeyringStore: Send + Sync {
    fn load(&self, service: &str, account: &str) -> Result<Option<String>, KeyringStoreError>;
    fn save(&self, service: &str, account: &str, value: &str) -> Result<(), KeyringStoreError>;
    fn delete(&self, service: &str, account: &str) -> Result<bool, KeyringStoreError>;
}

#[derive(Debug, Default, Clone, Copy)]
pub struct DefaultKeyringStore;

#[cfg(any(
    target_os = "macos",
    target_os = "linux",
    target_os = "freebsd",
    target_os = "openbsd"
))]
impl KeyringStore for DefaultKeyringStore {
    fn load(&self, service: &str, account: &str) -> Result<Option<String>, KeyringStoreError> {
        let entry = keyring::Entry::new(service, account)
            .map_err(|e| KeyringStoreError::Backend(e.to_string()))?;
        match entry.get_password() {
            Ok(secret) => Ok(Some(secret)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(err) => Err(KeyringStoreError::Backend(err.to_string())),
        }
    }

    fn save(&self, service: &str, account: &str, value: &str) -> Result<(), KeyringStoreError> {
        let entry = keyring::Entry::new(service, account)
            .map_err(|e| KeyringStoreError::Backend(e.to_string()))?;
        entry
            .set_password(value)
            .map_err(|e| KeyringStoreError::Backend(e.to_string()))
    }

    fn delete(&self, service: &str, account: &str) -> Result<bool, KeyringStoreError> {
        let entry = keyring::Entry::new(service, account)
            .map_err(|e| KeyringStoreError::Backend(e.to_string()))?;
        match entry.delete_credential() {
            Ok(()) => Ok(true),
            Err(keyring::Error::NoEntry) => Ok(false),
            Err(err) => Err(KeyringStoreError::Backend(err.to_string())),
        }
    }
}

#[cfg(not(any(
    target_os = "macos",
    target_os = "linux",
    target_os = "freebsd",
    target_os = "openbsd"
)))]
impl KeyringStore for DefaultKeyringStore {
    fn load(&self, _service: &str, _account: &str) -> Result<Option<String>, KeyringStoreError> {
        Err(KeyringStoreError::Unavailable)
    }

    fn save(&self, _service: &str, _account: &str, _value: &str) -> Result<(), KeyringStoreError> {
        Err(KeyringStoreError::Unavailable)
    }

    fn delete(&self, _service: &str, _account: &str) -> Result<bool, KeyringStoreError> {
        Err(KeyringStoreError::Unavailable)
    }
}

fn mask_secret_hint(raw: &str) -> String {
    let trimmed = raw.trim();
    let chars: Vec<char> = trimmed.chars().collect();
    if chars.len() <= 4 {
        return "••••".to_string();
    }
    if chars.len() <= 10 {
        let tail: String = chars[chars.len() - 3..].iter().collect();
        return format!("••••{tail}");
    }
    let head: String = chars[..4].iter().collect();
    let tail: String = chars[chars.len() - 4..].iter().collect();
    format!("{head}••••{tail}")
}

/// Seals a secret with Windows CurrentUser DPAPI when available; never drops secrets silently.
pub fn seal_secret(plaintext: &str) -> SealedSecretRecord {
    seal_secret_with_keyring(None, plaintext, &DefaultKeyringStore)
}

/// Seals a secret keyed by `secret_key` using native OS DPAPI or keyring when available.
pub fn seal_secret_for_key(secret_key: &str, plaintext: &str) -> SealedSecretRecord {
    seal_secret_with_keyring(Some(secret_key), plaintext, &DefaultKeyringStore)
}

pub fn seal_secret_with_keyring(
    secret_key: Option<&str>,
    plaintext: &str,
    keyring: &dyn KeyringStore,
) -> SealedSecretRecord {
    let hint = mask_secret_hint(plaintext);

    #[cfg(windows)]
    if let Some(protected_b64) = dpapi_protect_windows(plaintext) {
        return SealedSecretRecord {
            stored_value: format!("dpapi:{protected_b64}"),
            protection: "dpapi".to_string(),
            hint,
        };
    }

    if let Some(account) = secret_key {
        if keyring
            .save(KEYRING_SERVICE_NAME, account, plaintext)
            .is_ok()
        {
            return SealedSecretRecord {
                stored_value: format!("keyring:{account}"),
                protection: "keyring".to_string(),
                hint,
            };
        }
    }

    SealedSecretRecord {
        stored_value: format!("plain:{plaintext}"),
        protection: "unsealed".to_string(),
        hint,
    }
}

pub fn unseal_secret(stored_value: &str) -> Option<String> {
    unseal_secret_with_keyring(stored_value, &DefaultKeyringStore)
}

pub fn unseal_secret_with_keyring(
    stored_value: &str,
    keyring: &dyn KeyringStore,
) -> Option<String> {
    if let Some(raw) = stored_value.strip_prefix("plain:") {
        return Some(raw.to_string());
    }
    if let Some(account) = stored_value.strip_prefix("keyring:") {
        return keyring.load(KEYRING_SERVICE_NAME, account).ok().flatten();
    }
    if let Some(b64) = stored_value.strip_prefix("dpapi:") {
        #[cfg(windows)]
        {
            return dpapi_unprotect_windows(b64);
        }
        #[cfg(not(windows))]
        {
            let _ = b64;
            return None;
        }
    }
    Some(stored_value.to_string())
}

pub fn cleanup_sealed_secret(stored_value: &str) {
    cleanup_sealed_secret_with_keyring(stored_value, &DefaultKeyringStore);
}

pub fn cleanup_sealed_secret_with_keyring(stored_value: &str, keyring: &dyn KeyringStore) {
    if let Some(account) = stored_value.strip_prefix("keyring:") {
        let _ = keyring.delete(KEYRING_SERVICE_NAME, account);
    }
}

#[cfg(windows)]
fn dpapi_protect_windows(plaintext: &str) -> Option<String> {
    engine_platform::dpapi::dpapi_protect(plaintext.as_bytes())
}

#[cfg(windows)]
fn dpapi_unprotect_windows(b64: &str) -> Option<String> {
    let mut bytes = engine_platform::dpapi::dpapi_unprotect(b64)?;
    let result = String::from_utf8(bytes.clone()).ok();
    bytes.zeroize();
    result
}

pub fn default_protection_label() -> &'static str {
    #[cfg(windows)]
    {
        "dpapi"
    }
    #[cfg(any(
        target_os = "macos",
        target_os = "linux",
        target_os = "freebsd",
        target_os = "openbsd"
    ))]
    {
        "keyring"
    }
    #[cfg(not(any(
        windows,
        target_os = "macos",
        target_os = "linux",
        target_os = "freebsd",
        target_os = "openbsd"
    )))]
    {
        "unsealed"
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;
    use std::sync::Mutex;

    use super::*;

    #[derive(Default)]
    struct MockKeyringStore {
        entries: Mutex<HashMap<(String, String), String>>,
        fail_save: bool,
    }

    impl KeyringStore for MockKeyringStore {
        fn load(&self, service: &str, account: &str) -> Result<Option<String>, KeyringStoreError> {
            let guard = self
                .entries
                .lock()
                .map_err(|_| KeyringStoreError::Backend("poisoned".to_string()))?;
            Ok(guard
                .get(&(service.to_string(), account.to_string()))
                .cloned())
        }

        fn save(&self, service: &str, account: &str, value: &str) -> Result<(), KeyringStoreError> {
            if self.fail_save {
                return Err(KeyringStoreError::Unavailable);
            }
            let mut guard = self
                .entries
                .lock()
                .map_err(|_| KeyringStoreError::Backend("poisoned".to_string()))?;
            guard.insert(
                (service.to_string(), account.to_string()),
                value.to_string(),
            );
            Ok(())
        }

        fn delete(&self, service: &str, account: &str) -> Result<bool, KeyringStoreError> {
            let mut guard = self
                .entries
                .lock()
                .map_err(|_| KeyringStoreError::Backend("poisoned".to_string()))?;
            Ok(guard
                .remove(&(service.to_string(), account.to_string()))
                .is_some())
        }
    }

    #[test]
    fn unseals_and_cleans_up_keyring_records_portably() {
        let mock = MockKeyringStore::default();
        mock.save(KEYRING_SERVICE_NAME, "openai_api_key", "sk-test-123456")
            .expect("save mock secret");
        assert_eq!(
            unseal_secret_with_keyring("keyring:openai_api_key", &mock).as_deref(),
            Some("sk-test-123456")
        );
        cleanup_sealed_secret_with_keyring("keyring:openai_api_key", &mock);
        assert_eq!(
            unseal_secret_with_keyring("keyring:openai_api_key", &mock),
            None
        );
    }

    #[test]
    fn falls_back_to_plain_when_keyring_and_dpapi_unavailable() {
        let failing = MockKeyringStore {
            fail_save: true,
            ..Default::default()
        };
        #[cfg(not(windows))]
        {
            let sealed = seal_secret_with_keyring(Some("k"), "secret-value", &failing);
            assert_eq!(sealed.protection, "unsealed");
            assert_eq!(sealed.stored_value, "plain:secret-value");
        }
        #[cfg(windows)]
        {
            let sealed = seal_secret_with_keyring(Some("k"), "secret-value", &failing);
            assert_eq!(sealed.protection, "dpapi");
            assert_eq!(
                unseal_secret_with_keyring(&sealed.stored_value, &failing).as_deref(),
                Some("secret-value")
            );
        }
    }
}
