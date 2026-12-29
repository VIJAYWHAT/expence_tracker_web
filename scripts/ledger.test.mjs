import test from 'node:test';
import assert from 'node:assert/strict';

// The shared currency utility reads the user's preference on import.
Object.defineProperty(globalThis, 'localStorage', { value: { getItem: () => null }, configurable: true });
const { buildLedgerTimeline, groupLoansByPerson, personLedgerSummaries, summarizeBalances } = await import('../js/ledger.js');

function loan(id, personName, type, originalAmount, outstandingAmount = originalAmount) {
  return {
    id: String(id), personName, type, originalAmount, outstandingAmount,
    date: '2026-12-13', createdAt: { seconds: 100, nanoseconds: id }
  };
}

function payment(id, amount, paymentMethod = 'Cash') {
  return { id, amount, date: '2026-12-14', paymentMethod, createdAt: { seconds: 200 } };
}

test('nets open entries per person before totaling the two sides', () => {
  const loans = [
    loan(1, 'C', 'lent', 1600),
    loan(2, 'A', 'borrowed', 1000),
    loan(3, 'A', 'borrowed', 500),
    loan(4, 'A', 'lent', 700),
    loan(5, 'B', 'borrowed', 1500),
    loan(6, 'A', 'borrowed', 2500),
    loan(7, 'A', 'lent', 1500),
    loan(8, 'A', 'borrowed', 2000),
    loan(9, ' a ', 'lent', 1800)
  ].reverse();
  const people = groupLoansByPerson(loans);
  assert.deepEqual(summarizeBalances(people), { borrowed: 3500, lent: 1600, net: 1900 });
  const person = people.find(p => p.personKey === 'a');
  assert.equal(person.status, 'Partially Paid');
  assert.equal(person.netBalance, 2000);
  assert.equal(person.canMutualOffset, true);
  const events = buildLedgerTimeline(loans, new Map());
  assert.deepEqual(events.map(e => e.overallBalance), [1900, 3700, 1700, 3200, 700, -800, -100, -600, -1600]);
  const individual = buildLedgerTimeline(person.allEntries, new Map());
  assert.deepEqual(personLedgerSummaries([person], individual), [{
    borrowed: 6000, repaid: 4000, lent: 0, received: 0, net: 2000, status: 'Partially Paid'
  }]);
  assert.deepEqual(individual.map(e => e.personBalance), [2000, 3800, 1800, 3300, 800, 1500, 1000]);
  assert.deepEqual(
    events.filter(e => e.personKey === 'a').map(e => e.personBalance),
    individual.map(e => e.personBalance)
  );
});

test('borrowing against a larger amount lent counts as received, including cash receipts', () => {
  const loans = [loan(1, 'A', 'lent', 6000, 5500), loan(2, 'A', 'borrowed', 4000)];
  const events = buildLedgerTimeline(loans, new Map([['1', [payment('a', 500)]]]));
  assert.deepEqual(personLedgerSummaries(groupLoansByPerson(loans), events), [{
    borrowed: 0, repaid: 0, lent: 6000, received: 4500, net: -1500, status: 'Partially Paid'
  }]);
});

test('cash payments on both sides are preserved and only the open overlap is applied', () => {
  const loans = [loan(1, 'A', 'borrowed', 6000, 5500), loan(2, 'A', 'lent', 4000, 3800)];
  const payments = new Map([['1', [payment('a', 500)]], ['2', [payment('b', 200)]]]);
  assert.deepEqual(personLedgerSummaries(groupLoansByPerson(loans), buildLedgerTimeline(loans, payments)), [{
    borrowed: 6000, repaid: 4300, lent: 200, received: 200, net: 1700, status: 'Partially Paid'
  }]);
});

test('equal borrowing and lending settles the person without duplicating the two sides', () => {
  const loans = [loan(1, 'A', 'borrowed', 80), loan(2, 'A', 'lent', 80)];
  assert.deepEqual(personLedgerSummaries(groupLoansByPerson(loans), buildLedgerTimeline(loans, new Map())), [{
    borrowed: 80, repaid: 80, lent: 0, received: 0, net: 0, status: 'Completed'
  }]);
});

test('repayment and receipt can reverse the direction without double counting', () => {
  const loans = [loan(1, 'A', 'borrowed', 100, 10), loan(2, 'A', 'lent', 75, 55)];
  const payments = new Map([
    ['1', [payment('a', 90)]],
    ['2', [{ ...payment('b', 20), date: '2026-12-15' }]]
  ]);
  const people = groupLoansByPerson(loans);
  assert.deepEqual(summarizeBalances(people), { borrowed: 0, lent: 45, net: -45 });
  assert.equal(people[0].status, 'Partially Paid');
  assert.deepEqual(buildLedgerTimeline(loans, payments).map(e => [e.kind, e.personBalance]), [
    ['received', -45], ['repaid', -65], ['lent', 25], ['borrowed', 100]
  ]);
});

test('an atomic offset spread over several loans never changes the net position', () => {
  const loans = [
    loan(1, 'A', 'borrowed', 40, 0), loan(2, 'A', 'borrowed', 60, 30), loan(3, 'A', 'lent', 70, 0)
  ];
  const payments = new Map([40, 30, 70].map((amount, i) =>
    [String(i + 1), [payment(String(i), amount, 'Mutual Offset')]]
  ));
  const events = buildLedgerTimeline(loans, payments);
  assert.deepEqual(events.slice(0, 3).map(e => e.personBalance), [30, 30, 30]);
  assert.deepEqual(personLedgerSummaries(groupLoansByPerson(loans), events), [{
    borrowed: 100, repaid: 70, lent: 0, received: 0, net: 30, status: 'Partially Paid'
  }]);
  assert.deepEqual(summarizeBalances(groupLoansByPerson(loans)), { borrowed: 30, lent: 0, net: 30 });
});

test('equal totals across different people do not settle either person', () => {
  const people = groupLoansByPerson([
    loan(1, 'A', 'borrowed', 0.1), loan(2, 'A', 'borrowed', 0.2), loan(3, 'B', 'lent', 0.3)
  ]);
  assert.deepEqual(summarizeBalances(people), { borrowed: 0.3, lent: 0.3, net: 0 });
  assert.ok(people.every(p => p.status === 'Pending'));
});

test('fully paid and empty ledgers have no pending amounts', () => {
  const loans = [loan(1, 'A', 'lent', 25, 0)];
  const events = buildLedgerTimeline(loans, new Map([['1', [payment('a', 25)]]]));
  assert.deepEqual(events.map(e => e.personBalance), [0, -25]);
  assert.equal(groupLoansByPerson(loans)[0].status, 'Completed');
  for (const list of [loans, []]) {
    assert.deepEqual(summarizeBalances(groupLoansByPerson(list)), { borrowed: 0, lent: 0, net: 0 });
  }
});

test('an incomplete legacy history is flagged and reconciles to the stored outstanding', () => {
  const events = buildLedgerTimeline([loan(1, 'A', 'borrowed', 50, 20)], new Map());
  assert.equal(events[0].amount, 50);
  assert.equal(events[0].personBalance, 20);
  assert.match(events[0].notes, /incomplete payment history/);
});
