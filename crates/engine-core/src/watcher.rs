use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use notify_debouncer_mini::notify::{RecommendedWatcher, RecursiveMode};
use notify_debouncer_mini::{new_debouncer, DebounceEventResult, Debouncer};
use parking_lot::Mutex;
use tokio::sync::mpsc;
use tracing::{debug, warn};

const WATCH_DEBOUNCE: Duration = Duration::from_millis(250);
const IGNORED_COMPONENTS: &[&str] = &["node_modules", "target", "dist", ".svelte-kit", "build"];

/// Returns `true` when an FS event path should be ignored by the debounced git watcher.
///
/// Ignores build/package output folders (`node_modules`, `target`, `dist`, `.svelte-kit`, `build`)
/// and `.git` internals except `.git/index`, `.git/HEAD`, and `.git/refs`.
pub fn should_ignore_watch_path(worktree_root: &Path, event_path: &Path) -> bool {
    let rel = event_path.strip_prefix(worktree_root).unwrap_or(event_path);
    let parts: Vec<String> = rel
        .components()
        .map(|c| c.as_os_str().to_string_lossy().into_owned())
        .collect();

    if parts.iter().any(|p| {
        IGNORED_COMPONENTS
            .iter()
            .any(|ignored| p.eq_ignore_ascii_case(ignored))
    }) {
        return true;
    }

    if let Some(git_idx) = parts.iter().position(|p| p == ".git") {
        let after_git = parts.get(git_idx + 1).map(String::as_str);
        return !matches!(after_git, Some("index" | "HEAD" | "refs"));
    }

    false
}

/// Resolves the actual `.git` metadata directory for linked worktrees (where `.git` is a `gitdir:` file).
fn linked_git_dir(worktree_root: &Path) -> Option<PathBuf> {
    let dot_git = worktree_root.join(".git");
    if !dot_git.is_file() {
        return None;
    }
    let text = std::fs::read_to_string(&dot_git).ok()?;
    let raw = text.lines().next()?.strip_prefix("gitdir:")?.trim();
    let p = PathBuf::from(raw);
    let resolved = if p.is_absolute() {
        p
    } else {
        worktree_root.join(p)
    };
    resolved.is_dir().then_some(resolved)
}

/// Event-driven, debounced watcher watching strictly the active worktree directory.
pub struct ActiveWorktreeWatcher {
    state: Mutex<Option<ActiveWatchHandle>>,
    signal_tx: mpsc::Sender<String>,
}

struct ActiveWatchHandle {
    worktree_id: String,
    _debouncer: Debouncer<RecommendedWatcher>,
}

impl ActiveWorktreeWatcher {
    pub fn new(signal_tx: mpsc::Sender<String>) -> Self {
        Self {
            state: Mutex::new(None),
            signal_tx,
        }
    }

    /// Switches watching exclusively to `(worktree_id, root_path)`, dropping any prior watcher.
    pub fn watch(&self, worktree_id: String, root_path: PathBuf) {
        let mut guard = self.state.lock();
        if guard.as_ref().is_some_and(|h| h.worktree_id == worktree_id) {
            return;
        }
        *guard = None;

        if !root_path.is_dir() {
            return;
        }

        let watch_root = root_path.clone();
        let linked_git = linked_git_dir(&root_path);
        let linked_git_check = linked_git.clone();
        let wt_id_for_cb = worktree_id.clone();
        let signal_tx = self.signal_tx.clone();

        let debouncer_res = new_debouncer(WATCH_DEBOUNCE, move |res: DebounceEventResult| {
            let Ok(events) = res else {
                return;
            };
            let relevant = events.iter().any(|ev| {
                if let Some(ref git_dir) = linked_git_check {
                    if ev.path.starts_with(git_dir) {
                        let rel = ev.path.strip_prefix(git_dir).unwrap_or(&ev.path);
                        let first = rel
                            .components()
                            .next()
                            .map(|c| c.as_os_str().to_string_lossy().into_owned());
                        return matches!(first.as_deref(), Some("index" | "HEAD" | "refs"));
                    }
                }
                !should_ignore_watch_path(&watch_root, &ev.path)
            });
            if relevant {
                let _ = signal_tx.try_send(wt_id_for_cb.clone());
            }
        });

        let mut debouncer = match debouncer_res {
            Ok(d) => d,
            Err(err) => {
                warn!(worktree_id = %worktree_id, "failed to create worktree watcher: {err}");
                return;
            }
        };

        if let Err(err) = debouncer
            .watcher()
            .watch(&root_path, RecursiveMode::Recursive)
        {
            warn!(path = %root_path.display(), "failed watching worktree: {err}");
            return;
        }
        if let Some(ref git_dir) = linked_git {
            let _ = debouncer
                .watcher()
                .watch(git_dir, RecursiveMode::NonRecursive);
        }

        debug!(worktree_id = %worktree_id, path = %root_path.display(), "watching active worktree");
        *guard = Some(ActiveWatchHandle {
            worktree_id,
            _debouncer: debouncer,
        });
    }

    pub fn clear(&self) {
        *self.state.lock() = None;
    }
}

pub fn spawn_watch_dispatcher<F>(mut signal_rx: mpsc::Receiver<String>, handler: Arc<F>)
where
    F: Fn(&str) + Send + Sync + 'static,
{
    let _ = std::thread::Builder::new()
        .name("keel-wt-watch".into())
        .spawn(move || {
            while let Some(wt_id) = signal_rx.blocking_recv() {
                handler(&wt_id);
            }
        });
}

/// Watches `config.toml` / `agents.toml` for external edits with debouncing for live hot-reload.
pub fn watch_config_dir<F>(config_dir: &Path, on_change: F) -> Option<Debouncer<RecommendedWatcher>>
where
    F: Fn() + Send + Sync + 'static,
{
    if !config_dir.is_dir() {
        return None;
    }
    let callback = Arc::new(on_change);
    let mut debouncer = new_debouncer(WATCH_DEBOUNCE, move |res: DebounceEventResult| {
        let Ok(events) = res else {
            return;
        };
        let relevant = events.iter().any(|ev| {
            ev.path
                .file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|name| {
                    name.eq_ignore_ascii_case("config.toml")
                        || name.eq_ignore_ascii_case("agents.toml")
                })
        });
        if relevant {
            callback();
        }
    })
    .ok()?;
    debouncer
        .watcher()
        .watch(config_dir, RecursiveMode::NonRecursive)
        .ok()?;
    Some(debouncer)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filters_ignored_dirs_and_git_internals_except_index_head_refs() {
        let root = Path::new("/repo");
        assert!(should_ignore_watch_path(
            root,
            Path::new("/repo/node_modules/pkg/index.js")
        ));
        assert!(should_ignore_watch_path(
            root,
            Path::new("/repo/target/debug/app.exe")
        ));
        assert!(should_ignore_watch_path(
            root,
            Path::new("/repo/.git/objects/ab/1234")
        ));
        assert!(!should_ignore_watch_path(
            root,
            Path::new("/repo/.git/index")
        ));
        assert!(!should_ignore_watch_path(
            root,
            Path::new("/repo/.git/HEAD")
        ));
        assert!(!should_ignore_watch_path(
            root,
            Path::new("/repo/src/main.rs")
        ));
    }
}
