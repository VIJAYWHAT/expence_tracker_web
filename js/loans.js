/**
 * Money Tracker (Borrowed & Lent Money) Page Logic
 * Supports Smart Person-Consolidated View (combining multiple Borrowed & Lent records
 * per person with Net Balance + inherited entry history) and Individual Entries View.
 */

import { requireAuth } from '../js/auth.js';
import { initAppLayout, hidePageLoader } from '../js/layout.js';
import {
  subscribeLoans,
  addLoan,
  updateLoan,
  deleteLoanWithRepayments,
  groupLoansByPerson,
  fetchPersonFullTimeline,
  fetchAllLoanRepaymentsMap,
  fetchRepayments
} from '../js/db.js';
import {
  exportMoneyTrackerOverallExcel,
  exportMoneyTrackerOverallPDF,
  exportPersonLedgerExcel,
  exportPersonLedgerPDF,
  exportSingleLoanExcel,
  exportSingleLoanPDF
} from '../js/export.js';
import { attachAutocomplete, buildPersonMemory } from '../js/autocomplete.js';
import { validateLoanInput } from '../js/validation.js';
import {
  initRepaymentModal,
  openRepaymentModal,
  openPersonLedgerModal,
  refreshOpenLedgerModal
} from '../js/repayments.js';
import {
  formatCurrency,
  formatDate,
  todayISO,
  daysUntil,
  escapeHTML,
  showToast,
  confirmDialog,
  openModal,
  closeModal,
  refreshIcons,
  setButtonLoading,
  roundMoney
} from '../js/utils.js';

let currentUser = null;
let currentProfile = null;
let allLoans = [];
let activeSectionTab = 'all';
let viewMode = 'grouped'; // 'grouped' | 'individual'
let modalLoanType = 'borrowed';

async function init() {
  const { user, profile } = await requireAuth();
  currentUser = user;
  currentProfile = profile;

  initAppLayout({
    activePage: 'money-tracker',
    title: 'Money Tracker',
    subtitle: 'Smart person-by-person ledger for borrowed & lent money',
    user,
    profile
  });

  initRepaymentModal(user.uid, {
    onEditLoan: (loan) => openLoanModal(loan.type, loan),
    onQuickAddForPerson: (type, person) => openLoanModal(type, null, person)
  });

  setupControls();
  setupLoanModal();

  subscribeLoans(user.uid, (loans) => {
    allLoans = loans;
    renderAll();
    refreshOpenLedgerModal(allLoans);
    hidePageLoader();
  });
}

function setupControls() {
  document.querySelectorAll('[data-section-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeSectionTab = btn.dataset.sectionTab;
      document.querySelectorAll('[data-section-tab]').forEach((b) =>
        b.classList.toggle('active', b.dataset.sectionTab === activeSectionTab)
      );
      applySectionVisibility();
    });
  });

  document.querySelectorAll('[data-view-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      viewMode = btn.dataset.viewMode;
      document.querySelectorAll('[data-view-mode]').forEach((b) =>
        b.classList.toggle('active', b.dataset.viewMode === viewMode)
      );
      renderAll();
    });
  });

  document.getElementById('loan-search').addEventListener('input', renderAll);
  document.getElementById('loan-status-filter').addEventListener('change', renderAll);

  // Overall Excel & PDF exports
  const runOverallExport = async (format, btn) => {
    if (!allLoans.length) {
      showToast('No borrowed or lent records to export yet.', 'warning');
      return;
    }
    setButtonLoading(btn, true, 'Exporting...');
    try {
      const repMap = await fetchAllLoanRepaymentsMap(currentUser.uid, allLoans);
      const userName = currentProfile?.fullName || currentUser.displayName || currentUser.email;
      if (format === 'excel') {
        exportMoneyTrackerOverallExcel(allLoans, repMap, userName);
        showToast('Overall Money Tracker Excel downloaded!', 'success');
      } else {
        exportMoneyTrackerOverallPDF(allLoans, repMap, userName);
        showToast('Overall Money Tracker PDF downloaded!', 'success');
      }
    } catch (err) {
      showToast(err.message || 'Export failed.', 'error');
    } finally {
      setButtonLoading(btn, false);
    }
  };

  document.getElementById('export-overall-excel').addEventListener('click', (e) => {
    runOverallExport('excel', e.currentTarget);
  });
  document.getElementById('export-overall-pdf').addEventListener('click', (e) => {
    runOverallExport('pdf', e.currentTarget);
  });
}

