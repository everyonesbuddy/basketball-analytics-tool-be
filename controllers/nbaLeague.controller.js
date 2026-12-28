/**
 * NBA fantasy leagues: your league's settings, every team's roster (pasted
 * from ESPN or added by search), standings, and the weekly matchup report:
 * the best lineup each day, both teams' projections, free agents to stream,
 * IR moves and trade ideas. Scoped to the signed-in owner.
 */
const mongoose = require("mongoose");
const NbaLeague = require("../models/nbaLeagueModel");
const { getPlayerPool } = require("../services/aggregation/draftAssistant");
const sportsData = require("../services/os/sportsData");
const N = require("../utils/os/nbaLeague");
const S = require("../utils/os/fantasyStandings");
const C = require("../config/os/nbaLeague");

const fail = (res, status, message) => res.status(status).json({ success: false, error: { message } });
const isId = (v) => mongoose.Types.ObjectId.isValid(String(v || ""));
const str = (v, max) => String(v ?? "").trim().slice(0, max);
const int = (v, min, max) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : null;
};
const load = (req) => (isId(req.params.id) ? NbaLeague.findOne({ _id: req.params.id, owner: req.user.id }) : null);
const today = () => N.etDate(Date.now());

/** ESPN's NBA players (points scoring), cached 15 minutes by the pool loader. */
async function pool() {
  const p = await getPlayerPool({ sport: "nba", scoringId: 2 });
  return p.players || [];
}

/** Every rostered player joined to ESPN's data (team, positions, stats, injury), keeping his roster slot. */
function resolver(players) {
  const byId = new Map(players.map((p) => [Number(p.id), p]));
  return (r) => {
    const p = byId.get(Number(r.playerId));
    return p ? { ...p, slot: r.slot, playerId: r.playerId } : { id: r.playerId, playerId: r.playerId, name: r.name, position: r.position, proTeam: r.proTeam, eligiblePositions: [r.position].filter(Boolean), slot: r.slot, rawStats: {}, team: {} };
  };
}

/** Values memoized per player, under the league's scoring. */
function valuer(league) {
  const memo = new Map();
  return (p) => {
    const k = Number(p.id ?? p.playerId);
    if (!memo.has(k)) memo.set(k, p.rawStats ? N.playerValue(p, league.scoring || C.PRESET.scoring) : null);
    return memo.get(k);
  };
}

const summary = (l) => ({ _id: l._id, name: l.name, teams: (l.teams || []).length, mine: (l.teams || []).find((t) => t.mine)?.name || null, updatedAt: l.updatedAt });

exports.list = async (req, res) => {
  const leagues = await NbaLeague.find({ owner: req.user.id }).sort({ updatedAt: -1 }).lean();
  return res.json({ success: true, leagues: leagues.map(summary), preset: C.PRESET.name });
};

/** A new league from your settings (The Boys), or a blank one. */
exports.create = async (req, res) => {
  const P = C.PRESET;
  const base = req.body?.preset
    ? { ...P, teams: P.teams.map((name) => ({ name, mine: name === P.mine, players: [] })), tradeDeadline: new Date(P.tradeDeadline) }
    : { name: str(req.body?.name, 120) || "My NBA league", teamCount: 10, slots: P.slots, maxes: P.maxes, scoring: P.scoring, addsPerMatchup: 7, seasonStart: P.seasonStart, teams: [] };
  delete base.mine;
  const league = await NbaLeague.create({ ...base, owner: req.user.id });
  return res.status(201).json({ success: true, league });
};

/** The league with each rostered player's value and injury (works without ESPN). */
exports.get = async (req, res) => {
  const league = await load(req)?.lean();
  if (!league) return fail(res, 404, "League not found");
  let values = {};
  try {
    const resolve = resolver(await pool());
    const valueOf = valuer(league);
    for (const t of league.teams || [])
      for (const r of t.players || []) {
        const p = resolve(r);
        values[r.playerId] = N.brief(p, valueOf(p), { slot: r.slot });
      }
  } catch {
    values = {};
  }
  const week = N.matchupWeek(today(), league.seasonStart);
  return res.json({ success: true, league, values, week, standings: S.standings({ ...league, playoffTeams: league.playoffTeams || 0 }), stats: Object.keys(C.STAT_LABEL) });
};

