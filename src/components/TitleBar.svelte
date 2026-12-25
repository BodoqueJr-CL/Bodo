<script lang="ts">
  import { Copy, Minus, Square, X } from "@lucide/svelte";
  import appLogo from "../assets/app-logo.png";
  import { t } from "../i18n/i18n.svelte";
  import {
    windowClose,
    windowIsMaximized,
    windowMinimize,
    windowStartDragging,
    windowToggleMaximize,
  } from "../services/soundcloud";
  import { player } from "../stores/player.svelte";

  let maximized = $state(false);
  let isDesktop = $derived(
    !player.appInfo || (player.appInfo.os || "").toLowerCase() !== "android",
  );
  let isVisible = $derived(isDesktop && player.settings.customTitleBar);

  $effect(() => {
    if (!isVisible) return;
    let alive = true;
    const syncMax = () => {
      void windowIsMaximized()
        .then((m) => {
          if (alive) maximized = m;
        })
        .catch(() => {});
    };
    syncMax();
    window.addEventListener("resize", syncMax);
    return () => {
      alive = false;
      window.removeEventListener("resize", syncMax);
    };
  });

  function handleDragMouseDown(e: MouseEvent) {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button")) return;
    if (e.detail === 2) {
      void windowToggleMaximize()
        .then((m) => (maximized = m))
        .catch(() => {});
      return;
    }
    void windowStartDragging();
  }

  async function handleToggleMax() {
    try {
      maximized = await windowToggleMaximize();
    } catch {
      // ignore outside Tauri
    }
  }
</script>

{#if isVisible}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    onmousedown={handleDragMouseDown}
    class="bodo-titlebar app-chrome relative z-[60] hidden h-8 shrink-0 items-center justify-between select-none md:flex"
  >
    <div class="pointer-events-none flex min-w-0 items-center gap-2 pl-3">
      <img
        src={appLogo}
        alt="Bodo"
        class="h-4 w-4 shrink-0 object-contain"
      />
      <span class="truncate text-[11.5px] font-semibold tracking-tight text-zinc-200/90">
        Bodo
      </span>
    </div>

    <div class="flex h-full shrink-0 items-center">
      <button
        type="button"
        onclick={() => void windowMinimize()}
        aria-label={t("window.minimize")}
        title={t("window.minimize")}
        class="bodo-titlebar-btn flex h-full w-11 items-center justify-center text-zinc-300 transition-colors hover:bg-white/[0.09] hover:text-white active:bg-white/[0.14]"
      >
        <Minus class="h-3.5 w-3.5" strokeWidth={1.75} />
      </button>

      <button
        type="button"
        onclick={() => void handleToggleMax()}
        aria-label={maximized ? t("window.restore") : t("window.maximize")}
        title={maximized ? t("window.restore") : t("window.maximize")}
        class="bodo-titlebar-btn flex h-full w-11 items-center justify-center text-zinc-300 transition-colors hover:bg-white/[0.09] hover:text-white active:bg-white/[0.14]"
      >
        {#if maximized}
          <Copy class="h-3 w-3 rotate-90" strokeWidth={1.75} />
        {:else}
          <Square class="h-3 w-3" strokeWidth={1.75} />
        {/if}
      </button>

      <button
        type="button"
        onclick={() => void windowClose()}
        aria-label={t("common.close")}
        title={t("common.close")}
        class="bodo-titlebar-btn flex h-full w-11 items-center justify-center text-zinc-300 transition-colors hover:bg-[#e11d48] hover:text-white active:bg-[#be123c]"
      >
        <X class="h-3.5 w-3.5" strokeWidth={1.85} />
      </button>
    </div>
  </div>
{/if}
