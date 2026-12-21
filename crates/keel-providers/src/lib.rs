//! Rust transport for providers that implement OpenAI Chat Completions.

pub mod catalog;
pub mod redact;
mod sse;

use std::io::Read;
use std::time::{Duration, SystemTime};

use reqwest::header::{HeaderValue, ACCEPT, AUTHORIZATION, CONTENT_TYPE, RETRY_AFTER};
use reqwest::{Client, RequestBuilder, Response, StatusCode};
use serde::{Deserialize, Serialize};
use url::{Host, Url};

const ATTEMPTS: u32 = 3;
const MAX_RETRY_WAIT: Duration = Duration::from_secs(30);
const MAX_MODELS_BYTES: usize = 8 * 1024 * 1024;
const MAX_CA_BYTES: u64 = 1024 * 1024;

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("Use an HTTPS API base URL, or an HTTP loopback address, without credentials, a query, or a fragment")]
    Endpoint,
    #[error("The provider rejected the request (HTTP {0})")]
    Status(StatusCode),
    #[error("The provider connection timed out")]
    Timeout,
    #[error("Could not initialize the provider connection")]
    Client,
    #[error("Could not read a valid CA bundle from KEEL_CA_BUNDLE")]
    CaBundle,
    #[error("Could not communicate with the provider")]
    Network,
    #[error("The provider returned an invalid response")]
    Protocol,
    #[error("The provider ended the stream before completing the turn")]
    Incomplete,
    #[error("The provider sent an event exceeding the size limit")]
    EventTooLarge,
    #[error("The provider reported a failed turn")]
    Remote,
    #[error("Could not write the provider event")]
    Output(#[from] std::io::Error),
}

#[derive(Clone)]
pub struct Endpoint(Url);

impl Endpoint {
    pub fn parse(value: &str) -> Result<Self, Error> {
        if value.len() > 2_048 {
            return Err(Error::Endpoint);
        }
        let mut url = Url::parse(value).map_err(|_| Error::Endpoint)?;
        let loopback = match url.host() {
            Some(Host::Ipv4(address)) => address.is_loopback(),
            Some(Host::Ipv6(address)) => address.is_loopback(),
            Some(Host::Domain(host)) => host.eq_ignore_ascii_case("localhost"),
            None => false,
        };
        if !(url.scheme() == "https" || (url.scheme() == "http" && loopback))
            || url.host().is_none()
            || !url.username().is_empty()
            || url.password().is_some()
            || url.query().is_some()
            || url.fragment().is_some()
        {
            return Err(Error::Endpoint);
        }
        url.path_segments_mut()
            .map_err(|_| Error::Endpoint)?
            .pop_if_empty();
        Ok(Self(url))
    }

    fn route(&self, segments: &[&str]) -> Result<Url, Error> {
        let mut url = self.0.clone();
        url.path_segments_mut()
            .map_err(|_| Error::Endpoint)?
            .pop_if_empty()
            .extend(segments);
        Ok(url)
    }

    pub fn as_str(&self) -> &str {
        self.0.as_str()
    }

    pub fn is_local(&self) -> bool {
        match self.0.host() {
            Some(Host::Ipv4(address)) => address.is_loopback(),
            Some(Host::Ipv6(address)) => address.is_loopback(),
            Some(Host::Domain(host)) => host.eq_ignore_ascii_case("localhost"),
            None => false,
        }
    }
}

#[derive(Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Role {
    System,
    User,
    Assistant,
}

#[derive(Serialize)]
pub struct Message<'a> {
    pub role: Role,
    pub content: &'a str,
}

#[derive(Serialize)]
struct StreamOptions {
    include_usage: bool,
}

#[derive(Serialize)]
struct StreamRequest<'a> {
    model: &'a str,
    messages: &'a [Message<'a>],
    #[serde(skip_serializing_if = "Option::is_none")]
    max_tokens: Option<u32>,
    stream: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    reasoning_effort: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    stream_options: Option<StreamOptions>,
}

#[derive(Debug, Deserialize, PartialEq, Eq)]
pub struct ToolCall {
    pub index: u32,
    pub id: Option<String>,
    pub function: Option<ToolFunction>,
}

#[derive(Debug, Deserialize, PartialEq, Eq)]
pub struct ToolFunction {
    pub name: Option<String>,
    pub arguments: Option<String>,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
pub struct Usage {
    pub prompt_tokens: u64,
    pub completion_tokens: u64,
    #[serde(default)]
    pub prompt_tokens_details: Option<PromptTokenDetails>,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Eq)]
pub struct PromptTokenDetails {
    #[serde(default)]
    pub cached_tokens: u64,
}

pub enum Delta {
    Text(String),
    Reasoning(String),
    Tool(ToolCall),
    Usage(Usage),
}

#[derive(Deserialize)]
struct Frame {
    #[serde(default)]
    choices: Vec<Choice>,
    usage: Option<Usage>,
    // Provider error bodies can contain user input and credentials. Never display them.
    error: Option<serde::de::IgnoredAny>,
}

#[derive(Deserialize)]
struct Choice {
    #[serde(default)]
    index: u32,
    delta: Option<ChatDelta>,
    finish_reason: Option<String>,
}

