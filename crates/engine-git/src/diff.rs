use std::io::Write;
use std::path::{Component, Path};
use std::process::Stdio;

use engine_protocol::{
    DiffHunk, DiffLine, DiffLineKind, FileDiff, GitChangeKind, GitFileChange, GitWorktreeDetails,
};

use crate::{base_git_command, run_git_bytes, GitError};

pub const MAX_DIFF_BYTES: usize = 1_500_000;
pub const MAX_DIFF_LINES: usize = 8_000;

/// Validates a worktree-relative POSIX path passed from UI or CLI before invoking `git`.
pub fn validate_repo_relative_path(raw: &str) -> Result<String, GitError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(GitError::Parse("relative path cannot be empty".into()));
    }
    if trimmed.contains('\0') {
        return Err(GitError::Parse("relative path contains NUL byte".into()));
    }
    let normalized = trimmed.replace('\\', "/");
    if normalized.starts_with('/') {
        return Err(GitError::Parse(format!(
            "absolute path not allowed: {trimmed}"
        )));
    }
    let path = Path::new(&normalized);
    let mut parts = Vec::new();
    for comp in path.components() {
        match comp {
            Component::Normal(seg) => {
                let s = seg.to_string_lossy();
                if !s.is_empty() {
                    parts.push(s.into_owned());
                }
            }
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(GitError::Parse(format!(
                    "unsafe path traversal rejected: {trimmed}"
                )));
            }
        }
    }
    if parts.is_empty() {
        return Err(GitError::Parse("relative path resolved empty".into()));
    }
    Ok(parts.join("/"))
}

fn map_status_char(ch: char) -> Option<GitChangeKind> {
    match ch {
        'A' => Some(GitChangeKind::Added),
        'M' => Some(GitChangeKind::Modified),
        'D' => Some(GitChangeKind::Deleted),
        'R' => Some(GitChangeKind::Renamed),
        'C' => Some(GitChangeKind::Copied),
        'U' => Some(GitChangeKind::Conflicted),
        '?' => Some(GitChangeKind::Untracked),
        _ => None,
    }
}

/// Parses `git status --porcelain=v2 -z --branch` into per-file staged/unstaged entries.
pub fn parse_porcelain_v2_details(bytes: &[u8]) -> GitWorktreeDetails {
    let mut branch = String::from("HEAD");
    let mut upstream = None;
    let mut ahead = 0u32;
    let mut behind = 0u32;
    let mut changes = Vec::new();

    let mut iter = bytes.split(|&b| b == 0);
    while let Some(rec) = iter.next() {
        if rec.is_empty() {
            continue;
        }
        let line = String::from_utf8_lossy(rec);
        if let Some(rest) = line.strip_prefix("# branch.head ") {
            branch = rest.trim().to_string();
        } else if let Some(rest) = line.strip_prefix("# branch.upstream ") {
            let trimmed = rest.trim();
            if !trimmed.is_empty() {
                upstream = Some(trimmed.to_string());
            }
        } else if let Some(rest) = line.strip_prefix("# branch.ab ") {
            for tok in rest.split_whitespace() {
                if let Some(a) = tok.strip_prefix('+') {
                    ahead = a.parse::<u32>().unwrap_or(0);
                } else if let Some(b) = tok.strip_prefix('-') {
                    behind = b.parse::<u32>().unwrap_or(0);
                }
            }
        } else if let Some(rest) = line.strip_prefix("1 ") {
            // 1 XY sub mH mI mW hH hI path
            let fields: Vec<&str> = rest.splitn(8, ' ').collect();
            if fields.len() == 8 {
                let xy: Vec<char> = fields[0].chars().collect();
                let x = xy.first().copied().unwrap_or('.');
                let y = xy.get(1).copied().unwrap_or('.');
                let kind = map_status_char(x)
                    .or_else(|| map_status_char(y))
                    .unwrap_or(GitChangeKind::Modified);
                changes.push(GitFileChange {
                    path: fields[7].to_string(),
                    old_path: None,
                    kind,
                    staged: x != '.',
                    unstaged: y != '.',
                });
            }
        } else if let Some(rest) = line.strip_prefix("2 ") {
            // 2 XY sub mH mI mW hH hI Xscore path\0origPath
            let fields: Vec<&str> = rest.splitn(9, ' ').collect();
            let orig_path = iter.next().map(|b| String::from_utf8_lossy(b).into_owned());
            if fields.len() == 9 {
                let xy: Vec<char> = fields[0].chars().collect();
                let x = xy.first().copied().unwrap_or('.');
                let y = xy.get(1).copied().unwrap_or('.');
                let kind = map_status_char(x)
                    .or_else(|| map_status_char(y))
                    .unwrap_or(GitChangeKind::Renamed);
                changes.push(GitFileChange {
                    path: fields[8].to_string(),
                    old_path: orig_path,
                    kind,
                    staged: x != '.',
                    unstaged: y != '.',
                });
            }
        } else if let Some(rest) = line.strip_prefix("u ") {
            // u XY sub m1 m2 m3 mW h1 h2 h3 path
            let fields: Vec<&str> = rest.splitn(10, ' ').collect();
            if fields.len() == 10 {
                changes.push(GitFileChange {
                    path: fields[9].to_string(),
                    old_path: None,
                    kind: GitChangeKind::Conflicted,
                    staged: false,
                    unstaged: true,
                });
            }
        } else if let Some(path) = line.strip_prefix("? ") {
            changes.push(GitFileChange {
                path: path.to_string(),
                old_path: None,
                kind: GitChangeKind::Untracked,
                staged: false,
                unstaged: true,
            });
        }
    }

    GitWorktreeDetails {
        branch,
        upstream,
        ahead,
        behind,
        changes,
    }
}

