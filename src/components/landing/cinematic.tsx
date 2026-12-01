import React from 'react';
import {
  motion,
  useInView,
  useReducedMotion,
  useScroll,
  useTransform,
  type MotionValue,
} from 'framer-motion';
import {
  EASE_OUT_EXPO,
  PARALLAX_MID,
  REVEAL_DURATION,
  WORD_STAGGER,
  useParallax,
} from './scrollFX';

/* ---------------------------------------------------------------------------
 * Presentational primitives of the landing motion system.
 * All scrubbed motion writes transform/opacity only, so every piece stays on
 * the compositor and reverses deterministically with the scroll direction.
 * ------------------------------------------------------------------------- */

type RevealTag = 'h1' | 'h2' | 'h3' | 'p' | 'span' | 'div';

const REVEAL_TAGS = {
  h1: motion.h1,
  h2: motion.h2,
  h3: motion.h3,
  p: motion.p,
  span: motion.span,
  div: motion.div,
} as const;

interface WordRevealProps {
  text: string;
  as?: RevealTag;
  id?: string;
  className?: string;
  delay?: number;
  stagger?: number;
  once?: boolean;
  viewportMargin?: string;
}

/**
 * Living typography: masked word-by-word reveal.
 * The semantic string stays whole (aria-label) while the visual words rise
 * out of their masks, so accessibility, selection and CJK text keep working.
 */
export function WordReveal({
  text,
  as = 'h2',
  id,
  className = '',
  delay = 0,
  stagger = WORD_STAGGER,
  once = true,
  viewportMargin = '-60px',
}: WordRevealProps) {
  const reduced = useReducedMotion();
  const Tag = REVEAL_TAGS[as];

  if (reduced || !text.trim()) {
    const Plain = as;
    return <Plain id={id} className={className}>{text}</Plain>;
  }

  const words = text.split(' ');

  return (
    <Tag
      id={id}
      className={className}
      aria-label={text}
      initial="hidden"
      whileInView="visible"
      viewport={{ once, margin: viewportMargin }}
      variants={{
        hidden: {},
        visible: { transition: { staggerChildren: stagger, delayChildren: delay } },
      }}
    >
      {words.map((word, i) => (
        <React.Fragment key={`${word}-${i}`}>
          <span
            aria-hidden="true"
            className="inline-block overflow-hidden align-bottom pb-[0.12em] -mb-[0.12em]"
          >
            <motion.span
              className="inline-block"
              variants={{
                hidden: { y: '112%' },
                visible: {
                  y: '0%',
                  transition: { duration: REVEAL_DURATION, ease: EASE_OUT_EXPO },
                },
              }}
            >
              {word}
            </motion.span>
          </span>
          {/* Space lives in the parent flow: inside an inline-block it would collapse. */}
          {i < words.length - 1 ? ' ' : null}
        </React.Fragment>
      ))}
    </Tag>
  );
}

interface ParallaxProps {
  children: React.ReactNode;
  distance?: number;
  className?: string;
}

/** Depth plane wrapper: drifts against scroll at the given intensity. */
export function Parallax({ children, distance = PARALLAX_MID, className = '' }: ParallaxProps) {
  const { ref, y } = useParallax(distance);
  return (
    <motion.div ref={ref} style={{ y }} className={className}>
      {children}
    </motion.div>
  );
}

interface ProgressRingProps {
  /** Scrubbed 0→1 value, or omitted for a one-shot fill when scrolled into view. */
  progress?: MotionValue<number>;
  size?: number;
  stroke?: number;
  className?: string;
  children?: React.ReactNode;
}

/** Circular meter — the recurring ring geometry of the brand orb. */
export function ProgressRing({
  progress,
  size = 44,
  stroke = 3,
  className = '',
  children,
}: ProgressRingProps) {
  const ref = React.useRef<SVGSVGElement>(null);
  const inView = useInView(ref, { once: true, margin: '-40px' });
  const radius = (size - stroke * 2) / 2;

  return (
    <span className={`relative inline-grid place-items-center ${className}`}>
      <svg
        ref={ref}
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        aria-hidden="true"
        className="-rotate-90"
      >
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth={stroke}
          opacity={0.18}
        />
        <motion.circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth={stroke}
          strokeLinecap="round"
          style={progress ? { pathLength: progress } : undefined}
          {...(progress
            ? {}
            : {
                initial: { pathLength: 0 },
                animate: inView ? { pathLength: 1 } : undefined,
                transition: { duration: 1.4, ease: EASE_OUT_EXPO },
              })}
        />
      </svg>
      {children}
    </span>
  );
}

interface MeterFillProps {
  progress: MotionValue<number>;
  start?: number;
  end?: number;
  className?: string;
  fillClassName?: string;
  /** Which edge the fill grows from; flip for RTL. */
  originX?: number;
}

/** Linear meter fill scrubbed by scroll progress. */
export function MeterFill({
  progress,
  start = 0,
  end = 1,
  className = '',
  fillClassName = '',
  originX = 0,
}: MeterFillProps) {
  const scaleX = useTransform(progress, [start, end], [0, 1], { clamp: true });
  return (
    <div
      className={`overflow-hidden rounded-full ${className}`}
      role="presentation"
    >
      <motion.div
        className={`h-full w-full rounded-full ${fillClassName}`}
        style={{ scaleX, originX }}
      />
    </div>
  );
}

interface WorldLayerSpec {
  peak: number;
  css: string;
}

/** Narrative worlds the page passes through: dawn → intelligence → operations → night → home. */
const WORLD_LAYERS: WorldLayerSpec[] = [
  { peak: 0.05, css: 'radial-gradient(120% 90% at 50% 0%, rgba(249,115,22,0.16), transparent 62%)' },
  { peak: 0.4, css: 'radial-gradient(120% 90% at 50% 30%, rgba(99,102,241,0.15), transparent 62%)' },
  { peak: 0.62, css: 'radial-gradient(120% 95% at 50% 50%, rgba(16,185,129,0.13), transparent 62%)' },
  { peak: 0.8, css: 'radial-gradient(150% 120% at 50% 62%, rgba(49,46,129,0.16), transparent 72%)' },
  { peak: 0.96, css: 'radial-gradient(120% 90% at 50% 85%, rgba(249,115,22,0.15), transparent 62%)' },
];

function WorldLayer({ progress, peak, css }: WorldLayerSpec & { progress: MotionValue<number> }) {
  const opacity = useTransform(
    progress,
    [Math.max(peak - 0.17, -0.01), peak, Math.min(peak + 0.17, 1.01)],
    peak <= 0.06 ? [1, 1, 0] : [0, 1, 0],
    { clamp: true },
  );
  return (
    <motion.div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 -z-[9]"
      style={{ opacity, background: css }}
    />
  );
}

/**
 * World backdrop: fixed gradient planes that crossfade as the page travels
 * through its narrative worlds, giving continuity between sections.
 */
export function WorldBackdrop() {
  const reduced = useReducedMotion();
  const { scrollYProgress } = useScroll();
  if (reduced) return null;
  return (
    <>
      {WORLD_LAYERS.map((layer) => (
        <WorldLayer key={layer.peak} {...layer} progress={scrollYProgress} />
      ))}
    </>
  );
}
