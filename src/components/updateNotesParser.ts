export type InlineToken =
  | { kind: "text"; value: string }
  | { kind: "bold"; value: string }
  | { kind: "italic"; value: string }
  | { kind: "code"; value: string }
  | { kind: "link"; label: string; url: string };

export interface ReleaseNoteBullet {
  text: string;
  children: string[];
}

export interface ReleaseNoteSection {
  title: string | null;
  paragraphs: string[];
  bullets: ReleaseNoteBullet[];
}

const SKIP_SECTION_TITLES = /^(descargas|downloads|download|téléchargements|baixar|assets|checksums)$/i;

export function parseInlineMarkdown(input: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  const pattern =
    /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|\[[^\]]+\]\((https?:\/\/[^\s)]+)\))/g;
  let lastIndex = 0;

  for (const match of input.matchAll(pattern)) {
    const idx = match.index ?? 0;
    if (idx > lastIndex) {
      tokens.push({ kind: "text", value: input.slice(lastIndex, idx) });
    }
    const raw = match[0];
    if (raw.startsWith("`") && raw.endsWith("`")) {
      tokens.push({ kind: "code", value: raw.slice(1, -1) });
    } else if (raw.startsWith("**") && raw.endsWith("**")) {
      tokens.push({ kind: "bold", value: raw.slice(2, -2) });
    } else if (raw.startsWith("*") && raw.endsWith("*")) {
      tokens.push({ kind: "italic", value: raw.slice(1, -1) });
    } else if (raw.startsWith("[")) {
      const m = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(raw);
      if (m) {
        tokens.push({ kind: "link", label: m[1], url: m[2] });
      } else {
        tokens.push({ kind: "text", value: raw });
      }
    }
    lastIndex = idx + raw.length;
  }

  if (lastIndex < input.length) {
    tokens.push({ kind: "text", value: input.slice(lastIndex) });
  }
  return tokens;
}

export function parseReleaseNotes(rawMarkdown: string | null | undefined): ReleaseNoteSection[] {
  if (!rawMarkdown || !rawMarkdown.trim()) return [];

  const lines = rawMarkdown.split(/\r?\n/);
  const allSections: ReleaseNoteSection[] = [];
  let current: ReleaseNoteSection = { title: null, paragraphs: [], bullets: [] };

  const pushCurrent = () => {
    if (current.title || current.paragraphs.length > 0 || current.bullets.length > 0) {
      allSections.push(current);
    }
  };

  for (const rawLine of lines) {
    if (!rawLine.trim()) continue;
    const indent = rawLine.length - rawLine.trimStart().length;
    const trimmed = rawLine.trim();

    const headingMatch = /^#{1,4}\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      pushCurrent();
      current = {
        title: headingMatch[1].trim(),
        paragraphs: [],
        bullets: [],
      };
      continue;
    }

    const bulletMatch = /^[-*•]\s+(.+)$/.exec(trimmed);
    if (bulletMatch) {
      const content = bulletMatch[1].trim();
      if (indent >= 2 && current.bullets.length > 0) {
        current.bullets[current.bullets.length - 1].children.push(content);
      } else {
        current.bullets.push({ text: content, children: [] });
      }
      continue;
    }

    current.paragraphs.push(trimmed);
  }
  pushCurrent();

  // Filter out the redundant Downloads section in the in-app updater (only if other notes exist)
  const filtered = allSections.filter((sec) => {
    if (sec.title && SKIP_SECTION_TITLES.test(sec.title.trim())) {
      return false;
    }
    return true;
  });

  const base = filtered.length > 0 ? filtered : allSections;

  // Drop redundant "Nueva versión Bodo vX.Y.Z..." intro when titled sections already follow
  const hasTitledSection = base.some((s) => Boolean(s.title));
  if (!hasTitledSection) return base;

  return base.filter((sec) => {
    if (sec.title) return true;
    const isGenericIntro =
      sec.bullets.length === 0 &&
      sec.paragraphs.every((p) =>
        /^(nueva versi[oó]n|new version|nova vers[aã]o|nouvelle version|neue version)\b/i.test(
          p.replace(/\*\*/g, "").trim(),
        ),
      );
    return !isGenericIntro;
  });
}
