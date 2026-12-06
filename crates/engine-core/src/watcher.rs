//! Debounced multi-subscriber file watcher with reference-counted OS watches and
//! missing-ancestor fallback adapted from `codex-rs/file-watcher`.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use engine_git::normalize_host_path;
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
    resolved.is_dir().then(|| normalize_host_path(&resolved))
}

/// Resolves `(watch_target, recursive_mode)` with ancestor fallback if `target` does not exist yet.
fn resolve_watch_target(target: &Path, desired: RecursiveMode) -> Option<(PathBuf, RecursiveMode)> {
    let mut cursor = target.to_path_buf();
    let mut descended = false;
    while !cursor.exists() {
        descended = true;
        let parent = cursor.parent()?;
        cursor = parent.to_path_buf();
    }
    let normalized = normalize_host_path(&cursor);
    let mode = if descended || normalized.is_dir() {
        desired
    } else {
        RecursiveMode::NonRecursive
    };
    Some((normalized, mode))
}

#[derive(Clone)]
struct SubscriberEntry {
    filter_root: PathBuf,
    linked_git: Option<PathBuf>,
    watch_key: WatchKey,
    git_watch_key: Option<WatchKey>,
    callback: Arc<dyn Fn() + Send + Sync>,
}

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct WatchKey {
    path: PathBuf,
    recursive: bool,
}

#[derive(Default)]
struct WatcherRegistry {
    next_id: u64,
    subscribers: HashMap<u64, SubscriberEntry>,
    refcounts: HashMap<WatchKey, usize>,
}

/// Shared multi-subscriber file watcher with reference-counted OS watches.
pub struct FileWatcher {
    inner: Arc<FileWatcherInner>,
}

struct FileWatcherInner {
    registry: Mutex<WatcherRegistry>,
    debouncer: Mutex<Option<Debouncer<RecommendedWatcher>>>,
}

impl FileWatcher {
    pub fn new() -> Self {
        let registry = Mutex::new(WatcherRegistry::default());
        let inner = Arc::new(FileWatcherInner {
            registry,
            debouncer: Mutex::new(None),
        });
        let weak = Arc::downgrade(&inner);
        let debouncer_res = new_debouncer(WATCH_DEBOUNCE, move |res: DebounceEventResult| {
            let Ok(events) = res else {
                return;
            };
            let Some(inner_ref) = weak.upgrade() else {
                return;
            };
            let subscribers: Vec<SubscriberEntry> = {
                inner_ref
                    .registry
                    .lock()
                    .subscribers
                    .values()
                    .cloned()
                    .collect()
            };
            for sub in subscribers {
                let matched = events.iter().any(|ev| {
                    let ev_path = normalize_host_path(&ev.path);
                    if let Some(ref git_dir) = sub.linked_git {
                        if ev_path.starts_with(git_dir) {
                            let rel = ev_path.strip_prefix(git_dir).unwrap_or(&ev_path);
                            let first = rel
                                .components()
                                .next()
                                .map(|c| c.as_os_str().to_string_lossy().into_owned());
                            return matches!(first.as_deref(), Some("index" | "HEAD" | "refs"));
                        }
                    }
                    ev_path.starts_with(&sub.filter_root)
                        && !should_ignore_watch_path(&sub.filter_root, &ev_path)
                });
                if matched {
                    (sub.callback)();
                }
            }
        });
        match debouncer_res {
            Ok(d) => {
                *inner.debouncer.lock() = Some(d);
            }
            Err(err) => {
                warn!("failed to create shared file watcher: {err}");
            }
        }
        Self { inner }
    }

    pub fn register<F>(
        &self,
        root_path: PathBuf,
        recursive: RecursiveMode,
        callback: F,
    ) -> Option<WatchRegistration>
    where
        F: Fn() + Send + Sync + 'static,
    {
        let (watch_target, actual_mode) = resolve_watch_target(&root_path, recursive)?;
        let filter_root = normalize_host_path(&root_path);
        let linked_git = if root_path.is_dir() {
            linked_git_dir(&filter_root)
        } else {
            None
        };

        let main_key = WatchKey {
            path: watch_target.clone(),
            recursive: matches!(actual_mode, RecursiveMode::Recursive),
        };
        let git_key = linked_git.as_ref().map(|p| WatchKey {
            path: p.clone(),
            recursive: false,
        });

        let mut need_watch_main = false;
        let mut need_watch_git = false;

        let sub_id = {
            let mut reg = self.inner.registry.lock();
            reg.next_id = reg.next_id.saturating_add(1);
            let id = reg.next_id;

            let main_count = reg.refcounts.entry(main_key.clone()).or_insert(0);
            if *main_count == 0 {
                need_watch_main = true;
            }
            *main_count += 1;

            if let Some(ref gk) = git_key {
                let git_count = reg.refcounts.entry(gk.clone()).or_insert(0);
                if *git_count == 0 {
                    need_watch_git = true;
                }
                *git_count += 1;
            }

            reg.subscribers.insert(
                id,
                SubscriberEntry {
                    filter_root,
                    linked_git,
                    watch_key: main_key.clone(),
                    git_watch_key: git_key.clone(),
                    callback: Arc::new(callback),
                },
            );
            id
        };

        let mut debouncer_guard = self.inner.debouncer.lock();
        if let Some(ref mut debouncer) = *debouncer_guard {
            if need_watch_main {
                let mode = if main_key.recursive {
                    RecursiveMode::Recursive
                } else {
                    RecursiveMode::NonRecursive
                };
                if let Err(err) = debouncer.watcher().watch(&main_key.path, mode) {
                    warn!(path = %main_key.path.display(), "failed watching path: {err}");
                    drop(debouncer_guard);
                    self.unregister(sub_id);
                    return None;
                }
            }
            if need_watch_git {
                if let Some(ref gk) = git_key {
                    let _ = debouncer
                        .watcher()
                        .watch(&gk.path, RecursiveMode::NonRecursive);
                }
            }
        }
        drop(debouncer_guard);

        Some(WatchRegistration {
            id: AtomicU64::new(sub_id),
            inner: Arc::clone(&self.inner),
        })
    }

