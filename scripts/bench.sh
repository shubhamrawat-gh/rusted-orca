#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

SKIP_BUILD=0
SOAK_SECS=10
STARTUP_RUNS=3

while [[ $# -gt 0 ]]; do
  case "$1" in
    --skip-build) SKIP_BUILD=1; shift ;;
    --soak-secs) SOAK_SECS="$2"; shift 2 ;;
    --runs) STARTUP_RUNS="$2"; shift 2 ;;
    *) echo "Unknown arg: $1" >&2; exit 2 ;;
  esac
done

if [[ "$SKIP_BUILD" -eq 0 ]]; then
  pnpm --dir ui build
  cargo build --workspace --release
  cargo build --release -p engine-core --example perf_bench
fi

APP_BIN="$REPO_ROOT/target/release/keel-app"
CLI_BIN="$REPO_ROOT/target/release/keel"
PERF_BIN="$REPO_ROOT/target/release/examples/perf_bench"

for b in "$APP_BIN" "$CLI_BIN" "$PERF_BIN"; do
  if [[ ! -x "$b" ]]; then
    echo "Missing binary: $b" >&2
    exit 1
  fi
done

APP_BYTES=$(wc -c < "$APP_BIN" | tr -d ' ')
CLI_BYTES=$(wc -c < "$CLI_BIN" | tr -d ' ')
echo "==> Binary sizes: keel-app=${APP_BYTES} bytes, keel=${CLI_BYTES} bytes"

if command -v python3 >/dev/null 2>&1; then
  NOW_MS() { python3 - <<'PY'
import time; print(int(time.time() * 1000))
PY
  }
else
  NOW_MS() { echo $(( $(date +%s) * 1000 )); }
fi

for run in $(seq 1 "$STARTUP_RUNS"); do
  EP="/tmp/keel-bench-$$-${run}.sock"
  rm -f "$EP"
  export KEEL_IPC_ENDPOINT="$EP"
  T0=$(NOW_MS)
  "$APP_BIN" >/tmp/keel-bench-app.log 2>&1 &
  APP_PID=$!

  IPC_MS=""
  DEADLINE=$((T0 + 15000))
  while [[ $(NOW_MS) -lt $DEADLINE ]]; do
    if "$CLI_BIN" --endpoint "$EP" status --json >/dev/null 2>&1; then
      IPC_MS=$(( $(NOW_MS) - T0 ))
      break
    fi
    sleep 0.02
  done

  sleep 2
  IDLE_JSON=$("$CLI_BIN" --endpoint "$EP" status --json || echo "{}")
  echo "run=$run ipc_ready_ms=${IPC_MS:-timeout} status=$IDLE_JSON"

  if [[ "$run" -eq "$STARTUP_RUNS" ]]; then
    for _ in 1 2 3 4; do "$CLI_BIN" --endpoint "$EP" agent launch default shell >/dev/null 2>&1 || true; done
    sleep 2
    echo "with_4_shells=$("$CLI_BIN" --endpoint "$EP" status --json || echo "{}")"
    for _ in 5 6 7 8; do "$CLI_BIN" --endpoint "$EP" agent launch default shell >/dev/null 2>&1 || true; done
    sleep 2
    echo "with_8_shells=$("$CLI_BIN" --endpoint "$EP" status --json || echo "{}")"
  fi

  kill "$APP_PID" >/dev/null 2>&1 || true
  wait "$APP_PID" >/dev/null 2>&1 || true
  rm -f "$EP"
done

unset KEEL_IPC_ENDPOINT
echo "==> Running engine latency, 100 MiB flood, and ${SOAK_SECS}s 8-terminal soak..."
"$PERF_BIN" --soak-secs "$SOAK_SECS"
