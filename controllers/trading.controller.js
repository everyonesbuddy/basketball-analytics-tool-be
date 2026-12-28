/**
 * The trading desk: scans your watchlists for setups, turns them into
 * ideas by base (single, double, triple, home run) with an options ladder,
 * tracks the plays you take, and keeps your record. Ideas only: it never
 * places a trade. Data from Yahoo Finance.
 */
const mongoose = require("mongoose");
const { TradingSettings, TradeScan, TradePlay } = require("../models/tradingModels");
const T = require("../utils/os/trading");
const market = require("../services/os/market");
const plan = require("../utils/os/plan");
const tiers = require("../utils/os/accountTiers");

const fail = (res, status, message) => res.status(status).json({ success: false, error: { message } });
const isId = (v) => mongoose.Types.ObjectId.isValid(String(v || ""));

/** Liquid names with busy option chains, plus the coins from the old Kraken bots. */
const DEFAULT_STOCKS = ["SPY", "QQQ", "IWM", "AAPL", "MSFT", "NVDA", "AMZN", "META", "GOOGL", "TSLA", "AMD", "NFLX", "PLTR", "SOFI", "COIN", "MARA", "UBER", "BAC", "F", "INTC"];
const DEFAULT_CRYPTO = ["BTC-USD", "ETH-USD", "SOL-USD", "XRP-USD", "LTC-USD", "DOGE-USD", "AVAX-USD", "LINK-USD"];
const DISCLAIMER = "Ideas from price patterns and their history, not financial advice. Options can lose all of what you pay.";

/**
 * The watchlists. With an account size: the size's fixed list plus the
 * symbols you added (extras). Before extras existed, a saved list held
 * everything: what's on it beyond the size's list counts as your extras.
 * Without a size: your own lists, as before.
 */
function listsFor(s, tier) {
  if (!tier) {
    const stocks = s.stocks?.length ? s.stocks : DEFAULT_STOCKS;
    const crypto = s.crypto?.length ? s.crypto : DEFAULT_CRYPTO;
    return { stocks, crypto, base: null, extras: { stocks: [], crypto: [] } };
  }
  const extraStocks = (s.extraStocks ?? (s.stocks || [])).filter((x) => !tier.stocks.includes(x));
  const extraCrypto = (s.extraCrypto ?? (s.crypto || [])).filter((x) => !tier.crypto.includes(x));
  return {
    stocks: [...tier.stocks, ...extraStocks],
    crypto: [...tier.crypto, ...extraCrypto],
    base: { stocks: tier.stocks, crypto: tier.crypto },
    extras: { stocks: extraStocks, crypto: extraCrypto },
  };
}

async function settingsFor(owner) {
  const s = (await TradingSettings.findOne({ owner }).lean()) || {};
  const tier = tiers.tierFor(s.accountSize);
  const lists = listsFor(s, tier);
  return {
    // No size picked yet: the original lists, no price range.
    accountSize: tier ? tier.key : null,
    shareMin: tier ? tier.shareMin : null,
    shareMax: tier ? tier.shareMax : null,
    ...lists,
    weeklyRisk: s.weeklyRisk ?? 200,
    split: { ...T.DEFAULT_SPLIT, ...(s.split || {}) },
    minScore: s.minScore ?? 45,
    maxContract: s.maxContract ?? null,
    alerts: s.alerts ?? true,
  };
}

const cleanSymbols = (list, max = 60) =>
  [...new Set((Array.isArray(list) ? list : String(list || "").split(/[\s,]+/)).map((x) => String(x).trim().toUpperCase()).filter((x) => /^[A-Z0-9.^=-]{1,15}$/.test(x)))].slice(0, max);

/**
 * Scan: ideas for every symbol in the chosen watchlists, with an options
 * ladder for stock ideas and a size for each. Replaces the last scan's
 * ideas for what it covered.
 */
