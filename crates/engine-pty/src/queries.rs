use std::collections::VecDeque;

const MAX_CARRY_BYTES: usize = 24;
const MAX_DIAGNOSTIC_ENTRIES: usize = 32;

/// Observed terminal query/response inspection and unattached ConPTY/PTY query answering.
#[derive(Debug, Default)]
pub struct TerminalQueryMonitor {
    carry: Vec<u8>,
    recent: VecDeque<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct QuerySpec {
    pattern: &'static [u8],
    response: &'static [u8],
    label: &'static str,
}

const QUERY_SPECS: &[QuerySpec] = &[
    QuerySpec {
        pattern: b"\x1b[6n",
        response: b"\x1b[1;1R",
        label: "CSI 6n (CPR) -> ESC[1;1R",
    },
    QuerySpec {
        pattern: b"\x1b[?6n",
        response: b"\x1b[?1;1R",
        label: "CSI ?6n (DEC CPR) -> ESC[?1;1R",
    },
    QuerySpec {
        pattern: b"\x1b[5n",
        response: b"\x1b[0n",
        label: "CSI 5n (DSR) -> ESC[0n",
    },
    QuerySpec {
        pattern: b"\x1b[c",
        response: b"\x1b[?61;1;6;22c",
        label: "CSI c (DA1) -> VT100/ANSI",
    },
    QuerySpec {
        pattern: b"\x1b[0c",
        response: b"\x1b[?61;1;6;22c",
        label: "CSI 0c (DA1) -> VT100/ANSI",
    },
    QuerySpec {
        pattern: b"\x1b[>c",
        response: b"\x1b[>0;276;0c",
        label: "CSI >c (DA2) -> xterm",
    },
    QuerySpec {
        pattern: b"\x1b[>0c",
        response: b"\x1b[>0;276;0c",
        label: "CSI >0c (DA2) -> xterm",
    },
    QuerySpec {
        pattern: b"\x1b[>q",
        response: b"\x1bP>|keel-pty\x1b\\",
        label: "CSI >q (XTVERSION) -> keel-pty",
    },
    QuerySpec {
        pattern: b"\x1b[>0q",
        response: b"\x1bP>|keel-pty\x1b\\",
        label: "CSI >0q (XTVERSION) -> keel-pty",
    },
    QuerySpec {
        pattern: b"\x1b[?u",
        response: b"\x1b[?0u",
        label: "CSI ?u (Kitty kbd) -> ESC[?0u",
    },
    QuerySpec {
        pattern: b"\x1b]10;?\x07",
        response: b"\x1b]10;rgb:e6e6/eded/f3f3\x07",
        label: "OSC 10;? (FG color BEL)",
    },
    QuerySpec {
        pattern: b"\x1b]10;?\x1b\\",
        response: b"\x1b]10;rgb:e6e6/eded/f3f3\x1b\\",
        label: "OSC 10;? (FG color ST)",
    },
    QuerySpec {
        pattern: b"\x1b]11;?\x07",
        response: b"\x1b]11;rgb:1111/1212/1616\x07",
        label: "OSC 11;? (BG color BEL)",
    },
    QuerySpec {
        pattern: b"\x1b]11;?\x1b\\",
        response: b"\x1b]11;rgb:1111/1212/1616\x1b\\",
        label: "OSC 11;? (BG color ST)",
    },
];

impl TerminalQueryMonitor {
    pub fn new() -> Self {
        Self::default()
    }

    /// Scans `chunk` (seamlessly across chunk boundaries) for terminal capability/position
    /// queries, records diagnostics, and returns synthesized reply bytes when `respond` is true.
    ///
    /// When `respond` is true (unattached PTY), queries are also stripped from the returned
    /// display payload so a later UI attach will not see stale echoed queries if replayed.
    pub fn observe(&mut self, chunk: &[u8], respond: bool) -> Vec<Vec<u8>> {
        self.observe_detected(chunk, respond).0
    }

