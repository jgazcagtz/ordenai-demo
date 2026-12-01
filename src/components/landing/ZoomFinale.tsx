import React, { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import {
  motion,
  useScroll,
  useTransform,
  type MotionValue,
} from 'framer-motion';
import {
  ArrowRight,
  BarChart3,
  Bot,
  Check,
  LayoutGrid,
  MessageCircle,
  Zap,
} from 'lucide-react';
import { Badge } from '../ui/Badge';
import { ButtonLink } from '../ui/Button';
import { EASE_OUT_EXPO, useCinematicEnabled } from './scrollFX';
import { WordReveal } from './cinematic';
import { BrandOrb } from './BrandOrb';

/* ---------------------------------------------------------------------------
 * The finale — an infinite zoom through nested worlds.
 * A sticky viewport scrubs four procedurally-built frames (conversation,
 * catalog, dashboard, and a preview of the destination itself) past the
 * visitor, each one growing out of the last. The journey resolves into the
 * real CTA card, which rises right where the tunnel ends — always a normal,
 * focusable block, never trapped inside the effect.
 * ------------------------------------------------------------------------- */

const FRAME_TONES = [
  {
    frame: 'border-orange-500/90 bg-orange-500/10',
    glow: '0 0 60px -12px rgba(249,115,22,0.55), inset 0 0 40px -20px rgba(249,115,22,0.5)',
  },
  {
    frame: 'border-indigo-400/90 bg-indigo-500/10',
    glow: '0 0 60px -12px rgba(99,102,241,0.55), inset 0 0 40px -20px rgba(99,102,241,0.5)',
  },
  {
    frame: 'border-emerald-400/90 bg-emerald-500/10',
    glow: '0 0 60px -12px rgba(16,185,129,0.55), inset 0 0 40px -20px rgba(16,185,129,0.5)',
  },
  {
    frame: 'border-slate-300/60 bg-slate-900/70',
    glow: '0 0 80px -10px rgba(148,163,184,0.35), inset 0 0 60px -20px rgba(148,163,184,0.3)',
  },
];

const FRAME_SIZES = ['22vmin', '40vmin', '64vmin', '102vmin'];

function TunnelFrame({
  progress,
  index,
  children,
}: {
  progress: MotionValue<number>;
  index: number;
  children: React.ReactNode;
}) {
  const start = index * 0.16;
  const end = start + 0.62;
  const scale = useTransform(progress, [start, end], [0.3, 1.8], { clamp: true });
  const opacity = useTransform(
    progress,
    [start, start + 0.07, end - 0.07, end],
    [0, 1, 1, 0],
    { clamp: true },
  );
  const rotate = useTransform(
    progress,
    [start, end],
    [index % 2 === 0 ? -5 : 5, 0],
    { clamp: true },
  );
  return (
    <motion.div
      aria-hidden="true"
      className={`absolute grid place-items-center rounded-[14%] border-[3px] backdrop-blur-[2px] ${FRAME_TONES[index].frame}`}
      style={{
        width: FRAME_SIZES[index],
        height: FRAME_SIZES[index],
        scale,
        opacity,
        rotate,
        boxShadow: FRAME_TONES[index].glow,
      }}
    >
      {children}
    </motion.div>
  );
}

/** Tiny procedural glyph of each world the visitor has just travelled. */
function FrameGlyph({ index }: { index: number }) {
  switch (index) {
    case 0:
      return (
        <span className="grid gap-2 w-1/2">
          <span className="justify-self-end rounded-full rounded-br-sm bg-orange-500/80 px-3 py-1.5" />
          <span className="rounded-full rounded-bl-sm bg-[color:var(--card-bg)] border border-[color:var(--border-color)] px-3 py-1.5" />
          <MessageCircle size={20} className="justify-self-center text-orange-500 mt-1" />
        </span>
      );
    case 1:
      return (
        <span className="grid grid-cols-2 gap-2 w-1/2">
          {[0, 1, 2, 3].map((i) => (
            <span key={i} className="rounded-lg border border-indigo-500/40 bg-indigo-500/10 aspect-square" />
          ))}
          <LayoutGrid size={18} className="col-span-2 justify-self-center text-indigo-400 mt-1" />
        </span>
      );
    case 2:
      return (
        <span className="flex items-end gap-1.5 h-1/3">
          {[0.4, 0.65, 0.5, 0.9, 0.7].map((h, i) => (
            <span
              key={i}
              className="w-2.5 rounded-t bg-emerald-500/80"
              style={{ height: `${h * 100}%` }}
            />
          ))}
          <BarChart3 size={18} className="text-emerald-400 self-center ml-2" />
        </span>
      );
    default:
      return (
        <span className="grid place-items-center gap-3 scale-[0.14] sm:scale-[0.18]">
          <BrandOrb size={280} bubble={false} spin={false} />
        </span>
      );
  }
}

function ZoomTunnel() {
  const sectionRef = useRef<HTMLElement | null>(null);
  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ['start start', 'end end'],
  });

  // The brand orb is the origin of the dive: it shrinks away as we pass it.
  const emblemScale = useTransform(scrollYProgress, [0, 0.22], [1, 0.3], { clamp: true });
  const emblemOpacity = useTransform(scrollYProgress, [0, 0.18], [1, 0], { clamp: true });

  return (
    <section ref={sectionRef} aria-hidden="true" className="relative h-[240vh]">
      <div className="sticky top-0 h-[100dvh] overflow-hidden grid place-items-center">
        {FRAME_SIZES.map((_, k) => (
          <TunnelFrame key={k} progress={scrollYProgress} index={k}>
            <FrameGlyph index={k} />
          </TunnelFrame>
        ))}
        <motion.div
          className="absolute"
          style={{ scale: emblemScale, opacity: emblemOpacity }}
        >
          <BrandOrb size={120} />
        </motion.div>
      </div>
    </section>
  );
}

