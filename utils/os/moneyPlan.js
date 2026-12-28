/**
 * The money plan: how income should split between needs, wants and savings,
 * and how savings should split across the pools, worked out from your own
 * history; and splitting each transfer to savings across the pools so they
 * fill on their own. Pure functions.
 */
const M = require("./money");

const r0 = (n) => Math.round(n);
const r2 = (n) => Math.round(n * 100) / 100;
const pct = (part, whole) => (whole > 0 ? (part / whole) * 100 : 0);
const money = (n) => `$${Math.round(Math.abs(n)).toLocaleString("en-US")}`;
const NEEDS = new Set(M.CATEGORIES.filter((c) => c.group === "needs" || c.group === "debt").map((c) => c.key));

/**
 * Your real pattern over the last `n` full months that had income (the month
 * in progress isn't counted): monthly averages and each as a share of income.
 * Loan payments count as needs. Spending paid from a pool isn't counted.
 */
function baseline(hist, n = 6) {
  const months = hist.slice(0, -1).filter((h) => h.income > 0).slice(-n);
  if (!months.length) return null;
  const avg = (f) => months.reduce((s, h) => s + f(h), 0) / months.length;
  const needsOf = (h) => Object.entries(h.byCategory).reduce((s, [k, v]) => s + (NEEDS.has(k) ? v : 0), 0);
  const income = avg((h) => h.income);
  const needs = avg(needsOf);
  const wants = avg((h) => h.spent - needsOf(h));
  const saved = avg((h) => h.saved);
  const left = income - needs - wants - saved;
  const byCategory = {};
  for (const k of M.SPENDING) {
    const v = avg((h) => h.byCategory[k] || 0);
    if (v >= 1) byCategory[k] = r0(v);
  }
  return {
    months: months.length,
    from: months[0].month,
    to: months[months.length - 1].month,
    income: r0(income),
    needs: r0(needs),
    wants: r0(wants),
    saved: r0(saved),
    left: r0(left),
    pct: { needs: r0(pct(needs, income)), wants: r0(pct(wants, income)), savings: r0(pct(saved, income)), left: r0(pct(left, income)) },
    byCategory,
  };
}

/**
 * The split I'd recommend, starting from the usual 50/30/20 guide but bent to
 * what's real: needs (rent, bills, groceries, loans) stay where they are
 * because they don't change quickly; wants are capped at 30%; savings get the
 * rest except a 5% cushion, and never less than 10% if wants can give it up.
 */
function recommendSplit(base, income = base?.income) {
  if (!base) return null;
  const why = [];
  const needs = Math.min(100, Math.ceil(pct(base.needs, base.income)));
  let wants = Math.min(Math.ceil(pct(base.wants, base.income)), 30);
  const cushion = needs + wants <= 90 ? 5 : 0;
  let savings = 100 - needs - wants - cushion;
  if (savings < 10) {
    const give = Math.min(10 - savings, Math.max(0, wants - 10));
    wants -= give;
    savings += give;
  }
  savings = Math.max(0, savings);
  const realWants = r0(pct(base.wants, base.income));

  if (needs <= 50) why.push(`Needs (rent, bills, groceries, loans) take ${needs}% of your income: inside the usual 50% guide.`);
  else why.push(`Needs take ${needs}% of your income, above the usual 50% guide. They're kept as they are here because rent and bills don't change quickly; lowering them is what frees the most.`);
  if (realWants > wants) why.push(`Wants are at ${realWants}% now; this plan brings them to ${wants}% (about ${money(((realWants - wants) / 100) * income)} a month less), mostly from eating out and shopping.`);
  else why.push(`Wants stay at ${wants}%, what you actually spend.`);
  if (savings >= 20) why.push(`Savings go to ${savings}%${savings > 20 ? ", above the usual 20%, because that money is otherwise left unspent in checking" : ""}.`);
  else why.push(`Savings come to ${savings}%. The usual aim is 20%; you'd get there by trimming needs or wants by ${money(((20 - savings) / 100) * income)} a month.`);
  if (cushion) why.push(`5% (${money(income * 0.05)} a month) stays in checking as a cushion for months that run high.`);
  return { needs, wants, savings, cushion: 100 - needs - wants - savings, why };
}

