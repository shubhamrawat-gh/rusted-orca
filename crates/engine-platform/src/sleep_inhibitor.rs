//! Cross-platform OS sleep prevention adapted from `codex-rs/utils/sleep-inhibitor`:
//! - Windows: `PowerCreateRequest` + `PowerSetRequest(PowerRequestSystemRequired)`
//! - macOS: native IOKit `IOPMAssertionCreateWithName` (`PreventUserIdleSystemSleep`)
//! - Linux: `systemd-inhibit` / `gnome-session-inhibit` with `PR_SET_PDEATHSIG`
//! - Other platforms: no-op

#[cfg(target_os = "windows")]
mod imp {
    use std::ffi::OsStr;
    use std::iter::once;
    use std::os::windows::ffi::OsStrExt;
    use tracing::warn;
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Power::{
        PowerClearRequest, PowerCreateRequest, PowerRequestSystemRequired, PowerSetRequest,
        POWER_REQUEST_TYPE,
    };
    use windows_sys::Win32::System::SystemServices::POWER_REQUEST_CONTEXT_VERSION;
    use windows_sys::Win32::System::Threading::{
        POWER_REQUEST_CONTEXT_SIMPLE_STRING, REASON_CONTEXT, REASON_CONTEXT_0,
    };

    const ASSERTION_REASON: &str = "Keel is running active AI agents";

    #[derive(Debug, Default)]
    pub(crate) struct PlatformSleepInhibitor {
        request: Option<PowerRequest>,
    }

    impl PlatformSleepInhibitor {
        pub(crate) fn new() -> Self {
            Self::default()
        }

        pub(crate) fn acquire(&mut self) {
            if self.request.is_some() {
                return;
            }
            match PowerRequest::new_system_required(ASSERTION_REASON) {
                Ok(req) => self.request = Some(req),
                Err(err) => {
                    warn!(reason = %err, "Failed to acquire Windows sleep-prevention request")
                }
            }
        }

        pub(crate) fn release(&mut self) {
            self.request = None;
        }
    }

    #[derive(Debug)]
    struct PowerRequest {
        handle: HANDLE,
        request_type: POWER_REQUEST_TYPE,
    }

    // SAFETY: PowerRequest owns its Windows kernel handle exclusively and is only mutated under &mut self.
    unsafe impl Send for PowerRequest {}
    // SAFETY: PowerRequest exposes no unsynchronized shared interior mutability.
    unsafe impl Sync for PowerRequest {}

    impl PowerRequest {
        fn new_system_required(reason: &str) -> Result<Self, String> {
            let mut wide_reason: Vec<u16> =
                OsStr::new(reason).encode_wide().chain(once(0)).collect();
            let context = REASON_CONTEXT {
                Version: POWER_REQUEST_CONTEXT_VERSION,
                Flags: POWER_REQUEST_CONTEXT_SIMPLE_STRING,
                Reason: REASON_CONTEXT_0 {
                    SimpleReasonString: wide_reason.as_mut_ptr(),
                },
            };
            // SAFETY: `context` points to `wide_reason` for the duration of the synchronous call.
            let handle = unsafe { PowerCreateRequest(&context) };
            if handle.is_null() || handle == INVALID_HANDLE_VALUE {
                return Err(format!(
                    "PowerCreateRequest failed: {}",
                    std::io::Error::last_os_error()
                ));
            }

            let request_type = PowerRequestSystemRequired;
            // SAFETY: `handle` is a valid handle returned by `PowerCreateRequest`.
            if unsafe { PowerSetRequest(handle, request_type) } == 0 {
                let err = std::io::Error::last_os_error();
                // SAFETY: `handle` is still owned locally on error and not yet closed.
                unsafe {
                    CloseHandle(handle);
                }
                return Err(format!("PowerSetRequest failed: {err}"));
            }

            Ok(Self {
                handle,
                request_type,
            })
        }
    }

    impl Drop for PowerRequest {
        fn drop(&mut self) {
            // SAFETY: `self.handle` and `self.request_type` match the active request acquired above.
            if unsafe { PowerClearRequest(self.handle, self.request_type) } == 0 {
                warn!(
                    error = %std::io::Error::last_os_error(),
                    "Failed to clear Windows sleep-prevention request"
                );
            }
            // SAFETY: `self.handle` is closed exactly once on drop.
            if unsafe { CloseHandle(self.handle) } == 0 {
                warn!(
                    error = %std::io::Error::last_os_error(),
                    "Failed to close Windows sleep-prevention request handle"
                );
            }
        }
    }
}

#[cfg(target_os = "macos")]
mod imp {
    use std::ffi::{c_char, c_int, c_void, CString};
    use tracing::warn;

    type CFAllocatorRef = *const c_void;
    type CFStringRef = *const c_void;
    type IOReturn = c_int;
    type IOPMAssertionID = u32;
    type IOPMAssertionLevel = u32;

