const test = require("node:test");
const assert = require("node:assert/strict");
const ta = require("../utils/os/ta");
const T = require("../utils/os/trading");

const close = (a, b, tol = 1e-3) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);

/** Daily candles from a list of closes, with a small range around each. */
const candles = (closes, start = new Date("2025-01-01")) =>
  closes.map((c, i) => ({ date: new Date(start.getTime() + i * 86400000).toISOString().slice(0, 10), open: c, high: c * 1.01, low: c * 0.99, close: c, volume: 1e6 }));

test("indicators match pandas_ta (what the old Python scanners used)", () => {
  const { candles: cs, ref } = require("./fixtures/pandas_ta_reference.json");
  const I = ta.indicators(cs);
  const same = (a, b) => {
    let n = 0;
    for (let i = 0; i < a.length; i++) {
      if (a[i] === null || b[i] === null) continue;
      n++;
      close(a[i], b[i], 1e-8);
    }
    assert.ok(n > 200);
  };
  same(I.rsi, ref.rsi);
  same(I.ema50, ref.ema50);
  same(I.macd.hist, ref.macdh);
  same(I.bb.lower, ref.bbl);
  same(I.bb.upper, ref.bbu);
  same(I.stoch.k, ref.k);
  same(I.stoch.d, ref.d);
  same(I.atr, ref.atr);
});

test("Black-Scholes matches the textbook example", () => {
  const c = T.blackScholes({ S: 100, K: 100, T: 1, sigma: 0.2, r: 0.05, type: "call" });
  const p = T.blackScholes({ S: 100, K: 100, T: 1, sigma: 0.2, r: 0.05, type: "put" });
  close(c.price, 10.4506);
  close(p.price, 5.5735);
  close(c.delta, 0.6368);
  close(p.delta, -0.3632);
  close(T.normCdf(1.96), 0.975, 1e-4);
  assert.equal(T.blackScholes({ S: 110, K: 100, T: 0, sigma: 0.2, type: "call" }).price, 10, "at expiry: intrinsic value");
});

test("bases: the gain that makes a single, double, triple or home run", () => {
  assert.equal(T.baseFor(1.5), null, "too small to bother");
  assert.equal(T.baseFor(4), "single");
  assert.equal(T.baseFor(7), "double");
  assert.equal(T.baseFor(15), "triple");
  assert.equal(T.baseFor(40), "homeRun");
  assert.equal(T.baseFor(20, "option"), "single");
  assert.equal(T.baseFor(35, "option"), "double");
  assert.equal(T.baseFor(80, "option"), "triple");
  assert.equal(T.baseFor(250, "option"), "homeRun");
  const split = Object.values(T.DEFAULT_SPLIT).reduce((a, b) => a + b, 0);
  assert.equal(split, 100);
});

test("a pullback in an uptrend: the rule, from indicator values", () => {
  // Two candles of indicators: yesterday and today.
  const I = {
    close: [104, 101],
    ema20: [102, 101.5],
    ema50: [98, 98.2],
    rsi: [48, 41],
    macd: { hist: [-0.6, -0.4] },
    stoch: { k: [18, 24], d: [20, 21] },
    bb: { lower: [100, 100], upper: [110, 110] },
    volRatio: [1, 0.9],
  };
  const found = T.setupsAt(I, 1).find((s) => s.key === "pullback");
  assert.ok(found);
  assert.equal(found.direction, "up");
  assert.equal(found.strength, 100, "uptrend, RSI cooled, at the lower band, stochastic turning up, MACD improving");
  assert.ok(found.reasons.includes("stochastic turning up"));
  // Not in an uptrend: no pullback, whatever else lines up.
  const down = { ...I, ema50: [106, 106] };
  assert.equal(T.setupsAt(down, 1).find((s) => s.key === "pullback"), undefined);
});

