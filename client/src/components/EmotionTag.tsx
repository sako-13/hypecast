import { emotionStyle, prettyEmotion } from '../lib/emotions';

export function EmotionTag({ emotion, size = 'sm' }: { emotion: string; size?: 'sm' | 'md' }) {
  const { color, icon: Icon } = emotionStyle(emotion);
  return (
    <span className={`emo-tag emo-${size}`} style={{ ['--emo' as string]: color }}>
      <Icon size={size === 'md' ? 12 : 10} strokeWidth={2.5} />
      {prettyEmotion(emotion)}
    </span>
  );
}
