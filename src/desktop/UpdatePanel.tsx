import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { appVersion, findUpdate, installUpdate, type InstallProgress, type UpdateInfo } from './appUpdate';

/** PC app only (Settings). Shows this copy's version and checks for a newer one on demand. */
export default function UpdatePanel() {
  const [version, setVersion] = useState('');
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    appVersion().then(setVersion).catch(() => setVersion('?'));
  }, []);

  const checkNow = async () => {
    setBusy(true);
    setStatus(null);
    try {
      const u = await findUpdate();
      setInfo(u);
      setStatus(u ? null : "You're on the newest version.");
    } catch (err) {
      setStatus(`Couldn't check for updates: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const install = async () => {
    if (!info) return;
    setBusy(true);
    const show = (p: InstallProgress) =>
      setStatus(p.total ? `Downloading… ${Math.round((p.received / p.total) * 100)}%` : 'Downloading…');
    try {
      await installUpdate(info, show);
    } catch (err) {
      setStatus(`The update didn't install: ${err instanceof Error ? err.message : String(err)}`);
      setBusy(false);
    }
  };

  return (
    <div className="p-3 rounded bg-[#0A0A0F] border border-white/10 space-y-2">
      <h3 className="text-[10px] font-bold text-slate-400 font-mono uppercase tracking-wider flex items-center gap-2">
        <RefreshCw className="w-3.5 h-3.5 text-amber-400" />
        App updates
      </h3>
      <p className="text-xs text-slate-300">
        This is ZeroRoll {version || '…'}. The app checks for updates each time it starts.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {info ? (
          <button type="button" disabled={busy} onClick={install} className="px-3 py-1 rounded bg-amber-600 hover:bg-amber-500 disabled:opacity-60 text-black font-bold text-xs">
            Install {info.version} and restart
          </button>
        ) : (
          <button type="button" disabled={busy} onClick={checkNow} className="px-3 py-1 rounded border border-white/15 text-slate-200 hover:text-white disabled:opacity-60 text-xs">
            {busy ? 'Checking…' : 'Check for updates'}
          </button>
        )}
        {status && <span className="text-xs text-slate-400">{status}</span>}
      </div>
    </div>
  );
}
