import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAnalytics, isSupported, Analytics } from 'firebase/analytics';
import { 
  getFirestore, 
  collection, 
  doc, 
  setDoc, 
  getDoc, 
  deleteDoc, 
  onSnapshot, 
  getDocFromServer,
  updateDoc,
  deleteField
} from 'firebase/firestore';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithCredential,
  signInWithRedirect,
  getRedirectResult,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signInAnonymously,
  updateProfile,
  signOut,
  User
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import { Experience, UserProfile, UserSettings } from '../types';
import type { KeyVault } from './keyVault';
import { isTauri } from './platform';
import { isLanReturnAddress, phoneLink } from '../desktop/phoneClient';

export { isLanReturnAddress };

// Initialize Firebase App
export const app = !getApps().length ? initializeApp(firebaseConfig) : getApp();

// Initialize Analytics safely in browser environments
export let analytics: Analytics | null = null;
if (typeof window !== 'undefined') {
  isSupported().then((supported) => {
    if (supported) {
      analytics = getAnalytics(app);
    }
  }).catch(() => {});
}

// Initialize Firestore with specific database ID if available
export const db = firebaseConfig.firestoreDatabaseId ? getFirestore(app, firebaseConfig.firestoreDatabaseId) : getFirestore(app);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData?.map(provider => ({
        providerId: provider.providerId,
        email: provider.email,
      })) || []
    },
    operationType,
    path
  };
  console.warn('Firestore Operation Context:', JSON.stringify(errInfo));
  return errInfo;
}

// Convert Firebase auth error codes to friendly explanations
export function getFriendlyAuthErrorMessage(error: any): string {
  const code = error?.code || '';
  const message = error?.message || '';

  if (code === 'auth/unauthorized-domain' || message.includes('unauthorized-domain')) {
    const currentDomain = typeof window !== 'undefined' ? window.location.hostname : 'current domain';
    return `The domain "${currentDomain}" is not in the Firebase Authorized Domains list. To use Google Sign-In, add "${currentDomain}" in Firebase Console > Authentication > Settings > Authorized Domains. In the meantime, you can sign in with Email & Password or continue in Guest mode!`;
  }
  if (code === 'auth/popup-closed-by-user') {
    return 'The Google sign-in window was closed before completing. If it closed immediately by itself, the domain may not be authorized in Firebase Console.';
  }
  if (code === 'auth/popup-blocked') {
    return 'The sign-in popup was blocked by your browser. Please allow popups for this site or use Email & Password sign-in.';
  }
  if (code === 'auth/email-already-in-use') {
    return 'This email address is already in use. Please sign in instead or use another email.';
  }
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
    return 'Invalid email or password. Please verify your credentials and try again.';
  }
  if (code === 'auth/weak-password') {
    return 'Password is too weak. Please use at least 6 characters.';
  }
  if (code === 'auth/invalid-email') {
    return 'Please enter a valid email address.';
  }
  if (code === 'auth/operation-not-allowed') {
    return 'This sign-in provider is currently disabled in your Firebase console.';
  }
  if (code === 'auth/network-request-failed') {
    return 'Network connection failed. Please check your internet connection.';
  }
  return message || 'Authentication failed. Please try again.';
}

// Helper to initialize or sync user profile record
async function syncUserRecord(user: User, customDisplayName?: string) {
  try {
    const userRef = doc(db, 'users', user.uid);
    const existing = await getDoc(userRef);
    const resolvedName = customDisplayName || user.displayName || 'Adventurer';

    if (!existing.exists()) {
      await setDoc(userRef, {
        uid: user.uid,
        displayName: resolvedName,
        email: user.email || null,
        photoURL: user.photoURL || null,
        updatedAt: new Date().toISOString()
      }, { merge: true });
    } else {
      await setDoc(userRef, {
        uid: user.uid,
        displayName: resolvedName,
        email: user.email || null,
        updatedAt: new Date().toISOString()
      }, { merge: true });
    }

  } catch (e) {
    console.warn('Could not sync user record to Firestore:', e);
  }
}