    pub fn active_watch_count(&self) -> usize {
        self.inner.registry.lock().refcounts.len()
    }

    fn unregister(&self, sub_id: u64) {
        unregister_inner(&self.inner, sub_id);
    }
}

impl Default for FileWatcher {
    fn default() -> Self {
        Self::new()
    }
}

fn unregister_inner(inner: &FileWatcherInner, sub_id: u64) {
    let mut to_unwatch: Vec<PathBuf> = Vec::new();
    {
        let mut reg = inner.registry.lock();
        let Some(entry) = reg.subscribers.remove(&sub_id) else {
            return;
        };
        if let Some(count) = reg.refcounts.get_mut(&entry.watch_key) {
            *count = count.saturating_sub(1);
            if *count == 0 {
                reg.refcounts.remove(&entry.watch_key);
                if !reg.refcounts.keys().any(|k| k.path == entry.watch_key.path) {
                    to_unwatch.push(entry.watch_key.path.clone());
                }
            }
        }
        if let Some(ref gk) = entry.git_watch_key {
            if let Some(count) = reg.refcounts.get_mut(gk) {
                *count = count.saturating_sub(1);
                if *count == 0 {
                    reg.refcounts.remove(gk);
                    if !reg.refcounts.keys().any(|k| k.path == gk.path) {
                        to_unwatch.push(gk.path.clone());
                    }
                }
            }
        }
    }
    if !to_unwatch.is_empty() {
        if let Some(ref mut debouncer) = *inner.debouncer.lock() {
            for path in to_unwatch {
                let _ = debouncer.watcher().unwatch(&path);
            }
        }
    }
}

/// RAII handle that unregisters a watcher subscription when dropped.
pub struct WatchRegistration {
    id: AtomicU64,
    inner: Arc<FileWatcherInner>,
}

impl Drop for WatchRegistration {
    fn drop(&mut self) {
        let id = self.id.swap(0, Ordering::AcqRel);
        if id != 0 {
            unregister_inner(&self.inner, id);
        }
    }
}

/// Event-driven, debounced watcher watching strictly the active worktree directory.
pub struct ActiveWorktreeWatcher {
    watcher: FileWatcher,
    active: Mutex<Option<(String, WatchRegistration)>>,
    signal_tx: mpsc::Sender<String>,
}

impl ActiveWorktreeWatcher {
    pub fn new(signal_tx: mpsc::Sender<String>) -> Self {
        Self {
            watcher: FileWatcher::new(),
            active: Mutex::new(None),
            signal_tx,
        }
    }

    /// Switches watching exclusively to `(worktree_id, root_path)`, dropping any prior watcher.
    pub fn watch(&self, worktree_id: String, root_path: PathBuf) {
        let mut guard = self.active.lock();
        if guard.as_ref().is_some_and(|(id, _)| id == &worktree_id) {
            return;
        }
        *guard = None;

        if !root_path.is_dir() {
            return;
        }

        let wt_id = worktree_id.clone();
        let signal_tx = self.signal_tx.clone();
        if let Some(reg) =
            self.watcher
                .register(root_path.clone(), RecursiveMode::Recursive, move || {
                    let _ = signal_tx.try_send(wt_id.clone());
                })
        {
            debug!(worktree_id = %worktree_id, path = %root_path.display(), "watching active worktree");
            *guard = Some((worktree_id, reg));
        }
    }

    pub fn clear(&self) {
        *self.active.lock() = None;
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
    use tempfile::tempdir;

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

    #[test]
    fn refcounts_shared_watches_and_supports_ancestor_fallback() {
        let tmp = tempdir().expect("tempdir");
        let shared_dir = tmp.path().join("worktree");
        std::fs::create_dir_all(&shared_dir).expect("mkdir");

        let watcher = FileWatcher::new();
        let sub1 = watcher
            .register(shared_dir.clone(), RecursiveMode::Recursive, || {})
            .expect("sub1");
        let sub2 = watcher
            .register(shared_dir.clone(), RecursiveMode::Recursive, || {})
            .expect("sub2");
        assert_eq!(watcher.active_watch_count(), 1);
        drop(sub1);
        assert_eq!(watcher.active_watch_count(), 1);
        drop(sub2);
        assert_eq!(watcher.active_watch_count(), 0);

        // Missing child directory falls back to existing parent directory cleanly.
        let future_child = tmp.path().join("not_created_yet/nested");
        let fallback_sub = watcher
            .register(future_child, RecursiveMode::Recursive, || {})
            .expect("ancestor fallback");
        assert_eq!(watcher.active_watch_count(), 1);
        drop(fallback_sub);
        assert_eq!(watcher.active_watch_count(), 0);
    }
}
