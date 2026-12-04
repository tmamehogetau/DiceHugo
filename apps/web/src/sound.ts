/**
 * 効果音は WebAudio で合成する。音声ファイルを持たないので、ビルドも配信も増えない。
 */
let ctx: AudioContext | null = null;
let muted = localStorage.getItem("dh.mute") === "1";
let noise: AudioBuffer | null = null;

export function isMuted(): boolean {
  return muted;
}

export function setMuted(value: boolean): void {
  muted = value;
  localStorage.setItem("dh.mute", value ? "1" : "0");
}

function audio(): AudioContext | null {
  if (muted) return null;
  if (!ctx) {
    try {
      ctx = new AudioContext();
    } catch {
      return null;
    }
  }
  if (ctx.state === "suspended") void ctx.resume();
  return ctx;
}

function noiseBuffer(ac: AudioContext): AudioBuffer {
  if (noise) return noise;
  const length = Math.floor(ac.sampleRate * 1.2);
  const buffer = ac.createBuffer(1, length, ac.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
  noise = buffer;
  return buffer;
}

/** ダイスが転がる音。短いノイズを包んで、粒状のクリックを混ぜる。 */
export function playRattle(duration = 0.55): void {
  const ac = audio();
  if (!ac) return;
  const source = ac.createBufferSource();
  source.buffer = noiseBuffer(ac);
  const filter = ac.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.value = 2600;
  filter.Q.value = 1.2;
  const gain = ac.createGain();
  const now = ac.currentTime;
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.32, now + 0.05);
  gain.gain.exponentialRampToValueAtTime(0.12, now + duration * 0.7);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  source.connect(filter).connect(gain).connect(ac.destination);
  source.start(now);
  source.stop(now + duration + 0.05);
}

/** 着地のカチッ。 */
export function playClack(): void {
  const ac = audio();
  if (!ac) return;
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  const now = ac.currentTime;
  osc.type = "square";
  osc.frequency.setValueAtTime(1400, now);
  osc.frequency.exponentialRampToValueAtTime(420, now + 0.06);
  gain.gain.setValueAtTime(0.18, now);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.08);
  osc.connect(gain).connect(ac.destination);
  osc.start(now);
  osc.stop(now + 0.09);
}

/** 制圧。上がる二音。 */
export function playConquer(): void {
  const ac = audio();
  if (!ac) return;
  const now = ac.currentTime;
  [660, 990].forEach((freq, index) => {
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = "triangle";
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, now + index * 0.09);
    gain.gain.exponentialRampToValueAtTime(0.16, now + index * 0.09 + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + index * 0.09 + 0.22);
    osc.connect(gain).connect(ac.destination);
    osc.start(now + index * 0.09);
    osc.stop(now + index * 0.09 + 0.25);
  });
}

/** 敗退。下がる一音。 */
export function playDefeat(): void {
  const ac = audio();
  if (!ac) return;
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  const now = ac.currentTime;
  osc.type = "sine";
  osc.frequency.setValueAtTime(320, now);
  osc.frequency.exponentialRampToValueAtTime(150, now + 0.28);
  gain.gain.setValueAtTime(0.14, now);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.3);
  osc.connect(gain).connect(ac.destination);
  osc.start(now);
  osc.stop(now + 0.32);
}

/** ターンオーバー。ざわつく和音。 */
export function playTurnover(): void {
  const ac = audio();
  if (!ac) return;
  const now = ac.currentTime;
  [392, 554, 740].forEach((freq, index) => {
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.linearRampToValueAtTime(freq * 0.75, now + 0.5);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.07, now + 0.08);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.6);
    osc.connect(gain).connect(ac.destination);
    osc.start(now + index * 0.04);
    osc.stop(now + 0.65);
  });
}

/** 得点。きらっとした三音。 */
export function playScore(): void {
  const ac = audio();
  if (!ac) return;
  const now = ac.currentTime;
  [523, 659, 784].forEach((freq, index) => {
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = "sine";
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, now + index * 0.08);
    gain.gain.exponentialRampToValueAtTime(0.12, now + index * 0.08 + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + index * 0.08 + 0.3);
    osc.connect(gain).connect(ac.destination);
    osc.start(now + index * 0.08);
    osc.stop(now + index * 0.08 + 0.32);
  });
}
