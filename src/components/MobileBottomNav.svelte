<script lang="ts">
  import { glassTabs } from "../services/glassMotion";
  import { Heart, Home, Library, Search, Settings } from "@lucide/svelte";
  import type { TranslationKey } from "../i18n";
  import { t } from "../i18n/i18n.svelte";
  import { player } from "../stores/player.svelte";
  import type { ActiveView } from "../types/music";

  const MOBILE_NAV_ITEMS: { id: ActiveView; labelKey: TranslationKey; icon: typeof Home }[] = [
    { id: "home", labelKey: "nav.home", icon: Home },
    { id: "search", labelKey: "nav.search", icon: Search },
    { id: "library", labelKey: "nav.libraryShort", icon: Library },
    { id: "liked", labelKey: "nav.liked", icon: Heart },
    { id: "settings", labelKey: "nav.settings", icon: Settings },
  ];
</script>

<nav
  {@attach glassTabs}
  class="bodo-mobile-nav app-chrome flex md:hidden shrink-0 items-center justify-around border-t px-1.5 py-1.5 backdrop-blur-xl"
  aria-label={t("nav.mobileAria")}
>
  {#each MOBILE_NAV_ITEMS as item (item.id)}
    {const Icon = $derived(item.icon)}
    {const isActive = $derived(
      player.activeView === item.id ||
      (item.id === "library" && player.activeView === "playlist"),
    )}
    <button
      type="button"
      data-glass-tab
      aria-current={isActive ? "page" : undefined}
      onclick={() => {
        if (item.id === "settings") {
          const defaultTab =
            player.playlists.length === 0 && player.likedTracks.length === 0
              ? "sync"
              : player.settingsTab || "audio";
          player.openSettings(defaultTab);
        } else {
          player.setActiveView(item.id);
        }
      }}
      class="flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-xl py-1 text-[10px] font-semibold transition active:scale-95 {isActive
        ? 'text-white'
        : 'text-zinc-400 hover:text-zinc-200'}"
    >
      <span
        class="flex h-7 w-11 items-center justify-center rounded-full transition-colors {isActive
          ? 'accent-soft-bg text-accent-soft'
          : ''}"
      >
        <Icon
          class="h-[18px] w-[18px]"
          fill={(item.id === "home" || item.id === "liked") && isActive
            ? "currentColor"
            : "none"}
        />
      </span>
      <span class="truncate">{t(item.labelKey)}</span>
    </button>
  {/each}
</nav>
