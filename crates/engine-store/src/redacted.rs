//! Redacted, zeroizing string wrappers so secrets are scrubbed on drop and never
//! leaked into `Debug`/`Display`/structured trace output.

use std::fmt;

use zeroize::{Zeroize, ZeroizeOnDrop};

/// Holds sensitive string material that zeroes itself on drop and always
/// renders `[REDACTED]` in `Debug` and `Display`.
#[derive(Clone, PartialEq, Eq, Default, Zeroize, ZeroizeOnDrop)]
pub struct RedactedString {
    inner: String,
}

impl RedactedString {
    pub fn new(value: impl Into<String>) -> Self {
        Self {
            inner: value.into(),
        }
    }

    pub fn expose(&self) -> &str {
        &self.inner
    }

    pub fn is_empty(&self) -> bool {
        self.inner.is_empty()
    }

    pub fn len(&self) -> usize {
        self.inner.len()
    }
}

impl From<String> for RedactedString {
    fn from(value: String) -> Self {
        Self::new(value)
    }
}

impl From<&str> for RedactedString {
    fn from(value: &str) -> Self {
        Self::new(value)
    }
}

impl fmt::Debug for RedactedString {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("[REDACTED]")
    }
}

impl fmt::Display for RedactedString {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("[REDACTED]")
    }
}

#[cfg(test)]
mod tests {
    use super::RedactedString;

    #[test]
    fn redacts_debug_and_display_while_allowing_explicit_expose() {
        let secret = RedactedString::from("sk-super-secret-value");
        assert_eq!(format!("{secret:?}"), "[REDACTED]");
        assert_eq!(format!("{secret}"), "[REDACTED]");
        assert_eq!(secret.expose(), "sk-super-secret-value");
        assert!(!secret.is_empty());
    }
}
