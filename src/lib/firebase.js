import { initializeApp } from "firebase/app";
import { getAuth, GoogleAuthProvider } from "firebase/auth";
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from "firebase/firestore";
import { getStorage } from "firebase/storage";
import { getFunctions, httpsCallable } from "firebase/functions";

// Production Firebase Config
const productionConfig = {
  apiKey: "AIzaSyDeO8mQsjs0C2fzlNkC4QZ2GYZUFBL4Oic",
  authDomain: "placement-management-6133f.firebaseapp.com",
  projectId: "placement-management-6133f",
  storageBucket: "placement-management-6133f.firebasestorage.app",
  messagingSenderId: "123326226580",
  appId: "1:123326226580:web:66f55b2451bd4d52db9481",
  measurementId: "G-X7GEBWP384"
};

// Staging Firebase Config
const stagingConfig = {
  apiKey: "AIzaSyBjGg7BjeH7AxA5btvyoX5c-6QIyLkfAro",
  authDomain: "placement-mgmt-staging.firebaseapp.com",
  projectId: "placement-mgmt-staging",
  storageBucket: "placement-mgmt-staging.firebasestorage.app",
  messagingSenderId: "285193500177",
  appId: "1:285193500177:web:d260979defffde9369e3b0",
};

const currentHostname = typeof window !== 'undefined' ? window.location.hostname : ''
const isStagingHost =
  currentHostname === 'localhost' ||
  currentHostname === '127.0.0.1' ||
  currentHostname.includes('placement-mgmt-staging')

const firebaseConfig = isStagingHost ? stagingConfig : productionConfig;

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();

// Firestore with a persistent (IndexedDB) local cache so repeat app opens serve
// the last-synced data instantly and sync in the background — instead of
// re-downloading the whole collection over the network every time (the cause of
// slow mobile loads / "reloads every time"). persistentMultipleTabManager keeps
// multiple open tabs consistent. Falls back to the default in-memory cache if
// IndexedDB is unavailable (private mode, old browser, blocked storage) so the
// app never fails to start.
let _db;
try {
  _db = initializeFirestore(app, {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
  });
} catch (e) {
  console.warn('Firestore persistent cache unavailable, using in-memory cache:', e?.message || e);
  _db = getFirestore(app);
}
export const db = _db;
export const storage = getStorage(app);
const functions = getFunctions(app, 'asia-south1');
export const callPushFilteredToSheet = httpsCallable(functions, 'pushFilteredToSheet');
export const callEnrichContacts = httpsCallable(functions, 'enrichContacts');
export const callSearchPeople = httpsCallable(functions, 'searchPeople');
// Gemini proxy. The API key stays in Secret Manager — it must never be a
// VITE_ var again, because Vite inlines those into the public bundle.
export const callGeminiFn = httpsCallable(functions, 'callGemini');

// IAM — PC committees and membership (functions/iam.js). All of these are
// master-admin only, re-checked server-side against roles/{uid}.
export const callCreatePcGroup = httpsCallable(functions, 'createPcGroup');
export const callDeactivatePcGroup = httpsCallable(functions, 'deactivatePcGroup');
export const callUpsertMember = httpsCallable(functions, 'upsertMember');
// First-login provisioning. The client cannot create roles/{uid} itself —
// firestore.rules denies it — so this callable does it server-side after
// checking the allowlist.
export const callBootstrapOwnRole = httpsCallable(functions, 'bootstrapOwnRole');
export const callDeactivateMember = httpsCallable(functions, 'deactivateMember');
export const ENVIRONMENT = isStagingHost ? 'staging' : 'production';