async function scan(owner, { kinds = ["stock", "crypto"], now = new Date() } = {}) {
  const s = await settingsFor(owner);
  const list = [...(kinds.includes("stock") ? s.stocks.map((x) => [x, "stock"]) : []), ...(kinds.includes("crypto") ? s.crypto.map((x) => [x, "crypto"]) : [])];
  const ideas = [];
  const skipped = [];
  for (const [symbol, kind] of list) {
    try {
      const candles = await market.dailyCandles(symbol);
      // Outside your account size's share price range: skip it, and say why.
      const tooPricey = kind === "stock" ? tiers.outOfRange(tiers.tierFor(s.accountSize), candles[candles.length - 1]?.close) : null;
      if (tooPricey) {
        skipped.push({ symbol, why: tooPricey });
        continue;
      }
      for (const idea of T.ideasFor(symbol, candles, { kind })) {
        if (kind === "stock") {
          try {
            idea.options = fitOptions(T.optionLadder(idea, await market.optionChains(symbol), { now, maxCost: s.maxContract }), s);
          } catch (err) {
            idea.options = [];
            idea.optionsError = "Couldn't load the option chain.";
          }
        }
        if (!idea.optionsOnly) idea.size = T.sizeFor({ base: idea.base, kind, entry: idea.entry, stop: idea.stop }, s);
        idea.id = `${symbol}:${idea.setup}:${idea.asOf}`;
        ideas.push(idea);
      }
    } catch (err) {
      skipped.push({ symbol, why: err.message?.slice(0, 120) || "no data" });
    }
  }
  ideas.sort((a, b) => b.score - a.score);
  const prev = (await TradeScan.findOne({ owner }).lean()) || {};
  const keep = (prev.ideas || []).filter((i) => !kinds.includes(i.kind));
  const set = { at: now, kinds, ideas: [...ideas, ...keep].sort((a, b) => b.score - a.score), skipped };
  if (kinds.includes("stock")) set.lastStockScan = now;
  if (kinds.includes("crypto")) set.lastCryptoScan = now;
  await TradeScan.updateOne({ owner }, { $set: set }, { upsert: true });
  return { ideas, skipped, settings: s };
}

/** Prices for open plays (and, for options, the stock's); marks the ones that reached their target or stop. */
async function refreshPlays(owner, now = new Date()) {
  const open = await TradePlay.find({ owner, status: "open" });
  if (!open.length) return [];
  const symbols = open.flatMap((p) => [p.symbol, p.kind === "option" ? p.underlying : null]);
  const q = await market.quotes(symbols).catch(() => ({}));
  const events = [];
  for (const p of open) {
    const price = q[p.symbol]?.price;
    if (p.kind === "option" && q[p.underlying]?.price) p.underlyingPrice = q[p.underlying].price;
    if (!price) {
      if (p.isModified("underlyingPrice")) await p.save();
      continue;
    }
    p.lastPrice = price;
    p.lastCheckedAt = now;
    const hit = T.hitFor(p, price, p.kind === "option" ? p.underlyingPrice : null);
    if (hit && p.hit !== hit) {
      p.hit = hit;
      events.push({ play: p, hit, price });
    }
    await p.save();
  }
  return events;
}

/**
 * Size each option, and with an account size picked, drop contracts over
 * its budget (a small account shouldn't be shown a $900 contract).
 */
function fitOptions(ladder, s) {
  const list = s.accountSize && s.maxContract ? ladder.filter((o) => !o.overBudget) : ladder;
  return list.map((o) => ({ ...o, size: T.sizeFor({ base: o.base, kind: "option", premium: o.mid, lossPct: o.lossPct }, s) }));
}

/** A play for the screen: its return so far and, while open, what to do with it. */
const playView = (p, today = plan.localParts(new Date()).date) => ({
  ...p,
  returnPct: T.returnPct(p) === null ? null : Math.round(T.returnPct(p) * 10) / 10,
  advice: p.status === "open" ? T.adviceFor(p, { today }) : null,
});

