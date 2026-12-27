use std::net::IpAddr;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use reqwest::Url;
use ring::aead::{AES_256_GCM, Aad, LessSafeKey, Nonce, UnboundKey};
use ring::agreement::{self, EphemeralPrivateKey, UnparsedPublicKey, X25519};
use ring::hkdf::{HKDF_SHA256, Salt};
use ring::rand::SystemRandom;
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;

pub fn now_unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Fills `out` using the OS cryptographic RNG. Fails loudly if unavailable.
pub fn csprng_bytes(out: &mut [u8]) -> Result<(), String> {
    getrandom::getrandom(out).map_err(|e| format!("CSPRNG unavailable: {e}"))
}

pub fn csprng_u64() -> Result<u64, String> {
    let mut buf = [0u8; 8];
    csprng_bytes(&mut buf)?;
    Ok(u64::from_le_bytes(buf))
}

/// Generates an unbiased alphanumeric string of length `len` using OS CSPRNG.
pub fn random_alphanumeric(len: usize) -> Result<String, String> {
    const CHARS: &[u8] = b"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    // 248 = 62 * 4 eliminates modulo bias.
    const LIMIT: u8 = 248;

    let mut out = String::with_capacity(len);
    let mut buf = [0u8; 64];
    while out.len() < len {
        csprng_bytes(&mut buf)?;
        for &b in &buf {
            if b < LIMIT {
                out.push(CHARS[(b as usize) % CHARS.len()] as char);
                if out.len() == len {
                    break;
                }
            }
        }
    }
    Ok(out)
}

pub fn random_hex(byte_len: usize) -> Result<String, String> {
    let mut buf = vec![0u8; byte_len];
    csprng_bytes(&mut buf)?;
    let mut out = String::with_capacity(byte_len * 2);
    for b in buf {
        out.push_str(&format!("{b:02x}"));
    }
    Ok(out)
}

/// Generates an unbiased 6-digit pairing PIN (`100000..=999999`) using OS CSPRNG.
pub fn random_six_digit_pin() -> Result<String, String> {
    const RANGE: u64 = 900_000;
    const LIMIT: u64 = u64::MAX - (u64::MAX % RANGE);
    loop {
        let v = csprng_u64()?;
        if v < LIMIT {
            return Ok(format!("{:06}", 100_000 + (v % RANGE)));
        }
    }
}

pub fn constant_time_eq(a: &str, b: &str) -> bool {
    bool::from(a.as_bytes().ct_eq(b.as_bytes()))
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    hex_encode(digest.as_slice())
}

