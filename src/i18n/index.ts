import type { AppLanguage, ResolvedLanguage } from "../types/music";
import { es, type TranslationKey, type Translations } from "./locales/es";

export type { TranslationKey, Translations };

const LOADED_LOCALES: Partial<Record<ResolvedLanguage, Translations>> = {
  es,
};

const LOADING_LOCALES: Partial<Record<ResolvedLanguage, Promise<void>>> = {};
const listeners = new Set<() => void>();

export function subscribeLocaleLoaded(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function notifyLocaleLoaded() {
  for (const listener of listeners) {
    listener();
  }
}

export async function ensureLanguageLoaded(lang: ResolvedLanguage): Promise<void> {
  if (LOADED_LOCALES[lang]) return;
  if (LOADING_LOCALES[lang]) return LOADING_LOCALES[lang];

  const promise = (async () => {
    try {
      switch (lang) {
        case "en": {
          const mod = await import("./locales/en");
          LOADED_LOCALES.en = mod.en;
          break;
        }
        case "pt": {
          const mod = await import("./locales/pt");
          LOADED_LOCALES.pt = mod.pt;
          break;
        }
        case "fr": {
          const mod = await import("./locales/fr");
          LOADED_LOCALES.fr = mod.fr;
          break;
        }
        case "de": {
          const mod = await import("./locales/de");
          LOADED_LOCALES.de = mod.de;
          break;
        }
        case "es":
          break;
      }
      notifyLocaleLoaded();
    } catch {
      // Keep fallback locale active if dynamic import fails.
    } finally {
      delete LOADING_LOCALES[lang];
    }
  })();

  LOADING_LOCALES[lang] = promise;
  return promise;
}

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
  return SUPPORTED_LANGUAGES.includes(pref) ? pref : detectDeviceLanguage();
}

export function translate(
  lang: ResolvedLanguage,
  key: TranslationKey,
  params?: Record<string, string | number>,
): string {
  const dict = LOADED_LOCALES[lang] ?? LOADED_LOCALES.en ?? LOADED_LOCALES.es ?? es;
  let text = dict[key] ?? LOADED_LOCALES.en?.[key] ?? es[key] ?? key;
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      text = text.split(`{${k}}`).join(String(v));
    }
  }
  return text;
}

let runtimeLanguage: ResolvedLanguage = detectDeviceLanguage();

export function setRuntimeLanguage(lang: ResolvedLanguage): void {
  runtimeLanguage = lang;
  void ensureLanguageLoaded(lang);
}

export function getRuntimeLanguage(): ResolvedLanguage {
  return runtimeLanguage;
}

export function tRuntime(
  key: TranslationKey,
  params?: Record<string, string | number>,
): string {
  return translate(runtimeLanguage, key, params);
}