/** The destination: the existing final CTA, reached exactly as the zoom ends. */
export function ZoomFinale() {
  const { t } = useTranslation();
  const cinematic = useCinematicEnabled();

  return (
    <>
      {cinematic && <ZoomTunnel />}

      <section className="max-w-[1400px] mx-auto px-6 md:px-12 py-16 relative z-10">
        <motion.div
          initial={{ opacity: 0, scale: 0.94, y: 40 }}
          whileInView={{ opacity: 1, scale: 1, y: 0 }}
          viewport={{ once: true, margin: '-80px' }}
          transition={{ duration: 0.7, ease: EASE_OUT_EXPO }}
          className="relative rounded-3xl overflow-hidden p-10 md:p-16 text-center"
          style={{
            background: 'linear-gradient(135deg, #0f172a 0%, #1e293b 50%, #312e81 100%)',
          }}
        >
          <motion.div
            aria-hidden="true"
            animate={{ rotate: 360 }}
            transition={{ duration: 60, repeat: Infinity, ease: 'linear' }}
            className="absolute -top-1/2 -right-1/4 w-[600px] h-[600px] rounded-full"
            style={{
              background:
                'conic-gradient(from 0deg, rgba(249,115,22,0.15), rgba(99,102,241,0.15), rgba(16,185,129,0.15), rgba(249,115,22,0.15))',
              filter: 'blur(70px)',
            }}
          />
          <div className="relative z-10">
            <Badge variant="accent" size="md" dot pulse className="mb-5">
              <Zap size={12} /> {t('landing.free_badge')}
            </Badge>
            <WordReveal
              as="h2"
              text={t('landing.cta_section_title')}
              className="text-[clamp(2rem,5vw,3.5rem)] font-extrabold !text-white mb-5 leading-tight max-w-3xl mx-auto"
            />
            <p className="text-base md:text-xl text-white/80 max-w-2xl mx-auto mb-8">
              {t('landing.cta_section_subtitle')}
            </p>
            <div className="flex flex-col sm:flex-row gap-3 justify-center items-center">
              <ButtonLink
                to="/build-agent"
                variant="primary"
                size="xl"
                leftIcon={<Bot size={20} />}
                rightIcon={<ArrowRight size={18} />}
                className="animate-glow-pulse w-full max-w-full sm:w-auto whitespace-normal text-center"
              >
                {t('landing.cta_section_button')}
              </ButtonLink>
              <ButtonLink
                to="/signup"
                variant="ghost"
                size="xl"
                className="text-white hover:bg-white/10 whitespace-normal text-center"
              >
                {t('landing.cta_start')}
              </ButtonLink>
            </div>
            <p className="mt-5 text-xs text-white/70 inline-flex items-center gap-2">
              <Check size={14} className="text-emerald-400" /> {t('landing.no_card', 'No credit card')} ·{' '}
              {t('landing.cancel_anytime', 'No card for the sandbox')}
            </p>
          </div>
        </motion.div>
      </section>
    </>
  );
}
