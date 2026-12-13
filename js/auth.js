/**
 * Authentication Service & Protected Route Guards
 * Runs 100% on the free Firebase Spark Plan (no Cloud Functions required).
 * Supports Email, Username, and Phone Number login via secure single-doc `userLookups`,
 * Registration with atomic uniqueness enforcement, Password Reset, and Session Persistence.
 */

import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  sendPasswordResetEmail,
  updateProfile,
  onAuthStateChanged
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import {
  doc,
  getDoc,
  setDoc,
  runTransaction,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import { auth, db, applyAuthPersistence, isFirebaseConfigured } from './firebase.js';
import {
  normalizeUsername,
  normalizePhone,
  detectLoginIdentifierType,
  validateEmail,
  validateUsername,
  validatePhone,
  validateFullName,
  validatePassword
} from './validation.js';
import { applyTheme, setActiveCurrency } from './utils.js';

/**
 * Converts Firebase error codes into clear, beginner-friendly messages.
 */
export function getFriendlyAuthError(err) {
  const code = err?.code || '';
  const msg = err?.message || '';

  const map = {
    'auth/email-already-in-use': 'An account with this email address already exists.',
    'auth/invalid-email': 'Please enter a valid email address.',
    'auth/weak-password': 'Password is too weak. Use at least 8 characters with letters and numbers.',
    'auth/user-not-found': 'No account found with those credentials.',
    'auth/wrong-password': 'Incorrect password. Please try again.',
    'auth/invalid-credential': 'Invalid login credentials. Please check your details and password.',
    'auth/operation-not-allowed':
      'Email/Password sign-in is not enabled in Firebase Console. Go to Authentication -> Sign-in method and enable Email/Password.',
    'auth/unauthorized-domain':
      'This domain is not authorized for Firebase Auth. Open http://localhost:5000 or add this host under Firebase Console -> Authentication -> Settings -> Authorized domains.',
    'auth/invalid-api-key': 'Invalid Firebase API key in js/firebase-config.js.',
    'auth/too-many-requests': 'Too many failed attempts. Please wait a few minutes or reset your password.',
    'auth/network-request-failed': 'Network error. Please check your internet connection.',
    'permission-denied':
      'Permission denied by Firestore security rules. Please run "firebase deploy --only firestore:rules" and verify your setup.',
    'unavailable':
      'Could not connect to Cloud Firestore. Ensure Firestore Database is created in Firebase Console and check your internet connection.',
    'failed-precondition':
      'Firestore database is not ready yet. Make sure Cloud Firestore is created in Firebase Console.'
  };

  if (map[code]) return map[code];
  if (msg && !msg.includes('Firebase:')) return msg;
  if (code) return `Authentication failed (${code}). ${msg}`;
  return 'Something went wrong during authentication. Please try again.';
}

/**
 * Checks whether a username and phone number are available before creating an Auth account.
 * Uses exact single-document `getDoc` (list queries are blocked by firestore.rules).
 */
async function ensureIdentifiersAvailable(normUsername, normPhone) {
  const [userSnap, phoneSnap] = await Promise.all([
    getDoc(doc(db, 'userLookups', `username_${normUsername}`)),
    getDoc(doc(db, 'userLookups', `phone_${normPhone}`))
  ]);

  if (userSnap.exists()) {
    throw new Error('This username is already taken. Please choose another.');
  }
  if (phoneSnap.exists()) {
    throw new Error('This phone number is already associated with another account.');
  }
}

/**
 * Registers a new user with Firebase Auth and atomically claims their username, phone lookup,
 * and Firestore profile document inside a Firestore transaction.
 */
export async function registerUser({ fullName, username, phoneNumber, email, password, confirmPassword }) {
  if (!isFirebaseConfigured()) {
    throw new Error('Firebase is not configured yet. Please add your credentials in js/firebase-config.js.');
  }

  const nameErr = validateFullName(fullName);
  if (nameErr) throw new Error(nameErr);

  const userErr = validateUsername(username);
  if (userErr) throw new Error(userErr);

  const phoneErr = validatePhone(phoneNumber, true);
  if (phoneErr) throw new Error(phoneErr);

  const emailErr = validateEmail(email);
  if (emailErr) throw new Error(emailErr);

  const passErr = validatePassword(password);
  if (passErr) throw new Error(passErr);

  if (password !== confirmPassword) {
    throw new Error('Passwords do not match.');
  }

  const normUsername = normalizeUsername(username);
  const normPhone = normalizePhone(phoneNumber);
  const cleanEmail = email.trim().toLowerCase();
  const cleanName = fullName.trim();

  // Check uniqueness before creating Firebase Auth user
  await ensureIdentifiersAvailable(normUsername, normPhone);

  // Create Firebase Auth user (Firebase handles password hashing securely)
  const credential = await createUserWithEmailAndPassword(auth, cleanEmail, password);
  const user = credential.user;

  try {
    await updateProfile(user, { displayName: cleanName });
    // Ensure the fresh Auth ID token is propagated before Firestore writes
    await user.getIdToken(true);

    const usernameRef = doc(db, 'userLookups', `username_${normUsername}`);
    const phoneRef = doc(db, 'userLookups', `phone_${normPhone}`);
    const userRef = doc(db, 'users', user.uid);

    await runTransaction(db, async (tx) => {
      const [uSnap, pSnap] = await Promise.all([tx.get(usernameRef), tx.get(phoneRef)]);

      if (uSnap.exists()) {
        throw new Error('This username was just claimed. Please choose another.');
      }
      if (pSnap.exists()) {
        throw new Error('This phone number is already associated with another account.');
      }

      tx.set(usernameRef, {
        uid: user.uid,
        email: cleanEmail,
        type: 'username',
        createdAt: serverTimestamp()
      });

      tx.set(phoneRef, {
        uid: user.uid,
        email: cleanEmail,
        type: 'phone',
        createdAt: serverTimestamp()
      });

      tx.set(userRef, {
        fullName: cleanName,
        username: normUsername,
        email: cleanEmail,
        phoneNumber: normPhone,
        currency: 'INR',
        theme: 'light',
        monthlyBudget: 0,
        budgetWarningPct: 80,
        createdAt: serverTimestamp()
      });
    });

    return user;
  } catch (err) {
    // Roll back Auth user if Firestore transaction fails so no orphan Auth account remains
    try {
      await user.delete();
    } catch {
      // Ignore rollback errors
    }
    throw err;
  }
}

/**
 * Logs in using Email, Username, or Phone Number + Password.
 * Username & Phone resolve via exact single-doc `getDoc` on `userLookups/{type}_{normalized}`.
 */
export async function loginWithIdentifier({ identifier, password, rememberMe = true }) {
  if (!isFirebaseConfigured()) {
    throw new Error('Firebase is not configured yet. Please add your credentials in js/firebase-config.js.');
  }

  const rawId = String(identifier || '').trim();
  if (!rawId) throw new Error('Please enter your email, username, or phone number.');
  if (!password) throw new Error('Please enter your password.');

  await applyAuthPersistence(rememberMe);

  const idType = detectLoginIdentifierType(rawId);
  let emailToUse = rawId;

  if (idType === 'username' || idType === 'phone') {
    const normalized = idType === 'username' ? normalizeUsername(rawId) : normalizePhone(rawId);
    const snap = await getDoc(doc(db, 'userLookups', `${idType}_${normalized}`));
    if (!snap.exists() || !snap.data()?.email) {
      throw new Error(`No account found with that ${idType === 'phone' ? 'phone number' : 'username'}.`);
    }
    emailToUse = snap.data().email;
  } else {
    const emailErr = validateEmail(rawId);
    if (emailErr) throw new Error(emailErr);
  }

  const credential = await signInWithEmailAndPassword(auth, emailToUse.trim(), password);
  return credential.user;
}

/**
 * Sends a Firebase password reset email.
 */
export async function requestPasswordReset(email) {
  if (!isFirebaseConfigured()) {
    throw new Error('Firebase is not configured yet. Please add your credentials in js/firebase-config.js.');
  }
  const emailErr = validateEmail(email);
  if (emailErr) throw new Error(emailErr);
  await sendPasswordResetEmail(auth, email.trim());
}

/**
 * Signs out the current user and redirects to login.
 */
export async function logoutUser(redirectTo = '../login.html') {
  if (auth) {
    await signOut(auth);
  }
  window.location.href = redirectTo;
}

/**
 * Loads the logged-in user's Firestore profile document (creating a fallback if missing).
 */
export async function loadUserProfile(user) {
  if (!user || !db) return null;
  const userRef = doc(db, 'users', user.uid);
  const snap = await getDoc(userRef);

  if (snap.exists()) {
    const profile = { id: snap.id, ...snap.data() };
    if (profile.currency) setActiveCurrency(profile.currency);
    if (profile.theme) applyTheme(profile.theme, true);
    return profile;
  }

  const fallback = {
    fullName: user.displayName || 'FinFlow User',
    username: '',
    email: user.email || '',
    phoneNumber: '',
    currency: 'INR',
    theme: 'light',
    monthlyBudget: 0,
    budgetWarningPct: 80,
    createdAt: serverTimestamp()
  };
  await setDoc(userRef, fallback);
  return { id: user.uid, ...fallback };
}

/**
 * Protects authenticated pages inside /pages/*.html.
 * Redirects unauthenticated users to ../login.html.
 */
export function requireAuth({ loginPath = '../login.html' } = {}) {
  return new Promise((resolve) => {
    if (!isFirebaseConfigured() || !auth) {
      window.location.href = loginPath;
      return;
    }

    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      unsubscribe();
      if (!user) {
        window.location.href = loginPath;
        return;
      }
      try {
        const profile = await loadUserProfile(user);
        resolve({ user, profile });
      } catch (err) {
        console.error('Failed to load user profile:', err);
        resolve({
          user,
          profile: {
            fullName: user.displayName || 'User',
            email: user.email,
            currency: 'INR',
            theme: 'light'
          }
        });
      }
    });
  });
}

/**
 * Redirects already-authenticated users away from login/register pages to the dashboard.
 */
export function redirectIfAuthenticated(dashboardPath = 'pages/dashboard.html') {
  if (!isFirebaseConfigured() || !auth) return;
  const unsubscribe = onAuthStateChanged(auth, (user) => {
    unsubscribe();
    if (user) {
      window.location.href = dashboardPath;
    }
  });
}