exports.update = async (req, res) => {
  const b = req.body || {};
  const set = {};
  if (b.name !== undefined) set.name = str(b.name, 120) || "My NBA league";
  if (b.teamCount !== undefined) set.teamCount = int(b.teamCount, 2, 30);
  if (b.slots) set.slots = Object.fromEntries([...C.STARTING, "BE", "IR"].map((k) => [k, int(b.slots[k], 0, 10) ?? 0]));
  if (b.scoring) set.scoring = Object.fromEntries(Object.keys(C.STAT_LABEL).filter((k) => b.scoring[k] !== undefined && b.scoring[k] !== "").map((k) => [k, Math.max(-50, Math.min(50, Number(b.scoring[k]) || 0))]));
  if (b.addsPerMatchup !== undefined) set.addsPerMatchup = int(b.addsPerMatchup, 0, 30);
  if (b.regularSeasonMatchups !== undefined) set.regularSeasonMatchups = int(b.regularSeasonMatchups, 1, 30);
  if (b.seasonStart !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(b.seasonStart)) set.seasonStart = b.seasonStart;
  if (b.tradeDeadline !== undefined) set.tradeDeadline = b.tradeDeadline ? new Date(b.tradeDeadline) : null;
  const league = await NbaLeague.findOneAndUpdate({ _id: req.params.id, owner: req.user.id }, { $set: set }, { new: true, runValidators: true }).lean();
  if (!league) return fail(res, 404, "League not found");
  return res.json({ success: true, league });
};

exports.remove = async (req, res) => {
  if (!isId(req.params.id)) return fail(res, 404, "League not found");
  await NbaLeague.deleteOne({ _id: req.params.id, owner: req.user.id });
  return res.json({ success: true });
};

function cleanPlayers(list) {
  if (!Array.isArray(list)) return null;
  const seen = new Set();
  return list
    .map((p) => ({ playerId: Number(p?.playerId), name: str(p?.name, 120), position: str(p?.position, 12).toUpperCase(), proTeam: str(p?.proTeam, 6), slot: p?.slot === "IR" ? "IR" : "ACTIVE" }))
    .filter((p) => Number.isInteger(p.playerId) && p.playerId > 0 && !seen.has(p.playerId) && seen.add(p.playerId))
    .slice(0, 20);
}

/** A team's name, whether it's yours, its record, and its roster. A player is on one team at a time. */
exports.updateTeam = async (req, res) => {
  const league = await load(req);
  if (!league) return fail(res, 404, "League not found");
  const team = league.teams.id(req.params.teamId);
  if (!team) return fail(res, 404, "Team not found");
  const b = req.body || {};
  if (b.name !== undefined) team.name = str(b.name, 80) || team.name;
  if (b.mine === true) for (const t of league.teams) t.mine = String(t._id) === String(team._id);
  for (const k of ["wins", "losses", "ties"]) if (b[k] !== undefined) team[k] = int(b[k], 0, 40) ?? 0;
  if (b.pointsFor !== undefined) team.pointsFor = Math.max(0, Math.min(100000, Number(b.pointsFor) || 0));
  const players = cleanPlayers(b.players);
  if (players) {
    const ids = new Set(players.map((p) => p.playerId));
    for (const t of league.teams) if (String(t._id) !== String(team._id)) t.players = t.players.filter((p) => !ids.has(p.playerId));
    team.players = players;
  }
  await league.save();
  return res.json({ success: true, league: league.toObject() });
};

exports.addTeam = async (req, res) => {
  const league = await load(req);
  if (!league) return fail(res, 404, "League not found");
  league.teams.push({ name: str(req.body?.name, 80) || `Team ${league.teams.length + 1}`, players: [] });
  await league.save();
  return res.status(201).json({ success: true, league: league.toObject() });
};

exports.removeTeam = async (req, res) => {
  const league = await load(req);
  if (!league) return fail(res, 404, "League not found");
  league.teams = league.teams.filter((t) => String(t._id) !== String(req.params.teamId));
  await league.save();
  return res.json({ success: true, league: league.toObject() });
};

/** Standings pasted from ESPN: read only (the page saves what you confirm through updateTeam). */
exports.readStandings = async (req, res) => {
  const league = await load(req);
  if (!league) return fail(res, 404, "League not found");
  const text = String(req.body?.text || "").slice(0, 20000);
  if (!text.trim()) return fail(res, 400, "Paste the standings first");
  return res.json({ success: true, ...S.parseStandings(text, league.teams || []) });
};

