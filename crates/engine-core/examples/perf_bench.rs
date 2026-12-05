use std::time::{Duration, Instant};

use engine_agents::{builtin_presets, AgentStatusTracker};
use engine_core::Engine;
use engine_store::AppConfig;
use serde_json::json;

type BenchResult<T> = Result<T, Box<dyn std::error::Error>>;

fn percentile_ms(sorted: &[f64], pct: f64) -> f64 {
    if sorted.is_empty() {
        return 0.0;
    }
    let idx = ((sorted.len() as f64 - 1.0) * pct).round() as usize;
    sorted[idx.min(sorted.len() - 1)]
}

async fn wait_for_marker(
    engine: &Engine,
    session_id: &str,
    rx: &mut tokio::sync::mpsc::Receiver<Vec<u8>>,
    acc: &mut Vec<u8>,
    marker: &[u8],
    timeout: Duration,
) -> BenchResult<()> {
    let deadline = tokio::time::Instant::now() + timeout;
    loop {
        if acc.windows(marker.len()).any(|w| w == marker) {
            return Ok(());
        }
        let now = tokio::time::Instant::now();
        if now >= deadline {
            return Err(format!(
                "timed out waiting for marker {:?}; tail={:?}",
                String::from_utf8_lossy(marker),
                String::from_utf8_lossy(&acc[acc.len().saturating_sub(256)..])
            )
            .into());
        }
        match tokio::time::timeout(deadline - now, rx.recv()).await {
            Ok(Some(chunk)) => {
                if chunk.windows(4).any(|w| w == b"\x1b[6n") {
                    let _ = engine.write_terminal(session_id, b"\x1b[1;1R");
                }
                acc.extend_from_slice(&chunk);
                if acc.len() > 16384 {
                    let drop_n = acc.len() - 4096;
                    acc.drain(..drop_n);
                }
            }
            Ok(None) => return Err("session stream ended unexpectedly".into()),
            Err(_) => {
                return Err(format!(
                    "timed out waiting for marker {:?}; tail={:?}",
                    String::from_utf8_lossy(marker),
                    String::from_utf8_lossy(&acc[acc.len().saturating_sub(256)..])
                )
                .into())
            }
        }
    }
}

fn light_shell_id(engine: &Engine) -> Option<String> {
    let shells = engine.list_shells();
    for preferred in ["cmd", "sh", "bash", "zsh"] {
        if shells.iter().any(|s| s.id == preferred) {
            return Some(preferred.to_string());
        }
    }
    None
}