// Test Connection Helper
export async function testFirestoreConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error: any) {
    if (error?.message?.includes('offline')) {
      console.warn('Firestore offline mode active.');
    }
    return false;
  }
}

// Google Sign In (Popup)
export async function signInWithGoogle(): Promise<User | null> {
  if (isTauri()) return signInWithGoogleOnDesktop();
  if (phoneLink()) return signInWithGoogleOnPhone();
  try {
    const result = await signInWithPopup(auth, googleProvider);
    const user = result.user;
    if (user) {
      await syncUserRecord(user);
    }
    return user;
  } catch (error: any) {
    console.error('Google Auth Error:', error);
    throw error;
  }
}

/** The website that hosts /desktop-signin for the PC app. */
export const DESKTOP_SIGNIN_SITE = (import.meta.env.VITE_SITE_URL || 'https://zeroroll.pages.dev').replace(/\/+$/, '');

/**
 * PC app: Google refuses sign-in pop-ups inside the app window, so the app opens the website's
 * /desktop-signin page in the player's own browser. That page signs in with Google and sends the
 * Google tokens back to the app on 127.0.0.1 (src-tauri/src/google_signin.rs).
 */
async function signInWithGoogleOnDesktop(): Promise<User | null> {
  const { invoke } = await import('@tauri-apps/api/core');
  const state = crypto.randomUUID().replace(/-/g, '');
  const reply = await invoke<Record<string, string>>('google_signin', { site: DESKTOP_SIGNIN_SITE, state });
  if (reply.state !== state) throw new Error('Sign-in reply did not match. Please try again.');
  if (reply.error || (!reply.id_token && !reply.access_token)) {
    const err: any = new Error(reply.error_message || 'Google sign-in was cancelled in the browser.');
    err.code = reply.error || 'auth/cancelled-popup-request';
    throw err;
  }
  const credential = GoogleAuthProvider.credential(reply.id_token || null, reply.access_token || null);
  const result = await signInWithCredential(auth, credential);
  await syncUserRecord(result.user);
  return result.user;
}

/**
 * A phone playing from the PC app's address on the home network (http://192.168.x.x:7878)
 * can't use Google sign-in there: Firebase only accepts its listed websites. Like the PC app,
 * the phone goes to the website's /desktop-signin page, signs in with Google there, and comes
 * back with the tokens in the address's #fragment (never sent to any server).
 */
const PHONE_SIGNIN_STATE = 'zeroroll_phone_signin_state';
const PHONE_SIGNIN_HASH = '#zr-signin?';

async function signInWithGoogleOnPhone(): Promise<User | null> {
  const state = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
  localStorage.setItem(PHONE_SIGNIN_STATE, state);
  const url = new URL(`${DESKTOP_SIGNIN_SITE}/desktop-signin`);
  url.searchParams.set('return', window.location.origin);
  url.searchParams.set('state', state);
  window.location.href = url.toString();
  // The page goes away; finishPhoneSignIn picks up when the phone comes back.
  return new Promise<User | null>(() => {});
}

/** At start-up on a paired phone: finish a sign-in that came back from the website. */
export async function finishPhoneSignIn(): Promise<User | null> {
  if (typeof window === 'undefined' || !window.location.hash.startsWith(PHONE_SIGNIN_HASH)) return null;
  const reply = Object.fromEntries(new URLSearchParams(window.location.hash.slice(PHONE_SIGNIN_HASH.length)));
  window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
  const want = localStorage.getItem(PHONE_SIGNIN_STATE);
  localStorage.removeItem(PHONE_SIGNIN_STATE);
  if (!want || reply.state !== want) throw new Error('Sign-in reply did not match. Please try again.');
  if (reply.error || (!reply.id_token && !reply.access_token)) {
    const err: any = new Error(reply.error_message || 'Google sign-in was cancelled.');
    err.code = reply.error || 'auth/cancelled-popup-request';
    throw err;
  }
  const credential = GoogleAuthProvider.credential(reply.id_token || null, reply.access_token || null);
  const result = await signInWithCredential(auth, credential);
  await syncUserRecord(result.user);
  return result.user;
}

