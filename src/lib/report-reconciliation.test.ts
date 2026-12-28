import assert from "node:assert/strict";
import test from "node:test";
import { createReportPDF, reportExcelRows } from "../features/reports/export-report";
import { buildAccountReport, type ReportQuery, type ReportReceiptSource, type ReportStudentSource, type ReportUnlinkedReceiptSource } from "./report-query";

const NOW = "2026/2027 Session";
const OLD = "2025/2026 Session";
const JAIZ = "Ja'iz Bank Plc";
const school = {
  currentTerm: "1st Term",
  currentSession: NOW,
  feeStructure: [{ classLevel: "JSS 1", tuitionFee: 30000, booksFee: 0, uniformFee: 0, sportsWearFee: 0, totalBill: 30000 }],
  bankAccounts: [JAIZ, "Access Bank Plc", "Zenith Bank"].map((bankName, index) => ({ id: String(index), bankName, accountNumber: "1", accountName: "School" })),
};

let nextId = 0;
function receipt(amountPaid: number, name: string, category: string, extra: Partial<ReportReceiptSource> = {}): ReportReceiptSource {
  const id = `r${++nextId}`;
  const term = extra.term || "1st Term";
  return {
    id, receiptNumber: id, amountPaid, date: "5 Oct 2026", term, session: NOW, paymentMethod: "Bank Transfer", bankName: JAIZ,
    items: [{ name, category, amount: amountPaid, paymentTerm: term }], ...extra,
  };
}
function student(id: string, className: string, receipts: ReportReceiptSource[]): ReportStudentSource {
  return { id, regNumber: id, fullName: `Student ${id}`, className, parentName: "", parentPhone: "", totalTermBill: 30000, receipts };
}
function unlinked(source: ReportReceiptSource, studentName: string, regNumber = "N/A", studentClass = "General"): ReportUnlinkedReceiptSource {
  return { ...source, studentName, regNumber, studentClass, parentName: studentName, parentPhone: "" };
}
const cents = (value: number) => Math.round(value * 100);

test("a bank with everything on All counts every payment, whatever it was for", () => {
  const students = [
    student("a", "JSS 1 A", [receipt(1000, "Tuition / School Fees", "Tuition"), receipt(200, "Notebook", "Books"), receipt(30, "Previous Term Debt", "Other")]),
    student("b", "JSS 1 B", [receipt(5000, "Tuition / School Fees", "Tuition", { term: "2nd Term" }), receipt(999, "Notebook", "Books", { isVoided: true })]),
    student("c", "JSS 1 A", [receipt(70000, "Tuition / School Fees", "Tuition", { term: "3rd Term", session: OLD }), receipt(444, "Notebook", "Books", { bankName: "Access Bank Plc" })]),
  ];
  const others = [
    unlinked(receipt(40000, "Hall rent", "Other"), "Hall Hirer", "N/A", "Hall Rent"),
    unlinked(receipt(3000, "Tuition / School Fees", "Tuition"), "Left School", "AIA/1", "JSS 1 A"),
  ];
  const all = buildAccountReport(students, school, { bank: JAIZ }, {}, others);
  assert.equal(all.applied.term, "ALL");
  assert.equal(all.summary.collectedRevenue, 1000 + 200 + 30 + 5000 + 70000 + 40000 + 3000);
  assert.equal(all.summary.totalStudents, 3);
  assert.deepEqual(all.rows.map((row) => row.kind), ["student", "student", "student", "outside", "removed"]);

  const hall = buildAccountReport(students, school, { fee: "Hall rent" }, {}, others);
  assert.equal(hall.summary.collectedRevenue, 40000);
  assert.equal(hall.summary.outstandingDebt, 0);
  assert.ok(!all.options.classLevels.includes("Hall"));
  assert.equal(buildAccountReport(students, school, { classLevel: "JSS 1", arm: "A", bank: JAIZ }, {}, others).summary.collectedRevenue, 1230 + 70000 + 3000);
  assert.equal(buildAccountReport(students, school, { term: "Whole Session", bank: JAIZ }, {}, others).summary.collectedRevenue, 1230 + 5000 + 43000);
});

test("older sessions and outside payers do not change bills, debts or the percentage paid", () => {
  const base = [student("a", "JSS 1 A", [receipt(15000, "Tuition / School Fees", "Tuition")])];
  const more = [student("a", "JSS 1 A", [...base[0].receipts, receipt(90000, "Tuition / School Fees", "Tuition", { session: OLD })])];
  const plain = buildAccountReport(base, school, {}).summary;
  const mixed = buildAccountReport(more, school, {}, {}, [unlinked(receipt(500000, "Hall rent", "Other"), "Hirer")]).summary;
  assert.equal(plain.collectionRate, 50);
  for (const key of ["expectedRevenue", "outstandingDebt", "collectionRate", "totalStudents", "partialPaymentCount"] as const) assert.equal(mixed[key], plain[key]);
  assert.equal(mixed.collectedRevenue, 605000);
});

