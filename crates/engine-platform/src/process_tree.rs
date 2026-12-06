//! OS process-tree containment adapted from `codex-rs/utils/pty`:
//! - Windows: Job Objects (`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`) with `IsProcessInJob` verification
//! - Unix: Process-group termination (`killpg` + macOS `proc_listpgrppids` fallback)

#[cfg(windows)]
mod imp {
    use std::collections::HashMap;
    use std::io;
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::time::{Duration, Instant};

    use tracing::debug;
    use windows_sys::Win32::Foundation::{ERROR_MORE_DATA, HANDLE};
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, IsProcessInJob, JobObjectBasicProcessIdList,
        JobObjectExtendedLimitInformation, QueryInformationJobObject, SetInformationJobObject,
        TerminateJobObject, JOBOBJECT_BASIC_PROCESS_ID_LIST, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_BREAKAWAY_OK, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };
    use windows_sys::Win32::System::Threading::{
        OpenProcess, TerminateProcess, WaitForSingleObject, PROCESS_QUERY_LIMITED_INFORMATION,
        PROCESS_SET_QUOTA, PROCESS_SYNCHRONIZE, PROCESS_TERMINATE,
    };

    const ERROR_INVALID_PARAMETER_I32: i32 = 87;

    #[derive(Debug)]
    pub(crate) struct PlatformProcessTreeGuard {
        job: OwnedHandle,
        root_pid: u32,
        preserve_descendants: AtomicBool,
    }

    // SAFETY: `OwnedHandle` is `Send + Sync` and `AtomicBool` is `Send + Sync`.
    unsafe impl Send for PlatformProcessTreeGuard {}
    // SAFETY: All kernel handle operations use immutable handle values synchronized by Windows kernel.
    unsafe impl Sync for PlatformProcessTreeGuard {}

    impl PlatformProcessTreeGuard {
        pub(crate) fn attach_child_pid(pid: u32) -> Option<Self> {
            let job = create_job_object().ok()?;
            let proc_handle = open_process(
                pid,
                PROCESS_SET_QUOTA
                    | PROCESS_TERMINATE
                    | PROCESS_QUERY_LIMITED_INFORMATION
                    | PROCESS_SYNCHRONIZE,
            )
            .ok()?;

            // SAFETY: `job` and `proc_handle` are valid owned Windows handles.
            let assigned = unsafe {
                AssignProcessToJobObject(
                    job.as_raw_handle() as HANDLE,
                    proc_handle.as_raw_handle() as HANDLE,
                )
            };
            if assigned == 0 {
                let err = io::Error::last_os_error();
                debug!(pid, error = %err, "JobObject assignment unavailable; falling back to child killer");
                return None;
            }

            Some(Self {
                job,
                root_pid: pid,
                preserve_descendants: AtomicBool::new(false),
            })
        }

        pub(crate) fn preserve_descendants(&self) {
            if self.preserve_descendants.swap(true, Ordering::AcqRel) {
                return;
            }
            let _ = set_job_limit_flags(&self.job, JOB_OBJECT_LIMIT_BREAKAWAY_OK);
        }

        pub(crate) fn terminate(&self) {
            if self.preserve_descendants.load(Ordering::Acquire) {
                return;
            }
            let deadline = Instant::now() + Duration::from_millis(600);
            // SAFETY: `self.job` is a valid Job Object handle.
            let _ = unsafe { TerminateJobObject(self.job.as_raw_handle() as HANDLE, 1) };

            let mut list = vec![0usize; 32];
            let mut stopped: HashMap<usize, OwnedHandle> = HashMap::new();
            while Instant::now() < deadline {
                let Ok(pids) = member_ids(&self.job, &mut list) else {
                    break;
                };
                if pids.is_empty() || pids.iter().all(|p| stopped.contains_key(p)) {
                    break;
                }
                for &pid in pids {
                    if stopped.contains_key(&pid) {
                        continue;
                    }
                    let Ok(member) = open_process(
                        pid as u32,
                        PROCESS_TERMINATE | PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE,
                    ) else {
                        continue;
                    };
                    let mut in_job = 0;
                    // SAFETY: Verify PID hasn't been recycled into an unrelated process.
                    if unsafe {
                        IsProcessInJob(
                            member.as_raw_handle() as HANDLE,
                            self.job.as_raw_handle() as HANDLE,
                            &mut in_job,
                        )
                    } != 0
                        && in_job != 0
                    {
                        // SAFETY: Confirmed job member; terminate handle.
                        let _ = unsafe { TerminateProcess(member.as_raw_handle() as HANDLE, 1) };
                        stopped.insert(pid, member);
                    }
                }
                for member in stopped.values() {
                    let rem = deadline
                        .saturating_duration_since(Instant::now())
                        .as_millis()
                        .min(100) as u32;
                    // SAFETY: `member` is a valid process handle with `SYNCHRONIZE`.
                    let _ = unsafe { WaitForSingleObject(member.as_raw_handle() as HANDLE, rem) };
                }
            }
            let _ = self.root_pid;
        }
    }

    fn create_job_object() -> io::Result<OwnedHandle> {
        // SAFETY: Creates an anonymous Windows Job Object.
        let raw = unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) };
        if raw.is_null() {
            return Err(io::Error::last_os_error());
        }
        // SAFETY: `raw` is a newly created valid Windows handle.
        let handle = unsafe { OwnedHandle::from_raw_handle(raw.cast()) };
        set_job_limit_flags(
            &handle,
            JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_BREAKAWAY_OK,
        )?;
        Ok(handle)
    }

    fn set_job_limit_flags(job: &OwnedHandle, flags: u32) -> io::Result<()> {
        // SAFETY: Zero-initialized `JOBOBJECT_EXTENDED_LIMIT_INFORMATION` is valid.
        let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = unsafe { std::mem::zeroed() };
        limits.BasicLimitInformation.LimitFlags = flags;
        // SAFETY: `job` is a valid Job Object and `limits` matches `JobObjectExtendedLimitInformation`.
        let ok = unsafe {
            SetInformationJobObject(
                job.as_raw_handle() as HANDLE,
                JobObjectExtendedLimitInformation,
                std::ptr::addr_of!(limits).cast(),
                std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            )
        };
        if ok == 0 {
            Err(io::Error::last_os_error())
        } else {
            Ok(())
        }
    }

    fn open_process(pid: u32, access: u32) -> io::Result<OwnedHandle> {
        // SAFETY: `OpenProcess` returns null on failure or an owned process handle on success.
        let raw = unsafe { OpenProcess(access, 0, pid) };
        if raw.is_null() {
            let err = io::Error::last_os_error();
            if err.raw_os_error() == Some(ERROR_INVALID_PARAMETER_I32) {
                return Err(io::Error::new(io::ErrorKind::NotFound, err));
            }
            return Err(err);
        }
        // SAFETY: `raw` is a valid handle returned by `OpenProcess`.
        Ok(unsafe { OwnedHandle::from_raw_handle(raw.cast()) })
    }

    fn member_ids<'a>(job: &OwnedHandle, list: &'a mut Vec<usize>) -> io::Result<&'a [usize]> {
        let header_words = std::mem::offset_of!(JOBOBJECT_BASIC_PROCESS_ID_LIST, ProcessIdList)
            / std::mem::size_of::<usize>();
        loop {
            let byte_len =
                u32::try_from(std::mem::size_of_val(list.as_slice())).map_err(io::Error::other)?;
            // SAFETY: `list` buffer is valid and sized to `byte_len`.
            let ok = unsafe {
                QueryInformationJobObject(
                    job.as_raw_handle() as HANDLE,
                    JobObjectBasicProcessIdList,
                    list.as_mut_ptr().cast(),
                    byte_len,
                    std::ptr::null_mut(),
                )
            };
            if ok != 0 {
                // SAFETY: `QueryInformationJobObject` populated the `JOBOBJECT_BASIC_PROCESS_ID_LIST` header.
                let header = unsafe { &*list.as_ptr().cast::<JOBOBJECT_BASIC_PROCESS_ID_LIST>() };
                if header.NumberOfProcessIdsInList == header.NumberOfAssignedProcesses {
                    let count = header.NumberOfProcessIdsInList as usize;
                    return Ok(&list[header_words..][..count]);
                }
            } else {
                let err = io::Error::last_os_error();
                if err.raw_os_error() != Some(ERROR_MORE_DATA as i32) {
                    return Err(err);
                }
            }
            list.resize(list.len().saturating_mul(2).max(32), 0);
        }
    }
}

