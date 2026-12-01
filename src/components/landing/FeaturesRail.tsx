import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  motion,
  useScroll,
  useTransform,
  type MotionValue,
} from 'framer-motion';
import {
  BarChart3,
  Bot,
  Globe,
  MessageCircle,
  Package,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { Badge } from '../ui/Badge';
import { EASE_OUT_EXPO, useCinematicEnabled } from './scrollFX';
import { WordReveal, MeterFill } from './cinematic';
import { BrandOrb } from './BrandOrb';

/* ---------------------------------------------------------------------------
 * Features — a horizontal world crossed by vertical scroll.
 * Desktop keeps a sticky viewport and scrubs the card track sideways with
 * layered depth (drifting watermark, alternating card lanes, progress meter).
 * Small screens and reduced motion fall back to the calm stacked bento grid.
 * ------------------------------------------------------------------------- */

// ------------------ Tilt card (mouse-tracking, pointer devices) ------------------
const TiltCard: React.FC<{ children: React.ReactNode; className?: string }> = ({
  children,
  className = '',
}) => {
  const ref = useRef<HTMLDivElement>(null);
  const [tilt, setTilt] = useState({ rx: 0, ry: 0 });

  const onMove = (e: React.MouseEvent) => {
    const rect = ref.current?.getBoundingClientRect();
    if (!rect) return;
    const mx = (e.clientX - rect.left) / rect.width;
    const my = (e.clientY - rect.top) / rect.height;
    setTilt({ rx: (0.5 - my) * 8, ry: (mx - 0.5) * 8 });
  };

  return (
    <div
      ref={ref}
      onMouseMove={onMove}
      onMouseLeave={() => setTilt({ rx: 0, ry: 0 })}
      className={`transition-transform duration-200 ease-out [transform-style:preserve-3d] ${className}`}
      style={{ transform: `perspective(1200px) rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg)` }}
    >
      {children}
    </div>
  );
};

type FeatureKind =
  | 'ai-menu'
  | 'chatbot'
  | 'dashboard'
  | 'website'
  | 'whatsapp'
  | 'inventory'
  | 'orders';

interface FeatureSpec {
  kind: FeatureKind;
  wide?: boolean;
  tint: 'orange' | 'indigo' | 'emerald';
}

const FEATURES: FeatureSpec[] = [
  { kind: 'ai-menu', wide: true, tint: 'orange' },
  { kind: 'chatbot', tint: 'indigo' },
  { kind: 'dashboard', tint: 'emerald' },
  { kind: 'website', wide: true, tint: 'emerald' },
  { kind: 'whatsapp', tint: 'emerald' },
  { kind: 'inventory', tint: 'indigo' },
  { kind: 'orders', wide: true, tint: 'orange' },
];

function FeatureIcon({ kind, size = 22 }: { kind: FeatureKind; size?: number }) {
  switch (kind) {
    case 'ai-menu':
      return <Sparkles size={size} className="text-orange-500" />;
    case 'chatbot':
      return <Bot size={size} className="text-indigo-500" />;
    case 'dashboard':
      return <BarChart3 size={size} className="text-emerald-500" />;
    case 'website':
      return <Globe size={size} className="text-emerald-500" />;
    case 'whatsapp':
      return <MessageCircle size={size} className="text-emerald-500" />;
    case 'inventory':
      return <Package size={size} className="text-indigo-500" />;
    case 'orders':
      return <TrendingUp size={size} className="text-orange-500" />;
  }
}

const TINT_RING: Record<FeatureSpec['tint'], string> = {
  orange: 'bg-orange-500/15 ring-1 ring-orange-500/20',
  indigo: 'bg-indigo-500/15 ring-1 ring-indigo-500/20',
  emerald: 'bg-emerald-500/15 ring-1 ring-emerald-500/20',
};

const TINT_BORDER: Record<FeatureSpec['tint'], string> = {
  orange: 'hover:border-orange-500/50',
  indigo: 'hover:border-indigo-500/50',
  emerald: 'hover:border-emerald-500/50',
};

/** Card body shared by the horizontal rail and the stacked fallback grid. */
const FEATURE_KEYS: Record<FeatureKind, { title: string; desc: string }> = {
  'ai-menu': { title: 'landing.feature_ai_menu', desc: 'landing.feature_ai_menu_desc' },
  chatbot: { title: 'landing.feature_chatbot', desc: 'landing.feature_chatbot_desc' },
  dashboard: { title: 'landing.feature_dashboard', desc: 'landing.feature_dashboard_desc' },
  website: { title: 'landing.feature_website_training', desc: 'landing.feature_website_training_desc' },
  whatsapp: { title: 'landing.feature_whatsapp', desc: 'landing.feature_whatsapp_desc' },
  inventory: { title: 'landing.feature_inventory', desc: 'landing.feature_inventory_desc' },
  orders: { title: 'landing.feature_orders', desc: 'landing.feature_orders_desc' },
};

function FeatureCard({ spec }: { spec: FeatureSpec }) {
  const { t } = useTranslation();
  const keys = FEATURE_KEYS[spec.kind];
  const title = t(keys.title);
  const desc = t(keys.desc);
  const isHero = spec.kind === 'ai-menu' || spec.kind === 'website' || spec.kind === 'orders';

  return (
    <div
      className={`relative h-full flex flex-col rounded-3xl border border-[color:var(--border-color)] bg-[color:var(--card-bg)] ${TINT_BORDER[spec.tint]} group transition-colors overflow-hidden ${
        isHero ? 'p-8' : 'p-6 sm:p-7 lg:p-8'
      }`}
    >
      {spec.kind === 'ai-menu' && (
        <div className="absolute inset-0 opacity-30 bg-[radial-gradient(ellipse_at_top_right,rgba(249,115,22,0.25),transparent_55%)]" />
      )}
      {spec.kind === 'website' && (
        <div className="absolute inset-0 opacity-30 bg-[radial-gradient(ellipse_at_bottom_left,rgba(16,185,129,0.22),transparent_55%)]" />
      )}

      {isHero ? (
        <>
          <div className={`absolute top-6 right-6 p-4 ${TINT_RING[spec.tint]} rounded-2xl transition-transform duration-500 group-hover:scale-110 ${spec.kind === 'ai-menu' ? 'group-hover:rotate-12' : 'group-hover:-rotate-12'}`}>
            <FeatureIcon kind={spec.kind} size={28} />
          </div>
          <div className="relative z-10 flex flex-col h-full justify-end gap-3">
            {spec.kind !== 'orders' && (
              <Badge
                variant={spec.kind === 'ai-menu' ? 'accent' : 'success'}
                size="sm"
                className="w-fit"
              >
                {spec.kind === 'ai-menu' ? 'AI' : 'Automated'}
              </Badge>
            )}
            <h3 className={`font-bold text-[color:var(--text-primary)] ${isHero ? 'text-2xl md:text-3xl' : 'text-xl'}`}>
              {title}
            </h3>
            <p className="text-[color:var(--text-secondary)] leading-relaxed text-sm md:text-base">
              {desc}
            </p>
          </div>
        </>
      ) : (
        <>
          <div className={`w-12 h-12 rounded-2xl flex items-center justify-center mb-6 ${TINT_RING[spec.tint]} transition-transform group-hover:scale-110`}>
            <FeatureIcon kind={spec.kind} />
          </div>
          <h3 className="text-xl font-bold mb-3 text-[color:var(--text-primary)]">{title}</h3>
          <p className="text-[color:var(--text-secondary)] text-sm md:text-base leading-relaxed">{desc}</p>
        </>
      )}
    </div>
  );
}

/** One card on the rail: entrance reveal + alternating-lane scrub depth. */
function RailCard({
  spec,
  index,
  progress,
}: {
  spec: FeatureSpec;
  index: number;
  progress: MotionValue<number>;
}) {
  const lane = index % 2 === 0 ? 22 : -14;
  const y = useTransform(progress, [0, 1], [lane, -lane]);
  return (
    <motion.div
      className={`shrink-0 h-[330px] lg:h-[360px] ${spec.wide ? 'w-[min(30rem,78vw)]' : 'w-[min(23rem,70vw)]'}`}
      style={{ y }}
    >
      <motion.div
        className="h-full"
        initial={{ opacity: 0, y: 30 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, margin: '0px -8% 0px -8%' }}
        transition={{ duration: 0.55, ease: EASE_OUT_EXPO }}
      >
        <TiltCard className="h-full">
          <FeatureCard spec={spec} />
        </TiltCard>
      </motion.div>
    </motion.div>
  );
}

export function FeaturesRail() {
  const { t, i18n } = useTranslation();
  const horizontal = useCinematicEnabled();
  const rtl = i18n.dir() === 'rtl';

  const sectionRef = useRef<HTMLElement | null>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const [distance, setDistance] = useState(0);

  useEffect(() => {
    if (!horizontal) return;
    const el = trackRef.current;
    if (!el) return;
    const measure = () => setDistance(Math.max(0, el.scrollWidth - el.clientWidth));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [horizontal]);

  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ['start start', 'end end'],
  });

  const x = useTransform(scrollYProgress, [0.04, 0.96], [0, rtl ? distance : -distance]);
  const watermarkX = useTransform(scrollYProgress, [0, 1], [0, rtl ? -160 : 160]);

  const gridCards = (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-5 md:gap-6 lg:gap-8 auto-rows-[minmax(240px,auto)]">
      {FEATURES.map((spec, i) => (
        <motion.div
          key={spec.kind}
          className={spec.wide ? 'md:col-span-2 min-h-[260px]' : 'min-h-[240px]'}
          initial={{ opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: '-40px' }}
          transition={{ duration: 0.55, ease: EASE_OUT_EXPO, delay: (i % 3) * 0.07 }}
        >
          <TiltCard className="h-full">
            <FeatureCard spec={spec} />
          </TiltCard>
        </motion.div>
      ))}
    </div>
  );

  return (
    <section
      id="features"
      aria-labelledby="features-title"
      ref={sectionRef}
      className="relative"
      style={
        horizontal
          ? { height: distance > 0 ? `calc(100dvh + ${distance}px)` : '100dvh' }
          : undefined
      }
    >
      {horizontal ? (
        <div className="sticky top-0 h-[100dvh] flex flex-col justify-center overflow-hidden">
          {/* Watermark orb drifting against the track for depth */}
          <motion.div
            aria-hidden="true"
            className={`pointer-events-none absolute top-1/2 -translate-y-1/2 opacity-[0.09] ${rtl ? 'left-[4vw]' : 'right-[4vw]'}`}
            style={{ x: watermarkX }}
          >
            <BrandOrb size={520} tone="indigo" bubble={false} spin={false} />
          </motion.div>

          <div className="relative z-10 max-w-[1400px] w-full mx-auto px-6 md:px-12 mb-10 text-center">
            <Badge variant="ai" size="md" className="mb-4">
              <Sparkles size={12} /> {t('landing.features_eyebrow', 'Everything you need')}
            </Badge>
            <WordReveal
              as="h2"
              id="features-title"
              text={t('landing.features_title')}
              className="text-[clamp(2rem,5vw,3.5rem)] font-extrabold tracking-tight text-transparent bg-clip-text bg-gradient-to-r from-orange-500 via-orange-400 to-orange-500"
            />
          </div>

          <div ref={trackRef} className="relative z-10 w-full overflow-hidden">
            {/* Edge fades signal that the world continues beyond the viewport */}
            <div
              aria-hidden="true"
              className={`pointer-events-none absolute inset-y-0 z-10 w-24 from-[color:var(--bg-primary)] to-transparent ${
                rtl ? 'right-0 bg-gradient-to-l' : 'left-0 bg-gradient-to-r'
              }`}
            />
            <div
              aria-hidden="true"
              className={`pointer-events-none absolute inset-y-0 z-10 w-24 from-[color:var(--bg-primary)] to-transparent ${
                rtl ? 'left-0 bg-gradient-to-r' : 'right-0 bg-gradient-to-l'
              }`}
            />
            <motion.div
              className="flex gap-5 lg:gap-6 px-[7vw] will-change-transform"
              style={{ x }}
            >
              {FEATURES.map((spec, i) => (
                <RailCard key={spec.kind} spec={spec} index={i} progress={scrollYProgress} />
              ))}
              {/* Terminal spacer so the last card clears the viewport edge */}
              <div aria-hidden="true" className="shrink-0 w-[8vw]" />
            </motion.div>
          </div>

          {/* Rail progress meter — how far across the world you have travelled */}
          <div className="relative z-10 mx-auto mt-10 w-[min(24rem,60vw)] flex items-center gap-3">
            <MeterFill
              progress={scrollYProgress}
              start={0.04}
              end={0.96}
              className="h-1 flex-1 bg-[color:var(--border-color)]"
              fillClassName="bg-gradient-to-r from-orange-500 via-indigo-500 to-emerald-500"
              originX={rtl ? 1 : 0}
            />
          </div>
        </div>
      ) : (
        <div className="max-w-[1400px] mx-auto px-6 md:px-12 py-20 relative z-10" style={{ perspective: 1400 }}>
          <div className="text-center mb-14">
            <Badge variant="ai" size="md" className="mb-4">
              <Sparkles size={12} /> {t('landing.features_eyebrow', 'Everything you need')}
            </Badge>
            <WordReveal
              as="h2"
              id="features-title"
              text={t('landing.features_title')}
              className="text-[clamp(2rem,5vw,3.5rem)] font-extrabold tracking-tight text-transparent bg-clip-text bg-gradient-to-r from-orange-500 via-orange-400 to-orange-500"
            />
          </div>
          {gridCards}
        </div>
      )}
    </section>
  );
}
