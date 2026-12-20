/**
 * PC side of "Play on your phone": turns the app's small home-network server on and off
 * (src-tauri/src/phone.rs) and tells it which local model the phone's turns use.
 */
import { invoke } from '@tauri-apps/api/core';
import { isTauri } from '../lib/platform';
import { LocalModelSettings, getLocalModelSettings, pickForTag } from './localModel';

const HOST_KEY = 'zeroroll_phone_host';

export interface PhoneStatus {
  running: boolean;
  port: number | null;
  addresses: string[];
}

interface HostSettings {
  enabled: boolean;
  token: string;
}

function newToken(): string {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hostSettings(): HostSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(HOST_KEY) || '{}');
    if (typeof raw.token === 'string' && raw.token.length >= 16) return { enabled: raw.enabled === true, token: raw.token };
  } catch (_) {}
  const fresh = { enabled: false, token: newToken() };
  saveHost(fresh);
  return fresh;
}

function saveHost(s: HostSettings): void {
  try {
    localStorage.setItem(HOST_KEY, JSON.stringify(s));
  } catch (_) {}
}

/** What the phone's turns run on: the PC's local model when it is turned on. */
export function phoneModel(s: LocalModelSettings = getLocalModelSettings()) {
  if (!s.enabled || !s.model) return { model: null, name: null, context: null, prompt_format: null };
  return { model: s.model, name: s.modelName ?? s.model, context: s.context ?? 8192, prompt_format: pickForTag(s.model)?.promptFormat ?? null };
}

export function phoneHostEnabled(): boolean {
  return hostSettings().enabled;
}

/** The address the QR code opens. */
export function pairUrl(status: PhoneStatus, address = status.addresses[0]): string | null {
  if (!status.running || !status.port || !address) return null;
  return `http://${address}:${status.port}/?pair=${hostSettings().token}`;
}

export async function startPhoneHost(): Promise<PhoneStatus> {
  const s = hostSettings();
  const status = await invoke<PhoneStatus>('phone_start', { token: s.token, model: phoneModel() });
  saveHost({ ...s, enabled: true });
  return status;
}

export async function stopPhoneHost(): Promise<PhoneStatus> {
  saveHost({ ...hostSettings(), enabled: false });
  return invoke<PhoneStatus>('phone_stop');
}

export function phoneHostStatus(): Promise<PhoneStatus> {
  return invoke<PhoneStatus>('phone_status');
}

/** A new pairing code: phones paired before must scan again. */
export async function newPairingCode(): Promise<PhoneStatus> {
  const s = { ...hostSettings(), token: newToken() };
  saveHost(s);
  return s.enabled ? invoke<PhoneStatus>('phone_start', { token: s.token, model: phoneModel() }) : phoneHostStatus();
}

/** Call after the local model settings change, so the phone uses the same model. */
export function syncPhoneModel(s?: LocalModelSettings): void {
  if (!isTauri()) return;
  void invoke('phone_set_model', { model: phoneModel(s) }).catch(() => {});
}

/** At start-up: bring the server back if the player left it on. */
export function resumePhoneHost(): void {
  if (!isTauri() || !hostSettings().enabled) return;
  void startPhoneHost().catch((err) => console.warn('[Phone] could not start:', err));
}