pub fn hex_encode(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

pub fn hex_decode(raw: &str) -> Result<Vec<u8>, String> {
    let s = raw.trim();
    if !s.len().is_multiple_of(2) {
        return Err("Longitud hexadecimal inválida.".to_string());
    }
    let mut out = Vec::with_capacity(s.len() / 2);
    let bytes = s.as_bytes();
    let val = |b: u8| -> Result<u8, String> {
        match b {
            b'0'..=b'9' => Ok(b - b'0'),
            b'a'..=b'f' => Ok(b - b'a' + 10),
            b'A'..=b'F' => Ok(b - b'A' + 10),
            _ => Err("Carácter hexadecimal inválido.".to_string()),
        }
    };
    let mut i = 0;
    while i < bytes.len() {
        let hi = val(bytes[i])?;
        let lo = val(bytes[i + 1])?;
        out.push((hi << 4) | lo);
        i += 2;
    }
    Ok(out)
}

pub fn base64_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3f) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((triple >> 6) & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(triple & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

pub fn base64_decode(input: &str) -> Result<Vec<u8>, String> {
    let clean: Vec<u8> = input
        .bytes()
        .filter(|b| !matches!(b, b' ' | b'\r' | b'\n' | b'\t'))
        .collect();
    if clean.is_empty() {
        return Ok(Vec::new());
    }
    if !clean.len().is_multiple_of(4) {
        return Err("Longitud Base64 inválida.".to_string());
    }
    let val = |b: u8| -> Result<u8, String> {
        match b {
            b'A'..=b'Z' => Ok(b - b'A'),
            b'a'..=b'z' => Ok(b - b'a' + 26),
            b'0'..=b'9' => Ok(b - b'0' + 52),
            b'+' => Ok(62),
            b'/' => Ok(63),
            _ => Err("Carácter Base64 inválido.".to_string()),
        }
    };
    let mut out = Vec::with_capacity((clean.len() / 4) * 3);
    for chunk in clean.chunks(4) {
        let a = val(chunk[0])?;
        let b = val(chunk[1])?;
        let c = if chunk[2] == b'=' { 0 } else { val(chunk[2])? };
        let d = if chunk[3] == b'=' { 0 } else { val(chunk[3])? };
        let triple = ((a as u32) << 18) | ((b as u32) << 12) | ((c as u32) << 6) | (d as u32);
        out.push(((triple >> 16) & 0xff) as u8);
        if chunk[2] != b'=' {
            out.push(((triple >> 8) & 0xff) as u8);
        }
        if chunk[3] != b'=' {
            out.push((triple & 0xff) as u8);
        }
    }
    Ok(out)
}

struct AesKeyType;
impl ring::hkdf::KeyType for AesKeyType {
    fn len(&self) -> usize {
        32
    }
}

pub fn derive_key_hkdf_sha256(ikm: &[u8], salt_bytes: &[u8], info: &[u8]) -> Result<[u8; 32], String> {
    let salt = Salt::new(HKDF_SHA256, salt_bytes);
    let prk = salt.extract(ikm);
    let info_slice = [info];
    let okm = prk
        .expand(&info_slice, AesKeyType)
        .map_err(|_| "No se pudo derivar la clave criptográfica.".to_string())?;
    let mut key = [0u8; 32];
    okm.fill(&mut key)
        .map_err(|_| "No se pudo completar la derivación de clave.".to_string())?;
    Ok(key)
}

pub fn derive_sync_key_id(token: &str) -> String {
    let mut data = Vec::with_capacity(token.len() + 24);
    data.extend_from_slice(b"bodo-connect-kid-v3:");
    data.extend_from_slice(token.as_bytes());
    let full = sha256_hex(&data);
    full[..16].to_string()
}

pub fn derive_sync_aead_key(token: &str) -> Result<[u8; 32], String> {
    derive_key_hkdf_sha256(token.as_bytes(), b"bodo-connect-v3-salt", b"aes-256-gcm-key")
}

pub fn aead_seal_aes256_gcm(
    key_bytes: &[u8; 32],
    nonce_bytes: &[u8; 12],
    aad_bytes: &[u8],
    plaintext: &[u8],
) -> Result<Vec<u8>, String> {
    let unbound = UnboundKey::new(&AES_256_GCM, key_bytes)
        .map_err(|_| "Error iniciando cifrado AES-256-GCM.".to_string())?;
    let key = LessSafeKey::new(unbound);
    let nonce = Nonce::assume_unique_for_key(*nonce_bytes);
    let mut buf = plaintext.to_vec();
    key.seal_in_place_append_tag(nonce, Aad::from(aad_bytes), &mut buf)
        .map_err(|_| "Error cifrando datos de sincronización.".to_string())?;
    Ok(buf)
}

pub fn aead_open_aes256_gcm(
    key_bytes: &[u8; 32],
    nonce_bytes: &[u8; 12],
    aad_bytes: &[u8],
    ciphertext_and_tag: &[u8],
) -> Result<Vec<u8>, String> {
    if ciphertext_and_tag.len() < 16 {
        return Err("Mensaje cifrado inválido.".to_string());
    }
    let unbound = UnboundKey::new(&AES_256_GCM, key_bytes)
        .map_err(|_| "Error iniciando descifrado AES-256-GCM.".to_string())?;
    let key = LessSafeKey::new(unbound);
    let nonce = Nonce::assume_unique_for_key(*nonce_bytes);
    let mut buf = ciphertext_and_tag.to_vec();
    let plain = key
        .open_in_place(nonce, Aad::from(aad_bytes), &mut buf)
        .map_err(|_| "Falló la autenticación del mensaje cifrado.".to_string())?;
    Ok(plain.to_vec())
}

pub fn generate_x25519_keypair() -> Result<(EphemeralPrivateKey, [u8; 32]), String> {
    let rng = SystemRandom::new();
    let priv_key = EphemeralPrivateKey::generate(&X25519, &rng)
        .map_err(|_| "No se pudo generar clave efímera X25519.".to_string())?;
    let pub_key = priv_key
        .compute_public_key()
        .map_err(|_| "No se pudo calcular clave pública X25519.".to_string())?;
    let mut pub_bytes = [0u8; 32];
    pub_bytes.copy_from_slice(pub_key.as_ref());
    Ok((priv_key, pub_bytes))
}

pub fn derive_x25519_pair_key(
    priv_key: EphemeralPrivateKey,
    peer_pub_bytes: &[u8],
    pin: &str,
) -> Result<[u8; 32], String> {
    if peer_pub_bytes.len() != 32 {
        return Err("Clave pública X25519 inválida.".to_string());
    }
    let peer_pub = UnparsedPublicKey::new(&X25519, peer_pub_bytes);
    agreement::agree_ephemeral(priv_key, &peer_pub, |shared| {
        derive_key_hkdf_sha256(shared, pin.as_bytes(), b"bodo-pair-v3-aes256gcm")
    })
    .map_err(|_| "No se pudo completar el intercambio de claves X25519.".to_string())?
}

/// Atomically replaces `dst` with `tmp` without removing `dst` first on Windows.
pub fn replace_file_atomic(tmp: &Path, dst: &Path) -> std::io::Result<()> {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows::Win32::Storage::FileSystem::{
            MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH, MoveFileExW,
        };
        use windows::core::PCWSTR;

        let src_w: Vec<u16> = tmp
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let dst_w: Vec<u16> = dst
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        unsafe {
            MoveFileExW(
                PCWSTR(src_w.as_ptr()),
                PCWSTR(dst_w.as_ptr()),
                MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
            )
            .map_err(|e| std::io::Error::other(e.to_string()))
        }
    }
    #[cfg(not(windows))]
    {
        std::fs::rename(tmp, dst)
    }
}

pub fn is_valid_youtube_video_id(id: &str) -> bool {
    id.len() == 11
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

pub fn is_valid_stream_key(key: &str) -> bool {
    !key.is_empty()
        && key.len() <= 80
        && !key.contains("..")
        && key
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// Returns true for IPs that must not be reached by untrusted HTTP fetches (SSRF protection).
pub fn is_blocked_ssrf_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || v4.is_unspecified()
                || v4.is_broadcast()
                || v4.is_multicast()
                || v4.is_documentation()
                || (v4.octets()[0] == 100 && (64..=127).contains(&v4.octets()[1])) // CGNAT
        }
        IpAddr::V6(v6) => {
            if let Some(mapped) = v6.to_ipv4_mapped() {
                return is_blocked_ssrf_ip(IpAddr::V4(mapped));
            }
            v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || v6.is_unique_local()
                || v6.is_unicast_link_local()
        }
    }
}

