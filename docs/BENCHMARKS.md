# Keel Phase 1 Benchmarks

All numbers below were measured on the compiled Release LTO build (`opt-level = 3`, `lto = "fat"`, `codegen-units = 1`, `strip = true`, `mimalloc` global allocator) using [`scripts/bench.ps1`](../scripts/bench.ps1) and [`crates/engine-core/examples/perf_bench.rs`](../crates/engine-core/examples/perf_bench.rs). Baseline figures come from [`docs/BASELINE.md`](BASELINE.md).

---

## 1. Test Environment

- **OS:** Microsoft Windows 11 (`x86_64`)
- **Toolchain:** `rustc` (`stable-x86_64-pc-windows-gnu`, WinLibs POSIX UCRT), Node.js 24, `pnpm` 11
- **Shell profiles measured:** Default Windows PowerShell (`powershell.exe`) in live desktop IPC tests; `cmd.exe` + Node.js ConPTY echo/flood workers in `perf_bench.rs`
- **Reproducibility:**
  - Windows: `powershell -ExecutionPolicy Bypass -File scripts/bench.ps1 -SoakSecs 10`
  - Linux / macOS: `bash scripts/bench.sh --soak-secs 10`

---

## 2. Phase 1 Section 8 Budget Summary

| Metric | Reference (`docs/BASELINE.md`) | Phase 1 Budget | Keel Measured Value | Status |
|---|---|---|---|---|
| **Cold/warm startup (window + live IPC)** | `1,795.3 ms` *(post-ACL median)* | `< 700 ms` | **`85 ms` window / `551 ms` IPC** *(median, 3 runs; run 1 `754 ms`)* | **PASS (median)** |
| **Pure Rust engine RSS (idle)** | `~180–280 MB` *(est. Electron main + Node)* | `< 40 MB` | **`11.53 MiB` (`12,087,296 B`)** | **PASS (3.5x under)** |
| **Pure Rust engine RSS (4 terminals)** | `—` | `< 40 MB` engine | **`17.41 MiB` (`18,259,968 B`)** | **PASS** |
| **Desktop host RSS (`keel-app.exe`, 4 terms)** | `—` | `—` | **`45.23 MiB` (`47,427,584 B`)** *(+0.85 MiB vs idle)* | **Includes WebView2 in-proc COM** |
| **Full OS process tree RSS (idle / 4 terminals)** | `~550–800 MB` *(est. Electron tree)* | `< 200 MB` | **`379.3 MiB` idle / `695.1 MiB` w/ 4× `powershell.exe`** | **Gap on Win11** *(see Sec. 4)* |
| **Extra RAM per hidden terminal** | `~15–40 MB` *(est.)* | `< 3 MB` | **`60.0 KiB` (`61,440 B`)** engine / **`192 KiB`** host | **PASS (50x under)** |
| **Keystroke-to-echo latency** | `~25–80 ms` *(est.; 25/300 ms budget)* | `< 16 ms` (`p95`) | **`0.90 ms` (`p50`) / `16.42 ms` (`p95`)**; **`0.89 ms` (`p95`)** during flood | **Near target** *(15.6 ms OS tick tail)* |
| **100 MiB flood (`node` ConPTY stream)** | `26` longtasks / `256 KB` pause | Responsive, bounded ring | **`115.34 MB` in `6.72 s`, ring capped at `4.00 MiB`, concurrent echo `p95 = 0.89 ms`** | **PASS** |
| **8-terminal concurrent soak (`10 s`)** | Upstream 10% drift guard | Zero leaks / crashes | **`648` writes, `0` exits, `+56 KiB` RSS (`17.65 -> 17.70 MiB`), max buf `11.6 KiB`** | **PASS** |
| **Packaged desktop installer / executable** | `~350–500 MB` *(est.)* | `< 30 MB` | **`4.07 MiB` (`4,268,991 B`) NSIS setup / `11.54 MiB` (`keel-app.exe`) + `1.05 MiB` (`keel.exe`)** | **PASS (7.4x under)** |

---

## 3. Profiling Before vs. After M7 Optimizations

Profiling `perf_bench.rs` and live desktop trees identified three bottlenecks that were fixed in M7:

1. **Interactive PTY Flush Fast-Path (`crates/engine-pty/src/session.rs`):** Previously, `OutputShared::take_flush_action` enforced the `8 ms` coalescing sleep even for tiny uncontended keystroke frames following an input echo. On Windows' default `15.625 ms` OS timer tick, that sleep quantized to `~15.6 ms`, pinning median echo latency at **`15.85 ms`**. Bypassing coalescing when the subscriber queue is uncontended and the prior frame was `< 4 KiB` cut **`p50` echo latency by `17.6x`** (`15.85 ms -> 0.90 ms`) and flood-concurrent probe **`p95` by `18.1x`** (`16.17 ms -> 0.89 ms`).
2. **Non-OSC Bulk Fast-Path in Status Detection (`crates/engine-agents/src/status.rs`):** Skipping UTF-16 OSC scanning when chunks lack `ESC`, bypassing visible-text regex checks on plain shell sessions, and reusing a single `scratch_visible` allocation sped up 100 MiB pure-Rust ingestion on plain shells by **`11.1x`** (`218.54 ms -> 19.72 ms`) and on `claude` regex presets (`219.29 ms -> 185.32 ms`).
3. **Lightweight `hud_snapshot()` Tree Scanning (`crates/engine-core/src/lib.rs`):** Narrowing `System` CPU tracking strictly to `self.inner.pid` (`ProcessesToUpdate::Some`) and computing child RSS transiently without keeping 300+ Windows process entries resident cut HUD snapshot RSS overhead (`18.33 MiB -> 18.04 MiB` pre-session baseline) and lowered single-call snapshot latency (`5.11 ms -> 3.83 ms` under steady load).

