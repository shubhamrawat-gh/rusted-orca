//! Repository `core.fsmonitor` safety probe adapted from `codex-rs/git-utils/src/fsmonitor.rs`.
//! Prevents arbitrary repo-local `core.fsmonitor` hook scripts from executing when Keel
//! inspects an untrusted repository, while preserving Git's built-in `fsmonitor--daemon`.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;

use parking_lot::Mutex;

static SUPPORTS_BUILTIN_DAEMON: OnceLock<bool> = OnceLock::new();
static REPO_FSMONITOR_CACHE: OnceLock<Mutex<HashMap<PathBuf, Option<&'static str>>>> =
    OnceLock::new();

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FsmonitorOverride {
    Disable,
    EnableBuiltinDaemon,
}

impl FsmonitorOverride {
    pub const fn as_config_arg(self) -> &'static str {
        match self {
            Self::Disable => "core.fsmonitor=false",
            Self::EnableBuiltinDaemon => "core.fsmonitor=true",
        }
    }
}

/// Evaluates whether a repo-local `core.fsmonitor` config value must be overridden.
pub fn resolve_fsmonitor_override(
    local_value: Option<&str>,
    supports_builtin_daemon: bool,
) -> Option<FsmonitorOverride> {
    let raw = local_value?.trim();
    if raw.is_empty() || raw.eq_ignore_ascii_case("false") {
        return None;
    }
    if raw.eq_ignore_ascii_case("true") {
        return if supports_builtin_daemon {
            Some(FsmonitorOverride::EnableBuiltinDaemon)
        } else {
            Some(FsmonitorOverride::Disable)
        };
    }
    // Any non-boolean value configures an external hook executable; disable it for safety.
    Some(FsmonitorOverride::Disable)
}

/// Returns a `-c core.fsmonitor=...` override argument when the repository sets a custom
/// `core.fsmonitor` hook or uses `true` without built-in daemon support.
pub fn detect_fsmonitor_override(repo_dir: &Path) -> Option<&'static str> {
    let cache = REPO_FSMONITOR_CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    let key = repo_dir.to_path_buf();
    if let Some(cached) = cache.lock().get(&key).copied() {
        return cached;
    }

    let supports_daemon = git_supports_builtin_daemon();
    let probe = raw_git_command(Some(repo_dir))
        .args(["config", "--local", "--get", "core.fsmonitor"])
        .output();

    let Ok(output) = probe else {
        return None;
    };

    // Git exits with code 1 when the key is unset; other non-zero codes mean `repo_dir`
    // is not initialized as a Git repo yet (or unreadable), so skip caching transient errors.
    let status_code = output.status.code();
    let (resolved, should_cache) = if output.status.success() {
        let value = String::from_utf8_lossy(&output.stdout);
        let override_cfg = resolve_fsmonitor_override(Some(value.as_ref()), supports_daemon)
            .map(|o| o.as_config_arg());
        (override_cfg, true)
    } else if status_code == Some(1) {
        (None, true)
    } else {
        (None, false)
    };

    if should_cache {
        let mut guard = cache.lock();
        if guard.len() > 256 {
            guard.clear();
        }
        guard.insert(key, resolved);
    }
    resolved
}

fn git_supports_builtin_daemon() -> bool {
    *SUPPORTS_BUILTIN_DAEMON.get_or_init(|| {
        let Ok(out) = raw_git_command(None)
            .args(["version", "--build-options"])
            .output()
        else {
            return false;
        };
        if !out.status.success() {
            return false;
        }
        let text = String::from_utf8_lossy(&out.stdout);
        parse_build_options_supports_daemon(&text)
    })
}

pub fn parse_build_options_supports_daemon(build_options: &str) -> bool {
    build_options
        .lines()
        .any(|line| line.contains("fsmonitor--daemon"))
}

fn raw_git_command(repo_dir: Option<&Path>) -> Command {
    let mut cmd = Command::new("git");
    if let Some(dir) = repo_dir {
        cmd.arg("-C").arg(dir);
    }
    cmd.env("GIT_TERMINAL_PROMPT", "0");
    cmd.env("GIT_OPTIONAL_LOCKS", "0");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn overrides_untrusted_fsmonitor_hook_and_preserves_builtin_daemon() {
        assert_eq!(resolve_fsmonitor_override(None, true), None);
        assert_eq!(resolve_fsmonitor_override(Some("false"), true), None);
        assert_eq!(
            resolve_fsmonitor_override(Some("true"), true),
            Some(FsmonitorOverride::EnableBuiltinDaemon)
        );
        assert_eq!(
            resolve_fsmonitor_override(Some("true"), false),
            Some(FsmonitorOverride::Disable)
        );
        assert_eq!(
            resolve_fsmonitor_override(Some("./evil-fsmonitor-hook.sh"), true),
            Some(FsmonitorOverride::Disable)
        );
    }

    #[test]
    fn parses_git_version_build_options_for_daemon_feature() {
        let modern = "git version 2.47.0\nfeature flags: fsmonitor--daemon\n";
        let legacy = "git version 2.34.0\n";
        assert!(parse_build_options_supports_daemon(modern));
        assert!(!parse_build_options_supports_daemon(legacy));
    }
}
