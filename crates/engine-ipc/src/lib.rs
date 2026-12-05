#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used))]

#[cfg(not(windows))]
use std::path::PathBuf;

use thiserror::Error;

#[derive(Debug, Error)]
pub enum IpcError {
    #[error("io error: {0}")]
    Io(#[from] std::io::Error),
    #[error("protocol error: {0}")]
    Protocol(#[from] engine_protocol::ProtocolError),
}

/// Platform-local IPC endpoint path (Windows named pipe or Unix domain socket).
pub fn default_endpoint_name() -> String {
    #[cfg(windows)]
    {
        let user = std::env::var("USERNAME").unwrap_or_else(|_| "user".into());
        format!(r"\\.\pipe\keel-{}", sanitize_component(&user))
    }
    #[cfg(not(windows))]
    {
        let base = std::env::var_os("XDG_RUNTIME_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(std::env::temp_dir);
        let user = std::env::var("USER").unwrap_or_else(|_| "user".into());
        base.join(format!("keel-{}.sock", sanitize_component(&user)))
            .to_string_lossy()
            .into_owned()
    }
}

fn sanitize_component(input: &str) -> String {
    input
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn endpoint_name_is_non_empty() {
        let ep = default_endpoint_name();
        assert!(!ep.is_empty());
    }
}
