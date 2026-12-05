import type { Mode, Segment } from './types';

export function fmtTime(t: number): string {
  if (!Number.isFinite(t) || t < 0) t = 0;
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function fmtBytes(b: number): string {
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(0)} KB`;
  if (b < 1024 * 1024 * 1024) return `${(b / 1024 / 1024).toFixed(1)} MB`;
  return `${(b / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

const EMOTION_COLORS: Record<string, string> = {
  ecstatic: '#c6ff3d',
  excited: '#9dff5a',
  triumphant: '#c6ff3d',
  joyful: '#9dff5a',
  tense: '#ff9f3d',
  anxious: '#ff9f3d',
  building: '#3dc8ff',
  anticipation: '#3dc8ff',
  calm: '#7c8cff',
  disappointed: '#c07bff',
  sad: '#c07bff',
  frustrated: '#ff5d6c',
  angry: '#ff5d6c',
  neutral: '#7f8ba3',
};

export function emotionColor(emotion: string): string {
  const key = emotion?.toLowerCase?.() ?? 'neutral';
  if (EMOTION_COLORS[key]) return EMOTION_COLORS[key];
  let h = 0;
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) % 360;
  return `hsl(${h} 80% 62%)`;
}

const DIRECTIONS: Record<string, string> = {
  ecstatic: 'Full release — raise pitch and volume, elongate the key word, let it ring.',
  excited: 'Bright and quick, lifted energy, crisp emphasis on action verbs.',
  tense: 'Lean in — faster pace, clipped phrasing, hold the breath before the payoff.',
  building: 'Gradual rise in pace and pitch; anticipate without peaking.',
  calm: 'Relaxed, measured, conversational warmth.',
  disappointed: 'Drop the pitch, slower tail, audible sigh of what-might-have-been.',
  neutral: 'Even, informative delivery; no emotional colouring.',
};

export function emotionDirection(emotion: string, mode: Mode): string {
  if (mode === 'neutral') return DIRECTIONS.neutral;
  return DIRECTIONS[emotion?.toLowerCase?.()] ?? `Deliver with a ${emotion} tone, matched to on-field intensity.`;
}

/** Neutral mode flattens emotion/intensity for display unless backend supplied its own neutral segments. */
export function toDisplay(seg: Segment, mode: Mode): Segment {
  if (mode === 'steered') return seg;
  return { ...seg, emotion: 'neutral', intensity: 0.3 };
}
