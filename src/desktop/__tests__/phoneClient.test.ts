/** A phone opened from the PC app's QR code: pairing, scoping to the PC's page, and turns sent to the PC. */
import { describe, it, expect, beforeEach, vi } from 'vitest';

class MemoryStorage {
  private data = new Map<string, string>();
  getItem(k: string) { return this.data.has(k) ? this.data.get(k)! : null; }
  setItem(k: string, v: string) { this.data.set(k, String(v)); }
  removeItem(k: string) { this.data.delete(k); }
  clear() { this.data.clear(); }
}
(globalThis as any).localStorage = new MemoryStorage();

const PC = 'http://192.168.1.20:7878';
let href = `${PC}/?pair=abc123abc123abc123`;
const win: any = {
  get location() { const u = new URL(href); return { href, origin: u.origin }; },
  history: { state: null, replaceState: (_s: unknown, _t: string, url: string) => { href = new URL(url, href).href; } },
  dispatchEvent: () => true
};
(globalThis as any).window = win;

type Call = { url: string; init: any };
const calls: Call[] = [];
let reply: (url: string) => { status: number; body: unknown } = () => ({ status: 200, body: {} });
(globalThis as any).fetch = vi.fn(async (url: string, init: any = {}) => {
  calls.push({ url, init });
  const r = reply(url);
  return { ok: r.status < 300, status: r.status, json: async () => r.body, text: async () => JSON.stringify(r.body) };
});

import { capturePhoneLink, isLanReturnAddress, phoneLink, phoneLinkModel } from '../phoneClient';
import { localBasicTier } from '../localModel';
import { callProvider } from '../../ai/transport';

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('phone paired with the PC app', () => {
  beforeEach(() => {
    localStorage.clear();
    calls.length = 0;
    href = `${PC}/?pair=abc123abc123abc123`;
    reply = (url) => (url.endsWith('/hello') ? { status: 200, body: { model: 'gemma3:12b', name: 'Gemma 3 12B', context: 16384 } } : { status: 200, body: { text: 'Hail.', truncated: false } });
  });

  it('keeps the code, removes it from the address bar and asks the PC for its model', async () => {
    capturePhoneLink();
    expect(href).toBe(`${PC}/`);
    expect(phoneLink()).toMatchObject({ base: PC, token: 'abc123abc123abc123' });
    await flush();
    expect(calls[0].url).toBe(`${PC}/api/phone/hello`);
    expect(calls[0].init.headers.Authorization).toBe('Bearer abc123abc123abc123');
    expect(phoneLinkModel()).toEqual({ model: 'gemma3:12b', context: 16384 });
  });

  it("plays every turn on the PC's model", async () => {
    capturePhoneLink();
    await flush();
    expect(localBasicTier()).toEqual({ model: 'gemma3:12b', context: 16384, allTurns: true });
  });

  it('ignores the pairing on any other origin (the phone\u2019s normal web copy)', async () => {
    capturePhoneLink();
    await flush();
    href = 'https://zeroroll.pages.dev/';
    expect(phoneLink()).toBeNull();
    expect(localBasicTier()).toBeNull();
  });

  it('sends the turn to the PC, which picks the model', async () => {
    capturePhoneLink();
    await flush();
    const r = await callProvider({ provider: 'custom', apiKey: '', model: 'gemma3:12b', local: { context: 16384 } }, { system: 'Be brief.', messages: [{ role: 'user', content: 'Hi' }], maxTokens: 50 });
    expect(r.text).toBe('Hail.');
    const chat = calls.at(-1)!;
    expect(chat.url).toBe(`${PC}/api/phone/chat`);
    expect(JSON.parse(chat.init.body)).toMatchObject({ system: 'Be brief.', max_tokens: 50, messages: [{ role: 'user', content: 'Hi' }] });
  });

  it('a wrong code unpairs the phone and reports it', async () => {
    capturePhoneLink();
    await flush();
    reply = () => ({ status: 401, body: { error: "This phone isn't paired with the PC. Scan the QR code in the PC app's Settings again." } });
    const kind = await callProvider({ provider: 'custom', apiKey: '', model: 'x', local: { context: 8192 } }, { messages: [{ role: 'user', content: 'Hi' }] }).then(() => 'ok', (e) => e.kind);
    expect(kind).toBe('model_not_found');
    expect(phoneLink()).toBeNull();
  });

  it('a PC that cannot be reached is a network error', async () => {
    capturePhoneLink();
    await flush();
    (globalThis as any).fetch.mockImplementationOnce(async () => { throw new TypeError('Failed to fetch'); });
    const kind = await callProvider({ provider: 'custom', apiKey: '', model: 'x', local: { context: 8192 } }, { messages: [{ role: 'user', content: 'Hi' }] }).then(() => 'ok', (e) => e.kind);
    expect(kind).toBe('network');
  });
});

describe('sign-in return address', () => {
  it('accepts only a PC app address on a home network', () => {
    for (const ok of ['http://192.168.1.153:7878', 'http://10.0.0.5:7880', 'http://172.20.3.4:7878']) expect(isLanReturnAddress(ok)).toBe(true);
    for (const bad of ['https://evil.example', 'http://evil.example:7878', 'http://192.168.1.153:7878/path', 'http://8.8.8.8:7878', 'http://172.32.0.1:7878', 'http://192.168.1.153.evil.example:7878', 'javascript:alert(1)'])
      expect(isLanReturnAddress(bad)).toBe(false);
  });
});
