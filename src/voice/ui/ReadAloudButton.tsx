import { useEffect, useState } from 'react';
import { Loader2, RotateCcw, Square, Volume2, X } from 'lucide-react';
import { clearVoiceError, getVoiceState, speak, stopSpeaking, subscribeVoiceState, type VoiceState } from '../engine';
import { getVoice, subscribeVoiceSettings } from '../voices';

export function useVoiceState(): VoiceState {
  const [s, setS] = useState(getVoiceState);
  useEffect(() => subscribeVoiceState(setS), []);
  return s;
}

export function useVoiceSettingsTick(): void {
  const [, setTick] = useState(0);
  useEffect(() => subscribeVoiceSettings(() => setTick((t) => t + 1)), []);
}

/** Under a Game Master message: play or stop reading it aloud, with loading and error states. */
export function ReadAloudButton({ id, text }: { id: string; text: string }) {
  const state = useVoiceState();
  useVoiceSettingsTick();
  const voice = getVoice();
  const mine = state.key === id;

  if (mine && state.status === 'error') {
    return (
      <div role="alert" className="mt-1.5 rounded border border-red-500/30 bg-red-950/30 p-2 text-[11px] text-red-200 flex items-start gap-2">
        <span className="flex-1">{state.error}</span>
        <button type="button" onClick={() => void speak(text, voice, id)} className="shrink-0 inline-flex items-center gap-1 rounded bg-white/10 px-2 py-0.5 text-red-100 hover:bg-white/20">
          <RotateCcw className="w-3 h-3" /> Retry
        </button>
        <button type="button" onClick={clearVoiceError} aria-label="Dismiss" className="shrink-0 text-red-300 hover:text-red-100">
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  }

  const busy = mine && (state.status === 'loading' || state.status === 'speaking');
  const label =
    mine && state.status === 'loading'
      ? state.progress !== undefined && state.progress < 1
        ? `Getting ${voice.label}'s voice… ${Math.round(state.progress * 100)}%`
        : 'Starting…'
      : mine && state.status === 'speaking'
        ? 'Stop reading'
        : `Read aloud · ${voice.label}`;

  return (
    <button
      type="button"
      data-testid="read-aloud"
      onClick={() => (busy ? stopSpeaking() : void speak(text, voice, id))}
      aria-pressed={busy}
      className={`mt-1.5 mr-1.5 inline-flex items-center gap-1.5 rounded border px-2 py-1 text-[10px] ${
        busy ? 'border-amber-500/50 bg-amber-500/10 text-amber-200' : 'border-white/10 bg-white/5 text-slate-400 hover:border-amber-500/40 hover:text-amber-200'
      }`}
    >
      {mine && state.status === 'loading' ? (
        <Loader2 className="w-3 h-3 animate-spin" />
      ) : mine && state.status === 'speaking' ? (
        <Square className="w-3 h-3" />
      ) : (
        <Volume2 className="w-3 h-3" />
      )}
      {label}
    </button>
  );
}
