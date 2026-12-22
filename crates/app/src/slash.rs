//! Parse the text-only subset of OpenCode project commands.
//! Never evaluate shell substitutions, load linked files, or change providers.
pub fn parse(source: &str) -> Option<(String, String)> {
    let text = source.trim().replace("\r\n", "\n");
    let (description, body) = match text.strip_prefix("---\n") {
        Some(rest) => {
            let (header, body) = rest.split_once("\n---\n")?;
            let hint = header
                .lines()
                .find_map(|line| line.strip_prefix("description:"))
                .unwrap_or_default()
                .trim()
                .trim_matches(['"', '\'']);
            (hint.chars().take(100).collect(), body.trim())
        }
        None => (String::new(), text.as_str()),
    };
    if body.is_empty() || body.contains("!\x60") || body.contains('\0') {
        return None;
    }
    Some((description, body.to_owned()))
}

pub fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && name
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn markdown_templates_only() {
        let (hint, prompt) =
            parse("---\r\ndescription: 'Check tests'\r\n---\r\nCheck $ARGUMENTS").unwrap();
        assert_eq!(hint, "Check tests");
        assert_eq!(prompt, "Check $ARGUMENTS");
        assert!(parse("!\x60git diff\x60").is_none());
        assert!(parse("---\nbad header").is_none());
        assert!(valid_name("review-code"));
        assert!(!valid_name("../escape"));
    }
}
