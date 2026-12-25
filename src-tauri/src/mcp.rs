use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{Mutex, RwLock, Semaphore, oneshot};
use tokio::time::timeout;

use crate::security;
use crate::soundcloud::SoundCloudState;

pub const DEFAULT_MCP_PORT: u16 = 47825;
const MCP_PROTOCOL_VERSION: &str = "2025-03-26";
const MAX_HEADER_BYTES: usize = 16 * 1024;
const MAX_BODY_BYTES: usize = 4 * 1024 * 1024;
const MAX_CONCURRENT_MCP_CONNS: usize = 16;
const COMMAND_TIMEOUT: Duration = Duration::from_secs(12);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerInfo {
    pub running: bool,
    pub host: String,
    pub port: u16,
    pub url: String,
    pub require_auth: bool,
    pub token: Option<String>,
    pub protocol_version: String,
    pub last_client: Option<String>,
    pub request_count: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpCommandEvent {
    pub request_id: String,
    pub tool: String,
    pub args: Value,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpCommandReply {
    pub ok: bool,
    pub message: String,
    #[serde(default)]
    pub data: Option<Value>,
}

struct RunningMcpServer {
    port: u16,
    require_auth: bool,
    token: Option<String>,
    shutdown_tx: Option<oneshot::Sender<()>>,
}

struct McpRuntime {
    snapshot: RwLock<Value>,
    pending: Mutex<HashMap<String, oneshot::Sender<McpCommandReply>>>,
    seq: AtomicU64,
    request_count: AtomicU64,
    last_client: RwLock<Option<String>>,
    require_auth: RwLock<bool>,
    token: RwLock<Option<String>>,
}

pub struct McpState {
    runtime: Arc<McpRuntime>,
    running: Mutex<Option<RunningMcpServer>>,
}

impl McpState {
    pub fn new() -> Self {
        Self {
            runtime: Arc::new(McpRuntime {
                snapshot: RwLock::new(json!({})),
                pending: Mutex::new(HashMap::new()),
                seq: AtomicU64::new(1),
                request_count: AtomicU64::new(0),
                last_client: RwLock::new(None),
                require_auth: RwLock::new(true),
                token: RwLock::new(None),
            }),
            running: Mutex::new(None),
        }
    }

    pub async fn status(&self) -> McpServerInfo {
        let guard = self.running.lock().await;
        let last_client = self.runtime.last_client.read().await.clone();
        let request_count = self.runtime.request_count.load(Ordering::Relaxed);
        match guard.as_ref() {
            Some(s) => McpServerInfo {
                running: true,
                host: "127.0.0.1".to_string(),
                port: s.port,
                url: format!("http://127.0.0.1:{}/mcp", s.port),
                require_auth: s.require_auth,
                token: s.token.clone(),
                protocol_version: MCP_PROTOCOL_VERSION.to_string(),
                last_client,
                request_count,
            },
            None => McpServerInfo {
                running: false,
                host: "127.0.0.1".to_string(),
                port: DEFAULT_MCP_PORT,
                url: format!("http://127.0.0.1:{DEFAULT_MCP_PORT}/mcp"),
                require_auth: *self.runtime.require_auth.read().await,
                token: self.runtime.token.read().await.clone(),
                protocol_version: MCP_PROTOCOL_VERSION.to_string(),
                last_client,
                request_count,
            },
        }
    }

    pub async fn update_snapshot(&self, snapshot: Value) {
        *self.runtime.snapshot.write().await = snapshot;
    }

    pub async fn resolve_command(&self, request_id: String, reply: McpCommandReply) {
        if let Some(tx) = self.runtime.pending.lock().await.remove(&request_id) {
            let _ = tx.send(reply);
        }
    }

    pub async fn start_server(
        &self,
        app: AppHandle,
        sc_state: Arc<SoundCloudState>,
        port: u16,
        require_auth: bool,
        token: Option<String>,
    ) -> Result<McpServerInfo, String> {
        let mut guard = self.running.lock().await;
        if let Some(mut prev) = guard.take() {
            if let Some(tx) = prev.shutdown_tx.take() {
                let _ = tx.send(());
            }
            tokio::time::sleep(Duration::from_millis(80)).await;
        }

        let target_port = if port == 0 { DEFAULT_MCP_PORT } else { port };
        let clean_token = token
            .map(|t| t.trim().to_string())
            .filter(|t| !t.is_empty())
            .or_else(|| if require_auth { Some(generate_token()) } else { None });

        let addr = SocketAddr::from(([127, 0, 0, 1], target_port));
        let listener = TcpListener::bind(addr)
            .await
            .map_err(|e| format!("No se pudo iniciar el servidor MCP en {addr}: {e}"))?;
        let bound_port = listener
            .local_addr()
            .map(|a| a.port())
            .unwrap_or(target_port);

        *self.runtime.require_auth.write().await = require_auth;
        *self.runtime.token.write().await = clean_token.clone();

        let (shutdown_tx, mut shutdown_rx) = oneshot::channel::<()>();
        let runtime = self.runtime.clone();
        let conn_limit = Arc::new(Semaphore::new(MAX_CONCURRENT_MCP_CONNS));

        tauri::async_runtime::spawn(async move {
            loop {
                tokio::select! {
                    _ = &mut shutdown_rx => break,
                    accepted = listener.accept() => {
                        let Ok((stream, _)) = accepted else {
                            continue;
                        };
                        let Ok(permit) = conn_limit.clone().try_acquire_owned() else {
                            drop(stream);
                            continue;
                        };
                        let app_c = app.clone();
                        let sc_c = sc_state.clone();
                        let rt_c = runtime.clone();
                        tauri::async_runtime::spawn(async move {
                            let _permit = permit;
                            let _ = handle_connection(stream, app_c, sc_c, rt_c).await;
                        });
                    }
                }
            }
        });

        *guard = Some(RunningMcpServer {
            port: bound_port,
            require_auth,
            token: clean_token.clone(),
            shutdown_tx: Some(shutdown_tx),
        });
        drop(guard);

        Ok(self.status().await)
    }

    pub async fn stop_server(&self) -> McpServerInfo {
        let mut guard = self.running.lock().await;
        if let Some(mut prev) = guard.take() {
            if let Some(tx) = prev.shutdown_tx.take() {
                let _ = tx.send(());
            }
        }
        drop(guard);
        self.status().await
    }
}

pub fn generate_token() -> String {
    let hex = security::random_hex(16)
        .unwrap_or_else(|_| panic!("OS CSPRNG unavailable while generating MCP token"));
    format!("bodo_{hex}")
}

fn tool_definitions() -> Value {
    json!([
        {
            "name": "bodo_get_state",
            "description": "Get Bodo's current playback state: playing track, position, duration, volume, shuffle, repeat, theme, language, and library counts.",
            "inputSchema": { "type": "object", "properties": {}, "additionalProperties": false }
        },
        {
            "name": "bodo_play_pause",
            "description": "Control playback: play, pause, or toggle.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "action": { "type": "string", "enum": ["play", "pause", "toggle"] }
                },
                "required": ["action"]
            }
        },
        {
            "name": "bodo_next",
            "description": "Skip to the next track in the queue.",
            "inputSchema": { "type": "object", "properties": {}, "additionalProperties": false }
        },
        {
            "name": "bodo_previous",
            "description": "Go back to the previous track (or restart the current track).",
            "inputSchema": { "type": "object", "properties": {}, "additionalProperties": false }
        },
        {
            "name": "bodo_seek",
            "description": "Seek playback either by seconds (position_sec) or normalized progress (0.0 to 1.0).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "position_sec": { "type": "number", "minimum": 0 },
                    "progress": { "type": "number", "minimum": 0, "maximum": 1 }
                }
            }
        },
        {
            "name": "bodo_set_volume",
            "description": "Set playback volume percentage from 0 to 100.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "volume": { "type": "number", "minimum": 0, "maximum": 100 }
                },
                "required": ["volume"]
            }
        },
        {
            "name": "bodo_set_modes",
            "description": "Set shuffle and/or repeat mode.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "shuffle": { "type": "boolean" },
                    "repeat": { "type": "string", "enum": ["off", "all", "one"] }
                }
            }
        },
        {
            "name": "bodo_search",
            "description": "Search SoundCloud tracks and playlists.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "query": { "type": "string" },
                    "limit": { "type": "integer", "minimum": 1, "maximum": 25 }
                },
                "required": ["query"]
            }
        },
        {
            "name": "bodo_play_query",
            "description": "Search for a song and immediately start playing the best match in Bodo.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "query": { "type": "string" }
                },
                "required": ["query"]
            }
        },
        {
            "name": "bodo_list_playlists",
            "description": "List all playlists saved in Bodo with IDs, names, source platforms, and track counts.",
            "inputSchema": { "type": "object", "properties": {}, "additionalProperties": false }
        },
        {
            "name": "bodo_play_playlist",
            "description": "Start playing a saved playlist by its ID or partial name.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "id_or_name": { "type": "string" },
                    "shuffle": { "type": "boolean" }
                },
                "required": ["id_or_name"]
            }
        },
        {
            "name": "bodo_get_queue",
            "description": "Get the list of tracks currently in the playback queue.",
            "inputSchema": { "type": "object", "properties": {}, "additionalProperties": false }
        },
        {
            "name": "bodo_add_to_queue",
            "description": "Search for a song and append the best match to Bodo's playback queue.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "query": { "type": "string" }
                },
                "required": ["query"]
            }
        },
        {
            "name": "bodo_toggle_like",
            "description": "Toggle Liked status on the currently playing track.",
            "inputSchema": { "type": "object", "properties": {}, "additionalProperties": false }
        },
        {
            "name": "bodo_get_lyrics",
            "description": "Return lyrics text (if loaded/available) for the currently playing track.",
            "inputSchema": { "type": "object", "properties": {}, "additionalProperties": false }
        },
        {
            "name": "bodo_import_url",
            "description": "Import a Spotify, SoundCloud, or YouTube playlist/track URL directly into Bodo.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "url": { "type": "string" }
                },
                "required": ["url"]
            }
        },
        {
            "name": "bodo_set_theme",
            "description": "Switch Bodo's interface theme, custom accent color (hex), or dynamic artwork accent.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "theme": { "type": "string", "enum": ["bodo", "liquid-glass", "greenify"] },
                    "accent_color": { "type": "string" },
                    "dynamic_accent": { "type": "boolean" }
                }
            }
        }
    ])
}

