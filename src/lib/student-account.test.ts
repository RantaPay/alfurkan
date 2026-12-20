import assert from "node:assert/strict";
import { test } from "node:test";
import {
  balanceLabel,
  itemFamily,
  itemPriceRow,
  itemVariant,
  lineCharge,
  overpaidLines,
  paidTowardDebt,
  readStoredItemPrices,
  studentAccount,
  textbooksHaveStreams,
} from "./student-account";

const obligations = { Tuition: 30000, Books: 8000, Uniform: 18000, PTA: 5000 };
const prices = { examFees: null, itemPrices: readStoredItemPrices(null) };
const base = { obligations, period: "1st Term" as const, activeTerm: "1st Term" as const, className: "JSS 1 A", prices };

function receipt(items: { name: string; category: string; amount: number }[], extra: Record<string, unknown> = {}) {
  return { term: "1st Term", amountPaid: items.reduce((sum, item) => sum + item.amount, 0), items, timestamp: "2026-12-01T10:00:00.000Z", ...extra };
}

test("price list matches the school's table", () => {
  const row = (className: string) => itemPriceRow(className, prices.itemPrices);
  assert.deepEqual(row("Pre-Nursery A"), { group: "pre-nursery", textbooksArts: 13000, textbooksScience: 13000, notebook: 5000, uniformMale: 10000, uniformFemale: 12000, sportWears: 11000 });
  assert.equal(row("Nursery 1 B")?.textbooksArts, 15000);
  assert.equal(row("Nursery 2 A")?.group, "nursery");
  assert.equal(row("Pre-Basic A")?.notebook, 7000);
  assert.deepEqual([row("Basic 1 A")?.textbooksArts, row("Basic 4 C")?.textbooksArts, row("Basic 5 A")?.textbooksArts, row("Basic 6 A")?.textbooksArts], [18000, 18000, 21000, 13000]);
  assert.deepEqual([row("Basic 3 A")?.uniformMale, row("Basic 3 A")?.uniformFemale, row("Basic 3 A")?.sportWears], [12000, 14000, 12000]);
  assert.deepEqual([row("JSS 3 B")?.textbooksArts, row("JSS 3 B")?.notebook, row("JSS 3 B")?.uniformFemale, row("JSS 3 B")?.sportWears], [19000, 8000, 18000, 13000]);
  assert.deepEqual([row("SS 1 A")?.textbooksArts, row("SS 1 A")?.textbooksScience, row("SS 1 A")?.notebook], [40000, 35000, 10000]);
  assert.deepEqual([row("SS 2 A")?.textbooksArts, row("SS 3 S")?.textbooksScience], [18000, 18000]);
  assert.equal(row("Graduated Alumni"), null);
});

test("saved prices override the list; bad values keep the list", () => {
  const saved = readStoredItemPrices([{ group: "jss", sportWears: 14000, notebook: -5 }]);
  const jss = saved.find((row) => row.group === "jss");
  assert.equal(jss?.sportWears, 14000);
  assert.equal(jss?.notebook, 8000);
  assert.equal(saved.length, 9);
});

test("receipt options are recognised", () => {
  assert.deepEqual([itemFamily("Textbooks (Arts)"), itemVariant("Textbooks (Arts)")], ["Textbooks", "Arts"]);
  assert.deepEqual([itemFamily("Textbooks (Science)"), itemVariant("Textbooks (Science)")], ["Textbooks", "Science"]);
  assert.deepEqual([itemFamily("Uniform (Female)"), itemVariant("Uniform (Female)")], ["Uniform", "Female"]);
  assert.deepEqual([itemFamily("Uniform (Male)"), itemVariant("Uniform (Male)")], ["Uniform", "Male"]);
  assert.deepEqual([itemFamily("School Uniform"), itemVariant("School Uniform")], ["Uniform", null]);
  assert.equal(itemFamily("Tuition / School Fees"), null);
  assert.equal(balanceLabel({ name: "Uniform (Female)" }), "Uniform (Female)");
  assert.equal(balanceLabel({ name: "School Uniform" }), "School Uniform");
  assert.equal(balanceLabel({ name: "WAEC SSCE" }), "WAEC SSCE");
});

test("only SS 1 offers Arts and Science textbooks", () => {
  assert.equal(textbooksHaveStreams("SS 1 B", prices.itemPrices), true);
  assert.equal(textbooksHaveStreams("SS 2 A", prices.itemPrices), false);
  assert.equal(textbooksHaveStreams("JSS 1 A", prices.itemPrices), false);
});

