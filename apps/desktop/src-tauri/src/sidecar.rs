//! Manages the local Python `memcanvas-server` sidecar lifecycle and port handshake.

use serde::{Deserialize, Serialize};
use std::fs::{self, OpenOptions};
use std::io::{BufRead, BufReader, Write};
#[cfg(unix)]
use std::os::unix::process::CommandExt;
#[cfg(windows)]
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Condvar, Mutex};
use std::time::{Duration, Instant};
use uuid::Uuid;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const STARTUP_TIMEOUT: Duration = Duration::from_secs(30);
const GRACEFUL_SHUTDOWN_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_SIDECAR_LOG_BYTES: u64 = 5 * 1024 * 1024;
const SHUTDOWN_ERROR: &str = "The desktop application is shutting down.";
const EXITED_ERROR: &str = "The MemCanvas engine has exited.";

#[derive(Debug, Clone, Serialize)]
pub struct ServerConnectionInfo {
    pub base_url: String,
    pub token: Option<String>,
}

#[derive(Debug, Deserialize)]
struct HandshakeFrame {
    event: String,
    host: String,
    port: u16,
    protocol: u8,
}

#[derive(Default)]
pub struct SidecarState {
    inner: Mutex<SidecarSlot>,
    ready: Condvar,
    shutting_down: AtomicBool,
}

#[derive(Default)]
enum SidecarSlot {
    #[default]
    New,
    Starting,
    Running(Sidecar),
    Failed(String),
}

impl SidecarState {
    pub fn connection(&self) -> Result<ServerConnectionInfo, String> {
        self.connection_with(Sidecar::start)
    }

    fn connection_with(
        &self,
        start: impl FnOnce() -> Result<Sidecar, String>,
    ) -> Result<ServerConnectionInfo, String> {
        let mut slot = self.inner.lock().map_err(|err| err.to_string())?;
        loop {
            if self.shutting_down.load(Ordering::Acquire) {
                return Err(SHUTDOWN_ERROR.into());
            }
            match &mut *slot {
                SidecarSlot::New => {
                    *slot = SidecarSlot::Starting;
                    drop(slot);
                    return self.finish_start(start());
                }
                SidecarSlot::Starting => {
                    slot = self.ready.wait(slot).map_err(|err| err.to_string())?;
                }
                SidecarSlot::Running(sidecar) => {
                    if let Some(child) = &mut sidecar.child {
                        if child.try_wait().map_err(|err| err.to_string())?.is_some() {
                            let dead =
                                std::mem::replace(&mut *slot, SidecarSlot::Failed(EXITED_ERROR.into()));
                            self.ready.notify_all();
                            drop(slot);
                            drop(dead);
                            return Err(EXITED_ERROR.into());
                        }
                    }
                    return Ok(sidecar.connection.clone());
                }
                SidecarSlot::Failed(error) => return Err(error.clone()),
            }
        }
    }

    pub fn restart(&self) -> Result<ServerConnectionInfo, String> {
        self.restart_with(Sidecar::start)
    }

    fn restart_with(
        &self,
        start: impl FnOnce() -> Result<Sidecar, String>,
    ) -> Result<ServerConnectionInfo, String> {
        let mut slot = self.inner.lock().map_err(|err| err.to_string())?;
        while matches!(*slot, SidecarSlot::Starting) {
            if self.shutting_down.load(Ordering::Acquire) {
                return Err(SHUTDOWN_ERROR.into());
            }
            slot = self.ready.wait(slot).map_err(|err| err.to_string())?;
        }
        if self.shutting_down.load(Ordering::Acquire) {
            return Err(SHUTDOWN_ERROR.into());
        }
        // Drop the old process outside the lock before a replacement acquires the workspace database.
        let previous = std::mem::replace(&mut *slot, SidecarSlot::Starting);
        drop(slot);
        drop(previous);
        if self.shutting_down.load(Ordering::Acquire) {
            return self.finish_start(Err(SHUTDOWN_ERROR.into()));
        }
        self.finish_start(start())
    }