// ── Routes ─────────────────────────────────────────────────────────────

/** GET /trading: settings, the latest ideas (above your minimum score), open plays and the record. */
exports.overview = async (req, res) => {
  const owner = req.user.id;
  const [s, scanDoc, plays] = await Promise.all([settingsFor(owner), TradeScan.findOne({ owner }).lean(), TradePlay.find({ owner }).sort({ openedAt: -1 }).limit(300).lean()]);
  const ideas = (scanDoc?.ideas || []).filter((i) => i.score >= s.minScore);
  res.json({
    success: true,
    settings: s,
    accountSizes: tiers.tierList(),
    bases: T.BASES,
    scan: { at: scanDoc?.at || null, lastStockScan: scanDoc?.lastStockScan || null, lastCryptoScan: scanDoc?.lastCryptoScan || null, skipped: scanDoc?.skipped || [], hidden: (scanDoc?.ideas || []).length - ideas.length },
    ideas,
    plays: plays.map((p) => playView(p)),
    record: T.record(plays),
    disclaimer: DISCLAIMER,
  });
};

/** POST /trading/scan { kinds?: ["stock","crypto"] }: scan now. */
exports.scanNow = async (req, res) => {
  const kinds = (Array.isArray(req.body?.kinds) ? req.body.kinds : ["stock", "crypto"]).filter((k) => ["stock", "crypto"].includes(k));
  if (!kinds.length) return fail(res, 400, "Scan stocks, crypto or both.");
  const r = await scan(req.user.id, { kinds });
  res.json({ success: true, found: r.ideas.length, skipped: r.skipped });
};

/** GET /trading/symbol/:symbol: one symbol's ideas right now (for a look before adding it to a watchlist). */
exports.lookup = async (req, res) => {
  const symbol = cleanSymbols([req.params.symbol])[0];
  if (!symbol) return fail(res, 400, "Which symbol?");
  const kind = /-USD$/.test(symbol) ? "crypto" : "stock";
  let candles;
  try {
    candles = await market.dailyCandles(symbol);
  } catch {
    return fail(res, 404, `No price history for ${symbol}.`);
  }
  if (candles.length < 120) return fail(res, 404, `Not enough price history for ${symbol}.`);
  const s = await settingsFor(req.user.id);
  const ideas = T.ideasFor(symbol, candles, { kind });
  for (const idea of ideas) {
    if (kind === "stock") idea.options = fitOptions(T.optionLadder(idea, await market.optionChains(symbol).catch(() => []), { maxCost: s.maxContract }), s);
    if (!idea.optionsOnly) idea.size = T.sizeFor({ base: idea.base, kind, entry: idea.entry, stop: idea.stop }, s);
  }
  const last = candles[candles.length - 1];
  const outside = kind === "stock" ? tiers.outOfRange(tiers.tierFor(s.accountSize), last.close) : null;
  res.json({ success: true, symbol, kind, price: last.close, asOf: last.date, outside, ideas, candles: candles.slice(-120) });
};

/**
 * POST /trading/plays: track a play you took.
 * { kind, symbol, underlying?, direction?, base, setup?, option?: { type, strike, expiration },
 *   entryPrice, qty, target?, stop?, underlyingTarget?, underlyingStop?, notes? }
 */
