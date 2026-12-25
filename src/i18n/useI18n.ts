import { useCallback, useEffect, useState } from "react";
import {
  ensureLanguageLoaded,
  LOCALE_TAGS,
  resolveLanguage,
  subscribeLocaleLoaded,
  translate,
  type TranslationKey,
} from "./index";
import { usePlayerStore } from "../stores/usePlayerStore";
import type { ResolvedLanguage } from "../types/music";

export function useI18n() {
  const languagePref = usePlayerStore((s) => s.settings.language);
  const lang: ResolvedLanguage = resolveLanguage(languagePref);
  const [, setLocaleTick] = useState(0);

  useEffect(() => {
    const unsub = subscribeLocaleLoaded(() => setLocaleTick((v) => v + 1));
    void ensureLanguageLoaded(lang);
    return unsub;
  }, [lang]);

  const t = useCallback(
    (key: TranslationKey, params?: Record<string, string | number>) =>
      translate(lang, key, params),
    [lang],
  );

  return {
    t,
    lang,
    languagePref: languagePref ?? "auto",
    localeTag: LOCALE_TAGS[lang],
  };
}

export function tNow(
  key: TranslationKey,
  params?: Record<string, string | number>,
): string {
  const pref = usePlayerStore.getState().settings.language;
  const resolved = resolveLanguage(pref);
  void ensureLanguageLoaded(resolved);
  return translate(resolved, key, params);
}
