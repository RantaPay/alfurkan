import assert from "node:assert/strict";
import { test } from "node:test";
import {
  canonicalItemName,
  lineCharge,
  overpaidLines,
  paidTowardDebt,
  readStoredItemFees,
  studentAccount,
} from "./student-account";

const obligations = { Tuition: 30000, Books: 8000, Uniform: 18000, PTA: 5000 };
const prices = { examFees: null, itemFees: readStoredItemFees(null) };
const base = { obligations, period: "1st Term" as const, activeTerm: "1st Term" as const, className: "JSS 1 A", prices };

function receipt(items: { name: string; category: string; amount: number }[], extra: Record<string, unknown> = {}) {
  return { term: "1st Term", amountPaid: items.reduce((sum, item) => sum + item.amount, 0), items, timestamp: "2026-12-01T10:00:00.000Z", ...extra };
}

test("default item prices are 10k for books and uniform and 6k for sport wears", () => {
  assert.deepEqual(readStoredItemFees(null), { Notebook: 10000, Textbooks: 10000, "School Uniform": 10000, "Sport Wears": 6000 });
  assert.deepEqual(readStoredItemFees({ "Sport Wears": 7500 })["Sport Wears"], 7500);
});

test("item names match the receipt options", () => {
  assert.equal(canonicalItemName("Notebook"), "Notebook");
  assert.equal(canonicalItemName("Textbooks"), "Textbooks");
  assert.equal(canonicalItemName("School Uniform"), "School Uniform");
  assert.equal(canonicalItemName("Sport Wears"), "Sport Wears");
  assert.equal(canonicalItemName("Tuition / School Fees"), null);
});

test("an item nobody has paid for is not owed", () => {
  const account = studentAccount({ ...base, sessionReceipts: [] });
  assert.equal(account.items.length, 0);
  assert.equal(account.totalBill, 30000);
  assert.equal(account.balanceRemaining, 30000);
});

test("part payment of uniform leaves the rest as debt, outside the school fees balance", () => {
  const account = studentAccount({
    ...base,
    sessionReceipts: [receipt([{ name: "Tuition / School Fees", category: "Tuition", amount: 30000 }, { name: "School Uniform", category: "Uniform", amount: 4000 }])],
  });
  assert.equal(account.schoolFees.balanceRemaining, 0);
  assert.deepEqual(account.items, [{ name: "School Uniform", price: 10000, paid: 4000, balance: 6000 }]);
  assert.equal(account.balanceRemaining, 6000);
  assert.equal(account.status, "PARTIAL");
});

test("payments add up across receipts until the item is cleared", () => {
  const first = receipt([{ name: "School Uniform", category: "Uniform", amount: 4000 }]);
  const charge = lineCharge({ name: "School Uniform", amount: 6000 }, { sessionReceipts: [first], prices });
  assert.deepEqual(charge, { chargeAmount: 10000, chargeBalance: 0 });
  const account = studentAccount({ ...base, sessionReceipts: [first, receipt([{ name: "School Uniform", category: "Uniform", amount: 6000 }])] });
  assert.equal(account.items[0].balance, 0);
});

test("books and uniform no longer settle or count toward school fees", () => {
  // Maryam: SR rate 30,000 tuition; textbooks 19k, notebooks 8k, uniform 18k, tuition 16.5k.
  const account = studentAccount({
    ...base,
    sessionReceipts: [receipt([
      { name: "Textbooks", category: "Books", amount: 19000 },
      { name: "Notebook", category: "Books", amount: 8000 },
      { name: "School Uniform", category: "Uniform", amount: 18000 },
      { name: "Tuition / School Fees", category: "Tuition", amount: 16500 },
    ])],
  });
  assert.equal(account.schoolFees.balances.Tuition, 13500);
  assert.equal(account.schoolFees.totalBill, 30000);
  // Notebook 8,000 of 10,000 leaves 2,000. Textbooks and uniform are cleared.
  assert.equal(account.items.find((item) => item.name === "Notebook")?.balance, 2000);
  assert.equal(account.items.find((item) => item.name === "Textbooks")?.balance, 0);
  assert.equal(account.balanceRemaining, 15500);
});

test("a part-paid exam counts in the student's balance but not in school fees", () => {
  const account = studentAccount({ ...base, sessionReceipts: [receipt([{ name: "WAEC SSCE", category: "Other", amount: 30000 }])] });
  assert.equal(account.schoolFees.balanceRemaining, 30000);
  assert.equal(account.items[0].balance, 17000);
  assert.equal(account.balanceRemaining, 47000);
});

test("existing debt counts until previous-debt payments clear it", () => {
  const debt = { amount: 25000, since: "2026-11-01T00:00:00.000Z" };
  const before = receipt([{ name: "Previous Term Debt", category: "Other", amount: 5000 }], { timestamp: "2026-10-01T00:00:00.000Z" });
  const after = receipt([{ name: "Previous Term Debt", category: "Other", amount: 10000 }]);
  assert.equal(paidTowardDebt([before, after], debt), 10000);
  const account = studentAccount({ ...base, sessionReceipts: [], debtReceipts: [before, after], openingDebt: debt });
  assert.deepEqual(account.debt, { amount: 25000, paid: 10000, balance: 15000 });
  assert.equal(account.balanceRemaining, 45000);
  const line = lineCharge({ name: "Previous Term Debt", amount: 15000 }, { sessionReceipts: [], debtReceipts: [before, after], prices, openingDebt: debt });
  assert.deepEqual(line, { chargeAmount: 25000, chargeBalance: 0 });
});

test("a student who paid school fees but owes old debt is partial", () => {
  const account = studentAccount({
    ...base,
    sessionReceipts: [receipt([{ name: "Tuition / School Fees", category: "Tuition", amount: 30000 }])],
    openingDebt: { amount: 5000 },
  });
  assert.equal(account.schoolFees.status, "FULL");
  assert.equal(account.status, "PARTIAL");
});

test("paying more than is left is flagged before issuing", () => {
  const first = receipt([{ name: "School Uniform", category: "Uniform", amount: 8000 }]);
  const lines = overpaidLines(
    [{ name: "School Uniform", category: "Uniform", amount: 4000 }, { name: "Tuition / School Fees", category: "Tuition", amount: 50000 }],
    { sessionReceipts: [first], prices }
  );
  assert.deepEqual(lines, [{ name: "School Uniform", amount: 4000, remaining: 2000 }]);
  assert.deepEqual(overpaidLines([{ name: "Sport Wears", category: "PTA", amount: 6000 }], { sessionReceipts: [], prices }), []);
});
