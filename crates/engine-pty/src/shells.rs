#[cfg(unix)]
use std::collections::HashSet;
use std::path::{Path, PathBuf};

use engine_protocol::ShellOption;

/// Returns whether `candidate` points to a real, non-zero-byte executable binary.
pub fn is_real_executable(candidate: &Path) -> bool {
    engine_protocol::is_real_executable(candidate)
}

fn find_in_path(binary_name: &str) -> Option<PathBuf> {
    for dir in engine_platform::real_user_path_dirs() {
        let candidate = dir.join(binary_name);
        if is_real_executable(&candidate) {
            return Some(candidate);
        }
    }
    None
}

/// Returns whether `program` already refers to an interactive shell executable so
/// `LaunchMode::ViaShell` never double-wraps a shell inside another shell.
pub fn is_shell_program(program: &str) -> bool {
    let trimmed = program.trim();
    if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("auto") {
        return true;
    }
    let stem = Path::new(trimmed)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(trimmed)
        .to_ascii_lowercase();
    matches!(
        stem.as_str(),
        "cmd" | "powershell" | "pwsh" | "bash" | "zsh" | "fish" | "sh" | "wsl"
    )
}

/// Resolves the host PowerShell binary for `LaunchMode::ViaShell` wrapping on Windows,
/// preferring `powershell.exe` / `pwsh.exe`.
#[cfg(windows)]
pub fn find_windows_wrapper_shell() -> Option<PathBuf> {
    let system_root = std::env::var_os("SystemRoot")
        .or_else(|| std::env::var_os("WINDIR"))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(r"C:\Windows"));
    let win_ps = system_root.join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
    if is_real_executable(&win_ps) {
        return Some(win_ps);
    }
    find_pwsh_windows()
}

/// Discovers selectable shells on the host OS, ordered with the default first.
pub fn detect_shells(preferred_id_or_path: Option<&str>) -> Vec<ShellOption> {
    let mut shells = detect_platform_shells();
    apply_default_selection(&mut shells, preferred_id_or_path);
    shells
}

/// Resolves a shell by id or path, falling back to the host default shell.
pub fn resolve_shell(requested: Option<&str>, preferred_default: Option<&str>) -> ShellOption {
    let shells = detect_shells(preferred_default);
    if let Some(req) = requested.map(str::trim).filter(|s| !s.is_empty()) {
        let lower = req.to_ascii_lowercase();
        if let Some(matched) = shells
            .iter()
            .find(|s| s.id.eq_ignore_ascii_case(&lower) || s.program.eq_ignore_ascii_case(req))
        {
            return matched.clone();
        }
        let req_path = PathBuf::from(req);
        if is_real_executable(&req_path) {
            let label = req_path
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("Shell")
                .to_string();
            return ShellOption {
                id: label.to_ascii_lowercase(),
                label,
                program: req_path.to_string_lossy().into_owned(),
                args: vec![],
                is_default: false,
            };
        }
    }

    if let Some(default_shell) = shells
        .iter()
        .find(|s| s.is_default)
        .or_else(|| shells.first())
    {
        return default_shell.clone();
    }

    fallback_shell()
}

fn apply_default_selection(shells: &mut [ShellOption], preferred: Option<&str>) {
    if shells.is_empty() {
        return;
    }
    if let Some(pref) = preferred.map(str::trim).filter(|s| !s.is_empty()) {
        let lower = pref.to_ascii_lowercase();
        if let Some(idx) = shells.iter().position(|s| {
            s.id.eq_ignore_ascii_case(&lower)
                || s.program.eq_ignore_ascii_case(pref)
                || Path::new(&s.program)
                    .file_name()
                    .and_then(|n| n.to_str())
                    .is_some_and(|n| n.eq_ignore_ascii_case(&lower))
        }) {
            for (i, shell) in shells.iter_mut().enumerate() {
                shell.is_default = i == idx;
            }
            return;
        }
    }
    for (i, shell) in shells.iter_mut().enumerate() {
        shell.is_default = i == 0;
    }
}

#[cfg(windows)]
fn detect_platform_shells() -> Vec<ShellOption> {
    let mut out = Vec::new();
    let system_root = std::env::var_os("SystemRoot")
        .or_else(|| std::env::var_os("WINDIR"))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(r"C:\Windows"));

    if let Some(pwsh) = find_pwsh_windows() {
        out.push(ShellOption {
            id: "pwsh".into(),
            label: "PowerShell 7".into(),
            program: pwsh.to_string_lossy().into_owned(),
            args: vec!["-NoLogo".into()],
            is_default: false,
        });
    }

    let win_ps = system_root.join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
    if is_real_executable(&win_ps) {
        out.push(ShellOption {
            id: "powershell".into(),
            label: "Windows PowerShell".into(),
            program: win_ps.to_string_lossy().into_owned(),
            args: vec!["-NoLogo".into()],
            is_default: false,
        });
    }

    let comspec = std::env::var_os("ComSpec")
        .or_else(|| std::env::var_os("COMSPEC"))
        .map(PathBuf::from)
        .filter(|p| is_real_executable(p))
        .unwrap_or_else(|| system_root.join(r"System32\cmd.exe"));
    if is_real_executable(&comspec) {
        out.push(ShellOption {
            id: "cmd".into(),
            label: "Command Prompt".into(),
            program: comspec.to_string_lossy().into_owned(),
            args: vec![],
            is_default: false,
        });
    }

    if let Some(git_bash) = find_git_bash_windows(&system_root) {
        out.push(ShellOption {
            id: "git-bash".into(),
            label: "Git Bash".into(),
            program: git_bash.to_string_lossy().into_owned(),
            args: vec!["--login".into(), "-i".into()],
            is_default: false,
        });
    }

    let wsl = system_root.join(r"System32\wsl.exe");
    if is_real_executable(&wsl) {
        out.push(ShellOption {
            id: "wsl".into(),
            label: "WSL".into(),
            program: wsl.to_string_lossy().into_owned(),
            args: vec![],
            is_default: false,
        });
    }

    out
}

