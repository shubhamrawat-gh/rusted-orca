use std::io::{self, Write};

use clap::{Args, Subcommand};
use keel_auth::Secret;
use keel_chat_proto::{ChatEvent, Event, EventPosition, TurnOutcome, CHAT_PROTOCOL_VERSION};
use keel_providers::{ChatCompletions, Delta, Message, Role, Usage};
use keel_registry::Prices;
use serde::Serialize;
use uuid::Uuid;

use crate::provider_catalog::{self, Catalog};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
const MAX_PROMPT_BYTES: usize = 256 * 1024;

#[derive(Debug, Args)]
pub struct Models {
    /// List this provider's models
    provider: Option<String>,
    /// Download and cache an updated Models.dev catalog
    #[arg(long, conflicts_with = "check")]
    refresh: bool,
    /// Test a provider connection against its model-list endpoint
    #[arg(long, conflicts_with = "provider")]
    check: Option<String>,
    /// Override the API base for a connection check
    #[arg(long, requires = "check")]
    base_url: Option<String>,
}

impl Models {
    pub fn uses_network(&self) -> bool {
        self.refresh || self.check.is_some()
    }

    pub fn list(&self, json: bool) -> Result<()> {
        let catalog = Catalog::open()?;
        let mut out = io::stdout().lock();
        if let Some(provider) = &self.provider {
            let models = catalog.models(provider)?;
            if json {
                serde_json::to_writer(&mut out, &models)?;
                writeln!(out)?;
            } else {
                for model in models.values() {
                    writeln!(out, "{provider}/{}\t{}", model.id, model.name)?;
                }
            }
        } else {
            let providers = catalog.providers()?;
            if json {
                serde_json::to_writer(&mut out, &providers)?;
                writeln!(out)?;
            } else {
                for provider in providers {
                    writeln!(out, "{}\t{}", provider.id, provider.name)?;
                }
            }
        }
        Ok(())
    }

    pub async fn network(&self, json: bool) -> Result<()> {
        if let Some(provider) = &self.check {
            let connection = Catalog::open()?.connection(provider, self.base_url.as_deref())?;
            let key = connection.key()?;
            let adapter = ChatCompletions::new(
                connection.endpoint,
                key.as_deref().map(String::as_str),
                connection.include_usage,
            )?;
            adapter.check().await?;
            if json {
                println!(
                    "{}",
                    serde_json::json!({ "provider": provider, "connected": true })
                );
            } else {
                println!("{provider} accepted the model-list request.");
            }
            return Ok(());
        }
        provider_catalog::refresh().await?;
        self.list(json)
    }
}

#[derive(Debug, Args)]
pub struct Auth {
    #[command(subcommand)]
    action: AuthAction,
}

#[derive(Debug, Subcommand)]
enum AuthAction {
    /// Enter an API key privately and save it to the OS credential store
    Login {
        provider: String,
        #[arg(long)]
        base_url: Option<String>,
    },
    /// Show credential sources without displaying any keys
    List {
        provider: Option<String>,
        #[arg(long, requires = "provider")]
        base_url: Option<String>,
    },
    /// Delete a provider's stored API key
    Logout {
        provider: String,
        #[arg(long)]
        base_url: Option<String>,
    },
}

#[derive(Serialize)]
struct AuthStatus {
    provider: String,
    source: &'static str,
}

