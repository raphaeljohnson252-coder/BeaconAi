import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import type { User } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;
export const GMAIL_SCOPES = ['https://www.googleapis.com/auth/gmail.readonly'] as const;

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
for (const scope of GMAIL_SCOPES) {
  googleProvider.addScope(scope);
}

// Persistent Gmail OAuth access token cache (survives refreshes & reopened tabs for Google's 1h token lifetime, cleared on sign-out)
const GMAIL_TOKEN_STORAGE_KEY = 'beaconmail-gmail-session';
const GMAIL_CONNECTED_BEFORE_PREFIX = 'beaconmail-gmail-linked:';
const GMAIL_TOKEN_TTL_MS = 55 * 60 * 1000;

interface StoredGmailSession {
  uid: string;
  token: string;
  expiresAt: number;
}

let cachedGmailAccessToken: string | null = null;
const tokenListeners = new Set<(token: string | null) => void>();

function notifyTokenListeners(token: string | null) {
  for (const listener of tokenListeners) {
    listener(token);
  }
}

function readStoredGmailSession(): StoredGmailSession | null {
  try {
    const raw =
      localStorage.getItem(GMAIL_TOKEN_STORAGE_KEY) ||
      sessionStorage.getItem(GMAIL_TOKEN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredGmailSession>;
    if (
      typeof parsed.uid === 'string' &&
      typeof parsed.token === 'string' &&
      parsed.token.length > 0 &&
      typeof parsed.expiresAt === 'number' &&
      Date.now() < parsed.expiresAt
    ) {
      return { uid: parsed.uid, token: parsed.token, expiresAt: parsed.expiresAt };
    }
    localStorage.removeItem(GMAIL_TOKEN_STORAGE_KEY);
    sessionStorage.removeItem(GMAIL_TOKEN_STORAGE_KEY);
    return null;
  } catch {
    return null;
  }
}

function writeStoredGmailSession(uid: string, token: string): void {
  try {
    const payload: StoredGmailSession = {
      uid,
      token,
      expiresAt: Date.now() + GMAIL_TOKEN_TTL_MS,
    };
    localStorage.setItem(GMAIL_TOKEN_STORAGE_KEY, JSON.stringify(payload));
    localStorage.setItem(`${GMAIL_CONNECTED_BEFORE_PREFIX}${uid}`, '1');
    sessionStorage.removeItem(GMAIL_TOKEN_STORAGE_KEY);
  } catch {
    // Ignore storage errors (e.g. private browsing restrictions)
  }
}

function removeStoredGmailSession(): void {
  try {
    localStorage.removeItem(GMAIL_TOKEN_STORAGE_KEY);
    sessionStorage.removeItem(GMAIL_TOKEN_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function hasLinkedGmailPreviously(uid: string): boolean {
  try {
    return localStorage.getItem(`${GMAIL_CONNECTED_BEFORE_PREFIX}${uid}`) === '1';
  } catch {
    return false;
  }
}

export function getGmailAccessToken(): string | null {
  return cachedGmailAccessToken;
}

export function restoreGmailAccessTokenForUser(uid: string): string | null {
  if (cachedGmailAccessToken) {
    const stored = readStoredGmailSession();
    if (!stored || stored.uid === uid) {
      return cachedGmailAccessToken;
    }
  }
  const stored = readStoredGmailSession();
  if (stored && stored.uid === uid) {
    cachedGmailAccessToken = stored.token;
    notifyTokenListeners(stored.token);
    return stored.token;
  }
  if (cachedGmailAccessToken !== null) {
    cachedGmailAccessToken = null;
    notifyTokenListeners(null);
  }
  return null;
}

export function clearGmailAccessToken(): void {
  removeStoredGmailSession();
  if (cachedGmailAccessToken !== null) {
    cachedGmailAccessToken = null;
    notifyTokenListeners(null);
  }
}

export function subscribeGmailAccessToken(listener: (token: string | null) => void): () => void {
  tokenListeners.add(listener);
  return () => {
    tokenListeners.delete(listener);
  };
}

// Standard Google Sign-In without restricted Gmail scopes so any team member can sign in immediately
export async function signInWithGoogleBasic(): Promise<User> {
  const basicProvider = new GoogleAuthProvider();
  const result = await signInWithPopup(auth, basicProvider);
  return result.user;
}

export async function signInWithGoogleAndGmail(
  forceConsent = false,
  loginHint?: string
): Promise<{ user: User; accessToken: string | null }> {
  const provider = new GoogleAuthProvider();
  for (const scope of GMAIL_SCOPES) {
    provider.addScope(scope);
  }
  const params: Record<string, string> = {};
  if (forceConsent) {
    params.prompt = 'consent select_account';
  }
  if (loginHint && loginHint.includes('@')) {
    params.login_hint = loginHint;
  }
  if (Object.keys(params).length > 0) {
    provider.setCustomParameters(params);
  }
  const result = await signInWithPopup(auth, provider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  const accessToken = credential?.accessToken || null;
  if (accessToken) {
    cachedGmailAccessToken = accessToken;
    writeStoredGmailSession(result.user.uid, accessToken);
    notifyTokenListeners(accessToken);
  }
  return { user: result.user, accessToken };
}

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
    providerInfo?: Array<{
      providerId?: string | null;
      email?: string | null;
    }>;
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();
