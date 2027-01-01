<script lang="ts">
  import { glassSurface } from "../services/glassSurfaces";
  import { glassThumb } from "../services/glassMotion";
  import {
    Bot,
    Check,
    Copy,
    KeyRound,
    Loader2,
    Power,
    RefreshCw,
    Terminal,
    Wrench,
  } from "@lucide/svelte";
  import { t } from "../i18n/i18n.svelte";
  import { player } from "../stores/player.svelte";

  const MCP_TOOLS = [
    "bodo_get_state",
    "bodo_play_pause",
    "bodo_next",
    "bodo_previous",
    "bodo_seek",
    "bodo_set_volume",
    "bodo_set_modes",
    "bodo_search",
    "bodo_play_query",
    "bodo_list_playlists",
    "bodo_play_playlist",
    "bodo_get_queue",
    "bodo_add_to_queue",
    "bodo_toggle_like",
    "bodo_get_lyrics",
    "bodo_import_url",
    "bodo_set_theme",
  ];

  let portDraft = $state(String(player.mcpConfig.port));
  let copiedId = $state<string | null>(null);
  let copyResetTimer: ReturnType<typeof setTimeout> | null = null;

  $effect(() => () => {
    if (copyResetTimer) clearTimeout(copyResetTimer);
  });

  $effect(() => {
    portDraft = String(player.mcpConfig.port);
  });

  $effect(() => {
    void player.refreshMcpStatus();
  });

  const activePort = $derived(
    player.mcpServerInfo?.running
      ? player.mcpServerInfo.port
      : player.mcpConfig.port,
  );
  const endpointUrl = $derived(`http://127.0.0.1:${activePort}/mcp`);
  const hasAuth = $derived(
    player.mcpConfig.requireAuth && Boolean(player.mcpConfig.token),
  );
  const isRunning = $derived(Boolean(player.mcpServerInfo?.running));

  const claudeCmd = $derived(
    hasAuth
      ? `claude mcp add bodo --transport http ${endpointUrl} --header "Authorization: Bearer ${player.mcpConfig.token}"`
      : `claude mcp add bodo --transport http ${endpointUrl}`,
  );
  const codexCmd = $derived(`codex mcp add bodo --url ${endpointUrl}`);
  const jsonSnippet = $derived(
    JSON.stringify(
      {
        mcpServers: {
          bodo: hasAuth
            ? {
                url: endpointUrl,
                headers: {
                  Authorization: `Bearer ${player.mcpConfig.token}`,
                },
              }
            : {
                url: endpointUrl,
              },
        },
      },
      null,
      2,
    ),
  );

  const snippets = $derived([
    { id: "claude", label: "Claude Code", code: claudeCmd },
    { id: "codex", label: "Codex CLI", code: codexCmd },
    {
      id: "json",
      label: "JSON (Cursor / Antigravity / mcp.json)",
      code: jsonSnippet,
    },
  ]);

  async function copyText(id: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      copiedId = id;
      if (copyResetTimer) clearTimeout(copyResetTimer);
      copyResetTimer = setTimeout(() => {
        if (copiedId === id) copiedId = null;
        copyResetTimer = null;
      }, 1600);
    } catch {
      // ignore clipboard errors
    }
  }

  function handleApplyAndRestart() {
    const parsed = Number(portDraft);
    const cleanPort =
      Number.isFinite(parsed) && parsed >= 1024 && parsed <= 65535
        ? Math.floor(parsed)
        : 47825;
    portDraft = String(cleanPort);
    player.updateMcpConfig({ port: cleanPort });
    void player.startMcp({ port: cleanPort });
  }
</script>

