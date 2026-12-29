/**
 * Money: banks connected through Plaid (read-only), the monthly budget,
 * spending history, and savings pools that carry over month to month.
 * Everything is scoped to the signed-in owner.
 */
const mongoose = require("mongoose");
const plaid = require("../services/os/plaid");
const box = require("../utils/os/secretBox");
const M = require("../utils/os/money");
const P = require("../utils/os/moneyPlan");
const { localParts } = require("../utils/os/plan");
const { BankItem, BankAccount, BankTxn, MoneyRule, MoneyBudget, SavingsPool, PoolEntry } = require("../models/moneyModels");

const fail = (res, status, message, extra = {}) => res.status(status).json({ success: false, error: { message, ...extra } });
const isId = (v) => mongoose.Types.ObjectId.isValid(String(v || ""));
const str = (v, max) => String(v ?? "").trim().slice(0, max);
const amount = (v) => {
  const n = Math.round(Number(v) * 100) / 100;
  return Number.isFinite(n) ? n : null;
};
const today = () => localParts(new Date()).date;
const thisMonth = () => today().slice(0, 7);
const okMonth = (m) => (/^\d{4}-\d{2}$/.test(String(m || "")) ? m : thisMonth());

/** Plaid failures as a plain message; a bank that needs signing in again is marked so the page can offer to fix it. */
function plaidFail(res, err) {
  if (err instanceof plaid.PlaidError) return fail(res, err.status, err.message, { code: err.code });
  throw err;
}

// ── Connecting banks ─────────────────────────────────────────────────────

const accountView = (a) => ({
  accountId: a.accountId,
  itemId: a.itemId,
  name: a.nickname || a.name,
  officialName: a.officialName,
  mask: a.mask,
  type: a.type,
  subtype: a.subtype,
  current: a.current,
  available: a.available,
  limit: a.limit,
  hidden: a.hidden,
  nickname: a.nickname,
});

/** Whether banks can be connected, and every connected bank with its accounts. */
exports.status = async (req, res) => {
  const [items, accounts] = await Promise.all([BankItem.find({ owner: req.user.id }).sort({ createdAt: 1 }).lean(), BankAccount.find({ owner: req.user.id }).lean()]);
  return res.json({
    success: true,
    ready: plaid.configured() && box.ready(),
    missing: [!process.env.PLAID_CLIENT_ID && "PLAID_CLIENT_ID", !process.env.PLAID_SECRET && "PLAID_SECRET", !process.env.PLAID_ENV && "PLAID_ENV", !box.ready() && "MONEY_ENCRYPTION_KEY"].filter(Boolean),
    env: plaid.env(),
    banks: items.map((i) => ({
      _id: i._id,
      institution: i.institution || "Bank",
      status: i.status,
      error: i.error,
      lastSyncedAt: i.lastSyncedAt,
      accounts: accounts.filter((a) => a.itemId === i.itemId).map(accountView),
    })),
  });
};

/** POST /money/link-token { bankId? } — opens Plaid Link (with bankId: sign in again to fix a connection). */
exports.linkToken = async (req, res) => {
  if (!box.ready()) return fail(res, 503, "Set MONEY_ENCRYPTION_KEY on the server before connecting a bank.");
  let accessToken;
  if (req.body?.bankId) {
    if (!isId(req.body.bankId)) return fail(res, 404, "Bank not found");
    const item = await BankItem.findOne({ _id: req.body.bankId, owner: req.user.id }).select("+accessToken");
    if (!item) return fail(res, 404, "Bank not found");
    accessToken = box.open(item.accessToken);
  }
  try {
    const r = await plaid.linkToken(req.user.id, { accessToken });
    return res.json({ success: true, linkToken: r.link_token, expiration: r.expiration });
  } catch (err) {
    return plaidFail(res, err);
  }
};

/** POST /money/exchange { publicToken } — after Plaid Link: store the bank (token encrypted), load accounts and transactions. */
exports.exchange = async (req, res) => {
  const publicToken = str(req.body?.publicToken, 300);
  if (!publicToken) return fail(res, 400, "Missing the token from Plaid.");
  if (!box.ready()) return fail(res, 503, "Set MONEY_ENCRYPTION_KEY on the server before connecting a bank.");
  try {
    const ex = await plaid.exchange(publicToken);
    let item = await BankItem.findOne({ itemId: ex.item_id });
    if (item && String(item.owner) !== String(req.user.id)) return fail(res, 409, "That bank is connected to another account.");
    if (!item) item = new BankItem({ owner: req.user.id, itemId: ex.item_id });
    item.accessToken = box.seal(ex.access_token);
    item.status = "ok";
    item.error = "";
    await item.save();
    await syncItem(item._id).catch((err) => console.error("First bank sync failed:", err.message));
    return exports.status(req, res);
  } catch (err) {
    return plaidFail(res, err);
  }
};