/**
 * Website side of the PC app's sign-in: Google pop-up, then hand the tokens to the app on this
 * computer (127.0.0.1:port), or back to a phone playing from the PC app's home-network address.
 */
export async function signInForDesktopApp(target: { port: number } | { returnTo: string }, state: string): Promise<void> {
  const phone = 'returnTo' in target;
  const back = new URLSearchParams();
  back.set('state', state);
  try {
    const result = await signInWithPopup(auth, googleProvider);
    const cred = GoogleAuthProvider.credentialFromResult(result);
    if (!cred?.idToken && !cred?.accessToken) throw new Error('Google did not return a sign-in token.');
    if (cred.idToken) back.set('id_token', cred.idToken);
    if (cred.accessToken) back.set('access_token', cred.accessToken);
  } catch (error: any) {
    if (error?.code === 'auth/popup-closed-by-user' || error?.code === 'auth/cancelled-popup-request') throw error;
    back.set('error', String(error?.code || 'auth/internal-error'));
    back.set('error_message', String(error?.message || 'Sign-in failed.'));
  }
  window.location.href = phone ? `${target.returnTo}/${PHONE_SIGNIN_HASH}${back}` : `http://127.0.0.1:${target.port}/callback?${back}`;
}

// Google Sign In (Redirect fallback - works when popups/third-party cookies are blocked)
export async function signInWithGoogleRedirect(): Promise<void> {
  try {
    await signInWithRedirect(auth, googleProvider);
  } catch (error: any) {
    console.error('Google Redirect Auth Error:', error);
    throw error;
  }
}

// Check redirect login results on app startup
export async function checkRedirectAuthResult(): Promise<User | null> {
  try {
    const result = await getRedirectResult(auth);
    if (result?.user) {
      await syncUserRecord(result.user);
      return result.user;
    }
  } catch (error: any) {
    console.warn('Redirect auth check error:', error);
  }
  return null;
}

// Email & Password Sign In
export async function signInWithEmail(email: string, pass: string): Promise<User | null> {
  try {
    const result = await signInWithEmailAndPassword(auth, email, pass);
    const user = result.user;
    if (user) {
      await syncUserRecord(user);
    }
    return user;
  } catch (error: any) {
    console.error('Email Sign In Error:', error);
    throw error;
  }
}

// Email & Password Sign Up
export async function signUpWithEmail(email: string, pass: string, displayName: string): Promise<User | null> {
  try {
    const result = await createUserWithEmailAndPassword(auth, email, pass);
    const user = result.user;
    if (user) {
      if (displayName) {
        await updateProfile(user, { displayName });
      }
      await syncUserRecord(user, displayName);
    }
    return user;
  } catch (error: any) {
    console.error('Email Sign Up Error:', error);
    throw error;
  }
}

// Guest Anonymous Sign In
export async function signInAsGuestUser(displayName?: string): Promise<User | null> {
  try {
    const result = await signInAnonymously(auth);
    const user = result.user;
    if (user) {
      if (displayName) {
        await updateProfile(user, { displayName });
      }
      await syncUserRecord(user, displayName || 'Adventurer (Guest)');
    }
    return user;
  } catch (error: any) {
    console.error('Guest Auth Error:', error);
    throw error;
  }
}

// Sign Out — does NOT notify local experience change; App.tsx handles state cleanup
export async function logoutUser(): Promise<void> {
  await signOut(auth);
}

