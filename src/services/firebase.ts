import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore';
import productionConfig from '../../firebase-applet-config.json';
import testConfig from '../../firebase-config.test.json';

// Production by default. VITE_FIREBASE_ENV=test (local .env.local, Vercel previews) uses the
// separate test project, so trials never touch the production data.
export const isTestEnvironment = import.meta.env.VITE_FIREBASE_ENV === 'test';
const firebaseConfig = isTestEnvironment ? testConfig : productionConfig;

// Initialize Firebase App
const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();

// Initialize Auth
export const auth = getAuth(app);

// Firestore with an IndexedDB cache shared across tabs: the app keeps working
// offline and pending writes are replayed automatically when the network returns.
export const db = initializeFirestore(
  app,
  { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) },
  firebaseConfig.firestoreDatabaseId || '(default)'
);
