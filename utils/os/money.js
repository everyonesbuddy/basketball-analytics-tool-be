/**
 * Money: categories from Plaid's, monthly summaries and history, savings
 * pools (envelopes that carry over), and this month's plan. Pure functions.
 *
 * Plaid's sign: a positive amount is money out of the account, negative is
 * money in.
 */

// Our categories. group: income | needs | wants | savings | debt | skip (left out of budgets).
const CATEGORIES = [
  { key: "income", label: "Income", group: "income" },
  { key: "housing", label: "Rent & housing", group: "needs" },
  { key: "utilities", label: "Utilities & phone", group: "needs" },
  { key: "groceries", label: "Groceries", group: "needs" },
  { key: "transport", label: "Transport & gas", group: "needs" },
  { key: "health", label: "Health", group: "needs" },
  { key: "services", label: "Bills & subscriptions", group: "needs" },
  { key: "debt", label: "Loan payments", group: "debt" },
  { key: "dining", label: "Eating out", group: "wants" },
  { key: "shopping", label: "Shopping", group: "wants" },
  { key: "entertainment", label: "Entertainment", group: "wants" },
  { key: "travel", label: "Travel", group: "wants" },
  { key: "personal", label: "Personal care", group: "wants" },
  { key: "home", label: "Home", group: "wants" },
  { key: "giving", label: "Giving & taxes", group: "needs" },
  { key: "fees", label: "Bank fees", group: "wants" },
  { key: "other", label: "Other", group: "wants" },
  { key: "savings", label: "Moved to savings & investing", group: "savings" },
  { key: "transfer", label: "Transfers & card payments", group: "skip" },
];
const BY_KEY = Object.fromEntries(CATEGORIES.map((c) => [c.key, c]));
const SPENDING = CATEGORIES.filter((c) => ["needs", "wants", "debt"].includes(c.group)).map((c) => c.key);

const PRIMARY = {
  INCOME: "income",
  FOOD_AND_DRINK: "dining",
  TRANSPORTATION: "transport",
  GENERAL_MERCHANDISE: "shopping",
  HOME_IMPROVEMENT: "home",
  MEDICAL: "health",
  PERSONAL_CARE: "personal",
  GENERAL_SERVICES: "services",
  ENTERTAINMENT: "entertainment",
  TRAVEL: "travel",
  BANK_FEES: "fees",
  GOVERNMENT_AND_NON_PROFIT: "giving",
  RENT_AND_UTILITIES: "utilities",
  LOAN_PAYMENTS: "debt",
  TRANSFER_IN: "transfer",
  TRANSFER_OUT: "transfer",
};
const DETAILED = {
  FOOD_AND_DRINK_GROCERIES: "groceries",
  RENT_AND_UTILITIES_RENT: "housing",
  LOAN_PAYMENTS_MORTGAGE_PAYMENT: "housing",
  LOAN_PAYMENTS_CREDIT_CARD_PAYMENT: "transfer",
  TRANSFER_OUT_SAVINGS: "savings",
  TRANSFER_OUT_INVESTMENT_AND_RETIREMENT_FUNDS: "savings",
};

/** Our category for a Plaid transaction. */
function categorize(primary, detailed) {
  return DETAILED[detailed] || PRIMARY[primary] || "other";
}

/** Lowercase letters and digits only, for matching merchants to rules. */
const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const payee = (t) => t.merchant || t.name || "";

// Words banks add around a deposit's real source.
const NOISE = new Set(["payroll", "ach", "credit", "deposit", "direct", "dep", "ppd", "ccd", "rtp", "web", "online", "electronic", "edi", "pymt", "payment", "des", "indn", "id", "co", "entry", "descr", "orig", "from"]);
const SUFFIX = /^(llc|inc|corp|corporati|corporation|co|ltd|lp|pllc|company)$/i;
const tidy = (w) => (w === w.toUpperCase() ? w[0] + w.slice(1).toLowerCase() : w);
/**
 * A readable name for where income came from: "PAYROLL TARGET CORPORATI 4694
 * JANE DOE ACH CREDIT" → "Target". Drops bank words, stops at the first
 * reference code (a word starting with a digit) or company suffix.
 */
