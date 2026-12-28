/**
 * NBA fantasy (head to head points, daily lineups): what each player is worth
 * a game under your league's scoring, the best lineup for each day, the week's
 * projection for you and your opponent, free agents to stream into empty days,
 * injury moves, and 2-for-1 trade ideas. Pure functions; the controller brings
 * ESPN's players and the NBA schedule.
 */
const C = require("../../config/os/nbaLeague");

const DAY_MS = 86400000;
const round = (n, d = 1) => (n === null || n === undefined || !Number.isFinite(n) ? null : Math.round(n * 10 ** d) / 10 ** d);
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

// ── Dates (the NBA runs on Eastern time) ─────────────────────────────────

/** YYYY-MM-DD in New York for a time. */
function etDate(t) {
  return new Date(t).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
}
const addDays = (date, n) => new Date(Date.parse(`${date}T12:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const weekday = (date) => new Date(`${date}T12:00:00Z`).getUTCDay(); // 0 = Sunday
const dayLabel = (date) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

/** The matchup week (Monday to Sunday) holding a date, and its number from the season's first Monday. */
function matchupWeek(date, seasonStart) {
  const start = addDays(date, -((weekday(date) + 6) % 7));
  const end = addDays(start, 6);
  const number = seasonStart ? Math.floor((Date.parse(start) - Date.parse(seasonStart)) / (7 * DAY_MS)) + 1 : null;
  return { start, end, number: number && number > 0 ? number : null, days: Array.from({ length: 7 }, (_, i) => addDays(start, i)) };
}

// ── What a player is worth ───────────────────────────────────────────────

/** Fantasy points a game from a stat map of totals, under the league's scoring. Null without games played. */
function perGame(stats, scoring) {
  const gp = num(stats?.[C.STAT.GP]);
  if (!gp) return null;
  let total = 0;
  for (const [stat, w] of Object.entries(scoring || {})) {
    const id = C.STAT[stat];
    if (id !== undefined) total += num(w) * num(stats[id]);
  }
  return round(total / gp, 1);
}

const OUT_STATUSES = new Set(["OUT", "INJURY_RESERVE", "SUSPENSION"]);
const INJURY_WORD = { OUT: "Out", INJURY_RESERVE: "Out (IR)", SUSPENSION: "Suspended", DAY_TO_DAY: "Day-to-day", QUESTIONABLE: "Questionable", DOUBTFUL: "Doubtful" };

/**
 * A player's value: points a game this season and over his last 15 days, and
 * the number we plan on (half each once he has 3+ recent games, else the
 * season, else ESPN's projection). Out players are marked.
 */
function playerValue(p, scoring) {
  const season = perGame(p.rawStats?.actual, scoring);
  const recent = perGame(p.rawStats?.last15, scoring);
  const recentGames = num(p.rawStats?.last15?.[C.STAT.GP]);
  const projected = perGame(p.rawStats?.projected, scoring);
  const games = num(p.rawStats?.actual?.[C.STAT.GP]);
  const minutes = games ? round(num(p.rawStats.actual[C.STAT.MIN]) / games, 1) : null;
  let avg = null;
  let source = "none";
  if (season !== null && recent !== null && recentGames >= 3) {
    avg = round((season + recent) / 2, 1);
    source = "blend";
  } else if (season !== null) {
    avg = season;
    source = "season";
  } else if (projected !== null) {
    avg = projected;
    source = "projection";
  }
  const status = String(p.injuryStatus || "").toUpperCase();
  return { avg, season, recent, recentGames, projected, games, minutes, source, out: OUT_STATUSES.has(status), injury: INJURY_WORD[status] || null };
}

/** A player as the report shows him. */
function brief(p, v, extra = {}) {
  return {
    playerId: Number(p.id ?? p.playerId),
    name: p.name,
    team: p.team?.abbreviation || p.proTeam || "",
    positions: p.eligiblePositions?.length ? p.eligiblePositions : [p.position].filter(Boolean),
    avg: v?.avg ?? null,
    season: v?.season ?? null,
    recent: v?.recent ?? null,
    minutes: v?.minutes ?? null,
    injury: v?.injury ?? null,
    out: Boolean(v?.out),
    ...extra,
  };
}

// ── The schedule ─────────────────────────────────────────────────────────

/**
 * NBA games by day: date → { all: Set(teamId), left: Set(teamId) } (left =
 * not started yet). Games come from ESPN's scoreboard (team ids match the
 * fantasy proTeamId).
 */
function gamesByDay(games) {
  const out = new Map();
  for (const g of games || []) {
    const d = etDate(g.date);
    if (!out.has(d)) out.set(d, { all: new Set(), left: new Set() });
    for (const side of [g.home, g.away]) {
      const id = String(side?.id || "");
      if (!id) continue;
      out.get(d).all.add(id);
      if (g.state === "pre") out.get(d).left.add(id);
    }
  }
  return out;
}

// ── Lineups ──────────────────────────────────────────────────────────────

/** The starting slots, one per spot (UTIL ×3 → three UTIL spots). */
function slotList(slots) {
  const out = [];
  for (const s of C.STARTING) for (let i = 0; i < num(slots?.[s]); i++) out.push(s);
  return out;
}

/**
 * The best lineup for one day: players [{ key, positions, pts }] with a game,
 * slots ["PG", ..., "UTIL"]. Picks the highest-scoring players first and
 * fits each in if any rearrangement allows it; that's the best possible
 * lineup, since which players can start together forms a matroid.
 */
function bestLineup(players, slots) {
  const sorted = [...players].sort((a, b) => b.pts - a.pts);
  const holder = new Array(slots.length).fill(null); // slot index → player index in sorted
  const fits = (pi, si) => C.FITS[slots[si]].some((pos) => sorted[pi].positions.includes(pos));
  const place = (pi, seen) => {
    for (let si = 0; si < slots.length; si++) {
      if (seen[si] || !fits(pi, si)) continue;
      seen[si] = true;
      if (holder[si] === null || place(holder[si], seen)) {
        holder[si] = pi;
        return true;
      }
    }
    return false;
  };
  const benched = [];
  sorted.forEach((p, pi) => {
    // Try on a copy so a failed attempt can't leave a half-made rearrangement.
    const before = holder.slice();
    if (!place(pi, new Array(slots.length).fill(false))) {
      holder.splice(0, holder.length, ...before);
      benched.push(p);
    }
  });
  const lineup = slots.map((slot, si) => ({ slot, player: holder[si] === null ? null : sorted[holder[si]] }));
  const points = round(lineup.reduce((s, l) => s + (l.player ? l.player.pts : 0), 0), 1);
  return { lineup, benched, empty: lineup.filter((l) => !l.player).length, points };
}

/**
 * A team's week from `from` on: each day's best lineup from the players with
 * a game left that day (healthy, not on IR). `valueOf(player)` is his value.
 */
function weekPlan(roster, valueOf, schedule, days, slots, { onlyLeft = true } = {}) {
  const sl = slotList(slots);
  const out = [];
  let total = 0;
  let variance = 0;
  let started = 0;
  let benchedGames = 0;
  let emptySlots = 0;
  for (const date of days) {
    const day = schedule.get(date);
    const teams = day ? (onlyLeft ? day.left : day.all) : new Set();
    const playing = [];
    for (const p of roster) {
      if (p.slot === "IR") continue;
      const v = valueOf(p);
      if (!v || v.out || v.avg === null) continue;
      if (!teams.has(String(p.team?.proTeamId ?? p.proTeamId ?? ""))) continue;
      playing.push({ key: Number(p.id), positions: p.eligiblePositions?.length ? p.eligiblePositions : [p.position], pts: v.avg, p, v });
    }
    const best = bestLineup(playing, sl);
    total += best.points;
    for (const l of best.lineup) if (l.player) variance += (0.3 * l.player.pts) ** 2;
    started += best.lineup.filter((l) => l.player).length;
    benchedGames += best.benched.length;
    // Empty slots only count on days with NBA games left (nothing to fill otherwise).
    const empty = day && teams.size ? best.empty : 0;
    emptySlots += empty;
    out.push({
      date,
      label: dayLabel(date),
      nbaGames: day ? teams.size / 2 : 0,
      points: best.points,
      lineup: best.lineup.map((l) => ({ slot: l.slot, player: l.player ? brief(l.player.p, l.player.v, { pts: l.player.pts }) : null })),
      benched: best.benched.map((b) => brief(b.p, b.v, { pts: b.pts })),
      empty,
    });
  }
  return { days: out, total: round(total, 1), sd: round(Math.sqrt(variance), 1), started, benchedGames, emptySlots };
}

/** The chance the first total beats the second (normal approximation). */
function winChance(a, sdA, b, sdB) {
  const sd = Math.sqrt((sdA || 0) ** 2 + (sdB || 0) ** 2) || 1;
  const z = (a - b) / sd;
  // Abramowitz–Stegun approximation of the normal CDF.
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp((-z * z) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return round(z > 0 ? 1 - p : p, 2);
}

// ── Moves ────────────────────────────────────────────────────────────────

/** Days (and dates) a player has a game left in the plan. */
function gameDays(p, schedule, days) {
  const id = String(p.team?.proTeamId ?? "");
  return days.filter((d) => schedule.get(d)?.left.has(id));
}

/**
 * Free agents to stream, as a sequence of moves: each add is paired with the
 * drop that gains the most points this week, then the next move is worked
 * out on the roster after it (a different drop each time). Drops come only
 * from your 3 lowest-value healthy players (never someone you just added,
 * nor anyone worth 10+ a game more than the streamer), so core players are
 * never suggested.
 */
function streamIdeas({ roster, freeAgents, valueOf, schedule, days, slots, addsLeft, base, max = 3 }) {
  const ideas = [];
  let current = [...roster];
  let total = base;
  const added = new Set();
  const used = new Set();
  for (let move = 0; move < Math.min(addsLeft, max); move++) {
    const drops = current
      .filter((p) => p.slot !== "IR" && !added.has(Number(p.id)))
      .map((p) => ({ p, v: valueOf(p) }))
      .sort((a, b) => (b.v?.out ? 1 : 0) - (a.v?.out ? 1 : 0) || (a.v?.avg ?? 0) - (b.v?.avg ?? 0))
      .slice(0, 3);
    let best = null;
    for (const fa of freeAgents) {
      if (used.has(Number(fa.id))) continue;
      const fv = valueOf(fa);
      if (!fv || fv.out || fv.avg === null || !gameDays(fa, schedule, days).length) continue;
      for (const d of drops) {
        // Don't give up a clearly better player for one week's games.
        if (!d.v?.out && (d.v?.avg ?? 0) > fv.avg + 10) continue;
        const next = [...current.filter((p) => p !== d.p), fa];
        const t = weekPlan(next, valueOf, schedule, days, slots).total;
        if (!best || t - total > best.gain) best = { fa, fv, drop: d, next, total: t, gain: t - total };
      }
    }
    if (!best || best.gain < 5) break;
    const { fa, fv, drop } = best;
    const plays = gameDays(fa, schedule, days);
    const dropDays = gameDays(drop.p, schedule, days);
    const dv = drop.v;
    const upgrade = (fv.avg ?? 0) >= (dv?.avg ?? 0) + 3;
    ideas.push({
      add: brief(fa, fv, { gameDays: plays.map(dayLabel), ownershipPct: fa.ownershipPct ?? null }),
      drop: brief(drop.p, dv, { gameDays: dropDays.map(dayLabel) }),
      gain: round(best.gain, 1),
      keep: upgrade ? "season" : "stream",
      why: [
        `${fa.name} plays ${plays.length} game${plays.length === 1 ? "" : "s"} left this week (${plays.map((d) => dayLabel(d).split(",")[0]).join(", ")}) and averages ${fv.avg} a game.`,
        dv?.out
          ? `${drop.p.name} is ${dv.injury?.toLowerCase() || "out"}, so he scores nothing this week.`
          : `${drop.p.name} averages ${dv?.avg ?? "–"} with ${dropDays.length} game${dropDays.length === 1 ? "" : "s"} left.`,
        upgrade ? "He's better for the rest of the season too: keep him." : "A one-week stream: you can drop him again later for the next one.",
      ],
    });
    current = best.next;
    total = best.total;
    added.add(Number(fa.id));
    used.add(Number(fa.id));
  }
  return ideas;
}

/** IR housekeeping: a healthy player in IR (ESPN blocks your moves until he's out), or an out player who could go to IR. */
function irMoves(roster, valueOf, irSlots) {
  const out = [];
  const inIr = roster.filter((p) => p.slot === "IR");
  for (const p of inIr) {
    const v = valueOf(p);
    if (v && !v.out) out.push({ kind: "activate", player: brief(p, v), text: `${p.name} isn't out any more: move him off IR (ESPN blocks your other moves while a healthy player sits there), and drop someone if the roster is full.` });
  }
  if (inIr.length < irSlots) {
    for (const p of roster.filter((x) => x.slot !== "IR")) {
      const v = valueOf(p);
      if (v?.out) out.push({ kind: "to_ir", player: brief(p, v), text: `${p.name} is ${v.injury?.toLowerCase() || "out"}: move him to IR to free a roster spot for a streamer, without dropping him.` });
    }
  }
  return out;
}

