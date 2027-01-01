<script lang="ts">
  import { glassSurface } from "../services/glassSurfaces";
  import GlassAction from "./GlassAction.svelte";
  import {
    ArrowLeft,
    ChevronRight,
    ClipboardPaste,
    Files,
    FolderOpen,
    ImagePlus,
    Link2,
    ListPlus,
    Loader2,
    X,
  } from "@lucide/svelte";
  import { t } from "../i18n/i18n.svelte";
  import {
    detectUrlPlatform,
    pickLocalAudioFiles,
    pickLocalAudioFolder,
    pickLocalImageFile,
    resolveMediaSrc,
  } from "../services/soundcloud";
  import { player } from "../stores/player.svelte";
  import type { PlaylistCreateMode } from "../types/music";
  import { autofocus } from "./attachments";

  const PLATFORM_PILLS = [
    {
      id: "spotify",
      label: "Spotify",
      activeClass: "bg-emerald-500/20 text-emerald-300 ring-emerald-500/45",
    },
    {
      id: "soundcloud",
      label: "SoundCloud",
      activeClass: "bg-[#ff5500]/20 text-[#ff8a4c] ring-[#ff5500]/45",
    },
    {
      id: "youtube",
      label: "YouTube",
      activeClass: "bg-red-500/20 text-red-300 ring-red-500/45",
    },
  ] as const;

  function getFolderBaseName(folderPath: string): string {
    return folderPath.split(/[\\/]/).filter(Boolean).pop() ?? "";
  }

  let mode = $state<PlaylistCreateMode>("menu");
  let url = $state("");
  let name = $state("");
  let description = $state("");
  let coverPath = $state<string | null>(null);
  let localFolderPath = $state<string | null>(null);
  let localFiles = $state<string[]>([]);

  const isBusy = $derived(player.isImporting || player.isImportingLocal);
  const detected = $derived(detectUrlPlatform(url));
  const coverPreview = $derived(resolveMediaSrc(coverPath));
  const progressPct = $derived(
    player.importProgress && player.importProgress.total > 0
      ? Math.round(
          (player.importProgress.current / player.importProgress.total) * 100,
        )
      : 0,
  );
  const progressPlatformLabel = $derived(
    player.importProgress?.platform === "spotify"
      ? "Spotify"
      : player.importProgress?.platform === "youtube"
        ? "YouTube"
        : "SoundCloud",
  );
  const hasLocalSelection = $derived(
    Boolean(localFolderPath) || localFiles.length > 0,
  );

  $effect(() => {
    if (player.isCreateModalOpen) {
      mode = player.createModalMode;
    }
  });

  function resetForm() {
    url = "";
    name = "";
    description = "";
    coverPath = null;
    localFolderPath = null;
    localFiles = [];
  }

  function handleClose() {
    if (isBusy) return;
    resetForm();
    player.setCreateModalOpen(false);
  }

  async function handlePaste() {
    try {
      const text = await navigator.clipboard.readText();
      if (text.trim()) {
        url = text.trim();
      }
    } catch {
      // Clipboard API may be denied; user can paste manually with Ctrl+V.
    }
  }

  async function handlePickFolder() {
    const folders = await pickLocalAudioFolder();
    if (folders.length === 0) return;
    const chosen = folders[0];
    localFolderPath = chosen;
    localFiles = [];
    if (!name.trim()) {
      const base = getFolderBaseName(chosen);
      if (base) name = base;
    }
  }

  async function handlePickFiles() {
    const files = await pickLocalAudioFiles();
    if (files.length === 0) return;
    localFiles = files;
    localFolderPath = null;
  }

  async function handlePickCover() {
    const img = await pickLocalImageFile();
    if (img) coverPath = img;
  }

  async function handleImportSubmit(e: SubmitEvent) {
    e.preventDefault();
    if (!url.trim()) return;
    const ok = await player.importFromUrl(url);
    if (ok) resetForm();
  }

  async function handleLocalSubmit(e: SubmitEvent) {
    e.preventDefault();
    const paths = localFolderPath ? [localFolderPath] : localFiles;
    if (!name.trim() || paths.length === 0) return;
    const ok = await player.createCustomPlaylist({
      name,
      description,
      artworkUrl: coverPath,
      localPaths: paths,
      localFolderPath,
    });
    if (ok) resetForm();
  }

  async function handleEmptySubmit(e: SubmitEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    const ok = await player.createCustomPlaylist({
      name,
      description,
      artworkUrl: coverPath,
    });
    if (ok) resetForm();
  }
</script>

