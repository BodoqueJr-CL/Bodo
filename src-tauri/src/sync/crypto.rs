use std::collections::HashMap;
use std::net::IpAddr;
use std::time::{Duration, Instant};

use crate::security;

pub(super) const MAX_PIN_FAILS_PER_IP: u32 = 5;
pub(super) const MAX_PIN_FAILS_GLOBAL: u32 = 20;
pub(super) const PIN_LOCKOUT_IP: Duration = Duration::from_secs(300);
pub(super) const PIN_LOCKOUT_GLOBAL: Duration = Duration::from_secs(120);
pub(super) const SYNC_ENC_TOKEN: &str = "v3-aes256gcm";
pub(super) const SYNC_ENC_PIN: &str = "v3-pin-aes256gcm";
pub(super) const REPLAY_WINDOW_MS: u64 = 5 * 60 * 1000;
pub(super) const MAX_REPLAY_ENTRIES: usize = 512;

#[derive(Default)]
pub(super) struct PinRateLimiter {
    per_ip: HashMap<IpAddr, (u32, Option<Instant>)>,
    global_fails: u32,
    global_locked_until: Option<Instant>,
}

impl PinRateLimiter {
    pub(super) fn is_locked(&mut self, ip: IpAddr) -> bool {
        let now = Instant::now();
        if let Some(until) = self.global_locked_until {
            if now < until {
                return true;
            }
            self.global_locked_until = None;
            self.global_fails = 0;
        }
        if let Some((count, locked_until)) = self.per_ip.get_mut(&ip)
            && let Some(until) = *locked_until {
                if now < until {
                    return true;
                }
                *locked_until = None;
                *count = 0;
            }
        false
    }

    pub(super) fn record_failure(&mut self, ip: IpAddr) {
        let now = Instant::now();
        self.global_fails = self.global_fails.saturating_add(1);
        if self.global_fails >= MAX_PIN_FAILS_GLOBAL {
            self.global_locked_until = Some(now + PIN_LOCKOUT_GLOBAL);
        }
        if self.per_ip.len() > 256 && !self.per_ip.contains_key(&ip) {
            self.per_ip.clear();
        }
        let entry = self.per_ip.entry(ip).or_insert((0, None));
        entry.0 = entry.0.saturating_add(1);
        if entry.0 >= MAX_PIN_FAILS_PER_IP {
            entry.1 = Some(now + PIN_LOCKOUT_IP);
        }
    }

    pub(super) fn record_success(&mut self, ip: IpAddr) {
        self.per_ip.remove(&ip);
    }
}

#[derive(Default)]
pub(super) struct ReplayCache {
    seen: HashMap<String, u64>,
}

impl ReplayCache {
    pub(super) fn check_and_insert(&mut self, key_id: &str, nonce_hex: &str, ts_ms: u64) -> bool {
        let now = now_unix_ms();
        if ts_ms.abs_diff(now) > REPLAY_WINDOW_MS {
            return false;
        }
        if self.seen.len() >= MAX_REPLAY_ENTRIES {
            self.seen
                .retain(|_, seen_ts| seen_ts.abs_diff(now) <= REPLAY_WINDOW_MS);
            if self.seen.len() >= MAX_REPLAY_ENTRIES {
                self.seen.clear();
            }
        }
        let k = format!("{key_id}:{nonce_hex}");
        if self.seen.contains_key(&k) {
            return false;
        }
        self.seen.insert(k, ts_ms);
        true
    }
}

use crate::security::now_unix_ms;

pub(super) fn derive_pin_aead_key(pin: &str) -> Result<[u8; 32], String> {
    security::derive_key_hkdf_sha256(
        pin.trim().as_bytes(),
        b"bodo-connect-pin-v3-salt",
        b"aes-256-gcm-pin-key",
    )
}

pub(super) fn build_sync_aad(kind: &str, path: &str, ts: &str, key_id: &str) -> Vec<u8> {
    format!("bodo-v3|{kind}|{path}|{ts}|{key_id}").into_bytes()
}

pub(super) fn build_pair_resp_aad(server_pub_b64: &str, nonce_hex: &str) -> Vec<u8> {
    format!("bodo-pair-resp-v3|{server_pub_b64}|{nonce_hex}").into_bytes()
}

pub(super) fn random_nonce_12() -> Result<[u8; 12], String> {
    let mut nonce = [0u8; 12];
    security::csprng_bytes(&mut nonce)?;
    Ok(nonce)
}

pub(super) fn decode_nonce_12(nonce_hex: &str) -> Result<[u8; 12], String> {
    let bytes = security::hex_decode(nonce_hex)?;
    if bytes.len() != 12 {
        return Err("Nonce inválido.".to_string());
    }
    let mut out = [0u8; 12];
    out.copy_from_slice(&bytes);
    Ok(out)
}

pub(super) fn seal_sync_envelope(
    key: &[u8; 32],
    kind: &str,
    path: &str,
    key_id: &str,
    plaintext: &[u8],
) -> Result<(String, String, String), String> {
    let nonce = random_nonce_12()?;
    let nonce_hex = security::hex_encode(&nonce);
    let ts = now_unix_ms().to_string();
    let aad = build_sync_aad(kind, path, &ts, key_id);
    let ct = security::aead_seal_aes256_gcm(key, &nonce, &aad, plaintext)?;
    Ok((nonce_hex, ts, security::base64_encode(&ct)))
}

pub(super) fn open_sync_envelope(
    key: &[u8; 32],
    kind: &str,
    path: &str,
    key_id: &str,
    nonce_hex: &str,
    ts: &str,
    body_bytes: &[u8],
) -> Result<Vec<u8>, String> {
    let nonce = decode_nonce_12(nonce_hex)?;
    let body_str = std::str::from_utf8(body_bytes)
        .map_err(|_| "Cuerpo cifrado no válido.".to_string())?;
    let ct = security::base64_decode(body_str)?;
    let aad = build_sync_aad(kind, path, ts, key_id);
    security::aead_open_aes256_gcm(key, &nonce, &aad, &ct)
}

pub(super) fn generate_six_digit_pin(_port: u16) -> String {
    security::random_six_digit_pin()
        .unwrap_or_else(|_| panic!("OS CSPRNG unavailable while generating sync PIN"))
}

pub(super) fn generate_random_token(len: usize) -> String {
    security::random_alphanumeric(len)
        .unwrap_or_else(|_| panic!("OS CSPRNG unavailable while generating sync token"))
}

