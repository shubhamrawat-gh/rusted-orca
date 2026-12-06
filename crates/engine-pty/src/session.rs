use std::collections::{HashMap, VecDeque};
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

use engine_platform::ProcessTreeGuard;
use engine_protocol::{AgentStatus, TerminalSessionInfo};
use parking_lot::{Condvar, Mutex, RwLock};
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use tokio::runtime::Runtime;
use tokio::sync::{broadcast, mpsc, Notify};
use tracing::{debug, warn};
use uuid::Uuid;

use crate::head_tail::format_head_tail;
#[cfg(windows)]
use crate::tty_input::WindowsTtyInputNormalizer;
use crate::{ByteRingBuffer, PtyError};

/// Chunk size used when blocking-reading raw PTY bytes.
pub const PTY_READ_CHUNK_BYTES: usize = 16 * 1024;
/// Maximum payload per emitted downstream WebView frame.
pub const PTY_FRAME_MAX_BYTES: usize = 64 * 1024;
/// Staged bytes at which reader threads pause to apply ConPTY/PTY backpressure.
pub const PTY_STAGED_HIGH_WATER_BYTES: usize = 512 * 1024;
/// Staged bytes threshold below which a throttled reader resumes.
pub const PTY_STAGED_LOW_WATER_BYTES: usize = 128 * 1024;
/// Maximum burst coalescing delay after an immediate leading frame.
pub const PTY_COALESCE_WINDOW: Duration = Duration::from_millis(8);
/// Bounded subscriber channel depth in frames (~1 MiB worst case).
pub const PTY_SUBSCRIBER_QUEUE_DEPTH: usize = 16;

/// Optional synchronous byte observer invoked on PTY reader chunks for low-overhead status tracking.
pub type OutputTap = Arc<dyn Fn(&[u8]) + Send + Sync>;

#[derive(Clone)]
pub struct SpawnSessionConfig {
    pub id: Option<String>,
    pub worktree_id: String,
    pub title: Option<String>,
    pub cwd: PathBuf,
    pub program: String,
    pub args: Vec<String>,
    pub env: Vec<(String, String)>,
    pub cols: u16,
    pub rows: u16,
    pub scrollback_cap_bytes: usize,
    pub agent_preset: Option<String>,
    pub output_tap: Option<OutputTap>,
}

impl std::fmt::Debug for SpawnSessionConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SpawnSessionConfig")
            .field("id", &self.id)
            .field("worktree_id", &self.worktree_id)
            .field("title", &self.title)
            .field("cwd", &self.cwd)
            .field("program", &self.program)
            .field("args", &self.args)
            .field("cols", &self.cols)
            .field("rows", &self.rows)
            .field("scrollback_cap_bytes", &self.scrollback_cap_bytes)
            .field("agent_preset", &self.agent_preset)
            .field("has_output_tap", &self.output_tap.is_some())
            .finish()
    }
}

#[derive(Debug, Clone)]
pub enum PtyEvent {
    SessionExited {
        session_id: String,
        exit_code: Option<u32>,
    },
}

#[derive(Debug)]
struct OutputState {
    ring: ByteRingBuffer,
    staged: VecDeque<u8>,
    subscriber_id: u64,
    subscriber_tx: Option<mpsc::Sender<Vec<u8>>>,
    eof: bool,
    closed: bool,
}

#[derive(Debug)]
struct OutputShared {
    state: Mutex<OutputState>,
    backpressure_cv: Condvar,
    flush_notify: Notify,
}

enum FlushAction {
    Send {
        bytes: Vec<u8>,
        tx: mpsc::Sender<Vec<u8>>,
    },
    Coalesce(Duration),
    Wait,
    Finished,
}

impl OutputShared {
    fn new(scrollback_cap_bytes: usize) -> Arc<Self> {
        Arc::new(Self {
            state: Mutex::new(OutputState {
                ring: ByteRingBuffer::new(scrollback_cap_bytes),
                staged: VecDeque::new(),
                subscriber_id: 0,
                subscriber_tx: None,
                eof: false,
                closed: false,
            }),
            backpressure_cv: Condvar::new(),
            flush_notify: Notify::new(),
        })
    }