/// Queries branch metadata and per-file staged/unstaged/untracked changes.
pub fn get_worktree_details(worktree_path: &Path) -> Result<GitWorktreeDetails, GitError> {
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
    Ok(parse_porcelain_v2_details(&out))
}

/// Parses `@@ -old_start[,old_count] +new_start[,new_count] @@...` hunk headers.
fn parse_hunk_header(line: &str) -> Option<(u32, u32, u32, u32)> {
    let after_at = line.strip_prefix("@@ ")?;
    let end_at = after_at.find(" @@")?;
    let range_spec = &after_at[..end_at];
    let mut parts = range_spec.split_whitespace();
    let old_part = parts.next()?.strip_prefix('-')?;
    let new_part = parts.next()?.strip_prefix('+')?;
    let parse_pair = |spec: &str| -> Option<(u32, u32)> {
        if let Some((start, count)) = spec.split_once(',') {
            Some((start.parse().ok()?, count.parse().ok()?))
        } else {
            Some((spec.parse().ok()?, 1))
        }
    };
    let (old_start, old_count) = parse_pair(old_part)?;
    let (new_start, new_count) = parse_pair(new_part)?;
    Some((old_start, old_count, new_start, new_count))
}

/// Parses raw `git diff` output into structured hunks with self-contained apply patches.
pub fn parse_unified_diff(rel_path: &str, staged: bool, raw: &str) -> FileDiff {
    let mut header_lines: Vec<String> = Vec::new();
    let mut old_path: Option<String> = None;
    let mut is_binary = false;
    let mut truncated = raw.len() > MAX_DIFF_BYTES;

    let bounded = if truncated {
        let mut cut = MAX_DIFF_BYTES;
        while cut > 0 && !raw.is_char_boundary(cut) {
            cut -= 1;
        }
        &raw[..cut]
    } else {
        raw
    };

    let mut hunks: Vec<DiffHunk> = Vec::new();
    let mut current_header: Option<(String, u32, u32, u32, u32)> = None;
    let mut current_patch_lines: Vec<String> = Vec::new();
    let mut current_lines: Vec<DiffLine> = Vec::new();
    let mut old_line_no = 0u32;
    let mut new_line_no = 0u32;
    let mut total_lines = 0usize;

    let flush_hunk = |hunks: &mut Vec<DiffHunk>,
                      header_lines: &[String],
                      cur_hdr: Option<(String, u32, u32, u32, u32)>,
                      patch_lines: Vec<String>,
                      lines: Vec<DiffLine>| {
        if let Some((header, old_start, old_count, new_start, new_count)) = cur_hdr {
            let mut full_patch = if header_lines.is_empty() {
                format!("--- a/{rel_path}\n+++ b/{rel_path}\n")
            } else {
                let mut h = header_lines.join("\n");
                h.push('\n');
                h
            };
            full_patch.push_str(&header);
            full_patch.push('\n');
            for pl in &patch_lines {
                full_patch.push_str(pl);
                full_patch.push('\n');
            }
            hunks.push(DiffHunk {
                header,
                old_start,
                old_count,
                new_start,
                new_count,
                patch: full_patch,
                lines,
            });
        }
    };

    for raw_line in bounded.lines() {
        let line = raw_line.strip_suffix('\r').unwrap_or(raw_line);
        if total_lines >= MAX_DIFF_LINES {
            truncated = true;
            break;
        }

        if current_header.is_none() {
            if line.starts_with("Binary files ") || line == "GIT binary patch" {
                is_binary = true;
            }
            if line.starts_with("@@ ") {
                if let Some((os, oc, ns, nc)) = parse_hunk_header(line) {
                    current_header = Some((line.to_string(), os, oc, ns, nc));
                    old_line_no = os;
                    new_line_no = ns;
                }
            } else {
                if let Some(p) = line.strip_prefix("rename from ") {
                    old_path = Some(p.to_string());
                }
                header_lines.push(line.to_string());
            }
            continue;
        }

        if line.starts_with("@@ ") {
            if let Some((os, oc, ns, nc)) = parse_hunk_header(line) {
                flush_hunk(
                    &mut hunks,
                    &header_lines,
                    current_header.take(),
                    std::mem::take(&mut current_patch_lines),
                    std::mem::take(&mut current_lines),
                );
                current_header = Some((line.to_string(), os, oc, ns, nc));
                old_line_no = os;
                new_line_no = ns;
                continue;
            }
        }

        if line.starts_with('\\') {
            current_patch_lines.push(line.to_string());
            continue;
        }

        total_lines += 1;
        current_patch_lines.push(line.to_string());

        if let Some(added) = line.strip_prefix('+') {
            current_lines.push(DiffLine {
                kind: DiffLineKind::Add,
                old_line: None,
                new_line: Some(new_line_no),
                text: added.to_string(),
            });
            new_line_no = new_line_no.saturating_add(1);
        } else if let Some(removed) = line.strip_prefix('-') {
            current_lines.push(DiffLine {
                kind: DiffLineKind::Delete,
                old_line: Some(old_line_no),
                new_line: None,
                text: removed.to_string(),
            });
            old_line_no = old_line_no.saturating_add(1);
        } else {
            let ctx = line.strip_prefix(' ').unwrap_or(line);
            current_lines.push(DiffLine {
                kind: DiffLineKind::Context,
                old_line: Some(old_line_no),
                new_line: Some(new_line_no),
                text: ctx.to_string(),
            });
            old_line_no = old_line_no.saturating_add(1);
            new_line_no = new_line_no.saturating_add(1);
        }
    }

    flush_hunk(
        &mut hunks,
        &header_lines,
        current_header,
        current_patch_lines,
        current_lines,
    );

    FileDiff {
        path: rel_path.to_string(),
        old_path,
        staged,
        is_binary,
        truncated,
        hunks,
    }
}

