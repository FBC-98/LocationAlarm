// Generates assets/sounds/wakepoint_alarm.wav: a short, loopable chime pattern.
// Kept under 30 s so iOS also accepts it as a notification sound.
// Run: node scripts/generate-alarm-sound.mjs
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const RATE = 44100;
const samples = [];

function tone(freq, ms, gain = 0.6) {
  const n = Math.round((RATE * ms) / 1000);
  const attack = Math.round(RATE * 0.008);
  const release = Math.round(RATE * 0.06);
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    let env = 1;
    if (i < attack) env = i / attack;
    else if (i > n - release) env = (n - i) / release;
    // Fundamental + soft harmonics so it cuts through train noise without being harsh.
    const s =
      Math.sin(2 * Math.PI * freq * t) * 0.7 +
      Math.sin(2 * Math.PI * freq * 2 * t) * 0.2 +
      Math.sin(2 * Math.PI * freq * 3 * t) * 0.1;
    samples.push(s * env * gain);
  }
}
const silence = (ms) => {
  for (let i = 0; i < Math.round((RATE * ms) / 1000); i++) samples.push(0);
};

for (let r = 0; r < 2; r++) {
  tone(880, 160);
  silence(50);
  tone(1175, 160);
  silence(50);
  tone(1568, 260);
  silence(320);
}
silence(400);

const data = Buffer.alloc(samples.length * 2);
samples.forEach((s, i) => data.writeInt16LE(Math.max(-1, Math.min(1, s)) * 32767, i * 2));
const header = Buffer.alloc(44);
header.write('RIFF', 0);
header.writeUInt32LE(36 + data.length, 4);
header.write('WAVE', 8);
header.write('fmt ', 12);
header.writeUInt32LE(16, 16);
header.writeUInt16LE(1, 20); // PCM
header.writeUInt16LE(1, 22); // mono
header.writeUInt32LE(RATE, 24);
header.writeUInt32LE(RATE * 2, 28);
header.writeUInt16LE(2, 32);
header.writeUInt16LE(16, 34);
header.write('data', 36);
header.writeUInt32LE(data.length, 40);

const out = fileURLToPath(new URL('../assets/sounds/wakepoint_alarm.wav', import.meta.url));
writeFileSync(out, Buffer.concat([header, data]));
console.log(`wrote ${out} (${(samples.length / RATE).toFixed(2)} s)`);