/// Returns true for private/local LAN IP addresses suitable for Bodo Connect peer traffic.
pub fn is_private_lan_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => v4.is_private() || v4.is_loopback() || v4.is_link_local(),
        IpAddr::V6(v6) => {
            if let Some(mapped) = v6.to_ipv4_mapped() {
                return is_private_lan_ip(IpAddr::V4(mapped));
            }
            v6.is_loopback() || v6.is_unique_local() || v6.is_unicast_link_local()
        }
    }
}

/// Echoes back only Bodo's own WebView / dev-server origins for loopback HTTP servers.
pub fn trusted_cors_origin(origin_header: Option<&str>) -> Option<&'static str> {
    let raw = origin_header?.trim();
    match raw {
        "http://tauri.localhost" => Some("http://tauri.localhost"),
        "https://tauri.localhost" => Some("https://tauri.localhost"),
        "tauri://localhost" => Some("tauri://localhost"),
        "http://localhost:1420" => Some("http://localhost:1420"),
        "http://127.0.0.1:1420" => Some("http://127.0.0.1:1420"),
        _ => None,
    }
}

pub fn is_local_host_header(host_header: Option<&str>) -> bool {
    let Some(raw) = host_header.map(str::trim).filter(|s| !s.is_empty()) else {
        return false;
    };
    let host = if raw.starts_with('[') {
        raw.split(']').next().unwrap_or("").trim_start_matches('[')
    } else {
        raw.split(':').next().unwrap_or("")
    };
    host.eq_ignore_ascii_case("127.0.0.1")
        || host.eq_ignore_ascii_case("localhost")
        || host == "::1"
}

pub fn is_allowed_github_download_url(url: &Url) -> bool {
    if url.scheme() != "https" {
        return false;
    }
    matches!(
        url.host_str().map(|s| s.to_ascii_lowercase()).as_deref(),
        Some("github.com")
            | Some("objects.githubusercontent.com")
            | Some("release-assets.githubusercontent.com")
    )
}

