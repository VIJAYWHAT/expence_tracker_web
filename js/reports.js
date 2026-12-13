/**
 * Reports & Analytics Page Logic
 * Supports Daily, Weekly, Monthly, Yearly, and Custom Date Ranges,
 * Category filtering, dynamic Chart.js visuals, and CSV export.
 */

import { requireAuth } from '../js/auth.js';
import { initAppLayout, hidePageLoader } from '../js/layout.js';
import { fetchAllTransactions, fetchAllCategories } from '../js/db.js';
import {
  formatCurrency,
  todayISO,
  offsetDateISO,
  currentMonthRange,
  escapeHTML,
  showToast,
  downloadCSV,
  refreshIcons,
  roundMoney
} from '../js/utils.js';
import { exportTransactionsExcel, exportTransactionsPDF } from '../js/export.js';

let allTransactions = [];
let allCategories = [];
let filtered = [];
let activePeriod = 'monthly';

const charts = {
  ie: null,
  cat: null,
  trend: null
};

async function init() {
  const { user, profile } = await requireAuth();

  initAppLayout({
    activePage: 'reports',
    title: 'Reports & Analytics',
    subtitle: 'Analyze your spending habits, trends, and category totals',
    user,
    profile
  });

  const [txs, cats] = await Promise.all([
    fetchAllTransactions(user.uid),
    fetchAllCategories(user.uid)
  ]);
  allTransactions = txs;
  allCategories = cats;

  populateCategoryFilter();
  setupControls();
  applyPeriodDates('monthly');
  renderReport();
  hidePageLoader();

  window.addEventListener('finflow:theme-changed', () => renderReport());
}

function populateCategoryFilter() {
  const sel = document.getElementById('rep-category');
  const names = [...new Set([...allCategories.map((c) => c.name), ...allTransactions.map((t) => t.categoryName)])]
    .filter(Boolean)
    .sort();

  sel.innerHTML =
    '<option value="all">All Categories</option>' +
    names.map((n) => `<option value="${escapeHTML(n)}">${escapeHTML(n)}</option>`).join('');
}

function applyPeriodDates(period) {
  activePeriod = period;
  document.querySelectorAll('.period-pill').forEach((p) =>
    p.classList.toggle('active', p.dataset.period === period)
  );

  const fromEl = document.getElementById('rep-from');
  const toEl = document.getElementById('rep-to');
  const today = todayISO();

  if (period === 'daily') {
    fromEl.value = today;
    toEl.value = today;
  } else if (period === 'weekly') {
    fromEl.value = offsetDateISO(-6);
    toEl.value = today;
  } else if (period === 'monthly') {
    const { start, end } = currentMonthRange();
    fromEl.value = start;
    toEl.value = end;
  } else if (period === 'yearly') {
    const y = new Date().getFullYear();
    fromEl.value = `${y}-01-01`;
    toEl.value = `${y}-12-31`;
  }
}

function setupControls() {
  document.querySelectorAll('.period-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      applyPeriodDates(btn.dataset.period);
      renderReport();
    });
  });

  ['rep-from', 'rep-to'].forEach((id) => {
    document.getElementById(id).addEventListener('change', () => {
      activePeriod = 'custom';
      document.querySelectorAll('.period-pill').forEach((p) =>
        p.classList.toggle('active', p.dataset.period === 'custom')
      );
      renderReport();
    });
  });

  document.getElementById('rep-category').addEventListener('change', renderReport);

  document.getElementById('report-export-csv').addEventListener('click', () => {
    if (!filtered.length) {
      showToast('No records in this report to export.', 'warning');
      return;
    }
    const headers = ['Date', 'Type', 'Category', 'Description', 'Payment Method', 'Amount', 'Notes'];
    const rows = filtered.map((t) => [
      t.date,
      t.type,
      t.categoryName,
      t.description,
      t.paymentMethod || 'Cash',
      t.amount,
      t.notes || ''
    ]);
    downloadCSV(`finflow-report-${todayISO()}.csv`, headers, rows);
    showToast('Report exported as CSV.', 'success');
  });

  document.getElementById('report-export-excel').addEventListener('click', () => {
    if (!filtered.length) {
      showToast('No records in this report to export.', 'warning');
      return;
    }
    try {
      exportTransactionsExcel(filtered, 'finflow-report');
      showToast('Report exported as Excel.', 'success');
    } catch (err) {
      showToast(err.message || 'Export failed.', 'error');
    }
  });

  document.getElementById('report-export-pdf').addEventListener('click', () => {
    if (!filtered.length) {
      showToast('No records in this report to export.', 'warning');
      return;
    }
    try {
      exportTransactionsPDF(filtered, `FinFlow — ${activePeriod.toUpperCase()} Report`, 'finflow-report');
      showToast('Report exported as PDF.', 'success');
    } catch (err) {
      showToast(err.message || 'Export failed.', 'error');
    }
  });
}