async fn emit_and_wait(
    app: &AppHandle,
    runtime: &McpRuntime,
    tool: &str,
    args: Value,
) -> McpCommandReply {
    let id = format!("mcp-{}", runtime.seq.fetch_add(1, Ordering::Relaxed));
    let (tx, rx) = oneshot::channel::<McpCommandReply>();
    runtime.pending.lock().await.insert(id.clone(), tx);

    let event = McpCommandEvent {
        request_id: id.clone(),
        tool: tool.to_string(),
        args,
    };

    if let Err(err) = app.emit("bodo-mcp-command", event) {
        runtime.pending.lock().await.remove(&id);
        return McpCommandReply {
            ok: false,
            message: format!("Error enviando comando a la interfaz: {err}"),
            data: None,
        };
    }

    match timeout(COMMAND_TIMEOUT, rx).await {
        Ok(Ok(reply)) => reply,
        Ok(Err(_)) => McpCommandReply {
            ok: false,
            message: "Canal de respuesta cerrado antes de responder.".to_string(),
            data: None,
        },
        Err(_) => {
            runtime.pending.lock().await.remove(&id);
            McpCommandReply {
                ok: false,
                message: "Tiempo de espera agotado esperando respuesta de Bodo.".to_string(),
                data: None,
            }
        }
    }
}