// Weights for pools without a target date, once the emergency fund has its share.
const WEIGHT = { investing: 4, home: 2, car: 2, travel: 2, experiences: 1, gifts: 1, other: 1, emergency: 1 };

/** Whole percents that add up to exactly 100 (largest remainder). */
function toHundred(raw) {
  const keys = Object.keys(raw);
  const total = keys.reduce((s, k) => s + raw[k], 0);
  if (!keys.length || total <= 0) return Object.fromEntries(keys.map((k) => [k, 0]));
  const exact = keys.map((k) => ({ k, v: (raw[k] / total) * 100 }));
  const out = Object.fromEntries(exact.map((e) => [e.k, Math.floor(e.v)]));
  let rest = 100 - Object.values(out).reduce((a, b) => a + b, 0);
  for (const e of exact.sort((a, b) => b.v - Math.floor(b.v) - (a.v - Math.floor(a.v)))) {
    if (rest <= 0) break;
    out[e.k] += 1;
    rest -= 1;
  }
  return out;
}

const monthsBetween = (a, b) => {
  const [y1, m1] = a.split("-").map(Number);
  const [y2, m2] = b.split("-").map(Number);
  return (y2 - y1) * 12 + (m2 - m1);
};

/**
 * How savings should split across the pools. Emergency fund first, by how
 * many months of needs it covers (aim: 6); then pools with a target date get
 * what they need to make it; the rest is weighted towards investing. Pools
 * that already hit their target get nothing.
 */
function recommendShares(pools, { monthlySavings, monthlyNeeds, month }) {
  if (!pools.length) return { shares: {}, why: {}, emergencyTarget: null };
  const raw = {};
  const why = {};
  let left = 100;
  const emergencyTarget = monthlyNeeds > 0 ? Math.ceil((monthlyNeeds * 6) / 500) * 500 : null;

  const emergency = pools.filter((p) => p.kind === "emergency");
  const eBal = emergency.reduce((s, p) => s + p.state.balance, 0);
  const cover = monthlyNeeds > 0 ? eBal / monthlyNeeds : null;
  if (emergency.length) {
    const eTarget = emergency.reduce((s, p) => s + (p.target || 0), 0) || emergencyTarget;
    let share;
    if (eTarget && eBal >= eTarget) share = 0;
    else if (cover === null) share = 30;
    else if (cover < 1) share = 50;
    else if (cover < 3) share = 40;
    else if (cover < 6) share = 25;
    else share = 0;
    for (const p of emergency) {
      raw[p._id] = share / emergency.length;
      why[p._id] =
        share === 0
          ? `Already covers ${cover !== null ? cover.toFixed(1) : "enough"} months of needs: it can rest while the others grow.`
          : `Covers ${cover !== null ? cover.toFixed(1) : "?"} months of needs (${money(monthlyNeeds)} a month). The aim is 6 months${eTarget ? `, ${money(eTarget)}` : ""}, so it comes first.`;
    }
    left -= share;
  }

  const rest = pools.filter((p) => p.kind !== "emergency");
  const reached = rest.filter((p) => p.target && p.state.balance >= p.target);
  for (const p of reached) {
    raw[p._id] = 0;
    why[p._id] = `Target of ${money(p.target)} reached.`;
  }
  const open = rest.filter((p) => !reached.includes(p));
  const dated = open.filter((p) => p.target && /^\d{4}-\d{2}$/.test(p.targetDate || ""));
  const need = Object.fromEntries(dated.map((p) => [p._id, Math.max(0, p.target - p.state.balance) / Math.max(1, monthsBetween(month, p.targetDate))]));
  const needPct = Object.fromEntries(dated.map((p) => [p._id, monthlySavings > 0 ? pct(need[p._id], monthlySavings) : 0]));
  const needTotal = Object.values(needPct).reduce((a, b) => a + b, 0);
  const room = open.length > dated.length ? left * 0.7 : left;
  const scale = needTotal > room ? room / needTotal : 1;
  for (const p of dated) {
    raw[p._id] = needPct[p._id] * scale;
    why[p._id] =
      scale < 1
        ? `Needs ${money(need[p._id])} a month to reach ${money(p.target)} by ${M.monthLabel(p.targetDate)}; there isn't room for all the dates, so it gets part of that. Push the date out or save more to make it.`
        : `Gets the ${money(need[p._id])} a month it needs to reach ${money(p.target)} by ${M.monthLabel(p.targetDate)}.`;
    left -= raw[p._id];
  }
  const free = open.filter((p) => !dated.includes(p));
  const wTotal = free.reduce((s, p) => s + (WEIGHT[p.kind] || 1), 0);
  for (const p of free) {
    raw[p._id] = wTotal ? (left * (WEIGHT[p.kind] || 1)) / wTotal : 0;
    why[p._id] =
      p.kind === "investing"
        ? "Gets the biggest share of what's left: money invested early has the longest to grow."
        : p.target
          ? `Splits what's left with the others; add a date to its ${money(p.target)} target to get a set amount.`
          : "Splits what's left with the others; no target, so it just keeps growing.";
  }
  // Everything is spoken for but money is left (every pool at target): give it to investing, else the emergency fund.
  const sum = Object.values(raw).reduce((a, b) => a + b, 0);
  if (sum < 99.5) {
    const sink = pools.find((p) => p.kind === "investing") || emergency[0] || pools[0];
    raw[sink._id] = (raw[sink._id] || 0) + (100 - sum);
  }
  return { shares: toHundred(raw), why, emergencyTarget, cover: cover === null ? null : r2(cover) };
}