function renderReport() {
  const fromDate = document.getElementById('rep-from').value;
  const toDate = document.getElementById('rep-to').value;
  const catFilter = document.getElementById('rep-category').value;

  filtered = allTransactions.filter((tx) => {
    if (fromDate && tx.date < fromDate) return false;
    if (toDate && tx.date > toDate) return false;
    if (catFilter !== 'all' && tx.categoryName !== catFilter) return false;
    return true;
  });

  let income = 0;
  let incomeCount = 0;
  let expense = 0;
  let expenseCount = 0;

  for (const tx of filtered) {
    const amt = Number(tx.amount) || 0;
    if (tx.type === 'income') {
      income += amt;
      incomeCount += 1;
    } else {
      expense += amt;
      expenseCount += 1;
    }
  }

  const savings = roundMoney(income - expense);
  const rate = income > 0 ? Math.round((savings / income) * 100) : 0;

  document.getElementById('rep-income').textContent = formatCurrency(income);
  document.getElementById('rep-income-count').textContent = `${incomeCount} income entr${incomeCount === 1 ? 'y' : 'ies'}`;
  document.getElementById('rep-expenses').textContent = formatCurrency(expense);
  document.getElementById('rep-expense-count').textContent = `${expenseCount} expense entr${expenseCount === 1 ? 'y' : 'ies'}`;

  const savEl = document.getElementById('rep-savings');
  savEl.textContent = formatCurrency(savings);
  savEl.className = `stat-value ${savings >= 0 ? 'text-income' : 'text-expense'}`;
  document.getElementById('rep-savings-rate').textContent =
    income > 0 ? `Savings rate: ${rate}%` : 'No income in selected period';

  renderCharts();
  renderTopCategories(expense);
  refreshIcons();
}

function renderCharts() {
  if (!window.Chart) return;
  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
  const gridColor = isDark ? 'rgba(148, 163, 184, 0.12)' : 'rgba(15, 23, 42, 0.07)';
  const tickColor = isDark ? '#94a3b8' : '#64748b';

  renderIEChart(gridColor, tickColor);
  renderCategoryChart(tickColor);
  renderTrendChart(gridColor, tickColor);
}

function renderIEChart(gridColor, tickColor) {
  const wrap = document.getElementById('rep-ie-wrap');
  const empty = document.getElementById('rep-ie-empty');
  if (!filtered.length) {
    wrap.classList.add('hidden');
    empty.classList.remove('hidden');
    return;
  }
  wrap.classList.remove('hidden');
  empty.classList.add('hidden');

  const useMonthlyGrouping = activePeriod === 'yearly' || activePeriod === 'custom';
  const buckets = new Map();

  for (const tx of [...filtered].sort((a, b) => a.date.localeCompare(b.date))) {
    const key = useMonthlyGrouping ? tx.date.slice(0, 7) : tx.date;
    const entry = buckets.get(key) || { income: 0, expense: 0 };
    if (tx.type === 'income') entry.income += Number(tx.amount) || 0;
    else entry.expense += Number(tx.amount) || 0;
    buckets.set(key, entry);
  }

  const labels = Array.from(buckets.keys());
  if (charts.ie) charts.ie.destroy();
  charts.ie = new Chart(document.getElementById('rep-ie-chart').getContext('2d'), {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          label: 'Income',
          data: labels.map((k) => roundMoney(buckets.get(k).income)),
          backgroundColor: '#10b981',
          borderRadius: 6
        },
        {
          label: 'Expenses',
          data: labels.map((k) => roundMoney(buckets.get(k).expense)),
          backgroundColor: '#ef4444',
          borderRadius: 6
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { labels: { color: tickColor } },
        tooltip: { callbacks: { label: (ctx) => `${ctx.dataset.label}: ${formatCurrency(ctx.parsed.y)}` } }
      },
      scales: {
        x: { grid: { display: false }, ticks: { color: tickColor } },
        y: { beginAtZero: true, grid: { color: gridColor }, ticks: { color: tickColor } }
      }
    }
  });
}