exports.addPlay = async (req, res) => {
  const b = req.body || {};
  const kind = ["stock", "option", "crypto"].includes(b.kind) ? b.kind : null;
  if (!kind) return fail(res, 400, "Is it a stock, an option or crypto?");
  if (!T.BASES.some((x) => x.key === b.base)) return fail(res, 400, "Which base: single, double, triple or home run?");
  const symbol = String(b.symbol || "").trim().toUpperCase();
  if (!/^[A-Z0-9.^=-]{1,40}$/.test(symbol)) return fail(res, 400, "Which symbol?");
  const entryPrice = Number(b.entryPrice);
  const qty = Number(b.qty);
  if (!(entryPrice > 0)) return fail(res, 400, "What price did you get in at?");
  if (!(qty > 0)) return fail(res, 400, "How many?");
  const num = (v) => (v === undefined || v === null || v === "" || !(Number(v) > 0) ? null : Number(v));
  const play = await TradePlay.create({
    owner: req.user.id,
    kind,
    symbol,
    underlying: String(b.underlying || (kind === "option" ? "" : symbol)).toUpperCase().slice(0, 20),
    direction: b.direction === "down" ? "down" : "up",
    base: b.base,
    setup: String(b.setup || "").slice(0, 60),
    option: kind === "option" ? { type: b.option?.type === "put" ? "put" : "call", strike: num(b.option?.strike), expiration: /^\d{4}-\d{2}-\d{2}$/.test(b.option?.expiration || "") ? b.option.expiration : null } : undefined,
    entryPrice,
    qty,
    target: num(b.target),
    stop: num(b.stop),
    underlyingTarget: num(b.underlyingTarget),
    underlyingStop: num(b.underlyingStop),
    lastPrice: entryPrice,
    notes: String(b.notes || "").slice(0, 1000),
  });
  res.status(201).json({ success: true, play: playView(play.toObject()) });
};

/** PATCH /trading/plays/:id { close?: { price, reason }, target?, stop?, notes? } */
exports.updatePlay = async (req, res) => {
  if (!isId(req.params.id)) return fail(res, 404, "Not found");
  const p = await TradePlay.findOne({ _id: req.params.id, owner: req.user.id });
  if (!p) return fail(res, 404, "Not found");
  const b = req.body || {};
  if (b.close) {
    const price = Number(b.close.price);
    if (!(price >= 0)) return fail(res, 400, "What price did you get out at?");
    p.status = "closed";
    p.exitPrice = price;
    p.closedAt = new Date();
    p.exitReason = ["target", "stop", "manual", "expired"].includes(b.close.reason) ? b.close.reason : "manual";
  }
  if (b.reopen) {
    p.status = "open";
    p.exitPrice = null;
    p.closedAt = null;
    p.exitReason = null;
  }
  for (const k of ["target", "stop"]) if (b[k] !== undefined) p[k] = Number(b[k]) > 0 ? Number(b[k]) : null;
  if (b.notes !== undefined) p.notes = String(b.notes).slice(0, 1000);
  await p.save();
  res.json({ success: true, play: playView(p.toObject()) });
};

/** DELETE /trading/plays/:id */
exports.deletePlay = async (req, res) => {
  if (!isId(req.params.id)) return fail(res, 404, "Not found");
  await TradePlay.deleteOne({ _id: req.params.id, owner: req.user.id });
  res.json({ success: true });
};

/** POST /trading/plays/refresh: latest prices for open plays. */
exports.refresh = async (req, res) => {
  const events = await refreshPlays(req.user.id);
  res.json({ success: true, hits: events.map((e) => ({ id: String(e.play._id), hit: e.hit, price: e.price })) });
};

// Liquid names with active options, many under $50 (prices are checked live; this is only who to look at).
const STOCK_CANDIDATES = ["SOFI", "F", "INTC", "BAC", "T", "PFE", "AAL", "CCL", "NIO", "RIVN", "LCID", "SNAP", "HOOD", "MARA", "RIOT", "CLSK", "PLUG", "NU", "GRAB", "WBD", "KVUE", "VALE", "ITUB", "BBD", "CSCO", "KO", "WFC", "C", "UBER", "SMCI", "AMD", "SIRI", "OPEN", "CHPT", "DKNG", "AFRM", "UPST", "PINS", "KMI", "XLF", "XLE", "SLV", "GDX", "TLT", "IBIT"];
const CRYPTO_CANDIDATES = ["BTC-USD", "ETH-USD", "SOL-USD", "XRP-USD", "BNB-USD", "DOGE-USD", "ADA-USD", "AVAX-USD", "LINK-USD", "LTC-USD", "DOT-USD", "BCH-USD", "XLM-USD", "TRX-USD", "HBAR-USD", "NEAR-USD", "SUI-USD", "UNI-USD", "AAVE-USD", "ATOM-USD"];

