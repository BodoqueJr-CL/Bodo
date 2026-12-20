# BodoSoundcloud

Reproductor de música de **SoundCloud** moderno, minimalista (inspirado en Spotify) y ultraligero, construido con **Tauri v2 + React + TypeScript**.

Diseñado para consumir la menor cantidad posible de memoria y recursos en **Windows** (usando WebView2 nativo en lugar de Chromium embebido) y listo para compilar en **Android** mediante Tauri Mobile.

## Stack Tecnológico

- **Shell nativo:** [Tauri v2](https://v2.tauri.app/) (Rust + WebView2 en Windows / WebView en Android)
- **Frontend:** React 19 + TypeScript + Vite
- **Estilos:** Tailwind CSS v4
- **Estado:** Zustand
- **Iconos:** Lucide React

## Requisitos previos

- [Node.js](https://nodejs.org/) (LTS o superior)
- [Rust y Cargo](https://www.rust-lang.org/tools/install)
- WebView2 Runtime y Visual Studio C++ Build Tools (en Windows)
- Para Android (a futuro): Android Studio, NDK y targets de Rust para Android

## Desarrollo y compilación

```bash
# Instalar dependencias
npm install

# Ejecutar en modo desarrollo (Windows)
npm run tauri dev

# Solo compilar el frontend
npm run build

# Generar ejecutable optimizado para Windows
npm run tauri build

# Inicializar soporte Android (cuando vayas a trabajar en la versión móvil)
npm run tauri android init
npm run tauri android dev
```

## Estructura del proyecto

```text
├── src/
│   ├── components/
│   │   ├── Sidebar.tsx       # Navegación lateral (Inicio, Buscar, Biblioteca) y responsive móvil
│   │   ├── MainView.tsx      # Vista principal y barra de búsqueda
│   │   └── PlayerBar.tsx     # Barra inferior de reproducción
│   ├── stores/
│   │   └── usePlayerStore.ts # Estado global del reproductor (Zustand)
│   ├── types/
│   │   └── music.ts          # Tipos de pistas, playlists y navegación
│   ├── App.tsx
│   ├── index.css
│   └── main.tsx
└── src-tauri/
    ├── src/
    │   ├── lib.rs            # Punto de entrada Tauri (desktop y mobile) y comandos Rust
    │   └── main.rs           # Binario de escritorio Windows
    ├── Cargo.toml            # Configuración Rust con perfil release optimizado
    └── tauri.conf.json       # Configuración de ventana y bundle
```

## Roadmap

- [x] Base del proyecto Tauri v2 + React + Tailwind CSS v4 + Zustand
- [x] Interfaz minimalista oscura inspirada en Spotify (responsive para desktop y móvil)
- [ ] Resolución de streams y búsqueda en SoundCloud desde Rust (sin CORS)
- [ ] Motor de audio con precarga, cola real y barra de progreso interactiva
- [ ] Playlists locales, favoritos y caché de portadas/audio
- [ ] Atajos globales de teclado e ícono en bandeja del sistema (Windows)
- [ ] Adaptación y build nativo para Android (`tauri android`)