/** Mark a connection as needing sign-in when Plaid says so; other errors are kept as text. */
async function markError(item, err) {
  const relink = ["ITEM_LOGIN_REQUIRED", "PENDING_EXPIRATION", "PENDING_DISCONNECT", "INVALID_CREDENTIALS"].includes(err.code);
  item.status = relink ? "relink" : "error";
  item.error = err.message;
  await item.save();
}

/** Copy one Plaid transaction into ours (keeping your category, pool and note if you set them). */
function txnFields(t) {
  const pfc = t.personal_finance_category || {};
  return {
    accountId: t.account_id,
    date: t.date,
    name: t.name || "",
    merchant: t.merchant_name || t.counterparties?.[0]?.name || "",
    amount: t.amount,
    pending: Boolean(t.pending),
    plaidPrimary: pfc.primary || "",
    plaidDetailed: pfc.detailed || "",
  };
}

/** Sync one bank: balances, then every transaction change since last time. */
async function syncItem(itemDocId) {
  const item = await BankItem.findById(itemDocId).select("+accessToken +cursor");
  if (!item) return null;
  const owner = item.owner;
  const token = box.open(item.accessToken);
  try {
    const acc = await plaid.accounts(token);
    if (!item.institution && acc.item?.institution_id) {
      item.institutionId = acc.item.institution_id;
      item.institution = await plaid.institution(acc.item.institution_id).then((i) => i.name).catch(() => "");
    }
    for (const a of acc.accounts || [])
      await BankAccount.updateOne(
        { accountId: a.account_id },
        {
          $set: { owner, itemId: item.itemId, name: a.name || "", officialName: a.official_name || "", mask: a.mask || "", type: a.type || "", subtype: a.subtype || "", current: a.balances?.current ?? null, available: a.balances?.available ?? null, limit: a.balances?.limit ?? null, currency: a.balances?.iso_currency_code || "USD" },
        },
        { upsert: true },
      );

    const ch = await plaid.syncTransactions(token, item.cursor);
    const rules = await MoneyRule.find({ owner }).lean();
    const known = new Map((await BankTxn.find({ owner, txnId: { $in: [...ch.added, ...ch.modified].flatMap((t) => [t.transaction_id, t.pending_transaction_id]).filter(Boolean) } }).lean()).map((t) => [t.txnId, t]));
    for (const t of [...ch.added, ...ch.modified]) {
      const base = txnFields(t);
      // A posted transaction replaces its pending one: carry over what you set on it.
      const prev = known.get(t.transaction_id) || (t.pending_transaction_id ? known.get(t.pending_transaction_id) : null);
      const mine = prev && prev.categorySource === "you" ? { category: prev.category, categorySource: "you" } : (({ category, source }) => ({ category, categorySource: source }))(M.categoryOf(base, rules));
      const keep = prev ? { pool: prev.pool || null, note: prev.note || "" } : {};
      await BankTxn.updateOne({ txnId: t.transaction_id }, { $set: { owner, ...base, ...mine, ...keep } }, { upsert: true });
      if (prev && prev.txnId !== t.transaction_id && prev.pool) await PoolEntry.updateMany({ owner, txnId: prev.txnId }, { $set: { txnId: t.transaction_id, amount: -t.amount } });
    }
    const gone = ch.removed.map((r) => r.transaction_id).filter(Boolean);
    if (gone.length) {
      // Pool spends already moved to the posted transaction above; any still on a removed one go with it.
      await PoolEntry.deleteMany({ owner, txnId: { $in: gone } });
      await BankTxn.deleteMany({ owner, txnId: { $in: gone } });
    }
    item.cursor = ch.cursor || item.cursor;
    item.status = "ok";
    item.error = "";
    item.lastSyncedAt = new Date();
    await item.save();
    await autoFund(owner).catch((err) => console.error("money autoFund", err.message));
    return { added: ch.added.length, modified: ch.modified.length, removed: gone.length };
  } catch (err) {
    if (err instanceof plaid.PlaidError) {
      await markError(item, err);
      return { error: err.message, code: err.code };
    }
    throw err;
  }
}

/** POST /money/sync — refresh every bank now. */
exports.sync = async (req, res) => {
  const items = await BankItem.find({ owner: req.user.id }).lean();
  const results = [];
  for (const i of items) results.push({ institution: i.institution, ...(await syncItem(i._id)) });
  return res.json({ success: true, results });
};

