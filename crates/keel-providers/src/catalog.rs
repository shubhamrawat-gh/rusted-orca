use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write as _;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use crate::Endpoint;
use keel_auth::Secret;
use keel_registry::{Limits, Model, Provider, Registry, MAX_SOURCE_BYTES};
use reqwest::header::{ETAG, IF_NONE_MATCH};
use serde::Deserialize;

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
const MAX_CONFIG_BYTES: usize = 256 * 1024;
const MAX_ETAG_BYTES: usize = 512;
const CACHE_MAGIC: &[u8; 8] = b"KEELCAT1";
const CATALOG_URL: &str = "https://models.dev/api.json";

#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
struct Config {
    refresh_catalog: Option<bool>,
    #[serde(default)]
    providers: BTreeMap<String, Override>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Override {
    name: Option<String>,
    base_url: Option<String>,
    api_key_env: Option<String>,
    include_usage: Option<bool>,
    #[serde(default)]
    models: BTreeMap<String, String>,
}

struct Cache {
    etag: Vec<u8>,
    snapshot: Vec<u8>,
}

impl Cache {
    fn read(path: &Path) -> Result<Self> {
        let bytes = read_bounded(
            path,
            MAX_SOURCE_BYTES + CACHE_MAGIC.len() + 2 + MAX_ETAG_BYTES,
        )?;
        let (length, rest) = bytes
            .strip_prefix(CACHE_MAGIC)
            .and_then(<[u8]>::split_first_chunk::<2>)
            .ok_or("Invalid cached model catalog")?;
        let length = u16::from_le_bytes(*length) as usize;
        if length > MAX_ETAG_BYTES {
            return Err("Invalid cached model catalog".into());
        }
        let (etag, snapshot) = rest
            .split_at_checked(length)
            .ok_or("Invalid cached model catalog")?;
        Ok(Self {
            etag: etag.to_vec(),
            snapshot: snapshot.to_vec(),
        })
    }
}

pub struct Catalog {
    custom: Config,
    cache: Option<Cache>,
}

impl Catalog {
    pub fn open() -> Result<Self> {
        let path = match std::env::var_os("KEEL_PROVIDER_CONFIG") {
            Some(path) => Some((PathBuf::from(path), true)),
            None => dirs::config_dir().map(|dir| (dir.join("keel").join("providers.toml"), false)),
        };
        let custom = if let Some((path, required)) = path {
            match read_bounded(&path, MAX_CONFIG_BYTES) {
                Ok(raw) => {
                    let text =
                        std::str::from_utf8(&raw).map_err(|_| "Invalid UTF-8 in providers.toml")?;
                    // A parser diagnostic can contain config values. Keep it out of CLI logs.
                    toml::from_str(text).map_err(|_| "Invalid providers.toml")?
                }
                Err(error) if error.kind() == io::ErrorKind::NotFound && !required => {
                    Config::default()
                }
                Err(error) => return Err(error.into()),
            }
        } else {
            Config::default()
        };
        let cache = cache_path().and_then(|path| Cache::read(&path).ok());
        Ok(Self { custom, cache })
    }

    fn registry(&self) -> Result<Registry<'_>> {
        if let Some(cache) = &self.cache {
            if let Ok(registry) = Registry::from_packed(&cache.snapshot) {
                return Ok(registry);
            }
        }
        Ok(Registry::from_packed(keel_registry::embedded_snapshot())?)
    }

    pub fn providers(&self) -> Result<Vec<Provider>> {
        let registry = self.registry()?;
        let mut merged: BTreeMap<_, _> = registry
            .providers()
            .map(|p| (p.id.clone(), p.clone()))
            .collect();
        for (id, settings) in &self.custom.providers {
            Self::validate_id(id)?;
            let provider = merged.entry(id.clone()).or_insert_with(|| Provider {
                id: id.clone(),
                name: id.clone(),
                npm: None,
                env: Vec::new(),
                doc: String::new(),
                api: None,
            });
            if let Some(name) = &settings.name {
                provider.name.clone_from(name);
            }
            if let Some(url) = &settings.base_url {
                provider.api = Some(Endpoint::parse(url)?.as_str().to_owned());
            }
        }
        Ok(merged.into_values().collect())
    }

    pub fn models(&self, id: &str) -> Result<BTreeMap<String, Model>> {
        let registry = self.registry()?;
        let custom = self.custom.providers.get(id);
        let mut models = if registry.provider(id).is_some() {
            registry.models(id)?
        } else if custom.is_some() {
            BTreeMap::new()
        } else {
            return Err(format!("Unknown provider '{id}'").into());
        };
        if let Some(custom) = custom {
            for (id, name) in &custom.models {
                let model = models.entry(id.clone()).or_insert_with(|| Model {
                    id: id.clone(),
                    name: String::new(),
                    family: None,
                    knowledge: None,
                    attachment: false,
                    tool_call: false,
                    reasoning: false,
                    modalities: None,
                    limit: Limits {
                        context: 0,
                        input: None,
                        output: 0,
                    },
                    cost: None,
                });
                model.name.clone_from(name);
            }
        }
        Ok(models)
    }

