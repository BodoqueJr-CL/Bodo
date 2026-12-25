<script lang="ts">
  import { Gamepad2 } from "@lucide/svelte";
  import { t } from "../i18n/i18n.svelte";
  import {
    getIntegrationsStatus,
    updateDiscordRpcConfig,
  } from "../services/integrations";
  import { player } from "../stores/player.svelte";
  import type { IntegrationsStatus } from "../types/music";

  let status = $state<IntegrationsStatus | null>(null);
  let savingDiscord = $state(false);

  $effect(() => {
    void getIntegrationsStatus().then((s) => (status = s)).catch(() => {});
    const id = window.setInterval(() => {
      void getIntegrationsStatus().then((s) => (status = s)).catch(() => {});
    }, 4000);
    return () => window.clearInterval(id);
  });

  async function handleToggleDiscord(enabled: boolean) {
    savingDiscord = true;
    try {
      status = await updateDiscordRpcConfig(enabled);
      player.showToast(
        enabled ? t("integrations.discordSaved") : t("integrations.discordDisabled"),
        "success",
      );
    } catch (e) {
      player.showToast(String(e), "error");
    } finally {
      savingDiscord = false;
    }
  }

  let badge = $derived.by(() => {
    switch (status?.discordState) {
      case "connected":
        return {
          text: t("integrations.statusConnected"),
          cls: "bg-emerald-500/15 text-emerald-300",
        };
      case "waiting_discord":
        return {
          text: t("integrations.statusWaitingDiscord"),
          cls: "bg-amber-500/15 text-amber-200",
        };
      default:
        return {
          text: t("integrations.statusOff"),
          cls: "bg-white/[0.08] text-zinc-400",
        };
    }
  });
</script>

<div class="flex flex-col gap-5">
  <section class="bodo-surface-card rounded-2xl p-5 ring-1 ring-white/[0.07]">
    <div class="flex items-start justify-between gap-4">
      <div class="min-w-0">
        <div class="flex flex-wrap items-center gap-2">
          <Gamepad2 class="h-4.5 w-4.5 text-[#5865F2]" />
          <h3 class="text-[15px] font-bold text-white">
            {t("integrations.discordTitle")}
          </h3>
          <span class="rounded-full px-2.5 py-0.5 text-[11px] font-semibold {badge.cls}">
            {badge.text}
          </span>
        </div>
        <p class="mt-1.5 text-[12.5px] leading-relaxed text-zinc-400">
          {t("integrations.discordSubtitle")}
        </p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={Boolean(status?.discordEnabled)}
        aria-label={t("integrations.discordTitle")}
        disabled={savingDiscord}
        onclick={() => void handleToggleDiscord(!status?.discordEnabled)}
        class="relative h-6 w-11 shrink-0 rounded-full transition-colors duration-200 disabled:opacity-50 {status?.discordEnabled
          ? 'bg-accent'
          : 'bg-white/[0.14]'}"
      >
        <span
          class="absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform duration-200 {status?.discordEnabled
            ? 'translate-x-5'
            : 'translate-x-0'}"
        ></span>
      </button>
    </div>
  </section>
</div>