test("an idea from real-looking prices: a plan, a base, options only when bearish, and the setup's history", () => {
  // A zig-zag where every breakdown reverses: the history should say so.
  const closes = [];
  let p = 100;
  for (let i = 0; i < 252; i++) {
    p *= i % 12 >= 8 ? 0.97 : 1.015;
    closes.push(p);
  }
  const ideas = T.ideasFor("TEST", candles(closes));
  const idea = ideas.find((x) => x.setup === "breakdown");
  assert.ok(idea);
  assert.equal(idea.direction, "down");
  assert.equal(idea.optionsOnly, true, "a bearish stock idea is a put idea");
  assert.ok(idea.stop > idea.entry && idea.target < idea.entry);
  assert.ok(idea.rewardRisk >= 1.5);
  assert.equal(idea.base, "double");
  assert.ok(idea.history.n >= 10);
  assert.equal(idea.history.hitRate, 0, "this setup failed every time on this chart");
  assert.equal(T.ideasFor("BTC-USD", candles(closes), { kind: "crypto" }).filter((x) => x.direction === "down").length, 0, "crypto: long only");
});

test("history counts wins, losses and timeouts without double counting", () => {
  const closes = Array.from({ length: 200 }, (_, i) => 100 + Math.sin(i / 3) * 5);
  const cs = candles(closes);
  const I = ta.indicators(cs);
  const h = T.history(cs, I, "pullback", 3, 2);
  assert.equal(h.n, h.wins + h.losses + h.timeouts);
});

test("support and resistance from swing points", () => {
  const closes = [10, 11, 12, 13, 12, 11, 10, 9, 10, 11, 12, 13, 14, 13, 12, 11, 12, 13, 14, 15, 16, 15, 14, 13, 12];
  const { supports, resistances } = T.levels(candles(closes));
  assert.ok(supports.some((s) => Math.abs(s - 9 * 0.99) < 0.01), "the 9 low");
  assert.ok(resistances.some((r) => Math.abs(r - 14 * 1.01) < 0.01), "the 14 high");
});

test("option ladder: one contract per base from the chain, priced and projected", () => {
  const now = new Date("2026-11-23T15:00:00Z");
  const idea = { direction: "up", price: 100, target: 108, stop: 96 };
  const exp35 = new Date(now.getTime() + 35 * 86400000);
  const exp14 = new Date(now.getTime() + 14 * 86400000);
  const chainFor = (exp) => {
    const T_ = (exp - now) / 86400000 / 365;
    return {
      expiration: exp,
      calls: [80, 85, 90, 95, 100, 105, 110, 115, 120].map((K) => {
        const mid = T.blackScholes({ S: 100, K, T: T_, sigma: 0.35, type: "call" }).price;
        return { contractSymbol: `TEST${K}C${exp.toISOString().slice(5, 10)}`, strike: K, bid: mid * 0.97, ask: mid * 1.03, impliedVolatility: 0.35, openInterest: 500, volume: 40 };
      }),
      puts: [],
    };
  };
  const picks = T.optionLadder(idea, [chainFor(exp35), chainFor(exp14)], { now });
  const by = Object.fromEntries(picks.map((p) => [p.intent, p]));
  assert.ok(by.single && by.double && by.triple && by.homeRun, "a contract for each base");
  assert.ok(by.single.strike < 100 && by.double.strike >= 95 && by.triple.strike > 100, "deeper in the money for safer bases");
  assert.equal(by.homeRun.days, 14, "the home run is short-dated");
  assert.ok(by.single.gainPct < by.double.gainPct && by.double.gainPct < by.triple.gainPct, "more upside, further out");
  assert.ok(by.homeRun.gainPct >= 100, "the home run more than doubles at the target");
  assert.ok(by.single.lossPct < by.homeRun.lossPct, "and the safer pick loses less at the stop");
  assert.equal(by.single.type, "call");
  close(by.double.cost, by.double.mid * 100, 1);
});

test("option ladder with a budget: each base picks what fits, flags what doesn't, adds a budget pick", () => {
  const now = new Date("2026-11-23T15:00:00Z");
  const idea = { direction: "up", price: 100, target: 108, stop: 96 };
  const exps = [14, 35].map((d) => new Date(now.getTime() + d * 86400000));
  const chains = exps.map((exp) => {
    const T_ = (exp - now) / 86400000 / 365;
    return {
      expiration: exp,
      calls: [80, 85, 90, 95, 100, 102.5, 105, 107.5, 110, 115, 120].map((K) => {
        const mid = T.blackScholes({ S: 100, K, T: T_, sigma: 0.35, type: "call" }).price;
        return { contractSymbol: `B${K}C${exp.toISOString().slice(5, 10)}`, strike: K, bid: mid * 0.97, ask: mid * 1.03, impliedVolatility: 0.35, openInterest: 500, volume: 40 };
      }),
      puts: [],
    };
  });
  const free = T.optionLadder(idea, chains, { now });
  assert.ok(free.every((p) => p.overBudget === false), "no budget: nothing over it");
  const picks = T.optionLadder(idea, chains, { now, maxCost: 150 });
  const single = picks.find((p) => p.intent === "single");
  assert.ok(single.overBudget && single.cost > 150, "an in-the-money contract on a $100 stock can't fit $150: shown, flagged");
  const fitting = picks.filter((p) => !p.overBudget);
  assert.ok(fitting.length >= 1 && fitting.every((p) => p.cost <= 150), "what fits stays under $150");
  const budget = picks.find((p) => p.intent === "budget");
  if (fitting.filter((p) => p.intent !== "budget").length < 2) assert.ok(budget && budget.cost <= 150 && budget.gainPct > 0, "and a best-under-budget pick is added");
});