    pub fn refresh_on_run(&self) -> bool {
        self.custom.refresh_catalog.unwrap_or(true)
    }

    pub fn connections(&self) -> Result<Vec<(String, Connection)>> {
        let registry = self.registry()?;
        let ids: BTreeSet<_> = registry
            .providers()
            .map(|p| p.id.as_str())
            .chain(self.custom.providers.keys().map(String::as_str))
            .collect();
        Ok(ids
            .into_iter()
            .filter_map(|id| {
                self.connection_in(&registry, id, None)
                    .ok()
                    .map(|connection| (id.to_owned(), connection))
            })
            .collect())
    }

    pub fn connection(&self, id: &str, override_url: Option<&str>) -> Result<Connection> {
        self.connection_in(&self.registry()?, id, override_url)
    }

    fn connection_in(
        &self,
        registry: &Registry<'_>,
        id: &str,
        override_url: Option<&str>,
    ) -> Result<Connection> {
        Self::validate_id(id)?;
        if id == "github-copilot" || id == "openai-codex" {
            return Err(
                "This provider requires its official CLI or an explicitly permitted integration"
                    .into(),
            );
        }
        let provider = registry.provider(id);
        let custom = self.custom.providers.get(id);
        if provider.is_none() && custom.is_none() && override_url.is_none() {
            return Err(format!("Unknown provider '{id}'").into());
        }
        let default_url = provider.and_then(compatible_url);
        let configured_url = custom.and_then(|item| item.base_url.as_deref());
        let regular = configured_url
            .or(default_url)
            .map(Endpoint::parse)
            .transpose()?;
        let endpoint = override_url
            .map(Endpoint::parse)
            .transpose()?
            .or_else(|| regular.clone())
            .ok_or("This provider has no Chat Completions endpoint configured")?;
        let regular_endpoint = regular
            .as_ref()
            .is_some_and(|base| base.as_str() == endpoint.as_str());
        let official_endpoint = default_url
            .map(Endpoint::parse)
            .transpose()?
            .is_some_and(|base| base.as_str() == endpoint.as_str());
        let mut vars = BTreeSet::new();
        if let Some(env) = custom
            .and_then(|item| item.api_key_env.as_deref())
            .filter(|_| regular_endpoint)
        {
            if env.is_empty()
                || !env
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
            {
                return Err("Invalid api_key_env in providers.toml".into());
            }
            vars.insert(env.to_owned());
        } else if official_endpoint {
            if let Some(provider) = provider {
                vars.extend(
                    provider
                        .env
                        .iter()
                        .filter(|name| name.ends_with("_API_KEY"))
                        .cloned(),
                );
            }
        }
        let mut account = format!("{id}:");
        for byte in endpoint.as_str().bytes() {
            // Credential Manager identifiers are case-insensitive, unlike some API paths.
            write!(account, "{byte:02x}")?;
        }
        let include_usage = custom
            .and_then(|item| item.include_usage)
            .filter(|_| regular_endpoint)
            .unwrap_or(official_endpoint && matches!(id, "openai" | "openrouter" | "deepseek"));
        Ok(Connection {
            endpoint,
            account,
            vars,
            include_usage,
        })
    }

    fn validate_id(id: &str) -> Result<()> {
        if id.is_empty()
            || id.len() > 96
            || !id.bytes().all(|byte| {
                byte.is_ascii_lowercase()
                    || byte.is_ascii_digit()
                    || matches!(byte, b'-' | b'_' | b'.')
            })
        {
            return Err("Invalid provider ID".into());
        }
        Ok(())
    }
}

fn compatible_url(provider: &Provider) -> Option<&str> {
    match provider.id.as_str() {
        "openai" => Some("https://api.openai.com/v1"),
        "anthropic" => Some("https://api.anthropic.com/v1"),
        "google" => Some("https://generativelanguage.googleapis.com/v1beta/openai"),
        "deepseek" => Some("https://api.deepseek.com/v1"),
        "openrouter" => Some("https://openrouter.ai/api/v1"),
        "groq" => Some("https://api.groq.com/openai/v1"),
        "mistral" => Some("https://api.mistral.ai/v1"),
        "cerebras" => Some("https://api.cerebras.ai/v1"),
        "deepinfra" => Some("https://api.deepinfra.com/v1/openai"),
        "togetherai" => Some("https://api.together.xyz/v1"),
        "xai" => Some("https://api.x.ai/v1"),
        _ if matches!(
            provider.npm.as_deref(),
            Some("@ai-sdk/openai-compatible" | "@openrouter/ai-sdk-provider")
        ) =>
        {
            provider.api.as_deref()
        }
        _ => None,
    }
}

