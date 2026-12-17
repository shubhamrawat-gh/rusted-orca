//! Project-relative reservations shared by all linked worktrees in this engine.
use super::{
    files, normalize_host_path, now_epoch_ms, AgentStatus, Engine, EngineError, EngineEvent,
};
use engine_protocol::{FileLock, FileLockAction};
use parking_lot::RwLock;
use std::path::Path;
use tokio::sync::broadcast;
use uuid::Uuid;

pub(super) struct FileLocks {
    entries: RwLock<Vec<FileLock>>,
    events: broadcast::Sender<EngineEvent>,
}

impl FileLocks {
    pub fn new(events: broadcast::Sender<EngineEvent>) -> Self {
        Self {
            entries: RwLock::default(),
            events,
        }
    }

    fn changed(&self, project_id: &str) {
        let _ = self.events.send(EngineEvent::FileLocksChanged {
            project_id: project_id.into(),
        });
    }

    pub fn remove_where(&self, predicate: impl Fn(&FileLock) -> bool) {
        let mut locks = self.entries.write();
        let mut changed = std::collections::HashSet::new();
        locks.retain(|l| {
            if predicate(l) {
                changed.insert(l.project_id.clone());
                return false;
            }
            true
        });
        for project in changed {
            self.changed(&project);
        }
    }

    pub fn release_session(&self, session: &str) {
        self.remove_where(|l| l.session_id.as_deref() == Some(session));
    }
}

fn same_path(a: &str, b: &str) -> bool {
    a == b || (cfg!(windows) && a.to_lowercase() == b.to_lowercase())
}

// Resolve existing links, including an aliased parent of a file about to be created.
fn lock_path(root: &Path, path: &str) -> Result<String, EngineError> {
    let (target, clean) = files::resolve_worktree_subpath(root, path, false)?;
    let invalid = || EngineError::InvalidPath(format!("Expected a project file, got {path:?}"));
    if clean.is_empty() || target.is_dir() || clean.contains(':') || path.ends_with(['/', '\\']) {
        return Err(invalid());
    }
    let mut ancestor = target.as_path();
    while !ancestor.try_exists().map_err(|_| invalid())? {
        if ancestor.is_symlink() {
            return Err(invalid());
        }
        ancestor = ancestor.parent().ok_or_else(invalid)?;
    }
    if ancestor != target && !ancestor.is_dir() {
        return Err(invalid());
    }
    let resolved =
        normalize_host_path(ancestor).join(target.strip_prefix(ancestor).map_err(|_| invalid())?);
    let rel = resolved
        .strip_prefix(normalize_host_path(root))
        .map_err(|_| invalid())?;
    if rel.iter().any(|s| s.eq_ignore_ascii_case(".git")) {
        return Err(invalid());
    }
    Ok(rel
        .to_str()
        .ok_or_else(invalid)?
        .replace('\\', "/")
        .trim_end_matches('/')
        .to_owned())
}

fn conflict(lock: &FileLock) -> EngineError {
    EngineError::FileLock(format!(
        "{} is locked by {} in worktree {}.",
        lock.path, lock.owner, lock.worktree_id
    ))
}

impl Engine {
    fn lock_scope(&self, wt: &str) -> Result<engine_store::WorktreeMetaRecord, EngineError> {
        self.inner
            .store
            .get_worktree_meta(wt)?
            .ok_or_else(|| EngineError::NotFound(format!("worktree {wt}")))
    }

    pub fn list_file_locks(&self, wt: &str) -> Result<Vec<FileLock>, EngineError> {
        let scope = self.lock_scope(wt)?;
        Ok(self
            .inner
            .file_locks
            .entries
            .read()
            .iter()
            .filter(|l| l.project_id == scope.project_id)
            .cloned()
            .collect())
    }