    fn has_subscriber(&self) -> bool {
        let guard = self.state.lock();
        guard.subscriber_tx.is_some() && !guard.closed
    }

    fn push_output(&self, chunk: &[u8]) {
        if chunk.is_empty() {
            return;
        }
        let mut guard = self.state.lock();
        guard.ring.push(chunk);
        if guard.subscriber_tx.is_none() || guard.closed {
            return;
        }
        guard.staged.extend(chunk);
        self.flush_notify.notify_one();

        while guard.staged.len() >= PTY_STAGED_HIGH_WATER_BYTES
            && guard.subscriber_tx.is_some()
            && !guard.closed
        {
            self.backpressure_cv
                .wait_for(&mut guard, Duration::from_millis(50));
        }
    }

    fn mark_eof(&self) {
        let mut guard = self.state.lock();
        guard.eof = true;
        self.backpressure_cv.notify_all();
        self.flush_notify.notify_one();
    }

    fn mark_closed(&self) {
        let mut guard = self.state.lock();
        guard.closed = true;
        guard.subscriber_tx = None;
        guard.staged.clear();
        self.backpressure_cv.notify_all();
        self.flush_notify.notify_one();
    }

    fn attach(&self, max_replay_bytes: usize) -> (u64, Vec<u8>, mpsc::Receiver<Vec<u8>>) {
        let (tx, rx) = mpsc::channel(PTY_SUBSCRIBER_QUEUE_DEPTH);
        let mut guard = self.state.lock();
        guard.subscriber_id = guard.subscriber_id.saturating_add(1);
        let id = guard.subscriber_id;
        // Clear any unsent staged bytes since `snapshot_tail` already contains every read byte.
        guard.staged.clear();
        guard.subscriber_tx = Some(tx);
        let replay = guard.ring.snapshot_tail(max_replay_bytes);
        self.backpressure_cv.notify_all();
        self.flush_notify.notify_one();
        (id, replay, rx)
    }

    fn detach(&self, subscriber_id: Option<u64>) {
        let mut guard = self.state.lock();
        let should_clear = match subscriber_id {
            Some(expected) => guard.subscriber_id == expected,
            None => true,
        };
        if should_clear {
            guard.subscriber_tx = None;
            guard.staged.clear();
            self.backpressure_cv.notify_all();
        }
    }

    fn take_flush_action(&self, last_flush: Option<(Instant, bool)>) -> FlushAction {
        let mut guard = self.state.lock();
        if (guard.eof || guard.closed) && guard.staged.is_empty() {
            // Drop the last sender stored in state so attached receivers observe EOF cleanly.
            guard.subscriber_tx = None;
            return FlushAction::Finished;
        }
        if guard.staged.is_empty() || guard.closed {
            return FlushAction::Wait;
        }
        let Some(tx) = guard.subscriber_tx.clone() else {
            return FlushAction::Wait;
        };

        if guard.staged.len() >= PTY_FRAME_MAX_BYTES {
            let drained: Vec<u8> = guard.staged.drain(..PTY_FRAME_MAX_BYTES).collect();
            if guard.staged.len() <= PTY_STAGED_LOW_WATER_BYTES {
                self.backpressure_cv.notify_all();
            }
            return FlushAction::Send { bytes: drained, tx };
        }

        // Only coalesce when the receiver channel is actively draining or the previous flush
        // was a multi-kilobyte burst; interactive keystrokes flush immediately without timer lag.
        let under_burst_or_load = tx.capacity() < PTY_SUBSCRIBER_QUEUE_DEPTH.saturating_sub(2)
            || last_flush.is_some_and(|(_, was_burst)| was_burst);
        let wait_left = if under_burst_or_load {
            last_flush.and_then(|(prev, _)| {
                PTY_COALESCE_WINDOW.checked_sub(Instant::now().saturating_duration_since(prev))
            })
        } else {
            None
        };
        if let Some(delay) = wait_left.filter(|d| !d.is_zero() && !guard.eof) {
            return FlushAction::Coalesce(delay);
        }

        let drained: Vec<u8> = guard.staged.drain(..).collect();
        if guard.staged.len() <= PTY_STAGED_LOW_WATER_BYTES {
            self.backpressure_cv.notify_all();
        }
        FlushAction::Send { bytes: drained, tx }
    }

