import type { AppLanguage, ResolvedLanguage } from "../types/music";
import { de } from "./locales/de";
import { en } from "./locales/en";
import { es, type TranslationKey, type Translations } from "./locales/es";
import { fr } from "./locales/fr";
import { pt } from "./locales/pt";

export type { TranslationKey, Translations };

export const LOCALES: Record<ResolvedLanguage, Translations> = {
  es,
  en,
  pt,
  fr,
  de,
};

export const LANGUAGE_LABELS: Record<ResolvedLanguage, string> = {
  es: "Español",
  en: "English",
  pt: "Português",
  fr: "Français",
  de: "Deutsch",
};

export const SUPPORTED_LANGUAGES: ResolvedLanguage[] = ["es", "en", "pt", "fr", "de"];

export const LOCALE_TAGS: Record<ResolvedLanguage, string> = {
  es: "es-ES",
  en: "en-US",
  pt: "pt-BR",
  fr: "fr-FR",
  de: "de-DE",
};

export function detectDeviceLanguage(): ResolvedLanguage {
  if (typeof navigator === "undefined") return "en";
  const candidates = [
    ...(Array.isArray(navigator.languages) ? navigator.languages : []),
    navigator.language,
  ];
  for (const raw of candidates) {
    if (!raw) continue;
    const base = raw.toLowerCase().split("-")[0];
    if (base === "es" || base === "en" || base === "pt" || base === "fr" || base === "de") {
      return base;
    }
  }
  return "en";
}

export function resolveLanguage(pref: AppLanguage | undefined | null): ResolvedLanguage {
  if (!pref || pref === "auto") {
    return detectDeviceLanguage();
  }
  return pref in LOCALES ? pref : detectDeviceLanguage();
}

export function translate(
  lang: ResolvedLanguage,
  key: TranslationKey,
  params?: Record<string, string | number>,
): string {
  const dict = LOCALES[lang] ?? LOCALES.en;
  let text = dict[key] ?? LOCALES.en[key] ?? LOCALES.es[key] ?? key;
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      text = text.split(`{${k}}`).join(String(v));
    }
  }
  return text;
}