/** For the scheduled runner: sync banks not synced in 12 hours (a few per run). */
exports.syncDue = async (now = new Date(), max = 3) => {
  if (!plaid.configured() || !box.ready()) return { skipped: true };
  const due = await BankItem.find({ status: { $ne: "relink" }, $or: [{ lastSyncedAt: null }, { lastSyncedAt: { $lt: new Date(now - 12 * 3600 * 1000) } }] })
    .sort({ lastSyncedAt: 1 })
    .limit(max)
    .lean();
  const out = [];
  for (const i of due) out.push(await syncItem(i._id).catch((err) => ({ error: err.message })));
  return { synced: out.length };
};

/** DELETE /money/banks/:id — disconnect a bank and delete its accounts and transactions. */
exports.removeBank = async (req, res) => {
  if (!isId(req.params.id)) return fail(res, 404, "Bank not found");
  const item = await BankItem.findOne({ _id: req.params.id, owner: req.user.id }).select("+accessToken");
  if (!item) return fail(res, 404, "Bank not found");
  await plaid.removeItem(box.open(item.accessToken)).catch(() => {});
  const accounts = await BankAccount.find({ owner: req.user.id, itemId: item.itemId }).lean();
  const ids = accounts.map((a) => a.accountId);
  const txns = await BankTxn.find({ owner: req.user.id, accountId: { $in: ids } }).select("txnId").lean();
  await PoolEntry.deleteMany({ owner: req.user.id, txnId: { $in: txns.map((t) => t.txnId) } });
  await BankTxn.deleteMany({ owner: req.user.id, accountId: { $in: ids } });
  await BankAccount.deleteMany({ owner: req.user.id, itemId: item.itemId });
  await item.deleteOne();
  return res.json({ success: true });
};

/** PATCH /money/accounts/:accountId { hidden?, nickname? } */
exports.updateAccount = async (req, res) => {
  const set = {};
  if (req.body?.hidden !== undefined) set.hidden = Boolean(req.body.hidden);
  if (req.body?.nickname !== undefined) set.nickname = str(req.body.nickname, 60);
  const a = await BankAccount.findOneAndUpdate({ owner: req.user.id, accountId: str(req.params.accountId, 100) }, { $set: set }, { new: true }).lean();
  if (!a) return fail(res, 404, "Account not found");
  return res.json({ success: true, account: accountView(a) });
};

// ── Budget, history, pools ───────────────────────────────────────────────

/** Transactions in visible accounts from `from` on. */
async function visibleTxns(owner, from) {
  const hidden = (await BankAccount.find({ owner, hidden: true }).select("accountId").lean()).map((a) => a.accountId);
  return BankTxn.find({ owner, date: { $gte: from }, ...(hidden.length ? { accountId: { $nin: hidden } } : {}) })
    .sort({ date: -1 })
    .lean();
}

async function poolsWithState(owner, month) {
  const [pools, entries] = await Promise.all([SavingsPool.find({ owner, archived: false }).sort({ order: 1, createdAt: 1 }).lean(), PoolEntry.find({ owner }).lean()]);
  return pools.map((p) => ({ ...p, state: M.poolState(p, entries, month) }));
}

/** Balances by kind: cash (checking), savings, credit card debt, loans, investments; and net worth. */
function balances(accounts) {
  const sum = (f) => Math.round(accounts.filter(f).reduce((s, a) => s + (a.current || 0), 0) * 100) / 100;
  const cash = sum((a) => a.type === "depository" && !/saving|money market|cd|hsa/.test(a.subtype));
  const savings = sum((a) => a.type === "depository" && /saving|money market|cd|hsa/.test(a.subtype));
  const credit = sum((a) => a.type === "credit");
  const loans = sum((a) => a.type === "loan");
  const investments = sum((a) => a.type === "investment" || a.type === "brokerage");
  return { cash, savings, credit, loans, investments, netWorth: Math.round((cash + savings + investments - credit - loans) * 100) / 100 };
}

