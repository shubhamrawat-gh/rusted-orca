//! Process hardening helpers adapted from `codex-rs/process-hardening`:
//! - Disable core dumps (`RLIMIT_CORE = 0`)
//! - Disable ptrace / debugger attach on release Unix builds (`PR_SET_DUMPABLE`, `PT_DENY_ATTACH`)
//! - Strip dangerous dynamic linker loader env vars (`LD_*` / `DYLD_*`)

#[cfg(unix)]
use std::ffi::OsString;

#[cfg(unix)]
use std::os::unix::ffi::OsStrExt;

/// Applies OS process hardening on release binaries (skipped in debug builds or when
/// `KEEL_ALLOW_DEBUGGER` is set so developer tooling and tests stay attachable).
pub fn pre_main_hardening() {
    if cfg!(debug_assertions) || std::env::var_os("KEEL_ALLOW_DEBUGGER").is_some() {
        return;
    }

    #[cfg(any(target_os = "linux", target_os = "android"))]
    pre_main_hardening_linux();

    #[cfg(target_os = "macos")]
    pre_main_hardening_macos();

    #[cfg(any(target_os = "freebsd", target_os = "openbsd", target_os = "netbsd"))]
    pre_main_hardening_bsd();

    #[cfg(windows)]
    pre_main_hardening_windows();
}

#[cfg(any(target_os = "linux", target_os = "android"))]
fn pre_main_hardening_linux() {
    // SAFETY: `prctl(PR_SET_DUMPABLE, 0)` marks the process non-dumpable.
    if unsafe { libc::prctl(libc::PR_SET_DUMPABLE, 0, 0, 0, 0) } != 0 {
        tracing::warn!(
            error = %std::io::Error::last_os_error(),
            "prctl(PR_SET_DUMPABLE, 0) failed"
        );
    }
    set_core_file_size_limit_to_zero();
    remove_env_vars_with_prefix(b"LD_");
}

#[cfg(any(target_os = "freebsd", target_os = "openbsd", target_os = "netbsd"))]
fn pre_main_hardening_bsd() {
    set_core_file_size_limit_to_zero();
    remove_env_vars_with_prefix(b"LD_");
}

#[cfg(target_os = "macos")]
fn pre_main_hardening_macos() {
    // SAFETY: `ptrace(PT_DENY_ATTACH, 0, null, 0)` prevents debugger attach on macOS.
    if unsafe { libc::ptrace(libc::PT_DENY_ATTACH, 0, std::ptr::null_mut(), 0) } == -1 {
        tracing::warn!(
            error = %std::io::Error::last_os_error(),
            "ptrace(PT_DENY_ATTACH) failed"
        );
    }
    set_core_file_size_limit_to_zero();
    remove_env_vars_with_prefix(b"DYLD_");
}

#[cfg(unix)]
fn set_core_file_size_limit_to_zero() {
    let rlim = libc::rlimit {
        rlim_cur: 0,
        rlim_max: 0,
    };
    // SAFETY: `rlim` is an initialized `libc::rlimit` struct valid for the call.
    if unsafe { libc::setrlimit(libc::RLIMIT_CORE, &rlim) } != 0 {
        tracing::warn!(
            error = %std::io::Error::last_os_error(),
            "setrlimit(RLIMIT_CORE) failed"
        );
    }
}

#[cfg(windows)]
fn pre_main_hardening_windows() {}

#[cfg(unix)]
fn remove_env_vars_with_prefix(prefix: &[u8]) {
    for key in env_keys_with_prefix(std::env::vars_os(), prefix) {
        // SAFETY: Called early during single-threaded startup before spawning worker threads.
        unsafe {
            std::env::remove_var(key);
        }
    }
}

#[cfg(any(unix, test))]
fn env_keys_with_prefix<I>(vars: I, prefix: &[u8]) -> Vec<std::ffi::OsString>
where
    I: IntoIterator<Item = (std::ffi::OsString, std::ffi::OsString)>,
{
    vars.into_iter()
        .filter_map(|(key, _)| {
            #[cfg(unix)]
            let matches = key.as_os_str().as_bytes().starts_with(prefix);
            #[cfg(not(unix))]
            let matches = key.to_string_lossy().as_bytes().starts_with(prefix);
            matches.then_some(key)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::env_keys_with_prefix;
    use std::ffi::OsString;

    #[test]
    fn filters_matching_loader_env_prefixes() {
        let vars = vec![
            (OsString::from("PATH"), OsString::from("/usr/bin")),
            (OsString::from("LD_PRELOAD"), OsString::from("/tmp/lib.so")),
            (OsString::from("DYLD_INSERT_LIBRARIES"), OsString::from("1")),
        ];
        let ld = env_keys_with_prefix(vars.clone(), b"LD_");
        assert_eq!(ld, vec![OsString::from("LD_PRELOAD")]);
        let dyld = env_keys_with_prefix(vars, b"DYLD_");
        assert_eq!(dyld, vec![OsString::from("DYLD_INSERT_LIBRARIES")]);
    }
}
