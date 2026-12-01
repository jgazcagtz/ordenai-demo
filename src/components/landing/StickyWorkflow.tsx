import React, { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import {
  motion,
  useMotionValue,
  useScroll,
  useTransform,
  type MotionValue,
} from 'framer-motion';
import {
  Check,
  ListPlus,
  Share2,
  UserPlus,
} from 'lucide-react';
import { Badge } from '../ui/Badge';
import { EASE_OUT_EXPO, useCinematicEnabled, usePhase } from './scrollFX';
import { WordReveal, MeterFill } from './cinematic';
import { BrandOrb } from './BrandOrb';

/* ---------------------------------------------------------------------------
 * How it works — the sticky scene switcher.
 * The step rail stays anchored while a single procedural product frame morphs
 * between three worlds: the conversation, the catalog and the live dashboard.
 * A pipeline meter under the frame fills with the section scroll — the same
 * order travelling from recibido to confirmado. Every beat is transform/opacity
 * scrub, so the scene runs equally well forwards and backwards.
 * ------------------------------------------------------------------------- */

const STEPS = [
  { key: 'step_1', icon: UserPlus, tint: 'orange' },
  { key: 'step_2', icon: ListPlus, tint: 'indigo' },
  { key: 'step_3', icon: Share2, tint: 'emerald' },
] as const;

type StepTint = (typeof STEPS)[number]['tint'];

const TINT_TEXT: Record<StepTint, string> = {
  orange: 'text-orange-500',
  indigo: 'text-indigo-500',
  emerald: 'text-emerald-500',
};

const TINT_BG: Record<StepTint, string> = {
  orange: 'bg-orange-500',
  indigo: 'bg-indigo-500',
  emerald: 'bg-emerald-500',
};

// ------------------ Procedural mini-scenes ------------------

function Bubble({
  phase,
  who,
  text,
  start,
}: {
  phase: MotionValue<number>;
  who: 'user' | 'bot';
  text: string;
  start: number;
}) {
  const opacity = useTransform(phase, [start, start + 0.08], [0, 1], { clamp: true });
  const y = useTransform(phase, [start, start + 0.08], [14, 0], { clamp: true });
  return (
    <motion.div style={{ opacity, y }} className={`flex ${who === 'user' ? 'justify-end' : 'justify-start'}`}>
      <span
        className={`max-w-[80%] rounded-2xl px-3 py-2 text-[11px] sm:text-xs leading-snug ${
          who === 'user'
            ? 'bg-[image:var(--accent-gradient)] text-white rounded-br-sm'
            : 'scene-bubble-bot rounded-bl-sm'
        }`}
      >
        {text}
      </span>
    </motion.div>
  );
}

/** Conversation world: an order taking shape, bubble by bubble. */
function ChatScene({ phase }: { phase: MotionValue<number> }) {
  const bubbles = [
    { who: 'user' as const, text: '2 × Margherita + sparkling water' },
    { who: 'bot' as const, text: '✓ Added · anything else?' },
    { who: 'user' as const, text: '1 tiramisu' },
    { who: 'bot' as const, text: 'Total $42.80 · ETA 22 min' },
  ];
  return (
    <div className="scene-body space-y-2.5">
      {bubbles.map((bubble, i) => (
        <Bubble key={i} phase={phase} who={bubble.who} text={bubble.text} start={0.04 + i * 0.065} />
      ))}
    </div>
  );
}

function CatalogTile({
  phase,
  name,
  price,
  start,
}: {
  phase: MotionValue<number>;
  name: string;
  price: string;
  start: number;
}) {
  const opacity = useTransform(phase, [start, start + 0.1], [0, 1], { clamp: true });
  const scale = useTransform(phase, [start, start + 0.1], [0.7, 1], { clamp: true });
  const y = useTransform(phase, [start, start + 0.1], [10, 0], { clamp: true });
  return (
    <motion.div style={{ opacity, scale, y }} className="scene-tile">
      <span className="scene-tile-thumb" aria-hidden="true">{name.slice(0, 1)}</span>
      <span className="scene-tile-name">{name}</span>
      <span className="scene-tile-price">{price}</span>
    </motion.div>
  );
}

/** Catalog world: reviewed products snapping into a shoppable grid. */
function CatalogScene({ phase }: { phase: MotionValue<number> }) {
  const tiles = [
    { name: 'Margherita', price: '$9.50' },
    { name: 'Espresso', price: '$2.20' },
    { name: 'Burrata', price: '$11.00' },
    { name: 'Tiramisú', price: '$6.80' },
    { name: 'Insalata', price: '$8.40' },
    { name: 'Sparkling', price: '$2.50' },
  ];
  return (
    <div className="scene-body">
      <div className="grid grid-cols-3 gap-2.5 h-full">
        {tiles.map((tile, i) => (
          <CatalogTile key={tile.name} phase={phase} name={tile.name} price={tile.price} start={0.06 + i * 0.07} />
        ))}
      </div>
    </div>
  );
}

function OrderRow({
  phase,
  id,
  table,
  total,
  start,
}: {
  phase: MotionValue<number>;
  id: string;
  table: string;
  total: string;
  start: number;
}) {
  const opacity = useTransform(phase, [start, start + 0.09], [0, 1], { clamp: true });
  const x = useTransform(phase, [start, start + 0.09], [-18, 0], { clamp: true });
  return (
    <motion.div style={{ opacity, x }} className="scene-row">
      <span className="scene-row-id">{id}</span>
      <span className="scene-row-table">{table}</span>
      <span className="scene-row-bar" aria-hidden="true" />
      <span className="scene-row-total">{total}</span>
      <span className="scene-row-check">
        <Check size={11} strokeWidth={3} />
      </span>
    </motion.div>
  );
}

function SceneBar({ phase, height, start }: { phase: MotionValue<number>; height: number; start: number }) {
  const scaleY = useTransform(phase, [start, start + 0.12], [0.08, height], { clamp: true });
  return <motion.span style={{ scaleY }} className="scene-bar" />;
}

/** Operations world: confirmed orders flowing into the live dashboard. */
function OrdersScene({ phase }: { phase: MotionValue<number> }) {
  const rows = [
    { id: '#1042', table: 'Mesa 4', total: '$42.80' },
    { id: '#1043', table: 'Lleva', total: '$18.50' },
    { id: '#1044', table: 'Mesa 9', total: '$63.20' },
  ];
  const bars = [0.35, 0.55, 0.42, 0.75, 0.95, 0.68];
  return (
    <div className="scene-body space-y-3">
      <div className="space-y-2">
        {rows.map((row, i) => (
          <OrderRow key={row.id} phase={phase} {...row} start={0.05 + i * 0.1} />
        ))}
      </div>
      <div className="scene-bars" aria-hidden="true">
        {bars.map((height, i) => (
          <SceneBar key={i} phase={phase} height={height} start={0.35 + i * 0.06} />
        ))}
      </div>
    </div>
  );
}

const SCENES = [ChatScene, CatalogScene, OrdersScene];

/** Bridges a scene with its slice of the section progress. */
function SceneSlot({ progress, index }: { progress: MotionValue<number>; index: number }) {
  const phase = usePhase(progress, index / 3, (index + 1) / 3);
  const Scene = SCENES[index];
  return <Scene phase={phase} />;
}

// ------------------ The persistent product frame ------------------

function SceneChrome() {
  return (
    <div className="scene-chrome">
      <BrandOrb size={40} bubble={false} spin={false} />
      <span className="scene-chrome-title">OrdenAI</span>
      <span className="scene-chrome-live">
        <span className="scene-chrome-dot" /> live
      </span>
      <span className="scene-chrome-dots" aria-hidden="true">
        <i /><i /><i />
      </span>
    </div>
  );
}

function SceneFrame({ progress }: { progress: MotionValue<number> }) {
  const { t, i18n } = useTranslation();
  const rtl = i18n.dir() === 'rtl';
  const stageLabels = [
    t('landing.step_1_title'),
    t('landing.step_2_title'),
    t('landing.step_3_title'),
  ];

  return (
    <div className="scene-frame relative w-full max-w-xl">
      <SceneChrome />

      {/* Morphing scene layers inside one persistent window */}
      <div className="scene-stage">
        {SCENES.map((_, k) => (
          <SceneLayer key={k} progress={progress} index={k}>
            <SceneSlot progress={progress} index={k} />
          </SceneLayer>
        ))}
      </div>

      {/* Pipeline meter — one order travelling from received to confirmed */}
      <div className="scene-meter">
        <MeterFill
          progress={progress}
          start={0.04}
          end={0.96}
          className="h-1.5 w-full bg-black/10 dark:bg-white/10"
          fillClassName="bg-gradient-to-r from-orange-500 via-indigo-500 to-emerald-500"
          originX={rtl ? 1 : 0}
        />
        <div className="scene-meter-labels">
          {stageLabels.map((label, i) => (
            <span key={i} className="scene-meter-label">
              <span className="scene-meter-step">{i + 1}</span>
              {label}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Wraps a scene with its continuous enter/exit choreography. */
function SceneLayer({
  progress,
  index,
  children,
}: {
  progress: MotionValue<number>;
  index: number;
  children: React.ReactNode;
}) {
  const inStart = index / 3 - 0.08;
  const inEnd = index / 3 + 0.02;
  const outStart = (index + 1) / 3 - 0.02;
  const outEnd = (index + 1) / 3 + 0.08;
  const opacity = useTransform(
    progress,
    [Math.max(inStart, 0), inEnd, outStart, Math.min(outEnd, 1)],
    index === 0 ? [1, 1, 1, 0] : [0, 1, 1, 0],
    { clamp: true },
  );
  const scale = useTransform(
    progress,
    [Math.max(inStart, 0), Math.min(outEnd, 1)],
    index === 0 ? [1, 1.07] : [0.92, 1.07],
    { clamp: true },
  );
  return (
    <motion.div className="absolute inset-0" style={{ opacity, scale }} aria-hidden="true">
      {children}
    </motion.div>
  );
}

// ------------------ Static scenes (mobile / reduced motion) ------------------

function StaticScene({ index }: { index: number }) {
  const full = useMotionValue(1);
  const Scene = SCENES[index];
  return (
    <motion.div
      initial={{ opacity: 0, y: 24 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-40px' }}
      transition={{ duration: 0.55, ease: EASE_OUT_EXPO }}
      className="scene-frame"
    >
      <SceneChrome />
      <div className="scene-stage scene-stage--static">
        <Scene phase={full} />
      </div>
    </motion.div>
  );
}

// ------------------ Section ------------------

export function StickyWorkflow() {
  const { t } = useTranslation();
  const sticky = useCinematicEnabled();
  const sectionRef = useRef<HTMLElement | null>(null);

  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ['start start', 'end end'],
  });

  const railFill = useTransform(scrollYProgress, [0.04, 0.96], [0, 1], { clamp: true });

  const scrollToStep = (index: number) => {
    const section = sectionRef.current;
    if (!section) return;
    const top = section.getBoundingClientRect().top + window.scrollY;
    const scrollable = section.offsetHeight - window.innerHeight;
    window.scrollTo({
      top: top + scrollable * ((index + 0.45) / 3),
      behavior: 'smooth',
    });
  };

  const heading = (
    <div className="text-center md:text-left">
      <Badge variant="success" size="md" className="mb-4">
        3 {t('landing.nav_steps', 'steps')}
      </Badge>
      <WordReveal
        as="h2"
        id="how-title"
        text={t('landing.how_it_works_title')}
        className="text-[clamp(2rem,5vw,3.25rem)] font-extrabold tracking-tight mb-3"
      />
      <p className="text-[color:var(--text-secondary)] text-base md:text-lg max-w-2xl">
        {t('landing.how_it_works_subtitle')}
      </p>
    </div>
  );

  return (
    <section
      id="how-it-works"
      aria-labelledby="how-title"
      ref={sectionRef}
      className="relative"
      style={sticky ? { height: '340vh' } : undefined}
    >
      {sticky ? (
        <div className="sticky top-0 h-[100dvh] overflow-hidden grid md:grid-cols-2 gap-10 max-w-[1400px] mx-auto px-6 md:px-12 items-center">
          {/* Anchored side: the step rail */}
          <div className="flex flex-col justify-center">
            {heading}
            <div className="mt-10 relative">
              <div
                aria-hidden="true"
                className="absolute left-[27px] top-4 bottom-4 w-0.5 rounded-full bg-[color:var(--border-color)]"
              />
              <motion.div
                aria-hidden="true"
                className="absolute left-[27px] top-4 bottom-4 w-0.5 rounded-full origin-top bg-gradient-to-b from-orange-500 via-indigo-500 to-emerald-500"
                style={{ scaleY: railFill }}
              />
              <ol className="space-y-7">
                {STEPS.map((step, k) => (
                  <StepRailItem
                    key={step.key}
                    stepKey={step.key}
                    icon={step.icon}
                    tint={step.tint}
                    index={k}
                    progress={scrollYProgress}
                    onActivate={() => scrollToStep(k)}
                  />
                ))}
              </ol>
            </div>
          </div>

          {/* Changing side: the morphing product frame */}
          <div className="flex items-center justify-center">
            <SceneFrame progress={scrollYProgress} />
          </div>
        </div>
      ) : (
        <div className="max-w-[1200px] mx-auto px-6 md:px-12 py-20">
          <div className="mb-14">{heading}</div>
          <div className="grid gap-10">
            {STEPS.map((step, k) => {
              const Icon = step.icon;
              return (
                <article key={step.key} className="grid md:grid-cols-2 gap-6 items-center">
                  <motion.div
                    initial={{ opacity: 0, y: 20 }}
                    whileInView={{ opacity: 1, y: 0 }}
                    viewport={{ once: true, margin: '-60px' }}
                    transition={{ duration: 0.5, ease: EASE_OUT_EXPO, delay: k * 0.08 }}
                    className="bg-[color:var(--card-bg)] border border-[color:var(--border-color)] rounded-2xl p-6 md:p-7 shadow-elevation-1"
                  >
                    <div className="flex items-center gap-4 mb-4">
                      <span
                        className={`relative w-12 h-12 rounded-2xl bg-gradient-to-br text-white flex items-center justify-center font-extrabold text-xl ${
                          step.tint === 'orange'
                            ? 'from-orange-500 to-orange-600'
                            : step.tint === 'indigo'
                              ? 'from-indigo-500 to-indigo-600'
                              : 'from-emerald-500 to-emerald-600'
                        }`}
                      >
                        {k + 1}
                      </span>
                      <Icon size={24} className={TINT_TEXT[step.tint]} />
                    </div>
                    <h3 className="text-lg font-bold mb-2 text-[color:var(--text-primary)]">
                      {t(`landing.${step.key}_title`)}
                    </h3>
                    <p className="text-[color:var(--text-secondary)] leading-relaxed text-sm">
                      {t(`landing.${step.key}_desc`)}
                    </p>
                  </motion.div>
                  <StaticScene index={k} />
                </article>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}

/** One step of the anchored rail, highlighted continuously by scroll. */
function StepRailItem({
  stepKey,
  icon: Icon,
  tint,
  index,
  progress,
  onActivate,
}: {
  stepKey: string;
  icon: typeof UserPlus;
  tint: StepTint;
  index: number;
  progress: MotionValue<number>;
  onActivate: () => void;
}) {
  const { t } = useTranslation();
  const inStart = index / 3 - 0.05;
  const inEnd = index / 3 + 0.03;
  const outStart = (index + 1) / 3 - 0.03;
  const outEnd = (index + 1) / 3 + 0.05;
  const opacity = useTransform(
    progress,
    [Math.max(inStart, 0), inEnd, outStart, Math.min(outEnd, 1)],
    index === 0 ? [1, 1, 1, 0.42] : index === 2 ? [0.42, 1, 1, 1] : [0.42, 1, 1, 0.42],
    { clamp: true },
  );
  const markerScale = useTransform(
    progress,
    [Math.max(inStart, 0), inEnd, outStart, Math.min(outEnd, 1)],
    index === 0 ? [1, 1, 1, 0.8] : index === 2 ? [0.8, 1, 1, 1] : [0.8, 1, 1, 0.8],
    { clamp: true },
  );

  return (
    <li>
      <motion.button
        type="button"
        onClick={onActivate}
        style={{ opacity }}
        className="w-full text-left flex items-start gap-4 rounded-2xl p-2 -m-2 hover:bg-[color:var(--bg-hover)]/50 transition-colors"
      >
        <span className="relative grid place-items-center shrink-0 mt-1">
          <motion.span
            style={{ scale: markerScale }}
            className={`grid place-items-center w-14 h-14 rounded-2xl text-white shadow-lg ${TINT_BG[tint]}`}
          >
            <span className="text-lg font-extrabold">{index + 1}</span>
          </motion.span>
          <span
            className={`absolute -bottom-1 -right-1 grid place-items-center w-6 h-6 rounded-full border-2 border-[color:var(--bg-primary)] bg-[color:var(--card-bg)] ${TINT_TEXT[tint]}`}
          >
            <Icon size={12} />
          </span>
        </span>
        <span>
          <span className="block font-bold text-base md:text-lg text-[color:var(--text-primary)]">
            {t(`landing.${stepKey}_title`)}
          </span>
          <span className="block text-sm text-[color:var(--text-secondary)] leading-relaxed mt-1">
            {t(`landing.${stepKey}_desc`)}
          </span>
        </span>
      </motion.button>
    </li>
  );
}