/**
 * 2-for-1 trade ideas: you give two players for one better one, and use the
 * open spot for a streamer (worth about `streamer` a game). Good for you when
 * the player you get plus a streamer beats the two you give; offered only
 * when the other team comes out about even too (the two you give, minus the
 * one they lose and the player they'd have to drop).
 */
function tradeIdeas({ mine, others, valueOf, streamer }) {
  const mineHealthy = mine.players.filter((p) => p.slot !== "IR").map((p) => ({ p, v: valueOf(p) })).filter((x) => x.v && !x.v.out && x.v.avg !== null);
  const ideas = [];
  for (const team of others) {
    const theirs = team.players.filter((p) => p.slot !== "IR").map((p) => ({ p, v: valueOf(p) })).filter((x) => x.v && x.v.avg !== null);
    if (!theirs.length) continue;
    const theirWorst = Math.min(...theirs.map((x) => (x.v.out ? 0 : x.v.avg)));
    for (const y of theirs) {
      if (y.v.out) continue;
      for (let i = 0; i < mineHealthy.length; i++)
        for (let j = i + 1; j < mineHealthy.length; j++) {
          const a = mineHealthy[i];
          const b = mineHealthy[j];
          if (y.v.avg <= Math.max(a.v.avg, b.v.avg) + 5) continue; // a real upgrade at the top
          const myGain = round(y.v.avg + streamer - a.v.avg - b.v.avg, 1);
          const theirGain = round(a.v.avg + b.v.avg - y.v.avg - theirWorst, 1);
          if (myGain < 4 || theirGain < -2) continue;
          ideas.push({ team: team.name, teamId: String(team._id), get: y, give: [a, b], myGain, theirGain });
        }
    }
  }
  ideas.sort((x, y) => y.myGain - x.myGain);
  const used = new Set();
  return ideas
    .filter((i) => !used.has(i.get.p.id) && used.add(i.get.p.id))
    .slice(0, 4)
    .map((i) => ({
      team: i.team,
      teamId: i.teamId,
      get: brief(i.get.p, i.get.v),
      give: i.give.map((g) => brief(g.p, g.v)),
      myGain: i.myGain,
      theirGain: i.theirGain,
      why: [
        `You get ${i.get.p.name} (${i.get.v.avg} a game) for ${i.give[0].p.name} (${i.give[0].v.avg}) and ${i.give[1].p.name} (${i.give[1].v.avg}).`,
        `The open roster spot goes to a streamer worth about ${streamer} a game, so you gain about ${i.myGain} points for every day all three would have played.`,
        i.theirGain >= 0
          ? `${i.team} gets more total production and only has to drop a player worth ${round(i.give[0].v.avg + i.give[1].v.avg - i.get.v.avg - i.theirGain, 1)} a game, so it's a fair pitch.`
          : `It's close to even for ${i.team}, so expect to negotiate.`,
      ],
    }));
}

module.exports = {
  etDate,
  addDays,
  dayLabel,
  matchupWeek,
  perGame,
  playerValue,
  brief,
  gamesByDay,
  slotList,
  bestLineup,
  weekPlan,
  winChance,
  gameDays,
  streamIdeas,
  irMoves,
  tradeIdeas,
};
