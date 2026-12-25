import { Link2, Play, SlidersHorizontal } from "lucide-react";
import { useEffect, useState } from "react";
import { useI18n } from "../i18n/useI18n";
import type { TranslationKey } from "../i18n";
import { usePlayerStore } from "../stores/usePlayerStore";
import appLogo from "../assets/app-logo.png";

const SLIDES: {
  titleKey: TranslationKey;
  subtitleKey: TranslationKey;
  ctaKey: TranslationKey;
  icon: typeof Play;
  gradient: string;
}[] = [
  {
    titleKey: "hero.s1.title",
    subtitleKey: "hero.s1.subtitle",
    ctaKey: "hero.s1.cta",
    icon: Play,
    gradient:
      "linear-gradient(120deg, var(--bodo-surface) 0%, rgba(var(--sc-accent-rgb), 0.36) 52%, rgba(var(--sc-accent-rgb), 0.88) 100%)",
  },
  {
    titleKey: "hero.s2.title",
    subtitleKey: "hero.s2.subtitle",
    ctaKey: "hero.s2.cta",
    icon: Link2,
    gradient:
      "linear-gradient(120deg, var(--bodo-bg) 0%, rgba(var(--sc-accent-rgb), 0.48) 55%, rgba(var(--sc-accent-rgb), 0.82) 100%)",
  },
  {
    titleKey: "hero.s3.title",
    subtitleKey: "hero.s3.subtitle",
    ctaKey: "hero.s3.cta",
    icon: SlidersHorizontal,
    gradient:
      "linear-gradient(120deg, var(--bodo-surface) 0%, rgba(var(--sc-accent-rgb), 0.28) 45%, rgba(var(--sc-accent-rgb), 0.78) 100%)",
  },
  {
    titleKey: "hero.s4.title",
    subtitleKey: "hero.s4.subtitle",
    ctaKey: "hero.s4.cta",
    icon: SlidersHorizontal,
    gradient:
      "linear-gradient(120deg, var(--bodo-bg) 0%, rgba(var(--sc-accent-rgb), 0.42) 50%, rgba(var(--sc-accent-rgb), 0.92) 100%)",
  },
];

export function HeroBanner() {
  const { t } = useI18n();
  const [activeSlide, setActiveSlide] = useState(0);
  const showHeroBanner = usePlayerStore((state) => state.settings.showHeroBanner);
  const openSettings = usePlayerStore((state) => state.openSettings);
  const openCreateModal = usePlayerStore((state) => state.openCreateModal);

  useEffect(() => {
    if (!showHeroBanner) return;
    const timer = setInterval(() => {
      setActiveSlide((prev) => (prev + 1) % SLIDES.length);
    }, 7000);
    return () => clearInterval(timer);
  }, [showHeroBanner]);

  if (!showHeroBanner) return null;

  const slide = SLIDES[activeSlide];
  const CtaIcon = slide.icon;

  const handlePrimaryCta = () => {
    if (activeSlide === 1) {
      openCreateModal("import");
    } else if (activeSlide === 2) {
      openSettings("audio");
    } else if (activeSlide === 3) {
      openSettings("appearance");
    } else {
      const el = document.getElementById("home-recommendations");
      el?.scrollIntoView({ behavior: "smooth" });
    }
  };

  return (
    <section
      className="bodo-hero app-chrome relative flex min-h-[156px] sm:h-[200px] w-full items-center overflow-hidden rounded-2xl px-4 py-4 pb-8 sm:px-8 sm:py-0 ring-1 ring-white/[0.08] transition-[background] duration-700"
      style={{ background: slide.gradient }}
    >
      <div
        className="pointer-events-none absolute -top-16 right-10 h-64 w-64 rounded-full opacity-40 blur-3xl"
        style={{ background: "var(--sc-accent)" }}
      />

      {/* Silueta de ciudad en el horizonte */}
      <svg
        viewBox="0 0 1200 180"
        preserveAspectRatio="none"
        className="pointer-events-none absolute right-0 bottom-0 left-0 h-[108px] w-full"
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

      {/* Contenido principal */}
      <div className="relative z-10 flex w-full items-center gap-6">
        <div className="hidden sm:flex shrink-0 items-center justify-center">
          <img
            src={appLogo}
            alt="Bodo"
            className="h-[88px] w-[88px] object-contain drop-shadow-[0_10px_28px_rgba(0,0,0,0.45)]"
          />
        </div>

        <div key={activeSlide} className="animate-view-enter flex min-w-0 flex-1 flex-col items-start">
          <h1 className="text-[20px] sm:text-[28px] font-extrabold leading-tight tracking-tight text-white drop-shadow-sm">
            {t(slide.titleKey)}
          </h1>
          <p className="mt-1 sm:mt-1.5 max-w-md text-[12.5px] sm:text-[13.5px] leading-snug font-medium text-white/85">
            {t(slide.subtitleKey)}
          </p>

          <div className="mt-3 sm:mt-4">
            <button
              type="button"
              onClick={handlePrimaryCta}
              className="bg-accent accent-shadow inline-flex items-center gap-2 rounded-full px-4 py-1.5 sm:px-5 sm:py-2 text-[12.5px] sm:text-[13px] font-bold text-white transition-all hover:scale-[1.03] active:scale-[0.97]"
            >
              <CtaIcon className={`h-3.5 w-3.5 ${activeSlide === 0 ? "fill-current" : ""}`} />
              {t(slide.ctaKey)}
            </button>
          </div>
        </div>
      </div>

      {/* Puntos del carrusel */}
      <div className="absolute right-4 bottom-3 z-10 sm:static sm:mt-auto sm:mb-3.5 flex items-center gap-1.5 sm:self-end">
        {SLIDES.map((_, idx) => (
          <button
            key={idx}
            type="button"
            onClick={() => setActiveSlide(idx)}
            aria-label={t("hero.slideAria", { index: idx + 1 })}
            className={`h-2 rounded-full transition-all duration-300 ${
              idx === activeSlide
                ? "w-5 bg-white"
                : "w-2 border border-white/70 bg-transparent hover:bg-white/40"
            }`}
          />
        ))}
      </div>
    </section>
  );
}