// User Settings & Profile Cloud Sync
export async function saveUserSettingsToCloud(userId: string, settings: Partial<UserSettings>): Promise<void> {
  if (!userId || userId === 'guest') return;
  try {
    const userRef = doc(db, 'users', userId);
    const updatedAt = new Date().toISOString();
    const settingFields = Object.fromEntries(
      Object.entries(settings).map(([key, value]) => [`settings.${key}`, value])
    );
    await updateDoc(userRef, {
      ...settingFields,
      'settings.updatedAt': updatedAt,
      updatedAt
    });
  } catch (err: any) {
    const info = handleFirestoreError(err, OperationType.WRITE, `users/${userId}/settings`);
    throw new Error(info.error);
  }
}

/**
 * Deletes plain-text provider keys that older builds wrote into users/{uid}.settings.
 * Call after importAllProviderSettings has copied them to this device.
 */
export async function purgeCloudProviderKeys(userId: string): Promise<void> {
  if (!userId || userId === 'guest') return;
  try {
    await updateDoc(doc(db, 'users', userId), { 'settings.providerKeys': deleteField() });
  } catch (err: any) {
    const info = handleFirestoreError(err, OperationType.WRITE, `users/${userId}/settings.providerKeys`);
    throw new Error(info.error);
  }
}

/** Encrypted key vault (opt-in key sync). Only ciphertext is stored; null deletes it. */
export async function saveKeyVaultToCloud(userId: string, vault: KeyVault | null): Promise<void> {
  if (!userId || userId === 'guest') return;
  try {
    await setDoc(doc(db, 'users', userId), { keyVault: vault ?? deleteField(), updatedAt: new Date().toISOString() }, { merge: true });
  } catch (err: any) {
    const info = handleFirestoreError(err, OperationType.WRITE, `users/${userId}/keyVault`);
    throw new Error(info.error);
  }
}

export async function loadKeyVaultFromCloud(userId: string): Promise<unknown | null> {
  if (!userId || userId === 'guest') return null;
  try {
    const snap = await getDoc(doc(db, 'users', userId));
    return snap.exists() ? snap.data()?.keyVault ?? null : null;
  } catch (err: any) {
    const info = handleFirestoreError(err, OperationType.GET, `users/${userId}/keyVault`);
    throw new Error(info.error);
  }
}

export async function saveActiveExperienceIdToCloud(userId: string, activeExperienceId: string | null): Promise<void> {
  if (!userId || userId === 'guest') return;
  try {
    const userRef = doc(db, 'users', userId);
    await setDoc(userRef, {
      activeExperienceId,
      updatedAt: new Date().toISOString()
    }, { merge: true });
  } catch (err: any) {
    const info = handleFirestoreError(err, OperationType.WRITE, `users/${userId}/activeExperienceId`);
    throw new Error(info.error);
  }
}

export async function saveUserProfileToCloud(profile: UserProfile): Promise<void> {
  try {
    if (profile.uid && profile.uid !== 'guest') {
      await setDoc(doc(db, 'users', profile.uid), {
        ...profile,
        updatedAt: new Date().toISOString()
      }, { merge: true });
    }
  } catch (err: any) {
    const info = handleFirestoreError(err, OperationType.WRITE, `users/${profile.uid}`);
    throw new Error(info.error);
  }
}

export async function loadUserProfileFromCloud(uid: string): Promise<UserProfile | null> {
  try {
    if (uid && uid !== 'guest') {
      const snap = await getDoc(doc(db, 'users', uid));
      if (snap.exists()) {
        return snap.data() as UserProfile;
      }
    }
  } catch (err: any) {
    handleFirestoreError(err, OperationType.GET, `users/${uid}`);
  }
  return null;
}

// ---------------------------------------------------------------------------
// localStorage helpers — experience keys only (profile keys are managed in App.tsx)
// ---------------------------------------------------------------------------

const LEGACY_EXP_PREFIX = 'experience_';
const USER_EXP_PREFIX = 'zeroroll_exp_';
const GUEST_EXP_PREFIX = 'zeroroll_exp_guest_';