async function pool(list, n, fn) {
  const out = [];
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, list.length) }, async () => {
      while (i < list.length) {
        const item = list[i++];
        try {
          const r = await fn(item);
          if (r) out.push(r);
        } catch {
          // a symbol Yahoo won't give us is just left out
        }
      }
    }),
  );
  return out;
}

/**
 * GET /trading/discover?kind=stock|crypto&maxPrice=: symbols worth adding.
 * Stocks: today's most active plus a list of liquid names, under maxPrice,
 * with about what an at-the-money contract costs. Each ranked by how our
 * setups did on it over the last two years (average result per trade).
 */
exports.discover = async (req, res) => {
  const kind = req.query.kind === "crypto" ? "crypto" : "stock";
  const s = await settingsFor(req.user.id);
  const have = new Set(kind === "crypto" ? s.crypto : s.stocks);
  const tier = tiers.tierFor(s.accountSize);
  // Your account size's range, unless the screen asks for another top price.
  const maxPrice = Math.max(1, Math.min(10000, Number(req.query.maxPrice) || tier?.shareMax || (tier ? 10000 : 50)));
  const minPrice = tier?.shareMin ?? 2;
  let candidates;
  if (kind === "crypto") candidates = CRYPTO_CANDIDATES.map((symbol) => ({ symbol }));
  else {
    const actives = await market.mostActive(100).catch(() => []);
    const seen = new Set();
    candidates = [...(tier ? tier.stocks : []), ...actives.map((a) => a.symbol), ...STOCK_CANDIDATES].filter((x) => x && /^[A-Z.]{1,6}$/.test(x) && !seen.has(x) && seen.add(x)).map((symbol) => ({ symbol }));
    const q = await market.quotes(candidates.map((c) => c.symbol)).catch(() => ({}));
    candidates = candidates.filter((c) => q[c.symbol]?.price && q[c.symbol].price <= maxPrice && q[c.symbol].price >= minPrice).slice(0, 24);
  }
  const rows = await pool(candidates, 6, async ({ symbol }) => {
    const candles = await market.dailyCandles(symbol);
    const fit = T.symbolFit(candles);
    if (!fit || fit.n < 6) return null;
    const price = candles[candles.length - 1].close;
    const avgVolume = Math.round(candles.slice(-20).reduce((a, c) => a + c.volume, 0) / 20);
    let atm = null;
    if (kind === "stock") atm = T.atmCost(price, await market.optionChains(symbol).catch(() => []));
    if (kind === "stock" && !atm) return null; // no usable options
    return { symbol, price: Math.round(price * 100) / 100, avgVolume, fit, atm, onList: have.has(symbol), fitsBudget: atm && s.maxContract ? atm.cost <= s.maxContract : null };
  });
  rows.sort((a, b) => (b.fit.avgReturnPct ?? -99) - (a.fit.avgReturnPct ?? -99) || (b.fit.hitRate ?? 0) - (a.fit.hitRate ?? 0));
  res.json({
    success: true,
    kind,
    maxPrice: kind === "stock" ? maxPrice : null,
    minPrice: kind === "stock" ? minPrice : null,
    accountSize: s.accountSize,
    maxContract: s.maxContract,
    rows,
    note: "Ranked by how our setups did on each symbol over the last two years: the average result per trade, then how often they hit the target. Past fit, not a promise.",
  });
};

