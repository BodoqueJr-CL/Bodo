<script lang="ts">
  import { Link2, Play, SlidersHorizontal } from "@lucide/svelte";
  import appLogo from "../assets/app-logo.png";
  import type { TranslationKey } from "../i18n";
  import { t } from "../i18n/i18n.svelte";
  import { player } from "../stores/player.svelte";

  const SLIDES: {
    titleKey: TranslationKey;
    subtitleKey: TranslationKey;
    ctaKey: TranslationKey;
    icon: "play" | "link" | "sliders";
    gradient: string;
  }[] = [
    {
      titleKey: "hero.s1.title",
      subtitleKey: "hero.s1.subtitle",
      ctaKey: "hero.s1.cta",
      icon: "play",
      gradient:
        "linear-gradient(120deg, var(--bodo-surface) 0%, rgba(var(--sc-accent-rgb), 0.36) 52%, rgba(var(--sc-accent-rgb), 0.88) 100%)",
    },
    {
      titleKey: "hero.s2.title",
      subtitleKey: "hero.s2.subtitle",
      ctaKey: "hero.s2.cta",
      icon: "link",
      gradient:
        "linear-gradient(120deg, var(--bodo-bg) 0%, rgba(var(--sc-accent-rgb), 0.48) 55%, rgba(var(--sc-accent-rgb), 0.82) 100%)",
    },
    {
      titleKey: "hero.s3.title",
      subtitleKey: "hero.s3.subtitle",
      ctaKey: "hero.s3.cta",
      icon: "sliders",
      gradient:
        "linear-gradient(120deg, var(--bodo-surface) 0%, rgba(var(--sc-accent-rgb), 0.28) 45%, rgba(var(--sc-accent-rgb), 0.78) 100%)",
    },
    {
      titleKey: "hero.s4.title",
      subtitleKey: "hero.s4.subtitle",
      ctaKey: "hero.s4.cta",
      icon: "sliders",
      gradient:
        "linear-gradient(120deg, var(--bodo-bg) 0%, rgba(var(--sc-accent-rgb), 0.42) 50%, rgba(var(--sc-accent-rgb), 0.92) 100%)",
    },
  ];

  let activeSlide = $state(0);
  let slide = $derived(SLIDES[activeSlide]);

  $effect(() => {
    if (!player.settings.showHeroBanner) return;
    const timer = setInterval(() => {
      activeSlide = (activeSlide + 1) % SLIDES.length;
    }, 7000);
    return () => clearInterval(timer);
  });

  function handlePrimaryCta() {
    if (activeSlide === 1) {
      player.openCreateModal("import");
    } else if (activeSlide === 2) {
      player.openSettings("audio");
    } else if (activeSlide === 3) {
      player.openSettings("appearance");
    } else {
      document.getElementById("home-recommendations")?.scrollIntoView({ behavior: "smooth" });
    }
  }
</script>

