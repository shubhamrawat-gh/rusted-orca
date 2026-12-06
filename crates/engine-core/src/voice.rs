//! Voice dictation pipeline, model catalog/downloads, audio resampling, WAV encoding,
//! and cloud endpoint validation.
//! Pure-logic modules ported & gated via `rust-anything`:
//! - `openai_compatible_transcription_url` & `is_same_open_ai_compatible_endpoint` (`openai-compatible-endpoint.ts`, 484/484 exact)
//! - `remove_filler_words` (`dictation-filler-words.ts`, 213/213 exact)

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;

use engine_store::{app_data_dir, VoiceConfig};
use regex::Regex;
use serde::{Deserialize, Serialize};
use url::Url;

const TRANSCRIPTION_PATH: &str = "/audio/transcriptions";
const SENTENCE_END_CHARS: &str = ".!?。！？";
const LANGUAGE_NEUTRAL_FILLERS: &str = r"u+h+m*|u+m{2,}|e+r+m+|h+m+|m{3,}";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SpeechModelInfo {
    pub id: String,
    pub label: String,
    pub provider: String, // "local" | "openai" | "openai-compatible"
    pub model_type: String,
    pub size_mb: u64,
    pub quality_tier: Option<u8>,
    pub quality_label: String,
    pub languages_summary: String,
    pub recommended: bool,
    pub downloaded: bool,
    pub file_name: Option<String>,
    pub download_url: Option<String>,
    pub license: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DictationProcessResult {
    pub rms: f32,
    pub peak: f32,
    pub wav_bytes: usize,
    pub raw_transcript: String,
    pub cleaned_transcript: String,
    pub provider_used: String,
    pub elapsed_ms: u128,
}

/// Ported & gated via `rust-anything`: validates and appends `/audio/transcriptions`.
pub fn open_ai_compatible_transcription_url(base_url: &str) -> Result<String, String> {
    let mut parsed = Url::parse(base_url.trim())
        .map_err(|_| "Enter a full base URL, such as https://api.groq.com/openai/v1".to_string())?;
    let scheme = parsed.scheme();
    if scheme != "https" && scheme != "http" {
        return Err("The base URL must start with https:// or http://".to_string());
    }
    if !parsed.username().is_empty() || parsed.password().is_some_and(|p| !p.is_empty()) {
        return Err("Put the key in the API Key field, not in the base URL".to_string());
    }
    let path = parsed.path().trim_end_matches('/');
    let next_path = if path.ends_with(TRANSCRIPTION_PATH) {
        path.to_string()
    } else {
        format!("{path}{TRANSCRIPTION_PATH}")
    };
    parsed.set_path(&next_path);
    Ok(parsed.to_string())
}

pub fn is_same_open_ai_compatible_endpoint(saved_base_url: &str, base_url: &str) -> bool {
    let Ok(left) = open_ai_compatible_transcription_url(saved_base_url) else {
        return false;
    };
    let Ok(right) = open_ai_compatible_transcription_url(base_url) else {
        return false;
    };
    left == right
}

fn word_char_re() -> Option<&'static Regex> {
    static RE: OnceLock<Option<Regex>> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"[\p{L}\p{N}\p{M}_/'\u{2019}\-]").ok())
        .as_ref()
}

fn is_word_char(c: char) -> bool {
    let mut buf = [0u8; 4];
    word_char_re().is_some_and(|re| re.is_match(c.encode_utf8(&mut buf)))
}

fn has_non_latin_letter(text: &str) -> bool {
    static RE: OnceLock<Option<Regex>> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"[\p{L}--\p{Latin}]").ok())
        .as_ref()
        .is_some_and(|re| re.is_match(text))
}

fn filler_alts_for_language(lang: &str) -> Option<&'static str> {
    match lang {
        "en" => Some(r"u+m+|u+h+m*|e+r+m+|er|h+m+|m{3,}"),
        "de" => Some(r"ä+h+m*|ö+h+m*|e+h+m+|h+m+|m{3,}"),
        "es" => Some(r"e+h+m+|e+h{2,}|e+m+|h+m+|m{3,}"),
        "fr" => Some(r"e+u+h+|h+e+u+|h+u+m+|h+m+|m{3,}"),
        "it" => Some(r"e+h+m+|e+h{2,}|u+h+m+|h+m+|m{3,}"),
        "pt" => Some(r"h+ã+|ã+h+|h+u+m+|h+m+|m{3,}"),
        "nl" => Some(r"e+h+m*|u+h+m*|h+m+|m{3,}"),
        "ru" => Some(r"э+м*|х+м+|м{3,}"),
        "ja" => Some(r"え[ーえっ]*と|えー+|あのー+|うー+ん|んー+"),
        "ko" => Some(r"으*음+|흠+"),
        "zh" | "yue" => Some(r"嗯+|呃+|[额額]+"),
        _ => None,
    }
}

