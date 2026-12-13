/**
 * Smart Autocomplete & Quick-Entry Memory Module
 * Learns from the user's past transactions and loans to suggest:
 * - Descriptions (auto-filling matching category & payment method on pick)
 * - Person names & phone numbers
 * - Recently used amounts
 * - Last-used categories & payment methods
 * Supports full keyboard navigation (ArrowUp, ArrowDown, Enter, Escape).
 */

import { escapeHTML, formatCurrency } from './utils.js';

const STORAGE_KEYS = {
  lastCategoryIncome: 'finflow_last_cat_income',
  lastCategoryExpense: 'finflow_last_cat_expense',
  lastPaymentMethod: 'finflow_last_payment_method'
};

export function saveQuickPreferences({ type, categoryId, paymentMethod }) {
  if (categoryId) {
    localStorage.setItem(
      type === 'income' ? STORAGE_KEYS.lastCategoryIncome : STORAGE_KEYS.lastCategoryExpense,
      categoryId
    );
  }
  if (paymentMethod) {
    localStorage.setItem(STORAGE_KEYS.lastPaymentMethod, paymentMethod);
  }
}

export function getLastCategoryId(type) {
  return localStorage.getItem(
    type === 'income' ? STORAGE_KEYS.lastCategoryIncome : STORAGE_KEYS.lastCategoryExpense
  );
}

export function getLastPaymentMethod() {
  return localStorage.getItem(STORAGE_KEYS.lastPaymentMethod) || 'UPI';
}

/**
 * Extracts unique recent descriptions, amounts, and frequent categories from transaction history.
 */
export function buildTransactionMemory(transactions, type = null) {
  const filtered = type ? transactions.filter((t) => t.type === type) : transactions;

  // Unique descriptions ranked by recency + frequency
  const descMap = new Map();
  const amountCounts = new Map();
  const categoryCounts = new Map();

  for (const tx of filtered) {
    const desc = String(tx.description || '').trim();
    if (desc) {
      const key = desc.toLowerCase();
      const prev = descMap.get(key);
      if (prev) {
        prev.count += 1;
      } else {
        descMap.set(key, {
          label: desc,
          categoryId: tx.categoryId,
          categoryName: tx.categoryName,
          paymentMethod: tx.paymentMethod,
          amount: tx.amount,
          type: tx.type,
          count: 1
        });
      }
    }

    if (tx.amount > 0) {
      const amtKey = Number(tx.amount);
      amountCounts.set(amtKey, (amountCounts.get(amtKey) || 0) + 1);
    }

    if (tx.categoryId) {
      categoryCounts.set(tx.categoryId, (categoryCounts.get(tx.categoryId) || 0) + 1);
    }
  }

  const descriptions = Array.from(descMap.values()).sort((a, b) => b.count - a.count);
  const recentAmounts = Array.from(amountCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([amt]) => amt);

  const topCategoryIds = Array.from(categoryCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([id]) => id);

  return { descriptions, recentAmounts, topCategoryIds };
}

/**
 * Extracts unique person names and phone numbers from loan records.
 */
export function buildPersonMemory(loans) {
  const map = new Map();
  for (const loan of loans) {
    const name = String(loan.personName || '').trim();
    if (!name) continue;
    const key = name.toLowerCase();
    const prev = map.get(key);
    if (!prev) {
      map.set(key, {
        label: name,
        phoneNumber: loan.phoneNumber || '',
        count: 1
      });
    } else {
      prev.count += 1;
      if (!prev.phoneNumber && loan.phoneNumber) {
        prev.phoneNumber = loan.phoneNumber;
      }
    }
  }
  return Array.from(map.values()).sort((a, b) => b.count - a.count);
}

/**
 * Attaches an accessible, keyboard-navigable autocomplete dropdown to an <input> element.
 *
 * @param {Object} opts
 * @param {HTMLInputElement} opts.input
 * @param {Function} opts.getItems - Returns array of suggestion objects with `.label`
 * @param {Function} [opts.renderMeta] - Optional formatter for right-side metadata text
 * @param {Function} opts.onSelect - Callback when a suggestion is picked
 */
export function attachAutocomplete({ input, getItems, renderMeta, onSelect }) {
  if (!input) return;

  let wrapper = input.closest('.autocomplete-wrapper');
  if (!wrapper) {
    wrapper = document.createElement('div');
    wrapper.className = 'autocomplete-wrapper';
    input.parentNode.insertBefore(wrapper, input);
    wrapper.appendChild(input);
  }

  const listEl = document.createElement('div');
  listEl.className = 'autocomplete-list hidden';
  listEl.setAttribute('role', 'listbox');
  wrapper.appendChild(listEl);

  let currentMatches = [];
  let activeIndex = -1;

  function hide() {
    listEl.classList.add('hidden');
    activeIndex = -1;
  }

  function render() {
    const query = input.value.trim().toLowerCase();
    const items = getItems() || [];

    currentMatches = query
      ? items.filter((item) => item.label.toLowerCase().includes(query)).slice(0, 7)
      : items.slice(0, 6);

    if (!currentMatches.length) {
      hide();
      return;
    }

    listEl.innerHTML = currentMatches
      .map((item, idx) => {
        const meta = renderMeta ? renderMeta(item) : '';
        return `
          <div class="autocomplete-item ${idx === activeIndex ? 'highlighted' : ''}" data-index="${idx}" role="option">
            <span>${escapeHTML(item.label)}</span>
            ${meta ? `<span class="autocomplete-meta">${escapeHTML(meta)}</span>` : ''}
          </div>
        `;
      })
      .join('');

    listEl.classList.remove('hidden');
  }

  function selectIndex(idx) {
    const picked = currentMatches[idx];
    if (!picked) return;
    input.value = picked.label;
    hide();
    if (onSelect) onSelect(picked);
  }

  input.addEventListener('focus', () => render());
  input.addEventListener('input', () => {
    activeIndex = -1;
    render();
  });

  input.addEventListener('keydown', (e) => {
    if (listEl.classList.contains('hidden')) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      activeIndex = (activeIndex + 1) % currentMatches.length;
      render();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      activeIndex = (activeIndex - 1 + currentMatches.length) % currentMatches.length;
      render();
    } else if (e.key === 'Enter' && activeIndex >= 0) {
      e.preventDefault();
      selectIndex(activeIndex);
    } else if (e.key === 'Escape') {
      hide();
    }
  });

  listEl.addEventListener('mousedown', (e) => {
    const itemEl = e.target.closest('.autocomplete-item');
    if (!itemEl) return;
    e.preventDefault();
    selectIndex(Number(itemEl.dataset.index));
  });

  document.addEventListener('click', (e) => {
    if (!wrapper.contains(e.target)) hide();
  });

  return { hide, refresh: render };
}

export function renderAmountSuggestionChips(containerEl, recentAmounts, inputEl) {
  if (!containerEl) return;
  const defaults = [100, 200, 500, 1000, 2000];
  const merged = [...new Set([...(recentAmounts || []), ...defaults])].slice(0, 5);

  containerEl.innerHTML = merged
    .map(
      (amt) => `<button type="button" class="quick-chip" data-amt="${amt}">${escapeHTML(formatCurrency(amt))}</button>`
    )
    .join('');

  containerEl.querySelectorAll('[data-amt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (inputEl) {
        inputEl.value = btn.dataset.amt;
        inputEl.dispatchEvent(new Event('input', { bubbles: true }));
        inputEl.focus();
      }
    });
  });
}
