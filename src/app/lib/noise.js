// Shop noise for demos. Synthetic by default; a real recording can be loaded instead.
let ctx = null;
let gain = null;
let level = 0.4;

export const isNoisePlaying = () => Boolean(ctx);

export function setNoiseLevel(value) {
  level = value;
  if (gain) gain.gain.value = value;
}

export function stopNoise() {
  ctx?.close().catch(() => {});
  ctx = null;
  gain = null;
}

function loop(buffer, out) {
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.loop = true;
  src.connect(out);
  src.start();
}

function synthetic() {
  const rate = ctx.sampleRate;
  const buffer = ctx.createBuffer(1, rate * 6, rate);
  const data = buffer.getChannelData(0);
  let rumble = 0;
  for (let i = 0; i < data.length; i += 1) {
    const s = i / rate;
    const white = Math.random() * 2 - 1;
    rumble = (rumble + 0.02 * white) / 1.02;                       // traffic
    const crowd = white * 0.12 * (0.6 + 0.4 * Math.sin(s * 9));    // chatter-like swell
    const mixer = s % 6 > 4 ? 0.25 * ((s * 180) % 1 - 0.5) + white * 0.15 : 0; // 2s burst
    data[i] = rumble * 2.5 + crowd + mixer;
  }
  return buffer;
}

export async function startNoise(file = null) {
  stopNoise();
  const mine = new AudioContext();
  ctx = mine;
  gain = mine.createGain();
  gain.gain.value = level;
  gain.connect(mine.destination);
  const buffer = file ? await mine.decodeAudioData(await file.arrayBuffer()) : synthetic();
  if (ctx === mine) loop(buffer, gain);
}