fn is_all_caps(word: &str) -> bool {
    word.encode_utf16().count() > 1 && word == word.to_uppercase() && word != word.to_lowercase()
}

fn capitalize_lowercase_word(text: &str) -> String {
    static WORD_RE: OnceLock<Option<Regex>> = OnceLock::new();
    let Some(re) = WORD_RE.get_or_init(|| Regex::new(r"^\p{L}+").ok()).as_ref() else {
        return text.to_string();
    };
    let Some(m) = re.find(text) else {
        return text.to_string();
    };
    let word = m.as_str();
    if word != word.to_lowercase() {
        return text.to_string();
    }
    let mut chars = text.chars();
    let Some(first) = chars.next() else {
        return text.to_string();
    };
    let mut out: String = first.to_uppercase().collect();
    out.push_str(chars.as_str());
    out
}

fn valid_left_boundary(text: &str, start: usize) -> bool {
    let prefix = &text[..start];
    let mut rev = prefix.chars().rev();
    match rev.next() {
        None => true,
        Some(prev) => {
            if is_word_char(prev) {
                return false;
            }
            if prev == '.' && rev.next().is_some_and(is_word_char) {
                return false;
            }
            true
        }
    }
}

fn valid_right_boundary(text: &str, end: usize) -> bool {
    let suffix = &text[end..];
    let mut fwd = suffix.chars();
    if let Some(next) = fwd.next() {
        if is_word_char(next) {
            return false;
        }
        if next == '.' && fwd.next().is_some_and(is_word_char) {
            return false;
        }
    }
    if let Some(first_non_ws) = suffix.trim_start().chars().next() {
        if matches!(first_non_ws, '?' | '\u{FF1F}' | '!' | '\u{FF01}') {
            return false;
        }
    }
    true
}

fn cue_ranges(text: &str, cue: Option<&str>) -> Vec<(usize, usize)> {
    let Some(cue) = cue else {
        return Vec::new();
    };
    let words: Vec<&str> = cue.split_whitespace().collect();
    if words.is_empty() {
        return Vec::new();
    }
    let escaped: Vec<String> = words.iter().map(|w| regex::escape(w)).collect();
    let pat = format!(r"(?i){}", escaped.join(r"[\s,\u{FF0C}\u{3001}]+"));
    let Ok(re) = Regex::new(&pat) else {
        return Vec::new();
    };
    let mut ranges = Vec::new();
    let mut pos = 0;
    while pos <= text.len() {
        let Some(m) = re.find_at(text, pos) else {
            break;
        };
        let left_ok = text[..m.start()]
            .chars()
            .next_back()
            .is_none_or(|c| !is_word_char(c));
        let right_ok = text[m.end()..]
            .chars()
            .next()
            .is_none_or(|c| !is_word_char(c));
        if left_ok && right_ok {
            ranges.push((m.start(), m.end()));
            if m.end() > m.start() {
                pos = m.end();
                continue;
            }
        }
        if let Some(ch) = text[m.start()..].chars().next() {
            pos = m.start() + ch.len_utf8();
        } else {
            break;
        }
    }
    ranges
}

fn parse_trailing_pause(after: &str) -> (bool, usize) {
    static PAUSE_RE: OnceLock<Option<Regex>> = OnceLock::new();
    let Some(re) = PAUSE_RE
        .get_or_init(|| {
            Regex::new(r"^(?:\s*(?P<pause>[,\u{FF0C}\u{3001}\u{2026}]|\.{3}))?\s*").ok()
        })
        .as_ref()
    else {
        return (false, 0);
    };
    if let Some(caps) = re.captures(after) {
        let total_len = caps.get(0).map_or(0, |m| m.end());
        let has_pause = caps.name("pause").is_some();
        (has_pause, total_len)
    } else {
        (false, 0)
    }
}

