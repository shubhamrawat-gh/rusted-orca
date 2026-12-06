//! Orchestration worker depth guards and auto-release defaults.
//! Pure-logic core gated via `rust-anything` against `nested-worker-depth.ts` (215/215 exact).

use serde::{Deserialize, Serialize};

/// Default maximum worker nesting depth; guards against runaway recursive dispatches.
pub const NESTED_WORKER_MAX_DEPTH_DEFAULT: u32 = 4;

/// Legacy pre-4 default migrated automatically once on upgrade.
const LEGACY_NESTED_WORKER_MAX_DEPTH_DEFAULT: u32 = 1;

/// Root coordinators run at depth 0; first-generation workers run at depth 1.
pub const ROOT_DISPATCH_DEPTH: u32 = 0;

/// Grace period (2 minutes) before auto-closing finished workers when enabled.
pub const WORKER_AUTO_CLOSE_GRACE_MS: u64 = 120_000;

pub const NESTED_WORKER_DEPTH_EXCEEDED_CODE: &str = "nested_worker_depth_exceeded";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NestedWorkerDepthMigration {
    pub nested_worker_max_depth: u32,
    pub nested_worker_max_depth_defaulted_to_four: bool,
}

fn format_js_number(n: f64) -> String {
    if n.is_nan() {
        return "NaN".to_string();
    }
    if n.is_infinite() {
        return if n.is_sign_negative() {
            "-Infinity".to_string()
        } else {
            "Infinity".to_string()
        };
    }
    if n == 0.0 {
        return "0".to_string();
    }
    let abs = n.abs();
    if !(1e-6..1e21).contains(&abs) {
        let s = format!("{n:e}");
        if let Some((mantissa, exp)) = s.split_once('e') {
            if exp.starts_with('-') {
                return format!("{mantissa}e{exp}");
            }
            return format!("{mantissa}e+{exp}");
        }
    }
    n.to_string()
}

/// Ported via `rust-anything` from `nestedWorkerDepthExceededMessage`.
pub fn nested_worker_depth_exceeded_message(child_depth: f64, max_depth: f64) -> String {
    let level_word = if max_depth == 1.0 { "level" } else { "levels" };
    let depth_text = format_js_number(child_depth);
    let max_text = format_js_number(max_depth);
    format!(
        "Workers can nest at most {max_text} {level_word} deep, so this worker can't start another (depth {depth_text}). Finish this task here."
    )
}

pub fn nested_worker_depth_next_steps() -> [&'static str; 2] {
    [
        "Finish the task in this terminal instead of starting another worker.",
        "To allow deeper nesting, ask the user to raise \"Nested worker depth\" in Settings -> Orchestration of the Keel desktop app.",
    ]
}

/// Validates requested nesting depth; malformed values below 1 fall back to default (4).
pub fn resolve_nested_worker_max_depth(raw: Option<u32>) -> u32 {
    match raw {
        Some(v) if v >= 1 => v,
        _ => NESTED_WORKER_MAX_DEPTH_DEFAULT,
    }
}

pub fn migrate_nested_worker_max_depth_default(
    raw: Option<u32>,
    already_migrated: bool,
) -> NestedWorkerDepthMigration {
    let current = resolve_nested_worker_max_depth(raw);
    let next = if !already_migrated && current == LEGACY_NESTED_WORKER_MAX_DEPTH_DEFAULT {
        NESTED_WORKER_MAX_DEPTH_DEFAULT
    } else {
        current
    };
    NestedWorkerDepthMigration {
        nested_worker_max_depth: next,
        nested_worker_max_depth_defaulted_to_four: true,
    }
}

pub fn check_worker_dispatch_depth(
    child_depth: u32,
    configured_max_depth: Option<u32>,
) -> Result<(), String> {
    let max_depth = resolve_nested_worker_max_depth(configured_max_depth);
    if child_depth > max_depth {
        return Err(nested_worker_depth_exceeded_message(
            f64::from(child_depth),
            f64::from(max_depth),
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Deserialize)]
    struct RecordedCase {
        #[serde(rename = "fn")]
        fn_name: String,
        args: Vec<serde_json::Value>,
        ok: Option<String>,
    }

    #[test]
    fn replays_recorded_nested_worker_depth_cases() {
        let raw = include_str!("../../../tests/fixtures/recorded/nested_worker_depth/cases.jsonl");
        let mut count = 0usize;
        for line in raw.lines().filter(|l| !l.trim().is_empty()) {
            let case: RecordedCase = serde_json::from_str(line).unwrap();
            if case.fn_name != "nestedWorkerDepthExceededMessage" {
                continue;
            }
            let parse_num = |v: &serde_json::Value| -> f64 {
                if let Some(n) = v.as_f64() {
                    return n;
                }
                if let Some(tag) = v.get("$num").and_then(|s| s.as_str()) {
                    return match tag {
                        "NaN" => f64::NAN,
                        "Infinity" => f64::INFINITY,
                        "-Infinity" => f64::NEG_INFINITY,
                        "-0" => -0.0,
                        _ => 0.0,
                    };
                }
                0.0
            };
            let actual = nested_worker_depth_exceeded_message(
                parse_num(&case.args[0]),
                parse_num(&case.args[1]),
            );
            assert_eq!(actual, case.ok.unwrap());
            count += 1;
        }
        assert_eq!(count, 215);
    }
}