/** Returns all local experiences for a given userId (or guest experiences if no userId). */
export function getLocalExperiences(userId?: string): Experience[] {
  const localExps: Experience[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key) continue;

      const isLegacy = key.startsWith(LEGACY_EXP_PREFIX);
      const isUserScoped = userId && key.startsWith(`${USER_EXP_PREFIX}${userId}_`);
      const isGuestScoped = key.startsWith(GUEST_EXP_PREFIX);

      if (isLegacy || isUserScoped || isGuestScoped) {
        try {
          const raw = localStorage.getItem(key);
          if (raw) {
            const item = JSON.parse(raw);
            if (item && item.id && !localExps.some(e => e.id === item.id)) {
              localExps.push(item);
            }
          }
        } catch (_) {}
      }
    }
  } catch (e) {
    console.warn('Error reading local storage experiences:', e);
  }
  return localExps.sort(
    (a, b) => new Date(b.updatedAt || b.createdAt).getTime() - new Date(a.updatedAt || a.createdAt).getTime()
  );
}

/**
 * Purge guest-scoped and legacy experience keys from localStorage.
 * Called after a successful migration to avoid stale guest data resurfacing
 * in future subscriptions for the authenticated user.
 */
function purgeGuestLocalExperiences(): void {
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && (key.startsWith(GUEST_EXP_PREFIX) || key.startsWith(LEGACY_EXP_PREFIX))) {
        keysToRemove.push(key);
      }
    }
    keysToRemove.forEach(k => {
      try { localStorage.removeItem(k); } catch (_) {}
    });
  } catch (_) {}
}

// Custom event to synchronize local experience changes across components
const EXPERIENCE_CHANGE_EVENT = 'rollzero_experience_change';

function notifyLocalExperienceChange() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(EXPERIENCE_CHANGE_EVENT));
  }
}

/**
 * Migrate guest/local experiences into the authenticated user's Firestore subcollection.
 *
 * Conflict resolution:
 *   - If the cloud copy exists and is NEWER than the local copy → skip (cloud wins).
 *   - If the cloud copy does not exist or is OLDER → upload local copy.
 *
 * A `cancelled` flag prevents async writes from firing after logout.
 */
export async function migrateLocalDataToUser(userId: string, cancelled?: { current: boolean }): Promise<void> {
  if (!userId || userId === 'guest') return;

  try {
    const localExps = getLocalExperiences(userId);
    let migrated = false;

    for (const exp of localExps) {
      if (cancelled?.current) break;

      // Only migrate guest-owned or unclaimed experiences
      if (exp.userId !== 'guest' && exp.userId && exp.userId !== userId) continue;

      const claimedExp: Experience = {
        ...exp,
        userId,
        updatedAt: exp.updatedAt || new Date().toISOString()
      };

      // Write to user-scoped localStorage key
      try {
        localStorage.setItem(`${USER_EXP_PREFIX}${userId}_${claimedExp.id}`, JSON.stringify(claimedExp));
      } catch (_) {}

      if (cancelled?.current) break;

      try {
        const userExpRef = doc(db, 'users', userId, 'experiences', claimedExp.id);
        const cloudSnap = await getDoc(userExpRef);

        if (cloudSnap.exists()) {
          const cloudData = cloudSnap.data() as Experience;
          const cloudTs = new Date(cloudData.updatedAt || cloudData.createdAt).getTime();
          const localTs = new Date(claimedExp.updatedAt || claimedExp.createdAt).getTime();

          // Cloud is newer — do not overwrite
          if (cloudTs >= localTs) continue;
        }

        if (cancelled?.current) break;

        await setDoc(userExpRef, claimedExp, { merge: true });
        migrated = true;
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `users/${userId}/experiences/${claimedExp.id}`);
      }
    }

    if (!cancelled?.current && migrated) {
      // Purge stale guest/legacy local keys so they don't re-appear
      purgeGuestLocalExperiences();
      notifyLocalExperienceChange();
    }
  } catch (e) {
    console.warn('Migration to user cloud subcollection error:', e);
  }
}

