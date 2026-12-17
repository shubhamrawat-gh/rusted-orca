#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::process::Command;
use std::thread;
use std::time::Duration;

use serde_json::Value;

const API_KEY: &str = "fixture-very-secret-provider-key";

fn read_request(stream: &mut TcpStream) -> (String, String, Vec<u8>) {
    stream
        .set_read_timeout(Some(Duration::from_secs(5)))
        .unwrap();
    let mut reader = BufReader::new(stream);
    let mut first = String::new();
    reader.read_line(&mut first).unwrap();
    let mut headers = String::new();
    loop {
        let mut line = String::new();
        assert_ne!(reader.read_line(&mut line).unwrap(), 0, "truncated request");
        if line == "\r\n" {
            break;
        }
        headers.push_str(&line);
    }
    let size = headers
        .lines()
        .find_map(|line| {
            let (name, value) = line.split_once(':')?;
            name.eq_ignore_ascii_case("content-length")
                .then(|| value.trim().parse().unwrap())
        })
        .unwrap_or(0);
    let mut body = vec![0; size];
    reader.read_exact(&mut body).unwrap();
    (first, headers, body)
}

fn serve(
    listener: TcpListener,
    response: impl FnOnce(TcpStream) + Send + 'static,
) -> thread::JoinHandle<()> {
    listener.set_nonblocking(true).unwrap();
    thread::spawn(move || {
        let deadline = std::time::Instant::now() + Duration::from_secs(10);
        loop {
            match listener.accept() {
                Ok((stream, _)) => {
                    stream.set_nonblocking(false).unwrap();
                    return response(stream);
                }
                Err(error)
                    if error.kind() == std::io::ErrorKind::WouldBlock
                        && std::time::Instant::now() < deadline =>
                {
                    thread::sleep(Duration::from_millis(10));
                }
                Err(error) => panic!("mock provider did not accept a connection: {error}"),
            }
        }
    })
}

fn mock() -> (TcpListener, tempfile::TempDir, Command) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("providers.toml");
    std::fs::write(
        &path,
        format!(
            r#"
        refresh_catalog = false

        [providers.fixture]
        base_url = "http://{}/v1"
        api_key_env = "KEEL_TEST_FIXTURE_KEY"
        include_usage = true

        [providers.fixture.models]
        "vendor/smoke" = "Smoke model"
    "#,
            listener.local_addr().unwrap()
        ),
    )
    .unwrap();
    let mut command = Command::new(env!("CARGO_BIN_EXE_keel"));
    command
        .env("KEEL_PROVIDER_CONFIG", path)
        .env("KEEL_TEST_FIXTURE_KEY", API_KEY);
    (listener, dir, command)
}

#[test]
fn run_retries_then_streams_versioned_events_and_redacts_split_key() {
    let (listener, _dir, mut keel) = mock();
    let retry_listener = listener.try_clone().unwrap();
    let server = serve(listener, move |mut stream| {
        let (request, headers, body) = read_request(&mut stream);
        assert_eq!(request, "POST /v1/chat/completions HTTP/1.1\r\n");
        assert!(headers.contains(&format!("Bearer {API_KEY}")));
        let body: Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(body["model"], "vendor/smoke");
        assert_eq!(body["messages"][0]["content"], "hello");
        assert_eq!(body["stream_options"]["include_usage"], true);
        stream.write_all(b"HTTP/1.1 429 Too Many Requests\r\nRetry-After: 0\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").unwrap();
        drop(stream);

        retry_listener.set_nonblocking(false).unwrap();
        let (mut stream, _) = retry_listener.accept().unwrap();
        let (request, _, _) = read_request(&mut stream);
        assert_eq!(request, "POST /v1/chat/completions HTTP/1.1\r\n");
        let events = concat!(
            "data: {\"choices\":[{\"delta\":{\"content\":\"hello fixture-very-\"}}]}\r\n\r\n",
            "data: {\"choices\":[{\"delta\":{\"content\":\"secret-provider-key\"}}]}\r\n\r\n",
            "data: {\"choices\":[{\"delta\":{\"reasoning_content\":\"thinking\"},\"finish_reason\":\"stop\"}]}\r\n\r\n",
            "data: {\"choices\":[],\"usage\":{\"prompt_tokens\":11,\"completion_tokens\":5}}\r\n\r\n",
            "data: [DONE]\r\n\r\n"
        );
        write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", events.len()).unwrap();
        stream.write_all(events.as_bytes()).unwrap();
    });

    let output = keel
        .args(["run", "hello", "--model", "fixture/vendor/smoke", "--json"])
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    server.join().unwrap();
    let stdout = std::str::from_utf8(&output.stdout).unwrap();
    assert!(!stdout.contains("fixture-very-"));
    assert!(!stdout.contains("secret-provider-key"));
    let events: Vec<Value> = stdout
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect();
    for (index, event) in events.iter().enumerate() {
        assert_eq!(event["version"], 1);
        assert_eq!(event["position"]["sequence"], index + 1);
        assert_eq!(
            event["position"]["session_id"],
            events[0]["position"]["session_id"]
        );
    }
    let text: String = events
        .iter()
        .filter(|event| event["event"]["type"] == "text_delta")
        .filter_map(|event| event["event"]["text"].as_str())
        .collect();
    assert_eq!(text, "hello [REDACTED]");
    assert!(events
        .iter()
        .any(|event| event["event"]["type"] == "reasoning_delta"));
    assert!(events
        .iter()
        .any(|event| event["event"]["input_tokens"] == 11));
    assert_eq!(events.last().unwrap()["event"]["outcome"], "completed");
}

#[test]
fn check_uses_the_configured_endpoint_and_accepts_a_valid_model_list() {
    let (listener, _dir, mut keel) = mock();
    let server = serve(listener, |mut stream| {
        let (request, headers, _) = read_request(&mut stream);
        assert_eq!(request, "GET /v1/models HTTP/1.1\r\n");
        assert!(headers.contains(&format!("Bearer {API_KEY}")));
        stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 11\r\nConnection: close\r\n\r\n{\"data\":[]}").unwrap();
    });
    let output = keel
        .args(["models", "--check", "fixture", "--json"])
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let response: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(response["connected"], true);
    server.join().unwrap();
}

#[test]
fn provider_errors_leave_stderr_and_failed_events_free_of_credentials() {
    let (listener, _dir, mut keel) = mock();
    let server = serve(listener, |mut stream| {
        let _ = read_request(&mut stream);
        write!(
            stream,
            "HTTP/1.1 401 Unauthorized\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{API_KEY}",
            API_KEY.len()
        )
        .unwrap();
    });
    let output = keel
        .args(["run", "hello", "--model", "fixture/vendor/smoke", "--json"])
        .output()
        .unwrap();
    assert!(!output.status.success());
    let stdout = std::str::from_utf8(&output.stdout).unwrap();
    let stderr = std::str::from_utf8(&output.stderr).unwrap();
    assert!(!stdout.contains(API_KEY) && !stderr.contains(API_KEY));
    assert!(stdout.contains("\"outcome\":\"failed\"") && stderr.contains("401"));
    server.join().unwrap();
}