/// Builds a synthetic single-hunk `FileDiff` for an untracked file without invoking `git diff --no-index`.
pub fn synthesize_untracked_file_diff(rel_path: &str, bytes: &[u8]) -> FileDiff {
    let sample_len = bytes.len().min(8192);
    if bytes[..sample_len].contains(&0) {
        return FileDiff {
            path: rel_path.to_string(),
            old_path: None,
            staged: false,
            is_binary: true,
            truncated: false,
            hunks: Vec::new(),
        };
    }

    let truncated = bytes.len() > MAX_DIFF_BYTES;
    let slice = &bytes[..bytes.len().min(MAX_DIFF_BYTES)];
    let text = String::from_utf8_lossy(slice);
    let mut lines = Vec::new();
    let mut patch_lines = Vec::new();
    let mut line_no = 1u32;

    for raw_line in text.lines() {
        let clean = raw_line.strip_suffix('\r').unwrap_or(raw_line);
        if lines.len() >= MAX_DIFF_LINES {
            return FileDiff {
                path: rel_path.to_string(),
                old_path: None,
                staged: false,
                is_binary: false,
                truncated: true,
                hunks: vec![build_synthetic_hunk(rel_path, lines, patch_lines)],
            };
        }
        patch_lines.push(format!("+{clean}"));
        lines.push(DiffLine {
            kind: DiffLineKind::Add,
            old_line: None,
            new_line: Some(line_no),
            text: clean.to_string(),
        });
        line_no = line_no.saturating_add(1);
    }

    let hunks = if lines.is_empty() {
        Vec::new()
    } else {
        vec![build_synthetic_hunk(rel_path, lines, patch_lines)]
    };

    FileDiff {
        path: rel_path.to_string(),
        old_path: None,
        staged: false,
        is_binary: false,
        truncated,
        hunks,
    }
}

