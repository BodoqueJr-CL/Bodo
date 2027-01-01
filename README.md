<p align="center">
  <img src="docs/images/banner.png" alt="Bodo — Free, lightweight music player" width="100%" />
</p>

<h1 align="center">Bodo</h1>

<p align="center">
  A fast, lightweight, native music player without ads or bloat.<br/>
  Stream from <strong>Spotify</strong>, <strong>SoundCloud</strong>, <strong>YouTube Audio</strong>, or play your local <strong>FLAC / WAV / MP3</strong> library.<br/>
  Runs on <strong>Windows</strong> and <strong>Android</strong>.
</p>

<p align="center">
  <a href="https://github.com/BodoqueJr-CL/Bodo/releases/latest">
    <img src="https://img.shields.io/github/v/release/BodoqueJr-CL/Bodo?style=flat-square&color=ff4b33&label=release" alt="Latest Release" />
  </a>
  <img src="https://img.shields.io/badge/Windows-Setup%20Installer-0078D6?style=flat-square&logo=windows" alt="Windows" />
  <img src="https://img.shields.io/badge/Android-ARM64%20APK-3DDC84?style=flat-square&logo=android&logoColor=white" alt="Android" />
  <img src="https://img.shields.io/badge/Tauri%20v2-Rust%20%2B%20Svelte%205-24C8DB?style=flat-square&logo=tauri&logoColor=white" alt="Tauri v2" />
  <img src="https://img.shields.io/badge/MCP-AI%20Ready-10b981?style=flat-square" alt="MCP Server" />
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/license-GPL--3.0-blue?style=flat-square" alt="GPL-3.0 License" />
  </a>
</p>

---

## Screenshots

<p align="center">
  <img src="docs/images/screenshot-liquid-glass.jpg" alt="Bodo Liquid Glass playlist view with synced lyrics" width="100%" />
</p>

Bodo comes with 3 built-in interface designs — **Bodo**, **Liquid Glass** (optical WebGL2 refraction), and **Greenify** — plus full custom colors and dynamic accent extraction from cover art:

<p align="center">
  <img src="docs/images/themes-preview.png" alt="Bodo built-in themes: Bodo, Liquid Glass, and Greenify" width="100%" />
</p>

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/images/screenshot-settings.jpg" alt="Bodo Settings" />
      <br />
      <sub><strong>Settings & System Controls</strong> — Autostart, tray background mode, yt-dlp & cache</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/images/screenshot-lyrics.jpg" alt="Bodo Full-screen Synced Lyrics" />
      <br />
      <sub><strong>Full-Screen Synced Lyrics</strong> — 60 fps word-by-word karaoke & lossless badges</sub>
    </td>
  </tr>
</table>

---

## Download

