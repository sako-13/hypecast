/**
 * ⚠️ TEST AUDIO — synthetic tones generated in the browser to exercise the playback
 * engine before the real backend is available. NOT speech, NOT AI output.
 *
 * Each segment gets a pip pattern whose pitch and pip rate follow its intensity
 * (steered) or a flat, even tone (neutral), so A/B switching is audibly obvious.
 * One clip is deliberately longer than its window to exercise the graceful cutoff.
 */
import type { Mode, Segment, SynthesizedSegment } from './types';

const RATE = 22050;

function encodeWav(samples: Float32Array): Blob {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const w = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); w(8, 'WAVE');
  w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, RATE, true); v.setUint32(28, RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s * 0x7fff, true);
  }
  return new Blob([buf], { type: 'audio/wav' });
}

function tone(seconds: number, intensity: number, mode: Mode): Float32Array {
  const n = Math.max(1, Math.floor(seconds * RATE));
  const out = new Float32Array(n);
  const freq = mode === 'steered' ? 260 + intensity * 520 : 330;
  const pipsPerSec = mode === 'steered' ? 2 + intensity * 8 : 3;
  const amp = mode === 'steered' ? 0.12 + intensity * 0.18 : 0.15;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const phase = (t * pipsPerSec) % 1;
    const env = phase < 0.6 ? Math.sin((phase / 0.6) * Math.PI) : 0;
    const edge = Math.min(1, t / 0.01, (seconds - t) / 0.02); // click-free edges
    out[i] = Math.sin(2 * Math.PI * freq * t) * env * amp * edge;
  }
  return out;
}

/** Builds test-tone "synthesized" tracks for both modes. Caller must revoke the URLs. */
export function buildTestTracks(segments: Segment[]): Record<Mode, SynthesizedSegment[]> {
  const make = (mode: Mode) =>
    segments.map((s, i) => {
      const span = s.end - s.start;
      // segment index 3 runs 60% long → must be cut off before the next segment
      const seconds = Math.max(0.2, i === 3 ? span * 1.6 : span * 0.85);
      const url = URL.createObjectURL(encodeWav(tone(seconds, s.intensity, mode)));
      return { ...s, audioUrl: url, duration: seconds };
    });
  return { steered: make('steered'), neutral: make('neutral') };
}

export function revokeTracks(tracks: Partial<Record<Mode, SynthesizedSegment[] | null>>) {
  Object.values(tracks).forEach((list) =>
    list?.forEach((s) => s.audioUrl?.startsWith('blob:') && URL.revokeObjectURL(s.audioUrl)),
  );
}
