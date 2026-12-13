/**
 * Transactions Management Page Logic
 * Supports CRUD, live Firestore sync, search, multi-criteria filtering, sorting,
 * pagination, smart autocomplete, and CSV export.
 */

import { requireAuth } from '../js/auth.js';
import { initAppLayout, hidePageLoader } from '../js/layout.js';
import {
  subscribeTransactions,
  fetchAllCategories,
  addTransaction,
  updateTransaction,
  deleteTransaction,
  PAYMENT_METHODS
} from '../js/db.js';
import {
  attachAutocomplete,
  buildTransactionMemory,
  getLastCategoryId,
  getLastPaymentMethod,
  saveQuickPreferences
} from '../js/autocomplete.js';
import { validateTransactionInput } from '../js/validation.js';
import {
  formatCurrency,
  formatDate,
  todayISO,
  escapeHTML,
  showToast,
  confirmDialog,
  openModal,
  closeModal,
  downloadCSV,
  refreshIcons,
  setButtonLoading,
  roundMoney
} from '../js/utils.js';
import { exportTransactionsExcel, exportTransactionsPDF } from '../js/export.js';

let currentUser = null;
let allTransactions = [];
let allCategories = [];
let filteredTransactions = [];
let pageSize = 25;
let modalType = 'expense';

async function init() {
  const { user, profile } = await requireAuth();
  currentUser = user;

  initAppLayout({
    activePage: 'transactions',
    title: 'Transactions',
    subtitle: 'View, search, filter, and manage your income & expenses',
    user,
    profile
  });

  allCategories = await fetchAllCategories(user.uid);
  populateFilterDropdowns();
  setupFilters();
  setupModal();

  subscribeTransactions(user.uid, (txs) => {
    allTransactions = txs;
    applyFiltersAndRender();
    hidePageLoader();
  });
}

function populateFilterDropdowns() {
  const catFilter = document.getElementById('filter-category');
  const uniqueNames = [...new Set(allCategories.map((c) => c.name))].sort();
  catFilter.innerHTML =
    '<option value="all">All Categories</option>' +
    uniqueNames.map((n) => `<option value="${escapeHTML(n)}">${escapeHTML(n)}</option>`).join('');

  const payFilter = document.getElementById('filter-payment');
  payFilter.innerHTML =
    '<option value="all">All Methods</option>' +
    PAYMENT_METHODS.map((m) => `<option value="${escapeHTML(m)}">${escapeHTML(m)}</option>`).join('');

  const modalPay = document.getElementById('m-tx-payment');
  modalPay.innerHTML = PAYMENT_METHODS.map((m) => `<option value="${escapeHTML(m)}">${escapeHTML(m)}</option>`).join('');
}

function setupFilters() {
  const ids = [
    'filter-search',
    'filter-type',
    'filter-category',
    'filter-payment',
    'filter-from',
    'filter-to',
    'filter-sort'
  ];
  ids.forEach((id) => {
    const el = document.getElementById(id);
    el.addEventListener(id === 'filter-search' ? 'input' : 'change', () => {
      pageSize = 25;
      applyFiltersAndRender();
    });
  });

  document.getElementById('reset-filters-btn').addEventListener('click', () => {
    document.getElementById('filter-search').value = '';
    document.getElementById('filter-type').value = 'all';
    document.getElementById('filter-category').value = 'all';
    document.getElementById('filter-payment').value = 'all';
    document.getElementById('filter-from').value = '';
    document.getElementById('filter-to').value = '';
    document.getElementById('filter-sort').value = 'date-desc';
    pageSize = 25;
    applyFiltersAndRender();
  });

  document.getElementById('load-more-btn').addEventListener('click', () => {
    pageSize += 25;
    renderTable();
  });

  document.getElementById('export-csv-btn').addEventListener('click', () => {
    if (!filteredTransactions.length) {
      showToast('No transactions to export.', 'warning');
      return;
    }
    const headers = ['Date', 'Type', 'Category', 'Description', 'Payment Method', 'Amount', 'Notes'];
    const rows = filteredTransactions.map((t) => [
      t.date,
      t.type,
      t.categoryName,
      t.description,
      t.paymentMethod || 'Cash',
      t.amount,
      t.notes || ''
    ]);
    downloadCSV(`finflow-transactions-${todayISO()}.csv`, headers, rows);
    showToast('Transactions exported as CSV.', 'success');
  });

  document.getElementById('export-excel-btn').addEventListener('click', () => {
    if (!filteredTransactions.length) {
      showToast('No transactions to export.', 'warning');
      return;
    }
    try {
      exportTransactionsExcel(filteredTransactions, 'finflow-transactions');
      showToast('Transactions exported as Excel.', 'success');
    } catch (err) {
      showToast(err.message || 'Export failed.', 'error');
    }
  });

  document.getElementById('export-pdf-btn').addEventListener('click', () => {
    if (!filteredTransactions.length) {
      showToast('No transactions to export.', 'warning');
      return;
    }
    try {
      exportTransactionsPDF(filteredTransactions, 'FinFlow — Transactions History', 'finflow-transactions');
      showToast('Transactions exported as PDF.', 'success');
    } catch (err) {
      showToast(err.message || 'Export failed.', 'error');
    }
  });
}

