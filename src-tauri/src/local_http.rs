use std::fs::File;
use std::io::{Read as _, Seek as _, SeekFrom};
use std::path::PathBuf;
use std::time::Duration;

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

const MAX_REQUEST_HEADER_BYTES: usize = 8192;
const STREAM_CHUNK_BYTES: usize = 64 * 1024;

pub struct LocalHttpRequest {
    pub method: String,
    pub target: String,
    pub range: Option<String>,
    pub origin: Option<String>,
}

/// Parses a single HTTP byte-range header against `file_size`.
/// Supports closed (`bytes=A-B`), open (`bytes=N-`), and suffix (`bytes=-N`) ranges.
pub fn parse_http_range(
    range_header: Option<&str>,
    file_size: u64,
    open_chunk_bytes: u64,
    max_chunk_bytes: u64,
) -> Result<Option<(u64, u64)>, ()> {
    let Some(raw) = range_header.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    if file_size == 0 {
        return Err(());
    }
    let Some(spec) = raw.strip_prefix("bytes=") else {
        return Ok(None);
    };
    let first = spec.split(',').next().unwrap_or("").trim();
    let Some((start_s, end_s)) = first.split_once('-') else {
        return Err(());
    };
    let start_s = start_s.trim();
    let end_s = end_s.trim();

    if start_s.is_empty() {
        let suffix = end_s.parse::<u64>().map_err(|_| ())?;
        if suffix == 0 {
            return Err(());
        }
        return Ok(Some((file_size.saturating_sub(suffix), file_size - 1)));
    }

    let start = start_s.parse::<u64>().map_err(|_| ())?;
    if start >= file_size {
        return Err(());
    }

    if end_s.is_empty() {
        let end = start.saturating_add(open_chunk_bytes).min(file_size - 1);
        Ok(Some((start, end)))
    } else {
        let requested_end = end_s.parse::<u64>().map_err(|_| ())?;
        if requested_end < start {
            return Err(());
        }
        let end = requested_end
            .min(file_size - 1)
            .min(start.saturating_add(max_chunk_bytes));
        Ok(Some((start, end)))
    }
}

pub fn cors_header_block(origin: Option<&str>) -> String {
    match crate::security::trusted_cors_origin(origin) {
        Some(allowed) => format!("Access-Control-Allow-Origin: {allowed}\r\nVary: Origin\r\n"),
        None => String::new(),
    }
}

pub async fn read_http_request(stream: &mut TcpStream) -> std::io::Result<Option<LocalHttpRequest>> {
    let mut buf = vec![0u8; MAX_REQUEST_HEADER_BYTES];
    let mut filled = 0usize;

    let read_ok = tokio::time::timeout(Duration::from_secs(10), async {
        loop {
            let n = stream.read(&mut buf[filled..]).await?;
            if n == 0 {
                return Ok::<bool, std::io::Error>(false);
            }
            filled += n;
            if buf[..filled].windows(4).any(|w| w == b"\r\n\r\n") || filled >= buf.len() {
                return Ok(true);
            }
        }
    })
    .await;

    match read_ok {
        Ok(Ok(true)) => {}
        _ => return Ok(None),
    }

    let req_str = String::from_utf8_lossy(&buf[..filled]);
    let mut lines = req_str.split("\r\n");
    let request_line = lines.next().unwrap_or("");
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("").to_string();
    let target = parts.next().unwrap_or("").to_string();

    let mut range: Option<String> = None;
    let mut origin: Option<String> = None;
    for line in lines {
        if line.is_empty() {
            break;
        }
        if let Some((k, v)) = line.split_once(':') {
            let key = k.trim();
            if key.eq_ignore_ascii_case("range") {
                range = Some(v.trim().to_string());
            } else if key.eq_ignore_ascii_case("origin") {
                origin = Some(v.trim().to_string());
            }
        }
    }

    Ok(Some(LocalHttpRequest {
        method,
        target,
        range,
        origin,
    }))
}

pub async fn write_empty_status(
    stream: &mut TcpStream,
    status_line: &str,
    cors_hdr: &str,
    extra_headers: &str,
) -> std::io::Result<()> {
    let resp = format!("{status_line}\r\n{cors_hdr}{extra_headers}Connection: close\r\n\r\n");
    stream.write_all(resp.as_bytes()).await
}