fn build_synthetic_hunk(
    rel_path: &str,
    lines: Vec<DiffLine>,
    patch_lines: Vec<String>,
) -> DiffHunk {
    let count = u32::try_from(lines.len()).unwrap_or(u32::MAX);
    let header = format!("@@ -0,0 +1,{count} @@");
    let mut patch = format!("--- /dev/null\n+++ b/{rel_path}\n{header}\n");
    for pl in patch_lines {
        patch.push_str(&pl);
        patch.push('\n');
    }
    DiffHunk {
        header,
        old_start: 0,
        old_count: 0,
        new_start: 1,
        new_count: count,
        patch,
        lines,
    }
}

/// Fetches the staged or unstaged diff for a worktree-relative path.
pub fn get_file_diff(
    worktree_path: &Path,
    rel_path: &str,
    staged: bool,
    untracked: bool,
) -> Result<FileDiff, GitError> {
    let clean = validate_repo_relative_path(rel_path)?;
    if untracked && !staged {
        let abs = worktree_path.join(&clean);
        let bytes = std::fs::read(abs)?;
        return Ok(synthesize_untracked_file_diff(&clean, &bytes));
    }

    let args: Vec<&str> = if staged {
        vec![
            "-c",
            "core.quotePath=false",
            "diff",
            "--cached",
            "--no-color",
            "-U3",
            "--",
            &clean,
        ]
    } else {
        vec![
            "-c",
            "core.quotePath=false",
            "diff",
            "--no-color",
            "-U3",
            "--",
            &clean,
        ]
    };
    let out = run_git_bytes(worktree_path, &args, true)?;
    let raw = String::from_utf8_lossy(&out);
    Ok(parse_unified_diff(&clean, staged, &raw))
}

fn run_git_with_stdin(
    repo_dir: &Path,
    args: &[&str],
    stdin_data: &str,
) -> Result<Vec<u8>, GitError> {
    let mut cmd = base_git_command(repo_dir, false);
    cmd.args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = cmd.spawn()?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin.write_all(stdin_data.as_bytes())?;
    }
    let output = child.wait_with_output()?;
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

pub fn stage_file(worktree_path: &Path, rel_path: &str) -> Result<(), GitError> {
    let clean = validate_repo_relative_path(rel_path)?;
    run_git_bytes(worktree_path, &["add", "--", &clean], false)?;
    Ok(())
}