function applySectionVisibility(settledCount = 0) {
  document.getElementById('section-borrowed').classList.toggle('hidden', activeSectionTab === 'lent');
  document.getElementById('section-lent').classList.toggle('hidden', activeSectionTab === 'borrowed');
  document
    .getElementById('section-settled')
    .classList.toggle('hidden', viewMode !== 'grouped' || activeSectionTab !== 'all' || settledCount === 0);
}

function renderAll() {
  // Compute Top 6 Dashboard Summary Cards across ALL loans
  let totalBorrowed = 0;
  let totalRepaid = 0;
  let outBorrowed = 0;
  let totalLent = 0;
  let totalReceived = 0;
  let outLent = 0;

  for (const l of allLoans) {
    const orig = Number(l.originalAmount) || 0;
    const out = Number(l.outstandingAmount) || 0;
    const paid = Number(l.paidAmount !== undefined ? l.paidAmount : orig - out);
    if (l.type === 'borrowed') {
      totalBorrowed += orig;
      totalRepaid += paid;
      outBorrowed += out;
    } else if (l.type === 'lent') {
      totalLent += orig;
      totalReceived += paid;
      outLent += out;
    }
  }

  document.getElementById('mt-total-borrowed').textContent = formatCurrency(roundMoney(totalBorrowed));
  document.getElementById('mt-total-repaid').textContent = formatCurrency(roundMoney(totalRepaid));
  document.getElementById('mt-out-borrowed').textContent = formatCurrency(roundMoney(outBorrowed));
  document.getElementById('mt-total-lent').textContent = formatCurrency(roundMoney(totalLent));
  document.getElementById('mt-total-received').textContent = formatCurrency(roundMoney(totalReceived));
  document.getElementById('mt-out-lent').textContent = formatCurrency(roundMoney(outLent));

  // Net Position Pill
  const netDiff = roundMoney(outBorrowed - outLent);
  const netPill = document.getElementById('mt-net-pill');
  if (netDiff > 0) {
    netPill.className = 'badge badge-borrowed font-mono';
    netPill.textContent = `Net You Owe: ${formatCurrency(netDiff)}`;
  } else if (netDiff < 0) {
    netPill.className = 'badge badge-lent font-mono';
    netPill.textContent = `Net Owes You: ${formatCurrency(Math.abs(netDiff))}`;
  } else {
    netPill.className = 'badge badge-income font-mono';
    netPill.textContent = 'Net Settled: ₹0.00';
  }

  const search = document.getElementById('loan-search').value.trim().toLowerCase();
  const statusFilter = document.getElementById('loan-status-filter').value;

  if (viewMode === 'grouped') {
    const allPersons = groupLoansByPerson(allLoans);
    const filteredPersons = allPersons.filter((p) => {
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (search) {
        const entryText = p.allEntries.map((e) => `${e.description || ''} ${e.notes || ''}`).join(' ');
        const hay = `${p.personName} ${p.phoneNumber} ${entryText}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    const netBorrowedPeople = filteredPersons.filter((p) => p.netSide === 'borrowed');
    const netLentPeople = filteredPersons.filter((p) => p.netSide === 'lent');
    const settledPeople = filteredPersons.filter((p) => p.netSide === 'settled');

    document.getElementById('borrowed-count-badge').textContent = `${netBorrowedPeople.length} person${netBorrowedPeople.length === 1 ? '' : 's'}`;
    document.getElementById('lent-count-badge').textContent = `${netLentPeople.length} person${netLentPeople.length === 1 ? '' : 's'}`;
    document.getElementById('settled-count-badge').textContent = `${settledPeople.length} person${settledPeople.length === 1 ? '' : 's'}`;

    renderPersonGrid(document.getElementById('borrowed-grid'), netBorrowedPeople, 'borrowed');
    renderPersonGrid(document.getElementById('lent-grid'), netLentPeople, 'lent');
    renderPersonGrid(document.getElementById('settled-grid'), settledPeople, 'settled');
    applySectionVisibility(settledPeople.length);
  } else {
    const filtered = allLoans.filter((l) => {
      if (statusFilter !== 'all' && l.status !== statusFilter) return false;
      if (search) {
        const hay = `${l.personName || ''} ${l.phoneNumber || ''} ${l.description || ''} ${l.notes || ''}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    const borrowed = filtered.filter((l) => l.type === 'borrowed');
    const lent = filtered.filter((l) => l.type === 'lent');

    document.getElementById('borrowed-count-badge').textContent = `${borrowed.length} record${borrowed.length === 1 ? '' : 's'}`;
    document.getElementById('lent-count-badge').textContent = `${lent.length} record${lent.length === 1 ? '' : 's'}`;

    renderIndividualLoanGrid(document.getElementById('borrowed-grid'), borrowed, 'borrowed');
    renderIndividualLoanGrid(document.getElementById('lent-grid'), lent, 'lent');
    applySectionVisibility(0);
  }

  refreshIcons();
}

function renderPersonGrid(container, people, side) {
  if (!people.length) {
    container.innerHTML = `
      <div class="card" style="grid-column:1 / -1;">
        <div class="empty-state">
          <div class="empty-state-icon"><i data-lucide="hand-coins"></i></div>
          <h3>No ${side === 'borrowed' ? 'net borrowed' : side === 'lent' ? 'net lent' : 'settled'} accounts</h3>
          <p>${side === 'borrowed' ? 'People you net owe money to will appear here automatically.' : side === 'lent' ? 'People who net owe you money will appear here automatically.' : 'Settled accounts appear here.'}</p>
        </div>
      </div>
    `;
    return;
  }

  container.innerHTML = people
    .map((p) => {
      const statusBadge =
        p.status === 'Completed'
          ? 'badge-income'
          : p.status === 'Partially Paid'
          ? 'badge-warning'
          : 'badge-neutral';

      const days = p.nearestDueDate && p.netAmount > 0 ? daysUntil(p.nearestDueDate) : null;
      let dueHtml = '';
      if (p.nearestDueDate && p.netAmount > 0) {
        if (days !== null && days < 0) {
          dueHtml = `<span class="badge badge-expense">Overdue ${Math.abs(days)}d (${formatDate(p.nearestDueDate)})</span>`;
        } else if (days !== null && days <= 5) {
          dueHtml = `<span class="badge badge-warning">${days === 0 ? 'Due Today' : `Due in ${days}d`}</span>`;
        } else {
          dueHtml = `<span class="text-muted" style="font-size:0.76rem;">Due ${formatDate(p.nearestDueDate)}</span>`;
        }
      }

      const netLabel =
        p.netSide === 'borrowed' ? 'Net You Owe' : p.netSide === 'lent' ? 'Net Owes You' : 'Settled';
      const netColor =
        p.netSide === 'borrowed' ? 'text-borrowed' : p.netSide === 'lent' ? 'text-lent' : 'text-income';

      const previewRows = p.allEntries
        .map((entry) => {
          const isB = entry.type === 'borrowed';
          return `
            <div class="person-entry-row">
              <div class="person-entry-left">
                <span class="badge ${isB ? 'badge-borrowed' : 'badge-lent'}" style="padding:1px 7px;font-size:0.68rem;">
                  ${isB ? 'Borrowed' : 'Lent'}
                </span>
                <span class="person-entry-desc">
                  ${formatDate(entry.date)}${entry.description ? ' · ' + escapeHTML(entry.description) : ''}
                </span>
              </div>
              <span class="font-mono fw-600 ${isB ? 'text-borrowed' : 'text-lent'}" style="flex-shrink:0;">
                ${escapeHTML(formatCurrency(entry.outstandingAmount))}
              </span>
            </div>
          `;
        })
        .join('');

      return `
        <article class="loan-card">
          <div class="loan-card-header">
            <div style="min-width:0;">
              <div class="loan-person">${escapeHTML(p.personName)}</div>
              <div class="text-muted" style="font-size:0.78rem;">
                ${p.allEntries.length} entry record${p.allEntries.length === 1 ? '' : 's'}${p.phoneNumber ? ' · ' + escapeHTML(p.phoneNumber) : ''}
              </div>
            </div>
            <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px;">
              <span class="badge ${statusBadge}">${escapeHTML(p.status)}</span>
              ${dueHtml}
            </div>
          </div>

          <div class="loan-amounts-row">
            <div class="loan-amount-cell">
              <span>Borrowed</span>
              <strong class="text-borrowed">${escapeHTML(formatCurrency(p.outstandingBorrowed))}</strong>
            </div>
            <div class="loan-amount-cell">
              <span>Lent</span>
              <strong class="text-lent">${escapeHTML(formatCurrency(p.outstandingLent))}</strong>
            </div>
            <div class="loan-amount-cell">
              <span>${netLabel}</span>
              <strong class="${netColor}">${escapeHTML(formatCurrency(p.netAmount))}</strong>
            </div>
          </div>

          <!-- Inherited Records Breakdown Inside Card -->
          <div class="person-entries-preview">
            <div class="person-entries-label">
              <span>History Breakdown</span>
              ${p.canMutualOffset ? `<span class="text-primary-brand">Offsettable: ${escapeHTML(formatCurrency(p.mutualOffsetAmount))}</span>` : ''}
            </div>
            ${previewRows}
          </div>

          <div class="loan-card-actions">
            <button type="button" class="btn ${p.netAmount === 0 ? 'btn-outline' : 'btn-primary'} btn-sm" data-open-person="${escapeHTML(p.personKey)}">
              <i data-lucide="history"></i>
              <span>${p.netAmount === 0 ? 'Full History' : 'Ledger & Pay'}</span>
            </button>
            <div style="display:flex;gap:5px;flex-wrap:wrap;justify-content:flex-end;">
              <button type="button" class="icon-btn" data-export-person-excel="${escapeHTML(p.personKey)}" title="Export ${escapeHTML(p.personName)}'s ledger to Excel" style="width:30px;height:30px;">
                <i data-lucide="file-spreadsheet" style="width:14px;height:14px;"></i>
              </button>
              <button type="button" class="icon-btn" data-export-person-pdf="${escapeHTML(p.personKey)}" title="Export ${escapeHTML(p.personName)}'s ledger to PDF" style="width:30px;height:30px;">
                <i data-lucide="file-text" style="width:14px;height:14px;"></i>
              </button>
              <button type="button" class="btn btn-outline btn-sm" data-person-borrow="${escapeHTML(p.personKey)}" title="Add Borrowed with ${escapeHTML(p.personName)}" style="padding:5px 8px;font-size:0.75rem;color:var(--borrowed-text);">
                + Borrow
              </button>
              <button type="button" class="btn btn-outline btn-sm" data-person-lend="${escapeHTML(p.personKey)}" title="Add Lent with ${escapeHTML(p.personName)}" style="padding:5px 8px;font-size:0.75rem;color:var(--lent-text);">
                + Lend
              </button>
            </div>
          </div>
        </article>
      `;
    })
    .join('');

  container.querySelectorAll('[data-open-person]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const person = groupLoansByPerson(allLoans).find((g) => g.personKey === btn.dataset.openPerson);
      if (person) openPersonLedgerModal(person);
    });
  });

  container.querySelectorAll('[data-person-borrow]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const person = groupLoansByPerson(allLoans).find((g) => g.personKey === btn.dataset.personBorrow);
      if (person) openLoanModal('borrowed', null, person);
    });
  });

  container.querySelectorAll('[data-person-lend]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const person = groupLoansByPerson(allLoans).find((g) => g.personKey === btn.dataset.personLend);
      if (person) openLoanModal('lent', null, person);
    });
  });

  const handlePersonExport = async (personKey, format) => {
    const person = groupLoansByPerson(allLoans).find((g) => g.personKey === personKey);
    if (!person) return;
    try {
      const timeline = await fetchPersonFullTimeline(currentUser.uid, person.allEntries);
      const userName = currentProfile?.fullName || currentUser.displayName || currentUser.email;
      if (format === 'excel') {
        exportPersonLedgerExcel(person, timeline, userName);
        showToast(`${person.personName}'s Excel ledger downloaded!`, 'success');
      } else {
        exportPersonLedgerPDF(person, timeline, userName);
        showToast(`${person.personName}'s PDF ledger downloaded!`, 'success');
      }
    } catch (err) {
      showToast(err.message || 'Export failed.', 'error');
    }
  };

  container.querySelectorAll('[data-export-person-excel]').forEach((btn) => {
    btn.addEventListener('click', () => handlePersonExport(btn.dataset.exportPersonExcel, 'excel'));
  });
  container.querySelectorAll('[data-export-person-pdf]').forEach((btn) => {
    btn.addEventListener('click', () => handlePersonExport(btn.dataset.exportPersonPdf, 'pdf'));
  });
}

