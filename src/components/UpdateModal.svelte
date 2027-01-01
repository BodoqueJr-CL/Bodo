<script lang="ts">
  import { glassSurface } from "../services/glassSurfaces";
  import {
    ArrowRight,
    Download,
    ExternalLink,
    Loader2,
    ShieldAlert,
    Sparkles,
    X,
  } from "@lucide/svelte";
  import appLogo from "../assets/app-logo.png";
  import { currentLocaleTag, t } from "../i18n/i18n.svelte";
  import { openExternalReleaseUrl } from "../services/updater";
  import { formatBytes } from "../utils/format";
  import { player } from "../stores/player.svelte";
  import {
    parseInlineMarkdown,
    parseReleaseNotes,
  } from "./updateNotesParser";

  const info = $derived(player.updateInfo);
  const sections = $derived(parseReleaseNotes(info?.releaseNotes));
  const formattedDate = $derived(
    info?.publishedAt
      ? new Date(info.publishedAt).toLocaleDateString(currentLocaleTag(), {
          day: "numeric",
          month: "short",
          year: "numeric",
        })
      : null,
  );
  const progressStageLabel = $derived.by(() => {
    const p = player.updateProgress;
    if (!p) return "";
    if (p.stage === "verifying") return t("update.stageVerifying");
    if (p.stage === "installing") return t("update.stageInstalling");
    if (p.stage === "ready") return t("update.stageReady");
    return t("update.stageDownloading");
  });
</script>

