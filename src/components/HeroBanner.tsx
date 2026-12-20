import { Link2, Play } from "lucide-react";
import { useEffect, useState } from "react";
import { usePlayerStore } from "../stores/usePlayerStore";
import { SoundCloudWaveIcon } from "./BrandLogo";

const SLIDES = [
  {
    title: "Bienvenido a SoundCloud",
    subtitle: "Descubre, escucha y apoya a tus artistas favoritos.",
    cta: "Explorar ahora",
    gradient:
      "linear-gradient(115deg, #2b1a4a 0%, #4e2249 32%, #a2392b 64%, #ea6a1f 88%, #ff8f2c 100%)",
  },
  {
    title: "Importa tus playlists",
    subtitle: "Pega cualquier link de SoundCloud y escúchala al instante.",
    cta: "Importar link",
    gradient:
      "linear-gradient(115deg, #1b1635 0%, #3d1e4f 35%, #8f2d38 66%, #d9521e 90%, #ff7726 100%)",
  },
  {
    title: "Ultraligero y nativo",
    subtitle: "Audio HLS directo con ecualizador y mínimo consumo de RAM.",
    cta: "Ajustar sonido",
    gradient:
      "linear-gradient(115deg, #161c34 0%, #2b234e 38%, #7d2d3b 68%, #cc4a1b 92%, #ff6b1a 100%)",
  },
  {
    title: "Tu música, a tu manera",
    subtitle: "Personaliza el ecualizador, temas de color y tu biblioteca local.",
    cta: "Personalizar",
    gradient:
      "linear-gradient(115deg, #221633 0%, #482047 36%, #99342d 68%, #e0611d 90%, #ff8829 100%)",
  },
];

export function HeroBanner() {
  const [activeSlide, setActiveSlide] = useState(0);
  const showHeroBanner = usePlayerStore((state) => state.settings.showHeroBanner);
  const openSettings = usePlayerStore((state) => state.openSettings);
  const setImportModalOpen = usePlayerStore((state) => state.setImportModalOpen);

  useEffect(() => {
    if (!showHeroBanner) return;
    const timer = setInterval(() => {
      setActiveSlide((prev) => (prev + 1) % SLIDES.length);
    }, 7000);
    return () => clearInterval(timer);
  }, [showHeroBanner]);

  if (!showHeroBanner) return null;

  const slide = SLIDES[activeSlide];

  const handlePrimaryCta = () => {
    if (activeSlide === 1) {
      setImportModalOpen(true);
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
      className="app-chrome relative flex h-[206px] w-full items-center overflow-hidden rounded-2xl px-8 ring-1 ring-white/[0.08] transition-[background] duration-700"
      style={{ background: slide.gradient }}
    >
      <div
        className="pointer-events-none absolute -top-16 right-10 h-64 w-64 rounded-full opacity-35 blur-3xl"
        style={{ background: "#ffae42" }}
      />

      {/* Silueta de ciudad en el horizonte */}
      <svg
        viewBox="0 0 1200 180"
        preserveAspectRatio="none"
        className="pointer-events-none absolute right-0 bottom-0 left-0 h-[112px] w-full"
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
          <SoundCloudWaveIcon className="h-[88px] w-[160px] drop-shadow-lg" color="#ffffff" />
        </div>

        <div key={activeSlide} className="animate-view-enter flex min-w-0 flex-1 flex-col items-start">
          <h1 className="text-2xl sm:text-[29px] font-extrabold leading-tight tracking-tight text-white drop-shadow-sm">
            {slide.title}
          </h1>
          <p className="mt-1.5 max-w-md text-[13.5px] font-medium text-white/85">
            {slide.subtitle}
          </p>

          <div className="mt-4 flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handlePrimaryCta}
              className="bg-accent accent-shadow inline-flex items-center gap-2 rounded-full px-5 py-2 text-[13px] font-bold text-white transition-all hover:scale-[1.03] active:scale-[0.97]"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              {slide.cta}
            </button>

            <button
              type="button"
              onClick={() => setImportModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full bg-black/30 px-4 py-2 text-[12.5px] font-semibold text-white ring-1 ring-white/25 backdrop-blur-sm transition hover:bg-black/45 active:scale-[0.97]"
            >
              <Link2 className="h-3.5 w-3.5" />
              Importar playlist
            </button>
          </div>
        </div>
      </div>

      {/* Puntos del carrusel */}
      <div className="relative z-10 mt-auto mb-3.5 flex items-center gap-1.5 self-end">
        {SLIDES.map((_, idx) => (
          <button
            key={idx}
            type="button"
            onClick={() => setActiveSlide(idx)}
            aria-label={`Diapositiva ${idx + 1}`}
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
