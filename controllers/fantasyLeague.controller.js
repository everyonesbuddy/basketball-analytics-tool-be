/**
 * NFL fantasy leagues: your league's settings, every team's roster (starters,
 * bench and IR), player search against ESPN's pool, and the matchup report
 * (lineups, head-to-head, league ranks, free agents, lineup changes, trade
 * ideas). Scoped to the signed-in owner.
 */
const mongoose = require("mongoose");
const FantasyLeague = require("../models/fantasyLeagueModel");
const { getPlayerPool } = require("../services/aggregation/draftAssistant");
const { getFantasySeasonState } = require("../services/espn/fantasySeason.service");
const { fetchProTeamSchedules } = require("../services/espn/fantasy.service");
const S = require("../utils/os/fantasyStandings");
const L = require("../utils/os/fantasyLeague");
const C = require("../config/os/fantasyLeague");

const fail = (res, status, message) => res.status(status).json({ success: false, error: { message } });
const isId = (v) => mongoose.Types.ObjectId.isValid(String(v || ""));
const str = (v, max) => String(v ?? "").trim().slice(0, max);
const int = (v, min, max) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : null;
};

const load = (req) => (isId(req.params.id) ? FantasyLeague.findOne({ _id: req.params.id, owner: req.user.id }) : null);

/** The NFL week we're in (ESPN's current scoring period), or null when ESPN can't be reached. */
async function currentWeek() {
  try {
    return (await getFantasySeasonState({})).currentScoringPeriod || null;
  } catch {
    return null;
  }
}

/** ESPN's players, and the NFL schedule for bye weeks (none when ESPN's schedule can't be had). */
async function poolFor(league) {
  const pool = await getPlayerPool({ scoringId: league.scoringId || 3 });
  let schedules = null;
  try {
    schedules = pool.season ? await fetchProTeamSchedules(pool.season) : null;
  } catch {
    schedules = null;
  }
  return { players: pool.players || [], schedules, byes: schedules?.length ? L.byeIndex(schedules) : null };
}

/** This week's projection for every rostered player, to show on the rosters. */
function rosterProjections(league, pool, week) {
  const byId = new Map(pool.players.map((p) => [Number(p.id), p]));
  const hasWeek = L.poolHasWeek(pool.players, week);
  const out = {};
  for (const t of league.teams || [])
    for (const r of t.players || []) {
      const p = byId.get(Number(r.playerId));
      if (p) out[r.playerId] = L.weekProjection(p, week, { hasWeek, byes: pool.byes });
    }
  return out;
}

/** Clean slot counts: only the slots a league can have, 0–10 each. */
function cleanCounts(v, keys) {
  const out = {};
  for (const k of keys) if (v?.[k] !== undefined) out[k] = int(v[k], 0, 10) ?? 0;
  return out;
}

function cleanPlayers(list) {
  if (!Array.isArray(list)) return null;
  const seen = new Set();
  return list
    .map((p) => ({ playerId: Number(p?.playerId), name: str(p?.name, 120), position: str(p?.position, 6).toUpperCase(), proTeam: str(p?.proTeam, 6), slot: C.SLOTS.includes(p?.slot) ? p.slot : "BE" }))
    .filter((p) => Number.isInteger(p.playerId) && p.playerId !== 0 && !seen.has(p.playerId) && seen.add(p.playerId))
    .slice(0, 40);
}

const summary = (l) => ({ _id: l._id, name: l.name, platform: l.platform, teamCount: l.teamCount, teams: (l.teams || []).length, mine: (l.teams || []).find((t) => t.mine)?.name || null, updatedAt: l.updatedAt });

exports.list = async (req, res) => {
  const leagues = await FantasyLeague.find({ owner: req.user.id }).sort({ updatedAt: -1 }).lean();
  return res.json({ success: true, leagues: leagues.map(summary), preset: C.PRESET.name });
};