function renderIndividualLoanGrid(container, list, type) {
  if (!list.length) {
    container.innerHTML = `
      <div class="card" style="grid-column:1 / -1;">
        <div class="empty-state">
          <div class="empty-state-icon"><i data-lucide="hand-coins"></i></div>
          <h3>No ${type === 'borrowed' ? 'borrowed' : 'lent'} records found</h3>
          <p>${type === 'borrowed' ? 'Record money you borrowed from someone to track repayments.' : 'Record money you lent to someone to track payments received.'}</p>
        </div>
      </div>
    `;
    return;
  }

  container.innerHTML = list
    .map((loan) => {
      const orig = Number(loan.originalAmount) || 0;
      const out = Number(loan.outstandingAmount) || 0;
      const paid = Number(loan.paidAmount !== undefined ? loan.paidAmount : orig - out);
      const pct = orig > 0 ? Math.min(100, Math.round((paid / orig) * 100)) : 0;

      const statusBadge =
        loan.status === 'Completed'
          ? 'badge-income'
          : loan.status === 'Partially Paid'
          ? 'badge-warning'
          : 'badge-neutral';

      const days = loan.dueDate && loan.status !== 'Completed' ? daysUntil(loan.dueDate) : null;
      let dueHtml = '';
      if (loan.dueDate) {
        if (days !== null && days < 0) {
          dueHtml = `<span class="badge badge-expense">Overdue ${Math.abs(days)}d (${formatDate(loan.dueDate)})</span>`;
        } else if (days !== null && days <= 5) {
          dueHtml = `<span class="badge badge-warning">${days === 0 ? 'Due Today' : `Due in ${days}d`}</span>`;
        } else {
          dueHtml = `<span class="text-muted" style="font-size:0.78rem;">Due ${formatDate(loan.dueDate)}</span>`;
        }
      }

      return `
        <article class="loan-card">
          <div class="loan-card-header">
            <div style="min-width:0;">
              <div class="loan-person">${escapeHTML(loan.personName)}</div>
              <div class="text-muted" style="font-size:0.78rem;">
                ${formatDate(loan.date)}${loan.phoneNumber ? ' · ' + escapeHTML(loan.phoneNumber) : ''}
              </div>
            </div>
            <span class="badge ${statusBadge}">${escapeHTML(loan.status)}</span>
          </div>

          ${loan.description ? `<div style="font-size:0.86rem;color:var(--text-secondary);">${escapeHTML(loan.description)}</div>` : ''}

          <div class="loan-amounts-row">
            <div class="loan-amount-cell">
              <span>Original</span>
              <strong>${escapeHTML(formatCurrency(orig))}</strong>
            </div>
            <div class="loan-amount-cell">
              <span>${type === 'borrowed' ? 'Repaid' : 'Received'}</span>
              <strong class="text-income">${escapeHTML(formatCurrency(paid))}</strong>
            </div>
            <div class="loan-amount-cell">
              <span>Outstanding</span>
              <strong class="${type === 'borrowed' ? 'text-borrowed' : 'text-lent'}">${escapeHTML(formatCurrency(out))}</strong>
            </div>
          </div>

          <div>
            <div style="display:flex;justify-content:space-between;font-size:0.74rem;color:var(--text-muted);margin-bottom:4px;">
              <span>Progress (${pct}%)</span>
              <span>${dueHtml}</span>
            </div>
            <div class="progress-track">
              <div class="progress-fill" style="width:${pct}%;background:${loan.status === 'Completed' ? 'var(--income)' : type === 'borrowed' ? 'var(--borrowed)' : 'var(--lent)'};"></div>
            </div>
          </div>

          <div class="loan-card-actions">
            <button type="button" class="btn ${loan.status === 'Completed' ? 'btn-outline' : 'btn-primary'} btn-sm" data-repay-loan="${escapeHTML(loan.id)}">
              <i data-lucide="${loan.status === 'Completed' ? 'history' : 'banknote'}"></i>
              <span>${loan.status === 'Completed' ? 'View History' : 'Record Payment'}</span>
            </button>
            <div style="display:flex;gap:6px;">
              <button type="button" class="icon-btn" data-export-loan-excel="${escapeHTML(loan.id)}" title="Export entry to Excel" style="width:32px;height:32px;">
                <i data-lucide="file-spreadsheet" style="width:15px;height:15px;"></i>
              </button>
              <button type="button" class="icon-btn" data-export-loan-pdf="${escapeHTML(loan.id)}" title="Export entry to PDF" style="width:32px;height:32px;">
                <i data-lucide="file-text" style="width:15px;height:15px;"></i>
              </button>
              <button type="button" class="icon-btn" data-edit-loan="${escapeHTML(loan.id)}" title="Edit record" style="width:32px;height:32px;">
                <i data-lucide="pencil" style="width:15px;height:15px;"></i>
              </button>
              <button type="button" class="icon-btn" data-delete-loan="${escapeHTML(loan.id)}" title="Delete record" style="width:32px;height:32px;color:var(--expense);">
                <i data-lucide="trash-2" style="width:15px;height:15px;"></i>
              </button>
            </div>
          </div>
        </article>
      `;
    })
    .join('');

  container.querySelectorAll('[data-repay-loan]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const loan = allLoans.find((l) => l.id === btn.dataset.repayLoan);
      if (loan) openRepaymentModal(loan);
    });
  });

  container.querySelectorAll('[data-edit-loan]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const loan = allLoans.find((l) => l.id === btn.dataset.editLoan);
      if (loan) openLoanModal(loan.type, loan);
    });
  });

  container.querySelectorAll('[data-delete-loan]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const loan = allLoans.find((l) => l.id === btn.dataset.deleteLoan);
      if (!loan) return;
      const ok = await confirmDialog({
        title: 'Delete Loan Record',
        message: `Delete this ${loan.type} record with ${loan.personName} (${formatCurrency(loan.originalAmount)}) and all its repayment history?`,
        confirmText: 'Delete Permanently'
      });
      if (!ok) return;
      try {
        await deleteLoanWithRepayments(currentUser.uid, loan.id);
        showToast('Loan record deleted.', 'success');
      } catch (err) {
        showToast(err.message || 'Failed to delete loan.', 'error');
      }
    });
  });

  const handleSingleExport = async (loanId, format) => {
    const loan = allLoans.find((l) => l.id === loanId);
    if (!loan) return;
    try {
      const repayments = await fetchRepayments(currentUser.uid, loan.id);
      if (format === 'excel') {
        exportSingleLoanExcel(loan, repayments);
        showToast('Entry Excel downloaded!', 'success');
      } else {
        exportSingleLoanPDF(loan, repayments);
        showToast('Entry PDF downloaded!', 'success');
      }
    } catch (err) {
      showToast(err.message || 'Export failed.', 'error');
    }
  };

  container.querySelectorAll('[data-export-loan-excel]').forEach((btn) => {
    btn.addEventListener('click', () => handleSingleExport(btn.dataset.exportLoanExcel, 'excel'));
  });
  container.querySelectorAll('[data-export-loan-pdf]').forEach((btn) => {
    btn.addEventListener('click', () => handleSingleExport(btn.dataset.exportLoanPdf, 'pdf'));
  });
}

