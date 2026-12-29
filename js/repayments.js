/**
 * Unified Repayment & Person Ledger Modal Controller
 * Supports both:
 * 1. Individual loan repayment history modal
 * 2. Smart Person Ledger modal (consolidated Borrowed vs Lent, Net Balance,
 *    FIFO smart payment allocation, 1-click Mutual Offset, and full chronological timeline)
 */

import {
  subscribeRepayments,
  recordLoanRepayment,
  deleteRepayment,
  recordPersonSmartPayment,
  offsetPersonMutualBalance,
  fetchPersonFullTimeline,
  fetchRepayments,
  deleteLoanWithRepayments,
  groupLoansByPerson,
  PAYMENT_METHODS
} from './db.js';
import {
  exportPersonLedgerExcel,
  exportPersonLedgerPDF,
  exportSingleLoanExcel,
  exportSingleLoanPDF
} from './export.js';
import { balanceLabel } from './ledger.js';
import { validateAmount, validateDate } from './validation.js';
import {
  formatCurrency,
  formatDate,
  todayISO,
  escapeHTML,
  showToast,
  confirmDialog,
  openModal,
  closeModal,
  refreshIcons,
  setButtonLoading,
  roundMoney
} from './utils.js';

let activeUid = null;
let mode = 'individual'; // 'individual' | 'person'
let activeLoan = null;
let activePerson = null;
let modalCallbacks = {};
let unsubscribeRepay = null;

