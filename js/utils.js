/**
 * Shared Utility Functions:
 * Currency & Date formatting, HTML escaping, Toasts, Confirm Dialogs,
 * Theme Management, Icons, CSV/JSON Export.
 */

export const SUPPORTED_CURRENCIES = [
  { code: 'INR', symbol: '₹', locale: 'en-IN', label: 'INR (₹) — Indian Rupee' },
  { code: 'USD', symbol: '$', locale: 'en-US', label: 'USD ($) — US Dollar' },
  { code: 'EUR', symbol: '€', locale: 'de-DE', label: 'EUR (€) — Euro' },
  { code: 'GBP', symbol: '£', locale: 'en-GB', label: 'GBP (£) — British Pound' },
  { code: 'AED', symbol: 'AED ', locale: 'en-AE', label: 'AED — UAE Dirham' },
  { code: 'AUD', symbol: 'A$', locale: 'en-AU', label: 'AUD (A$) — Australian Dollar' },
  { code: 'CAD', symbol: 'C$', locale: 'en-CA', label: 'CAD (C$) — Canadian Dollar' },
  { code: 'JPY', symbol: '¥', locale: 'ja-JP', label: 'JPY (¥) — Japanese Yen' },
  { code: 'SGD', symbol: 'S$', locale: 'en-SG', label: 'SGD (S$) — Singapore Dollar' }
];

let activeCurrencyCode = localStorage.getItem('finflow_currency') || 'INR';

export function setActiveCurrency(code) {
  if (!code) return;
  activeCurrencyCode = code;
  localStorage.setItem('finflow_currency', code);
}

export function getActiveCurrency() {
  return SUPPORTED_CURRENCIES.find((c) => c.code === activeCurrencyCode) || SUPPORTED_CURRENCIES[0];
}

export function formatCurrency(amount, currencyCode = activeCurrencyCode) {
  const num = Number(amount) || 0;
  const currency = SUPPORTED_CURRENCIES.find((c) => c.code === currencyCode) || SUPPORTED_CURRENCIES[0];
  try {
    return new Intl.NumberFormat(currency.locale, {
      style: 'currency',
      currency: currency.code,
      maximumFractionDigits: currency.code === 'JPY' ? 0 : 2
    }).format(num);
  } catch {
    return `${currency.symbol}${num.toFixed(2)}`;
  }
}

