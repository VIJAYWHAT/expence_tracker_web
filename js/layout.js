/**
 * Shared Authenticated Page Shell & Navigation
 * Renders consistent desktop sidebar, mobile bottom bar, top header,
 * theme toggle, global transaction search modal (Ctrl+K),
 * upcoming loan due-date reminders, and logout action.
 */

import { logoutUser } from './auth.js';
import { fetchAllTransactions, fetchAllLoans, updateUserProfile } from './db.js';
import {
  applyTheme,
  getStoredTheme,
  initTheme,
  getInitials,
  escapeHTML,
  refreshIcons,
  formatCurrency,
  formatDate,
  daysUntil,
  openModal,
  closeModal
} from './utils.js';

const NAV_ITEMS = [
  { id: 'add-transaction', label: 'Add Transaction', href: 'add-transaction.html', icon: 'plus-circle', cta: true },
  { id: 'dashboard', label: 'Dashboard', href: 'dashboard.html', icon: 'layout-dashboard' },
  { id: 'transactions', label: 'Transactions', href: 'transactions.html', icon: 'arrow-left-right' },
  { id: 'money-tracker', label: 'Money Tracker', href: 'money-tracker.html', icon: 'hand-coins' },
  { id: 'reports', label: 'Reports', href: 'reports.html', icon: 'bar-chart-3' },
  { id: 'categories', label: 'Categories', href: 'categories.html', icon: 'tags' },
  { id: 'settings', label: 'Profile & Settings', href: 'settings.html', icon: 'settings' }
];