#[cfg(windows)]
fn find_pwsh_windows() -> Option<PathBuf> {
    let mut candidates = Vec::new();
    for env_key in ["ProgramFiles", "ProgramW6432", "ProgramFiles(x86)"] {
        if let Some(root) = std::env::var_os(env_key).map(PathBuf::from) {
            candidates.push(root.join(r"PowerShell\7\pwsh.exe"));
            candidates.push(root.join(r"PowerShell\7-preview\pwsh.exe"));
        }
    }
    if let Some(local_app) = std::env::var_os("LOCALAPPDATA").map(PathBuf::from) {
        candidates.push(local_app.join(r"Microsoft\PowerShell\7\pwsh.exe"));
    }
    if let Some(user_profile) = std::env::var_os("USERPROFILE").map(PathBuf::from) {
        candidates.push(user_profile.join(r"scoop\apps\pwsh\current\pwsh.exe"));
    }
    if let Some(from_path) = find_in_path("pwsh.exe") {
        candidates.push(from_path);
    }

    candidates.into_iter().find(|p| is_real_executable(p))
}

#[cfg(windows)]
fn find_git_bash_windows(system_root: &Path) -> Option<PathBuf> {
    let mut candidates = Vec::new();
    for env_key in ["ProgramFiles", "ProgramW6432", "ProgramFiles(x86)"] {
        if let Some(root) = std::env::var_os(env_key).map(PathBuf::from) {
            candidates.push(root.join(r"Git\bin\bash.exe"));
            candidates.push(root.join(r"Git\usr\bin\bash.exe"));
        }
    }
    if let Some(local_app) = std::env::var_os("LOCALAPPDATA").map(PathBuf::from) {
        candidates.push(local_app.join(r"Programs\Git\bin\bash.exe"));
    }

    let system32_bash = system_root
        .join(r"System32\bash.exe")
        .to_string_lossy()
        .to_ascii_lowercase();
    if let Some(from_path) = find_in_path("bash.exe") {
        let lower = from_path.to_string_lossy().to_ascii_lowercase();
        if lower != system32_bash {
            candidates.push(from_path);
        }
    }

    candidates.into_iter().find(|p| is_real_executable(p))
}

#[cfg(windows)]
fn fallback_shell() -> ShellOption {
    ShellOption {
        id: "cmd".into(),
        label: "Command Prompt".into(),
        program: r"C:\Windows\System32\cmd.exe".into(),
        args: vec![],
        is_default: true,
    }
}

#[cfg(unix)]
fn detect_platform_shells() -> Vec<ShellOption> {
    let mut out = Vec::new();
    let mut seen: HashSet<PathBuf> = HashSet::new();

    let mut push_if_valid = |path: PathBuf, label_override: Option<&str>| {
        if !is_real_executable(&path) {
            return;
        }
        let canonical = std::fs::canonicalize(&path).unwrap_or_else(|_| path.clone());
        if !seen.insert(canonical) {
            return;
        }
        let name = path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("sh")
            .to_string();
        let label = label_override
            .map(str::to_string)
            .unwrap_or_else(|| match name.as_str() {
                "zsh" => "Zsh".into(),
                "bash" => "Bash".into(),
                "fish" => "Fish".into(),
                "sh" => "POSIX sh".into(),
                other => other.to_string(),
            });
        out.push(ShellOption {
            id: name.to_ascii_lowercase(),
            label,
            program: path.to_string_lossy().into_owned(),
            args: vec![],
            is_default: false,
        });
    };

    if let Some(user_shell) = std::env::var_os("SHELL").map(PathBuf::from) {
        push_if_valid(user_shell, None);
    }
    for name in ["zsh", "bash", "fish", "sh"] {
        if let Some(found) = find_in_path(name) {
            push_if_valid(found, None);
        }
        for prefix in ["/bin", "/usr/bin", "/usr/local/bin", "/opt/homebrew/bin"] {
            push_if_valid(Path::new(prefix).join(name), None);
        }
    }

    let _ = seen;
    out
}

#[cfg(unix)]
fn fallback_shell() -> ShellOption {
    ShellOption {
        id: "sh".into(),
        label: "POSIX sh".into(),
        program: "/bin/sh".into(),
        args: vec![],
        is_default: true,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_apps_alias_path_is_rejected() {
        #[cfg(windows)]
        {
            let alias =
                PathBuf::from(r"C:\Users\Alice\AppData\Local\Microsoft\WindowsApps\pwsh.exe");
            assert!(!is_real_executable(&alias));
        }
    }

    #[test]
    fn detects_at_least_one_host_shell() {
        let shells = detect_shells(None);
        assert!(!shells.is_empty(), "host must have at least one shell");
        assert!(shells.iter().filter(|s| s.is_default).count() == 1);
    }

    #[test]
    fn resolve_shell_prefers_requested_id() {
        let resolved = resolve_shell(Some("cmd"), None);
        #[cfg(windows)]
        assert_eq!(resolved.id, "cmd");
        #[cfg(unix)]
        let _ = resolved;
    }
}