function renderCategoryChart(tickColor) {
  const wrap = document.getElementById('rep-cat-wrap');
  const empty = document.getElementById('rep-cat-empty');
  const expenses = filtered.filter((t) => t.type === 'expense');

  if (!expenses.length) {
    wrap.classList.add('hidden');
    empty.classList.remove('hidden');
    return;
  }
  wrap.classList.remove('hidden');
  empty.classList.add('hidden');

  const map = new Map();
  for (const tx of expenses) {
    const prev = map.get(tx.categoryName) || { amount: 0, color: tx.categoryColor || '#6366f1' };
    prev.amount += Number(tx.amount) || 0;
    map.set(tx.categoryName, prev);
  }
  const entries = Array.from(map.entries()).sort((a, b) => b[1].amount - a[1].amount);

  if (charts.cat) charts.cat.destroy();
  charts.cat = new Chart(document.getElementById('rep-cat-chart').getContext('2d'), {
    type: 'doughnut',
    data: {
      labels: entries.map(([n]) => n),
      datasets: [
        {
          data: entries.map(([, v]) => roundMoney(v.amount)),
          backgroundColor: entries.map(([, v]) => v.color),
          borderWidth: 0
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '62%',
      plugins: {
        legend: { position: 'bottom', labels: { color: tickColor, boxWidth: 12 } },
        tooltip: { callbacks: { label: (ctx) => `${ctx.label}: ${formatCurrency(ctx.parsed)}` } }
      }
    }
  });
}

function renderTrendChart(gridColor, tickColor) {
  const wrap = document.getElementById('rep-trend-wrap');
  const empty = document.getElementById('rep-trend-empty');
  const expenses = filtered.filter((t) => t.type === 'expense');

  if (!expenses.length) {
    wrap.classList.add('hidden');
    empty.classList.remove('hidden');
    return;
  }
  wrap.classList.remove('hidden');
  empty.classList.add('hidden');

  const useMonthly = activePeriod === 'yearly';
  const buckets = new Map();
  for (const tx of [...expenses].sort((a, b) => a.date.localeCompare(b.date))) {
    const key = useMonthly ? tx.date.slice(0, 7) : tx.date;
    buckets.set(key, (buckets.get(key) || 0) + (Number(tx.amount) || 0));
  }
  const labels = Array.from(buckets.keys());

  if (charts.trend) charts.trend.destroy();
  charts.trend = new Chart(document.getElementById('rep-trend-chart').getContext('2d'), {
    type: 'line',
    data: {
      labels,
      datasets: [
        {
          label: 'Expenses',
          data: labels.map((k) => roundMoney(buckets.get(k))),
          borderColor: '#ef4444',
          backgroundColor: 'rgba(239, 68, 68, 0.12)',
          fill: true,
          tension: 0.3
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: { label: (ctx) => `Spent: ${formatCurrency(ctx.parsed.y)}` } }
      },
      scales: {
        x: { grid: { display: false }, ticks: { color: tickColor } },
        y: { beginAtZero: true, grid: { color: gridColor }, ticks: { color: tickColor } }
      }
    }
  });
}

function renderTopCategories(totalExpense) {
  const body = document.getElementById('top-categories-body');
  const expenses = filtered.filter((t) => t.type === 'expense');

  if (!expenses.length) {
    body.innerHTML = `<div class="empty-state" style="padding:28px 10px;"><p>No expenses found for the selected filter.</p></div>`;
    return;
  }

  const map = new Map();
  for (const tx of expenses) {
    const prev = map.get(tx.categoryName) || { amount: 0, count: 0, color: tx.categoryColor || '#64748b' };
    prev.amount += Number(tx.amount) || 0;
    prev.count += 1;
    map.set(tx.categoryName, prev);
  }

  const sorted = Array.from(map.entries()).sort((a, b) => b[1].amount - a[1].amount);

  body.innerHTML = sorted
    .map(([name, info]) => {
      const pct = totalExpense > 0 ? Math.round((info.amount / totalExpense) * 100) : 0;
      return `
        <div style="margin-bottom:14px;">
          <div style="display:flex;justify-content:space-between;align-items:center;font-size:0.86rem;margin-bottom:5px;">
            <span style="display:flex;align-items:center;gap:8px;font-weight:600;">
              <span class="category-dot" style="background:${escapeHTML(info.color)};"></span>
              <span>${escapeHTML(name)}</span>
              <span class="text-muted" style="font-weight:400;font-size:0.76rem;">(${info.count})</span>
            </span>
            <span class="font-mono fw-600">${escapeHTML(formatCurrency(info.amount))} · ${pct}%</span>
          </div>
          <div class="progress-track" style="height:6px;">
            <div class="progress-fill" style="width:${pct}%;background:${escapeHTML(info.color)};"></div>
          </div>
        </div>
      `;
    })
    .join('');
}

init();
