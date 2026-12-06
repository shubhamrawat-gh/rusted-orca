//! Computer Use OS permission probe and Windows UI Automation availability state machine.

use std::process::Command;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ComputerUsePermissionState {
    pub id: String,
    pub label: String,
    pub status: String, // "granted" | "not-granted" | "unsupported"
    pub detail: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ComputerUseStatus {
    pub platform: String,
    pub ready: bool,
    pub execution_policy: String,
    pub permissions: Vec<ComputerUsePermissionState>,
    pub probe_summary: Option<String>,
}

/// Probes OS accessibility / UI Automation / screenshot capture readiness cleanly.
pub fn probe_computer_use_status(run_live_probe: bool) -> ComputerUseStatus {
    #[cfg(target_os = "windows")]
    {
        let mut policy = "RemoteSigned".to_string();
        let summary;
        let mut uia_status = "granted";

        if run_live_probe {
            let ps_script = concat!(
                "Add-Type -AssemblyName UIAutomationClient; ",
                "$root = [System.Windows.Automation.AutomationElement]::RootElement; ",
                "Write-Output $root.Current.Name"
            );
            let res = Command::new("powershell.exe")
                .args([
                    "-NoProfile",
                    "-ExecutionPolicy",
                    "RemoteSigned",
                    "-Command",
                    ps_script,
                ])
                .output();
            let ok_or_retry = match res {
                Ok(out) if out.status.success() => Ok(out),
                _ => {
                    policy = "Bypass".to_string();
                    Command::new("powershell.exe")
                        .args([
                            "-NoProfile",
                            "-ExecutionPolicy",
                            "Bypass",
                            "-Command",
                            ps_script,
                        ])
                        .output()
                }
            };
            match ok_or_retry {
                Ok(out) if out.status.success() => {
                    let name = String::from_utf8_lossy(&out.stdout).trim().to_string();
                    summary = Some(if name.is_empty() {
                        "Windows UI Automation Desktop root reachable.".to_string()
                    } else {
                        format!("Windows UI Automation active (root: {name}).")
                    });
                }
                Ok(out) => {
                    uia_status = "not-granted";
                    let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
                    summary = Some(if err.is_empty() {
                        "PowerShell UI Automation probe failed.".to_string()
                    } else {
                        err
                    });
                }
                Err(e) => {
                    uia_status = "not-granted";
                    summary = Some(format!("PowerShell unavailable: {e}"));
                }
            }
        } else {
            summary =
                Some("Windows UI Automation available without additional TCC prompts.".into());
        }

        ComputerUseStatus {
            platform: "win32".into(),
            ready: uia_status == "granted",
            execution_policy: policy,
            permissions: vec![
                ComputerUsePermissionState {
                    id: "accessibility".into(),
                    label: "UI Automation / Accessibility".into(),
                    status: uia_status.into(),
                    detail: "Read app interface trees and perform requested UI actions.".into(),
                },
                ComputerUsePermissionState {
                    id: "screenshots".into(),
                    label: "Window Capture".into(),
                    status: "granted".into(),
                    detail: "Capture app windows so agents can inspect visual state.".into(),
                },
            ],
            probe_summary: summary,
        }
    }

    #[cfg(target_os = "macos")]
    {
        let _ = run_live_probe;
        ComputerUseStatus {
            platform: "darwin".into(),
            ready: false,
            execution_policy: "tcc".into(),
            permissions: vec![
                ComputerUsePermissionState {
                    id: "accessibility".into(),
                    label: "Accessibility".into(),
                    status: "not-granted".into(),
                    detail: "Grant Keel Accessibility permission in System Settings.".into(),
                },
                ComputerUsePermissionState {
                    id: "screenshots".into(),
                    label: "Screenshots".into(),
                    status: "not-granted".into(),
                    detail: "Grant Keel Screen Recording permission in System Settings.".into(),
                },
            ],
            probe_summary: Some(
                "Requires macOS Accessibility & Screen Recording permissions.".into(),
            ),
        }
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        let has_py = engine_agents::find_executable_in_path("python3").is_some();
        let has_xdotool = engine_agents::find_executable_in_path("xdotool").is_some();
        let _ = run_live_probe;
        ComputerUseStatus {
            platform: "linux".into(),
            ready: has_py && has_xdotool,
            execution_policy: "at-spi".into(),
            permissions: vec![ComputerUsePermissionState {
                id: "accessibility".into(),
                label: "AT-SPI2 & xdotool".into(),
                status: if has_py && has_xdotool {
                    "granted"
                } else {
                    "not-granted"
                }
                .into(),
                detail: "Requires python3 + xdotool / AT-SPI2 desktop automation libraries.".into(),
            }],
            probe_summary: None,
        }
    }
}
