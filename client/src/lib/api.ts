import type { Mode, Segment, SynthesizedSegment } from './types';

/**
 * Backend origin. Empty = same origin (Vite dev proxy locally, Vercel rewrites in production).
 * Set VITE_API_BASE=https://your-backend.example.com to call a separately hosted backend.
 */
export const API_BASE = (import.meta.env.VITE_API_BASE as string | undefined)?.replace(/\/$/, '') ?? '';
const api = (path: string) => `${API_BASE}${path}`;
/** audioUrl from the backend is relative to the backend origin. */
export const resolveAudio = (url: string) => (url?.startsWith('/') ? api(url) : url);

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function parse<T>(res: Response, label: string): Promise<T> {
  if (!res.ok) {
    let detail = '';
    try {
      const body = await res.json();
      detail = body?.error || body?.message || '';
    } catch {
      /* non-JSON body */
    }
    const msg =
      res.status === 404 || res.status === 502 || res.status === 503 || res.status === 504
        ? `${label}: ${detail || 'backend not reachable'} (HTTP ${res.status})`
        : `${label} failed (HTTP ${res.status})${detail ? `: ${detail}` : ''}`;
    throw new ApiError(msg, res.status);
  }
  return res.json() as Promise<T>;
}

function wrapNetwork(label: string, err: unknown): never {
  if (err instanceof ApiError) throw err;
  if (err instanceof DOMException && err.name === 'AbortError') throw err;
  throw new ApiError(`${label}: backend not reachable (${(err as Error)?.message ?? 'network error'})`, 0);
}

export function normalizeIntensity(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n / 100));
}

/**
 * hypecast.py sends integer intensity 0–100. Pick the scale once per response (not per value),
 * so a quiet moment with intensity 1 isn't misread as 100% on a 0–1 scale.
 */
function intensityScale(list: { intensity: unknown }[]): number {
  const vals = list.map((s) => Number(s.intensity)).filter(Number.isFinite);
  if (!vals.length) return 1;
  const max = Math.max(...vals);
  if (vals.every(Number.isInteger) || max > 10) return 100;
  return max > 1 ? 10 : 1;
}

function normalizeAll<T extends Segment>(list: T[]): T[] {
  const scale = intensityScale(list);
  return list.map((s, i) => ({ ...normalizeSegment(s, i), intensity: Math.max(0, Math.min(1, Number(s.intensity) / scale)) || 0 }));
}

function normalizeSegment<T extends Segment>(s: T, i: number): T {
  return {
    ...s,
    id: s.id ?? i,
    start: Number(s.start) || 0,
    end: Number(s.end) || Number(s.start) || 0,
    text: s.text ?? '',
    emotion: (s.emotion || 'neutral').toLowerCase(),
    intensity: normalizeIntensity(s.intensity),
    event: s.event || null,
  };
}

export interface AnalyzeProgress {
  phase: 'uploading' | 'processing';
  uploaded: number; // 0–1
}

/**
 * POST /api/analyze — multipart form field "video".
 * Uses XHR (not fetch) so we can report real upload progress.
 */
export interface AnalyzeResult {
  /** Normalized for display (intensity 0–1). */
  segments: Segment[];
  /** Exactly what the server returned — send THIS back to /api/synthesize (server validates strictly). */
  raw: unknown[];
}

export function analyzeVideo(
  file: File,
  signal?: AbortSignal,
  onProgress?: (p: AnalyzeProgress) => void,
): Promise<AnalyzeResult> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', api('/api/analyze'));
    xhr.responseType = 'text';
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress?.({ phase: 'uploading', uploaded: e.loaded / e.total });
    };
    xhr.upload.onload = () => onProgress?.({ phase: 'processing', uploaded: 1 });
    xhr.onload = () => {
      let body: { segments?: Segment[]; error?: string; message?: string } | null = null;
      try { body = JSON.parse(xhr.responseText); } catch { /* non-JSON */ }
      if (xhr.status < 200 || xhr.status >= 300) {
        const detail = body?.error || body?.message || '';
        const unreachable = [404, 502, 503, 504].includes(xhr.status);
        return reject(new ApiError(
          unreachable
            ? `Analyze: ${detail || 'backend not reachable'} (HTTP ${xhr.status})`
            : `Analyze failed (HTTP ${xhr.status})${detail ? `: ${detail}` : ''}`,
          xhr.status,
        ));
      }
      if (!Array.isArray(body?.segments)) return reject(new ApiError('Analyze returned no segments', 500));
      if (!body!.segments.length) return reject(new ApiError('The model found no discernible gameplay in this clip. Try a different clip.', 422));
      resolve({
        segments: normalizeAll(body!.segments).sort((a, b) => a.start - b.start),
        raw: body!.segments,
      });
    };
    xhr.onerror = () => reject(new ApiError('Analyze: backend not reachable (network error)', 0));
    xhr.ontimeout = () => reject(new ApiError('Analyze timed out', 0));
    if (signal) {
      if (signal.aborted) return reject(new DOMException('Aborted', 'AbortError'));
      signal.addEventListener('abort', () => { xhr.abort(); reject(new DOMException('Aborted', 'AbortError')); }, { once: true });
    }
    const form = new FormData();
    form.append('video', file);
    xhr.send(form);
    onProgress?.({ phase: 'uploading', uploaded: 0 });
  });
}