fn tool_text_result(text: impl Into<String>, is_error: bool) -> Value {
    json!({
        "content": [{ "type": "text", "text": text.into() }],
        "isError": is_error
    })
}

async fn handle_tool_call(
    app: &AppHandle,
    sc_state: &Arc<SoundCloudState>,
    runtime: &McpRuntime,
    name: &str,
    args: Value,
) -> Value {
    match name {
        "bodo_get_state" => {
            let snap = runtime.snapshot.read().await.clone();
            let state_view = json!({
                "playback": snap.get("playback").cloned().unwrap_or(json!(null)),
                "settings": snap.get("settings").cloned().unwrap_or(json!({})),
                "playlistsCount": snap.get("playlists").and_then(|v| v.as_array()).map(|a| a.len()).unwrap_or(0),
                "likesCount": snap.get("likesCount").cloned().unwrap_or(json!(0)),
                "queueLength": snap.get("queue").and_then(|v| v.as_array()).map(|a| a.len()).unwrap_or(0),
            });
            tool_text_result(
                serde_json::to_string_pretty(&state_view).unwrap_or_else(|_| "{}".to_string()),
                false,
            )
        }
        "bodo_list_playlists" => {
            let snap = runtime.snapshot.read().await;
            let playlists = snap.get("playlists").cloned().unwrap_or(json!([]));
            tool_text_result(
                serde_json::to_string_pretty(&playlists).unwrap_or_else(|_| "[]".to_string()),
                false,
            )
        }
        "bodo_get_queue" => {
            let snap = runtime.snapshot.read().await;
            let queue = snap.get("queue").cloned().unwrap_or(json!([]));
            tool_text_result(
                serde_json::to_string_pretty(&queue).unwrap_or_else(|_| "[]".to_string()),
                false,
            )
        }
        "bodo_get_lyrics" => {
            let snap = runtime.snapshot.read().await;
            let lyrics = snap.get("lyrics").cloned().unwrap_or(json!(null));
            if lyrics.is_null() {
                tool_text_result("No hay letras cargadas para la canción actual.", false)
            } else {
                tool_text_result(
                    serde_json::to_string_pretty(&lyrics).unwrap_or_else(|_| "{}".to_string()),
                    false,
                )
            }
        }
        "bodo_search" => {
            let query = args
                .get("query")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            if query.is_empty() {
                return tool_text_result("El parámetro 'query' no puede estar vacío.", true);
            }
            let limit = args
                .get("limit")
                .and_then(|v| v.as_u64())
                .unwrap_or(10)
                .clamp(1, 25) as u32;
            match sc_state.search(query, limit).await {
                Ok(res) => {
                    let compact = json!({
                        "tracks": res.tracks.iter().take(limit as usize).map(|t| json!({
                            "id": t.id,
                            "title": t.title,
                            "artist": t.artist,
                            "durationMs": t.duration_ms,
                            "permalinkUrl": t.permalink_url,
                        })).collect::<Vec<_>>(),
                        "playlists": res.playlists.iter().take(8).map(|p| json!({
                            "id": p.id,
                            "title": p.title,
                            "creator": p.creator,
                            "trackCount": p.track_count,
                            "permalinkUrl": p.permalink_url,
                        })).collect::<Vec<_>>(),
                    });
                    tool_text_result(
                        serde_json::to_string_pretty(&compact).unwrap_or_else(|_| "{}".to_string()),
                        false,
                    )
                }
                Err(err) => tool_text_result(format!("Error buscando: {err}"), true),
            }
        }
        "bodo_play_pause"
        | "bodo_next"
        | "bodo_previous"
        | "bodo_seek"
        | "bodo_set_volume"
        | "bodo_set_modes"
        | "bodo_play_query"
        | "bodo_play_playlist"
        | "bodo_add_to_queue"
        | "bodo_toggle_like"
        | "bodo_import_url"
        | "bodo_set_theme" => {
            let reply = emit_and_wait(app, runtime, name, args).await;
            let text = if let Some(data) = reply.data {
                format!(
                    "{}\n{}",
                    reply.message,
                    serde_json::to_string_pretty(&data).unwrap_or_default()
                )
            } else {
                reply.message
            };
            tool_text_result(text, !reply.ok)
        }
        _ => tool_text_result(format!("Herramienta desconocida: {name}"), true),
    }
}

