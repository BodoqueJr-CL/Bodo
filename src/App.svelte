<script lang="ts">
  import { Download, X } from "@lucide/svelte";
  import type { Component } from "svelte";
  import MainView from "./components/MainView.svelte";
  import MobileBottomNav from "./components/MobileBottomNav.svelte";
  import PlayerBar from "./components/PlayerBar.svelte";
  import QueuePanel from "./components/QueuePanel.svelte";
  import Sidebar from "./components/Sidebar.svelte";
  import TitleBar from "./components/TitleBar.svelte";
  import TopBar from "./components/TopBar.svelte";
  import { extractDominantArtworkColor } from "./services/colorExtractor";
  import { applyVisualTheme } from "./services/colorUtils";
  import { player } from "./stores/player.svelte";
  import { usePlayerStore } from "./stores/usePlayerStore";

  // Lazy-loaded heavy overlays & modals (cached once imported so reopen is instant)
  let LiquidGlassComp = $state<Component | null>(null);
  let YouTubeDockComp = $state<Component | null>(null);
  let ConnectModalComp = $state<Component | null>(null);
  let SourcePickerComp = $state<Component | null>(null);
  let CreateModalComp = $state<Component | null>(null);
  let UpdateModalComp = $state<Component | null>(null);
  let ExpandedOverlayComp = $state<Component | null>(null);

  $effect(() => {
    if (player.settings.appTheme === "liquid-glass" && !LiquidGlassComp) {
      void import("./components/LiquidGlassBackdrop.svelte").then((m) => {
        LiquidGlassComp = m.default;
      });
    }
  });
  $effect(() => {
    if (player.isYouTubeIframeActive && !YouTubeDockComp) {
      void import("./components/YouTubePlayerDock.svelte").then((m) => {
        YouTubeDockComp = m.default;
      });
    }
  });
  $effect(() => {
    if (player.isConnectModalOpen && !ConnectModalComp) {
      void import("./components/ConnectDeviceModal.svelte").then((m) => {
        ConnectModalComp = m.default;
      });
    }
  });
  $effect(() => {
    if (player.sourcePickerTrack && !SourcePickerComp) {
      void import("./components/AudioSourcePickerModal.svelte").then((m) => {
        SourcePickerComp = m.default;
      });
    }
  });
  $effect(() => {
    if (player.isCreateModalOpen && !CreateModalComp) {
      void import("./components/CreatePlaylistModal.svelte").then((m) => {
        CreateModalComp = m.default;
      });
    }
  });
  $effect(() => {
    if (player.isUpdateModalOpen && !UpdateModalComp) {
      void import("./components/UpdateModal.svelte").then((m) => {
        UpdateModalComp = m.default;
      });
    }
  });
  $effect(() => {
    if (player.isExpandedPlayerOpen && !ExpandedOverlayComp) {
      void import("./components/ExpandedPlayerOverlay.svelte").then((m) => {
        ExpandedOverlayComp = m.default;
      });
    }
  });

  // Boot engine & persisted app data once
  $effect(() => {
    player.initAudioEngine();
    void player.initAppData();
    void player.loadHomeFeed();
  });

  // Extract dominant artwork color when dynamic accent is enabled
  $effect(() => {
    const enabled = player.settings.dynamicAccent;
    const artUrl = player.currentTrack?.artworkUrl;
    void player.currentTrack?.id;
    if (!enabled || !artUrl) {
      player.setDynamicAccentColor(null);
      return;
    }
    let cancelled = false;
    void extractDominantArtworkColor(artUrl).then((hex) => {
      if (!cancelled) player.setDynamicAccentColor(hex);
    });
    return () => {
      cancelled = true;
    };
  });

  // Sync visual theme variables & dataset attributes
  $effect(() => {
    applyVisualTheme(player.settings, player.dynamicAccentColor);
  });

  // Track hidden/minimized window state to pause CSS animations & WebGL shaders
  $effect(() => {
    const syncVisibility = () => {
      document.documentElement.dataset.hidden = document.hidden
        ? "true"
        : "false";
    };
    syncVisibility();
    document.addEventListener("visibilitychange", syncVisibility);
    return () =>
      document.removeEventListener("visibilitychange", syncVisibility);
  });

  // Android native back button & media session bridge
  $effect(() => {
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
  });

  function handleKeyDown(event: KeyboardEvent) {
    const target = event.target as HTMLElement | null;
    const isEditable =
      target?.tagName === "INPUT" ||
      target?.tagName === "TEXTAREA" ||
      target?.isContentEditable;

    const key = event.key.toLowerCase();
    const mod = event.ctrlKey || event.metaKey;

    if (
      event.key === "F3" ||
      event.key === "F5" ||
      event.key === "F7" ||
      event.key === "F12" ||
      (event.altKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) ||
      (mod &&
        event.shiftKey &&
        (key === "i" || key === "j" || key === "c" || key === "r")) ||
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

    if (mod && event.key === "ArrowRight") {
      event.preventDefault();
      store.playNext(false);
      return;
    }

    if (mod && event.key === "ArrowLeft") {
      event.preventDefault();
      store.playPrevious();
      return;
    }

    if (isEditable) return;

    if (event.code === "Space") {
      event.preventDefault();
      store.togglePlay();
    } else if (key === "m") {
      event.preventDefault();
      store.toggleMute();
    } else if (key === "l" && store.currentTrack) {
      event.preventDefault();
      store.toggleLikeTrack(store.currentTrack);
    }
  }
</script>

<svelte:window
  oncontextmenu={(e) => e.preventDefault()}
  onkeydown={handleKeyDown}
/>

<div class="bodo-shell relative flex h-dvh flex-col overflow-hidden text-zinc-100">
  {#if player.settings.appTheme === "liquid-glass" && LiquidGlassComp}
    <LiquidGlassComp />
  {/if}
  <TitleBar />

  <div
    class="bodo-workspace relative z-10 flex min-h-0 flex-1 flex-col md:flex-row transition-opacity duration-200 {player.isExpandedPlayerOpen
      ? 'pointer-events-none opacity-0'
      : 'opacity-100'}"
  >
    <Sidebar />

    <div class="bodo-content-col flex min-h-0 min-w-0 flex-1 flex-col">
      <TopBar />
      <div class="flex min-h-0 flex-1 overflow-hidden">
        <MainView />
        <QueuePanel />
      </div>
    </div>
  </div>

  <div
    class="relative z-10 transition-opacity duration-200 {player.isExpandedPlayerOpen
      ? 'pointer-events-none opacity-0'
      : 'opacity-100'}"
  >
    <PlayerBar />
    <MobileBottomNav />
  </div>

  {#if player.isYouTubeIframeActive && YouTubeDockComp}
    <YouTubeDockComp />
  {/if}
  {#if player.isConnectModalOpen && ConnectModalComp}
    <ConnectModalComp />
  {/if}
  {#if player.sourcePickerTrack && SourcePickerComp}
    <SourcePickerComp />
  {/if}
  {#if player.isCreateModalOpen && CreateModalComp}
    <CreateModalComp />
  {/if}
  {#if player.isUpdateModalOpen && UpdateModalComp}
    <UpdateModalComp />
  {/if}
  {#if player.isExpandedPlayerOpen && ExpandedOverlayComp}
    <ExpandedOverlayComp />
  {/if}

  <!-- Indicador flotante de descarga -->
  {#if player.downloadProgress?.active}
    {@const dp = player.downloadProgress}
    <div
      class="bodo-modal fixed right-3 left-3 md:right-5 md:left-auto z-50 flex w-auto md:w-72 flex-col gap-1.5 rounded-xl border border-white/[0.12] px-3.5 py-2.5 shadow-2xl backdrop-blur-xl {player.toast
        ? 'bottom-[190px] md:bottom-[152px]'
        : 'bottom-[132px] md:bottom-24'}"
    >
      <div class="flex items-center gap-2 text-[12px]">
        <Download class="text-accent h-3.5 w-3.5 shrink-0" />
        <span class="min-w-0 flex-1 truncate font-semibold text-white">
          {dp.label} · {dp.current}/{dp.total}
        </span>
        <button
          type="button"
          onclick={player.cancelActiveDownload}
          class="rounded-full p-0.5 text-zinc-400 hover:bg-white/10 hover:text-white"
        >
          <X class="h-3.5 w-3.5" />
        </button>
      </div>
      <p class="truncate text-[11px] text-zinc-400">
        {dp.currentTrackTitle}
      </p>
      <div class="h-1 w-full overflow-hidden rounded-full bg-white/10">
        <div
          class="bg-accent h-full rounded-full transition-all duration-200"
          style="width: {Math.round((dp.current / Math.max(1, dp.total)) * 100)}%;"
        ></div>
      </div>
    </div>
  {/if}

  <!-- Notificación toast animada -->
  {#if player.toast}
    {@const currentToast = player.toast}
    {#key currentToast.id}
      <div
        class="animate-toast-in fixed right-3 bottom-[132px] left-3 md:right-5 md:bottom-24 md:left-auto z-50 flex items-center justify-between md:justify-start gap-3 rounded-xl border px-4 py-2.5 text-[13px] font-medium shadow-2xl backdrop-blur-xl {currentToast.tone ===
        'error'
          ? 'border-red-500/35 bg-[#231417]/95 text-red-100'
          : currentToast.tone === 'success'
            ? 'bodo-modal accent-border text-white'
            : 'bodo-modal border-white/[0.12] text-zinc-100'}"
      >
        <span>{currentToast.text}</span>
        <button
          type="button"
          onclick={player.clearToast}
          class="rounded-full p-0.5 text-zinc-400 transition hover:bg-white/10 hover:text-white"
        >
          <X class="h-3.5 w-3.5" />
        </button>
      </div>
    {/key}
  {/if}
</div>
