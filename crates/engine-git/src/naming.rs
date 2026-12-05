//! Branch and worktree folder naming sanitization, including Windows device-name escaping.

/// Escapes reserved DOS/Windows device names (`CON`, `PRN`, `AUX`, `NUL`, `COM1..9`, `LPT1..9`)
/// on Windows so `git worktree add` never fails on invalid path stems.
pub fn escape_windows_device_name(name: &str, windows_host: bool) -> String {
    if !windows_host {
        return name.to_string();
    }
    let stem = name.split('.').next().unwrap_or(name).trim_end();
    if is_windows_reserved_stem(stem) {
        format!("_{name}")
    } else {
        name.to_string()
    }
}

fn is_windows_reserved_stem(stem: &str) -> bool {
    let lower = stem.to_ascii_lowercase();
    if matches!(
        lower.as_str(),
        "con" | "prn" | "aux" | "nul" | "clock$" | "conin$" | "conout$"
    ) {
        return true;
    }
    let rest = lower
        .strip_prefix("com")
        .or_else(|| lower.strip_prefix("lpt"));
    let Some(suffix) = rest else {
        return false;
    };
    let mut chars = suffix.chars();
    let Some(ch) = chars.next() else {
        return false;
    };
    chars.next().is_none() && matches!(ch, '1'..='9' | '\u{00B9}' | '\u{00B2}' | '\u{00B3}')
}

fn sanitize_segment(input: &str) -> String {
    let mut cleaned = String::with_capacity(input.len());
    for ch in input.trim().chars() {
        if ch.is_alphanumeric() || matches!(ch, '.' | '_' | '-') {
            cleaned.push(ch);
        } else {
            cleaned.push('-');
        }
    }
    let mut collapsed = String::with_capacity(cleaned.len());
    let mut prev_dash = false;
    let mut prev_dot = false;
    for ch in cleaned.chars() {
        if ch == '-' {
            if !prev_dash {
                collapsed.push(ch);
                prev_dash = true;
            }
            prev_dot = false;
        } else if ch == '.' {
            if !prev_dot {
                collapsed.push(ch);
                prev_dot = true;
            }
            prev_dash = false;
        } else {
            collapsed.push(ch);
            prev_dash = false;
            prev_dot = false;
        }
    }
    collapsed.trim_matches(|c| c == '.' || c == '-').to_string()
}

/// Converts a user-entered branch or label into a filesystem-safe directory segment.
pub fn sanitize_worktree_dir_name(input: &str) -> String {
    let joined = input
        .split(['/', '\\'])
        .map(sanitize_segment)
        .filter(|seg| !seg.is_empty() && seg != "." && seg != "..")
        .map(|seg| escape_windows_device_name(&seg, cfg!(windows)))
        .collect::<Vec<_>>()
        .join("-");

    if joined.is_empty() || joined == "." || joined == ".." {
        "worktree".into()
    } else {
        joined
    }
}

/// Validates and cleans user branch names into safe Git branch identifiers without path traversal.
pub fn sanitize_branch_name(input: &str) -> String {
    let segments: Vec<String> = input
        .split(['/', '\\'])
        .map(sanitize_segment)
        .filter(|seg| !seg.is_empty() && seg != "." && seg != "..")
        .map(|seg| escape_windows_device_name(&seg, cfg!(windows)))
        .collect();

    if segments.is_empty() {
        "worktree".into()
    } else {
        segments.join("/")
    }
}

#[cfg(test)]
mod tests {
    use proptest::prelude::*;

    use super::*;

    #[test]
    fn escapes_windows_reserved_device_names() {
        assert_eq!(escape_windows_device_name("CON", true), "_CON");
        assert_eq!(escape_windows_device_name("nul.txt", true), "_nul.txt");
        assert_eq!(escape_windows_device_name("com1", true), "_com1");
        assert_eq!(
            escape_windows_device_name("LPT\u{00B2}", true),
            "_LPT\u{00B2}"
        );
        assert_eq!(escape_windows_device_name("CON", false), "CON");
    }

    proptest! {
        #[test]
        fn sanitized_names_never_contain_traversal_or_separators(raw in ".*") {
            let dir_name = sanitize_worktree_dir_name(&raw);
            prop_assert!(!dir_name.is_empty());
            prop_assert_ne!(&dir_name, ".");
            prop_assert_ne!(&dir_name, "..");
            prop_assert!(!dir_name.contains('/'));
            prop_assert!(!dir_name.contains('\\'));
            prop_assert!(!dir_name.contains(".."));

            let branch = sanitize_branch_name(&raw);
            prop_assert!(!branch.is_empty());
            prop_assert!(!branch.starts_with('/'));
            prop_assert!(!branch.ends_with('/'));
            prop_assert!(!branch.contains(".."));
        }
    }
}
