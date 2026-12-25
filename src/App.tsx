import { Download, X } from "lucide-react";
import { Suspense, lazy, useEffect } from "react";
import { MainView } from "./components/MainView";
import { PlayerBar } from "./components/PlayerBar";
import { QueuePanel } from "./components/QueuePanel";
import { MobileBottomNav, Sidebar } from "./components/Sidebar";
import { TitleBar } from "./components/TitleBar";
import { TopBar } from "./components/TopBar";
import { extractDominantArtworkColor } from "./services/colorExtractor";
import { applyVisualTheme } from "./services/colorUtils";
import { usePlayerStore } from "./stores/usePlayerStore";

// Code-splitting: reduce initial V8 heap & startup parse cost
const AudioSourcePickerModal = lazy(() =>
  import("./components/AudioSourcePickerModal").then((m) => ({
    default: m.AudioSourcePickerModal,
  })),
);
const ConnectDeviceModal = lazy(() =>
  import("./components/ConnectDeviceModal").then((m) => ({
    default: m.ConnectDeviceModal,
  })),
);
const CreatePlaylistModal = lazy(() =>
  import("./components/CreatePlaylistModal").then((m) => ({
    default: m.CreatePlaylistModal,
  })),
);
const ExpandedPlayerOverlay = lazy(() =>
  import("./components/ExpandedPlayerOverlay").then((m) => ({
    default: m.ExpandedPlayerOverlay,
  })),
);
const LiquidGlassBackdrop = lazy(() =>
  import("./components/LiquidGlassBackdrop").then((m) => ({
    default: m.LiquidGlassBackdrop,
  })),
);
const UpdateModal = lazy(() =>
  import("./components/UpdateModal").then((m) => ({ default: m.UpdateModal })),
);
const YouTubePlayerDock = lazy(() =>
  import("./components/YouTubePlayerDock").then((m) => ({
    default: m.YouTubePlayerDock,
  })),
);

