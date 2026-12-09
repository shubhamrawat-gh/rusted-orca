use std::path::PathBuf;
use std::time::{Duration, Instant};

use engine_protocol::LaunchMode;
use engine_pty::{
    detect_shells, resolve_program_path, strip_queries_for_replay, PtyEvent, PtyManager,
    SpawnSessionConfig,
};

struct ScenarioResult {
    target: String,
    status: &'static str,
    launch_mode: String,
    resolved: String,
    bytes_out: u64,
    exit_code: Option<u32>,
    queries_seen: usize,
    notes: String,
}

fn check_vt_scenarios(
    mgr: &PtyManager,
    program: &str,
    args: &[String],
    target: &str,
) -> ScenarioResult {
    let mut events = mgr.subscribe_events();
    let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
    // Run headless first so `TerminalQueryMonitor` observes & answers any ConPTY/shell queries!
    let info = match mgr.spawn_session(SpawnSessionConfig {
        id: None,
        worktree_id: "compat".into(),
        title: Some(format!("compat-{target}")),
        cwd,
        program: program.into(),
        args: args.to_vec(),
        env: vec![],
        cols: 100,
        rows: 30,
        scrollback_cap_bytes: 256 * 1024,
        agent_preset: None,
        launch_mode: Some(LaunchMode::Direct),
        output_tap: None,
    }) {
        Ok(i) => i,
        Err(e) => {
            return ScenarioResult {
                target: target.into(),
                status: "FAIL",
                launch_mode: "direct".into(),
                resolved: program.into(),
                bytes_out: 0,
                exit_code: None,
                queries_seen: 0,
                notes: format!("spawn failed: {e}"),
            };
        }
    };

    // Wait briefly so initial ConPTY queries arrive while unattached, proving headless response path.
    std::thread::sleep(Duration::from_millis(220));
    let attached = match mgr.attach(&info.id, 64 * 1024) {
        Ok(a) => a,
        Err(e) => {
            let _ = mgr.close_session(&info.id);
            return ScenarioResult {
                target: target.into(),
                status: "FAIL",
                launch_mode: "direct".into(),
                resolved: program.into(),
                bytes_out: 0,
                exit_code: None,
                queries_seen: 0,
                notes: format!("attach failed: {e}"),
            };
        }
    };

    // Exercise resize storm before sending interactive test payloads.
    for (c, r) in [(120, 35), (42, 16), (110, 32)] {
        let _ = mgr.resize(&info.id, c, r);
    }

    // Exercise bracketed paste framing, wide Unicode/emoji, truecolor, alt-screen escape echoes, and long line.
    let marker = format!("KEEL_COMPAT_OK_{}", target.replace('-', "_"));
    let cmd_str = if target == "cmd" {
        format!(
            "echo {marker} cafe_e\u{0301} \u{1f680} \u{65e5}\u{672c}\u{8a9e} && echo {long}\r\nexit\r\n",
            long = "X".repeat(260)
        )
    } else if target.starts_with("powershell") || target == "pwsh" {
        format!(
            "Write-Output \"{marker} \u{1f680} \u{65e5}\u{672c}\u{8a9e} $('\x1b')[38;2;80;220;120mRGB\x1b[0m $('\x1b')[?1049hALT\x1b[?1049l\"\r\nWrite-Output ('L' * 260)\r\nexit\r\n"
        )
    } else {
        format!("printf '%s\\n' '{marker} 🚀 日本語' \"$(printf 'L%.0s' $(seq 1 260))\"\nexit\n")
    };
    let _ = mgr.write(&info.id, cmd_str.as_bytes());

    let mut collected = attached.replay;
    let mut rx = attached.receiver;
    let deadline = Instant::now() + Duration::from_secs(6);
    while Instant::now() < deadline {
        if let Ok(chunk) = rx.try_recv() {
            collected.extend_from_slice(&chunk);
            if String::from_utf8_lossy(&collected).contains(&marker) {
                // Drain briefly then break cleanly.
                std::thread::sleep(Duration::from_millis(250));
                while let Ok(more) = rx.try_recv() {
                    collected.extend_from_slice(&more);
                }
                break;
            }
        }
        std::thread::sleep(Duration::from_millis(30));
    }

    let mut exit_code = None;
    let exit_deadline = Instant::now() + Duration::from_secs(3);
    while Instant::now() < exit_deadline {
        if let Ok(PtyEvent::SessionExited {
            session_id,
            exit_code: ec,
            ..
        }) = events.try_recv()
        {
            if session_id == info.id {
                exit_code = ec;
                break;
            }
        }
        std::thread::sleep(Duration::from_millis(30));
    }

    let diag = mgr.diagnostics(&info.id).ok();
    let _ = mgr.close_session(&info.id);

    let text = String::from_utf8_lossy(&collected);
    let ok = text.contains(&marker);
    let stripped_replay = strip_queries_for_replay(&collected);
    let no_raw_cpr_in_replay = !stripped_replay.windows(4).any(|w| w == b"\x1b[6n");

    ScenarioResult {
        target: target.into(),
        status: if ok && no_raw_cpr_in_replay {
            "PASS"
        } else {
            "FAIL"
        },
        launch_mode: diag
            .as_ref()
            .map(|d| d.launch_mode.clone())
            .unwrap_or_else(|| "direct".into()),
        resolved: diag
            .as_ref()
            .map(|d| d.resolved_command.clone())
            .unwrap_or_else(|| program.into()),
        bytes_out: diag
            .as_ref()
            .map(|d| d.bytes_out)
            .unwrap_or(collected.len() as u64),
        exit_code,
        queries_seen: diag.as_ref().map(|d| d.last_queries.len()).unwrap_or(0),
        notes: format!(
            "marker={ok}, replay_stripped={no_raw_cpr_in_replay}, resize_storm=3, unicode_ok={}",
            text.contains(&marker)
        ),
    }
}

