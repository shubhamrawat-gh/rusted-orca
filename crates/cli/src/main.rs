#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used))]

use clap::{Parser, Subcommand};
use engine_protocol::PROTOCOL_VERSION;

#[derive(Debug, Parser)]
#[command(name = "keel", version, about = "Keel CLI client")]
struct Cli {
    #[command(subcommand)]
    command: Commands,
}

#[derive(Debug, Subcommand)]
enum Commands {
    /// Query running Keel engine status
    Status,
    /// Manage worktrees
    Worktree {
        #[command(subcommand)]
        action: WorktreeCmd,
    },
    /// Manage terminal sessions
    Term {
        #[command(subcommand)]
        action: TermCmd,
    },
    /// Launch agents
    Agent {
        #[command(subcommand)]
        action: AgentCmd,
    },
}

#[derive(Debug, Subcommand)]
enum WorktreeCmd {
    List,
    Create { branch: String },
    Delete { worktree_id: String },
}

#[derive(Debug, Subcommand)]
enum TermCmd {
    List,
    Send { session_id: String, data: String },
    Read { session_id: String },
}

#[derive(Debug, Subcommand)]
enum AgentCmd {
    Launch { worktree_id: String, preset: String },
}

fn main() {
    let cli = Cli::parse();
    match cli.command {
        Commands::Status => {
            println!("keel cli ready (protocol v{PROTOCOL_VERSION})");
        }
        other => {
            println!("command parsed (IPC client wires in M6): {other:?}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_status_subcommand() {
        let parsed = Cli::try_parse_from(["keel", "status"]).expect("parse status");
        assert!(matches!(parsed.command, Commands::Status));
    }
}
