//! OS-backed voice API keys and readers for records created by earlier builds.

use keel_auth::{Error, Secret};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

const LEGACY_SERVICE: &str = "keel.provider_secrets";
const KEYCHAIN_PREFIX: &str = "keychain-v2:";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProviderSecretStatus {
    pub key: String,
    pub configured: bool,
    pub hint: Option<String>,
    pub protection: String,
}

pub(crate) fn is_current(record: &str) -> bool {
    record.starts_with(KEYCHAIN_PREFIX)
}

pub(crate) fn save(secret: &Secret) -> Result<String, Error> {
    let account = format!("voice:{}", Uuid::new_v4());
    keel_auth::save(&account, secret)?;
    Ok(format!("{KEYCHAIN_PREFIX}{account}"))
}

pub(crate) fn load(record: &str) -> Result<Option<Secret>, Error> {
    if let Some(account) = record.strip_prefix(KEYCHAIN_PREFIX) {
        return keel_auth::load(account);
    }
    if let Some(account) = record.strip_prefix("keyring:") {
        return keel_auth::load_from(LEGACY_SERVICE, account);
    }
    if let Some(protected) = record.strip_prefix("dpapi:") {
        return load_dpapi(protected);
    }
    let previous = record.strip_prefix("plain:").unwrap_or(record);
    Ok(Some(Secret::new(previous.to_owned())))
}

pub(crate) fn delete(record: &str) -> Result<(), Error> {
    if let Some(account) = record.strip_prefix(KEYCHAIN_PREFIX) {
        keel_auth::delete(account)?;
    } else if let Some(account) = record.strip_prefix("keyring:") {
        keel_auth::delete_from(LEGACY_SERVICE, account)?;
    }
    Ok(())
}

pub(crate) fn hint(secret: &str) -> String {
    let length = secret.chars().count();
    let tail = secret.chars().skip(length.saturating_sub(4));
    if length <= 4 {
        "••••".to_owned()
    } else {
        "••••".chars().chain(tail).collect()
    }
}

#[cfg(windows)]
fn load_dpapi(protected: &str) -> Result<Option<Secret>, Error> {
    use zeroize::Zeroizing;

    let bytes =
        Zeroizing::new(engine_platform::dpapi::dpapi_unprotect(protected).ok_or(Error::Store)?);
    let text = std::str::from_utf8(&bytes).map_err(|_| Error::Store)?;
    Ok(Some(Secret::new(text.to_owned())))
}

#[cfg(not(windows))]
fn load_dpapi(_protected: &str) -> Result<Option<Secret>, Error> {
    Err(Error::Store)
}