/**
 * POST /nba-leagues/:id/rosters/read { text } — finds players in text pasted
 * from ESPN (a team page or the League Rosters page) and which team each is
 * under. Doesn't save; the page shows it to confirm.
 */
exports.readRosters = async (req, res) => {
  const league = await load(req)?.lean();
  if (!league) return fail(res, 404, "League not found");
  const text = String(req.body?.text || "").slice(0, 60000);
  if (!text.trim()) return fail(res, 400, "Paste a roster first");
  const players = await pool();
  return res.json({ success: true, ...readRosterText(text, league.teams || [], players, req.body?.teamId) });
};

const fold = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

/** Reads pasted roster text: team headings switch the team; each line's longest player name is a player; "IR" on the line puts him on IR. */
function readRosterText(text, teams, players, teamId) {
  const names = players.filter((p) => p.name).map((p) => ({ p, k: fold(p.name) })).sort((a, b) => b.k.length - a.k.length);
  const teamKeys = teams.map((t) => ({ t, k: fold(t.name) })).filter((x) => x.k.length >= 3);
  let current = teamId ? teams.find((t) => String(t._id) === String(teamId)) : null;
  const byTeam = new Map();
  const unknownLines = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = fold(raw);
    if (!line) continue;
    const heading = teamKeys.find((x) => line === x.k || (line.startsWith(x.k) && line.length < x.k.length + 12));
    if (heading && !teamId) {
      current = heading.t;
      continue;
    }
    const hit = names.find((n) => n.k.length >= 5 && (` ${line} `).includes(` ${n.k} `));
    if (!hit) continue;
    if (!current) {
      unknownLines.push(raw.trim());
      continue;
    }
    const key = String(current._id);
    if (!byTeam.has(key)) byTeam.set(key, new Map());
    const ir = /(^|\s)ir(\s|$)/.test(line.replace(hit.k, " "));
    byTeam.get(key).set(Number(hit.p.id), { playerId: Number(hit.p.id), name: hit.p.name, position: (hit.p.eligiblePositions || [hit.p.position]).join("/"), proTeam: hit.p.team?.abbreviation || "", slot: ir ? "IR" : "ACTIVE" });
  }
  return {
    teams: [...byTeam.entries()].map(([id, m]) => ({ teamId: id, name: teams.find((t) => String(t._id) === id)?.name, players: [...m.values()] })),
    skipped: unknownLines.slice(0, 10),
  };
}
exports._readRosterText = readRosterText;

/** Player search for adding: by name or team, with value under your scoring and who has him. */
exports.players = async (req, res) => {
  const league = await load(req)?.lean();
  if (!league) return fail(res, 404, "League not found");
  const players = await pool();
  const valueOf = valuer(league);
  const q = fold(req.query.q);
  const owner = new Map();
  for (const t of league.teams || []) for (const p of t.players || []) owner.set(Number(p.playerId), t.name);
  const found = players
    .filter((p) => !q || fold(p.name).includes(q) || fold(p.team?.abbreviation) === q)
    .filter((p) => req.query.available !== "1" || !owner.has(Number(p.id)))
    .map((p) => N.brief(p, valueOf(p), { onTeam: owner.get(Number(p.id)) || null, ownershipPct: p.ownershipPct ?? null }))
    .filter((p) => p.avg !== null)
    .sort((a, b) => b.avg - a.avg)
    .slice(0, int(req.query.limit, 5, 100) || 30);
  return res.json({ success: true, players: found });
};

