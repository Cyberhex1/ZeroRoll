import React, { useEffect, useState } from 'react';
import { Monitor } from 'lucide-react';
import { PhoneLink, phoneLink, refreshPhoneLink, unlinkPhone } from './phoneClient';

/** On a phone paired with the PC app (Settings): which PC model it plays on, a check, and unpair. */
export function PhoneLinkPanel() {
  const [link, setLink] = useState<PhoneLink | null>(phoneLink());
  const [note, setNote] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const on = () => setLink(phoneLink());
    window.addEventListener('zeroroll-phone-link', on);
    return () => window.removeEventListener('zeroroll-phone-link', on);
  }, []);

  if (!link) return null;

  const check = async () => {
    setBusy(true);
    setNote(null);
    try {
      const l = await refreshPhoneLink();
      setNote(l.model ? { kind: 'ok', text: `Connected. Turns use ${l.name || l.model} on the PC.` } : { kind: 'error', text: 'Connected, but the PC has no local model turned on. Pick one in the PC app\u2019s Settings > Local model.' });
    } catch (e) {
      setNote({ kind: 'error', text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  const btn = 'px-3 py-1.5 rounded text-[11px] font-semibold disabled:opacity-50 inline-flex items-center gap-1';
  return (
    <div className="p-3 rounded bg-[#0A0A0F] border border-white/10 space-y-2">
      <h3 className="text-[10px] font-bold text-slate-400 font-mono uppercase tracking-wider flex items-center gap-2">
        <Monitor className="w-3 h-3" /> Playing on your PC&rsquo;s model
      </h3>
      <p className="text-[11px] text-slate-400">
        This phone is paired with the ZeroRoll app on your PC. {link.model ? `Every turn is written by ${link.name || link.model} on the PC.` : 'The PC has no local model turned on yet.'} If you also have an API key here, it is used when the PC can&rsquo;t answer.
      </p>
      <div className="flex gap-2 flex-wrap">
        <button type="button" disabled={busy} onClick={check} className={`${btn} border border-amber-500/40 text-amber-300`}>
          {busy ? 'Checking...' : 'Check connection'}
        </button>
        <button type="button" onClick={unlinkPhone} className={`${btn} border border-white/10 text-slate-300`}>
          Unpair
        </button>
      </div>
      {note && <p className={`text-[11px] ${note.kind === 'ok' ? 'text-emerald-300' : 'text-red-300'}`}>{note.text}</p>}
    </div>
  );
}