    fn finish_start(&self, result: Result<Sidecar, String>) -> Result<ServerConnectionInfo, String> {
        let mut slot = self.inner.lock().map_err(|err| err.to_string())?;
        if self.shutting_down.load(Ordering::Acquire) {
            *slot = SidecarSlot::Failed(SHUTDOWN_ERROR.into());
            self.ready.notify_all();
            drop(slot);
            drop(result);
            return Err(SHUTDOWN_ERROR.into());
        }
        match result {
            Ok(sidecar) => {
                let connection = sidecar.connection.clone();
                *slot = SidecarSlot::Running(sidecar);
                self.ready.notify_all();
                Ok(connection)
            }
            Err(error) => {
                *slot = SidecarSlot::Failed(error.clone());
                self.ready.notify_all();
                Err(error)
            }
        }
    }

    pub fn shutdown(&self) {
        self.shutting_down.store(true, Ordering::Release);
        let previous = if let Ok(mut slot) = self.inner.lock() {
            let prev = std::mem::replace(&mut *slot, SidecarSlot::Failed(SHUTDOWN_ERROR.into()));
            self.ready.notify_all();
            Some(prev)
        } else {
            None
        };
        drop(previous);
    }
}

#[cfg(windows)]
mod win_job {
    use std::ffi::c_void;
    use std::os::windows::io::AsRawHandle;
    use std::process::Child;
    use std::ptr;
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };

    pub(super) struct WindowsJobGuard(HANDLE);

    // Job object kernel handles can safely be sent/shared across threads for lifetime ownership.
    unsafe impl Send for WindowsJobGuard {}
    unsafe impl Sync for WindowsJobGuard {}

    impl Drop for WindowsJobGuard {
        fn drop(&mut self) {
            unsafe {
                let _ = CloseHandle(self.0);
            }
        }
    }

    pub(super) fn assign_to_kill_on_close_job(child: &Child) -> Option<WindowsJobGuard> {
        unsafe {
            let job = CreateJobObjectW(ptr::null(), ptr::null());
            if job.is_null() {
                eprintln!(
                    "[sidecar] warning: CreateJobObjectW failed (os error: {})",
                    std::io::Error::last_os_error()
                );
                return None;
            }
            let guard = WindowsJobGuard(job);

            let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;

            let ok = SetInformationJobObject(
                guard.0,
                JobObjectExtendedLimitInformation,
                (&info as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast::<c_void>(),
                std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            );
            if ok == 0 {
                eprintln!(
                    "[sidecar] warning: SetInformationJobObject failed (os error: {})",
                    std::io::Error::last_os_error()
                );
                return None;
            }

            let process_handle = child.as_raw_handle() as HANDLE;
            if AssignProcessToJobObject(guard.0, process_handle) == 0 {
                eprintln!(
                    "[sidecar] warning: AssignProcessToJobObject failed (os error: {})",
                    std::io::Error::last_os_error()
                );
                return None;
            }

            Some(guard)
        }
    }
}

struct Sidecar {
    connection: ServerConnectionInfo,
    child: Option<Child>,
    /// Kept open so closing/killing Tauri triggers immediate stdin EOF on the Python watchdog.
    stdin_guard: Option<ChildStdin>,
    /// Ensures the OS kernel terminates the entire sidecar process tree if Tauri exits abruptly.
    #[cfg(windows)]
    _job: Option<win_job::WindowsJobGuard>,
}

impl Sidecar {
    fn start() -> Result<Self, String> {
        #[cfg(debug_assertions)]
        if let Ok(dev_url) = std::env::var("MEMCANVAS_DEV_SERVER_URL") {
            return Ok(Self {
                connection: ServerConnectionInfo {
                    base_url: dev_url,
                    token: std::env::var("MEMCANVAS_AUTH_TOKEN").ok(),
                },
                child: None,
                stdin_guard: None,
                #[cfg(windows)]
                _job: None,
            });
        }

        let session_token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
        let parent_pid = std::process::id().to_string();
        let mut cmd = if let Some(bin) = find_bundled_sidecar() {
            Command::new(bin)
        } else {
            #[cfg(debug_assertions)]
            {
                development_command()?
            }
            #[cfg(not(debug_assertions))]
            return Err("The bundled MemCanvas engine binary is missing.".into());
        };

        let stderr_stdio = open_sidecar_log()
            .map(Stdio::from)
            .unwrap_or_else(Stdio::inherit);

        cmd.args([
            "--host",
            "127.0.0.1",
            "--port",
            "0",
            "--sidecar",
            "--parent-pid",
            &parent_pid,
        ])
        .stderr(stderr_stdio);
        Self::spawn(cmd, session_token)
    }

