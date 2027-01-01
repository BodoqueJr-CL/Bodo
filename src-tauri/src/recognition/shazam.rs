use std::time::{Duration, SystemTime, UNIX_EPOCH};

use base64::{Engine, engine::general_purpose::STANDARD};
use reqwest::{Client, RequestBuilder};
use serde_json::{Value, json};
use uuid::{Builder, Uuid};

use super::Match;

const ENDPOINT: &str = "https://amp.shazam.com/discovery/v5/en/US/iphone/-/tag";
const MAX_RESPONSE_BYTES: usize = 512 * 1024;

fn request_id() -> Result<String, &'static str> {
    let mut bytes = [0; 16];
    getrandom::getrandom(&mut bytes).map_err(|_| "recognitionFailed")?;
    let id = Builder::from_random_bytes(bytes).into_uuid();
    Ok(id
        .hyphenated()
        .encode_upper(&mut Uuid::encode_buffer())
        .to_owned())
}

fn recognition_request(
    client: &Client,
    fingerprint: &[u8],
    sample_ms: u32,
) -> Result<RequestBuilder, &'static str> {
    let session = request_id()?;
    let request = request_id()?;
    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64;
    let uri = format!(
        "data:audio/vnd.shazam.sig;base64,{}",
        STANDARD.encode(fingerprint)
    );

    Ok(client
        .post(format!("{ENDPOINT}/{session}/{request}"))
        .timeout(Duration::from_secs(18))
        .header("X-Shazam-Platform", "IPHONE")
        .header("X-Shazam-AppVersion", "14.1.0")
        .header(
            reqwest::header::USER_AGENT,
            "Shazam/3685 CFNetwork/1197 Darwin/20.0.0",
        )
        .header(reqwest::header::ACCEPT, "application/json")
        .header(reqwest::header::ACCEPT_LANGUAGE, "en-US")
        .query(&[
            ("sync", "true"),
            ("webv3", "true"),
            ("sampling", "true"),
            ("shazamapiversion", "v3"),
        ])
        .json(&json!({
            "timezone": "UTC",
            "signature": { "uri": uri, "samplems": sample_ms },
            "timestamp": timestamp,
            "context": {},
            "geolocation": {},
        })))
}

pub(super) async fn identify(
    client: &Client,
    fingerprint: &[u8],
    sample_ms: u32,
) -> Result<Option<Match>, &'static str> {
    let mut response = recognition_request(client, fingerprint, sample_ms)?
        .send()
        .await
        .map_err(request_error)?
        .error_for_status()
        .map_err(request_error)?;
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(request_error)? {
        if bytes.len() + chunk.len() > MAX_RESPONSE_BYTES {
            return Err("recognitionFailed");
        }
        bytes.extend_from_slice(&chunk);
    }
    parse_match(&bytes)
}

fn request_error(error: reqwest::Error) -> &'static str {
    if error.is_connect() || error.is_timeout() {
        "recognitionNetwork"
    } else {
        "recognitionFailed"
    }
}

fn parse_match(output: &[u8]) -> Result<Option<Match>, &'static str> {
    let response: Value = serde_json::from_slice(output).map_err(|_| "recognitionFailed")?;
    let Some(track) = response.get("track").filter(|track| !track.is_null()) else {
        return if response
            .get("matches")
            .and_then(Value::as_array)
            .is_some_and(Vec::is_empty)
        {
            Ok(None)
        } else {
            Err("recognitionFailed")
        };
    };
    let title = track
        .get("title")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|title| !title.is_empty())
        .ok_or("recognitionFailed")?;
    let artist = track
        .get("subtitle")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    Ok(Some(Match {
        title: title.chars().take(120).collect(),
        artist: artist.chars().take(120).collect(),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn request_contains_only_the_encoded_fingerprint_and_its_duration() {
        let request = recognition_request(&Client::new(), &[128, 37, 254, 202], 10_000)
            .unwrap()
            .build()
            .unwrap();
        assert_eq!(request.url().host_str(), Some("amp.shazam.com"));
        assert_eq!(request.method(), reqwest::Method::POST);
        let body: Value =
            serde_json::from_slice(request.body().unwrap().as_bytes().unwrap()).unwrap();
        assert_eq!(
            body["signature"],
            json!({
                "uri": "data:audio/vnd.shazam.sig;base64,gCX+yg==",
                "samplems": 10000,
            })
        );
        assert_eq!(body["geolocation"], json!({}));
    }

    #[test]
    fn distinguishes_a_match_from_no_match_and_invalid_responses() {
        let song = parse_match(br#"{"track":{"title":" Track ","subtitle":" Artist "}}"#)
            .unwrap()
            .unwrap();
        assert_eq!(song.title, "Track");
        assert_eq!(song.artist, "Artist");
        assert!(parse_match(br#"{"matches":[]}"#).unwrap().is_none());
        assert!(parse_match(br#"{"matches":[{}]}"#).is_err());
        assert!(parse_match(br#"{"error":"unavailable"}"#).is_err());
    }
}
