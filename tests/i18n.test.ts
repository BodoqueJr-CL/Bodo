import { describe, expect, it } from "bun:test";
import {
  getRuntimeLanguage,
  setRuntimeLanguage,
  tRuntime,
  translate,
} from "../src/i18n";
import { de } from "../src/i18n/locales/de";
import { en } from "../src/i18n/locales/en";
import { es } from "../src/i18n/locales/es";
import { fr } from "../src/i18n/locales/fr";
import { pt } from "../src/i18n/locales/pt";
import { formatCompactNumber } from "../src/services/soundcloud";
import { clamp, formatBytes } from "../src/utils/format";

describe("i18n locale parity & runtime translation", () => {
  it("keeps exact key parity across all 5 locales", () => {
    const baseKeys = Object.keys(es).sort();
    const locales = { en, pt, fr, de };

    for (const [name, dict] of Object.entries(locales)) {
      const keys = Object.keys(dict).sort();
      const missing = baseKeys.filter((k) => !(k in dict));
      const extra = keys.filter((k) => !(k in es));
      expect({ locale: name, missing, extra }).toEqual({
        locale: name,
        missing: [],
        extra: [],
      });
    }
  });

  it("interpolates placeholders and switches runtime language", () => {
    const prev = getRuntimeLanguage();
    try {
      setRuntimeLanguage("es");
      expect(tRuntime("common.trackSingular")).toBe("1 canción");
      expect(tRuntime("common.trackPlural", { count: 4 })).toBe("4 canciones");
      expect(translate("es", "toast.syncWithError", { name: "PC" })).toBe(
        "No se pudo sincronizar con PC.",
      );
    } finally {
      setRuntimeLanguage(prev);
    }
  });

  it("keeps placeholder tokens aligned across locales", () => {
    const extractVars = (str: string) =>
      Array.from(str.matchAll(/\{([a-zA-Z0-9_]+)\}/g), (m) => m[1]).sort();

    for (const key of Object.keys(es) as (keyof typeof es)[]) {
      const expected = extractVars(es[key]);
      for (const [name, dict] of Object.entries({ en, pt, fr, de })) {
        expect({ locale: name, key, vars: extractVars(dict[key]) }).toEqual({
          locale: name,
          key,
          vars: expected,
        });
      }
    }
  });
});

describe("format utilities", () => {
  it("formats compact numbers cleanly across thresholds", () => {
    expect(formatCompactNumber(null)).toBe("");
    expect(formatCompactNumber(0)).toBe("");
    expect(formatCompactNumber(-5)).toBe("");
    expect(formatCompactNumber(42)).toBe("42");
    expect(formatCompactNumber(1_000)).toBe("1K");
    expect(formatCompactNumber(1_540)).toBe("1.5K");
    expect(formatCompactNumber(2_000_000)).toBe("2M");
    expect(formatCompactNumber(1_250_000_000)).toBe("1.25B");
  });

  it("formats byte sizes and supports emptyWhenZero", () => {
    expect(formatBytes(0)).toBe("0 MB");
    expect(formatBytes(0, { emptyWhenZero: true })).toBe("");
    expect(formatBytes(512)).toBe("1 KB");
    expect(formatBytes(2048)).toBe("2 KB");
    expect(formatBytes(5 * 1024 * 1024)).toBe("5.0 MB");
    expect(formatBytes(1.5 * 1024 * 1024 * 1024)).toBe("1.50 GB");
  });

  it("clamps numbers to bounds", () => {
    expect(clamp(-5, 0, 10)).toBe(0);
    expect(clamp(5, 0, 10)).toBe(5);
    expect(clamp(99, 0, 10)).toBe(10);
  });
});
