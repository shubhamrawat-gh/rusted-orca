//! Pure-Rust git worktree porcelain list parser and branch ref formatter,
//! verified against recorded reference fixtures.

/// One entry parsed from `git worktree list --porcelain` or `--porcelain -z`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedWorktreeEntry {
    pub path: String,
    pub head: String,
    pub branch: String,
    pub is_bare: bool,
    pub is_sparse: bool,
    pub locked: bool,
    pub lock_reason: Option<String>,
    pub prunable: bool,
    pub prunable_reason: Option<String>,
    pub is_main_worktree: bool,
}

/// Decodes Git's C-quoted path/reason literals, collecting consecutive octal escapes
/// as UTF-8 bytes so multi-byte characters are preserved intact.
pub fn decode_git_cquoted_path(value: &str) -> String {
    let chars: Vec<char> = value.chars().collect();
    if chars.len() < 2 || chars[0] != '"' || chars[chars.len() - 1] != '"' {
        return value.to_string();
    }

    let mut decoded = String::new();
    let mut index = 1usize;
    let end = chars.len() - 1;
    while index < end {
        let ch = chars[index];
        if ch != '\\' {
            decoded.push(ch);
            index += 1;
            continue;
        }

        index += 1;
        if index >= end {
            break;
        }
        let escaped = chars[index];
        match escaped {
            'a' => decoded.push('\u{0007}'),
            'b' => decoded.push('\u{0008}'),
            'f' => decoded.push('\u{000C}'),
            'n' => decoded.push('\n'),
            'r' => decoded.push('\r'),
            't' => decoded.push('\t'),
            'v' => decoded.push('\u{000B}'),
            '\\' | '"' => decoded.push(escaped),
            c if ('0'..='7').contains(&c) => {
                let mut bytes: Vec<u8> = Vec::new();
                let mut octal_start = index;
                while octal_start < end {
                    let mut octal = String::new();
                    octal.push(chars[octal_start]);
                    let mut octal_end = octal_start;
                    while octal_end + 1 < end
                        && octal.len() < 3
                        && ('0'..='7').contains(&chars[octal_end + 1])
                    {
                        octal_end += 1;
                        octal.push(chars[octal_end]);
                    }
                    if let Ok(byte) = u8::from_str_radix(&octal, 8) {
                        bytes.push(byte);
                    }
                    index = octal_end;
                    if index + 2 >= end
                        || chars[index + 1] != '\\'
                        || !('0'..='7').contains(&chars[index + 2])
                    {
                        break;
                    }
                    octal_start = index + 2;
                }
                decoded.push_str(&String::from_utf8_lossy(&bytes));
            }
            other => decoded.push(other),
        }
        index += 1;
    }

    decoded
}

fn split_line_blocks(output: &str) -> Vec<Vec<String>> {
    let trimmed = output.trim();
    let normalized = trimmed.replace("\r\n", "\n");
    normalized
        .split("\n\n")
        .map(|block| {
            block
                .trim()
                .split('\n')
                .map(|line| line.strip_suffix('\r').unwrap_or(line).to_string())
                .collect()
        })
        .collect()
}

fn split_nul_blocks(output: &str) -> Vec<Vec<String>> {
    if !output.contains('\0') {
        return split_line_blocks(output);
    }

    let mut blocks = Vec::new();
    let mut current_block: Vec<String> = Vec::new();

    for field in output.split('\0') {
        if !field.is_empty() {
            current_block.push(field.to_string());
            continue;
        }
        if !current_block.is_empty() {
            blocks.push(std::mem::take(&mut current_block));
        }
    }

    if !current_block.is_empty() {
        blocks.push(current_block);
    }

    blocks
}

/// Parses `git worktree list --porcelain` (or `-z`) output into structured entries.
pub fn parse_worktree_list(output: &str, nul_delimited: bool) -> Vec<ParsedWorktreeEntry> {
    let blocks = if nul_delimited {
        split_nul_blocks(output)
    } else {
        split_line_blocks(output)
    };

    let mut worktrees = Vec::new();
    for lines in blocks {
        if lines.is_empty() {
            continue;
        }

        let mut path = String::new();
        let mut head = String::new();
        let mut branch = String::new();
        let mut is_bare = false;
        let mut is_sparse = false;
        let mut locked = false;
        let mut lock_reason = String::new();
        let mut prunable = false;
        let mut prunable_reason = String::new();

        for line in lines {
            if let Some(rest) = line.strip_prefix("worktree ") {
                path = rest.to_string();
            } else if let Some(rest) = line.strip_prefix("HEAD ") {
                head = rest.to_string();
            } else if let Some(rest) = line.strip_prefix("branch ") {
                branch = rest.to_string();
            } else if line == "bare" {
                is_bare = true;
            } else if line == "sparse" {
                is_sparse = true;
            } else if line == "locked" || line.starts_with("locked ") {
                locked = true;
                let raw_reason = line["locked".len()..].trim();
                lock_reason = if nul_delimited {
                    raw_reason.to_string()
                } else {
                    decode_git_cquoted_path(raw_reason)
                };
            } else if line == "prunable" || line.starts_with("prunable ") {
                prunable = true;
                let raw_reason = line["prunable".len()..].trim();
                prunable_reason = if nul_delimited {
                    raw_reason.to_string()
                } else {
                    decode_git_cquoted_path(raw_reason)
                };
            }
        }

        if !path.is_empty() {
            let is_main = worktrees.is_empty();
            worktrees.push(ParsedWorktreeEntry {
                path,
                head,
                branch,
                is_bare,
                is_sparse,
                locked,
                lock_reason: (!lock_reason.is_empty()).then_some(lock_reason),
                prunable,
                prunable_reason: (!prunable_reason.is_empty()).then_some(prunable_reason),
                is_main_worktree: is_main,
            });
        }
    }

    worktrees
}