function sourceName(t) {
  const raw = String(payee(t) || "").trim();
  if (!raw) return "Other income";
  const out = [];
  for (const w of raw.replace(/[,*#:;/]+/g, " ").split(/\s+/).filter(Boolean)) {
    if (/^\d/.test(w)) break;
    if (SUFFIX.test(w) && out.length) break;
    if (NOISE.has(w.toLowerCase())) continue;
    out.push(tidy(w));
    if (out.length === 3) break;
  }
  return out.length ? out.join(" ") : raw.slice(0, 30);
}

/** The rule whose text appears in the merchant or description (longest match wins). */
function ruleFor(t, rules) {
  const hay = ` ${norm(t.merchant)} ${norm(t.name)} `;
  let best = null;
  for (const r of rules || []) {
    const m = norm(r.match);
    if (m && hay.includes(` ${m} `) && (!best || m.length > norm(best.match).length)) best = r;
  }
  return best;
}

/** The category a transaction should have now: your edit, else your rule, else Plaid's. */
function categoryOf(t, rules) {
  if (t.categorySource === "you" && t.category) return { category: t.category, source: "you" };
  const r = ruleFor(t, rules);
  if (r) return { category: r.category, source: "rule" };
  return { category: categorize(t.plaidPrimary, t.plaidDetailed), source: "plaid" };
}

// ── Months ───────────────────────────────────────────────────────────────

const monthOf = (date) => String(date).slice(0, 7);
function addMonths(month, n) {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}
const monthLabel = (month) => new Date(`${month}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
const daysIn = (month) => new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7), 0)).getUTCDate();
const r2 = (n) => Math.round(n * 100) / 100;
const r0 = (n) => Math.round(n);

/**
 * One month's money: income (and where it came from), spending by category,
 * money moved to savings, and spending paid from pools (not counted against
 * the budget). Transactions in hidden accounts are left out by the caller.
 */
function monthSummary(txns, month) {
  const byCategory = {};
  const sources = {};
  let income = 0;
  let spent = 0;
  let saved = 0;
  let fromPools = 0;
  let count = 0;
  for (const t of txns) {
    if (monthOf(t.date) !== month) continue;
    count += 1;
    const cat = t.category || "other";
    const group = BY_KEY[cat]?.group || "wants";
    if (t.pool) {
      fromPools += t.amount;
      continue;
    }
    if (group === "skip") continue;
    if (group === "income") {
      income += -t.amount;
      const who = sourceName(t);
      sources[who] = sources[who] || { amount: 0, count: 0 };
      sources[who].amount += -t.amount;
      sources[who].count += 1;
      continue;
    }
    if (group === "savings") {
      saved += t.amount;
      continue;
    }
    spent += t.amount;
    byCategory[cat] = (byCategory[cat] || 0) + t.amount;
  }
  return {
    month,
    income: r2(income),
    spent: r2(spent),
    saved: r2(saved),
    fromPools: r2(fromPools),
    net: r2(income - spent - saved),
    byCategory: Object.fromEntries(Object.entries(byCategory).map(([k, v]) => [k, r2(v)])),
    incomeSources: Object.entries(sources)
      .map(([name, x]) => ({ name, amount: r2(x.amount), count: x.count }))
      .filter((s) => s.amount > 0)
      .sort((a, b) => b.amount - a.amount),
    count,
  };
}

/** The last `n` months, oldest first, ending with `month`. */
function history(txns, month, n = 12) {
  return Array.from({ length: n }, (_, i) => monthSummary(txns, addMonths(month, i - n + 1)));
}

/** Median of the last 3 full months with income (the month in progress isn't counted). */
function expectedIncome(hist) {
  const full = hist.slice(0, -1).filter((h) => h.income > 0).slice(-3).map((h) => h.income).sort((a, b) => a - b);
  if (!full.length) return null;
  return r0(full[Math.floor((full.length - 1) / 2)]);
}

/** A suggested limit per category: the average of the last 3 full months, rounded up to $10. */
function suggestLimits(hist) {
  const full = hist.slice(0, -1).slice(-3).filter((h) => h.count);
  if (!full.length) return {};
  const out = {};
  for (const k of SPENDING) {
    const avg = full.reduce((s, h) => s + (h.byCategory[k] || 0), 0) / full.length;
    if (avg >= 5) out[k] = Math.ceil(avg / 10) * 10;
  }
  return out;
}

// ── Savings pools ────────────────────────────────────────────────────────

/**
 * Where a pool stands: its balance (starting amount plus everything in and
 * out), what went in this month, and how long until its target at the
 * current monthly amount, or what a month it needs to hit its date.
 */
function poolState(pool, entries, month) {
  const mine = entries.filter((e) => String(e.pool) === String(pool._id));
  const balance = r2((pool.startBalance || 0) + mine.reduce((s, e) => s + e.amount, 0));
  const fundedThisMonth = r2(mine.filter((e) => e.month === month && e.kind === "fund").reduce((s, e) => s + e.amount, 0));
  const spentThisMonth = r2(-mine.filter((e) => e.month === month && e.kind === "spend").reduce((s, e) => s + e.amount, 0));
  const fundedTotal = r2(mine.filter((e) => e.kind === "fund").reduce((s, e) => s + e.amount, 0));
  const spentTotal = r2(-mine.filter((e) => e.kind === "spend").reduce((s, e) => s + e.amount, 0));
  const target = pool.target || null;
  const toGo = target ? Math.max(0, r2(target - balance)) : null;
  const monthsToTarget = target && pool.monthly > 0 ? Math.ceil(toGo / pool.monthly) : null;
  let neededMonthly = null;
  if (target && pool.targetDate && /^\d{4}-\d{2}$/.test(pool.targetDate)) {
    const [y1, m1] = month.split("-").map(Number);
    const [y2, m2] = pool.targetDate.split("-").map(Number);
    const monthsLeft = Math.max(1, (y2 - y1) * 12 + (m2 - m1) + (fundedThisMonth >= pool.monthly ? 0 : 1));
    neededMonthly = r0(toGo / monthsLeft);
  }
  return {
    balance,
    fundedThisMonth,
    spentThisMonth,
    fundedTotal,
    spentTotal,
    dueThisMonth: r2(Math.max(0, (pool.monthly || 0) - fundedThisMonth)),
    progress: target ? Math.min(1, r2(balance / target)) : null,
    toGo,
    reachBy: monthsToTarget !== null ? addMonths(month, monthsToTarget - (fundedThisMonth >= pool.monthly ? 0 : 1)) : null,
    neededMonthly,
    onTrack: neededMonthly === null ? null : (pool.monthly || 0) >= neededMonthly,
  };
}

const STARTER_POOLS = [
  { name: "Emergency fund", kind: "emergency", monthly: 0, order: 0 },
  { name: "Travel", kind: "travel", monthly: 0, order: 1 },
  { name: "Experiences", kind: "experiences", monthly: 0, order: 2 },
  { name: "Investing", kind: "investing", monthly: 0, order: 3 },
];

// ── This month ───────────────────────────────────────────────────────────

const money = (n) => `$${Math.round(Math.abs(n)).toLocaleString("en-US")}`;

/**
 * The plan for the month: fund the pools, what's come in, what's left to
 * spend after savings, categories over or near their limit, rent, and loose
 * ends (uncategorized transactions, banks that need signing in again).
 */
function monthPlan({ month, today, summary, hist, budget, pools, uncategorized = 0, relink = [], autoFund = false }) {
  const expected = budget?.income ?? expectedIncome(hist);
  const poolMonthly = pools.reduce((s, p) => s + (p.monthly || 0), 0);
  const due = pools.filter((p) => p.state.dueThisMonth > 0);
  const day = Number(today.slice(8, 10));
  const daysLeft = daysIn(month) - day + 1;
  // Plan on what's expected, or on what's actually come in once that's more.
  const basis = expected !== null ? Math.max(expected, summary.income) : null;
  const left = basis !== null ? r2(basis - poolMonthly - summary.spent) : null;
  const items = [];

  for (const b of relink) items.push({ kind: "warn", text: `${b} needs you to sign in again before it can sync.` });
  if (due.length && autoFund)
    items.push({
      kind: "todo",
      text: `Move ${money(due.reduce((s, p) => s + p.state.dueThisMonth, 0))} more to savings this month; it's split across your pools automatically (${due.map((p) => `${p.name} ${money(p.state.dueThisMonth)}`).join(", ")}).`,
    });
  else if (due.length)
    items.push({
      kind: "todo",
      text: `Fund your pools: ${due.map((p) => `${p.name} ${money(p.state.dueThisMonth)}`).join(", ")} (${money(due.reduce((s, p) => s + p.state.dueThisMonth, 0))}). Move it to savings, then mark it funded.`,
    });
  else if (pools.length && poolMonthly > 0) items.push({ kind: "done", text: `Pools funded for ${monthLabel(month)}: ${money(poolMonthly)} set aside.` });
  else if (!pools.length) items.push({ kind: "todo", text: "Set up your savings pools (travel, experiences, emergency fund, investing) with a monthly amount for each." });

  if (expected !== null)
    items.push({
      kind: summary.income >= expected ? "done" : "info",
      text: `Income so far: ${money(summary.income)} of about ${money(expected)} expected${summary.incomeSources.length ? ` (${summary.incomeSources.map((s) => `${s.name}${s.count > 1 ? ` ×${s.count}` : ""} ${money(s.amount)}`).join(", ")})` : ""}.`,
    });

  const rentLimit = budget?.limits?.housing;
  const rentPaid = summary.byCategory.housing || 0;
  if (rentLimit && rentPaid < rentLimit * 0.9) items.push({ kind: "info", text: `Rent & housing: ${money(rentPaid)} paid so far of ${money(rentLimit)}.` });

  if (left !== null)
    items.push({
      kind: left >= 0 ? "info" : "warn",
      text:
        left >= 0
          ? `Left to spend this month after your pools: ${money(left)}, about ${money(left / daysLeft)} a day for the next ${daysLeft} days.`
          : `You've spent ${money(-left)} more than ${summary.income > (expected || 0) ? "came in" : "your expected income"}${poolMonthly > 0 ? " after pools" : ""} this month.`,
    });

  const limits = budget?.limits || {};
  const share = day / daysIn(month);
  for (const [k, limit] of Object.entries(limits)) {
    const spent = summary.byCategory[k] || 0;
    if (!limit) continue;
    if (spent > limit) items.push({ kind: "warn", text: `${BY_KEY[k]?.label || k}: ${money(spent)} of ${money(limit)}, over by ${money(spent - limit)}.` });
    else if (k !== "housing" && spent > limit * 0.85 && share < 0.8) items.push({ kind: "warn", text: `${BY_KEY[k]?.label || k}: ${money(spent)} of ${money(limit)} already, with ${daysLeft} days to go.` });
  }
  if (uncategorized) items.push({ kind: "todo", text: `${uncategorized} transaction${uncategorized === 1 ? "" : "s"} in "Other": give them a category so the budget is right.` });
  return { expected, poolMonthly: r2(poolMonthly), left, daysLeft, items };
}

module.exports = {
  CATEGORIES,
  BY_KEY,
  SPENDING,
  categorize,
  norm,
  payee,
  sourceName,
  ruleFor,
  categoryOf,
  monthOf,
  addMonths,
  monthLabel,
  daysIn,
  monthSummary,
  history,
  expectedIncome,
  suggestLimits,
  poolState,
  STARTER_POOLS,
  monthPlan,
};
