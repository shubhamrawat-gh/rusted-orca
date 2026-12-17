//! Cross-platform child-process environment resolution:
//! - Windows: merges process `PATH` with HKCU/HKLM registry `Path` (expanding `%VAR%`) plus common CLI bin folders.
//! - Unix: merges process `PATH` with user login-shell `PATH` (probed once) and standard CLI folders.
//!
//! Leaves agent-specific variables such as `CODEX_HOME` untouched unless explicitly configured.

use std::collections::HashSet;
use std::ffi::OsString;
use std::path::PathBuf;

/// Returns the augmented `PATH` value combining process `PATH`, OS-configured user/system `PATH`,
/// and standard user CLI installation directories.
pub fn real_user_path_os() -> OsString {
    let dirs = real_user_path_dirs();
    std::env::join_paths(dirs).unwrap_or_else(|_| std::env::var_os("PATH").unwrap_or_default())
}

/// Returns ordered, deduplicated `PATH` directories for the current user environment.
pub fn real_user_path_dirs() -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();

    let mut push_dir = |dir: PathBuf| {
        if dir.as_os_str().is_empty() {
            return;
        }
        #[cfg(windows)]
        let key = dir.to_string_lossy().to_ascii_lowercase();
        #[cfg(not(windows))]
        let key = dir.to_string_lossy().into_owned();
        if seen.insert(key) {
            dirs.push(dir);
        }
    };

    // Use the matching installer CLI inside Keel without editing the user's PATH.
    #[cfg(windows)]
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            let bin = parent.join("bin");
            if bin.join("keel.exe").is_file() {
                push_dir(bin);
            }
        }
    }

    if let Some(proc_path) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&proc_path) {
            push_dir(dir);
        }
    }

    for dir in platform_user_and_system_path_dirs() {
        push_dir(dir);
    }

    for dir in standard_cli_dirs() {
        push_dir(dir);
    }

    dirs
}

/// Builds clean base environment overrides (`PATH`, `HOME`/`USERPROFILE`, `TERM`, `COLORTERM`)
/// for GUI-spawned terminals and agents without mutating `CODEX_HOME`.
pub fn build_child_base_env() -> Vec<(String, String)> {
    let mut env = Vec::new();
    let path_str = real_user_path_os().to_string_lossy().into_owned();
    if !path_str.is_empty() {
        env.push(("PATH".into(), path_str));
    }

    #[cfg(windows)]
    {
        let user_profile = std::env::var("USERPROFILE").ok().or_else(|| {
            let drive = std::env::var("HOMEDRIVE").ok()?;
            let path = std::env::var("HOMEPATH").ok()?;
            Some(format!("{drive}{path}"))
        });
        if let Some(ref profile) = user_profile {
            if std::env::var_os("USERPROFILE").is_none() {
                env.push(("USERPROFILE".into(), profile.clone()));
            }
            if std::env::var_os("HOME").is_none() {
                env.push(("HOME".into(), profile.clone()));
            }
        }
    }

    #[cfg(not(windows))]
    {
        if std::env::var_os("HOME").is_none() {
            if let Some(home) = std::env::var_os("HOME") {
                env.push(("HOME".into(), home.to_string_lossy().into_owned()));
            }
        }
    }

    env.push(("TERM".into(), "xterm-256color".into()));
    env.push(("COLORTERM".into(), "truecolor".into()));
    env
}

#[cfg(windows)]
fn standard_cli_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Some(profile) = std::env::var_os("USERPROFILE").map(PathBuf::from) {
        dirs.push(profile.join(".local").join("bin"));
        dirs.push(profile.join(".bun").join("bin"));
        dirs.push(profile.join(".cargo").join("bin"));
        dirs.push(profile.join("scoop").join("shims"));
    }
    if let Some(appdata) = std::env::var_os("APPDATA").map(PathBuf::from) {
        dirs.push(appdata.join("npm"));
    }
    if let Some(local) = std::env::var_os("LOCALAPPDATA").map(PathBuf::from) {
        dirs.push(local.join("pnpm"));
        dirs.push(local.join("cursor-agent"));
        dirs.push(
            local
                .join("Programs")
                .join("OpenAI")
                .join("Codex")
                .join("bin"),
        );
        dirs.push(
            local
                .join("Programs")
                .join("cursor")
                .join("resources")
                .join("app")
                .join("bin"),
        );
    }
    let nodejs_dir = PathBuf::from(r"C:\Program Files\nodejs");
    if nodejs_dir.is_dir() {
        dirs.push(nodejs_dir);
    }
    dirs
}

#[cfg(not(windows))]
fn standard_cli_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Some(home) = std::env::var_os("HOME").map(PathBuf::from) {
        dirs.push(home.join(".local").join("bin"));
        dirs.push(home.join(".cargo").join("bin"));
        dirs.push(home.join(".bun").join("bin"));
        dirs.push(home.join(".npm-global").join("bin"));
    }
    for sys_dir in ["/opt/homebrew/bin", "/usr/local/bin"] {
        let p = PathBuf::from(sys_dir);
        if p.is_dir() {
            dirs.push(p);
        }
    }
    dirs
}

#[cfg(windows)]
fn platform_user_and_system_path_dirs() -> Vec<PathBuf> {
    use windows_sys::Win32::System::Registry::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};

    let mut out = Vec::new();
    for (root, subkey) in [
        (HKEY_CURRENT_USER, "Environment"),
        (
            HKEY_LOCAL_MACHINE,
            r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment",
        ),
    ] {
        if let Some(raw_path) = read_registry_string(root, subkey, "Path") {
            let expanded = expand_windows_env(&raw_path);
            for dir in std::env::split_paths(&OsString::from(expanded)) {
                if !dir.as_os_str().is_empty() {
                    out.push(dir);
                }
            }
        }
    }
    out
}

