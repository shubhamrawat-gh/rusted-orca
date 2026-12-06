//! Isolated temporary-index Git snapshots adapted from `codex-rs/git-utils/src/ghost_commits.rs`.
//! Captures the full working-tree state (tracked + non-ignored untracked files) into an
//! orphaned Git tree object using a throwaway `GIT_INDEX_FILE`, leaving the repository's
//! real `.git/index`, branches, and working files completely untouched.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tempfile::tempdir;

use crate::{base_git_command, GitError};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorktreeSnapshot {
    pub repo_dir: PathBuf,
    pub tree_oid: String,
    pub head_oid: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SnapshotChangedFile {
    pub status: String,
    pub path: String,
}

fn run_git_with_env(
    repo_dir: &Path,
    args: &[&str],
    extra_env: &[(&str, &Path)],
) -> Result<Vec<u8>, GitError> {
    let mut cmd = base_git_command(repo_dir, false);
    for (k, v) in extra_env {
        cmd.env(k, v);
    }
    let output = cmd.args(args).output()?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let detail = if !stderr.is_empty() { stderr } else { stdout };
        return Err(GitError::Command(if detail.is_empty() {
            format!("git {} exited with {}", args.join(" "), output.status)
        } else {
            detail
        }));
    }
    Ok(output.stdout)
}

/// Captures a point-in-time tree snapshot of `repo_dir` without modifying `.git/index`.
pub fn capture_worktree_snapshot(repo_dir: &Path) -> Result<WorktreeSnapshot, GitError> {
    let head_oid = run_git_with_env(repo_dir, &["rev-parse", "--verify", "HEAD"], &[])
        .ok()
        .map(|b| String::from_utf8_lossy(&b).trim().to_string())
        .filter(|s| !s.is_empty());

    let idx_dir = tempdir()?;
    let idx_path = idx_dir.path().join("snapshot.index");
    let env = [("GIT_INDEX_FILE", idx_path.as_path())];

    run_git_with_env(repo_dir, &["add", "-A"], &env)?;
    let tree_bytes = run_git_with_env(repo_dir, &["write-tree"], &env)?;
    let tree_oid = String::from_utf8_lossy(&tree_bytes).trim().to_string();
    if tree_oid.is_empty() {
        return Err(GitError::Parse(
            "git write-tree returned an empty tree OID".to_string(),
        ));
    }

    Ok(WorktreeSnapshot {
        repo_dir: repo_dir.to_path_buf(),
        tree_oid,
        head_oid,
    })
}

/// Computes changed paths between two captured `tree_oid`s using `git diff-tree -r -z`.
pub fn diff_snapshot_trees(
    repo_dir: &Path,
    from_tree_oid: &str,
    to_tree_oid: &str,
) -> Result<Vec<SnapshotChangedFile>, GitError> {
    if from_tree_oid == to_tree_oid {
        return Ok(Vec::new());
    }
    let out = run_git_with_env(
        repo_dir,
        &[
            "diff-tree",
            "-r",
            "--name-status",
            "--no-renames",
            "-z",
            from_tree_oid,
            to_tree_oid,
        ],
        &[],
    )?;
    Ok(parse_diff_tree_name_status_z(&out))
}

/// Convenience helper: snapshots the current working tree and lists all files changed
/// relative to an earlier `baseline_tree_oid`.
pub fn diff_worktree_against_snapshot(
    repo_dir: &Path,
    baseline_tree_oid: &str,
) -> Result<Vec<SnapshotChangedFile>, GitError> {
    let current = capture_worktree_snapshot(repo_dir)?;
    diff_snapshot_trees(repo_dir, baseline_tree_oid, &current.tree_oid)
}

fn parse_diff_tree_name_status_z(bytes: &[u8]) -> Vec<SnapshotChangedFile> {
    let mut parts = bytes.split(|&b| b == 0);
    let mut out = Vec::new();
    while let Some(status_raw) = parts.next() {
        if status_raw.is_empty() {
            continue;
        }
        let Some(path_raw) = parts.next() else {
            break;
        };
        out.push(SnapshotChangedFile {
            status: String::from_utf8_lossy(status_raw).trim().to_string(),
            path: String::from_utf8_lossy(path_raw).to_string(),
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn git_ok(dir: &Path, args: &[&str]) {
        let out = base_git_command(dir, false)
            .args(args)
            .output()
            .expect("spawn git");
        assert!(
            out.status.success(),
            "git {:?} failed: {}",
            args,
            String::from_utf8_lossy(&out.stderr)
        );
    }

    #[test]
    fn captures_snapshot_and_diffs_without_mutating_real_index() {
        let tmp = tempdir().expect("tempdir");
        let repo = tmp.path();
        git_ok(repo, &["init"]);
        git_ok(repo, &["config", "user.name", "Keel Baseline Test"]);
        git_ok(repo, &["config", "user.email", "baseline@example.invalid"]);
        std::fs::write(repo.join("a.txt"), "one\n").expect("write a");
        git_ok(repo, &["add", "a.txt"]);
        git_ok(repo, &["commit", "-m", "init"]);

        let base = capture_worktree_snapshot(repo).expect("baseline snapshot");
        assert!(base.head_oid.is_some());

        // Add untracked file + modify tracked file WITHOUT touching real `.git/index`.
        std::fs::write(repo.join("a.txt"), "two\n").expect("modify a");
        std::fs::write(repo.join("b.txt"), "new untracked\n").expect("write b");

        let changed = diff_worktree_against_snapshot(repo, &base.tree_oid).expect("diff baseline");
        assert_eq!(changed.len(), 2);
        assert!(changed.iter().any(|c| c.path == "a.txt" && c.status == "M"));
        assert!(changed.iter().any(|c| c.path == "b.txt" && c.status == "A"));

        // Verify real git index remains unstaged for `b.txt` (`?? b.txt`, not `A  b.txt`).
        let status = base_git_command(repo, true)
            .args(["status", "--porcelain"])
            .output()
            .expect("status");
        let status_text = String::from_utf8_lossy(&status.stdout);
        assert!(
            status_text.contains("?? b.txt"),
            "real index mutated: {status_text}"
        );
    }
}