async fn process_jsonrpc(
    body: &Value,
    app: &AppHandle,
    sc_state: &Arc<SoundCloudState>,
    runtime: &McpRuntime,
) -> Option<Value> {
    let id = body.get("id").cloned();
    let method = body.get("method").and_then(|v| v.as_str()).unwrap_or("");
    let params = body.get("params").cloned().unwrap_or(json!({}));

    if method.starts_with("notifications/") || id.is_none() {
        return None;
    }

    runtime.request_count.fetch_add(1, Ordering::Relaxed);

    let result = match method {
        "initialize" => {
            if let Some(client_name) = params
                .get("clientInfo")
                .and_then(|c| c.get("name"))
                .and_then(|n| n.as_str())
            {
                *runtime.last_client.write().await = Some(client_name.to_string());
            }
            Ok(json!({
                "protocolVersion": MCP_PROTOCOL_VERSION,
                "capabilities": { "tools": {} },
                "serverInfo": {
                    "name": "bodo-mcp",
                    "version": env!("CARGO_PKG_VERSION")
                }
            }))
        }
        "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({ "tools": tool_definitions() })),
        "tools/call" => {
            let name = params.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let args = params.get("arguments").cloned().unwrap_or(json!({}));
            Ok(handle_tool_call(app, sc_state, runtime, name, args).await)
        }
        _ => Err(json!({
            "code": -32601,
            "message": format!("Method not found: {method}")
        })),
    };

    match result {
        Ok(res) => Some(json!({
            "jsonrpc": "2.0",
            "id": id.unwrap_or(Value::Null),
            "result": res
        })),
        Err(err) => Some(json!({
            "jsonrpc": "2.0",
            "id": id.unwrap_or(Value::Null),
            "error": err
        })),
    }
}

