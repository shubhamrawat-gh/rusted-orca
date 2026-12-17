//! API-key credentials kept in the operating system credential store.

use zeroize::Zeroizing;

pub type Secret = Zeroizing<String>;

const MAX_KEY_BYTES: usize = 2_048;
const SERVICE: &str = "keel.api_keys";

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("The OS credential store is unavailable or rejected the operation")]
    Store,
    #[error("An API key must be nonempty, at most {MAX_KEY_BYTES} bytes, and contain no whitespace or control characters")]
    InvalidKey,
}

pub fn validate(secret: Secret) -> Result<Secret, Error> {
    if secret.is_empty()
        || secret.len() > MAX_KEY_BYTES
        || !secret.bytes().all(|byte| byte.is_ascii_graphic())
    {
        return Err(Error::InvalidKey);
    }
    Ok(secret)
}

#[cfg(any(
    windows,
    target_os = "macos",
    target_os = "linux",
    target_os = "freebsd",
    target_os = "openbsd"
))]
mod native {
    use super::{Error, Secret};

    fn entry(service: &str, account: &str) -> Result<keyring::Entry, Error> {
        keyring::Entry::new(service, account).map_err(|_| Error::Store)
    }

    pub fn load(service: &str, account: &str) -> Result<Option<Secret>, Error> {
        match entry(service, account)?.get_password() {
            Ok(secret) => Ok(Some(Secret::new(secret))),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(_) => Err(Error::Store),
        }
    }

    pub fn save(service: &str, account: &str, secret: &Secret) -> Result<(), Error> {
        entry(service, account)?
            .set_password(secret)
            .map_err(|_| Error::Store)
    }

    pub fn delete(service: &str, account: &str) -> Result<bool, Error> {
        match entry(service, account)?.delete_credential() {
            Ok(()) => Ok(true),
            Err(keyring::Error::NoEntry) => Ok(false),
            Err(_) => Err(Error::Store),
        }
    }
}

#[cfg(not(any(
    windows,
    target_os = "macos",
    target_os = "linux",
    target_os = "freebsd",
    target_os = "openbsd"
)))]
mod native {
    use super::{Error, Secret};

    pub fn load(_service: &str, _account: &str) -> Result<Option<Secret>, Error> {
        Err(Error::Store)
    }

    pub fn save(_service: &str, _account: &str, _secret: &Secret) -> Result<(), Error> {
        Err(Error::Store)
    }

    pub fn delete(_service: &str, _account: &str) -> Result<bool, Error> {
        Err(Error::Store)
    }
}

pub fn load(account: &str) -> Result<Option<Secret>, Error> {
    native::load(SERVICE, account)
}

pub fn save(account: &str, secret: &Secret) -> Result<(), Error> {
    native::save(SERVICE, account, secret)
}

pub fn delete(account: &str) -> Result<bool, Error> {
    native::delete(SERVICE, account)
}

pub fn load_from(service: &str, account: &str) -> Result<Option<Secret>, Error> {
    native::load(service, account)
}

pub fn delete_from(service: &str, account: &str) -> Result<bool, Error> {
    native::delete(service, account)
}
