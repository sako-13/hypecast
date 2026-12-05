/**
 * Emotion → visual tag. The backend may return either HypeCast's commentary labels
 * (calm, analytical, anticipation, excited, explosive, surprised, disappointed) or raw
 * Deepgram steering dial names (excited, amazed, serene, frustrated, …). Both map to a
 * family that drives colour + icon; the tag always shows the label the backend sent.
 */
import {
  Brain, CloudRain, Flame, Hourglass, PartyPopper, Siren, Sparkle, Waves, Wind, Zap, type LucideIcon,
} from 'lucide-react';

export type EmotionFamily =
  | 'calm' | 'analytical' | 'anticipation' | 'urgent' | 'celebration' | 'aftermath'
  | 'excited' | 'explosive' | 'surprised' | 'disappointed' | 'neutral';

interface FamilyStyle { label: string; color: string; icon: LucideIcon }

export const FAMILIES: Record<EmotionFamily, FamilyStyle> = {
  calm: { label: 'Calm', color: '#7c8cff', icon: Waves },
  analytical: { label: 'Analytical', color: '#4fc3f7', icon: Brain },
  anticipation: { label: 'Anticipation', color: '#ffb020', icon: Hourglass },
  urgent: { label: 'Urgent', color: '#ff8a3d', icon: Siren },
  celebration: { label: 'Celebration', color: '#c6ff3d', icon: PartyPopper },
  aftermath: { label: 'Aftermath', color: '#5fd4c4', icon: Wind },
  excited: { label: 'Excited', color: '#9dff5a', icon: Zap },
  explosive: { label: 'Explosive', color: '#ff5b3d', icon: Flame },
  surprised: { label: 'Surprised', color: '#ff6bd6', icon: Sparkle },
  disappointed: { label: 'Disappointed', color: '#a07bff', icon: CloudRain },
  neutral: { label: 'Neutral', color: '#8fa3c7', icon: Sparkle },
};

const ALIASES: Record<string, EmotionFamily> = {
  // HypeCast backend labels (hypecast.py Segment.emotion)
  calm: 'calm', analytical: 'analytical', anticipation: 'anticipation', urgent: 'urgent',
  celebration: 'celebration', aftermath: 'aftermath', disappointed: 'disappointed',
  // other commentary labels
  excited: 'excited',
  explosive: 'explosive', surprised: 'surprised', neutral: 'neutral',
  // common synonyms
  tense: 'anticipation', building: 'anticipation', suspense: 'anticipation', ecstatic: 'explosive',
  triumphant: 'explosive', hype: 'explosive', shocked: 'surprised', sad: 'disappointed',
  // Deepgram steering emotion dials
  serene: 'calm', serene_wow: 'calm', tired: 'calm', whisper: 'calm', whisper_wow: 'calm',
  sympathetic: 'calm', affectionate: 'calm', playful_chill: 'calm',
  confident: 'analytical', enunciate: 'analytical', skeptical: 'analytical', curious: 'analytical',
  panicked: 'anticipation', terrified: 'anticipation', nervous: 'anticipation',
  enthusiastic: 'excited', joyful: 'excited', playful_animated: 'excited', humorous: 'excited',
  elated: 'explosive', aggressive: 'explosive', angry: 'explosive', angry_wow: 'explosive',
  amazed: 'surprised', laugh_wow: 'surprised',
  frustrated: 'disappointed', apologetic: 'disappointed', sarcastic: 'disappointed',
};

export function emotionFamily(emotion: string | null | undefined): EmotionFamily {
  const key = (emotion ?? '').toLowerCase().trim().replace(/[\s-]+/g, '_');
  return ALIASES[key] ?? 'neutral';
}

export function emotionStyle(emotion: string | null | undefined): FamilyStyle {
  return FAMILIES[emotionFamily(emotion)];
}

export function prettyEmotion(emotion: string): string {
  return emotion.replace(/_/g, ' ');
}

const DIRECTIONS: Record<EmotionFamily, string> = {
  calm: 'Relaxed and measured — conversational warmth, unhurried pace.',
  analytical: 'Clear and confident — crisp enunciation, explain the play.',
  anticipation: 'Lean in — quicker pace, clipped phrasing, hold the breath before the payoff.',
  urgent: 'Quick and pressing — rising pace, clipped words, the play is happening now.',
  celebration: 'Full release — elated, big and ringing, let the moment breathe.',
  aftermath: 'Warm come-down — upbeat reflection, energy easing off.',
  excited: 'Bright and lifted — quick energy, punch the action verbs.',
  explosive: 'Full release — maximum energy, elongate the key word and let it ring.',
  surprised: 'Sudden lift — a beat of disbelief, then the reaction.',
  disappointed: 'Slower and sympathetic, with a trace of frustration at the missed chance.',
  neutral: 'Even, informative delivery with no emotional colouring.',
};

export function deliveryNote(emotion: string, steered: boolean): string {
  return steered ? DIRECTIONS[emotionFamily(emotion)] : DIRECTIONS.neutral;
}

/**
 * Display mirror of hypecast.py PROFILES performance_plan(): the primary dial per emotion
 * with gain = 0.47 + 0.53 * intensity. The backend also applies a secondary dial, a pace
 * target, and smoothing between connected segments, so this is the lead dial only.
 * Neutral/unknown sends no dials.
 */
const BACKEND_DIALS: Record<string, string> = {
  calm: 'serene', analytical: 'confident', anticipation: 'curious', urgent: 'excited',
  surprised: 'amazed', celebration: 'elated', disappointed: 'frustrated', aftermath: 'serene',
};

export function steeringDial(emotion: string, intensity01: number): { dial: string; gain: number } | null {
  const dial = BACKEND_DIALS[emotion?.toLowerCase?.()];
  if (!dial) return null;
  return { dial, gain: Math.round((0.47 + 0.53 * intensity01) * 100) / 100 };
}
