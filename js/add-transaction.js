/**
 * Quick Entry Add Transaction Page Logic
 */

import { requireAuth } from '../js/auth.js';
import { initAppLayout, hidePageLoader } from '../js/layout.js';
import {
  fetchAllCategories,
  fetchAllTransactions,
  addTransaction,
  PAYMENT_METHODS
} from '../js/db.js';
import {
  attachAutocomplete,
  buildTransactionMemory,
  renderAmountSuggestionChips,
  getLastCategoryId,
  getLastPaymentMethod,
  saveQuickPreferences
} from '../js/autocomplete.js';
import { validateTransactionInput } from '../js/validation.js';
import {
  getActiveCurrency,
  todayISO,
  offsetDateISO,
  escapeHTML,
  showToast,
  refreshIcons,
  setButtonLoading
} from '../js/utils.js';

let currentUser = null;
let allCategories = [];
let pastTransactions = [];

let selectedType = 'expense';
let selectedCategoryId = null;
let selectedPaymentMethod = getLastPaymentMethod();

async function init() {
  const { user, profile } = await requireAuth();
  currentUser = user;

  initAppLayout({
    activePage: 'add-transaction',
    title: 'Add Transaction',
    subtitle: 'Record an income or expense in seconds',
    user,
    profile
  });

  document.getElementById('currency-symbol').textContent = getActiveCurrency().symbol.trim();
  document.getElementById('tx-date').value = todayISO();

  const [cats, txs] = await Promise.all([
    fetchAllCategories(user.uid),
    fetchAllTransactions(user.uid)
  ]);
  allCategories = cats;
  pastTransactions = txs;

  // Check URL query ?type=income
  const params = new URLSearchParams(window.location.search);
  if (params.get('type') === 'income') {
    selectedType = 'income';
  }

  setupControls();
  renderTypeUI();
  hidePageLoader();
}

function setupControls() {
  // Segmented toggle
  document.querySelectorAll('.segment-btn[data-type]').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedType = btn.dataset.type;
      renderTypeUI();
    });
  });

  // Date quick chips
  const dateInput = document.getElementById('tx-date');
  document.getElementById('date-today-chip').addEventListener('click', () => {
    dateInput.value = todayISO();
  });
  document.getElementById('date-yesterday-chip').addEventListener('click', () => {
    dateInput.value = offsetDateISO(-1);
  });

  // Payment method chips
  renderPaymentChips();

  // Recurring toggle
  const recurCheck = document.getElementById('tx-recurring');
  const recurFreq = document.getElementById('tx-recurring-freq');
  recurCheck.addEventListener('change', () => {
    recurFreq.classList.toggle('hidden', !recurCheck.checked);
  });

  // Smart Description Autocomplete
  attachAutocomplete({
    input: document.getElementById('tx-description'),
    getItems: () => buildTransactionMemory(pastTransactions, selectedType).descriptions,
    renderMeta: (item) => `${item.categoryName}`,
    onSelect: (item) => {
      if (item.categoryId && allCategories.some((c) => c.id === item.categoryId && c.type === selectedType)) {
        selectedCategoryId = item.categoryId;
        renderCategoryGrid();
      }
      if (item.paymentMethod) {
        selectedPaymentMethod = item.paymentMethod;
        renderPaymentChips();
      }
      const amtEl = document.getElementById('tx-amount');
      if (!amtEl.value && item.amount) amtEl.value = item.amount;
    }
  });

  // Save handlers
  document.getElementById('add-tx-form').addEventListener('submit', (e) => {
    e.preventDefault();
    handleSave(false);
  });

  document.getElementById('save-another-btn').addEventListener('click', () => {
    handleSave(true);
  });
}

function renderTypeUI() {
  document.querySelectorAll('.segment-btn[data-type]').forEach((btn) => {
    const isThis = btn.dataset.type === selectedType;
    btn.classList.toggle('active', isThis);
  });

  const memory = buildTransactionMemory(pastTransactions, selectedType);
  renderAmountSuggestionChips(
    document.getElementById('amount-chips'),
    memory.recentAmounts,
    document.getElementById('tx-amount')
  );

  // Pick last used or most frequent category for this type
  const typeCats = allCategories.filter((c) => c.type === selectedType);
  const lastCat = getLastCategoryId(selectedType);
  if (lastCat && typeCats.some((c) => c.id === lastCat)) {
    selectedCategoryId = lastCat;
  } else if (memory.topCategoryIds.length && typeCats.some((c) => c.id === memory.topCategoryIds[0])) {
    selectedCategoryId = memory.topCategoryIds[0];
  } else {
    selectedCategoryId = typeCats[0]?.id || null;
  }

  renderCategoryGrid(memory.topCategoryIds);
}