export function initRepaymentModal(uid, callbacks = {}) {
  activeUid = uid;
  modalCallbacks = callbacks;

  const modal = document.getElementById('repayment-modal');
  const form = document.getElementById('repay-form');
  const methodSel = document.getElementById('repay-method');
  const sideSelect = document.getElementById('repay-side-select');

  methodSel.innerHTML = PAYMENT_METHODS.map(
    (m) => `<option value="${escapeHTML(m)}">${escapeHTML(m)}</option>`
  ).join('');

  const close = () => {
    if (unsubscribeRepay) {
      unsubscribeRepay();
      unsubscribeRepay = null;
    }
    activeLoan = null;
    activePerson = null;
    closeModal(modal);
  };

  document.getElementById('close-repay-modal').addEventListener('click', close);
  modal.addEventListener('click', (e) => {
    if (e.target === modal) close();
  });

  const handleModalExport = async (format) => {
    try {
      if (mode === 'person' && activePerson) {
        const person = activePerson;
        const timeline = await fetchPersonFullTimeline(activeUid, person.allEntries);
        if (format === 'excel') {
          exportPersonLedgerExcel(person, timeline);
          showToast(`${person.personName}'s Excel ledger downloaded!`, 'success');
        } else {
          exportPersonLedgerPDF(person, timeline);
          showToast(`${person.personName}'s PDF ledger downloaded!`, 'success');
        }
      } else if (activeLoan) {
        const loan = activeLoan;
        const repayments = await fetchRepayments(activeUid, loan.id);
        if (format === 'excel') {
          exportSingleLoanExcel(loan, repayments);
          showToast('Entry Excel downloaded!', 'success');
        } else {
          exportSingleLoanPDF(loan, repayments);
          showToast('Entry PDF downloaded!', 'success');
        }
      }
    } catch (err) {
      showToast(err.message || 'Export failed.', 'error');
    }
  };

  document.getElementById('repay-export-excel').addEventListener('click', () => handleModalExport('excel'));
  document.getElementById('repay-export-pdf').addEventListener('click', () => handleModalExport('pdf'));

  sideSelect.addEventListener('change', () => {
    updateFormHeadingAndMax();
  });

  document.getElementById('repay-half-btn').addEventListener('click', () => {
    const base = mode === 'person' ? getSelectedSideOpenBalance() : activeLoan?.outstandingAmount || 0;
    document.getElementById('repay-amount').value = roundMoney(base / 2);
  });

  document.getElementById('repay-net-btn').addEventListener('click', () => {
    if (!activePerson) return;
    sideSelect.value = activePerson.netSide;
    updateFormHeadingAndMax();
    document.getElementById('repay-amount').value = roundMoney(activePerson.netAmount);
  });

  document.getElementById('repay-full-btn').addEventListener('click', () => {
    const base = mode === 'person' ? getSelectedSideOpenBalance() : activeLoan?.outstandingAmount || 0;
    document.getElementById('repay-amount').value = roundMoney(base);
  });

  document.getElementById('mutual-offset-btn').addEventListener('click', async () => {
    if (!activePerson || !activePerson.canMutualOffset) return;
    const offsetAmt = activePerson.mutualOffsetAmount;
    const ok = await confirmDialog({
      title: 'Confirm Mutual Offset',
      message: `Offset ${formatCurrency(offsetAmt)} between Borrowed and Lent entries for ${activePerson.personName}? This records matching settlement entries on both sides.`,
      confirmText: `Offset ${formatCurrency(offsetAmt)}`,
      danger: false
    });
    if (!ok) return;

    const btn = document.getElementById('mutual-offset-btn');
    setButtonLoading(btn, true, 'Offsetting...');
    try {
      const borrowedIds = activePerson.borrowedLoans.filter((l) => l.outstandingAmount > 0).map((l) => l.id);
      const lentIds = activePerson.lentLoans.filter((l) => l.outstandingAmount > 0).map((l) => l.id);
      await offsetPersonMutualBalance(activeUid, borrowedIds, lentIds, { date: todayISO() });
      showToast(`Mutual offset of ${formatCurrency(offsetAmt)} recorded!`, 'success');
    } catch (err) {
      showToast(err.message || 'Failed to apply mutual offset.', 'error');
    } finally {
      setButtonLoading(btn, false);
    }
  });

  document.getElementById('ledger-add-borrowed').addEventListener('click', () => {
    if (!activePerson) return;
    const p = activePerson;
    close();
    modalCallbacks.onQuickAddForPerson?.('borrowed', p);
  });

  document.getElementById('ledger-add-lent').addEventListener('click', () => {
    if (!activePerson) return;
    const p = activePerson;
    close();
    modalCallbacks.onQuickAddForPerson?.('lent', p);
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const amount = document.getElementById('repay-amount').value;
    const date = document.getElementById('repay-date').value;
    const notes = document.getElementById('repay-notes').value;
    const paymentMethod = methodSel.value;

    const amtErr = validateAmount(amount, 'Payment amount');
    if (amtErr) {
      showToast(amtErr, 'error');
      return;
    }
    const dateErr = validateDate(date, 'Date', true);
    if (dateErr) {
      showToast(dateErr, 'error');
      return;
    }

    const submitBtn = document.getElementById('repay-submit-btn');
    setButtonLoading(submitBtn, true, 'Recording...');

    try {
      if (mode === 'person' && activePerson) {
        const side = getActivePaymentSide();
        const targetLoans = (side === 'borrowed' ? activePerson.borrowedLoans : activePerson.lentLoans)
          .filter((l) => l.outstandingAmount > 0)
          .map((l) => l.id);

        await recordPersonSmartPayment(activeUid, targetLoans, {
          amount,
          date,
          notes,
          paymentMethod
        });

        form.reset();
        if (activePerson?.canMutualOffset) {
          sideSelect.value = activePerson.netSide === 'lent' ? 'lent' : 'borrowed';
          updateFormHeadingAndMax();
        }
        document.getElementById('repay-date').value = todayISO();
        showToast('Payment recorded across open records!', 'success');
      } else if (activeLoan) {
        const res = await recordLoanRepayment(activeUid, activeLoan.id, {
          amount,
          date,
          notes,
          paymentMethod
        });

        activeLoan = {
          ...activeLoan,
          paidAmount: res.newPaid,
          outstandingAmount: res.newOutstanding,
          status: res.newStatus
        };
        syncIndividualSummary();
        form.reset();
        document.getElementById('repay-date').value = todayISO();

        showToast(
          res.newStatus === 'Completed'
            ? 'Loan fully settled and marked Completed!'
            : `Payment recorded. Remaining: ${formatCurrency(res.newOutstanding)}`,
          'success'
        );
      }
    } catch (err) {
      showToast(err.message || 'Failed to record payment.', 'error');
    } finally {
      setButtonLoading(submitBtn, false);
    }
  });
}

function getActivePaymentSide() {
  if (!activePerson) return 'borrowed';
  if (activePerson.outstandingBorrowed > 0 && activePerson.outstandingLent > 0) {
    return document.getElementById('repay-side-select').value;
  }
  return activePerson.outstandingBorrowed > 0 ? 'borrowed' : 'lent';
}

function getSelectedSideOpenBalance() {
  if (!activePerson) return 0;
  const side = getActivePaymentSide();
  return side === 'borrowed' ? activePerson.outstandingBorrowed : activePerson.outstandingLent;
}