/** PATCH /trading/settings { accountSize?, useDefaults? (contract budget and weekly risk too), stocks? (no size only), crypto?, weeklyRisk?, split?, minScore?, alerts?, maxContract? } */
exports.updateSettings = async (req, res) => {
  const b = req.body || {};
  const set = {};
  // Account size. With useDefaults, also switch to its watchlists, contract
  // budget and weekly risk (the screen asks first); other fields sent in the
  // same call still win.
  const before = await settingsFor(req.user.id);
  let removed = [];
  if (b.accountSize !== undefined) {
    const tier = tiers.tierFor(b.accountSize);
    if (b.accountSize !== null && !tier) return fail(res, 400, "Pick small, medium or big.");
    set.accountSize = tier ? tier.key : null;
    if (tier) {
      // Your added symbols come along, if their price still fits the new size.
      // From no size, only lists you saved yourself come along (not the defaults).
      const raw = before.accountSize ? null : (await TradingSettings.findOne({ owner: req.user.id }).lean()) || {};
      const carry = before.accountSize ? before.extras.stocks : (raw.stocks || []).filter((x) => !tier.stocks.includes(x));
      const q = carry.length ? await market.quotes(carry).catch(() => ({})) : {};
      const keep = [];
      for (const sym of carry.filter((x) => !tier.stocks.includes(x))) {
        const why = tiers.outOfRange(tier, q[sym]?.price);
        if (why) removed.push({ symbol: sym, why });
        else keep.push(sym);
      }
      set.extraStocks = keep.slice(0, tiers.MAX_EXTRAS);
      set.extraCrypto = (before.accountSize ? before.extras.crypto : raw.crypto || []).filter((x) => !tier.crypto.includes(x)).slice(0, tiers.MAX_EXTRAS);
      if (b.useDefaults) {
        set.maxContract = tier.maxContract;
        set.weeklyRisk = tier.weeklyRisk;
      }
    } else {
      // Back to no size: your own lists are everything you had.
      set.stocks = before.stocks;
      set.crypto = before.crypto;
    }
  }
  const sized = b.accountSize !== undefined ? Boolean(set.accountSize) : Boolean(before.accountSize);
  if (sized && (b.stocks !== undefined || b.crypto !== undefined)) {
    return fail(res, 400, "With an account size, the base list is fixed. Add or remove your own symbols one at a time.");
  }
  if (b.stocks !== undefined) set.stocks = cleanSymbols(b.stocks).filter((x) => !/-USD$/.test(x));
  if (b.crypto !== undefined) set.crypto = cleanSymbols(b.crypto, 30).map((x) => (/-USD$/.test(x) ? x : `${x}-USD`));
  if (b.weeklyRisk !== undefined) set.weeklyRisk = Math.max(0, Math.min(1000000, Number(b.weeklyRisk) || 0));
  if (b.minScore !== undefined) set.minScore = Math.max(0, Math.min(100, Number(b.minScore) || 0));
  if (b.alerts !== undefined) set.alerts = Boolean(b.alerts);
  if (b.maxContract !== undefined) set.maxContract = b.maxContract === null || b.maxContract === "" || !(Number(b.maxContract) > 0) ? null : Math.min(100000, Math.round(Number(b.maxContract)));
  if (b.split) {
    const split = Object.fromEntries(["single", "double", "triple", "homeRun"].map((k) => [k, Math.max(0, Math.min(100, Number(b.split[k]) || 0))]));
    const total = Object.values(split).reduce((a, c) => a + c, 0);
    if (total !== 100) return fail(res, 400, `The base split has to add up to 100% (it's ${total}%).`);
    set.split = split;
  }
  await TradingSettings.updateOne({ owner: req.user.id }, { $set: set }, { upsert: true });
  res.json({ success: true, settings: await settingsFor(req.user.id), removed });
};

