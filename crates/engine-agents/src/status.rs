//! Real-time per-session agent status detection combining OSC title glyphs,
//! OSC 9/777 notifications, terminal bells, ANSI-stripped output heuristics, and
//! per-preset regex rules.

use engine_protocol::AgentStatus;
use regex::Regex;

use crate::osc_title::{extract_all_osc_titles, extract_osc_notifications};
use crate::{AgentError, AgentPreset};

const CLAUDE_IDLE_GLYPH: char = '\u{2733}';
const ANTIGRAVITY_WORKING_GLYPH: char = '\u{2726}';
const ANTIGRAVITY_SILENT_WORKING_GLYPH: char = '\u{23f2}';
const ANTIGRAVITY_IDLE_GLYPH: char = '\u{25c7}';
const ANTIGRAVITY_PERMISSION_GLYPH: char = '\u{270b}';
const TAIL_CAP_BYTES: usize = 2048;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StatusTransition {
    pub previous: AgentStatus,
    pub current: AgentStatus,
    pub title: String,
    pub notification_body: Option<String>,
}

impl StatusTransition {
    /// Returns true when a user-facing desktop notification should fire for this transition.
    pub fn should_notify(&self) -> bool {
        self.previous != self.current
            && matches!(self.current, AgentStatus::NeedsInput | AgentStatus::Done)
    }
}

/// Stateful per-terminal detector classifying agent activity from raw PTY output bytes.
#[derive(Debug)]
pub struct AgentStatusTracker {
    is_agent_session: bool,
    // Track editing state, never the contents of prompts or credentials.
    input_chars: usize,
    pasting: bool,
    submitted: bool,
    cancelled: bool,
    last_activity: Option<std::time::Instant>,
    status: AgentStatus,
    last_title: String,
    working_patterns: Vec<Regex>,
    needs_input_patterns: Vec<Regex>,
    done_patterns: Vec<Regex>,
    text_tail: String,
    raw_tail: String,
    scratch_visible: String,
}

impl AgentStatusTracker {
    pub fn from_preset(
        preset: Option<&AgentPreset>,
        initial_title: String,
    ) -> Result<Self, AgentError> {
        let compile = |pats: &[String]| -> Result<Vec<Regex>, AgentError> {
            pats.iter()
                .map(|p| Regex::new(p).map_err(AgentError::from))
                .collect()
        };
        let (is_agent_session, working, needs_input, done) = match preset {
            Some(p) => (
                p.id != "shell",
                compile(&p.working_patterns)?,
                compile(&p.needs_input_patterns)?,
                compile(&p.done_patterns)?,
            ),
            None => (false, Vec::new(), Vec::new(), Vec::new()),
        };

        Ok(Self {
            is_agent_session,
            input_chars: 0,
            pasting: false,
            submitted: false,
            cancelled: false,
            last_activity: None,
            status: AgentStatus::Idle,
            last_title: initial_title,
            working_patterns: working,
            needs_input_patterns: needs_input,
            done_patterns: done,
            text_tail: String::new(),
            raw_tail: String::new(),
            scratch_visible: String::new(),
        })
    }

    pub fn submit_prompt(&mut self) {
        self.submitted = true;
        self.cancelled = false;
        self.text_tail.clear();
        self.input_chars = 0;
    }