pub struct Connection {
    pub endpoint: Endpoint,
    pub account: String,
    vars: BTreeSet<String>,
    pub include_usage: bool,
}

impl Connection {
    pub fn environment_key(&self) -> Result<Option<Secret>> {
        for name in &self.vars {
            match std::env::var(name) {
                Ok(value) if !value.is_empty() => {
                    return Ok(Some(keel_auth::validate(Secret::new(value))?))
                }
                Err(std::env::VarError::NotUnicode(_)) => {
                    return Err(keel_auth::Error::InvalidKey.into())
                }
                _ => {}
            }
        }
        Ok(None)
    }

    pub fn key(&self) -> Result<Option<Secret>> {
        if let Some(secret) = self.environment_key()? {
            return Ok(Some(secret));
        }
        match keel_auth::load(&self.account) {
            Ok(Some(secret)) => Ok(Some(keel_auth::validate(secret)?)),
            Ok(None) | Err(_) if self.endpoint.is_local() => Ok(None),
            Ok(None) => Err("No API key is configured. Use keel auth login <provider> or a documented API-key environment variable.".into()),
            Err(error) => Err(error.into()),
        }
    }
}

fn cache_path() -> Option<PathBuf> {
    dirs::data_local_dir().map(|dir| dir.join("keel").join("models-dev.cache"))
}

fn read_bounded(path: &Path, limit: usize) -> io::Result<Vec<u8>> {
    let mut bytes = Vec::new();
    std::fs::File::open(path)?
        .take(limit as u64 + 1)
        .read_to_end(&mut bytes)?;
    if bytes.len() > limit {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "Provider catalog or configuration file is too large",
        ));
    }
    Ok(bytes)
}

pub async fn refresh_if_stale() {
    tokio::time::sleep(Duration::from_secs(1)).await;
    let recently_checked = cache_path()
        .and_then(|path| std::fs::metadata(path).ok())
        .and_then(|metadata| metadata.modified().ok())
        .and_then(|modified| modified.elapsed().ok())
        .is_some_and(|elapsed| elapsed < Duration::from_secs(24 * 60 * 60));
    if !recently_checked {
        let _ = refresh().await;
    }
}

pub async fn refresh() -> Result<()> {
    let path = cache_path().ok_or("The local data directory is unavailable")?;
    let cache = Cache::read(&path)
        .ok()
        .filter(|cache| Registry::from_packed(&cache.snapshot).is_ok());
    let client = crate::http_client(false)?;
    let mut request = client.get(CATALOG_URL);
    if let Some(cache) = &cache {
        if !cache.etag.is_empty() {
            request = request.header(IF_NONE_MATCH, cache.etag.as_slice());
        }
    }
    let mut response = request.send().await?.error_for_status()?;
    if response.status() == reqwest::StatusCode::NOT_MODIFIED && cache.is_some() {
        std::fs::File::open(&path)?.set_modified(SystemTime::now())?;
        return Ok(());
    }
    if response.status() != reqwest::StatusCode::OK {
        return Err("The Models.dev server did not return a catalog".into());
    }
    let etag = response
        .headers()
        .get(ETAG)
        .map(|value| value.as_bytes().to_vec())
        .unwrap_or_default();
    if etag.len() > MAX_ETAG_BYTES {
        return Err("The Models.dev cache validator exceeded the size limit".into());
    }
    let mut raw = Vec::new();
    while let Some(chunk) = response.chunk().await? {
        if chunk.len() > MAX_SOURCE_BYTES - raw.len() {
            return Err("The Models.dev snapshot exceeded the size limit".into());
        }
        raw.extend_from_slice(&chunk);
    }
    let parent = path
        .parent()
        .ok_or("Invalid path for the model catalog cache")?;
    // Packing is CPU and disk work. Keep it off the async executor.
    let parent = parent.to_owned();
    tokio::task::spawn_blocking(
        move || -> std::result::Result<(), keel_registry::RegistryError> {
            let packed = keel_registry::pack_models_dev(&raw)?;
            Registry::from_packed(&packed)?;
            std::fs::create_dir_all(&parent)?;
            let mut temporary = tempfile::NamedTempFile::new_in(&parent)?;
            temporary.write_all(CACHE_MAGIC)?;
            temporary.write_all(&(etag.len() as u16).to_le_bytes())?;
            temporary.write_all(&etag)?;
            temporary.write_all(&packed)?;
            temporary.as_file().sync_all()?;
            temporary.persist(path).map_err(|error| error.error)?;
            Ok(())
        },
    )
    .await??;
    Ok(())
}
