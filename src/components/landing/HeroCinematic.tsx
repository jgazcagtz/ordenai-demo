import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  motion,
  useReducedMotion,
  useScroll,
  useTransform,
} from 'framer-motion';
import {
  ArrowRight,
  Bot,
  Check,
  ChevronDown,
  Languages,
  Sparkles,
  Zap,
} from 'lucide-react';
import { ButtonLink } from '../ui/Button';
import { Badge } from '../ui/Badge';
import { EASE_OUT_EXPO } from './scrollFX';
import { WordReveal, ProgressRing } from './cinematic';
import { BrandOrb } from './BrandOrb';

/* ---------------------------------------------------------------------------
 * Hero — the opening shot of the journey.
 * Three depth planes (brand orb → chat scene → flow image) separate as the
 * visitor scrolls out, the headline rises word by word, and the scroll cue
 * doubles as a page-progress meter ring around the brand geometry.
 * ------------------------------------------------------------------------- */

interface HeroCinematicProps {
  eyebrow: string;
  title: string;
  intro: string;
}

// ------------------ Chat preview (hero decoration) ------------------
const ChatPreview: React.FC = () => {
  const { t } = useTranslation();
  const lines = [
    { who: 'user', text: t('landing.preview_user_1', { defaultValue: '2 margherita pizzas and a sparkling water' }) },
    { who: 'bot', text: t('landing.preview_bot_1', { defaultValue: 'Got it! Anything else for you tonight?' }) },
    { who: 'user', text: t('landing.preview_user_2', { defaultValue: 'Add a tiramisu please' }) },
    { who: 'bot', text: t('landing.preview_bot_2', { defaultValue: 'Your order is on its way. Total: $42.80 · ETA 22 min' }) },
  ];
  return (
    <div
      className="relative mx-auto mt-14 w-full max-w-md rounded-3xl border border-[color:var(--border-color)] bg-[color:var(--card-bg)]/90 backdrop-blur-xl shadow-elevation-4 overflow-hidden"
      aria-hidden="true"
    >
      <div className="flex items-center justify-between px-4 py-3 border-b border-[color:var(--border-color)] bg-[color:var(--bg-secondary)]">
        <div className="flex items-center gap-2">
          <div className="relative">
            <div className="w-8 h-8 rounded-full bg-[image:var(--accent-gradient)] flex items-center justify-center">
              <Bot size={16} className="text-white" />
            </div>
            <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-emerald-500 border-2 border-[color:var(--card-bg)]" />
          </div>
          <div className="leading-tight text-left">
            <div className="text-sm font-semibold text-[color:var(--text-primary)]">OrdenAI</div>
            <div className="text-[10px] text-emerald-500 font-medium">● Online · responding in 1s</div>
          </div>
        </div>
        <div className="flex gap-1">
          <span className="w-2.5 h-2.5 rounded-full bg-red-400/70" />
          <span className="w-2.5 h-2.5 rounded-full bg-yellow-400/70" />
          <span className="w-2.5 h-2.5 rounded-full bg-green-400/70" />
        </div>
      </div>
      <div className="p-4 space-y-2.5 min-h-[220px]">
        {lines.map((line, i) => (
          <div
            key={i}
            className={`flex ${line.who === 'user' ? 'justify-end' : 'justify-start'}`}
          >
            <div
              className={`max-w-[78%] px-3 py-2 rounded-2xl text-sm leading-snug ${
                line.who === 'user'
                  ? 'bg-[image:var(--accent-gradient)] text-white rounded-br-md'
                  : 'bg-[color:var(--bg-secondary)] text-[color:var(--text-primary)] rounded-bl-md border border-[color:var(--border-color)]'
              }`}
            >
              {line.text}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

const heroFadeUp = (delay: number) => ({
  initial: { opacity: 0, y: 26 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.7, ease: EASE_OUT_EXPO, delay },
});

export function HeroCinematic({ eyebrow, title, intro }: HeroCinematicProps) {
  const { t } = useTranslation();
  const reduced = useReducedMotion();
  const heroRef = useRef<HTMLElement | null>(null);
  const [orbSize, setOrbSize] = useState(420);

  useEffect(() => {
    const update = () => setOrbSize(Math.min(560, window.innerWidth * 0.42));
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  // Hero exit choreography: planes separate as the visitor scrolls away.
  const { scrollYProgress: heroExit } = useScroll({
    target: heroRef,
    offset: ['start start', 'end start'],
  });
  const { scrollYProgress: pageProgress } = useScroll();

  const titleY = useTransform(heroExit, [0, 1], [0, -110]);
  const titleOpacity = useTransform(heroExit, [0.12, 0.6], [1, 0]);
  const chatY = useTransform(heroExit, [0, 1], [0, 90]);
  const chatOpacity = useTransform(heroExit, [0.4, 0.85], [1, 0]);
  const imageY = useTransform(heroExit, [0, 1], [0, 130]);
  const orbY = useTransform(heroExit, [0, 1], [0, 170]);
  const orbScale = useTransform(heroExit, [0, 1], [1, 1.2]);
  const hintOpacity = useTransform(heroExit, [0, 0.18], [1, 0]);

  return (
    <header
      ref={heroRef}
      className="relative min-h-screen flex flex-col justify-center items-center text-center px-6 pt-32 pb-20 overflow-hidden"
    >
      {/* Brand orb — background plane, slowest rate. Dimmed so type over it stays legible. */}
      <motion.div
        aria-hidden="true"
        className="pointer-events-none absolute top-[13%] left-1/2 -translate-x-1/2 opacity-30 dark:opacity-35"
        style={reduced ? undefined : { y: orbY, scale: orbScale }}
      >
        <BrandOrb size={orbSize} bubble={false} />
      </motion.div>

      {/* Headline block — foreground plane, exits first */}
      <motion.div
        className="relative z-10 w-full"
        style={reduced ? undefined : { y: titleY, opacity: titleOpacity }}
      >
        <div className="mb-7">
          <motion.div {...heroFadeUp(0.1)}>
            <Badge variant="accent" size="lg" dot pulse wrap className="shadow-elevation-1 max-w-[min(100%,22rem)] leading-snug">
              <Sparkles size={14} className="text-orange-500" />
              {eyebrow}
            </Badge>
          </motion.div>
        </div>

        <WordReveal
          as="h1"
          text={title}
          delay={0.25}
          className="text-[clamp(2.5rem,6vw,4.75rem)] font-extrabold mb-6 md:mb-8 max-w-5xl mx-auto tracking-tight leading-[1.05] text-[color:var(--text-primary)]"
        />

        <motion.p
          {...heroFadeUp(0.55)}
          className="text-lg md:text-xl text-[color:var(--text-secondary)] max-w-2xl mx-auto mb-10 leading-relaxed"
        >
          {intro}
        </motion.p>

        <motion.div {...heroFadeUp(0.7)} className="flex flex-col sm:flex-row gap-4 sm:gap-3 items-center justify-center w-full max-w-md mx-auto sm:max-w-none">
          <ButtonLink
            to="/build-agent"
            className="w-full sm:w-auto whitespace-normal text-center"
            variant="primary"
            size="xl"
            leftIcon={<Bot size={20} />}
            rightIcon={<ArrowRight size={18} />}
          >
            {t('landing.cta_chatbot_builder')}
          </ButtonLink>
          <ButtonLink to="/signup" className="w-full sm:w-auto whitespace-normal text-center" variant="secondary" size="xl">
            {t('landing.cta_start')}
          </ButtonLink>
        </motion.div>

        <motion.p
          {...heroFadeUp(0.85)}
          className="mt-5 text-xs text-[color:var(--text-muted)] flex items-center gap-x-4 gap-y-2 flex-wrap justify-center"
        >
          <span className="inline-flex items-center gap-1.5">
            <Check size={12} className="text-emerald-500" /> {t('landing.no_card', 'No credit card')}
          </span>
          <span className="text-[color:var(--border-color)]">·</span>
          <span className="inline-flex items-center gap-1.5">
            <Zap size={12} className="text-orange-500" /> {t('landing.setup_time', 'Live in under 3 minutes')}
          </span>
          <span className="text-[color:var(--border-color)]">·</span>
          <span className="inline-flex items-center gap-1.5">
            <Languages size={12} className="text-indigo-500" /> 11 {t('landing.languages', 'languages')}
          </span>
        </motion.p>
      </motion.div>

      {/* Chat scene — midground plane, lags behind the headline */}
      <motion.div
        className="relative z-10 w-full"
        style={reduced ? undefined : { y: chatY, opacity: chatOpacity }}
      >
        <motion.div
          initial={{ opacity: 0, y: 40, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.9, ease: EASE_OUT_EXPO, delay: 0.95 }}
        >
          <ChatPreview />
        </motion.div>
      </motion.div>

      {/* Flow image — nearest plane, arrives last and lingers */}
      <motion.div
        className="relative z-10 mt-14 w-full max-w-6xl"
        style={reduced ? undefined : { y: imageY }}
      >
        <motion.div
          initial={{ opacity: 0, y: 60 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.9, ease: EASE_OUT_EXPO, delay: 1.1 }}
          aria-label="OrdenAI restaurant workflow"
        >
          <div className="relative overflow-hidden rounded-[2rem] border border-[color:var(--border-color)] bg-[color:var(--bg-secondary)]/80 p-2 shadow-elevation-2 sm:p-3">
            <img
              src="/landing/ordenai-flow.png"
              alt="OrdenAI conecta el pedido del cliente con la operación del restaurante"
              width={1792}
              height={1024}
              fetchPriority="high"
              decoding="async"
              className="block h-auto w-full rounded-[1.5rem] object-cover"
            />
            <div className="pointer-events-none absolute inset-x-3 bottom-3 h-24 rounded-b-[1.5rem] bg-gradient-to-t from-black/25 to-transparent sm:inset-x-4 sm:bottom-4" />
          </div>
        </motion.div>
      </motion.div>

      {/* Scroll cue — doubles as the page-progress meter ring */}
      <motion.div
        className="absolute bottom-6 left-1/2 -translate-x-1/2 flex flex-col items-center gap-2 text-[color:var(--text-muted)]"
        style={reduced ? undefined : { opacity: hintOpacity }}
      >
        <span className="text-[10px] font-semibold uppercase tracking-[0.2em]">
          {t('landing.scroll_hint', 'Scroll')}
        </span>
        <ProgressRing progress={reduced ? undefined : pageProgress} size={40} stroke={2.5} className="text-orange-500">
          <ChevronDown size={14} className="animate-scroll-bounce" aria-hidden="true" />
        </ProgressRing>
      </motion.div>
    </header>
  );
}