    pub fn observe_input(&mut self, bytes: &[u8]) {
        if self.status == AgentStatus::Exited {
            return;
        }
        let title = self.last_title.to_lowercase();
        if !self.is_agent_session
            && !["claude code", "codex", "opencode", "antigravity"]
                .iter()
                .any(|name| title.contains(name))
        {
            return;
        }
        // Ignore terminal replies, cursor keys, mouse events and focus reports.
        let mut rest = bytes;
        while let Some((&byte, tail)) = rest.split_first() {
            if rest.starts_with(b"\x1b[200~") || rest.starts_with(b"\x1b[201~") {
                self.pasting = rest[4] == b'0';
                rest = &rest[6..];
                continue;
            }
            if rest.starts_with(b"\x1b[") {
                let Some(end) = rest[2..].iter().position(|c| (0x40..=0x7e).contains(c)) else {
                    break;
                };
                let frame = &rest[..end + 3];
                if frame == b"\x1b[13u" && self.input_chars > 0 {
                    self.submit_prompt();
                }
                rest = &rest[end + 3..];
                continue;
            }
            match byte {
                0x1b if tail.is_empty() && self.submitted => self.cancelled = true,
                0x1b => break,
                3 => {
                    self.input_chars = 0;
                    self.cancelled = true;
                }
                21 => self.input_chars = 0,
                8 | 127 => self.input_chars = self.input_chars.saturating_sub(1),
                b'\r' | b'\n' if !self.pasting && self.input_chars > 0 => self.submit_prompt(),
                33..=126 | 0xc0..=0xff => self.input_chars = self.input_chars.saturating_add(1),
                _ => {}
            }
            rest = tail;
        }
    }

    // A silent terminal is not proof of completion. Stop the animation without a toast.
    pub fn expire_activity(&mut self) -> Option<StatusTransition> {
        let stale = self.status == AgentStatus::Working
            && self
                .last_activity
                .is_some_and(|time| time.elapsed().as_secs() >= 30);
        if !self.cancelled && !stale {
            return None;
        }
        if self.cancelled {
            self.submitted = false;
            self.cancelled = false;
        }
        self.last_activity = None;
        if !matches!(self.status, AgentStatus::Working | AgentStatus::NeedsInput) {
            return None;
        }
        let previous = self.status;
        self.status = AgentStatus::Idle;
        self.text_tail.clear();
        Some(StatusTransition {
            previous,
            current: AgentStatus::Idle,
            title: self.last_title.clone(),
            notification_body: None,
        })
    }

    pub fn current_status(&self) -> AgentStatus {
        self.status
    }

    pub fn last_title(&self) -> &str {
        &self.last_title
    }

    pub fn mark_exited(&mut self) -> Option<StatusTransition> {
        if self.status == AgentStatus::Exited {
            return None;
        }
        let previous = self.status;
        self.status = AgentStatus::Exited;
        Some(StatusTransition {
            previous,
            current: AgentStatus::Exited,
            title: self.last_title.clone(),
            notification_body: None,
        })
    }