/// Strips `refs/heads/` or `refs/remotes/` for clean display labels.
pub fn branch_ref_label(ref_name: &str) -> &str {
    ref_name
        .strip_prefix("refs/heads/")
        .or_else(|| ref_name.strip_prefix("refs/remotes/"))
        .unwrap_or(ref_name)
}

#[cfg(test)]
mod tests {
    use serde::Deserialize;
    use serde_json::Value;

    use super::*;

    #[derive(Deserialize)]
    struct ExpectedWorktree {
        path: String,
        head: String,
        branch: String,
        #[serde(rename = "isBare")]
        is_bare: bool,
        #[serde(rename = "isSparse")]
        is_sparse: Option<bool>,
        locked: Option<bool>,
        #[serde(rename = "lockReason")]
        lock_reason: Option<String>,
        prunable: Option<bool>,
        #[serde(rename = "prunableReason")]
        prunable_reason: Option<String>,
        #[serde(rename = "isMainWorktree")]
        is_main_worktree: bool,
    }

    #[derive(Deserialize)]
    struct WorktreeFixtureCase {
        #[serde(rename = "fn")]
        func: String,
        args: Vec<Value>,
        ok: Option<Vec<ExpectedWorktree>>,
        error: Option<String>,
    }

    #[test]
    fn matches_all_recorded_worktree_parser_cases() {
        let raw = include_str!("../../../tests/fixtures/recorded/worktree_parser/cases.jsonl");
        let mut checked = 0usize;
        for line in raw.lines().filter(|l| !l.trim().is_empty()) {
            let case: WorktreeFixtureCase = serde_json::from_str(line).expect("parse fixture");
            assert_eq!(case.func, "parseWorktreeList");
            checked += 1;
            let arg0 = case.args[0].as_str().expect("string output");
            let arg1 = case.args.get(1);
            if case.error.is_some() {
                assert!(arg1.is_some_and(Value::is_null));
                continue;
            }
            let nul_delimited = arg1
                .and_then(|v| v.as_object())
                .and_then(|m| m.get("nulDelimited"))
                .is_some_and(|v| {
                    !matches!(v, Value::Null | Value::Bool(false))
                        && v.as_f64() != Some(0.0)
                        && v.as_str() != Some("")
                });
            let actual = parse_worktree_list(arg0, nul_delimited);
            let expected = case.ok.expect("ok cases exist");
            assert_eq!(actual.len(), expected.len());
            for (a, e) in actual.iter().zip(expected.iter()) {
                assert_eq!(a.path, e.path);
                assert_eq!(a.head, e.head);
                assert_eq!(a.branch, e.branch);
                assert_eq!(a.is_bare, e.is_bare);
                assert_eq!(a.is_sparse, e.is_sparse.unwrap_or(false));
                assert_eq!(a.locked, e.locked.unwrap_or(false));
                assert_eq!(a.lock_reason, e.lock_reason);
                assert_eq!(a.prunable, e.prunable.unwrap_or(false));
                assert_eq!(a.prunable_reason, e.prunable_reason);
                assert_eq!(a.is_main_worktree, e.is_main_worktree);
            }
        }
        assert_eq!(checked, 231);
    }

    #[derive(Deserialize)]
    struct BranchFixtureCase {
        #[serde(rename = "fn")]
        func: String,
        args: Vec<Value>,
        ok: Value,
    }

    #[test]
    fn matches_all_recorded_branch_label_cases() {
        let raw = include_str!("../../../tests/fixtures/recorded/branch_label/cases.jsonl");
        let mut branch_count = 0usize;
        for line in raw.lines().filter(|l| !l.trim().is_empty()) {
            let case: BranchFixtureCase = serde_json::from_str(line).expect("parse fixture");
            if case.func == "branchRefLabel" {
                let input = case.args[0].as_str().expect("string arg");
                let expected = case.ok.as_str().expect("string output");
                assert_eq!(branch_ref_label(input), expected);
                branch_count += 1;
            }
        }
        assert_eq!(branch_count, 226);
    }
}