/** GET /money/overview?month= — the month's plan, budget vs actual, pools, balances and 12 months of history. */
exports.overview = async (req, res) => {
  const owner = req.user.id;
  const month = okMonth(req.query.month);
  await autoFund(owner).catch((err) => console.error("money autoFund", err.message));
  // A plan in force sets each pool's monthly amount (the recommendation moves as pools fill).
  if ((await MoneyBudget.findOne({ owner }).select("plan").lean())?.plan?.mode) await planContext(owner);
  const from = `${M.addMonths(month, -11)}-01`;
  const [txns, budgetDoc, pools, accounts, items] = await Promise.all([
    visibleTxns(owner, from),
    MoneyBudget.findOne({ owner }).lean(),
    poolsWithState(owner, month),
    BankAccount.find({ owner, hidden: false }).lean(),
    BankItem.find({ owner }).lean(),
  ]);
  const hist = M.history(txns, month, 12);
  const summary = hist[hist.length - 1];
  const budget = { income: budgetDoc?.income ?? null, limits: budgetDoc?.limits || {} };
  const uncategorized = txns.filter((t) => M.monthOf(t.date) === month && t.category === "other" && !t.pool).length;
  const isNow = month === thisMonth();
  const plan = M.monthPlan({ month, today: isNow ? today() : `${month}-${String(M.daysIn(month)).padStart(2, "0")}`, summary, hist, budget, pools, uncategorized, relink: items.filter((i) => i.status === "relink").map((i) => i.institution || "A bank"), autoFund: !!budgetDoc?.plan?.autoFund });
  const bal = balances(accounts);
  const poolTotal = Math.round(pools.reduce((s, p) => s + p.state.balance, 0) * 100) / 100;
  // Average of the last 3 full months, for the budget table.
  const full = hist.slice(-4, -1);
  const avg = Object.fromEntries(M.SPENDING.map((k) => [k, Math.round(full.reduce((s, h) => s + (h.byCategory[k] || 0), 0) / Math.max(1, full.length))]));
  return res.json({
    success: true,
    month,
    label: M.monthLabel(month),
    isNow,
    categories: M.CATEGORIES,
    summary,
    plan,
    budget,
    suggested: { income: M.expectedIncome(hist), limits: M.suggestLimits(hist) },
    average: avg,
    pools,
    poolTotal,
    balances: bal,
    // What sits in savings accounts beyond what's assigned to pools.
    unassigned: Math.round((bal.savings - poolTotal) * 100) / 100,
    history: hist.map((h) => ({ month: h.month, label: M.monthLabel(h.month), income: h.income, spent: h.spent, saved: h.saved, fromPools: h.fromPools, net: h.net, byCategory: h.byCategory, incomeSources: h.incomeSources.slice(0, 5) })),
    hasBanks: items.length > 0,
    autoFund: !!budgetDoc?.plan?.autoFund,
    planMode: budgetDoc?.plan?.mode || "",
  });
};