#[cfg(windows)]
fn read_registry_string(
    root: windows_sys::Win32::System::Registry::HKEY,
    subkey: &str,
    value_name: &str,
) -> Option<String> {
    use windows_sys::Win32::Foundation::ERROR_SUCCESS;
    use windows_sys::Win32::System::Registry::{
        RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, KEY_READ, REG_EXPAND_SZ, REG_SZ,
    };

    struct RegKeyGuard(HKEY);
    impl Drop for RegKeyGuard {
        fn drop(&mut self) {
            if !self.0.is_null() {
                // SAFETY: `self.0` is an open registry key handle returned by `RegOpenKeyExW`.
                unsafe {
                    RegCloseKey(self.0);
                }
            }
        }
    }

    let mut subkey_w: Vec<u16> = subkey.encode_utf16().chain(std::iter::once(0)).collect();
    let val_w: Vec<u16> = value_name
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();
    let mut hkey: HKEY = std::ptr::null_mut();

    // SAFETY: `subkey_w` is NUL-terminated UTF-16 and `hkey` receives the opened handle.
    let open_rc = unsafe { RegOpenKeyExW(root, subkey_w.as_ptr(), 0, KEY_READ, &mut hkey) };
    if open_rc != ERROR_SUCCESS || hkey.is_null() {
        return None;
    }
    let _guard = RegKeyGuard(hkey);
    let _ = &mut subkey_w;

    let mut reg_type: u32 = 0;
    let mut byte_len: u32 = 0;
    // SAFETY: Query required buffer size for `val_w`.
    let size_rc = unsafe {
        RegQueryValueExW(
            hkey,
            val_w.as_ptr(),
            std::ptr::null(),
            &mut reg_type,
            std::ptr::null_mut(),
            &mut byte_len,
        )
    };
    if size_rc != ERROR_SUCCESS
        || byte_len == 0
        || (reg_type != REG_SZ && reg_type != REG_EXPAND_SZ)
    {
        return None;
    }

    let word_len = (byte_len as usize).div_ceil(2);
    let mut buf: Vec<u16> = vec![0; word_len];
    let mut actual_bytes = (buf.len() * 2) as u32;
    // SAFETY: `buf` holds `actual_bytes` writable bytes for `RegQueryValueExW`.
    let read_rc = unsafe {
        RegQueryValueExW(
            hkey,
            val_w.as_ptr(),
            std::ptr::null(),
            &mut reg_type,
            buf.as_mut_ptr().cast(),
            &mut actual_bytes,
        )
    };
    if read_rc != ERROR_SUCCESS {
        return None;
    }
    let valid_words = (actual_bytes as usize) / 2;
    let slice = &buf[..valid_words.min(buf.len())];
    let trimmed_len = slice.iter().position(|&c| c == 0).unwrap_or(slice.len());
    Some(String::from_utf16_lossy(
        &slice[..trimmed_words_or_len(trimmed_len)],
    ))
}

#[cfg(windows)]
fn trimmed_words_or_len(n: usize) -> usize {
    n
}

#[cfg(windows)]
fn expand_windows_env(input: &str) -> String {
    use windows_sys::Win32::System::Environment::ExpandEnvironmentStringsW;

    let src: Vec<u16> = input.encode_utf16().chain(std::iter::once(0)).collect();
    // SAFETY: Pass null destination with size 0 to query required UTF-16 length.
    let needed = unsafe { ExpandEnvironmentStringsW(src.as_ptr(), std::ptr::null_mut(), 0) };
    if needed == 0 {
        return input.to_string();
    }
    let mut dst = vec![0u16; needed as usize];
    // SAFETY: `dst` has capacity `needed` UTF-16 code units.
    let written = unsafe { ExpandEnvironmentStringsW(src.as_ptr(), dst.as_mut_ptr(), needed) };
    if written == 0 {
        return input.to_string();
    }
    let len = dst.iter().position(|&c| c == 0).unwrap_or(dst.len());
    String::from_utf16_lossy(&dst[..len])
}

#[cfg(not(windows))]
fn platform_user_and_system_path_dirs() -> Vec<PathBuf> {
    use std::sync::OnceLock;
    static LOGIN_PATH_DIRS: OnceLock<Vec<PathBuf>> = OnceLock::new();
    LOGIN_PATH_DIRS
        .get_or_init(|| {
            let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".into());
            let Ok(out) = std::process::Command::new(&shell)
                .args(["-lc", "printf %s \"$PATH\""])
                .output()
            else {
                return Vec::new();
            };
            if !out.status.success() {
                return Vec::new();
            }
            let raw = String::from_utf8_lossy(&out.stdout);
            std::env::split_paths(&OsString::from(raw.as_ref())).collect()
        })
        .clone()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_deduplicated_real_user_path_and_preserves_codex_home() {
        let dirs = real_user_path_dirs();
        assert!(!dirs.is_empty());
        let base_env = build_child_base_env();
        assert!(base_env.iter().any(|(k, _)| k == "TERM"));
        assert!(base_env.iter().any(|(k, _)| k == "COLORTERM"));
        assert!(!base_env.iter().any(|(k, _)| k == "CODEX_HOME"));
    }

    #[cfg(windows)]
    #[test]
    fn expands_windows_environment_strings() {
        let expanded = expand_windows_env("%SystemRoot%\\System32");
        assert!(
            !expanded.contains("%SystemRoot%"),
            "expected SystemRoot expansion, got: {expanded}"
        );
    }
}