/** POST /api/synthesize — JSON { segments, mode }. */
export async function synthesizeSegments(
  segments: unknown[], // raw segments from /api/analyze, unmodified
  mode: Mode,
  signal?: AbortSignal,
): Promise<SynthesizedSegment[]> {
  let res: Response;
  try {
    res = await fetch(api('/api/synthesize'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ segments, mode }),
      signal,
    });
  } catch (e) {
    wrapNetwork('Synthesize', e);
  }
  const data = await parse<{ segments: SynthesizedSegment[] }>(res, 'Synthesize');
  if (!Array.isArray(data?.segments)) throw new ApiError('Synthesize returned no segments', 500);
  const normalized = normalizeAll(data.segments);
  return data.segments.map((s, i) => ({
    ...normalized[i],
    audioUrl: resolveAudio(s.audioUrl),
    duration: Number(s.duration) || 0,
  }));
}


/**
 * Display segments (intensity 0–1) → wire segments for /api/synthesize & /api/fit
 * (integer intensity 0–100). Used to re-synthesize lines returned by /api/fit;
 * initial synthesis passes the raw /api/analyze segments through unmodified.
 */
export function toWire(segments: Segment[]) {
  return segments.map(s => ({ ...s, intensity: Math.round(s.intensity * 100) }));
}

/** POST /api/fit — shorten lines that overran their window. Returns display segments (0–1). */
export async function fitScript(segments: Segment[], overruns: Record<string, number>, signal: AbortSignal) {
  const res = await fetch(api('/api/fit'), {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ segments: toWire(segments), overruns }), signal,
  });
  const data = await parse<{ segments: Segment[] }>(res, 'Timing repair');
  return normalizeAll(data.segments);
}

export interface BackendHealth {
  status: 'ok' | 'degraded';
  steering: boolean;
  geminiConfigured: boolean;
  voice?: string;
  model?: string;
}

/** GET /api/health — null when the backend is unreachable. */
export async function getHealth(signal?: AbortSignal): Promise<BackendHealth | null> {
  try {
    const res = await fetch(api('/api/health'), { signal });
    if (!res.ok) return null;
    return (await res.json()) as BackendHealth;
  } catch {
    return null;
  }
}

export interface DemoCache {
  generatedAt: string;
  segments: Segment[];
  raw: unknown[];
  synth: Record<Mode, SynthesizedSegment[]>;
}

/**
 * A cached REAL backend run for the presentation clip (written by scripts/cache-demo.mjs).
 * Used only when the uploaded file is byte-for-byte the same size and name as the cached clip.
 */
export async function loadDemoCache(file: File): Promise<DemoCache | null> {
  try {
    const res = await fetch(`/demo/cache/${encodeURIComponent(file.name)}.json`, { cache: 'no-store' });
    if (!res.ok || !res.headers.get('content-type')?.includes('json')) return null;
    const m = await res.json();
    if (m?.clip?.name !== file.name || m?.clip?.size !== file.size) return null;
    const toSynth = (list: SynthesizedSegment[]) => {
      const n = normalizeAll(list);
      return list.map((s, i) => ({ ...n[i], audioUrl: s.audioUrl, duration: Number(s.duration) || 0 }));
    };
    return {
      generatedAt: m.generatedAt,
      segments: normalizeAll(m.segments as Segment[]).sort((a, b) => a.start - b.start),
      raw: m.segments,
      synth: { steered: toSynth(m.synth.steered), neutral: toSynth(m.synth.neutral) },
    };
  } catch {
    return null;
  }
}
