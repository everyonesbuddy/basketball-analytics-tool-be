/**
 * Account sizes for the trading desk. Each one says what a trade should
 * cost: the share price range worth looking at, the most to pay for one
 * option contract, a starting weekly risk budget and starting watchlists.
 *
 * The lists are only who to look at: prices are checked live, so a name
 * that has grown out of a size's range is skipped, not suggested.
 * Crypto can be bought in small pieces, so every size can hold any coin.
 */

const TIERS = {
  small: {
    key: "small",
    label: "Small account",
    hint: "Up to about $2,000",
    about: "Shares from $1 to $25, and option contracts from about $10 to $50.",
    shareMin: 1,
    shareMax: 25,
    maxContract: 50,
    weeklyRisk: 50,
    stocks: ["SOFI", "F", "NIO", "PLUG", "LCID", "RIVN", "AAL", "SNAP", "OPEN", "GRAB", "NU", "BBD", "ITUB", "VALE", "T", "PFE", "KVUE", "WBD", "INTC", "MARA", "RIOT", "CLSK", "CHPT", "SIRI", "HOOD"],
    crypto: ["DOGE-USD", "XRP-USD", "ADA-USD", "XLM-USD", "HBAR-USD", "SOL-USD", "BTC-USD", "ETH-USD"],
  },
  medium: {
    key: "medium",
    label: "Medium account",
    hint: "About $2,000 to $25,000",
    about: "Shares from $5 to $150, and option contracts up to about $300.",
    shareMin: 5,
    shareMax: 150,
    maxContract: 300,
    weeklyRisk: 200,
    stocks: ["AMD", "PLTR", "UBER", "HOOD", "COIN", "BAC", "WFC", "C", "KO", "CSCO", "DKNG", "AFRM", "PINS", "SHOP", "PYPL", "DIS", "NKE", "RBLX", "SOFI", "INTC", "XLF", "XLE", "SLV", "GDX", "TLT", "IBIT"],
    crypto: ["BTC-USD", "ETH-USD", "SOL-USD", "XRP-USD", "LINK-USD", "AVAX-USD", "LTC-USD", "DOGE-USD"],
  },
  big: {
    key: "big",
    label: "Big account",
    hint: "$25,000 and up",
    about: "Any share price, and option contracts up to about $2,000.",
    shareMin: 5,
    shareMax: null,
    maxContract: 2000,
    weeklyRisk: 1000,
    stocks: ["SPY", "QQQ", "IWM", "AAPL", "MSFT", "NVDA", "AMZN", "META", "GOOGL", "TSLA", "AMD", "NFLX", "PLTR", "AVGO", "COIN", "UBER", "JPM", "GS", "LLY", "COST"],
    crypto: ["BTC-USD", "ETH-USD", "SOL-USD", "XRP-USD", "LTC-USD", "DOGE-USD", "AVAX-USD", "LINK-USD"],
  },
};

const TIER_KEYS = Object.keys(TIERS);

const tierFor = (key) => TIERS[key] || null;

/** Is this share price inside the size's range? No size: everything fits. */
function priceFits(tier, price) {
  if (!tier || !(price > 0)) return true;
  if (tier.shareMin && price < tier.shareMin) return false;
  if (tier.shareMax && price > tier.shareMax) return false;
  return true;
}

/** Why a price is outside the range, in plain words (or null when it fits). */
function outOfRange(tier, price) {
  if (priceFits(tier, price)) return null;
  const p = Math.round(price * 100) / 100;
  if (tier.shareMax && price > tier.shareMax) return `$${p} a share is over the ${tier.label.toLowerCase()} range (up to $${tier.shareMax}).`;
  return `$${p} a share is under $${tier.shareMin}: too thin to trade.`;
}

const MIN_HISTORY = 120; // trading days of prices needed to judge a symbol
const MIN_VOLUME = 500000; // shares a day, so orders fill near the quote
const MAX_EXTRAS = 20;

/**
 * Can this symbol go on your list for this account size? Pure: the caller
 * fetches the facts. Returns { ok, checks: [{ label, ok, detail }] }, every
 * check listed so the screen can say exactly why.
 *  facts: { kind, bars, price, avgVolume, fit, cheapest }
 *  fit: symbolFit() (n, hitRate, avgReturnPct) or null
 *  cheapest: cheapestUseful() ({ cost, strike, expiration }) or null
 */
function watchlistCheck(tier, facts) {
  const checks = [];
  const add = (label, ok, detail) => checks.push({ label, ok, detail });
  const { kind, bars = 0, price, avgVolume, fit, cheapest } = facts;
  add("Enough price history", bars >= MIN_HISTORY, bars >= MIN_HISTORY ? `${bars} days of prices.` : `Only ${bars} days of prices; it needs ${MIN_HISTORY} to judge it.`);
  if (kind === "stock") {
    const outside = outOfRange(tier, price);
    add("Share price fits your account", !outside, outside || `$${Math.round(price * 100) / 100} a share.`);
    const vol = Math.round(avgVolume || 0);
    add("Trades enough every day", vol >= MIN_VOLUME, vol >= MIN_VOLUME ? `About ${vol.toLocaleString("en-US")} shares a day.` : `Only about ${vol.toLocaleString("en-US")} shares a day; it needs ${MIN_VOLUME.toLocaleString("en-US")} so your orders fill near the price.`);
    if (tier?.maxContract) {
      const fits = cheapest && cheapest.cost <= tier.maxContract;
      add(
        "Has options you can afford",
        Boolean(fits),
        !cheapest
          ? "No option contracts busy enough to trade."
          : fits
            ? `Useful contracts from about $${cheapest.cost}.`
            : `The cheapest useful contract is about $${cheapest.cost}, over your $${tier.maxContract} budget.`,
      );
    }
  }
  if (fit && fit.n >= 8) {
    const lost = fit.avgReturnPct !== null && fit.avgReturnPct < 0;
    add("Our setups have worked on it", !lost, lost ? `Over two years our setups lost ${Math.abs(fit.avgReturnPct)}% a trade on average here (${fit.n} trades).` : `${fit.n} setups in two years, ${fit.avgReturnPct ?? 0}% a trade on average.`);
  }
  return { ok: checks.every((c) => c.ok), checks };
}

/** The public view of each size, for the settings screen. */
const tierList = () =>
  TIER_KEYS.map((k) => {
    const { stocks, crypto, ...rest } = TIERS[k]; // eslint-disable-line no-unused-vars
    return rest;
  });

module.exports = { TIERS, TIER_KEYS, MAX_EXTRAS, tierFor, priceFits, outOfRange, watchlistCheck, tierList };
