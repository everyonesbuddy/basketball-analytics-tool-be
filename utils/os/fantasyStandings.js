/**
 * League standings you keep up to date yourself (a paste from ESPN's
 * standings page, or +W/+L taps): each team's record, rank and playoff
 * status. The trade advice uses it: teams out of the race are likely
 * sellers, teams on the bubble want starters, leaders rarely sell.
 */

const STATUSES = ["in", "bubble", "out"];
const games = (t) => (t.wins || 0) + (t.losses || 0) + (t.ties || 0);
const pct = (t) => (games(t) ? ((t.wins || 0) + 0.5 * (t.ties || 0)) / games(t) : 0);
const record = (t) => `${t.wins || 0}-${t.losses || 0}${t.ties ? `-${t.ties}` : ""}`;
const ordinal = (n) => `${n}${n % 10 === 1 && n % 100 !== 11 ? "st" : n % 10 === 2 && n % 100 !== 12 ? "nd" : n % 10 === 3 && n % 100 !== 13 ? "rd" : "th"}`;
// Games behind b: half the difference in wins plus losses.
const behind = (a, b) => ((b.wins || 0) - (a.wins || 0) + ((a.losses || 0) - (b.losses || 0))) / 2;

/**
 * Every team ranked by record, with its playoff status.
 * Regular season: inside the playoff spots is "in", unless the first team
 * outside is less than a game back (then it's "bubble"); outside and within
 * a game of the last spot is "bubble"; further back is "out".
 * Playoffs: outside the playoff spots is "out"; your marks (a team that lost)
 * win. A status you set always wins.
 */
function standings(league, { playoffs = false } = {}) {
  const teams = (league.teams || []).map((t) => ({
    teamId: String(t._id),
    name: t.name,
    mine: Boolean(t.mine),
    wins: t.wins || 0,
    losses: t.losses || 0,
    ties: t.ties || 0,
    // Points scored (ESPN's PF): breaks ties in the standings, and so in waiver order.
    pointsFor: Number(t.pointsFor) || 0,
    // A status you set (or the older "out of the playoffs" mark).
    set: STATUSES.includes(t.status) ? t.status : t.eliminated ? "out" : null,
  }));
  const any = teams.some((t) => games(t) > 0);
  // Same record: more points scored ranks higher (your league's tiebreaker).
  const sorted = [...teams].sort((a, b) => pct(b) - pct(a) || b.wins - a.wins || a.losses - b.losses || b.pointsFor - a.pointsFor || a.name.localeCompare(b.name));
  const spots = Math.min(league.playoffTeams || 0, sorted.length);
  const lastIn = sorted[spots - 1];
  const firstOut = sorted[spots];
  return sorted.map((t, i) => {
    const rank = i + 1;
    let auto = null;
    if (any && spots) {
      if (playoffs) auto = rank <= spots ? "in" : "out";
      else if (rank <= spots) auto = firstOut && behind(firstOut, t) < 1 ? "bubble" : "in";
      else auto = lastIn && behind(t, lastIn) <= 1 ? "bubble" : "out";
    }
    const status = t.set || auto;
    return { ...t, rank, record: record(t), auto, status, gamesBehind: lastIn && rank > spots ? behind(t, lastIn) : 0 };
  });
}

/** A few words on where a team stands, for trade advice. */
function standingNote(row) {
  if (!row) return "";
  const where = row.wins || row.losses || row.ties ? `${ordinal(row.rank)}, ${row.record}` : "";
  if (row.status === "out") return `${where ? `${where}, ` : ""}out of the playoffs: likely to sell`;
  if (row.status === "bubble") return `${where ? `${where}, ` : ""}on the bubble: they'll want starters`;
  if (row.status === "in") return `${where ? `${where}, ` : ""}in the playoffs: less likely to sell starters`;
  return where;
}

/** Sort order for trade partners: sellers first. */
const partnerOrder = (status) => ({ out: 0, bubble: 1, in: 3 })[status] ?? 2;

/**
 * Reads standings pasted from ESPN (or typed: "Team Name 9-4"). Finds each
 * of your league's team names and the first record (W-L or W-L-T) after it.
 * Returns { rows: [{ teamId, name, wins, losses, ties }], missing: [names] }.
 */
function parseStandings(text, teams) {
  const src = String(text || "").replace(/\r/g, "");
  const lower = src.toLowerCase();
  const found = [];
  // Longest names first, so "Team Ten" doesn't match inside "Team Tension".
  const byLength = [...teams].sort((a, b) => b.name.length - a.name.length);
  const taken = [];
  for (const t of byLength) {
    const name = t.name.trim().toLowerCase();
    if (!name) continue;
    let at = -1;
    let from = 0;
    while ((at = lower.indexOf(name, from)) !== -1) {
      const end = at + name.length;
      if (!taken.some(([s, e]) => at < e && end > s)) break;
      from = at + 1;
    }
    if (at === -1) continue;
    taken.push([at, at + name.length]);
    found.push({ team: t, at, end: at + name.length });
  }
  found.sort((a, b) => a.at - b.at);
  const rows = [];
  for (let i = 0; i < found.length; i++) {
    const f = found[i];
    // The record is between this team's name and the next team's.
    const stop = i + 1 < found.length ? found[i + 1].at : src.length;
    const chunk = src.slice(f.end, stop);
    // "10-3" or "10-3-0" (ESPN's league page) ...
    const m = /(\d{1,2})\s*-\s*(\d{1,2})(?:\s*-\s*(\d{1,2}))?/.exec(chunk);
    if (m) {
      // Points scored, if it's there: the first number of 100 or more after the record.
      const after = chunk.slice(m.index + m[0].length).replace(/(\d),(\d{3})/g, "$1$2");
      const pf = (after.match(/\d+(?:\.\d+)?/g) || []).map(Number).find((x) => x >= 100);
      rows.push({ teamId: String(f.team._id), name: f.team.name, wins: Number(m[1]), losses: Number(m[2]), ties: m[3] ? Number(m[3]) : 0, ...(pf ? { pointsFor: pf } : {}) });
      continue;
    }
    // ... or ESPN's standings table, columns W, L, T, then the win percentage (".769").
    const flat = chunk.replace(/(\d),(\d{3})/g, "$1$2"); // "1,523.4" → "1523.4"
    const nums = flat.match(/\d*\.\d+|\d+(?:\.\d+)?/g) || [];
    const ints = [];
    for (const n of nums) {
      if (n.includes(".")) break;
      ints.push(Number(n));
    }
    if (ints.length < 2 || ints.length > 3) continue;
    // Then GB and PF (points for): PF is the first number of 100 or more after the record.
    const pf = nums.slice(ints.length).map(Number).find((x) => x >= 100);
    rows.push({ teamId: String(f.team._id), name: f.team.name, wins: ints[0], losses: ints[1], ties: ints[2] || 0, ...(pf ? { pointsFor: pf } : {}) });
  }
  const got = new Set(rows.map((r) => r.teamId));
  return { rows, missing: teams.filter((t) => !got.has(String(t._id))).map((t) => t.name) };
}

module.exports = { standings, standingNote, partnerOrder, parseStandings, STATUSES };
