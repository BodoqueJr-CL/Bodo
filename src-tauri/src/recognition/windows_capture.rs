use std::ptr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use reqwest::Client;
use tokio::sync::Notify;
use windows::Win32::Media::Audio::{
    AUDCLNT_BUFFERFLAGS_SILENT, AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM,
    AUDCLNT_STREAMFLAGS_LOOPBACK, AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY, IAudioCaptureClient,
    IAudioClient, IMMDeviceEnumerator, MMDeviceEnumerator, WAVEFORMATEX, eCapture, eMultimedia,
    eRender,
};
use windows::Win32::System::Com::{
    CLSCTX_ALL, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx, CoUninitialize,
};

use super::{Match, SAMPLE_RATE, Source, fingerprint, shazam};

const SECONDS: u32 = 10;
const BYTES_PER_SAMPLE: usize = 2;
const SAMPLE_COUNT: usize = (SAMPLE_RATE * SECONDS) as usize;

#[derive(Default)]
struct Cancellation {
    cancelled: AtomicBool,
    notify: Notify,
}

static CURRENT: Mutex<Option<Arc<Cancellation>>> = Mutex::new(None);

struct Session;

impl Drop for Session {
    fn drop(&mut self) {
        if let Ok(mut current) = CURRENT.lock() {
            *current = None;
        }
    }
}

pub fn cancel() {
    if let Ok(current) = CURRENT.lock()
        && let Some(cancellation) = current.as_ref()
    {
        cancellation.cancelled.store(true, Ordering::Relaxed);
        cancellation.notify.notify_one();
    }
}

pub async fn recognize(source: Source, client: &Client) -> Result<Option<Match>, &'static str> {
    let cancellation = Arc::new(Cancellation::default());
    let _session = {
        let mut current = CURRENT.lock().map_err(|_| "unavailable")?;
        if current.is_some() {
            return Err("busy");
        }
        *current = Some(Arc::clone(&cancellation));
        Session
    };

    let capture_cancellation = Arc::clone(&cancellation);
    let (fingerprint, sample_ms) = tauri::async_runtime::spawn_blocking(move || {
        let pcm = capture(source, &capture_cancellation)?;
        if capture_cancellation.cancelled.load(Ordering::Relaxed) {
            return Err("cancelled");
        }
        if pcm.len() < SAMPLE_COUNT / 2 || !has_signal(&pcm) {
            return Err("noAudio");
        }
        let sample_ms = pcm.len() as u32 * 1_000 / SAMPLE_RATE;
        let fingerprint = fingerprint::generate(&pcm, &capture_cancellation.cancelled)?;
        Ok((fingerprint, sample_ms))
    })
    .await
    .map_err(|_| "captureFailed")??;
    if cancellation.cancelled.load(Ordering::Relaxed) {
        return Err("cancelled");
    }
    let Some(fingerprint) = fingerprint else {
        return Ok(None);
    };
    tokio::select! {
        biased;
        _ = cancellation.notify.notified() => Err("cancelled"),
        result = shazam::identify(client, &fingerprint, sample_ms) => result,
    }
}

struct ComApartment;

impl Drop for ComApartment {
    fn drop(&mut self) {
        // This guard is created only after successful initialization on this thread.
        unsafe { CoUninitialize() };
    }
}

fn capture(source: Source, cancellation: &Cancellation) -> Result<Vec<i16>, &'static str> {
    let device_error = match source {
        Source::System => "systemUnavailable",
        Source::Microphone => "micUnavailable",
    };
    // All WASAPI interfaces stay on this thread and are dropped before COM is uninitialized.
    unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED)
            .ok()
            .map_err(|_| device_error)?;
        let _com = ComApartment;
        let devices: IMMDeviceEnumerator =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).map_err(|_| device_error)?;
        let (direction, loopback) = match source {
            Source::System => (eRender, AUDCLNT_STREAMFLAGS_LOOPBACK),
            Source::Microphone => (eCapture, 0),
        };
        let device = devices
            .GetDefaultAudioEndpoint(direction, eMultimedia)
            .map_err(|_| device_error)?;
        let client: IAudioClient = device
            .Activate(CLSCTX_ALL, None)
            .map_err(|_| device_error)?;
        let format = WAVEFORMATEX {
            wFormatTag: 1, // WAVE_FORMAT_PCM
            nChannels: 1,
            nSamplesPerSec: SAMPLE_RATE,
            nAvgBytesPerSec: SAMPLE_RATE * BYTES_PER_SAMPLE as u32,
            nBlockAlign: BYTES_PER_SAMPLE as u16,
            wBitsPerSample: 16,
            cbSize: 0,
        };
        client
            .Initialize(
                AUDCLNT_SHAREMODE_SHARED,
                loopback
                    | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM
                    | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY,
                2_000_000, // 200 ms device buffer, in 100 ns units
                0,
                &format,
                None,
            )
            .map_err(|_| device_error)?;
        let capture: IAudioCaptureClient = client.GetService().map_err(|_| device_error)?;
        client.Start().map_err(|_| device_error)?;
        let result = read_capture(&capture, cancellation);
        let _ = client.Stop();
        result.map_err(|_| "captureFailed")
    }
}

fn read_capture(
    capture: &IAudioCaptureClient,
    cancellation: &Cancellation,
) -> windows::core::Result<Vec<i16>> {
    let deadline = Instant::now() + Duration::from_millis(u64::from(SECONDS) * 1_000 + 750);
    let mut pcm = Vec::with_capacity(SAMPLE_COUNT);
    while pcm.len() < SAMPLE_COUNT
        && Instant::now() < deadline
        && !cancellation.cancelled.load(Ordering::Relaxed)
    {
        // Read and release a packet before asking WASAPI for another on this thread.
        unsafe {
            if capture.GetNextPacketSize()? == 0 {
                std::thread::sleep(Duration::from_millis(10));
                continue;
            }
            let (mut data, mut frames, mut flags) = (ptr::null_mut(), 0, 0);
            capture.GetBuffer(&mut data, &mut frames, &mut flags, None, None)?;
            let count = (frames as usize).min(SAMPLE_COUNT - pcm.len());
            if data.is_null() || flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32 != 0 {
                pcm.resize(pcm.len() + count, 0);
            } else {
                let bytes = std::slice::from_raw_parts(data, count * BYTES_PER_SAMPLE);
                pcm.extend(
                    bytes
                        .chunks_exact(BYTES_PER_SAMPLE)
                        .map(|sample| i16::from_le_bytes([sample[0], sample[1]])),
                );
            }
            capture.ReleaseBuffer(frames)?;
        }
    }
    Ok(pcm)
}

fn has_signal(pcm: &[i16]) -> bool {
    pcm.iter()
        .filter(|sample| sample.unsigned_abs() >= 64)
        .take(160)
        .count()
        == 160
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn silence_and_signal_are_distinguished_before_recognition() {
        assert!(!has_signal(&[0; 640]));
        assert!(!has_signal(&[63; 640]));
        assert!(has_signal(&[-80; 640]));
    }
}