Grab the latest release for your platform from the **[Releases page](https://github.com/BodoqueJr-CL/Bodo/releases/latest)**.

| Platform | Package | Notes |
| --- | --- | --- |
| **Windows** | `Bodo-Setup.exe` | Official per-user installer — checks & installs WebView2 automatically, adds Start Menu & Desktop shortcuts, stores app data/cache inside `%LOCALAPPDATA%\Bodo\data`, no admin prompt required |
| **Android** | `Bodo-Android.apk` | ARM64 signed APK with native audio-only streaming, background playback, and built-in updater |

---

## Features

- **YouTube Music discovery** - Search for songs and artists from the top bar, browse genres, and play song results directly in Bodo. Right-click a song to like it, add it to a playlist, or manage the queue. Home recommends music based on your listening history, favorite artists, and available genre tags.
- **Shazam recognition on Windows** - Choose PC audio or the default microphone. Bodo captures up to 10 seconds in memory, calculates an audio fingerprint, and sends that fingerprint to Shazam over the internet.
- **Unified music playback** — SoundCloud, full Spotify playlists (no 100-track limit), audio-only YouTube extraction, and lossless local files (`FLAC`, `WAV`, `ALAC`, `MP3`, `OGG`, `M4A`, `AAC`, `Opus`)
- **Custom themed title bar** — Frameless window controls that adapt to **Bodo**, **Liquid Glass**, and **Greenify** (toggleable in Settings, enabled by default)
- **Local-first portable data** — Cache, `yt-dlp`, covers, and credentials live cleanly inside Bodo's install folder (`data\`) on Windows with a 1-click **Open folder** button
- **60 fps word-by-word lyrics** — Enhanced `.lrc` (`<mm:ss.xx>`), sidecar/embedded tags, manual `lrclib.net` search & pinning, and per-track sync offset
- **Bodo Connect (PC ↔ Android)** — Zero-cloud LAN Wi-Fi discovery, QR/PIN pairing, bidirectional playlist/like sync, exact-second playback handoff, and remote control
- **MCP Server built in** — Let AI agents control playback, search, queue, playlists, lyrics, URL imports, and themes locally
- **Auto-updates & auto-install** — Checks GitHub Releases automatically, prompts or silently installs updates (`Bodo-Setup.exe /P /R /UPDATE` on Windows, APK installer on Android)
- **Startup & zero-GPU tray mode** — Optional launch with Windows minimized to background, pausing WebView2 rendering when hidden
- **5-band equalizer & playback controls** — Real-time EQ presets, volume normalization, SponsorBlock intro skipping, and playback speed control
- **Multi-language** — Auto-detects device language across **English**, **Español**, **Português**, **Français**, and **Deutsch** (including the Windows tray menu)

---

## MCP Server (AI Control)

Enable the local Streamable HTTP MCP server inside **Settings → MCP / AI** (defaults to `http://127.0.0.1:47825/mcp`, with optional Bearer token authentication).

Then connect it to **Claude Code**:

```bash
claude mcp add bodo --transport http http://127.0.0.1:47825/mcp
```

**Codex CLI:**

```bash
codex mcp add bodo --url http://127.0.0.1:47825/mcp
```

**Generic MCP JSON** (Cursor, Antigravity, `mcp.json`):

```json
{
  "mcpServers": {
    "bodo": {
      "url": "http://127.0.0.1:47825/mcp"
    }
  }
}
```

### Exposed MCP tools

| Category | Tools |
| --- | --- |
| **Playback** | `bodo_get_state`, `bodo_play_pause`, `bodo_next`, `bodo_previous`, `bodo_seek`, `bodo_set_volume`, `bodo_set_modes` |
| **Search & Queue** | `bodo_search`, `bodo_play_query`, `bodo_get_queue`, `bodo_add_to_queue`, `bodo_import_url` |
| **Library & Extras** | `bodo_list_playlists`, `bodo_play_playlist`, `bodo_toggle_like`, `bodo_get_lyrics`, `bodo_set_theme` |

---

## Bodo Connect (PC ↔ Android)

Sync playlists, likes, history, and pinned YouTube versions over your local Wi-Fi — or hand off the exact playing second between your PC and phone — directly inside **Settings → Sync**:

- Automatic UDP LAN discovery + one-time QR / 6-digit PIN pairing
- Bidirectional smart merge with deletion tombstones
- Remote play / pause / next / previous / volume control
- Portable `.bodo.json` backup export & import when away from the same Wi-Fi

---

## Development

Built with **Tauri v2**, **Rust**, **Svelte 5**, **TypeScript**, **Tailwind CSS v4**, **Zustand**, and **Bun**.

### Prerequisites

- [Bun](https://bun.sh/) >= 1.2
- [Rust](https://rustup.rs/) (stable)
- Platform-specific [Tauri v2 prerequisites](https://v2.tauri.app/start/prerequisites/) (Android SDK/NDK only needed for APK builds)

### Getting started

```bash
git clone https://github.com/BodoqueJr-CL/Bodo.git
cd Bodo
bun install
bun run tauri dev
```

### Useful commands

```bash
bun run build                                    # Type-check + production frontend build
bun run tauri build --bundles nsis               # Build Windows Bodo-Setup.exe (NSIS)
bun run tauri android build --apk --target aarch64 # Build Android APK (ARM64)
cargo test --manifest-path src-tauri/Cargo.toml  # Run Rust unit & integration tests
```

---

## Releases & Auto-Updates

Every release publishes **`Bodo-Setup.exe`** (Windows) and **`Bodo-Android.apk`** (Android) on GitHub Releases. Existing installations automatically detect new versions, show release notes in-app, and optionally install updates automatically when **Install updates automatically** is enabled under **Settings → About**.

---

## AI-Assisted Development

Bodo is created and maintained with significant assistance from AI coding agents (code generation, architecture, UI polish, debugging, documentation, and test authoring), directed, tested, and reviewed by **[BodoqueJr-CL](https://github.com/BodoqueJr-CL)**.

---

## Credits & Third-Party Licenses

Bodo builds on open-source software and adapts optical Snell's Law refraction math from [iyinchao/liquid-glass-studio](https://github.com/iyinchao/liquid-glass-studio) (MIT). See **[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)** for full notices and dependency license summaries.

---

## License

Bodo is free, open-source software licensed under the **[GNU General Public License v3.0 (GPL-3.0)](LICENSE)**.

See **[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)** for notices regarding third-party dependencies and adapted code (`iyinchao/liquid-glass-studio`, MIT).
