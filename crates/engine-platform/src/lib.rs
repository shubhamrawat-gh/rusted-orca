#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used))]

//! Audited OS-level platform primitives adapted from Codex (`codex-rs`) for Keel:
//! - Cross-platform idle-sleep inhibition (`sleep_inhibitor`)
//! - Process-tree Job Object / process-group containment (`process_tree`)
//! - Native Windows DPAPI sealing without spawning `powershell.exe` (`dpapi`)
//! - Pre-main debugger/coredump/env hardening (`hardening`)

pub mod dpapi;
pub mod hardening;
pub mod process_tree;
pub mod sleep_inhibitor;

pub use hardening::pre_main_hardening;
pub use process_tree::ProcessTreeGuard;
pub use sleep_inhibitor::SleepInhibitor;
