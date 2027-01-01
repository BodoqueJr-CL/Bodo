// SPDX-License-Identifier: GPL-3.0-only
// Adapted from SongRec (Copyright 2020–2026 Marin Moulinier and contributors).
// https://github.com/marin-m/SongRec/tree/7f488c72/src/fingerprinting

use std::f64::consts::TAU;
use std::sync::atomic::{AtomicBool, Ordering};

use super::SAMPLE_RATE;

const WINDOW: usize = 2048;
const HOP: usize = 128;
const BINS: usize = WINDOW / 2 + 1;
const SPECTRA: usize = 256;
const PEAK_DELAY: usize = 45;
const FREQUENCY_NEIGHBORS: [isize; 8] = [-10, -7, -4, -3, 1, 2, 5, 8];
const TIME_NEIGHBORS: [isize; 14] = [
    -53, -45, -91, -84, -77, -70, -63, -56, -42, -35, -28, -21, -14, -7,
];
const HEADER_BYTES: usize = 48;

struct Peak {
    frame: u32,
    magnitude: u16,
    frequency_bin: u16,
}

pub(super) fn generate(
    pcm: &[i16],
    cancelled: &AtomicBool,
) -> Result<Option<Vec<u8>>, &'static str> {
    let mut samples = vec![0; WINDOW - HOP];
    samples.extend_from_slice(pcm);
    let mut fft = Spectrum::new();
    let mut power = vec![[0.0; BINS]; SPECTRA];
    let mut spread = vec![[0.0; BINS]; SPECTRA];
    let mut bands: [Vec<Peak>; 4] = std::array::from_fn(|_| Vec::new());

    for (frame, window) in samples.windows(WINDOW).step_by(HOP).enumerate() {
        if cancelled.load(Ordering::Relaxed) {
            return Err("cancelled");
        }
        let slot = frame % SPECTRA;
        fft.power(window, &mut power[slot]);
        spread[slot] = power[slot];
        for bin in 0..BINS - 2 {
            let spectrum = &mut spread[slot];
            spectrum[bin] = spectrum[bin].max(spectrum[bin + 1]).max(spectrum[bin + 2]);
        }
        let current = spread[slot];
        for frames_back in [1, 3, 6] {
            let previous = (slot + SPECTRA - frames_back) % SPECTRA;
            for (previous, current) in spread[previous].iter_mut().zip(current) {
                *previous = previous.max(current);
            }
        }

        if frame >= PEAK_DELAY {
            collect_peaks(frame, &power, &spread, &mut bands);
        }
    }

    Ok(bands
        .iter()
        .any(|band| !band.is_empty())
        .then(|| encode(pcm.len(), &bands)))
}

fn collect_peaks(
    frame: usize,
    power: &[[f32; BINS]],
    spread: &[[f32; BINS]],
    bands: &mut [Vec<Peak>; 4],
) {
    let peak_frame = frame - PEAK_DELAY;
    let spectrum = &power[peak_frame % SPECTRA];
    let next_slot = ((frame + 1) % SPECTRA) as isize;
    let nearby = &spread[(next_slot - 49).rem_euclid(SPECTRA as isize) as usize];
    let temporal = TIME_NEIGHBORS
        .map(|offset| &spread[(next_slot + offset).rem_euclid(SPECTRA as isize) as usize]);

    for bin in 10..BINS - 10 {
        let peak = spectrum[bin];
        if peak < 1.0 / 64.0
            || peak < nearby[bin - 1]
            || FREQUENCY_NEIGHBORS
                .iter()
                .any(|offset| peak <= nearby[bin.wrapping_add_signed(*offset)])
            || temporal.iter().any(|neighbor| peak <= neighbor[bin - 1])
        {
            continue;
        }

        let magnitude = |power: f32| power.ln().max(1.0 / 64.0) * 1477.3 + 6144.0;
        let center = magnitude(peak);
        let left = magnitude(spectrum[bin - 1]);
        let right = magnitude(spectrum[bin + 1]);
        let curvature = 2.0 * center - left - right;
        let correction = if curvature > 0.0 {
            (right - left) * 32.0 / curvature
        } else {
            0.0
        };
        let frequency_bin = (bin as i32 * 64 + correction as i32) as u16;
        let hz = u32::from(frequency_bin) * SAMPLE_RATE / (WINDOW as u32 * 64);
        let band = match hz {
            250..=519 => 0,
            520..=1449 => 1,
            1450..=3499 => 2,
            3500..=5500 => 3,
            _ => continue,
        };
        bands[band].push(Peak {
            frame: peak_frame as u32,
            magnitude: center as u16,
            frequency_bin,
        });
    }
}

struct Spectrum {
    coefficients: Vec<f32>,
    reverse_bits: Vec<usize>,
    roots: Vec<(f32, f32)>,
    scratch: Vec<(f32, f32)>,
}

impl Spectrum {
    fn new() -> Self {
        Self {
            coefficients: (1..=WINDOW)
                .map(|i| (0.5 - 0.5 * (TAU * i as f64 / (WINDOW + 1) as f64).cos()) as f32)
                .collect(),
            reverse_bits: (0..WINDOW)
                .map(|i| i.reverse_bits() >> (usize::BITS - WINDOW.ilog2()))
                .collect(),
            roots: (0..WINDOW / 2)
                .map(|i| {
                    let (sin, cos) = (-TAU * i as f64 / WINDOW as f64).sin_cos();
                    (cos as f32, sin as f32)
                })
                .collect(),
            scratch: vec![(0.0, 0.0); WINDOW],
        }
    }