    fn spawn(mut cmd: Command, session_token: String) -> Result<Self, String> {
        // PyInstaller and uv may launch a child of their own.
        #[cfg(unix)]
        cmd.process_group(0);
        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);
        cmd.env("MEMCANVAS_AUTH_TOKEN", &session_token)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped());
        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Failed to spawn memcanvas-server sidecar: {e}"))?;
        #[cfg(windows)]
        let job = win_job::assign_to_kill_on_close_job(&child);
        let stdin_pipe = child.stdin.take();
        let Some(stdout) = child.stdout.take() else {
            terminate(&mut child);
            return Err("Sidecar stdout pipe unavailable".into());
        };

        let (tx, rx) = mpsc::channel::<Result<HandshakeFrame, String>>();
        // Keep draining stdout in a background daemon thread even after handshake so
        // the Python process never encounters BrokenPipeError/SIGPIPE on later writes.
        std::thread::spawn(move || {
            let mut reader = BufReader::new(stdout);
            let mut line = String::new();
            let mut sent_ready = false;
            let mut log_file: Option<fs::File> = None;
            loop {
                line.clear();
                match reader.read_line(&mut line) {
                    Ok(0) => {
                        if !sent_ready {
                            let _ = tx.send(Err(
                                "memcanvas-server exited before emitting ready handshake (see ~/.memcanvas/sidecar.log)".to_string(),
                            ));
                        }
                        break;
                    }
                    Ok(_) => {
                        if !sent_ready {
                            if let Ok(frame) = serde_json::from_str::<HandshakeFrame>(line.trim()) {
                                if frame.event == "ready" {
                                    sent_ready = true;
                                    log_file = None;
                                    let _ = tx.send(Ok(frame));
                                    continue;
                                }
                            }
                            if log_file.is_none() {
                                log_file = open_sidecar_log();
                            }
                            if let Some(file) = log_file.as_mut() {
                                let _ = write!(file, "[stdout] {line}");
                                if !line.ends_with('\n') {
                                    let _ = writeln!(file);
                                }
                            } else {
                                eprint!("[sidecar stdout] {line}");
                            }
                        }
                    }
                    Err(e) => {
                        if !sent_ready {
                            let _ = tx.send(Err(format!("Failed reading sidecar handshake: {e}")));
                        }
                        break;
                    }
                }
            }
        });

        let handshake = match rx.recv_timeout(STARTUP_TIMEOUT) {
            Ok(Ok(frame))
                if frame.host == "127.0.0.1" && frame.port != 0 && frame.protocol == 1 =>
            {
                frame
            }
            Ok(Ok(_)) => {
                terminate(&mut child);
                return Err("The MemCanvas engine returned an invalid ready handshake.".into());
            }
            Ok(Err(err)) => {
                terminate(&mut child);
                return Err(err);
            }
            Err(_) => {
                terminate(&mut child);
                return Err(format!(
                    "Timed out after {}s waiting for memcanvas-server handshake (see ~/.memcanvas/sidecar.log)",
                    STARTUP_TIMEOUT.as_secs()
                ));
            }
        };

        Ok(Self {
            connection: ServerConnectionInfo {
                base_url: format!("http://{}:{}", handshake.host, handshake.port),
                token: Some(session_token),
            },
            child: Some(child),
            stdin_guard: stdin_pipe,
            #[cfg(windows)]
            _job: job,
        })
    }
}

impl Drop for Sidecar {
    fn drop(&mut self) {
        // Closing stdin triggers the Python stdin watchdog and a graceful WAL checkpoint.
        self.stdin_guard.take();
        if let Some(mut child) = self.child.take() {
            let mut reaped = false;
            let deadline = Instant::now() + GRACEFUL_SHUTDOWN_TIMEOUT;
            while Instant::now() < deadline {
                match child.try_wait() {
                    Ok(None) => std::thread::sleep(Duration::from_millis(50)),
                    Ok(Some(_)) => {
                        reaped = true;
                        break;
                    }
                    Err(_) => break,
                }
            }
            if !reaped {
                terminate(&mut child);
            }
        }
    }
}