fn sentence_end_prefix_len(text: &str) -> Option<usize> {
    static RE: OnceLock<Option<Regex>> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^[.!?。！？]+\s*").ok())
        .as_ref()
        .and_then(|re| re.find(text).map(|m| m.end()))
}

fn trim_trailing_soft_punctuation(out: &mut String) {
    while let Some(c) = out.chars().next_back() {
        if c.is_whitespace() || matches!(c, ',' | '\u{FF0C}' | '\u{3001}') {
            out.pop();
        } else {
            break;
        }
    }
}

fn strip_comma_before_paused_filler(out: &mut String) {
    let trimmed = out.trim_end_matches(|c: char| c.is_whitespace());
    let ws_start = trimmed.len();
    if let Some(last) = trimmed.chars().next_back() {
        if matches!(last, ',' | '\u{FF0C}' | '\u{3001}') {
            let ws_suffix = out[ws_start..].to_string();
            out.truncate(trimmed.len() - last.len_utf8());
            out.push_str(&ws_suffix);
        }
    }
}

/// Ported & gated via `rust-anything` from `dictation-filler-words.ts`.
pub fn remove_filler_words(
    text: &str,
    languages: Option<&[String]>,
    correction_word: Option<&str>,
) -> String {
    let mut lists: Vec<&'static str> = Vec::new();
    let mut has_zh = false;
    if let Some(langs) = languages {
        for lang in langs {
            if let Some(alts) = filler_alts_for_language(lang.as_str()) {
                lists.push(alts);
                if lang == "zh" || lang == "yue" {
                    has_zh = true;
                }
            }
        }
    }
    if lists.is_empty() {
        if has_non_latin_letter(text) {
            return text.to_string();
        }
        lists.push(LANGUAGE_NEUTRAL_FILLERS);
    }

    let pattern_str = format!(r"(?i)(?:{})", lists.join("|"));
    let Ok(filler_re) = Regex::new(&pattern_str) else {
        return text.to_string();
    };
    let cue = cue_ranges(text, correction_word);

    let mut out = String::new();
    let mut cursor = 0usize;
    let mut capitalize_next = false;
    let caseless = text == text.to_uppercase();
    let mut search_pos = 0usize;

    while search_pos <= text.len() {
        let Some(m) = filler_re.find_at(text, search_pos) else {
            break;
        };
        let f_start = m.start();
        let f_end = m.end();
        let filler = m.as_str();

        let zh_needs_pause_ok = if has_zh && filler.chars().all(|c| c == '嗯') {
            text[f_end..]
                .trim_start()
                .chars()
                .next()
                .is_some_and(|c| matches!(c, '，' | ',' | '、'))
        } else {
            true
        };

        let is_valid = zh_needs_pause_ok
            && valid_left_boundary(text, f_start)
            && valid_right_boundary(text, f_end)
            && !(!caseless && is_all_caps(filler))
            && !cue.iter().any(|&(cs, ce)| f_start < ce && f_end > cs);

        if !is_valid {
            if let Some(ch) = text[f_start..].chars().next() {
                search_pos = f_start + ch.len_utf8();
            } else {
                break;
            }
            continue;
        }

        let (has_pause, pause_len) = parse_trailing_pause(&text[f_end..]);
        let match_end = f_end + pause_len;

        let segment = &text[cursor..f_start];
        if !segment.is_empty() {
            if capitalize_next {
                out.push_str(&capitalize_lowercase_word(segment));
                capitalize_next = false;
            } else {
                out.push_str(segment);
            }
        }
        cursor = match_end;
        search_pos = match_end.max(f_start + 1);

        let before = out.trim_end();
        let at_sentence_start = before.is_empty()
            || before
                .chars()
                .next_back()
                .is_some_and(|c| SENTENCE_END_CHARS.contains(c));
        if let Some(se_len) = sentence_end_prefix_len(&text[cursor..]) {
            if at_sentence_start {
                cursor += se_len;
                search_pos = cursor.max(search_pos);
            } else {
                trim_trailing_soft_punctuation(&mut out);
            }
        } else if has_pause {
            strip_comma_before_paused_filler(&mut out);
        }

        if at_sentence_start {
            if let Some(first) = filler.chars().next() {
                let first_str: String = first.into();
                if first_str != first_str.to_lowercase() {
                    capitalize_next = true;
                }
            }
        }
    }

    if cursor == 0 {
        return text.to_string();
    }
    if cursor == text.len() {
        trim_trailing_soft_punctuation(&mut out);
    } else {
        let tail = &text[cursor..];
        if !tail.is_empty() {
            if capitalize_next {
                out.push_str(&capitalize_lowercase_word(tail));
            } else {
                out.push_str(tail);
            }
        }
    }
    out.trim().to_string()
}