/** A new league: from your settings (preset), or a blank one with a name. */
exports.create = async (req, res) => {
  const b = req.body || {};
  const base = b.preset ? L.fromPreset() : { name: str(b.name, 120) || "My league", teamCount: 8, scoringId: 3, slots: { QB: 1, RB: 2, WR: 2, TE: 1, FLEX: 1, DST: 1, K: 1, BE: 7, IR: 1 }, maxes: {}, teams: [] };
  const league = await FantasyLeague.create({ ...base, owner: req.user.id });
  return res.status(201).json({ success: true, league });
};

exports.get = async (req, res) => {
  const league = await load(req)?.lean();
  if (!league) return fail(res, 404, "League not found");
  const week = await currentWeek();
  const problems = Object.fromEntries((league.teams || []).map((t) => [String(t._id), L.rosterProblems(t.players || [], league)]));
  // Each player's projection for this week (byes and injuries marked); the page works without it when ESPN is down.
  let projections = {};
  try {
    if (week) projections = rosterProjections(league, await poolFor(league), week);
  } catch {
    projections = {};
  }
  return res.json({ success: true, league, problems, currentWeek: week, projections, slotLabels: C.SLOT_LABELS, scoring: C.SCORING });
};

exports.update = async (req, res) => {
  const b = req.body || {};
  const set = {};
  if (b.name !== undefined) set.name = str(b.name, 120) || "My league";
  if (b.platform !== undefined) set.platform = str(b.platform, 40);
  if (b.teamCount !== undefined) set.teamCount = int(b.teamCount, 2, 32);
  if ([1, 3, 4].includes(Number(b.scoringId))) set.scoringId = Number(b.scoringId);
  if (b.scoringType !== undefined) set.scoringType = str(b.scoringType, 120);
  if (b.slots) set.slots = cleanCounts(b.slots, C.SLOTS);
  if (b.maxes) set.maxes = cleanCounts(b.maxes, C.POSITIONS);
  if (b.regularSeasonWeeks !== undefined) set.regularSeasonWeeks = int(b.regularSeasonWeeks, 1, 18);
  if (b.playoffTeams !== undefined) set.playoffTeams = int(b.playoffTeams, 0, 16);
  if (Array.isArray(b.playoffRounds)) set.playoffRounds = b.playoffRounds.map((n) => int(n, 1, 4)).filter(Boolean).slice(0, 4);
  if (b.tradeDeadline !== undefined) set.tradeDeadline = b.tradeDeadline ? new Date(b.tradeDeadline) : null;
  const league = await FantasyLeague.findOneAndUpdate({ _id: req.params.id, owner: req.user.id }, { $set: set }, { new: true, runValidators: true }).lean();
  if (!league) return fail(res, 404, "League not found");
  return res.json({ success: true, league });
};

exports.remove = async (req, res) => {
  if (!isId(req.params.id)) return fail(res, 404, "League not found");
  await FantasyLeague.deleteOne({ _id: req.params.id, owner: req.user.id });
  return res.json({ success: true });
};

exports.addTeam = async (req, res) => {
  const league = await load(req);
  if (!league) return fail(res, 404, "League not found");
  league.teams.push({ name: str(req.body?.name, 80) || `Team ${league.teams.length + 1}`, players: [] });
  await league.save();
  return res.status(201).json({ success: true, league: league.toObject() });
};

/**
 * PUT /fantasy-leagues/:id/standings { week, teams: [{ teamId, wins, losses, ties, status }] }
 * Saves the standings as of a week. status: "in" | "bubble" | "out" | null (worked out).
 */
