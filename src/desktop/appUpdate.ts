/**
 * PC app self-update. The installed app asks GitHub for the newest signed build
 * (latest.json on the "desktop-updates" release, written by .github/workflows/desktop-release.yml),
 * downloads it, runs the installer quietly and restarts. Saves live in the app's data folder,
 * which the installer leaves alone, so nothing is lost.
 */
import { check, type Update } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';
import { getVersion } from '@tauri-apps/api/app';

export type UpdateInfo = { version: string; notes: string; update: Update };
export type InstallProgress = { received: number; total: number | null };

const SNOOZE_KEY = 'zeroroll.update.snoozed';

export function appVersion(): Promise<string> {
  return getVersion();
}

/** Returns the newer build if there is one, or null when this copy is up to date. */
export async function findUpdate(): Promise<UpdateInfo | null> {
  const update = await check({ timeout: 15_000 });
  if (!update) return null;
  return { version: update.version, notes: update.body ?? '', update };
}

/** Downloads and installs the update, then restarts the app. Only returns if something fails. */
export async function installUpdate(info: UpdateInfo, onProgress?: (p: InstallProgress) => void): Promise<void> {
  let received = 0;
  let total: number | null = null;
  await info.update.downloadAndInstall((event) => {
    if (event.event === 'Started') total = event.data.contentLength ?? null;
    if (event.event === 'Progress') received += event.data.chunkLength;
    onProgress?.({ received, total });
  });
  await relaunch();
}

/** "Later" hides the startup prompt for this version only; a newer one asks again. */
export function isSnoozed(version: string): boolean {
  return localStorage.getItem(SNOOZE_KEY) === version;
}

export function snooze(version: string): void {
  localStorage.setItem(SNOOZE_KEY, version);
}
