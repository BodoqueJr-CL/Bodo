<script lang="ts">
  import GlassAction from "./GlassAction.svelte";
  import LiquidLens from "./LiquidLens.svelte";
  import { AudioLines, Link2, Loader2, Plus, Search, Settings, X } from "@lucide/svelte";
  import appLogo from "../assets/app-logo.png";
  import { t } from "../i18n/i18n.svelte";
  import { isImportableUrl } from "../services/soundcloud";
  import { stepSpring } from "../services/glassSpring";
  import { player } from "../stores/player.svelte";
  import SongRecognitionDialog from "./SongRecognitionDialog.svelte";

  let inputEl = $state<HTMLInputElement | null>(null);
  let showRecognition = $state(false);
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let looksLikeUrl = $derived(isImportableUrl(player.searchQuery));

  $effect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (document.querySelector("dialog[open], [aria-modal=true]")) return;
        if (player.isExpandedPlayerOpen) player.setExpandedPlayerOpen(false);
        requestAnimationFrame(() => inputEl?.focus());
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      if (debounceTimer) clearTimeout(debounceTimer);
    };
  });

  function clearSearch() {
    if (debounceTimer) clearTimeout(debounceTimer);
    void player.runSearch("");
    if (player.activeView === "search") player.setActiveView("home");
  }

  function handleInput(value: string) {
    if (!value.trim()) return clearSearch();
    player.setSearchQuery(value);
    if (debounceTimer) clearTimeout(debounceTimer);
    if (isImportableUrl(value)) return;
    const view = player.activeView;
    debounceTimer = setTimeout(() => {
      if (player.searchQuery === value && player.activeView === view && !player.isExpandedPlayerOpen) {
        void player.runSearch(value);
      }
    }, 380);
  }

  function handleSubmit(event: SubmitEvent) {
    event.preventDefault();
    if (debounceTimer) clearTimeout(debounceTimer);
    if (!player.searchQuery.trim()) return;
    void player.runSearch(player.searchQuery);
  }

  // The clear control buds out with the search field's liquid spring motion.
  function glassBud(node: HTMLElement) {
    if (player.settings.motion === "reduced" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const spring = { x: 0.35, v: 0 };
    let frame = 0;
    let last = performance.now();
    const animate = (now: number) => {
      const moving = stepSpring(spring, 1, { omega: 10.8, zeta: 0.75 }, Math.min((now - last) / 1000, 0.05));
      last = now;
      node.style.transform = `scale(${spring.x})`;
      node.style.opacity = `${Math.min(1, spring.x)}`;
      if (moving) frame = requestAnimationFrame(animate);
    };
    frame = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(frame);
  }
</script>

<header
  data-liquid-panel="topbar"
  class="bodo-topbar app-chrome centered-topbar h-14 shrink-0 items-center gap-2.5 px-3 backdrop-blur-md md:gap-4 md:px-4"
>
  <button
    type="button"
    onclick={() => player.setActiveView("home")}
    aria-label={t("nav.home")}
    class="flex md:hidden h-9 w-9 shrink-0 items-center justify-center rounded-xl transition active:scale-95"
  >
    <img src={appLogo} alt="Bodo" class="h-7 w-7 object-contain" />
  </button>

  <form
    onsubmit={handleSubmit}
    role="search"
    aria-label={t("nav.search")}
    aria-busy={player.isSearching}
    class="topbar-search relative flex min-w-0 items-center {player.isSearching ? 'searching' : ''}"
  >
    <LiquidLens />
    <Search class="search-icon pointer-events-none h-4 w-4 text-zinc-400" />
    <input
      bind:this={inputEl}
      data-global-search="true"
      type="text"
      value={player.searchQuery}
      oninput={(e) => handleInput((e.currentTarget as HTMLInputElement).value)}
      placeholder={t("topbar.searchPlaceholder")}
      aria-label={t("topbar.searchPlaceholder")}
      class="bodo-input h-9 w-full rounded-full pl-10 md:pl-11 text-[13px] text-zinc-100 placeholder-zinc-500 ring-1 ring-white/[0.06] outline-none transition-all duration-200 focus:ring-[var(--sc-accent)]/60 {looksLikeUrl ? 'pr-24' : 'pr-11'}"
    />

    {#if looksLikeUrl}
      <button
        type="submit"
        aria-busy={player.isImporting}
        disabled={player.isImporting}
        class="search-action bg-accent inline-flex items-center gap-1 rounded-full px-2.5 md:px-3 py-1 text-[11px] font-semibold text-white transition active:scale-95 disabled:opacity-60"
      >
        <GlassAction busy={player.isImporting} label={t("topbar.import")}>
          {#if player.isImporting}
            <Loader2 class="h-3 w-3 animate-spin" />
          {:else}
            <Link2 class="h-3 w-3" />
          {/if}
        </GlassAction>
      </button>
    {:else if player.searchQuery}
      <button
        type="button"
        {@attach glassBud}
        onclick={() => {
          clearSearch();
          inputEl?.focus();
        }}
        aria-label={t("topbar.clearSearch")}
        class="search-action rounded-full p-1.5 text-zinc-400 transition hover:bg-white/10 hover:text-white"
      >
        <X class="h-3.5 w-3.5" />
      </button>
    {/if}
  </form>

  <div class="topbar-actions flex shrink-0 items-center gap-1.5 md:gap-2">
    {#if player.isImporting && !player.isCreateModalOpen && player.importProgress}
      <span class="import-status inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-2.5 md:px-3 py-1 text-[11px] md:text-[11.5px] font-medium text-zinc-200">
        <Loader2 class="text-accent h-3 w-3 animate-spin" />
        {player.importProgress.total > 0
          ? `${player.importProgress.current}/${player.importProgress.total}`
          : "..."}
      </span>
    {/if}

    {#if player.appInfo?.os === "windows"}
      <button
        type="button"
        onclick={() => (showRecognition = true)}
        aria-label={t("home.recognize")}
        title={t("home.recognize")}
        class="flex h-9 w-9 items-center justify-center rounded-full text-accent-soft transition-colors hover:bg-white/10"
      >
        <AudioLines size={19} aria-hidden="true" />
      </button>
    {/if}

    <button
      type="button"
      onclick={() => player.openCreateModal("menu")}
      title={t("topbar.newPlaylistOrImport")}
      aria-label={t("nav.newPlaylist")}
      class="flex md:hidden h-9 w-9 items-center justify-center rounded-full bg-white/[0.07] text-zinc-200 transition active:scale-90"
    >
      <Plus class="h-[18px] w-[18px]" />
    </button>

    <button
      type="button"
      onclick={() => player.openSettings("audio")}
      title={t("topbar.settingsTooltip")}
      aria-label={t("nav.settings")}
      class="hidden md:flex h-9 w-9 items-center justify-center rounded-full transition-colors duration-150 {player.activeView === 'settings'
        ? 'accent-soft-bg text-accent-soft'
        : 'text-zinc-400 hover:bg-white/[0.07] hover:text-white'}"
    >
      <Settings class="h-[18px] w-[18px]" />
    </button>
  </div>
</header>

{#if showRecognition}
  <SongRecognitionDialog
    onClose={() => (showRecognition = false)}
    onSearch={(query) => {
      showRecognition = false;
      void player.runSearch(Array.from(query).slice(0, 160).join(""));
    }}
  />
{/if}

<style>
  .centered-topbar {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
  }

  .topbar-search { grid-column: 2; isolation: isolate; border-radius: 999px; display: grid; grid-template-columns: minmax(0, 1fr); width: 100%; }
  .topbar-search > :global(*) { grid-area: 1 / 1; }
  .topbar-search :global(.search-icon) { z-index: 1; justify-self: start; margin-left: 15px; }
  .topbar-search .search-action { z-index: 1; justify-self: end; margin-right: 7px; }
  .topbar-actions { grid-column: 3; justify-self: end; }
  .topbar-actions > :global(button) { flex: none; }
  .topbar-search .search-action[type=button] { display: grid; place-items: center; width: 25px; height: 25px; padding: 0; background: #ffffff12; }
  .topbar-search .search-action[type=button]:hover { background: #ffffff26; }
  @media (max-width: 1023px) { .import-status { display: none; } }
  .topbar-search :global(.bodo-input) {
    box-sizing: border-box;
    min-width: 0;
    transition: background-color 220ms ease, box-shadow 220ms ease, border-color 220ms ease;
  }
  .topbar-search:focus-within :global(.bodo-input) {
    box-shadow: 0 0 0 2px color-mix(in srgb, var(--sc-accent) 42%, transparent), 0 5px 20px rgba(0, 0, 0, .18);
  }
  .topbar-search :global(.search-icon) { transition: color 200ms ease, transform 200ms ease; }
  .topbar-search:focus-within :global(.search-icon) { color: var(--sc-accent); transform: scale(1.08); }
  .topbar-search.searching :global(.search-icon) { animation: search-pulse 850ms ease-in-out infinite alternate; }
  @keyframes search-pulse { to { opacity: .5; transform: scale(.85); } }
  @media (prefers-reduced-motion: reduce) {
    .topbar-search.searching :global(.search-icon) { animation: none; }
    .topbar-search :global(.bodo-input), .topbar-search :global(.search-icon) { transition: none; }
  }

  @media (min-width: 768px) {
    .centered-topbar { grid-template-columns: minmax(0, 1fr) minmax(0, min(55%, 560px)) minmax(0, 1fr); }
  }
</style>
