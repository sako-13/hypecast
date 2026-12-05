import { useEffect, useMemo, useState } from 'react';
import { CommentaryEngine, type EngineState } from './engine';

export function useCommentaryEngine() {
  const engine = useMemo(() => new CommentaryEngine(), []);
  const [state, setState] = useState<EngineState>(() => engine.getState());
  useEffect(() => {
    const unsub = engine.subscribe(setState);
    if (import.meta.env.DEV) (window as unknown as { __hypecast: CommentaryEngine }).__hypecast = engine;
    return () => { unsub(); engine.detach(); };
  }, [engine]);
  return { engine, state };
}