function updateFormHeadingAndMax() {
  if (mode !== 'person' || !activePerson) return;
  const side = getActivePaymentSide();
  document.getElementById('repay-form-heading').textContent =
    side === 'borrowed'
      ? `Record Repayment to ${activePerson.personName}`
      : `Record Payment Received from ${activePerson.personName}`;
}

/**
 * Opens the modal in Smart Person Ledger mode.
 */
export function openPersonLedgerModal(personGroup) {
  if (!personGroup) return;
  if (unsubscribeRepay) {
    unsubscribeRepay();
    unsubscribeRepay = null;
  }

  mode = 'person';
  activeLoan = null;
  activePerson = personGroup;

  const modal = document.getElementById('repayment-modal');
  document.getElementById('repay-form').reset();
  document.getElementById('repay-date').value = todayISO();

  renderPersonModalState();
  openModal(modal);
}

/**
 * Called by loans.js whenever Firestore loans snapshot updates, keeping an open Person modal fresh.
 */
export function refreshOpenLedgerModal(allLoans) {
  const modal = document.getElementById('repayment-modal');
  if (!modal || !modal.classList.contains('open')) return;

  if (mode === 'person' && activePerson) {
    const groups = groupLoansByPerson(allLoans);
    const updated = groups.find((g) => g.personKey === activePerson.personKey);
    if (!updated) {
      closeModal(modal);
      return;
    }
    activePerson = updated;
    renderPersonModalState();
  } else if (mode === 'individual' && activeLoan) {
    const updated = allLoans.find((l) => l.id === activeLoan.id);
    if (!updated) {
      closeModal(modal);
      return;
    }
    activeLoan = { ...updated };
    syncIndividualSummary();
  }
}

async function renderPersonModalState() {
  if (!activePerson) return;
  const p = activePerson;

  document.getElementById('repay-person-title').textContent = `${p.personName} — Smart Ledger`;
  document.getElementById('repay-person-subtitle').textContent =
    `${p.allEntries.length} entry record${p.allEntries.length === 1 ? '' : 's'}` +
    (p.phoneNumber ? ` · ${p.phoneNumber}` : '');

  document.getElementById('repay-lbl-1').textContent = 'Total Borrowed (Open)';
  document.getElementById('repay-orig-amt').textContent =
    `${formatCurrency(p.outstandingBorrowed)}` +
    (p.totalBorrowedRepaid > 0 ? ` (of ${formatCurrency(p.totalBorrowedOriginal)})` : '');
  document.getElementById('repay-orig-amt').className = 'text-borrowed';

  document.getElementById('repay-lbl-2').textContent = 'Total Lent (Open)';
  document.getElementById('repay-paid-amt').textContent =
    `${formatCurrency(p.outstandingLent)}` +
    (p.totalLentReceived > 0 ? ` (of ${formatCurrency(p.totalLentOriginal)})` : '');
  document.getElementById('repay-paid-amt').className = 'text-lent';

  document.getElementById('repay-lbl-3').textContent =
    p.netSide === 'borrowed' ? 'Net You Owe' : p.netSide === 'lent' ? 'Net Owes You' : 'Net Balance';
  const netEl = document.getElementById('repay-out-amt');
  netEl.textContent = formatCurrency(p.netAmount);
  netEl.className = p.netSide === 'borrowed' ? 'text-borrowed' : p.netSide === 'lent' ? 'text-lent' : 'text-income';

  const totalActivity = roundMoney(p.totalBorrowedOriginal + p.totalLentOriginal);
  const settledTotal = roundMoney(p.totalBorrowedRepaid + p.totalLentReceived);
  const pct = totalActivity > 0 ? Math.min(100, Math.round((settledTotal / totalActivity) * 100)) : 0;
  document.getElementById('repay-progress-fill').style.width = `${p.netBalance === 0 ? 100 : pct}%`;

  // Mutual Offset Banner
  const offsetBanner = document.getElementById('mutual-offset-banner');
  if (p.canMutualOffset) {
    offsetBanner.classList.remove('hidden');
    document.getElementById('mutual-offset-text').innerHTML =
      `<strong>Smart Offset:</strong> You borrowed ${escapeHTML(formatCurrency(p.outstandingBorrowed))} and lent ${escapeHTML(formatCurrency(p.outstandingLent))}. Click to offset <strong>${escapeHTML(formatCurrency(p.mutualOffsetAmount))}</strong> automatically.`;
  } else {
    offsetBanner.classList.add('hidden');
  }

  // Payment form visibility & controls
  const hasOpen = p.outstandingBorrowed > 0 || p.outstandingLent > 0;
  document.getElementById('repay-form').classList.toggle('hidden', !hasOpen);

  const sideGroup = document.getElementById('repay-side-group');
  const sideSel = document.getElementById('repay-side-select');
  if (p.outstandingBorrowed > 0 && p.outstandingLent > 0) {
    sideGroup.classList.remove('hidden');
    sideSel.value = p.netSide === 'lent' ? 'lent' : 'borrowed';
  } else {
    sideGroup.classList.add('hidden');
  }

  const netChip = document.getElementById('repay-net-btn');
  if (p.netAmount > 0 && p.canMutualOffset) {
    netChip.classList.remove('hidden');
    netChip.textContent = `Net (${formatCurrency(p.netAmount)})`;
  } else {
    netChip.classList.add('hidden');
  }

  updateFormHeadingAndMax();

  document.getElementById('repay-history-title').textContent = 'Complete Chronological History';
  document.getElementById('ledger-quick-add-wrap').classList.remove('hidden');

  // Load full timeline
  const listEl = document.getElementById('repayment-history-list');
  listEl.innerHTML = '<div class="empty-state" style="padding:20px;"><div class="spinner"></div></div>';

  try {
    const timeline = await fetchPersonFullTimeline(activeUid, p.allEntries);
    if (activePerson !== p) return;
    renderPersonTimeline(timeline);
  } catch (err) {
    if (activePerson !== p) return;
    listEl.innerHTML = `<div class="alert alert-error">${escapeHTML(err.message || 'Could not load history.')}</div>`;
  }

  refreshIcons();
}

