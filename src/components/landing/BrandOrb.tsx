import { MessageCircle, UtensilsCrossed } from 'lucide-react';

/* ---------------------------------------------------------------------------
 * BrandOrb — the recurring OrdenAI motif.
 * The logo geometry (orange orb + utensils mark + orbit ring + chat satellite)
 * reappears through the page and transforms into each world's key object:
 * the agent avatar, the plate, the order pipeline node and the finale emblem.
 * Pure HTML/CSS so it stays crisp at any size and animates on the compositor.
 * ------------------------------------------------------------------------- */

type OrbTone = 'orange' | 'indigo' | 'emerald' | 'night';

const TONE_STYLE: Record<OrbTone, string> = {
  orange: 'var(--accent-gradient)',
  indigo: 'var(--ai-gradient)',
  emerald: 'var(--emerald-gradient)',
  night: 'linear-gradient(135deg, #1e293b 0%, #312e81 100%)',
};

const TONE_RING: Record<OrbTone, string> = {
  orange: 'rgba(249,115,22,0.5)',
  indigo: 'rgba(99,102,241,0.5)',
  emerald: 'rgba(16,185,129,0.5)',
  night: 'rgba(148,163,184,0.45)',
};

export interface BrandOrbProps {
  /** Diameter in px of the core disc. */
  size?: number;
  tone?: OrbTone;
  /** Show the orbiting chat satellite — the "orders arrive" story beat. */
  bubble?: boolean;
  /** Slow orbit rotation for hero-scale appearances. */
  spin?: boolean;
  className?: string;
}

export function BrandOrb({
  size = 96,
  tone = 'orange',
  bubble = true,
  spin = true,
  className = '',
}: BrandOrbProps) {
  const satellite = Math.max(size * 0.3, 14);

  return (
    <span
      aria-hidden="true"
      className={`relative inline-grid place-items-center select-none ${className}`}
      style={{ width: size, height: size }}
    >
      {/* Orbit ring */}
      <span
        className={`absolute rounded-full border-2 border-dashed ${spin ? 'orb-orbit' : ''}`}
        style={{
          inset: 0,
          borderColor: TONE_RING[tone],
          maskImage: 'radial-gradient(circle, transparent 78%, black 79%)',
          WebkitMaskImage: 'radial-gradient(circle, transparent 78%, black 79%)',
        }}
      />
      {/* Core disc */}
      <span
        className="absolute rounded-full grid place-items-center text-white"
        style={{
          width: size * 0.56,
          height: size * 0.56,
          background: TONE_STYLE[tone],
          boxShadow: '0 18px 45px -12px rgba(249,115,22,0.45)',
        }}
      >
        <UtensilsCrossed
          size={size * 0.26}
          strokeWidth={2.4}
          style={{ filter: 'drop-shadow(0 2px 6px rgba(0,0,0,0.25))' }}
        />
      </span>
      {/* Chat satellite orbiting the plate */}
      {bubble && (
        <span className={`absolute inset-0 ${spin ? 'orb-satellite' : ''}`} aria-hidden="true">
          <span
            className={`absolute top-0 right-0 grid place-items-center rounded-[30%] border-2 bg-[color:var(--card-bg)] text-[color:var(--accent-color)] ${spin ? 'orb-satellite-inner' : ''}`}
            style={{
              width: satellite,
              height: satellite,
              borderColor: TONE_RING[tone],
              boxShadow: '0 6px 18px -6px rgba(15,23,42,0.35)',
            }}
          >
            <MessageCircle size={satellite * 0.55} strokeWidth={2.4} />
          </span>
        </span>
      )}
    </span>
  );
}
