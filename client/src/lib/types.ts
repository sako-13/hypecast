export type Mode = 'steered' | 'neutral';

/** A commentary segment as returned by POST /api/analyze. */
export interface Segment {
  id: string | number;
  start: number; // seconds
  end: number; // seconds
  text: string;
  emotion: string;
  intensity: number; // expected 0–1 (normalized client-side if 0–10 / 0–100)
  event: string | null;
}

/** A segment as returned by POST /api/synthesize. */
export interface SynthesizedSegment extends Segment {
  audioUrl: string;
  duration: number;
}

/** Where the segments on screen came from. Mock is NEVER real AI output. */
export type DataSource = 'none' | 'live' | 'mock';

export type Status = 'idle' | 'analyzing' | 'synthesizing' | 'preloading' | 'ready' | 'error';

export interface LoadedVideo {
  file: File;
  url: string; // local object URL
  name: string;
  size: number;
}
