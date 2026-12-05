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
  return Math.max(0, Math.min(1, n / 100));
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
export function analyzeVideo(
  file: File,
  signal?: AbortSignal,
  onProgress?: (p: AnalyzeProgress) => void,
): Promise<Segment[]> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/analyze');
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
      if (!body!.segments.length) return reject(new ApiError('Analysis found no commentary moments in this clip', 422));
      resolve(body!.segments.map(normalizeSegment).sort((a, b) => a.start - b.start));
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
  segments: Segment[],
  mode: Mode,
  signal?: AbortSignal,
): Promise<SynthesizedSegment[]> {
  let res: Response;
  try {
    res = await fetch('/api/synthesize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ segments: toWire(segments), mode }),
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

function toWire(segments: Segment[]) {
  return segments.map(s => ({ ...s, intensity: Math.round(s.intensity * 100) }));
}

export async function fitScript(segments: Segment[], overruns: Record<string, number>, signal: AbortSignal) {
  const res = await fetch('/api/fit', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ segments: toWire(segments), overruns }), signal,
  });
  const data = await parse<{ segments: Segment[] }>(res, 'Timing repair');
  return data.segments.map(normalizeSegment);
}