test("SS 1 Arts and Science textbooks use their own prices", () => {
  const arts = lineCharge({ name: "Textbooks (Arts)", amount: 10000 }, { sessionReceipts: [], prices, className: "SS 1 A" });
  const science = lineCharge({ name: "Textbooks (Science)", amount: 10000 }, { sessionReceipts: [], prices, className: "SS 1 A" });
  assert.deepEqual(arts, { chargeAmount: 40000, chargeBalance: 30000 });
  assert.deepEqual(science, { chargeAmount: 35000, chargeBalance: 25000 });
});

test("uniform price follows the option picked, not the student", () => {
  assert.deepEqual(lineCharge({ name: "Uniform (Female)", amount: 8000 }, { sessionReceipts: [], prices, className: "JSS 2 A" }), { chargeAmount: 18000, chargeBalance: 10000 });
  assert.deepEqual(lineCharge({ name: "Uniform (Male)", amount: 8000 }, { sessionReceipts: [], prices, className: "JSS 2 A" }), { chargeAmount: 16000, chargeBalance: 8000 });
});

test("older plain uniform payments use the lower price until an option is picked", () => {
  const old = receipt([{ name: "School Uniform", category: "Uniform", amount: 5000 }]);
  const account = studentAccount({ ...base, className: "JSS 1 A", sessionReceipts: [old] });
  assert.deepEqual(account.items, [{ name: "School Uniform", price: 16000, paid: 5000, balance: 11000 }]);
  const next = lineCharge({ name: "Uniform (Female)", amount: 3000 }, { sessionReceipts: [old], prices, className: "JSS 1 A" });
  assert.deepEqual(next, { chargeAmount: 18000, chargeBalance: 10000 });
  const after = studentAccount({ ...base, sessionReceipts: [old, receipt([{ name: "Uniform (Female)", category: "Uniform", amount: 3000 }], { timestamp: "2026-12-05T10:00:00.000Z" })] });
  assert.deepEqual(after.items, [{ name: "Uniform (Female)", price: 18000, paid: 8000, balance: 10000 }]);
});

test("a class not on the price list owes nothing for items", () => {
  const account = studentAccount({ ...base, className: "General", sessionReceipts: [receipt([{ name: "Notebook", category: "Books", amount: 3000 }])] });
  assert.equal(account.items[0].balance, 0);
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
    sessionReceipts: [receipt([{ name: "Tuition / School Fees", category: "Tuition", amount: 30000 }, { name: "Uniform (Male)", category: "Uniform", amount: 4000 }])],
  });
  assert.equal(account.schoolFees.balanceRemaining, 0);
  assert.deepEqual(account.items, [{ name: "Uniform (Male)", price: 16000, paid: 4000, balance: 12000 }]);
  assert.equal(account.balanceRemaining, 12000);
  assert.equal(account.status, "PARTIAL");
});

test("payments add up across receipts until the item is cleared", () => {
  const first = receipt([{ name: "Uniform (Female)", category: "Uniform", amount: 8000 }]);
  const charge = lineCharge({ name: "Uniform (Female)", amount: 10000 }, { sessionReceipts: [first], prices, className: "JSS 1 A" });
  assert.deepEqual(charge, { chargeAmount: 18000, chargeBalance: 0 });
  const account = studentAccount({ ...base, sessionReceipts: [first, receipt([{ name: "Uniform (Female)", category: "Uniform", amount: 10000 }])] });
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
  // JSS 1: Notebook 8,000 of 8,000 and Textbooks 19,000 of 19,000 cleared; plain uniform 18,000 >= 16,000 cleared.
  assert.equal(account.items.find((item) => item.name === "Notebook")?.balance, 0);
  assert.equal(account.items.find((item) => item.name === "Textbooks")?.balance, 0);
  assert.equal(account.balanceRemaining, 13500);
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
  const first = receipt([{ name: "Uniform (Male)", category: "Uniform", amount: 14000 }]);
  const lines = overpaidLines(
    [{ name: "Uniform (Male)", category: "Uniform", amount: 4000 }, { name: "Tuition / School Fees", category: "Tuition", amount: 50000 }],
    { sessionReceipts: [first], prices, className: "JSS 1 A" }
  );
  assert.deepEqual(lines, [{ name: "Uniform (Male)", amount: 4000, remaining: 2000 }]);
  assert.deepEqual(overpaidLines([{ name: "Sport Wears", category: "PTA", amount: 13000 }], { sessionReceipts: [], prices, className: "JSS 1 A" }), []);
});
