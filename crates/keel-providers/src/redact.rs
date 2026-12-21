// Keep a bounded suffix only when it may be the start of the configured key.
pub struct Redactor<'a> {
    key: Option<&'a str>,
    pending: String,
}

impl<'a> Redactor<'a> {
    pub fn new(key: Option<&'a str>) -> Self {
        Self {
            key: key.filter(|k| !k.is_empty()),
            pending: String::new(),
        }
    }

    pub fn finish(&mut self) -> String {
        std::mem::take(&mut self.pending)
    }

    pub fn apply(&mut self, text: String) -> String {
        let Some(key) = self.key else { return text };
        let mut text = if self.pending.is_empty() {
            text
        } else {
            self.pending.push_str(&text);
            std::mem::take(&mut self.pending)
        };
        let start = text.rfind(key).map_or(0, |start| start + key.len());
        let remaining = &text.as_bytes()[start..];
        let partial = (1..=remaining.len().min(key.len() - 1))
            .rev()
            .find(|&count| remaining.ends_with(&key.as_bytes()[..count]));
        if let Some(count) = partial {
            self.pending = text.split_off(text.len() - count);
        }
        if start == 0 {
            text
        } else {
            text.replace(key, "[REDACTED]")
        }
    }
}
