import React, { useState } from 'react';
import { Feather } from 'lucide-react';
import { NARRATION_STYLES, NarrationStyle, getNarrationStyle, setNarrationStyle } from '../ai/samplers';

/** Item 9: how adventurous the narrator's wording is. Local models also get their own sampler preset. */
export const NarrationStylePanel: React.FC = () => {
  const [style, setStyle] = useState<NarrationStyle>(getNarrationStyle);
  const hint = NARRATION_STYLES.find((s) => s.id === style)?.hint;
  return (
    <div className="p-3 rounded bg-[#0A0A0F] border border-white/10 space-y-2">
      <h3 className="text-[10px] font-bold text-slate-400 font-mono uppercase tracking-wider flex items-center gap-2">
        <Feather className="w-3.5 h-3.5 text-amber-400" />
        Narration style
      </h3>
      <div role="radiogroup" aria-label="Narration style" className="flex gap-1.5">
        {NARRATION_STYLES.map((s) => (
          <button
            key={s.id}
            type="button"
            role="radio"
            aria-checked={style === s.id}
            onClick={() => {
              setNarrationStyle(s.id);
              setStyle(s.id);
            }}
            className={`flex-1 px-2 py-1.5 rounded border text-xs font-mono uppercase tracking-wider transition ${style === s.id ? 'bg-amber-600 border-amber-500 text-black font-bold' : 'bg-[#111118] border-white/10 text-slate-300 hover:border-amber-500/50'}`}
          >
            {s.label}
          </button>
        ))}
      </div>
      <p className="text-[11px] text-slate-400">{hint} Story turns only; rules and memory calls stay steady.</p>
    </div>
  );
};