export default function App() {
  const initAudioEngine = usePlayerStore((state) => state.initAudioEngine);
  const initAppData = usePlayerStore((state) => state.initAppData);
  const loadHomeFeed = usePlayerStore((state) => state.loadHomeFeed);
  const settings = usePlayerStore((state) => state.settings);
  const dynamicAccentColor = usePlayerStore((state) => state.dynamicAccentColor);
  const setDynamicAccentColor = usePlayerStore((state) => state.setDynamicAccentColor);
  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const isExpandedPlayerOpen = usePlayerStore(
    (state) => state.isExpandedPlayerOpen,
  );
  const isConnectModalOpen = usePlayerStore((state) => state.isConnectModalOpen);
  const isCreateModalOpen = usePlayerStore((state) => state.isCreateModalOpen);
  const isUpdateModalOpen = usePlayerStore((state) => state.isUpdateModalOpen);
  const sourcePickerTrack = usePlayerStore((state) => state.sourcePickerTrack);
  const isYouTubeIframeActive = usePlayerStore(
    (state) => state.isYouTubeIframeActive,
  );
  const toast = usePlayerStore((state) => state.toast);
  const clearToast = usePlayerStore((state) => state.clearToast);
  const downloadProgress = usePlayerStore((state) => state.downloadProgress);
  const cancelActiveDownload = usePlayerStore((state) => state.cancelActiveDownload);

  useEffect(() => {
    initAudioEngine();
    void initAppData();
    void loadHomeFeed();
  }, [initAudioEngine, initAppData, loadHomeFeed]);

  // Extraer color predominante de la portada cuando el acento dinámico está activo
  useEffect(() => {
    if (!settings.dynamicAccent || !currentTrack?.artworkUrl) {
      setDynamicAccentColor(null);
      return;
    }
    let cancelled = false;
    void extractDominantArtworkColor(currentTrack.artworkUrl).then((hex) => {
      if (!cancelled) {
        setDynamicAccentColor(hex);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [
    settings.dynamicAccent,
    currentTrack?.id,
    currentTrack?.artworkUrl,
    setDynamicAccentColor,
  ]);

  // Marcar ventana oculta/minimizada para pausar animaciones y shaders en segundo plano
  useEffect(() => {
    const syncVisibility = () => {
      document.documentElement.dataset.hidden = document.hidden ? "true" : "false";
    };
    syncVisibility();
    document.addEventListener("visibilitychange", syncVisibility);
    return () => document.removeEventListener("visibilitychange", syncVisibility);
  }, []);

  // Mantener tema visual, colores y atributos sincronizados
  useEffect(() => {
    applyVisualTheme(settings, dynamicAccentColor);
  }, [settings, dynamicAccentColor]);

  // Botón Atrás nativo de Android (cierra modales / reproductor / vuelve atrás antes de minimizar)
  useEffect(() => {
    const win = window as unknown as { __bodoHandleBack?: () => boolean };
    win.__bodoHandleBack = () => {
      const store = usePlayerStore.getState();
      if (store.isUpdateModalOpen && !store.isInstallingUpdate) {
        store.closeUpdateModal();
        return true;
      }
      if (store.isConnectModalOpen) {
        store.setConnectModalOpen(false);
        return true;
      }
      if (store.sourcePickerTrack) {
        store.closeSourcePicker();
        return true;
      }
      if (store.isCreateModalOpen) {
        store.setCreateModalOpen(false);
        return true;
      }
      if (store.isExpandedPlayerOpen) {
        store.setExpandedPlayerOpen(false);
        return true;
      }
      const openSheet = document.querySelector<HTMLElement>(
        '[data-bodo-track-sheet="open"]',
      );
      if (openSheet) {
        openSheet.click();
        return true;
      }
      if (store.activeView === "playlist") {
        store.setActiveView("library");
        return true;
      }
      if (store.activeView !== "home") {
        store.setActiveView("home");
        return true;
      }
      return false;
    };

    const mediaWin = window as unknown as {
      __bodoMediaAction?: (action: string, arg?: number | string) => void;
    };
    mediaWin.__bodoMediaAction = (action: string, arg?: number | string) => {
      const store = usePlayerStore.getState();
      switch (action) {
        case "play":
          if (!store.isPlaying && store.currentTrack) store.togglePlay();
          break;
        case "pause":
        case "stop":
          if (store.isPlaying) store.togglePlay();
          break;
        case "toggle":
          store.togglePlay();
          break;
        case "next":
          store.playNext(false);
          break;
        case "prev":
          store.playPrevious();
          break;
        case "seek":
          if (
            typeof arg === "number" &&
            Number.isFinite(arg) &&
            store.durationMs > 0
          ) {
            store.seekTo(Math.max(0, Math.min(1, arg / store.durationMs)));
          }
          break;
        case "playMediaId":
          if (typeof arg === "string") {
            store.playFromAndroidAutoId(arg);
          }
          break;
        default:
          break;
      }
    };

    return () => {
      delete win.__bodoHandleBack;
      delete mediaWin.__bodoMediaAction;
    };
  }, []);

  // Bloquear menú contextual nativo del navegador / WebView2
  useEffect(() => {
    const onContextMenu = (event: MouseEvent) => {
      event.preventDefault();
    };
    window.addEventListener("contextmenu", onContextMenu);
    return () => window.removeEventListener("contextmenu", onContextMenu);
  }, []);

  // Atajos globales de teclado (y bloqueo de atajos de navegador / DevTools)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isEditable =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.isContentEditable;

      const key = event.key.toLowerCase();
      const mod = event.ctrlKey || event.metaKey;

      // Bloquear atajos propios del navegador / WebView2
      if (
        event.key === "F3" ||
        event.key === "F5" ||
        event.key === "F7" ||
        event.key === "F12" ||
        (event.altKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) ||
        (mod && event.shiftKey && (key === "i" || key === "j" || key === "c" || key === "r")) ||
        (mod &&
          !event.shiftKey &&
          (key === "r" ||
            key === "p" ||
            key === "s" ||
            key === "u" ||
            key === "f" ||
            key === "g" ||
            key === "+" ||
            key === "=" ||
            key === "-" ||
            key === "0"))
      ) {
        event.preventDefault();
        return;
      }

      const store = usePlayerStore.getState();

      if (mod && !event.shiftKey && key === "n") {
        event.preventDefault();
        store.openCreateModal("menu");
        return;
      }

      if (mod && event.key === ",") {
        event.preventDefault();
        store.openSettings("audio");
        return;
      }

      if (mod && key === "i") {
        event.preventDefault();
        store.openCreateModal("import");
        return;
      }

      if ((event.ctrlKey || event.metaKey) && event.key === "ArrowRight") {
        event.preventDefault();
        store.playNext(false);
        return;
      }

      if ((event.ctrlKey || event.metaKey) && event.key === "ArrowLeft") {
        event.preventDefault();
        store.playPrevious();
        return;
      }

      if (isEditable) return;

      if (event.code === "Space") {
        event.preventDefault();
        store.togglePlay();
      } else if (event.key.toLowerCase() === "m") {
        event.preventDefault();
        store.toggleMute();
      } else if (event.key.toLowerCase() === "l" && store.currentTrack) {
        event.preventDefault();
        store.toggleLikeTrack(store.currentTrack);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div className="bodo-shell relative flex h-dvh flex-col overflow-hidden text-zinc-100">
      {settings.appTheme === "liquid-glass" && (
        <Suspense fallback={null}>
          <LiquidGlassBackdrop />
        </Suspense>
      )}
      <TitleBar />

      <div className="bodo-workspace relative z-10 flex min-h-0 flex-1 flex-col md:flex-row">
        <Sidebar />

        <div className="bodo-content-col flex min-h-0 min-w-0 flex-1 flex-col">
          <TopBar />
          <div className="flex min-h-0 flex-1 overflow-hidden">
            <MainView />
            <QueuePanel />
          </div>
        </div>
      </div>

      <div className="relative z-10">
        <PlayerBar />
        <MobileBottomNav />
      </div>

      {/* Modales, reproductor YouTube y vista expandida (lazy-loaded solo cuando están abiertos) */}
      <Suspense fallback={null}>
        {isYouTubeIframeActive && <YouTubePlayerDock />}
        {isConnectModalOpen && <ConnectDeviceModal />}
        {sourcePickerTrack && <AudioSourcePickerModal />}
        {isCreateModalOpen && <CreatePlaylistModal />}
        {isUpdateModalOpen && <UpdateModal />}
        {isExpandedPlayerOpen && <ExpandedPlayerOverlay />}
      </Suspense>

      {/* Indicador flotante de descarga */}
      {downloadProgress?.active && (
        <div
          className={`bodo-modal fixed right-3 left-3 md:right-5 md:left-auto z-50 flex w-auto md:w-72 flex-col gap-1.5 rounded-xl border border-white/[0.12] px-3.5 py-2.5 shadow-2xl backdrop-blur-xl ${
            toast ? "bottom-[190px] md:bottom-[152px]" : "bottom-[132px] md:bottom-24"
          }`}
        >
          <div className="flex items-center gap-2 text-[12px]">
            <Download className="text-accent h-3.5 w-3.5 shrink-0" />
            <span className="min-w-0 flex-1 truncate font-semibold text-white">
              {downloadProgress.label} · {downloadProgress.current}/{downloadProgress.total}
            </span>
            <button
              type="button"
              onClick={cancelActiveDownload}
              className="rounded-full p-0.5 text-zinc-400 hover:bg-white/10 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <p className="truncate text-[11px] text-zinc-400">
            {downloadProgress.currentTrackTitle}
          </p>
          <div className="h-1 w-full overflow-hidden rounded-full bg-white/10">
            <div
              className="bg-accent h-full rounded-full transition-all duration-200"
              style={{
                width: `${Math.round((downloadProgress.current / Math.max(1, downloadProgress.total)) * 100)}%`,
              }}
            />
          </div>
        </div>
      )}

      {/* Notificación toast animada */}
      {toast && (
        <div
          key={toast.id}
          className={`animate-toast-in fixed right-3 bottom-[132px] left-3 md:right-5 md:bottom-24 md:left-auto z-50 flex items-center justify-between md:justify-start gap-3 rounded-xl border px-4 py-2.5 text-[13px] font-medium shadow-2xl backdrop-blur-xl ${
            toast.tone === "error"
              ? "border-red-500/35 bg-[#231417]/95 text-red-100"
              : toast.tone === "success"
                ? "bodo-modal accent-border text-white"
                : "bodo-modal border-white/[0.12] text-zinc-100"
          }`}
        >
          <span>{toast.text}</span>
          <button
            type="button"
            onClick={clearToast}
            className="rounded-full p-0.5 text-zinc-400 transition hover:bg-white/10 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
