#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used))]

//! Ported natural & Unicode-safe sidebar text ordering (`rust-anything` verified).

use std::cmp::Ordering;
use std::sync::LazyLock;

use regex::Regex;
use unicode_normalization::UnicodeNormalization;

static COMBINING_MARKS: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\p{M}").unwrap_or_else(|_| unreachable!()));

fn is_pure_ascii(text: &str) -> bool {
    text.is_ascii()
}

fn is_folded_ascii(text: &str) -> bool {
    text.bytes()
        .all(|b| b < 0x80 && !(0x41..=0x5a).contains(&b))
}

fn fold_sidebar_text(text: &str) -> String {
    if is_folded_ascii(text) {
        return text.to_string();
    }
    let lower = text.to_lowercase();
    if is_pure_ascii(&lower) {
        lower
    } else {
        let decomposed: String = lower.nfd().collect();
        COMBINING_MARKS.replace_all(&decomposed, "").into_owned()
    }
}

pub fn compare_code_points(left: &str, right: &str) -> i32 {
    let mut a = left.chars();
    let mut b = right.chars();
    loop {
        match (a.next(), b.next()) {
            (Some(ca), Some(cb)) => {
                if ca != cb {
                    return if ca < cb { -1 } else { 1 };
                }
            }
            (Some(_), None) => return 1,
            (None, Some(_)) => return -1,
            (None, None) => return 0,
        }
    }
}

fn digit_run_end(bytes: &[u8], start: usize) -> usize {
    let mut end = start;
    while end < bytes.len() && bytes[end].is_ascii_digit() {
        end += 1;
    }
    end
}

fn skip_leading_zeros(bytes: &[u8], start: usize, end: usize) -> usize {
    let mut idx = start;
    while idx < end.saturating_sub(1) && bytes[idx] == b'0' {
        idx += 1;
    }
    idx
}

fn compare_natural(left: &str, right: &str) -> i32 {
    let lb = left.as_bytes();
    let rb = right.as_bytes();
    let mut i = 0usize;
    let mut j = 0usize;
    while i < lb.len() && j < rb.len() {
        if lb[i].is_ascii_digit() && rb[j].is_ascii_digit() {
            let left_end = digit_run_end(lb, i);
            let right_end = digit_run_end(rb, j);
            let left_start = skip_leading_zeros(lb, i, left_end);
            let right_start = skip_leading_zeros(rb, j, right_end);
            let left_len = left_end - left_start;
            let right_len = right_end - right_start;
            if left_len != right_len {
                return if left_len < right_len { -1 } else { 1 };
            }
            for k in 0..left_len {
                if lb[left_start + k] != rb[right_start + k] {
                    return if lb[left_start + k] < rb[right_start + k] {
                        -1
                    } else {
                        1
                    };
                }
            }
            i = left_end;
            j = right_end;
            continue;
        }
        let ca = left[i..].chars().next();
        let cb = right[j..].chars().next();
        match (ca, cb) {
            (Some(a), Some(b)) => {
                if a != b {
                    return if a < b { -1 } else { 1 };
                }
                i += a.len_utf8();
                j += b.len_utf8();
            }
            _ => break,
        }
    }
    if i < lb.len() {
        1
    } else if j < rb.len() {
        -1
    } else {
        0
    }
}

/// Natural case/accent-folded comparator matching `sidebar-list/sorting/text-order.ts`.
pub fn compare_sidebar_text(left: &str, right: &str) -> i32 {
    if left == right {
        return 0;
    }
    let nat = compare_natural(&fold_sidebar_text(left), &fold_sidebar_text(right));
    if nat != 0 {
        return nat;
    }
    let left_canon: String = if is_pure_ascii(left) {
        left.to_string()
    } else {
        left.nfc().collect()
    };
    let right_canon: String = if is_pure_ascii(right) {
        right.to_string()
    } else {
        right.nfc().collect()
    };
    compare_code_points(&left_canon, &right_canon)
}

pub fn sidebar_cmp(left: &str, right: &str) -> Ordering {
    match compare_sidebar_text(left, right) {
        ..=-1 => Ordering::Less,
        0 => Ordering::Equal,
        1.. => Ordering::Greater,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::Deserialize;

    #[derive(Deserialize)]
    struct RecordedCase {
        #[serde(rename = "fn")]
        func: String,
        args: (String, String),
        ok: i32,
    }

    #[test]
    fn matches_all_recorded_text_order_cases() {
        let fixture = include_str!("../../../tests/fixtures/recorded/text_order/cases.jsonl");
        let mut count = 0usize;
        for line in fixture.lines().filter(|l| !l.trim().is_empty()) {
            let case: RecordedCase = serde_json::from_str(line).expect("valid recorded case");
            let actual = match case.func.as_str() {
                "compareCodePoints" => compare_code_points(&case.args.0, &case.args.1),
                "compareSidebarText" => compare_sidebar_text(&case.args.0, &case.args.1),
                other => panic!("unexpected recorded fn {other}"),
            };
            assert_eq!(actual, case.ok, "case {count}: {}", case.func);
            count += 1;
        }
        assert_eq!(count, 520);
    }
}
