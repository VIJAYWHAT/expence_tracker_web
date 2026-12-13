/**
 * Firebase Modular SDK Initialization (v10.14.1)
 * Configured for 100% Free Firebase Spark Plan (Auth, Firestore, Hosting).
 */

import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import {
  getAuth,
  setPersistence,
  browserLocalPersistence,
  browserSessionPersistence
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  getFirestore
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import { firebaseConfig, isFirebaseConfigured } from './firebase-config.js';

let app = null;
let auth = null;
let db = null;

if (isFirebaseConfigured()) {
  app = initializeApp(firebaseConfig);
  auth = getAuth(app);

  // Enable multi-tab IndexedDB persistence when supported by the browser
  try {
    db = initializeFirestore(app, {
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager()
      })
    });
  } catch (err) {
    console.warn('Persistent Firestore cache unavailable, falling back to default:', err);
    db = getFirestore(app);
  }
}

/**
 * Sets Firebase Auth persistence mode.
 * @param {boolean} rememberMe
 */
export async function applyAuthPersistence(rememberMe = true) {
  if (!auth) return;
  await setPersistence(auth, rememberMe ? browserLocalPersistence : browserSessionPersistence);
}

export { app, auth, db, isFirebaseConfigured };