{#snippet inlineMarkdown(text: string)}
  {#each parseInlineMarkdown(text) as tok, i (i)}
    {#if tok.kind === "bold"}
      <strong class="font-semibold text-white">{tok.value}</strong>
    {:else if tok.kind === "italic"}
      <em class="italic text-zinc-100">{tok.value}</em>
    {:else if tok.kind === "code"}
      <code class="rounded-md bg-white/[0.08] px-1.5 py-[1px] font-mono text-[11.5px] font-medium text-zinc-100 ring-1 ring-white/[0.07]">
        {tok.value}
      </code>
    {:else if tok.kind === "link"}
      <button
        type="button"
        onclick={() => void openExternalReleaseUrl(tok.url)}
        class="text-accent-soft underline decoration-white/30 underline-offset-2 transition hover:text-white"
      >
        {tok.label}
      </button>
    {:else}
      <span>{tok.value}</span>
    {/if}
  {/each}
{/snippet}

<svelte:window
  onkeydown={(e) => {
    if (
      player.isUpdateModalOpen &&
      e.key === "Escape" &&
      !player.isInstallingUpdate
    ) {
      player.closeUpdateModal();
    }
  }}
/>

{#if player.isUpdateModalOpen && info && info.hasUpdate}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div
    class="animate-backdrop-fade fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 p-0 sm:p-5 backdrop-blur-sm"
    onclick={() => {
      if (!player.isInstallingUpdate) player.closeUpdateModal();
    }}
  >
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div
      {@attach glassSurface} class="bodo-modal animate-modal-pop flex max-h-[88dvh] w-full sm:max-w-[540px] flex-col overflow-hidden rounded-t-3xl sm:rounded-2xl border border-white/[0.12] p-5 sm:p-6 shadow-2xl"
      onclick={(e) => e.stopPropagation()}
    >
      <!-- Cabecera -->
      <div class="flex shrink-0 items-start justify-between gap-3">
        <div class="flex min-w-0 items-center gap-3.5">
          <div class="flex h-13 w-13 shrink-0 items-center justify-center rounded-2xl bg-white/[0.06] ring-1 ring-white/[0.1]">
            <img src={appLogo} alt="Bodo" class="h-9 w-9 object-contain" />
          </div>
          <div class="min-w-0">
            <div class="flex items-center gap-1.5">
              <Sparkles class="text-accent-soft h-3.5 w-3.5 shrink-0" />
              <span class="text-accent-soft text-[10.5px] font-bold tracking-[0.12em] uppercase">
                {player.isInstallingUpdate && player.settings.autoInstallUpdates
                  ? t("update.autoUpdating")
                  : t("update.available")}
              </span>
            </div>
            <h2 class="mt-0.5 truncate text-[19px] font-extrabold tracking-tight text-white">
              Bodo v{info.latestVersion}
            </h2>
            <div class="mt-1 flex flex-wrap items-center gap-1.5 text-[11.5px] text-zinc-400">
              <span class="inline-flex items-center gap-1 rounded-full bg-white/[0.07] px-2 py-0.5 font-mono text-[11px] font-medium text-zinc-200">
                <span>v{info.currentVersion}</span>
                <ArrowRight class="h-3 w-3 text-zinc-500" />
                <span class="text-accent-soft font-semibold">
                  v{info.latestVersion}
                </span>
              </span>
              {#if formattedDate}
                <span>· {formattedDate}</span>
              {/if}
              {#if info.assetSize > 0}
                <span>· {formatBytes(info.assetSize, { emptyWhenZero: true })}</span>
              {/if}
            </div>
          </div>
        </div>

        <button
          type="button"
          disabled={player.isInstallingUpdate}
          onclick={player.closeUpdateModal}
          aria-label={t("common.close")}
          class="rounded-full p-1.5 text-zinc-400 transition hover:bg-white/10 hover:text-white disabled:opacity-40"
        >
          <X class="h-4.5 w-4.5" />
        </button>
      </div>

      <!-- Novedades (renderizado Markdown limpio y seguro) -->
      {#if sections.length > 0}
        <div class="mt-4 min-h-0 flex-1 overflow-y-auto rounded-2xl bg-black/28 p-4 ring-1 ring-white/[0.07]">
          <p class="mb-3 text-[10.5px] font-bold tracking-[0.14em] text-zinc-400 uppercase">
            {t("update.whatsNew")}
          </p>

          <div class="flex flex-col gap-4">
            {#each sections as section, secIdx (secIdx)}
              <div class="flex flex-col gap-2">
                {#if section.title}
                  <h3 class="text-[13px] font-bold text-white">
                    {@render inlineMarkdown(section.title)}
                  </h3>
                {/if}

                {#each section.paragraphs as p, pIdx (pIdx)}
                  <p class="text-[12.5px] leading-relaxed text-zinc-300">
                    {@render inlineMarkdown(p)}
                  </p>
                {/each}

                {#if section.bullets.length > 0}
                  <ul class="flex flex-col gap-2.5">
                    {#each section.bullets as item, bIdx (bIdx)}
                      <li class="flex flex-col gap-1.5">
                        <div class="flex items-start gap-2.5 text-[12.5px] leading-relaxed text-zinc-200">
                          <span class="bg-accent/85 mt-[8px] h-1.5 w-1.5 shrink-0 rounded-full"></span>
                          <div class="min-w-0 flex-1">
                            {@render inlineMarkdown(item.text)}
                          </div>
                        </div>

                        {#if item.children.length > 0}
                          <ul class="ml-4 flex flex-col gap-1.5 border-l border-white/[0.08] pl-3.5">
                            {#each item.children as child, cIdx (cIdx)}
                              <li class="flex items-start gap-2 text-[12px] leading-relaxed text-zinc-300/95">
                                <span class="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-zinc-500"></span>
                                <div class="min-w-0 flex-1">
                                  {@render inlineMarkdown(child)}
                                </div>
                              </li>
                            {/each}
                          </ul>
                        {/if}
                      </li>
                    {/each}
                  </ul>
                {/if}
              </div>
            {/each}
          </div>
        </div>
      {/if}

      <!-- Progreso de descarga -->
      {#if player.isInstallingUpdate && player.updateProgress}
        {const progress = $derived(player.updateProgress)}
        <div class="mt-4 shrink-0 rounded-xl bg-white/[0.04] p-3.5 ring-1 ring-white/[0.08]">
          <div class="flex items-center justify-between gap-2 text-[12px]">
            <span class="inline-flex items-center gap-2 font-medium text-white">
              <Loader2 class="text-accent h-3.5 w-3.5 animate-spin" />
              {progressStageLabel}
            </span>
            <span class="text-accent-soft font-mono font-bold tabular-nums">
              {progress.percent}%
            </span>
          </div>
          <div class="mt-2 h-2 w-full overflow-hidden rounded-full bg-white/[0.1]">
            <div
              class="bg-accent h-full rounded-full transition-all duration-150"
              style="width: {Math.max(3, progress.percent)}%;"
            ></div>
          </div>
          {#if progress.totalBytes > 0}
            <p class="mt-1.5 text-right text-[11px] tabular-nums text-zinc-400">
              {formatBytes(progress.downloadedBytes, { emptyWhenZero: true })} / {formatBytes(progress.totalBytes, { emptyWhenZero: true })}
            </p>
          {/if}
        </div>
      {/if}

      <!-- Aviso de permiso de instalación Android -->
      {#if player.updateNeedsAndroidPermission}
        <div class="mt-4 flex shrink-0 items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-[12px] text-amber-100">
          <ShieldAlert class="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
          <span>{t("update.androidPermission")}</span>
        </div>
      {/if}

      <!-- Error -->
      {#if player.updateError}
        <div class="mt-4 shrink-0 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-[12px] text-red-200">
          {player.updateError}
        </div>
      {/if}

      <!-- Acciones -->
      <div class="mt-4 shrink-0 flex flex-col gap-2">
        {#if player.updateNeedsAndroidPermission}
          <button
            type="button"
            onclick={player.retryAndroidApkInstall}
            class="bg-accent accent-shadow inline-flex w-full items-center justify-center gap-2 rounded-full px-5 py-3 text-[13.5px] font-bold text-white transition hover:brightness-110 active:scale-[0.98]"
          >
            <Download class="h-4 w-4" />
            {t("update.installApk")}
          </button>
        {:else}
          <button
            type="button"
            disabled={player.isInstallingUpdate || !info.assetUrl}
            onclick={() => void player.installAvailableUpdate()}
            class="bg-accent accent-shadow inline-flex w-full items-center justify-center gap-2 rounded-full px-5 py-3 text-[13.5px] font-bold text-white transition hover:brightness-110 active:scale-[0.98] disabled:opacity-55"
          >
            {#if player.isInstallingUpdate}
              <Loader2 class="h-4 w-4 animate-spin" />
            {:else}
              <Download class="h-4 w-4" />
            {/if}
            {player.isInstallingUpdate
              ? t("update.updating")
              : t("update.updateNow")}
          </button>
        {/if}

        <div class="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <div class="flex items-center gap-2">
            <button
              type="button"
              disabled={player.isInstallingUpdate}
              onclick={player.closeUpdateModal}
              class="rounded-full bg-white/[0.08] px-4 py-1.5 text-[12px] font-semibold text-zinc-100 transition hover:bg-white/[0.15] disabled:opacity-40"
            >
              {t("common.later")}
            </button>
            <button
              type="button"
              disabled={player.isInstallingUpdate}
              onclick={() => player.skipUpdateVersion(info.latestVersion)}
              class="rounded-full bg-white/[0.04] px-3.5 py-1.5 text-[12px] font-medium text-zinc-400 transition hover:bg-white/[0.1] hover:text-zinc-200 disabled:opacity-40"
            >
              {t("update.skipVersion")}
            </button>
          </div>

          <button
            type="button"
            onclick={() => void openExternalReleaseUrl(info.releaseUrl)}
            class="inline-flex items-center gap-1.5 px-2 py-1 text-[11.5px] font-medium text-zinc-400 transition hover:text-white"
          >
            <ExternalLink class="h-3.5 w-3.5" />
            {t("update.viewRelease")}
          </button>
        </div>
      </div>
    </div>
  </div>
{/if}
