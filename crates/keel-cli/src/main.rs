#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used))]

mod native_chat;
mod tui;

use std::process::ExitCode;

#[global_allocator]
static ALLOCATOR: mimalloc::MiMalloc = mimalloc::MiMalloc;

use clap::{Parser, Subcommand};
use engine_protocol::{
    default_ipc_endpoint, RpcEnvelope, RpcReplyEnvelope, RpcRequest, RpcResponse, PROTOCOL_VERSION,
};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};

const MAX_RPC_LINE_BYTES: usize = 1024 * 1024;

#[derive(Debug, Parser)]
#[command(
    name = "keel",
    version,
    about = "Keel terminal UI and workspace commands"
)]
struct Cli {
    /// Override local socket / named-pipe endpoint (defaults to user Keel endpoint or KEEL_IPC_ENDPOINT)
    #[arg(long, global = true)]
    endpoint: Option<String>,
    /// Output raw JSON response
    #[arg(long, global = true)]
    json: bool,
    /// Draw and flush the first frame, then report its elapsed time
    #[arg(long)]
    bench_startup: bool,
    #[command(subcommand)]
    command: Option<Commands>,
}

#[derive(Debug, Subcommand)]
enum Commands {
    /// List catalog providers or the models of one provider
    Models(native_chat::Models),
    /// Manage provider API keys in the OS credential store
    Auth(native_chat::Auth),
    /// Stream a headless chat completion
    Run(native_chat::Run),
    #[command(flatten)]
    Desktop(DesktopCommand),
}