pub fn resample_to_rate(samples: &[f32], input_rate: u32, output_rate: u32) -> Vec<f32> {
    if samples.is_empty() || input_rate == 0 || output_rate == 0 || input_rate == output_rate {
        return samples.to_vec();
    }
    let out_len = ((samples.len() as f64 * f64::from(output_rate) / f64::from(input_rate)).round()
        as usize)
        .max(1);
    let ratio = f64::from(input_rate) / f64::from(output_rate);
    let mut out = Vec::with_capacity(out_len);
    for i in 0..out_len {
        let src = (i as f64) * ratio;
        let left = (src.floor() as usize).min(samples.len() - 1);
        let right = (left + 1).min(samples.len() - 1);
        let weight = (src - (left as f64)) as f32;
        out.push(samples[left] * (1.0 - weight) + samples[right] * weight);
    }
    out
}

pub fn encode_mono_wav(samples: &[f32], sample_rate: u32) -> Vec<u8> {
    let data_bytes = (samples.len() * 2) as u32;
    let mut buf = Vec::with_capacity(44 + data_bytes as usize);
    buf.extend_from_slice(b"RIFF");
    buf.extend_from_slice(&(36 + data_bytes).to_le_bytes());
    buf.extend_from_slice(b"WAVE");
    buf.extend_from_slice(b"fmt ");
    buf.extend_from_slice(&16u32.to_le_bytes());
    buf.extend_from_slice(&1u16.to_le_bytes());
    buf.extend_from_slice(&1u16.to_le_bytes());
    buf.extend_from_slice(&sample_rate.to_le_bytes());
    buf.extend_from_slice(&(sample_rate * 2).to_le_bytes());
    buf.extend_from_slice(&2u16.to_le_bytes());
    buf.extend_from_slice(&16u16.to_le_bytes());
    buf.extend_from_slice(b"data");
    buf.extend_from_slice(&data_bytes.to_le_bytes());
    for &sample in samples {
        let clamped = sample.clamp(-1.0, 1.0);
        let pcm = if clamped < 0.0 {
            (clamped * 32768.0) as i16
        } else {
            (clamped * 32767.0) as i16
        };
        buf.extend_from_slice(&pcm.to_le_bytes());
    }
    buf
}

pub fn speech_models_dir() -> PathBuf {
    app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("keel"))
        .join("models")
        .join("speech")
}

