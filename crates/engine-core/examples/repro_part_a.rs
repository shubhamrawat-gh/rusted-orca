use std::time::{Duration, Instant};

use engine_core::Engine;
use engine_protocol::EngineEvent;
use engine_store::{app_config_dir, load_or_create_config, AppConfig};

fn hex_preview(bytes: &[u8]) -> String {
    let mut out = String::new();
    for &b in bytes {
        if b == 0x1b {
            out.push_str("\\x1b");
        } else if b == b'\r' {
            out.push_str("\\r");
        } else if b == b'\n' {
            out.push_str("\\n");
        } else if b == 0x07 {
            out.push_str("\\x07");
        } else if (0x20..0x7f).contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("\\x{b:02x}"));
        }
    }
    out
}

#[tokio::main(flavor = "multi_thread", worker_threads = 4)]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let user_cfg = app_config_dir()
        .ok()
        .map(|d| d.join("config.toml"))
        .and_then(|p| load_or_create_config(&p).ok())
        .unwrap_or_default();

    println!("=== User Config Check ===");
    println!(
        "permission_default={}, active_managed_ids={:?}",
        user_cfg.agents.permission_default, user_cfg.accounts.active_managed_ids
    );

    let tmp = tempfile::tempdir()?;
    let engine = Engine::with_paths(
        user_cfg.clone(),
        Some(&tmp.path().join("state.sqlite")),
        tmp.path().join("worktrees"),
    )?;

    let repo_dir = std::env::current_dir()?;
    let proj = engine.add_project(repo_dir)?;
    let wts = engine.list_worktrees(Some(&proj.id))?;
    let wt = &wts[0];

    for (label, preset_id, use_clean_cfg, extra_args) in [
        ("codex_with_user_cfg_headless_delay", "codex", false, vec![]),
        (
            "codex_with_user_cfg_no_daemon",
            "codex",
            false,
            vec!["--no-daemon"],
        ),
        (
            "codex_with_default_cfg_headless_delay",
            "codex",
            true,
            vec![],
        ),
        (
            "claude_with_user_cfg_headless_delay",
            "claude",
            false,
            vec![],
        ),
    ] {
        println!("\n=== PROBE: {label} ===");
        let probe_tmp = tempfile::tempdir()?;
        let mut cfg = if use_clean_cfg {
            AppConfig::default()
        } else {
            user_cfg.clone()
        };
        if !extra_args.is_empty() {
            cfg.agents
                .default_args
                .insert(preset_id.into(), extra_args.join(" "));
        }
        let eng = Engine::with_paths(
            cfg,
            Some(&probe_tmp.path().join("state.sqlite")),
            probe_tmp.path().join("worktrees"),
        )?;
        let p = eng.add_project(std::env::current_dir()?)?;
        let wt_list = eng.list_worktrees(Some(&p.id))?;
        let target_wt = &wt_list[0];
        let mut events = eng.subscribe_events();

        let launch_res = eng.launch_agent(&target_wt.id, preset_id, None, 100, 30);
        match launch_res {
            Err(err) => {
                println!("launch_agent ERROR: {err}");
            }
            Ok(sess) => {
                println!(
                    "spawned session_id={}, shell={}, title={}",
                    sess.id, sess.shell, sess.title
                );
                // Simulate UI React mount + IPC latency before attach_terminal (150ms)
                tokio::time::sleep(Duration::from_millis(150)).await;
                let mut stream = eng.attach_terminal(&sess.id)?;
                println!(
                    "replay len={} bytes: {}",
                    stream.replay.len(),
                    hex_preview(&stream.replay)
                );

                let start = Instant::now();
                let mut total_bytes = stream.replay.clone();
                let mut exited_code = None;
                while start.elapsed() < Duration::from_secs(4) {
                    tokio::select! {
                        chunk = stream.receiver.recv() => {
                            match chunk {
                                Some(b) => {
                                    println!("+{}ms chunk ({}B): {}", start.elapsed().as_millis(), b.len(), hex_preview(&b[..b.len().min(300)]));
                                    total_bytes.extend_from_slice(&b);
                                }
                                None => {
                                    println!("+{}ms stream EOF", start.elapsed().as_millis());
                                    break;
                                }
                            }
                        }
                        ev = events.recv() => {
                            if let Ok(EngineEvent::SessionClosed {
                                session_id,
                                exit_code,
                                ..
                            }) = ev {
                                if session_id == sess.id {
                                    exited_code = Some(exit_code);
                                    println!("+{}ms SessionClosed exit_code={:?}", start.elapsed().as_millis(), exit_code);
                                }
                            }
                        }
                        _ = tokio::time::sleep(Duration::from_millis(200)) => {}
                    }
                }
                println!(
                    "SUMMARY {label}: total_bytes={}, exited={:?}, contains_6n={}, contains_da={}, contains_kitty={}, contains_osc10={}, contains_osc11={}",
                    total_bytes.len(),
                    exited_code,
                    total_bytes.windows(4).any(|w| w == b"\x1b[6n"),
                    total_bytes.windows(3).any(|w| w == b"\x1b[c") || total_bytes.windows(4).any(|w| w == b"\x1b[0c") || total_bytes.windows(4).any(|w| w == b"\x1b[>c"),
                    total_bytes.windows(4).any(|w| w == b"\x1b[?u"),
                    total_bytes.windows(5).any(|w| w == b"\x1b]10;"),
                    total_bytes.windows(5).any(|w| w == b"\x1b]11;"),
                );
                let _ = eng.close_terminal(&sess.id);
            }
        }
    }

    let _ = wt;
    Ok(())
}