#[tokio::main(flavor = "multi_thread", worker_threads = 4)]
async fn main() -> BenchResult<()> {
    let soak_secs: u64 = std::env::args()
        .skip_while(|a| a != "--soak-secs")
        .nth(1)
        .and_then(|s| s.parse().ok())
        .unwrap_or(5);

    let temp = tempfile::tempdir()?;
    let db_path = temp.path().join("bench.sqlite");
    let wt_root = temp.path().join("worktrees");

    let t0 = Instant::now();
    let engine = Engine::with_paths(AppConfig::default(), Some(&db_path), wt_root)?;
    let engine_init_ms = t0.elapsed().as_secs_f64() * 1000.0;

    // Warm up and time hud_snapshot().
    let _ = engine.hud_snapshot();
    let mut hud_times_ms = Vec::with_capacity(10);
    let mut idle_hud = engine.hud_snapshot();
    for _ in 0..10 {
        let h0 = Instant::now();
        idle_hud = engine.hud_snapshot();
        hud_times_ms.push(h0.elapsed().as_secs_f64() * 1000.0);
    }
    hud_times_ms.sort_by(f64::total_cmp);
    let hud_median_ms = percentile_ms(&hud_times_ms, 0.50);

    // Benchmark 100 MiB pure Rust AgentStatusTracker throughput (shell & claude preset).
    let sample_chunk = "2026-12-05T12:00:00Z INFO compiling crate unit without osc escapes...\n"
        .repeat(240)
        .into_bytes();
    let total_target_bytes: usize = 100 * 1024 * 1024;
    let chunk_iters = total_target_bytes / sample_chunk.len();

    let mut shell_tracker = AgentStatusTracker::from_preset(None, "bench".into())?;
    let s0 = Instant::now();
    for _ in 0..chunk_iters {
        let _ = shell_tracker.ingest_bytes(&sample_chunk);
    }
    let tracker_shell_100mb_ms = s0.elapsed().as_secs_f64() * 1000.0;

    let claude = builtin_presets().into_iter().find(|p| p.id == "claude");
    let mut agent_tracker = AgentStatusTracker::from_preset(claude.as_ref(), "claude".into())?;
    let a0 = Instant::now();
    for _ in 0..chunk_iters {
        let _ = agent_tracker.ingest_bytes(&sample_chunk);
    }
    let tracker_agent_100mb_ms = a0.elapsed().as_secs_f64() * 1000.0;

    // Write tiny Node worker scripts inside tempdir to avoid shell quoting & ConPTY line wrapping.
    let echo_worker_path = temp.path().join("echo_worker.mjs");
    std::fs::write(
        &echo_worker_path,
        r#"process.stdin.setEncoding('utf8');
let buf = '';
process.stdin.on('data', (chunk) => {
  buf += chunk;
  const lines = buf.split(/\r?\n/);
  buf = lines.pop() ?? '';
  for (const line of lines) {
    process.stdout.write(line.replace(/IN_/g, 'OUT_') + '\n');
  }
});
process.stdout.write('ECHO_' + 'READY\n');
"#,
    )?;
    let flood_worker_path = temp.path().join("flood_worker.mjs");
    std::fs::write(
        &flood_worker_path,
        r#"const chunk = Buffer.alloc(65536, 65);
let i = 0;
function pump() {
  while (i < 1600) {
    i += 1;
    if (!process.stdout.write(chunk)) {
      process.stdout.once('drain', pump);
      return;
    }
  }
  process.stdout.write('\n__FLOOD_' + 'DONE__\n', () => process.exit(0));
}
pump();
"#,
    )?;

    // Live PTY keystroke-to-echo latency (idle).
    let shell_id = light_shell_id(&engine);
    let echo_sess = engine.spawn_terminal(
        None,
        None,
        shell_id.clone(),
        120,
        30,
        Some("echo-bench".into()),
    )?;
    let mut echo_stream = engine.attach_terminal(&echo_sess.id)?;
    let mut echo_acc = echo_stream.replay;
    if echo_acc.windows(4).any(|w| w == b"\x1b[6n") {
        let _ = engine.write_terminal(&echo_sess.id, b"\x1b[1;1R");
    }
    tokio::time::sleep(Duration::from_millis(250)).await;
    while let Ok(chunk) = echo_stream.receiver.try_recv() {
        if chunk.windows(4).any(|w| w == b"\x1b[6n") {
            let _ = engine.write_terminal(&echo_sess.id, b"\x1b[1;1R");
        }
    }
    echo_acc.clear();

    let echo_cmd = format!("node \"{}\"\r", echo_worker_path.display());
    engine.write_terminal(&echo_sess.id, echo_cmd.as_bytes())?;
    wait_for_marker(
        &engine,
        &echo_sess.id,
        &mut echo_stream.receiver,
        &mut echo_acc,
        b"ECHO_READY",
        Duration::from_secs(5),
    )
    .await?;
    echo_acc.clear();

    let mut echo_latencies_ms = Vec::with_capacity(30);
    for idx in 0..30 {
        let send_marker = format!("IN_{idx:02}\r");
        let wait_marker = format!("OUT_{idx:02}");
        let k0 = Instant::now();
        engine.write_terminal(&echo_sess.id, send_marker.as_bytes())?;
        wait_for_marker(
            &engine,
            &echo_sess.id,
            &mut echo_stream.receiver,
            &mut echo_acc,
            wait_marker.as_bytes(),
            Duration::from_secs(5),
        )
        .await?;
        echo_latencies_ms.push(k0.elapsed().as_secs_f64() * 1000.0);
        tokio::time::sleep(Duration::from_millis(12)).await;
    }
    echo_latencies_ms.sort_by(f64::total_cmp);
    let echo_p50_ms = percentile_ms(&echo_latencies_ms, 0.50);
    let echo_p95_ms = percentile_ms(&echo_latencies_ms, 0.95);
    let echo_max_ms = *echo_latencies_ms.last().unwrap_or(&0.0);

    // 100 MiB live PTY flood on a second terminal + concurrent echo probe on echo_sess.
    let flood_sess = engine.spawn_terminal(
        None,
        None,
        shell_id.clone(),
        120,
        30,
        Some("flood-bench".into()),
    )?;
    let mut flood_stream = engine.attach_terminal(&flood_sess.id)?;
    if flood_stream.replay.windows(4).any(|w| w == b"\x1b[6n") {
        let _ = engine.write_terminal(&flood_sess.id, b"\x1b[1;1R");
    }
    tokio::time::sleep(Duration::from_millis(250)).await;
    while let Ok(chunk) = flood_stream.receiver.try_recv() {
        if chunk.windows(4).any(|w| w == b"\x1b[6n") {
            let _ = engine.write_terminal(&flood_sess.id, b"\x1b[1;1R");
        }
    }

    let flood_script = format!("node \"{}\"\r", flood_worker_path.display());

    let flood_done_marker = b"__FLOOD_DONE__";
    let flood_t0 = Instant::now();
    engine.write_terminal(&flood_sess.id, flood_script.as_bytes())?;

    let probe_engine = engine.clone();
    let probe_id = echo_sess.id.clone();
    let probe_task = tokio::spawn(async move {
        let mut samples = Vec::new();
        for i in 0..8 {
            tokio::time::sleep(Duration::from_millis(60)).await;
            let cmd = format!("IN_P{i}\r");
            let expected = format!("OUT_P{i}");
            let p0 = Instant::now();
            if probe_engine
                .write_terminal(&probe_id, cmd.as_bytes())
                .is_ok()
                && wait_for_marker(
                    &probe_engine,
                    &probe_id,
                    &mut echo_stream.receiver,
                    &mut echo_acc,
                    expected.as_bytes(),
                    Duration::from_secs(5),
                )
                .await
                .is_ok()
            {
                samples.push(p0.elapsed().as_secs_f64() * 1000.0);
            }
        }
        samples
    });

    let mut flood_bytes_received: usize = 0;
    let mut max_observed_buf: usize = 0;
    let mut flood_tail = Vec::new();
    let flood_deadline = tokio::time::Instant::now() + Duration::from_secs(45);
    let mut flood_finished = false;
    while tokio::time::Instant::now() < flood_deadline {
        match tokio::time::timeout(Duration::from_millis(200), flood_stream.receiver.recv()).await {
            Ok(Some(chunk)) => {
                if chunk.windows(4).any(|w| w == b"\x1b[6n") {
                    let _ = engine.write_terminal(&flood_sess.id, b"\x1b[1;1R");
                }
                flood_bytes_received = flood_bytes_received.saturating_add(chunk.len());
                flood_tail.extend_from_slice(&chunk);
                if flood_tail.len() > 4096 {
                    let drop_n = flood_tail.len() - 1024;
                    flood_tail.drain(..drop_n);
                }
                if let Ok(info) = engine.get_terminal(&flood_sess.id) {
                    max_observed_buf = max_observed_buf.max(info.buffer_bytes);
                }
                if flood_tail
                    .windows(flood_done_marker.len())
                    .any(|w| w == flood_done_marker)
                {
                    flood_finished = true;
                    break;
                }
            }
            Ok(None) => break,
            Err(_) => {}
        }
    }
    let flood_elapsed_ms = flood_t0.elapsed().as_secs_f64() * 1000.0;
    let mut flood_probe_samples = probe_task.await.unwrap_or_default();
    flood_probe_samples.sort_by(f64::total_cmp);
    let flood_probe_p95_ms = percentile_ms(&flood_probe_samples, 0.95);
    let flood_info = engine.get_terminal(&flood_sess.id)?;

    let _ = engine.close_terminal(&echo_sess.id);
    let _ = engine.close_terminal(&flood_sess.id);
    tokio::time::sleep(Duration::from_millis(200)).await;

    // 4-terminal and 8-terminal hidden delta + soak benchmark
    let pre_4_hud = engine.hud_snapshot();
    let mut sessions = Vec::new();
    let mut streams = Vec::new();
    for i in 0..4 {
        let s = engine.spawn_terminal(
            None,
            None,
            shell_id.clone(),
            100,
            28,
            Some(format!("vis-{i}")),
        )?;
        streams.push(engine.attach_terminal(&s.id)?);
        sessions.push(s.id);
    }
    tokio::time::sleep(Duration::from_millis(400)).await;
    let hud_4 = engine.hud_snapshot();

    for i in 4..8 {
        let s = engine.spawn_terminal(
            None,
            None,
            shell_id.clone(),
            100,
            28,
            Some(format!("hid-{i}")),
        )?;
        // Deliberately left unattached to measure hidden terminal incremental memory.
        sessions.push(s.id);
    }
    tokio::time::sleep(Duration::from_millis(400)).await;
    let hud_8_start = engine.hud_snapshot();

    // Concurrent 8-terminal soak loop
    let soak_start = Instant::now();
    let mut soak_writes = 0usize;
    while soak_start.elapsed() < Duration::from_secs(soak_secs) {
        for (idx, sid) in sessions.iter().enumerate() {
            let line = format!("echo soak_{idx}_{soak_writes}\r");
            let _ = engine.write_terminal(sid, line.as_bytes());
            soak_writes += 1;
        }
        for stream in &mut streams {
            while stream.receiver.try_recv().is_ok() {}
        }
        tokio::time::sleep(Duration::from_millis(120)).await;
    }
    let soak_elapsed_ms = soak_start.elapsed().as_secs_f64() * 1000.0;
    let hud_8_end = engine.hud_snapshot();
    let active_after_soak = engine.list_terminals(None);
    let max_soak_buf = active_after_soak
        .iter()
        .map(|s| s.buffer_bytes)
        .max()
        .unwrap_or(0);
    let exited_during_soak = active_after_soak
        .iter()
        .filter(|s| s.agent_status == engine_protocol::AgentStatus::Exited)
        .count();

    for sid in sessions {
        let _ = engine.close_terminal(&sid);
    }

    let hidden_delta_bytes_per_term = hud_8_start
        .process_rss_bytes
        .saturating_sub(hud_4.process_rss_bytes)
        / 4;

    let report = json!({
        "engine_init_ms": engine_init_ms,
        "idle_engine_rss_bytes": idle_hud.process_rss_bytes,
        "hud_snapshot_median_ms": hud_median_ms,
        "tracker_shell_100mb_ms": tracker_shell_100mb_ms,
        "tracker_agent_100mb_ms": tracker_agent_100mb_ms,
        "echo_p50_ms": echo_p50_ms,
        "echo_p95_ms": echo_p95_ms,
        "echo_max_ms": echo_max_ms,
        "flood_finished": flood_finished,
        "flood_bytes_received": flood_bytes_received,
        "flood_elapsed_ms": flood_elapsed_ms,
        "flood_max_observed_buffer_bytes": max_observed_buf.max(flood_info.buffer_bytes),
        "flood_buffer_capacity_bytes": flood_info.buffer_capacity,
        "flood_probe_p95_ms": flood_probe_p95_ms,
        "pre_4_engine_rss_bytes": pre_4_hud.process_rss_bytes,
        "with_4_engine_rss_bytes": hud_4.process_rss_bytes,
        "with_8_engine_rss_bytes": hud_8_start.process_rss_bytes,
        "hidden_delta_bytes_per_term": hidden_delta_bytes_per_term,
        "soak_secs": soak_secs,
        "soak_elapsed_ms": soak_elapsed_ms,
        "soak_writes": soak_writes,
        "soak_end_engine_rss_bytes": hud_8_end.process_rss_bytes,
        "soak_max_buffer_bytes": max_soak_buf,
        "soak_exited_sessions": exited_during_soak
    });
    println!("{}", serde_json::to_string_pretty(&report)?);
    Ok(())
}
