#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used))]

pub mod head_tail;
pub mod queries;
pub mod session;
pub mod shells;
pub mod tty_input;

use std::collections::VecDeque;

use thiserror::Error;

pub use queries::{strip_queries_for_replay, TerminalQueryMonitor};
pub use session::{
    resolve_program_path, AttachedStream, OutputTap, PtyEvent, PtyManager, SpawnSessionConfig,
};
pub use shells::{detect_shells, resolve_shell};

#[derive(Debug, Error)]
pub enum PtyError {
    #[error("pty error: {0}")]
    Pty(String),
    #[error("session not found: {0}")]
    NotFound(String),
    #[error("io error: {0}")]
    Io(#[from] std::io::Error),
}

/// Fixed-capacity byte ring buffer capping per-session terminal history memory.
#[derive(Debug)]
pub struct ByteRingBuffer {
    buf: VecDeque<u8>,
    capacity: usize,
    total_written: u64,
}

impl ByteRingBuffer {
    pub fn new(capacity: usize) -> Self {
        let cap = capacity.max(1024);
        Self {
            buf: VecDeque::with_capacity(cap.min(64 * 1024)),
            capacity: cap,
            total_written: 0,
        }
    }

    pub fn capacity(&self) -> usize {
        self.capacity
    }

    pub fn len(&self) -> usize {
        self.buf.len()
    }

    pub fn is_empty(&self) -> bool {
        self.buf.is_empty()
    }

    pub fn total_written(&self) -> u64 {
        self.total_written
    }

    pub fn push(&mut self, bytes: &[u8]) {
        self.total_written = self.total_written.saturating_add(bytes.len() as u64);
        if bytes.len() >= self.capacity {
            self.buf.clear();
            let start = bytes.len() - self.capacity;
            self.buf.extend(&bytes[start..]);
            return;
        }
        let overflow = (self.buf.len() + bytes.len()).saturating_sub(self.capacity);
        if overflow > 0 {
            self.buf.drain(..overflow);
        }
        self.buf.extend(bytes);
    }

    pub fn snapshot_tail(&self, max_bytes: usize) -> Vec<u8> {
        let take = self.buf.len().min(max_bytes);
        let skip = self.buf.len() - take;
        self.buf.iter().skip(skip).copied().collect()
    }

    pub fn snapshot_tail_utf8(&self, max_bytes: usize) -> Vec<u8> {
        let mut out = self.snapshot_tail(max_bytes);
        if self.buf.len() > out.len() {
            let drop = out
                .iter()
                .take(3)
                .take_while(|&&b| (b & 0b1100_0000) == 0b1000_0000)
                .count();
            if drop > 0 {
                out.drain(..drop);
            }
        }
        out
    }

    pub fn snapshot_all(&self) -> Vec<u8> {
        self.buf.iter().copied().collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    proptest! {
        #[test]
        fn ring_never_exceeds_capacity(chunks in prop::collection::vec(prop::collection::vec(any::<u8>(), 0..512), 0..40)) {
            let mut ring = ByteRingBuffer::new(1024);
            let mut total = 0u64;
            for chunk in &chunks {
                total += chunk.len() as u64;
                ring.push(chunk);
                prop_assert!(ring.len() <= ring.capacity());
            }
            prop_assert_eq!(ring.total_written(), total);
            if let Some(last) = chunks.iter().flat_map(|c| c.iter().copied()).collect::<Vec<u8>>().last().copied() {
                let tail = ring.snapshot_tail(1);
                prop_assert_eq!(tail, vec![last]);
            }
        }
    }
}
