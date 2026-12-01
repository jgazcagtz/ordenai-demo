import { useEffect, useRef, useState } from 'react';
import {
  useReducedMotion,
  useScroll,
  useTransform,
  type MotionValue,
  type UseScrollOptions,
} from 'framer-motion';

/* ---------------------------------------------------------------------------
 * Motion vocabulary for the landing cinematic experience.
 * One shared system keeps easing, distances, stagger and depth coherent across
 * every scene. Scene transformation > section transition > component motion.
 * ------------------------------------------------------------------------- */

/** Triggered-animation easing: confident, premium, no bounce. */
export const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];

/** Duration (s) for triggered reveals. Scrubbed motion stays linear in scroll. */
export const REVEAL_DURATION = 0.7;

/** Seconds between word reveals in living-typography headings. */
export const WORD_STAGGER = 0.055;

/** Parallax travel distances (px over one full viewport pass of a section). */
export const PARALLAX_FAR = 90;
export const PARALLAX_MID = 55;
export const PARALLAX_NEAR = 26;

export type SectionOffset = UseScrollOptions['offset'];

/** Normalized 0→1 progress of an element travelling through the viewport. */
export function useSectionProgress<T extends HTMLElement = HTMLDivElement>(
  offset: SectionOffset = ['start end', 'end start'],
) {
  const ref = useRef<T | null>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset });
  return { ref, progress: scrollYProgress };
}

/** Depth plane: element drifts against scroll by ±distance over one pass. */
export function useParallax(distance: number, offset?: SectionOffset) {
  const reduced = useReducedMotion();
  const { ref, progress } = useSectionProgress(offset);
  const y = useTransform(progress, [0, 1], [distance, -distance]);
  return { ref, y: reduced ? undefined : y };
}

/** Map section progress onto a clamped 0→1 sub-range (a scene "phase"). */
export function usePhase(progress: MotionValue<number>, start: number, end: number) {
  return useTransform(progress, [start, end], [0, 1], { clamp: true });
}

/** Reactive media query. CSR-only app: initialize from matchMedia so the very
 *  first render already picks the right layout (no flash, no late reflow). */
export function useMediaQuery(query: string) {
  const [matches, setMatches] = useState(() =>
    typeof window !== 'undefined' && 'matchMedia' in window
      ? window.matchMedia(query).matches
      : false,
  );

  useEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setMatches(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [query]);

  return matches;
}

/** True when the visitor asked for reduced motion or the viewport is small. */
export function useCinematicEnabled() {
  const reduced = useReducedMotion();
  const roomy = useMediaQuery('(min-width: 1024px)');
  return !reduced && roomy;
}