pub fn github_release_redirect_policy() -> reqwest::redirect::Policy {
    reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() >= 8 {
            return attempt.error("Demasiadas redirecciones al descargar desde GitHub.");
        }
        if is_allowed_github_download_url(attempt.url()) {
            attempt.follow()
        } else {
            attempt.error("Redirección bloqueada fuera de GitHub Releases.")
        }
    })
}

pub fn is_safe_windows_explorer_dir(path: &Path) -> bool {
    let raw = path.to_string_lossy();
    if raw.starts_with(r"\\") || raw.starts_with("//") {
        return false;
    }
    path.is_absolute() && path.is_dir()
}

pub fn parse_sha256sums_for_asset(sums_text: &str, asset_name: &str) -> Option<String> {
    for line in sums_text.lines() {
        let mut parts = line.split_whitespace();
        let hash = parts.next()?;
        let name = parts.next()?.trim_start_matches('*');
        if name.eq_ignore_ascii_case(asset_name)
            && hash.len() == 64
            && hash.bytes().all(|b| b.is_ascii_hexdigit())
        {
            return Some(hash.to_ascii_lowercase());
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_ids_and_keys() {
        assert!(is_valid_youtube_video_id("dQw4w9WgXcQ"));
        assert!(is_valid_youtube_video_id("-QzkAVfbgKM"));
        assert!(!is_valid_youtube_video_id("../evil"));
        assert!(!is_valid_youtube_video_id("short"));
        assert!(!is_valid_youtube_video_id("--exec=cmd!"));

        assert!(is_valid_stream_key("dQw4w9WgXcQ-high"));
        assert!(!is_valid_stream_key("../secret"));
        assert!(!is_valid_stream_key("foo\\bar"));
        assert!(!is_valid_stream_key(""));
    }

    #[test]
    fn generates_csprng_values_with_expected_shape() {
        let pin = random_six_digit_pin().unwrap();
        assert_eq!(pin.len(), 6);
        assert!(!pin.starts_with('0'));
        assert!(pin.chars().all(|c| c.is_ascii_digit()));

        let tok = random_alphanumeric(32).unwrap();
        assert_eq!(tok.len(), 32);
        assert!(tok.chars().all(|c| c.is_ascii_alphanumeric()));

        assert!(constant_time_eq("abc123", "abc123"));
        assert!(!constant_time_eq("abc123", "abc124"));
        assert!(!constant_time_eq("abc", "abcd"));
    }

    #[test]
    fn detects_ssrf_and_lan_ips() {
        assert!(is_blocked_ssrf_ip("127.0.0.1".parse().unwrap()));
        assert!(is_blocked_ssrf_ip("169.254.169.254".parse().unwrap()));
        assert!(is_blocked_ssrf_ip("10.0.0.5".parse().unwrap()));
        assert!(is_blocked_ssrf_ip("192.168.1.1".parse().unwrap()));
        assert!(is_blocked_ssrf_ip("::1".parse().unwrap()));
        assert!(!is_blocked_ssrf_ip("151.101.1.69".parse().unwrap()));

        assert!(is_private_lan_ip("192.168.1.10".parse().unwrap()));
        assert!(is_private_lan_ip("10.1.2.3".parse().unwrap()));
        assert!(!is_private_lan_ip("8.8.8.8".parse().unwrap()));
    }

    #[test]
    fn validates_origins_hosts_and_sha256sums() {
        assert_eq!(
            trusted_cors_origin(Some("http://tauri.localhost")),
            Some("http://tauri.localhost")
        );
        assert_eq!(trusted_cors_origin(Some("https://evil.example")), None);
        assert!(is_local_host_header(Some("127.0.0.1:47825")));
        assert!(is_local_host_header(Some("localhost:47825")));
        assert!(!is_local_host_header(Some("evil.example:47825")));

        let sample = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef  yt-dlp.exe\n";
        assert_eq!(
            parse_sha256sums_for_asset(sample, "yt-dlp.exe").as_deref(),
            Some("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef")
        );
        assert!(parse_sha256sums_for_asset(sample, "other.exe").is_none());
    }

    #[test]
    fn encodes_base64_rfc4648_vectors() {
        assert_eq!(base64_encode(b""), "");
        assert_eq!(base64_encode(b"f"), "Zg==");
        assert_eq!(base64_encode(b"fo"), "Zm8=");
        assert_eq!(base64_encode(b"foo"), "Zm9v");
        assert_eq!(base64_encode(b"foobar"), "Zm9vYmFy");
    }
}
