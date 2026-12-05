/**
 * Emotion → visual tag. The backend may return either HypeCast's commentary labels
 * (calm, analytical, anticipation, excited, explosive, surprised, disappointed) or raw
 * Deepgram steering dial names (excited, amazed, serene, frustrated, …). Both map to a
 * family that drives colour + icon; the tag always shows the label the backend sent.
 */
import {
  Brain, CloudRain, Flame, Hourglass, PartyPopper, Sparkle, Waves, Zap, type LucideIcon,
} from 'lucide-react';

export type EmotionFamily =
  | 'calm' | 'analytical' | 'anticipation' | 'excited' | 'explosive' | 'surprised' | 'disappointed' | 'neutral';

interface FamilyStyle { label: string; color: string; icon: LucideIcon }

export const FAMILIES: Record<EmotionFamily, FamilyStyle> = {
  calm: { label: 'Calm', color: '#7c8cff', icon: Waves },
  analytical: { label: 'Analytical', color: '#4fc3f7', icon: Brain },
  anticipation: { label: 'Anticipation', color: '#ffb020', icon: Hourglass },
  excited: { label: 'Excited', color: '#c6ff3d', icon: Zap },
  explosive: { label: 'Explosive', color: '#ff5b3d', icon: Flame },
  surprised: { label: 'Surprised', color: '#ff6bd6', icon: Sparkle },
  disappointed: { label: 'Disappointed', color: '#a07bff', icon: CloudRain },
  neutral: { label: 'Neutral', color: '#8fa3c7', icon: PartyPopper },
};

const ALIASES: Record<string, EmotionFamily> = {
  // HypeCast labels
  calm: 'calm', analytical: 'analytical', anticipation: 'anticipation', excited: 'excited',
  urgent: 'excited', celebration: 'explosive', aftermath: 'calm',
  explosive: 'explosive', surprised: 'surprised', disappointed: 'disappointed', neutral: 'neutral',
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
  excited: 'Bright and lifted — quick energy, punch the action verbs.',
  explosive: 'Full release — maximum energy, elongate the key word and let it ring.',
  surprised: 'Sudden lift — a beat of disbelief, then the reaction.',
  disappointed: 'Slower and sympathetic, with a trace of frustration at the missed chance.',
  neutral: 'Even, informative delivery with no emotional colouring.',
};

export function deliveryNote(emotion: string, steered: boolean): string {
  return steered ? DIRECTIONS[emotionFamily(emotion)] : DIRECTIONS.neutral;
}
