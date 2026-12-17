#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::path::Path;
use std::process::Command;

use engine_core::Engine;
use engine_ipc::start_ipc_server;
use engine_protocol::{AgentPreset, PromptMode, RpcResponse};
use engine_store::AppConfig;
use tempfile::tempdir;
use uuid::Uuid;

fn test_endpoint() -> String {
    let id = Uuid::new_v4().simple().to_string();
    #[cfg(windows)]
    {
        format!(r"\\.\pipe\keel-cli-e2e-{id}")
    }
    #[cfg(not(windows))]
    {
        std::env::temp_dir()
            .join(format!("keel-cli-e2e-{id}.sock"))
            .to_string_lossy()
            .into_owned()
    }
}

fn init_git_repo(dir: &Path) {
    std::fs::create_dir_all(dir).expect("mkdir");
    for args in [
        &["init"][..],
        &["config", "user.name", "Keel Test"][..],
        &["config", "user.email", "test@example.invalid"][..],
    ] {
        let out = Command::new("git")
            .arg("-C")
            .arg(dir)
            .args(args)
            .output()
            .expect("git");
        assert!(out.status.success());
    }
    std::fs::write(dir.join("README.md"), "# cli e2e\n").expect("write");
    assert!(Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(["add", "README.md"])
        .output()
        .expect("git add")
        .status
        .success());
    assert!(Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(["commit", "-m", "init"])
        .output()
        .expect("git commit")
        .status
        .success());
}

async fn run_keel(endpoint: String, args: Vec<String>) -> String {
    tokio::task::spawn_blocking(move || {
        let bin = env!("CARGO_BIN_EXE_keel");
        let out = Command::new(bin)
            .arg("--endpoint")
            .arg(&endpoint)
            .arg("--json")
            .args(&args)
            .output()
            .expect("run keel binary");
        assert!(
            out.status.success(),
            "keel {:?} failed: stderr={}",
            args,
            String::from_utf8_lossy(&out.stderr)
        );
        String::from_utf8_lossy(&out.stdout).into_owned()
    })
    .await
    .expect("join blocking cli")
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn cli_reserves_and_releases_project_files_through_ipc() {
    let tmp = tempdir().unwrap();
    let engine =
        Engine::with_paths(AppConfig::default(), None, tmp.path().join("worktrees")).unwrap();
    let project = engine.add_project(tmp.path().into()).unwrap();
    let wt = engine.list_worktrees(Some(&project.id)).unwrap().remove(0);
    let term = engine
        .spawn_terminal(Some(wt.id.clone()), None, None, 80, 24, None)
        .unwrap();
    let ep = test_endpoint();
    let _server = start_ipc_server(engine.clone(), Some(ep.clone())).unwrap();
    for action in ["acquire", "list", "release"] {
        let mut args = vec![
            "lock".into(),
            "--session".into(),
            term.id.clone(),
            action.into(),
        ];
        if action != "list" {
            args.push("new file.txt".into());
        }
        let json = run_keel(ep.clone(), args).await;
        let RpcResponse::FileLocks { locks } = serde_json::from_str(&json).unwrap() else {
            panic!("unexpected lock response {json}");
        };
        if action == "release" {
            assert!(locks.is_empty());
        } else {
            assert_eq!(locks.len(), 1);
            assert_eq!(locks[0].path, "new file.txt");
            assert_eq!(locks[0].session_id.as_ref(), Some(&term.id));
            assert!(engine
                .write_file(&wt.id, "new file.txt", "collision")
                .is_err());
        }
    }
    engine.close_terminal(&term.id).unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn cli_creates_worktree_launches_agent_and_reads_output_from_live_engine() {
    let tmp = tempdir().expect("tempdir");
    let repo = tmp.path().join("cli-repo");
    init_git_repo(&repo);

    let script = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../tests/fixtures/fake_agent.mjs")
        .canonicalize()
        .expect("fake_agent.mjs");
    let mut env = std::collections::BTreeMap::new();
    env.insert("KEEL_FAKE_MODE".into(), "oneshot".into());

    let cfg = AppConfig {
        agent_presets: vec![AgentPreset {
            id: "mock-cli".into(),
            name: "Mock CLI".into(),
            command: "node".into(),
            args: vec![script.to_string_lossy().into_owned()],
            launch_mode: None,
            env,
            icon: "cpu".into(),
            prompt_mode: PromptMode::Positional,
            prompt_flag: None,
            resume_args: vec![],
            yolo_args: vec![],
            working_patterns: vec!["Thinking".into()],
            needs_input_patterns: vec![],
            done_patterns: vec![],
        }],
        ..Default::default()
    };

    let engine = Engine::with_paths(
        cfg,
        Some(&tmp.path().join("state.sqlite")),
        tmp.path().join("worktrees"),
    )
    .expect("engine");
    let proj = engine.add_project(repo).expect("add project");

    let ep = test_endpoint();
    let _server = start_ipc_server(engine.clone(), Some(ep.clone())).expect("ipc server");

    // 1. `keel status`
    let status_out = run_keel(ep.clone(), vec!["status".into()]).await;
    let status_resp: RpcResponse = serde_json::from_str(&status_out).expect("parse status");
    assert!(matches!(status_resp, RpcResponse::Status { .. }));

    // 2. `keel worktree create feat/from-cli --project <id>`
    let wt_out = run_keel(
        ep.clone(),
        vec![
            "worktree".into(),
            "create".into(),
            "feat/from-cli".into(),
            "--project".into(),
            proj.id.clone(),
            "--label".into(),
            "CLI WT".into(),
        ],
    )
    .await;
    let wt_resp: RpcResponse = serde_json::from_str(&wt_out).expect("parse worktree create");
    let wt = match wt_resp {
        RpcResponse::WorktreeCreated { worktree } => worktree,
        other => panic!("unexpected response: {other:?}"),
    };

    // 3. `keel agent launch <wt_id> mock-cli --prompt cli-task`
    let launch_out = run_keel(
        ep.clone(),
        vec![
            "agent".into(),
            "launch".into(),
            wt.id.clone(),
            "mock-cli".into(),
            "--prompt".into(),
            "cli-task".into(),
        ],
    )
    .await;
    let launch_resp: RpcResponse = serde_json::from_str(&launch_out).expect("parse agent launch");
    let session = match launch_resp {
        RpcResponse::AgentLaunched { session } => session,
        other => panic!("unexpected response: {other:?}"),
    };

    // 4. `keel term read <session_id>`
    let mut output_seen = false;
    for _ in 0..30 {
        let read_out = run_keel(
            ep.clone(),
            vec!["term".into(), "read".into(), session.id.clone()],
        )
        .await;
        let read_resp: RpcResponse = serde_json::from_str(&read_out).expect("parse term read");
        if let RpcResponse::TermOutput { text, .. } = read_resp {
            if text.contains("Thinking through step 1") {
                output_seen = true;
                break;
            }
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    assert!(output_seen, "CLI term read did not observe agent output");

    // 5. `keel worktree delete <wt_id> --force`
    let del_out = run_keel(
        ep.clone(),
        vec![
            "worktree".into(),
            "delete".into(),
            wt.id.clone(),
            "--force".into(),
        ],
    )
    .await;
    let del_resp: RpcResponse = serde_json::from_str(&del_out).expect("parse wt delete");
    assert!(matches!(del_resp, RpcResponse::WorktreeDeleted { .. }));
}
