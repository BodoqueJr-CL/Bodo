# Bodo

Reproductor de música nativo y ultraligero para **Windows** y **Android**, construido con **Tauri v2**, **Rust**, **React 19**, **TypeScript** y **Tailwind CSS**.

## Descargas

Descarga la última versión desde la sección de **[Releases](https://github.com/benjapv06-sys/BodoSoundcloud/releases/latest)**:

- **Windows:** `Bodo-Setup.exe` (instalador oficial por usuario: verifica e instala WebView2 automáticamente, crea accesos directos en Inicio y Escritorio, desinstalador y carpeta dedicada `%LOCALAPPDATA%\Bodo` sin pedir permisos de administrador)
- **Android (ARM64):** `Bodo-Android.apk`

Ambas apps incluyen **actualizaciones automáticas** desde GitHub Releases (aviso en pantalla al lanzar una nueva versión, opción **Instalar actualizaciones automáticamente** y botón **Buscar actualizaciones** en **Ajustes → Acerca de**).

## Características principales

- **Multi-idioma automático:** detecta el idioma del dispositivo y permite elegir entre **Español**, **English**, **Português**, **Français** y **Deutsch** en **Ajustes → Sistema**.
- **Inicio con Windows:** opción **Iniciar Bodo con la PC** en segundo plano minimizado y sin consumir GPU.
- **Spotify, SoundCloud, YouTube y música local** (MP3, FLAC, WAV, OGG, M4A, AAC, Opus) con importación completa de playlists sin límite de 100 canciones.
- **Audio puro en PC y Android** sin abrir reproductores de video.
- **Bodo Connect (PC ↔ Android en Wi-Fi local):** descubrimiento automático, vinculación segura con QR/PIN, sincronización bidireccional de playlists/Me gusta y continuidad de reproducción (**Seguir escuchando aquí** / **Pasar mi música allá** + control remoto).
- **Letras sincronizadas a 60 fps:** animación palabra por palabra, soporte real para `.lrc` mejorado (`<mm:ss.xx>`), ajuste fino de sincronización (`Sync`) y buscador manual (`lrclib.net`).
- **3 diseños:** **Bodo**, **Liquid Glass** (WebGL2 óptico) y **Greenify**, con colores personalizables y acento dinámico según la portada.
- **Ecualizador de 5 bandas**, normalización de volumen y mínimo consumo de RAM/GPU en segundo plano.

## Desarrollo

```bash
bun install
bun run build
bun run tauri dev
```

Pruebas en Rust:

```bash
cargo test --manifest-path src-tauri/Cargo.toml
```