#[derive(Deserialize)]
struct ChatDelta {
    content: Option<String>,
    reasoning: Option<String>,
    reasoning_content: Option<String>,
    tool_calls: Option<Vec<ToolCall>>,
}

pub struct ChatCompletions {
    client: Client,
    endpoint: Endpoint,
    messages_api: bool,
    authorization: Option<HeaderValue>,
    include_usage: bool,
}

impl ChatCompletions {
    pub fn new(endpoint: Endpoint, key: Option<&str>, include_usage: bool) -> Result<Self, Error> {
        Self::with_protocol(endpoint, key, include_usage, false)
    }

    pub fn with_protocol(
        endpoint: Endpoint,
        key: Option<&str>,
        include_usage: bool,
        messages_api: bool,
    ) -> Result<Self, Error> {
        let client = http_client(endpoint.is_local())?;
        let authorization = key
            .map(|secret| {
                let mut header = HeaderValue::from_str(&if messages_api {
                    secret.to_owned()
                } else {
                    format!("Bearer {secret}")
                })
                .map_err(|_| Error::Client)?;
                header.set_sensitive(true);
                Ok::<_, Error>(header)
            })
            .transpose()?;
        Ok(Self {
            client,
            endpoint,
            authorization,
            messages_api,
            include_usage,
        })
    }

    async fn send(&self, mut request: impl FnMut() -> RequestBuilder) -> Result<Response, Error> {
        for attempt in 0..ATTEMPTS {
            let mut builder = request();
            if let Some(key) = &self.authorization {
                builder = if self.messages_api {
                    builder
                        .header("x-api-key", key.clone())
                        .header("anthropic-version", "2023-06-01")
                } else {
                    builder.header(AUTHORIZATION, key.clone())
                };
            }
            let retry = attempt + 1 < ATTEMPTS;
            let delay = match builder.send().await {
                Ok(response) if response.status().is_success() => return Ok(response),
                Ok(response) => {
                    let status = response.status();
                    if !retry
                        || !(status == StatusCode::TOO_MANY_REQUESTS || status.is_server_error())
                    {
                        return Err(Error::Status(status));
                    }
                    retry_delay(attempt, response.headers().get(RETRY_AFTER))
                        .ok_or(Error::Status(status))?
                }
                // A connection failure precedes an accepted request. Avoid retrying ambiguous
                // read/overall timeouts that may already have generated a billable turn.
                Err(error) if retry && error.is_connect() => backoff(attempt),
                Err(error) => return Err(transport_error(error)),
            };
            tokio::time::sleep(delay).await;
        }
        Err(Error::Network)
    }

    pub async fn check(&self) -> Result<(), Error> {
        self.model_ids().await.map(|_| ())
    }

    pub async fn model_ids(&self) -> Result<Vec<String>, Error> {
        #[derive(Deserialize)]
        struct Entry {
            id: Option<String>,
        }
        #[derive(Deserialize)]
        struct ModelList {
            data: Vec<Entry>,
        }

        let endpoint = self.endpoint.route(&["models"])?;
        let mut response = self
            .send(|| {
                self.client
                    .get(endpoint.clone())
                    .header(ACCEPT, "application/json")
            })
            .await?;
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(transport_error)? {
            if chunk.len() > MAX_MODELS_BYTES - bytes.len() {
                return Err(Error::EventTooLarge);
            }
            bytes.extend_from_slice(&chunk);
        }
        let list: ModelList = serde_json::from_slice(&bytes).map_err(|_| Error::Protocol)?;
        // An empty model list also proves that the endpoint accepted the request.
        Ok(list.data.into_iter().filter_map(|m| m.id).collect())
    }

