import {
  ensureLanguageLoaded,
  LOCALE_TAGS,
  resolveLanguage,
  subscribeLocaleLoaded,
  translate,
  type TranslationKey,
} from "./index";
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
  void ensureLanguageLoaded(resolved);
  return translate(resolved, key, params);
}