function renderPersonTimeline(timeline) {
  const listEl = document.getElementById('repayment-history-list');
  if (!timeline.length) {
    listEl.innerHTML = '<div class="empty-state" style="padding:20px;"><p>No records found.</p></div>';
    return;
  }

  listEl.innerHTML = `<div class="timeline-list">${timeline
    .map((ev) => {
      const balanceClass = ev.personBalance > 0 ? 'text-borrowed' : ev.personBalance < 0 ? 'text-lent' : 'text-muted';
      const balance = `<div class="${balanceClass}" style="font-size:0.76rem;">
        ${balanceLabel(ev.personBalance)} · ${escapeHTML(formatCurrency(Math.abs(ev.personBalance)))}
      </div>`;
      if (ev.kind === 'borrowed' || ev.kind === 'lent') {
        const isBorrowed = ev.kind === 'borrowed';
        const statusBadge =
          ev.status === 'Completed'
            ? 'badge-income'
            : ev.status === 'Partially Paid'
            ? 'badge-warning'
            : 'badge-neutral';
        return `
          <div class="timeline-item">
            <div class="timeline-item-left">
              <div class="timeline-dot" style="background:${isBorrowed ? 'var(--borrowed-bg)' : 'var(--lent-bg)'};color:${isBorrowed ? 'var(--borrowed-text)' : 'var(--lent-text)'};">
                <i data-lucide="${isBorrowed ? 'arrow-down-left' : 'arrow-up-right'}"></i>
              </div>
              <div style="min-width:0;">
                <div class="fw-600" style="font-size:0.88rem;">
                  ${isBorrowed ? 'Borrowed' : 'Lent'} · ${escapeHTML(ev.description)}
                  <span class="badge ${statusBadge}" style="margin-left:4px;">${escapeHTML(ev.status)}</span>
                </div>
                <div class="text-muted" style="font-size:0.76rem;">
                  ${formatDate(ev.date)}
                  ${ev.dueDate ? ` · Due ${formatDate(ev.dueDate)}` : ''}
                  ${ev.notes ? ` · ${escapeHTML(ev.notes)}` : ''}
                </div>
              </div>
            </div>
            <div class="timeline-item-right">
              <div class="font-mono fw-700 ${isBorrowed ? 'text-borrowed' : 'text-lent'}" style="font-size:0.9rem;">
                ${isBorrowed ? '+' : '−'}${escapeHTML(formatCurrency(ev.amount))}
              </div>
              ${balance}
              <div style="display:flex;gap:4px;">
                <button type="button" class="icon-btn" data-tl-edit="${escapeHTML(ev.loan.id)}" title="Edit entry" style="width:26px;height:26px;">
                  <i data-lucide="pencil" style="width:13px;height:13px;"></i>
                </button>
                <button type="button" class="icon-btn" data-tl-del-loan="${escapeHTML(ev.loan.id)}" title="Delete entry" style="width:26px;height:26px;color:var(--expense);">
                  <i data-lucide="trash-2" style="width:13px;height:13px;"></i>
                </button>
              </div>
            </div>
          </div>
        `;
      }

      // Repayment / Received / Offset event
      const label =
        ev.kind === 'offset'
          ? 'Mutual Offset'
          : ev.kind === 'repaid'
          ? 'You Repaid'
          : 'Received Back';
      return `
        <div class="timeline-item" style="background:var(--bg-body);">
          <div class="timeline-item-left">
            <div class="timeline-dot" style="background:var(--income-bg);color:var(--income-text);">
              <i data-lucide="${ev.kind === 'offset' ? 'arrow-left-right' : 'check'}"></i>
            </div>
            <div style="min-width:0;">
              <div class="fw-600" style="font-size:0.86rem;">
                ${escapeHTML(label)} <span class="badge badge-neutral">${escapeHTML(ev.paymentMethod)}</span>
              </div>
              <div class="text-muted" style="font-size:0.76rem;">
                ${formatDate(ev.date)}${ev.notes ? ` · ${escapeHTML(ev.notes)}` : ''}
              </div>
            </div>
          </div>
          <div class="timeline-item-right">
            <div class="font-mono fw-600 text-income" style="font-size:0.88rem;">
              ${escapeHTML(formatCurrency(ev.amount))}
            </div>
            ${balance}
            <button type="button" class="icon-btn" data-tl-del-repay="${escapeHTML(ev.repaymentId)}" data-tl-loan-id="${escapeHTML(ev.loanId)}" title="Undo payment" style="width:26px;height:26px;color:var(--expense);">
              <i data-lucide="trash-2" style="width:13px;height:13px;"></i>
            </button>
          </div>
        </div>
      `;
    })
    .join('')}</div>`;

  // Bind Edit/Delete on loan entries inside timeline
  listEl.querySelectorAll('[data-tl-edit]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const loan = activePerson?.allEntries.find((l) => l.id === btn.dataset.tlEdit);
      if (!loan) return;
      closeModal(document.getElementById('repayment-modal'));
      modalCallbacks.onEditLoan?.(loan);
    });
  });

  listEl.querySelectorAll('[data-tl-del-loan]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const loan = activePerson?.allEntries.find((l) => l.id === btn.dataset.tlDelLoan);
      if (!loan) return;
      const ok = await confirmDialog({
        title: 'Delete Entry',
        message: `Delete this ${loan.type} entry (${formatCurrency(loan.originalAmount)}) from ${loan.personName}'s ledger?`,
        confirmText: 'Delete Entry'
      });
      if (!ok) return;
      try {
        await deleteLoanWithRepayments(activeUid, loan.id);
        showToast('Entry deleted from ledger.', 'success');
      } catch (err) {
        showToast(err.message || 'Failed to delete entry.', 'error');
      }
    });
  });

  listEl.querySelectorAll('[data-tl-del-repay]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: 'Undo Payment Entry',
        message: 'Remove this payment entry and restore the outstanding balance?',
        confirmText: 'Undo Payment'
      });
      if (!ok) return;
      try {
        await deleteRepayment(activeUid, btn.dataset.tlLoanId, btn.dataset.tlDelRepay);
        showToast('Payment removed and balance restored.', 'success');
      } catch (err) {
        showToast(err.message || 'Failed to remove payment.', 'error');
      }
    });
  });

  refreshIcons();
}

