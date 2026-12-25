import type { AppSettings, AppThemeId } from "../types/music";

export interface AppThemePreset {
  id: AppThemeId;
  name: string;
  tagline: string;
  accent: string;
  bg: string;
  sidebar: string;
  surface: string;
  card: string;
  player: string;
  input: string;
}

export const APP_THEME_PRESETS: Record<AppThemeId, AppThemePreset> = {
  bodo: {
    id: "bodo",
    name: "Bodo",
    tagline: "Oscuro de estudio con el sello original de Bodo",
    accent: "#ff4b33",
    bg: "#0b0c10",
    sidebar: "#0f1016",
    surface: "#13151d",
    card: "#181b24",
    player: "#0e0f15",
    input: "#1a1d26",
  },
  "liquid-glass": {
    id: "liquid-glass",
    name: "Liquid Glass",
    tagline: "Cristal óptico con refracción y brillo estilo Apple",
    accent: "#ff375f",
    bg: "#07080d",
    sidebar: "#141624",
    surface: "#171a29",
    card: "#1d2133",
    player: "#141624",
    input: "#1f2336",
  },
  greenify: {
    id: "greenify",
    name: "Greenify",
    tagline: "Paneles oscuros en bloque con acento verde vibrante",
    accent: "#1db954",
    bg: "#000000",
    sidebar: "#121212",
    surface: "#121212",
    card: "#181818",
    player: "#000000",
    input: "#242424",
  },
};

export const APP_THEME_LIST: AppThemePreset[] = [
  APP_THEME_PRESETS.bodo,
  APP_THEME_PRESETS["liquid-glass"],
  APP_THEME_PRESETS.greenify,
];

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

export function normalizeHex(raw: string | null | undefined, fallback = "#ff4b33"): string {
  if (!raw) return fallback;
  let hex = raw.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{3}$/.test(hex)) {
    hex = hex
      .split("")
      .map((c) => c + c)
      .join("");
  }
  if (!/^[0-9a-fA-F]{6}$/.test(hex)) {
    return fallback;
  }
  return `#${hex.toLowerCase()}`;
}

export function isValidHex(raw: string): boolean {
  const clean = raw.trim().replace(/^#/, "");
  return /^[0-9a-fA-F]{6}$/.test(clean) || /^[0-9a-fA-F]{3}$/.test(clean);
}

/** Validates image URL schemes and escapes characters that could break out of CSS url("..."). */
export function safeCssUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || /[\u0000-\u001f\u007f]/.test(trimmed)) return null;
  const lower = trimmed.toLowerCase();
  const allowed =
    lower.startsWith("https://") ||
    lower.startsWith("http://") ||
    lower.startsWith("asset://") ||
    lower.startsWith("data:image/png;base64,") ||
    lower.startsWith("data:image/jpeg;base64,") ||
    lower.startsWith("data:image/jpg;base64,") ||
    lower.startsWith("data:image/webp;base64,") ||
    lower.startsWith("data:image/gif;base64,") ||
    (trimmed.startsWith("/") && !trimmed.startsWith("//"));
  if (!allowed) return null;
  const escaped = trimmed
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/'/g, "\\'")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
  return `url("${escaped}")`;
}

export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const norm = normalizeHex(hex);
  return {
    r: parseInt(norm.slice(1, 3), 16),
    g: parseInt(norm.slice(3, 5), 16),
    b: parseInt(norm.slice(5, 7), 16),
  };
}

export function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (v: number) =>
    clamp(Math.round(v), 0, 255).toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function rgbToHsv(r: number, g: number, b: number): { h: number; s: number; v: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  const s = max === 0 ? 0 : d / max;
  return { h, s, v: max };
}

export function hsvToRgb(h: number, s: number, v: number): { r: number; g: number; b: number } {
  const hh = ((h % 360) + 360) % 360;
  const ss = clamp(s, 0, 1);
  const vv = clamp(v, 0, 1);
  const c = vv * ss;
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
  const m = vv - c;
  let rp = 0;
  let gp = 0;
  let bp = 0;
  if (hh < 60) [rp, gp, bp] = [c, x, 0];
  else if (hh < 120) [rp, gp, bp] = [x, c, 0];
  else if (hh < 180) [rp, gp, bp] = [0, c, x];
  else if (hh < 240) [rp, gp, bp] = [0, x, c];
  else if (hh < 300) [rp, gp, bp] = [x, 0, c];
  else [rp, gp, bp] = [c, 0, x];
  return {
    r: Math.round((rp + m) * 255),
    g: Math.round((gp + m) * 255),
    b: Math.round((bp + m) * 255),
  };
}

