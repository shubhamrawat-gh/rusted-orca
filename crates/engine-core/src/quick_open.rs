#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used))]

//! Ported quick-open query parser (`rust-anything` verified) + Rust fuzzy file ranker.

use engine_protocol::{FileTreeEntry, QuickOpenFileMatch, QuickOpenQueryTarget};
use nucleo_matcher::pattern::{CaseMatching, Normalization, Pattern};
use nucleo_matcher::{Config, Matcher, Utf32Str};

const QUICK_OPEN_QUERY_MAX_BYTES: usize = 2048;
const MAX_SAFE_INTEGER: u64 = 9_007_199_254_740_991;

fn is_query_too_large(query: &str) -> bool {
    query.len() > QUICK_OPEN_QUERY_MAX_BYTES
}

fn is_windows_absolute_path_like(value: &str) -> bool {
    let bytes = value.as_bytes();
    if bytes.len() >= 2 && (bytes[0] == b'/' || bytes[0] == b'\\') {
        return bytes[1] == bytes[0];
    }
    bytes.len() >= 3
        && bytes[1] == b':'
        && (bytes[2] == b'/' || bytes[2] == b'\\')
        && bytes[0].is_ascii_alphabetic()
}

fn is_single_drive_letter_or_colon(prefix: &str) -> bool {
    (prefix.len() == 1 && prefix.as_bytes()[0].is_ascii_alphabetic()) || prefix.ends_with(':')
}

fn parse_line_col_suffix(trimmed: &str) -> Option<(&str, u64, Option<u64>)> {
    if trimmed
        .chars()
        .any(|c| matches!(c, '\n' | '\r' | '\u{2028}' | '\u{2029}'))
    {
        return None;
    }
    let last_colon = trimmed.rfind(':')?;
    let tail = &trimmed[last_colon + 1..];
    if tail.is_empty() || !tail.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let tail_num: u64 = tail.parse().ok()?;
    let head = &trimmed[..last_colon];
    if let Some(prev_colon) = head.rfind(':') {
        let maybe_line = &head[prev_colon + 1..];
        let path_part = &head[..prev_colon];
        if !maybe_line.is_empty()
            && maybe_line.bytes().all(|b| b.is_ascii_digit())
            && !path_part.is_empty()
        {
            if let Ok(line_num) = maybe_line.parse::<u64>() {
                if !is_single_drive_letter_or_colon(path_part)
                    && (1..=MAX_SAFE_INTEGER).contains(&line_num)
                    && (1..=MAX_SAFE_INTEGER).contains(&tail_num)
                {
                    return Some((path_part, line_num, Some(tail_num)));
                }
                return None;
            }
        }
    }
    if head.is_empty()
        || is_single_drive_letter_or_colon(head)
        || !(1..=MAX_SAFE_INTEGER).contains(&tail_num)
    {
        return None;
    }
    Some((head, tail_num, None))
}

/// Port of `parseQuickOpenQueryTarget` (`quick-open/quick-open-query-target.ts:6`).
pub fn parse_quick_open_query_target(query: &str) -> QuickOpenQueryTarget {
    if is_query_too_large(query) {
        return QuickOpenQueryTarget {
            path_query: query.to_string(),
            line: None,
            column: None,
        };
    }
    let trimmed = query.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}');
    if let Some((path, line, column)) = parse_line_col_suffix(trimmed) {
        return QuickOpenQueryTarget {
            path_query: path.to_string(),
            line: Some(line),
            column,
        };
    }
    QuickOpenQueryTarget {
        path_query: trimmed.to_string(),
        line: None,
        column: None,
    }
}

/// Port of `isQuickOpenAbsolutePath` (`quick-open/quick-open-query-target.ts:27`).
pub fn is_quick_open_absolute_path(query: &str) -> bool {
    if is_query_too_large(query) || query.contains('\0') {
        return false;
    }
    query.starts_with('/') || is_windows_absolute_path_like(query)
}

fn score_path_with_matcher(
    pattern: &Pattern,
    query_lower: &str,
    path: &str,
    matcher: &mut Matcher,
    utf32_buf: &mut Vec<char>,
    indices_u32: &mut Vec<u32>,
) -> Option<(i32, Vec<usize>)> {
    if query_lower.is_empty() {
        return Some((0, Vec::new()));
    }
    utf32_buf.clear();
    indices_u32.clear();
    let haystack = Utf32Str::new(path, utf32_buf);
    let raw_score = pattern.indices(haystack, matcher, indices_u32)?;
    indices_u32.sort_unstable();
    indices_u32.dedup();

    let basename = path.rsplit('/').next().unwrap_or(path);
    let basename_lower = basename.to_ascii_lowercase();
    let mut bonus = 0u32;
    if basename_lower == query_lower {
        bonus = bonus.saturating_add(120);
    } else if basename_lower.starts_with(query_lower) {
        bonus = bonus.saturating_add(60);
    } else if basename_lower.contains(query_lower) {
        bonus = bonus.saturating_add(25);
    }

    let total = raw_score.saturating_add(bonus).min(i32::MAX as u32) as i32;
    let indices = indices_u32.iter().map(|&idx| idx as usize).collect();
    Some((total, indices))
}

