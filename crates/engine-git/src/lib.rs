#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used))]

use engine_protocol::WorktreeStatusSummary;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum GitError {
    #[error("git command failed: {0}")]
    Command(String),
    #[error("invalid porcelain output: {0}")]
    Parse(String),
    #[error("io error: {0}")]
    Io(#[from] std::io::Error),
}

/// Parse `git status --porcelain=v2 -z --branch` output into a summary.
pub fn parse_porcelain_v2_z(bytes: &[u8]) -> WorktreeStatusSummary {
    let mut branch = String::from("HEAD");
    let mut ahead = 0u32;
    let mut behind = 0u32;
    let mut changed_files = 0u32;

    let mut iter = bytes.split(|&b| b == 0).peekable();
    while let Some(rec) = iter.next() {
        if rec.is_empty() {
            continue;
        }
        let line = String::from_utf8_lossy(rec);
        if let Some(rest) = line.strip_prefix("# branch.head ") {
            branch = rest.trim().to_string();
        } else if let Some(rest) = line.strip_prefix("# branch.ab ") {
            for tok in rest.split_whitespace() {
                if let Some(a) = tok.strip_prefix('+') {
                    ahead = a.parse::<u32>().unwrap_or(0);
                } else if let Some(b) = tok.strip_prefix('-') {
                    behind = b.parse::<u32>().unwrap_or(0);
                }
            }
        } else if line.starts_with("1 ")
            || line.starts_with("2 ")
            || line.starts_with("u ")
            || line.starts_with("? ")
        {
            changed_files = changed_files.saturating_add(1);
            if line.starts_with("2 ") {
                // Rename/copy records emit an extra NUL-separated original path.
                let _ = iter.next();
            }
        }
    }

    WorktreeStatusSummary {
        branch,
        ahead,
        behind,
        dirty: changed_files > 0,
        changed_files,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_branch_and_changes() {
        let raw = b"# branch.oid abc\0# branch.head feat/test\0# branch.ab +2 -1\0\x31 .M N... 100644 100644 100644 a b src/lib.rs\0? new.txt\0";
        let summary = parse_porcelain_v2_z(raw);
        assert_eq!(summary.branch, "feat/test");
        assert_eq!(summary.ahead, 2);
        assert_eq!(summary.behind, 1);
        assert!(summary.dirty);
        assert_eq!(summary.changed_files, 2);
    }
}
