import { roundMoney } from './utils.js';

/**
 * Consolidates individual borrowed/lent loan records by person (case-insensitive).
 * Automatically nets Borrowed vs Lent (e.g. Borrowed 3,500 - Lent 1,500 = Net 2,000 You Owe).
 */
export function groupLoansByPerson(loans) {
  const groups = new Map();

  for (const loan of loans) {
    const rawName = String(loan.personName || 'Unknown').trim();
    const key = rawName.toLowerCase();

    if (!groups.has(key)) {
      groups.set(key, {
        personKey: key,
        personName: rawName,
        phoneNumber: loan.phoneNumber || '',
        borrowedLoans: [],
        lentLoans: [],
        allEntries: [],
        totalBorrowedOriginal: 0,
        totalBorrowedRepaid: 0,
        outstandingBorrowed: 0,
        totalLentOriginal: 0,
        totalLentReceived: 0,
        outstandingLent: 0,
        nearestDueDate: '',
        latestDate: loan.date || ''
      });
    }

    const g = groups.get(key);
    if (!g.phoneNumber && loan.phoneNumber) g.phoneNumber = loan.phoneNumber;
    if (loan.date && (!g.latestDate || loan.date > g.latestDate)) {
      g.latestDate = loan.date;
      g.personName = rawName;
    }

    const orig = roundMoney(loan.originalAmount || 0);
    const out = roundMoney(loan.outstandingAmount || 0);
    const paid = roundMoney(loan.paidAmount !== undefined ? loan.paidAmount : orig - out);

    if (loan.type === 'borrowed') {
      g.borrowedLoans.push(loan);
      g.totalBorrowedOriginal = roundMoney(g.totalBorrowedOriginal + orig);
      g.totalBorrowedRepaid = roundMoney(g.totalBorrowedRepaid + paid);
      g.outstandingBorrowed = roundMoney(g.outstandingBorrowed + out);
    } else if (loan.type === 'lent') {
      g.lentLoans.push(loan);
      g.totalLentOriginal = roundMoney(g.totalLentOriginal + orig);
      g.totalLentReceived = roundMoney(g.totalLentReceived + paid);
      g.outstandingLent = roundMoney(g.outstandingLent + out);
    }

    if (loan.dueDate && out > 0) {
      if (!g.nearestDueDate || loan.dueDate < g.nearestDueDate) {
        g.nearestDueDate = loan.dueDate;
      }
    }

    g.allEntries.push(loan);
  }

  return Array.from(groups.values())
    .map((g) => {
      // Sort inherited entries newest first for preview
      g.allEntries.sort((a, b) => (b.date || '').localeCompare(a.date || ''));

      const netBalance = roundMoney(g.outstandingBorrowed - g.outstandingLent);
      const netAmount = roundMoney(Math.abs(netBalance));
      const netSide = netBalance > 0 ? 'borrowed' : netBalance < 0 ? 'lent' : 'settled';

      const mutualOffsetAmount = Math.min(g.outstandingBorrowed, g.outstandingLent);
      let status = 'Pending';
      if (netBalance === 0) {
        status = 'Completed';
      } else if (mutualOffsetAmount > 0 || g.totalBorrowedRepaid > 0 || g.totalLentReceived > 0) {
        status = 'Partially Paid';
      }

      return {
        ...g,
        netBalance,
        netAmount,
        netSide,
        status,
        canMutualOffset: mutualOffsetAmount > 0,
        mutualOffsetAmount
      };
    })
    .sort((a, b) => (b.latestDate || '').localeCompare(a.latestDate || ''));
}

// Classify the overlap as a payment on the larger side for reporting only.
// A saved mutual offset already counts as paid on BOTH loans. Remove its
// duplicate principal and payment from the smaller side, preserving cash payments.
export function personLedgerSummaries(people, timeline) {
  const offsets = new Map();
  for (const event of timeline) {
    if (event.kind !== 'offset') continue;
    const amounts = offsets.get(event.personKey) || { borrowed: 0, lent: 0 };
    amounts[event.loanType] = roundMoney(amounts[event.loanType] + event.amount);
    offsets.set(event.personKey, amounts);
  }

  return people.map((p) => {
    const saved = offsets.get(p.personKey);
    const posted = saved ? Math.min(saved.borrowed, saved.lent) : 0;
    const open = p.mutualOffsetAmount;
    const overlap = roundMoney(open + posted);
    // For an even balance, use the original totals to keep the same direction
    // when the final payment closes a previously one-sided balance.
    const repay = p.netBalance > 0 ||
      (p.netBalance === 0 && p.totalBorrowedOriginal >= p.totalLentOriginal);
    return {
      borrowed: roundMoney(p.totalBorrowedOriginal - (repay ? 0 : overlap)),
      repaid: roundMoney(p.totalBorrowedRepaid + (repay ? open : -posted)),
      lent: roundMoney(p.totalLentOriginal - (repay ? overlap : 0)),
      received: roundMoney(p.totalLentReceived + (repay ? -posted : open)),
      net: p.netBalance,
      status: p.status
    };
  });
}