    fn power(&mut self, samples: &[i16], output: &mut [f32; BINS]) {
        for (&sample, (&coefficient, &index)) in samples
            .iter()
            .zip(self.coefficients.iter().zip(&self.reverse_bits))
        {
            self.scratch[index] = (f32::from(sample) * coefficient, 0.0);
        }

        // Iterative radix-2 FFT. Only the nonnegative frequencies are needed for PCM.
        for stage in 1..=WINDOW.ilog2() {
            let width = 1 << stage;
            let half = width / 2;
            for chunk in self.scratch.chunks_exact_mut(width) {
                let (low, high) = chunk.split_at_mut(half);
                for (i, (a, b)) in low.iter_mut().zip(high).enumerate() {
                    let (cos, sin) = self.roots[i * (WINDOW / width)];
                    let re = b.0 * cos - b.1 * sin;
                    let im = b.0 * sin + b.1 * cos;
                    *b = (a.0 - re, a.1 - im);
                    *a = (a.0 + re, a.1 + im);
                }
            }
        }
        for (output, &(re, im)) in output.iter_mut().zip(&self.scratch) {
            *output = ((re * re + im * im) / 131_072.0).max(1e-10);
        }
    }
}

fn encode(sample_count: usize, bands: &[Vec<Peak>; 4]) -> Vec<u8> {
    let fields: [u32; 14] = [
        0xcafe2580,
        0,
        0,
        0x94119c00,
        0,
        0,
        0,
        3 << 27,
        0,
        0,
        sample_count as u32 + SAMPLE_RATE * 24 / 100,
        0x007c0000,
        0x40000000,
        0,
    ];
    let mut output = Vec::new();
    for field in fields {
        output.extend_from_slice(&field.to_le_bytes());
    }
    for (band, peaks) in bands
        .iter()
        .enumerate()
        .filter(|(_, peaks)| !peaks.is_empty())
    {
        output.extend_from_slice(&(0x60030040 + band as u32).to_le_bytes());
        let length_offset = output.len();
        output.extend_from_slice(&[0; 4]);
        let start = output.len();
        let mut previous = 0;
        for peak in peaks {
            if peak.frame - previous >= 255 {
                output.push(0xff);
                output.extend_from_slice(&peak.frame.to_le_bytes());
                previous = peak.frame;
            }
            output.push((peak.frame - previous) as u8);
            output.extend_from_slice(&peak.magnitude.to_le_bytes());
            output.extend_from_slice(&peak.frequency_bin.to_le_bytes());
            previous = peak.frame;
        }
        let length = (output.len() - start) as u32;
        output[length_offset..start].copy_from_slice(&length.to_le_bytes());
        output.resize(output.len().next_multiple_of(4), 0);
    }

    let size = ((output.len() - HEADER_BYTES) as u32).to_le_bytes();
    output[8..12].copy_from_slice(&size);
    output[52..56].copy_from_slice(&size);
    let checksum = crc32fast::hash(&output[8..]);
    output[4..8].copy_from_slice(&checksum.to_le_bytes());
    output
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn transform_finds_a_tone_at_the_expected_bin() {
        let pcm: Vec<_> = (0..WINDOW)
            .map(|i| (12_000.0 * (TAU * i as f64 / 16.0).sin()) as i16)
            .collect();
        let mut power = [0.0; BINS];
        Spectrum::new().power(&pcm, &mut power);
        let strongest = power
            .iter()
            .enumerate()
            .max_by(|a, b| a.1.total_cmp(b.1))
            .unwrap();
        assert_eq!(strongest.0, 128);
    }

    #[test]
    fn fingerprints_an_audio_pulse_and_respects_silence_and_cancellation() {
        let cancelled = AtomicBool::new(false);
        let silence = vec![0; 2 * SAMPLE_RATE as usize];
        assert!(generate(&silence, &cancelled).unwrap().is_none());
        let mut pcm = silence;
        for (i, sample) in pcm[4000..6000].iter_mut().enumerate() {
            let envelope = (std::f64::consts::PI * i as f64 / 2000.0).sin();
            *sample = (12000.0 * envelope * (TAU * i as f64 / 16.0).sin()) as i16;
        }
        let encoded = generate(&pcm, &cancelled).unwrap().unwrap();
        assert_eq!(&encoded[..4], &0xcafe2580u32.to_le_bytes());
        assert!(encoded.len() > HEADER_BYTES + 8);
        cancelled.store(true, Ordering::Relaxed);
        assert_eq!(generate(&pcm, &cancelled), Err("cancelled"));
    }

    #[test]
    fn encodes_peak_deltas_and_a_long_gap_with_the_expected_layout() {
        let peaks = vec![
            Peak {
                frame: 6,
                magnitude: 0x1234,
                frequency_bin: 0x3456,
            },
            Peak {
                frame: 300,
                magnitude: 0x5678,
                frequency_bin: 0x789a,
            },
        ];
        let encoded = encode(16_000, &[Vec::new(), peaks, Vec::new(), Vec::new()]);
        let size = ((encoded.len() - HEADER_BYTES) as u32).to_le_bytes();
        assert_eq!(&encoded[8..12], &size);
        assert_eq!(&encoded[52..56], &size);
        assert_eq!(&encoded[40..44], &19_840u32.to_le_bytes());
        assert_eq!(&encoded[56..64], &[0x41, 0, 3, 0x60, 15, 0, 0, 0]);
        assert_eq!(
            &encoded[64..],
            &[
                6, 0x34, 0x12, 0x56, 0x34, 0xff, 44, 1, 0, 0, 0, 0x78, 0x56, 0x9a, 0x78, 0
            ]
        );
    }
}