    fn clear_if_same_sender(&self, sender: &mpsc::Sender<Vec<u8>>) {
        let mut guard = self.state.lock();
        if guard
            .subscriber_tx
            .as_ref()
            .is_some_and(|cur| cur.same_channel(sender))
        {
            guard.subscriber_tx = None;
            guard.staged.clear();
            self.backpressure_cv.notify_all();
        }
    }

    fn stats(&self) -> (usize, usize) {
        let guard = self.state.lock();
        (guard.ring.len(), guard.ring.capacity())
    }

    fn snapshot_tail(&self, max_bytes: usize) -> (Vec<u8>, bool) {
        let guard = self.state.lock();
        let truncated = guard.ring.total_written() > max_bytes as u64;
        (guard.ring.snapshot_tail(max_bytes), truncated)
    }

    fn snapshot_all(&self) -> (Vec<u8>, u64) {
        let guard = self.state.lock();
        (guard.ring.snapshot_all(), guard.ring.total_written())
    }
}

async fn run_flush_loop(output: Arc<OutputShared>) {
    let mut last_flush: Option<(Instant, bool)> = None;
    loop {
        match output.take_flush_action(last_flush) {
            FlushAction::Send { bytes, tx } => {
                let was_burst = bytes.len() >= 4096;
                last_flush = Some((Instant::now(), was_burst));
                if tx.send(bytes).await.is_err() {
                    output.clear_if_same_sender(&tx);
                }
            }
            FlushAction::Coalesce(wait) => {
                tokio::time::sleep(wait).await;
            }
            FlushAction::Wait => {
                output.flush_notify.notified().await;
            }
            FlushAction::Finished => break,
        }
    }
}

struct SessionMeta {
    worktree_id: String,
    title: String,
    shell: String,
    cols: u16,
    rows: u16,
    agent_preset: Option<String>,
    agent_status: AgentStatus,
}

struct PtyWriter {
    inner: Box<dyn Write + Send>,
    #[cfg(windows)]
    normalizer: WindowsTtyInputNormalizer,
}

struct PtySession {
    id: String,
    meta: Mutex<SessionMeta>,
    master: Mutex<Box<dyn MasterPty + Send>>,
    writer: Mutex<Option<PtyWriter>>,
    killer: Mutex<Option<Box<dyn ChildKiller + Send + Sync>>>,
    tree_guard: Option<Arc<ProcessTreeGuard>>,
    output: Arc<OutputShared>,
}

impl PtySession {
    fn info(&self) -> TerminalSessionInfo {
        let meta = self.meta.lock();
        let (buffer_bytes, buffer_capacity) = self.output.stats();
        TerminalSessionInfo {
            id: self.id.clone(),
            worktree_id: meta.worktree_id.clone(),
            title: meta.title.clone(),
            shell: meta.shell.clone(),
            cols: meta.cols,
            rows: meta.rows,
            buffer_bytes,
            buffer_capacity,
            agent_preset: meta.agent_preset.clone(),
            agent_status: meta.agent_status,
        }
    }
}

/// Returned handle when attaching a live viewer to a PTY session.
pub struct AttachedStream {
    pub subscriber_id: u64,
    pub replay: Vec<u8>,
    pub receiver: mpsc::Receiver<Vec<u8>>,
}

/// Cross-platform PTY/ConPTY session registry and stream router.
pub struct PtyManager {
    sessions: Arc<RwLock<HashMap<String, Arc<PtySession>>>>,
    events_tx: broadcast::Sender<PtyEvent>,
    owned_runtime: Option<Runtime>,
    runtime_handle: tokio::runtime::Handle,
}

impl std::fmt::Debug for PtyManager {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("PtyManager")
            .field("session_count", &self.sessions.read().len())
            .finish()
    }
}

impl PtyManager {
    /// Creates a new PTY manager bound to the caller's Tokio runtime if present,
    /// or a lightweight private runtime for synchronous callers/tests.
    pub fn new() -> Result<Self, PtyError> {
        let (owned_runtime, runtime_handle) = match tokio::runtime::Handle::try_current() {
            Ok(handle) => (None, handle),
            Err(_) => {
                let rt = tokio::runtime::Builder::new_multi_thread()
                    .worker_threads(2)
                    .thread_name("keel-pty-rt")
                    .enable_time()
                    .build()?;
                let handle = rt.handle().clone();
                (Some(rt), handle)
            }
        };
        let (events_tx, _) = broadcast::channel(256);
        Ok(Self {
            sessions: Arc::new(RwLock::new(HashMap::new())),
            events_tx,
            owned_runtime,
            runtime_handle,
        })
    }