function updateExistingPersonHint(nameValue) {
  const hint = document.getElementById('loan-existing-hint');
  const id = document.getElementById('loan-id').value;
  if (id || !nameValue.trim()) {
    hint.classList.add('hidden');
    return;
  }

  const key = nameValue.trim().toLowerCase();
  const match = groupLoansByPerson(allLoans).find((g) => g.personKey === key);
  if (!match) {
    hint.classList.add('hidden');
    return;
  }

  const netDesc =
    match.netSide === 'borrowed'
      ? `Net You Owe ${formatCurrency(match.netAmount)}`
      : match.netSide === 'lent'
      ? `Net Owes You ${formatCurrency(match.netAmount)}`
      : 'Settled (₹0.00)';

  hint.textContent = `Smart Merge: "${match.personName}" already has Borrowed ${formatCurrency(match.outstandingBorrowed)} & Lent ${formatCurrency(match.outstandingLent)} (${netDesc}). This entry will combine automatically into ${match.personName}'s ledger.`;
  hint.classList.remove('hidden');
}

function setupLoanModal() {
  const modal = document.getElementById('loan-modal');
  const form = document.getElementById('loan-form');
  const personInput = document.getElementById('loan-person');

  document.getElementById('add-borrowed-btn').addEventListener('click', () => openLoanModal('borrowed'));
  document.getElementById('add-lent-btn').addEventListener('click', () => openLoanModal('lent'));
  document.getElementById('close-loan-modal').addEventListener('click', () => closeModal(modal));
  document.getElementById('cancel-loan-modal').addEventListener('click', () => closeModal(modal));
  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeModal(modal);
  });

  document.querySelectorAll('[data-loan-type]').forEach((btn) => {
    btn.addEventListener('click', () => {
      modalLoanType = btn.dataset.loanType;
      document.querySelectorAll('[data-loan-type]').forEach((b) =>
        b.classList.toggle('active', b.dataset.loanType === modalLoanType)
      );
    });
  });

  personInput.addEventListener('input', () => updateExistingPersonHint(personInput.value));

  attachAutocomplete({
    input: personInput,
    getItems: () => buildPersonMemory(allLoans),
    renderMeta: (item) => item.phoneNumber || 'Existing ledger',
    onSelect: (item) => {
      if (item.phoneNumber) document.getElementById('loan-phone').value = item.phoneNumber;
      updateExistingPersonHint(item.label);
    }
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('loan-id').value;
    const data = {
      type: modalLoanType,
      personName: personInput.value,
      phoneNumber: document.getElementById('loan-phone').value,
      originalAmount: document.getElementById('loan-amount').value,
      date: document.getElementById('loan-date').value,
      dueDate: document.getElementById('loan-duedate').value,
      description: document.getElementById('loan-desc').value,
      notes: document.getElementById('loan-notes').value
    };

    const check = validateLoanInput(data);
    if (!check.valid) {
      showToast(Object.values(check.errors)[0], 'error');
      return;
    }

    const submitBtn = document.getElementById('loan-submit-btn');
    setButtonLoading(submitBtn, true);
    try {
      if (id) {
        await updateLoan(currentUser.uid, id, data);
        showToast('Loan record updated.', 'success');
      } else {
        await addLoan(currentUser.uid, data);
        showToast('Added to person ledger!', 'success');
      }
      closeModal(modal);
    } catch (err) {
      showToast(err.message || 'Failed to save loan record.', 'error');
    } finally {
      setButtonLoading(submitBtn, false);
    }
  });
}