    const K_IORETURN_SUCCESS: IOReturn = 0;
    const K_IOPM_ASSERTION_LEVEL_ON: IOPMAssertionLevel = 255;
    const K_CFSTRING_ENCODING_UTF8: u32 = 0x0800_0100;
    const ASSERTION_TYPE: &str = "PreventUserIdleSystemSleep";
    const ASSERTION_REASON: &str = "Keel is running active AI agents";

    #[link(name = "CoreFoundation", kind = "framework")]
    unsafe extern "C" {
        fn CFStringCreateWithCString(
            alloc: CFAllocatorRef,
            c_str: *const c_char,
            encoding: u32,
        ) -> CFStringRef;
        fn CFRelease(cf: *const c_void);
    }

    #[link(name = "IOKit", kind = "framework")]
    unsafe extern "C" {
        fn IOPMAssertionCreateWithName(
            assertion_type: CFStringRef,
            assertion_level: IOPMAssertionLevel,
            assertion_name: CFStringRef,
            assertion_id: *mut IOPMAssertionID,
        ) -> IOReturn;
        fn IOPMAssertionRelease(assertion_id: IOPMAssertionID) -> IOReturn;
    }

    struct CfString(CFStringRef);

    impl CfString {
        fn new(text: &str) -> Option<Self> {
            let cstr = CString::new(text).ok()?;
            // SAFETY: `cstr` is NUL-terminated UTF-8.
            let ptr = unsafe {
                CFStringCreateWithCString(std::ptr::null(), cstr.as_ptr(), K_CFSTRING_ENCODING_UTF8)
            };
            (!ptr.is_null()).then_some(Self(ptr))
        }
    }

    impl Drop for CfString {
        fn drop(&mut self) {
            // SAFETY: `self.0` was created by `CFStringCreateWithCString`.
            unsafe { CFRelease(self.0) };
        }
    }

    #[derive(Debug, Default)]
    pub(crate) struct PlatformSleepInhibitor {
        assertion: Option<MacAssertion>,
    }

    impl PlatformSleepInhibitor {
        pub(crate) fn new() -> Self {
            Self::default()
        }

        pub(crate) fn acquire(&mut self) {
            if self.assertion.is_some() {
                return;
            }
            match MacAssertion::create(ASSERTION_REASON) {
                Ok(a) => self.assertion = Some(a),
                Err(code) => {
                    warn!(
                        iokit_error = code,
                        "Failed to create macOS sleep-prevention assertion"
                    );
                }
            }
        }

        pub(crate) fn release(&mut self) {
            self.assertion = None;
        }
    }

    #[derive(Debug)]
    struct MacAssertion(IOPMAssertionID);

    impl MacAssertion {
        fn create(reason: &str) -> Result<Self, IOReturn> {
            let ty = CfString::new(ASSERTION_TYPE).ok_or(-1)?;
            let name = CfString::new(reason).ok_or(-1)?;
            let mut id: IOPMAssertionID = 0;
            // SAFETY: `ty.0` and `name.0` are valid CFStringRefs for this call.
            let rc = unsafe {
                IOPMAssertionCreateWithName(ty.0, K_IOPM_ASSERTION_LEVEL_ON, name.0, &mut id)
            };
            if rc == K_IORETURN_SUCCESS {
                Ok(Self(id))
            } else {
                Err(rc)
            }
        }
    }

    impl Drop for MacAssertion {
        fn drop(&mut self) {
            // SAFETY: `self.0` is an assertion ID acquired via `IOPMAssertionCreateWithName`.
            let rc = unsafe { IOPMAssertionRelease(self.0) };
            if rc != K_IORETURN_SUCCESS {
                warn!(
                    iokit_error = rc,
                    "Failed to release macOS sleep-prevention assertion"
                );
            }
        }
    }
}

#[cfg(target_os = "linux")]
mod imp {
    use std::os::unix::process::CommandExt;
    use std::process::{Child, Command, Stdio};
    use tracing::warn;

    const ASSERTION_REASON: &str = "Keel is running active AI agents";
    const APP_ID: &str = "keel";
    const BLOCKER_SLEEP_SECONDS: &str = "2147483647";

    #[derive(Debug, Default)]
    pub(crate) struct PlatformSleepInhibitor {
        state: InhibitState,
        preferred_backend: Option<LinuxBackend>,
        missing_logged: bool,
    }

    #[derive(Debug, Default)]
    enum InhibitState {
        #[default]
        Inactive,
        Active {
            backend: LinuxBackend,
            child: Child,
        },
    }

    #[derive(Debug, Clone, Copy)]
    enum LinuxBackend {
        SystemdInhibit,
        GnomeSessionInhibit,
    }

    impl PlatformSleepInhibitor {
        pub(crate) fn new() -> Self {
            Self::default()
        }