fn parse_http_headers(header_block: &str) -> (String, String, HashMap<String, String>) {
    let mut lines = header_block.split("\r\n");
    let first = lines.next().unwrap_or("");
    let mut parts = first.split_whitespace();
    let method = parts.next().unwrap_or("").to_ascii_uppercase();
    let path = parts
        .next()
        .unwrap_or("/")
        .split('?')
        .next()
        .unwrap_or("/")
        .to_string();
    let mut headers = HashMap::new();
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
    }
    (method, path, headers)
}

fn is_authorized(headers: &HashMap<String, String>, require_auth: bool, token: Option<&str>) -> bool {
    if !require_auth {
        return true;
    }
    // Fail-closed: if auth is enabled without a configured token, deny access.
    let Some(expected) = token.filter(|t| !t.is_empty()) else {
        return false;
    };
    let Some(auth) = headers.get("authorization") else {
        return false;
    };
    let provided = auth
        .strip_prefix("Bearer ")
        .or_else(|| auth.strip_prefix("bearer "))
        .map(str::trim)
        .unwrap_or("");
    security::constant_time_eq(provided, expected)
}

async fn write_response(
    stream: &mut TcpStream,
    status: &str,
    content_type: &str,
    body: &[u8],
    cors_origin: Option<&str>,
) -> std::io::Result<()> {
    let cors_headers = match cors_origin {
        Some(origin) => format!(
            "Access-Control-Allow-Origin: {origin}\r\n\
             Vary: Origin\r\n\
             Access-Control-Allow-Headers: Content-Type, Authorization, Mcp-Session-Id\r\n\
             Access-Control-Allow-Methods: GET, POST, DELETE, OPTIONS\r\n"
        ),
        None => String::new(),
    };
    let header = format!(
        "HTTP/1.1 {status}\r\n\
         Content-Type: {content_type}\r\n\
         Content-Length: {}\r\n\
         {cors_headers}\
         Connection: close\r\n\r\n",
        body.len()
    );
    stream.write_all(header.as_bytes()).await?;
    if !body.is_empty() {
        stream.write_all(body).await?;
    }
    stream.flush().await
}

