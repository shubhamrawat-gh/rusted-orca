//! Bounded, independently compressed provider and model catalog.

use std::collections::BTreeMap;
use std::io::{Read, Write};
#[cfg(feature = "embedded")]
use std::sync::OnceLock;

use flate2::{bufread::GzDecoder, write::GzEncoder, Compression};
use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;

const MAGIC: &[u8; 8] = b"KREG0001";
pub const MAX_SOURCE_BYTES: usize = 16 * 1024 * 1024;
const MAX_INDEX_BYTES: usize = 512 * 1024;
const MAX_PROVIDER_BYTES: usize = 8 * 1024 * 1024;

#[derive(Debug, thiserror::Error)]
pub enum RegistryError {
    #[error("Invalid provider snapshot")]
    InvalidSnapshot,
    #[error("Provider snapshot exceeded the configured size limit")]
    TooLarge,
    #[error("Unknown provider")]
    UnknownProvider,
    #[error("Could not decompress provider data")]
    Io(#[from] std::io::Error),
    #[error("Invalid provider metadata")]
    Json(#[from] serde_json::Error),
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Provider {
    pub id: String,
    pub name: String,
    pub npm: Option<String>,
    pub env: Vec<String>,
    pub doc: String,
    pub api: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct Model {
    pub id: String,
    pub name: String,
    pub family: Option<String>,
    pub knowledge: Option<String>,
    #[serde(default)]
    pub attachment: bool,
    #[serde(default)]
    pub tool_call: bool,
    #[serde(default)]
    pub reasoning: bool,
    pub modalities: Option<Modalities>,
    pub limit: Limits,
    pub cost: Option<Prices>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct Modalities {
    pub input: Vec<String>,
    pub output: Vec<String>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct Limits {
    pub context: u64,
    pub input: Option<u64>,
    pub output: u64,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct Prices {
    pub input: f64,
    pub output: f64,
    pub cache_read: Option<f64>,
    pub cache_write: Option<f64>,
}

#[derive(Debug, Deserialize, Serialize)]
struct IndexEntry {
    provider: Provider,
    offset: usize,
    bytes: usize,
    model_count: usize,
}

pub struct Registry<'a> {
    entries: Vec<IndexEntry>,
    blocks: &'a [u8],
}

impl<'a> Registry<'a> {
    pub fn from_packed(bytes: &'a [u8]) -> Result<Self, RegistryError> {
        if bytes.len() > MAX_SOURCE_BYTES {
            return Err(RegistryError::TooLarge);
        }
        let header = bytes
            .strip_prefix(MAGIC)
            .ok_or(RegistryError::InvalidSnapshot)?;
        let (size, data) = header
            .split_first_chunk::<4>()
            .ok_or(RegistryError::InvalidSnapshot)?;
        let index_size = u32::from_le_bytes(*size) as usize;
        let (index, blocks) = data
            .split_at_checked(index_size)
            .ok_or(RegistryError::InvalidSnapshot)?;
        let entries: Vec<IndexEntry> = serde_json::from_slice(&inflate(index, MAX_INDEX_BYTES)?)?;
        let mut expected_offset = 0;
        for entry in &entries {
            if entry.offset != expected_offset || entry.bytes == 0 || entry.model_count > 100_000 {
                return Err(RegistryError::InvalidSnapshot);
            }
            expected_offset = expected_offset
                .checked_add(entry.bytes)
                .ok_or(RegistryError::InvalidSnapshot)?;
        }
        if entries.is_empty()
            || expected_offset != blocks.len()
            || entries
                .windows(2)
                .any(|pair| pair[0].provider.id >= pair[1].provider.id)
        {
            return Err(RegistryError::InvalidSnapshot);
        }
        Ok(Self { entries, blocks })
    }

    pub fn providers(&self) -> impl ExactSizeIterator<Item = &Provider> {
        self.entries.iter().map(|entry| &entry.provider)
    }

    pub fn provider(&self, id: &str) -> Option<&Provider> {
        self.entry(id).map(|entry| &entry.provider)
    }

    pub fn model_count(&self) -> usize {
        self.entries.iter().map(|entry| entry.model_count).sum()
    }

    pub fn models(&self, provider_id: &str) -> Result<BTreeMap<String, Model>, RegistryError> {
        let entry = self
            .entry(provider_id)
            .ok_or(RegistryError::UnknownProvider)?;
        let compressed = &self.blocks[entry.offset..entry.offset + entry.bytes];
        let raw = inflate(compressed, MAX_PROVIDER_BYTES)?;
        Ok(serde_json::from_slice(&raw)?)
    }

    fn entry(&self, id: &str) -> Option<&IndexEntry> {
        let index = self
            .entries
            .binary_search_by(|entry| entry.provider.id.as_str().cmp(id))
            .ok()?;
        self.entries.get(index)
    }
}

#[cfg(feature = "embedded")]
pub fn embedded_snapshot() -> &'static [u8] {
    include_bytes!("../snapshot/models-dev.kreg")
}

/// The embedded index is opened only when a caller requests the catalog.
#[cfg(feature = "embedded")]
pub fn builtin() -> Result<&'static Registry<'static>, &'static RegistryError> {
    static REGISTRY: OnceLock<Result<Registry<'static>, RegistryError>> = OnceLock::new();
    REGISTRY
        .get_or_init(|| Registry::from_packed(embedded_snapshot()))
        .as_ref()
}

fn inflate(compressed: &[u8], cap: usize) -> Result<Vec<u8>, RegistryError> {
    let mut raw = Vec::new();
    let mut reader = GzDecoder::new(compressed).take(cap as u64 + 1);
    reader.read_to_end(&mut raw)?;
    if raw.len() > cap {
        return Err(RegistryError::TooLarge);
    }
    Ok(raw)
}

fn deflate(raw: &[u8]) -> Result<Vec<u8>, RegistryError> {
    let mut encoder = GzEncoder::new(Vec::new(), Compression::best());
    encoder.write_all(raw)?;
    Ok(encoder.finish()?)
}

#[derive(Deserialize)]
struct UpstreamProvider<'a> {
    id: String,
    name: String,
    npm: Option<String>,
    env: Vec<String>,
    doc: String,
    api: Option<String>,
    #[serde(borrow)]
    models: &'a RawValue,
}

/// Projects a Models.dev JSON document into a provider index and per-provider model blocks.
pub fn pack_models_dev(raw: &[u8]) -> Result<Vec<u8>, RegistryError> {
    if raw.len() > MAX_SOURCE_BYTES {
        return Err(RegistryError::TooLarge);
    }
    let providers: BTreeMap<String, UpstreamProvider<'_>> = serde_json::from_slice(raw)?;
    let mut entries = Vec::with_capacity(providers.len());
    let mut blocks = Vec::new();
    for (key, row) in providers {
        if row.id != key || row.models.get().len() > MAX_PROVIDER_BYTES {
            return Err(RegistryError::InvalidSnapshot);
        }
        let models: BTreeMap<String, Model> = serde_json::from_str(row.models.get())?;
        if models.iter().any(|(key, model)| key != &model.id) {
            return Err(RegistryError::InvalidSnapshot);
        }
        let block = deflate(row.models.get().as_bytes())?;
        entries.push(IndexEntry {
            provider: Provider {
                id: row.id,
                name: row.name,
                npm: row.npm,
                env: row.env,
                doc: row.doc,
                api: row.api,
            },
            offset: blocks.len(),
            bytes: block.len(),
            model_count: models.len(),
        });
        blocks.extend_from_slice(&block);
    }
    let index = serde_json::to_vec(&entries)?;
    if index.len() > MAX_INDEX_BYTES {
        return Err(RegistryError::TooLarge);
    }
    let index = deflate(&index)?;
    let index_size = u32::try_from(index.len()).map_err(|_| RegistryError::TooLarge)?;
    let mut packed = Vec::with_capacity(MAGIC.len() + 4 + index.len() + blocks.len());
    packed.extend_from_slice(MAGIC);
    packed.extend_from_slice(&index_size.to_le_bytes());
    packed.extend_from_slice(&index);
    packed.extend_from_slice(&blocks);
    Registry::from_packed(&packed)?;
    Ok(packed)
}

#[cfg(all(test, feature = "embedded"))]
mod tests {
    use super::*;

    #[test]
    fn catalog_has_seventy_providers_with_individually_readable_model_blocks(
    ) -> Result<(), &'static RegistryError> {
        let registry = builtin()?;
        assert!(registry.providers().len() >= 70);
        assert!(registry.provider("openai").is_some());
        let mut models = 0;
        for provider in registry.providers() {
            let catalog = registry
                .models(&provider.id)
                .unwrap_or_else(|error| panic!("{}: {error}", provider.id));
            models += catalog.len();
        }
        assert_eq!(registry.model_count(), models);
        Ok(())
    }
}