{#if player.settings.showHeroBanner}
  <section
    class="bodo-hero app-chrome relative flex min-h-[148px] sm:h-[184px] w-full items-center overflow-hidden px-4 py-4 pb-8 sm:px-7 sm:py-0 ring-1 ring-white/[0.08]"
    style="background: {slide.gradient}"
  >
    <div
      class="pointer-events-none absolute -top-16 right-10 h-64 w-64 rounded-full opacity-40 blur-3xl"
      style="background: var(--sc-accent)"
    ></div>

    <svg
      viewBox="0 0 1200 180"
      preserveAspectRatio="none"
      class="pointer-events-none absolute right-0 bottom-0 left-0 h-[108px] w-full"
      aria-hidden="true"
    >
      <path
        d="M0,180 L0,132 L45,132 L45,112 L75,112 L75,126 L120,126 L120,104 L165,104 L165,136 L220,136 L220,96 L255,96 L255,118 L310,118 L310,88 L350,88 L350,128 L410,128 L410,100 L445,100 L445,78 L475,78 L475,116 L540,116 L540,132 L610,132 L610,94 L650,94 L650,72 L690,72 L690,112 L745,112 L745,128 L800,128 L800,82 L840,82 L840,108 L890,108 L890,56 L925,56 L925,110 L975,110 L975,92 L1010,92 L1010,66 L1048,66 L1048,120 L1100,120 L1100,86 L1145,86 L1145,124 L1200,124 L1200,180 Z"
        fill="rgba(22, 12, 26, 0.45)"
      />
      <path
        d="M0,180 L0,145 L30,145 L30,126 L62,126 L62,148 L95,148 L95,118 L138,118 L138,150 L180,150 L180,134 L215,134 L215,152 L275,152 L275,112 L318,112 L318,144 L368,144 L368,104 L412,104 L412,142 L460,142 L460,124 L505,124 L505,152 L575,152 L575,136 L615,136 L615,108 L645,108 L645,90 L678,90 L678,136 L735,136 L735,116 L770,116 L770,148 L820,148 L820,98 L855,98 L855,140 L908,140 L908,76 L948,76 L948,134 L992,134 L992,110 L1022,110 L1022,144 L1068,144 L1068,84 L1112,84 L1112,132 L1158,132 L1158,112 L1200,112 L1200,180 Z"
        fill="rgba(14, 10, 18, 0.85)"
      />
      <g fill="rgba(255, 190, 92, 0.55)">
        <rect x="652" y="102" width="3" height="3" />
        <rect x="662" y="102" width="3" height="3" />
        <rect x="652" y="114" width="3" height="3" />
        <rect x="916" y="88" width="3" height="3" />
        <rect x="928" y="96" width="3" height="3" />
        <rect x="1078" y="94" width="3" height="3" />
        <rect x="830" y="112" width="3" height="3" />
        <rect x="380" y="116" width="3" height="3" />
        <rect x="288" y="124" width="3" height="3" />
      </g>
    </svg>

    <div class="relative z-10 flex w-full items-center gap-6">
      <div class="hidden sm:flex shrink-0 items-center justify-center">
        <img
          src={appLogo}
          alt="Bodo"
          class="h-[88px] w-[88px] object-contain drop-shadow-[0_10px_28px_rgba(0,0,0,0.45)]"
        />
      </div>

      {#key activeSlide}
        <div class="animate-view-enter flex min-w-0 flex-1 flex-col items-start">
          <h1 class="text-[20px] sm:text-[28px] font-extrabold leading-tight tracking-tight text-white drop-shadow-sm">
            {t(slide.titleKey)}
          </h1>
          <p class="mt-1 sm:mt-1.5 max-w-md text-[12.5px] sm:text-[13.5px] leading-snug font-medium text-white/85">
            {t(slide.subtitleKey)}
          </p>

          <div class="mt-3 sm:mt-4">
            <button
              type="button"
              onclick={handlePrimaryCta}
              class="bg-accent accent-shadow inline-flex items-center gap-2 rounded-full px-4 py-1.5 sm:px-5 sm:py-2 text-[12.5px] sm:text-[13px] font-bold text-white transition-all hover:scale-[1.03] active:scale-[0.97]"
            >
              {#if slide.icon === "play"}
                <Play class="h-3.5 w-3.5 fill-current" />
              {:else if slide.icon === "link"}
                <Link2 class="h-3.5 w-3.5" />
              {:else}
                <SlidersHorizontal class="h-3.5 w-3.5" />
              {/if}
              {t(slide.ctaKey)}
            </button>
          </div>
        </div>
      {/key}
    </div>

    <div class="absolute right-4 bottom-3 z-10 sm:static sm:mt-auto sm:mb-3.5 flex items-center gap-1.5 sm:self-end">
      {#each SLIDES as _, idx (idx)}
        <button
          type="button"
          onclick={() => (activeSlide = idx)}
          aria-label={t("hero.slideAria", { index: idx + 1 })}
          class="h-2 rounded-full transition-all duration-300 {idx === activeSlide
            ? 'w-5 bg-white'
            : 'w-2 border border-white/70 bg-transparent hover:bg-white/40'}"
        ></button>
      {/each}
    </div>
  </section>
{/if}
