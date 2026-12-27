import {
  ensureLanguageLoaded,
  LOCALE_TAGS,
  resolveLanguage,
  setRuntimeLanguage,
  subscribeLocaleLoaded,
  translate,
  type TranslationKey,
} from "./index";
import { formatCompactNumber } from "../services/soundcloud";
import { player } from "../stores/player.svelte";
import { usePlayerStore } from "../stores/usePlayerStore";
import type { ResolvedLanguage } from "../types/music";

let localeTick = $state(0);
let activeRequested: ResolvedLanguage | null = null;

subscribeLocaleLoaded(() => {
  localeTick += 1;
});

function syncLocale(lang: ResolvedLanguage) {
  if (activeRequested !== lang) {
    activeRequested = lang;
    setRuntimeLanguage(lang);
    void ensureLanguageLoaded(lang);
  }
}

export function t(
  key: TranslationKey,
  params?: Record<string, string | number>,
): string {
  // Subscribe to locale chunk load updates
  void localeTick;
  const lang = resolveLanguage(player.settings.language);
  syncLocale(lang);
  return translate(lang, key, params);
}

export function currentLanguage(): ResolvedLanguage {
  void localeTick;
  const lang = resolveLanguage(player.settings.language);
  syncLocale(lang);
  return lang;
}

export function currentLocaleTag(): string {
  return LOCALE_TAGS[currentLanguage()];
}

export function tNow(
  key: TranslationKey,
  params?: Record<string, string | number>,
): string {
  const resolved = resolveLanguage(usePlayerStore.getState().settings.language);
  setRuntimeLanguage(resolved);
  void ensureLanguageLoaded(resolved);
  return translate(resolved, key, params);
}

export function formatPlayCount(count?: number | null): string {
  const compact = formatCompactNumber(count);
  return compact ? `${compact}${t("main.playsSuffix")}` : "";
}

export function formatTrackCount(count?: number | null): string {
  const safe = count ?? 0;
  return safe === 1
    ? t("common.trackSingular")
    : t("common.trackPlural", { count: safe });
}