function openLoanModal(type, existing = null, prefillPerson = null) {
  const modal = document.getElementById('loan-modal');
  document.getElementById('loan-form').reset();
  modalLoanType = existing ? existing.type : type;
  document.getElementById('loan-id').value = existing?.id || '';
  document.getElementById('loan-modal-title').textContent = existing ? 'Edit Loan Record' : 'Add Loan Record';

  document.querySelectorAll('[data-loan-type]').forEach((b) =>
    b.classList.toggle('active', b.dataset.loanType === modalLoanType)
  );

  if (existing) {
    document.getElementById('loan-person').value = existing.personName || '';
    document.getElementById('loan-phone').value = existing.phoneNumber || '';
    document.getElementById('loan-amount').value = existing.originalAmount;
    document.getElementById('loan-date').value = existing.date;
    document.getElementById('loan-duedate').value = existing.dueDate || '';
    document.getElementById('loan-desc').value = existing.description || '';
    document.getElementById('loan-notes').value = existing.notes || '';
  } else {
    document.getElementById('loan-date').value = todayISO();
    if (prefillPerson) {
      document.getElementById('loan-person').value = prefillPerson.personName || '';
      document.getElementById('loan-phone').value = prefillPerson.phoneNumber || '';
    }
  }

  updateExistingPersonHint(document.getElementById('loan-person').value);
  openModal(modal);
  if (prefillPerson) document.getElementById('loan-amount').focus();
  else document.getElementById('loan-person').focus();
}

init();
