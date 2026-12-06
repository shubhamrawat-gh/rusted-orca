//! Bounded head+tail byte/output capture adapted from `codex-rs/utils/head-tail-buffer`.
//! Preserves both initial startup banners/errors (head) and recent output (tail) when
//! output exceeds `max_bytes`.

use std::collections::VecDeque;

/// Fixed-budget buffer that retains up to 50% head bytes and 50% tail bytes.
#[derive(Debug)]
pub struct HeadTailBuffer {
    max_bytes: usize,
    head_budget: usize,
    tail_budget: usize,
    head: Vec<Vec<u8>>,
    head_bytes: usize,
    tail: VecDeque<Vec<u8>>,
    tail_bytes: usize,
    omitted_bytes: usize,
}

impl HeadTailBuffer {
    pub fn new(max_bytes: usize) -> Self {
        let head_budget = max_bytes / 2;
        let tail_budget = max_bytes.saturating_sub(head_budget);
        Self {
            max_bytes,
            head_budget,
            tail_budget,
            head: Vec::new(),
            head_bytes: 0,
            tail: VecDeque::new(),
            tail_bytes: 0,
            omitted_bytes: 0,
        }
    }

    pub fn omitted_bytes(&self) -> usize {
        self.omitted_bytes
    }

    pub fn push_chunk(&mut self, chunk: &[u8]) {
        if chunk.is_empty() || self.max_bytes == 0 {
            self.omitted_bytes = self.omitted_bytes.saturating_add(chunk.len());
            return;
        }

        let mut remaining = chunk;
        if self.head_bytes < self.head_budget {
            let take = remaining.len().min(self.head_budget - self.head_bytes);
            if take > 0 {
                self.head.push(remaining[..take].to_vec());
                self.head_bytes += take;
                remaining = &remaining[take..];
            }
        }
        if remaining.is_empty() {
            return;
        }

        if self.tail_budget == 0 {
            self.omitted_bytes = self.omitted_bytes.saturating_add(remaining.len());
            return;
        }

        if remaining.len() >= self.tail_budget {
            let discard = remaining.len() - self.tail_budget;
            self.omitted_bytes = self
                .omitted_bytes
                .saturating_add(self.tail_bytes)
                .saturating_add(discard);
            self.tail.clear();
            let kept = remaining[discard..].to_vec();
            self.tail_bytes = kept.len();
            self.tail.push_back(kept);
            return;
        }

        self.tail.push_back(remaining.to_vec());
        self.tail_bytes += remaining.len();
        self.trim_tail_to_budget();
    }

    pub fn to_bytes(&self) -> Vec<u8> {
        let mut out = Vec::with_capacity(self.head_bytes + self.tail_bytes + 64);
        for chunk in &self.head {
            out.extend_from_slice(chunk);
        }
        if self.omitted_bytes > 0 {
            let marker = format!("\n... {} bytes omitted ...\n", self.omitted_bytes);
            out.extend_from_slice(marker.as_bytes());
        }
        for chunk in &self.tail {
            out.extend_from_slice(chunk);
        }
        out
    }

    fn trim_tail_to_budget(&mut self) {
        while self.tail_bytes > self.tail_budget {
            let excess = self.tail_bytes - self.tail_budget;
            let Some(front) = self.tail.front_mut() else {
                self.tail_bytes = 0;
                break;
            };
            if excess >= front.len() {
                self.omitted_bytes = self.omitted_bytes.saturating_add(front.len());
                self.tail_bytes -= front.len();
                self.tail.pop_front();
            } else {
                front.drain(..excess);
                self.tail_bytes -= excess;
                self.omitted_bytes = self.omitted_bytes.saturating_add(excess);
            }
        }
    }
}

/// Formats `bytes` to fit within `max_bytes` while keeping both the start (head) and end (tail).
pub fn format_head_tail(bytes: &[u8], max_bytes: usize) -> (Vec<u8>, bool) {
    if bytes.len() <= max_bytes {
        return (bytes.to_vec(), false);
    }
    let mut buf = HeadTailBuffer::new(max_bytes);
    buf.push_chunk(bytes);
    (buf.to_bytes(), true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preserves_head_and_tail_with_omitted_marker() {
        let input = format!("HEADER_LINE\n{}\nFOOTER_LINE\n", "x".repeat(400));
        let (rendered, truncated) = format_head_tail(input.as_bytes(), 120);
        assert!(truncated);
        let text = String::from_utf8_lossy(&rendered);
        assert!(text.starts_with("HEADER_LINE"));
        assert!(text.contains("bytes omitted"));
        assert!(text.ends_with("FOOTER_LINE\n"));
    }

    #[test]
    fn returns_exact_bytes_when_within_budget() {
        let (rendered, truncated) = format_head_tail(b"short output", 1024);
        assert!(!truncated);
        assert_eq!(rendered, b"short output");
    }
}