#[derive(Debug, Subcommand)]
enum DesktopCommand {
    /// Read project notes inside any Keel terminal
    Memory,
    /// Read the project board, or post a message for other agents in this project
    Mail { message: Option<String> },
    /// Query running Keel engine status and Resource HUD snapshot
    Status,
    /// Coordinate project files with other Keel sessions
    Lock {
        /// Defaults to KEEL_SESSION_ID in a Keel terminal
        #[arg(long, global = true)]
        session: Option<String>,
        #[command(subcommand)]
        action: LockCmd,
    },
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
enum LockCmd {
    /// Show all locks in this project
    List,
    /// Reserve a project-relative file until release or session exit
    Acquire { path: String },
    /// Release a file held by this session
    Release { path: String },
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

fn build_rpc_request(command: DesktopCommand) -> RpcRequest {
    match command {
        DesktopCommand::Memory => RpcRequest::ProjectMemory {
            session_id: std::env::var("KEEL_SESSION_ID").unwrap_or_default(),
        },
        DesktopCommand::Mail {message} => RpcRequest::ProjectMail {
            session_id: std::env::var("KEEL_SESSION_ID").unwrap_or_default(), message,
        },
        DesktopCommand::Status => RpcRequest::Status,
        DesktopCommand::Lock { session, action } => {
            use engine_protocol::FileLockAction;
            RpcRequest::FileLocks {
                session_id: session
                    .or_else(|| std::env::var("KEEL_SESSION_ID").ok())
                    .unwrap_or_default(),
                action: match action {
                    LockCmd::List => FileLockAction::List,
                    LockCmd::Acquire { path } => FileLockAction::Acquire { path },
                    LockCmd::Release { path } => FileLockAction::Release { path },
                },
            }
        }
        DesktopCommand::Worktree { action } => match action {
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
        DesktopCommand::Term { action } => match action {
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
        DesktopCommand::Agent { action } => match action {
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
        RpcResponse::ProjectMail { lines } => {
            for line in lines { println!("{line}"); }
            true
        }
        RpcResponse::FileLocks { locks } => {
            if locks.is_empty() {
                println!("No files locked.");
            }
            for lock in locks {
                println!(
                    "{}\t{}\t{}\t{}",
                    lock.path,
                    lock.owner,
                    lock.worktree_id,
                    lock.session_id.as_deref().unwrap_or("editor")
                );
            }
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

fn main() -> ExitCode {
    let started = std::time::Instant::now();
    engine_platform::pre_main_hardening();
    let mut args = std::env::args_os().skip(1);
    let first = args.next();
    match first.as_deref() {
        None => return print_result(tui::run()),
        Some(arg) if (arg == "--version" || arg == "-V") && args.next().is_none() => {
            println!("keel {}", env!("CARGO_PKG_VERSION"));
            return ExitCode::SUCCESS;
        }
        Some(arg) if arg == "--bench-startup" && args.next().is_none() => {
            return print_result(tui::benchmark(started));
        }
        _ => {}
    }

    let cli = Cli::parse();
    match cli.command {
        None if cli.bench_startup => print_result(tui::benchmark(started)),
        None => print_result(tui::run()),
        Some(Commands::Models(command)) if command.uses_network() => {
            run_async(async { print_result(command.network(cli.json).await) })
        }
        Some(Commands::Models(command)) => print_result(command.list(cli.json)),
        Some(Commands::Auth(command)) => print_result(command.execute(cli.json)),
        Some(Commands::Run(command)) => {
            run_async(async { print_result(command.execute(cli.json).await) })
        }
        Some(Commands::Desktop(command)) => run_async(run_desktop(command, cli.endpoint, cli.json)),
    }
}

fn run_async(task: impl std::future::Future<Output = ExitCode>) -> ExitCode {
    match tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
    {
        Ok(runtime) => runtime.block_on(task),
        Err(error) => print_result(Err(error)),
    }
}

fn print_result<E: std::fmt::Display>(result: Result<(), E>) -> ExitCode {
    if let Err(error) = result {
        eprintln!("{error}");
        ExitCode::FAILURE
    } else {
        ExitCode::SUCCESS
    }
}

async fn run_desktop(command: DesktopCommand, endpoint: Option<String>, json: bool) -> ExitCode {
    let endpoint = endpoint
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(default_ipc_endpoint);
    let request = build_rpc_request(command);
    match send_rpc(&endpoint, request).await {
        Ok(resp) => {
            if print_response(&resp, json) {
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

    fn desktop(command: Commands) -> DesktopCommand {
        match command {
            Commands::Desktop(command) => command,
            _ => panic!("expected a desktop command"),
        }
    }

    #[test]
    fn parses_lock_session_and_relative_file() {
        let cli = Cli::try_parse_from([
            "keel",
            "lock",
            "acquire",
            "src/a b.rs",
            "--session",
            "abc",
            "--json",
        ])
        .expect("lock");
        assert!(cli.json);
        assert_eq!(
            build_rpc_request(desktop(cli.command.expect("command"))),
            RpcRequest::FileLocks {
                session_id: "abc".into(),
                action: engine_protocol::FileLockAction::Acquire {
                    path: "src/a b.rs".into()
                }
            }
        );
    }

    #[test]
    fn parses_all_cli_subcommands() {
        assert!(matches!(
            Cli::try_parse_from(["keel", "status"])
                .expect("status")
                .command
                .map(desktop),
            Some(DesktopCommand::Status)
        ));
        assert!(matches!(
            Cli::try_parse_from(["keel", "worktree", "create", "feat/x", "--label", "X"])
                .expect("wt create")
                .command
                .map(desktop),
            Some(DesktopCommand::Worktree {
                action: WorktreeCmd::Create { .. }
            })
        ));
        assert!(matches!(
            Cli::try_parse_from(["keel", "term", "send", "s1", "ls", "--enter"])
                .expect("term send")
                .command
                .map(desktop),
            Some(DesktopCommand::Term {
                action: TermCmd::Send { enter: true, .. }
            })
        ));
        assert!(matches!(
            Cli::try_parse_from(["keel", "term", "read", "s1", "--screen"])
                .expect("term read --screen")
                .command
                .map(desktop),
            Some(DesktopCommand::Term {
                action: TermCmd::Read {
                    screen: true,
                    head_tail: false,
                    ..
                }
            })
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
            .command
            .map(desktop),
            Some(DesktopCommand::Term {
                action: TermCmd::Read {
                    screen: false,
                    head_tail: true,
                    max_bytes: Some(4096),
                    ..
                }
            })
        ));
        assert!(matches!(
            Cli::try_parse_from(["keel", "agent", "launch", "wt-1", "claude", "--prompt", "hi"])
                .expect("agent launch")
                .command
                .map(desktop),
            Some(DesktopCommand::Agent {
                action: AgentCmd::Launch { .. }
            })
        ));
    }
}