/** Everything watchlistCheck needs to judge a symbol. */
async function factsFor(symbol, kind) {
  const candles = await market.dailyCandles(symbol).catch(() => []);
  const last = candles[candles.length - 1];
  const facts = { kind, bars: candles.length, price: last?.close, avgVolume: candles.length ? candles.slice(-20).reduce((a, c) => a + (c.volume || 0), 0) / Math.min(20, candles.length) : 0, fit: candles.length >= 120 ? T.symbolFit(candles) : null, cheapest: null };
  if (kind === "stock" && last) facts.cheapest = T.cheapestUseful(last.close, await market.optionChains(symbol).catch(() => []));
  return facts;
}

/**
 * POST /trading/watchlist { symbol }: add your own symbol next to your
 * account size's list. It has to pass the size's checks (price range,
 * daily volume, affordable options, how our setups did on it); if not,
 * 422 with each check and why.
 */
exports.addSymbol = async (req, res) => {
  const s = await settingsFor(req.user.id);
  const tier = tiers.tierFor(s.accountSize);
  if (!tier) return fail(res, 400, "Pick an account size first; without one, edit your lists in Settings.");
  let symbol = cleanSymbols([req.body?.symbol])[0];
  if (!symbol) return fail(res, 400, "Which symbol?");
  const kind = req.body?.kind === "crypto" || /-USD$/.test(symbol) ? "crypto" : "stock";
  if (kind === "crypto" && !/-USD$/.test(symbol)) symbol = `${symbol}-USD`;
  const list = kind === "crypto" ? s.crypto : s.stocks;
  if (list.includes(symbol)) return fail(res, 409, `${symbol} is already on your list.`);
  const extras = kind === "crypto" ? s.extras.crypto : s.extras.stocks;
  if (extras.length >= tiers.MAX_EXTRAS) return fail(res, 400, `You can add up to ${tiers.MAX_EXTRAS} of your own. Remove one first.`);
  const verdict = tiers.watchlistCheck(tier, await factsFor(symbol, kind));
  if (!verdict.ok) return res.status(422).json({ success: false, symbol, kind, checks: verdict.checks, error: { message: `${symbol} doesn't fit a ${tier.label.toLowerCase()}.` } });
  await TradingSettings.updateOne({ owner: req.user.id }, { $set: { [kind === "crypto" ? "extraCrypto" : "extraStocks"]: [...extras, symbol] } }, { upsert: true });
  res.status(201).json({ success: true, symbol, kind, checks: verdict.checks, settings: await settingsFor(req.user.id) });
};

/** DELETE /trading/watchlist/:symbol: remove one you added (the size's own list stays). */
exports.removeSymbol = async (req, res) => {
  const s = await settingsFor(req.user.id);
  if (!s.accountSize) return fail(res, 400, "Without an account size, edit your lists in Settings.");
  const symbol = cleanSymbols([req.params.symbol])[0];
  if (!symbol) return fail(res, 400, "Which symbol?");
  if (s.base.stocks.includes(symbol) || s.base.crypto.includes(symbol)) return fail(res, 400, `${symbol} is on the ${s.accountSize}-account list, which the app keeps.`);
  const field = s.extras.crypto.includes(symbol) ? "extraCrypto" : "extraStocks";
  const now = field === "extraCrypto" ? s.extras.crypto : s.extras.stocks;
  if (!now.includes(symbol)) return fail(res, 404, `${symbol} isn't on your list.`);
  await TradingSettings.updateOne({ owner: req.user.id }, { $set: { [field]: now.filter((x) => x !== symbol) } }, { upsert: true });
  res.json({ success: true, settings: await settingsFor(req.user.id) });
};

// ── Push: scheduled scans and play alerts ──────────────────────────────

const WEEKDAY = new Set(["Mon", "Tue", "Wed", "Thu", "Fri"]);

/**
 * Called on each push run (every 5 minutes): scans when due (stocks at 10:00
 * and 15:30 on weekdays, crypto every 4 hours) and checks open plays (every
 * 15 minutes). Returns notifications in the push runner's shape.
 */
