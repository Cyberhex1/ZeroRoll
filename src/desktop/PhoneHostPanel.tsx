import React, { useEffect, useState } from 'react';
import { RefreshCw, Smartphone } from 'lucide-react';
import QRCode from 'qrcode';
import { getLocalModelSettings } from './localModel';
import { PhoneStatus, newPairingCode, pairUrl, phoneHostStatus, startPhoneHost, stopPhoneHost } from './phoneHost';

/**
 * PC app only (Settings). Turns on the home-network server and shows the QR code a phone
 * scans to play here: the phone gets the app from this PC, and its turns use this PC's
 * local model.
 */
export default function PhoneHostPanel() {
  const [status, setStatus] = useState<PhoneStatus | null>(null);
  const [address, setAddress] = useState<string | undefined>();
  const [qr, setQr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const local = getLocalModelSettings();
  const hasModel = local.enabled && !!local.model;

  useEffect(() => {
    phoneHostStatus().then(setStatus).catch((e) => setError(String(e)));
  }, []);

  const url = status ? pairUrl(status, address ?? status.addresses[0]) : null;
  useEffect(() => {
    if (!url) return setQr(null);
    QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#ffffff' } })
      .then(setQr)
      .catch(() => setQr(null));
  }, [url]);

  const run = async (fn: () => Promise<PhoneStatus>) => {
    setBusy(true);
    setError(null);
    try {
      setStatus(await fn());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const btn = 'px-3 py-1.5 rounded text-[11px] font-semibold disabled:opacity-50 inline-flex items-center gap-1';

  return (
    <div className="p-3 rounded bg-[#0A0A0F] border border-white/10 space-y-2">
      <h3 className="text-[10px] font-bold text-slate-400 font-mono uppercase tracking-wider flex items-center gap-2">
        <Smartphone className="w-3 h-3" /> Play on your phone
      </h3>
      <p className="text-[11px] text-slate-400">
        Scan a QR code with your phone to play ZeroRoll there, with this PC&rsquo;s local model doing the writing. The phone has to be on the same Wi-Fi, and this app has to stay open.
      </p>
      {!hasModel && (
        <p className="text-[11px] text-amber-300">Turn on a local model above first. Without one, the phone can open the app but can&rsquo;t use this PC for its turns.</p>
      )}

      <label className="flex items-center gap-2 text-[11px] text-slate-300">
        <input
          type="checkbox"
          checked={!!status?.running}
          disabled={busy || !status}
          onChange={(e) => run(e.target.checked ? startPhoneHost : stopPhoneHost)}
        />
        Let my phone connect
      </label>

      {status?.running && !status.addresses.length && (
        <p className="text-[11px] text-red-300">This PC doesn&rsquo;t seem to be on a home network (no Wi-Fi or Ethernet address found).</p>
      )}

      {status?.running && url && (
        <div className="flex flex-col sm:flex-row gap-3 items-start">
          {qr ? (
            <div className="w-44 h-44 shrink-0 rounded bg-white p-1.5" role="img" aria-label="QR code for your phone" dangerouslySetInnerHTML={{ __html: qr }} />
          ) : (
            <div className="w-44 h-44 shrink-0 rounded bg-white/5" />
          )}
          <div className="space-y-2 text-[11px] text-slate-400 min-w-0">
            <p>Open your phone&rsquo;s camera and point it at the code, then tap the link.</p>
            <p>
              Or type this into the phone&rsquo;s browser:
              <br />
              <span className="font-mono text-slate-200 break-all select-all">{url}</span>
            </p>
            {status.addresses.length > 1 && (
              <label className="flex items-center gap-2">
                Network address
                <select
                  value={address ?? status.addresses[0]}
                  onChange={(e) => setAddress(e.target.value)}
                  className="bg-black/40 border border-white/10 rounded px-1 py-0.5 text-slate-200"
                >
                  {status.addresses.map((a) => (
                    <option key={a} value={a}>{a}</option>
                  ))}
                </select>
              </label>
            )}
            <p>If the phone can&rsquo;t connect, allow ZeroRoll through Windows Firewall on private networks (Windows asks the first time).</p>
            <p>The phone keeps its own saves for this address. Use Backup to move a campaign between devices.</p>
            <button type="button" disabled={busy} onClick={() => run(newPairingCode)} className={`${btn} border border-white/10 text-slate-300`}>
              <RefreshCw className="w-3 h-3" /> New pairing code
            </button>
            <p className="text-[10px] text-slate-500">A new code unpairs every phone that scanned the old one.</p>
          </div>
        </div>
      )}

      {error && <p className="text-[11px] text-red-300">{error}</p>}
    </div>
  );
}
