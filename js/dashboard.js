/**
 * Dashboard Logic & Real-Time Financial Calculations
 */

import { requireAuth } from '../js/auth.js';
import { initAppLayout, hidePageLoader } from '../js/layout.js';
import {
  subscribeTransactions,
  subscribeLoans,
  fetchAllCategories,
  addTransaction,
  addLoan,
  groupLoansByPerson,
  PAYMENT_METHODS
} from '../js/db.js';
import {
  attachAutocomplete,
  buildTransactionMemory,
  buildPersonMemory,
  getLastCategoryId,
  getLastPaymentMethod,
  saveQuickPreferences
} from '../js/autocomplete.js';
import { validateTransactionInput, validateLoanInput } from '../js/validation.js';
import {
  formatCurrency,
  formatDate,
  todayISO,
  currentMonthRange,
  daysUntil,
  escapeHTML,
  showToast,
  openModal,
  closeModal,
  refreshIcons,
  setButtonLoading,
  roundMoney
} from '../js/utils.js';

let currentUser = null;
let currentProfile = null;
let allTransactions = [];
let allLoans = [];
let allCategories = [];

const charts = {
  incomeExpense: null,
  categoryBreakdown: null,
  spendingTrend: null
};

async function init() {
  const { user, profile } = await requireAuth();
  currentUser = user;
  currentProfile = profile;

  initAppLayout({
    activePage: 'dashboard',
    title: 'Dashboard',
    subtitle: 'Overview of your balances, cash flow, and loans',
    user,
    profile
  });

  const firstName = (profile?.fullName || user.displayName || 'there').split(' ')[0];
  document.getElementById('welcome-greeting').textContent = `Welcome back, ${firstName}`;

  allCategories = await fetchAllCategories(user.uid);
  setupQuickActionModals();

  subscribeTransactions(user.uid, (txs) => {
    allTransactions = txs;
    renderDashboard();
    hidePageLoader();
  });

  subscribeLoans(user.uid, (loans) => {
    allLoans = loans;
    renderDashboard();
    hidePageLoader();
  });

  window.addEventListener('finflow:theme-changed', () => renderCharts());
}

function renderDashboard() {
  const { start, end, monthKey } = currentMonthRange();

  let totalIncome = 0;
  let totalExpenses = 0;
  let monthIncome = 0;
  let monthExpenses = 0;

  for (const tx of allTransactions) {
    const amt = Number(tx.amount) || 0;
    const inCurrentMonth = tx.date >= start && tx.date <= end;
    if (tx.type === 'income') {
      totalIncome += amt;
      if (inCurrentMonth) monthIncome += amt;
    } else if (tx.type === 'expense') {
      totalExpenses += amt;
      if (inCurrentMonth) monthExpenses += amt;
    }
  }

  let totalBorrowedOrig = 0;
  let totalBorrowedRepaid = 0;
  let outstandingBorrowed = 0;

  let totalLentOrig = 0;
  let totalLentReceived = 0;
  let outstandingLent = 0;

  for (const loan of allLoans) {
    const orig = Number(loan.originalAmount) || 0;
    const out = Number(loan.outstandingAmount) || 0;
    const paid = Number(loan.paidAmount !== undefined ? loan.paidAmount : orig - out);
    if (loan.type === 'borrowed') {
      totalBorrowedOrig += orig;
      totalBorrowedRepaid += paid;
      outstandingBorrowed += out;
    } else if (loan.type === 'lent') {
      totalLentOrig += orig;
      totalLentReceived += paid;
      outstandingLent += out;
    }
  }

  const netSavings = roundMoney(totalIncome - totalExpenses);
  const availableBalance = roundMoney(netSavings + outstandingBorrowed - outstandingLent);
  const savingsRate = totalIncome > 0 ? Math.round((netSavings / totalIncome) * 100) : 0;

  // Populate 6 summary cards
  document.getElementById('stat-balance').textContent = formatCurrency(availableBalance);
  document.getElementById('stat-income').textContent = formatCurrency(totalIncome);
  document.getElementById('stat-income-sub').textContent = `This month: ${formatCurrency(monthIncome)}`;

  document.getElementById('stat-expenses').textContent = formatCurrency(totalExpenses);
  document.getElementById('stat-expenses-sub').textContent = `This month: ${formatCurrency(monthExpenses)}`;

  document.getElementById('stat-borrowed').textContent = formatCurrency(outstandingBorrowed);
  document.getElementById('stat-borrowed-sub').textContent = `Total: ${formatCurrency(totalBorrowedOrig)} · Repaid: ${formatCurrency(totalBorrowedRepaid)}`;

  document.getElementById('stat-lent').textContent = formatCurrency(outstandingLent);
  document.getElementById('stat-lent-sub').textContent = `Total: ${formatCurrency(totalLentOrig)} · Received: ${formatCurrency(totalLentReceived)}`;

  const savingsEl = document.getElementById('stat-savings');
  savingsEl.textContent = formatCurrency(netSavings);
  savingsEl.className = `stat-value ${netSavings >= 0 ? 'text-income' : 'text-expense'}`;
  document.getElementById('stat-savings-sub').textContent =
    totalIncome > 0 ? `Savings rate: ${savingsRate}%` : 'Add income to calculate rate';

  // Current Month summary line
  const monthLabel = new Date().toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  document.getElementById('current-month-summary').textContent =
    `${monthLabel}: ${formatCurrency(monthIncome)} earned · ${formatCurrency(monthExpenses)} spent`;

  // Monthly Budget Progress
  renderBudgetProgress(monthExpenses, monthKey);

  // Recent Transactions & Loans
  renderRecentTransactions();
  renderOutstandingLoans();

  // Charts
  renderCharts();
  refreshIcons();
}