    /// Feeds raw PTY output bytes into the detector and returns any state transition.
    pub fn ingest_bytes(&mut self, chunk: &[u8]) -> Option<StatusTransition> {
        if chunk.is_empty() || self.status == AgentStatus::Exited {
            return None;
        }

        let has_esc = chunk.contains(&0x1b);
        let has_bel = chunk.contains(&0x07);
        let needs_text_scan = self.is_agent_session
            || !self.working_patterns.is_empty()
            || !self.needs_input_patterns.is_empty()
            || !self.done_patterns.is_empty();

        // Plain non-agent shells with zero configured patterns only respond to OSC/BEL sequences.
        if !has_esc && self.raw_tail.is_empty() && !has_bel && !needs_text_scan {
            return None;
        }

        let text = String::from_utf8_lossy(chunk);
        let previous = self.status;
        let mut next_status: Option<AgentStatus> = None;
        let mut notification_body: Option<String> = None;

        if has_esc || !self.raw_tail.is_empty() {
            self.raw_tail.push_str(&text);
            if self.raw_tail.len() > 8192 {
                let cut = self.raw_tail.len() - 4096;
                let safe = ceil_char_boundary(&self.raw_tail, cut);
                self.raw_tail.drain(..safe);
            }

            // 1. Explicit OSC 9 / 777 / 7501 notification & status signals carry highest authority.
            for note in extract_osc_notifications(&self.raw_tail) {
                if note.kind == 7501 {
                    if note.body.contains("state=blocked")
                        || contains_permission_keyword(&note.body)
                    {
                        notification_body = Some(note.body.clone());
                        next_status = Some(AgentStatus::NeedsInput);
                    } else if note.body.contains("state=working")
                        || note.body.contains("state=running")
                    {
                        next_status = Some(AgentStatus::Working);
                    } else if note.body.contains("state=done") || note.body.contains("state=idle") {
                        next_status = Some(
                            if matches!(self.status, AgentStatus::Working | AgentStatus::NeedsInput)
                            {
                                AgentStatus::Done
                            } else {
                                AgentStatus::Idle
                            },
                        );
                    }
                    continue;
                }
                let combined = if note.title.is_empty() {
                    note.body.clone()
                } else {
                    format!("{}: {}", note.title, note.body)
                };
                notification_body = Some(combined.clone());
                if contains_permission_keyword(&combined) {
                    next_status = Some(AgentStatus::NeedsInput);
                } else if !combined.trim().is_empty() {
                    next_status = Some(AgentStatus::Done);
                }
            }

            // 2. OSC 0/1/2 title signals (spinners, Antigravity glyphs, Claude ready glyph, keywords).
            for title in extract_all_osc_titles(&self.raw_tail) {
                self.last_title = title.clone();
                if let Some(title_state) = classify_agent_title(&title, self.status) {
                    next_status = Some(title_state);
                }
            }

            // Prevent keeping stale complete OSC frames forever across invocations.
            if let Some(last_esc_close) = self
                .raw_tail
                .rfind('\u{0007}')
                .or_else(|| self.raw_tail.rfind("\u{1b}\\").map(|i| i + 1))
            {
                let drain_to = ceil_char_boundary(&self.raw_tail, last_esc_close + 1);
                self.raw_tail.drain(..drain_to);
            }
        }

        // Titles still update while idle. Startup banners, redraws and OSC "ready"
        // frames are not user turns and must never arm a completion notification.
        if self.cancelled {
            return self.expire_activity();
        }
        if !self.submitted {
            return None;
        }

        // 3. Strip ANSI CSI/OSC escapes to evaluate visible terminal lines against preset regexes.
        if needs_text_scan || has_bel {
            self.scratch_visible.clear();
            strip_ansi_visible_into(&text, &mut self.scratch_visible);
            let standalone_bell = has_bel && has_standalone_bell(&text);
            let has_visible = !self.scratch_visible.is_empty();
            if has_visible {
                if self.scratch_visible.chars().any(|c| !c.is_whitespace()) {
                    self.last_activity = Some(std::time::Instant::now());
                }
                self.text_tail.push_str(&self.scratch_visible);
                if self.text_tail.len() > TAIL_CAP_BYTES * 2 {
                    let cut = self.text_tail.len() - TAIL_CAP_BYTES;
                    let safe = ceil_char_boundary(&self.text_tail, cut);
                    self.text_tail.drain(..safe);
                }
            }

            if next_status.is_none() {
                let recent_window = tail_slice(&self.text_tail, 1024);
                let recent_lines: Vec<&str> = recent_window.lines().rev().take(6).collect();
                if (has_visible
                    && matches_any(&self.needs_input_patterns, &recent_lines, recent_window))
                    || (standalone_bell && self.status == AgentStatus::Working)
                {
                    next_status = Some(AgentStatus::NeedsInput);
                } else if has_visible
                    && (recent_window.contains("esc to interrupt")
                        || matches_any(&self.working_patterns, &recent_lines, recent_window))
                {
                    next_status = Some(AgentStatus::Working);
                } else if has_visible
                    && (matches_any(&self.done_patterns, &recent_lines, recent_window)
                        || recent_lines
                            .iter()
                            .any(|line| matches!(line.trim(), "❯" | "›" | "◇"))
                        || recent_window.contains("Worked for "))
                {
                    next_status = Some(AgentStatus::Done);
                }
            }
        }

        let resolved = next_status?;
        if resolved == AgentStatus::Working {
            self.last_activity = Some(std::time::Instant::now());
        }
        if resolved == AgentStatus::Done {
            if !matches!(previous, AgentStatus::Working | AgentStatus::NeedsInput) {
                return None;
            }
            self.submitted = false;
            self.last_activity = None;
        }
        if resolved == previous {
            self.text_tail.clear();
            return None;
        }
        self.status = resolved;
        // Drop pre-transition text so prior prompts/patterns cannot re-trigger on later redraws.
        self.text_tail.clear();
        Some(StatusTransition {
            previous,
            current: resolved,
            title: self.last_title.clone(),
            notification_body,
        })
    }
}