pub fn unstage_file(worktree_path: &Path, rel_path: &str) -> Result<(), GitError> {
    let clean = validate_repo_relative_path(rel_path)?;
    if run_git_bytes(worktree_path, &["restore", "--staged", "--", &clean], false).is_ok() {
        return Ok(());
    }
    // Unborn HEAD fallback when staging the very first commit in a repo.
    run_git_bytes(worktree_path, &["rm", "--cached", "--", &clean], false)?;
    Ok(())
}

pub fn discard_file(worktree_path: &Path, rel_path: &str, untracked: bool) -> Result<(), GitError> {
    let clean = validate_repo_relative_path(rel_path)?;
    if untracked {
        run_git_bytes(
            worktree_path,
            &["--literal-pathspecs", "clean", "-f", "--", &clean],
            false,
        )?;
    } else {
        run_git_bytes(
            worktree_path,
            &["--literal-pathspecs", "restore", "--worktree", "--", &clean],
            false,
        )?;
    }
    Ok(())
}

pub fn stage_hunk(worktree_path: &Path, patch: &str) -> Result<(), GitError> {
    run_git_with_stdin(worktree_path, &["apply", "--cached", "-"], patch)?;
    Ok(())
}

pub fn unstage_hunk(worktree_path: &Path, patch: &str) -> Result<(), GitError> {
    run_git_with_stdin(worktree_path, &["apply", "--cached", "-R", "-"], patch)?;
    Ok(())
}

/// Ask Git to decode quoted paths and every file in a patch before applying it.
pub fn discard_paths(worktree_path: &Path, patch: &str) -> Result<Vec<String>, GitError> {
    let mut paths = Vec::new();
    for reverse in [false, true] {
        let mut args = vec!["apply", "--numstat", "-z"];
        if reverse {
            args.push("-R");
        }
        args.push("-");
        let output = run_git_with_stdin(worktree_path, &args, patch)?;
        for record in output.split(|b| *b == 0).filter(|r| !r.is_empty()) {
            let name = record
                .splitn(3, |b| *b == b'\t')
                .nth(2)
                .and_then(|s| std::str::from_utf8(s).ok())
                .ok_or_else(|| GitError::Parse("Invalid patch path".into()))?;
            paths.push(name.to_owned());
        }
    }
    if paths.is_empty() {
        return Err(GitError::Parse("Missing patch paths".into()));
    }
    Ok(paths)
}

pub fn discard_hunk(worktree_path: &Path, patch: &str) -> Result<(), GitError> {
    run_git_with_stdin(worktree_path, &["apply", "-R", "-"], patch)?;
    Ok(())
}

