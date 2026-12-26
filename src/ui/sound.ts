/** Sound for the buzzers: one oscillator for each, started at the first click or key press, as browsers require. */
const KEY = 'micro-lab.sound';

let enabled = localStorage.getItem(KEY) !== 'off';
let context: AudioContext | null = null;
const voices = new Map<string, { oscillator: OscillatorNode; gain: GainNode; level: number; hissLevel: number; hiss?: { source: AudioBufferSourceNode; filter: BiquadFilterNode; gain: GainNode } }>();

/** Noise from a frequency up, for the pulses without order of a snare drum or a cymbal. */
function hissOf(audio: AudioContext) {
  const buffer = audio.createBuffer(1, audio.sampleRate, audio.sampleRate);
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
  const source = audio.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  const filter = audio.createBiquadFilter();
  filter.type = 'highpass';
  filter.Q.value = 0.7;
  const gain = audio.createGain();
  gain.gain.value = 0;
  source.connect(filter).connect(gain).connect(audio.destination);
  source.start();
  return { source, filter, gain };
}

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

/** Until when the sound is already arranged, in the time of the audio. */
let arranged = 0;
/** How far ahead of the speaker the sound is arranged, in seconds: a frame that comes late must not leave a hole. */
const AHEAD = 0.03;

/**
 * Sounds each buzzer at its pitch (0: silent), or as noise, as loud as `loudness` says (1 if it says nothing), for the next `ms`.
 * A frame of the page covers several calls: each one is arranged right after the one before, so a rhythm keeps its time however
 * the frames fall. Call it at least once a frame.
 */
export function update(pitches: Map<string, number>, noises: Set<string> = new Set(), loudness: Map<string, number> = new Map(), ms = 0): void {
  if (!context || context.state !== 'running') return;
  if (!pitches.size && !voices.size) return;
  const soon = context.currentTime;
  // It fell behind (a slow frame, a pause) or ran too far ahead: start again from here.
  if (arranged < soon || arranged > soon + 0.15) arranged = soon + AHEAD;
  const now = arranged;
  arranged += ms / 1000;
  for (const [path, hertz] of pitches) {
    let voice = voices.get(path);
    if (!voice) {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = 'square';
      gain.gain.value = 0;
      oscillator.connect(gain).connect(context.destination);
      oscillator.start();
      voice = { oscillator, gain, level: 0, hissLevel: 0 };
      voices.set(path, voice);
    }
    const hiss = noises.has(path) && enabled;
    const loud = loudness.get(path) ?? 1;
    if (hiss) {
      voice.hiss ??= hissOf(context);
      voice.hiss.filter.frequency.setTargetAtTime(Math.min(hertz * 0.7, 12000), now, 0.002);
    }
    // It starts at once, as a stroke does, and fades smoothly.
    const hissLevel = hiss ? 0.11 * loud : 0;
    if (hissLevel !== voice.hissLevel) voice.hiss?.gain.gain.setTargetAtTime(hissLevel, now, hissLevel > voice.hissLevel ? 0.001 : 0.005);
    voice.hissLevel = hissLevel;
    const level = hertz > 0 && enabled && !hiss ? 0.04 * loud : 0;
    if (level) voice.oscillator.frequency.setTargetAtTime(hertz, now, voice.level ? 0.005 : 0.0005);
    if (level !== voice.level) voice.gain.gain.setTargetAtTime(level, now, hiss ? 0.002 : 0.005);
    voice.level = level;
  }
  // A buzzer that is gone (another circuit) must not go on sounding, and its oscillator is let go once it is quiet.
  for (const [path, voice] of voices) {
    if (pitches.has(path)) continue;
    voice.gain.gain.setTargetAtTime(0, now, 0.01);
    voice.oscillator.stop(now + 0.1);
    voice.hiss?.gain.gain.setTargetAtTime(0, now, 0.01);
    voice.hiss?.source.stop(now + 0.1);
    voice.oscillator.onended = () => {
      voice.gain.disconnect();
      voice.hiss?.gain.disconnect();
    };
    voices.delete(path);
  }
}