// ---------------------------------------------------------------------------
// Save or Sync Experience to Firestore & Local Storage
// Returns { ok: true } on success or { ok: false, error } if Firestore write fails.
// ---------------------------------------------------------------------------
export interface SaveResult {
  ok: boolean;
  error?: string;
}

export async function saveExperienceToCloud(experience: Experience): Promise<SaveResult> {
  const currentUser = auth.currentUser;
  const actualUserId = currentUser ? currentUser.uid : (experience.userId || 'guest');

  // Helper: Remove undefined values and flatten nested arrays
  const removeUndefinedRecursive = (obj: any): any => {
    if (Array.isArray(obj)) {
      // Check if this is a nested array (2D array like fogMatrix) - Firestore doesn't support these
      if (obj.length > 0 && Array.isArray(obj[0])) {
        // Flatten 2D array to JSON string for Firestore compatibility
        return JSON.stringify(obj);
      }
      return obj.map(removeUndefinedRecursive);
    }
    if (obj !== null && typeof obj === 'object') {
      return Object.entries(obj).reduce((acc, [key, value]) => {
        if (value !== undefined) {
          acc[key] = removeUndefinedRecursive(value);
        }
        return acc;
      }, {} as any);
    }
    return obj;
  };

  const payload = removeUndefinedRecursive({
    ...experience,
    userId: actualUserId,
    updatedAt: new Date().toISOString()
  }) as any;

  // Additional safety: Remove nested arrays that might have slipped through
  // (e.g., fogMatrix which is bool[][], should not exist in cloud)
  // We allow fogMatrix to remain as a string for cloud persistence.
  if (payload.mapData && Array.isArray(payload.mapData.fogMatrix)) {
    delete payload.mapData.fogMatrix;
  }

  // 1. Instant local storage persistence (always succeeds for offline/guest use)
  try {
    // Same time stamp as the cloud write, so a failed cloud write leaves the device copy newer.
    const local = JSON.stringify({ ...experience, updatedAt: payload.updatedAt });
    if (actualUserId !== 'guest') {
      localStorage.setItem(`${USER_EXP_PREFIX}${actualUserId}_${payload.id}`, local);
    } else {
      localStorage.setItem(`${GUEST_EXP_PREFIX}${payload.id}`, local);
    }
  } catch (storageErr) {
    console.warn('LocalStorage quota or write error:', storageErr);
  }

  notifyLocalExperienceChange();

  // 2. Cloud Firestore persistence — Firestore = source of truth for authenticated users
  if (actualUserId && actualUserId !== 'guest') {
    try {
      const expRef = doc(db, 'users', actualUserId, 'experiences', payload.id);
      await setDoc(expRef, payload, { merge: true });
      return { ok: true };
    } catch (err: any) {
      handleFirestoreError(err, OperationType.WRITE, `users/${actualUserId}/experiences/${payload.id}`);
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  return { ok: true }; // Guest mode — local save succeeded
}

// ---------------------------------------------------------------------------
// Subscribe to User Experiences in Real-Time
//
// For authenticated users: Firestore is the source of truth.
//   - The Firestore snapshot drives the experience list.
//   - Local cache is written by the snapshot handler for offline support.
//   - Guest migration runs once on subscribe, with a cancelled guard.
//
// For guest users: localStorage is the only source.
// ---------------------------------------------------------------------------
// Helper: Reconstruct fogMatrix if missing (it's not persisted to cloud to avoid nested array issues)
function reconstructFogMatrix(exp: Experience): Experience {
  if (!exp.mapData) {
    return exp;
  }

  // If the cloud provided the stringified fog matrix, parse it to preserve state
  if (typeof exp.mapData.fogMatrix === 'string') {
    try {
      return {
        ...exp,
        mapData: {
          ...exp.mapData,
          fogMatrix: JSON.parse(exp.mapData.fogMatrix)
        }
      };
    } catch (e) {
      console.warn('Failed to parse fogMatrix from cloud', e);
    }
  } else if (Array.isArray(exp.mapData.fogMatrix)) {
    // Already correct (e.g., loaded from local storage)
    return exp;
  }

  // Reconstruct a fresh fog matrix (all visible/false) as fallback
  const { gridWidth = 12, gridHeight = 12 } = exp.mapData;
  const freshFogMatrix = Array(gridHeight).fill(null).map(() => Array(gridWidth).fill(false));

  return {
    ...exp,
    mapData: {
      ...exp.mapData,
      fogMatrix: freshFogMatrix
    }
  };
}

/** Device copies the cloud replaced, kept so the player can bring one back. */
export const REPLACED_EXP_PREFIX = 'zr_replaced_exp_';

export function listReplacedDeviceCopies(userId: string): Experience[] {
  const out: Experience[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(`${REPLACED_EXP_PREFIX}${userId}_`)) continue;
      try {
        const v = JSON.parse(localStorage.getItem(key) || 'null');
        if (v?.id) out.push(v);
      } catch (_) {}
    }
  } catch (_) {}
  return out;
}