test("symbol fit: every setup replayed with its own plan; ATM contract cost", () => {
  // A steady uptrend with regular dips: pullbacks should mostly work.
  const closes = Array.from({ length: 400 }, (_, i) => 50 + i * 0.1 + 3 * Math.sin(i / 4));
  const fit = T.symbolFit(candles(closes));
  assert.ok(fit && fit.n > 5, JSON.stringify(fit));
  assert.equal(fit.wins + fit.losses + fit.timeouts, fit.n);
  assert.ok(fit.hitRate >= 0 && fit.hitRate <= 1);
  assert.equal(T.symbolFit(candles(closes.slice(0, 50))), null, "too little history");
  const now = new Date("2026-11-23T15:00:00Z");
  const exp = new Date(now.getTime() + 35 * 86400000);
  const calls = [18, 19, 20, 21, 22].map((K) => {
    const mid = T.blackScholes({ S: 20, K, T: 35 / 365, sigma: 0.5, type: "call" }).price;
    return { strike: K, bid: mid * 0.97, ask: mid * 1.03, impliedVolatility: 0.5, openInterest: 900 };
  });
  const atm = T.atmCost(20, [{ expiration: exp, calls }], { now });
  assert.ok(atm.strike === 20 || atm.strike === 21, JSON.stringify(atm));
  assert.ok(atm.cost > 50 && atm.cost < 250, "a $20 stock's ATM call costs about $100–200");
});

test("sizing: a stop-out loses about the base's share of the weekly risk", () => {
  const s = T.sizeFor({ base: "single", kind: "stock", entry: 100, stop: 95 }, { weeklyRisk: 200 });
  assert.equal(s.budget, 100);
  assert.equal(s.qty, 20, "$100 risk at $5 a share");
  const hr = T.sizeFor({ base: "homeRun", kind: "option", premium: 0.5 }, { weeklyRisk: 400 });
  assert.equal(hr.qty, 0, "a $50 contract doesn't fit a $20 home-run budget");
  const hr2 = T.sizeFor({ base: "homeRun", kind: "option", premium: 0.15 }, { weeklyRisk: 400 });
  assert.equal(hr2.qty, 1);
});

test("tracked plays: target and stop checks, returns and the record by base", () => {
  const open = { status: "open", kind: "stock", direction: "up", entryPrice: 100, target: 108, stop: 96 };
  assert.equal(T.checkPlay(open, 109), "target");
  assert.equal(T.checkPlay(open, 95), "stop");
  assert.equal(T.checkPlay(open, 101), null);
  const put = { status: "open", kind: "option", direction: "down", entryPrice: 2, target: 3, stop: 1 };
  assert.equal(T.checkPlay(put, 3.2), "target", "a put's premium rises when the stock falls");
  const plays = [
    { status: "closed", base: "single", kind: "stock", direction: "up", entryPrice: 100, exitPrice: 104, qty: 10 },
    { status: "closed", base: "single", kind: "stock", direction: "up", entryPrice: 100, exitPrice: 97, qty: 10 },
    { status: "closed", base: "homeRun", kind: "option", direction: "up", entryPrice: 0.5, exitPrice: 2, qty: 2 },
    { status: "open", base: "double", kind: "crypto", direction: "up", entryPrice: 1, qty: 1 },
  ];
  const r = T.record(plays);
  assert.equal(r.open, 1);
  assert.equal(r.byBase.single.plays, 2);
  assert.equal(r.byBase.single.hitRate, 0.5);
  assert.equal(r.byBase.single.pl, 10);
  assert.equal(r.byBase.homeRun.avgReturnPct, 300);
  assert.equal(r.byBase.homeRun.pl, 300, "2 contracts × 100 × $1.50");
  assert.equal(r.all.pl, 310);
});

