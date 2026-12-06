/**
 * Plays the keyframe animation of theme decorations (position, size, opacity, rotation) in the game.
 *
 * The theme editor stores a timeline with keyframes per object, but the projectors only knew the simple
 * presets (float, drift, ...). Movement drawn on the timeline was saved with the theme and never shown in the
 * game. This module evaluates the keyframes with the same rules as the editor preview and plays them with the
 * Web Animations API. Position, size and rotation are expressed as a transform, so playback stays on the
 * compositor and does not force a layout on every frame (important on weak computers).
 */
import type { ThemeAnimatableProperty, ThemeDecoration, ThemeEasing, ThemeKeyframe, ThemeLayer, ThemeScreen } from "$lib/visualTheme";

const RENDERED: ThemeAnimatableProperty[] = ["x", "y", "width", "height", "opacity", "rotation"];
/** The editor preview loops over at least this long (see currentAnimationDurationMs in the editor). */
const MIN_TIMELINE_MS = 10000;

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

function easingValue(name: ThemeEasing | undefined, t: number): number {
  const x = clamp(t, 0, 1);
  if (name === "linear") return x;
  if (name === "ease-in") return x * x;
  if (name === "ease-out") return 1 - (1 - x) * (1 - x);
  return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
}

function valueAt(keys: ThemeKeyframe[], time: number, fallback: number, smoothness: number): number {
  if (!keys.length) return fallback;
  if (time < keys[0].time_ms) return fallback;
  if (time === keys[0].time_ms) return keys[0].value;
  const last = keys[keys.length - 1];
  if (time >= last.time_ms) return last.value;
  for (let i = 1; i < keys.length; i += 1) {
    const a = keys[i - 1];
    const b = keys[i];
    if (time <= b.time_ms) {
      const t = (time - a.time_ms) / Math.max(1, b.time_ms - a.time_ms);
      const eased = easingValue(b.easing ?? "ease-in-out", t);
      const blended = t + (eased - t) * clamp(smoothness / 100, 0, 1);
      return a.value + (b.value - a.value) * blended;
    }
  }
  return fallback;
}

function allKeyTimes(target: { keyframes?: ThemeDecoration["keyframes"] } | null | undefined): number[] {
  return Object.values(target?.keyframes ?? {}).flat().map((key) => Number((key as ThemeKeyframe)?.time_ms) || 0);
}

/** Length of the timeline of a whole screen: the longest key of any decoration or system layer, at least 10 s. */
export function screenTimelineMs(screen: ThemeScreen | null | undefined): number {
  const layers = (screen?.layers ?? []).filter((layer: ThemeLayer) => layer.kind !== "user");
  const times = [...(screen?.decorations ?? []), ...layers].flatMap((target) => allKeyTimes(target));
  return Math.max(MIN_TIMELINE_MS, ...times);
}

export function hasMotionKeys(decoration: ThemeDecoration | null | undefined): boolean {
  return RENDERED.some((property) => (decoration?.keyframes?.[property]?.length ?? 0) > 0);
}

export interface MotionParams { decoration: ThemeDecoration; timelineMs: number; }

function buildKeyframes(decoration: ThemeDecoration, timelineMs: number): Keyframe[] {
  const keys = decoration.keyframes ?? {};
  const smoothness = Number(decoration.smoothness ?? 50);
  const samples = clamp(Math.round(timelineMs / 50), 20, 600);
  const flip = decoration.flipX ? -1 : 1;
  const frames: Keyframe[] = [];
  for (let i = 0; i <= samples; i += 1) {
    const time = (timelineMs * i) / samples;
    const read = (property: ThemeAnimatableProperty, base: number) => valueAt((keys[property] ?? []) as ThemeKeyframe[], time, base, smoothness);
    const x = read("x", decoration.x);
    const y = read("y", decoration.y);
    const width = Math.max(0.01, read("width", decoration.width));
    const height = Math.max(0.01, read("height", decoration.height));
    const opacity = clamp(read("opacity", decoration.opacity), 0, 1);
    const rotation = read("rotation", decoration.rotation);
    frames.push({
      offset: i / samples,
      opacity: String(opacity),
      // Same function list in every frame, so the browser interpolates smoothly between samples.
      transform: `translate(-50%,-50%) translate(${(x - decoration.x).toFixed(3)}vw,${(y - decoration.y).toFixed(3)}vh) scaleX(${flip}) rotate(${rotation.toFixed(3)}deg) scale(${(width / Math.max(0.01, decoration.width)).toFixed(4)},${(height / Math.max(0.01, decoration.height)).toFixed(4)})`
    });
  }
  return frames;
}

/** Svelte action: plays the timeline of a decoration that has keyframes. */
export function decorationMotion(node: HTMLElement, params: MotionParams) {
  let animation: Animation | null = null;
  let current: MotionParams | null = null;

  function start(next: MotionParams) {
    // The same decoration on the same timeline keeps playing; restarting would make the movement jump.
    if (current && current.decoration === next.decoration && current.timelineMs === next.timelineMs) return;
    current = next;
    animation?.cancel();
    animation = null;
    if (!hasMotionKeys(next.decoration) || typeof node.animate !== "function") return;
    try {
      animation = node.animate(buildKeyframes(next.decoration, next.timelineMs), {
        duration: next.timelineMs,
        iterations: next.decoration.loop === false ? 1 : Infinity,
        fill: "both",
        easing: "linear"
      });
    } catch { animation = null; }
  }

  start(params);
  return {
    update(next: MotionParams) { start(next); },
    destroy() { animation?.cancel(); animation = null; }
  };
}
