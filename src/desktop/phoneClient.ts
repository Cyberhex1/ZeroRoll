/**
 * Phone side of "Play on your phone". The PC app serves this web app on the home network;
 * the QR code opens http://<pc>:<port>/?pair=<code>. The code is kept here, and the AI
 * turns go back to the PC's local model through /api/phone/chat.
 *
 * The link only counts on the page the PC served (same origin), so the phone's normal
 * zeroroll.pages.dev copy is never affected.
 */
import { isTauri } from '../lib/platform';

const LINK_KEY = 'zeroroll_phone_link';

export interface PhoneLink {
  /** The PC's address, e.g. http://192.168.1.20:7878 */
  base: string;
  token: string;
  /** The PC's local model, from /api/phone/hello. Null when the PC has none turned on. */
  model?: string | null;
  name?: string | null;
  context?: number | null;
}

function read(): PhoneLink | null {
  try {
    const raw = JSON.parse(localStorage.getItem(LINK_KEY) || 'null');
    if (raw && typeof raw.base === 'string' && typeof raw.token === 'string') return raw;
  } catch (_) {}
  return null;
}

function write(link: PhoneLink | null): void {
  try {
    if (link) localStorage.setItem(LINK_KEY, JSON.stringify(link));
    else localStorage.removeItem(LINK_KEY);
  } catch (_) {}
  window.dispatchEvent(new Event('zeroroll-phone-link'));
}

/** The pairing with the PC that served this page, or null (not paired, or not on the PC's page). */
export function phoneLink(): PhoneLink | null {
  if (typeof window === 'undefined' || isTauri()) return null;
  const link = read();
  return link && link.base === window.location.origin ? link : null;
}

/** The PC's model for this phone's turns, or null when there is none to use. */
export function phoneLinkModel(): { model: string; context: number } | null {
  const link = phoneLink();
  return link?.model ? { model: link.model, context: link.context ?? 8192 } : null;
}

export function unlinkPhone(): void {
  write(null);
}

/** Runs once at start-up: keeps the code from a scanned QR, removes it from the address bar, and asks the PC for its model. */
export function capturePhoneLink(): void {
  if (typeof window === 'undefined' || isTauri()) return;
  const url = new URL(window.location.href);
  const code = url.searchParams.get('pair');
  if (code) {
    write({ base: url.origin, token: code });
    url.searchParams.delete('pair');
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
  }
  if (phoneLink()) void refreshPhoneLink();
}

async function pcFetch(path: string, init: RequestInit = {}, timeoutMs = 8000): Promise<Response> {
  const link = phoneLink();
  if (!link) throw new Error('This phone is not paired with a PC.');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(`${link.base}${path}`, {
      ...init,
      signal: ctrl.signal,
      headers: { ...(init.headers || {}), Authorization: `Bearer ${link.token}`, 'Content-Type': 'application/json' }
    });
  } catch (err) {
    if (ctrl.signal.aborted) throw new Error('timeout: the PC took too long to answer.');
    throw new Error('Could not reach the PC. Is the ZeroRoll app open with "Play on your phone" on, and is this phone on the same Wi-Fi?');
  } finally {
    clearTimeout(timer);
  }
}

async function errorOf(res: Response): Promise<string> {
  const body = await res.text().catch(() => '');
  try {
    return JSON.parse(body).error || body;
  } catch (_) {
    return body || `HTTP ${res.status}`;
  }
}

/** Asks the PC which model it runs. Returns the updated link, or throws with a reason. */
export async function refreshPhoneLink(): Promise<PhoneLink> {
  const res = await pcFetch('/api/phone/hello');
  if (!res.ok) throw new Error(await errorOf(res));
  const hello = await res.json();
  const link = { ...phoneLink()!, model: hello.model ?? null, name: hello.name ?? null, context: hello.context ?? null };
  write(link);
  return link;
}

export interface PhoneChatRequest {
  system?: string;
  messages: Array<{ role: string; content: string }>;
  temperature: number;
  max_tokens: number;
  json: boolean;
  timeout_ms: number;
}

/** One turn on the PC's model. Errors read like the PC app's own ("not running", "timeout..."). */
export async function phoneChat(req: PhoneChatRequest): Promise<{ text: string; truncated: boolean }> {
  // The PC applies the timeout to the model; give the network a little more on top.
  const res = await pcFetch('/api/phone/chat', { method: 'POST', body: JSON.stringify(req) }, req.timeout_ms + 5000);
  if (!res.ok) {
    const msg = await errorOf(res);
    if (res.status === 401) write(null);
    throw new Error(msg);
  }
  return res.json();
}

/**
 * Where the website's sign-in page may send Google tokens back to a phone: only a PC app
 * address on a home network (http://<private IPv4>:<port>), never any other site.
 */
export function isLanReturnAddress(origin: string): boolean {
  return /^http:\/\/(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}):\d{2,5}$/.test(origin);
}
