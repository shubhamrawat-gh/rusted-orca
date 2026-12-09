#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used))]

use std::sync::Arc;

use engine_core::Engine;
pub use engine_protocol::default_ipc_endpoint as default_endpoint_name;
use engine_protocol::{
    ProtocolError, RpcEnvelope, RpcReplyEnvelope, RpcRequest, RpcResponse, PROTOCOL_VERSION,
};
use thiserror::Error;
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::sync::oneshot;
use tracing::{debug, warn};

const MAX_RPC_LINE_BYTES: usize = 1024 * 1024;

#[derive(Debug, Error)]
pub enum IpcError {
    #[error("io error: {0}")]
    Io(#[from] std::io::Error),
    #[error("protocol error: {0}")]
    Protocol(#[from] ProtocolError),
    #[error("json error: {0}")]
    Json(#[from] serde_json::Error),
    #[error("rpc server error: {0}")]
    Server(String),
}

/// Running local JSON-RPC server handle. Dropping stops the accept loop and cleans up Unix sockets.
pub struct IpcServerHandle {
    endpoint: String,
    shutdown_tx: Option<oneshot::Sender<()>>,
    #[cfg(not(windows))]
    cleanup_path: Option<std::path::PathBuf>,
}

impl std::fmt::Debug for IpcServerHandle {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("IpcServerHandle")
            .field("endpoint", &self.endpoint)
            .finish()
    }
}

impl IpcServerHandle {
    pub fn endpoint(&self) -> &str {
        &self.endpoint
    }
}

impl Drop for IpcServerHandle {
    fn drop(&mut self) {
        if let Some(tx) = self.shutdown_tx.take() {
            let _ = tx.send(());
        }
        #[cfg(not(windows))]
        if let Some(ref path) = self.cleanup_path {
            let _ = std::fs::remove_file(path);
        }
    }
}

/// Starts the local JSON-RPC server on the platform socket / named pipe.
pub fn start_ipc_server(
    engine: Engine,
    endpoint_override: Option<String>,
) -> Result<IpcServerHandle, IpcError> {
    let endpoint = endpoint_override
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(default_endpoint_name);
    let (shutdown_tx, shutdown_rx) = oneshot::channel();

    #[cfg(windows)]
    {
        use tokio::net::windows::named_pipe::ServerOptions;
        let first_server = ServerOptions::new()
            .first_pipe_instance(true)
            .create(&endpoint)?;
        let ep_clone = endpoint.clone();
        tokio::spawn(async move {
            run_windows_pipe_loop(engine, ep_clone, first_server, shutdown_rx).await;
        });
        Ok(IpcServerHandle {
            endpoint,
            shutdown_tx: Some(shutdown_tx),
        })
    }

    #[cfg(not(windows))]
    {
        let sock_path = std::path::PathBuf::from(&endpoint);
        if let Some(parent) = sock_path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        if sock_path.exists() {
            if std::os::unix::net::UnixStream::connect(&sock_path).is_ok() {
                return Err(IpcError::Server(format!(
                    "another keel instance is already listening on {}",
                    sock_path.display()
                )));
            }
            let _ = std::fs::remove_file(&sock_path);
        }
        let listener = tokio::net::UnixListener::bind(&sock_path)?;
        let cleanup_path = Some(sock_path.clone());
        tokio::spawn(async move {
            run_unix_socket_loop(engine, listener, shutdown_rx).await;
        });
        Ok(IpcServerHandle {
            endpoint,
            shutdown_tx: Some(shutdown_tx),
            cleanup_path,
        })
    }
}

#[cfg(windows)]
async fn run_windows_pipe_loop(
    engine: Engine,
    endpoint: String,
    mut server: tokio::net::windows::named_pipe::NamedPipeServer,
    mut shutdown_rx: oneshot::Receiver<()>,
) {
    use tokio::net::windows::named_pipe::ServerOptions;

    let semaphore = Arc::new(tokio::sync::Semaphore::new(32));
    loop {
        tokio::select! {
            _ = &mut shutdown_rx => break,
            res = server.connect() => {
                match res {
                    Ok(()) => {
                        let connected = server;
                        match ServerOptions::new().create(&endpoint) {
                            Ok(next) => server = next,
                            Err(err) => {
                                warn!("failed creating next named pipe instance: {err}");
                                break;
                            }
                        }
                        let permit = match Arc::clone(&semaphore).acquire_owned().await {
                            Ok(p) => p,
                            Err(_) => break,
                        };
                        let eng = engine.clone();
                        tokio::spawn(async move {
                            let _permit = permit;
                            handle_stream(eng, connected).await;
                        });
                    }
                    Err(err) => {
                        warn!("named pipe accept error: {err}");
                        break;
                    }
                }
            }
        }
    }
}

#[cfg(not(windows))]
async fn run_unix_socket_loop(
    engine: Engine,
    listener: tokio::net::UnixListener,
    mut shutdown_rx: oneshot::Receiver<()>,
) {
    let semaphore = Arc::new(tokio::sync::Semaphore::new(32));
    loop {
        tokio::select! {
            _ = &mut shutdown_rx => break,
            res = listener.accept() => {
                match res {
                    Ok((stream, _)) => {
                        let permit = match Arc::clone(&semaphore).acquire_owned().await {
                            Ok(p) => p,
                            Err(_) => break,
                        };
                        let eng = engine.clone();
                        tokio::spawn(async move {
                            let _permit = permit;
                            handle_stream(eng, stream).await;
                        });
                    }
                    Err(err) => {
                        warn!("unix socket accept error: {err}");
                        break;
                    }
                }
            }
        }
    }
}

async fn handle_stream<S>(engine: Engine, stream: S)
where
    S: AsyncRead + AsyncWrite + Unpin,
{
    let (read_half, mut write_half) = tokio::io::split(stream);
    let mut reader = BufReader::new(read_half.take(MAX_RPC_LINE_BYTES as u64));
    let mut line = String::new();
    match reader.read_line(&mut line).await {
        Ok(0) => return,
        Ok(_) => {}
        Err(err) => {
            debug!("ipc read failed: {err}");
            return;
        }
    }

    let reply = match serde_json::from_str::<RpcEnvelope>(line.trim()) {
        Ok(env) => {
            if env.protocol_version != PROTOCOL_VERSION {
                RpcReplyEnvelope {
                    protocol_version: PROTOCOL_VERSION,
                    id: env.id,
                    response: RpcResponse::Error {
                        code: "version_mismatch".into(),
                        message: ProtocolError::VersionMismatch {
                            expected: PROTOCOL_VERSION,
                            actual: env.protocol_version,
                        }
                        .to_string(),
                    },
                }
            } else {
                let response = engine.handle_rpc(env.request).await;
                RpcReplyEnvelope {
                    protocol_version: PROTOCOL_VERSION,
                    id: env.id,
                    response,
                }
            }
        }
        Err(err) => RpcReplyEnvelope {
            protocol_version: PROTOCOL_VERSION,
            id: 0,
            response: RpcResponse::Error {
                code: "invalid_json".into(),
                message: err.to_string(),
            },
        },
    };

    if let Ok(mut encoded) = serde_json::to_string(&reply) {
        encoded.push('\n');
        let _ = write_half.write_all(encoded.as_bytes()).await;
        let _ = write_half.flush().await;
    }
}

/// Sends a single JSON-RPC request to a running Keel IPC server.
pub async fn send_rpc_request(
    endpoint_override: Option<&str>,
    request: RpcRequest,
) -> Result<RpcResponse, IpcError> {
    let endpoint = endpoint_override
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(default_endpoint_name);

    #[cfg(windows)]
    let stream = {
        use tokio::net::windows::named_pipe::ClientOptions;
        let mut attempts = 0u32;
        loop {
            match ClientOptions::new().open(&endpoint) {
                Ok(client) => break client,
                Err(err) if err.raw_os_error() == Some(231) && attempts < 20 => {
                    attempts += 1;
                    tokio::time::sleep(std::time::Duration::from_millis(20)).await;
                }
                Err(err) => return Err(IpcError::Io(err)),
            }
        }
    };

    #[cfg(not(windows))]
    let stream = tokio::net::UnixStream::connect(&endpoint).await?;

    let (read_half, mut write_half) = tokio::io::split(stream);
    let env = RpcEnvelope {
        protocol_version: PROTOCOL_VERSION,
        id: 1,
        request,
    };
    let mut payload = serde_json::to_string(&env)?;
    payload.push('\n');
    write_half.write_all(payload.as_bytes()).await?;
    write_half.flush().await?;

    let mut reader = BufReader::new(read_half.take(MAX_RPC_LINE_BYTES as u64));
    let mut line = String::new();
    let n = reader.read_line(&mut line).await?;
    if n == 0 {
        return Err(IpcError::Server("empty response from engine IPC".into()));
    }
    let reply: RpcReplyEnvelope = serde_json::from_str(line.trim())?;
    Ok(reply.response)
}

#[cfg(test)]
mod tests {
    use std::path::Path;
    use std::process::Command;

    use engine_core::AppConfig;
    use tempfile::tempdir;
    use uuid::Uuid;

    use super::*;

    fn test_endpoint() -> String {
        let id = Uuid::new_v4().simple().to_string();
        #[cfg(windows)]
        {
            format!(r"\\.\pipe\keel-test-{id}")
        }
        #[cfg(not(windows))]
        {
            std::env::temp_dir()
                .join(format!("keel-test-{id}.sock"))
                .to_string_lossy()
                .into_owned()
        }
    }

    fn init_git_repo(dir: &Path) {
        std::fs::create_dir_all(dir).expect("mkdir");
        for args in [
            &["init"][..],
            &["config", "user.name", "Keel Test"][..],
            &["config", "user.email", "test@example.invalid"][..],
        ] {
            let out = Command::new("git")
                .arg("-C")
                .arg(dir)
                .args(args)
                .output()
                .expect("git");
            assert!(out.status.success());
        }
        std::fs::write(dir.join("README.md"), "# ipc\n").expect("write");
        let add = Command::new("git")
            .arg("-C")
            .arg(dir)
            .args(["add", "README.md"])
            .output()
            .expect("git add");
        assert!(add.status.success());
        let commit = Command::new("git")
            .arg("-C")
            .arg(dir)
            .args(["commit", "-m", "init"])
            .output()
            .expect("git commit");
        assert!(commit.status.success());
    }

    #[test]
    fn endpoint_name_is_non_empty() {
        let ep = default_endpoint_name();
        assert!(!ep.is_empty());
    }

    #[tokio::test]
    async fn ipc_server_round_trips_worktree_agent_launch_and_term_read() {
        let tmp = tempdir().expect("tempdir");
        let repo = tmp.path().join("ipc-repo");
        init_git_repo(&repo);

        let script = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../tests/fixtures/fake_agent.mjs")
            .canonicalize()
            .expect("fake_agent.mjs");
        let mut env = std::collections::BTreeMap::new();
        env.insert("KEEL_FAKE_MODE".into(), "oneshot".into());

        let cfg = AppConfig {
            agent_presets: vec![engine_protocol::AgentPreset {
                id: "mock-ipc".into(),
                name: "Mock IPC".into(),
                command: "node".into(),
                args: vec![script.to_string_lossy().into_owned()],
                launch_mode: None,
                env,
                icon: "cpu".into(),
                prompt_mode: engine_protocol::PromptMode::Positional,
                prompt_flag: None,
                resume_args: vec![],
                yolo_args: vec![],
                working_patterns: vec!["Thinking".into()],
                needs_input_patterns: vec![],
                done_patterns: vec![],
            }],
            ..Default::default()
        };

        let engine = Engine::with_paths(
            cfg,
            Some(&tmp.path().join("state.sqlite")),
            tmp.path().join("worktrees"),
        )
        .expect("engine");
        let proj = engine.add_project(repo).expect("add project");

        let ep = test_endpoint();
        let _server = start_ipc_server(engine.clone(), Some(ep.clone())).expect("start ipc");

        // 1. Status RPC
        let status = send_rpc_request(Some(&ep), RpcRequest::Status)
            .await
            .expect("status rpc");
        assert!(matches!(
            status,
            RpcResponse::Status {
                protocol_version: 1,
                ..
            }
        ));

        // 2. Create worktree over IPC
        let created = send_rpc_request(
            Some(&ep),
            RpcRequest::WorktreeCreate {
                project_id: Some(proj.id.clone()),
                branch: "feat/ipc-wt".into(),
                base_ref: None,
                label: Some("IPC Agent".into()),
            },
        )
        .await
        .expect("create worktree rpc");
        let wt = match created {
            RpcResponse::WorktreeCreated { worktree } => worktree,
            other => panic!("unexpected response: {other:?}"),
        };
        assert_eq!(wt.label, "IPC Agent");

        // 3. Launch agent inside new worktree over IPC
        let launched = send_rpc_request(
            Some(&ep),
            RpcRequest::AgentLaunch {
                worktree_id: wt.id.clone(),
                preset_id: "mock-ipc".into(),
                prompt: Some("ipc-hello".into()),
            },
        )
        .await
        .expect("launch agent rpc");
        let sess = match launched {
            RpcResponse::AgentLaunched { session } => session,
            other => panic!("unexpected response: {other:?}"),
        };

        // 4. Read terminal output over IPC until agent output arrives
        let mut saw_output = false;
        for _ in 0..30 {
            let out = send_rpc_request(
                Some(&ep),
                RpcRequest::TermRead {
                    session_id: sess.id.clone(),
                    max_bytes: Some(8192),
                    head_tail: false,
                    screen: false,
                },
            )
            .await
            .expect("term read rpc");
            if let RpcResponse::TermOutput { text, .. } = out {
                if text.contains("Thinking through step 1") {
                    saw_output = true;
                    break;
                }
            }
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        }
        assert!(saw_output, "expected agent PTY output via TermRead RPC");

        // 5. Delete worktree cleanly over IPC
        let deleted = send_rpc_request(
            Some(&ep),
            RpcRequest::WorktreeDelete {
                worktree_id: wt.id.clone(),
                force: true,
            },
        )
        .await
        .expect("delete worktree rpc");
        assert!(matches!(deleted, RpcResponse::WorktreeDeleted { .. }));
    }
}
