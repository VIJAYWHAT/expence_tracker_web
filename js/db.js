/**
 * Cloud Firestore Data Access Layer
 * Clean separation of database operations for:
 * - User profile & preferences
 * - Common & Custom categories
 * - Income & Expense transactions
 * - Borrowed & Lent loans + atomic Repayment subcollection
 */

import {
  collection,
  doc,
  getDoc,
  getDocs,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  limit,
  onSnapshot,
  runTransaction,
  writeBatch,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import { db } from './firebase.js';
import { roundMoney } from './utils.js';

/**
 * Built-in default common categories catalog.
 * Used as fallback if central `commonCategories` collection in Firestore has not been seeded yet.
 */
export const DEFAULT_COMMON_CATEGORIES = [
  // Income
  { id: 'inc_salary', name: 'Salary', type: 'income', icon: 'briefcase', color: '#10b981', isCommon: true, active: true },
  { id: 'inc_business', name: 'Business', type: 'income', icon: 'building-2', color: '#059669', isCommon: true, active: true },
  { id: 'inc_freelancing', name: 'Freelancing', type: 'income', icon: 'laptop', color: '#14b8a6', isCommon: true, active: true },
  { id: 'inc_investment', name: 'Investment', type: 'income', icon: 'trending-up', color: '#0ea5e9', isCommon: true, active: true },
  { id: 'inc_gift', name: 'Gift', type: 'income', icon: 'gift', color: '#8b5cf6', isCommon: true, active: true },
  { id: 'inc_other', name: 'Other Income', type: 'income', icon: 'plus-circle', color: '#64748b', isCommon: true, active: true },

  // Expense
  { id: 'exp_food', name: 'Food', type: 'expense', icon: 'utensils', color: '#f97316', isCommon: true, active: true },
  { id: 'exp_snacks', name: 'Snacks', type: 'expense', icon: 'coffee', color: '#f59e0b', isCommon: true, active: true },
  { id: 'exp_travel', name: 'Travel', type: 'expense', icon: 'plane', color: '#3b82f6', isCommon: true, active: true },
  { id: 'exp_shopping', name: 'Shopping', type: 'expense', icon: 'shopping-bag', color: '#ec4899', isCommon: true, active: true },
  { id: 'exp_groceries', name: 'Groceries', type: 'expense', icon: 'shopping-cart', color: '#84cc16', isCommon: true, active: true },
  { id: 'exp_bills', name: 'Bills', type: 'expense', icon: 'receipt', color: '#6366f1', isCommon: true, active: true },
  { id: 'exp_rent', name: 'Rent', type: 'expense', icon: 'home', color: '#8b5cf6', isCommon: true, active: true },
  { id: 'exp_electricity', name: 'Electricity', type: 'expense', icon: 'zap', color: '#eab308', isCommon: true, active: true },
  { id: 'exp_entertainment', name: 'Entertainment', type: 'expense', icon: 'film', color: '#e11d48', isCommon: true, active: true },
  { id: 'exp_health', name: 'Health', type: 'expense', icon: 'heart-pulse', color: '#ef4444', isCommon: true, active: true },
  { id: 'exp_education', name: 'Education', type: 'expense', icon: 'graduation-cap', color: '#0284c7', isCommon: true, active: true },
  { id: 'exp_fuel', name: 'Fuel', type: 'expense', icon: 'fuel', color: '#ea580c', isCommon: true, active: true },
  { id: 'exp_recharge', name: 'Recharge', type: 'expense', icon: 'smartphone', color: '#06b6d4', isCommon: true, active: true },
  { id: 'exp_personal_care', name: 'Personal Care', type: 'expense', icon: 'sparkles', color: '#d946ef', isCommon: true, active: true },
  { id: 'exp_other', name: 'Other Expenses', type: 'expense', icon: 'more-horizontal', color: '#64748b', isCommon: true, active: true }
];

export const PAYMENT_METHODS = ['UPI', 'Cash', 'Card', 'Bank Transfer', 'Other'];

/* ==========================================================================
   User Profile
   ========================================================================== */

export async function updateUserProfile(uid, updates) {
  const userRef = doc(db, 'users', uid);
  await updateDoc(userRef, {
    ...updates,
    updatedAt: serverTimestamp()
  });
}

/**
 * Updates a user's phone number and its `userLookups/phone_*` entry atomically
 * using a Firestore transaction (Spark-plan compatible).
 */
export async function updateUserPhoneLookup(uid, email, oldPhone, newPhone) {
  const userRef = doc(db, 'users', uid);

  await runTransaction(db, async (tx) => {
    const newPhoneRef = newPhone ? doc(db, 'userLookups', `phone_${newPhone}`) : null;
    const oldPhoneRef = oldPhone ? doc(db, 'userLookups', `phone_${oldPhone}`) : null;

    if (newPhoneRef) {
      const newSnap = await tx.get(newPhoneRef);
      if (newSnap.exists() && newSnap.data().uid !== uid) {
        throw new Error('This phone number is already used by another account.');
      }
    }

    let oldOwnedByUser = false;
    if (oldPhoneRef && oldPhone !== newPhone) {
      const oldSnap = await tx.get(oldPhoneRef);
      if (oldSnap.exists() && oldSnap.data().uid === uid) {
        oldOwnedByUser = true;
      }
    }

    if (oldOwnedByUser && oldPhoneRef) {
      tx.delete(oldPhoneRef);
    }

    if (newPhoneRef) {
      tx.set(newPhoneRef, {
        uid,
        email: String(email || '').trim().toLowerCase(),
        type: 'phone',
        updatedAt: serverTimestamp()
      });
    }

    tx.update(userRef, {
      phoneNumber: newPhone || '',
      updatedAt: serverTimestamp()
    });
  });
}

/* ==========================================================================
   Categories (Common + User Custom)
   ========================================================================== */

let commonCategoriesCache = null;

export async function fetchCommonCategories() {
  if (commonCategoriesCache) return commonCategoriesCache;
  try {
    const snap = await getDocs(query(collection(db, 'commonCategories'), where('active', '==', true)));
    if (!snap.empty) {
      commonCategoriesCache = snap.docs.map((d) => ({ id: d.id, ...d.data(), isCommon: true }));
      return commonCategoriesCache;
    }
  } catch (err) {
    console.warn('Could not read commonCategories from Firestore, using default catalog:', err);
  }
  commonCategoriesCache = DEFAULT_COMMON_CATEGORIES;
  return commonCategoriesCache;
}

export async function fetchCustomCategories(uid) {
  const snap = await getDocs(
    query(collection(db, 'users', uid, 'customCategories'), orderBy('name', 'asc'))
  );
  return snap.docs.map((d) => ({ id: d.id, ...d.data(), isCommon: false }));
}

export async function fetchAllCategories(uid) {
  const [common, custom] = await Promise.all([
    fetchCommonCategories(),
    fetchCustomCategories(uid)
  ]);
  return [...common, ...custom];
}

export function subscribeCustomCategories(uid, callback) {
  const q = query(collection(db, 'users', uid, 'customCategories'), orderBy('name', 'asc'));
  return onSnapshot(q, (snap) => {
    const list = snap.docs.map((d) => ({ id: d.id, ...d.data(), isCommon: false }));
    callback(list);
  });
}

export async function createCustomCategory(uid, { name, type, icon, color }) {
  const cleanName = String(name || '').trim();
  const existing = await fetchAllCategories(uid);
  const dup = existing.find(
    (c) => c.type === type && c.name.trim().toLowerCase() === cleanName.toLowerCase()
  );
  if (dup) {
    throw new Error(`A ${type} category named "${dup.name}" already exists.`);
  }

  const ref = await addDoc(collection(db, 'users', uid, 'customCategories'), {
    name: cleanName,
    type,
    icon: icon || 'tag',
    color: color || '#4f46e5',
    createdAt: serverTimestamp()
  });
  return ref.id;
}

export async function updateCustomCategory(uid, categoryId, { name, type, icon, color }) {
  const cleanName = String(name || '').trim();
  const existing = await fetchAllCategories(uid);
  const dup = existing.find(
    (c) =>
      c.id !== categoryId &&
      c.type === type &&
      c.name.trim().toLowerCase() === cleanName.toLowerCase()
  );
  if (dup) {
    throw new Error(`Another ${type} category named "${dup.name}" already exists.`);
  }

  const ref = doc(db, 'users', uid, 'customCategories', categoryId);
  await updateDoc(ref, {
    name: cleanName,
    type,
    icon,
    color,
    updatedAt: serverTimestamp()
  });
}

/**
 * Deletes a custom category WITHOUT altering historical transactions.
 * Transactions store categoryName, categoryColor, and categoryIcon snapshots.
 */
export async function deleteCustomCategory(uid, categoryId) {
  await deleteDoc(doc(db, 'users', uid, 'customCategories', categoryId));
}

/* ==========================================================================
   Transactions (Income & Expense)
   ========================================================================== */

export function subscribeTransactions(uid, callback, maxLimit = 500) {
  const q = query(
    collection(db, 'users', uid, 'transactions'),
    orderBy('date', 'desc'),
    orderBy('createdAt', 'desc'),
    limit(maxLimit)
  );
  return onSnapshot(q, (snap) => {
    const items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    callback(items);
  }, (err) => {
    // Fallback if composite index hasn't finished building yet
    console.warn('Composite transaction index fallback:', err.message);
    const fallbackQ = query(
      collection(db, 'users', uid, 'transactions'),
      orderBy('date', 'desc'),
      limit(maxLimit)
    );
    return onSnapshot(fallbackQ, (snap) => {
      const items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      callback(items);
    });
  });
}

export async function fetchAllTransactions(uid) {
  const snap = await getDocs(
    query(collection(db, 'users', uid, 'transactions'), orderBy('date', 'desc'))
  );
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export async function addTransaction(uid, txData) {
  const payload = {
    type: txData.type,
    amount: roundMoney(txData.amount),
    categoryId: txData.categoryId,
    categoryName: txData.categoryName,
    categoryColor: txData.categoryColor || '#64748b',
    categoryIcon: txData.categoryIcon || 'tag',
    description: String(txData.description || '').trim(),
    date: txData.date,
    paymentMethod: txData.paymentMethod || 'Cash',
    notes: String(txData.notes || '').trim(),
    isRecurring: Boolean(txData.isRecurring),
    recurringFrequency: txData.isRecurring ? (txData.recurringFrequency || 'monthly') : '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };
  const ref = await addDoc(collection(db, 'users', uid, 'transactions'), payload);
  return ref.id;
}

export async function updateTransaction(uid, transactionId, txData) {
  const ref = doc(db, 'users', uid, 'transactions', transactionId);
  await updateDoc(ref, {
    type: txData.type,
    amount: roundMoney(txData.amount),
    categoryId: txData.categoryId,
    categoryName: txData.categoryName,
    categoryColor: txData.categoryColor || '#64748b',
    categoryIcon: txData.categoryIcon || 'tag',
    description: String(txData.description || '').trim(),
    date: txData.date,
    paymentMethod: txData.paymentMethod || 'Cash',
    notes: String(txData.notes || '').trim(),
    isRecurring: Boolean(txData.isRecurring),
    recurringFrequency: txData.isRecurring ? (txData.recurringFrequency || 'monthly') : '',
    updatedAt: serverTimestamp()
  });
}

export async function deleteTransaction(uid, transactionId) {
  await deleteDoc(doc(db, 'users', uid, 'transactions', transactionId));
}

/* ==========================================================================
   Loans (Borrowed & Lent) & Atomic Repayments
   ========================================================================== */

export function subscribeLoans(uid, callback) {
  const q = query(collection(db, 'users', uid, 'loans'), orderBy('date', 'desc'));
  return onSnapshot(q, (snap) => {
    const loans = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    callback(loans);
  });
}

export async function fetchAllLoans(uid) {
  const snap = await getDocs(
    query(collection(db, 'users', uid, 'loans'), orderBy('date', 'desc'))
  );
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export async function addLoan(uid, loanData) {
  const originalAmount = roundMoney(loanData.originalAmount);
  const payload = {
    type: loanData.type, // 'borrowed' | 'lent'
    personName: String(loanData.personName || '').trim(),
    personNameLower: String(loanData.personName || '').trim().toLowerCase(),
    phoneNumber: String(loanData.phoneNumber || '').trim(),
    originalAmount,
    paidAmount: 0,
    outstandingAmount: originalAmount,
    date: loanData.date,
    dueDate: loanData.dueDate || '',
    description: String(loanData.description || '').trim(),
    notes: String(loanData.notes || '').trim(),
    status: 'Pending',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };
  const ref = await addDoc(collection(db, 'users', uid, 'loans'), payload);
  return ref.id;
}

export async function updateLoan(uid, loanId, updates) {
  const loanRef = doc(db, 'users', uid, 'loans', loanId);

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(loanRef);
    if (!snap.exists()) throw new Error('Loan record no longer exists.');

    const existing = snap.data();
    const paidAmount = roundMoney(existing.paidAmount || 0);
    const newOriginal = roundMoney(updates.originalAmount);

    if (newOriginal < paidAmount) {
      throw new Error(
        `Original amount cannot be less than the amount already paid (${paidAmount}).`
      );
    }

    const newOutstanding = roundMoney(Math.max(0, newOriginal - paidAmount));
    let status = 'Pending';
    if (newOutstanding <= 0) status = 'Completed';
    else if (paidAmount > 0) status = 'Partially Paid';

    tx.update(loanRef, {
      type: updates.type || existing.type,
      personName: String(updates.personName || '').trim(),
      personNameLower: String(updates.personName || '').trim().toLowerCase(),
      phoneNumber: String(updates.phoneNumber || '').trim(),
      originalAmount: newOriginal,
      outstandingAmount: newOutstanding,
      date: updates.date,
      dueDate: updates.dueDate || '',
      description: String(updates.description || '').trim(),
      notes: String(updates.notes || '').trim(),
      status,
      updatedAt: serverTimestamp()
    });
  });
}

/**
 * Safely deletes a loan AND all of its nested repayment history documents in a batch.
 */
export async function deleteLoanWithRepayments(uid, loanId) {
  const repaymentsSnap = await getDocs(collection(db, 'users', uid, 'loans', loanId, 'repayments'));
  const batch = writeBatch(db);
  repaymentsSnap.docs.forEach((d) => batch.delete(d.ref));
  batch.delete(doc(db, 'users', uid, 'loans', loanId));
  await batch.commit();
}

export async function fetchRepayments(uid, loanId) {
  const snap = await getDocs(
    query(
      collection(db, 'users', uid, 'loans', loanId, 'repayments'),
      orderBy('date', 'desc')
    )
  );
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export function subscribeRepayments(uid, loanId, callback) {
  const q = query(
    collection(db, 'users', uid, 'loans', loanId, 'repayments'),
    orderBy('date', 'desc')
  );
  return onSnapshot(q, (snap) => {
    callback(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
  });
}

/**
 * Records a partial or full repayment atomically using a Firestore Transaction.
 * Prevents race conditions and preserves the original loan amount + full repayment log.
 */
export async function recordLoanRepayment(uid, loanId, { amount, date, notes = '', paymentMethod = 'Cash' }) {
  const repayAmt = roundMoney(amount);
  if (repayAmt <= 0) throw new Error('Repayment amount must be greater than 0.');

  const loanRef = doc(db, 'users', uid, 'loans', loanId);
  const repaymentRef = doc(collection(db, 'users', uid, 'loans', loanId, 'repayments'));

  return await runTransaction(db, async (tx) => {
    const loanSnap = await tx.get(loanRef);
    if (!loanSnap.exists()) {
      throw new Error('Loan record not found.');
    }

    const loan = loanSnap.data();
    const original = roundMoney(loan.originalAmount);
    const currentOutstanding = roundMoney(loan.outstandingAmount);
    const currentPaid = roundMoney(
      loan.paidAmount !== undefined ? loan.paidAmount : original - currentOutstanding
    );

    if (currentOutstanding <= 0) {
      throw new Error('This loan is already completely settled.');
    }

    if (repayAmt > currentOutstanding) {
      throw new Error(`Repayment cannot exceed the remaining balance (${currentOutstanding}).`);
    }

    const newPaid = roundMoney(currentPaid + repayAmt);
    const newOutstanding = roundMoney(Math.max(0, original - newPaid));
    let newStatus = 'Pending';
    if (newOutstanding <= 0) {
      newStatus = 'Completed';
    } else if (newPaid > 0) {
      newStatus = 'Partially Paid';
    }

    tx.set(repaymentRef, {
      amount: repayAmt,
      date,
      notes: String(notes || '').trim(),
      paymentMethod,
      createdAt: serverTimestamp()
    });

    tx.update(loanRef, {
      paidAmount: newPaid,
      outstandingAmount: newOutstanding,
      status: newStatus,
      updatedAt: serverTimestamp()
    });

    return {
      repaymentId: repaymentRef.id,
      newPaid,
      newOutstanding,
      newStatus
    };
  });
}

/**
 * Deletes an erroneous repayment entry and atomically restores the loan balance & status.
 */
export async function deleteRepayment(uid, loanId, repaymentId) {
  const loanRef = doc(db, 'users', uid, 'loans', loanId);
  const repaymentRef = doc(db, 'users', uid, 'loans', loanId, 'repayments', repaymentId);

  return await runTransaction(db, async (tx) => {
    const [loanSnap, repaySnap] = await Promise.all([tx.get(loanRef), tx.get(repaymentRef)]);
    if (!loanSnap.exists() || !repaySnap.exists()) {
      throw new Error('Record not found.');
    }

    const loan = loanSnap.data();
    const repayAmt = roundMoney(repaySnap.data().amount);
    const original = roundMoney(loan.originalAmount);
    const currentPaid = roundMoney(
      loan.paidAmount !== undefined ? loan.paidAmount : original - loan.outstandingAmount
    );

    const newPaid = roundMoney(Math.max(0, currentPaid - repayAmt));
    const newOutstanding = roundMoney(Math.min(original, original - newPaid));

    let newStatus = 'Pending';
    if (newOutstanding <= 0) newStatus = 'Completed';
    else if (newPaid > 0) newStatus = 'Partially Paid';

    tx.delete(repaymentRef);
    tx.update(loanRef, {
      paidAmount: newPaid,
      outstandingAmount: newOutstanding,
      status: newStatus,
      updatedAt: serverTimestamp()
    });

    return { newPaid, newOutstanding, newStatus };
  });
}

/* ==========================================================================
   Smart Person-Level Ledger Grouping, Auto-Offset & Timeline
   ========================================================================== */

/**
 * Consolidates individual borrowed/lent loan records by person (case-insensitive).
 * Automatically nets Borrowed vs Lent (e.g. Borrowed 3,500 - Lent 1,500 = Net 2,000 You Owe).
 */
export function groupLoansByPerson(loans) {
  const groups = new Map();

  for (const loan of loans) {
    const rawName = String(loan.personName || 'Unknown').trim();
    const key = rawName.toLowerCase();

    if (!groups.has(key)) {
      groups.set(key, {
        personKey: key,
        personName: rawName,
        phoneNumber: loan.phoneNumber || '',
        borrowedLoans: [],
        lentLoans: [],
        allEntries: [],
        totalBorrowedOriginal: 0,
        totalBorrowedRepaid: 0,
        outstandingBorrowed: 0,
        totalLentOriginal: 0,
        totalLentReceived: 0,
        outstandingLent: 0,
        nearestDueDate: '',
        latestDate: loan.date || ''
      });
    }

    const g = groups.get(key);
    if (!g.phoneNumber && loan.phoneNumber) g.phoneNumber = loan.phoneNumber;
    if (loan.date && (!g.latestDate || loan.date > g.latestDate)) {
      g.latestDate = loan.date;
      g.personName = rawName;
    }

    const orig = roundMoney(loan.originalAmount || 0);
    const out = roundMoney(loan.outstandingAmount || 0);
    const paid = roundMoney(loan.paidAmount !== undefined ? loan.paidAmount : orig - out);

    if (loan.type === 'borrowed') {
      g.borrowedLoans.push(loan);
      g.totalBorrowedOriginal = roundMoney(g.totalBorrowedOriginal + orig);
      g.totalBorrowedRepaid = roundMoney(g.totalBorrowedRepaid + paid);
      g.outstandingBorrowed = roundMoney(g.outstandingBorrowed + out);
    } else if (loan.type === 'lent') {
      g.lentLoans.push(loan);
      g.totalLentOriginal = roundMoney(g.totalLentOriginal + orig);
      g.totalLentReceived = roundMoney(g.totalLentReceived + paid);
      g.outstandingLent = roundMoney(g.outstandingLent + out);
    }

    if (loan.dueDate && out > 0) {
      if (!g.nearestDueDate || loan.dueDate < g.nearestDueDate) {
        g.nearestDueDate = loan.dueDate;
      }
    }

    g.allEntries.push(loan);
  }

  return Array.from(groups.values())
    .map((g) => {
      // Sort inherited entries newest first for preview
      g.allEntries.sort((a, b) => (b.date || '').localeCompare(a.date || ''));

      const netBalance = roundMoney(g.outstandingBorrowed - g.outstandingLent);
      const netAmount = roundMoney(Math.abs(netBalance));
      const netSide = netBalance > 0 ? 'borrowed' : netBalance < 0 ? 'lent' : 'settled';

      let status = 'Pending';
      if (netBalance === 0) {
        status = 'Completed';
      } else if (
        g.totalBorrowedRepaid > 0 ||
        g.totalLentReceived > 0 ||
        (g.outstandingBorrowed > 0 && g.outstandingLent > 0)
      ) {
        status = 'Partially Paid';
      }

      return {
        ...g,
        netBalance,
        netAmount,
        netSide,
        status,
        canMutualOffset: g.outstandingBorrowed > 0 && g.outstandingLent > 0,
        mutualOffsetAmount: roundMoney(Math.min(g.outstandingBorrowed, g.outstandingLent))
      };
    })
    .sort((a, b) => (b.latestDate || '').localeCompare(a.latestDate || ''));
}

/**
 * Internal helper: allocates `amount` FIFO across already-read loan snapshots inside `tx`.
 */
function applyFifoAllocationInTx(tx, uid, loanSnaps, amount, { date, notes, paymentMethod }) {
  const ordered = loanSnaps
    .map((snap) => ({ ref: snap.ref, data: snap.data() }))
    .filter((item) => roundMoney(item.data.outstandingAmount || 0) > 0)
    .sort((a, b) => (a.data.date || '').localeCompare(b.data.date || ''));

  const totalAvail = ordered.reduce((acc, item) => roundMoney(acc + Number(item.data.outstandingAmount || 0)), 0);
  let remaining = roundMoney(amount);

  if (remaining <= 0) throw new Error('Amount must be greater than 0.');
  if (remaining > totalAvail) {
    throw new Error(`Amount (${remaining}) exceeds open balance (${totalAvail}).`);
  }

  for (const item of ordered) {
    if (remaining <= 0) break;
    const orig = roundMoney(item.data.originalAmount);
    const out = roundMoney(item.data.outstandingAmount);
    const paid = roundMoney(item.data.paidAmount !== undefined ? item.data.paidAmount : orig - out);

    const chunk = roundMoney(Math.min(remaining, out));
    const newPaid = roundMoney(paid + chunk);
    const newOutstanding = roundMoney(Math.max(0, orig - newPaid));
    const newStatus = newOutstanding <= 0 ? 'Completed' : newPaid > 0 ? 'Partially Paid' : 'Pending';

    const repayRef = doc(collection(db, 'users', uid, 'loans', item.ref.id, 'repayments'));
    tx.set(repayRef, {
      amount: chunk,
      date,
      notes: String(notes || '').trim(),
      paymentMethod: paymentMethod || 'Cash',
      createdAt: serverTimestamp()
    });

    tx.update(item.ref, {
      paidAmount: newPaid,
      outstandingAmount: newOutstanding,
      status: newStatus,
      updatedAt: serverTimestamp()
    });

    remaining = roundMoney(remaining - chunk);
  }
}

/**
 * Records a person-level payment by distributing it atomically (oldest-first)
 * across one or more open loan records in a single Firestore Transaction.
 */
export async function recordPersonSmartPayment(uid, loanIds, { amount, date, notes = '', paymentMethod = 'Cash' }) {
  const repayAmt = roundMoney(amount);
  if (repayAmt <= 0) throw new Error('Payment amount must be greater than 0.');
  if (!loanIds || !loanIds.length) throw new Error('No open loan entries selected.');

  await runTransaction(db, async (tx) => {
    const refs = loanIds.map((id) => doc(db, 'users', uid, 'loans', id));
    const snaps = await Promise.all(refs.map((r) => tx.get(r)));
    const validSnaps = snaps.filter((s) => s.exists());
    applyFifoAllocationInTx(tx, uid, validSnaps, repayAmt, { date, notes, paymentMethod });
  });
}

/**
 * Atomically offsets overlapping Borrowed and Lent balances for the same person
 * (e.g. Borrowed 3,500 & Lent 1,500 -> settles 1,500 on both sides, leaving 2,000 Borrowed).
 */
export async function offsetPersonMutualBalance(uid, borrowedIds, lentIds, { date, notes = 'Mutual offset (Borrowed <-> Lent)' }) {
  if (!borrowedIds.length || !lentIds.length) {
    throw new Error('Both borrowed and lent open entries are required to offset.');
  }

  return await runTransaction(db, async (tx) => {
    const bRefs = borrowedIds.map((id) => doc(db, 'users', uid, 'loans', id));
    const lRefs = lentIds.map((id) => doc(db, 'users', uid, 'loans', id));
    const [bSnaps, lSnaps] = await Promise.all([
      Promise.all(bRefs.map((r) => tx.get(r))),
      Promise.all(lRefs.map((r) => tx.get(r)))
    ]);

    const openB = bSnaps.filter((s) => s.exists());
    const openL = lSnaps.filter((s) => s.exists());

    const sumB = openB.reduce((acc, s) => roundMoney(acc + Number(s.data().outstandingAmount || 0)), 0);
    const sumL = openL.reduce((acc, s) => roundMoney(acc + Number(s.data().outstandingAmount || 0)), 0);
    const offsetAmount = roundMoney(Math.min(sumB, sumL));

    if (offsetAmount <= 0) {
      throw new Error('Nothing available to offset.');
    }

    const opts = { date, notes, paymentMethod: 'Mutual Offset' };
    applyFifoAllocationInTx(tx, uid, openB, offsetAmount, opts);
    applyFifoAllocationInTx(tx, uid, openL, offsetAmount, opts);

    return { offsetAmount };
  });
}

/**
 * Fetches all repayments across all loans for a person and builds a unified
 * chronological history of every Borrowed, Lent, Repayment, and Offset event.
 */
export async function fetchPersonFullTimeline(uid, personLoans) {
  const repayLists = await Promise.all(
    personLoans.map(async (loan) => {
      const items = await fetchRepayments(uid, loan.id);
      return items.map((r) => ({ ...r, loanId: loan.id, loanType: loan.type }));
    })
  );

  const events = [];

  for (const loan of personLoans) {
    events.push({
      id: `loan_${loan.id}`,
      kind: loan.type, // 'borrowed' | 'lent'
      date: loan.date,
      amount: roundMoney(loan.originalAmount),
      outstandingAmount: roundMoney(loan.outstandingAmount),
      status: loan.status,
      description: loan.description || (loan.type === 'borrowed' ? 'Borrowed money' : 'Lent money'),
      notes: loan.notes || '',
      dueDate: loan.dueDate || '',
      loan
    });
  }

  for (const list of repayLists) {
    for (const r of list) {
      const isOffset = r.paymentMethod === 'Mutual Offset';
      events.push({
        id: `repay_${r.id}`,
        kind: isOffset ? 'offset' : r.loanType === 'borrowed' ? 'repaid' : 'received',
        date: r.date,
        amount: roundMoney(r.amount),
        paymentMethod: r.paymentMethod || 'Cash',
        notes: r.notes || '',
        loanId: r.loanId,
        repaymentId: r.id,
        loanType: r.loanType
      });
    }
  }

  // Sort newest date first; on same date show repayments/offsets above or below clearly
  events.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  return events;
}

/**
 * Fetches repayments for a list of loans in parallel and returns a Map(loanId -> repayments[]).
 */
export async function fetchAllLoanRepaymentsMap(uid, loans) {
  const entries = await Promise.all(
    loans.map(async (loan) => {
      const list = await fetchRepayments(uid, loan.id);
      return [loan.id, list];
    })
  );
  return new Map(entries);
}
