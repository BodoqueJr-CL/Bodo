<script lang="ts">
  import { glassSurface } from "../services/glassSurfaces";
  import GlassAction from "./GlassAction.svelte";
  import { player } from "../stores/player.svelte";
  import { AudioLines, Mic, MonitorSpeaker, Search, X } from "@lucide/svelte";
  import { onDestroy, onMount } from "svelte";
  import type { TranslationKey } from "../i18n";
  import { t } from "../i18n/i18n.svelte";
  import {
    cancelSongRecognition,
    recognizeSong,
    type RecognitionSource,
    type RecognizedSong,
  } from "../services/homeDiscovery";

  let { onClose, onSearch }: { onClose: () => void; onSearch: (query: string) => void } = $props();
  let dialog: HTMLDialogElement;
  let source = $state<RecognitionSource>("system");
  let listening = $state(false);
  let cancelled = false;
  let result = $state<RecognizedSong | null>(null);
  let message = $state<TranslationKey | null>(null);

  const sources = [
    { id: "system", label: "home.pcAudio", icon: MonitorSpeaker },
    { id: "microphone", label: "home.microphone", icon: Mic },
  ] as const;

  const errors: Partial<Record<string, TranslationKey>> = {
    recognitionNetwork: "home.recognitionNetwork",
    noAudio: "home.noAudio",
    micUnavailable: "home.micUnavailable",
    systemUnavailable: "home.systemUnavailable",
    busy: "home.recognitionBusy",
  };

  onMount(() => dialog.showModal());
  onDestroy(() => {
    cancelled = true;
    if (listening) void cancelSongRecognition().catch(() => {});
  });

  async function listen() {
    result = null;
    message = null;
    listening = true;
    try {
      result = await recognizeSong(source);
      if (!cancelled && !result) message = "home.noMatch";
    } catch (error) {
      if (cancelled) return;
      const code = String(error);
      message = errors[code] ?? "home.recognitionError";
    } finally {
      listening = false;
    }
  }

</script>

<dialog
  bind:this={dialog}
  aria-labelledby="recognition-title"
  {@attach glassSurface} class="bodo-modal recognition-dialog text-white"
  onclose={onClose}
>
  <header class="flex items-start justify-between gap-4">
    <div class={["recognition-icon", { listening }]}><AudioLines size={28} aria-hidden="true" /></div>
    <form method="dialog">
      <button type="submit" class="close-button" aria-label={t("common.close")}><X size={20} /></button>
    </form>
  </header>
  <h2 id="recognition-title" class="mt-4 text-2xl font-bold tracking-tight">{t("home.recognize")}</h2>
  <p class="mt-2 text-sm text-zinc-400">{t("home.shazamDescription")}</p>

  <fieldset disabled={listening} class="mt-5 grid grid-cols-2 gap-2.5">
    <legend class="mb-2 text-sm font-medium">{t("home.audioSource")}</legend>
    {#each sources as input (input.id)}
      <label class={["source-option", { selected: source === input.id }]}>
        <input type="radio" name="recognition-source" value={input.id} bind:group={source} class="sr-only" />
        <input.icon size={19} aria-hidden="true" />
        {t(input.label)}
      </label>
    {/each}
  </fieldset>

  <div aria-live="polite">
    {#if listening}
      <p class={player.settings.appTheme === "liquid-glass" ? "sr-only" : "mt-4 text-sm text-zinc-300"} role="status">{t("home.listening")}</p>
    {:else if result}
      <div class="recognition-result mt-4 p-3.5">
        <p class="text-xs text-accent-soft">{t("home.recognized")}</p>
        <p class="mt-1 font-bold break-words">{result.title}</p>
        {#if result.artist}<p class="text-sm break-words text-zinc-400">{result.artist}</p>{/if}
      </div>
    {:else if message}
      <p class="mt-4 text-sm text-zinc-300">{t(message)}</p>
    {/if}
  </div>

  <footer class="mt-5 flex flex-wrap justify-end gap-2">
    {#if listening}
      <form method="dialog">
        <button type="submit" class="close-button px-4 text-sm font-semibold">{t("common.cancel")}</button>
      </form>
    {/if}
    {#if result}
      <button type="button" class="action bg-accent" onclick={() => {
        if (result) onSearch([result.artist, result.title].filter(Boolean).join(" "));
      }}>
        <GlassAction busy={false} done label={t("home.searchOnYouTube")}><Search size={16} /></GlassAction>
      </button>
      <button type="button" class="close-button px-3 text-sm" onclick={listen}>{t("main.retry")}</button>
    {:else if !listening || player.settings.appTheme === "liquid-glass"}
      <button type="button" class="action bg-accent" onclick={listen} disabled={listening} aria-busy={listening}>
        <GlassAction busy={listening} label={t(listening ? "home.listening" : message ? "main.retry" : "home.startListening")}>
          <AudioLines size={17} />
        </GlassAction>
      </button>
    {/if}
  </footer>
</dialog>

<style>
  .recognition-dialog {
    margin: auto;
    width: min(430px, calc(100vw - 28px));
    max-height: calc(100dvh - 28px);
    padding: 22px;
    border: 1px solid var(--divider-color);
    border-radius: max(14px, var(--card-radius));
    box-shadow: 0 24px 80px #0008;
  }

  .recognition-dialog::backdrop { background: #0009; backdrop-filter: blur(6px); }

  .recognition-icon, .close-button, .action {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-radius: 999px;
  }

  .recognition-icon {
    width: 56px;
    height: 56px;
    color: var(--sc-accent-soft);
    background: rgba(var(--sc-accent-rgb), 0.16);
  }

  .close-button { min-width: 36px; min-height: 36px; background: var(--surface-hover); }
  .close-button:hover { background: #fff2; }
  .action { gap: 8px; min-height: 38px; padding: 0 14px; font-size: 0.85rem; font-weight: 700; }

  .source-option, .recognition-result {
    background: var(--bodo-input);
    border: 1px solid var(--divider-color);
    border-radius: var(--card-radius);
  }

  .source-option {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 44px;
    padding: 0 10px;
    font-size: 0.85rem;
    cursor: pointer;
  }

  .source-option.selected, .source-option:focus-within { border-color: var(--sc-accent); }
  .source-option.selected { color: var(--sc-accent-soft); }
  fieldset:disabled .source-option { cursor: default; opacity: 0.66; }

  @media (prefers-reduced-motion: no-preference) {
    .recognition-icon.listening { animation: pulse 1.2s ease-in-out infinite alternate; }
    @keyframes pulse { to { box-shadow: 0 0 0 7px rgba(var(--sc-accent-rgb), 0.14); } }
  }
</style>