export function initAppLayout({ activePage, title, subtitle = '', user, profile }) {
  initTheme(profile?.theme);

  const displayName = profile?.fullName || user?.displayName || 'User';
  const email = profile?.email || user?.email || '';
  const initials = getInitials(displayName);
  const currentTheme = getStoredTheme();

  // Inject Sidebar
  const sidebarEl = document.getElementById('app-sidebar');
  if (sidebarEl) {
    sidebarEl.innerHTML = `
      <div class="sidebar-brand">
        <div class="brand-logo">
          <i data-lucide="wallet" style="width:20px;height:20px;"></i>
        </div>
        <div class="brand-text">
          <span class="brand-name">FinFlow</span>
          <span class="brand-tag">Personal Finance</span>
        </div>
      </div>

      <nav class="sidebar-nav" aria-label="Main navigation">
        ${NAV_ITEMS.filter((i) => i.cta)
          .map(
            (item) => `
          <a href="${item.href}" class="nav-link nav-cta">
            <i data-lucide="${item.icon}"></i>
            <span>${escapeHTML(item.label)}</span>
          </a>`
          )
          .join('')}

        <div class="nav-section-label">Menu</div>
        ${NAV_ITEMS.filter((i) => !i.cta)
          .map(
            (item) => `
          <a href="${item.href}" class="nav-link ${activePage === item.id ? 'active' : ''}">
            <i data-lucide="${item.icon}"></i>
            <span>${escapeHTML(item.label)}</span>
          </a>`
          )
          .join('')}
      </nav>

      <div class="sidebar-footer">
        <div class="user-mini-card">
          <div class="user-avatar">${escapeHTML(initials)}</div>
          <div class="user-mini-info">
            <div class="user-mini-name">${escapeHTML(displayName)}</div>
            <div class="user-mini-email">${escapeHTML(email)}</div>
          </div>
        </div>
        <div class="sidebar-actions">
          <button type="button" id="layout-theme-btn" class="btn btn-outline btn-sm" style="flex:1;" title="Toggle theme">
            <i data-lucide="${currentTheme === 'dark' ? 'sun' : 'moon'}"></i>
            <span>${currentTheme === 'dark' ? 'Light' : 'Dark'}</span>
          </button>
          <button type="button" id="layout-logout-btn" class="btn btn-outline btn-sm" style="flex:1;" title="Sign out">
            <i data-lucide="log-out"></i>
            <span>Logout</span>
          </button>
        </div>
      </div>
    `;
  }

  // Inject Top Header
  const headerEl = document.getElementById('app-header');
  if (headerEl) {
    headerEl.innerHTML = `
      <div class="header-left">
        <button type="button" id="mobile-menu-toggle" class="mobile-menu-btn" aria-label="Open navigation menu">
          <i data-lucide="menu"></i>
        </button>
        <div class="page-title-group">
          <h1>${escapeHTML(title)}</h1>
          ${subtitle ? `<div class="page-subtitle">${escapeHTML(subtitle)}</div>` : ''}
        </div>
      </div>
      <div class="header-right">
        <button type="button" id="global-search-btn" class="icon-btn" title="Search transactions (Ctrl+K)" aria-label="Search">
          <i data-lucide="search"></i>
        </button>
        <button type="button" id="reminders-btn" class="icon-btn" title="Upcoming loan reminders" aria-label="Reminders">
          <i data-lucide="bell"></i>
          <span id="reminders-dot" class="badge-dot hidden"></span>
        </button>
        <a href="add-transaction.html" class="btn btn-primary btn-sm">
          <i data-lucide="plus"></i>
          <span class="header-cta-label">Quick Add</span>
        </a>
      </div>
    `;
  }

  // Inject Mobile Bottom Navigation
  const mobileNavEl = document.getElementById('mobile-bottom-nav');
  if (mobileNavEl) {
    mobileNavEl.innerHTML = `
      <a href="dashboard.html" class="mobile-nav-item ${activePage === 'dashboard' ? 'active' : ''}">
        <i data-lucide="layout-dashboard"></i>
        <span>Home</span>
      </a>
      <a href="transactions.html" class="mobile-nav-item ${activePage === 'transactions' ? 'active' : ''}">
        <i data-lucide="arrow-left-right"></i>
        <span>Activity</span>
      </a>
      <a href="add-transaction.html" class="mobile-nav-fab" aria-label="Add Transaction">
        <i data-lucide="plus"></i>
      </a>
      <a href="money-tracker.html" class="mobile-nav-item ${activePage === 'money-tracker' ? 'active' : ''}">
        <i data-lucide="hand-coins"></i>
        <span>Loans</span>
      </a>
      <a href="reports.html" class="mobile-nav-item ${activePage === 'reports' ? 'active' : ''}">
        <i data-lucide="bar-chart-3"></i>
        <span>Reports</span>
      </a>
    `;
  }

  // Mobile sidebar drawer toggling
  const overlayEl = document.getElementById('sidebar-overlay');
  const menuBtn = document.getElementById('mobile-menu-toggle');
  const toggleSidebar = (open) => {
    sidebarEl?.classList.toggle('open', open);
    overlayEl?.classList.toggle('open', open);
  };
  menuBtn?.addEventListener('click', () => toggleSidebar(true));
  overlayEl?.addEventListener('click', () => toggleSidebar(false));

  // Theme Toggle
  const themeBtn = document.getElementById('layout-theme-btn');
  themeBtn?.addEventListener('click', async () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    applyTheme(next, true);
    themeBtn.innerHTML = `<i data-lucide="${next === 'dark' ? 'sun' : 'moon'}"></i><span>${next === 'dark' ? 'Light' : 'Dark'}</span>`;
    refreshIcons();
    if (user?.uid) {
      try {
        await updateUserProfile(user.uid, { theme: next });
      } catch {
        // Non-blocking
      }
    }
    window.dispatchEvent(new CustomEvent('finflow:theme-changed', { detail: { theme: next } }));
  });

  // Logout
  document.getElementById('layout-logout-btn')?.addEventListener('click', () => logoutUser('../login.html'));

  // Global Search Modal + Reminders Modal
  setupGlobalSearch(user.uid);
  setupRemindersBell(user.uid);

  // Register PWA Service Worker if supported
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('../sw.js').catch(() => {});
  }

  refreshIcons();
}

