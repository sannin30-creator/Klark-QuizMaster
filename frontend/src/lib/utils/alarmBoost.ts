// The ticking sound of the timer (the last 5 seconds) must not get lost behind the music.
// The background music is NOT changed while the ticking plays. The ticking itself is amplified through a gain node with a limiter, so it can be louder than the 100% of a
//    plain <audio> element. The amplifier is attached only when the browser has already allowed sound in this window
//    (otherwise the element stays as it is, so it can never become silent).

export const ALARM_GAIN = 3;

let context: AudioContext | null = null;
const gains = new WeakMap<HTMLMediaElement, GainNode>();

export async function boostAlarm(element: HTMLMediaElement | null | undefined, gain = ALARM_GAIN): Promise<void> {
  if (!element) return;
  try {
    const existing = gains.get(element);
    if (existing) { existing.gain.value = gain; return; }
    if (!(navigator as any).userActivation?.hasBeenActive) return;
    const Ctor = window.AudioContext ?? (window as any).webkitAudioContext;
    if (!Ctor) return;
    context ??= new Ctor();
    if (context.state === "suspended") await context.resume();
    if (context.state !== "running") return;
    const source = context.createMediaElementSource(element);
    const amplifier = context.createGain();
    amplifier.gain.value = gain;
    const limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -4;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.1;
    source.connect(amplifier);
    amplifier.connect(limiter);
    limiter.connect(context.destination);
    gains.set(element, amplifier);
  } catch {
    // the element keeps playing in the usual way
  }
}
