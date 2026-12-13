/**
 * Categories Management Page Logic
 */

import { requireAuth } from '../js/auth.js';
import { initAppLayout, hidePageLoader } from '../js/layout.js';
import {
  fetchCommonCategories,
  subscribeCustomCategories,
  createCustomCategory,
  updateCustomCategory,
  deleteCustomCategory
} from '../js/db.js';
import {
  escapeHTML,
  showToast,
  confirmDialog,
  openModal,
  closeModal,
  refreshIcons,
  setButtonLoading
} from '../js/utils.js';

const COLOR_PALETTE = [
  '#4f46e5', '#3b82f6', '#06b6d4', '#10b981', '#84cc16',
  '#eab308', '#f97316', '#ef4444', '#ec4899', '#8b5cf6', '#64748b'
];

const ICON_CHOICES = [
  'tag', 'utensils', 'coffee', 'shopping-bag', 'shopping-cart', 'car', 'plane',
  'home', 'zap', 'smartphone', 'heart-pulse', 'graduation-cap', 'film', 'gift',
  'briefcase', 'laptop', 'trending-up', 'dumbbell', 'paw-print', 'music', 'book-open', 'wrench'
];

let currentUser = null;
let commonCats = [];
let customCats = [];
let filterType = 'all';

let modalType = 'expense';
let selectedColor = COLOR_PALETTE[0];
let selectedIcon = ICON_CHOICES[0];

async function init() {
  const { user, profile } = await requireAuth();
  currentUser = user;

  initAppLayout({
    activePage: 'categories',
    title: 'Categories',
    subtitle: 'Organize income & expense categories for your account',
    user,
    profile
  });

  commonCats = await fetchCommonCategories();
  setupControls();
  setupModal();

  subscribeCustomCategories(user.uid, (list) => {
    customCats = list;
    renderAll();
    hidePageLoader();
  });
}

function setupControls() {
  document.querySelectorAll('[data-cat-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      filterType = btn.dataset.catFilter;
      document.querySelectorAll('[data-cat-filter]').forEach((b) =>
        b.classList.toggle('active', b.dataset.catFilter === filterType)
      );
      renderAll();
    });
  });
}

function renderAll() {
  const fCustom = customCats.filter((c) => filterType === 'all' || c.type === filterType);
  const fCommon = commonCats.filter((c) => filterType === 'all' || c.type === filterType);

  document.getElementById('custom-cat-count').textContent = String(fCustom.length);
  document.getElementById('common-cat-count').textContent = String(fCommon.length);

  const customGrid = document.getElementById('custom-categories-grid');
  if (!fCustom.length) {
    customGrid.innerHTML = `
      <div class="card" style="grid-column:1 / -1;">
        <div class="empty-state" style="padding:26px 14px;">
          <div class="empty-state-icon"><i data-lucide="tags"></i></div>
          <h3>No custom categories yet</h3>
          <p>Create your own categories with custom colors and icons for anything specific to you.</p>
        </div>
      </div>
    `;
  } else {
    customGrid.innerHTML = fCustom.map((cat) => renderCategoryCard(cat, true)).join('');
  }

  document.getElementById('common-categories-grid').innerHTML = fCommon
    .map((cat) => renderCategoryCard(cat, false))
    .join('');

  // Bind edit/delete on custom categories
  customGrid.querySelectorAll('[data-edit-cat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cat = customCats.find((c) => c.id === btn.dataset.editCat);
      if (cat) openCategoryModal(cat);
    });
  });

  customGrid.querySelectorAll('[data-del-cat]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const cat = customCats.find((c) => c.id === btn.dataset.delCat);
      if (!cat) return;
      const ok = await confirmDialog({
        title: 'Delete Custom Category',
        message: `Delete "${cat.name}"? Existing transactions using this category will remain completely intact.`,
        confirmText: 'Delete Category'
      });
      if (!ok) return;
      try {
        await deleteCustomCategory(currentUser.uid, cat.id);
        showToast('Category deleted. Historical transactions preserved.', 'success');
      } catch (err) {
        showToast(err.message || 'Failed to delete category.', 'error');
      }
    });
  });

  refreshIcons();
}