    pub fn subscribe_events(&self) -> broadcast::Receiver<PtyEvent> {
        self.events_tx.subscribe()
    }

    pub fn spawn_session(&self, cfg: SpawnSessionConfig) -> Result<TerminalSessionInfo, PtyError> {
        let _ = &self.owned_runtime;
        let cols = cfg.cols.max(2);
        let rows = cfg.rows.max(1);
        let session_id = cfg
            .id
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| Uuid::new_v4().to_string());

        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(PtySize {
                rows,
                cols,
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| PtyError::Pty(e.to_string()))?;

        let (resolved_program, resolved_args, extra_path_dir) =
            resolve_spawn_invocation(&cfg.program, &cfg.args);
        let mut cmd = CommandBuilder::new(&resolved_program);
        cmd.args(&resolved_args);
        cmd.cwd(&cfg.cwd);
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");
        if let Some(dir) = extra_path_dir {
            let base_path = std::env::var_os("PATH").unwrap_or_default();
            let mut paths: Vec<PathBuf> = std::env::split_paths(&base_path).collect();
            if !paths.iter().any(|p| p == &dir) {
                paths.insert(0, dir);
                if let Ok(joined) = std::env::join_paths(&paths) {
                    cmd.env("PATH", joined);
                }
            }
        }
        for (k, v) in &cfg.env {
            cmd.env(k, v);
        }

        let mut child = pair
            .slave
            .spawn_command(cmd)
            .map_err(|e| PtyError::Pty(format!("failed to spawn {}: {e}", cfg.program)))?;
        // Drop slave immediately so EOF propagates once the child process exits.
        drop(pair.slave);

        let tree_guard = child
            .process_id()
            .and_then(ProcessTreeGuard::attach_child_pid)
            .map(Arc::new);
        let killer = child.clone_killer();
        let mut reader = pair
            .master
            .try_clone_reader()
            .map_err(|e| PtyError::Pty(e.to_string()))?;
        let writer = pair
            .master
            .take_writer()
            .map_err(|e| PtyError::Pty(e.to_string()))?;

        let shell_label = std::path::Path::new(&cfg.program)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or(&cfg.program)
            .to_string();
        let title = cfg.title.unwrap_or_else(|| shell_label.clone());
        let output = OutputShared::new(cfg.scrollback_cap_bytes);

        let session = Arc::new(PtySession {
            id: session_id.clone(),
            meta: Mutex::new(SessionMeta {
                worktree_id: cfg.worktree_id,
                title,
                shell: shell_label,
                cols,
                rows,
                agent_preset: cfg.agent_preset,
                agent_status: AgentStatus::Idle,
            }),
            master: Mutex::new(pair.master),
            writer: Mutex::new(Some(PtyWriter {
                inner: writer,
                #[cfg(windows)]
                normalizer: WindowsTtyInputNormalizer::default(),
            })),
            killer: Mutex::new(Some(killer)),
            tree_guard,
            output: Arc::clone(&output),
        });

        self.sessions
            .write()
            .insert(session_id.clone(), Arc::clone(&session));

        self.runtime_handle
            .spawn(run_flush_loop(Arc::clone(&output)));

        let reader_session = Arc::clone(&session);
        let reader_id = session_id.clone();
        let output_tap = cfg.output_tap;
        std::thread::Builder::new()
            .name(format!("keel-pty-rd-{:.8}", session_id))
            .spawn(move || {
                let mut buf = vec![0u8; PTY_READ_CHUNK_BYTES];
                #[cfg(windows)]
                let mut init_cpr_handled = false;
                loop {
                    match reader.read(&mut buf) {
                        Ok(0) => {
                            reader_session.output.mark_eof();
                            break;
                        }
                        Ok(n) => {
                            #[cfg(windows)]
                            if !init_cpr_handled {
                                init_cpr_handled = true;
                                if !reader_session.output.has_subscriber() {
                                    if let Some(stripped) =
                                        strip_first_occurrence(&buf[..n], b"\x1b[6n")
                                    {
                                        // Answer ConPTY's initial CPR probe when headless so output flushes immediately.
                                        if let Some(pty_writer) =
                                            reader_session.writer.lock().as_mut()
                                        {
                                            let _ = pty_writer.inner.write_all(b"\x1b[1;1R");
                                            let _ = pty_writer.inner.flush();
                                        }
                                        if let Some(tap) = &output_tap {
                                            if !stripped.is_empty() {
                                                tap(&stripped);
                                            }
                                        }
                                        reader_session.output.push_output(&stripped);
                                        continue;
                                    }
                                }
                            }
                            if let Some(tap) = &output_tap {
                                tap(&buf[..n]);
                            }
                            reader_session.output.push_output(&buf[..n]);
                        }
                        Err(err) if err.kind() == std::io::ErrorKind::Interrupted => continue,
                        Err(err) => {
                            debug!(session_id = %reader_id, "pty reader closed: {err}");
                            reader_session.output.mark_eof();
                            break;
                        }
                    }
                }
            })
            .map_err(|e| {
                self.sessions.write().remove(&session_id);
                PtyError::Io(e)
            })?;

        let wait_session = Arc::clone(&session);
        let wait_events = self.events_tx.clone();
        std::thread::Builder::new()
            .name(format!("keel-pty-wt-{:.8}", session_id))
            .spawn(move || {
                let exit_code = match child.wait() {
                    Ok(status) => {
                        if let Some(ref guard) = wait_session.tree_guard {
                            guard.preserve_descendants();
                        }
                        Some(status.exit_code())
                    }
                    Err(err) => {
                        warn!(session_id = %wait_session.id, "pty wait failed: {err}");
                        None
                    }
                };
                wait_session.meta.lock().agent_status = AgentStatus::Exited;
                *wait_session.writer.lock() = None;
                *wait_session.killer.lock() = None;
                let _ = wait_events.send(PtyEvent::SessionExited {
                    session_id: wait_session.id.clone(),
                    exit_code,
                });
            })
            .map_err(|e| {
                self.sessions.write().remove(&session_id);
                PtyError::Io(e)
            })?;

        Ok(session.info())
    }

