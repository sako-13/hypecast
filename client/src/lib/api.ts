import type { Mode, Segment, SynthesizedSegment } from './types';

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
  if (n > 10) return Math.min(1, n / 100);
  if (n > 1) return Math.min(1, n / 10);
  return Math.max(0, n);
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

/** POST /api/analyze — multipart form field "video". */
export async function analyzeVideo(file: File, signal?: AbortSignal): Promise<Segment[]> {
  const form = new FormData();
  form.append('video', file);
  let res: Response;
  try {
    res = await fetch('/api/analyze', { method: 'POST', body: form, signal });
  } catch (e) {
    wrapNetwork('Analyze', e);
  }
  const data = await parse<{ segments: Segment[] }>(res, 'Analyze');
  if (!Array.isArray(data?.segments)) throw new ApiError('Analyze returned no segments', 500);
  return data.segments.map(normalizeSegment);
}

/** POST /api/synthesize — JSON { segments, mode }. */
export async function synthesizeSegments(
  segments: Segment[],
  mode: Mode,
  signal?: AbortSignal,
): Promise<SynthesizedSegment[]> {
  let res: Response;
  try {
    res = await fetch('/api/synthesize', {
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
  return data.segments.map((s, i) => ({
    ...normalizeSegment(s, i),
    audioUrl: s.audioUrl,
    duration: Number(s.duration) || 0,
  }));
}