/** PUT /nba-leagues/:id/week { start, teamId?, myScore?, theirScore?, addsUsed? } — this week's opponent, score so far and adds used. */
exports.saveWeek = async (req, res) => {
  const league = await load(req);
  if (!league) return fail(res, 404, "League not found");
  const b = req.body || {};
  const start = /^\d{4}-\d{2}-\d{2}$/.test(b.start || "") ? N.matchupWeek(b.start, league.seasonStart).start : null;
  if (!start) return fail(res, 400, "Which week?");
  const old = (league.weeks || []).find((w) => w.start === start) || { start };
  const w = { start, teamId: old.teamId || "", myScore: old.myScore ?? null, theirScore: old.theirScore ?? null, addsUsed: old.addsUsed || 0, scoredAt: old.scoredAt || null };
  if (b.teamId !== undefined) {
    if (b.teamId && !league.teams.id(b.teamId)) return fail(res, 400, "Pick a team in the league");
    w.teamId = String(b.teamId || "");
  }
  const score = (v) => (v === null || v === "" ? null : Math.max(0, Math.min(5000, Math.round(Number(v) * 10) / 10)));
  if (b.myScore !== undefined || b.theirScore !== undefined) {
    w.myScore = score(b.myScore ?? w.myScore);
    w.theirScore = score(b.theirScore ?? w.theirScore);
    w.scoredAt = new Date();
  }
  if (b.addsUsed !== undefined) w.addsUsed = int(b.addsUsed, 0, 30) ?? 0;
  league.weeks = [...(league.weeks || []).filter((x) => x.start !== start), w].sort((a, b2) => a.start.localeCompare(b2.start)).slice(-30);
  await league.save();
  return res.json({ success: true, league: league.toObject() });
};

/**
 * GET /nba-leagues/:id/matchup?date= — the week's report: today's best
 * lineup, each day's lineup and empty slots, both teams' projections and
 * your chance to win, streams for your adds left, IR moves and trade ideas.
 */