    pub fn write(&self, session_id: &str, data: &[u8]) -> Result<usize, PtyError> {
        let session = self.get_session(session_id)?;
        let mut writer_guard = session.writer.lock();
        let Some(pty_writer) = writer_guard.as_mut() else {
            return Err(PtyError::Pty(format!(
                "session {session_id} has already exited"
            )));
        };
        #[cfg(windows)]
        {
            let normalized = pty_writer.normalizer.normalize(data);
            pty_writer.inner.write_all(&normalized)?;
        }
        #[cfg(not(windows))]
        {
            pty_writer.inner.write_all(data)?;
        }
        pty_writer.inner.flush()?;
        Ok(data.len())
    }

    pub fn resize(&self, session_id: &str, cols: u16, rows: u16) -> Result<(), PtyError> {
        let session = self.get_session(session_id)?;
        let safe_cols = cols.max(2);
        let safe_rows = rows.max(1);
        session
            .master
            .lock()
            .resize(PtySize {
                rows: safe_rows,
                cols: safe_cols,
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| PtyError::Pty(e.to_string()))?;
        let mut meta = session.meta.lock();
        meta.cols = safe_cols;
        meta.rows = safe_rows;
        Ok(())
    }

    pub fn attach(
        &self,
        session_id: &str,
        max_replay_bytes: usize,
    ) -> Result<AttachedStream, PtyError> {
        let session = self.get_session(session_id)?;
        let (subscriber_id, replay, receiver) = session.output.attach(max_replay_bytes);
        Ok(AttachedStream {
            subscriber_id,
            replay,
            receiver,
        })
    }

    pub fn detach(&self, session_id: &str, subscriber_id: Option<u64>) -> Result<(), PtyError> {
        let session = self.get_session(session_id)?;
        session.output.detach(subscriber_id);
        Ok(())
    }

    pub fn read_tail(
        &self,
        session_id: &str,
        max_bytes: usize,
    ) -> Result<(Vec<u8>, bool), PtyError> {
        let session = self.get_session(session_id)?;
        Ok(session.output.snapshot_tail(max_bytes))
    }

    /// Reads captured output formatted as a head+tail window within `max_bytes`, preserving
    /// both startup context and latest output when the transcript exceeds the budget.
    pub fn read_head_tail(
        &self,
        session_id: &str,
        max_bytes: usize,
    ) -> Result<(Vec<u8>, bool), PtyError> {
        let session = self.get_session(session_id)?;
        let (all, total_written) = session.output.snapshot_all();
        let (formatted, ht_truncated) = format_head_tail(&all, max_bytes);
        let ring_truncated = total_written > all.len() as u64;
        Ok((formatted, ht_truncated || ring_truncated))
    }

    /// Reconstructs clean visible terminal screen rows on demand using `vt100::Parser` without
    /// maintaining any per-session parser memory in the steady state.
    pub fn read_screen(&self, session_id: &str) -> Result<(String, bool), PtyError> {
        let session = self.get_session(session_id)?;
        let (raw, total_written) = session.output.snapshot_all();
        let (cols, rows) = {
            let meta = session.meta.lock();
            (meta.cols.max(2), meta.rows.max(1))
        };
        let contents = render_vt100_screen(&raw, cols, rows);
        let truncated = total_written > raw.len() as u64;
        Ok((contents, truncated))
    }

    pub fn close_session(&self, session_id: &str) -> Result<(), PtyError> {
        let session = self
            .sessions
            .write()
            .remove(session_id)
            .ok_or_else(|| PtyError::NotFound(session_id.to_string()))?;

        session.output.mark_closed();
        *session.writer.lock() = None;
        if let Some(ref tree_guard) = session.tree_guard {
            tree_guard.terminate();
        }
        if let Some(mut killer) = session.killer.lock().take() {
            if let Err(err) = killer.kill() {
                debug!(session_id, "pty kill returned non-fatal error: {err}");
            }
        }
        Ok(())
    }

    pub fn close_sessions_for_worktree(&self, worktree_id: &str) -> Vec<String> {
        let ids: Vec<String> = {
            let sessions = self.sessions.read();
            sessions
                .values()
                .filter(|s| s.meta.lock().worktree_id == worktree_id)
                .map(|s| s.id.clone())
                .collect()
        };
        let mut closed = Vec::with_capacity(ids.len());
        for id in ids {
            if self.close_session(&id).is_ok() {
                closed.push(id);
            }
        }
        closed
    }

    pub fn get_info(&self, session_id: &str) -> Result<TerminalSessionInfo, PtyError> {
        let session = self.get_session(session_id)?;
        Ok(session.info())
    }

    pub fn set_agent_status(&self, session_id: &str, status: AgentStatus) {
        if let Ok(session) = self.get_session(session_id) {
            session.meta.lock().agent_status = status;
        }
    }

    pub fn set_title(&self, session_id: &str, title: String) {
        if let Ok(session) = self.get_session(session_id) {
            if !title.trim().is_empty() {
                session.meta.lock().title = title;
            }
        }
    }

    pub fn list_sessions(&self, worktree_id: Option<&str>) -> Vec<TerminalSessionInfo> {
        let sessions = self.sessions.read();
        sessions
            .values()
            .filter(|s| {
                worktree_id
                    .map(|wt| s.meta.lock().worktree_id == wt)
                    .unwrap_or(true)
            })
            .map(|s| s.info())
            .collect()
    }

    pub fn has_working_session(&self) -> bool {
        let sessions = self.sessions.read();
        sessions
            .values()
            .any(|s| s.meta.lock().agent_status == AgentStatus::Working)
    }

    pub fn buffer_totals(&self) -> (usize, usize) {
        let sessions = self.sessions.read();
        let count = sessions.len();
        let bytes = sessions.values().map(|s| s.output.stats().0).sum();
        (count, bytes)
    }

    fn get_session(&self, session_id: &str) -> Result<Arc<PtySession>, PtyError> {
        self.sessions
            .read()
            .get(session_id)
            .cloned()
            .ok_or_else(|| PtyError::NotFound(session_id.to_string()))
    }
}

fn render_vt100_screen(raw: &[u8], cols: u16, rows: u16) -> String {
    use std::num::NonZeroU16;
    let safe_rows = NonZeroU16::new(rows).unwrap_or(NonZeroU16::MIN);
    let safe_cols = NonZeroU16::new(cols).unwrap_or(NonZeroU16::MIN);
    let mut parser = vt100::Parser::new(safe_rows, safe_cols, 0);
    parser.process(raw);
    parser.screen().contents()
}

/// Resolves whether a command or executable path exists on disk / `PATH` (including Windows user CLI dirs).
pub fn resolve_program_path(program: &str) -> Option<PathBuf> {
    engine_protocol::resolve_executable_path(program)
}

fn resolve_spawn_invocation(
    program: &str,
    args: &[String],
) -> (String, Vec<String>, Option<PathBuf>) {
    #[cfg(windows)]
    {
        if let Some(resolved) = resolve_program_path(program) {
            let parent_dir = resolved.parent().map(PathBuf::from);
            let ext = resolved
                .extension()
                .and_then(|e| e.to_str())
                .map(|s| s.to_ascii_lowercase());
            if matches!(ext.as_deref(), Some("cmd" | "bat")) {
                let comspec = std::env::var_os("ComSpec")
                    .or_else(|| std::env::var_os("COMSPEC"))
                    .map(PathBuf::from)
                    .filter(|p| crate::shells::is_real_executable(p))
                    .unwrap_or_else(|| PathBuf::from(r"C:\Windows\System32\cmd.exe"));
                let mut wrapped = Vec::with_capacity(args.len() + 3);
                wrapped.push("/d".into());
                wrapped.push("/c".into());
                wrapped.push(resolved.to_string_lossy().into_owned());
                wrapped.extend(args.iter().cloned());
                return (comspec.to_string_lossy().into_owned(), wrapped, parent_dir);
            }
            if ext.as_deref() == Some("ps1") {
                let ps = resolve_program_path("pwsh")
                    .or_else(|| resolve_program_path("powershell"))
                    .unwrap_or_else(|| {
                        PathBuf::from(r"C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe")
                    });
                let mut wrapped = Vec::with_capacity(args.len() + 4);
                wrapped.push("-NoProfile".into());
                wrapped.push("-ExecutionPolicy".into());
                wrapped.push("Bypass".into());
                wrapped.push("-File".into());
                wrapped.push(resolved.to_string_lossy().into_owned());
                wrapped.extend(args.iter().cloned());
                return (ps.to_string_lossy().into_owned(), wrapped, parent_dir);
            }
            return (
                resolved.to_string_lossy().into_owned(),
                args.to_vec(),
                parent_dir,
            );
        }
    }
    (program.to_string(), args.to_vec(), None)
}

#[cfg(windows)]
fn strip_first_occurrence(haystack: &[u8], needle: &[u8]) -> Option<Vec<u8>> {
    if needle.is_empty() || haystack.len() < needle.len() {
        return None;
    }
    let pos = haystack.windows(needle.len()).position(|w| w == needle)?;
    let mut out = Vec::with_capacity(haystack.len() - needle.len());
    out.extend_from_slice(&haystack[..pos]);
    out.extend_from_slice(&haystack[pos + needle.len()..]);
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::shells::resolve_shell;

    #[tokio::test]
    async fn hundred_mb_pipeline_respects_cap_and_backpressure() {
        let cap = 64 * 1024;
        let output = OutputShared::new(cap);
        let (_, _, mut rx) = output.attach(cap);
        let flush_out = Arc::clone(&output);
        let flusher = tokio::spawn(run_flush_loop(flush_out));

        let total_target = 100 * 1024 * 1024usize;
        let producer = std::thread::spawn({
            let out = Arc::clone(&output);
            move || {
                let chunk = vec![b'K'; 16 * 1024];
                let mut sent = 0usize;
                while sent < total_target {
                    out.push_output(&chunk);
                    sent += chunk.len();
                }
                out.mark_eof();
            }
        });

        let mut received = 0usize;
        while let Some(frame) = rx.recv().await {
            assert!(frame.len() <= PTY_FRAME_MAX_BYTES);
            received += frame.len();
            let (ring_len, ring_cap) = output.stats();
            assert!(ring_len <= ring_cap);
        }

        producer.join().expect("producer thread completes");
        flusher.await.expect("flusher task completes");
        assert_eq!(received, total_target);
        assert_eq!(output.stats().0, cap);
    }

    #[tokio::test]
    async fn real_pty_spawn_write_resize_reattach_and_exit() {
        let mgr = PtyManager::new().expect("create manager");
        #[cfg(windows)]
        let shell = resolve_shell(Some("cmd"), None);
        #[cfg(unix)]
        let shell = resolve_shell(Some("sh"), None);
        let cwd = std::env::current_dir().expect("cwd");

        let mut events = mgr.subscribe_events();
        let info = mgr
            .spawn_session(SpawnSessionConfig {
                id: None,
                worktree_id: "wt-test".into(),
                title: Some("Echo Test".into()),
                cwd,
                program: shell.program,
                args: vec![],
                env: vec![],
                cols: 80,
                rows: 24,
                scrollback_cap_bytes: 64 * 1024,
                agent_preset: None,
                output_tap: None,
            })
            .expect("spawn pty");

        let mut stream = mgr.attach(&info.id, 64 * 1024).expect("attach");
        mgr.resize(&info.id, 100, 30).expect("resize");
        assert_eq!(mgr.get_info(&info.id).expect("info").cols, 100);

        let mut sent_cmd = false;
        let mut cpr_sent = false;
        let mut collected = stream.replay;
        let start = Instant::now();
        let deadline = start + Duration::from_secs(6);

        if collected.windows(4).any(|w| w == b"\x1b[6n") {
            cpr_sent = true;
            let _ = mgr.write(&info.id, b"\x1b[1;1R");
        }

        while !String::from_utf8_lossy(&collected).contains("KEEL_PTY_ECHO_OK_42")
            && Instant::now() < deadline
        {
            if !sent_cmd && start.elapsed() >= Duration::from_millis(80) {
                sent_cmd = true;
                let _ = mgr.write(&info.id, b"echo KEEL_PTY_ECHO_OK_42\r");
            }
            match tokio::time::timeout(Duration::from_millis(50), stream.receiver.recv()).await {
                Ok(Some(chunk)) => {
                    if !cpr_sent && chunk.windows(4).any(|w| w == b"\x1b[6n") {
                        cpr_sent = true;
                        let _ = mgr.write(&info.id, b"\x1b[1;1R");
                    }
                    collected.extend_from_slice(&chunk);
                }
                Ok(None) => break,
                Err(_) => continue,
            }
        }
        let _ = cpr_sent;

        assert!(
            String::from_utf8_lossy(&collected).contains("KEEL_PTY_ECHO_OK_42"),
            "missing expected output in: {:?}",
            String::from_utf8_lossy(&collected)
        );

        // Detach and re-attach to prove session survives viewer disconnects and replays history.
        mgr.detach(&info.id, Some(stream.subscriber_id))
            .expect("detach");
        let stream2 = mgr.attach(&info.id, 64 * 1024).expect("reattach");
        assert!(
            String::from_utf8_lossy(&stream2.replay).contains("KEEL_PTY_ECHO_OK_42"),
            "reattach replay lost history: {:?}",
            String::from_utf8_lossy(&stream2.replay)
        );

        mgr.write(&info.id, b"exit\r").expect("write exit");
        let exited = tokio::time::timeout(Duration::from_secs(6), async {
            loop {
                match events.recv().await {
                    Ok(PtyEvent::SessionExited { session_id, .. }) if session_id == info.id => {
                        return true;
                    }
                    Ok(_) => continue,
                    Err(_) => return false,
                }
            }
        })
        .await
        .expect("exit event within 6s");
        assert!(exited);

        mgr.close_session(&info.id).expect("close session");
        assert!(mgr.list_sessions(None).is_empty());
    }

    #[test]
    fn vt100_on_demand_screen_strips_ansi_and_cursor_rewrites() {
        let rendered = render_vt100_screen(
            b"\x1b[32mhello\x1b[0m\r\nspinner 1\rspinner 2\x1b[K",
            80,
            24,
        );
        assert!(rendered.contains("hello"));
        assert!(rendered.contains("spinner 2"));
        assert!(!rendered.contains("spinner 1"));
        assert!(!rendered.contains('\x1b'));
    }
}
