//! Client for the installed Codex app-server v2 (stdio JSONL).
//! See openai/codex codex-rs/app-server-protocol/src/protocol/common.rs.
//! One child per active turn. Codex owns thread persistence and authentication.
use serde_json::{json, Value};
use std::{path::Path, process::Stdio, time::Duration};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::{ChildStdin, Command},
    sync::mpsc,
    time::{timeout, Instant},
};

pub enum Control {
    Stop,
    Steer(String),
    Decide(Value, bool),
}

async fn write(input: &mut ChildStdin, msg: Value) -> Result<(), String> {
    let mut data = msg.to_string().into_bytes();
    data.push(b'\n');
    timeout(Duration::from_secs(5), input.write_all(&data))
        .await
        .map_err(|_| "Codex stopped responding")?
        .map_err(|e| e.to_string())
}

pub async fn run(
    mut cmd: Command,
    cwd: &str,
    thread: Option<String>,
    text: String,
    mut controls: mpsc::Receiver<Control>,
    emit: impl Fn(Value) -> Result<(), String>,
) -> Result<(), String> {
    if !Path::new(cwd).is_dir() {
        return Err("Worktree is no longer available".into());
    }
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    let mut child = cmd
        .arg("app-server")
        .current_dir(cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| format!("Cannot launch Codex: {e}"))?;
    let mut input = child.stdin.take().ok_or("Missing Codex input")?;
    let mut lines = BufReader::new(child.stdout.take().ok_or("Missing Codex output")?).lines();
    enum Input {
        Control(Option<Control>),
        Line(std::io::Result<Option<String>>),
    }
    let result: Result<(), String> = async {
        write(&mut input,json!({"id":1,"method":"initialize","params":{"clientInfo":{"name":"keel","version":env!("CARGO_PKG_VERSION")}}})).await?;
        let mut tid = String::new();
        let mut turn = String::new();
        let mut pending = Vec::new();
        let mut steering = false;
        let mut stopping = false;
        let mut failure = None;
        let mut deadline = Some(Instant::now()+Duration::from_secs(45));
        let prompt = |s:&str|json!([{"type":"text","text":s,"text_elements":[]}]);
        loop {
            let event = tokio::select! {
                _ = async {if let Some(t) = deadline {tokio::time::sleep_until(t).await}}, if deadline.is_some() => {
                    return Err(if stopping {"Stopped"} else {"Codex startup timed out"}.into())
                },
                control = controls.recv() => Input::Control(control),
                line = lines.next_line() => Input::Line(line),
            };
            match event {
                Input::Control(control) => match control {
                    None => return Err("Tab closed".into()),
                    Some(Control::Stop) => {
                        if turn.is_empty(){return Err("Stopped".into())}
                        stopping = true;
                        deadline = Some(Instant::now()+Duration::from_secs(3));
                        write(&mut input,json!({"id":4,"method":"turn/interrupt","params":{"threadId":tid,"turnId":turn}})).await?;
                    }
                    Some(Control::Steer(s)) if !turn.is_empty() && !steering && !stopping => {
                        steering = true;
                        write(&mut input,json!({"id":5,"method":"turn/steer","params":{"threadId":tid,"expectedTurnId":turn,"input":prompt(&s)}})).await?;
                    }
                    Some(Control::Decide(id,accept)) => {
                        if let Some(index)=pending.iter().position(|v| v==&id){
                            pending.remove(index);
                            write(&mut input,json!({"id":id,"result":{"decision":if accept {"accept"}else{"decline"}}})).await?;
                        }
                    }
                    _ => emit(json!({"type":"rejected","text":"This turn cannot be steered."}))?,
                },
                Input::Line(line) => {
                    let raw = line.map_err(|e|e.to_string())?.ok_or("Codex disconnected. Check your installation and sign-in in Terminal Mode.")?;
                    let m:Value = serde_json::from_str(&raw).map_err(|_|"Invalid Codex output")?;
                    let p = &m["params"];
                    let id = &m["id"];
                    let method = m["method"].as_str();
                    if method.is_some() && !id.is_null(){
                        match method {
                            Some("item/commandExecution/requestApproval"|"item/fileChange/requestApproval") => {
                                pending.push(id.clone());
                                emit(json!({"type":"approval","id":id,"command":p["command"],"reason":p["reason"],"cwd":p["cwd"],"method":method}))?;
                            }
                            _ => {
                                write(&mut input,json!({"id":id,"error":{"code":-32601,"message":"Unsupported in Keel Native. Use Terminal Mode."}})).await?;
                                emit(json!({"type":"notice","text":"This request needs Terminal Mode."}))?;
                            }
                        }
                        continue;
                    }
                    if method.is_none(){
                        let err = m["error"]["message"].as_str();
                        if id==5 {
                            steering = false;
                            emit(json!({"type":if err.is_some(){"rejected"}else{"steered"},"text":err}))?;
                            continue;
                        }
                        if let Some(err)=err{return Err(err.to_owned())}
                        let r = &m["result"];
                        match id.as_u64(){
                            Some(1) => {
                                write(&mut input,json!({"method":"initialized"})).await?;
                                let mut params = json!({"cwd":cwd,"sandbox":"workspace-write","approvalPolicy":"on-request"});
                                let name = if let Some(t)=&thread {params["threadId"]=json!(t);"thread/resume"} else {"thread/start"};
                                write(&mut input,json!({"id":2,"method":name,"params":params})).await?;
                            }
                            Some(2) => {
                                tid = r["thread"]["id"].as_str().ok_or("No Codex thread")?.to_owned();
                                emit(json!({"type":"thread","id":tid}))?;
                                write(&mut input,json!({"id":3,"method":"turn/start","params":{"threadId":tid,"input":prompt(&text)}})).await?;
                            }
                            Some(3) => {turn = r["turn"]["id"].as_str().ok_or("No Codex turn")?.to_owned();}
                            _ => {}
                        }
                        continue;
                    }
                    if tid.is_empty() || p["threadId"]!=tid {continue}
                    if let Some(t)=p["turnId"].as_str(){if !turn.is_empty() && t!=turn {continue}}
                    match method {
                        Some("thread/tokenUsage/updated") => {
                            let u=&p["tokenUsage"];
                            emit(json!({"type":"usage","used":u["last"]["totalTokens"],"limit":u["modelContextWindow"]}))?;
                        }
                        Some("turn/started") => {
                            turn = p["turn"]["id"].as_str().ok_or("Invalid turn")?.to_owned();
                            if !stopping {deadline = None;emit(json!({"type":"started"}))?;}
                        }
                        Some("item/agentMessage/delta") => emit(json!({"type":"delta","text":p["delta"],"id":p["itemId"]}))?,
                        Some("item/completed") if p["item"]["type"]=="agentMessage"=>emit(json!({"type":"message","text":p["item"]["text"],"id":p["item"]["id"]}))?,
                        Some("item/started") => emit(json!({"type":"activity","text":p["item"]["type"]}))?,
                        Some("error") if p["willRetry"]!=true => failure = p["error"]["message"].as_str().map(str::to_owned),
                        Some("turn/completed") if !turn.is_empty() && p["turn"]["id"]==turn => {
                            return match p["turn"]["status"].as_str(){
                                Some("completed") if !stopping => Ok(()),
                                Some("interrupted") => Err("Stopped".into()),
                                _ if stopping => Err("Stopped".into()),
                                _ => Err(failure.unwrap_or_else(||p["turn"]["error"]["message"].as_str().unwrap_or("Codex turn failed").to_owned()))
                            }
                        }
                        _ => {}
                    }
                }
            }
        }
    }
    .await;
    drop(input);
    // Give the server time to flush the rollout before the next queued prompt resumes it.
    if timeout(Duration::from_secs(2), child.wait()).await.is_err() {
        let _ = child.kill().await;
    }
    result
}
