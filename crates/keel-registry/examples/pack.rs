use std::fs::{self, File};
use std::io::{self, Read};
use std::path::PathBuf;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let input = std::env::args_os().nth(1).ok_or_else(|| {
        io::Error::new(
            io::ErrorKind::InvalidInput,
            "Usage: pack <models.dev JSON file>",
        )
    })?;
    let mut raw = Vec::new();
    File::open(input)?
        .take(keel_registry::MAX_SOURCE_BYTES as u64 + 1)
        .read_to_end(&mut raw)?;
    let packed = keel_registry::pack_models_dev(&raw)?;
    let registry = keel_registry::Registry::from_packed(&packed)?;
    let output = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("snapshot/models-dev.kreg");
    if let Some(parent) = output.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::write(&output, &packed)?;
    println!(
        "{} providers, {} models, {} bytes in {}",
        registry.providers().len(),
        registry.model_count(),
        packed.len(),
        output.display()
    );
    Ok(())
}