impl Auth {
    pub fn execute(self, json: bool) -> Result<()> {
        let catalog = Catalog::open()?;
        let statuses = match self.action {
            AuthAction::Login { provider, base_url } => {
                let account = catalog.connection(&provider, base_url.as_deref())?;
                let value = Secret::new(rpassword::prompt_password("Provider API key: ")?);
                let key = keel_auth::validate(value)?;
                keel_auth::save(&account.account, &key)?;
                vec![AuthStatus {
                    provider,
                    source: "os_keychain",
                }]
            }
            AuthAction::List { provider, base_url } => {
                if let Some(provider) = provider {
                    let account = catalog.connection(&provider, base_url.as_deref())?;
                    let source = auth_source(&account)?;
                    vec![AuthStatus { provider, source }]
                } else {
                    let mut statuses = Vec::new();
                    for (provider, account) in catalog.connections()? {
                        let source = auth_source(&account)?;
                        if source != "none" && source != "keychain_unavailable" {
                            statuses.push(AuthStatus { provider, source });
                        }
                    }
                    statuses
                }
            }
            AuthAction::Logout { provider, base_url } => {
                let account = catalog.connection(&provider, base_url.as_deref())?;
                keel_auth::delete(&account.account)?;
                let source = auth_source(&account)?;
                vec![AuthStatus { provider, source }]
            }
        };
        if json {
            println!("{}", serde_json::to_string(&statuses)?);
        } else if statuses.is_empty() {
            println!("No configured provider API keys found.");
        } else {
            for status in statuses {
                println!("{}\t{}", status.provider, status.source);
            }
        }
        Ok(())
    }
}

fn auth_source(account: &provider_catalog::Connection) -> Result<&'static str> {
    if account.environment_key()?.is_some() {
        return Ok("environment");
    }
    Ok(match keel_auth::load(&account.account) {
        Ok(Some(_)) => "os_keychain",
        Ok(None) => "none",
        Err(_) => "keychain_unavailable",
    })
}

#[derive(Debug, Args)]
pub struct Run {
    /// Prompt to send to the model
    prompt: String,
    /// Provider and model separated by a slash, e.g. openai/gpt-4.1-mini
    #[arg(long)]
    model: Option<String>,
    /// Cap the number of output tokens requested from the provider
    #[arg(long, value_parser = clap::value_parser!(u32).range(1..))]
    max_tokens: Option<u32>,
    /// Override this run's API base URL
    #[arg(long)]
    base_url: Option<String>,
}

impl Run {
    pub async fn execute(self, json: bool) -> Result<()> {
        if self.prompt.trim().is_empty() || self.prompt.len() > MAX_PROMPT_BYTES {
            return Err("The prompt must contain text and fit within 256 KiB.".into());
        }
        let selected = self
            .model
            .or_else(|| std::env::var("KEEL_MODEL").ok())
            .unwrap_or_else(|| "openai/gpt-4.1-mini".to_owned());
        let (provider, model) = selected
            .split_once('/')
            .ok_or("Use --model provider/model")?;
        if model.is_empty() || model.len() > 2_048 || model.chars().any(char::is_control) {
            return Err("Invalid model name".into());
        }
        let catalog = Catalog::open()?;
        let connection = catalog.connection(provider, self.base_url.as_deref())?;
        let key = connection.key()?;
        let secret = key.as_deref().map(String::as_str);
        let client = ChatCompletions::new(connection.endpoint, secret, connection.include_usage)?;
        let price = catalog
            .models(provider)
            .ok()
            .and_then(|mut models| models.remove(model))
            .and_then(|model| model.cost);
        let messages = [Message {
            role: Role::User,
            content: &self.prompt,
        }];
        let mut output = Output {
            json,
            stdout: io::BufWriter::new(io::stdout()),
            session_id: Uuid::new_v4(),
            turn_id: Uuid::new_v4(),
            item_id: Uuid::new_v4(),
            sequence: 0,
            text: Redactor::new(secret),
            reasoning: Redactor::new(secret),
        };
        let turn_id = output.turn_id;
        output.event(Event::TurnStarted { turn_id })?;
        if catalog.refresh_on_run() {
            tokio::spawn(provider_catalog::refresh_if_stale());
        }
        let result = tokio::select! {
            result = client.stream(model, &messages, self.max_tokens, |delta| output.delta(delta, price.as_ref())) => Some(result),
            interrupt = tokio::signal::ctrl_c() => match interrupt {
                Ok(()) => None,
                Err(error) => Some(Err(keel_providers::Error::Output(error))),
            }
        };
        let outcome = match &result {
            Some(Ok(())) => {
                output.finish_text()?;
                TurnOutcome::Completed
            }
            Some(Err(error)) => {
                output.event(Event::TurnError {
                    turn_id,
                    message: error.to_string(),
                })?;
                TurnOutcome::Failed
            }
            None => TurnOutcome::Cancelled,
        };
        output.event(Event::TurnEnded { turn_id, outcome })?;
        if !json {
            writeln!(output.stdout)?;
            output.stdout.flush()?;
        }
        match result {
            Some(Ok(())) => Ok(()),
            Some(Err(error)) => Err(error.into()),
            None => Err("Turn cancelled.".into()),
        }
    }
}