exports.matchup = async (req, res) => {
  const league = await load(req)?.lean();
  if (!league) return fail(res, 404, "League not found");
  const mine = (league.teams || []).find((t) => t.mine);
  if (!mine) return fail(res, 400, "Mark which team is yours first");
  const now = today();
  const week = N.matchupWeek(/^\d{4}-\d{2}-\d{2}$/.test(req.query.date || "") ? req.query.date : now, league.seasonStart);
  const saved = (league.weeks || []).find((w) => w.start === week.start) || {};
  const opp = (league.teams || []).find((t) => String(t._id) === String(req.query.opp || saved.teamId));

  const [players, games] = await Promise.all([pool(), sportsData.games("nba", new Date(`${week.start}T12:00:00Z`), new Date(`${week.end}T12:00:00Z`))]);
  const schedule = N.gamesByDay(games);
  const resolve = resolver(players);
  const valueOf = valuer(league);
  const slots = league.slots || C.PRESET.slots;
  const left = week.days.filter((d) => d >= now);

  const side = (team) => {
    const roster = (team.players || []).map(resolve);
    const rest = N.weekPlan(roster, valueOf, schedule, left, slots);
    // Without a score from ESPN, estimate what's been played: earlier days, plus today's games already started.
    const before = N.weekPlan(roster, valueOf, schedule, week.days.filter((d) => d < now), slots, { onlyLeft: false }).total;
    const todayAll = week.days.includes(now) ? N.weekPlan(roster, valueOf, schedule, [now], slots, { onlyLeft: false }).total : 0;
    const todayLeft = rest.days.find((d) => d.date === now)?.points || 0;
    return { roster, rest, estSoFar: Math.round((before + Math.max(0, todayAll - todayLeft)) * 10) / 10 };
  };
  const me = side(mine);
  const them = opp ? side(opp) : null;
  const haveScore = saved.myScore !== null && saved.myScore !== undefined && saved.theirScore !== null && saved.theirScore !== undefined;
  const mySoFar = haveScore ? saved.myScore : me.estSoFar;
  const theirSoFar = haveScore ? saved.theirScore : them?.estSoFar ?? 0;
  const myFinal = Math.round((mySoFar + me.rest.total) * 10) / 10;
  const theirFinal = them ? Math.round((theirSoFar + them.rest.total) * 10) / 10 : null;

  // Free agents: everyone not on a roster in the league, best first.
  const rostered = new Set((league.teams || []).flatMap((t) => (t.players || []).map((p) => Number(p.playerId))));
  const freeAgents = players
    .filter((p) => !rostered.has(Number(p.id)))
    .map((p) => ({ p, v: valueOf(p) }))
    .filter((x) => x.v && !x.v.out && x.v.avg !== null)
    .sort((a, b) => b.v.avg - a.v.avg);
  const streamer = freeAgents.length ? freeAgents[Math.min(4, freeAgents.length - 1)].v.avg : 50; // about the 5th best free agent
  const addsLimit = league.addsPerMatchup ?? 7;
  const addsLeft = Math.max(0, addsLimit - (saved.addsUsed || 0));
  const streams = N.streamIdeas({ roster: me.roster, freeAgents: freeAgents.slice(0, 60).map((x) => x.p), valueOf, schedule, days: left, slots, addsLeft, base: me.rest.total });
  const ir = N.irMoves(me.roster, valueOf, slots.IR ?? 1);
  const deadline = league.tradeDeadline ? new Date(league.tradeDeadline) : null;
  const tradesOpen = !deadline || deadline > new Date();
  const trades = tradesOpen
    ? N.tradeIdeas({ mine: { ...mine, players: me.roster }, others: (league.teams || []).filter((t) => !t.mine).map((t) => ({ ...t, players: (t.players || []).map(resolve) })), valueOf, streamer })
    : [];

  const todayPlan = me.rest.days.find((d) => d.date === now) || null;
  const chance = them ? N.winChance(myFinal, me.rest.sd, theirFinal, them.rest.sd) : null;

  // The game plan: the few things to do, in order.
  const plan = [];
  const short = (d) => N.dayLabel(d).split(",")[0];
  if (!haveScore && week.days[0] < now) plan.push("Enter the score so far from ESPN (and adds used) so the projection starts from the real numbers.");
  if (them) plan.push(`Projected ${myFinal} to ${theirFinal}: about a ${Math.round(chance * 100)}% chance to win.`);
  else plan.push("Pick who you're playing this week to see the head-to-head.");
  for (const m of ir) plan.push(m.text);
  if (todayPlan && todayPlan.lineup.some((l) => l.player)) {
    const benched = todayPlan.benched.map((b) => b.name);
    plan.push(`Today: start the ${todayPlan.lineup.filter((l) => l.player).length} players below before the first game${benched.length ? `; ${benched.join(", ")} sit${benched.length === 1 ? "s" : ""} with a game` : ""}.`);
  }
  const emptyDays = me.rest.days.filter((d) => d.empty > 0);
  if (me.rest.emptySlots) plan.push(`${me.rest.emptySlots} empty lineup spots left this week (${emptyDays.map((d) => `${short(d.date)} ${d.empty}`).join(", ")}): that's where streams score.`);
  const decided = chance !== null && (chance >= 0.9 || chance <= 0.1);
  if (streams.length && addsLeft) {
    const top = streams[0];
    plan.push(
      decided
        ? `The matchup looks decided, so adds matter less. If you stream, start with ${top.add.name} for ${top.drop.name} (+${top.gain}).`
        : `Best add: ${top.add.name} for ${top.drop.name}, about +${top.gain} points this week. You have ${addsLeft} of ${addsLimit} adds left; keep one for an injury.`,
    );
  } else if (!addsLeft) plan.push("No adds left this week: set the best lineup each day.");
  if (me.rest.benchedGames >= 3) plan.push(`${me.rest.benchedGames} games will sit on your bench: on busy days you have more players with games than spots, so a light-schedule player is the one to stream out.`);

  return res.json({
    success: true,
    report: {
      week: { ...week, label: `${N.dayLabel(week.start)} – ${N.dayLabel(week.end)}`, today: now, daysLeft: left.length },
      opponent: opp ? { teamId: String(opp._id), name: opp.name } : null,
      score: { have: haveScore, mine: haveScore ? saved.myScore : null, theirs: haveScore ? saved.theirScore : null, at: saved.scoredAt || null, estMine: me.estSoFar, estTheirs: them?.estSoFar ?? null },
      mine: { name: mine.name, rest: me.rest, final: myFinal },
      theirs: them ? { name: opp.name, rest: them.rest, final: theirFinal } : null,
      chance,
      plan,
      today: todayPlan,
      adds: { limit: addsLimit, used: saved.addsUsed || 0, left: addsLeft, streams, streamer },
      ir,
      trades: { open: tradesOpen, deadline, ideas: trades },
      notes: [
        "Values are fantasy points a game under your league's scoring: half this season, half the last 15 days (season only when ESPN has no recent split).",
        "Free agents are everyone not on a roster here, so keep rosters current. A player dropped in the last day is on waivers, not a free agent.",
        "Games already started today are locked and left out of what's left.",
      ],
    },
  });
};