test("push run: stocks scan at 10:00 on a weekday and alert; open plays that hit their target alert once", async () => {
  const market = require("../services/os/market");
  const { TradingSettings, TradeScan, TradePlay } = require("../models/tradingModels");
  const ctl = require("../controllers/trading.controller");
  const closes = [];
  let p = 100;
  for (let i = 0; i < 252; i++) {
    p *= i % 12 >= 8 ? 0.97 : 1.015;
    closes.push(p);
  }
  const series = candles(closes);
  const orig = { dc: market.dailyCandles, oc: market.optionChains, q: market.quotes, sf: TradingSettings.findOne, tf: TradeScan.findOne, tu: TradeScan.updateOne, pf: TradePlay.find, pe: TradePlay.exists };
  const lean = (v) => ({ lean: async () => v });
  let saved = null;
  const play = { _id: "p1", kind: "stock", symbol: "AAPL", underlying: "AAPL", status: "open", direction: "up", entryPrice: 100, target: 108, stop: 96, hit: null, save: async () => {} };
  market.dailyCandles = async () => series;
  market.optionChains = async () => [];
  market.quotes = async () => ({ AAPL: { price: 109 } });
  TradingSettings.findOne = () => lean({ stocks: ["AAPL"], crypto: [], minScore: 0, alerts: true });
  TradeScan.findOne = () => lean(saved);
  TradeScan.updateOne = async (q, u) => {
    saved = { ...(saved || {}), ...u.$set };
  };
  TradePlay.find = (q) => (q.kind === "option" ? lean([]) : Promise.resolve([play]));
  TradePlay.exists = async () => null;
  try {
    // Monday 2026-11-23, 10:05 in New York.
    const now = new Date("2026-11-23T15:05:00Z");
    const out = await ctl.pushDue("owner1", now);
    assert.ok(saved.lastStockScan, "stocks were scanned in the 10:00 slot");
    assert.ok(saved.ideas.some((i) => i.symbol === "AAPL"), "the scan's ideas are saved");
    const hit = out.find((n) => n.key === "trade-hit:p1:target");
    assert.ok(hit, "the play's target hit is announced");
    assert.match(hit.title, /Target hit: AAPL/);
    assert.equal(play.hit, "target");
    // The breakdown idea on this chart has a poor history, so it doesn't trigger an "ideas" alert.
    assert.equal(out.filter((n) => n.key.startsWith("trade-ideas")).length, 0);
    // Ten minutes later: no new scan, no repeat alert.
    const again = await ctl.pushDue("owner1", new Date(now.getTime() + 10 * 60000));
    assert.equal(again.length, 0);
  } finally {
    Object.assign(market, { dailyCandles: orig.dc, optionChains: orig.oc, quotes: orig.q });
    TradingSettings.findOne = orig.sf;
    TradeScan.findOne = orig.tf;
    TradeScan.updateOne = orig.tu;
    TradePlay.find = orig.pf;
    TradePlay.exists = orig.pe;
  }
});

test("targets stay within about 4 daily ranges, and a poor history pulls the score down", () => {
  // A long climb then a sharp drop: the old high is far above, but the target stops at 4 ATR.
  const closes = [];
  let p = 50;
  for (let i = 0; i < 200; i++) closes.push((p *= 1.01));
  for (let i = 0; i < 60; i++) closes.push((p *= 0.985));
  const cs = candles(closes);
  const I = ta.indicators(cs);
  const plan = T.planFor(cs, I, cs.length - 1, "up");
  if (plan) assert.ok(plan.target <= plan.entry + T.MAX_TARGET_ATR * plan.atr + 1e-9);

  const good = T.scoreFor(80, 3.5, { n: 10, hitRate: 0.7, avgReturnPct: 3 });
  const bad = T.scoreFor(80, 3.5, { n: 6, hitRate: 1 / 6, avgReturnPct: 1.8 });
  const unknown = T.scoreFor(80, 3.5, { n: 1, hitRate: 1, avgReturnPct: 5 });
  assert.ok(good > unknown && unknown > bad - 10, `${good} > ${unknown}; bad ${bad}`);
  assert.ok(bad < 60, "the COIN case (1 of 6) no longer scores in the 70s");
  assert.ok(good >= 80);
});

