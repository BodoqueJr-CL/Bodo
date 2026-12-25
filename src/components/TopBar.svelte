<script lang="ts">
  import { Link2, Loader2, Plus, Search, Settings, X } from "@lucide/svelte";
  import appLogo from "../assets/app-logo.png";
  import { t } from "../i18n/i18n.svelte";
  import { isImportableUrl } from "../services/soundcloud";
  import { player } from "../stores/player.svelte";

  let inputEl = $state<HTMLInputElement | null>(null);
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let looksLikeUrl = $derived(isImportableUrl(player.searchQuery));

  $effect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        inputEl?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      if (debounceTimer) clearTimeout(debounceTimer);
    };
  });

  function handleInput(value: string) {
    player.setSearchQuery(value);
    if (debounceTimer) clearTimeout(debounceTimer);
    if (!value.trim() || isImportableUrl(value)) return;
    debounceTimer = setTimeout(() => {
      void player.runSearch(value);
    }, 380);
  }

  function handleSubmit(event: SubmitEvent) {
    event.preventDefault();
    if (debounceTimer) clearTimeout(debounceTimer);
    if (!player.searchQuery.trim()) return;
    void player.runSearch(player.searchQuery);
  }
</script>

<header
  data-liquid-panel="topbar"
  class="bodo-topbar app-chrome flex h-14 shrink-0 items-center justify-between gap-2.5 md:gap-4 px-3 md:px-4 backdrop-blur-md"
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
    class="relative flex min-w-0 flex-1 md:flex-none md:w-full md:max-w-[480px] items-center transition-all md:focus-within:max-w-[560px]"
  >
    <Search class="pointer-events-none absolute left-3.5 md:left-4 h-4 w-4 text-zinc-400" />
    <input
      bind:this={inputEl}
      data-global-search="true"
      type="text"
      value={player.searchQuery}
      oninput={(e) => handleInput((e.currentTarget as HTMLInputElement).value)}
      placeholder={t("topbar.searchPlaceholder")}
      class="bodo-input h-9 w-full rounded-full pr-10 sm:pr-24 pl-10 md:pl-11 text-[13px] text-zinc-100 placeholder-zinc-500 ring-1 ring-white/[0.06] outline-none transition-all duration-200 focus:ring-[var(--sc-accent)]/60"
    />

    {#if looksLikeUrl}
      <button
        type="submit"
        disabled={player.isImporting}
        class="bg-accent absolute right-1 md:right-1.5 inline-flex items-center gap-1 rounded-full px-2.5 md:px-3 py-1 text-[11px] font-semibold text-white transition active:scale-95 disabled:opacity-60"
      >
        {#if player.isImporting}
          <Loader2 class="h-3 w-3 animate-spin" />
        {:else}
          <Link2 class="h-3 w-3" />
        {/if}
        {t("topbar.import")}
      </button>
    {:else if player.searchQuery}
      <button
        type="button"
        onclick={() => {
          player.setSearchQuery("");
          void player.runSearch("");
        }}
        aria-label={t("topbar.clearSearch")}
        class="absolute right-2.5 md:right-3 rounded-full p-1 text-zinc-400 transition hover:bg-white/10 hover:text-white"
      >
        <X class="h-3.5 w-3.5" />
      </button>
    {:else}
      <kbd class="pointer-events-none absolute right-3 hidden md:inline-flex items-center rounded-md bg-white/[0.05] px-1.5 py-0.5 text-[10.5px] font-semibold text-zinc-500 ring-1 ring-white/[0.07]">
        Ctrl K
      </kbd>
    {/if}
  </form>

  <div class="flex shrink-0 items-center gap-1.5 md:gap-2">
    {#if player.isImporting && !player.isCreateModalOpen && player.importProgress}
      <span class="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-2.5 md:px-3 py-1 text-[11px] md:text-[11.5px] font-medium text-zinc-200">
        <Loader2 class="text-accent h-3 w-3 animate-spin" />
        {player.importProgress.total > 0
          ? `${player.importProgress.current}/${player.importProgress.total}`
          : "..."}
      </span>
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
