use std::path::{Component, Path, PathBuf};

use engine_git::normalize_host_path;
use engine_protocol::{FileDocument, FileTreeEntry};

use crate::EngineError;

pub const MAX_EDITOR_FILE_BYTES: usize = 2 * 1024 * 1024;
const SKIPPED_TREE_DIRS: &[&str] = &[".git"];
const SKIPPED_FLAT_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    "dist",
    ".svelte-kit",
    "build",
];

/// Canonicalizes `worktree_root` and validates `rel_path` strictly inside it (blocking traversal and symlinks).
pub fn resolve_worktree_subpath(
    worktree_root: &Path,
    rel_path: &str,
    must_exist: bool,
) -> Result<(PathBuf, String), EngineError> {
    let canon_root = normalize_host_path(worktree_root);
    if !canon_root.is_dir() {
        return Err(EngineError::InvalidPath(format!(
            "worktree root is not a directory: {}",
            canon_root.display()
        )));
    }

    let trimmed = rel_path.trim();
    if trimmed.contains('\0') {
        return Err(EngineError::InvalidPath("path contains NUL byte".into()));
    }

    let normalized_rel = trimmed.replace('\\', "/");
    if normalized_rel.starts_with('/') {
        return Err(EngineError::InvalidPath(format!(
            "absolute paths are not permitted: {trimmed}"
        )));
    }

    let mut clean_parts = Vec::new();
    for comp in Path::new(&normalized_rel).components() {
        match comp {
            Component::Normal(seg) => {
                let s = seg.to_string_lossy();
                if !s.is_empty() {
                    clean_parts.push(s.into_owned());
                }
            }
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(EngineError::InvalidPath(format!(
                    "path traversal outside worktree rejected: {trimmed}"
                )));
            }
        }
    }

    let mut candidate = canon_root.clone();
    for part in &clean_parts {
        candidate.push(part);
    }

    if must_exist {
        if !candidate.exists() {
            return Err(EngineError::NotFound(format!("path {trimmed}")));
        }
        let canon_target = normalize_host_path(&candidate);
        if !canon_target.starts_with(&canon_root) {
            return Err(EngineError::InvalidPath(format!(
                "path resolves outside worktree boundary: {trimmed}"
            )));
        }
        return Ok((canon_target, clean_parts.join("/")));
    }

    // For writes/creates, verify the deepest existing ancestor stays inside `canon_root`.
    let mut probe = candidate.as_path();
    while !probe.exists() {
        let Some(parent) = probe.parent() else {
            return Err(EngineError::InvalidPath(format!(
                "invalid target path: {trimmed}"
            )));
        };
        probe = parent;
    }
    let canon_ancestor = normalize_host_path(probe);
    if !canon_ancestor.starts_with(&canon_root) {
        return Err(EngineError::InvalidPath(format!(
            "target resolves outside worktree boundary: {trimmed}"
        )));
    }

    Ok((candidate, clean_parts.join("/")))
}

/// Lists immediate children of `rel_dir` inside `worktree_root`, directories first.
pub fn list_worktree_dir(
    worktree_root: &Path,
    rel_dir: &str,
) -> Result<Vec<FileTreeEntry>, EngineError> {
    let (target_dir, clean_rel_dir) = resolve_worktree_subpath(worktree_root, rel_dir, true)?;
    if !target_dir.is_dir() {
        return Err(EngineError::InvalidPath(format!(
            "not a directory: {rel_dir}"
        )));
    }

    let canon_root = normalize_host_path(worktree_root);
    let mut entries = Vec::new();
    let rd = std::fs::read_dir(&target_dir).map_err(|e| EngineError::InvalidPath(e.to_string()))?;
    for item in rd {
        let Ok(entry) = item else {
            continue;
        };
        let name = entry.file_name().to_string_lossy().into_owned();
        if SKIPPED_TREE_DIRS.contains(&name.as_str()) {
            continue;
        }
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        let path_obj = entry.path();
        let canon_entry = normalize_host_path(&path_obj);
        if !canon_entry.starts_with(&canon_root) {
            continue;
        }
        let rel_path = if clean_rel_dir.is_empty() {
            name.clone()
        } else {
            format!("{clean_rel_dir}/{name}")
        };
        entries.push(FileTreeEntry {
            name,
            path: rel_path,
            abs_path: canon_entry.to_string_lossy().into_owned(),
            is_dir: meta.is_dir(),
            size: if meta.is_file() { meta.len() } else { 0 },
        });
    }

    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| {
                a.name
                    .to_ascii_lowercase()
                    .cmp(&b.name.to_ascii_lowercase())
            })
            .then_with(|| a.name.cmp(&b.name))
    });
    Ok(entries)
}