/// Streams a local file (or byte range) over HTTP/1.1 using bounded 64 KiB chunks.
#[allow(clippy::too_many_arguments)]
pub async fn serve_file_range(
    stream: &mut TcpStream,
    path: PathBuf,
    file_size: u64,
    mime: &str,
    is_head: bool,
    range_header: Option<&str>,
    cors_hdr: &str,
    open_chunk_bytes: u64,
    max_chunk_bytes: u64,
) -> std::io::Result<()> {
    let parsed_range = match parse_http_range(range_header, file_size, open_chunk_bytes, max_chunk_bytes) {
        Ok(r) => r,
        Err(()) => {
            let extra = format!("Content-Range: bytes */{file_size}\r\nContent-Length: 0\r\n");
            return write_empty_status(
                stream,
                "HTTP/1.1 416 Range Not Satisfiable",
                cors_hdr,
                &extra,
            )
            .await;
        }
    };

    let (status_line, start, length, content_range_hdr) = match parsed_range {
        Some((s, e)) => (
            "HTTP/1.1 206 Partial Content",
            s,
            e - s + 1,
            format!("Content-Range: bytes {s}-{e}/{file_size}\r\n"),
        ),
        None => ("HTTP/1.1 200 OK", 0, file_size, String::new()),
    };

    let header_block = format!(
        "{status_line}\r\n\
         Content-Type: {mime}\r\n\
         Content-Length: {length}\r\n\
         Accept-Ranges: bytes\r\n\
         {content_range_hdr}\
         {cors_hdr}\
         Access-Control-Expose-Headers: Content-Range, Content-Length, Accept-Ranges, Content-Type\r\n\
         Cache-Control: no-store\r\n\
         Connection: close\r\n\r\n"
    );
    stream.write_all(header_block.as_bytes()).await?;

    if is_head || length == 0 {
        stream.flush().await?;
        return Ok(());
    }

    let (tx, mut rx) = tokio::sync::mpsc::channel::<Vec<u8>>(4);
    let reader_task = tokio::task::spawn_blocking(move || -> std::io::Result<()> {
        let mut file = File::open(&path)?;
        file.seek(SeekFrom::Start(start))?;
        let mut remaining = length;
        let mut scratch = vec![0u8; STREAM_CHUNK_BYTES];
        while remaining > 0 {
            let to_read = (remaining as usize).min(scratch.len());
            let n = file.read(&mut scratch[..to_read])?;
            if n == 0 {
                break;
            }
            if tx.blocking_send(scratch[..n].to_vec()).is_err() {
                break;
            }
            remaining -= n as u64;
        }
        Ok(())
    });

    while let Some(chunk) = rx.recv().await {
        stream.write_all(&chunk).await?;
    }
    let _ = reader_task.await;
    stream.flush().await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_ranges_consistently() {
        let size = 3_800_000u64;
        let open_chunk = 1_048_575u64;
        let max_chunk = 2_097_151u64;

        assert_eq!(parse_http_range(None, size, open_chunk, max_chunk), Ok(None));
        assert_eq!(
            parse_http_range(Some("bytes=0-"), size, open_chunk, max_chunk),
            Ok(Some((0, open_chunk)))
        );
        assert_eq!(
            parse_http_range(Some("bytes=100-500"), size, open_chunk, max_chunk),
            Ok(Some((100, 500)))
        );
        assert_eq!(
            parse_http_range(Some("bytes=0-99999999"), size, open_chunk, max_chunk),
            Ok(Some((0, max_chunk)))
        );
        assert_eq!(
            parse_http_range(Some("bytes=-1024"), size, open_chunk, max_chunk),
            Ok(Some((size - 1024, size - 1)))
        );
        assert_eq!(parse_http_range(Some("bytes=-0"), size, open_chunk, max_chunk), Err(()));
        assert_eq!(parse_http_range(Some("bytes=500-100"), size, open_chunk, max_chunk), Err(()));
        assert_eq!(parse_http_range(Some("bytes=99999999-"), size, open_chunk, max_chunk), Err(()));
        assert_eq!(parse_http_range(Some("bytes=0-10"), 0, open_chunk, max_chunk), Err(()));
    }
}
