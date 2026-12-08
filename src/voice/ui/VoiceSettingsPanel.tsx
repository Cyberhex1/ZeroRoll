import { Mic } from 'lucide-react';
import { useEffect, useState } from 'react';
import { applyVoiceVolume, kokoroConfig, speak, stopSpeaking, warmVoice } from '../engine';
import {
  ENGINE_INFO,
  VOICES,
  type VoiceMode,
  getVoice,
  getVoiceMode,
  getVoiceSpeed,
  getVoiceVolume,
  setVoice,
  setVoiceMode,
  setVoiceSpeed,
  setVoiceVolume
} from '../voices';
import { useVoiceSettingsTick, useVoiceState } from './ReadAloudButton';

const MODES: Array<{ id: VoiceMode; label: string; detail: string }> = [
  { id: 'auto', label: 'Read every reply', detail: 'Each new Game Master reply is read aloud as it arrives.' },
  { id: 'ask', label: 'Only when I press play', detail: 'A "Read aloud" button under each reply.' },
  { id: 'off', label: 'Off', detail: 'No voice and no button.' }
];

const SAMPLE = 'The lantern flickers as the door creaks open. Somewhere below, something is waiting for you.';

/** Settings for the read-aloud voice. Saved as soon as they change. */
export function VoiceSettingsPanel() {
  useVoiceSettingsTick();
  const state = useVoiceState();
  const mode = getVoiceMode();
  const voice = getVoice();
  const engine = ENGINE_INFO[voice.engine];
  const groups = [...new Set(VOICES.map((v) => v.group))];
  const previewKey = `preview:${voice.id}`;
  const [kokoroOnGpu, setKokoroOnGpu] = useState<boolean | null>(null);
  useEffect(() => {
    void kokoroConfig().then((c) => setKokoroOnGpu(c.device === 'webgpu'));
  }, []);
  // Once the voice is on, download and ready the chosen narrator in the background.
  useEffect(() => {
    if (mode !== 'off') warmVoice(voice);
  }, [mode, voice.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const previewing = state.key === previewKey && (state.status === 'loading' || state.status === 'speaking');

  return (
    <div className="p-3 rounded bg-[#0A0A0F] border border-white/10 space-y-2" data-testid="voice-settings">
      <h3 className="text-[10px] font-bold text-slate-400 font-mono uppercase tracking-wider flex items-center gap-2">
        <Mic className="w-3.5 h-3.5 text-amber-400" />
        Voice
      </h3>
      <p className="text-[11px] text-slate-400">
        A narrator reads the story aloud. The voices are free and run on this device, so the story text never leaves this device and no key is needed. The first time a voice engine is used, its model downloads once ({ENGINE_INFO.kokoro.label} {ENGINE_INFO.kokoro.download}, {ENGINE_INFO.phonon.label} {ENGINE_INFO.phonon.download}) and is kept by the browser.
      </p>

      <fieldset className="space-y-1">
        <legend className="sr-only">When to read aloud</legend>
        {MODES.map((m) => (
          <label key={m.id} className="flex items-start gap-2 text-xs text-slate-300 cursor-pointer">
            <input
              type="radio"
              name="voice-mode"
              checked={mode === m.id}
              onChange={() => {
                setVoiceMode(m.id);
                if (m.id === 'off') stopSpeaking();
              }}
              className="mt-0.5 accent-amber-500"
            />
            <span>
              <span className="font-semibold text-slate-200">{m.label}.</span> <span className="text-slate-400">{m.detail}</span>
            </span>
          </label>
        ))}
      </fieldset>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <label className="text-slate-400" htmlFor="voice-pick">Narrator</label>
        <select
          id="voice-pick"
          value={voice.id}
          onChange={(e) => {
            stopSpeaking();
            setVoice(e.target.value);
          }}
          className="w-full sm:w-auto max-w-full bg-[#111118] border border-white/10 rounded px-2 py-1 text-slate-200"
        >
          {groups.map((g) => (
            <optgroup key={g} label={g}>
              {VOICES.filter((v) => v.group === g).map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                  {v.accent ? ` · ${v.accent}` : ''} · {ENGINE_INFO[v.engine].label}
                  {v.engine === 'kokoro' && kokoroOnGpu === false ? ' (slower)' : ''}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <button
          type="button"
          data-testid="voice-preview"
          onClick={() => (previewing ? stopSpeaking() : void speak(SAMPLE, voice, previewKey))}
          className="rounded bg-white/5 px-2 py-1 text-[11px] text-slate-300 hover:bg-white/10"
        >
          {previewing ? (state.status === 'loading' ? (state.progress !== undefined && state.progress < 1 ? `Downloading… ${Math.round(state.progress * 100)}%` : 'Starting…') : 'Stop') : 'Hear this voice'}
        </button>
      </div>
      <p className="text-[11px] text-slate-500">
        {voice.feel}. {engine.label}: {engine.note}.
      </p>
      {voice.engine === 'kokoro' && kokoroOnGpu !== null && (
        <p className="text-[11px] text-slate-500" data-testid="kokoro-device">
          {kokoroOnGpu
            ? 'On this device Kokoro runs on the graphics card, so it starts quickly (the first download is bigger, about 330 MB).'
            : 'This browser has no graphics card access, so Kokoro runs on the processor and takes several seconds per sentence. Phonon voices start almost at once.'}
        </p>
      )}
      {state.key === previewKey && state.status === 'error' && <p role="alert" className="text-[11px] text-red-300">{state.error}</p>}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-400">
        <label className="flex items-center gap-2">
          Volume
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={getVoiceVolume()}
            onChange={(e) => {
              setVoiceVolume(Number(e.target.value));
              applyVoiceVolume();
            }}
            className="accent-amber-500"
          />
        </label>
        {voice.engine === 'kokoro' && (
          <label className="flex items-center gap-2">
            Speed
            <input type="range" min={0.7} max={1.4} step={0.05} value={getVoiceSpeed()} onChange={(e) => setVoiceSpeed(Number(e.target.value))} className="accent-amber-500" />
            <span className="w-9 font-mono">{getVoiceSpeed().toFixed(2)}×</span>
          </label>
        )}
      </div>
      <p className="text-[10px] text-slate-500">Music is turned down while the narrator speaks.</p>
    </div>
  );
}