// ── Account sizes ────────────────────────────────────────────────────
const tiers = require("../utils/os/accountTiers");

test("account sizes: small, medium and big, each with a price range and contract budget", () => {
  assert.deepEqual(tiers.TIER_KEYS, ["small", "medium", "big"]);
  const small = tiers.tierFor("small");
  assert.equal(small.shareMax, 25);
  assert.equal(small.maxContract, 50);
  assert.equal(tiers.tierFor("big").shareMax, null);
  assert.equal(tiers.tierFor("nope"), null);
  // The screen's list leaves out the watchlists.
  assert.equal(tiers.tierList()[0].stocks, undefined);
});

test("account sizes: share price ranges", () => {
  const small = tiers.tierFor("small");
  assert.equal(tiers.priceFits(small, 12), true);
  assert.equal(tiers.priceFits(small, 25), true);
  assert.equal(tiers.priceFits(small, 180), false);
  assert.equal(tiers.priceFits(small, 0.4), false);
  assert.equal(tiers.priceFits(tiers.tierFor("big"), 900), true);
  // No size picked: everything fits.
  assert.equal(tiers.priceFits(null, 900), true);
  assert.match(tiers.outOfRange(small, 180.456), /\$180\.46 a share is over the small account range \(up to \$25\)/);
  assert.match(tiers.outOfRange(small, 0.4), /under \$1/);
  assert.equal(tiers.outOfRange(small, 10), null);
});

test("account sizes: every size has watchlists to start from", () => {
  for (const k of tiers.TIER_KEYS) {
    const t = tiers.tierFor(k);
    assert.ok(t.stocks.length >= 15, k);
    assert.ok(t.crypto.every((c) => /-USD$/.test(c)), k);
    assert.ok(t.weeklyRisk > 0 && t.maxContract > 0, k);
  }
});

test("watchlist check: what a small account can add", () => {
  const small = tiers.tierFor("small");
  const good = { kind: "stock", bars: 500, price: 14.2, avgVolume: 9e6, fit: { n: 12, hitRate: 0.55, avgReturnPct: 1.4 }, cheapest: { cost: 32, strike: 15, expiration: "2027-01-15" } };
  assert.equal(tiers.watchlistCheck(small, good).ok, true);

  const pricey = tiers.watchlistCheck(small, { ...good, price: 240 });
  assert.equal(pricey.ok, false);
  assert.match(pricey.checks.find((c) => !c.ok).detail, /over the small account range/);

  const thin = tiers.watchlistCheck(small, { ...good, avgVolume: 120000 });
  assert.equal(thin.checks.find((c) => !c.ok).label, "Trades enough every day");

  const dearOptions = tiers.watchlistCheck(small, { ...good, cheapest: { cost: 140 } });
  assert.match(dearOptions.checks.find((c) => !c.ok).detail, /about \$140, over your \$50 budget/);

  const noOptions = tiers.watchlistCheck(small, { ...good, cheapest: null });
  assert.equal(noOptions.ok, false);

  const loser = tiers.watchlistCheck(small, { ...good, fit: { n: 10, hitRate: 0.2, avgReturnPct: -2.1 } });
  assert.match(loser.checks.find((c) => !c.ok).detail, /lost 2.1% a trade/);

  // A new listing without two years of prices can't be judged yet.
  assert.equal(tiers.watchlistCheck(small, { ...good, bars: 40, fit: null }).ok, false);

  // Crypto: history (and setups) only; any coin fits any size.
  assert.equal(tiers.watchlistCheck(small, { kind: "crypto", bars: 700, price: 60000, fit: null }).ok, true);
});

test("cheapestUseful: the cheapest call that isn't a lottery ticket", () => {
  const now = new Date("2026-12-01T15:00:00Z");
  const exp = new Date("2026-12-31T21:00:00Z");
  const call = (strike, bid, ask, iv = 0.6, oi = 500) => ({ strike, bid, ask, impliedVolatility: iv, openInterest: oi, contractSymbol: `X${strike}` });
  const chains = [{ expiration: exp, calls: [call(20, 1.0, 1.1), call(23, 0.3, 0.34), call(30, 0.02, 0.04), call(21, 0.6, 0.66, 0.6, 10)], puts: [] }];
  const c = T.cheapestUseful(20, chains, { now });
  // Strike 30 is too far out (tiny delta), strike 21 has too few open; strike 23 is the cheapest useful one.
  assert.equal(c.strike, 23);
  assert.equal(c.cost, 32);
  assert.equal(T.cheapestUseful(20, [], { now }), null);
});