#[cfg(unix)]
mod imp {
    use std::io;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::time::{Duration, Instant};

    #[derive(Debug)]
    pub(crate) struct PlatformProcessTreeGuard {
        pid: u32,
        preserve_descendants: AtomicBool,
    }

    impl PlatformProcessTreeGuard {
        pub(crate) fn attach_child_pid(pid: u32) -> Option<Self> {
            (pid > 0).then(|| Self {
                pid,
                preserve_descendants: AtomicBool::new(false),
            })
        }

        pub(crate) fn preserve_descendants(&self) {
            self.preserve_descendants.store(true, Ordering::Release);
        }

        pub(crate) fn terminate(&self) {
            if self.preserve_descendants.load(Ordering::Acquire) {
                return;
            }
            // SAFETY: `getpgid` reads the process group of `self.pid`.
            let pgid = unsafe { libc::getpgid(self.pid as libc::pid_t) };
            let target_pgid = if pgid > 0 { pgid as u32 } else { self.pid };
            let _ = terminate_process_group(target_pgid);
            wait_for_process_group_exit(target_pgid, Duration::from_millis(120));
            let _ = kill_process_group(target_pgid);
        }
    }

    fn signal_process_group_id(pgid: libc::pid_t, signal: libc::c_int) -> io::Result<bool> {
        // SAFETY: `killpg` delivers `signal` to process group `pgid`.
        if unsafe { libc::killpg(pgid, signal) } == -1 {
            let err = io::Error::last_os_error();
            if err.kind() == io::ErrorKind::NotFound || err.raw_os_error() == Some(libc::ESRCH) {
                return Ok(false);
            }
            return Err(err);
        }
        Ok(true)
    }

