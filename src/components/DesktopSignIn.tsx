import { useState } from 'react';
import { isLanReturnAddress, signInForDesktopApp } from '../lib/firebase';

/**
 * /desktop-signin on the website: the PC app opens this page in the player's browser because
 * Google refuses sign-in inside the app window. One click signs in with Google and hands the
 * tokens back to the app on this computer (127.0.0.1).
 */
export default function DesktopSignIn() {
  const params = new URLSearchParams(window.location.search);
  const port = Number(params.get('port'));
  const state = params.get('state') ?? '';
  // A phone playing from the PC app's home-network address comes here to sign in, then goes back.
  const returnTo = params.get('return') ?? '';
  const phone = isLanReturnAddress(returnTo);
  const valid = (phone || (Number.isInteger(port) && port > 1023 && port < 65536)) && /^[a-f0-9]{16,64}$/i.test(state);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await signInForDesktopApp(phone ? { returnTo } : { port }, state);
    } catch (e: any) {
      setError(e?.code === 'auth/popup-closed-by-user' ? 'The Google window was closed. Press the button to try again.' : String(e?.message || e));
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen grid place-items-center bg-slate-950 text-slate-100 p-6">
      <div className="max-w-sm w-full rounded-2xl border border-white/10 bg-slate-900 p-6 text-center space-y-4">
        <h1 className="text-xl font-semibold">{phone ? 'Sign in to ZeroRoll on your phone' : 'Sign in to the ZeroRoll PC app'}</h1>
        {valid ? (
          <>
            <p className="text-sm text-slate-400">
              {phone ? `Sign in with Google here and you go straight back to the game your PC (${returnTo.replace('http://', '')}) is hosting.` : 'Sign in with Google here and the app on this computer signs in too.'}
            </p>
            <button
              type="button"
              onClick={go}
              disabled={busy}
              className="w-full rounded-xl bg-white text-slate-900 font-semibold py-3 disabled:opacity-60"
            >
              {busy ? 'Signing in…' : 'Continue with Google'}
            </button>
            {error && <p className="text-sm text-rose-400">{error}</p>}
          </>
        ) : (
          <p className="text-sm text-slate-400">This link only works when the ZeroRoll PC app opens it. Press Continue with Google in the app.</p>
        )}
      </div>
    </div>
  );
}