    /// Scans `chunk` like [`Self::observe`], additionally returning whether at least one
    /// terminal query sequence was detected.
    pub fn observe_detected(&mut self, chunk: &[u8], respond: bool) -> (Vec<Vec<u8>>, bool) {
        if chunk.is_empty() {
            return (Vec::new(), false);
        }
        let carry_len = self.carry.len();
        let mut combined = Vec::with_capacity(carry_len + chunk.len());
        combined.extend_from_slice(&self.carry);
        combined.extend_from_slice(chunk);

        let mut replies = Vec::new();
        let mut detected = false;
        let mut idx = 0usize;
        while idx < combined.len() {
            if combined[idx] != 0x1b {
                idx += 1;
                continue;
            }
            if let Some(spec) = QUERY_SPECS
                .iter()
                .find(|s| combined[idx..].starts_with(s.pattern))
            {
                let end = idx + spec.pattern.len();
                // Only record/answer if at least the final byte arrived in `chunk`
                // so a pattern fully inside `carry` cannot double-trigger.
                if end > carry_len {
                    self.record(spec.label);
                    detected = true;
                    if respond {
                        replies.push(spec.response.to_vec());
                    }
                }
                idx = end;
                continue;
            }
            idx += 1;
        }

        self.carry.clear();
        let tail_start = combined.len().saturating_sub(MAX_CARRY_BYTES);
        if let Some(last_esc) = combined[tail_start..]
            .iter()
            .rposition(|&b| b == 0x1b)
            .map(|rel| tail_start + rel)
        {
            // Keep only an incomplete trailing ESC sequence prefix for the next chunk.
            let suffix = &combined[last_esc..];
            if QUERY_SPECS
                .iter()
                .any(|s| s.pattern.starts_with(suffix) && s.pattern.len() > suffix.len())
            {
                self.carry.extend_from_slice(suffix);
            }
        }

        (replies, detected)
    }

    pub fn recent(&self) -> Vec<String> {
        self.recent.iter().cloned().collect()
    }

    fn record(&mut self, label: &str) {
        if self.recent.len() >= MAX_DIAGNOSTIC_ENTRIES {
            self.recent.pop_front();
        }
        self.recent.push_back(label.to_string());
    }
}

/// Strips interactive terminal query sequences from historical replay bytes so reconnecting
/// xterm.js instances do not synthesize duplicate answers into an active child process.
pub fn strip_queries_for_replay(bytes: &[u8]) -> Vec<u8> {
    if bytes.is_empty() || !bytes.contains(&0x1b) {
        return bytes.to_vec();
    }
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0usize;
    while i < bytes.len() {
        if bytes[i] == 0x1b {
            if let Some(spec) = QUERY_SPECS
                .iter()
                .find(|s| bytes[i..].starts_with(s.pattern))
            {
                i += spec.pattern.len();
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn answers_queries_split_across_chunks_without_duplicating() {
        let mut mon = TerminalQueryMonitor::new();
        assert!(mon.observe(b"hello \x1b[6", true).is_empty());
        let replies = mon.observe(b"nworld", true);
        assert_eq!(replies, vec![b"\x1b[1;1R".to_vec()]);
        assert_eq!(mon.recent(), vec!["CSI 6n (CPR) -> ESC[1;1R".to_string()]);
    }

    #[test]
    fn handles_da_kitty_and_osc_color_queries() {
        let mut mon = TerminalQueryMonitor::new();
        let stream = b"\x1b[c\x1b[>c\x1b[?u\x1b]10;?\x07\x1b]11;?\x1b\\";
        let replies = mon.observe(stream, true);
        assert_eq!(replies.len(), 5);
        assert_eq!(replies[0], b"\x1b[?61;1;6;22c");
        assert_eq!(replies[1], b"\x1b[>0;276;0c");
        assert_eq!(replies[2], b"\x1b[?0u");
        assert_eq!(replies[3], b"\x1b]10;rgb:e6e6/eded/f3f3\x07");
        assert_eq!(replies[4], b"\x1b]11;rgb:1111/1212/1616\x1b\\");
    }

    #[test]
    fn strip_queries_for_replay_removes_queries_preserving_text() {
        let raw = b"Ready\x1b[6n\x1b[c\x1b]10;?\x07Prompt>";
        let stripped = strip_queries_for_replay(raw);
        assert_eq!(stripped, b"ReadyPrompt>");
    }
}