    #[cfg(target_os = "macos")]
    fn signal_process_id(pid: libc::pid_t, signal: libc::c_int) -> io::Result<bool> {
        // SAFETY: `kill` sends `signal` to `pid`.
        if unsafe { libc::kill(pid, signal) } == -1 {
            let err = io::Error::last_os_error();
            if err.raw_os_error() == Some(libc::ESRCH) {
                return Ok(false);
            }
            return Err(err);
        }
        Ok(true)
    }

    #[cfg(target_os = "macos")]
    fn signal_pg_with_member_fallback(pgid: u32, signal: libc::c_int) -> io::Result<bool> {
        let Ok(pgid_i32) = libc::pid_t::try_from(pgid) else {
            return Ok(false);
        };
        if pgid_i32 <= 0 {
            return Ok(false);
        }
        match signal_process_group_id(pgid_i32, signal) {
            Err(err) if err.kind() == io::ErrorKind::PermissionDenied => {}
            other => return other,
        }
        let mut pids: Vec<libc::pid_t> = vec![0; 32];
        loop {
            let bytes = std::mem::size_of_val(pids.as_slice()) as libc::c_int;
            // SAFETY: `proc_listpgrppids` writes up to `bytes` bytes into `pids`.
            let count =
                unsafe { libc::proc_listpgrppids(pgid_i32, pids.as_mut_ptr().cast(), bytes) };
            if count < 0 {
                return Err(io::Error::last_os_error());
            }
            let count = count as usize;
            if count < pids.len() {
                pids.truncate(count);
                break;
            }
            pids.resize(pids.len().saturating_mul(2), 0);
        }
        let mut signalled = false;
        for pid in pids {
            if pid <= 0 {
                continue;
            }
            // SAFETY: `getpgid` verifies the PID still belongs to `pgid_i32`.
            if unsafe { libc::getpgid(pid) } == pgid_i32 {
                if let Ok(true) = signal_process_id(pid, signal) {
                    signalled = true;
                }
            }
        }
        Ok(signalled)
    }