struct Output<'a> {
    json: bool,
    stdout: io::BufWriter<io::Stdout>,
    session_id: Uuid,
    turn_id: Uuid,
    item_id: Uuid,
    sequence: u64,
    text: Redactor<'a>,
    reasoning: Redactor<'a>,
}

impl Output<'_> {
    fn event(&mut self, event: Event) -> io::Result<()> {
        if self.json {
            self.sequence += 1;
            serde_json::to_writer(
                &mut self.stdout,
                &ChatEvent {
                    version: CHAT_PROTOCOL_VERSION,
                    position: EventPosition {
                        session_id: self.session_id,
                        sequence: self.sequence,
                    },
                    event,
                },
            )?;
            self.stdout.write_all(b"\n")?;
            self.stdout.flush()?;
        }
        Ok(())
    }

    fn write_delta(&mut self, text: String, reasoning: bool) -> io::Result<()> {
        if text.is_empty() {
            return Ok(());
        }
        let turn_id = self.turn_id;
        let item_id = self.item_id;
        if reasoning {
            self.event(Event::ReasoningDelta {
                turn_id,
                item_id,
                text,
            })
        } else if self.json {
            self.event(Event::TextDelta {
                turn_id,
                item_id,
                text,
            })
        } else {
            let mut start = 0;
            for (index, character) in text.char_indices() {
                if character.is_control() && !matches!(character, '\n' | '\t') {
                    self.stdout.write_all(&text.as_bytes()[start..index])?;
                    start = index + character.len_utf8();
                }
            }
            self.stdout.write_all(&text.as_bytes()[start..])?;
            self.stdout.flush()
        }
    }

    fn delta(
        &mut self,
        delta: Delta,
        price: Option<&Prices>,
    ) -> std::result::Result<(), keel_providers::Error> {
        match delta {
            Delta::Text(text) => {
                let text = self.text.apply(text);
                self.write_delta(text, false)?;
            }
            Delta::Reasoning(text) if self.json => {
                let text = self.reasoning.apply(text);
                self.write_delta(text, true)?;
            }
            Delta::Usage(usage) => self.event(usage_event(self.turn_id, usage, price))?,
            // C1 sends no tool definitions. Ignore unsolicited tool-call fragments.
            Delta::Reasoning(_) | Delta::Tool(_) => {}
        }
        Ok(())
    }

    fn finish_text(&mut self) -> io::Result<()> {
        let text = std::mem::take(&mut self.text.pending);
        self.write_delta(text, false)?;
        let reasoning = std::mem::take(&mut self.reasoning.pending);
        self.write_delta(reasoning, true)
    }
}

fn usage_event(turn_id: Uuid, usage: Usage, price: Option<&Prices>) -> Event {
    let cached = usage
        .prompt_tokens_details
        .map_or(0, |details| details.cached_tokens)
        .min(usage.prompt_tokens);
    let estimated_cost_usd_micros = price.and_then(|price| {
        let micros = (usage.prompt_tokens - cached) as f64 * price.input
            + cached as f64 * price.cache_read.unwrap_or(price.input)
            + usage.completion_tokens as f64 * price.output;
        (micros.is_finite() && micros >= 0.0 && micros < u64::MAX as f64)
            .then(|| micros.round() as u64)
    });
    Event::Usage {
        turn_id,
        input_tokens: usage.prompt_tokens,
        output_tokens: usage.completion_tokens,
        cached_input_tokens: cached,
        estimated_cost_usd_micros,
    }
}

// Keep a bounded suffix only when it may be the start of the configured key.
struct Redactor<'a> {
    key: Option<&'a str>,
    pending: String,
}

impl<'a> Redactor<'a> {
    fn new(key: Option<&'a str>) -> Self {
        Self {
            key,
            pending: String::new(),
        }
    }

    fn apply(&mut self, text: String) -> String {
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
