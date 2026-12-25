use std::net::IpAddr;
use std::path::Path;

use reqwest::Url;
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;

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
    let mut out = String::with_capacity(digest.len() * 2);
    for b in digest {
        out.push_str(&format!("{b:02x}"));
    }
    out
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
}