/**
 * Opens the modal in Individual Loan Entry mode.
 */
export function openRepaymentModal(loan) {
  if (!loan) return;
  mode = 'individual';
  activePerson = null;
  activeLoan = { ...loan };

  const modal = document.getElementById('repayment-modal');
  document.getElementById('repay-form').reset();
  document.getElementById('repay-date').value = todayISO();

  document.getElementById('mutual-offset-banner').classList.add('hidden');
  document.getElementById('repay-side-group').classList.add('hidden');
  document.getElementById('repay-net-btn').classList.add('hidden');
  document.getElementById('ledger-quick-add-wrap').classList.add('hidden');

  document.getElementById('repay-lbl-1').textContent = 'Original Amount';
  document.getElementById('repay-lbl-2').textContent = 'Amount Paid';
  document.getElementById('repay-lbl-3').textContent = 'Outstanding';
  document.getElementById('repay-orig-amt').className = '';
  document.getElementById('repay-paid-amt').className = 'text-income';
  document.getElementById('repay-out-amt').className = loan.type === 'borrowed' ? 'text-borrowed' : 'text-lent';

  document.getElementById('repay-person-title').textContent = loan.personName;
  document.getElementById('repay-person-subtitle').textContent =
    `${loan.type === 'borrowed' ? 'Money Borrowed from' : 'Money Lent to'} ${loan.personName}` +
    (loan.phoneNumber ? ` · ${loan.phoneNumber}` : '') +
    (loan.description ? ` · ${loan.description}` : '');

  document.getElementById('repay-form-heading').textContent =
    loan.type === 'borrowed' ? 'Record Repayment Made' : 'Record Payment Received Back';
  document.getElementById('repay-history-title').textContent = 'Payment History';

  syncIndividualSummary();

  if (unsubscribeRepay) unsubscribeRepay();
  unsubscribeRepay = subscribeRepayments(activeUid, loan.id, (repayments) => {
    renderIndividualRepaymentHistory(repayments);
  });

  openModal(modal);
}

