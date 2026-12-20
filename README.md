# BodoSoundcloud

Reproductor de música de **SoundCloud** moderno, minimalista (inspirado en Spotify) y ultraligero, construido con **Tauri v2 + React + TypeScript + Bun**.

Diseñado para consumir la menor cantidad posible de memoria y recursos en **Windows** (usando WebView2 nativo en lugar de Chromium embebido) y listo para compilar en **Android** mediante Tauri Mobile. Sin necesidad de crear cuenta.

## Stack Tecnológico

- **Runtime / Gestor de paquetes:** [Bun](https://bun.sh/) (`v1.x+`)
- **Shell nativo:** [Tauri v2](https://v2.tauri.app/) (Rust + WebView2 en Windows / WebView en Android)
- **Frontend:** React 19 + TypeScript + Vite
- **Audio:** `hls.js` + Web Audio API (ecualizador de 5 bandas y normalización)
- **Estilos:** Tailwind CSS v4 (temas de acento dinámicos y animaciones GPU)
- **Estado:** Zustand (persistencia local de playlists, favoritos, historial y ajustes)
- **Iconos:** Lucide React

## Requisitos previos

- [Bun](https://bun.sh/) (`v1.x+`)
- [Rust y Cargo](https://www.rust-lang.org/tools/install)
- WebView2 Runtime y Visual Studio C++ Build Tools (en Windows)
- Para Android (a futuro): Android Studio, NDK y targets de Rust para Android

## Desarrollo y compilación

```bash
# Instalar dependencias
bun install

# Ejecutar en modo desarrollo (Windows)
bun run tauri dev

# Solo compilar el frontend
bun run build

# Generar ejecutable optimizado para Windows
bun run tauri build

# Inicializar soporte Android (cuando vayas a trabajar en la versión móvil)
bun run tauri android init
bun run tauri android dev
```

## Estructura del proyecto

```text
├── src/
│   ├── components/
│   │   ├── BrandLogo.tsx            # Logo de nube/onda, badge verificado y ecualizador animado
│   │   ├── Sidebar.tsx              # Navegación lateral, playlists locales/importadas y Ajustes
│   │   ├── TopBar.tsx               # Búsqueda en vivo (Ctrl+K) y detección de links de SoundCloud
│   │   ├── HeroBanner.tsx           # Banner carrusel de bienvenida
│   │   ├── PlaylistCard.tsx         # Tarjetas con reproducción rápida en hover
│   │   ├── MainView.tsx             # Inicio, Buscar, Tu Biblioteca, Me gusta, Playlists y Ajustes
│   │   ├── QueuePanel.tsx           # Panel colapsable flotante de Cola e Historial
│   │   ├── PlayerBar.tsx            # Barra inferior de reproducción
│   │   ├── ExpandedPlayerOverlay.tsx# Vista expandida "Reproduciendo ahora"
│   │   ├── ImportPlaylistModal.tsx  # Modal para importar playlists por link
│   │   ├── CreatePlaylistModal.tsx  # Modal para crear playlists locales
│   │   └── SettingsView.tsx         # Ajustes (Sonido/EQ, Diseño, Aplicación, Acerca de)
│   ├── services/
│   │   ├── soundcloud.ts            # Wrappers tipados hacia los comandos Rust
│   │   └── audioEngine.ts           # Motor HLS/MP3 + EQ de 5 bandas + MediaSession
│   ├── stores/
│   │   └── usePlayerStore.ts        # Estado global persistente (Zustand)
│   ├── types/
│   │   └── music.ts                 # Tipos, presets de EQ y configuración por defecto
│   ├── App.tsx
│   ├── index.css
│   └── main.tsx
└── src-tauri/
    ├── src/
    │   ├── soundcloud.rs            # Cliente HTTP v2 de SoundCloud, hidratación y streams
    │   ├── lib.rs                   # Punto de entrada Tauri (desktop y mobile) y comandos
    │   └── main.rs                  # Binario de escritorio Windows
    ├── Cargo.toml                   # Perfil release optimizado y reqwest nativo en Windows
    └── tauri.conf.json              # Configuración de ventana y comandos con Bun
```

## Roadmap

- [x] Base del proyecto Tauri v2 + React + Bun + Tailwind CSS v4 + Zustand
- [x] Interfaz oscura inspirada en Spotify/SoundCloud con animaciones fluidas
- [x] Recomendaciones reales de SoundCloud, búsqueda en vivo e importación de playlists por link
- [x] Motor de audio HLS/MP3 con `hls.js`, cola, historial y favoritos locales
- [x] Menú de Ajustes (calidad, EQ de 5 bandas, temas de color, densidad, animaciones y atajos)
- [ ] Atajos multimedia globales del sistema e ícono en bandeja del sistema (Windows)
- [ ] Adaptación y build nativo para Android (`tauri android`)