test("one bank stays one bank however its name was typed, and cash is never counted twice", () => {
  const students = [student("a", "JSS 1 A", [
    receipt(1, "Notebook", "Books", { bankName: "Jaiz Bank" }),
    receipt(2, "Notebook", "Books", { bankName: " JA’IZ  BANK PLC " }),
    receipt(4, "Notebook", "Books", { paymentMethod: "Cash" }),
    receipt(8, "Notebook", "Books", { paymentMethod: "Cash", bankName: "" }),
    receipt(16, "Notebook", "Books", { bankName: "Jaiz Microfinance" }),
    receipt(32, "Notebook", "Books", { bankName: null }),
  ])];
  const totals = Object.fromEntries(buildAccountReport(students, school, {}).summary.bankReconciliation!.map((bank) => [bank.bankName, bank.totalAmount]));
  assert.deepEqual(totals, { [JAIZ]: 7, Cash: 8, "Jaiz Microfinance": 16, Unspecified: 32 });
  for (const [bank, total] of Object.entries(totals)) assert.equal(buildAccountReport(students, school, { bank }).summary.collectedRevenue, total);
});

test("uniform and textbooks include their types, and each type still works alone", () => {
  const students = [student("a", "SS 1 A", [
    receipt(1, "School Uniform", "Uniform"), receipt(2, "Uniform (Male)", "Uniform"), receipt(4, "Uniform (Female)", "Uniform"),
    receipt(8, "Textbooks", "Books"), receipt(16, "Textbooks (Arts)", "Books"), receipt(32, "Textbooks (Science)", "Books"),
    receipt(64, "Generator  Levy", "Other"), receipt(128, "generator levy", "Other"),
  ])];
  const total = (fee: string) => buildAccountReport(students, school, { fee }).summary.collectedRevenue;
  assert.deepEqual(["School Uniform", "Uniform (Male)", "Uniform (Female)", "Textbooks", "Textbooks (Arts)", "Textbooks (Science)", "Generator Levy"].map(total), [7, 2, 4, 56, 16, 32, 192]);
  assert.equal(buildAccountReport(students, school, {}).options.feeTypes.filter((name) => /generator/i.test(name)).length, 1);
});

test("the last payment date is the latest date paid, not the last receipt typed", () => {
  const students = [student("a", "JSS 1 A", [receipt(1, "Notebook", "Books", { date: "2 Sept 2026" }), receipt(1, "Notebook", "Books", { date: "9 Oct 2026" })])];
  assert.equal(buildAccountReport(students, school, {}).rows[0].lastPaymentDate, "9 Oct 2026");
});

