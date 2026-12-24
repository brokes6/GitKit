import type { LaneBranch } from "./stackModel";

export type LaneMark = Pick<LaneBranch, "head" | "ahead" | "behind" | "current"> & { requested: boolean };

/** Keep the rail surge for completed actions. Other ref changes only move the tint. */
export function laneActivity(before: LaneMark | undefined, next: LaneMark) {
  if (!before) return null;
  const pulled = before.behind > 0 && next.behind === 0;
  const moved = before.head !== next.head;
  if (pulled || (moved && next.ahead >= before.ahead) || (!before.requested && next.requested)) return "surge";
  if (moved || before.ahead !== next.ahead || before.behind !== next.behind || (!before.current && next.current)) return "bloom";
  return null;
}

// Ease to rest at the crest and at both ends. Depth peaks first, so the
// color keeps drifting across the card as it starts its longer retreat.
function swell(time: number, crest: number) {
  const phase = time < crest ? time / crest : (1 - time) / (1 - crest);
  return (1 - Math.cos(Math.PI * phase)) / 2;
}

// Sample once, then let the compositor interpolate the transforms.
const WAVE_STEPS = 40;
const bloomWave = Array.from({ length: WAVE_STEPS + 1 }, (_, i) => {
  const time = i / WAVE_STEPS;
  const width = 1 + 1.45 * swell(time, 0.525);
  const depth = 1 + 1.35 * swell(time, 0.425);
  return { transform: `scale(${width}, ${depth})` };
});

export function playLaneBloom(lane: HTMLElement) {
  if (document.hidden || matchMedia(
    "(prefers-reduced-motion: reduce), (prefers-reduced-transparency: reduce), (forced-colors: active)",
  ).matches) return;
  const bloom = lane.querySelector<HTMLElement>(".lk-bloom");
  // Coalesce a checkout and the refresh that follows it.
  if (!bloom || bloom.getAnimations().length) return;
  bloom.animate(bloomWave, { duration: 3200 });
}
