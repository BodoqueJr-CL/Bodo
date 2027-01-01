# Third-Party Notices

This project incorporates and depends on open-source software licensed under permissive and weak-copyleft licenses compatible with MIT, Apache-2.0, GPL-3.0, and AGPL-3.0.

## Adapted Code

### bilalgursen/liquid-glass

The spring integrator in `src/services/glassSpring.ts` and the original WebGL engine in `src/vendor/liquid-glass/engine.ts` come from [bilalgursen/liquid-glass](https://github.com/bilalgursen/liquid-glass) (engine blob `bb7e6f7820b5f104bd2d22945f708768e213e26a`). The tab motion and lens physics in `src/vendor/liquid-glass/` come from the same repository (glass-tab-bar-motion.ts blob d10f92edaaee02c42b076c24c98c4696d19819b3 and controls/glass/physics.ts blob 69dcbf1bdebeb46d06dadb9019de5f63391e17f4). The tab module also retains the original Glass HQ and contributors notice. The Svelte adapters are in `src/services/glassTabs.ts`, `src/services/glassMotion.ts` and `src/services/liquidGlassControls.ts`.

```text
MIT License

Copyright (c) 2026 Bilal Abdullah Gürşen

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### SongRec

The audio fingerprinting implementation in `src-tauri/src/recognition/fingerprint.rs` is adapted from [SongRec](https://github.com/marin-m/SongRec/tree/7f488c72/src/fingerprinting) by Marin Moulinier and contributors under GNU GPL v3. Bodo computes the fingerprint from its native Windows audio capture.

### liquid-glass-studio

The Snell's Law edge refraction logic in `src/services/liquidGlassEngine.ts` is adapted from [`iyinchao/liquid-glass-studio`](https://github.com/iyinchao/liquid-glass-studio).

```text
MIT License

Copyright (c) 2024 Charles Yin

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Runtime External Tools

- **[yt-dlp](https://github.com/yt-dlp/yt-dlp)** — Unlicense (not bundled in this repository; downloaded at runtime into Bodo's local `data\bin\` directory).

## Key Dependencies Summary

- **Frontend (npm):** Svelte 5, Vite, Tailwind CSS, Zustand, qrcode (`MIT`); `hls.js`, TypeScript (`Apache-2.0`); `@lucide/svelte` (`ISC`); `@tauri-apps/*` (`MIT OR Apache-2.0`).
- **Backend (Rust):** 501 crates audited via `cargo metadata`:
  - Majority dual-licensed `MIT OR Apache-2.0`, `MIT`, `Apache-2.0`, `BSD-3-Clause`, `ISC`, `Zlib`, `Unicode-3.0`, or `Unlicense`.
  - Weak file-level copyleft (`MPL-2.0`, unmodified): `cssparser`, `cssparser-macros`, `dtoa-short`, `option-ext`, `selectors`.
  - Triple-licensed (`MIT OR Apache-2.0 OR LGPL-2.1-or-later`): `r-efi` (used under `MIT` / `Apache-2.0`).
  - Zero mandatory GPL/AGPL/non-commercial dependencies.