function syncIndividualSummary() {
  if (!activeLoan) return;
  const orig = Number(activeLoan.originalAmount) || 0;
  const out = Number(activeLoan.outstandingAmount) || 0;
  const paid = Number(activeLoan.paidAmount !== undefined ? activeLoan.paidAmount : orig - out);
  const pct = orig > 0 ? Math.min(100, Math.round((paid / orig) * 100)) : 0;

  document.getElementById('repay-orig-amt').textContent = formatCurrency(orig);
  document.getElementById('repay-paid-amt').textContent = formatCurrency(paid);
  document.getElementById('repay-out-amt').textContent = formatCurrency(out);
  document.getElementById('repay-progress-fill').style.width = `${pct}%`;

  document.getElementById('repay-form').classList.toggle('hidden', out <= 0);
}

function renderIndividualRepaymentHistory(repayments) {
  const listEl = document.getElementById('repayment-history-list');
  if (!repayments.length) {
    listEl.innerHTML = `<div class="empty-state" style="padding:20px 10px;"><p>No payments recorded yet for this entry.</p></div>`;
    return;
  }

  listEl.innerHTML = `
    <div class="table-responsive">
      <table class="data-table">
        <thead>
          <tr>
            <th>Date</th>
            <th>Method</th>
            <th>Notes</th>
            <th class="text-right">Amount</th>
            <th class="text-right">Action</th>
          </tr>
        </thead>
        <tbody>
          ${repayments
            .map(
              (r) => `
            <tr>
              <td>${formatDate(r.date)}</td>
              <td><span class="badge badge-neutral">${escapeHTML(r.paymentMethod || 'Cash')}</span></td>
              <td class="text-muted">${escapeHTML(r.notes || '—')}</td>
              <td class="text-right font-mono fw-600 text-income">${escapeHTML(formatCurrency(r.amount))}</td>
              <td class="text-right">
                <button type="button" class="icon-btn" data-del-repay="${escapeHTML(r.id)}" title="Undo payment" style="width:30px;height:30px;color:var(--expense);">
                  <i data-lucide="trash-2" style="width:14px;height:14px;"></i>
                </button>
              </td>
            </tr>
          `
            )
            .join('')}
        </tbody>
      </table>
    </div>
  `;

  listEl.querySelectorAll('[data-del-repay]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!activeLoan) return;
      const ok = await confirmDialog({
        title: 'Delete Payment Entry',
        message: 'Deleting this payment will add the amount back to the outstanding loan balance. Continue?',
        confirmText: 'Delete Payment'
      });
      if (!ok) return;

      try {
        const res = await deleteRepayment(activeUid, activeLoan.id, btn.dataset.delRepay);
        activeLoan = {
          ...activeLoan,
          paidAmount: res.newPaid,
          outstandingAmount: res.newOutstanding,
          status: res.newStatus
        };
        syncIndividualSummary();
        showToast('Payment entry removed and balance recalculated.', 'success');
      } catch (err) {
        showToast(err.message || 'Failed to delete payment.', 'error');
      }
    });
  });

  refreshIcons();
}