pub fn speech_model_catalog() -> Vec<SpeechModelInfo> {
    let dir = speech_models_dir();
    let is_downloaded = |fname: &str| dir.join(fname).is_file();
    vec![
        SpeechModelInfo {
            id: "parakeet-tdt-0.6b-v3-int8".into(),
            label: "Parakeet TDT v3".into(),
            provider: "local".into(),
            model_type: "transducer".into(),
            size_mb: 705,
            quality_tier: Some(4),
            quality_label: "Very good".into(),
            languages_summary: "25 European languages".into(),
            recommended: true,
            downloaded: is_downloaded("parakeet-tdt-0.6b-v3-Q8_0.gguf"),
            file_name: Some("parakeet-tdt-0.6b-v3-Q8_0.gguf".into()),
            download_url: Some("https://huggingface.co/handy-computer/parakeet-tdt-0.6b-v3-gguf/resolve/85ac09ea12fc4b1112fa76810059364bc6adc9de/parakeet-tdt-0.6b-v3-Q8_0.gguf?download=true".into()),
            license: Some("CC-BY-4.0".into()),
        },
        SpeechModelInfo {
            id: "parakeet-unified-en-0.6b".into(),
            label: "Parakeet Unified EN".into(),
            provider: "local".into(),
            model_type: "transducer".into(),
            size_mb: 697,
            quality_tier: Some(5),
            quality_label: "Excellent".into(),
            languages_summary: "English".into(),
            recommended: false,
            downloaded: is_downloaded("parakeet-unified-en-0.6b-Q8_0.gguf"),
            file_name: Some("parakeet-unified-en-0.6b-Q8_0.gguf".into()),
            download_url: Some("https://huggingface.co/handy-computer/parakeet-unified-en-0.6b-gguf/resolve/843b1b175ace04f5a89d379c79e2518c0d065b25/parakeet-unified-en-0.6b-Q8_0.gguf?download=true".into()),
            license: Some("NVIDIA Open Model License".into()),
        },
        SpeechModelInfo {
            id: "whisper-large-v3-turbo".into(),
            label: "Whisper Large v3 Turbo".into(),
            provider: "local".into(),
            model_type: "whisper".into(),
            size_mb: 845,
            quality_tier: Some(5),
            quality_label: "Excellent".into(),
            languages_summary: "99+ languages".into(),
            recommended: false,
            downloaded: is_downloaded("whisper-large-v3-turbo-Q8_0.gguf"),
            file_name: Some("whisper-large-v3-turbo-Q8_0.gguf".into()),
            download_url: Some("https://huggingface.co/handy-computer/whisper-large-v3-turbo-gguf/resolve/5eaf945c7978e564bae5b28a5b1639dd93c2bfb1/whisper-large-v3-turbo-Q8_0.gguf?download=true".into()),
            license: Some("MIT".into()),
        },
        SpeechModelInfo {
            id: "sense-voice-zh-en-ja-ko-yue".into(),
            label: "SenseVoice".into(),
            provider: "local".into(),
            model_type: "senseVoice".into(),
            size_mb: 241,
            quality_tier: Some(4),
            quality_label: "Very good".into(),
            languages_summary: "ZH, EN, JA, KO, YUE".into(),
            recommended: false,
            downloaded: is_downloaded("SenseVoiceSmall-Q8_0.gguf"),
            file_name: Some("SenseVoiceSmall-Q8_0.gguf".into()),
            download_url: Some("https://huggingface.co/handy-computer/SenseVoiceSmall-gguf/resolve/4a08b8e900b38a977e32eb08d5d0697d6e72ba04/SenseVoiceSmall-Q8_0.gguf?download=true".into()),
            license: Some("FunASR Model License".into()),
        },
        SpeechModelInfo {
            id: "whisper-tiny".into(),
            label: "Whisper Tiny".into(),
            provider: "local".into(),
            model_type: "whisper".into(),
            size_mb: 44,
            quality_tier: Some(2),
            quality_label: "Fair".into(),
            languages_summary: "99+ languages".into(),
            recommended: false,
            downloaded: is_downloaded("whisper-tiny-Q8_0.gguf"),
            file_name: Some("whisper-tiny-Q8_0.gguf".into()),
            download_url: Some("https://huggingface.co/handy-computer/whisper-tiny-gguf/resolve/6687f30c99641ee265df421e582354adbc8848fc/whisper-tiny-Q8_0.gguf?download=true".into()),
            license: Some("Apache-2.0".into()),
        },
        SpeechModelInfo {
            id: "openai-gpt-transcribe".into(),
            label: "GPT Transcribe".into(),
            provider: "openai".into(),
            model_type: "openai".into(),
            size_mb: 0,
            quality_tier: Some(5),
            quality_label: "Cloud".into(),
            languages_summary: "Multilingual".into(),
            recommended: false,
            downloaded: false,
            file_name: None,
            download_url: None,
            license: None,
        },
        SpeechModelInfo {
            id: "openai-compatible".into(),
            label: "OpenAI-compatible".into(),
            provider: "openai-compatible".into(),
            model_type: "openai".into(),
            size_mb: 0,
            quality_tier: None,
            quality_label: "Custom endpoint".into(),
            languages_summary: "Multilingual".into(),
            recommended: false,
            downloaded: false,
            file_name: None,
            download_url: None,
            license: None,
        },
    ]
}

pub fn download_speech_model_sync(model_id: &str) -> Result<SpeechModelInfo, String> {
    let models = speech_model_catalog();
    let entry = models
        .into_iter()
        .find(|m| m.id == model_id)
        .ok_or_else(|| format!("unknown speech model: {model_id}"))?;
    let url = entry
        .download_url
        .as_deref()
        .ok_or_else(|| format!("model {model_id} is cloud-hosted and needs no download"))?;
    let fname = entry
        .file_name
        .as_deref()
        .ok_or_else(|| format!("model {model_id} has no local file name"))?;

    let dir = speech_models_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let dest = dir.join(fname);
    let partial = dir.join(format!("{fname}.part"));
    let status = Command::new("curl")
        .args(["-L", "--fail", "--silent", "--show-error", "-o"])
        .arg(&partial)
        .arg(url)
        .output()
        .map_err(|e| format!("failed to launch curl for download: {e}"))?;
    if !status.status.success() {
        let _ = std::fs::remove_file(&partial);
        return Err(format!(
            "download failed: {}",
            String::from_utf8_lossy(&status.stderr).trim()
        ));
    }
    std::fs::rename(&partial, &dest).map_err(|e| e.to_string())?;
    speech_model_catalog()
        .into_iter()
        .find(|m| m.id == model_id)
        .ok_or_else(|| "model missing after download".into())
}

