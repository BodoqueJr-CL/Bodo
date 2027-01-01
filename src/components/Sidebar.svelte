<script lang="ts">
  import { glassTabs } from "../services/glassMotion";
  import { BarChart3, Heart, Home, Library, ListMusic, Plus } from "@lucide/svelte";
  import appLogo from "../assets/app-logo.png";
  import type { TranslationKey } from "../i18n";
  import { formatTrackCount, t } from "../i18n/i18n.svelte";
  import {
    resolveMediaSrc,
    resolveThumbnailSrc,
  } from "../services/soundcloud";
  import { dragState } from "../stores/dragState.svelte";
  import { player } from "../stores/player.svelte";
  import type { ActiveView } from "../types/music";

  const NAV_ITEMS: { id: ActiveView; labelKey: TranslationKey; icon: typeof Home }[] = [
    { id: "home", labelKey: "nav.home", icon: Home },
    { id: "library", labelKey: "nav.library", icon: Library },
    { id: "liked", labelKey: "nav.liked", icon: Heart },
    { id: "stats", labelKey: "nav.stats", icon: BarChart3 },
  ];
</script>

<!-- Sidebar desktop -->
<aside
  data-liquid-panel="sidebar"
  class="bodo-sidebar app-chrome hidden md:flex w-[228px] shrink-0 flex-col overflow-hidden"
>
  <!-- Marca compacta alineada con TopBar (56px) -->
  <button
    type="button"
    onclick={() => player.setActiveView("home")}
    class="flex h-14 shrink-0 items-center gap-2.5 px-4 text-left transition-opacity hover:opacity-90 active:opacity-80"
    title={t("nav.home")}
  >
    <img
      src={appLogo}
      alt="Bodo"
      class="h-[30px] w-[30px] shrink-0 object-contain"
    />
    <span class="truncate text-[15px] font-bold tracking-tight text-white">
      Bodo
    </span>
  </button>

  <!-- Navegación principal -->
  <nav {@attach glassTabs} class="flex flex-col gap-0.5 px-2.5 pt-1" aria-label="Principal">
    {#each NAV_ITEMS as item (item.id)}
      {const Icon = $derived(item.icon)}
      {const isActive = $derived(player.activeView === item.id)}
      {const isLikedDropTarget = $derived(item.id === "liked" && dragState.hoverLiked)}
      <button
        type="button"
        data-drop-liked={item.id === "liked" ? "true" : undefined}
        onclick={() => player.setActiveView(item.id)}
        data-glass-tab
        aria-current={isActive ? "page" : undefined}
        class="group relative flex items-center gap-3 rounded-lg px-3.5 py-2.5 text-[13.5px] font-medium transition-all duration-200 active:scale-[0.985] {isLikedDropTarget
          ? 'accent-soft-bg text-white ring-2 ring-[var(--sc-accent)]'
          : isActive
            ? 'nav-active-pill text-white'
            : 'text-zinc-400 hover:bg-white/[0.045] hover:text-zinc-100'}"
      >
        <Icon
          class="h-[18px] w-[18px] shrink-0 transition-transform duration-200 {isActive
            ? 'text-white'
            : 'text-zinc-400 group-hover:scale-105 group-hover:text-zinc-100'}"
          fill={item.id === "home" && isActive ? "currentColor" : "none"}
        />
        <span class="truncate">{t(item.labelKey)}</span>
        {#if item.id === "liked" && player.likedTracks.length > 0}
          <span class="glass-badge ml-auto text-[11px] tabular-nums text-zinc-500">
            {player.likedTracks.length}
          </span>
        {/if}
      </button>
    {/each}
  </nav>

  <div class="mx-4 my-3.5 h-px bg-white/[0.06]"></div>

  <!-- Cabecera Playlists con botón único + -->
  <div class="mb-2 flex items-center justify-between px-4">
    <span class="text-[11.5px] font-semibold tracking-wider text-zinc-400 uppercase">
      {t("nav.playlistsHeader")}
    </span>
    <button
      type="button"
      onclick={() => player.openCreateModal("menu")}
      title={t("nav.newPlaylistShortcut")}
      aria-label={t("nav.newPlaylist")}
      class="flex h-6 w-6 items-center justify-center rounded-md text-zinc-400 transition hover:bg-white/[0.08] hover:text-white active:scale-95"
    >
      <Plus class="h-4 w-4" />
    </button>
  </div>

  <div class="flex-1 overflow-y-auto px-2.5 pb-4">
    {#if player.playlists.length === 0}
      <div class="mx-1.5 rounded-xl border border-dashed border-white/[0.08] bg-white/[0.015] p-3.5 text-center">
        <p class="text-[12px] font-medium text-zinc-300">
          {t("nav.emptyPlaylistsTitle")}
        </p>
        <p class="mt-1 text-[11px] leading-relaxed text-zinc-500">
          {t("nav.emptyPlaylistsBody")}
        </p>
      </div>
    {:else}
      <ul class="playlist-rail flex flex-col gap-0.5">
        {#each player.playlists as pl (pl.id)}
          {const isSelected = $derived(
            player.activeView === "playlist" &&
            player.selectedPlaylistId === pl.id,
          )}
          {const art = $derived(resolveThumbnailSrc(pl.artworkUrl))}
          {const fullArt = $derived(resolveMediaSrc(pl.artworkUrl))}
          {const isDropHovered = $derived(dragState.hoverPlaylistId === pl.id)}
          <li>
            <button
              type="button"
              aria-current={isSelected ? "page" : undefined}
              data-drop-playlist-id={pl.id}
              onclick={() => player.openPlaylist(pl.id)}
              class="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-all duration-150 active:scale-[0.985] {isDropHovered
                ? 'accent-soft-bg text-white ring-2 ring-[var(--sc-accent)]'
                : isSelected
                  ? 'bg-white/[0.09] text-white'
                  : 'text-zinc-300 hover:bg-white/[0.05] hover:text-white'}"
            >
              <div class="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-md bg-zinc-800 ring-1 ring-white/[0.06]">
                {#if art}
                  <img
                    src={art}
                    alt={pl.name}
                    width={36}
                    height={36}
                    loading="lazy"
                    decoding="async"
                    onerror={(e) => {
                      const img = e.currentTarget as HTMLImageElement;
                      if (fullArt && img.src !== fullArt) {
                        img.src = fullArt;
                      }
                    }}
                    class="h-full w-full object-cover"
                  />
                {:else}
                  <ListMusic class="h-4 w-4 text-zinc-500" />
                {/if}
              </div>
              <div class="min-w-0 flex-1">
                <p class="truncate text-[12.5px] font-medium leading-tight">
                  {pl.name}
                </p>
                <p class="mt-0.5 truncate text-[11px] text-zinc-500">
                  {formatTrackCount(pl.tracks.length)}
                </p>
              </div>
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
</aside>