        pub(crate) fn acquire(&mut self) {
            if let InhibitState::Active { child, .. } = &mut self.state {
                if matches!(child.try_wait(), Ok(None)) {
                    return;
                }
            }
            self.state = InhibitState::Inactive;
            let backends = match self.preferred_backend {
                Some(LinuxBackend::GnomeSessionInhibit) => [
                    LinuxBackend::GnomeSessionInhibit,
                    LinuxBackend::SystemdInhibit,
                ],
                _ => [
                    LinuxBackend::SystemdInhibit,
                    LinuxBackend::GnomeSessionInhibit,
                ],
            };
            for backend in backends {
                match spawn_backend(backend) {
                    Ok(mut child) => match child.try_wait() {
                        Ok(None) => {
                            self.state = InhibitState::Active { backend, child };
                            self.preferred_backend = Some(backend);
                            self.missing_logged = false;
                            return;
                        }
                        Ok(Some(_)) => {}
                        Err(_) => {
                            let _ = child.kill();
                            let _ = child.wait();
                        }
                    },
                    Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
                    Err(err) if !self.missing_logged => {
                        warn!(?backend, reason = %err, "Failed to start Linux sleep inhibitor");
                    }
                    Err(_) => {}
                }
            }
            if !self.missing_logged {
                self.missing_logged = true;
            }
        }

        pub(crate) fn release(&mut self) {
            if let InhibitState::Active { mut child, .. } = std::mem::take(&mut self.state) {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }

    impl Drop for PlatformSleepInhibitor {
        fn drop(&mut self) {
            self.release();
        }
    }

    fn spawn_backend(backend: LinuxBackend) -> std::io::Result<Child> {
        // SAFETY: `getpid` is always safe to call.
        let parent_pid = unsafe { libc::getpid() };
        let mut command = match backend {
            LinuxBackend::SystemdInhibit => {
                let mut cmd = Command::new("systemd-inhibit");
                cmd.args([
                    "--what=idle",
                    "--mode=block",
                    "--who",
                    APP_ID,
                    "--why",
                    ASSERTION_REASON,
                    "--",
                    "sleep",
                    BLOCKER_SLEEP_SECONDS,
                ]);
                cmd
            }
            LinuxBackend::GnomeSessionInhibit => {
                let mut cmd = Command::new("gnome-session-inhibit");
                cmd.args([
                    "--inhibit",
                    "idle",
                    "--reason",
                    ASSERTION_REASON,
                    "sleep",
                    BLOCKER_SLEEP_SECONDS,
                ]);
                cmd
            }
        };
        command
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        // SAFETY: Sets `PR_SET_PDEATHSIG` in child before exec and checks parent race.
        unsafe {
            command.pre_exec(move || {
                if libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGTERM) == -1 {
                    return Err(std::io::Error::last_os_error());
                }
                if libc::getppid() != parent_pid {
                    libc::raise(libc::SIGTERM);
                }
                Ok(())
            });
        }
        command.spawn()
    }
}

#[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
mod imp {
    #[derive(Debug, Default)]
    pub(crate) struct PlatformSleepInhibitor;

    impl PlatformSleepInhibitor {
        pub(crate) fn new() -> Self {
            Self
        }
        pub(crate) fn acquire(&mut self) {}
        pub(crate) fn release(&mut self) {}
    }
}

/// Cross-platform idle-sleep inhibitor toggled by `ComputerAwakeMode` (`Off | Agent | On`).
#[derive(Debug)]
pub struct SleepInhibitor {
    enabled: bool,
    active: bool,
    platform: imp::PlatformSleepInhibitor,
}

impl SleepInhibitor {
    pub fn new(enabled: bool) -> Self {
        Self {
            enabled,
            active: false,
            platform: imp::PlatformSleepInhibitor::new(),
        }
    }

    pub fn set_enabled(&mut self, enabled: bool) {
        self.enabled = enabled;
        self.reconcile();
    }

    pub fn set_active(&mut self, active: bool) {
        self.active = active;
        self.reconcile();
    }

    pub fn is_active(&self) -> bool {
        self.active
    }

    pub fn is_engaged(&self) -> bool {
        self.enabled && self.active
    }

    fn reconcile(&mut self) {
        if self.enabled && self.active {
            self.platform.acquire();
        } else {
            self.platform.release();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::SleepInhibitor;

    #[test]
    fn sleep_inhibitor_toggles_cleanly() {
        let mut inhibitor = SleepInhibitor::new(true);
        assert!(!inhibitor.is_engaged());
        inhibitor.set_active(true);
        assert!(inhibitor.is_engaged());
        inhibitor.set_active(true);
        assert!(inhibitor.is_engaged());
        inhibitor.set_enabled(false);
        assert!(!inhibitor.is_engaged());
        inhibitor.set_enabled(true);
        assert!(inhibitor.is_engaged());
        inhibitor.set_active(false);
        assert!(!inhibitor.is_engaged());
    }
}
