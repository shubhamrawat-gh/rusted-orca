#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used))]

pub mod baseline;
pub mod diff;
pub mod fsmonitor;
pub mod naming;
pub mod worktree_parser;

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicUsize, Ordering};

pub use baseline::{
    capture_worktree_snapshot, diff_snapshot_trees, diff_worktree_against_snapshot,
    SnapshotChangedFile, WorktreeSnapshot,
};
pub use diff::{
    commit_staged, discard_file, discard_hunk, get_file_diff, get_worktree_details, stage_file,
    stage_hunk, unstage_file, unstage_hunk,
};
use engine_protocol::WorktreeStatusSummary;
pub use naming::{escape_windows_device_name, sanitize_branch_name, sanitize_worktree_dir_name};
use thiserror::Error;
pub use worktree_parser::{branch_ref_label, parse_worktree_list, ParsedWorktreeEntry};

#[derive(Debug, Error)]
pub enum GitError {
    #[error("not a git repository: {0}")]
    NotARepo(String),
    #[error("git command failed: {0}")]
    Command(String),
    #[error("invalid porcelain output: {0}")]
    Parse(String),
    #[error("cannot delete the main worktree")]
    CannotDeleteMainWorktree,
    #[error("worktree has {changed_files} uncommitted change(s); pass force to remove")]
    DirtyWorktree { changed_files: u32 },
    #[error("io error: {0}")]
    Io(#[from] std::io::Error),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GitWorktreeRecord {
    pub path: PathBuf,
    pub path_display: String,
    pub head: String,
    pub branch: String,
    pub is_main: bool,
    pub locked: bool,
    pub prunable: bool,
    pub status: WorktreeStatusSummary,
}

fn base_git_command(repo_dir: &Path, optional_locks_disabled: bool) -> Command {
    let mut cmd = Command::new("git");
    cmd.arg("-C").arg(repo_dir);
    if let Some(override_cfg) = fsmonitor::detect_fsmonitor_override(repo_dir) {
        cmd.arg("-c").arg(override_cfg);
    }
    cmd.env("GIT_TERMINAL_PROMPT", "0");
    if optional_locks_disabled {
        cmd.env("GIT_OPTIONAL_LOCKS", "0");
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

fn run_git_bytes(repo_dir: &Path, args: &[&str], read_only: bool) -> Result<Vec<u8>, GitError> {
    let mut cmd = base_git_command(repo_dir, read_only);
    cmd.args(args);
    let output = cmd.output()?;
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

/// Normalizes paths across OS conventions and strips Windows verbatim prefixes (`\\?\`).
pub fn normalize_host_path(path: &Path) -> PathBuf {
    let resolved = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    #[cfg(windows)]
    {
        let text = resolved.to_string_lossy();
        if let Some(stripped) = text.strip_prefix(r"\\?\") {
            if !stripped.starts_with("UNC\\") {
                return PathBuf::from(stripped);
            }
        }
    }
    resolved
}

/// Canonical comparison key for matching worktree paths reported by `git worktree list`.
pub fn path_comparison_key(path: &Path) -> String {
    let normalized = normalize_host_path(path)
        .to_string_lossy()
        .replace('\\', "/");
    #[cfg(windows)]
    {
        normalized.trim_end_matches('/').to_ascii_lowercase()
    }
    #[cfg(not(windows))]
    {
        if normalized == "/" {
            normalized
        } else {
            normalized.trim_end_matches('/').to_string()
        }
    }
}

/// Verifies `candidate_path` resides in a Git working tree and returns `(repo_root, display_name)`.
pub fn verify_git_repo(candidate_path: &Path) -> Result<(PathBuf, String), GitError> {
    if !candidate_path.exists() {
        return Err(GitError::NotARepo(format!(
            "path does not exist: {}",
            candidate_path.display()
        )));
    }
    let dir = if candidate_path.is_file() {
        candidate_path.parent().unwrap_or(candidate_path)
    } else {
        candidate_path
    };
    let Ok(bytes) = run_git_bytes(dir, &["rev-parse", "--show-toplevel"], true) else {
        return Err(GitError::NotARepo(dir.display().to_string()));
    };
    let raw_root = String::from_utf8_lossy(&bytes).trim().to_string();
    if raw_root.is_empty() {
        return Err(GitError::NotARepo(dir.display().to_string()));
    }
    let root = normalize_host_path(Path::new(&raw_root));
    let name = root
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("repository")
        .to_string();
    Ok((root, name))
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

/// Queries live dirty count and ahead/behind counts for a single worktree directory.
pub fn get_status_summary(worktree_path: &Path) -> Result<WorktreeStatusSummary, GitError> {
    let out = run_git_bytes(
        worktree_path,
        &[
            "-c",
            "core.quotePath=false",
            "status",
            "--porcelain=v2",
            "-z",
            "--branch",
        ],
        true,
    )?;
    Ok(parse_porcelain_v2_z(&out))
}

/// Lists local branches in `repo_root` for populating base-ref choices.
pub fn list_local_branches(repo_root: &Path) -> Result<Vec<String>, GitError> {
    let out = run_git_bytes(
        repo_root,
        &["for-each-ref", "--format=%(refname:short)", "refs/heads"],
        true,
    )?;
    let branches = String::from_utf8_lossy(&out)
        .lines()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .collect();
    Ok(branches)
}

/// Resolves the default base ref for new worktrees (`HEAD` symbolic branch or current commit).
pub fn default_base_ref(repo_root: &Path) -> Result<String, GitError> {
    if run_git_bytes(repo_root, &["rev-parse", "--verify", "HEAD"], true).is_err() {
        return Err(GitError::Command(
            "repository has no commits yet; create an initial commit first".into(),
        ));
    }
    if let Ok(sym) = run_git_bytes(repo_root, &["symbolic-ref", "--short", "HEAD"], true) {
        let name = String::from_utf8_lossy(&sym).trim().to_string();
        if !name.is_empty() {
            return Ok(name);
        }
    }
    Ok("HEAD".into())
}

/// Lists all registered worktrees for `repo_root` enriched with live status summaries.
pub fn list_worktrees(repo_root: &Path) -> Result<Vec<GitWorktreeRecord>, GitError> {
    let out = run_git_bytes(repo_root, &["worktree", "list", "--porcelain", "-z"], true)?;
    let text = String::from_utf8_lossy(&out);
    let parsed = parse_worktree_list(&text, true);

    struct PendingWorktree {
        entry: ParsedWorktreeEntry,
        wt_path: PathBuf,
        branch_display: String,
        needs_status: bool,
    }

    let pending: Vec<PendingWorktree> = parsed
        .into_iter()
        .filter(|entry| !entry.is_bare)
        .map(|entry| {
            let wt_path = normalize_host_path(Path::new(&entry.path));
            let branch_display = if entry.branch.is_empty() {
                String::from("(detached)")
            } else {
                branch_ref_label(&entry.branch).to_string()
            };
            let needs_status = !entry.prunable && wt_path.is_dir();
            PendingWorktree {
                entry,
                wt_path,
                branch_display,
                needs_status,
            }
        })
        .collect();

    let active_indices: Vec<usize> = pending
        .iter()
        .enumerate()
        .filter_map(|(idx, item)| item.needs_status.then_some(idx))
        .collect();

    let mut statuses: Vec<Option<WorktreeStatusSummary>> = vec![None; pending.len()];
    if active_indices.len() <= 1 {
        for idx in active_indices {
            if let Ok(summary) = get_status_summary(&pending[idx].wt_path) {
                statuses[idx] = Some(summary);
            }
        }
    } else {
        let cursor = AtomicUsize::new(0);
        let worker_count = active_indices.len().min(
            std::thread::available_parallelism()
                .map_or(4, |n| n.get())
                .clamp(2, 6),
        );
        let per_worker: Vec<Vec<(usize, Option<WorktreeStatusSummary>)>> =
            std::thread::scope(|scope| {
                let mut handles = Vec::with_capacity(worker_count);
                for _ in 0..worker_count {
                    handles.push(scope.spawn(|| {
                        let mut local = Vec::new();
                        loop {
                            let pos = cursor.fetch_add(1, Ordering::Relaxed);
                            if pos >= active_indices.len() {
                                break;
                            }
                            let idx = active_indices[pos];
                            let summary = get_status_summary(&pending[idx].wt_path).ok();
                            local.push((idx, summary));
                        }
                        local
                    }));
                }
                let mut collected = Vec::with_capacity(worker_count);
                for handle in handles {
                    if let Ok(chunk) = handle.join() {
                        collected.push(chunk);
                    }
                }
                collected
            });
        for chunk in per_worker {
            for (idx, summary) in chunk {
                statuses[idx] = summary;
            }
        }
    }

    let mut records = Vec::with_capacity(pending.len());
    for (item, status_opt) in pending.into_iter().zip(statuses) {
        let status = status_opt.unwrap_or_else(|| WorktreeStatusSummary {
            branch: item.branch_display.clone(),
            ahead: 0,
            behind: 0,
            dirty: false,
            changed_files: 0,
        });
        let path_display = item.wt_path.to_string_lossy().into_owned();
        records.push(GitWorktreeRecord {
            path: item.wt_path,
            path_display,
            head: item.entry.head,
            branch: if status.branch.is_empty() || status.branch == "(detached)" {
                item.branch_display
            } else {
                status.branch.clone()
            },
            is_main: item.entry.is_main_worktree,
            locked: item.entry.locked,
            prunable: item.entry.prunable,
            status,
        });
    }

    Ok(records)
}

fn pick_unique_worktree_dir(parent_dir: &Path, raw_name: &str) -> Result<PathBuf, GitError> {
    std::fs::create_dir_all(parent_dir)?;
    let base_name = sanitize_worktree_dir_name(raw_name);
    for suffix in 0u32..1000 {
        let candidate_name = if suffix == 0 {
            base_name.clone()
        } else {
            format!("{base_name}-{}", suffix + 1)
        };
        let candidate = parent_dir.join(&candidate_name);
        if !candidate.exists() {
            return Ok(candidate);
        }
    }
    Err(GitError::Command(format!(
        "could not allocate unique worktree directory under {}",
        parent_dir.display()
    )))
}

/// Creates a new isolated worktree on a new branch from `base_ref` (defaults to repo default branch/HEAD).
pub fn create_worktree(
    repo_root: &Path,
    worktrees_parent_dir: &Path,
    branch: &str,
    base_ref: Option<&str>,
) -> Result<GitWorktreeRecord, GitError> {
    let trimmed_branch = branch.trim();
    if trimmed_branch.is_empty() {
        return Err(GitError::Command("branch name cannot be empty".into()));
    }
    let safe_branch = sanitize_branch_name(trimmed_branch);
    let safe_branch = safe_branch
        .strip_suffix(".lock")
        .map(|base| format!("{base}-lock"))
        .unwrap_or(safe_branch);
    let resolved_base = match base_ref.map(str::trim).filter(|s| !s.is_empty()) {
        Some(explicit) => explicit.to_string(),
        None => default_base_ref(repo_root)?,
    };

    let dest_dir = pick_unique_worktree_dir(worktrees_parent_dir, &safe_branch)?;
    let dest_str = dest_dir.to_string_lossy().into_owned();

    run_git_bytes(
        repo_root,
        &[
            "worktree",
            "add",
            "-b",
            &safe_branch,
            &dest_str,
            &resolved_base,
        ],
        false,
    )?;

    let target_key = path_comparison_key(&dest_dir);
    let all = list_worktrees(repo_root)?;
    all.into_iter()
        .find(|w| path_comparison_key(&w.path) == target_key)
        .ok_or_else(|| {
            GitError::Parse(format!(
                "created worktree at {} missing from git worktree list",
                dest_dir.display()
            ))
        })
}

/// Removes a linked worktree after verifying it is not main and (unless `force`) has zero changes.
pub fn delete_worktree(
    repo_root: &Path,
    worktree_path: &Path,
    force: bool,
) -> Result<(), GitError> {
    let target_key = path_comparison_key(worktree_path);
    let existing = list_worktrees(repo_root)?;
    let Some(found) = existing
        .iter()
        .find(|w| path_comparison_key(&w.path) == target_key)
    else {
        return Err(GitError::Command(format!(
            "worktree not registered: {}",
            worktree_path.display()
        )));
    };
    if found.is_main {
        return Err(GitError::CannotDeleteMainWorktree);
    }

    if !force && found.path.is_dir() {
        let status = get_status_summary(&found.path)?;
        if status.dirty {
            return Err(GitError::DirtyWorktree {
                changed_files: status.changed_files,
            });
        }
    }

    let path_str = found.path.to_string_lossy().into_owned();
    let args: &[&str] = if force {
        &["worktree", "remove", "--force", &path_str]
    } else {
        &["worktree", "remove", &path_str]
    };

    // Windows ConPTY/antivirus handles may linger briefly for a few milliseconds after kill.
    let mut last_err = None;
    for attempt in 0..4 {
        match run_git_bytes(repo_root, args, false) {
            Ok(_) => return Ok(()),
            Err(err) if attempt < 3 => {
                last_err = Some(err);
                std::thread::sleep(std::time::Duration::from_millis(60));
            }
            Err(err) => return Err(err),
        }
    }
    Err(last_err.unwrap_or_else(|| GitError::Command("worktree remove failed".into())))
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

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
    fn parses_branch_and_changes() {
        let raw = b"# branch.oid abc\0# branch.head feat/test\0# branch.ab +2 -1\0\x31 .M N... 100644 100644 100644 a b src/lib.rs\0? new.txt\0";
        let summary = parse_porcelain_v2_z(raw);
        assert_eq!(summary.branch, "feat/test");
        assert_eq!(summary.ahead, 2);
        assert_eq!(summary.behind, 1);
        assert!(summary.dirty);
        assert_eq!(summary.changed_files, 2);
    }

    #[test]
    fn verifies_creates_checks_dirty_and_deletes_real_git_worktree() {
        let tmp = tempdir().expect("tempdir");
        let repo_dir = tmp.path().join("demo-repo");
        let wt_parent = tmp.path().join("managed-worktrees");
        std::fs::create_dir_all(&repo_dir).expect("mkdir repo");

        git_ok(&repo_dir, &["init"]);
        git_ok(&repo_dir, &["config", "user.name", "Keel Test"]);
        git_ok(&repo_dir, &["config", "user.email", "test@example.invalid"]);
        std::fs::write(repo_dir.join("README.md"), "hello keel\n").expect("write readme");
        git_ok(&repo_dir, &["add", "README.md"]);
        git_ok(&repo_dir, &["commit", "-m", "initial commit"]);

        let (verified_root, name) = verify_git_repo(&repo_dir).expect("verify git repo");
        assert_eq!(name, "demo-repo");
        assert_eq!(
            path_comparison_key(&verified_root),
            path_comparison_key(&repo_dir)
        );

        let created = create_worktree(&verified_root, &wt_parent, "feat/agent one", None)
            .expect("create worktree");
        assert!(!created.is_main);
        assert_eq!(created.branch, "feat/agent-one");
        assert!(created.path.is_dir());
        assert!(!created.status.dirty);

        // Main worktree removal is refused.
        let main_err = delete_worktree(&verified_root, &verified_root, true).unwrap_err();
        assert!(matches!(main_err, GitError::CannotDeleteMainWorktree));

        // Dirty worktree removal without force is refused.
        std::fs::write(created.path.join("untracked.txt"), "wip").expect("write untracked");
        let dirty_err = delete_worktree(&verified_root, &created.path, false).unwrap_err();
        assert!(matches!(
            dirty_err,
            GitError::DirtyWorktree { changed_files: 1 }
        ));

        // Forced removal succeeds and removes directory.
        delete_worktree(&verified_root, &created.path, true).expect("force delete worktree");
        assert!(!created.path.exists());
    }
}