exports.saveStandings = async (req, res) => {
  const league = await load(req);
  if (!league) return fail(res, 404, "League not found");
  const b = req.body || {};
  const n = (v) => Math.max(0, Math.min(30, Math.round(Number(v) || 0)));
  for (const row of Array.isArray(b.teams) ? b.teams : []) {
    const team = league.teams.id(row.teamId);
    if (!team) continue;
    if (row.wins !== undefined) team.wins = n(row.wins);
    if (row.losses !== undefined) team.losses = n(row.losses);
    if (row.ties !== undefined) team.ties = n(row.ties);
    if (row.pointsFor !== undefined) team.pointsFor = Math.max(0, Math.min(10000, Math.round((Number(row.pointsFor) || 0) * 100) / 100));
    if (row.status !== undefined) {
      team.status = S.STATUSES.includes(row.status) ? row.status : null;
      team.eliminated = false; // the status replaces the older mark
    }
  }
  const week = Number(b.week);
  if (Number.isFinite(week) && week >= 0 && week <= 18) league.standingsWeek = Math.round(week);
  await league.save();
  return res.json({ success: true, league: league.toObject() });
};

/** POST /fantasy-leagues/:id/standings/read { text } — reads pasted standings (doesn't save). */
exports.readStandings = async (req, res) => {
  const league = await load(req);
  if (!league) return fail(res, 404, "League not found");
  const text = String(req.body?.text || "").slice(0, 20000);
  if (!text.trim()) return fail(res, 400, "Paste the standings first");
  return res.json({ success: true, ...S.parseStandings(text, league.teams || []) });
};

/** A team's name, whether it's yours (only one is), and its roster with each player's slot. */
exports.updateTeam = async (req, res) => {
  const league = await load(req);
  if (!league) return fail(res, 404, "League not found");
  const team = league.teams.id(req.params.teamId);
  if (!team) return fail(res, 404, "Team not found");
  const b = req.body || {};
  if (b.name !== undefined) team.name = str(b.name, 80) || team.name;
  if (b.mine === true) for (const t of league.teams) t.mine = String(t._id) === String(team._id);
  if (b.mine === false) team.mine = false;
  if (typeof b.eliminated === "boolean") team.eliminated = b.eliminated;
  const players = cleanPlayers(b.players);
  if (players) {
    // A player is on one team: adding him here takes him off any other.
    const ids = new Set(players.map((p) => p.playerId));
    for (const t of league.teams) if (String(t._id) !== String(team._id)) t.players = t.players.filter((p) => !ids.has(p.playerId));
    team.players = players;
  }
  await league.save();
  const saved = league.toObject();
  return res.json({ success: true, league: saved, problems: L.rosterProblems(team.players.map((p) => p.toObject?.() || p), saved) });
};

exports.removeTeam = async (req, res) => {
  const league = await load(req);
  if (!league) return fail(res, 404, "League not found");
  league.teams = league.teams.filter((t) => String(t._id) !== String(req.params.teamId));
  league.schedule = league.schedule.filter((s) => s.teamId !== String(req.params.teamId));
  await league.save();
  return res.json({ success: true, league: league.toObject() });
};

/** Your opponent for a week: the one saved for it, or for another week of the same playoff round. */
function opponentFor(league, week) {
  const own = (league.schedule || []).find((s) => s.week === week && s.teamId);
  if (own) return own.teamId;
  const { weeks } = L.matchupWeeks(league, week);
  return (league.schedule || []).find((s) => weeks.includes(s.week) && s.teamId)?.teamId || "";
}

/** Who you play in a week. In a two-week playoff round it's the same team both weeks, so both are saved. */
exports.setOpponent = async (req, res) => {
  const league = await load(req);
  if (!league) return fail(res, 404, "League not found");
  const week = int(req.body?.week, 1, 18);
  const teamId = String(req.body?.teamId || "");
  if (!week || !league.teams.id(teamId)) return fail(res, 400, "Pick a week and a team");
  const { weeks } = L.matchupWeeks(league, week);
  const keep = new Map((league.schedule || []).map((s) => [s.week, s]));
  for (const w of weeks) {
    const old = keep.get(w);
    // A new opponent wipes a final score saved against someone else.
    const same = old && old.teamId === teamId;
    keep.set(w, { week: w, teamId, myScore: same ? old.myScore ?? null : null, theirScore: same ? old.theirScore ?? null : null });
  }
  league.schedule = [...keep.values()].sort((a, b) => a.week - b.week);
  await league.save();
  return res.json({ success: true, league: league.toObject() });
};