// Repeatable random numbers, so a failure can be run again.
function randomSource(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let value = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

test("totals agree from every direction, for every combination of filters", async () => {
  const random = randomSource(7);
  const pick = <T,>(list: readonly T[]) => list[Math.floor(random() * list.length)];
  const fees = [["Tuition / School Fees", "Tuition"], ["Uniform (Male)", "Uniform"], ["Textbooks", "Books"], ["Notebook", "Books"], ["WAEC SSCE", "Other"], ["Previous Term Debt", "Other"], ["Hall rent", "Other"], ["Lost key", "Other"]] as const;
  const dates = ["28 Aug 2026", "30 Sept 2026", "1 Oct 2026", "31 Oct 2026", "2026-11-01"];
  const make = (): ReportReceiptSource => {
    const term = pick(["1st Term", "2nd Term", "3rd Term", "Whole Session"]);
    const items = Array.from({ length: Math.floor(random() * 4) }, () => {
      const [name, category] = pick(fees);
      return { name, category, amount: Math.floor(random() * 5000000) / 100, paymentTerm: pick([term, null]) };
    });
    // Some older receipts have no items, or items that do not explain the whole payment.
    const itemTotal = items.reduce((sum, item) => sum + cents(item.amount), 0) / 100;
    return receipt(items.length ? cents(itemTotal + pick([0, 0, 0, 100.01])) / 100 : 5000.55, "", "", {
      term, items, date: pick(dates), session: pick([NOW, NOW, OLD]), isVoided: random() < 0.1,
      ...pick([{ bankName: JAIZ }, { bankName: "Jaiz Bank" }, { bankName: "Access Bank Plc" }, { bankName: "Zenith Bank", paymentMethod: "POS" }, { bankName: "Cash", paymentMethod: "Cash" }, { bankName: "" }]),
    });
  };
  const students = Array.from({ length: 60 }, (_, index) => student(`s${index}`, pick(["JSS 1 A", "JSS 1 B", "JSS 3 A", "SS 2 A"]), Array.from({ length: Math.floor(random() * 6) }, make)));
  const others = Array.from({ length: 40 }, (_, index) => random() < 0.5 ? unlinked(make(), `Payer ${index}`) : unlinked(make(), `Left ${index}`, `OLD/${index}`, "JSS 1 A"));
  const run = (query: ReportQuery) => buildAccountReport(students, school, query, {}, others);
  const total = (query: ReportQuery) => cents(run(query).summary.collectedRevenue);
  const sum = (values: number[]) => values.reduce((all, value) => all + value, 0);

  // Straight from the receipts, without the report code.
  const valid = [...students.flatMap((item) => item.receipts), ...others].filter((item) => !item.isVoided);
  assert.equal(total({}), sum(valid.map((item) => cents(item.amountPaid))));
  assert.equal(total({ bank: JAIZ }), sum(valid.filter((item) => /jai?z/i.test((item.bankName || "").replace("'", ""))).map((item) => cents(item.amountPaid))));
  assert.equal(total({ bank: "Access Bank Plc" }), sum(valid.filter((item) => item.bankName === "Access Bank Plc").map((item) => cents(item.amountPaid))));
  assert.equal(total({ from: "2026-10-01", to: "2026-10-31" }), sum(valid.filter((item) => / Oct /.test(item.date)).map((item) => cents(item.amountPaid))));

  const { banks, feeTypes, classLevels, arms } = run({}).options;
  // Uniform and textbook types are already inside their combined choice.
  const separateFees = feeTypes.filter((name) => !/^(uniform|textbooks) \(/i.test(name));
  let checked = 0;
  for (const term of ["ALL", "1st Term", "2nd Term", "3rd Term", "Whole Session"])
    for (const classLevel of ["ALL", "JSS 1"])
      for (const status of ["ALL", "FULL", "PARTIAL", "UNPAID"])
        for (const [from, to] of [["", ""], ["2026-10-01", "2026-10-31"]]) {
          const base = { term, classLevel, status, from, to };
          for (const fee of ["ALL", "School Fees", "School Uniform", "Hall rent"]) {
            const everyBank = run({ ...base, fee });
            for (const bank of ["ALL", ...banks]) {
              const { summary, rows } = run({ ...base, fee, bank });
              const shown = cents(summary.collectedRevenue);
              assert.equal(sum(rows.map((row) => cents(row.receivedAmount))), shown);
              assert.equal(sum(rows.flatMap((row) => row.receipts.map((item) => cents(item.amount)))), shown);
              const cards = everyBank.summary.bankReconciliation!.filter((card) => bank === "ALL" || card.bankName === bank);
              assert.equal(sum(cards.map((card) => cents(card.totalAmount))), shown);
              assert.equal(sum(cards.map((card) => card.receiptCount)), rows.reduce((count, row) => count + row.receipts.length, 0));
              assert.deepEqual(summary.bankReconciliation, everyBank.summary.bankReconciliation);
              checked++;
            }
          }
          assert.equal(sum(separateFees.map((fee) => total({ ...base, fee }))), total(base));
        }
  assert.ok(checked > 1000);

  for (const bank of ["ALL", ...banks]) {
    assert.equal(sum(["1st Term", "2nd Term", "3rd Term"].map((term) => total({ bank, term }))), total({ bank, term: "Whole Session" }));
    assert.equal(total({ bank, to: "2026-09-30" }) + total({ bank, from: "2026-10-01" }), total({ bank }));
    assert.equal(sum(arms.map((arm) => total({ bank, classLevel: "JSS 1", arm }))), total({ bank, classLevel: "JSS 1" }));
    const outside = sum(others.filter((item) => !item.isVoided && item.regNumber === "N/A").map((item) => total({ bank }) && cents(buildAccountReport([], school, { bank }, {}, [item]).summary.collectedRevenue)));
    assert.equal(sum(classLevels.map((classLevel) => total({ bank, classLevel }))) + outside, total({ bank }));
  }

  // Downloads carry the same money as the screen.
  const report = run({ bank: JAIZ });
  assert.equal(sum(reportExcelRows(report.rows).map((row) => cents(row["Received In Filter (NGN)"]))), cents(report.summary.collectedRevenue));
  const pdf = await createReportPDF({
    students: report.rows, summary: report.summary, school: null, classFilter: "ALL", armFilter: "ALL", bankFilter: JAIZ, statusFilter: "ALL",
    feeFilter: "ALL", term: "ALL", billPeriod: "1st Term", fromDate: "", toDate: "", session: NOW,
  });
  const text = Buffer.from(pdf.output("arraybuffer")).toString("latin1");
  assert.ok(text.includes(report.summary.collectedRevenue.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })));
  assert.ok(text.includes("All terms and sessions"));
});
