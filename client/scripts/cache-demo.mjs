// Runs the REAL backend once for a demo clip and caches the results locally, so the live
// presentation doesn't wait on Gemini / Deepgram. Usage:
//   node scripts/cache-demo.mjs public/demo/clip.mp4   (server must be running on :3001)
// Writes public/demo/cache/<clip>.json + public/demo/audio/*.wav (git-ignored).
import fs from 'node:fs/promises';
import path from 'node:path';

const API = process.env.HYPECAST_API || 'http://localhost:3001';
const clip = process.argv[2];
if (!clip) throw new Error('usage: node scripts/cache-demo.mjs <clip.mp4|webm>');
const outDir = path.resolve('public/demo');
await fs.mkdir(path.join(outDir, 'audio'), { recursive: true });

const buf = await fs.readFile(clip);
const name = path.basename(clip);
const type = name.endsWith('.webm') ? 'video/webm' : 'video/mp4';

const TRIES = Number(process.env.TRIES || 3);
async function post(url, init, tries = TRIES) {
  for (let i = 1; ; i++) {
    const res = await fetch(API + url, init);
    const body = await res.json().catch(() => ({}));
    if (res.ok) return body;
    console.warn(`${url} attempt ${i} → HTTP ${res.status}: ${body.error ?? ''}`);
    if (i >= tries) throw new Error(`${url} failed: ${body.error ?? res.status}`);
    await new Promise((r) => setTimeout(r, Math.min(20000, 2000 * i)));
  }
}

// Reuse a saved analysis so retries don't call Gemini again.
await fs.mkdir(path.join(outDir, 'cache'), { recursive: true });
const analysisFile = path.join(outDir, 'cache', `${name}.analysis.json`);
let segments;
try {
  segments = JSON.parse(await fs.readFile(analysisFile, 'utf8')).segments;
  console.log('reusing saved analysis');
} catch {
  console.time('analyze');
  const form = new FormData();
  form.append('video', new Blob([buf], { type }), name);
  ({ segments } = await post('/api/analyze', { method: 'POST', body: form }));
  console.timeEnd('analyze');
  await fs.writeFile(analysisFile, JSON.stringify({ segments }, null, 2));
}
console.log(`${segments.length} segments`);

const synth = {};
for (const mode of ['steered', 'neutral']) {
  console.time(mode);
  const out = await post('/api/synthesize', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ segments, mode }),
  });
  console.timeEnd(mode);
  synth[mode] = [];
  for (const s of out.segments) {
    const wav = Buffer.from(await (await fetch(API + s.audioUrl)).arrayBuffer());
    const file = path.basename(s.audioUrl);
    await fs.writeFile(path.join(outDir, 'audio', file), wav);
    synth[mode].push({ ...s, audioUrl: `/demo/audio/${file}` });
  }
}

const manifest = { generatedAt: new Date().toISOString(), clip: { name, size: buf.length }, segments, synth };
await fs.mkdir(path.join(outDir, 'cache'), { recursive: true });
const out = path.join(outDir, 'cache', `${name}.json`);
await fs.writeFile(out, JSON.stringify(manifest, null, 2));
console.log('cached →', out);
for (const s of segments) console.log(`${s.start.toFixed(1)}-${s.end.toFixed(1)} [${s.emotion} ${s.intensity}] ${s.event}: ${s.text}`);
