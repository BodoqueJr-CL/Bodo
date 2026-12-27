import { hslToRgb, rgbToHex, rgbToHsl } from "./colorUtils";
import { fetchImageDataUrl } from "./soundcloud";

const MAX_CACHE = 200;
const colorCache = new Map<string, string | null>();

function remember(key: string, value: string | null) {
  if (colorCache.size >= MAX_CACHE && !colorCache.has(key)) {
    const firstKey = colorCache.keys().next().value;
    if (firstKey !== undefined) colorCache.delete(firstKey);
  }
  colorCache.set(key, value);
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Image decode failed"));
    img.src = src;
  });
}

export async function extractDominantArtworkColor(
  artworkUrl: string,
): Promise<string | null> {
  const key = artworkUrl.trim();
  if (!key) return null;
  if (colorCache.has(key)) {
    return colorCache.get(key) ?? null;
  }

  try {
    const dataUrl = key.startsWith("data:")
      ? key
      : await fetchImageDataUrl(key);
    const img = await loadImage(dataUrl);

    const size = 36;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
      remember(key, null);
      return null;
    }

    ctx.drawImage(img, 0, 0, size, size);
    const { data } = ctx.getImageData(0, 0, size, size);

    const binCount = 24;
    const weights = new Float64Array(binCount);
    const sinSums = new Float64Array(binCount);
    const cosSums = new Float64Array(binCount);
    const satSums = new Float64Array(binCount);
    const lightSums = new Float64Array(binCount);

    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      if (a < 180) continue;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const { h, s, l } = rgbToHsl(r, g, b);

      // Ignore near-black, near-white, and desaturated grays
      if (l < 0.12 || l > 0.9 || s < 0.16) continue;

      const weight = Math.pow(s, 1.6) * Math.max(0.15, 1 - Math.abs(l - 0.5) * 1.4);
      const bin = Math.min(binCount - 1, Math.floor((h / 360) * binCount));
      const rad = (h * Math.PI) / 180;

      weights[bin] += weight;
      sinSums[bin] += Math.sin(rad) * weight;
      cosSums[bin] += Math.cos(rad) * weight;
      satSums[bin] += s * weight;
      lightSums[bin] += l * weight;
    }

    let bestBin = -1;
    let bestWeight = 0;
    for (let i = 0; i < binCount; i += 1) {
      if (weights[i] > bestWeight) {
        bestWeight = weights[i];
        bestBin = i;
      }
    }

    if (bestBin < 0 || bestWeight <= 0.01) {
      remember(key, null);
      return null;
    }

    const avgHue =
      ((Math.atan2(sinSums[bestBin], cosSums[bestBin]) * 180) / Math.PI + 360) %
      360;
    const rawSat = satSums[bestBin] / bestWeight;
    const rawLight = lightSums[bestBin] / bestWeight;
    const clampedSat = Math.max(0.55, Math.min(0.92, rawSat));
    const clampedLight = Math.max(0.46, Math.min(0.62, rawLight));

    const { r, g, b } = hslToRgb(avgHue, clampedSat, clampedLight);
    const hex = rgbToHex(r, g, b);
    remember(key, hex);
    return hex;
  } catch {
    remember(key, null);
    return null;
  }
}
