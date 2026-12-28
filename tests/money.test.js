const test = require("node:test");
const assert = require("node:assert/strict");
const M = require("../utils/os/money");

process.env.MONEY_ENCRYPTION_KEY = "ab".repeat(32);
const box = require("../utils/os/secretBox");

const t = (date, amount, category, extra = {}) => ({ date, amount, category, name: extra.name || category, merchant: extra.merchant || "", ...extra });

test("categorize: Plaid's categories into ours", () => {
  assert.equal(M.categorize("FOOD_AND_DRINK", "FOOD_AND_DRINK_GROCERIES"), "groceries");
  assert.equal(M.categorize("FOOD_AND_DRINK", "FOOD_AND_DRINK_RESTAURANT"), "dining");
  assert.equal(M.categorize("RENT_AND_UTILITIES", "RENT_AND_UTILITIES_RENT"), "housing");
  assert.equal(M.categorize("RENT_AND_UTILITIES", "RENT_AND_UTILITIES_GAS_AND_ELECTRICITY"), "utilities");
  assert.equal(M.categorize("LOAN_PAYMENTS", "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT"), "transfer", "card payments aren't spending");
  assert.equal(M.categorize("TRANSFER_OUT", "TRANSFER_OUT_SAVINGS"), "savings");
  assert.equal(M.categorize("INCOME", "INCOME_WAGES"), "income");
  assert.equal(M.categorize("", ""), "other");
});

test("categoryOf: your edit beats your rule beats Plaid; the longest rule wins", () => {
  const rules = [{ match: "uber", category: "transport" }, { match: "uber eats", category: "dining" }];
  assert.deepEqual(M.categoryOf({ merchant: "Uber Eats", plaidPrimary: "TRANSPORTATION" }, rules), { category: "dining", source: "rule" });
  assert.deepEqual(M.categoryOf({ merchant: "Uber", plaidPrimary: "TRANSPORTATION" }, rules), { category: "transport", source: "rule" });
  assert.deepEqual(M.categoryOf({ merchant: "Uber", category: "travel", categorySource: "you" }, rules), { category: "travel", source: "you" });
  assert.deepEqual(M.categoryOf({ merchant: "Superuber", plaidPrimary: "TRAVEL" }, rules), { category: "travel", source: "plaid" }, "whole words only");
});

test("monthSummary: income and its sources, spending by category; transfers, savings and pool-paid spending kept apart", () => {
  const txns = [
    t("2026-12-01", -3000, "income", { merchant: "Acme Payroll" }),
    t("2026-12-15", -3000, "income", { merchant: "Acme Payroll" }),
    t("2026-12-10", -250, "income", { merchant: "Side gig" }),
    t("2026-12-01", 1800, "housing"),
    t("2026-12-05", 120, "groceries"),
    t("2026-12-06", -20, "groceries", { name: "refund" }),
    t("2026-12-07", 600, "transfer"),
    t("2026-12-08", 500, "savings"),
    t("2026-12-09", 900, "travel", { pool: "p1" }),
    t("2026-11-30", 50, "dining"),
  ];
  const s = M.monthSummary(txns, "2026-12");
  assert.equal(s.income, 6250);
  assert.deepEqual(s.incomeSources.map((x) => x.name), ["Acme", "Side gig"]);
  assert.equal(s.spent, 1900);
  assert.deepEqual(s.byCategory, { housing: 1800, groceries: 100 });
  assert.equal(s.saved, 500);
  assert.equal(s.fromPools, 900);
  assert.equal(s.net, 3850);
});

