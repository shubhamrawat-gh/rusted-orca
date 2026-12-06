//! Windows ConPTY input normalizer adapted from `codex-rs/utils/pty/src/win/mod.rs`.
//! Converts bare LF (`\n`) to CR (`\r`) expected by interactive ConPTY shells while
//! collapsing CRLF (`\r\n`) — even when split across consecutive writes — so shells do
//! not register duplicate Enter keystrokes.

use std::borrow::Cow;

#[derive(Debug, Default)]
pub struct WindowsTtyInputNormalizer {
    prev_ended_with_cr: bool,
}

impl WindowsTtyInputNormalizer {
    /// Normalizes a write slice for ConPTY input with zero heap allocations on fast paths
    /// that contain no `\n` and no trailing `\r` from the preceding write.
    pub fn normalize<'a>(&mut self, bytes: &'a [u8]) -> Cow<'a, [u8]> {
        if bytes.is_empty() {
            return Cow::Borrowed(bytes);
        }
        if !self.prev_ended_with_cr && !bytes.contains(&b'\n') {
            self.prev_ended_with_cr = bytes.last() == Some(&b'\r');
            return Cow::Borrowed(bytes);
        }

        let mut out = Vec::with_capacity(bytes.len());
        let mut prev_cr = self.prev_ended_with_cr;
        for &b in bytes {
            match b {
                b'\r' => {
                    out.push(b'\r');
                    prev_cr = true;
                }
                b'\n' => {
                    if prev_cr {
                        // Collapse CRLF into a single CR already emitted.
                        prev_cr = false;
                    } else {
                        out.push(b'\r');
                    }
                }
                other => {
                    out.push(other);
                    prev_cr = false;
                }
            }
        }
        self.prev_ended_with_cr = prev_cr;
        Cow::Owned(out)
    }
}

#[cfg(test)]
mod tests {
    use super::WindowsTtyInputNormalizer;

    #[test]
    fn normalizes_bare_lf_and_collapses_split_crlf() {
        let mut norm = WindowsTtyInputNormalizer::default();
        assert_eq!(norm.normalize(b"echo hi\n").as_ref(), b"echo hi\r");
        assert_eq!(norm.normalize(b"cmd\r\nnext\n").as_ref(), b"cmd\rnext\r");
        assert_eq!(norm.normalize(b"part1\r").as_ref(), b"part1\r");
        assert_eq!(norm.normalize(b"\npart2").as_ref(), b"part2");
    }

    #[test]
    fn borrows_fast_path_keystrokes_without_allocation() {
        let mut norm = WindowsTtyInputNormalizer::default();
        let out = norm.normalize(b"abc");
        assert!(matches!(out, std::borrow::Cow::Borrowed(_)));
    }
}