test("watchlist: add checked symbols, keep the base list, carry extras on a size change", async () => {
  const market = require("../services/os/market");
  const { TradingSettings } = require("../models/tradingModels");
  const ctl = require("../controllers/trading.controller");
  const orig = { dc: market.dailyCandles, oc: market.optionChains, q: market.quotes, sf: TradingSettings.findOne, su: TradingSettings.updateOne };
  let doc = { accountSize: "small", extraStocks: [] };
  TradingSettings.findOne = () => ({ lean: async () => doc });
  TradingSettings.updateOne = async (q, u) => {
    doc = { ...doc, ...u.$set };
  };
  const flat = (price, volume = 2e6) => Array.from({ length: 300 }, (_, i) => ({ date: `d${i}`, open: price, high: price * 1.01, low: price * 0.99, close: price, volume }));
  const prices = { CHEAP: 12, PRICEY: 300, THIN: 9, NVDA: 180 };
  market.dailyCandles = async (s) => flat(prices[s] ?? 10, s === "THIN" ? 50000 : 2e6);
  const exp = new Date(Date.now() + 30 * 86400000);
  market.optionChains = async () => [{ expiration: exp, calls: [{ strike: 13, bid: 0.3, ask: 0.34, impliedVolatility: 0.6, openInterest: 900 }], puts: [] }];
  market.quotes = async (list) => Object.fromEntries(list.map((s) => [s, { price: prices[s] ?? 10 }]));
  const call = async (fn, req) => {
    const out = { status: 200, body: null };
    const res = { status: (c) => ((out.status = c), res), json: (b) => ((out.body = b), res) };
    await fn({ user: { id: "o1" }, body: {}, params: {}, ...req }, res);
    return out;
  };
  try {
    const ok = await call(ctl.addSymbol, { body: { symbol: "cheap" } });
    assert.equal(ok.status, 201);
    assert.deepEqual(doc.extraStocks, ["CHEAP"]);
    assert.ok(ok.body.settings.stocks.includes("SOFI") && ok.body.settings.stocks.includes("CHEAP"));

    const no = await call(ctl.addSymbol, { body: { symbol: "PRICEY" } });
    assert.equal(no.status, 422);
    assert.ok(no.body.checks.some((c) => !c.ok && /over the small account range/.test(c.detail)));
    const thin = await call(ctl.addSymbol, { body: { symbol: "THIN" } });
    assert.equal(thin.status, 422);
    assert.equal((await call(ctl.addSymbol, { body: { symbol: "CHEAP" } })).status, 409);

    // The size's own list can't be removed or replaced.
    assert.equal((await call(ctl.removeSymbol, { params: { symbol: "SOFI" } })).status, 400);
    assert.equal((await call(ctl.updateSettings, { body: { stocks: "AAPL" } })).status, 400);

    // Medium: CHEAP comes along (still in range); big doesn't drop it either.
    const med = await call(ctl.updateSettings, { body: { accountSize: "medium" } });
    assert.equal(med.status, 200);
    assert.deepEqual(doc.extraStocks, ["CHEAP"]);
    // Back to small with a pricey extra: it's removed, with the reason.
    doc.extraStocks = ["CHEAP", "NVDA"];
    const back = await call(ctl.updateSettings, { body: { accountSize: "small", useDefaults: true } });
    assert.deepEqual(doc.extraStocks, ["CHEAP"]);
    assert.equal(back.body.removed[0].symbol, "NVDA");
    assert.equal(doc.maxContract, 50);

    const gone = await call(ctl.removeSymbol, { params: { symbol: "CHEAP" } });
    assert.equal(gone.status, 200);
    assert.deepEqual(doc.extraStocks, []);
  } finally {
    Object.assign(market, { dailyCandles: orig.dc, optionChains: orig.oc, quotes: orig.q });
    TradingSettings.findOne = orig.sf;
    TradingSettings.updateOne = orig.su;
  }
});

// ── Advice for open plays ──────────────────────────────────────────────