function renderCategoryGrid(topIds = []) {
  const grid = document.getElementById('category-grid');
  const typeCats = allCategories
    .filter((c) => c.type === selectedType)
    .sort((a, b) => {
      const aRank = topIds.indexOf(a.id);
      const bRank = topIds.indexOf(b.id);
      if (aRank !== -1 && bRank !== -1) return aRank - bRank;
      if (aRank !== -1) return -1;
      if (bRank !== -1) return 1;
      return a.name.localeCompare(b.name);
    });

  grid.innerHTML = typeCats
    .map(
      (cat) => `
      <button type="button" class="cat-select-tile ${cat.id === selectedCategoryId ? 'selected' : ''}" data-cat-id="${escapeHTML(cat.id)}">
        <span class="cat-tile-icon" style="background:${escapeHTML(cat.color)}1f;color:${escapeHTML(cat.color)};">
          <i data-lucide="${escapeHTML(cat.icon || 'tag')}"></i>
        </span>
        <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%;">${escapeHTML(cat.name)}</span>
      </button>
    `
    )
    .join('');

  grid.querySelectorAll('[data-cat-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedCategoryId = btn.dataset.catId;
      grid.querySelectorAll('.cat-select-tile').forEach((el) => el.classList.remove('selected'));
      btn.classList.add('selected');
    });
  });

  refreshIcons();
}

function renderPaymentChips() {
  const container = document.getElementById('payment-chips');
  container.innerHTML = PAYMENT_METHODS.map(
    (method) => `
    <button type="button" class="quick-chip ${method === selectedPaymentMethod ? 'active' : ''}" data-method="${escapeHTML(method)}">
      ${escapeHTML(method)}
    </button>
  `
  ).join('');

  container.querySelectorAll('[data-method]').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedPaymentMethod = btn.dataset.method;
      renderPaymentChips();
    });
  });
}

async function handleSave(addAnother) {
  const cat = allCategories.find((c) => c.id === selectedCategoryId);
  const amount = document.getElementById('tx-amount').value;
  const description = document.getElementById('tx-description').value;
  const date = document.getElementById('tx-date').value;
  const notes = document.getElementById('tx-notes').value;
  const isRecurring = document.getElementById('tx-recurring').checked;
  const recurringFrequency = document.getElementById('tx-recurring-freq').value;

  const data = {
    type: selectedType,
    amount,
    categoryId: cat?.id || '',
    categoryName: cat?.name || '',
    categoryColor: cat?.color || '#64748b',
    categoryIcon: cat?.icon || 'tag',
    description,
    date,
    paymentMethod: selectedPaymentMethod,
    notes,
    isRecurring,
    recurringFrequency
  };

  const check = validateTransactionInput(data);
  if (!check.valid) {
    showToast(Object.values(check.errors)[0], 'error');
    return;
  }

  const btn = addAnother ? document.getElementById('save-another-btn') : document.getElementById('save-btn');
  setButtonLoading(btn, true, 'Saving...');

  try {
    const newId = await addTransaction(currentUser.uid, data);
    saveQuickPreferences({
      type: selectedType,
      categoryId: data.categoryId,
      paymentMethod: selectedPaymentMethod
    });

    pastTransactions.unshift({ id: newId, ...data, amount: Number(data.amount) });
    showToast(`${selectedType === 'income' ? 'Income' : 'Expense'} saved!`, 'success');

    if (addAnother) {
      document.getElementById('tx-amount').value = '';
      document.getElementById('tx-description').value = '';
      document.getElementById('tx-notes').value = '';
      document.getElementById('tx-recurring').checked = false;
      document.getElementById('tx-recurring-freq').classList.add('hidden');
      document.getElementById('tx-amount').focus();
    } else {
      window.location.href = 'transactions.html';
    }
  } catch (err) {
    showToast(err.message || 'Could not save transaction.', 'error');
  } finally {
    setButtonLoading(btn, false);
  }
}

init();
