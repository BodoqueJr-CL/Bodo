<script lang="ts">
  import { glassThumb } from "../../services/glassMotion";
  import { t } from "../../i18n/i18n.svelte";

  interface Props {
    checked: boolean;
    onChange: (next: boolean) => void;
    label?: string;
    description?: string;
    compact?: boolean;
  }

  let {
    checked,
    onChange,
    label,
    description,
    compact = false,
  }: Props = $props();
</script>

<div
  class="settings-toggle-line flex items-center justify-between gap-4 {compact
    ? 'py-1.5'
    : 'py-2.5'}"
>
  {#if label || description}
    <div class="min-w-0">
      {#if label}
        <p
          class="font-medium text-zinc-100 {compact
            ? 'text-[12.5px]'
            : 'text-[13.5px]'}"
        >
          {label}
        </p>
      {/if}
      {#if description}
        <p
          class="mt-0.5 text-zinc-400 {compact
            ? 'text-[11px]'
            : 'text-[12px]'}"
        >
          {description}
        </p>
      {/if}
    </div>
  {/if}
  <button
    type="button"
    role="switch"
    {@attach glassThumb}
    aria-checked={checked}
    data-checked={checked ? "true" : "false"}
    aria-label={label ?? t("settings.toggleOption")}
    onclick={() => onChange(!checked)}
    class="bodo-switch shrink-0"
  >
    <span class="bodo-switch-thumb"></span>
  </button>
</div>