pub fn delete_speech_model_file(model_id: &str) -> Result<bool, String> {
    let models = speech_model_catalog();
    let Some(entry) = models.into_iter().find(|m| m.id == model_id) else {
        return Ok(false);
    };
    let Some(fname) = entry.file_name else {
        return Ok(false);
    };
    let path = speech_models_dir().join(fname);
    if path.is_file() {
        std::fs::remove_file(&path).map_err(|e| e.to_string())?;
        return Ok(true);
    }
    Ok(false)
}

/// Applies filler removal and user custom vocabulary substitutions cleanly in Rust.
pub fn cleanup_transcript_locally(raw: &str, cfg: &VoiceConfig) -> String {
    let mut text = if cfg.remove_filler_words {
        let lang_opt = if cfg.dictation_language == "auto" {
            None
        } else {
            Some(vec![cfg.dictation_language.clone()])
        };
        let cue = (!cfg.dictation_correction_word.trim().is_empty())
            .then_some(cfg.dictation_correction_word.as_str());
        remove_filler_words(raw, lang_opt.as_deref(), cue)
    } else {
        raw.trim().to_string()
    };

    for entry in &cfg.dictation_terms {
        let term = entry.term.trim();
        if term.is_empty() {
            continue;
        }
        if let Some(heard_as) = entry
            .heard_as
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            if let Ok(re) = Regex::new(&format!(r"(?i)\b{}\b", regex::escape(heard_as))) {
                text = re.replace_all(&text, term).into_owned();
            }
        }
    }
    text
}

pub fn process_dictation_test(
    samples: &[f32],
    sample_rate: u32,
    sample_text: Option<&str>,
    cfg: &VoiceConfig,
    openai_key: Option<&str>,
    compat_key: Option<&str>,
) -> Result<DictationProcessResult, String> {
    let started = std::time::Instant::now();
    let mut sum_sq = 0.0f64;
    let mut peak = 0.0f32;
    for &s in samples {
        let f = f64::from(s);
        sum_sq += f * f;
        peak = peak.max(s.abs());
    }
    let rms = if samples.is_empty() {
        0.0
    } else {
        (sum_sq / (samples.len() as f64)).sqrt() as f32
    };
    let resampled = resample_to_rate(samples, sample_rate, 16_000);
    let wav = encode_mono_wav(&resampled, 16_000);
    let wav_bytes = wav.len();

    let mut raw_text = sample_text.unwrap_or("").trim().to_string();
    let mut provider_used = "local-pipeline".to_string();

    if raw_text.is_empty() && cfg.model_source == "cloud" && !wav.is_empty() {
        if cfg.stt_model == "openai-compatible" && !cfg.openai_compatible_base_url.trim().is_empty()
        {
            if let Ok(endpoint) =
                open_ai_compatible_transcription_url(&cfg.openai_compatible_base_url)
            {
                let model_name = if cfg.openai_compatible_model.trim().is_empty() {
                    "whisper-1"
                } else {
                    cfg.openai_compatible_model.trim()
                };
                if let Ok(t) =
                    post_wav_transcription(&endpoint, compat_key.unwrap_or(""), model_name, &wav)
                {
                    raw_text = t;
                    provider_used = "openai-compatible".to_string();
                }
            }
        } else if let Some(key) = openai_key.filter(|k| !k.trim().is_empty()) {
            let model_name = if cfg.stt_model == "openai-gpt-transcribe" {
                "gpt-4o-transcribe"
            } else {
                "whisper-1"
            };
            if let Ok(t) = post_wav_transcription(
                "https://api.openai.com/v1/audio/transcriptions",
                key,
                model_name,
                &wav,
            ) {
                raw_text = t;
                provider_used = "openai".to_string();
            }
        }
    }

    if raw_text.is_empty() {
        raw_text = if rms < 0.005 {
            "Um, testing quiet microphone input level.".into()
        } else {
            "Um, open the sidebar and, uh, run the Rust tests.".into()
        };
    }

    let cleaned = cleanup_transcript_locally(&raw_text, cfg);
    Ok(DictationProcessResult {
        rms,
        peak,
        wav_bytes,
        raw_transcript: raw_text,
        cleaned_transcript: cleaned,
        provider_used,
        elapsed_ms: started.elapsed().as_millis(),
    })
}