function setupGlobalSearch(uid) {
  const modal = document.createElement('div');
  modal.className = 'modal-backdrop';
  modal.id = 'global-search-modal';
  modal.innerHTML = `
    <div class="modal-dialog modal-lg" role="dialog" aria-modal="true">
      <div class="modal-header">
        <h3>Search Finances</h3>
        <button type="button" class="modal-close" id="close-global-search"><i data-lucide="x"></i></button>
      </div>
      <div class="modal-body">
        <div class="form-group">
          <div class="input-with-icon">
            <span class="input-prefix"><i data-lucide="search"></i></span>
            <input type="text" id="global-search-input" class="form-control" placeholder="Search transactions, categories, notes, or people..." autocomplete="off" />
          </div>
        </div>
        <div id="global-search-results" style="max-height:360px;overflow-y:auto;"></div>
      </div>
    </div>
  `;
  document.body.appendChild(modal);

  let cachedData = null;

  async function openSearch() {
    openModal(modal);
    const input = document.getElementById('global-search-input');
    const resultsEl = document.getElementById('global-search-results');
    input.focus();

    if (!cachedData) {
      resultsEl.innerHTML = '<div class="empty-state"><div class="spinner"></div></div>';
      const [transactions, loans] = await Promise.all([
        fetchAllTransactions(uid),
        fetchAllLoans(uid)
      ]);
      cachedData = { transactions, loans };
    }
    renderResults('');
  }

  function renderResults(q) {
    const resultsEl = document.getElementById('global-search-results');
    if (!cachedData) return;
    const term = q.trim().toLowerCase();

    const txMatches = cachedData.transactions
      .filter((t) => {
        if (!term) return true;
        return (
          (t.description || '').toLowerCase().includes(term) ||
          (t.categoryName || '').toLowerCase().includes(term) ||
          (t.paymentMethod || '').toLowerCase().includes(term) ||
          (t.notes || '').toLowerCase().includes(term)
        );
      })
      .slice(0, 12);

    const loanMatches = cachedData.loans
      .filter((l) => {
        if (!term) return true;
        return (
          (l.personName || '').toLowerCase().includes(term) ||
          (l.description || '').toLowerCase().includes(term) ||
          (l.status || '').toLowerCase().includes(term)
        );
      })
      .slice(0, 6);

    if (!txMatches.length && !loanMatches.length) {
      resultsEl.innerHTML = `<div class="empty-state"><p>No matching records found for "${escapeHTML(q)}".</p></div>`;
      return;
    }

    let html = '';
    if (txMatches.length) {
      html += `<div class="nav-section-label" style="padding-left:0;">Transactions (${txMatches.length})</div><div class="mini-list">`;
      html += txMatches
        .map(
          (t) => `
        <a href="transactions.html" class="mini-list-item" style="padding:10px 4px;">
          <div class="mini-item-left">
            <span class="badge ${t.type === 'income' ? 'badge-income' : 'badge-expense'}">${t.type === 'income' ? 'IN' : 'OUT'}</span>
            <div>
              <div class="mini-item-title">${escapeHTML(t.description)}</div>
              <div class="mini-item-meta">${escapeHTML(t.categoryName)} · ${formatDate(t.date)} · ${escapeHTML(t.paymentMethod || '')}</div>
            </div>
          </div>
          <div class="mini-item-amount ${t.type === 'income' ? 'text-income' : 'text-expense'}">
            ${t.type === 'income' ? '+' : '-'}${escapeHTML(formatCurrency(t.amount))}
          </div>
        </a>`
        )
        .join('');
      html += '</div>';
    }

    if (loanMatches.length) {
      html += `<div class="nav-section-label" style="padding-left:0;margin-top:12px;">People & Loans (${loanMatches.length})</div><div class="mini-list">`;
      html += loanMatches
        .map(
          (l) => `
        <a href="money-tracker.html" class="mini-list-item" style="padding:10px 4px;">
          <div class="mini-item-left">
            <span class="badge ${l.type === 'borrowed' ? 'badge-borrowed' : 'badge-lent'}">${l.type === 'borrowed' ? 'Borrowed' : 'Lent'}</span>
            <div>
              <div class="mini-item-title">${escapeHTML(l.personName)}</div>
              <div class="mini-item-meta">${escapeHTML(l.status)} ${l.dueDate ? '· Due ' + formatDate(l.dueDate) : ''}</div>
            </div>
          </div>
          <div class="mini-item-amount">${escapeHTML(formatCurrency(l.outstandingAmount))}</div>
        </a>`
        )
        .join('');
      html += '</div>';
    }

    resultsEl.innerHTML = html;
  }

  document.getElementById('global-search-btn')?.addEventListener('click', openSearch);
  document.getElementById('close-global-search')?.addEventListener('click', () => closeModal(modal));
  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeModal(modal);
  });
  document.getElementById('global-search-input')?.addEventListener('input', (e) => {
    renderResults(e.target.value);
  });
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      openSearch();
    }
  });
}

