//! Pure-Rust bounded OSC title (`0`/`1`/`2`) and OSC notification (`9`/`777`) extraction.

const ESC: u16 = 0x1b;
const BEL: u16 = 0x07;
const RBRACKET: u16 = 0x5d;
const BACKSLASH: u16 = 0x5c;
const SEMICOLON: u16 = 0x3b;
pub const MAX_OSC_TITLE_CHARS: usize = 1024;
pub const MAX_OSC_TITLES_PER_CHUNK: usize = 4096;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OscTitleEntry {
    pub title: String,
    pub end: usize,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OscNotification {
    pub kind: u16,
    pub title: String,
    pub body: String,
}

fn is_title_cmd(code: u16) -> bool {
    matches!(code, 0x30..=0x32)
}

fn decode_utf16_slice(units: &[u16]) -> String {
    String::from_utf16_lossy(units)
}

fn read_bounded_osc_title(units: &[u16], start: usize, end: usize) -> String {
    let len = end.saturating_sub(start);
    if len <= MAX_OSC_TITLE_CHARS {
        return decode_utf16_slice(&units[start..end]);
    }
    let prefix_len = MAX_OSC_TITLE_CHARS.div_ceil(2);
    let suffix_len = MAX_OSC_TITLE_CHARS - prefix_len;
    let mut out = decode_utf16_slice(&units[start..start + prefix_len]);
    out.push_str(&decode_utf16_slice(&units[end - suffix_len..end]));
    out
}

enum ParseOutcome {
    Title { title: String, next_index: usize },
    Invalid { next_index: usize },
    Incomplete,
}

fn parse_osc_title_at(units: &[u16], index: usize) -> ParseOutcome {
    if units.get(index) != Some(&ESC) || units.get(index + 1) != Some(&RBRACKET) {
        return ParseOutcome::Invalid {
            next_index: index + 1,
        };
    }
    if !units.get(index + 2).copied().is_some_and(is_title_cmd)
        || units.get(index + 3) != Some(&SEMICOLON)
    {
        return ParseOutcome::Invalid {
            next_index: index + 2,
        };
    }

    let title_start = index + 4;
    let mut cursor = title_start;
    while cursor < units.len() {
        let code = units[cursor];
        if code == BEL {
            return ParseOutcome::Title {
                title: read_bounded_osc_title(units, title_start, cursor),
                next_index: cursor + 1,
            };
        }
        if code == ESC {
            if units.get(cursor + 1) == Some(&BACKSLASH) {
                return ParseOutcome::Title {
                    title: read_bounded_osc_title(units, title_start, cursor),
                    next_index: cursor + 2,
                };
            }
            return ParseOutcome::Invalid { next_index: cursor };
        }
        cursor += 1;
    }

    ParseOutcome::Incomplete
}

fn find_osc_introducer(units: &[u16], start: usize) -> Option<usize> {
    let mut i = start;
    while i + 1 < units.len() {
        if units[i] == ESC && units[i + 1] == RBRACKET {
            return Some(i);
        }
        i += 1;
    }
    None
}

/// Extracts the final complete OSC `0`/`1`/`2` title from `data`, if any.
pub fn extract_last_osc_title(data: &str) -> Option<String> {
    if !data.contains("\u{1b}]") {
        return None;
    }
    let units: Vec<u16> = data.encode_utf16().collect();
    let mut last: Option<String> = None;
    let mut search_start = 0usize;
    while search_start < units.len() {
        let Some(start) = find_osc_introducer(&units, search_start) else {
            break;
        };
        match parse_osc_title_at(&units, start) {
            ParseOutcome::Incomplete => break,
            ParseOutcome::Title { title, next_index } => {
                last = Some(title);
                search_start = next_index;
            }
            ParseOutcome::Invalid { next_index } => {
                search_start = next_index;
            }
        }
    }
    last
}

/// Extracts all complete OSC `0`/`1`/`2` titles from `data` up to `MAX_OSC_TITLES_PER_CHUNK`.
pub fn extract_all_osc_titles(data: &str) -> Vec<String> {
    extract_all_osc_title_entries(data)
        .into_iter()
        .map(|e| e.title)
        .collect()
}

/// Extracts complete OSC `0`/`1`/`2` titles together with their UTF-16 end offsets.
pub fn extract_all_osc_title_entries(data: &str) -> Vec<OscTitleEntry> {
    if !data.contains("\u{1b}]") {
        return Vec::new();
    }
    let units: Vec<u16> = data.encode_utf16().collect();
    let mut titles: Vec<OscTitleEntry> = Vec::new();
    let mut oldest_index = 0usize;
    let mut search_start = 0usize;
    while search_start < units.len() {
        let Some(start) = find_osc_introducer(&units, search_start) else {
            break;
        };
        match parse_osc_title_at(&units, start) {
            ParseOutcome::Incomplete => break,
            ParseOutcome::Title { title, next_index } => {
                let entry = OscTitleEntry {
                    title,
                    end: next_index,
                };
                if titles.len() < MAX_OSC_TITLES_PER_CHUNK {
                    titles.push(entry);
                } else {
                    titles[oldest_index] = entry;
                    oldest_index = (oldest_index + 1) % MAX_OSC_TITLES_PER_CHUNK;
                }
                search_start = next_index;
            }
            ParseOutcome::Invalid { next_index } => {
                search_start = next_index;
            }
        }
    }
    if oldest_index == 0 {
        titles
    } else {
        let mut ordered = Vec::with_capacity(titles.len());
        ordered.extend_from_slice(&titles[oldest_index..]);
        ordered.extend_from_slice(&titles[..oldest_index]);
        ordered
    }
}

/// Extracts explicit OSC 9 (`\x1b]9;msg\x07`) and OSC 777 (`\x1b]777;notify;title;body\x07`)
/// desktop notification signals from terminal output text.
pub fn extract_osc_notifications(data: &str) -> Vec<OscNotification> {
    let mut out = Vec::new();
    let mut search = 0usize;
    while let Some(rel) = data[search..].find("\u{1b}]") {
        let start = search + rel;
        let payload_start = start + 2;
        let Some(rest) = data.get(payload_start..) else {
            break;
        };
        let end_bel = rest.find('\u{0007}').map(|pos| (pos, pos + 1));
        let end_st = rest.find("\u{1b}\\").map(|pos| (pos, pos + 2));
        let Some((payload_end, step)) = (match (end_bel, end_st) {
            (Some(a), Some(b)) => Some(if a.0 <= b.0 { a } else { b }),
            (Some(a), None) => Some(a),
            (None, Some(b)) => Some(b),
            (None, None) => None,
        }) else {
            break;
        };
        let body_raw = &rest[..payload_end];
        if let Some(msg) = body_raw.strip_prefix("9;") {
            if !msg.is_empty() {
                out.push(OscNotification {
                    kind: 9,
                    title: String::new(),
                    body: msg.to_string(),
                });
            }
        } else if let Some(msg) = body_raw.strip_prefix("777;notify;") {
            let mut parts = msg.splitn(2, ';');
            let title = parts.next().unwrap_or_default().to_string();
            let body = parts.next().unwrap_or_default().to_string();
            out.push(OscNotification {
                kind: 777,
                title,
                body,
            });
        } else if let Some(msg) = body_raw.strip_prefix("7501;") {
            if !msg.is_empty() {
                out.push(OscNotification {
                    kind: 7501,
                    title: String::new(),
                    body: msg.to_string(),
                });
            }
        }
        search = payload_start + step;
    }
    out
}

#[cfg(test)]
mod tests {
    use serde::Deserialize;
    use serde_json::Value;

    use super::*;

    #[derive(Deserialize)]
    struct FixtureCase {
        #[serde(rename = "fn")]
        func: String,
        args: (String,),
        ok: Value,
    }

    #[test]
    fn matches_all_recorded_osc_title_cases() {
        let raw = include_str!("../../../tests/fixtures/recorded/osc_title/cases.jsonl");
        let mut count = 0usize;
        for line in raw.lines().filter(|l| !l.trim().is_empty()) {
            let case: FixtureCase = serde_json::from_str(line).expect("parse fixture");
            count += 1;
            match case.func.as_str() {
                "extractLastOscTitle" => {
                    let actual = extract_last_osc_title(&case.args.0);
                    let expected = case.ok.as_str().map(str::to_string);
                    assert_eq!(
                        actual, expected,
                        "last title mismatch for {:?}",
                        case.args.0
                    );
                }
                "extractAllOscTitles" => {
                    let actual = extract_all_osc_titles(&case.args.0);
                    let expected: Vec<String> =
                        serde_json::from_value(case.ok).expect("vec string");
                    assert_eq!(
                        actual, expected,
                        "all titles mismatch for {:?}",
                        case.args.0
                    );
                }
                "extractAllOscTitleEntries" => {
                    let actual = extract_all_osc_title_entries(&case.args.0);
                    let expected = case.ok.as_array().expect("array entries");
                    assert_eq!(actual.len(), expected.len());
                    for (a, e) in actual.iter().zip(expected.iter()) {
                        assert_eq!(a.title, e["title"].as_str().expect("title str"));
                        assert_eq!(a.end as u64, e["end"].as_u64().expect("end u64"));
                    }
                }
                other => panic!("unexpected fn {other}"),
            }
        }
        assert_eq!(count, 642);
    }

    #[test]
    fn extracts_osc_9_and_777_notifications() {
        let data =
            "\x1b]9;Approve tool call?\x07plain\x1b]777;notify;Agent Done;All tests passed\x1b\\";
        let notes = extract_osc_notifications(data);
        assert_eq!(notes.len(), 2);
        assert_eq!(notes[0].kind, 9);
        assert_eq!(notes[0].body, "Approve tool call?");
        assert_eq!(notes[1].kind, 777);
        assert_eq!(notes[1].title, "Agent Done");
        assert_eq!(notes[1].body, "All tests passed");
    }
}
