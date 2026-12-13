/**
 * Profile & Settings Page Logic
 */

import { updateProfile } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import { requireAuth, requestPasswordReset, logoutUser } from '../js/auth.js';
import { initAppLayout, hidePageLoader } from '../js/layout.js';
import {
  updateUserProfile,
  updateUserPhoneLookup,
  fetchAllTransactions,
  fetchAllLoans,
  fetchCustomCategories
} from '../js/db.js';
import { validateFullName, validatePhone, normalizePhone } from '../js/validation.js';
import {
  SUPPORTED_CURRENCIES,
  setActiveCurrency,
  applyTheme,
  todayISO,
  escapeHTML,
  showToast,
  downloadCSV,
  downloadJSON,
  refreshIcons,
  setButtonLoading
} from '../js/utils.js';

let currentUser = null;
let currentProfile = null;

async function init() {
  const { user, profile } = await requireAuth();
  currentUser = user;
  currentProfile = profile;

  initAppLayout({
    activePage: 'settings',
    title: 'Profile & Settings',
    subtitle: 'Manage your account details, currency, budget limits, and backups',
    user,
    profile
  });

  populateForm();
  setupHandlers();
  hidePageLoader();
}

function populateForm() {
  document.getElementById('set-fullname').value = currentProfile?.fullName || currentUser.displayName || '';
  document.getElementById('set-username').value = currentProfile?.username || '—';
  document.getElementById('set-phone').value = currentProfile?.phoneNumber || '';
  document.getElementById('set-email').value = currentProfile?.email || currentUser.email || '';
  document.getElementById('sec-email-display').textContent = currentProfile?.email || currentUser.email || '';

  const curSel = document.getElementById('set-currency');
  curSel.innerHTML = SUPPORTED_CURRENCIES.map(
    (c) => `<option value="${escapeHTML(c.code)}">${escapeHTML(c.label)}</option>`
  ).join('');
  curSel.value = currentProfile?.currency || 'INR';

  document.getElementById('set-theme').value = currentProfile?.theme || 'light';
  document.getElementById('set-budget').value = currentProfile?.monthlyBudget || 0;
  document.getElementById('set-warn-pct').value = currentProfile?.budgetWarningPct || 80;
}

function setupHandlers() {
  // Save Profile
  document.getElementById('profile-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fullName = document.getElementById('set-fullname').value.trim();
    const phoneRaw = document.getElementById('set-phone').value.trim();

    const nameErr = validateFullName(fullName);
    if (nameErr) {
      showToast(nameErr, 'error');
      return;
    }
    const phoneErr = validatePhone(phoneRaw, false);
    if (phoneErr) {
      showToast(phoneErr, 'error');
      return;
    }

    const btn = document.getElementById('save-profile-btn');
    setButtonLoading(btn, true);
    try {
      await updateProfile(currentUser, { displayName: fullName });
      const oldPhone = normalizePhone(currentProfile?.phoneNumber);
      const normPhone = phoneRaw ? normalizePhone(phoneRaw) : '';

      if (normPhone !== oldPhone) {
        await updateUserPhoneLookup(
          currentUser.uid,
          currentProfile?.email || currentUser.email,
          oldPhone,
          normPhone
        );
      }

      await updateUserProfile(currentUser.uid, {
        fullName,
        phoneNumber: normPhone
      });

      currentProfile = { ...currentProfile, fullName, phoneNumber: normPhone };
      showToast('Profile updated successfully.', 'success');
    } catch (err) {
      showToast(err.message || 'Failed to update profile.', 'error');
    } finally {
      setButtonLoading(btn, false);
    }
  });

  // Save Preferences
  document.getElementById('prefs-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const currency = document.getElementById('set-currency').value;
    const theme = document.getElementById('set-theme').value;
    const monthlyBudget = Math.max(0, Number(document.getElementById('set-budget').value) || 0);
    const budgetWarningPct = Math.min(100, Math.max(10, Number(document.getElementById('set-warn-pct').value) || 80));

    const btn = document.getElementById('save-prefs-btn');
    setButtonLoading(btn, true);
    try {
      await updateUserProfile(currentUser.uid, {
        currency,
        theme,
        monthlyBudget,
        budgetWarningPct
      });
      setActiveCurrency(currency);
      applyTheme(theme, true);
      showToast('Preferences saved!', 'success');
    } catch (err) {
      showToast(err.message || 'Failed to save preferences.', 'error');
    } finally {
      setButtonLoading(btn, false);
    }
  });

  // Backups
  document.getElementById('backup-csv-btn').addEventListener('click', async () => {
    const txs = await fetchAllTransactions(currentUser.uid);
    if (!txs.length) {
      showToast('No transactions to export yet.', 'warning');
      return;
    }
    const headers = ['Date', 'Type', 'Category', 'Description', 'Payment Method', 'Amount', 'Notes'];
    const rows = txs.map((t) => [
      t.date,
      t.type,
      t.categoryName,
      t.description,
      t.paymentMethod || 'Cash',
      t.amount,
      t.notes || ''
    ]);
    downloadCSV(`finflow-backup-${todayISO()}.csv`, headers, rows);
    showToast('Transactions CSV downloaded.', 'success');
  });

  document.getElementById('backup-json-btn').addEventListener('click', async () => {
    const [transactions, loans, customCategories] = await Promise.all([
      fetchAllTransactions(currentUser.uid),
      fetchAllLoans(currentUser.uid),
      fetchCustomCategories(currentUser.uid)
    ]);
    downloadJSON(`finflow-full-backup-${todayISO()}.json`, {
      exportedAt: new Date().toISOString(),
      profile: {
        fullName: currentProfile?.fullName,
        username: currentProfile?.username,
        email: currentProfile?.email,
        currency: currentProfile?.currency
      },
      customCategories,
      transactions,
      loans
    });
    showToast('Full JSON backup downloaded.', 'success');
  });

  // Password Reset & Logout
  document.getElementById('send-reset-btn').addEventListener('click', async () => {
    const btn = document.getElementById('send-reset-btn');
    setButtonLoading(btn, true, 'Sending...');
    try {
      await requestPasswordReset(currentUser.email);
      showToast(`Password reset email sent to ${currentUser.email}`, 'success');
    } catch (err) {
      showToast(err.message || 'Failed to send reset email.', 'error');
    } finally {
      setButtonLoading(btn, false);
    }
  });

  document.getElementById('settings-logout-btn').addEventListener('click', () => {
    logoutUser('../login.html');
  });

  refreshIcons();
}

init();
