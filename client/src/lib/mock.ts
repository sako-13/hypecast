/**
 * ⚠️ MOCK DATA — hand-written placeholder commentary for UI development only.
 * This is NOT output from any AI model and must always be labeled as mock in the UI.
 */
import type { Segment } from './types';

const MOCK_BASE: Segment[] = [
  { id: 'm1', start: 0, end: 5, text: 'And we are under way here — both sides feeling each other out in the opening exchanges.', emotion: 'calm', intensity: 0.25, event: 'Kickoff' },
  { id: 'm2', start: 5, end: 11, text: 'Patient build-up through the middle, switching it wide to the left flank…', emotion: 'building', intensity: 0.42, event: null },
  { id: 'm3', start: 11, end: 16, text: 'He skips past one, past two — he is into the box now!', emotion: 'tense', intensity: 0.72, event: 'Dribble' },
  { id: 'm4', start: 16, end: 21, text: 'SHOOTS — AND IT IS IN! WHAT A STRIKE! Top corner, the keeper had no chance!', emotion: 'ecstatic', intensity: 1.0, event: 'Goal' },
  { id: 'm5', start: 21, end: 27, text: 'The crowd is on its feet. That is a moment of pure individual brilliance.', emotion: 'excited', intensity: 0.82, event: 'Celebration' },
  { id: 'm6', start: 27, end: 33, text: 'Play restarts. The visitors need a response and they need it quickly.', emotion: 'neutral', intensity: 0.35, event: 'Restart' },
  { id: 'm7', start: 33, end: 39, text: 'Free kick in a dangerous position… this could be the equaliser…', emotion: 'tense', intensity: 0.68, event: 'Free kick' },
  { id: 'm8', start: 39, end: 44, text: 'Over the wall — and just wide! Agonisingly close, inches away.', emotion: 'disappointed', intensity: 0.58, event: 'Near miss' },
];

/** Returns mock segments scaled to fit the loaded video's duration. */
export function getMockSegments(videoDuration: number): Segment[] {
  const last = MOCK_BASE[MOCK_BASE.length - 1].end;
  const k = videoDuration > 0 ? videoDuration / last : 1;
  return MOCK_BASE.map((s) => ({ ...s, start: s.start * k, end: s.end * k }));
}