<svelte:window
  onkeydown={(e) => {
    if (player.isCreateModalOpen && e.key === "Escape" && !isBusy) {
      resetForm();
      player.setCreateModalOpen(false);
    }
  }}
/>

{#if player.isCreateModalOpen}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div
    class="animate-backdrop-fade fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 p-0 sm:p-4 backdrop-blur-sm"
    onclick={handleClose}
  >
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div
      {@attach glassSurface} class="bodo-modal animate-modal-pop max-h-[88dvh] w-full max-w-md overflow-y-auto rounded-t-3xl sm:rounded-2xl border border-white/[0.1] p-5 sm:p-6 shadow-2xl"
      onclick={(e) => e.stopPropagation()}
    >
      <!-- Cabecera común -->
      <div class="flex items-start justify-between gap-3">
        <div class="flex min-w-0 items-center gap-3">
          {#if mode !== "menu"}
            <button
              type="button"
              disabled={isBusy}
              onclick={() => (mode = "menu")}
              title={t("common.back")}
              aria-label={t("common.back")}
              class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/[0.06] text-zinc-300 transition hover:bg-white/[0.12] hover:text-white disabled:opacity-40"
            >
              <ArrowLeft class="h-4 w-4" />
            </button>
          {:else}
            <div class="accent-soft-bg text-accent-soft flex h-10 w-10 shrink-0 items-center justify-center rounded-xl">
              <ListPlus class="h-5 w-5" />
            </div>
          {/if}
          <div class="min-w-0">
            <h2 class="truncate text-[16px] font-bold text-white">
              {mode === "menu"
                ? t("create.titleMenu")
                : mode === "import"
                  ? t("create.titleImport")
                  : mode === "local"
                    ? t("create.titleLocal")
                    : t("create.titleEmpty")}
            </h2>
            <p class="truncate text-[12px] text-zinc-400">
              {mode === "menu"
                ? t("create.subMenu")
                : mode === "import"
                  ? t("create.subImport")
                  : mode === "local"
                    ? t("create.subLocal")
                    : t("create.subEmpty")}
            </p>
          </div>
        </div>

        <button
          type="button"
          onclick={handleClose}
          disabled={isBusy}
          aria-label={t("common.close")}
          class="rounded-full p-1 text-zinc-400 transition hover:bg-white/10 hover:text-white disabled:opacity-40"
        >
          <X class="h-4 w-4" />
        </button>
      </div>

      <!-- MODO MENÚ PRINCIPAL -->
      {#if mode === "menu"}
        <div class="mt-5 flex flex-col gap-2.5">
          <button
            type="button"
            onclick={() => (mode = "import")}
            class="glass-tile group flex items-center gap-3.5 rounded-xl bg-white/[0.03] p-3.5 text-left ring-1 ring-white/[0.07] transition-all hover:bg-white/[0.065] hover:ring-emerald-500/40 active:scale-[0.99]"
          >
            <div class="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/25">
              <Link2 class="h-5 w-5" />
            </div>
            <div class="min-w-0 flex-1">
              <p class="text-[13.5px] font-semibold text-white">
                {t("create.menuImportTitle")}
              </p>
              <p class="mt-0.5 text-[11.5px] text-zinc-400">
                {t("create.menuImportDesc")}
              </p>
            </div>
            <ChevronRight class="h-4 w-4 shrink-0 text-zinc-500 transition-transform group-hover:translate-x-0.5 group-hover:text-zinc-200" />
          </button>

          <button
            type="button"
            onclick={() => (mode = "local")}
            class="glass-tile group flex items-center gap-3.5 rounded-xl bg-white/[0.03] p-3.5 text-left ring-1 ring-white/[0.07] transition-all hover:bg-white/[0.065] hover:ring-amber-500/40 active:scale-[0.99]"
          >
            <div class="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/25">
              <FolderOpen class="h-5 w-5" />
            </div>
            <div class="min-w-0 flex-1">
              <p class="text-[13.5px] font-semibold text-white">
                {t("create.menuLocalTitle")}
              </p>
              <p class="mt-0.5 text-[11.5px] text-zinc-400">
                {t("create.menuLocalDesc")}
              </p>
            </div>
            <ChevronRight class="h-4 w-4 shrink-0 text-zinc-500 transition-transform group-hover:translate-x-0.5 group-hover:text-zinc-200" />
          </button>

          <button
            type="button"
            onclick={() => (mode = "empty")}
            class="glass-tile group flex items-center gap-3.5 rounded-xl bg-white/[0.03] p-3.5 text-left ring-1 ring-white/[0.07] transition-all hover:bg-white/[0.065] hover:ring-white/20 active:scale-[0.99]"
          >
            <div class="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/[0.07] text-zinc-200 ring-1 ring-white/[0.1]">
              <ListPlus class="h-5 w-5" />
            </div>
            <div class="min-w-0 flex-1">
              <p class="text-[13.5px] font-semibold text-white">
                {t("create.menuEmptyTitle")}
              </p>
              <p class="mt-0.5 text-[11.5px] text-zinc-400">
                {t("create.menuEmptyDesc")}
              </p>
            </div>
            <ChevronRight class="h-4 w-4 shrink-0 text-zinc-500 transition-transform group-hover:translate-x-0.5 group-hover:text-zinc-200" />
          </button>
        </div>
      {/if}

      <!-- MODO IMPORTAR ENLACE -->
      {#if mode === "import"}
        <form onsubmit={(e) => void handleImportSubmit(e)} class="mt-4 flex flex-col gap-3">
          <div class="flex items-center gap-2">
            {#each PLATFORM_PILLS as pill (pill.id)}
              {const isMatched = $derived(detected === pill.id)}
              <span
                class="rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 transition-all duration-200 {isMatched
                  ? `${pill.activeClass} scale-105`
                  : 'bg-white/[0.04] text-zinc-400 ring-white/[0.06]'}"
              >
                {pill.label}
              </span>
            {/each}
          </div>

          <div class="relative flex items-center">
            <input
              type="text"
              {@attach autofocus}
              bind:value={url}
              disabled={player.isImporting}
              placeholder={t("create.urlPlaceholder")}
              class="h-11 w-full rounded-xl bodo-input pr-11 pl-3.5 text-[13px] text-white placeholder-zinc-500 ring-1 ring-white/[0.1] outline-none transition focus:ring-[var(--sc-accent)]/70 disabled:opacity-60"
            />
            <button
              type="button"
              onclick={() => void handlePaste()}
              disabled={player.isImporting}
              title={t("create.pasteClipboard")}
              class="absolute right-2 rounded-lg p-1.5 text-zinc-400 transition hover:bg-white/10 hover:text-white"
            >
              <ClipboardPaste class="h-4 w-4" />
            </button>
          </div>

          <p class="text-[11.5px] leading-relaxed text-zinc-500">
            {t("create.spotifyHint")}
          </p>

          {#if player.isImporting && player.importProgress}
            {const ip = $derived(player.importProgress)}
            <div class="animate-view-enter rounded-xl bg-black/30 p-3 ring-1 ring-white/[0.07]">
              <div class="flex items-center justify-between gap-2 text-[11.5px]">
                <span class="truncate font-medium text-zinc-200">
                  {ip.total > 0
                    ? t("create.importingProgress", {
                        platform: progressPlatformLabel,
                        current: ip.current,
                        total: ip.total,
                      })
                    : t("create.readingTracks", { platform: progressPlatformLabel })}
                </span>
                {#if ip.total > 0}
                  <span class="text-accent-soft shrink-0 tabular-nums font-semibold">
                    {progressPct}%
                  </span>
                {/if}
              </div>
              <div class="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.1]">
                <div
                  class="bg-accent h-full rounded-full transition-all duration-200 ease-out"
                  style="width: {ip.total === 0 ? 22 : Math.max(4, progressPct)}%;"
                ></div>
              </div>
            </div>
          {/if}

          {#if player.importError}
            <div class="rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-[12px] text-red-200">
              {player.importError}
            </div>
          {/if}

          <div class="mt-1 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onclick={handleClose}
              disabled={player.isImporting}
              class="rounded-full px-4 py-2 text-[12.5px] font-medium text-zinc-300 transition hover:bg-white/[0.07] hover:text-white disabled:opacity-40"
            >
              {t("common.cancel")}
            </button>
            <button
              type="submit"
              aria-busy={player.isImporting}
              disabled={player.isImporting || !url.trim()}
              class="bg-accent accent-shadow inline-flex items-center gap-2 rounded-full px-5 py-2 text-[12.5px] font-bold text-white transition active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <GlassAction busy={player.isImporting} label={player.isImporting ? t("create.importing") : t("topbar.import")}>
                {#if player.isImporting}
                  <Loader2 class="h-3.5 w-3.5 animate-spin" />
                {/if}
              </GlassAction>
            </button>
          </div>
        </form>
      {/if}

      <!-- MODO PLAYLIST DESDE TU PC -->
      {#if mode === "local"}
        <form onsubmit={(e) => void handleLocalSubmit(e)} class="mt-5 flex flex-col gap-4">
          <div>
            <p class="mb-2 text-[11.5px] font-semibold tracking-wider text-zinc-400 uppercase">
              {t("create.location")}
            </p>
            <div class="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={player.isImportingLocal}
                onclick={() => void handlePickFolder()}
                class="flex items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-[12.5px] font-semibold ring-1 transition active:scale-[0.98] {localFolderPath
                  ? 'bg-amber-500/15 text-amber-200 ring-amber-500/40'
                  : 'bg-white/[0.04] text-zinc-200 ring-white/[0.08] hover:bg-white/[0.09]'}"
              >
                <FolderOpen class="h-4 w-4 shrink-0" />
                <span>{t("create.pickFolder")}</span>
              </button>
              <button
                type="button"
                disabled={player.isImportingLocal}
                onclick={() => void handlePickFiles()}
                class="flex items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-[12.5px] font-semibold ring-1 transition active:scale-[0.98] {localFiles.length >
                0
                  ? 'bg-amber-500/15 text-amber-200 ring-amber-500/40'
                  : 'bg-white/[0.04] text-zinc-200 ring-white/[0.08] hover:bg-white/[0.09]'}"
              >
                <Files class="h-4 w-4 shrink-0" />
                <span>{t("create.pickFiles")}</span>
              </button>
            </div>

            {#if localFolderPath}
              <div class="mt-2.5 flex items-center gap-2 rounded-xl bodo-input px-3 py-2 ring-1 ring-white/[0.07]">
                <FolderOpen class="h-4 w-4 shrink-0 text-amber-300" />
                <span
                  class="min-w-0 flex-1 truncate text-[12px] text-zinc-300"
                  title={localFolderPath}
                >
                  {localFolderPath}
                </span>
                <button
                  type="button"
                  onclick={() => (localFolderPath = null)}
                  aria-label={t("create.removeFolder")}
                  class="rounded p-0.5 text-zinc-500 hover:bg-white/10 hover:text-white"
                >
                  <X class="h-3.5 w-3.5" />
                </button>
              </div>
            {/if}

            {#if localFiles.length > 0}
              <div class="mt-2.5 flex items-center gap-2 rounded-xl bodo-input px-3 py-2 ring-1 ring-white/[0.07]">
                <Files class="h-4 w-4 shrink-0 text-amber-300" />
                <span class="min-w-0 flex-1 truncate text-[12px] text-zinc-300">
                  {localFiles.length === 1
                    ? t("create.fileSelectedOne", { count: localFiles.length })
                    : t("create.fileSelectedMany", { count: localFiles.length })}
                </span>
                <button
                  type="button"
                  onclick={() => (localFiles = [])}
                  aria-label={t("create.removeFiles")}
                  class="rounded p-0.5 text-zinc-500 hover:bg-white/10 hover:text-white"
                >
                  <X class="h-3.5 w-3.5" />
                </button>
              </div>
            {/if}

            {#if localFolderPath}
              <p class="mt-1.5 text-[11px] text-zinc-500">
                {t("create.syncFolderHint")}
              </p>
            {/if}
          </div>

          <div class="flex items-start gap-3">
            <div class="relative shrink-0">
              <button
                type="button"
                onclick={() => void handlePickCover()}
                title={t("create.pickCover")}
                class="flex h-[84px] w-[84px] items-center justify-center overflow-hidden rounded-xl bodo-input text-zinc-500 ring-1 ring-white/[0.1] transition hover:text-zinc-200 hover:ring-white/25"
              >
                {#if coverPreview}
                  <img
                    src={coverPreview}
                    alt={t("create.cover")}
                    class="h-full w-full object-cover"
                  />
                {:else}
                  <div class="flex flex-col items-center gap-1">
                    <ImagePlus class="h-5 w-5" />
                    <span class="text-[10px] font-medium">{t("create.cover")}</span>
                  </div>
                {/if}
              </button>
              {#if coverPath}
                <button
                  type="button"
                  onclick={() => (coverPath = null)}
                  aria-label={t("create.removeCover")}
                  class="absolute -top-1.5 -right-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-zinc-900 text-zinc-300 ring-1 ring-white/20 hover:bg-red-500 hover:text-white"
                >
                  <X class="h-3 w-3" />
                </button>
              {/if}
            </div>

            <div class="flex min-w-0 flex-1 flex-col gap-2">
              <input
                type="text"
                bind:value={name}
                disabled={player.isImportingLocal}
                placeholder={t("create.namePlaceholder")}
                class="h-10 w-full rounded-xl bodo-input px-3.5 text-[13px] text-white placeholder-zinc-500 ring-1 ring-white/[0.1] outline-none transition focus:ring-[var(--sc-accent)]/70"
              />
              <input
                type="text"
                bind:value={description}
                disabled={player.isImportingLocal}
                placeholder={t("create.descPlaceholder")}
                class="h-9 w-full rounded-xl bodo-input px-3.5 text-[12.5px] text-zinc-200 placeholder-zinc-500 ring-1 ring-white/[0.08] outline-none transition focus:ring-[var(--sc-accent)]/60"
              />
            </div>
          </div>

          <div class="flex justify-end gap-2">
            <button
              type="button"
              onclick={handleClose}
              disabled={player.isImportingLocal}
              class="rounded-full px-4 py-2 text-[12.5px] font-medium text-zinc-300 transition hover:bg-white/[0.07] disabled:opacity-40"
            >
              {t("common.cancel")}
            </button>
            <button
              type="submit"
              aria-busy={player.isImportingLocal}
              disabled={player.isImportingLocal || !name.trim() || !hasLocalSelection}
              class="bg-accent accent-shadow inline-flex items-center gap-2 rounded-full px-5 py-2 text-[12.5px] font-bold text-white transition active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <GlassAction busy={player.isImportingLocal} label={player.isImportingLocal
                ? t("create.creating")
                : t("create.createPlaylist")}>
                {#if player.isImportingLocal}
                  <Loader2 class="h-3.5 w-3.5 animate-spin" />
                {/if}
              </GlassAction>
            </button>
          </div>
        </form>
      {/if}

      <!-- MODO PLAYLIST VACÍA -->
      {#if mode === "empty"}
        <form onsubmit={(e) => void handleEmptySubmit(e)} class="mt-5 flex flex-col gap-4">
          <div class="flex items-start gap-3">
            <div class="relative shrink-0">
              <button
                type="button"
                onclick={() => void handlePickCover()}
                title={t("create.pickCover")}
                class="flex h-[84px] w-[84px] items-center justify-center overflow-hidden rounded-xl bodo-input text-zinc-500 ring-1 ring-white/[0.1] transition hover:text-zinc-200 hover:ring-white/25"
              >
                {#if coverPreview}
                  <img
                    src={coverPreview}
                    alt={t("create.cover")}
                    class="h-full w-full object-cover"
                  />
                {:else}
                  <div class="flex flex-col items-center gap-1">
                    <ImagePlus class="h-5 w-5" />
                    <span class="text-[10px] font-medium">{t("create.cover")}</span>
                  </div>
                {/if}
              </button>
              {#if coverPath}
                <button
                  type="button"
                  onclick={() => (coverPath = null)}
                  aria-label={t("create.removeCover")}
                  class="absolute -top-1.5 -right-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-zinc-900 text-zinc-300 ring-1 ring-white/20 hover:bg-red-500 hover:text-white"
                >
                  <X class="h-3 w-3" />
                </button>
              {/if}
            </div>

            <div class="flex min-w-0 flex-1 flex-col gap-2">
              <input
                type="text"
                {@attach autofocus}
                bind:value={name}
                placeholder={t("create.namePlaceholderExample")}
                class="h-10 w-full rounded-xl bodo-input px-3.5 text-[13px] text-white placeholder-zinc-500 ring-1 ring-white/[0.1] outline-none transition focus:ring-[var(--sc-accent)]/70"
              />
              <input
                type="text"
                bind:value={description}
                placeholder={t("create.descPlaceholder")}
                class="h-9 w-full rounded-xl bodo-input px-3.5 text-[12.5px] text-zinc-200 placeholder-zinc-500 ring-1 ring-white/[0.08] outline-none transition focus:ring-[var(--sc-accent)]/60"
              />
            </div>
          </div>

          <div class="flex justify-end gap-2">
            <button
              type="button"
              onclick={handleClose}
              class="rounded-full px-4 py-2 text-[12.5px] font-medium text-zinc-300 transition hover:bg-white/[0.07]"
            >
              {t("common.cancel")}
            </button>
            <button
              type="submit"
              disabled={!name.trim()}
              class="bg-accent accent-shadow rounded-full px-5 py-2 text-[12.5px] font-bold text-white transition active:scale-[0.97] disabled:opacity-50"
            >
              Crear playlist
            </button>
          </div>
        </form>
      {/if}
    </div>
  </div>
{/if}