{#snippet miniToggle(
  checked: boolean,
  onChange: (next: boolean) => void,
  label: string,
  description?: string,
)}
  <div class="flex items-center justify-between gap-4 py-2.5">
    <div class="min-w-0">
      <p class="text-[13px] font-medium text-zinc-100">{label}</p>
      {#if description}
        <p class="mt-0.5 text-[11.5px] text-zinc-400">{description}</p>
      {/if}
    </div>
    <button
      type="button"
      role="switch"
      {@attach glassThumb}
      aria-checked={checked}
      data-checked={checked ? "true" : "false"}
      aria-label={label}
      onclick={() => onChange(!checked)}
      class="bodo-switch"
    >
      <span class="bodo-switch-thumb"></span>
    </button>
  </div>
{/snippet}

<div class="flex flex-col gap-4">
  <!-- Estado y encendido -->
  <section {@attach glassSurface} class="bodo-surface-card rounded-2xl p-4 sm:p-5 ring-1 ring-white/[0.06]">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div class="flex min-w-0 items-center gap-3">
        <div class="accent-soft-bg text-accent-soft flex h-11 w-11 shrink-0 items-center justify-center rounded-xl">
          <Bot class="h-5 w-5" />
        </div>
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-2">
            <h3 class="text-[15px] font-bold text-white">
              {t("mcp.title")}
            </h3>
            <span
              class="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold ring-1 {isRunning
                ? 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/30'
                : 'bg-white/[0.06] text-zinc-400 ring-white/[0.08]'}"
            >
              <span
                class="h-1.5 w-1.5 rounded-full {isRunning
                  ? 'animate-pulse bg-emerald-400'
                  : 'bg-zinc-500'}"
              ></span>
              {isRunning
                ? t("mcp.statusActive", { port: activePort })
                : t("mcp.statusInactive")}
            </span>
          </div>
          <p class="mt-0.5 text-[12px] text-zinc-400">
            {t("mcp.subtitle")}
          </p>
        </div>
      </div>

      <button
        type="button"
        disabled={player.isMcpBusy}
        onclick={() =>
          isRunning ? void player.stopMcp() : void player.startMcp()}
        class="inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-[12.5px] font-bold transition active:scale-95 disabled:opacity-50 {isRunning
          ? 'bg-red-500/15 text-red-200 ring-1 ring-red-500/30 hover:bg-red-500/25'
          : 'bg-accent accent-shadow text-white'}"
      >
        {#if player.isMcpBusy}
          <Loader2 class="h-3.5 w-3.5 animate-spin" />
        {:else}
          <Power class="h-3.5 w-3.5" />
        {/if}
        {isRunning ? t("mcp.stop") : t("mcp.start")}
      </button>
    </div>

    <div class="mt-3.5 flex flex-wrap items-center gap-2 text-[11.5px] text-zinc-300">
      <span class="rounded-full bg-white/[0.05] px-2.5 py-1 font-mono ring-1 ring-white/[0.07]">
        {endpointUrl}
      </span>
      {#if player.mcpServerInfo}
        <span class="rounded-full bg-white/[0.05] px-2.5 py-1 ring-1 ring-white/[0.07]">
          {t("mcp.requests", { count: player.mcpServerInfo.requestCount })}
        </span>
      {/if}
      {#if player.mcpServerInfo?.lastClient}
        <span class="rounded-full bg-emerald-500/10 px-2.5 py-1 text-emerald-200 ring-1 ring-emerald-500/25">
          {t("mcp.lastClient", { name: player.mcpServerInfo.lastClient })}
        </span>
      {/if}
    </div>

    {#if player.mcpError}
      <div class="mt-3 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2 text-[12px] text-red-200">
        {player.mcpError}
      </div>
    {/if}
  </section>

  <!-- Configuración -->
  <section {@attach glassSurface} class="bodo-surface-card rounded-2xl p-4 sm:p-5 ring-1 ring-white/[0.06]">
    <h3 class="text-[15px] font-bold text-white">
      {t("mcp.configTitle")}
    </h3>

    <div class="mt-2 divide-y divide-white/[0.06]">
      {@render miniToggle(
        player.mcpConfig.autoStart,
        (v) => player.updateMcpConfig({ autoStart: v }),
        t("mcp.autoStartLabel"),
        t("mcp.autoStartDesc"),
      )}

      <div class="flex flex-wrap items-center justify-between gap-3 py-3">
        <div>
          <p class="text-[13px] font-medium text-zinc-100">
            {t("mcp.portLabel")}
          </p>
          <p class="text-[11.5px] text-zinc-400">Default: 47825</p>
        </div>
        <div class="flex items-center gap-2">
          <input
            type="number"
            min={1024}
            max={65535}
            bind:value={portDraft}
            class="bodo-input h-9 w-28 rounded-xl px-3 font-mono text-[12.5px] text-white ring-1 ring-white/10 outline-none focus:ring-[var(--sc-accent)]/60"
          />
          {#if isRunning}
            <button
              type="button"
              disabled={player.isMcpBusy}
              onclick={handleApplyAndRestart}
              class="inline-flex h-9 items-center gap-1.5 rounded-xl bg-white/[0.08] px-3.5 text-[12px] font-semibold text-white transition hover:bg-white/[0.15] active:scale-95 disabled:opacity-50"
            >
              <RefreshCw class="h-3.5 w-3.5" />
              {t("mcp.restart")}
            </button>
          {/if}
        </div>
      </div>

      <div>
        {@render miniToggle(
          player.mcpConfig.requireAuth,
          (v) => {
            player.updateMcpConfig({ requireAuth: v });
            if (v && !player.mcpConfig.token) {
              void player.regenerateMcpToken();
            } else if (isRunning) {
              void player.startMcp({ requireAuth: v });
            }
          },
          t("mcp.authLabel"),
          t("mcp.authDesc"),
        )}

        {#if player.mcpConfig.requireAuth}
          <div class="mb-2 flex flex-wrap items-center gap-2 rounded-xl bg-black/25 p-2.5 ring-1 ring-white/[0.06]">
            <KeyRound class="h-4 w-4 shrink-0 text-amber-300" />
            <span class="sr-only">{t("mcp.tokenLabel")}</span>
            <code class="min-w-0 flex-1 truncate font-mono text-[12px] text-zinc-200">
              {player.mcpConfig.token || "..."}
            </code>
            <button
              type="button"
              onclick={() => void copyText("token", player.mcpConfig.token)}
              class="inline-flex items-center gap-1 rounded-lg bg-white/[0.08] px-2.5 py-1 text-[11px] font-semibold text-zinc-100 hover:bg-white/[0.15]"
            >
              {#if copiedId === "token"}
                <Check class="h-3 w-3 text-emerald-400" />
              {:else}
                <Copy class="h-3 w-3" />
              {/if}
              {copiedId === "token" ? t("mcp.copied") : t("mcp.copy")}
            </button>
            <button
              type="button"
              onclick={() => void player.regenerateMcpToken()}
              class="inline-flex items-center gap-1 rounded-lg bg-white/[0.08] px-2.5 py-1 text-[11px] font-semibold text-zinc-100 hover:bg-white/[0.15]"
            >
              <RefreshCw class="h-3 w-3" />
              {t("mcp.regenerate")}
            </button>
          </div>
        {/if}
      </div>
    </div>
  </section>

  <!-- Snippets de conexión -->
  <section {@attach glassSurface} class="bodo-surface-card rounded-2xl p-4 sm:p-5 ring-1 ring-white/[0.06]">
    <h3 class="flex items-center gap-2 text-[15px] font-bold text-white">
      <Terminal class="text-accent-soft h-4 w-4" />
      {t("mcp.connectTitle")}
    </h3>
    <p class="mt-0.5 text-[12px] text-zinc-400">
      {t("mcp.connectSubtitle")}
    </p>

    <div class="mt-4 flex flex-col gap-3">
      {#each snippets as item (item.id)}
        <div class="overflow-hidden rounded-xl bg-black/35 ring-1 ring-white/[0.07]">
          <div class="flex items-center justify-between border-b border-white/[0.06] px-3 py-1.5">
            <span class="text-[11px] font-semibold text-zinc-300">
              {item.label}
            </span>
            <button
              type="button"
              onclick={() => void copyText(item.id, item.code)}
              class="inline-flex items-center gap-1 rounded-md bg-white/[0.07] px-2 py-0.5 text-[10.5px] font-semibold text-zinc-200 transition hover:bg-white/[0.14]"
            >
              {#if copiedId === item.id}
                <Check class="h-3 w-3 text-emerald-400" />
              {:else}
                <Copy class="h-3 w-3" />
              {/if}
              {copiedId === item.id ? t("mcp.copied") : t("mcp.copy")}
            </button>
          </div>
          <pre class="overflow-x-auto p-3 font-mono text-[11.5px] leading-relaxed text-zinc-200"><code>{item.code}</code></pre>
        </div>
      {/each}
    </div>
  </section>

  <!-- Lista de herramientas -->
  <section {@attach glassSurface} class="bodo-surface-card rounded-2xl p-4 sm:p-5 ring-1 ring-white/[0.06]">
    <h3 class="flex items-center gap-2 text-[14.5px] font-bold text-white">
      <Wrench class="text-accent-soft h-4 w-4" />
      {t("mcp.toolsTitle", { count: MCP_TOOLS.length })}
    </h3>
    <div class="mt-3 flex flex-wrap gap-1.5">
      {#each MCP_TOOLS as name (name)}
        <code class="rounded-lg bg-white/[0.05] px-2.5 py-1 font-mono text-[11px] text-zinc-200 ring-1 ring-white/[0.07]">
          {name}
        </code>
      {/each}
    </div>
  </section>
</div>