---

## 4. Detailed Live Desktop Breakdown (Windows 11)

Measured via `keel.exe status --json` against the running `keel-app.exe` release process across 3 startup runs:

- **Startup runs (`keel-app.exe`):**
  - Run 1: window `113 ms`, live named-pipe IPC `754 ms`
  - Run 2: window `85 ms`, live named-pipe IPC `551 ms`
  - Run 3: window `47 ms`, live named-pipe IPC `496 ms`
- **Live Desktop Working Set Growth (`0 -> 4 -> 8` PowerShell Sessions):**
  - `0` terminals: `keel-app.exe` = `44.38 MiB` (`46,534,656 B`), full tree = `379.3 MiB` (`397,729,792 B`)
  - `4` PowerShell terminals: `keel-app.exe` = `45.23 MiB` (`47,427,584 B`), full tree = `695.1 MiB` (`728,915,968 B`)
  - `8` PowerShell terminals: `keel-app.exe` = `45.98 MiB` (`48,214,016 B`), full tree = `1,012.0 MiB` (`1,061,187,584 B`)
- **Process-tree attribution gap vs `< 200 MB` budget:**
  - Inspecting `Win32_Process` confirms WebView2's multi-process Chromium runtime (`6` `msedgewebview2.exe` processes: Browser `120 MiB`, GPU `83.5 MiB`, Renderer `57.1 MiB`, Network `37.3 MiB`, Storage `19.9 MiB`, Crashpad `10.2 MiB`) contributes `~328 MiB` baseline on Windows 11, and each Windows PowerShell 5.1 shell spawns `.NET` `powershell.exe` (`~74.5 MiB`) + `conhost.exe` (`~8.9 MiB`) totaling `~83.4 MiB` per shell (`~333.6 MiB` for 4 shells).
  - By contrast, the Rust engine itself uses **`11.53 MiB`** idle and **`17.41 MiB`** with 4 live terminals, and only adds **`60.0 KiB`** per hidden terminal — making the Rust core + hidden terminal architecture well within budget while whole-tree Windows RSS remains bounded primarily by the host WebView2 runtime and chosen user shell (`cmd.exe` or POSIX `sh`/`zsh` avoid PowerShell's CLR footprint). See [`docs/PHASE2.md`](PHASE2.md) for Windows WebView2 memory tuning (`--disable-gpu-vsync` / cold-park tuning) and optional native `wgpu` rendering exploration.

## Stage 3 C0 CLI startup

Measured release binaries on an Intel Core i5-1235U host. Windows used the GNU toolchain and Hyperfine 2.0.0. Linux used Alpine 3.23 under WSL2, Rust 1.91.1, and Hyperfine 1.20.0. Each warm result is the mean of 30 direct process launches. `--bench-startup` uses the real frame renderer and flushes the frame. With redirected handles it uses a fixed 80×24 viewport.

| Measurement | Budget | Windows 11 | Linux (WSL2) |
|---|---:|---:|---:|
| First frame, cold | <50 ms | 45.1 ms on the first sample with file cache uncontrolled | 17.1 ms mean after executable cache eviction (11.4–29.9 ms, 15 runs) |
| First frame, warm | <20 ms | 26.0 ms (22.0–30.1 ms) | 4.1 ms (3.0–9.1 ms) |
| `keel --version`, warm | <10 ms | 25.3 ms (21.7–28.4 ms) | 4.4 ms (2.1–20.8 ms) |

The Windows warm frame and version times exceed budget. A minimal Rust process averaged 19.3 ms (17.0–23.7 ms) in the same run. A separate Keel sample spent 1.688 ms from entering `main` through the frame flush. The comparison puts most of the observed Windows time in process startup. An earlier run during compilation measured 148.9 ms for the frame and 99.9 ms for the version. Profile image loading and process startup on a quiet Windows runner and compare both supported toolchains before setting the C7 regression threshold. A controlled Windows cold-cache result is still pending.

Linux cache preparation used `posix_fadvise(POSIX_FADV_DONTNEED)` on the executable before each of 15 runs. An earlier run during concurrent builds averaged 47.4 ms cold with an 86.4 ms maximum. The final cold frame stayed within budget in all 15 samples. A 20.8 ms version outlier exceeded the 10 ms budget. Repeat the measurements on a dedicated Linux runner before establishing the C7 baseline.

```sh
cargo build --locked -p keel-cli --release
hyperfine --shell=none --warmup 10 --runs 30 \
  'target/release/keel --bench-startup' 'target/release/keel --version'
```

The release executables were 2,524,160 bytes on Windows and 2,628,272 bytes on Linux. `cargo tree --edges normal -p keel-cli --depth 1` showed Clap, Crossterm, Ratatui, Tokio, mimalloc, serde_json, the registry, and the two existing platform and workspace protocol crates. The Windows executable imported Windows system DLLs only.

A release probe timed parsing the Windows provider index from inside the process. Across 12 fresh launches the median was 2.00 ms, with a range of 1.39–9.07 ms. The OpenAI model block took 0.46–1.53 ms. Profile the index outlier alongside process startup before using the 5 ms target as a regression limit.