    pub fn acquire_file_lock(
        &self,
        wt: &str,
        path: &str,
        session: Option<&str>,
    ) -> Result<(), EngineError> {
        let registry = &self.inner.file_locks;
        let mut locks = registry.entries.write();
        let scope = self.lock_scope(wt)?;
        let path = lock_path(Path::new(&scope.path), path)?;
        let owner = if let Some(id) = session {
            let info = self.get_terminal(id)?;
            if info.worktree_id != wt
                || info.agent_status == AgentStatus::Exited
                || info.exit_code.is_some()
            {
                return Err(EngineError::FileLock(
                    "Choose a running terminal in this worktree.".into(),
                ));
            }
            format!(
                "{} · {}",
                info.agent_preset.unwrap_or(info.title),
                id.chars().take(8).collect::<String>()
            )
        } else {
            "Keel editor".into()
        };
        if let Some(existing) = locks
            .iter()
            .find(|l| l.project_id == scope.project_id && same_path(&l.path, &path))
        {
            if existing.worktree_id == wt && existing.session_id.as_deref() == session {
                return Ok(());
            }
            return Err(conflict(existing));
        }
        locks.push(FileLock {
            id: Uuid::new_v4().to_string(),
            path,
            owner,
            project_id: scope.project_id.clone(),
            worktree_id: wt.into(),
            session_id: session.map(str::to_owned),
            acquired_ms: now_epoch_ms(),
        });
        registry.changed(&scope.project_id);
        Ok(())
    }

    /// Desktop user override targets a specific acquisition, never a replacement lock.
    pub fn release_file_lock(&self, wt: &str, id: &str) -> Result<(), EngineError> {
        let scope = self.lock_scope(wt)?;
        let registry = &self.inner.file_locks;
        let mut locks = registry.entries.write();
        let pos = locks
            .iter()
            .position(|l| l.project_id == scope.project_id && l.id == id)
            .ok_or_else(|| EngineError::NotFound("file lock already released".into()))?;
        locks.remove(pos);
        registry.changed(&scope.project_id);
        Ok(())
    }

    pub(super) fn session_file_locks(
        &self,
        session: &str,
        action: FileLockAction,
    ) -> Result<Vec<FileLock>, EngineError> {
        if session.is_empty() {
            return Err(EngineError::FileLock(
                "Run in a Keel terminal or pass --session <id>.".into(),
            ));
        }
        let wt = self.get_terminal(session)?.worktree_id;
        match action {
            FileLockAction::List => {}
            FileLockAction::Acquire { path } => {
                self.acquire_file_lock(&wt, &path, Some(session))?
            }
            FileLockAction::Release { path } => {
                let path = lock_path(&self.worktree_path_by_id(&wt)?, &path)?;
                let locks = self.list_file_locks(&wt)?;
                let lock = locks
                    .iter()
                    .find(|l| same_path(&l.path, &path))
                    .ok_or_else(|| EngineError::NotFound(format!("lock for {path}")))?;
                if lock.session_id.as_deref() != Some(session) {
                    return Err(conflict(lock));
                }
                self.release_file_lock(&wt, &lock.id)?;
            }
        }
        self.list_file_locks(&wt)
    }

    // Keep the read guard through the mutation so a competing claim cannot race a save.
    pub(super) fn with_editor_access<T>(
        &self,
        wt: &str,
        root: &Path,
        paths: impl FnOnce() -> Result<Vec<String>, EngineError>,
        write: impl FnOnce() -> Result<T, EngineError>,
    ) -> Result<T, EngineError> {
        let locks = self.inner.file_locks.entries.read();
        if !locks.is_empty() {
            let scope = self.lock_scope(wt)?;
            if !locks.iter().any(|l| l.project_id == scope.project_id) {
                return write();
            }
            for path in paths()? {
                let path = lock_path(root, &path)?;
                if let Some(lock) = locks.iter().find(|l| {
                    l.project_id == scope.project_id
                        && same_path(&l.path, &path)
                        && (l.worktree_id != wt || l.session_id.is_some())
                }) {
                    return Err(conflict(lock));
                }
            }
        }
        write()
    }
}