const call = (over = {}) => ({
  kind: "option",
  status: "open",
  symbol: "SOFI270116C00015000",
  underlying: "SOFI",
  direction: "up",
  base: "double",
  option: { type: "call", strike: 15, expiration: "2027-01-16" },
  entryPrice: 1.2,
  qty: 2,
  target: 1.8,
  stop: 0.7,
  underlyingTarget: 17,
  underlyingStop: 14,
  openedAt: "2026-12-20T15:00:00Z",
  lastPrice: 1.3,
  underlyingPrice: 15.6,
  ...over,
});

test("adviceFor: on plan → hold, with a sell-by date before expiration", () => {
  const a = T.adviceFor(call(), { today: "2026-12-28" });
  assert.equal(a.action, "hold");
  assert.equal(a.daysLeft, 19);
  assert.equal(a.moneyness, "in");
  assert.equal(a.breakeven, 16.2);
  assert.equal(a.exitBy, "2027-01-13", "3 days before expiration, inside the 4-week window");
  assert.match(a.reasons.join(" "), /Sell when SOFI reaches \$17\.00/);
  assert.match(a.reasons.join(" "), /Don't hold it to expiration/);
});

test("adviceFor: the stock past its stop → cut now, even if the option price hasn't caught up", () => {
  const a = T.adviceFor(call({ underlyingPrice: 13.8, lastPrice: 0.9 }), { today: "2026-12-28" });
  assert.equal(a.action, "cut");
  assert.equal(a.urgency, "now");
});

test("adviceFor: target hit → sell a single or double, half of a home run", () => {
  assert.equal(T.adviceFor(call({ underlyingPrice: 17.2, lastPrice: 2.4 }), { today: "2026-12-28" }).headline, "Target hit: take the base and sell.");
  assert.equal(T.adviceFor(call({ base: "homeRun", underlyingPrice: 17.2, lastPrice: 2.4 }), { today: "2026-12-28" }).headline, "Target hit: sell at least half.");
});

test("adviceFor: near expiration", () => {
  const today = (d) => ({ today: d });
  assert.equal(T.adviceFor(call(), today("2027-01-16")).headline, "Expires today: sell before the 4:00 PM ET close.");
  assert.equal(T.adviceFor(call(), today("2027-01-15")).action, "sell");
  assert.equal(T.adviceFor(call(), today("2027-01-11")).action, "take_profit", "up with under a week left");
  assert.equal(T.adviceFor(call({ underlyingPrice: 14.6, lastPrice: 1.0 }), today("2027-01-11")).action, "cut", "losing and out of the money");
  assert.equal(T.adviceFor(call(), today("2027-01-20")).headline, "Expired: record how it ended.");
});

test("adviceFor: near the target → trim; near the stop → keep to the plan; window passed → consider closing", () => {
  assert.equal(T.adviceFor(call({ underlyingPrice: 16.4, lastPrice: 1.7 }), { today: "2026-12-28" }).action, "trim");
  const near = T.adviceFor(call({ underlyingPrice: 14.4, lastPrice: 0.9 }), { today: "2026-12-28" });
  assert.equal(near.action, "watch");
  assert.match(near.headline, /Close to your stop/);
  const shares = { kind: "stock", status: "open", symbol: "F", underlying: "F", direction: "up", base: "single", entryPrice: 10, qty: 50, target: 10.5, stop: 9.6, openedAt: "2026-11-01T15:00:00Z", lastPrice: 9.95 };
  assert.match(T.adviceFor(shares, { today: "2026-12-28" }).headline, /window has passed/);
  assert.equal(T.adviceFor({ ...shares, openedAt: "2026-12-20T15:00:00Z" }, { today: "2026-12-28" }).action, "hold");
});

test("hitFor: options count the stock's levels too; puts the other way", () => {
  assert.equal(T.hitFor(call(), 1.3, 17.1), "target");
  assert.equal(T.hitFor(call(), 1.3, 13.9), "stop");
  assert.equal(T.hitFor(call(), 1.3, 15.5), null);
  const put = call({ direction: "down", option: { type: "put", strike: 15, expiration: "2027-01-16" }, underlyingTarget: 13, underlyingStop: 16 });
  assert.equal(T.hitFor(put, 1.3, 12.9), "target");
  assert.equal(T.hitFor(put, 1.3, 16.2), "stop");
});