export function forgetReplacedDeviceCopy(userId: string, experienceId: string): void {
  try {
    localStorage.removeItem(`${REPLACED_EXP_PREFIX}${userId}_${experienceId}`);
  } catch (_) {}
}

/** True when `a` was saved after `b`. */
export function isNewer(a: Pick<Experience, 'updatedAt' | 'createdAt'>, b: Pick<Experience, 'updatedAt' | 'createdAt'>): boolean {
  return new Date(a.updatedAt || a.createdAt).getTime() > new Date(b.updatedAt || b.createdAt).getTime();
}

export function subscribeToUserExperiences(
  userId: string,
  onUpdate: (experiences: Experience[]) => void,
  onError?: (err: string) => void
): () => void {
  // Cancelled flag — prevents async migration / snapshot from updating state after cleanup
  const cancelled = { current: false };

  if (userId && userId !== 'guest') {
    // Authenticated user path — Firestore is authoritative

    // Provide an immediate local snapshot from the user-scoped keys while Firestore loads
    const initialLocal = getLocalExperiences(userId)
      .filter(e => e.userId === userId)
      .map(reconstructFogMatrix);
    if (initialLocal.length > 0) {
      onUpdate(initialLocal);
    }

    // Kick off guest migration (non-blocking, conflict-aware)
    migrateLocalDataToUser(userId, cancelled).catch(console.warn);

    // Attach Firestore real-time listener
    const userExpCollection = collection(db, 'users', userId, 'experiences');

    const unsubscribeFirestore = onSnapshot(
      userExpCollection,
      (snapshot) => {
        if (cancelled.current) return;

        const cloudExps: Experience[] = [];
        const unsynced: Experience[] = [];
        snapshot.forEach((docSnap) => {
          let data = docSnap.data() as Experience;
          // Reconstruct fogMatrix if missing from cloud
          data = reconstructFogMatrix(data);
          const key = `${USER_EXP_PREFIX}${userId}_${data.id}`;
          let local: Experience | null = null;
          try {
            local = JSON.parse(localStorage.getItem(key) || 'null');
          } catch (_) {}
          // A device copy newer than the cloud is progress whose cloud write failed:
          // keep it, and send it up again, instead of overwriting it with the older copy.
          if (local && isNewer(local, data)) {
            cloudExps.push(reconstructFogMatrix(local));
            unsynced.push(local);
            return;
          }
          cloudExps.push(data);

          // A different device copy is about to be replaced: keep it for Settings > Saves.
          if (local && local.updatedAt !== data.updatedAt && (local.logs?.length !== data.logs?.length || local.logs?.at(-1)?.id !== data.logs?.at(-1)?.id)) {
            try {
              localStorage.setItem(`${REPLACED_EXP_PREFIX}${userId}_${data.id}`, JSON.stringify(local));
            } catch (_) {}
          }

          // Write-through to local cache for offline resilience
          try {
            localStorage.setItem(key, JSON.stringify(data));
          } catch (_) {}
        });
        for (const exp of unsynced) void saveExperienceToCloud(exp).catch(() => {});

        // Firestore is the source of truth — cloud list replaces local list
        cloudExps.sort(
          (a, b) => new Date(b.updatedAt || b.createdAt).getTime() - new Date(a.updatedAt || a.createdAt).getTime()
        );
        onUpdate(cloudExps);
      },
      (err) => {
        if (cancelled.current) return;
        handleFirestoreError(err, OperationType.LIST, `users/${userId}/experiences`);
        if (onError) onError(err.message);

        // Offline fallback — serve from user-scoped local cache
        const fallback = getLocalExperiences(userId)
          .filter(e => e.userId === userId)
          .map(reconstructFogMatrix);
        onUpdate(fallback);
      }
    );

    return () => {
      cancelled.current = true;
      unsubscribeFirestore();
    };
  }

  // ---------------------------------------------------------------------------
  // Guest user path — localStorage only
  // ---------------------------------------------------------------------------
  const guestExps = getLocalExperiences()
    .filter(e => e.userId === 'guest' || !e.userId)
    .map(reconstructFogMatrix);
  onUpdate(guestExps);

  const handleLocalChange = () => {
    if (cancelled.current) return;
    const fresh = getLocalExperiences()
      .filter(e => e.userId === 'guest' || !e.userId)
      .map(reconstructFogMatrix);
    onUpdate(fresh);
  };

  window.addEventListener(EXPERIENCE_CHANGE_EVENT, handleLocalChange);
  window.addEventListener('storage', handleLocalChange);

  return () => {
    cancelled.current = true;
    window.removeEventListener(EXPERIENCE_CHANGE_EVENT, handleLocalChange);
    window.removeEventListener('storage', handleLocalChange);
  };
}