/** GET /money/transactions?month=&category=&q=&accountId=&pool= */
exports.transactions = async (req, res) => {
  const owner = req.user.id;
  const q = {};
  if (req.query.month) q.date = { $gte: `${okMonth(req.query.month)}-01`, $lte: `${okMonth(req.query.month)}-31` };
  if (req.query.category) q.category = str(req.query.category, 30);
  if (req.query.accountId) q.accountId = str(req.query.accountId, 100);
  if (req.query.pool && isId(req.query.pool)) q.pool = req.query.pool;
  if (req.query.q) {
    const rx = new RegExp(str(req.query.q, 60).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    q.$or = [{ name: rx }, { merchant: rx }, { note: rx }];
  }
  const [txns, accounts] = await Promise.all([BankTxn.find({ owner, ...q }).sort({ date: -1, createdAt: -1 }).limit(500).lean(), BankAccount.find({ owner }).lean()]);
  const acct = new Map(accounts.map((a) => [a.accountId, a]));
  return res.json({
    success: true,
    transactions: txns.map((t) => ({
      txnId: t.txnId,
      date: t.date,
      payee: M.payee(t),
      name: t.name,
      amount: t.amount,
      pending: t.pending,
      category: t.category,
      categorySource: t.categorySource,
      pool: t.pool,
      note: t.note,
      account: acct.get(t.accountId) ? `${acct.get(t.accountId).nickname || acct.get(t.accountId).name}${acct.get(t.accountId).mask ? ` ••${acct.get(t.accountId).mask}` : ""}` : "",
      hidden: Boolean(acct.get(t.accountId)?.hidden),
    })),
  });
};

/**
 * PATCH /money/transactions/:txnId { category?, always?, pool?, note? } —
 * recategorize (always: for this merchant from now on, past ones too), or pay
 * it from a savings pool (it then leaves the monthly budget).
 */
exports.updateTransaction = async (req, res) => {
  const owner = req.user.id;
  const t = await BankTxn.findOne({ owner, txnId: str(req.params.txnId, 100) });
  if (!t) return fail(res, 404, "Transaction not found");
  const b = req.body || {};
  if (b.category !== undefined) {
    if (!M.BY_KEY[b.category]) return fail(res, 400, "Unknown category");
    t.category = b.category;
    t.categorySource = "you";
    if (b.always) {
      const match = M.norm(t.merchant || t.name).split(" ").slice(0, 4).join(" ");
      if (match) {
        await MoneyRule.updateOne({ owner, match }, { $set: { category: b.category } }, { upsert: true });
        await applyRules(owner);
      }
    }
  }
  if (b.note !== undefined) t.note = str(b.note, 200);
  if (b.pool !== undefined) {
    await PoolEntry.deleteMany({ owner, txnId: t.txnId, kind: "spend" });
    if (b.pool) {
      if (!isId(b.pool) || !(await SavingsPool.exists({ _id: b.pool, owner }))) return fail(res, 400, "Pick one of your pools");
      t.pool = b.pool;
      await PoolEntry.create({ owner, pool: b.pool, month: M.monthOf(t.date), date: t.date, amount: -t.amount, kind: "spend", note: M.payee(t), txnId: t.txnId });
    } else t.pool = null;
  }
  await t.save();
  return res.json({ success: true });
};

/** Re-run your rules over transactions you haven't set by hand. */
async function applyRules(owner) {
  const rules = await MoneyRule.find({ owner }).lean();
  const txns = await BankTxn.find({ owner, categorySource: { $ne: "you" } }).lean();
  const ops = [];
  for (const t of txns) {
    const c = M.categoryOf(t, rules);
    if (c.category !== t.category || c.source !== t.categorySource) ops.push({ updateOne: { filter: { _id: t._id }, update: { $set: { category: c.category, categorySource: c.source } } } });
  }
  if (ops.length) await BankTxn.bulkWrite(ops);
  return ops.length;
}

exports.rules = async (req, res) => res.json({ success: true, rules: await MoneyRule.find({ owner: req.user.id }).sort({ match: 1 }).lean() });
exports.removeRule = async (req, res) => {
  if (!isId(req.params.id)) return fail(res, 404, "Rule not found");
  await MoneyRule.deleteOne({ _id: req.params.id, owner: req.user.id });
  await applyRules(req.user.id);
  return res.json({ success: true });
};

/** PUT /money/budget { income?, limits? } — expected monthly income (blank = from history) and limits by category. */
exports.saveBudget = async (req, res) => {
  const b = req.body || {};
  const set = {};
  if (b.income !== undefined) set.income = b.income === null || b.income === "" ? null : Math.max(0, amount(b.income) ?? 0);
  if (b.limits) set.limits = Object.fromEntries(M.SPENDING.filter((k) => b.limits[k] !== undefined && b.limits[k] !== "" && b.limits[k] !== null).map((k) => [k, Math.max(0, amount(b.limits[k]) ?? 0)]));
  const doc = await MoneyBudget.findOneAndUpdate({ owner: req.user.id }, { $set: set }, { new: true, upsert: true }).lean();
  return res.json({ success: true, budget: { income: doc.income, limits: doc.limits || {} } });
};

// Savings pools

const KINDS = ["travel", "experiences", "emergency", "investing", "home", "car", "gifts", "other"];
function poolFields(b) {
  const out = {};
  if (b.name !== undefined) out.name = str(b.name, 60);
  if (b.kind !== undefined) out.kind = KINDS.includes(b.kind) ? b.kind : "other";
  if (b.monthly !== undefined) out.monthly = Math.max(0, amount(b.monthly) ?? 0);
  if (b.target !== undefined) out.target = b.target === null || b.target === "" ? null : Math.max(0, amount(b.target) ?? 0);
  if (b.targetDate !== undefined) out.targetDate = /^\d{4}-\d{2}$/.test(b.targetDate || "") ? b.targetDate : "";
  if (b.startBalance !== undefined) out.startBalance = amount(b.startBalance) ?? 0;
  if (b.accountId !== undefined) out.accountId = str(b.accountId, 100);
  if (b.order !== undefined) out.order = Math.round(Number(b.order) || 0);
  return out;
}

exports.createPool = async (req, res) => {
  const f = poolFields(req.body || {});
  if (!f.name) return fail(res, 400, "Give the pool a name");
  const count = await SavingsPool.countDocuments({ owner: req.user.id, archived: false });
  const pool = await SavingsPool.create({ owner: req.user.id, order: count, ...f });
  return res.status(201).json({ success: true, pool });
};

/** POST /money/pools/starter — Emergency fund, Travel, Experiences, Investing (only the ones you don't have). */
exports.starterPools = async (req, res) => {
  const have = new Set((await SavingsPool.find({ owner: req.user.id, archived: false }).lean()).map((p) => p.kind));
  const add = M.STARTER_POOLS.filter((p) => !have.has(p.kind));
  if (add.length) await SavingsPool.insertMany(add.map((p) => ({ ...p, owner: req.user.id })));
  return res.json({ success: true, added: add.length });
};

exports.updatePool = async (req, res) => {
  if (!isId(req.params.id)) return fail(res, 404, "Pool not found");
  const f = poolFields(req.body || {});
  if (req.body?.archived !== undefined) f.archived = Boolean(req.body.archived);
  if (f.name === "") delete f.name;
  const pool = await SavingsPool.findOneAndUpdate({ _id: req.params.id, owner: req.user.id }, { $set: f }, { new: true }).lean();
  if (!pool) return fail(res, 404, "Pool not found");
  return res.json({ success: true, pool });
};

/** DELETE /money/pools/:id — archive it if it has history, delete it if it never held anything. */
exports.removePool = async (req, res) => {
  if (!isId(req.params.id)) return fail(res, 404, "Pool not found");
  const used = await PoolEntry.exists({ owner: req.user.id, pool: req.params.id });
  if (used) await SavingsPool.updateOne({ _id: req.params.id, owner: req.user.id }, { $set: { archived: true } });
  else await SavingsPool.deleteOne({ _id: req.params.id, owner: req.user.id });
  await BankTxn.updateMany({ owner: req.user.id, pool: req.params.id }, { $set: { pool: null } });
  return res.json({ success: true, archived: Boolean(used) });
};

/**
 * POST /money/pools/fund { month?, amounts? } — record this month's money
 * going into the pools: each pool's monthly amount still due, or the
 * amounts you give ({ poolId: dollars }).
 */
exports.fundPools = async (req, res) => {
  const owner = req.user.id;
  const month = okMonth(req.body?.month);
  const pools = await poolsWithState(owner, month);
  const given = req.body?.amounts && typeof req.body.amounts === "object" ? req.body.amounts : null;
  const date = month === thisMonth() ? today() : `${month}-01`;
  const entries = [];
  for (const p of pools) {
    const amt = given ? amount(given[String(p._id)]) : p.state.dueThisMonth;
    if (!amt || amt <= 0) continue;
    entries.push({ owner, pool: p._id, month, date, amount: amt, kind: "fund", note: `Funded for ${M.monthLabel(month)}` });
  }
  if (entries.length) await PoolEntry.insertMany(entries);
  return res.json({ success: true, funded: entries.length, total: Math.round(entries.reduce((s, e) => s + e.amount, 0) * 100) / 100 });
};

/** POST /money/pools/:id/entries { amount, kind: fund|spend|adjust, note?, date? } — money in or out by hand. */
exports.addEntry = async (req, res) => {
  if (!isId(req.params.id) || !(await SavingsPool.exists({ _id: req.params.id, owner: req.user.id }))) return fail(res, 404, "Pool not found");
  const b = req.body || {};
  const kind = ["fund", "spend", "adjust"].includes(b.kind) ? b.kind : "adjust";
  let amt = amount(b.amount);
  if (!amt) return fail(res, 400, "How much?");
  if (kind === "fund") amt = Math.abs(amt);
  if (kind === "spend") amt = -Math.abs(amt);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(b.date || "") ? b.date : today();
  const entry = await PoolEntry.create({ owner: req.user.id, pool: req.params.id, month: M.monthOf(date), date, amount: amt, kind, note: str(b.note, 200) });
  return res.status(201).json({ success: true, entry });
};

/** POST /money/pools/move { from, to, amount } — move money between pools. */
exports.movePools = async (req, res) => {
  const { from, to } = req.body || {};
  const amt = Math.abs(amount(req.body?.amount) || 0);
  if (!amt || !isId(from) || !isId(to) || from === to) return fail(res, 400, "Pick two pools and an amount");
  const [a, b] = await Promise.all([SavingsPool.findOne({ _id: from, owner: req.user.id }).lean(), SavingsPool.findOne({ _id: to, owner: req.user.id }).lean()]);
  if (!a || !b) return fail(res, 404, "Pool not found");
  const d = today();
  await PoolEntry.insertMany([
    { owner: req.user.id, pool: from, month: M.monthOf(d), date: d, amount: -amt, kind: "move", note: `To ${b.name}` },
    { owner: req.user.id, pool: to, month: M.monthOf(d), date: d, amount: amt, kind: "move", note: `From ${a.name}` },
  ]);
  return res.json({ success: true });
};

/** GET /money/pools/:id/entries — the pool's history, newest first, with a running balance. */
exports.poolEntries = async (req, res) => {
  if (!isId(req.params.id)) return fail(res, 404, "Pool not found");
  const pool = await SavingsPool.findOne({ _id: req.params.id, owner: req.user.id }).lean();
  if (!pool) return fail(res, 404, "Pool not found");
  const entries = await PoolEntry.find({ owner: req.user.id, pool: pool._id }).sort({ date: 1, createdAt: 1 }).lean();
  let run = pool.startBalance || 0;
  const withBalance = entries.map((e) => ({ ...e, balance: Math.round((run += e.amount) * 100) / 100 }));
  return res.json({ success: true, pool, entries: withBalance.reverse() });
};

exports.removeEntry = async (req, res) => {
  if (!isId(req.params.entryId)) return fail(res, 404, "Entry not found");
  const e = await PoolEntry.findOneAndDelete({ _id: req.params.entryId, owner: req.user.id }).lean();
  if (e?.txnId) await BankTxn.updateOne({ owner: req.user.id, txnId: e.txnId }, { $set: { pool: null } });
  return res.json({ success: true });
};

// ── Plan: suggested split, your own percentages, auto-funding ─────────────

/**
 * Everything the plan needs: your real pattern, the recommendation, your
 * saved plan, and the split that's in force. When a plan is in force, each
 * pool's monthly amount is set from it.
 */
async function planContext(owner, { apply = true } = {}) {
  const month = thisMonth();
  const [txns, budgetDoc, pools] = await Promise.all([visibleTxns(owner, `${M.addMonths(month, -12)}-01`), MoneyBudget.findOne({ owner }).lean(), poolsWithState(owner, month)]);
  const hist = M.history(txns, month, 13);
  const base = P.baseline(hist, 6, { groups: budgetDoc?.groups || {}, txns });
  const expected = budgetDoc?.income ?? M.expectedIncome(hist) ?? base?.income ?? 0;
  const rec = P.recommendSplit(base, expected);
  const recSavings = rec ? (rec.savings / 100) * expected : 0;
  const recPools = P.recommendShares(pools, { monthlySavings: recSavings, monthlyNeeds: base?.needs || 0, month });
  const plan = budgetDoc?.plan || {};
  const mode = plan.mode || "";
  const customSplit = plan.split && ["needs", "wants", "savings"].every((k) => typeof plan.split[k] === "number") ? plan.split : null;
  const split = mode === "custom" && customSplit ? customSplit : mode === "recommended" && rec ? { needs: rec.needs, wants: rec.wants, savings: rec.savings } : null;
  const shares = mode === "custom" && plan.shares ? P.cleanShares(plan.shares, pools) : mode === "recommended" ? recPools.shares : null;
  const monthlySavings = split ? Math.round((split.savings / 100) * expected) : null;
  const monthly = split && shares ? P.splitAmount(monthlySavings, shares) : null;
  if (apply && monthly) {
    for (const p of pools) {
      const want = Math.round(monthly[String(p._id)] || 0);
      if (want !== Math.round(p.monthly || 0)) {
        await SavingsPool.updateOne({ _id: p._id, owner }, { $set: { monthly: want } });
        p.monthly = want;
        p.state = M.poolState(p, await PoolEntry.find({ owner, pool: p._id }).lean(), month);
      }
    }
  }
  // What you've actually been putting in each pool (last 3 months), else the monthly amounts, else evenly.
  const recent = await PoolEntry.find({ owner, kind: "fund", month: { $gte: M.addMonths(month, -3) } }).lean();
  const put = Object.fromEntries(pools.map((p) => [String(p._id), recent.filter((e) => String(e.pool) === String(p._id)).reduce((s, e) => s + e.amount, 0)]));
  const putTotal = Object.values(put).reduce((a, b) => a + b, 0);
  const curTotal = pools.reduce((s, p) => s + (p.monthly || 0), 0);
  const currentShares = P.toHundred(putTotal > 0 ? put : Object.fromEntries(pools.map((p) => [String(p._id), curTotal ? p.monthly || 0 : 1])));
  return { month, budgetDoc, pools, base, expected, rec, recPools, plan, mode, split, shares, monthlySavings, currentShares };
}

function planView(c) {
  const limits = c.budgetDoc?.limits || {};
  const groups = c.budgetDoc?.groups || {};
  const limitTotals = {
    needs: Object.entries(limits).reduce((s, [k, v]) => s + (P.groupOf(k, groups) === "needs" ? v || 0 : 0), 0),
    wants: Object.entries(limits).reduce((s, [k, v]) => s + (P.groupOf(k, groups) === "wants" ? v || 0 : 0), 0),
  };
  return {
    success: true,
    month: c.month,
    income: Math.round(c.expected || 0),
    baseline: c.base,
    groups,
    current: c.base ? { split: { needs: c.base.pct.needs, wants: c.base.pct.wants, savings: c.base.pct.savings }, shares: c.currentShares, monthlySavings: c.base.saved } : null,
    recommended: c.rec ? { split: { needs: c.rec.needs, wants: c.rec.wants, savings: c.rec.savings }, transfers: c.rec.transfers, cushion: c.rec.cushion, why: c.rec.why, shares: c.recPools.shares, poolWhy: c.recPools.why, emergencyTarget: c.recPools.emergencyTarget, cover: c.recPools.cover } : null,
    mine: c.plan.mode === "custom" ? { split: c.plan.split, shares: c.shares } : null,
    active: c.split ? { split: c.split, shares: c.shares, monthlySavings: c.monthlySavings } : null,
    mode: c.mode,
    autoFund: !!c.plan.autoFund,
    autoFundFrom: c.plan.autoFundFrom || "",
    limits,
    limitTotals,
    categories: M.CATEGORIES,
    pools: c.pools.map((p) => ({ _id: p._id, name: p.name, kind: p.kind, balance: p.state.balance, target: p.target || null, targetDate: p.targetDate || "", monthly: p.monthly || 0 })),
  };
}

exports.plan = async (req, res) => res.json(planView(await planContext(req.user.id)));

/** Save the plan: follow the recommendation, or your own percentages; and whether transfers to savings fill the pools on their own. */
exports.savePlan = async (req, res) => {
  const owner = req.user.id;
  const b = req.body || {};
  const set = {};
  if (b.mode !== undefined) {
    if (!["", "recommended", "custom"].includes(b.mode)) return fail(res, 400, "Pick recommended or custom");
    set["plan.mode"] = b.mode;
  }
  if (b.split !== undefined) {
    const sp = Object.fromEntries(["needs", "wants", "savings"].map((k) => [k, Math.max(0, Math.min(100, Math.round(Number(b.split?.[k]) || 0)))]));
    if (sp.needs + sp.wants + sp.savings > 100) return fail(res, 400, "Needs, wants and savings can't add up to more than 100%");
    set["plan.split"] = sp;
  }
  if (b.shares !== undefined) {
    const sh = Object.fromEntries(Object.entries(b.shares || {}).filter(([k]) => isId(k)).map(([k, v]) => [k, Math.max(0, Math.min(100, Number(v) || 0))]));
    const total = Object.values(sh).reduce((a, x) => a + x, 0);
    if (total > 0 && Math.abs(total - 100) > 0.5) return fail(res, 400, "Pool shares need to add up to 100%");
    set["plan.shares"] = sh;
  }
  if (b.groups !== undefined) {
    // Move spending categories between needs and wants.
    const ok = new Set(M.SPENDING);
    const groups = Object.fromEntries(Object.entries(b.groups || {}).filter(([k, v]) => ok.has(k) && (v === "needs" || v === "wants")));
    set.groups = groups;
  }
  if (b.autoFund !== undefined) {
    set["plan.autoFund"] = !!b.autoFund;
    const from = /^\d{4}-\d{2}-\d{2}$/.test(String(b.autoFundFrom || "")) ? b.autoFundFrom : `${thisMonth()}-01`;
    set["plan.autoFundFrom"] = from;
  } else if (b.autoFundFrom !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(String(b.autoFundFrom))) set["plan.autoFundFrom"] = b.autoFundFrom;
  await MoneyBudget.updateOne({ owner }, { $set: set }, { upsert: true });
  await autoFund(owner);
  return res.json(planView(await planContext(owner)));
};

/**
 * Fill the pools from real transfers: every transfer to savings (or to one
 * of your own savings or investment accounts) since the start day is split
 * across the pools by the plan's shares. A transfer you later re-label as
 * something else takes its split back out.
 */
async function autoFund(owner) {
  const budget = await MoneyBudget.findOne({ owner }).lean();
  const from = budget?.plan?.autoFundFrom || `${thisMonth()}-01`;
  const [txns, accounts] = await Promise.all([visibleTxns(owner, M.addMonths(from.slice(0, 7), -1) + "-01"), BankAccount.find({ owner }).lean()]);
  const matched = P.savingsTransfers(txns, accounts);
  if (matched.length) {
    await BankTxn.updateMany({ owner, txnId: { $in: matched } }, { $set: { category: "savings" } });
    for (const t of txns) if (matched.includes(t.txnId)) t.category = "savings";
  }
  // Turning it off keeps what's already been split: those were real transfers.
  if (!budget?.plan?.autoFund) return { created: 0 };
  const existing = await PoolEntry.find({ owner, auto: true }).lean();
  const wanted = txns.filter((t) => t.category === "savings" && t.amount > 0 && !t.pending && !t.pool && t.date >= from);
  const ids = new Set(wanted.map((t) => t.txnId));
  const stale = existing.filter((e) => !ids.has(e.txnId)).map((e) => e._id);
  if (stale.length) await PoolEntry.deleteMany({ owner, _id: { $in: stale } });
  const done = new Set(existing.map((e) => e.txnId));
  const todo = wanted.filter((t) => !done.has(t.txnId));
  if (!todo.length) return { created: 0, removed: stale.length };
  const c = await planContext(owner);
  const shares = c.shares || c.recPools.shares;
  const entries = [];
  for (const t of todo)
    for (const [pool, amt] of Object.entries(P.splitAmount(t.amount, shares)))
      if (amt > 0) entries.push({ owner, pool, month: M.monthOf(t.date), date: t.date, amount: amt, kind: "fund", note: `From ${M.payee(t) || "transfer to savings"}`, txnId: t.txnId, auto: true });
  if (entries.length) await PoolEntry.insertMany(entries);
  return { created: entries.length, removed: stale.length };
}

exports._syncItem = syncItem;
exports._autoFund = autoFund;
exports._balances = balances;
