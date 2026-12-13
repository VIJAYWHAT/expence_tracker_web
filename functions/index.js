/**
 * FinFlow — Firebase Cloud Functions
 *
 * Provides trusted server-side operations:
 * 1. checkIdentifierAvailability — Checks if username/phone are free without exposing PII
 * 2. finalizeRegistration — Atomically claims username & phone lookups and writes users/{uid}
 * 3. resolveLoginIdentifier — Resolves username or phone number to email for Firebase Auth login
 * 4. updateProfileIdentifiers — Safely updates phone lookup when user changes phone in Settings
 * 5. seedCommonCategories — Admin/setup callable to populate central commonCategories collection
 */

const { onCall, HttpsError } = require('firebase-functions/v2/https');
const admin = require('firebase-admin');

admin.initializeApp();
const db = admin.firestore();

const COMMON_CATEGORIES = [
  // Income
  { id: 'inc_salary', name: 'Salary', type: 'income', icon: 'briefcase', color: '#10b981', active: true },
  { id: 'inc_business', name: 'Business', type: 'income', icon: 'building-2', color: '#059669', active: true },
  { id: 'inc_freelancing', name: 'Freelancing', type: 'income', icon: 'laptop', color: '#14b8a6', active: true },
  { id: 'inc_investment', name: 'Investment', type: 'income', icon: 'trending-up', color: '#0ea5e9', active: true },
  { id: 'inc_gift', name: 'Gift', type: 'income', icon: 'gift', color: '#8b5cf6', active: true },
  { id: 'inc_other', name: 'Other Income', type: 'income', icon: 'plus-circle', color: '#64748b', active: true },

  // Expense
  { id: 'exp_food', name: 'Food', type: 'expense', icon: 'utensils', color: '#f97316', active: true },
  { id: 'exp_snacks', name: 'Snacks', type: 'expense', icon: 'coffee', color: '#f59e0b', active: true },
  { id: 'exp_travel', name: 'Travel', type: 'expense', icon: 'plane', color: '#3b82f6', active: true },
  { id: 'exp_shopping', name: 'Shopping', type: 'expense', icon: 'shopping-bag', color: '#ec4899', active: true },
  { id: 'exp_groceries', name: 'Groceries', type: 'expense', icon: 'shopping-cart', color: '#84cc16', active: true },
  { id: 'exp_bills', name: 'Bills', type: 'expense', icon: 'receipt', color: '#6366f1', active: true },
  { id: 'exp_rent', name: 'Rent', type: 'expense', icon: 'home', color: '#8b5cf6', active: true },
  { id: 'exp_electricity', name: 'Electricity', type: 'expense', icon: 'zap', color: '#eab308', active: true },
  { id: 'exp_entertainment', name: 'Entertainment', type: 'expense', icon: 'film', color: '#e11d48', active: true },
  { id: 'exp_health', name: 'Health', type: 'expense', icon: 'heart-pulse', color: '#ef4444', active: true },
  { id: 'exp_education', name: 'Education', type: 'expense', icon: 'graduation-cap', color: '#0284c7', active: true },
  { id: 'exp_fuel', name: 'Fuel', type: 'expense', icon: 'fuel', color: '#ea580c', active: true },
  { id: 'exp_recharge', name: 'Recharge', type: 'expense', icon: 'smartphone', color: '#06b6d4', active: true },
  { id: 'exp_personal_care', name: 'Personal Care', type: 'expense', icon: 'sparkles', color: '#d946ef', active: true },
  { id: 'exp_other', name: 'Other Expenses', type: 'expense', icon: 'more-horizontal', color: '#64748b', active: true }
];

function normalizeUsername(u) {
  return String(u || '').trim().toLowerCase();
}

function normalizePhone(p) {
  const raw = String(p || '').trim();
  const digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  if (raw.startsWith('+')) return `+${digits}`;
  return digits.length > 10 ? `+${digits}` : digits;
}

/**
 * Checks whether a username and phone number are available before creating an Auth account.
 */
exports.checkIdentifierAvailability = onCall({ cors: true }, async (request) => {
  const username = normalizeUsername(request.data?.username);
  const phoneNumber = normalizePhone(request.data?.phoneNumber);

  const tasks = [];
  if (username) {
    tasks.push(db.collection('userLookups').doc(`username_${username}`).get());
  } else {
    tasks.push(Promise.resolve(null));
  }

  if (phoneNumber) {
    tasks.push(db.collection('userLookups').doc(`phone_${phoneNumber}`).get());
  } else {
    tasks.push(Promise.resolve(null));
  }

  const [userSnap, phoneSnap] = await Promise.all(tasks);

  return {
    usernameAvailable: userSnap ? !userSnap.exists : true,
    phoneAvailable: phoneSnap ? !phoneSnap.exists : true
  };
});

/**
 * Atomically claims username & phone lookups and writes users/{uid} profile.
 * Must be called by a newly authenticated user right after createUserWithEmailAndPassword.
 */