fn terminate(child: &mut Child) {
    let reaped = matches!(child.try_wait(), Ok(Some(_)));
    #[cfg(unix)]
    if !reaped {
        // The child owns a separate process group created by spawn().
        unsafe {
            libc::kill(-(child.id() as libc::pid_t), libc::SIGKILL);
        }
    }
    #[cfg(windows)]
    {
        // Child keeps its process handle open until drop, preventing PID reuse.
        // /T cleans up orphan grandchildren even if the outer launcher exited quickly.
        let _ = Command::new("taskkill")
            .creation_flags(CREATE_NO_WINDOW)
            .args(["/PID", &child.id().to_string(), "/T", "/F"])
            .status();
    }
    if !reaped {
        let _ = child.kill();
        let _ = child.wait();
    }
}

#[cfg(debug_assertions)]
fn development_command() -> Result<Command, String> {
    let root = find_python_workspace_root().ok_or("Cannot locate the development workspace.")?;
    let mut cmd = if let Some(venv_bin) = find_venv_server(&root) {
        Command::new(venv_bin)
    } else {
        let mut uv = Command::new(find_uv_binary());
        uv.args(["run", "memcanvas-server"]);
        uv
    };
    cmd.current_dir(root);
    Ok(cmd)
}

#[cfg(debug_assertions)]
fn find_python_workspace_root() -> Option<PathBuf> {
    if let Ok(env_root) = std::env::var("MEMCANVAS_REPO_ROOT") {
        let p = PathBuf::from(env_root);
        if p.join("pyproject.toml").is_file() {
            return Some(p);
        }
    }
    let start = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    for ancestor in start.ancestors() {
        if ancestor.join("pyproject.toml").is_file() {
            return Some(ancestor.to_path_buf());
        }
    }
    None
}

#[cfg(debug_assertions)]
fn find_venv_server(root: &Path) -> Option<PathBuf> {
    let candidate = if cfg!(windows) {
        root.join(".venv")
            .join("Scripts")
            .join("memcanvas-server.exe")
    } else {
        root.join(".venv").join("bin").join("memcanvas-server")
    };
    if candidate.is_file() {
        Some(candidate)
    } else {
        None
    }
}

pub(crate) fn user_home_dir() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
}

#[cfg(debug_assertions)]
fn find_uv_binary() -> PathBuf {
    let mut candidates = vec![
        PathBuf::from("/opt/homebrew/bin/uv"),
        PathBuf::from("/usr/local/bin/uv"),
    ];
    if let Some(home) = user_home_dir() {
        candidates.push(home.join(".local/bin/uv"));
        candidates.push(home.join(".cargo/bin/uv"));
    }
    for path in candidates {
        if path.is_file() {
            return path;
        }
    }
    PathBuf::from("uv")
}

fn resolve_memharness_home_from(home: &Path, env_override: Option<std::ffi::OsString>) -> PathBuf {
    if let Some(val) = env_override {
        if !val.is_empty() {
            return PathBuf::from(val);
        }
    }
    let primary = home.join(".memharness");
    let legacy = home.join(".memcanvas");
    if primary.exists() || !legacy.exists() {
        primary
    } else {
        legacy
    }
}

fn open_sidecar_log() -> Option<fs::File> {
    let home = user_home_dir()?;
    let dir = resolve_memharness_home_from(&home, std::env::var_os("MEMHARNESS_HOME"));
    fs::create_dir_all(&dir).ok()?;
    open_sidecar_log_at(&dir.join("sidecar.log"))
}

fn open_sidecar_log_at(log_path: &Path) -> Option<fs::File> {
    let mut truncate = false;
    if let Ok(meta) = fs::metadata(log_path) {
        if meta.len() > MAX_SIDECAR_LOG_BYTES {
            let backup = log_path.with_extension("log.old");
            if fs::rename(log_path, backup).is_err() {
                truncate = true;
            }
        }
    }
    let mut opts = OpenOptions::new();
    opts.create(true).write(true);
    if truncate {
        opts.truncate(true);
    } else {
        opts.append(true);
    }
    opts.open(log_path).ok()
}

fn find_bundled_sidecar() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    find_sidecar_in(exe.parent()?)
}