test("history, expected income and suggested limits use full months only", () => {
  const txns = [];
  for (const [m, pay] of [["2026-09", 6000], ["2026-10", 6200], ["2026-11", 5800], ["2026-12", 100]]) {
    txns.push(t(`${m}-01`, -pay, "income"));
    txns.push(t(`${m}-03`, 1800, "housing"));
    txns.push(t(`${m}-05`, m === "2026-11" ? 300 : 240, "dining"));
  }
  const h = M.history(txns, "2026-12", 4);
  assert.deepEqual(h.map((x) => x.month), ["2026-09", "2026-10", "2026-11", "2026-12"]);
  assert.equal(M.expectedIncome(h), 6000, "median of Sep–Nov; December isn't over");
  assert.deepEqual(M.suggestLimits(h), { housing: 1800, dining: 260 });
});

test("poolState: the balance carries over; target timing and what's needed by a date", () => {
  const pool = { _id: "p1", name: "Travel", monthly: 200, target: 3000, targetDate: "2027-06", startBalance: 500 };
  const entries = [
    { pool: "p1", month: "2026-10", kind: "fund", amount: 200 },
    { pool: "p1", month: "2026-11", kind: "fund", amount: 200 },
    { pool: "p1", month: "2026-11", kind: "spend", amount: -150 },
    { pool: "p2", month: "2026-12", kind: "fund", amount: 999 },
  ];
  const s = M.poolState(pool, entries, "2026-12");
  assert.equal(s.balance, 750);
  assert.equal(s.dueThisMonth, 200);
  assert.equal(s.toGo, 2250);
  assert.equal(s.reachBy, "2027-11", "12 more months of $200, starting this month");
  assert.equal(s.neededMonthly, 321, "2250 over Dec–Jun (7 months)");
  assert.equal(s.onTrack, false);
  const funded = M.poolState(pool, [...entries, { pool: "p1", month: "2026-12", kind: "fund", amount: 200 }], "2026-12");
  assert.equal(funded.dueThisMonth, 0);
  assert.equal(funded.balance, 950);
});

test("monthPlan: fund the pools, income so far, left to spend after pools, categories over their limit", () => {
  const summary = M.monthSummary([t("2026-12-01", -3000, "income", { merchant: "Acme" }), t("2026-12-02", 1800, "housing"), t("2026-12-09", 420, "dining")], "2026-12");
  const pools = [
    { name: "Travel", monthly: 200, state: { dueThisMonth: 200 } },
    { name: "Emergency fund", monthly: 300, state: { dueThisMonth: 0 } },
  ];
  const p = M.monthPlan({ month: "2026-12", today: "2026-12-10", summary, hist: [summary], budget: { income: 6000, limits: { dining: 400, housing: 1800 } }, pools, uncategorized: 2 });
  const text = p.items.map((i) => i.text).join("\n");
  assert.match(text, /Fund your pools: Travel \$200/);
  assert.match(text, /Income so far: \$3,000 of about \$6,000/);
  assert.equal(p.left, 6000 - 500 - 2220);
  assert.match(text, /Eating out: \$420 of \$400, over by \$20/);
  assert.match(text, /2 transactions in "Other"/);
});

test("secretBox: tokens round-trip and are not stored readable", () => {
  const sealed = box.seal("access-production-abc");
  assert.ok(!sealed.includes("access-production-abc"));
  assert.equal(box.open(sealed), "access-production-abc");
  assert.notEqual(box.seal("x"), box.seal("x"), "a fresh IV each time");
});

test("sourceName turns bank deposit text into an employer name", () => {
  const { sourceName } = require("../utils/os/money");
  assert.equal(sourceName({ name: "PAYROLL PHASE2 TECHNOLOG 2FWU JANE DOE ACH CREDIT" }), "Phase2 Technolog");
  assert.equal(sourceName({ name: "PAYROLL TARGET CORPORATI 4694 JOHN DOE ACH CREDIT" }), "Target");
  assert.equal(sourceName({ name: "WiserShifts LLC Dallas RTP CREDIT" }), "WiserShifts");
  assert.equal(sourceName({ name: "DIRECT DEP ACME INC PPD ID: 123" }), "Acme");
  assert.equal(sourceName({ merchant: "", name: "" }), "Other income");
});