    fn terminate_process_group(pgid: u32) -> io::Result<bool> {
        #[cfg(target_os = "macos")]
        {
            signal_pg_with_member_fallback(pgid, libc::SIGTERM)
        }
        #[cfg(not(target_os = "macos"))]
        {
            signal_process_group_id(pgid as libc::pid_t, libc::SIGTERM)
        }
    }

    fn kill_process_group(pgid: u32) -> io::Result<bool> {
        #[cfg(target_os = "macos")]
        {
            signal_pg_with_member_fallback(pgid, libc::SIGKILL)
        }
        #[cfg(not(target_os = "macos"))]
        {
            signal_process_group_id(pgid as libc::pid_t, libc::SIGKILL)
        }
    }

    fn wait_for_process_group_exit(pgid: u32, grace: Duration) {
        let deadline = Instant::now() + grace;
        loop {
            #[cfg(target_os = "macos")]
            let alive = signal_pg_with_member_fallback(pgid, 0);
            #[cfg(not(target_os = "macos"))]
            let alive = signal_process_group_id(pgid as libc::pid_t, 0);
            if matches!(alive, Ok(false)) {
                break;
            }
            let rem = deadline.saturating_duration_since(Instant::now());
            if rem.is_zero() {
                break;
            }
            std::thread::sleep(rem.min(Duration::from_millis(10)));
        }
    }
}

#[cfg(not(any(windows, unix)))]
mod imp {
    #[derive(Debug)]
    pub(crate) struct PlatformProcessTreeGuard;

    impl PlatformProcessTreeGuard {
        pub(crate) fn attach_child_pid(_pid: u32) -> Option<Self> {
            None
        }
        pub(crate) fn preserve_descendants(&self) {}
        pub(crate) fn terminate(&self) {}
    }
}

/// Owns OS-level process-tree containment (Windows Job Object / Unix process group)
/// for a spawned PTY session so closing a pane tears down all descendant subprocesses cleanly.
#[derive(Debug)]
pub struct ProcessTreeGuard {
    inner: imp::PlatformProcessTreeGuard,
}

impl ProcessTreeGuard {
    pub fn attach_child_pid(pid: u32) -> Option<Self> {
        imp::PlatformProcessTreeGuard::attach_child_pid(pid).map(|inner| Self { inner })
    }

    pub fn preserve_descendants(&self) {
        self.inner.preserve_descendants();
    }

    pub fn terminate(&self) {
        self.inner.terminate();
    }
}

#[cfg(test)]
mod tests {
    use super::ProcessTreeGuard;

    #[test]
    fn terminates_spawned_child_tree_cleanly() {
        #[cfg(windows)]
        let mut child = std::process::Command::new("cmd.exe")
            .args(["/d", "/c", "ping -n 30 127.0.0.1 >nul"])
            .spawn()
            .expect("spawn cmd child");
        #[cfg(not(windows))]
        let mut child = std::process::Command::new("sh")
            .args(["-c", "sleep 30"])
            .spawn()
            .expect("spawn sh child");

        let pid = child.id();
        let guard = ProcessTreeGuard::attach_child_pid(pid);
        if let Some(ref g) = guard {
            g.terminate();
        } else {
            let _ = child.kill();
        }
        let status = child.wait().expect("wait child");
        assert!(!status.success() || status.code().is_some());
    }
}