fn ceil_char_boundary(s: &str, mut idx: usize) -> usize {
    idx = idx.min(s.len());
    while idx < s.len() && !s.is_char_boundary(idx) {
        idx += 1;
    }
    idx
}

fn tail_slice(s: &str, max_bytes: usize) -> &str {
    if s.len() <= max_bytes {
        return s;
    }
    let start = ceil_char_boundary(s, s.len() - max_bytes);
    &s[start..]
}

fn matches_any(patterns: &[Regex], recent_lines: &[&str], whole_window: &str) -> bool {
    if patterns.is_empty() {
        return false;
    }
    patterns
        .iter()
        .any(|re| recent_lines.iter().any(|line| re.is_match(line)) || re.is_match(whole_window))
}

fn contains_permission_keyword(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    [
        "action required",
        "permission",
        "approve",
        "waiting",
        "confirm",
        "y/n",
    ]
    .iter()
    .any(|kw| lower.contains(kw))
}

fn contains_working_glyph(title: &str) -> bool {
    title.chars().any(|c| {
        ('\u{2800}'..='\u{28ff}').contains(&c)
            || ('\u{25d0}'..='\u{25d3}').contains(&c)
            || c == ANTIGRAVITY_WORKING_GLYPH
            || c == ANTIGRAVITY_SILENT_WORKING_GLYPH
    })
}

/// Classifies an OSC terminal title into an `AgentStatus` when unambiguous glyphs or keywords appear.
pub fn classify_agent_title(title: &str, current: AgentStatus) -> Option<AgentStatus> {
    if title.contains(ANTIGRAVITY_PERMISSION_GLYPH) || contains_permission_keyword(title) {
        return Some(AgentStatus::NeedsInput);
    }
    if contains_working_glyph(title) {
        return Some(AgentStatus::Working);
    }
    if title.contains(ANTIGRAVITY_IDLE_GLYPH) || title.contains(CLAUDE_IDLE_GLYPH) {
        return Some(
            if matches!(
                current,
                AgentStatus::Working | AgentStatus::NeedsInput | AgentStatus::Done
            ) {
                AgentStatus::Done
            } else {
                AgentStatus::Idle
            },
        );
    }
    let lower = title.to_ascii_lowercase();
    for word in lower.split(|c: char| !c.is_ascii_alphanumeric()) {
        match word {
            "working" | "thinking" | "running" | "executing" => return Some(AgentStatus::Working),
            "ready" | "idle" | "done" => {
                return Some(
                    if matches!(
                        current,
                        AgentStatus::Working | AgentStatus::NeedsInput | AgentStatus::Done
                    ) {
                        AgentStatus::Done
                    } else {
                        AgentStatus::Idle
                    },
                );
            }
            _ => {}
        }
    }
    None
}

fn has_standalone_bell(raw: &str) -> bool {
    if !raw.contains('\u{0007}') {
        return false;
    }
    let mut in_osc = false;
    let bytes = raw.as_bytes();
    let mut i = 0usize;
    while i < bytes.len() {
        if bytes[i] == 0x1b && bytes.get(i + 1) == Some(&b']') {
            in_osc = true;
            i += 2;
            continue;
        }
        if in_osc {
            if bytes[i] == 0x07 {
                in_osc = false;
            } else if bytes[i] == 0x1b && bytes.get(i + 1) == Some(&b'\\') {
                in_osc = false;
                i += 2;
                continue;
            }
            i += 1;
            continue;
        }
        if bytes[i] == 0x07 {
            return true;
        }
        i += 1;
    }
    false
}