export function rgbToHsl(r: number, g: number, b: number): { h: number; s: number; l: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
  else if (max === gn) h = ((bn - rn) / d + 2) * 60;
  else h = ((rn - gn) / d + 4) * 60;
  return { h, s, l };
}

export function hslToRgb(h: number, s: number, l: number): { r: number; g: number; b: number } {
  const hh = (((h % 360) + 360) % 360) / 360;
  const ss = clamp(s, 0, 1);
  const ll = clamp(l, 0, 1);
  if (ss === 0) {
    const v = Math.round(ll * 255);
    return { r: v, g: v, b: v };
  }
  const q = ll < 0.5 ? ll * (1 + ss) : ll + ss - ll * ss;
  const p = 2 * ll - q;
  const hue2rgb = (t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return {
    r: Math.round(hue2rgb(hh + 1 / 3) * 255),
    g: Math.round(hue2rgb(hh) * 255),
    b: Math.round(hue2rgb(hh - 1 / 3) * 255),
  };
}

export function mixHex(a: string, b: string, t: number): string {
  const ratio = clamp(t, 0, 1);
  const c1 = hexToRgb(a);
  const c2 = hexToRgb(b);
  return rgbToHex(
    c1.r + (c2.r - c1.r) * ratio,
    c1.g + (c2.g - c1.g) * ratio,
    c1.b + (c2.b - c1.b) * ratio,
  );
}

export function getAccentForeground(hex: string): string {
  const { r, g, b } = hexToRgb(hex);
  const toLinear = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const luminance =
    0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  return luminance > 0.52 ? "#09090b" : "#ffffff";
}

export function applyVisualTheme(
  settings: AppSettings,
  dynamicAccentHex: string | null,
) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const preset = APP_THEME_PRESETS[settings.appTheme] ?? APP_THEME_PRESETS.bodo;

  root.dataset.theme = preset.id;
  root.dataset.density = settings.density;
  root.dataset.motion = settings.motion;

  const activeAccent =
    settings.dynamicAccent && dynamicAccentHex
      ? normalizeHex(dynamicAccentHex, preset.accent)
      : normalizeHex(settings.accentColor, preset.accent);

  const { r, g, b } = hexToRgb(activeAccent);
  const hover = mixHex(activeAccent, "#ffffff", 0.14);
  const soft = mixHex(activeAccent, "#ffffff", 0.34);
  const fg = getAccentForeground(activeAccent);

  const bg = settings.customBgColor
    ? normalizeHex(settings.customBgColor, preset.bg)
    : preset.bg;
  const surface = settings.customSurfaceColor
    ? normalizeHex(settings.customSurfaceColor, preset.surface)
    : preset.surface;
  const sidebar = settings.customSurfaceColor
    ? mixHex(surface, bg, 0.38)
    : preset.sidebar;
  const card = settings.customSurfaceColor
    ? mixHex(surface, "#ffffff", 0.05)
    : preset.card;
  const input = settings.customSurfaceColor
    ? mixHex(surface, "#ffffff", 0.08)
    : preset.input;
  const player = settings.customBgColor
    ? mixHex(bg, surface, 0.45)
    : preset.player;

  root.style.setProperty("--sc-accent", activeAccent);
  root.style.setProperty("--sc-accent-rgb", `${r}, ${g}, ${b}`);
  root.style.setProperty("--sc-accent-hover", hover);
  root.style.setProperty("--sc-accent-soft", soft);
  root.style.setProperty("--sc-accent-fg", fg);

  root.style.setProperty("--bodo-bg", bg);
  root.style.setProperty("--bodo-sidebar", sidebar);
  root.style.setProperty("--bodo-surface", surface);
  root.style.setProperty("--bodo-card", card);
  root.style.setProperty("--bodo-player", player);
  root.style.setProperty("--bodo-input", input);
}