exports.finalizeRegistration = onCall({ cors: true }, async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Authentication required.');
  }

  const uid = request.auth.uid;
  const fullName = String(request.data?.fullName || '').trim();
  const username = normalizeUsername(request.data?.username);
  const phoneNumber = normalizePhone(request.data?.phoneNumber);
  const email = String(request.data?.email || request.auth.token.email || '').trim().toLowerCase();

  if (!fullName || !username || !phoneNumber || !email) {
    throw new HttpsError('invalid-argument', 'Full name, username, phone number, and email are required.');
  }

  if (!/^[a-z][a-z0-9_]{2,23}$/.test(username)) {
    throw new HttpsError('invalid-argument', 'Invalid username format.');
  }

  const usernameRef = db.collection('userLookups').doc(`username_${username}`);
  const phoneRef = db.collection('userLookups').doc(`phone_${phoneNumber}`);
  const userRef = db.collection('users').doc(uid);

  await db.runTransaction(async (tx) => {
    const [uSnap, pSnap] = await Promise.all([tx.get(usernameRef), tx.get(phoneRef)]);

    if (uSnap.exists && uSnap.data().uid !== uid) {
      throw new HttpsError('already-exists', 'This username is already taken.');
    }
    if (pSnap.exists && pSnap.data().uid !== uid) {
      throw new HttpsError('already-exists', 'This phone number is already registered.');
    }

    tx.set(usernameRef, {
      uid,
      email,
      type: 'username',
      value: username,
      createdAt: admin.firestore.FieldValue.serverTimestamp()
    });

    tx.set(phoneRef, {
      uid,
      email,
      type: 'phone',
      value: phoneNumber,
      createdAt: admin.firestore.FieldValue.serverTimestamp()
    });

    tx.set(userRef, {
      fullName,
      username,
      email,
      phoneNumber,
      currency: 'INR',
      theme: 'light',
      monthlyBudget: 0,
      budgetWarningPct: 80,
      createdAt: admin.firestore.FieldValue.serverTimestamp()
    });
  });

  return { success: true };
});

/**
 * Resolves a username or phone number to the corresponding user's email address
 * so the client can authenticate via Firebase Auth signInWithEmailAndPassword.
 */
exports.resolveLoginIdentifier = onCall({ cors: true }, async (request) => {
  const type = request.data?.type;
  const rawIdentifier = request.data?.identifier;

  if (!['username', 'phone'].includes(type) || !rawIdentifier) {
    throw new HttpsError('invalid-argument', 'Valid identifier type and value are required.');
  }

  const normalized = type === 'username'
    ? normalizeUsername(rawIdentifier)
    : normalizePhone(rawIdentifier);

  const docId = `${type}_${normalized}`;
  const snap = await db.collection('userLookups').doc(docId).get();

  if (!snap.exists) {
    throw new HttpsError('not-found', `No account found with that ${type}.`);
  }

  const { email } = snap.data();
  if (!email) {
    throw new HttpsError('not-found', 'Account record is incomplete.');
  }

  return { email };
});

/**
 * Updates a user's phone number lookup atomically when edited from Settings.
 */
exports.updateProfileIdentifiers = onCall({ cors: true }, async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Authentication required.');
  }

  const uid = request.auth.uid;
  const newPhone = normalizePhone(request.data?.phoneNumber);
  if (!newPhone) {
    throw new HttpsError('invalid-argument', 'Valid phone number is required.');
  }

  const userRef = db.collection('users').doc(uid);

  await db.runTransaction(async (tx) => {
    const userSnap = await tx.get(userRef);
    if (!userSnap.exists) {
      throw new HttpsError('not-found', 'User profile not found.');
    }

    const userData = userSnap.data();
    const oldPhone = normalizePhone(userData.phoneNumber);
    if (oldPhone === newPhone) return;

    const newPhoneRef = db.collection('userLookups').doc(`phone_${newPhone}`);
    const newPhoneSnap = await tx.get(newPhoneRef);

    if (newPhoneSnap.exists && newPhoneSnap.data().uid !== uid) {
      throw new HttpsError('already-exists', 'This phone number is already used by another account.');
    }

    if (oldPhone) {
      const oldPhoneRef = db.collection('userLookups').doc(`phone_${oldPhone}`);
      tx.delete(oldPhoneRef);
    }

    tx.set(newPhoneRef, {
      uid,
      email: userData.email,
      type: 'phone',
      value: newPhone,
      updatedAt: admin.firestore.FieldValue.serverTimestamp()
    });

    tx.update(userRef, {
      phoneNumber: newPhone,
      updatedAt: admin.firestore.FieldValue.serverTimestamp()
    });
  });

  return { success: true, phoneNumber: newPhone };
});

/**
 * Seeds the central commonCategories collection idempotently.
 * Can be called once by any signed-in user if commonCategories is empty, or via Admin script.
 */
exports.seedCommonCategories = onCall({ cors: true }, async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Authentication required.');
  }

  const existing = await db.collection('commonCategories').limit(1).get();
  if (!existing.empty) {
    return { seeded: false, message: 'Common categories already exist.' };
  }

  const batch = db.batch();
  for (const cat of COMMON_CATEGORIES) {
    const ref = db.collection('commonCategories').doc(cat.id);
    batch.set(ref, {
      name: cat.name,
      type: cat.type,
      icon: cat.icon,
      color: cat.color,
      active: cat.active
    });
  }
  await batch.commit();

  return { seeded: true, count: COMMON_CATEGORIES.length };
});