/// Strips ANSI CSI and OSC sequences from PTY text into an existing buffer.
fn strip_ansi_visible_into(input: &str, out: &mut String) {
    if !input
        .bytes()
        .any(|b| b < 0x20 && b != b'\r' && b != b'\n' && b != b'\t')
        && !input.as_bytes().contains(&0x7f)
    {
        out.push_str(input);
        return;
    }
    let mut chars = input.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '\u{1b}' {
            match chars.peek().copied() {
                Some('[') => {
                    chars.next();
                    for c in chars.by_ref() {
                        if ('@'..='~').contains(&c) {
                            break;
                        }
                    }
                }
                Some(']') => {
                    chars.next();
                    while let Some(c) = chars.next() {
                        if c == '\u{0007}' {
                            break;
                        }
                        if c == '\u{1b}' && chars.peek() == Some(&'\\') {
                            chars.next();
                            break;
                        }
                    }
                }
                Some(_) => {
                    chars.next();
                }
                None => break,
            }
        } else if ch == '\r' || ch == '\n' || ch == '\t' || !ch.is_control() {
            out.push(ch);
        }
    }
}

/// Strips ANSI CSI and OSC sequences from PTY text so regexes see clean rendered lines.
pub fn strip_ansi_visible(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    strip_ansi_visible_into(input, &mut out);
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::builtin_presets;
    use proptest::prelude::*;

    #[test]
    fn tracks_title_spinners_permissions_osc9_and_done_transitions() {
        let claude = builtin_presets()
            .into_iter()
            .find(|p| p.id == "claude")
            .expect("claude preset");
        let mut tracker =
            AgentStatusTracker::from_preset(Some(&claude), "Claude Code".into()).expect("tracker");

        tracker.observe_input(b"fix it\r");
        // Braille spinner title -> Working
        let t1 = tracker
            .ingest_bytes(b"\x1b]0;\xe2\xa0\x8b Thinking on task\x07")
            .expect("working");
        assert_eq!(t1.current, AgentStatus::Working);

        // OSC 9 permission prompt -> NeedsInput
        let t2 = tracker
            .ingest_bytes(b"\x1b]9;Permission required for bash tool\x07")
            .expect("needs input");
        assert_eq!(t2.current, AgentStatus::NeedsInput);

        // Resume working via preset output regex, then return to Claude idle glyph -> Done
        let t3 = tracker
            .ingest_bytes(b"Editing src/main.rs\n")
            .expect("resumes working");
        assert_eq!(t3.current, AgentStatus::Working);

        let t4 = tracker
            .ingest_bytes(format!("\x1b]0;{CLAUDE_IDLE_GLYPH} Claude Code\x07").as_bytes())
            .expect("done");
        assert_eq!(t4.current, AgentStatus::Done);
    }

    #[test]
    fn ignores_osc_bel_terminator_as_standalone_bell() {
        let shell = builtin_presets()
            .into_iter()
            .find(|p| p.id == "shell")
            .expect("shell preset");
        let mut tracker = AgentStatusTracker::from_preset(Some(&shell), "Shell".into()).unwrap();
        assert!(!has_standalone_bell("\x1b]0;~/repo\x07"));
        assert!(has_standalone_bell("\x1b]0;~/repo\x07plain\x07"));
        assert!(tracker.ingest_bytes(b"\x1b]0;~/repo\x07").is_none());
    }

    #[test]
    fn duplicate_states_do_not_reemit_notifications_and_exit_does_not_notify() {
        let antigravity = builtin_presets()
            .into_iter()
            .find(|p| p.id == "antigravity")
            .expect("antigravity preset");
        let mut tracker =
            AgentStatusTracker::from_preset(Some(&antigravity), "Antigravity CLI".into())
                .expect("tracker");

        tracker.submit_prompt();
        let t1 = tracker
            .ingest_bytes("✦ Working\n".as_bytes())
            .expect("working");
        assert!(!t1.should_notify());

        let t2 = tracker
            .ingest_bytes(b"\x1b]0;\xe2\x9c\x8b Action required\x07")
            .expect("needs input");
        assert!(t2.should_notify());

        // Repeated identical signal does not re-transition or re-notify.
        assert!(tracker
            .ingest_bytes(b"\x1b]0;\xe2\x9c\x8b Still waiting\x07")
            .is_none());

        // Completing from NeedsInput transitions to Done and notifies once.
        let t3 = tracker
            .ingest_bytes(b"\x1b]0;\xe2\x97\x87 Antigravity CLI\x07")
            .expect("done");
        assert_eq!(t3.current, AgentStatus::Done);
        assert!(t3.should_notify());
        assert!(tracker
            .ingest_bytes(b"\x1b]0;\xe2\x97\x87 Antigravity CLI\x07")
            .is_none());

        // Process exit updates state to Exited without notification spam.
        let t_exit = tracker.mark_exited().expect("exited");
        assert_eq!(t_exit.current, AgentStatus::Exited);
        assert!(!t_exit.should_notify());
        assert!(tracker.mark_exited().is_none());
    }

    #[test]
    fn stale_needs_input_text_does_not_retrigger_after_done() {
        let claude = builtin_presets()
            .into_iter()
            .find(|p| p.id == "claude")
            .expect("claude preset");
        let mut tracker =
            AgentStatusTracker::from_preset(Some(&claude), "Claude Code".into()).expect("tracker");

        tracker.submit_prompt();
        assert_eq!(
            tracker
                .ingest_bytes(b"Thinking...\nAllow tool? [y/n]: ")
                .expect("needs input")
                .current,
            AgentStatus::NeedsInput
        );
        assert_eq!(
            tracker
                .ingest_bytes(b"\x1b]0;\xe2\x9c\xb3 Claude Code\x07")
                .expect("done")
                .current,
            AgentStatus::Done
        );
        // Trailing CSI/newline redraw must not re-match the old "Allow tool?" line.
        assert!(tracker.ingest_bytes(b"\x1b[?25h\r\n").is_none());
    }

    #[test]
    fn startup_and_redraws_are_silent_until_a_real_turn() {
        let preset = builtin_presets()
            .into_iter()
            .find(|p| p.id == "codex")
            .unwrap();
        let mut tracker = AgentStatusTracker::from_preset(Some(&preset), "Codex".into()).unwrap();
        tracker.observe_input(b"\x1b[10;52R\x1b[I\r");
        for frame in [
            "OpenAI Codex\nWorking directory",
            "\x1b]0;Working\x07",
            "\x1b]9;ready\x07",
            "›",
        ] {
            assert!(tracker.ingest_bytes(frame.as_bytes()).is_none());
        }
        tracker.observe_input(b"\x1b[200~hello\nthere\x1b[201~");
        assert!(tracker.ingest_bytes(b"Working").is_none());
        tracker.observe_input(b"\r");
        assert!(tracker.ingest_bytes(b"echoed prompt").is_none());
        assert_eq!(
            tracker
                .ingest_bytes(b"Working (esc to interrupt)")
                .unwrap()
                .current,
            AgentStatus::Working
        );
        assert!(tracker
            .ingest_bytes("\n›\n".as_bytes())
            .unwrap()
            .should_notify());
        assert!(tracker.ingest_bytes(b"\x1b]9;Done\x07Working").is_none());
        tracker.observe_input(b"second\r");
        assert_eq!(
            tracker.ingest_bytes(b"Working").unwrap().current,
            AgentStatus::Working
        );
        tracker.observe_input(b"\x03");
        assert!(!tracker
            .ingest_bytes(b"\x1b]9;Done\x07")
            .unwrap()
            .should_notify());
        assert_eq!(tracker.current_status(), AgentStatus::Idle);
    }

    proptest! {
        #[test]
        fn strip_ansi_and_osc_parsers_never_panic(raw in ".*") {
            let stripped = strip_ansi_visible(&raw);
            prop_assert!(stripped.len() <= raw.len());
            if let Some(title) = crate::osc_title::extract_last_osc_title(&raw) {
                prop_assert!(title.encode_utf16().count() <= crate::osc_title::MAX_OSC_TITLE_CHARS);
            }
            let _ = crate::osc_title::extract_osc_notifications(&raw);
            let _ = has_standalone_bell(&raw);
        }
    }
}