fn find_sidecar_in(dir: &Path) -> Option<PathBuf> {
    let unsuffixed = "memcanvas-sidecar";
    let targeted = concat!("memcanvas-sidecar-", env!("MEMCANVAS_TARGET_TRIPLE"));
    let ext = std::env::consts::EXE_SUFFIX;
    let mut locations = vec![dir.to_path_buf(), dir.join("Resources")];
    if let Some(parent) = dir.parent() {
        locations.push(parent.join("Resources"));
    }
    locations
        .into_iter()
        .flat_map(|location| {
            [
                location.join(format!("{unsuffixed}{ext}")),
                location.join(format!("{targeted}{ext}")),
                location.join(unsuffixed).join(format!("{unsuffixed}{ext}")),
                location.join(targeted).join(format!("{unsuffixed}{ext}")),
            ]
        })
        .find(|candidate| candidate.is_file())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_ready_handshake_frame() {
        let raw = r#"{"event":"ready","host":"127.0.0.1","port":48765,"protocol":1}"#;
        let frame: HandshakeFrame = serde_json::from_str(raw).expect("valid handshake json");
        assert_eq!(frame.event, "ready");
        assert_eq!(frame.host, "127.0.0.1");
        assert_eq!(frame.port, 48765);
    }

    #[cfg(unix)]
    #[test]
    fn restart_reaps_previous_process_and_publishes_new_connection() {
        fn fixture(port: u16, token: &str) -> Result<Sidecar, String> {
            let mut cmd = Command::new("/bin/sh");
            cmd.args([
                "-c",
                r#"printf '{"event":"ready","host":"127.0.0.1","port":%s,"protocol":1}\n' "$1"; read -r line"#,
                "sidecar-fixture",
                &port.to_string(),
            ]);
            Sidecar::spawn(cmd, token.into())
        }

        let state = SidecarState::default();
        let first = state.restart_with(|| fixture(40001, "first")).unwrap();
        let previous_pid = match &*state.inner.lock().unwrap() {
            SidecarSlot::Running(instance) => instance.child.as_ref().unwrap().id(),
            _ => panic!("expected a running sidecar"),
        };
        let second = state
            .restart_with(|| {
                let alive = unsafe { libc::kill(previous_pid as libc::pid_t, 0) } == 0;
                assert!(!alive);
                fixture(40002, "second")
            })
            .unwrap();
        assert_ne!(first.base_url, second.base_url);
        assert_ne!(first.token, second.token);
        assert_eq!(state.connection().unwrap().token, second.token);
        assert!(state
            .restart_with(|| Err("handshake failed".into()))
            .is_err());
        assert_eq!(state.connection().unwrap_err(), "handshake failed");
        assert!(state.restart_with(|| fixture(40003, "third")).is_ok());
    }

    #[cfg(unix)]
    #[test]
    fn shutdown_during_start_does_not_block_and_terminates_late_sidecar() {
        use std::sync::Arc;

        let state = Arc::new(SidecarState::default());
        let (entered_tx, entered_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel();
        let spawned_pid = Arc::new(Mutex::new(None));

        let worker_state = Arc::clone(&state);
        let worker_pid = Arc::clone(&spawned_pid);
        let handle = std::thread::spawn(move || {
            worker_state.connection_with(|| {
                entered_tx.send(()).unwrap();
                release_rx.recv().unwrap();
                let mut cmd = Command::new("/bin/sh");
                cmd.args([
                    "-c",
                    r#"printf '{"event":"ready","host":"127.0.0.1","port":40011,"protocol":1}\n'; read -r line"#,
                ]);
                let sidecar = Sidecar::spawn(cmd, "late".into())?;
                *worker_pid.lock().unwrap() = sidecar.child.as_ref().map(Child::id);
                Ok(sidecar)
            })
        });

        entered_rx.recv_timeout(Duration::from_secs(2)).unwrap();
        let shutdown_started = Instant::now();
        state.shutdown();
        assert!(
            shutdown_started.elapsed() < Duration::from_secs(1),
            "shutdown blocked on in-flight startup"
        );

        release_tx.send(()).unwrap();
        let result = handle.join().unwrap();
        assert_eq!(result.unwrap_err(), SHUTDOWN_ERROR);
        let pid = spawned_pid.lock().unwrap().expect("late sidecar pid");
        let alive = unsafe { libc::kill(pid as libc::pid_t, 0) } == 0;
        assert!(!alive, "late-starting sidecar must be terminated immediately");
    }

    #[cfg(unix)]
    #[test]
    fn connection_transitions_running_to_failed_when_child_exits() {
        let state = SidecarState::default();
        let info = state
            .connection_with(|| {
                let mut cmd = Command::new("/bin/sh");
                cmd.args([
                    "-c",
                    r#"printf '{"event":"ready","host":"127.0.0.1","port":40012,"protocol":1}\n'; exit 1"#,
                ]);
                Sidecar::spawn(cmd, "ephemeral".into())
            })
            .unwrap();
        assert_eq!(info.base_url, "http://127.0.0.1:40012");

        let pid = match &*state.inner.lock().unwrap() {
            SidecarSlot::Running(instance) => instance.child.as_ref().unwrap().id(),
            _ => panic!("expected a running sidecar"),
        };
        let deadline = Instant::now() + Duration::from_secs(2);
        while Instant::now() < deadline {
            if let Ok(mut slot) = state.inner.lock() {
                if let SidecarSlot::Running(instance) = &mut *slot {
                    if matches!(instance.child.as_mut().unwrap().try_wait(), Ok(Some(_))) {
                        break;
                    }
                }
            }
            std::thread::sleep(Duration::from_millis(20));
        }

        assert_eq!(state.connection().unwrap_err(), EXITED_ERROR);
        assert!(matches!(
            &*state.inner.lock().unwrap(),
            SidecarSlot::Failed(err) if err == EXITED_ERROR
        ));
        assert_eq!(state.connection().unwrap_err(), EXITED_ERROR);
        let alive = unsafe { libc::kill(pid as libc::pid_t, 0) } == 0;
        assert!(!alive);
    }

    #[test]
    fn rotates_sidecar_log_over_five_mb() {
        let root = std::env::temp_dir().join(Uuid::new_v4().to_string());
        fs::create_dir_all(&root).unwrap();
        let log_path = root.join("sidecar.log");
        let backup_path = root.join("sidecar.log.old");
        let oversized = fs::File::create(&log_path).unwrap();
        oversized.set_len(MAX_SIDECAR_LOG_BYTES + 1).unwrap();
        drop(oversized);

        let mut file = open_sidecar_log_at(&log_path).expect("rotated log file");
        writeln!(file, "fresh").unwrap();
        drop(file);

        assert!(backup_path.is_file());
        assert_eq!(fs::read_to_string(&log_path).unwrap(), "fresh\n");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn finds_targeted_sidecar_in_bundle_resources() {
        let root = std::env::temp_dir().join(Uuid::new_v4().to_string());
        let dir = root.join("MacOS");
        let resources = root.join("Resources");
        fs::create_dir_all(&dir).expect("executable directory");
        fs::create_dir_all(&resources).expect("resources directory");
        let base = format!("memcanvas-sidecar{}", std::env::consts::EXE_SUFFIX);
        let targeted = resources.join(format!(
            "memcanvas-sidecar-{}{}",
            env!("MEMCANVAS_TARGET_TRIPLE"),
            std::env::consts::EXE_SUFFIX
        ));
        assert!(find_sidecar_in(&dir).is_none());
        fs::write(&targeted, "").expect("targeted fixture");
        assert_eq!(find_sidecar_in(&dir), Some(targeted));
        let adjacent = dir.join(base);
        fs::write(&adjacent, "").expect("adjacent fixture");
        assert_eq!(find_sidecar_in(&dir), Some(adjacent));
        fs::remove_dir_all(root).expect("remove test fixture");
    }

    #[test]
    fn resolves_memharness_home_with_legacy_fallback() {
        let root = std::env::temp_dir().join(Uuid::new_v4().to_string());
        let home = root.join("home");
        let override_dir = root.join("override");
        fs::create_dir_all(&home).unwrap();
        let primary = home.join(".memharness");
        let legacy = home.join(".memcanvas");

        assert_eq!(resolve_memharness_home_from(&home, None), primary);
        fs::create_dir_all(&legacy).unwrap();
        assert_eq!(resolve_memharness_home_from(&home, None), legacy);
        fs::create_dir_all(&primary).unwrap();
        assert_eq!(resolve_memharness_home_from(&home, None), primary);
        assert_eq!(
            resolve_memharness_home_from(&home, Some(std::ffi::OsString::from(""))),
            primary
        );
        assert_eq!(
            resolve_memharness_home_from(&home, Some(override_dir.as_os_str().to_os_string())),
            override_dir
        );
        fs::remove_dir_all(root).unwrap();
    }
}