async fn handle_connection(
    mut stream: TcpStream,
    app: AppHandle,
    sc_state: Arc<SoundCloudState>,
    runtime: Arc<McpRuntime>,
) -> std::io::Result<()> {
    let mut buf = Vec::with_capacity(4096);
    let mut chunk = [0u8; 4096];
    let header_end = timeout(Duration::from_secs(10), async {
        loop {
            let n = stream.read(&mut chunk).await?;
            if n == 0 {
                return Ok::<Option<usize>, std::io::Error>(None);
            }
            buf.extend_from_slice(&chunk[..n]);
            if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                return Ok(Some(pos));
            }
            if buf.len() > MAX_HEADER_BYTES {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::InvalidData,
                    "header too large",
                ));
            }
        }
    })
    .await
    .map_err(|_| std::io::Error::new(std::io::ErrorKind::TimedOut, "timeout"))??;

    let Some(header_end) = header_end else {
        return Ok(());
    };

    let header_text = String::from_utf8_lossy(&buf[..header_end]).into_owned();
    let (method, path, headers) = parse_http_headers(&header_text);

    // Block DNS rebinding and cross-origin browser CSRF requests.
    if !security::is_local_host_header(headers.get("host").map(String::as_str)) {
        return write_response(
            &mut stream,
            "403 Forbidden",
            "application/json",
            br#"{"error":"Invalid Host header"}"#,
            None,
        )
        .await;
    }

    let origin_header = headers.get("origin").map(String::as_str);
    let cors_origin = if let Some(origin) = origin_header {
        let Some(allowed) = security::trusted_cors_origin(Some(origin)) else {
            return write_response(
                &mut stream,
                "403 Forbidden",
                "application/json",
                br#"{"error":"Cross-origin request blocked"}"#,
                None,
            )
            .await;
        };
        Some(allowed)
    } else {
        None
    };

    if method == "OPTIONS" {
        return write_response(&mut stream, "204 No Content", "text/plain", b"", cors_origin).await;
    }

    if path == "/health" && method == "GET" {
        let payload = serde_json::to_vec(&json!({
            "ok": true,
            "server": "bodo-mcp",
            "version": env!("CARGO_PKG_VERSION"),
            "protocolVersion": MCP_PROTOCOL_VERSION,
        }))
        .unwrap_or_default();
        return write_response(&mut stream, "200 OK", "application/json", &payload, cors_origin)
            .await;
    }

    if path != "/mcp" {
        return write_response(
            &mut stream,
            "404 Not Found",
            "application/json",
            br#"{"error":"Use POST /mcp or GET /health"}"#,
            cors_origin,
        )
        .await;
    }

    if method == "DELETE" {
        return write_response(&mut stream, "204 No Content", "text/plain", b"", cors_origin).await;
    }

    if method == "GET" {
        return write_response(
            &mut stream,
            "405 Method Not Allowed",
            "application/json",
            br#"{"error":"Use POST /mcp for JSON-RPC requests"}"#,
            cors_origin,
        )
        .await;
    }

    if method != "POST" {
        return write_response(
            &mut stream,
            "405 Method Not Allowed",
            "application/json",
            br#"{"error":"Method not allowed"}"#,
            cors_origin,
        )
        .await;
    }

    let req_auth = *runtime.require_auth.read().await;
    let tok = runtime.token.read().await.clone();
    if !is_authorized(&headers, req_auth, tok.as_deref()) {
        return write_response(
            &mut stream,
            "401 Unauthorized",
            "application/json",
            br#"{"error":"Invalid or missing Bearer token"}"#,
            cors_origin,
        )
        .await;
    }

    let content_length = headers
        .get("content-length")
        .and_then(|v| v.parse::<usize>().ok())
        .unwrap_or(0);
    if content_length > MAX_BODY_BYTES {
        return write_response(
            &mut stream,
            "413 Payload Too Large",
            "application/json",
            br#"{"error":"Payload too large"}"#,
            cors_origin,
        )
        .await;
    }

    let body_start = header_end + 4;
    let needed = body_start + content_length;
    timeout(Duration::from_secs(12), async {
        while buf.len() < needed {
            let remaining = needed - buf.len();
            let to_read = remaining.min(chunk.len());
            let n = stream.read(&mut chunk[..to_read]).await?;
            if n == 0 {
                break;
            }
            buf.extend_from_slice(&chunk[..n]);
        }
        Ok::<(), std::io::Error>(())
    })
    .await
    .map_err(|_| std::io::Error::new(std::io::ErrorKind::TimedOut, "body timeout"))??;

    let body_bytes = &buf[body_start..needed.min(buf.len())];
    let parsed: Value = match serde_json::from_slice(body_bytes) {
        Ok(v) => v,
        Err(_) => {
            let err_body = serde_json::to_vec(&json!({
                "jsonrpc": "2.0",
                "id": Value::Null,
                "error": { "code": -32700, "message": "Parse error" }
            }))
            .unwrap_or_default();
            return write_response(
                &mut stream,
                "400 Bad Request",
                "application/json",
                &err_body,
                cors_origin,
            )
            .await;
        }
    };

    if let Some(resp) = process_jsonrpc(&parsed, &app, &sc_state, &runtime).await {
        let payload = serde_json::to_vec(&resp).unwrap_or_default();
        write_response(&mut stream, "200 OK", "application/json", &payload, cors_origin).await
    } else {
        write_response(&mut stream, "202 Accepted", "text/plain", b"", cors_origin).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_http_headers_and_checks_bearer_auth() {
        let raw = "POST /mcp?foo=1 HTTP/1.1\r\nHost: 127.0.0.1:47825\r\nAuthorization: Bearer secret123\r\nContent-Length: 10";
        let (method, path, headers) = parse_http_headers(raw);
        assert_eq!(method, "POST");
        assert_eq!(path, "/mcp");
        assert!(is_authorized(&headers, false, Some("secret123")));
        assert!(is_authorized(&headers, true, Some("secret123")));
        assert!(!is_authorized(&headers, true, Some("other")));
        assert!(!is_authorized(&headers, true, None));
        assert!(!is_authorized(&headers, true, Some("")));
    }

    #[test]
    fn generates_valid_mcp_token_and_tool_list() {
        let token = generate_token();
        assert!(token.starts_with("bodo_"));
        assert!(token.len() >= 16);
        let tools = tool_definitions();
        let arr = tools.as_array().unwrap();
        assert!(arr.len() >= 15);
        assert!(arr.iter().any(|t| t["name"] == "bodo_get_state"));
        assert!(arr.iter().any(|t| t["name"] == "bodo_play_query"));
        assert!(arr.iter().any(|t| t["name"] == "bodo_set_theme"));
    }
}
