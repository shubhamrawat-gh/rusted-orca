#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used))]

use std::process::ExitCode;

use clap::{Parser, Subcommand};
use engine_protocol::{
    default_ipc_endpoint, RpcEnvelope, RpcReplyEnvelope, RpcRequest, RpcResponse, PROTOCOL_VERSION,
};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};

const MAX_RPC_LINE_BYTES: usize = 1024 * 1024;

#[derive(Debug, Parser)]
#[command(name = "keel", version, about = "Keel CLI client")]
struct Cli {
    /// Override local socket / named-pipe endpoint (defaults to user Keel endpoint or KEEL_IPC_ENDPOINT)
    #[arg(long, global = true)]
    endpoint: Option<String>,
    /// Output raw JSON response
    #[arg(long, global = true)]
    json: bool,
    #[command(subcommand)]
    command: Commands,
}

#[derive(Debug, Subcommand)]
enum Commands {
    /// Query running Keel engine status and Resource HUD snapshot
    Status,
    /// Manage git worktrees
    Worktree {
        #[command(subcommand)]
        action: WorktreeCmd,
    },
    /// Manage terminal sessions
    Term {
        #[command(subcommand)]
        action: TermCmd,
    },
    /// Launch AI agents
    Agent {
        #[command(subcommand)]
        action: AgentCmd,
    },
}

#[derive(Debug, Subcommand)]
enum WorktreeCmd {
    /// List worktrees (all projects or filtered by project id)
    List {
        #[arg(long)]
        project: Option<String>,
    },
    /// Create a linked git worktree on a new branch
    Create {
        branch: String,
        #[arg(long)]
        project: Option<String>,
        #[arg(long)]
        base: Option<String>,
        #[arg(long)]
        label: Option<String>,
    },
    /// Delete a linked git worktree
    Delete {
        worktree_id: String,
        #[arg(long)]
        force: bool,
    },
}

#[derive(Debug, Subcommand)]
enum TermCmd {
    /// List active/exited terminal sessions
    List {
        #[arg(long)]
        worktree: Option<String>,
    },
    /// Send text or command input to a terminal session
    Send {
        session_id: String,
        data: String,
        /// Append carriage return (`\r`) to submit line
        #[arg(long)]
        enter: bool,
    },
    /// Read buffered terminal output tail, head+tail window, or rendered VT100 screen
    Read {
        session_id: String,
        #[arg(long)]
        max_bytes: Option<usize>,
        /// Format truncated output as a head+tail summary preserving start and end
        #[arg(long, conflicts_with = "screen")]
        head_tail: bool,
        /// Reconstruct clean ANSI-stripped visible terminal screen rows via VT100 parser
        #[arg(long, conflicts_with = "head_tail")]
        screen: bool,
    },
}

#[derive(Debug, Subcommand)]
enum AgentCmd {
    /// Launch an agent preset inside a worktree
    Launch {
        worktree_id: String,
        preset: String,
        #[arg(long)]
        prompt: Option<String>,
    },
}

fn build_rpc_request(command: Commands) -> RpcRequest {
    match command {
        Commands::Status => RpcRequest::Status,
        Commands::Worktree { action } => match action {
            WorktreeCmd::List { project } => RpcRequest::WorktreeList {
                project_id: project,
            },
            WorktreeCmd::Create {
                branch,
                project,
                base,
                label,
            } => RpcRequest::WorktreeCreate {
                project_id: project,
                branch,
                base_ref: base,
                label,
            },
            WorktreeCmd::Delete { worktree_id, force } => {
                RpcRequest::WorktreeDelete { worktree_id, force }
            }
        },
        Commands::Term { action } => match action {
            TermCmd::List { worktree } => RpcRequest::TermList {
                worktree_id: worktree,
            },
            TermCmd::Send {
                session_id,
                mut data,
                enter,
            } => {
                if enter {
                    data.push('\r');
                }
                RpcRequest::TermSend { session_id, data }
            }
            TermCmd::Read {
                session_id,
                max_bytes,
                head_tail,
                screen,
            } => RpcRequest::TermRead {
                session_id,
                max_bytes,
                head_tail,
                screen,
            },
        },
        Commands::Agent { action } => match action {
            AgentCmd::Launch {
                worktree_id,
                preset,
                prompt,
            } => RpcRequest::AgentLaunch {
                worktree_id,
                preset_id: preset,
                prompt,
            },
        },
    }
}

async fn send_rpc(endpoint: &str, request: RpcRequest) -> Result<RpcResponse, String> {
    #[cfg(windows)]
    let stream = {
        use tokio::net::windows::named_pipe::ClientOptions;
        let mut attempts = 0u32;
        loop {
            match ClientOptions::new().open(endpoint) {
                Ok(client) => break client,
                Err(err) if err.raw_os_error() == Some(231) && attempts < 20 => {
                    attempts += 1;
                    tokio::time::sleep(std::time::Duration::from_millis(20)).await;
                }
                Err(err) => {
                    return Err(format!(
                        "could not connect to Keel engine at {endpoint}: {err} (is Keel running?)"
                    ))
                }
            }
        }
    };

    #[cfg(not(windows))]
    let stream = tokio::net::UnixStream::connect(endpoint)
        .await
        .map_err(|err| {
            format!("could not connect to Keel engine at {endpoint}: {err} (is Keel running?)")
        })?;

    let (read_half, mut write_half) = tokio::io::split(stream);
    let env = RpcEnvelope {
        protocol_version: PROTOCOL_VERSION,
        id: 1,
        request,
    };
    let mut line = serde_json::to_string(&env).map_err(|e| e.to_string())?;
    line.push('\n');
    write_half
        .write_all(line.as_bytes())
        .await
        .map_err(|e| e.to_string())?;
    write_half.flush().await.map_err(|e| e.to_string())?;

    let mut reader = BufReader::new(read_half.take(MAX_RPC_LINE_BYTES as u64));
    let mut reply_line = String::new();
    let n = reader
        .read_line(&mut reply_line)
        .await
        .map_err(|e| e.to_string())?;
    if n == 0 {
        return Err("connection closed before receiving reply".into());
    }
    let reply: RpcReplyEnvelope =
        serde_json::from_str(reply_line.trim()).map_err(|e| format!("invalid reply: {e}"))?;
    Ok(reply.response)
}