// ---------------------------------------------------------------------------
// Delete Experience
// ---------------------------------------------------------------------------
export async function deleteExperienceFromCloud(experienceId: string): Promise<SaveResult> {
  const currentUser = auth.currentUser;
  const actualUserId = currentUser ? currentUser.uid : null;

  try {
    // Remove from local cache
    if (actualUserId) {
      try { localStorage.removeItem(`${USER_EXP_PREFIX}${actualUserId}_${experienceId}`); } catch (_) {}
    }
    try { localStorage.removeItem(`${LEGACY_EXP_PREFIX}${experienceId}`); } catch (_) {}
    try { localStorage.removeItem(`${GUEST_EXP_PREFIX}${experienceId}`); } catch (_) {}

    notifyLocalExperienceChange();

    if (actualUserId) {
      await deleteDoc(doc(db, 'users', actualUserId, 'experiences', experienceId));
    }

    return { ok: true };
  } catch (err: any) {
    handleFirestoreError(err, OperationType.DELETE, `users/${actualUserId}/experiences/${experienceId}`);
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * True when the browser is online but requests to Firestore are refused before they leave
 * the browser, which is what an ad blocker or privacy extension does (ERR_BLOCKED_BY_CLIENT).
 * The SDK only retries quietly in that case, so the player would never learn their saves
 * are not reaching the cloud.
 */
export async function cloudSyncBlocked(timeoutMs = 8000): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    // no-cors: any answer from Google proves the path is open; only a block or no network throws.
    await fetch('https://firestore.googleapis.com/', { mode: 'no-cors', cache: 'no-store', signal: ctrl.signal });
    return false;
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') return false;
    // Rule out "no network at all": Google's own static host should still answer.
    try {
      await fetch('https://www.gstatic.com/generate_204', { mode: 'no-cors', cache: 'no-store', signal: ctrl.signal });
      return true;
    } catch (_) {
      return false;
    }
  } finally {
    clearTimeout(t);
  }
}