async function pushDue(owner, now = new Date()) {
  const s = await settingsFor(owner);
  const { minutes, date, weekday } = plan.localParts(now);
  const scanDoc = (await TradeScan.findOne({ owner }).lean()) || {};
  const out = [];
  const marketHours = WEEKDAY.has(weekday) && minutes >= 9 * 60 + 30 && minutes <= 16 * 60;

  const kinds = [];
  const stockSlot = WEEKDAY.has(weekday) && [10 * 60, 15 * 60 + 30].some((t) => minutes >= t && minutes < t + 15);
  if (stockSlot && (!scanDoc.lastStockScan || now - new Date(scanDoc.lastStockScan) > 60 * 60 * 1000)) kinds.push("stock");
  if (!scanDoc.lastCryptoScan || now - new Date(scanDoc.lastCryptoScan) > 4 * 60 * 60 * 1000) kinds.push("crypto");
  if (kinds.length) {
    const r = await scan(owner, { kinds, now });
    const good = r.ideas.filter((i) => i.score >= s.minScore && !(i.history.n >= 5 && i.history.hitRate < 0.35));
    if (s.alerts && good.length) {
      const name = { single: "single", double: "double", triple: "triple", homeRun: "home run" };
      const list = good.slice(0, 3).map((i) => `${i.symbol} ${name[i.base]}${i.optionsOnly ? " (puts)" : i.kind === "stock" && i.options?.length ? " (shares or calls)" : ""}`);
      out.push({ key: `trade-ideas:${kinds.join("+")}:${date}:${Math.floor(minutes / 60)}`, kind: "trading", title: `${good.length} new play${good.length === 1 ? "" : "s"}`, body: `${list.join(", ")}${good.length > 3 ? ` and ${good.length - 3} more` : ""}.`, url: "/trading" });
    }
  }

  const lastCheck = scanDoc.lastPlayCheck ? new Date(scanDoc.lastPlayCheck) : null;
  const hasCrypto = await TradePlay.exists({ owner, status: "open", kind: "crypto" });
  if ((marketHours || hasCrypto) && (!lastCheck || now - lastCheck >= 15 * 60 * 1000)) {
    await TradeScan.updateOne({ owner }, { $set: { lastPlayCheck: now } }, { upsert: true });
    for (const e of await refreshPlays(owner, now)) {
      if (!s.alerts) continue;
      const p = e.play;
      const what = p.kind === "option" ? `${p.underlying} ${p.option?.strike} ${p.option?.type}` : p.symbol;
      out.push({
        key: `trade-hit:${p._id}:${e.hit}`,
        kind: "trading",
        title: e.hit === "target" ? `Target hit: ${what}` : `Stop hit: ${what}`,
        body: `${e.hit === "target" ? "Take the base" : "Time to get out"}: now ${e.price}, in at ${p.entryPrice}. Close it in the app when you sell.`,
        url: "/trading/plays",
      });
    }
  }

  // Options expiring in two days.
  if (s.alerts && minutes >= 9 * 60 && minutes < 9 * 60 + 15) {
    const soon = await TradePlay.find({ owner, status: "open", kind: "option", "option.expiration": { $ne: null } }).lean();
    for (const p of soon) {
      const days = Math.round((new Date(p.option.expiration) - new Date(date)) / 86400000);
      if (days === 2) out.push({ key: `trade-exp:${p._id}`, kind: "trading", title: `Expires in 2 days: ${p.underlying} ${p.option.strike} ${p.option.type}`, body: "Sell or roll it before it expires.", url: "/trading/plays" });
    }
  }
  return out;
}

exports.pushDue = pushDue;
exports.scan = scan;
exports._settingsFor = settingsFor;
exports.DEFAULT_STOCKS = DEFAULT_STOCKS;
exports.DEFAULT_CRYPTO = DEFAULT_CRYPTO;
