const test = require("node:test");
const assert = require("node:assert/strict");
const P = require("../utils/os/moneyPlan");

const month = (m, { income = 5000, rent = 1800, groceries = 500, dining = 600, shopping = 400, saved = 300 } = {}) => ({
  month: m,
  income,
  spent: rent + groceries + dining + shopping,
  saved,
  byCategory: { housing: rent, groceries, dining, shopping },
});
const hist = ["2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"].map((m) => month(m));
const pool = (id, kind, balance, extra = {}) => ({ _id: id, kind, name: kind, monthly: 0, state: { balance }, ...extra });

test("baseline averages full months and splits needs from wants", () => {
  const b = P.baseline(hist, 6);
  assert.equal(b.months, 5); // the month in progress isn't counted
  assert.equal(b.income, 5000);
  assert.equal(b.needs, 2300);
  assert.equal(b.wants, 1000);
  assert.equal(b.saved, 300);
  assert.deepEqual(b.pct, { needs: 46, wants: 20, savings: 6, transfers: 0, left: 28 });
  assert.equal(P.baseline([month("2026-12")]), null);
});

test("recommendSplit keeps needs, caps wants at 30, saves the rest minus a cushion", () => {
  const r = P.recommendSplit(P.baseline(hist));
  assert.deepEqual([r.needs, r.wants, r.savings, r.cushion], [46, 20, 29, 5]);
  const heavy = P.recommendSplit(P.baseline(["a", "b", "c"].map((m) => month(`2026-0${"123".indexOf(m) + 1}`, { rent: 3000, groceries: 700, dining: 900, shopping: 300 })).concat([month("2026-04")])));
  // needs 74%, wants 24% → savings pushed to 10% by trimming wants
  assert.equal(heavy.needs, 74);
  assert.equal(heavy.savings, 10);
  assert.equal(heavy.wants, 16);
  assert.ok(heavy.why.some((w) => /above the usual 50%/.test(w)));
});

test("recommendShares puts the emergency fund first, then dated targets, then investing", () => {
  const pools = [pool("e", "emergency", 2000), pool("t", "travel", 500, { target: 2900, targetDate: "2027-12" }), pool("i", "investing", 0), pool("x", "experiences", 0)];
  const r = P.recommendShares(pools, { monthlySavings: 1000, monthlyNeeds: 2300, month: "2026-12" });
  const total = Object.values(r.shares).reduce((a, b) => a + b, 0);
  assert.equal(total, 100);
  assert.equal(r.shares.e, 50); // under 1 month of cover
  assert.equal(r.shares.t, 20); // $2,400 over 12 months = $200 of $1,000
  assert.ok(r.shares.i > r.shares.x);
  assert.equal(r.emergencyTarget, 14000);
  // A full emergency fund rests.
  const full = P.recommendShares([pool("e", "emergency", 15000), pool("i", "investing", 0)], { monthlySavings: 1000, monthlyNeeds: 2300, month: "2026-12" });
  assert.deepEqual(full.shares, { e: 0, i: 100 });
});

test("splitAmount and cleanShares add up exactly", () => {
  const s = P.splitAmount(100, { a: 33, b: 33, c: 34 });
  assert.equal(Math.round((s.a + s.b + s.c) * 100), 10000);
  assert.deepEqual(P.cleanShares({ a: 1, b: 1, gone: 5 }, [{ _id: "a" }, { _id: "b" }, { _id: "c" }]), { a: 50, b: 50, c: 0 });
  assert.deepEqual(P.splitAmount(0, { a: 100 }), {});
});

test("savingsTransfers matches a checking payment to the same amount landing in savings", () => {
  const accounts = [{ accountId: "chk", type: "depository", subtype: "checking" }, { accountId: "sav", type: "depository", subtype: "savings" }];
  const txns = [
    { txnId: "out", accountId: "chk", date: "2026-12-05", amount: 500, category: "transfer", categorySource: "plaid" },
    { txnId: "in", accountId: "sav", date: "2026-12-06", amount: -500, category: "transfer", categorySource: "plaid" },
    { txnId: "card", accountId: "chk", date: "2026-12-05", amount: 300, category: "transfer", categorySource: "plaid" },
    { txnId: "mine", accountId: "chk", date: "2026-12-05", amount: 500, category: "transfer", categorySource: "you" },
  ];
  assert.deepEqual(P.savingsTransfers(txns, accounts), ["out"]);
});

test("baseline lists each category by month with top places, and follows your needs/wants moves", () => {
  const txns = [
    { date: "2026-10-03", amount: 90, category: "dining", merchant: "Chipotle" },
    { date: "2026-10-09", amount: 30, category: "dining", merchant: "Starbucks" },
    { date: "2026-11-04", amount: 60, category: "dining", merchant: "Chipotle", pool: "p1" },
  ];
  const b = P.baseline(hist, 6, { txns });
  const dining = b.categories.find((c) => c.key === "dining");
  assert.equal(dining.group, "wants");
  assert.equal(dining.months.length, 5);
  assert.equal(dining.top[0].name, "Chipotle");
  assert.equal(b.perMonth[0].left, 5000 - 2300 - 1000 - 300);
  const moved = P.baseline(hist, 6, { groups: { shopping: "needs" } });
  assert.equal(moved.needs, 2700);
  assert.equal(moved.categories.find((c) => c.key === "shopping").moved, true);
  assert.equal(P.groupOf("debt"), "needs");
});

test("transfers out are shown apart, and the recommendation leaves room for them", () => {
  // Like Nov: $6,331 in, $4,235 needs, $2,170 wants, $720 sent by Zelle.
  const h = ["2026-09", "2026-10", "2026-11", "2026-12"].map((m) => month(m, { income: 6331, rent: 2200, groceries: 2035, dining: 1170, shopping: 1000, saved: 0 }));
  const txns = ["2026-09", "2026-10", "2026-11"].map((m) => ({ date: `${m}-10`, amount: 720, category: "transfer", name: "Zelle payment to Sam" }));
  txns.push({ date: "2026-11-12", amount: 900, category: "transfer", name: "Payment to Chase card", plaidDetailed: "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT" });
  const b = P.baseline(h, 6, { txns });
  const nov = b.perMonth[2];
  assert.equal(nov.left, -74);
  assert.equal(nov.transfers, 720);
  assert.equal(nov.cash, -794); // came out of the balance
  assert.equal(b.notCounted.cardPayments.average, 300);
  const r = P.recommendSplit(b);
  assert.equal(r.transfers, 12);
  assert.equal(r.needs + r.wants + r.savings + r.transfers + r.cushion, 100);
  assert.ok(r.why.some((w) => /comes out of your existing balance/.test(w)));
});
