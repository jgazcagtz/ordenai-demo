import { initializeApp, type FirebaseApp } from "firebase/app";
import { getAuth } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';
import { getStorage, type FirebaseStorage } from 'firebase/storage';

// Firebase configuration — reads from VITE_FIREBASE_* environment variables.
// Set these in .env (local) or Vercel env vars (production).
// See .env.example for the full list.
const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

const hasConfig = !!(firebaseConfig.apiKey && firebaseConfig.projectId);

if (!hasConfig) {
  console.error(
    'Firebase configuration missing. Copy .env.example to .env and fill in your Firebase credentials.'
  );
}

// Only initialize Firebase if config is present. Without config, exported
// auth/db will be undefined; callers will fail at use time with a clear error.
let _app: FirebaseApp | undefined;
let _auth: ReturnType<typeof getAuth> | undefined;
let _db: ReturnType<typeof getFirestore> | undefined;

if (hasConfig) {
  _app = initializeApp(firebaseConfig);
  _auth = getAuth(_app);
  _db = getFirestore(_app);
}

export const firebaseReady = hasConfig;
export const auth = _auth!;
export const db = _db!;

// Storage is lazy — some Firebase projects have Storage disabled. Initializing
// at module load would throw "Service storage is not available" and crash the
// whole app. Callers (product image uploader) get a helpful error at use time.
let _storage: FirebaseStorage | null = null;
let _storageError: Error | null = null;
export function getStorageInstance(): FirebaseStorage {
  if (_storage) return _storage;
  if (_storageError) throw _storageError;
  if (!_app) {
    _storageError = new Error('Firebase not configured');
    throw _storageError;
  }
  try {
    _storage = getStorage(_app);
    return _storage;
  } catch (err) {
    _storageError = err instanceof Error ? err : new Error(String(err));
    throw _storageError;
  }
}

let _appCheckPromise: Promise<import('firebase/app-check').AppCheck | null> | null = null;

export async function getAppCheckToken(): Promise<string | null> {
  const siteKey = import.meta.env.VITE_FIREBASE_APPCHECK_SITE_KEY;
  if (!_app || !siteKey || typeof window === 'undefined') return null;

  if (!_appCheckPromise) {
    _appCheckPromise = import('firebase/app-check').then((appCheckModule) =>
      appCheckModule.initializeAppCheck(_app!, {
        provider: new appCheckModule.ReCaptchaEnterpriseProvider(siteKey),
        isTokenAutoRefreshEnabled: true,
      })
    );
  }

  const appCheck = await _appCheckPromise;
  if (!appCheck) return null;
  const { getToken } = await import('firebase/app-check');
  return (await getToken(appCheck)).token;
}