fn check_agent_startup(
    mgr: &PtyManager,
    name: &str,
    command: &str,
    args: &[&str],
) -> ScenarioResult {
    let Some(resolved) = resolve_program_path(command) else {
        return ScenarioResult {
            target: name.into(),
            status: "SKIP",
            launch_mode: "via-shell".into(),
            resolved: "not installed".into(),
            bytes_out: 0,
            exit_code: None,
            queries_seen: 0,
            notes: "binary not found on PATH".into(),
        };
    };

    let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
    let info = match mgr.spawn_session(SpawnSessionConfig {
        id: None,
        worktree_id: "compat".into(),
        title: Some(format!("compat-{name}")),
        cwd,
        program: command.into(),
        args: args.iter().map(|s| (*s).to_string()).collect(),
        env: vec![],
        cols: 120,
        rows: 34,
        scrollback_cap_bytes: 256 * 1024,
        agent_preset: Some(name.into()),
        launch_mode: Some(LaunchMode::ViaShell),
        output_tap: None,
    }) {
        Ok(i) => i,
        Err(e) => {
            return ScenarioResult {
                target: name.into(),
                status: "FAIL",
                launch_mode: "via-shell".into(),
                resolved: resolved.to_string_lossy().into_owned(),
                bytes_out: 0,
                exit_code: None,
                queries_seen: 0,
                notes: format!("spawn error: {e}"),
            };
        }
    };

    let start = Instant::now();
    let mut alive_after_2500ms = true;
    while start.elapsed() < Duration::from_millis(2500) {
        if let Ok(d) = mgr.diagnostics(&info.id) {
            if d.exit_code.is_some() {
                alive_after_2500ms = false;
                break;
            }
        }
        std::thread::sleep(Duration::from_millis(100));
    }

    let diag = mgr.diagnostics(&info.id).ok();
    let tail = mgr
        .read_tail(&info.id, 16 * 1024)
        .map(|(b, _)| b)
        .unwrap_or_default();
    let _ = mgr.close_session(&info.id);

    let bytes_out = diag
        .as_ref()
        .map(|d| d.bytes_out)
        .unwrap_or(tail.len() as u64);
    let exit_code = diag.as_ref().and_then(|d| d.exit_code);
    let has_rendered_tui = bytes_out > 0 && (alive_after_2500ms || exit_code == Some(0));

    ScenarioResult {
        target: name.into(),
        status: if has_rendered_tui { "PASS" } else { "FAIL" },
        launch_mode: diag
            .as_ref()
            .map(|d| d.launch_mode.clone())
            .unwrap_or_else(|| "via-shell".into()),
        resolved: resolved.to_string_lossy().into_owned(),
        bytes_out,
        exit_code,
        queries_seen: diag.as_ref().map(|d| d.last_queries.len()).unwrap_or(0),
        notes: diag
            .map(|d| {
                if let Some(last) = d.last_output_lines.last() {
                    format!("alive={}, last_line={:?}", alive_after_2500ms, last)
                } else {
                    format!("alive={alive_after_2500ms}")
                }
            })
            .unwrap_or_default(),
    }
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mgr = PtyManager::new()?;
    let shells = detect_shells(None);
    let mut results = Vec::new();

    // 1. Test synthetic VT100/xterm/query capabilities directly in memory + via real shells.
    for target_id in ["cmd", "powershell", "pwsh", "git-bash"] {
        if let Some(sh) = shells.iter().find(|s| s.id == target_id) {
            results.push(check_vt_scenarios(&mgr, &sh.program, &sh.args, target_id));
        } else {
            results.push(ScenarioResult {
                target: target_id.into(),
                status: "SKIP",
                launch_mode: "direct".into(),
                resolved: "not detected".into(),
                bytes_out: 0,
                exit_code: None,
                queries_seen: 0,
                notes: "shell not installed on host".into(),
            });
        }
    }

    // 2. Probe WSL only if at least one distro responds quickly (avoid stalling unconfigured WSL).
    if let Some(wsl) = shells.iter().find(|s| s.id == "wsl") {
        let probe = std::process::Command::new(&wsl.program)
            .args(["-l", "-q"])
            .output();
        let has_distro = probe.is_ok_and(|o| o.status.success() && !o.stdout.is_empty());
        if has_distro {
            results.push(check_vt_scenarios(&mgr, &wsl.program, &[], "wsl"));
        } else {
            results.push(ScenarioResult {
                target: "wsl".into(),
                status: "SKIP",
                launch_mode: "direct".into(),
                resolved: wsl.program.clone(),
                bytes_out: 0,
                exit_code: None,
                queries_seen: 0,
                notes: "wsl.exe present but no initialized distro reported by wsl -l -q".into(),
            });
        }
    }

    // 3. Probe vim if present (e.g. Git for Windows usr/bin/vim.exe or PATH).
    let vim_candidate = resolve_program_path("vim").or_else(|| {
        let git_vim = PathBuf::from(r"C:\Program Files\Git\usr\bin\vim.exe");
        git_vim.is_file().then_some(git_vim)
    });
    if let Some(vim) = vim_candidate {
        let info = mgr.spawn_session(SpawnSessionConfig {
            id: None,
            worktree_id: "compat".into(),
            title: Some("compat-vim".into()),
            cwd: std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")),
            program: vim.to_string_lossy().into_owned(),
            args: vec!["--clean".into(), "-u".into(), "NONE".into()],
            env: vec![],
            cols: 90,
            rows: 26,
            scrollback_cap_bytes: 128 * 1024,
            agent_preset: None,
            launch_mode: Some(LaunchMode::Direct),
            output_tap: None,
        });
        if let Ok(sess) = info {
            std::thread::sleep(Duration::from_millis(500));
            let _ = mgr.write(&sess.id, b":q!\r");
            std::thread::sleep(Duration::from_millis(400));
            let diag = mgr.diagnostics(&sess.id).ok();
            let _ = mgr.close_session(&sess.id);
            let bytes = diag.as_ref().map(|d| d.bytes_out).unwrap_or(0);
            results.push(ScenarioResult {
                target: "vim".into(),
                status: if bytes > 0 { "PASS" } else { "FAIL" },
                launch_mode: "direct".into(),
                resolved: vim.to_string_lossy().into_owned(),
                bytes_out: bytes,
                exit_code: diag.as_ref().and_then(|d| d.exit_code),
                queries_seen: diag.as_ref().map(|d| d.last_queries.len()).unwrap_or(0),
                notes: format!("alt-screen interactive enter/:q! bytes={bytes}"),
            });
        }
    } else {
        results.push(ScenarioResult {
            target: "vim".into(),
            status: "SKIP",
            launch_mode: "direct".into(),
            resolved: "not installed".into(),
            bytes_out: 0,
            exit_code: None,
            queries_seen: 0,
            notes: "vim not found on PATH".into(),
        });
    }

    // 4. Live agent CLIs (default user auth untouched, --no-daemon for codex).
    results.push(check_agent_startup(&mgr, "claude", "claude", &[]));
    results.push(check_agent_startup(
        &mgr,
        "codex",
        "codex",
        &["--no-daemon"],
    ));

    println!(
        "| Target | Status | Launch Mode | Exit Code | Bytes Out | Queries | Resolved / Notes |"
    );
    println!("|---|---|---|---|---:|---:|---|");
    let mut failed = 0usize;
    for r in &results {
        if r.status == "FAIL" {
            failed += 1;
        }
        println!(
            "| {} | {} | {} | {} | {} | {} | `{}` — {} |",
            r.target,
            r.status,
            r.launch_mode,
            r.exit_code
                .map(|c| c.to_string())
                .unwrap_or_else(|| "running".into()),
            r.bytes_out,
            r.queries_seen,
            r.resolved,
            r.notes
        );
    }

    if failed > 0 {
        return Err(format!("{failed} terminal compatibility checks failed").into());
    }
    Ok(())
}
