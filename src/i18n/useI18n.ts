import { useCallback } from "react";
import {
  LOCALE_TAGS,
  resolveLanguage,
  translate,
  type TranslationKey,
} from "./index";
import { usePlayerStore } from "../stores/usePlayerStore";
import type { ResolvedLanguage } from "../types/music";

export function useI18n() {
  const languagePref = usePlayerStore((s) => s.settings.language);
  const lang: ResolvedLanguage = resolveLanguage(languagePref);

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
  return translate(resolveLanguage(pref), key, params);
}
