use std::net::{IpAddr, SocketAddr};
use std::sync::Arc;
use std::time::Duration;

use serde_json::json;
use tauri::{AppHandle, Emitter};
use tokio::io::AsyncReadExt;
use tokio::net::TcpStream;
use tokio::time::timeout;

use crate::security;

use super::crypto::{
    SYNC_ENC_PIN, build_pair_resp_aad, generate_random_token, random_nonce_12,
};
use super::protocol::{
    ExchangeRequestBody, HandoffIncomingEvent, HandoffPullBody, HandoffPushBody,
    PairRequestBody, ParsedHeaders, PeerPairedEvent, RemoteControlBody, RemoteControlEvent,
    SyncIncomingEvent, TrustedPeerAuth, parse_http_headers, write_http_encrypted_json,
    write_http_json,
};
use super::{DEFAULT_SYNC_PORT, SharedServerRuntime};

const MAX_HTTP_HEADER_BYTES: usize = 16 * 1024;
const MAX_HTTP_BODY_BYTES: usize = 36 * 1024 * 1024; // 36 MiB (base64 AES-256-GCM envelope)

struct SyncAuthContext<'a> {
    hdr: &'a ParsedHeaders,
    host_name: &'a str,
    resp_key: [u8; 32],
    resp_enc: String,
    resp_key_id: String,
    decrypted_body: Vec<u8>,
}

fn sender_name_or_default(raw: String) -> String {
    if raw.trim().is_empty() {
        "Otro dispositivo".to_string()
    } else {
        raw
    }
}

async fn read_sync_http_request(
    stream: &mut TcpStream,
) -> Result<Option<(ParsedHeaders, Vec<u8>)>, String> {
    let mut buf: Vec<u8> = Vec::with_capacity(4096);
    let mut chunk = [0u8; 4096];
    let header_end;

    loop {
        let n = timeout(Duration::from_secs(12), stream.read(&mut chunk))
            .await
            .map_err(|_| "timeout".to_string())?
            .map_err(|e| e.to_string())?;
        if n == 0 {
            return Ok(None);
        }
        buf.extend_from_slice(&chunk[..n]);
        if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            header_end = pos + 4;
            break;
        }
        if buf.len() > MAX_HTTP_HEADER_BYTES {
            let _ = write_http_json(
                stream,
                "431 Request Header Fields Too Large",
                &json!({ "error": "Headers too large" }),
            )
            .await;
            return Ok(None);
        }
    }

    let raw_headers = String::from_utf8_lossy(&buf[..header_end - 4]);
    let Some(hdr) = parse_http_headers(&raw_headers) else {
        let _ = write_http_json(
            stream,
            "400 Bad Request",
            &json!({ "error": "Invalid HTTP request" }),
        )
        .await;
        return Ok(None);
    };

    if hdr.content_length > MAX_HTTP_BODY_BYTES {
        let _ = write_http_json(
            stream,
            "413 Payload Too Large",
            &json!({ "error": "Payload exceeds limit" }),
        )
        .await;
        return Ok(None);
    }

    let mut body_bytes = Vec::new();
    let initial = &buf[header_end..];
    body_bytes.extend_from_slice(&initial[..initial.len().min(hdr.content_length)]);
    let read_res = timeout(Duration::from_secs(15), async {
        while body_bytes.len() < hdr.content_length {
            let remaining = hdr.content_length - body_bytes.len();
            let to_read = remaining.min(chunk.len());
            let n = stream.read(&mut chunk[..to_read]).await?;
            if n == 0 {
                break;
            }
            body_bytes.extend_from_slice(&chunk[..n]);
        }
        Ok::<(), std::io::Error>(())
    })
    .await;
    match read_res {
        Ok(Ok(())) => {}
        Ok(Err(e)) => return Err(e.to_string()),
        Err(_) => return Err("body timeout".to_string()),
    }
    body_bytes.truncate(hdr.content_length);

    Ok(Some((hdr, body_bytes)))
}