pub fn commit_staged(worktree_path: &Path, message: &str) -> Result<String, GitError> {
    let trimmed = message.trim();
    if trimmed.is_empty() {
        return Err(GitError::Command("commit message cannot be empty".into()));
    }
    let out = run_git_bytes(worktree_path, &["commit", "-m", trimmed], false)?;
    Ok(String::from_utf8_lossy(&out).trim().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;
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
    fn parses_staged_unstaged_rename_and_untracked_porcelain_v2() {
        let raw = concat!(
            "# branch.head feat/diff\0",
            "# branch.upstream origin/feat/diff\0",
            "# branch.ab +3 -1\0",
            "1 MM N... 100644 100644 100644 a b c src/lib.rs\0",
            "2 R. N... 100644 100644 100644 a b R100 new.rs\0old.rs\0",
            "? scratch.txt\0",
        );
        let details = parse_porcelain_v2_details(raw.as_bytes());
        assert_eq!(details.branch, "feat/diff");
        assert_eq!(details.upstream.as_deref(), Some("origin/feat/diff"));
        assert_eq!(details.ahead, 3);
        assert_eq!(details.behind, 1);
        assert_eq!(details.changes.len(), 3);
        assert!(details.changes[0].staged && details.changes[0].unstaged);
        assert_eq!(details.changes[1].kind, GitChangeKind::Renamed);
        assert_eq!(details.changes[1].old_path.as_deref(), Some("old.rs"));
        assert_eq!(details.changes[2].kind, GitChangeKind::Untracked);
    }

    #[test]
    fn real_repo_stage_unstage_hunk_discard_and_commit_flow() {
        let tmp = tempdir().expect("tempdir");
        let repo = tmp.path().join("diff-repo");
        std::fs::create_dir_all(&repo).expect("mkdir");

        git_ok(&repo, &["init"]);
        git_ok(&repo, &["config", "user.name", "Keel Test"]);
        git_ok(&repo, &["config", "user.email", "test@example.invalid"]);

        let mut base_lines = Vec::new();
        for i in 1..=30 {
            base_lines.push(format!("line {i}"));
        }
        let target = repo.join("notes.txt");
        std::fs::write(&target, format!("{}\n", base_lines.join("\n"))).expect("write base");
        git_ok(&repo, &["add", "notes.txt"]);
        git_ok(&repo, &["commit", "-m", "initial"]);

        // Modify two separated regions so git emits 2 distinct hunks.
        base_lines[1] = "line 2 edited".into();
        base_lines[27] = "line 28 edited".into();
        std::fs::write(&target, format!("{}\n", base_lines.join("\n"))).expect("write edited");

        let unstaged_diff = get_file_diff(&repo, "notes.txt", false, false).expect("unstaged diff");
        assert_eq!(unstaged_diff.hunks.len(), 2);

        // Stage ONLY the first hunk.
        stage_hunk(&repo, &unstaged_diff.hunks[0].patch).expect("stage first hunk");
        let details = get_worktree_details(&repo).expect("details after hunk stage");
        assert_eq!(details.changes.len(), 1);
        assert!(details.changes[0].staged);
        assert!(details.changes[0].unstaged);

        let staged_diff = get_file_diff(&repo, "notes.txt", true, false).expect("staged diff");
        assert_eq!(staged_diff.hunks.len(), 1);
        let remaining_unstaged =
            get_file_diff(&repo, "notes.txt", false, false).expect("remaining unstaged");
        assert_eq!(remaining_unstaged.hunks.len(), 1);

        // Unstage the first hunk back out of the index, then discard it in worktree.
        unstage_hunk(&repo, &staged_diff.hunks[0].patch).expect("unstage hunk");
        let after_unstage = get_worktree_details(&repo).expect("details");
        assert!(!after_unstage.changes[0].staged);
        assert!(after_unstage.changes[0].unstaged);

        discard_hunk(&repo, &unstaged_diff.hunks[0].patch).expect("discard hunk 0");
        let after_discard_hunk = get_file_diff(&repo, "notes.txt", false, false).expect("diff");
        assert_eq!(after_discard_hunk.hunks.len(), 1);

        // Stage remaining file change and commit.
        stage_file(&repo, "notes.txt").expect("stage file");
        let commit_msg = commit_staged(&repo, "update line 28").expect("commit");
        assert!(!commit_msg.is_empty());

        let clean = get_worktree_details(&repo).expect("clean details");
        assert!(clean.changes.is_empty());

        // Untracked diff + discard flow.
        std::fs::write(repo.join("temp.txt"), "hello\nworld\n").expect("write temp");
        let untracked = get_file_diff(&repo, "temp.txt", false, true).expect("untracked diff");
        assert_eq!(untracked.hunks.len(), 1);
        assert_eq!(untracked.hunks[0].lines.len(), 2);
        discard_file(&repo, "temp.txt", true).expect("discard untracked");
        assert!(!repo.join("temp.txt").exists());
    }

    #[test]
    fn rejects_traversal_paths() {
        assert!(validate_repo_relative_path("../etc/passwd").is_err());
        assert!(validate_repo_relative_path("/abs/path").is_err());
        assert!(validate_repo_relative_path("a\\b\\..\\..\\c").is_err());
        assert_eq!(
            validate_repo_relative_path("src\\main.rs").expect("valid"),
            "src/main.rs"
        );
    }

    proptest! {
        #[test]
        fn unified_diff_and_porcelain_parsers_never_panic(raw in ".*") {
            let _ = parse_unified_diff("file.txt", false, &raw);
            let _ = parse_porcelain_v2_details(raw.as_bytes());
        }
    }
}
