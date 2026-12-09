# Stage 3 authentication policy

Reviewed on 2026-12-10. Recheck the published terms and installed CLI behavior at C5.

| Integration | Keel decision |
|---|---|
| Native provider requests | Store user-supplied API keys in the OS credential store or read documented environment variables. Show connection status without revealing keys. |
| Codex Chat | Use the locally installed app-server over stdio. Open a terminal running official `codex login` for sign-in and read account status through the documented protocol. |
| Claude Code | Launch the user's official CLI in a terminal. Use an Anthropic API key for native chat. Structured headless chat is disabled. |
| Gemini | Use a Gemini API key for native chat and delegate terminal sign-in to the official Gemini CLI. |
| GitHub Copilot and other direct OAuth | Use an API key or the official CLI. A direct grant requires explicit third-party permission and documented scopes and storage. |

OpenAI documents app-server authentication for local or open-source applications and restricts its use by hosted or commercial services. The consumer terms restrict credential sharing. Codex owns authentication in Keel's local integration. The installed binary exposes `codex login`, `codex login status` and `codex app-server generate-json-schema`. [App Server authentication](https://learn.chatgpt.com/docs/app-server#auth-endpoints) · [OpenAI Terms of Use](https://openai.com/policies/terms-of-use/)

Anthropic reserves Claude subscription OAuth for its native clients and prohibits third-party collection or intermediation of Claude credentials. Its conditions for running Claude Code inside a product require separate review before a structured mode could ship. [Claude Code Legal and Compliance](https://code.claude.com/docs/en/legal-and-compliance#authentication-and-credential-use) · [Claude plans in third-party apps](https://support.claude.com/en/articles/18467148-use-your-claude-platform-account-in-a-third-party-app)

Google documents distinct terms for the Gemini CLI authentication methods. Keel delegates all Gemini CLI authentication to the vendor process. [Gemini CLI terms and privacy notices](https://geminicli.com/docs/resources/tos-privacy/)

Older Keel builds copied vendor profile files. Keel now launches the CLI with its default profile or an explicitly selected fresh profile in which the CLI handles its own sign-in. Legacy profile directories are available for explicit removal through account settings. Keel does not inspect, duplicate or refresh vendor credentials.

The existing voice settings use the Stage 2 credential store, which falls back to plaintext if OS protection is unavailable. C1 owns the migration of those API keys to the Stage 3 keychain implementation.