async fn handle_pair_route(
    stream: &mut TcpStream,
    peer_addr: SocketAddr,
    app: &Option<AppHandle>,
    rt: &Arc<SharedServerRuntime>,
    hdr: &ParsedHeaders,
    body_bytes: &[u8],
    host_name: &str,
) -> Result<(), String> {
    if hdr.enc_header.as_deref() != Some(SYNC_ENC_PIN) {
        let _ = write_http_json(
            stream,
            "426 Upgrade Required",
            &json!({ "error": "Se requiere Bodo Connect cifrado (v3-aes256gcm)." }),
        )
        .await;
        return Ok(());
    }
    let plain_bytes = match rt
        .open_authenticated_request(peer_addr.ip(), hdr, body_bytes)
        .await
    {
        Ok((_, _, _, plain)) => plain,
        Err((status, msg)) => {
            let _ = write_http_json(stream, status, &json!({ "error": msg })).await;
            return Ok(());
        }
    };

    let parsed: PairRequestBody = match serde_json::from_slice(&plain_bytes) {
        Ok(v) => v,
        Err(e) => {
            let _ = write_http_json(
                stream,
                "400 Bad Request",
                &json!({ "error": format!("JSON inválido: {e}") }),
            )
            .await;
            return Ok(());
        }
    };
    if parsed.device_id.trim().is_empty()
        || parsed.device_id.len() > 128
        || parsed.device_name.len() > 128
        || parsed.os.len() > 64
    {
        let _ = write_http_json(
            stream,
            "400 Bad Request",
            &json!({ "error": "Datos de dispositivo inválidos." }),
        )
        .await;
        return Ok(());
    }

    let client_pub_bytes = match security::base64_decode(&parsed.client_pub) {
        Ok(b) if b.len() == 32 => b,
        _ => {
            let _ = write_http_json(
                stream,
                "400 Bad Request",
                &json!({ "error": "Clave pública X25519 inválida." }),
            )
            .await;
            return Ok(());
        }
    };

    let Ok((server_priv, server_pub)) = security::generate_x25519_keypair() else {
        let _ = write_http_json(
            stream,
            "500 Internal Server Error",
            &json!({ "error": "Error criptográfico interno." }),
        )
        .await;
        return Ok(());
    };
    let Ok(pair_key) =
        security::derive_x25519_pair_key(server_priv, &client_pub_bytes, &rt.pin)
    else {
        let _ = write_http_json(
            stream,
            "400 Bad Request",
            &json!({ "error": "Intercambio X25519 fallido." }),
        )
        .await;
        return Ok(());
    };

    let token = generate_random_token(32);
    let remote_ip = match peer_addr.ip() {
        IpAddr::V4(v4) if !v4.is_loopback() && !v4.is_unspecified() => v4.to_string(),
        _ => parsed.ip.clone(),
    };
    let remote_port = if parsed.port > 0 {
        parsed.port
    } else {
        DEFAULT_SYNC_PORT
    };

    {
        let mut trusted_guard = rt.trusted_tokens.write().await;
        if trusted_guard.len() >= 64 && !trusted_guard.contains_key(&parsed.device_id) {
            let _ = write_http_json(
                stream,
                "429 Too Many Requests",
                &json!({ "error": "Límite de dispositivos vinculados alcanzado." }),
            )
            .await;
            return Ok(());
        }
        trusted_guard.insert(
            parsed.device_id.clone(),
            TrustedPeerAuth {
                device_id: parsed.device_id.clone(),
                device_name: parsed.device_name.clone(),
                os: parsed.os.clone(),
                token: token.clone(),
                last_ip: Some(remote_ip.clone()),
                port: Some(remote_port),
            },
        );
    }

    if let Some(handle) = app {
        let _ = handle.emit(
            "bodo-peer-paired",
            PeerPairedEvent {
                device_id: parsed.device_id,
                device_name: parsed.device_name,
                os: parsed.os,
                ip: remote_ip,
                port: remote_port,
                token: token.clone(),
            },
        );
    }

    let resp_plain = serde_json::to_vec(&json!({
        "deviceId": rt.device_id,
        "deviceName": host_name,
        "os": rt.os,
        "ip": rt.ip,
        "port": rt.port,
        "token": token,
    }))
    .unwrap_or_else(|_| b"{}".to_vec());
    let server_pub_b64 = security::base64_encode(&server_pub);
    let Ok(resp_nonce) = random_nonce_12() else {
        return Err("CSPRNG error".to_string());
    };
    let resp_nonce_hex = security::hex_encode(&resp_nonce);
    let aad = build_pair_resp_aad(&server_pub_b64, &resp_nonce_hex);
    let Ok(ct) = security::aead_seal_aes256_gcm(&pair_key, &resp_nonce, &aad, &resp_plain)
    else {
        return Err("AEAD seal error".to_string());
    };

    let _ = write_http_json(
        stream,
        "200 OK",
        &json!({
            "serverPub": server_pub_b64,
            "nonce": resp_nonce_hex,
            "data": security::base64_encode(&ct),
        }),
    )
    .await;
    Ok(())
}

