use crate::Error;

// Bound a single event independently of the size or layout of HTTP chunks.
const MAX_EVENT_BYTES: usize = 256 * 1024;

#[derive(Default)]
pub(crate) struct Decoder {
    line: Vec<u8>,
    data: Vec<u8>,
    after_cr: bool,
    seen_data: bool,
}

impl Decoder {
    // The callback returns true when the provider sends its terminal marker.
    pub(crate) fn push(
        &mut self,
        mut bytes: &[u8],
        mut event: impl FnMut(&[u8]) -> Result<bool, Error>,
    ) -> Result<bool, Error> {
        while let Some((&first, rest)) = bytes.split_first() {
            if std::mem::take(&mut self.after_cr) && first == b'\n' {
                bytes = rest;
                continue;
            }
            let end = bytes.iter().position(|byte| matches!(byte, b'\r' | b'\n'));
            let (text, remaining) = bytes.split_at(end.unwrap_or(bytes.len()));
            if self.line.len() + text.len() > MAX_EVENT_BYTES {
                return Err(Error::EventTooLarge);
            }
            self.line.extend_from_slice(text);
            let Some((&delimiter, rest)) = remaining.split_first() else {
                break;
            };
            self.after_cr = delimiter == b'\r';
            bytes = rest;
            if self.line.is_empty() {
                if self.seen_data && event(&self.data)? {
                    return Ok(true);
                }
                self.data.clear();
                self.seen_data = false;
            } else if let Some(value) = self.line.strip_prefix(b"data:") {
                let value = value.strip_prefix(b" ").unwrap_or(value);
                if self.data.len() + usize::from(self.seen_data) + value.len() > MAX_EVENT_BYTES {
                    return Err(Error::EventTooLarge);
                }
                if self.seen_data {
                    self.data.push(b'\n');
                }
                self.seen_data = true;
                self.data.extend_from_slice(value);
            }
            self.line.clear();
        }
        Ok(false)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn handles_mixed_line_endings_and_utf8_split_between_chunks() -> Result<(), Error> {
        let mut decoder = Decoder::default();
        let mut events = Vec::new();
        for byte in "event: message\r\ndata: é\rdata: z\n\n: ignore\ndata: [DONE]\r\r".as_bytes() {
            decoder.push(std::slice::from_ref(byte), |event| {
                events.push(event.to_vec());
                Ok(event == b"[DONE]")
            })?;
        }
        assert_eq!(events, ["é\nz".as_bytes(), b"[DONE]"].map(<[u8]>::to_vec));
        Ok(())
    }

    #[test]
    fn rejects_an_unbounded_event_without_an_end_marker() {
        let mut decoder = Decoder::default();
        let mut bytes = b"data: ".to_vec();
        bytes.resize(MAX_EVENT_BYTES + 1, b'x');
        assert!(matches!(
            decoder.push(&bytes, |_| Ok(false)),
            Err(Error::EventTooLarge)
        ));
    }
}