function renderBudgetProgress(monthExpenses) {
  const banner = document.getElementById('budget-banner');
  const limit = Number(currentProfile?.monthlyBudget) || 0;
  const warnPct = Number(currentProfile?.budgetWarningPct) || 80;

  if (limit <= 0) {
    banner.classList.add('hidden');
    return;
  }

  banner.classList.remove('hidden');
  const pct = Math.min(100, Math.round((monthExpenses / limit) * 100));
  const rawPct = Math.round((monthExpenses / limit) * 100);

  document.getElementById('budget-numbers').textContent =
    `${formatCurrency(monthExpenses)} / ${formatCurrency(limit)} (${rawPct}%)`;

  const fill = document.getElementById('budget-fill');
  fill.style.width = `${pct}%`;

  const statusEl = document.getElementById('budget-status-text');
  if (monthExpenses > limit) {
    fill.style.background = 'var(--expense)';
    statusEl.className = 'text-expense fw-600';
    statusEl.textContent = `Budget exceeded by ${formatCurrency(monthExpenses - limit)} this month.`;
  } else if (rawPct >= warnPct) {
    fill.style.background = 'var(--warning)';
    statusEl.style.color = 'var(--warning-text)';
    statusEl.textContent = `Heads up: You have used ${rawPct}% of your monthly budget. ${formatCurrency(limit - monthExpenses)} remaining.`;
  } else {
    fill.style.background = 'var(--income)';
    statusEl.className = 'text-muted';
    statusEl.textContent = `${formatCurrency(limit - monthExpenses)} remaining in your monthly budget.`;
  }
}