// Positive balances are debts. Negative balances are amounts to collect.
// Net each person's open loans before adding them to either pending total.
export function summarizeBalances(people) {
  let borrowed = 0;
  let lent = 0;
  for (const { netBalance } of people) {
    if (netBalance > 0) borrowed = roundMoney(borrowed + netBalance);
    if (netBalance < 0) lent = roundMoney(lent - netBalance);
  }
  return { borrowed, lent, net: roundMoney(borrowed - lent) };
}

export function balanceLabel(balance) {
  return balance > 0 ? 'You owe' : balance < 0 ? 'Owed to you' : 'Balanced';
}

function compareEvents(a, b) {
  return a.date.localeCompare(b.date)
    || (a.createdAt?.seconds ?? 0) - (b.createdAt?.seconds ?? 0)
    || (a.createdAt?.nanoseconds ?? 0) - (b.createdAt?.nanoseconds ?? 0)
    || Number(!a.loan) - Number(!b.loan)
    || a.personKey.localeCompare(b.personKey)
    || a.kind.localeCompare(b.kind)
    || a.id.localeCompare(b.id);
}

// A mutual offset writes both sides in one Firestore commit. Use the same
// post-commit balance on every leg so it never appears to move actual cash.
function sameOffset(a, b) {
  return a.kind === 'offset' && b?.kind === 'offset'
    && a.date === b.date && a.personKey === b.personKey
    && a.createdAt?.seconds === b.createdAt?.seconds
    && a.createdAt?.nanoseconds === b.createdAt?.nanoseconds;
}

export function buildLedgerTimeline(loans, repaymentsMap) {
  const events = [];
  for (const loan of loans) {
    const personName = String(loan.personName || 'Unknown').trim();
    const shared = { personName, personKey: personName.toLowerCase(), loanId: loan.id, loanType: loan.type };
    const repayments = repaymentsMap.get(loan.id) || [];
    const original = roundMoney(loan.originalAmount);
    const outstanding = roundMoney(loan.outstandingAmount);
    const recorded = repayments.reduce((sum, r) => roundMoney(sum + Number(r.amount)), 0);
    const unlogged = roundMoney(original - outstanding - recorded);
    const direction = loan.type === 'borrowed' ? 1 : -1;

    events.push({
      ...shared,
      id: 'loan_' + loan.id,
      kind: loan.type,
      date: loan.date,
      createdAt: loan.createdAt,
      amount: original,
      // Older records may only have the current balance, without a full payment log.
      delta: direction * roundMoney(outstanding + recorded),
      outstandingAmount: outstanding,
      status: loan.status,
      description: loan.description || (loan.type === 'borrowed' ? 'Borrowed money' : 'Lent money'),
      notes: [loan.notes, unlogged ? 'Balance includes an adjustment for incomplete payment history.' : ''].filter(Boolean).join(' '),
      dueDate: loan.dueDate || '',
      loan
    });

    for (const r of repayments) {
      events.push({
        ...shared,
        id: 'repay_' + r.id,
        kind: r.paymentMethod === 'Mutual Offset' ? 'offset' : loan.type === 'borrowed' ? 'repaid' : 'received',
        date: r.date,
        createdAt: r.createdAt,
        amount: roundMoney(r.amount),
        delta: -direction * roundMoney(r.amount),
        paymentMethod: r.paymentMethod || 'Cash',
        notes: r.notes || '',
        repaymentId: r.id,
        entryDescription: loan.description || ''
      });
    }
  }

  events.sort(compareEvents);
  const balances = new Map();
  let overallBalance = 0;
  for (let i = 0; i < events.length;) {
    const first = events[i];
    let end = i + 1;
    let change = first.delta;
    while (sameOffset(first, events[end])) {
      change = roundMoney(change + events[end++].delta);
    }
    const personBalance = roundMoney((balances.get(first.personKey) || 0) + change);
    balances.set(first.personKey, personBalance);
    overallBalance = roundMoney(overallBalance + change);
    while (i < end) {
      events[i].personBalance = personBalance;
      events[i].overallBalance = overallBalance;
      i++;
    }
  }
  return events.reverse();
}
