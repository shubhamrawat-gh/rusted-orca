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

    use std::io::Read;
    // Read at most the display limit plus one byte to detect truncation.
    let mut bytes = Vec::new();
    std::fs::File::open(&abs_path)
        .and_then(|file| file.take(MAX_EDITOR_FILE_BYTES as u64 + 1).read_to_end(&mut bytes))
        .map_err(|e| EngineError::InvalidPath(e.to_string()))?;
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

/// Bounded parallel gitignore-aware file index for `Ctrl/Cmd+K` quick-open.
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
    let cap = limit.clamp(1, 25_000);
    let threads = std::thread::available_parallelism()
        .map_or(2, |n| n.get())
        .clamp(2, 6);

    let collected = parking_lot::Mutex::new(Vec::<FileTreeEntry>::new());
    let seen_count = std::sync::atomic::AtomicUsize::new(0);

    let mut builder = ignore::WalkBuilder::new(&canon_root);
    builder
        .hidden(false)
        .git_ignore(true)
        .git_global(true)
        .git_exclude(true)
        .ignore(true)
        .parents(true)
        .require_git(false)
        .follow_links(false)
        .threads(threads)
        .filter_entry(|entry| {
            if entry.depth() == 0 {
                return true;
            }
            let name = entry.file_name().to_string_lossy();
            !SKIPPED_FLAT_DIRS
                .iter()
                .any(|skipped| name.eq_ignore_ascii_case(skipped))
        });

    let root_for_workers = canon_root.clone();
    builder.build_parallel().run(|| {
        let root_ref = &root_for_workers;
        let collected_ref = &collected;
        let count_ref = &seen_count;
        Box::new(move |res| {
            if count_ref.load(std::sync::atomic::Ordering::Relaxed) >= cap {
                return ignore::WalkState::Quit;
            }
            let Ok(entry) = res else {
                return ignore::WalkState::Continue;
            };
            if entry.depth() == 0 || entry.path_is_symlink() {
                return ignore::WalkState::Continue;
            }
            if !entry.file_type().is_some_and(|ft| ft.is_file()) {
                return ignore::WalkState::Continue;
            }
            let abs_path = entry.path();
            let Ok(rel) = abs_path.strip_prefix(root_ref) else {
                return ignore::WalkState::Continue;
            };
            let rel_str = rel.to_string_lossy().replace('\\', "/");
            if rel_str.is_empty() {
                return ignore::WalkState::Continue;
            }
            let name = entry.file_name().to_string_lossy().into_owned();
            let size = entry.metadata().map(|m| m.len()).unwrap_or(0);

            let prev = count_ref.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            if prev >= cap {
                return ignore::WalkState::Quit;
            }

            collected_ref.lock().push(FileTreeEntry {
                name,
                path: rel_str,
                abs_path: abs_path.to_string_lossy().into_owned(),
                is_dir: false,
                size,
            });
            if prev + 1 >= cap {
                ignore::WalkState::Quit
            } else {
                ignore::WalkState::Continue
            }
        })
    });

    let mut out = collected.into_inner();
    out.sort_by(|a, b| a.path.cmp(&b.path));
    out.truncate(cap);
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

    #[test]
    fn flat_index_respects_gitignore_and_skips_vendor_dirs() {
        let tmp = tempdir().expect("tempdir");
        let root = tmp.path();
        std::fs::create_dir_all(root.join("src")).expect("mkdir src");
        std::fs::create_dir_all(root.join("ignored_build")).expect("mkdir ignored");
        std::fs::create_dir_all(root.join("node_modules/pkg")).expect("mkdir node_modules");
        std::fs::write(root.join(".gitignore"), "ignored_build/\n*.secret\n").expect("gitignore");
        std::fs::write(root.join("src/app.rs"), "fn main() {}\n").expect("app");
        std::fs::write(root.join("ignored_build/out.bin"), "ignored").expect("out");
        std::fs::write(root.join("top.secret"), "ignored").expect("secret");
        std::fs::write(root.join("node_modules/pkg/index.js"), "ignored").expect("nm");

        let flat = list_worktree_files_flat(root, 1000).expect("flat index");
        let paths: Vec<&str> = flat.iter().map(|e| e.path.as_str()).collect();
        assert!(paths.contains(&"src/app.rs"));
        assert!(!paths.iter().any(|p| p.contains("ignored_build")));
        assert!(!paths.iter().any(|p| p.ends_with(".secret")));
        assert!(!paths.iter().any(|p| p.contains("node_modules")));
    }
}