/// Fuzzy-scores a single candidate path via `nucleo-matcher` path matching + basename weighting.
pub fn fuzzy_score_path(query: &str, path: &str) -> Option<(i32, Vec<usize>)> {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return Some((0, Vec::new()));
    }
    let pattern = Pattern::parse(trimmed, CaseMatching::Smart, Normalization::Smart);
    let mut matcher = Matcher::new(Config::DEFAULT.match_paths());
    let mut utf32_buf = Vec::new();
    let mut indices_u32 = Vec::new();
    score_path_with_matcher(
        &pattern,
        &trimmed.to_ascii_lowercase(),
        path,
        &mut matcher,
        &mut utf32_buf,
        &mut indices_u32,
    )
}

pub fn rank_file_entries(
    path_query: &str,
    entries: &[FileTreeEntry],
    limit: usize,
) -> (usize, Vec<QuickOpenFileMatch>) {
    let q = path_query.trim();
    if q.is_empty() {
        let matches = entries
            .iter()
            .take(limit)
            .map(|e| QuickOpenFileMatch {
                name: e.name.clone(),
                path: e.path.clone(),
                abs_path: e.abs_path.clone(),
                score: 0,
                indices: Vec::new(),
            })
            .collect();
        return (entries.len(), matches);
    }

    let pattern = Pattern::parse(q, CaseMatching::Smart, Normalization::Smart);
    let query_lower = q.to_ascii_lowercase();
    let mut matcher = Matcher::new(Config::DEFAULT.match_paths());
    let mut utf32_buf = Vec::new();
    let mut indices_u32 = Vec::new();

    let mut hits: Vec<QuickOpenFileMatch> = Vec::new();
    for entry in entries {
        if let Some((score, indices)) = score_path_with_matcher(
            &pattern,
            &query_lower,
            &entry.path,
            &mut matcher,
            &mut utf32_buf,
            &mut indices_u32,
        ) {
            hits.push(QuickOpenFileMatch {
                name: entry.name.clone(),
                path: entry.path.clone(),
                abs_path: entry.abs_path.clone(),
                score,
                indices,
            });
        }
    }
    let total = hits.len();
    hits.sort_by(|a, b| b.score.cmp(&a.score).then_with(|| a.path.cmp(&b.path)));
    hits.truncate(limit);
    (total, hits)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::Deserialize;

    #[derive(Deserialize)]
    #[serde(untagged)]
    enum RecordedOk {
        Bool(bool),
        Target {
            #[serde(rename = "pathQuery")]
            path_query: String,
            line: Option<u64>,
            column: Option<u64>,
        },
    }

    #[derive(Deserialize)]
    struct RecordedCase {
        #[serde(rename = "fn")]
        func: String,
        args: (String,),
        ok: RecordedOk,
    }

    #[test]
    fn matches_all_recorded_quick_open_target_cases() {
        let fixture =
            include_str!("../../../tests/fixtures/recorded/quick_open_target/cases.jsonl");
        let mut count = 0usize;
        for line in fixture.lines().filter(|l| !l.trim().is_empty()) {
            let case: RecordedCase = serde_json::from_str(line).expect("valid recorded case");
            match (case.func.as_str(), case.ok) {
                (
                    "parseQuickOpenQueryTarget",
                    RecordedOk::Target {
                        path_query,
                        line,
                        column,
                    },
                ) => {
                    let actual = parse_quick_open_query_target(&case.args.0);
                    assert_eq!(actual.path_query, path_query, "case {count}");
                    assert_eq!(actual.line, line, "case {count}");
                    assert_eq!(actual.column, column, "case {count}");
                }
                ("isQuickOpenAbsolutePath", RecordedOk::Bool(expected)) => {
                    assert_eq!(
                        is_quick_open_absolute_path(&case.args.0),
                        expected,
                        "case {count}"
                    );
                }
                _ => panic!("unexpected recorded case shape at {count}"),
            }
            count += 1;
        }
        assert_eq!(count, 457);
    }

    #[test]
    fn nucleo_ranker_prioritizes_basename_and_exact_matches() {
        let entries = vec![
            FileTreeEntry {
                name: "other.rs".into(),
                path: "src/lib/main/other.rs".into(),
                abs_path: "/repo/src/lib/main/other.rs".into(),
                is_dir: false,
                size: 10,
            },
            FileTreeEntry {
                name: "main.rs".into(),
                path: "src/main.rs".into(),
                abs_path: "/repo/src/main.rs".into(),
                is_dir: false,
                size: 10,
            },
        ];
        let (total, hits) = rank_file_entries("main.rs", &entries, 10);
        assert_eq!(total, 2);
        assert_eq!(hits[0].path, "src/main.rs");
        assert!(hits[0].score > hits[1].score);
        assert!(!hits[0].indices.is_empty());
    }
}
