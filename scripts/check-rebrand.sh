#!/usr/bin/env bash
set -euo pipefail

# Ensure the reference brand name never appears outside reference/ and THIRD_PARTY_NOTICES.md.
# Using a variable split so this script does not match itself if scanned directly, though we also exclude .git.
TERM_PART_A="or"
TERM_PART_B="ca"
PATTERN="${TERM_PART_A}${TERM_PART_B}"

if ! command -v rg >/dev/null 2>&1; then
  echo "error: ripgrep (rg) is required for check-rebrand.sh" >&2
  exit 2
fi

if rg -i "$PATTERN" --glob '!reference/**' --glob '!THIRD_PARTY_NOTICES.md' --glob '!target/**' --glob '!node_modules/**' --glob '!ui/node_modules/**' .; then
  echo "FAIL: found forbidden brand reference outside reference/ and THIRD_PARTY_NOTICES.md" >&2
  exit 1
fi

echo "OK: rebrand check passed (0 matches)."