async fn handle_status_route(
    stream: &mut TcpStream,
    rt: &Arc<SharedServerRuntime>,
    ctx: &SyncAuthContext<'_>,
) -> Result<(), String> {
    let (playlists_count, likes_count, _, _, _) = rt.counts_and_now_playing().await;
    let playback = rt.latest_playback.read().await.clone();
    let _ = write_http_encrypted_json(
        stream,
        "200 OK",
        &ctx.resp_key,
        &ctx.resp_enc,
        &ctx.hdr.path,
        &ctx.resp_key_id,
        &json!({
            "ok": true,
            "deviceId": rt.device_id,
            "deviceName": ctx.host_name,
            "os": rt.os,
            "version": env!("CARGO_PKG_VERSION"),
            "playlistsCount": playlists_count,
            "likesCount": likes_count,
            "playback": playback,
        }),
    )
    .await;
    Ok(())
}

async fn handle_exchange_route(
    stream: &mut TcpStream,
    app: &Option<AppHandle>,
    rt: &Arc<SharedServerRuntime>,
    ctx: &SyncAuthContext<'_>,
) -> Result<(), String> {
    let parsed: ExchangeRequestBody = match serde_json::from_slice(&ctx.decrypted_body) {
        Ok(v) => v,
        Err(e) => {
            let _ = write_http_encrypted_json(
                stream,
                "400 Bad Request",
                &ctx.resp_key,
                &ctx.resp_enc,
                &ctx.hdr.path,
                &ctx.resp_key_id,
                &json!({ "error": format!("JSON inválido: {e}") }),
            )
            .await;
            return Ok(());
        }
    };

    let host_payload = rt.latest_snapshot.read().await.clone();

    if parsed.mode != "pull"
        && let Some(incoming_payload) = parsed.payload
    {
        let incoming_event = SyncIncomingEvent {
            mode: parsed.mode.clone(),
            from_device_id: parsed.from_device_id,
            from_device: sender_name_or_default(parsed.from_device),
            from_os: parsed.from_os,
            payload: incoming_payload,
        };
        if let Some(handle) = app {
            let _ = handle.emit("bodo-sync-received", incoming_event);
        }
    }

    let response_payload = if parsed.mode == "push" {
        None
    } else {
        host_payload
    };

    let _ = write_http_encrypted_json(
        stream,
        "200 OK",
        &ctx.resp_key,
        &ctx.resp_enc,
        &ctx.hdr.path,
        &ctx.resp_key_id,
        &json!({
            "deviceId": rt.device_id,
            "deviceName": ctx.host_name,
            "os": rt.os,
            "payload": response_payload,
        }),
    )
    .await;
    Ok(())
}

async fn handle_handoff_push_route(
    stream: &mut TcpStream,
    app: &Option<AppHandle>,
    ctx: &SyncAuthContext<'_>,
) -> Result<(), String> {
    let parsed: HandoffPushBody = match serde_json::from_slice(&ctx.decrypted_body) {
        Ok(v) => v,
        Err(e) => {
            let _ = write_http_encrypted_json(
                stream,
                "400 Bad Request",
                &ctx.resp_key,
                &ctx.resp_enc,
                &ctx.hdr.path,
                &ctx.resp_key_id,
                &json!({ "error": format!("JSON inválido: {e}") }),
            )
            .await;
            return Ok(());
        }
    };

    if let Some(handle) = app {
        let _ = handle.emit(
            "bodo-handoff-received",
            HandoffIncomingEvent {
                from_device_id: parsed.from_device_id,
                from_device: sender_name_or_default(parsed.from_device),
                from_os: parsed.from_os,
                playback: parsed.playback,
                auto_play: parsed.auto_play,
            },
        );
    }

    let _ = write_http_encrypted_json(
        stream,
        "200 OK",
        &ctx.resp_key,
        &ctx.resp_enc,
        &ctx.hdr.path,
        &ctx.resp_key_id,
        &json!({ "ok": true }),
    )
    .await;
    Ok(())
}

