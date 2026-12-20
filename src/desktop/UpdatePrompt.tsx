import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { findUpdate, installUpdate, isSnoozed, snooze, type InstallProgress, type UpdateInfo } from './appUpdate';

/** PC app only. Checks for a newer version once at startup and offers to install it. */
export default function UpdatePrompt() {
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [progress, setProgress] = useState<InstallProgress | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    // Wait a few seconds so the check never slows the first screen.
    const t = window.setTimeout(() => {
      findUpdate()
        .then((u) => {
          if (alive && u && !isSnoozed(u.version)) setInfo(u);
        })
        .catch(() => {
          /* Offline or GitHub unreachable: try again next launch. */
        });
    }, 4000);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, []);

  if (!info) return null;

  const install = async () => {
    setError(null);
    setProgress({ received: 0, total: null });
    try {
      await installUpdate(info, setProgress);
    } catch (err) {
      setProgress(null);
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const pct = progress?.total ? Math.round((progress.received / progress.total) * 100) : null;

  return (
    <div role="status" className="fixed bottom-4 right-4 z-50 bg-[#0A0A0F]/95 border border-amber-600/50 text-amber-50 text-xs px-4 py-3 rounded-lg shadow-xl max-w-xs space-y-2">
      <div className="flex items-center gap-2 font-bold">
        <Download className="w-3.5 h-3.5 text-amber-400" />
        ZeroRoll {info.version} is ready
      </div>
      {progress ? (
        <p className="text-slate-300">
          {pct === null ? 'Downloading…' : `Downloading… ${pct}%`} The app restarts by itself when it's done.
        </p>
      ) : (
        <>
          <p className="text-slate-300">Update now and the app restarts in about a minute. Your saves stay where they are.</p>
          {error && <p className="text-red-300">The update didn't install: {error}</p>}
          <div className="flex gap-2">
            <button type="button" onClick={install} className="px-3 py-1 rounded bg-amber-600 hover:bg-amber-500 text-black font-bold">
              Update now
            </button>
            <button
              type="button"
              onClick={() => {
                snooze(info.version);
                setInfo(null);
              }}
              className="px-3 py-1 rounded border border-white/15 text-slate-300 hover:text-white"
            >
              Later
            </button>
          </div>
        </>
      )}
    </div>
  );
}