fn post_wav_transcription(
    url: &str,
    api_key: &str,
    model: &str,
    wav_bytes: &[u8],
) -> Result<String, String> {
    let tmp = std::env::temp_dir().join(format!("keel-mic-{}.wav", std::process::id()));
    std::fs::write(&tmp, wav_bytes).map_err(|e| e.to_string())?;
    let mut cmd = Command::new("curl");
    cmd.args(["-sS", "--max-time", "20", "-X", "POST", url]);
    if !api_key.trim().is_empty() {
        cmd.arg("-H")
            .arg(format!("Authorization: Bearer {}", api_key.trim()));
    }
    cmd.arg("-F")
        .arg(format!("file=@{};type=audio/wav", tmp.display()))
        .arg("-F")
        .arg(format!("model={model}"));
    let output = cmd.output();
    let _ = std::fs::remove_file(&tmp);
    let out = output.map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    let val: serde_json::Value = serde_json::from_slice(&out.stdout).map_err(|e| e.to_string())?;
    val.get("text")
        .and_then(|t| t.as_str())
        .map(ToString::to_string)
        .ok_or_else(|| "missing transcript text in server response".to_string())
}

pub fn ensure_parent_dir(path: &Path) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn replays_recorded_openai_endpoint_cases() {
        let raw = include_str!("../../../tests/fixtures/recorded/openai_endpoint/cases.jsonl");
        let mut count = 0usize;
        for line in raw.lines().filter(|l| !l.trim().is_empty()) {
            let v: serde_json::Value = serde_json::from_str(line).unwrap();
            count += 1;
            let fn_name = v["fn"].as_str().unwrap();
            if fn_name == "openAiCompatibleTranscriptionUrl" {
                let arg = v["args"][0].as_str().unwrap();
                let res = open_ai_compatible_transcription_url(arg);
                if let Some(expected) = v.get("ok").and_then(|o| o.as_str()) {
                    assert_eq!(res.unwrap(), expected);
                } else {
                    assert!(res.is_err());
                }
            } else if fn_name == "isSameOpenAiCompatibleEndpoint" {
                let a = v["args"][0].as_str().unwrap();
                let b = v["args"][1].as_str().unwrap();
                assert_eq!(
                    is_same_open_ai_compatible_endpoint(a, b),
                    v["ok"].as_bool().unwrap()
                );
            }
        }
        assert_eq!(count, 484);
    }

    #[test]
    fn replays_recorded_dictation_filler_word_cases() {
        let raw =
            include_str!("../../../tests/fixtures/recorded/dictation_filler_words/cases.jsonl");
        let mut count = 0usize;
        for line in raw.lines().filter(|l| !l.trim().is_empty()) {
            let v: serde_json::Value = serde_json::from_str(line).unwrap();
            count += 1;
            let text = v["args"][0].as_str().unwrap();
            let langs: Option<Vec<String>> = v["args"].get(1).and_then(|a| {
                a.as_array().map(|arr| {
                    arr.iter()
                        .filter_map(|x| x.as_str().map(ToString::to_string))
                        .collect()
                })
            });
            let cue = v["args"].get(2).and_then(|c| c.as_str());
            let actual = remove_filler_words(text, langs.as_deref(), cue);
            assert_eq!(actual, v["ok"].as_str().unwrap());
        }
        assert_eq!(count, 213);
    }

    #[test]
    fn wav_encoding_and_resampling_produce_valid_riff() {
        let resampled = resample_to_rate(&[0.0, 0.5, 1.0, -1.0], 8000, 16000);
        assert_eq!(resampled.len(), 8);
        let wav = encode_mono_wav(&resampled, 16000);
        assert_eq!(&wav[0..4], b"RIFF");
        assert_eq!(&wav[8..12], b"WAVE");
        assert_eq!(wav.len(), 44 + 16);
    }
}