/// Reads a bounded UTF-8 file inside `worktree_root`, flagging binary or oversized files safely.
pub fn read_worktree_file(
    worktree_root: &Path,
    rel_path: &str,
) -> Result<FileDocument, EngineError> {
    let (abs_path, clean_rel) = resolve_worktree_subpath(worktree_root, rel_path, true)?;
    let meta = std::fs::metadata(&abs_path).map_err(|e| EngineError::InvalidPath(e.to_string()))?;
    if !meta.is_file() {
        return Err(EngineError::InvalidPath(format!(
            "cannot read non-file path: {clean_rel}"
        )));
    }

    let bytes = std::fs::read(&abs_path).map_err(|e| EngineError::InvalidPath(e.to_string()))?;
    let total_size = meta.len();
    let sample_len = bytes.len().min(8192);
    if bytes[..sample_len].contains(&0) {
        return Ok(FileDocument {
            path: clean_rel,
            abs_path: abs_path.to_string_lossy().into_owned(),
            content: String::new(),
            size: total_size,
            truncated: false,
            is_binary: true,
        });
    }

    let truncated = bytes.len() > MAX_EDITOR_FILE_BYTES;
    let slice = &bytes[..bytes.len().min(MAX_EDITOR_FILE_BYTES)];
    let content = String::from_utf8_lossy(slice).into_owned();
    Ok(FileDocument {
        path: clean_rel,
        abs_path: abs_path.to_string_lossy().into_owned(),
        content,
        size: total_size,
        truncated,
        is_binary: false,
    })
}

/// Writes UTF-8 `content` to a confined relative path inside `worktree_root`.
pub fn write_worktree_file(
    worktree_root: &Path,
    rel_path: &str,
    content: &str,
) -> Result<FileDocument, EngineError> {
    let (target_path, clean_rel) = resolve_worktree_subpath(worktree_root, rel_path, false)?;
    if clean_rel.is_empty() {
        return Err(EngineError::InvalidPath("file path cannot be empty".into()));
    }
    if let Some(parent) = target_path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| EngineError::InvalidPath(e.to_string()))?;
    }
    std::fs::write(&target_path, content.as_bytes())
        .map_err(|e| EngineError::InvalidPath(e.to_string()))?;
    read_worktree_file(worktree_root, &clean_rel)
}

/// Bounded breadth-first file index for `Ctrl/Cmd+K` quick-open, skipping heavy build/vendor folders.
pub fn list_worktree_files_flat(
    worktree_root: &Path,
    limit: usize,
) -> Result<Vec<FileTreeEntry>, EngineError> {
    let canon_root = normalize_host_path(worktree_root);
    if !canon_root.is_dir() {
        return Err(EngineError::InvalidPath(format!(
            "worktree root is not a directory: {}",
            canon_root.display()
        )));
    }
    let cap = limit.clamp(1, 5000);
    let mut out = Vec::new();
    let mut queue = std::collections::VecDeque::new();
    queue.push_back((canon_root.clone(), String::new()));

    while let Some((dir_path, rel_prefix)) = queue.pop_front() {
        if out.len() >= cap {
            break;
        }
        let Ok(rd) = std::fs::read_dir(&dir_path) else {
            continue;
        };
        let mut children: Vec<_> = rd.filter_map(Result::ok).collect();
        children.sort_by_key(|e| e.file_name().to_string_lossy().to_ascii_lowercase());

        for entry in children {
            if out.len() >= cap {
                break;
            }
            let name = entry.file_name().to_string_lossy().into_owned();
            let Ok(meta) = entry.metadata() else {
                continue;
            };
            let entry_path = entry.path();
            let canon_entry = normalize_host_path(&entry_path);
            if !canon_entry.starts_with(&canon_root) {
                continue;
            }
            let rel_path = if rel_prefix.is_empty() {
                name.clone()
            } else {
                format!("{rel_prefix}/{name}")
            };
            if meta.is_dir() {
                if !SKIPPED_FLAT_DIRS
                    .iter()
                    .any(|d| name.eq_ignore_ascii_case(d))
                {
                    queue.push_back((canon_entry, rel_path));
                }
            } else if meta.is_file() {
                out.push(FileTreeEntry {
                    name,
                    path: rel_path,
                    abs_path: canon_entry.to_string_lossy().into_owned(),
                    is_dir: false,
                    size: meta.len(),
                });
            }
        }
    }

    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn lists_reads_writes_and_blocks_traversal() {
        let tmp = tempdir().expect("tempdir");
        let root = tmp.path().join("wt");
        std::fs::create_dir_all(root.join("src")).expect("mkdir src");
        std::fs::create_dir_all(root.join(".git")).expect("mkdir .git");
        std::fs::write(root.join(".git/HEAD"), "ref: refs/heads/main\n").expect("git head");
        std::fs::write(root.join("README.md"), "# Keel\n").expect("readme");
        std::fs::write(root.join("src/main.rs"), "fn main() {}\n").expect("main.rs");
        std::fs::write(root.join("bin.dat"), [0u8, 1, 2, 3]).expect("bin");

        let root_entries = list_worktree_dir(&root, "").expect("list root");
        assert_eq!(root_entries[0].name, "src");
        assert!(root_entries[0].is_dir);
        assert!(!root_entries.iter().any(|e| e.name == ".git"));

        let doc = read_worktree_file(&root, "src/main.rs").expect("read main.rs");
        assert_eq!(doc.content, "fn main() {}\n");
        assert!(!doc.is_binary);

        let bin = read_worktree_file(&root, "bin.dat").expect("read bin");
        assert!(bin.is_binary);

        let saved = write_worktree_file(&root, "src/lib.rs", "pub fn x() {}\n").expect("save");
        assert_eq!(saved.content, "pub fn x() {}\n");

        // Reject traversal & absolute escape attempts.
        assert!(resolve_worktree_subpath(&root, "../secret.txt", false).is_err());
        assert!(resolve_worktree_subpath(&root, "/etc/passwd", false).is_err());
        assert!(read_worktree_file(&root, "..\\secret.txt").is_err());
    }
}
