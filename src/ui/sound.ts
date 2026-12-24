/** Sound for the buzzers: one oscillator for each, started at the first click or key press, as browsers require. */
const KEY = 'micro-lab.sound';

let enabled = localStorage.getItem(KEY) !== 'off';
let context: AudioContext | null = null;
const voices = new Map<string, { oscillator: OscillatorNode; gain: GainNode }>();

export const soundOn = (): boolean => enabled;

export function setSound(on: boolean): void {
  enabled = on;
  localStorage.setItem(KEY, on ? 'on' : 'off');
  if (!on) update(new Map());
}

function unlock(): void {
  if (!context) {
    try {
      context = new AudioContext();
    } catch {
      return;
    }
  }
  void context.resume();
}
window.addEventListener('pointerdown', unlock, { capture: true });
window.addEventListener('keydown', unlock, { capture: true });

/** Sounds each buzzer at its pitch (0: silent). Call it every frame. */
export function update(pitches: Map<string, number>): void {
  if (!context || context.state !== 'running') return;
  const now = context.currentTime;
  for (const [path, hertz] of pitches) {
    let voice = voices.get(path);
    if (!voice) {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = 'square';
      gain.gain.value = 0;
      oscillator.connect(gain).connect(context.destination);
      oscillator.start();
      voice = { oscillator, gain };
      voices.set(path, voice);
    }
    if (hertz > 0 && enabled) voice.oscillator.frequency.setTargetAtTime(hertz, now, 0.005);
    voice.gain.gain.setTargetAtTime(hertz > 0 && enabled ? 0.04 : 0, now, 0.01);
  }
  // A buzzer that is gone (another circuit) must not go on sounding, and its oscillator is let go once it is quiet.
  for (const [path, voice] of voices) {
    if (pitches.has(path)) continue;
    voice.gain.gain.setTargetAtTime(0, now, 0.01);
    voice.oscillator.stop(now + 0.1);
    voice.oscillator.onended = () => voice.gain.disconnect();
    voices.delete(path);
  }
}
