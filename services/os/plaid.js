/**
 * Plaid over its REST API (no SDK): link tokens, token exchange, accounts and
 * transaction sync. Read-only products only; nothing here can move money.
 *
 * Settings (Heroku config vars): PLAID_CLIENT_ID, PLAID_SECRET, PLAID_ENV
 * (sandbox or production; the free Trial plan is production), and optionally
 * PLAID_REDIRECT_URI for banks that sign in through their own site (OAuth).
 */
const axios = require("axios");

const HOSTS = { sandbox: "https://sandbox.plaid.com", production: "https://production.plaid.com" };
const env = () => (process.env.PLAID_ENV || "sandbox").toLowerCase();
const configured = () => Boolean(process.env.PLAID_CLIENT_ID && process.env.PLAID_SECRET && HOSTS[env()]);

class PlaidError extends Error {
  constructor(data, status) {
    super(data?.display_message || data?.error_message || "The bank connection service returned an error.");
    this.code = data?.error_code || "PLAID_ERROR";
    this.type = data?.error_type || null;
    this.status = status || 502;
  }
}

async function call(path, body) {
  if (!configured()) throw new PlaidError({ error_code: "NOT_CONFIGURED", error_message: "Bank connections aren't set up yet (PLAID_CLIENT_ID, PLAID_SECRET, PLAID_ENV)." }, 503);
  try {
    const r = await axios.post(`${HOSTS[env()]}${path}`, { client_id: process.env.PLAID_CLIENT_ID, secret: process.env.PLAID_SECRET, ...body }, { timeout: 30000 });
    return r.data;
  } catch (err) {
    if (err.response) throw new PlaidError(err.response.data, err.response.status >= 500 ? 502 : 400);
    throw new PlaidError({ error_message: "Couldn't reach the bank connection service." }, 502);
  }
}

/** A link token for Plaid Link: a new bank, or (with accessToken) fixing a connection that needs you to sign in again. */
function linkToken(userId, { accessToken } = {}) {
  const body = {
    client_name: "Personal OS",
    language: "en",
    country_codes: ["US"],
    user: { client_user_id: String(userId) },
    ...(process.env.PLAID_REDIRECT_URI ? { redirect_uri: process.env.PLAID_REDIRECT_URI } : {}),
  };
  if (accessToken) body.access_token = accessToken;
  else {
    body.products = ["transactions"];
    body.transactions = { days_requested: 730 };
  }
  return call("/link/token/create", body);
}

const exchange = (publicToken) => call("/item/public_token/exchange", { public_token: publicToken });
const accounts = (accessToken) => call("/accounts/get", { access_token: accessToken });
const institution = (id) => call("/institutions/get_by_id", { institution_id: id, country_codes: ["US"] }).then((r) => r.institution);
const removeItem = (accessToken) => call("/item/remove", { access_token: accessToken });

/** Every change since the cursor (added, modified, removed), page by page. */
async function syncTransactions(accessToken, cursor) {
  const out = { added: [], modified: [], removed: [], cursor: cursor || null };
  for (let page = 0; page < 40; page++) {
    const r = await call("/transactions/sync", { access_token: accessToken, cursor: out.cursor || undefined, count: 500 });
    out.added.push(...(r.added || []));
    out.modified.push(...(r.modified || []));
    out.removed.push(...(r.removed || []));
    out.cursor = r.next_cursor;
    if (!r.has_more) break;
  }
  return out;
}

module.exports = { configured, env, linkToken, exchange, accounts, institution, removeItem, syncTransactions, PlaidError };