async function setupRemindersBell(uid) {
  const dot = document.getElementById('reminders-dot');
  const btn = document.getElementById('reminders-btn');
  if (!btn) return;

  let upcoming = [];
  try {
    const loans = await fetchAllLoans(uid);
    upcoming = loans
      .filter((l) => l.status !== 'Completed' && l.dueDate)
      .map((l) => ({ ...l, daysLeft: daysUntil(l.dueDate) }))
      .filter((l) => l.daysLeft !== null && l.daysLeft <= 7)
      .sort((a, b) => a.daysLeft - b.daysLeft);

    if (upcoming.length && dot) {
      dot.classList.remove('hidden');
    }
  } catch {
    // Non-blocking
  }

  const modal = document.createElement('div');
  modal.className = 'modal-backdrop';
  modal.innerHTML = `
    <div class="modal-dialog" role="dialog" aria-modal="true">
      <div class="modal-header">
        <h3>Loan Due-Date Reminders</h3>
        <button type="button" class="modal-close" id="close-reminders"><i data-lucide="x"></i></button>
      </div>
      <div class="modal-body" id="reminders-body"></div>
      <div class="modal-footer">
        <a href="money-tracker.html" class="btn btn-primary btn-sm">Open Money Tracker</a>
      </div>
    </div>
  `;
  document.body.appendChild(modal);

  btn.addEventListener('click', () => {
    const body = document.getElementById('reminders-body');
    if (!upcoming.length) {
      body.innerHTML = `
        <div class="empty-state" style="padding:24px 12px;">
          <div class="empty-state-icon"><i data-lucide="check-circle-2"></i></div>
          <h3>All caught up!</h3>
          <p>No borrowed or lent money due within the next 7 days.</p>
        </div>
      `;
    } else {
      body.innerHTML = `<div class="mini-list">${upcoming
        .map((l) => {
          const statusLabel =
            l.daysLeft < 0
              ? `Overdue by ${Math.abs(l.daysLeft)} day(s)`
              : l.daysLeft === 0
              ? 'Due today'
              : `Due in ${l.daysLeft} day(s)`;
          return `
            <div class="mini-list-item">
              <div>
                <div class="mini-item-title">${escapeHTML(l.personName)} <span class="badge ${l.type === 'borrowed' ? 'badge-borrowed' : 'badge-lent'}">${l.type === 'borrowed' ? 'To Repay' : 'To Receive'}</span></div>
                <div class="mini-item-meta ${l.daysLeft < 0 ? 'text-expense fw-600' : ''}">${escapeHTML(statusLabel)} · ${formatDate(l.dueDate)}</div>
              </div>
              <div class="mini-item-amount">${escapeHTML(formatCurrency(l.outstandingAmount))}</div>
            </div>
          `;
        })
        .join('')}</div>`;
    }
    openModal(modal);
    refreshIcons();
  });

  modal.querySelector('#close-reminders')?.addEventListener('click', () => closeModal(modal));
  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeModal(modal);
  });
}

export function hidePageLoader() {
  const loader = document.getElementById('page-loader');
  if (loader) loader.classList.add('hidden');
}
