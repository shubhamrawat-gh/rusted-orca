/// Splits a command-line string into argv tokens, keeping text inside matching
/// single or double quotes as one argument while preserving closed empty quotes.
pub fn parse_shell_args(input: &str) -> Vec<String> {
    let mut args = Vec::new();
    let mut current = String::new();
    let mut in_double = false;
    let mut in_single = false;
    let mut word_started = false;

    for ch in input.chars() {
        if ch == '"' && !in_single {
            if in_double {
                word_started = true;
            }
            in_double = !in_double;
        } else if ch == '\'' && !in_double {
            if in_single {
                word_started = true;
            }
            in_single = !in_single;
        } else if ch == ' ' && !in_double && !in_single {
            if word_started {
                args.push(std::mem::take(&mut current));
                word_started = false;
            }
        } else {
            current.push(ch);
            word_started = true;
        }
    }

    if word_started {
        args.push(current);
    }

    args
}

#[cfg(test)]
mod tests {
    use serde::Deserialize;

    use super::*;

    #[derive(Deserialize)]
    struct RecordedCase {
        #[serde(rename = "fn")]
        func: String,
        args: (String,),
        ok: Vec<String>,
    }

    #[test]
    fn matches_all_recorded_shell_args_cases() {
        let raw = include_str!("../../../tests/fixtures/recorded/shell_args/cases.jsonl");
        let mut count = 0usize;
        for line in raw.lines().filter(|l| !l.trim().is_empty()) {
            let case: RecordedCase = serde_json::from_str(line).expect("parse recorded jsonl");
            assert_eq!(case.func, "parseShellArgs");
            let actual = parse_shell_args(&case.args.0);
            assert_eq!(actual, case.ok, "mismatch on input {:?}", case.args.0);
            count += 1;
        }
        assert_eq!(count, 222);
    }
}