export function roundMoney(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

export function todayISO() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function offsetDateISO(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function currentMonthRange() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const lastDay = new Date(y, d.getMonth() + 1, 0).getDate();
  return {
    start: `${y}-${m}-01`,
    end: `${y}-${m}-${String(lastDay).padStart(2, '0')}`,
    monthKey: `${y}-${m}`
  };
}

export function formatDate(dateStr) {
  if (!dateStr) return '—';
  const parts = String(dateStr).split('-');
  if (parts.length !== 3) return dateStr;
  const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
}

export function daysUntil(dateStr) {
  if (!dateStr) return null;
  const parts = String(dateStr).split('-');
  if (parts.length !== 3) return null;
  const target = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  const todayParts = todayISO().split('-');
  const today = new Date(Number(todayParts[0]), Number(todayParts[1]) - 1, Number(todayParts[2]));
  return Math.round((target - today) / (1000 * 60 * 60 * 24));
}

export function escapeHTML(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function getInitials(name) {
  if (!name) return 'U';
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function refreshIcons() {
  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    window.lucide.createIcons();
  }
}

/* Theme Management */
export function initTheme(preferredTheme) {
  const saved = preferredTheme || localStorage.getItem('finflow_theme') || 'light';
  applyTheme(saved, false);
}

export function applyTheme(theme = 'light', persist = true) {
  let resolved = theme;
  if (theme === 'system') {
    resolved = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light';
  }
  document.documentElement.setAttribute('data-theme', resolved);
  if (persist) {
    localStorage.setItem('finflow_theme', theme);
  }
  return resolved;
}

export function getStoredTheme() {
  return localStorage.getItem('finflow_theme') || 'light';
}

/* Toast Notifications */
export function showToast(message, type = 'info', duration = 3600) {
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    container.className = 'toast-container';
    document.body.appendChild(container);
  }

  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  const iconName =
    type === 'success' ? 'check-circle-2' :
    type === 'error' ? 'alert-circle' :
    type === 'warning' ? 'alert-triangle' : 'info';

  toast.innerHTML = `
    <i data-lucide="${iconName}" style="width:18px;height:18px;flex-shrink:0;"></i>
    <div class="toast-message">${escapeHTML(message)}</div>
    <button type="button" aria-label="Close notification" style="color:var(--text-muted);padding:2px;">
      <i data-lucide="x" style="width:15px;height:15px;"></i>
    </button>
  `;

  toast.querySelector('button').addEventListener('click', () => toast.remove());
  container.appendChild(toast);
  refreshIcons();

  if (duration > 0) {
    setTimeout(() => {
      if (toast.isConnected) toast.remove();
    }, duration);
  }
}

/* Confirmation Modal */
export function confirmDialog({
  title = 'Confirm Action',
  message = 'Are you sure you want to proceed?',
  confirmText = 'Confirm',
  cancelText = 'Cancel',
  danger = true
}) {
  return new Promise((resolve) => {
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop open';
    backdrop.innerHTML = `
      <div class="modal-dialog" role="dialog" aria-modal="true" style="max-width:420px;">
        <div class="modal-header">
          <h3>${escapeHTML(title)}</h3>
          <button type="button" class="modal-close" data-action="cancel" aria-label="Close">
            <i data-lucide="x"></i>
          </button>
        </div>
        <div class="modal-body">
          <p style="color:var(--text-secondary);font-size:0.92rem;">${escapeHTML(message)}</p>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-outline" data-action="cancel">${escapeHTML(cancelText)}</button>
          <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-action="confirm">${escapeHTML(confirmText)}</button>
        </div>
      </div>
    `;

    const cleanup = (result) => {
      backdrop.remove();
      resolve(result);
    };

    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) cleanup(false);
    });
    backdrop.querySelectorAll('[data-action="cancel"]').forEach((btn) =>
      btn.addEventListener('click', () => cleanup(false))
    );
    backdrop.querySelector('[data-action="confirm"]').addEventListener('click', () => cleanup(true));

    document.body.appendChild(backdrop);
    refreshIcons();
  });
}

/* Modal Helpers */
export function openModal(modalEl) {
  if (!modalEl) return;
  modalEl.classList.add('open');
  document.body.style.overflow = 'hidden';
}

export function closeModal(modalEl) {
  if (!modalEl) return;
  modalEl.classList.remove('open');
  document.body.style.overflow = '';
}

/* CSV & JSON Download Helpers */
export function downloadCSV(filename, headers, rows) {
  const escapeCell = (val) => {
    const s = val === null || val === undefined ? '' : String(val);
    if (/[",\n\r]/.test(s)) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  const lines = [
    headers.map(escapeCell).join(','),
    ...rows.map((row) => row.map(escapeCell).join(','))
  ];
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  triggerBlobDownload(filename, blob);
}

export function downloadJSON(filename, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8;' });
  triggerBlobDownload(filename, blob);
}

function triggerBlobDownload(filename, blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function setButtonLoading(btn, isLoading, loadingText = 'Saving...') {
  if (!btn) return;
  if (isLoading) {
    btn.dataset.originalHtml = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = `<span class="spinner spinner-sm"></span><span>${escapeHTML(loadingText)}</span>`;
  } else {
    btn.disabled = false;
    if (btn.dataset.originalHtml) {
      btn.innerHTML = btn.dataset.originalHtml;
      delete btn.dataset.originalHtml;
      refreshIcons();
    }
  }
}
