const mongoose = require("mongoose");

const owner = { type: mongoose.Schema.Types.ObjectId, ref: "OsUser", required: true, index: true };

/** A bank login connected through Plaid. The access token is stored encrypted and never sent to the browser. */
const bankItemSchema = new mongoose.Schema(
  {
    owner,
    itemId: { type: String, required: true, unique: true },
    accessToken: { type: String, required: true, select: false }, // sealed (utils/os/secretBox)
    institutionId: { type: String, default: "" },
    institution: { type: String, default: "" },
    cursor: { type: String, default: "", select: false }, // /transactions/sync position
    status: { type: String, enum: ["ok", "relink", "error"], default: "ok" },
    error: { type: String, default: "" },
    lastSyncedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

/** An account at a bank (checking, savings, credit card, investment...). */
const bankAccountSchema = new mongoose.Schema(
  {
    owner,
    itemId: { type: String, required: true, index: true },
    accountId: { type: String, required: true, unique: true },
    name: { type: String, default: "" },
    officialName: { type: String, default: "" },
    mask: { type: String, default: "" },
    type: { type: String, default: "" }, // depository, credit, loan, investment
    subtype: { type: String, default: "" }, // checking, savings, credit card...
    current: { type: Number, default: null },
    available: { type: Number, default: null },
    limit: { type: Number, default: null },
    currency: { type: String, default: "USD" },
    hidden: { type: Boolean, default: false }, // left out of budgets and totals
    nickname: { type: String, trim: true, maxlength: 60, default: "" },
  },
  { timestamps: true },
);

/**
 * A transaction. Plaid's sign: positive = money out of the account, negative =
 * money in. `category` is ours (from Plaid's category, your rules, or your
 * edit); `pool` marks spending paid from a savings pool.
 */
const bankTxnSchema = new mongoose.Schema(
  {
    owner,
    accountId: { type: String, required: true, index: true },
    txnId: { type: String, required: true, unique: true },
    date: { type: String, required: true, index: true }, // YYYY-MM-DD
    name: { type: String, default: "" },
    merchant: { type: String, default: "" },
    amount: { type: Number, required: true },
    pending: { type: Boolean, default: false },
    plaidPrimary: { type: String, default: "" },
    plaidDetailed: { type: String, default: "" },
    category: { type: String, default: "" },
    categorySource: { type: String, enum: ["plaid", "rule", "you"], default: "plaid" },
    pool: { type: mongoose.Schema.Types.ObjectId, ref: "SavingsPool", default: null },
    note: { type: String, trim: true, maxlength: 200, default: "" },
  },
  { timestamps: true },
);
bankTxnSchema.index({ owner: 1, date: -1 });

/** "Always put this merchant in this category." */
const moneyRuleSchema = new mongoose.Schema(
  {
    owner,
    match: { type: String, required: true, trim: true, lowercase: true, maxlength: 80 },
    category: { type: String, required: true },
  },
  { timestamps: true },
);
moneyRuleSchema.index({ owner: 1, match: 1 }, { unique: true });

/** The monthly plan: expected income (blank = learn it from history) and a limit per category. */
const moneyBudgetSchema = new mongoose.Schema(
  {
    owner: { ...owner, unique: true },
    income: { type: Number, default: null },
    limits: { type: Object, default: {} }, // category → monthly limit
    groups: { type: Object, default: {} }, // category → "needs" | "wants", where you moved it
    // How income splits and how savings split across pools.
    // mode: "" (not set up) | "recommended" (follow the recommendation as it changes) | "custom" (your own percentages).
    plan: {
      mode: { type: String, enum: ["", "recommended", "custom"], default: "" },
      split: { type: Object, default: null }, // { needs, wants, savings } percents of income (custom)
      shares: { type: Object, default: null }, // poolId → percent of savings (custom)
      autoFund: { type: Boolean, default: false }, // split each transfer to savings across the pools
      autoFundFrom: { type: String, default: "" }, // YYYY-MM-DD: transfers from this day on
    },
  },
  { timestamps: true },
);

/**
 * A savings pool: money set aside each month for one purpose (travel,
 * experiences, emergency fund, investing...). Whatever isn't spent stays and
 * keeps growing. Its balance is the starting amount plus its entries.
 */
const savingsPoolSchema = new mongoose.Schema(
  {
    owner,
    name: { type: String, required: true, trim: true, maxlength: 60 },
    kind: { type: String, enum: ["travel", "experiences", "emergency", "investing", "home", "car", "gifts", "other"], default: "other" },
    monthly: { type: Number, min: 0, max: 1000000, default: 0 },
    target: { type: Number, min: 0, max: 100000000, default: null },
    targetDate: { type: String, default: "" }, // YYYY-MM
    startBalance: { type: Number, default: 0 },
    accountId: { type: String, default: "" }, // the account the money sits in (optional)
    order: { type: Number, default: 0 },
    archived: { type: Boolean, default: false },
  },
  { timestamps: true },
);

/** Money into a pool (fund), out of it (spend), or moved between pools. */
const poolEntrySchema = new mongoose.Schema(
  {
    owner,
    pool: { type: mongoose.Schema.Types.ObjectId, ref: "SavingsPool", required: true, index: true },
    month: { type: String, required: true }, // YYYY-MM
    date: { type: String, required: true }, // YYYY-MM-DD
    amount: { type: Number, required: true }, // + in, - out
    kind: { type: String, enum: ["fund", "spend", "move", "adjust"], required: true },
    note: { type: String, trim: true, maxlength: 200, default: "" },
    txnId: { type: String, default: "" },
    auto: { type: Boolean, default: false }, // made by splitting a transfer to savings
  },
  { timestamps: true },
);

const model = (name, schema) => mongoose.models[name] || mongoose.model(name, schema);
module.exports = {
  BankItem: model("BankItem", bankItemSchema),
  BankAccount: model("BankAccount", bankAccountSchema),
  BankTxn: model("BankTxn", bankTxnSchema),
  MoneyRule: model("MoneyRule", moneyRuleSchema),
  MoneyBudget: model("MoneyBudget", moneyBudgetSchema),
  SavingsPool: model("SavingsPool", savingsPoolSchema),
  PoolEntry: model("PoolEntry", poolEntrySchema),
};