function renderRecentTransactions() {
  const container = document.getElementById('recent-transactions-body');
  const recent = allTransactions.slice(0, 6);

  if (!recent.length) {
    container.innerHTML = `
      <div class="empty-state" style="padding:28px 12px;">
        <div class="empty-state-icon"><i data-lucide="receipt"></i></div>
        <h3>No transactions yet</h3>
        <p>Use the Quick Action buttons above to record your first income or expense.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = `<div class="mini-list">${recent
    .map((tx) => {
      const color = tx.categoryColor || (tx.type === 'income' ? '#10b981' : '#ef4444');
      const icon = tx.categoryIcon || (tx.type === 'income' ? 'arrow-down-left' : 'arrow-up-right');
      return `
        <div class="mini-list-item">
          <div class="mini-item-left">
            <div class="mini-item-icon" style="background:${escapeHTML(color)}1f;color:${escapeHTML(color)};">
              <i data-lucide="${escapeHTML(icon)}"></i>
            </div>
            <div style="min-width:0;">
              <div class="mini-item-title">${escapeHTML(tx.description)}</div>
              <div class="mini-item-meta">${escapeHTML(tx.categoryName)} · ${formatDate(tx.date)} · ${escapeHTML(tx.paymentMethod || 'Cash')}</div>
            </div>
          </div>
          <div class="mini-item-right">
            <div class="mini-item-amount ${tx.type === 'income' ? 'text-income' : 'text-expense'}">
              ${tx.type === 'income' ? '+' : '-'}${escapeHTML(formatCurrency(tx.amount))}
            </div>
          </div>
        </div>
      `;
    })
    .join('')}</div>`;
}

function renderOutstandingLoans() {
  const borrowedEl = document.getElementById('outstanding-borrowed-body');
  const lentEl = document.getElementById('outstanding-lent-body');

  const people = groupLoansByPerson(allLoans);
  const borrowed = people.filter((p) => p.netSide === 'borrowed').slice(0, 5);
  const lent = people.filter((p) => p.netSide === 'lent').slice(0, 5);

  borrowedEl.innerHTML = renderLoanMiniList(borrowed, 'borrowed');
  lentEl.innerHTML = renderLoanMiniList(lent, 'lent');
}

function renderLoanMiniList(list, type) {
  if (!list.length) {
    return `
      <div class="empty-state" style="padding:26px 12px;">
        <div class="empty-state-icon"><i data-lucide="check-circle-2"></i></div>
        <h3>No pending ${type} money</h3>
        <p>${type === 'borrowed' ? "You don't owe anyone right now." : 'No one currently owes you money.'}</p>
      </div>
    `;
  }

  return `<div class="mini-list">${list
    .map((p) => {
      const days = p.nearestDueDate ? daysUntil(p.nearestDueDate) : null;
      let dueText = p.nearestDueDate ? `Due ${formatDate(p.nearestDueDate)}` : 'No due date';
      let dueClass = '';
      if (days !== null && days < 0) {
        dueText = `Overdue by ${Math.abs(days)}d`;
        dueClass = 'text-expense fw-600';
      } else if (days !== null && days <= 3) {
        dueText = days === 0 ? 'Due today' : `Due in ${days}d`;
        dueClass = 'text-borrowed fw-600';
      }

      const breakdown =
        p.outstandingBorrowed > 0 && p.outstandingLent > 0
          ? `Borrowed ${formatCurrency(p.outstandingBorrowed)} − Lent ${formatCurrency(p.outstandingLent)}`
          : `${p.allEntries.length} entry · Total ${formatCurrency(type === 'borrowed' ? p.totalBorrowedOriginal : p.totalLentOriginal)}`;

      return `
        <div class="mini-list-item">
          <div style="min-width:0;">
            <div class="mini-item-title">${escapeHTML(p.personName)} <span class="badge ${p.status === 'Partially Paid' ? 'badge-warning' : 'badge-neutral'}">${escapeHTML(p.status)}</span></div>
            <div class="mini-item-meta ${dueClass}">${escapeHTML(dueText)} · ${escapeHTML(breakdown)}</div>
          </div>
          <div class="mini-item-right">
            <div class="mini-item-amount ${type === 'borrowed' ? 'text-borrowed' : 'text-lent'}">
              ${escapeHTML(formatCurrency(p.netAmount))}
            </div>
            <a href="money-tracker.html" style="font-size:0.75rem;color:var(--primary-text);font-weight:600;">Ledger &amp; Pay →</a>
          </div>
        </div>
      `;
    })
    .join('')}</div>`;
}

function renderCharts() {
  if (!window.Chart) return;
  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
  const gridColor = isDark ? 'rgba(148, 163, 184, 0.12)' : 'rgba(15, 23, 42, 0.07)';
  const tickColor = isDark ? '#94a3b8' : '#64748b';

  renderIncomeVsExpenseChart(gridColor, tickColor);
  renderCategoryBreakdownChart(tickColor);
  renderSpendingTrendChart(gridColor, tickColor);
}

function renderIncomeVsExpenseChart(gridColor, tickColor) {
  const wrap = document.getElementById('income-expense-chart-wrap');
  const empty = document.getElementById('income-expense-empty');

  if (!allTransactions.length) {
    wrap.classList.add('hidden');
    empty.classList.remove('hidden');
    return;
  }
  wrap.classList.remove('hidden');
  empty.classList.add('hidden');

  // Build last 6 months buckets
  const buckets = [];
  const now = new Date();
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const label = d.toLocaleDateString(undefined, { month: 'short', year: '2-digit' });
    buckets.push({ key, label, income: 0, expense: 0 });
  }

  const map = new Map(buckets.map((b) => [b.key, b]));
  for (const tx of allTransactions) {
    const key = String(tx.date || '').slice(0, 7);
    const b = map.get(key);
    if (!b) continue;
    if (tx.type === 'income') b.income += Number(tx.amount) || 0;
    else if (tx.type === 'expense') b.expense += Number(tx.amount) || 0;
  }

  if (charts.incomeExpense) charts.incomeExpense.destroy();
  const ctx = document.getElementById('income-expense-chart').getContext('2d');
  charts.incomeExpense = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: buckets.map((b) => b.label),
      datasets: [
        {
          label: 'Income',
          data: buckets.map((b) => roundMoney(b.income)),
          backgroundColor: '#10b981',
          borderRadius: 6
        },
        {
          label: 'Expenses',
          data: buckets.map((b) => roundMoney(b.expense)),
          backgroundColor: '#ef4444',
          borderRadius: 6
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { labels: { color: tickColor, usePointStyle: true } },
        tooltip: {
          callbacks: {
            label: (ctx) => `${ctx.dataset.label}: ${formatCurrency(ctx.parsed.y)}`
          }
        }
      },
      scales: {
        x: { grid: { display: false }, ticks: { color: tickColor } },
        y: { beginAtZero: true, grid: { color: gridColor }, ticks: { color: tickColor } }
      }
    }
  });
}

function renderCategoryBreakdownChart(tickColor) {
  const wrap = document.getElementById('category-chart-wrap');
  const empty = document.getElementById('category-chart-empty');

  const expenses = allTransactions.filter((t) => t.type === 'expense');
  if (!expenses.length) {
    wrap.classList.add('hidden');
    empty.classList.remove('hidden');
    return;
  }
  wrap.classList.remove('hidden');
  empty.classList.add('hidden');

  const catTotals = new Map();
  for (const tx of expenses) {
    const name = tx.categoryName || 'Other';
    const prev = catTotals.get(name) || { amount: 0, color: tx.categoryColor || '#6366f1' };
    prev.amount += Number(tx.amount) || 0;
    catTotals.set(name, prev);
  }

  const sorted = Array.from(catTotals.entries())
    .sort((a, b) => b[1].amount - a[1].amount)
    .slice(0, 8);

  if (charts.categoryBreakdown) charts.categoryBreakdown.destroy();
  const ctx = document.getElementById('category-breakdown-chart').getContext('2d');
  charts.categoryBreakdown = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels: sorted.map(([name]) => name),
      datasets: [
        {
          data: sorted.map(([, val]) => roundMoney(val.amount)),
          backgroundColor: sorted.map(([, val]) => val.color),
          borderWidth: 0
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '64%',
      plugins: {
        legend: {
          position: 'bottom',
          labels: { color: tickColor, boxWidth: 12, padding: 14 }
        },
        tooltip: {
          callbacks: {
            label: (ctx) => `${ctx.label}: ${formatCurrency(ctx.parsed)}`
          }
        }
      }
    }
  });
}

function renderSpendingTrendChart(gridColor, tickColor) {
  const wrap = document.getElementById('spending-trend-wrap');
  const empty = document.getElementById('spending-trend-empty');

  const expenses = allTransactions.filter((t) => t.type === 'expense');
  if (!expenses.length) {
    wrap.classList.add('hidden');
    empty.classList.remove('hidden');
    return;
  }
  wrap.classList.remove('hidden');
  empty.classList.add('hidden');

  // Last 12 months spending trend
  const buckets = [];
  const now = new Date();
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const label = d.toLocaleDateString(undefined, { month: 'short' });
    buckets.push({ key, label, total: 0 });
  }
  const map = new Map(buckets.map((b) => [b.key, b]));
  for (const tx of expenses) {
    const b = map.get(String(tx.date || '').slice(0, 7));
    if (b) b.total += Number(tx.amount) || 0;
  }

  if (charts.spendingTrend) charts.spendingTrend.destroy();
  const ctx = document.getElementById('spending-trend-chart').getContext('2d');
  charts.spendingTrend = new Chart(ctx, {
    type: 'line',
    data: {
      labels: buckets.map((b) => b.label),
      datasets: [
        {
          label: 'Monthly Spending',
          data: buckets.map((b) => roundMoney(b.total)),
          borderColor: '#4f46e5',
          backgroundColor: 'rgba(79, 70, 229, 0.12)',
          fill: true,
          tension: 0.35,
          pointRadius: 4
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (ctx) => `Spent: ${formatCurrency(ctx.parsed.y)}`
          }
        }
      },
      scales: {
        x: { grid: { display: false }, ticks: { color: tickColor } },
        y: { beginAtZero: true, grid: { color: gridColor }, ticks: { color: tickColor } }
      }
    }
  });
}

function setupQuickActionModals() {
  const txModal = document.getElementById('quick-tx-modal');
  const loanModal = document.getElementById('quick-loan-modal');

  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(document.getElementById(btn.dataset.closeModal)));
  });
  [txModal, loanModal].forEach((m) =>
    m?.addEventListener('click', (e) => {
      if (e.target === m) closeModal(m);
    })
  );

  // Payment methods dropdown
  const paymentSelect = document.getElementById('qtx-payment');
  paymentSelect.innerHTML = PAYMENT_METHODS.map((m) => `<option value="${escapeHTML(m)}">${escapeHTML(m)}</option>`).join('');

  // Autocomplete on Quick Transaction description
  attachAutocomplete({
    input: document.getElementById('qtx-description'),
    getItems: () => {
      const type = document.getElementById('qtx-type').value;
      return buildTransactionMemory(allTransactions, type).descriptions;
    },
    renderMeta: (item) => `${item.categoryName} · ${formatCurrency(item.amount)}`,
    onSelect: (item) => {
      if (item.categoryId) {
        const catSelect = document.getElementById('qtx-category');
        if ([...catSelect.options].some((o) => o.value === item.categoryId)) {
          catSelect.value = item.categoryId;
        }
      }
      if (item.paymentMethod) {
        paymentSelect.value = item.paymentMethod;
      }
      const amtInput = document.getElementById('qtx-amount');
      if (!amtInput.value && item.amount) amtInput.value = item.amount;
    }
  });

  // Autocomplete on Quick Loan person
  attachAutocomplete({
    input: document.getElementById('qloan-person'),
    getItems: () => buildPersonMemory(allLoans),
    renderMeta: (item) => item.phoneNumber || 'Previous contact',
    onSelect: (item) => {
      if (item.phoneNumber) document.getElementById('qloan-phone').value = item.phoneNumber;
    }
  });

  function openQuickTx(type) {
    document.getElementById('quick-tx-form').reset();
    document.getElementById('qtx-type').value = type;
    document.getElementById('qtx-date').value = todayISO();
    document.getElementById('quick-tx-title').textContent = type === 'income' ? 'Add Income' : 'Add Expense';

    const filteredCats = allCategories.filter((c) => c.type === type);
    const catSelect = document.getElementById('qtx-category');
    catSelect.innerHTML = filteredCats
      .map((c) => `<option value="${escapeHTML(c.id)}">${escapeHTML(c.name)}</option>`)
      .join('');

    const lastCat = getLastCategoryId(type);
    if (lastCat && filteredCats.some((c) => c.id === lastCat)) {
      catSelect.value = lastCat;
    }
    paymentSelect.value = getLastPaymentMethod();

    openModal(txModal);
    document.getElementById('qtx-amount').focus();
  }

  function openQuickLoan(type) {
    document.getElementById('quick-loan-form').reset();
    document.getElementById('qloan-type').value = type;
    document.getElementById('qloan-date').value = todayISO();
    document.getElementById('quick-loan-title').textContent =
      type === 'borrowed' ? 'Borrow Money (I Need to Repay)' : 'Lend Money (I Expect Back)';
    openModal(loanModal);
    document.getElementById('qloan-person').focus();
  }

  document.getElementById('qa-add-income').addEventListener('click', () => openQuickTx('income'));
  document.getElementById('qa-add-expense').addEventListener('click', () => openQuickTx('expense'));
  document.getElementById('qa-borrow').addEventListener('click', () => openQuickLoan('borrowed'));
  document.getElementById('qa-lend').addEventListener('click', () => openQuickLoan('lent'));

  document.getElementById('quick-tx-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const type = document.getElementById('qtx-type').value;
    const catId = document.getElementById('qtx-category').value;
    const cat = allCategories.find((c) => c.id === catId);

    const data = {
      type,
      amount: document.getElementById('qtx-amount').value,
      date: document.getElementById('qtx-date').value,
      description: document.getElementById('qtx-description').value,
      categoryId: catId,
      categoryName: cat?.name || 'Other',
      categoryColor: cat?.color || '#64748b',
      categoryIcon: cat?.icon || 'tag',
      paymentMethod: paymentSelect.value,
      notes: document.getElementById('qtx-notes').value
    };

    const check = validateTransactionInput(data);
    if (!check.valid) {
      showToast(Object.values(check.errors)[0], 'error');
      return;
    }

    const submitBtn = document.getElementById('qtx-submit');
    setButtonLoading(submitBtn, true);
    try {
      await addTransaction(currentUser.uid, data);
      saveQuickPreferences({ type, categoryId: catId, paymentMethod: data.paymentMethod });
      closeModal(txModal);
      showToast(`${type === 'income' ? 'Income' : 'Expense'} added successfully!`, 'success');
    } catch (err) {
      showToast(err.message || 'Failed to save transaction.', 'error');
    } finally {
      setButtonLoading(submitBtn, false);
    }
  });

  document.getElementById('quick-loan-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = {
      type: document.getElementById('qloan-type').value,
      personName: document.getElementById('qloan-person').value,
      phoneNumber: document.getElementById('qloan-phone').value,
      originalAmount: document.getElementById('qloan-amount').value,
      date: document.getElementById('qloan-date').value,
      dueDate: document.getElementById('qloan-duedate').value,
      description: document.getElementById('qloan-desc').value,
      notes: ''
    };

    const check = validateLoanInput(data);
    if (!check.valid) {
      showToast(Object.values(check.errors)[0], 'error');
      return;
    }

    const submitBtn = document.getElementById('qloan-submit');
    setButtonLoading(submitBtn, true);
    try {
      await addLoan(currentUser.uid, data);
      closeModal(loanModal);
      showToast('Loan record saved!', 'success');
    } catch (err) {
      showToast(err.message || 'Failed to save loan.', 'error');
    } finally {
      setButtonLoading(submitBtn, false);
    }
  });
}

init();
