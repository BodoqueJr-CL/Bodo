import { t } from "../../i18n/i18n.svelte";

export function isMobileOs(os: string): boolean {
  const lower = (os || "").toLowerCase();
  return lower.includes("android") || lower.includes("ios");
}

export function formatRelativeTime(
  ts: number | null | undefined,
  localeTag: string,
): string {
  if (!ts) return t("sync.neverSynced");
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return t("sync.justNow");
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return t("sync.minsAgo", { n: diffMin });
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return t("sync.hrsAgo", { n: diffHr });
  return new Date(ts).toLocaleDateString(localeTag);
}
