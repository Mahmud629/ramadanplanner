"use client";

/**
 * Short feedback sounds made in the browser (no sound files): a soft tick when something is tapped,
 * and a small bright chime when something is completed. Turned on or off in Settings.
 */
let ctx: AudioContext | null = null;
let enabled = true;
let lastTick = 0;

export function setSoundOn(on: boolean) {
  enabled = on;
}

function audio() {
  try {
    if (!ctx) {
      const C = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!C) return null;
      ctx = new C();
    }
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    return ctx;
  } catch {
    return null;
  }
}

function tone(a: AudioContext, freq: number, at: number, dur: number, vol: number, type: OscillatorType = "sine", glideTo?: number) {
  const osc = a.createOscillator();
  const gain = a.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, at);
  if (glideTo) osc.frequency.exponentialRampToValueAtTime(glideTo, at + dur);
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(vol, at + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  osc.connect(gain).connect(a.destination);
  osc.start(at);
  osc.stop(at + dur + 0.02);
}

/** A soft wooden tick, for any tap on a checkbox or button. */
export function playTick() {
  if (!enabled) return;
  const now = performance.now();
  if (now - lastTick < 90) return; // one tick per tap, even when two handlers fire
  lastTick = now;
  const a = audio();
  if (!a) return;
  const t = a.currentTime + 0.005;
  tone(a, 1400, t, 0.06, 0.12, "triangle", 700);
}

/** A small bright chime when something is completed; a fuller one for bigger moments. */
export function playSuccess(big = false) {
  if (!enabled) return;
  const a = audio();
  if (!a) return;
  const t = a.currentTime + 0.05;
  const notes = big ? [587.33, 739.99, 880, 1174.66] : [880, 1318.51]; // D F# A D, or A E
  notes.forEach((f, i) => {
    tone(a, f, t + i * (big ? 0.11 : 0.09), big ? 1.1 : 0.7, big ? 0.13 : 0.11);
    tone(a, f * 2, t + i * (big ? 0.11 : 0.09), 0.25, 0.025);
  });
}