async fn handle_handoff_pull_route(
    stream: &mut TcpStream,
    app: &Option<AppHandle>,
    rt: &Arc<SharedServerRuntime>,
    ctx: &SyncAuthContext<'_>,
) -> Result<(), String> {
    let parsed: HandoffPullBody =
        serde_json::from_slice(&ctx.decrypted_body).unwrap_or(HandoffPullBody {
            from_device_id: String::new(),
            from_device: String::new(),
            pause_source: true,
        });
    let playback = rt.latest_playback.read().await.clone();

    if parsed.pause_source
        && let Some(handle) = app
    {
        let _ = handle.emit(
            "bodo-remote-control",
            RemoteControlEvent {
                from_device_id: parsed.from_device_id,
                from_device: sender_name_or_default(parsed.from_device),
                action: "pause".to_string(),
                value: None,
            },
        );
    }

    let _ = write_http_encrypted_json(
        stream,
        "200 OK",
        &ctx.resp_key,
        &ctx.resp_enc,
        &ctx.hdr.path,
        &ctx.resp_key_id,
        &json!({
            "deviceId": rt.device_id,
            "deviceName": ctx.host_name,
            "os": rt.os,
            "playback": playback,
        }),
    )
    .await;
    Ok(())
}

async fn handle_remote_control_route(
    stream: &mut TcpStream,
    app: &Option<AppHandle>,
    ctx: &SyncAuthContext<'_>,
) -> Result<(), String> {
    let parsed: RemoteControlBody = match serde_json::from_slice(&ctx.decrypted_body) {
        Ok(v) => v,
        Err(e) => {
            let _ = write_http_encrypted_json(
                stream,
                "400 Bad Request",
                &ctx.resp_key,
                &ctx.resp_enc,
                &ctx.hdr.path,
                &ctx.resp_key_id,
                &json!({ "error": format!("JSON inválido: {e}") }),
            )
            .await;
            return Ok(());
        }
    };

    if let Some(handle) = app {
        let _ = handle.emit(
            "bodo-remote-control",
            RemoteControlEvent {
                from_device_id: parsed.from_device_id,
                from_device: sender_name_or_default(parsed.from_device),
                action: parsed.action,
                value: parsed.value,
            },
        );
    }

    let _ = write_http_encrypted_json(
        stream,
        "200 OK",
        &ctx.resp_key,
        &ctx.resp_enc,
        &ctx.hdr.path,
        &ctx.resp_key_id,
        &json!({ "ok": true }),
    )
    .await;
    Ok(())
}

pub(super) async fn handle_connection(
    mut stream: TcpStream,
    peer_addr: SocketAddr,
    app: Option<AppHandle>,
    rt: Arc<SharedServerRuntime>,
) -> Result<(), String> {
    if !security::is_private_lan_ip(peer_addr.ip()) {
        let _ = write_http_json(
            &mut stream,
            "403 Forbidden",
            &json!({ "error": "Only local LAN peers allowed" }),
        )
        .await;
        return Ok(());
    }

    let Some((hdr, body_bytes)) = read_sync_http_request(&mut stream).await? else {
        return Ok(());
    };
    let host_name = rt.device_name.read().await.clone();

    if hdr.method == "POST" && hdr.path == "/bodo-connect/pair" {
        return handle_pair_route(
            &mut stream,
            peer_addr,
            &app,
            &rt,
            &hdr,
            &body_bytes,
            &host_name,
        )
        .await;
    }

    let (resp_key, resp_enc, resp_key_id, decrypted_body) = match rt
        .open_authenticated_request(peer_addr.ip(), &hdr, &body_bytes)
        .await
    {
        Ok(res) => res,
        Err((status, msg)) => {
            let _ = write_http_json(&mut stream, status, &json!({ "error": msg })).await;
            return Ok(());
        }
    };
    let ctx = SyncAuthContext {
        hdr: &hdr,
        host_name: &host_name,
        resp_key,
        resp_enc,
        resp_key_id,
        decrypted_body,
    };

    if (hdr.method == "POST" || hdr.method == "GET")
        && (hdr.path == "/bodo-connect/status" || hdr.path == "/bodo-sync/ping")
    {
        return handle_status_route(&mut stream, &rt, &ctx).await;
    }

    if hdr.method == "POST" {
        match hdr.path.as_str() {
            "/bodo-sync/exchange" => return handle_exchange_route(&mut stream, &app, &rt, &ctx).await,
            "/bodo-connect/handoff" => return handle_handoff_push_route(&mut stream, &app, &ctx).await,
            "/bodo-connect/handoff-pull" => return handle_handoff_pull_route(&mut stream, &app, &rt, &ctx).await,
            "/bodo-connect/control" => return handle_remote_control_route(&mut stream, &app, &ctx).await,
            _ => {}
        }
    }

    let _ = write_http_encrypted_json(
        &mut stream,
        "404 Not Found",
        &ctx.resp_key,
        &ctx.resp_enc,
        &ctx.hdr.path,
        &ctx.resp_key_id,
        &json!({ "error": "Not found" }),
    )
    .await;
    Ok(())
}