    pub async fn stream(
        &self,
        model: &str,
        messages: &[Message<'_>],
        max_tokens: Option<u32>,
        emit: impl FnMut(Delta) -> Result<(), Error>,
    ) -> Result<(), Error> {
        self.stream_with_effort(model, messages, max_tokens, None, emit)
            .await
    }

    pub async fn stream_with_effort(
        &self,
        model: &str,
        messages: &[Message<'_>],
        max_tokens: Option<u32>,
        reasoning_effort: Option<&str>,
        mut emit: impl FnMut(Delta) -> Result<(), Error>,
    ) -> Result<(), Error> {
        let body = StreamRequest {
            model,
            messages,
            max_tokens,
            stream: true,
            reasoning_effort,
            stream_options: self.include_usage.then_some(StreamOptions {
                include_usage: true,
            }),
        };
        let (endpoint, body) = if self.messages_api {
            (
                self.endpoint.route(&["messages"])?,
                serde_json::json!({
                    "model": model, "messages": messages, "stream": true, "max_tokens": max_tokens.unwrap_or(4096)
                }),
            )
        } else {
            (
                self.endpoint.route(&["chat", "completions"])?,
                serde_json::to_value(body).map_err(|_| Error::Protocol)?,
            )
        };
        let mut response = self
            .send(|| {
                self.client
                    .post(endpoint.clone())
                    .header(ACCEPT, "text/event-stream")
                    .json(&body)
            })
            .await?;
        let is_sse = response
            .headers()
            .get(CONTENT_TYPE)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.split(';').next())
            .is_some_and(|value| value.trim().eq_ignore_ascii_case("text/event-stream"));
        if !is_sse {
            return Err(Error::Protocol);
        }
        let mut decoder = sse::Decoder::default();
        let mut finished = false;
        while let Some(chunk) = response.chunk().await.map_err(transport_error)? {
            if decoder.push(&chunk, |event| {
                if self.messages_api {
                    messages_event(event, &mut finished, &mut emit)
                } else {
                    process(event, &mut finished, &mut emit)
                }
            })? {
                return if finished {
                    Ok(())
                } else {
                    Err(Error::Incomplete)
                };
            }
        }
        if finished {
            Ok(())
        } else {
            Err(Error::Incomplete)
        }
    }
}

pub fn http_client(local: bool) -> Result<Client, Error> {
    // reqwest's rustls-no-provider feature requires explicit initialization.
    #[expect(
        deprecated,
        reason = "Keep the existing ring backend for GNU Windows until a provider migration is tested"
    )]
    let _ = rustls::crypto::ring::default_provider().install_default();
    let mut builder = Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never())
        .connect_timeout(Duration::from_secs(10))
        .read_timeout(Duration::from_secs(30))
        .timeout(Duration::from_secs(120));
    if local {
        builder = builder.no_proxy();
    }
    if let Some(path) = std::env::var_os("KEEL_CA_BUNDLE") {
        let file = std::fs::File::open(path).map_err(|_| Error::CaBundle)?;
        let mut pem = Vec::new();
        file.take(MAX_CA_BYTES + 1)
            .read_to_end(&mut pem)
            .map_err(|_| Error::CaBundle)?;
        if pem.len() as u64 > MAX_CA_BYTES {
            return Err(Error::CaBundle);
        }
        let certs = reqwest::Certificate::from_pem_bundle(&pem).map_err(|_| Error::CaBundle)?;
        if certs.is_empty() {
            return Err(Error::CaBundle);
        }
        builder = builder.tls_certs_merge(certs);
    }
    builder.build().map_err(|_| Error::Client)
}

fn messages_event(
    event: &[u8],
    finished: &mut bool,
    emit: &mut impl FnMut(Delta) -> Result<(), Error>,
) -> Result<bool, Error> {
    let value: serde_json::Value = serde_json::from_slice(event).map_err(|_| Error::Protocol)?;
    match value["type"].as_str() {
        Some("error") => return Err(Error::Remote),
        Some("content_block_delta") => {
            if let Some(text) = value["delta"]["text"].as_str() {
                emit(Delta::Text(text.to_owned()))?;
            }
        }
        Some("message_stop") => {
            *finished = true;
            return Ok(true);
        }
        _ => {}
    }
    Ok(false)
}

fn process(
    event: &[u8],
    finished: &mut bool,
    emit: &mut impl FnMut(Delta) -> Result<(), Error>,
) -> Result<bool, Error> {
    if event == b"[DONE]" {
        return Ok(true);
    }
    let frame: Frame = serde_json::from_slice(event).map_err(|_| Error::Protocol)?;
    if frame.error.is_some() {
        return Err(Error::Remote);
    }
    for choice in frame.choices.into_iter().filter(|choice| choice.index == 0) {
        if let Some(reason) = choice.finish_reason {
            if reason == "error" {
                return Err(Error::Remote);
            }
            *finished = true;
        }
        if let Some(delta) = choice.delta {
            if let Some(text) = delta.content.filter(|text| !text.is_empty()) {
                emit(Delta::Text(text))?;
            }
            if let Some(thought) = delta
                .reasoning
                .or(delta.reasoning_content)
                .filter(|text| !text.is_empty())
            {
                emit(Delta::Reasoning(thought))?;
            }
            for tool in delta.tool_calls.into_iter().flatten() {
                emit(Delta::Tool(tool))?;
            }
        }
    }
    if let Some(usage) = frame.usage {
        emit(Delta::Usage(usage))?;
    }
    Ok(false)
}

fn transport_error(error: reqwest::Error) -> Error {
    if error.is_timeout() {
        Error::Timeout
    } else {
        Error::Network
    }
}

fn backoff(attempt: u32) -> Duration {
    let jitter = u64::from(uuid::Uuid::new_v4().as_bytes()[0]);
    Duration::from_millis(250 * 2_u64.pow(attempt) + jitter)
}

fn retry_delay(attempt: u32, retry_after: Option<&HeaderValue>) -> Option<Duration> {
    let header = retry_after.and_then(|value| value.to_str().ok());
    let wait = header.and_then(|value| {
        value.parse().ok().map(Duration::from_secs).or_else(|| {
            httpdate::parse_http_date(value).ok().map(|deadline| {
                deadline
                    .duration_since(SystemTime::now())
                    .unwrap_or_default()
            })
        })
    });
    let delay = wait.map_or_else(|| backoff(attempt), |wait| wait.max(backoff(attempt)));
    (delay <= MAX_RETRY_WAIT).then_some(delay)
}