function applyFiltersAndRender() {
  const search = document.getElementById('filter-search').value.trim().toLowerCase();
  const type = document.getElementById('filter-type').value;
  const category = document.getElementById('filter-category').value;
  const payment = document.getElementById('filter-payment').value;
  const fromDate = document.getElementById('filter-from').value;
  const toDate = document.getElementById('filter-to').value;
  const sort = document.getElementById('filter-sort').value;

  filteredTransactions = allTransactions.filter((tx) => {
    if (type !== 'all' && tx.type !== type) return false;
    if (category !== 'all' && tx.categoryName !== category) return false;
    if (payment !== 'all' && (tx.paymentMethod || 'Cash') !== payment) return false;
    if (fromDate && tx.date < fromDate) return false;
    if (toDate && tx.date > toDate) return false;
    if (search) {
      const hay = `${tx.description || ''} ${tx.categoryName || ''} ${tx.notes || ''} ${tx.paymentMethod || ''}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  filteredTransactions.sort((a, b) => {
    if (sort === 'date-asc') return a.date.localeCompare(b.date);
    if (sort === 'amount-desc') return (Number(b.amount) || 0) - (Number(a.amount) || 0);
    if (sort === 'amount-asc') return (Number(a.amount) || 0) - (Number(b.amount) || 0);
    return b.date.localeCompare(a.date);
  });

  let fIncome = 0;
  let fExpense = 0;
  for (const tx of filteredTransactions) {
    if (tx.type === 'income') fIncome += Number(tx.amount) || 0;
    else fExpense += Number(tx.amount) || 0;
  }
  const net = roundMoney(fIncome - fExpense);

  document.getElementById('summary-income').textContent = formatCurrency(fIncome);
  document.getElementById('summary-expense').textContent = formatCurrency(fExpense);
  const netEl = document.getElementById('summary-net');
  netEl.textContent = formatCurrency(net);
  netEl.className = `font-mono ${net >= 0 ? 'text-income' : 'text-expense'}`;
  document.getElementById('tx-count-badge').textContent = String(filteredTransactions.length);

  renderTable();
}

function renderTable() {
  const tbody = document.getElementById('transactions-tbody');
  const wrap = document.getElementById('transactions-table-wrap');
  const empty = document.getElementById('transactions-empty');
  const paginationBar = document.getElementById('pagination-bar');

  if (!filteredTransactions.length) {
    wrap.classList.add('hidden');
    empty.classList.remove('hidden');
    paginationBar.classList.add('hidden');
    return;
  }

  wrap.classList.remove('hidden');
  empty.classList.add('hidden');

  const visible = filteredTransactions.slice(0, pageSize);
  tbody.innerHTML = visible
    .map((tx) => {
      const color = tx.categoryColor || '#64748b';
      return `
        <tr>
          <td style="white-space:nowrap;">${formatDate(tx.date)}</td>
          <td>
            <div class="fw-600">${escapeHTML(tx.description)}</div>
            ${tx.notes ? `<div class="text-muted" style="font-size:0.76rem;">${escapeHTML(tx.notes)}</div>` : ''}
          </td>
          <td>
            <span class="category-chip">
              <span class="category-dot" style="background:${escapeHTML(color)};"></span>
              <span>${escapeHTML(tx.categoryName)}</span>
            </span>
          </td>
          <td><span class="badge badge-neutral">${escapeHTML(tx.paymentMethod || 'Cash')}</span></td>
          <td class="text-right font-mono fw-700 ${tx.type === 'income' ? 'text-income' : 'text-expense'}">
            ${tx.type === 'income' ? '+' : '-'}${escapeHTML(formatCurrency(tx.amount))}
          </td>
          <td class="text-right" style="white-space:nowrap;">
            <button type="button" class="icon-btn" data-edit="${escapeHTML(tx.id)}" title="Edit" style="width:32px;height:32px;">
              <i data-lucide="pencil" style="width:15px;height:15px;"></i>
            </button>
            <button type="button" class="icon-btn" data-delete="${escapeHTML(tx.id)}" title="Delete" style="width:32px;height:32px;color:var(--expense);">
              <i data-lucide="trash-2" style="width:15px;height:15px;"></i>
            </button>
          </td>
        </tr>
      `;
    })
    .join('');

  paginationBar.classList.toggle('hidden', filteredTransactions.length <= pageSize);

  tbody.querySelectorAll('[data-edit]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tx = allTransactions.find((t) => t.id === btn.dataset.edit);
      if (tx) openTxModal(tx.type, tx);
    });
  });

  tbody.querySelectorAll('[data-delete]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const tx = allTransactions.find((t) => t.id === btn.dataset.delete);
      if (!tx) return;
      const ok = await confirmDialog({
        title: 'Delete Transaction',
        message: `Are you sure you want to delete "${tx.description}" (${formatCurrency(tx.amount)})?`,
        confirmText: 'Delete'
      });
      if (!ok) return;
      try {
        await deleteTransaction(currentUser.uid, tx.id);
        showToast('Transaction deleted.', 'success');
      } catch (err) {
        showToast(err.message || 'Failed to delete transaction.', 'error');
      }
    });
  });

  refreshIcons();
}

function setupModal() {
  const modal = document.getElementById('tx-modal');
  const form = document.getElementById('tx-modal-form');

  document.getElementById('open-add-income').addEventListener('click', () => openTxModal('income'));
  document.getElementById('open-add-expense').addEventListener('click', () => openTxModal('expense'));
  document.getElementById('close-tx-modal').addEventListener('click', () => closeModal(modal));
  document.getElementById('cancel-tx-modal').addEventListener('click', () => closeModal(modal));
  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeModal(modal);
  });

  document.querySelectorAll('[data-modal-type]').forEach((btn) => {
    btn.addEventListener('click', () => {
      modalType = btn.dataset.modalType;
      syncModalTypeUI();
    });
  });

  attachAutocomplete({
    input: document.getElementById('m-tx-description'),
    getItems: () => buildTransactionMemory(allTransactions, modalType).descriptions,
    renderMeta: (item) => `${item.categoryName} · ${formatCurrency(item.amount)}`,
    onSelect: (item) => {
      const catSel = document.getElementById('m-tx-category');
      if (item.categoryId && [...catSel.options].some((o) => o.value === item.categoryId)) {
        catSel.value = item.categoryId;
      }
      if (item.paymentMethod) document.getElementById('m-tx-payment').value = item.paymentMethod;
      const amt = document.getElementById('m-tx-amount');
      if (!amt.value && item.amount) amt.value = item.amount;
    }
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('m-tx-id').value;
    const catId = document.getElementById('m-tx-category').value;
    const cat = allCategories.find((c) => c.id === catId);

    const data = {
      type: modalType,
      amount: document.getElementById('m-tx-amount').value,
      date: document.getElementById('m-tx-date').value,
      description: document.getElementById('m-tx-description').value,
      categoryId: catId,
      categoryName: cat?.name || document.getElementById('m-tx-category').selectedOptions[0]?.textContent || 'Other',
      categoryColor: cat?.color || '#64748b',
      categoryIcon: cat?.icon || 'tag',
      paymentMethod: document.getElementById('m-tx-payment').value,
      notes: document.getElementById('m-tx-notes').value
    };

    const check = validateTransactionInput(data);
    if (!check.valid) {
      showToast(Object.values(check.errors)[0], 'error');
      return;
    }

    const submitBtn = document.getElementById('m-tx-submit');
    setButtonLoading(submitBtn, true);
    try {
      if (id) {
        await updateTransaction(currentUser.uid, id, data);
        showToast('Transaction updated.', 'success');
      } else {
        await addTransaction(currentUser.uid, data);
        saveQuickPreferences({ type: modalType, categoryId: catId, paymentMethod: data.paymentMethod });
        showToast('Transaction added.', 'success');
      }
      closeModal(modal);
    } catch (err) {
      showToast(err.message || 'Failed to save transaction.', 'error');
    } finally {
      setButtonLoading(submitBtn, false);
    }
  });
}

function syncModalTypeUI(selectedCatId = null, fallbackCatName = null) {
  document.querySelectorAll('[data-modal-type]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.modalType === modalType);
  });

  const cats = allCategories.filter((c) => c.type === modalType);
  const catSel = document.getElementById('m-tx-category');
  let optionsHtml = cats
    .map((c) => `<option value="${escapeHTML(c.id)}">${escapeHTML(c.name)}</option>`)
    .join('');

  // Preserve historical deleted category if editing an old transaction
  if (selectedCatId && !cats.some((c) => c.id === selectedCatId) && fallbackCatName) {
    optionsHtml += `<option value="${escapeHTML(selectedCatId)}">${escapeHTML(fallbackCatName)} (Archived)</option>`;
  }

  catSel.innerHTML = optionsHtml;

  if (selectedCatId) {
    catSel.value = selectedCatId;
  } else {
    const last = getLastCategoryId(modalType);
    if (last && cats.some((c) => c.id === last)) catSel.value = last;
  }
}

function openTxModal(type, existing = null) {
  const modal = document.getElementById('tx-modal');
  document.getElementById('tx-modal-form').reset();
  modalType = existing ? existing.type : type;
  document.getElementById('m-tx-id').value = existing?.id || '';
  document.getElementById('tx-modal-title').textContent = existing ? 'Edit Transaction' : `Add ${type === 'income' ? 'Income' : 'Expense'}`;

  syncModalTypeUI(existing?.categoryId || null, existing?.categoryName || null);

  if (existing) {
    document.getElementById('m-tx-amount').value = existing.amount;
    document.getElementById('m-tx-date').value = existing.date;
    document.getElementById('m-tx-description').value = existing.description;
    document.getElementById('m-tx-payment').value = existing.paymentMethod || 'Cash';
    document.getElementById('m-tx-notes').value = existing.notes || '';
  } else {
    document.getElementById('m-tx-date').value = todayISO();
    document.getElementById('m-tx-payment').value = getLastPaymentMethod();
  }

  openModal(modal);
  document.getElementById('m-tx-amount').focus();
}

init();