fn print_response(resp: &RpcResponse, as_json: bool) -> bool {
    if as_json {
        if let Ok(text) = serde_json::to_string_pretty(resp) {
            println!("{text}");
        }
        return !matches!(resp, RpcResponse::Error { .. });
    }

    match resp {
        RpcResponse::Status {
            protocol_version,
            hud,
        } => {
            let engine_mb = hud.process_rss_bytes as f64 / (1024.0 * 1024.0);
            let total_mb =
                hud.total_tree_rss_bytes.max(hud.process_rss_bytes) as f64 / (1024.0 * 1024.0);
            let buf_mb = hud.total_buffer_bytes as f64 / (1024.0 * 1024.0);
            println!(
                "Keel engine online (protocol v{protocol_version}) | engine RSS: {engine_mb:.1} MiB | app tree RSS: {total_mb:.1} MiB | CPU: {:.1}% | sessions: {} | buffers: {buf_mb:.2} MiB",
                hud.process_cpu_percent, hud.session_count
            );
            true
        }
        RpcResponse::Worktrees { worktrees } => {
            if worktrees.is_empty() {
                println!("No worktrees registered.");
            } else {
                for wt in worktrees {
                    println!(
                        "{}\t{}\t{}\tchanged={}\t{}",
                        wt.id, wt.branch, wt.label, wt.status.changed_files, wt.path
                    );
                }
            }
            true
        }
        RpcResponse::WorktreeCreated { worktree } => {
            println!(
                "Created worktree {} ({}) at {}",
                worktree.id, worktree.branch, worktree.path
            );
            true
        }
        RpcResponse::WorktreeDeleted { worktree_id } => {
            println!("Deleted worktree {worktree_id}");
            true
        }
        RpcResponse::Terminals { sessions } => {
            if sessions.is_empty() {
                println!("No active terminal sessions.");
            } else {
                for s in sessions {
                    println!(
                        "{}\t{}\t{:?}\t{}x{}\t{} B\t{}",
                        s.id,
                        s.worktree_id,
                        s.agent_status,
                        s.cols,
                        s.rows,
                        s.buffer_bytes,
                        s.title
                    );
                }
            }
            true
        }
        RpcResponse::TermSent {
            session_id,
            bytes_written,
        } => {
            println!("Sent {bytes_written} bytes to {session_id}");
            true
        }
        RpcResponse::TermOutput {
            text, truncated, ..
        } => {
            print!("{text}");
            if !text.ends_with('\n') {
                println!();
            }
            if *truncated {
                eprintln!("[output truncated to tail budget]");
            }
            true
        }
        RpcResponse::AgentLaunched { session } => {
            println!(
                "Launched agent session {} in worktree {} ({})",
                session.id, session.worktree_id, session.title
            );
            true
        }
        RpcResponse::Error { code, message } => {
            eprintln!("error [{code}]: {message}");
            false
        }
    }
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> ExitCode {
    engine_platform::pre_main_hardening();
    let cli = Cli::parse();
    let endpoint = cli
        .endpoint
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(default_ipc_endpoint);
    let request = build_rpc_request(cli.command);
    match send_rpc(&endpoint, request).await {
        Ok(resp) => {
            if print_response(&resp, cli.json) {
                ExitCode::SUCCESS
            } else {
                ExitCode::FAILURE
            }
        }
        Err(err) => {
            eprintln!("{err}");
            ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_all_cli_subcommands() {
        assert!(matches!(
            Cli::try_parse_from(["keel", "status"])
                .expect("status")
                .command,
            Commands::Status
        ));
        assert!(matches!(
            Cli::try_parse_from(["keel", "worktree", "create", "feat/x", "--label", "X"])
                .expect("wt create")
                .command,
            Commands::Worktree {
                action: WorktreeCmd::Create { .. }
            }
        ));
        assert!(matches!(
            Cli::try_parse_from(["keel", "term", "send", "s1", "ls", "--enter"])
                .expect("term send")
                .command,
            Commands::Term {
                action: TermCmd::Send { enter: true, .. }
            }
        ));
        assert!(matches!(
            Cli::try_parse_from(["keel", "term", "read", "s1", "--screen"])
                .expect("term read --screen")
                .command,
            Commands::Term {
                action: TermCmd::Read {
                    screen: true,
                    head_tail: false,
                    ..
                }
            }
        ));
        assert!(matches!(
            Cli::try_parse_from([
                "keel",
                "term",
                "read",
                "s1",
                "--head-tail",
                "--max-bytes",
                "4096"
            ])
            .expect("term read --head-tail")
            .command,
            Commands::Term {
                action: TermCmd::Read {
                    screen: false,
                    head_tail: true,
                    max_bytes: Some(4096),
                    ..
                }
            }
        ));
        assert!(matches!(
            Cli::try_parse_from(["keel", "agent", "launch", "wt-1", "claude", "--prompt", "hi"])
                .expect("agent launch")
                .command,
            Commands::Agent {
                action: AgentCmd::Launch { .. }
            }
        ));
    }
}