/** Shares for the pools that still exist, scaled to add up to 100. */
function cleanShares(shares, pools) {
  const raw = Object.fromEntries(pools.map((p) => [String(p._id), Math.max(0, Number(shares?.[String(p._id)]) || 0)]));
  return toHundred(raw);
}

/** What goes to each pool a month, in dollars, from a monthly savings amount and shares (cents; the remainder goes to the biggest share). */
function splitAmount(total, shares) {
  const keys = Object.keys(shares).filter((k) => shares[k] > 0);
  if (!keys.length || !(total > 0)) return {};
  const cents = Math.round(total * 100);
  const out = Object.fromEntries(keys.map((k) => [k, Math.floor((cents * shares[k]) / 100)]));
  const top = keys.sort((a, b) => shares[b] - shares[a])[0];
  out[top] += cents - Object.values(out).reduce((a, b) => a + b, 0);
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v / 100]));
}

/**
 * Transfers out of checking that went into one of your own savings or
 * investment accounts: a payment out matched by the same amount arriving in
 * that account within 3 days. Plaid often labels these as plain transfers.
 */
function savingsTransfers(txns, accounts) {
  const saveAcct = new Set(accounts.filter((a) => (a.type === "depository" && /saving|money market|cd|hsa/.test(a.subtype || "")) || a.type === "investment" || a.type === "brokerage").map((a) => a.accountId));
  if (!saveAcct.size) return [];
  const ins = txns.filter((t) => saveAcct.has(t.accountId) && t.amount < 0 && !t.pending);
  const used = new Set();
  const out = [];
  for (const t of txns) {
    if (t.pending || t.amount <= 0 || saveAcct.has(t.accountId) || t.category !== "transfer" || t.categorySource !== "plaid") continue;
    const day = Date.parse(t.date);
    const m = ins.find((i) => !used.has(i.txnId) && Math.abs(-i.amount - t.amount) < 0.005 && Math.abs(Date.parse(i.date) - day) <= 3 * 86400000);
    if (m) {
      used.add(m.txnId);
      out.push(t.txnId);
    }
  }
  return out;
}

module.exports = { baseline, recommendSplit, recommendShares, cleanShares, splitAmount, savingsTransfers, toHundred };