/**
 * PUT /fantasy-leagues/:id/scores { week, mine, theirs } — a played week's final score (from ESPN).
 * Both null clears it. The matchup report then counts it in place of that week's projection.
 */
exports.saveScore = async (req, res) => {
  const league = await load(req);
  if (!league) return fail(res, 404, "League not found");
  const week = int(req.body?.week, 1, 18);
  if (!week) return fail(res, 400, "Which week?");
  const score = (v) => (v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) <= 400 ? Math.round(Number(v) * 100) / 100 : NaN);
  const mine = score(req.body?.mine);
  const theirs = score(req.body?.theirs);
  if (Number.isNaN(mine) || Number.isNaN(theirs)) return fail(res, 400, "Scores are points between 0 and 400");
  if ((mine === null) !== (theirs === null)) return fail(res, 400, "Enter both scores (or clear both)");
  const teamId = opponentFor(league, week);
  if (!teamId) return fail(res, 400, "Pick who you played that week first");
  league.schedule = [
    ...(league.schedule || []).filter((s) => s.week !== week),
    { week, teamId, myScore: mine, theirScore: theirs },
  ].sort((a, b) => a.week - b.week);
  await league.save();
  return res.json({ success: true, league: league.toObject() });
};

/**
 * Find players to add: by name, position, or only the ones nobody in the
 * league has. Each comes with this week's projection and who has him.
 */
exports.players = async (req, res) => {
  const league = await load(req)?.lean();
  if (!league) return fail(res, 404, "League not found");
  const { players: pool, byes } = await poolFor(league);
  const week = int(req.query.week, 1, 18) || (await currentWeek()) || 1;
  const q = str(req.query.q, 60).toLowerCase();
  const pos = str(req.query.position, 4).toUpperCase();
  const owner = new Map();
  for (const t of league.teams || []) for (const p of t.players || []) owner.set(Number(p.playerId), t.name);
  const hasWeek = L.poolHasWeek(pool, week);
  const found = pool
    .filter((p) => C.POSITIONS.includes(p.position))
    .filter((p) => !q || String(p.name || "").toLowerCase().includes(q) || String(p.team?.abbreviation || "").toLowerCase() === q)
    .filter((p) => !pos || p.position === pos)
    .filter((p) => req.query.available !== "1" || !owner.has(Number(p.id)))
    .map((p) => ({ playerId: Number(p.id), name: p.name, position: p.position, proTeam: p.team?.abbreviation || "", ownershipPct: p.ownershipPct ?? null, onTeam: owner.get(Number(p.id)) || null, week: L.weekProjection(p, week, { hasWeek, byes }) }))
    .sort((a, b) => (b.week.points || 0) - (a.week.points || 0))
    .slice(0, int(req.query.limit, 5, 100) || 30);
  return res.json({ success: true, week, players: found });
};

/** The matchup report for a week (your team against the opponent you set, or one you pick). */
exports.matchup = async (req, res) => {
  const league = await load(req)?.lean();
  if (!league) return fail(res, 404, "League not found");
  const mine = (league.teams || []).find((t) => t.mine) || (req.query.mine && (league.teams || []).find((t) => String(t._id) === String(req.query.mine)));
  if (!mine) return fail(res, 400, "Mark which team is yours first");
  const week = int(req.query.week, 1, 18) || (await currentWeek()) || 1;
  const oppId = String(req.query.opp || opponentFor(league, week));
  if (!oppId || oppId === String(mine._id)) return fail(res, 400, "Pick who you're playing this week");
  const { players: pool, schedules } = await poolFor(league);
  const report = L.analyzeMatchup({ league, pool, week, mineId: mine._id, oppId, schedules });
  if (!report) return fail(res, 404, "Team not found");
  return res.json({ success: true, report });
};
