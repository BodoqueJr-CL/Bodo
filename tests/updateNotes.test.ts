import { describe, expect, it } from "bun:test";
import {
  parseInlineMarkdown,
  parseReleaseNotes,
} from "../src/components/updateNotesParser";

describe("updateNotesParser", () => {
  it("parses inline bold, italic, code, and links safely", () => {
    const tokens = parseInlineMarkdown(
      "Hola **Bodo** con `ffmpeg -f mp3` y *estilo* [GitHub](https://github.com/BodoqueJr-CL/Bodo).",
    );
    expect(tokens).toEqual([
      { kind: "text", value: "Hola " },
      { kind: "bold", value: "Bodo" },
      { kind: "text", value: " con " },
      { kind: "code", value: "ffmpeg -f mp3" },
      { kind: "text", value: " y " },
      { kind: "italic", value: "estilo" },
      { kind: "text", value: " " },
      {
        kind: "link",
        label: "GitHub",
        url: "https://github.com/BodoqueJr-CL/Bodo",
      },
      { kind: "text", value: "." },
    ]);
  });

  it("skips redundant Downloads section and intro boilerplate while keeping nested bullets", () => {
    const raw = `Nueva versión **Bodo v1.3.2** para Windows y Android.

### Descargas
- **Windows:** \`Bodo-Setup.exe\`
- **Android:** \`Bodo-Android.apk\`

### Correcciones y mejoras de v1.3.2
- **Descargas MP3 arregladas:** añadido \`-f mp3\`.
- **Optimización de RAM:**
  - Flags seguros en **WebView2**.
  - Buffers HLS compactos (\`20/40/8s\`).`;

    const sections = parseReleaseNotes(raw);
    expect(sections.length).toBe(1);
    expect(sections[0].title).toBe("Correcciones y mejoras de v1.3.2");
    expect(sections[0].bullets.length).toBe(2);
    expect(sections[0].bullets[1].children).toEqual([
      "Flags seguros en **WebView2**.",
      "Buffers HLS compactos (`20/40/8s`).",
    ]);
  });

  it("handles empty or plain text release notes cleanly", () => {
    expect(parseReleaseNotes("")).toEqual([]);
    const plain = parseReleaseNotes("Correcciones menores de estabilidad.");
    expect(plain.length).toBe(1);
    expect(plain[0].paragraphs).toEqual(["Correcciones menores de estabilidad."]);
  });
});