function renderCategoryCard(cat, editable) {
  return `
    <div class="category-card">
      <div class="category-card-left">
        <div class="category-icon-box" style="background:${escapeHTML(cat.color)}1f;color:${escapeHTML(cat.color)};">
          <i data-lucide="${escapeHTML(cat.icon || 'tag')}"></i>
        </div>
        <div style="min-width:0;">
          <div class="fw-600" style="font-size:0.92rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHTML(cat.name)}</div>
          <span class="badge ${cat.type === 'income' ? 'badge-income' : 'badge-expense'}" style="margin-top:2px;">
            ${cat.type === 'income' ? 'Income' : 'Expense'}
          </span>
        </div>
      </div>
      ${
        editable
          ? `<div style="display:flex;gap:4px;">
              <button type="button" class="icon-btn" data-edit-cat="${escapeHTML(cat.id)}" title="Edit" style="width:30px;height:30px;">
                <i data-lucide="pencil" style="width:14px;height:14px;"></i>
              </button>
              <button type="button" class="icon-btn" data-del-cat="${escapeHTML(cat.id)}" title="Delete" style="width:30px;height:30px;color:var(--expense);">
                <i data-lucide="trash-2" style="width:14px;height:14px;"></i>
              </button>
            </div>`
          : `<span class="badge badge-neutral">Default</span>`
      }
    </div>
  `;
}

function setupModal() {
  const modal = document.getElementById('category-modal');
  const form = document.getElementById('category-form');

  document.getElementById('new-category-btn').addEventListener('click', () => openCategoryModal(null));
  document.getElementById('close-cat-modal').addEventListener('click', () => closeModal(modal));
  document.getElementById('cancel-cat-modal').addEventListener('click', () => closeModal(modal));
  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeModal(modal);
  });

  document.querySelectorAll('[data-cat-type]').forEach((btn) => {
    btn.addEventListener('click', () => {
      modalType = btn.dataset.catType;
      document.querySelectorAll('[data-cat-type]').forEach((b) =>
        b.classList.toggle('active', b.dataset.catType === modalType)
      );
    });
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('cat-id').value;
    const name = document.getElementById('cat-name').value.trim();
    if (!name) {
      showToast('Please enter a category name.', 'error');
      return;
    }

    const submitBtn = document.getElementById('cat-submit-btn');
    setButtonLoading(submitBtn, true);
    try {
      const payload = { name, type: modalType, icon: selectedIcon, color: selectedColor };
      if (id) {
        await updateCustomCategory(currentUser.uid, id, payload);
        showToast('Custom category updated!', 'success');
      } else {
        await createCustomCategory(currentUser.uid, payload);
        showToast('Custom category created!', 'success');
      }
      closeModal(modal);
    } catch (err) {
      showToast(err.message || 'Failed to save category.', 'error');
    } finally {
      setButtonLoading(submitBtn, false);
    }
  });
}

function openCategoryModal(existing) {
  const modal = document.getElementById('category-modal');
  document.getElementById('category-form').reset();
  document.getElementById('cat-id').value = existing?.id || '';
  document.getElementById('cat-modal-title').textContent = existing ? 'Edit Custom Category' : 'Create Custom Category';

  modalType = existing ? existing.type : 'expense';
  selectedColor = existing?.color || COLOR_PALETTE[0];
  selectedIcon = existing?.icon || ICON_CHOICES[0];

  if (existing) {
    document.getElementById('cat-name').value = existing.name;
  }

  document.querySelectorAll('[data-cat-type]').forEach((b) =>
    b.classList.toggle('active', b.dataset.catType === modalType)
  );

  renderPickers();
  openModal(modal);
  document.getElementById('cat-name').focus();
}

function renderPickers() {
  const colorGrid = document.getElementById('color-picker-grid');
  colorGrid.innerHTML = COLOR_PALETTE.map(
    (c) => `
    <button type="button" class="color-swatch ${c === selectedColor ? 'selected' : ''}" style="background:${c};" data-color="${c}" aria-label="Color ${c}"></button>
  `
  ).join('');

  colorGrid.querySelectorAll('[data-color]').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedColor = btn.dataset.color;
      renderPickers();
    });
  });

  const iconGrid = document.getElementById('icon-picker-grid');
  iconGrid.innerHTML = ICON_CHOICES.map(
    (ic) => `
    <button type="button" class="icon-option ${ic === selectedIcon ? 'selected' : ''}" data-icon="${ic}" aria-label="Icon ${ic}">
      <i data-lucide="${ic}" style="width:18px;height:18px;"></i>
    </button>
  `
  ).join('');

  iconGrid.querySelectorAll('[data-icon]').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedIcon = btn.dataset.icon;
      renderPickers();
    });
  });

  refreshIcons();
}

init();
