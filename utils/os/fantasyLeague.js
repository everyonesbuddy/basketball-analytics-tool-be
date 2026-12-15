/**
 * NFL fantasy league tools, pure: what each player is projected to score in a
 * matchup, each team's best lineup for your league's slots, the head-to-head,
 * where each team ranks in the league by position, free agents worth adding,
 * lineup changes, and trade ideas. Projections come from ESPN's player pool
 * (weekly projections when ESPN has them, recent form or the season average
 * when it doesn't).
 */
const { STARTING, POSITIONS, FLEX, PRESET } = require("../../config/os/fantasyLeague");

const { standings, standingNote, partnerOrder } = require("./fantasyStandings");
const { waiverOrder, claimPlan } = require("./fantasyWaivers");
const round = (n, d = 1) => (Number.isFinite(n) ? Math.round(n * 10 ** d) / 10 ** d : null);
const num = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const OUT = new Set(["OUT", "INJURY_RESERVE", "SUSPENSION"]);
const RISK = new Set(["QUESTIONABLE", "DOUBTFUL"]);
const INJURY_LABEL = { OUT: "Out", INJURY_RESERVE: "IR", SUSPENSION: "Suspended", QUESTIONABLE: "Questionable", DOUBTFUL: "Doubtful" };

/**
 * The NFL weeks a matchup covers. Regular-season matchups are one week; each
 * playoff round covers its weeks (yours: 14–15, then 16–17).
 */
function matchupWeeks(league, week) {
  const reg = num(league.regularSeasonWeeks) || 13;
  if (week <= reg) return { weeks: [week], label: week === reg ? `Week ${week}: last week of the regular season` : `Week ${week}`, phase: "regular" };
  let start = reg + 1;
  const rounds = league.playoffRounds?.length ? league.playoffRounds : [1, 1, 1];
  for (let r = 0; r < rounds.length; r += 1) {
    const len = Math.max(1, num(rounds[r]) || 1);
    if (week < start + len) {
      const weeks = Array.from({ length: len }, (_, i) => start + i);
      const name = r === rounds.length - 1 ? "Championship" : `Playoffs round ${r + 1}`;
      return { weeks, label: `${name}: weeks ${weeks.join(" and ")}${len > 1 ? ` (you're on week ${week - start + 1} of ${len})` : ""}`, phase: r === rounds.length - 1 ? "final" : "playoffs" };
    }
    start += len;
  }
  return { weeks: [week], label: `Week ${week}`, phase: "after" };
}

/** Does ESPN have weekly projections for this week (so a player without one has no game)? */
function poolHasWeek(players, week) {
  let n = 0;
  for (const p of players) if ((p.weeklySplits || []).some((s) => s.isProjection && s.scoringPeriodId === week && num(s.appliedTotal) !== null)) n += 1;
  return n >= 50;
}

/** Recent form: the average of the last few weeks actually played. */
function recentAverage(p, beforeWeek, n = 4) {
  const actual = (p.weeklySplits || []).filter((s) => !s.isProjection && s.scoringPeriodId < beforeWeek && num(s.appliedTotal) !== null).slice(-n);
  return actual.length >= 2 ? actual.reduce((a, s) => a + s.appliedTotal, 0) / actual.length : null;
}

/**
 * Bye weeks from ESPN's NFL schedule: pro team id → { byeWeek, weeks it plays }.
 * A team is off in a week when it's its bye, or the schedule has no game for it.
 */
function byeIndex(schedules = []) {
  const m = new Map();
  for (const t of schedules || []) m.set(Number(t.proTeamId), { byeWeek: t.byeWeek || null, weeks: new Set(t.weeks || []) });
  return m;
}
function isBye(p, week, byes) {
  const t = byes?.get(Number(p?.team?.proTeamId));
  if (!t) return null; // unknown: no schedule for this team
  return t.byeWeek === week || (t.weeks.size > 0 && !t.weeks.has(week));
}

/**
 * One player's projection for one NFL week. A bye (from the NFL schedule) is
 * 0 and says so; out, IR or suspended is 0; then ESPN's weekly projection;
 * no game when ESPN projects the week for others but not him and there's no
 * schedule to check; otherwise recent form, then the season average.
 */
function weekProjection(p, week, { hasWeek = false, byes = null } = {}) {
  const injury = p.injuryStatus && p.injuryStatus !== "ACTIVE" ? p.injuryStatus : null;
  const status = injury ? { injury, injuryLabel: INJURY_LABEL[injury] || injury } : {};
  const bye = isBye(p, week, byes);
  if (bye) return { points: 0, source: "bye", bye: true, byeWeek: byes.get(Number(p.team.proTeamId))?.byeWeek || week, ...status };
  if (injury && OUT.has(injury)) return { points: 0, source: "out", ...status };
  const split = (p.weeklySplits || []).find((s) => s.isProjection && s.scoringPeriodId === week && num(s.appliedTotal) !== null);
  if (split) return { points: round(split.appliedTotal), source: "week", ...status };
  if (hasWeek && bye === null) return { points: 0, source: "bye", bye: true, ...status };
  const recent = recentAverage(p, week);
  if (recent !== null) return { points: round(recent), source: "recent", ...status };
  const avg = num(p.projectedAverage) ?? (num(p.projectedTotal) !== null ? p.projectedTotal / 17 : null);
  return avg !== null ? { points: round(avg), source: "season", ...status } : { points: 0, source: "none", ...status };
}

/**
 * What a player is worth a game for the rest of the season: ESPN's season
 * projection per game, else recent form. IR, out for the season or
 * suspended counts 0.
 */
function perGame(p, week) {
  if (["INJURY_RESERVE", "SUSPENSION"].includes(p.injuryStatus)) return 0;
  // What he's actually scored this season, his last four games, and ESPN's season projection, blended.
  // ESPN's projection alone is stale by December (and odd for D/ST), so it only nudges.
  const games = num(p.actualGames) || 0;
  const parts = [
    [num(p.actualAverage), games >= 4 ? 0.45 : games > 0 ? 0.2 : 0],
    [recentAverage(p, week), 0.35],
    [num(p.projectedAverage), ["K", "DST"].includes(p.position) ? 0.05 : 0.2],
  ].filter(([v, w]) => v !== null && w > 0);
  const weight = parts.reduce((a, [, w]) => a + w, 0);
  return weight ? round(parts.reduce((a, [v, w]) => a + v * w, 0) / weight) : 0;
}

/** A player's projection over a whole matchup (one week, or both weeks of a playoff round). */
function matchupProjection(p, weeks, hasWeekBy, byes = null) {
  const per = weeks.map((w) => ({ week: w, ...weekProjection(p, w, { hasWeek: hasWeekBy.get(w), byes }) }));
  const first = per[0];
  return {
    points: round(per.reduce((a, x) => a + (x.points || 0), 0)),
    weeks: per,
    source: first.source,
    injury: first.injury || null,
    injuryLabel: first.injuryLabel || null,
    noGame: per.every((x) => x.source === "bye"),
    byeWeeks: per.filter((x) => x.source === "bye").map((x) => x.week),
    out: first.source === "out",
    risky: Boolean(first.injury && RISK.has(first.injury)),
  };
}

const eligible = (slot) => (slot === "FLEX" ? FLEX : [slot]);

/**
 * The best starting lineup for your league's slots, by projection: fixed
 * slots first, then FLEX from what's left. Players on IR never start.
 */
function bestLineup(players, slots) {
  const pool = players.filter((p) => p.slot !== "IR").sort((a, b) => (b.proj?.points || 0) - (a.proj?.points || 0));
  const used = new Set();
  const starters = [];
  for (const slot of [...STARTING.filter((s) => s !== "FLEX"), "FLEX"]) {
    for (let i = 0; i < (num(slots?.[slot]) || 0); i += 1) {
      const pick = pool.find((p) => !used.has(p.playerId) && eligible(slot).includes(p.position));
      if (pick) used.add(pick.playerId);
      starters.push({ slot, player: pick || null });
    }
  }
  const order = (s) => STARTING.indexOf(s.slot);
  starters.sort((a, b) => order(a) - order(b));
  return {
    starters,
    bench: pool.filter((p) => !used.has(p.playerId)),
    ir: players.filter((p) => p.slot === "IR"),
    total: round(starters.reduce((a, s) => a + (s.player?.proj?.points || 0), 0)),
  };
}

/** The lineup as you set it (players in starting slots), for checking it against the best one. */
function setLineup(players) {
  const starters = players.filter((p) => STARTING.includes(p.slot));
  return { starters, total: round(starters.reduce((a, p) => a + (p.proj?.points || 0), 0)) };
}

/** What to change in the lineup you set: who to start, who to sit, and why. */
function lineupMoves(players, slots) {
  const best = bestLineup(players, slots);
  const set = setLineup(players);
  if (!set.starters.length) return { moves: [], gain: 0, note: "Put players in starting slots on your roster to check your lineup." };
  const bestIds = new Set(best.starters.map((s) => s.player?.playerId).filter(Boolean));
  const setIds = new Set(set.starters.map((p) => p.playerId));
  const sit = set.starters.filter((p) => !bestIds.has(p.playerId));
  const start = best.starters.map((s) => s.player).filter((p) => p && !setIds.has(p.playerId));
  // Pair each player coming in with one going out of a slot he can play (a K only for a K; a RB, WR or
  // TE for his own position or the FLEX), same position first, biggest gain first.
  const pairs = [];
  for (const st of start)
    for (const si of sit)
      if (eligible(si.slot).includes(st.position) || st.position === si.position)
        pairs.push({ st, si, same: st.position === si.position, gain: (st.proj?.points || 0) - (si.proj?.points || 0) });
  pairs.sort((a, b) => Number(b.same) - Number(a.same) || b.gain - a.gain);
  const inUsed = new Set();
  const outUsed = new Set();
  const matched = [];
  for (const x of pairs) {
    if (inUsed.has(x.st.playerId) || outUsed.has(x.si.playerId)) continue;
    inUsed.add(x.st.playerId);
    outUsed.add(x.si.playerId);
    matched.push([x.st, x.si]);
  }
  // Left over on both sides: a two-step move through the FLEX (your FLEX RB moves to RB, the WR coming in
  // takes the FLEX). Name the player who shifts. Anyone else left coming in fills an empty slot.
  const bestSlot = new Map(best.starters.filter((s) => s.player).map((s) => [s.player.playerId, s.slot]));
  const shifted = set.starters.filter((p) => bestSlot.has(p.playerId) && bestSlot.get(p.playerId) !== p.slot);
  const leftOut = sit.filter((si) => !outUsed.has(si.playerId));
  // Starting slots with nobody saved in them (e.g. a starter was dropped or moved to the bench here).
  const empty = [];
  for (const slot of STARTING) for (let i = set.starters.filter((p) => p.slot === slot).length; i < (num(slots?.[slot]) || 0); i += 1) empty.push(slot);
  for (const st of start) {
    if (inUsed.has(st.playerId)) continue;
    const si = leftOut.shift() || null;
    if (!si) {
      const i = empty.findIndex((s) => eligible(s).includes(st.position));
      const slot = i >= 0 ? empty.splice(i, 1)[0] : null;
      matched.push([st, null, null, slot]);
      continue;
    }
    // Everyone who changes slots to make room (a FLEX shuffle can move two).
    const via = si && shifted.length ? shifted.map((x) => ({ name: x.name, from: x.slot, to: bestSlot.get(x.playerId) })) : null;
    matched.push([st, si, via, bestSlot.get(st.playerId)]);
  }
  const moves = matched
    .map(([p, out, via, at]) => {
      const why = out?.proj?.out ? `${out.name} is ${out.proj.injuryLabel || "out"}` : out?.proj?.noGame ? `${out.name} is on bye` : null;
      return { start: brief(p), sit: out ? brief(out) : null, gain: round((p.proj?.points || 0) - (out?.proj?.points || 0)), why, ...(via ? { via, at } : !out && at ? { at } : {}) };
    })
    .sort((a, b) => b.gain - a.gain);
  return { moves, gain: round(best.total - set.total), best: best.total, current: set.total };
}

// noGame: off the whole matchup (a bye). byeWeeks: the weeks of the matchup he's on bye (a playoff round is two).
const brief = (p) => (p ? { playerId: p.playerId, name: p.name, position: p.position, team: p.team || "", points: p.proj?.points ?? null, source: p.proj?.source || "", injury: p.proj?.injuryLabel || null, noGame: Boolean(p.proj?.noGame), byeWeeks: p.proj?.byeWeeks || [], slot: p.slot || "" } : null);

/** Points from a lineup's starters at one position group (FLEX counts with its player's position). */
function groupPoints(lineup) {
  const out = Object.fromEntries(POSITIONS.map((p) => [p, 0]));
  for (const s of lineup.starters) if (s.player) out[s.player.position] = round(out[s.player.position] + (s.player.proj?.points || 0));
  return out;
}

/**
 * Where every team ranks in the league at each position (by its best
 * lineup's projected points there). 1 is best.
 */
function leagueRanks(lineups) {
  const groups = new Map(lineups.map((l) => [l.teamId, groupPoints(l.lineup)]));
  const ranks = new Map(lineups.map((l) => [l.teamId, {}]));
  for (const pos of POSITIONS) {
    const sorted = [...groups.entries()].sort((a, b) => b[1][pos] - a[1][pos]);
    sorted.forEach(([id, g], i) => (ranks.get(id)[pos] = { rank: i + 1, points: g[pos], of: sorted.length, avg: round(sorted.reduce((a, [, x]) => a + x[pos], 0) / sorted.length) }));
  }
  return ranks;
}

/** A team's strengths and weaknesses: positions in the league's top or bottom third. */
function strengths(rank) {
  const out = { strong: [], weak: [] };
  for (const pos of POSITIONS) {
    const r = rank[pos];
    if (!r) continue;
    const third = Math.max(1, Math.floor(r.of / 3));
    if (r.rank <= third) out.strong.push({ position: pos, ...r });
    else if (r.rank > r.of - third) out.weak.push({ position: pos, ...r });
  }
  return out;
}

/** Free agents (on nobody's roster) who'd beat your weakest starter at a position. */
function pickups(mine, freeAgents, { per = 3 } = {}) {
  const out = [];
  for (const pos of POSITIONS) {
    const starting = mine.starters.filter((s) => s.player && s.player.position === pos).map((s) => s.player);
    const weakest = starting.sort((a, b) => (a.proj?.points || 0) - (b.proj?.points || 0))[0] || null;
    const floor = weakest?.proj?.points ?? 0;
    const better = freeAgents
      .filter((p) => p.position === pos && !p.proj?.out && !p.proj?.noGame && (p.proj?.points || 0) > floor + 0.5)
      .sort((a, b) => (b.proj?.points || 0) - (a.proj?.points || 0))
      .slice(0, per);
    if (better.length || !weakest) out.push({ position: pos, replace: weakest ? { ...brief(weakest), perGame: weakest.perGame ?? null } : null, options: better.map((p) => ({ ...brief(p), perGame: p.perGame ?? null, gain: round((p.proj?.points || 0) - floor), ownershipPct: p.ownershipPct ?? null })) });
  }
  return out.filter((x) => x.options.length);
}

/**
 * Trade ideas for your weak positions: teams whose bench has a player who'd
 * start for you there, and what you have spare (bench players who'd start
 * for them) to offer.
 */
function tradeIdeas(myId, lineups, ranks) {
  const mine = lineups.find((l) => l.teamId === myId);
  if (!mine) return [];
  const weak = strengths(ranks.get(myId) || {}).weak.map((w) => w.position).filter((p) => !["K", "DST"].includes(p));
  const ideas = [];
  for (const pos of weak) {
    const myWorst = mine.lineup.starters.filter((s) => s.player?.position === pos).map((s) => s.player).sort((a, b) => (a.proj?.points || 0) - (b.proj?.points || 0))[0];
    for (const other of lineups) {
      if (other.teamId === myId) continue;
      const target = other.lineup.bench.filter((p) => p.position === pos && !p.proj?.out && (p.proj?.points || 0) > (myWorst?.proj?.points || 0) + 1).sort((a, b) => (b.proj?.points || 0) - (a.proj?.points || 0))[0];
      if (!target) continue;
      // What they're thin at, that you have on your bench.
      const theirWeak = strengths(ranks.get(other.teamId) || {}).weak.map((w) => w.position);
      const offer = mine.lineup.bench.filter((p) => theirWeak.includes(p.position) && !p.proj?.out).sort((a, b) => (b.proj?.points || 0) - (a.proj?.points || 0))[0] || null;
      ideas.push({ position: pos, team: other.name, teamId: other.teamId, eliminated: other.status === "out", status: other.status || null, note: standingNote(other.standing), get: brief(target), give: offer ? brief(offer) : null, replaces: myWorst ? brief(myWorst) : null, gain: round((target.proj?.points || 0) - (myWorst?.proj?.points || 0)) });
    }
  }
  // Sellers first: teams out of the race, then the bubble, then the rest.
  return ideas.sort((a, b) => partnerOrder(a.status) - partnerOrder(b.status) || b.gain - a.gain).slice(0, 6);
}

/** A rough chance to win from the two projections (each starter's score swings about 40% either way). */
function winChance(a, b) {
  const spread = (l) => l.starters.reduce((s, x) => s + ((x.player?.proj?.points || 0) * 0.4) ** 2, 0);
  const sd = Math.sqrt(spread(a) + spread(b)) || 1;
  const z = (a.total - b.total) / sd;
  // Normal CDF (Abramowitz–Stegun).
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp((-z * z) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return round((z > 0 ? 1 - p : p) * 100, 0);
}

/** Slot by slot: who has the edge where. */
function slotEdges(a, b) {
  const rows = [];
  const bySlot = (l) => {
    const m = new Map();
    for (const s of l.starters) m.set(s.slot, [...(m.get(s.slot) || []), s.player]);
    return m;
  };
  const A = bySlot(a);
  const B = bySlot(b);
  for (const slot of STARTING) {
    const xs = A.get(slot) || [];
    const ys = B.get(slot) || [];
    for (let i = 0; i < Math.max(xs.length, ys.length); i += 1) {
      const x = xs[i] || null;
      const y = ys[i] || null;
      const diff = round((x?.proj?.points || 0) - (y?.proj?.points || 0));
      rows.push({ slot, mine: brief(x), theirs: brief(y), diff, edge: Math.abs(diff) < 1 ? "even" : diff > 0 ? "mine" : "theirs" });
    }
  }
  return rows;
}

/** Things to watch: starters who are hurt, have no game, or are projected from little. */
function flags(lineup) {
  const out = [];
  for (const s of lineup.starters) {
    const p = s.player;
    if (!p) out.push({ kind: "empty", text: `No one to start at ${s.slot}.` });
    else if (p.proj?.out) out.push({ kind: "out", text: `${p.name} is ${p.proj.injuryLabel || "out"}.` });
    else if (p.proj?.noGame) out.push({ kind: "bye", text: `${p.name} is on bye.` });
    else if (p.proj?.byeWeeks?.length) out.push({ kind: "bye", text: `${p.name} is on bye in week ${p.proj.byeWeeks.join(" and ")} of this round.` });
    else if (p.proj?.risky) out.push({ kind: "risk", text: `${p.name} is ${p.proj.injuryLabel}. Check before kickoff.` });
  }
  return out;
}

/** One lineup swap in words: why the starter sits, and what the replacement is projected for. */
function swapText(m) {
  const start = `${m.start.name} (${m.start.points ?? 0})`;
  if (!m.sit) {
    const where = m.at ? `Your ${posName(m.at)} slot is empty` : "A starting slot is empty";
    return `${where} on the roster saved here (${m.start.name} is on its bench): start ${start}${m.at ? ` at ${posName(m.at)}` : ""}. If he already starts on ESPN, fix it in Rosters.`;
  }
  if (m.via) {
    const reason = m.sit.noGame ? "is on bye (0)" : m.sit.injury && (m.sit.points || 0) === 0 ? `is ${m.sit.injury} (0)` : `(${m.sit.points ?? 0}) sits`;
    return `${m.sit.name} ${reason}: move ${m.via.map((v) => `${v.name} from ${posName(v.from)} to ${posName(v.to)}`).join(" and ")}, and start ${start} at ${posName(m.at)}.`;
  }
  if (m.sit.noGame) return `${m.sit.name} is on bye (0): start ${start} in his place.`;
  if (m.sit.injury && (m.sit.points || 0) === 0) return `${m.sit.name} is ${m.sit.injury} (0): start ${start} in his place.`;
  return `Start ${start} instead of ${m.sit.name} (${m.sit.points ?? 0}).`;
}

/**
 * Plain-language plan for the matchup: where you're favored, what to fix,
 * who to watch on their side.
 */
function ideas({ me, them, edges, moves, adds, trades, deadlinePassed, chance }) {
  const out = [];
  if (moves.moves.length) out.push(`Lineup changes to consider: ${moves.moves.map(swapText).join(" ")} About +${moves.gain} to your projected score.`);
  const theirs = edges.filter((e) => e.edge === "theirs").sort((a, b) => a.diff - b.diff);
  const mine = edges.filter((e) => e.edge === "mine").sort((a, b) => b.diff - a.diff);
  if (mine.length) out.push(`Your edge: ${mine.slice(0, 3).map((e) => `${e.slot} (${e.mine?.name}, +${e.diff})`).join(", ")}.`);
  if (theirs.length) out.push(`Their edge: ${theirs.slice(0, 3).map((e) => `${e.slot} (${e.theirs?.name}, +${Math.abs(e.diff)})`).join(", ")}.`);
  const best = adds.flatMap((a) => a.options.slice(0, 1).map((o) => ({ ...o, replace: a.replace, drop: a.drop }))).sort((a, b) => b.gain - a.gain)[0];
  if (best) out.push(`Potential pickup for this game: ${best.name} (${posName(best.position)}, ${best.points}) instead of ${best.replace ? `${best.replace.name} (${best.replace.points ?? 0})` : "an empty slot"}, +${best.gain}.${best.drop?.name ? ` Drop ${best.drop.name} for him.` : ""} Waivers take a day, so put the claim in early.`);
  if (chance < 40) out.push(`You're the underdog (${chance}%). Upside plays over safe ones: a player with a big ceiling helps more than a steady floor.`);
  else if (chance > 60) out.push(`You're favored (${chance}%). Play it safe: start the steady players and avoid risky game-time decisions.`);
  else out.push(`It's close (${chance}%). Settle every questionable starter before kickoff; one swap can decide it.`);
  const risky = them.flags.filter((f) => f.kind !== "empty");
  if (risky.length) out.push(`On their side: ${risky.map((f) => f.text).join(" ")}`);
  if (trades.length && !deadlinePassed) out.push(`Trade idea: ${trades[0].team} has ${trades[0].get.name} on their bench${trades[0].give ? `; they're thin at ${trades[0].give.position}, where you could offer ${trades[0].give.name}` : ""}.`);
  if (me.flags.some((f) => f.kind === "empty")) out.push("You have an empty starting slot: fill it from free agents before kickoff.");
  return out;
}

/** A two-week round: what the final scores so far mean for the week (or weeks) still to play. */
function roundIdeas(state, oppName = "them") {
  if (!state) return [];
  const out = [];
  if (state.missing.length) out.push(`Week ${state.missing.join(" and ")} is over: enter its final score (from ESPN) on this page so the plan knows where you stand.`);
  if (!state.finals.length) return out;
  const f = state.finals.map((x) => `week ${x.week} ${x.mine.toFixed(1)} to ${x.theirs.toFixed(1)}`).join(", ");
  const lead = state.lead;
  const where = lead > 0 ? `you lead ${oppName} by ${lead.toFixed(1)}` : lead < 0 ? `you trail ${oppName} by ${Math.abs(lead).toFixed(1)}` : `you're tied with ${oppName}`;
  if (!state.toPlay.length) {
    out.push(`Round over (${f}): ${lead > 0 ? "you won it" : lead < 0 ? "you lost it" : "a tie"}.`);
    return out;
  }
  const end = round(lead + state.projDiff);
  const wk = `week ${state.toPlay.join(" and ")}`;
  out.push(
    `After ${f}, ${where}. ${wk[0].toUpperCase()}${wk.slice(1)} projects ${state.projDiff >= 0 ? `+${state.projDiff.toFixed(1)}` : state.projDiff.toFixed(1)} for you, so you'd ${end > 0 ? `win the round by about ${end.toFixed(1)}` : end < 0 ? `lose the round by about ${Math.abs(end).toFixed(1)}` : "finish about even"}.` +
      (lead < 0 ? ` You need to outscore them by ${Math.abs(lead).toFixed(1)}+ in ${wk}.` : lead > 0 ? ` They need to outscore you by ${lead.toFixed(1)}+ in ${wk}.` : ""),
  );
  return out;
}

/**
 * Your roster for the rest of the season, in a GM's tiers (most protected
 * first: untouchables, core starters, protected depth, trade chips, the cut
 * line), each player in one. Earlier notes:
 *  - swaps: clear upgrades on waivers, one free agent for one of yours, each
 *    free agent once, 1.5+ a game better
 *  - core (don't touch): your starters, and anyone rostered in 90%+ of ESPN
 *    leagues (a slump isn't a reason to move a Josh Allen). One K and one D/ST.
 *  - depth: your main backup at each position
 *  - chips (depth / trade chips): other bench players with real value (other
 *    teams would start them, or most ESPN leagues roster them)
 *  - droppable: who goes for a free agent, worst first (out for the season,
 *    a second K or D/ST, then low-value bench)
 * dropOrder is droppable then chips, lowest first: what dropFor uses.
 * Value is per game for the rest of the season (this season's scoring, last
 * four games, a little of ESPN's projection); being widely rostered counts
 * as a tiebreak for who starts.
 */
function rosterPlan({ mine, season, freeAgents, league, phase, deadlinePassed, ranks = null }) {
  const kd = (p) => ["K", "DST"].includes(p.position);
  const own = (p) => num(p.ownershipPct) ?? 0;
  const consensus = (p) => own(p) >= 90;
  // Your season lineup, with a tiebreak for widely rostered players (Allen over Love at 18.1 vs 18.3).
  const lineupValue = (p) => (p.perGame || 0) + (consensus(p) ? 2 : own(p) >= 70 ? 1 : 0);
  const mineSeason = bestLineup(mine.players.map((p) => ({ ...p, proj: { ...p.proj, points: lineupValue(p) } })), league.slots);
  const starters = new Set(mineSeason.starters.map((s) => s.player?.playerId).filter(Boolean));
  const others = season.filter((l) => l.teamId !== mine.teamId);
  const startsFor = (p) =>
    others
      .filter((l) => l.lineup.starters.some((s) => (s.slot === p.position || (s.slot === "FLEX" && FLEX.includes(p.position))) && (!s.player || (p.perGame || 0) > (s.player.perGame || 0))))
      .map((l) => l.name);
  const irSlots = num(league.slots?.IR) || 0;
  const onIr = mine.players.filter((p) => p.slot === "IR").length;
  const activeMax = Object.entries(league.slots || {}).reduce((a, [k, n]) => a + (k === "IR" ? 0 : num(n) || 0), 0);
  const active = mine.players.filter((p) => p.slot !== "IR").length;
  const row = (p) => ({ ...brief(p), perGame: p.perGame ?? 0, ownershipPct: p.ownershipPct ?? null });
  const pctText = (p) => (num(p.ownershipPct) !== null ? `${Math.round(p.ownershipPct)}% rostered on ESPN` : "");

  // Upgrade swaps first: worst first, each free agent once.
  const pool = freeAgents.filter((f) => (f.perGame || 0) > 0).sort((a, b) => (b.perGame || 0) - (a.perGame || 0));
  const used = new Set();
  const swaps = [];
  const swapOut = new Set();
  // Handcuffs: a bench RB from the same NFL team as one of your starting RBs. Never swapped away.
  const startingRbTeams = new Map(mineSeason.starters.filter((x) => x.player?.position === "RB" && x.player.team).map((x) => [x.player.team, x.player.name]));
  const isCuff = (p) => p.position === "RB" && !starters.has(p.playerId) && startingRbTeams.has(p.team);
  const benchish = mine.players.filter((p) => p.slot !== "IR" && !starters.has(p.playerId) && !kd(p) && !consensus(p) && !isCuff(p)).sort((a, b) => (a.perGame || 0) - (b.perGame || 0));
  const kdStarters = mine.players.filter((p) => kd(p) && starters.has(p.playerId) && !consensus(p));
  for (const c of [...benchish, ...kdStarters]) {
    const fa = pool.find((f) => !used.has(f.playerId) && f.position === c.position && (f.perGame || 0) >= (c.perGame || 0) + 1.5);
    if (!fa) continue;
    used.add(fa.playerId);
    swapOut.add(c.playerId);
    const gain = round((fa.perGame || 0) - (c.perGame || 0));
    swaps.push({ drop: row(c), add: { ...brief(fa), perGame: fa.perGame }, gain, text: `Consider dropping ${c.name} (${c.perGame} a game) for ${fa.name} (${fa.perGame} a game): about +${gain} a game${starters.has(c.playerId) ? `, and he starts at ${posName(c.position)}` : ""}.` });
  }

  // The GM's five tiers, most protected first. Every player also carries a trade stance, so the
  // tiers work together: the cut line is offered in trades first, tradeable depth if something
  // good comes up, protected depth only if its cover comes back, starters only for a clear upgrade.
  const tradesOpen = phase === "regular" && !deadlinePassed;
  // The trade advice is the same whether or not trades are open right now; when they're closed, a note says so.
  const STANCE = { untouchable: "Not a trade asset", core: "Trade only for a clear upgrade", depth: "Not a trade asset: covers a starter", chips: "Trade asset", droppable: "Trade asset: drop him if no deal" };
  const untouchable = [];
  const core = [];
  const depth = []; // protected depth: handcuffs and the top backup at each position
  const chips = []; // tradeable depth: bench value beyond your cover
  const droppable = []; // the cut line
  // Untouchables: your three best starters (not a K or D/ST).
  const startingNow = mine.players.filter((p) => p.slot !== "IR" && !swapOut.has(p.playerId) && !kd(p) && starters.has(p.playerId));
  const top = new Set([...startingNow].sort((a, b) => lineupValue(b) - lineupValue(a)).slice(0, 3).map((p) => p.playerId));
  const waiverBest = {};
  // The best free agent not already spoken for by an upgrade swap.
  for (const f of pool) if (waiverBest[f.position] === undefined && !used.has(f.playerId)) waiverBest[f.position] = f;
  const strongAt = (pos) => {
    const r = ranks?.[pos];
    return Boolean(r && r.rank <= Math.ceil(r.of / 2) && r.points >= r.avg);
  };
  const backupTaken = new Set();
  const put = (list, tier, r, why, extra = {}) => list.push({ ...r, tier, trade: STANCE[tier], why, ...extra });
  // Best first, so the top backup at each position is the cover.
  const order = [...mine.players].sort((a, b) => lineupValue(b) - lineupValue(a));
  for (const p of order) {
    const r = row(p);
    const seasonOut = (p.perGame || 0) === 0 && ["IR", "Suspended"].includes(p.proj?.injuryLabel);
    const rank = ranks?.[p.position];
    if (p.slot === "IR") put(depth, "depth", r, "In your IR slot: holds no roster spot, so probably worth keeping until he's back.");
    else if (seasonOut) put(droppable, "droppable", r, onIr < irSlots ? "Looks out for the season: you could move him to your open IR slot instead." : "Looks out for the season, and your IR slot is full.", { rank: 0 });
    else if (swapOut.has(p.playerId)) put(droppable, "droppable", r, "A potentially better one is on waivers (see Potential upgrades).", { rank: 1 });
    else if (top.has(p.playerId)) put(untouchable, "untouchable", r, `One of your three best (${p.perGame} a game${consensus(p) ? `, ${pctText(p)}` : ""}).`);
    else if (starters.has(p.playerId)) put(core, "core", r, `Starts for you (${p.perGame} a game${consensus(p) ? `, ${pctText(p)}` : ""}).`);
    else if (kd(p)) {
      const starter = mineSeason.starters.find((x) => x.slot === p.position)?.player;
      put(droppable, "droppable", r, `A second ${posName(p.position)}${starter ? `: ${starter.name} looks like your long-term one` : ""}. If you picked him up for this week's matchup, he can go after it.`, { rank: 1 });
    } else if (p.position === "RB" && startingRbTeams.has(p.team)) put(depth, "depth", r, `Handcuff to ${startingRbTeams.get(p.team)}: likely his replacement if he goes down.`);
    else if (!backupTaken.has(p.position) && (p.perGame || 0) > 0) {
      backupTaken.add(p.position);
      put(depth, "depth", r, `Your top backup at ${posName(p.position)} (${p.perGame} a game${consensus(p) ? `, ${pctText(p)}` : ""}): covers byes and injuries.`);
    } else {
      const w = waiverBest[p.position];
      // Replaceable when waivers have someone about as good; nobody there at his position means he isn't.
      const replaceable = Boolean(w) && (p.perGame || 0) <= (w.perGame || 0) + 0.5;
      const teams = startsFor(p);
      // Value: other teams would start him, or most leagues roster him. Widely rostered players never hit the cut line.
      const valued = teams.length >= 1 || own(p) >= 50;
      if (consensus(p) || (valued && !replaceable)) {
        const where = strongAt(p.position) ? `surplus at ${posName(p.position)}, where you're ${ordinal(rank.rank)} of ${rank.of}` : `extra ${posName(p.position)} depth`;
        put(chips, "chips", r, `${p.perGame} a game, ${where}${teams.length ? `; he'd start for ${teams.length} team${teams.length === 1 ? "" : "s"}` : ""}${consensus(p) ? `; ${pctText(p)}` : ""}.`, { teams, best: strongAt(p.position) });
      } else
        put(droppable, "droppable", r, replaceable ? `Possibly replaceable: ${w.name} on waivers is ${w.perGame} a game.` : `Bench ${posName(p.position)}, ${p.perGame} a game${own(p) ? `, ${pctText(p)}` : ""}: little value beyond your cover.`, { rank: 2 });
    }
  }
  droppable.sort((a, b) => a.rank - b.rank || a.perGame - b.perGame);
  const byValue = (a, b) => b.perGame - a.perGame;
  untouchable.sort(byValue);
  core.sort(byValue);
  depth.sort(byValue);
  // Tradeable depth: surplus at your strong positions first (the best chips), then by value.
  chips.sort((a, b) => Number(b.best) - Number(a.best) || byValue(a, b));
  // When a pickup needs a spot: the cut line first, then the least valuable tradeable depth. Never above that.
  const dropOrder = [...droppable, ...[...chips].sort((a, b) => a.perGame - b.perGame).map((c) => ({ ...c, rank: 3 }))];

  // The roster as it lines up (starters, bench, IR), each player with one trade stance and his
  // position's standing in the league. Starters come in lineup order; the bench most protected first.
  // Each label answers two things in plain words: is he a trade asset, and what do you do with him.
  // The labels don't change when trades are closed; players with trade advice get a note instead.
  const STANCES = {
    untouchable: { label: "Keep · not a trade asset", order: 0 },
    upgrade: { label: "Keep starting · trade only for a clear upgrade", order: 1, closed: "Trades are currently closed. When they open, trade him only for a clear upgrade." },
    cover: { label: "Keep as backup · covers a starter", order: 2 },
    offers: { label: "Trade asset · keep as backup if no deal", order: 3, closed: "Trades are currently closed, so keep him as a backup for now. When they open, use him as a trade asset." },
    package: { label: "Trade asset · drop him if no deal", order: 4, closed: "Trades are currently closed, so for now he's the first to drop if you need room. When they open, use him as a trade asset." },
    swap: { label: "Drop for the better free agent", order: 5 },
    stream: { label: "One-week pickup · drop after this week", order: 6 },
    ir: { label: "On IR · keep until he's back", order: 7 },
    out: { label: "Out for the season · drop or move to IR", order: 8 },
  };
  const stanceOf = (x) => {
    if (x.tier === "untouchable") return "untouchable";
    if (x.tier === "core") return "upgrade";
    if (x.tier === "depth") return x.slot === "IR" ? "ir" : "cover";
    if (x.tier === "chips") return "offers";
    if (x.rank === 0) return "out";
    if (swapOut.has(x.playerId)) return "swap";
    if (kd(x)) return "stream";
    return "package";
  };
  const context = (pos) => {
    const r = ranks?.[pos];
    return r ? `${posName(pos)}: you're ${ordinal(r.rank)} of ${r.of} in the league` : "";
  };
  const slotOf = new Map(mineSeason.starters.filter((x) => x.player).map((x) => [x.player.playerId, x.slot]));
  const all = [...untouchable, ...core, ...depth, ...chips, ...droppable].map((x) => {
    const key = stanceOf(x);
    return { ...x, stance: key, stanceLabel: STANCES[key].label, tradeNote: !tradesOpen && STANCES[key].closed ? STANCES[key].closed : null, context: context(x.position), lineupSlot: slotOf.get(x.playerId) || null };
  });
  const groups = {
    starters: all.filter((x) => x.lineupSlot && x.slot !== "IR").sort((a, b) => STARTING.indexOf(a.lineupSlot) - STARTING.indexOf(b.lineupSlot) || b.perGame - a.perGame),
    bench: all.filter((x) => !x.lineupSlot && x.slot !== "IR").sort((a, b) => STANCES[a.stance].order - STANCES[b.stance].order || b.perGame - a.perGame),
    ir: all.filter((x) => x.slot === "IR"),
  };
  return { swaps, groups, untouchable, core, depth, chips, droppable, cut: droppable, dropOrder, openSpots: Math.max(0, activeMax - active), tradesOpen, keep: [...untouchable, ...core, ...depth] };
}

/**
 * Who to drop for a pickup: an open roster spot if you have one; for a K or
 * D/ST upgrade, the one he replaces; otherwise the first in your drop order
 * worth less than the player coming in. Never a starter or a trade chip.
 * null when no one fits (the pickup isn't worth a roster move).
 */
function dropFor(plan, add, replace, { need = false, bench = [], exclude = new Set(), openSpots = plan.openSpots } = {}) {
  // A K or D/ST replacing yours: drop the one he replaces (nobody keeps two).
  if (replace && ["K", "DST"].includes(add.position) && replace.position === add.position && !replace.noGame && !replace.injury && !exclude.has(replace.playerId))
    return { ...replace, text: `You could drop ${replace.name}: you likely only need one ${posName(add.position)}.` };
  if (openSpots > 0) return { none: true, text: "You have an open roster spot, so no drop needed." };
  // Never someone already going for another pickup, or who starts for you this week.
  const free = (c) => c.playerId !== replace?.playerId && !exclude.has(c.playerId);
  const d = plan.dropOrder.find((c) => free(c) && (c.perGame || 0) <= (add.perGame || 0));
  if (d) return { ...d, text: `A likely drop: ${d.name} (${posName(d.position)}, ${d.perGame} a game). ${d.why}` };
  // Filling a hole (a starter on bye or out, or an empty slot): you need the spot this week, so the
  // least valuable player you can spare goes, even if he's worth more over a season.
  if (!need) return null;
  const spare = plan.dropOrder.find(free);
  if (spare) return { ...spare, text: `To make room: drop ${spare.name} (${posName(spare.position)}, ${spare.perGame} a game), the least valuable player you can spare.` };
  // Last resort: a backup (your cover at a position), never one of your season starters or best
  // players, and never the one he's filling in for (a star on bye is still your star).
  const keepers = new Set([...(plan.untouchable || []), ...(plan.core || [])].map((c) => c.playerId));
  const b = bench
    .filter((p) => free(p) && !keepers.has(p.playerId))
    .sort((x, y) => (x.perGame || 0) - (y.perGame || 0))[0];
  return b
    ? { ...brief(b), perGame: b.perGame ?? 0, text: `To make room: drop ${b.name} (${posName(b.position)}, ${b.perGame ?? 0} a game), your least valuable backup. Only worth it if winning this week matters more than his depth later.` }
    : null;
}

/**
 * Trades for a hole in this week's lineup: other teams' bench players at
 * that position who play that week and would start for you. Teams out of
 * the playoff race first (more likely to deal), then by points.
 */
function holeTrades({ myId, lineups, position, floor, week, weekPoints }) {
  return lineups
    .filter((l) => l.teamId !== myId)
    .flatMap((l) =>
      l.lineup.bench
        .filter((p) => p.position === position && !p.proj?.out)
        .map((p) => ({ team: l.name, teamId: l.teamId, eliminated: l.status === "out", status: l.status || null, note: standingNote(l.standing), player: { ...brief(p), perGame: p.perGame ?? null, points: weekPoints(p, week) } })),
    )
    .filter((t) => (t.player.points || 0) > floor + 0.5)
    // Sellers first: teams out of the race, then the bubble, then the rest.
    .sort((a, b) => partnerOrder(a.status) - partnerOrder(b.status) || (b.player.points || 0) - (a.player.points || 0))
    .slice(0, 3);
}

/**
 * This week's roster moves as one list, so they add up: who to start, each
 * pickup with its own drop (never the same player twice, never someone who
 * starts this week), season upgrades that still fit, and what to undo after
 * the week (a one-week fill-in once your starter is back).
 */
function planTheWeek({ week, moves = [], adds = [], swaps = [], skippedSwaps = [], noRoom = [], plan, startingNow }) {
  const steps = [];
  for (const m of moves) steps.push({ kind: "start", text: swapText(m) });
  for (const a of adds) {
    const best = a.options[0];
    const drop = a.drop?.none ? "Use your open roster spot" : `Drop ${a.drop.name} (${posName(a.drop.position)})`;
    const why = a.missing
      ? a.replace
        ? `${a.replace.name} ${a.replace.noGame ? "is on bye" : `is ${a.replace.injury}`}`
        : `nobody to start at ${posName(a.position)}`
      : `+${best.gain} for this game`;
    steps.push({ kind: "add", week: a.week ?? null, add: best.name, drop: a.drop?.none ? null : a.drop.name, text: `${a.week && a.week !== week ? `Week ${a.week}: ` : ""}${drop}, pick up ${best.name} (${posName(a.position)}): ${why}.` });
  }
  for (const sw of swaps) {
    steps.push({ kind: "swap", add: sw.add.name, drop: sw.drop.name, text: `Optional: drop ${sw.drop.name}, pick up ${sw.add.name} (${posName(sw.add.position)}), about +${sw.gain} a game.` });
  }
  if (!steps.length && !noRoom.length) return null;
  const notes = [];
  // One-week fill-ins who start this week: keep them for now, drop them first once they're not needed.
  for (const x of [...(plan.groups?.bench || []), ...(plan.groups?.starters || [])]) {
    if (x.stance === "stream" && startingNow.has(x.playerId)) notes.push(`Keep ${x.name} this week: he starts for you. After the week he's the first to drop.`);
  }
  for (const a of adds) {
    if (a.missing && a.replace?.noGame) notes.push(`${a.replace.name} is back after his bye, so ${a.options[0].name} can go then.`);
  }
  for (const sw of skippedSwaps) notes.push(`Skip ${sw.drop.name} for ${sw.add.name} this week: you need ${sw.drop.name}'s roster spot for ${sw.because}.`);
  notes.push(...noRoom);
  const roster = plan.openSpots ? `You have ${plan.openSpots} open roster spot${plan.openSpots === 1 ? "" : "s"}.` : "Your roster is full, so every pickup comes with its own drop.";
  return {
    kind: "plan",
    position: "",
    week,
    steps,
    notes,
    text: `Your moves${week ? ` for week ${week}` : ""}: ${steps.map((x, i) => `${i + 1}) ${x.text}`).join(" ")}${notes.length ? ` ${notes.join(" ")}` : ""} ${roster}`.trim(),
    options: [],
  };
}

/**
 * Where to improve, written out. For this game: the lineup swaps, then free
 * agents who beat a starter this week. For the rest of the season: your
 * positions in the league's bottom half by per-game value (byes don't
 * count against you here), each with free agents and trade targets who'd
 * start for you.
 */
function improvements({ me, lineups, freeAgents, adds, moves, phase, deadlinePassed, deadline, edges = [], oppName = "them", leagueSettings = {}, benchNow = [], startersNow = [], multi = false, weekPoints = null, week = null }) {
  // This game: where you're ahead of them slot by slot. Leave these alone.
  const gameStrong = edges
    .filter((e) => e.edge === "mine" && e.mine)
    .sort((a, b) => b.diff - a.diff)
    .slice(0, 4)
    .map((e) => ({
      position: e.slot,
      text: `${posName(e.slot)}: ${e.mine.name} (${e.mine.points ?? 0}) vs ${e.theirs ? `${e.theirs.name} (${e.theirs.points ?? 0}${e.theirs.noGame ? ", bye" : e.theirs.injury ? `, ${e.theirs.injury}` : ""})` : "nobody"}, +${e.diff}.`,
    }));
  // The rest of the season: each team's best lineup by per-game value.
  const season = lineups.filter((l) => l.players.length).map((l) => ({ ...l, lineup: bestLineup(l.players.map((p) => ({ ...p, proj: { ...p.proj, points: p.perGame, out: p.perGame === 0 && p.proj?.out } })), l.lineupSlots) }));
  const ranks = leagueRanks(season);
  const mine = season.find((l) => l.teamId === me.teamId);
  const plan = mine ? rosterPlan({ mine, season, freeAgents, league: leagueSettings, phase, deadlinePassed, ranks: ranks.get(me.teamId) }) : { keep: [], chips: [], swaps: [], dropOrder: [], openSpots: 0 };

  const game = [];
  for (const m of moves.moves) game.push({ kind: "lineup", position: m.start.position, text: swapText(m), options: [] });
  // The week's roster moves are planned together, so each drop is used once and nobody who starts
  // this week is dropped (a one-week kicker filling in plays first). Pickups that fill a hole
  // (bye, out, empty slot) come first, then upgrades.
  const startingNow = new Set(startersNow);
  const taken = new Set();
  let openLeft = plan.openSpots || 0;
  const isMissing = (a) => !a.replace || a.replace.noGame || a.replace.injury === "Out" || a.replace.injury === "IR";
  const ordered = [...adds].sort((x, y) => Number(isMissing(y)) - Number(isMissing(x)) || (x.week || 0) - (y.week || 0));
  // Season upgrades (a better free agent for one of yours) also need their drop: hold those players for
  // them, unless a hole this week has nobody else to drop.
  const swapHolds = new Map((plan.swaps || []).map((sw) => [sw.drop.playerId, sw]));
  const skippedSwaps = [];
  const noRoom = [];
  // A pickup is worth it when it fills a bye, an injury or an empty slot, or gains real points, and there's
  // someone worth less to drop. A one-week gain over a better player (an Aubrey) isn't worth a roster move.
  const worth = [];
  for (const a of ordered) {
    const missing = isMissing(a);
    // A K or D/ST is only worth a pickup to cover a bye or an injury; otherwise it's a bench spot wasted.
    if (["K", "DST"].includes(a.position) && !missing) continue;
    const options = a.options.filter((o) => missing || o.gain >= 2 || (o.gain >= 1 && (o.perGame || 0) >= (a.replace?.perGame || 0)));
    const best = options[0];
    if (!best) continue;
    // This week's starters can't go, except the one this pickup replaces at the same spot.
    const exclude = new Set([...taken, ...[...startingNow].filter((id) => id !== a.replace?.playerId || !["K", "DST"].includes(a.position)), ...swapHolds.keys()]);
    let drop = dropFor(plan, best, a.replace, { need: missing, bench: benchNow, exclude, openSpots: openLeft });
    if (!drop && missing && swapHolds.size) {
      // Nobody else to drop for a hole: give up the smallest season upgrade and use its drop.
      const give = [...swapHolds.values()].sort((x, y) => x.gain - y.gain)[0];
      swapHolds.delete(give.drop.playerId);
      skippedSwaps.push({ ...give, because: best.name });
      drop = dropFor(plan, best, a.replace, { need: missing, bench: benchNow, exclude: new Set([...exclude].filter((id) => id !== give.drop.playerId)), openSpots: openLeft });
    }
    if (!drop) {
      // A hole with nobody to spare: say so, and who the cheapest keeper not starting this week is.
      if (missing) {
        const cheapest = (plan.groups?.bench || [])
          .filter((x) => !startingNow.has(x.playerId) && !taken.has(x.playerId) && x.playerId !== a.replace?.playerId)
          .sort((x, y) => (x.perGame || 0) - (y.perGame || 0))[0];
        noRoom.push(
          `No roster spot left for ${best.name} (${posName(a.position)}): everyone else starts this week or is worth keeping.${cheapest ? ` If this week matters more, ${cheapest.name} (${cheapest.perGame} a game) is the least valuable player you could let go.` : ""}`,
        );
      }
      continue;
    }
    if (drop.none) openLeft -= 1;
    else taken.add(drop.playerId);
    const keepNote = a.replace && !missing && (a.replace.perGame || 0) > (best.perGame || 0) ? ` Keep ${a.replace.name} on your bench: he's worth more over the season.` : "";
    // Covering a bye or a short absence: a one-week pickup; your starter comes back.
    const backNote = a.replace && missing && a.replace.noGame && !["Out", "IR"].includes(a.replace.injury) ? ` ${a.replace.name} is back after his bye, so ${best.name} can go then.` : "";
    // Or trade for one: another team's bench player at that position (when trades are open).
    const trades = missing && weekPoints && !deadlinePassed ? holeTrades({ myId: me.teamId, lineups, position: a.position, floor: a.replace?.points || 0, week: a.week, weekPoints }) : [];
    const tradeNote = trades.length
      ? ` Or reach out to ${trades.map((t) => `${t.team}${t.note ? ` (${t.note})` : ""} for ${t.player.name} (${t.player.points})`).join(", or ")}.`
      : "";
    const when = multi && a.week ? `Week ${a.week}, ` : "";
    const what = !a.replace
      ? `${when}${posName(a.position)}: nobody to start. Pick up ${best.name} (${best.points}) from waivers or free agents.`
      : missing
        ? `${when}${posName(a.position)}: ${a.replace.name} ${a.replace.noGame ? "is on bye" : `is ${a.replace.injury}`}${multi && a.week ? "" : " this week"}, so you have nobody good to start. Pick up ${best.name} (${best.points}) from waivers or free agents.`
        : `${when}${posName(a.position)}: ${a.replace.name} is projected ${a.replace.points ?? 0}. ${best.name} (${best.points}) could be about +${best.gain} for this game.`;
    worth.push({ ...a, options, drop, trades });
    game.push({
      kind: "add",
      position: a.position,
      week: a.week ?? null,
      text: `${what} ${drop.text}${keepNote}${backNote}${tradeNote}`,
      options,
      drop,
      trades,
      missing,
      replace: a.replace ? { ...brief(a.replace), noGame: Boolean(a.replace.noGame), injury: a.replace.injury || null } : null,
    });
  }
  // The week in one list: who to start, and each drop and pickup, using every roster spot once.
  const weekPlan = planTheWeek({
    week,
    moves: moves.moves,
    adds: game.filter((g) => g.kind === "add"),
    // A season upgrade still fits if its drop isn't used for a pickup, and he isn't starting this week
    // (unless the newcomer takes his spot: same position).
    swaps: [...swapHolds.values()].filter((sw) => !taken.has(sw.drop.playerId) && (!startingNow.has(sw.drop.playerId) || sw.add.position === sw.drop.position)),
    skippedSwaps,
    noRoom,
    plan,
    startingNow,
  });

  const myRanks = ranks.get(me.teamId) || {};
  const league = [];
  // Your strong positions for the season: top half and above the league average. Don't touch them.
  const strong = [];
  if (mine) {
    for (const pos of POSITIONS) {
      const r = myRanks[pos];
      if (!r || r.rank > Math.floor(r.of / 2) || r.points <= r.avg) continue;
      const names = mine.lineup.starters.filter((s) => s.player?.position === pos).map((s) => s.player.name);
      // A bench player here who'd start for someone else is a trade chip, if you need one.
      const chip = mine.lineup.bench.filter((p) => p.position === pos && (p.perGame || 0) > 0).sort((a, b) => (b.perGame || 0) - (a.perGame || 0))[0];
      strong.push({
        position: pos,
        rank: r.rank,
        of: r.of,
        points: r.points,
        avg: r.avg,
        lead: round(r.points - r.avg),
        starters: names,
        chip: chip ? { ...brief(chip), perGame: chip.perGame } : null,
        text: `${posName(pos)} is ${ordinal(r.rank)} of ${r.of} in the league: your starters project ${r.points} a game, ${round(r.points - r.avg)} above the league average${names.length ? ` (${names.join(", ")})` : ""}. Probably best left alone.${chip && !deadlinePassed && phase === "regular" ? ` If you need a trade chip, ${chip.name} (${chip.perGame} a game) is on your bench.` : ""}`,
      });
    }
    strong.sort((a, b) => a.rank - b.rank);
  }
  if (mine) {
    const weak = POSITIONS.map((pos) => ({ pos, ...myRanks[pos] })).filter((r) => r.rank && r.rank > Math.ceil(r.of / 2) && r.points < r.avg).sort((a, b) => a.points - a.avg - (b.points - b.avg));
    for (const r of weak) {
      const starters = mine.lineup.starters.filter((s) => s.player?.position === r.pos).map((s) => s.player);
      const worst = starters.sort((a, b) => (a.perGame || 0) - (b.perGame || 0))[0] || null;
      const floor = worst?.perGame || 0;
      const fa = freeAgents
        // Worth a roster move: at least a point a game better (a point and a half for K and D/ST, where weekly swings are noise).
        .filter((p) => p.position === r.pos && (p.perGame || 0) >= floor + (["K", "DST"].includes(r.pos) ? 1.5 : 1))
        .sort((a, b) => (b.perGame || 0) - (a.perGame || 0))
        .slice(0, 3)
        .map((p) => ({ ...brief(p), perGame: p.perGame, gain: round((p.perGame || 0) - floor) }));
      // Trade options show even while trades are closed (marked as for when they open). In the playoffs,
      // only while the league still allows trades.
      const trades = phase !== "regular" && deadlinePassed
        ? []
        : season
            .filter((l) => l.teamId !== me.teamId)
            .flatMap((l) => l.lineup.bench.filter((p) => p.position === r.pos && (p.perGame || 0) > floor + 1).map((p) => ({ team: l.name, teamId: l.teamId, eliminated: l.status === "out", status: l.status || null, note: standingNote(l.standing), player: { ...brief(p), perGame: p.perGame }, gain: round((p.perGame || 0) - floor) })))
            // Sellers first: teams out of the race, then the bubble.
            .sort((a, b) => partnerOrder(a.status) - partnerOrder(b.status) || b.gain - a.gain)
            .slice(0, 3);
      const gap = round(r.avg - r.points);
      const how = [];
      const drop = fa.length ? dropFor(plan, fa[0], worst) : null;
      if (fa.length) how.push(`add ${fa.map((p) => `${p.name} (${p.perGame} a game)`).join(" or ")}${drop ? (drop.none ? " (you have an open roster spot)" : `, dropping ${drop.name}`) : ""}`);
      if (trades.length) how.push(`${deadlinePassed ? "when trades open, " : ""}reach out to ${trades.map((t) => `${t.team}${t.note ? ` (${t.note})` : ""} for ${t.player.name} (${t.player.perGame} a game, on their bench)`).join(" or ")}`);
      league.push({
        position: r.pos,
        rank: r.rank,
        of: r.of,
        points: r.points,
        avg: r.avg,
        gap,
        replace: worst ? { ...brief(worst), perGame: worst.perGame } : null,
        text: `${posName(r.pos)} is ${ordinal(r.rank)} of ${r.of} in the league: your starters project ${r.points} a game, ${gap} under the league average.${worst ? ` ${worst.name} (${worst.perGame} a game) looks like the one to upgrade.` : ""} ${how.length ? `Potential fixes: ${how.join(", or ")}.` : "No free agent or bench player on another team is clearly better right now; watch the waiver wire."}`,
        freeAgents: fa,
        drop,
        trades,
      });
    }
  }
  const tradeNote = phase !== "regular" && deadlinePassed ? "Trades are closed (the league's trade deadline has passed), so the fixes are free agents." : deadlinePassed ? "Trades are currently closed, so for now the fixes are free agents. When trades open, the trade options above are worth a look." : deadline ? `Trades close ${deadline.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" })} ET, with a 1-day review.` : "";
  return { gameStrong, game, weekPlan, strong, league, tradeNote, opponent: oppName, plan, adds: worth };
}
const posName = (p) => (p === "DST" ? "D/ST" : p);
const ordinal = (n) => `${n}${n % 10 === 1 && n % 100 !== 11 ? "st" : n % 10 === 2 && n % 100 !== 12 ? "nd" : n % 10 === 3 && n % 100 !== 13 ? "rd" : "th"}`;

/**
 * The whole report for one matchup: both lineups, the head-to-head, league
 * ranks, free agents, lineup changes and trade ideas.
 * league: the saved league; pool: ESPN players; week: the NFL week; mineId / oppId: team ids.
 */
function analyzeMatchup({ league, pool, week, mineId, oppId, now = new Date(), schedules = null }) {
  const byes = schedules?.length ? byeIndex(schedules) : null;
  const { weeks, label, phase } = matchupWeeks(league, week);
  // Standings as you last saved them: who's in, on the bubble, or out (sellers first in trades).
  const tableRows = standings(league, { playoffs: phase !== "regular" });
  const table = new Map(tableRows.map((r) => [r.teamId, r]));
  const hasWeekBy = new Map(weeks.map((w) => [w, poolHasWeek(pool, w)]));
  const byId = new Map(pool.map((p) => [Number(p.id), p]));
  const rostered = new Set();
  const teamPlayers = (team) =>
    (team.players || []).map((tp) => {
      const p = byId.get(Number(tp.playerId));
      rostered.add(Number(tp.playerId));
      return {
        playerId: Number(tp.playerId),
        name: p?.name || tp.name || `Player ${tp.playerId}`,
        position: p?.position || tp.position || "",
        team: p?.team?.abbreviation || tp.proTeam || "",
        slot: tp.slot || "BE",
        ownershipPct: p?.ownershipPct ?? null,
        proj: p ? matchupProjection(p, weeks, hasWeekBy, byes) : { points: 0, source: "none", weeks: [] },
        perGame: p ? perGame(p, week) : 0,
      };
    });
  const lineups = (league.teams || []).map((t) => {
    const players = teamPlayers(t);
    const row = table.get(String(t._id)) || null;
    return { teamId: String(t._id), name: t.name, mine: Boolean(t.mine), status: row?.status || null, eliminated: row?.status === "out", standing: row, players, lineupSlots: league.slots, lineup: bestLineup(players, league.slots) };
  });
  const me = lineups.find((l) => l.teamId === String(mineId));
  const them = lineups.find((l) => l.teamId === String(oppId));
  if (!me || !them) return null;
  // A two-week playoff round is two lineups, set week by week, and the score is both weeks added up.
  // So each week gets its own best lineup (a player on bye in one week doesn't start that week), and
  // the matchup total is the sum of the two. The lineup shown is the week you're in.
  const multi = weeks.length > 1;
  const cur = weeks.includes(week) ? week : weeks[0];
  const weekView = (players, w) =>
    players.map((pl) => {
      const raw = byId.get(Number(pl.playerId));
      return { ...pl, proj: raw ? matchupProjection(raw, [w], hasWeekBy, byes) : { points: 0, source: "none", weeks: [] } };
    });
  const byWeekOf = (l) => weeks.map((w) => {
    const players = weekView(l.players, w);
    return { week: w, players, lineup: bestLineup(players, league.slots) };
  });
  const meWeeks = multi ? byWeekOf(me) : null;
  const themWeeks = multi ? byWeekOf(them) : null;
  // A week of the round that's over and has its final score saved counts as that score, not a projection.
  const finals = new Map(
    multi
      ? (league.schedule || [])
          .filter((s) => weeks.includes(s.week) && String(s.teamId) === String(oppId) && num(s.myScore) !== null && num(s.theirScore) !== null)
          .map((s) => [s.week, { mine: num(s.myScore), theirs: num(s.theirScore) }])
      : [],
  );
  const weekTotal = (x, side) => (finals.has(x.week) ? finals.get(x.week)[side] : x.lineup.total);
  const sum = (ws, side) => round(ws.reduce((a, x) => a + weekTotal(x, side), 0));
  const meNow = multi ? meWeeks.find((x) => x.week === cur) : { players: me.players, lineup: me.lineup };
  const themNow = multi ? themWeeks.find((x) => x.week === cur) : { players: them.players, lineup: them.lineup };
  const meTotal = multi ? sum(meWeeks, "mine") : me.lineup.total;
  const themTotal = multi ? sum(themWeeks, "theirs") : them.lineup.total;
  // The chance over the round: only the weeks still to play add to the spread (a final score is settled).
  const roundLineup = (ws, total) => ({ starters: ws.filter((x) => !finals.has(x.week)).flatMap((x) => x.lineup.starters), total });
  const ranks = leagueRanks(lineups.filter((l) => l.players.length));
  const freeAgents = pool
    .filter((p) => !rostered.has(Number(p.id)) && POSITIONS.includes(p.position))
    .map((p) => ({ playerId: Number(p.id), name: p.name, position: p.position, team: p.team?.abbreviation || "", ownershipPct: p.ownershipPct ?? null, proj: matchupProjection(p, weeks, hasWeekBy, byes), perGame: perGame(p, week) }));
  const deadline = league.tradeDeadline ? new Date(league.tradeDeadline) : null;
  const deadlinePassed = Boolean(deadline && now > deadline);
  const edges = slotEdges(meNow.lineup, themNow.lineup);
  const moves = lineupMoves(meNow.players, league.slots);
  // Pickups week by week: a starter on bye (or out) leaves a hole that week, so free agents are judged on
  // that week's projection against that week's lineup. In a two-week round, this week and the next.
  const faRaw = pool.filter((p) => !rostered.has(Number(p.id)) && POSITIONS.includes(p.position));
  const weekPoints = (pl, w) => {
    const raw = byId.get(Number(pl.playerId));
    return raw ? matchupProjection(raw, [w], hasWeekBy, byes).points : 0;
  };
  const faWeek = (w) => freeAgents.map((f, i) => ({ ...f, proj: matchupProjection(faRaw[i], [w], hasWeekBy, byes) }));
  const ahead = multi ? weeks.filter((w) => w >= cur) : [cur];
  const adds = ahead.flatMap((w) => {
    const lineup = multi ? meWeeks.find((x) => x.week === w).lineup : me.lineup;
    return pickups(lineup, multi ? faWeek(w) : freeAgents).map((a) => ({ ...a, week: w }));
  });
  // Trades: whenever the league still allows them (the playoffs too, until the deadline).
  const trades = !deadlinePassed ? tradeIdeas(me.teamId, lineups.filter((l) => l.players.length), ranks) : [];
  const settled = multi && weeks.every((w) => finals.has(w));
  const chance = settled
    ? meTotal > themTotal ? 100 : meTotal < themTotal ? 0 : 50
    : multi ? winChance(roundLineup(meWeeks, meTotal), roundLineup(themWeeks, themTotal)) : winChance(me.lineup, them.lineup);
  // Where the round stands: final scores so far, the lead they make, and weeks that are over without one.
  const roundState = multi
    ? (() => {
        const done = weeks.filter((w) => finals.has(w)).map((w) => ({ week: w, ...finals.get(w) }));
        const lead = round(done.reduce((a, x) => a + x.mine - x.theirs, 0));
        const toPlay = weeks.filter((w) => !finals.has(w));
        const projDiff = round(toPlay.reduce((a, w) => a + meWeeks.find((x) => x.week === w).lineup.total - themWeeks.find((x) => x.week === w).lineup.total, 0));
        return { finals: done, lead, toPlay, projDiff, missing: weeks.filter((w) => w < cur && !finals.has(w)) };
      })()
    : null;
  const side = (l, now, total) => ({
    teamId: l.teamId,
    name: l.name,
    total,
    starters: now.lineup.starters.map((s) => ({ slot: s.slot, player: brief(s.player) })),
    bench: now.lineup.bench.map(brief),
    ir: now.lineup.ir.map(brief),
    ranks: ranks.get(l.teamId) || {},
    ...strengths(ranks.get(l.teamId) || {}),
    flags: flags(now.lineup),
  });
  const mine = side(me, meNow, meTotal);
  const theirs = side(them, themNow, themTotal);
  // Each week of a two-week round: its own best lineup, the lineup changes for it, and both totals.
  const byWeek = multi
    ? weeks.map((w, i) => {
        const a = meWeeks[i];
        const b = themWeeks[i];
        return {
          week: w,
          current: w === cur,
          played: w < cur || finals.has(w),
          final: finals.get(w) || null,
          needsScore: w < cur && !finals.has(w),
          mine: { total: a.lineup.total, starters: a.lineup.starters.map((s) => ({ slot: s.slot, player: brief(s.player) })), flags: flags(a.lineup) },
          theirs: { total: b.lineup.total, starters: b.lineup.starters.map((s) => ({ slot: s.slot, player: brief(s.player) })) },
          moves: lineupMoves(a.players, league.slots),
        };
      })
    : null;
  const improve = improvements({
    me,
    lineups,
    freeAgents,
    adds,
    moves,
    phase,
    deadlinePassed,
    deadline,
    edges,
    oppName: them.name,
    leagueSettings: league,
    benchNow: meNow.lineup.bench,
    startersNow: meNow.lineup.starters.filter((x) => x.player).map((x) => x.player.playerId),
    multi,
    weekPoints,
    week: cur,
  });
  // Waiver claims for this week: your place in line (inverse standings), who ahead of you needs the same
  // players, the order to put claims in, and a backup for each.
  const nowLineups = Object.fromEntries(
    lineups.map((l) => [l.teamId, multi ? bestLineup(weekView(l.players, cur), league.slots) : l.lineup]),
  );
  const needs = [
    ...improve.game.filter((g) => g.kind === "add" && (!g.week || g.week === cur)).map((g) => ({ position: g.position, missing: g.missing, options: g.options, drop: g.drop })),
    ...(improve.weekPlan?.steps || [])
      .filter((st) => st.kind === "swap")
      .map((st) => {
        const sw = (improve.plan.swaps || []).find((x) => x.add.name === st.add);
        return sw ? { position: sw.add.position, missing: false, options: [{ ...sw.add, points: weekPoints(sw.add, cur) }], drop: sw.drop } : null;
      })
      .filter(Boolean),
  ];
  const waivers = claimPlan({ needs, order: waiverOrder(tableRows), myId: me.teamId, lineupsNow: nowLineups });
  return {
    week,
    weeks,
    label,
    phase,
    projectionsFrom: weeks.every((w) => hasWeekBy.get(w)) ? "ESPN weekly projections" : "ESPN weekly projections where available, otherwise recent form or the season average",
    mine,
    theirs,
    chance,
    margin: round(mine.total - theirs.total),
    byWeek,
    edges,
    moves,
    adds: improve.adds,
    trades,
    tradeDeadline: deadline ? deadline.toISOString() : null,
    deadlinePassed,
    round: roundState,
    ideas: [...roundIdeas(roundState, them.name), ...ideas({ me: mine, them: theirs, edges, moves, adds: improve.adds, trades, deadlinePassed, chance })],
    improve,
    league: lineups.map((l) => ({ teamId: l.teamId, name: l.name, mine: l.mine, total: l.lineup.total, players: l.players.length })).sort((a, b) => b.total - a.total),
    waivers,
    // Standings as last saved; stale when they're from before last week's games.
    standings: {
      week: league.standingsWeek ?? null,
      stale: league.standingsWeek === null || league.standingsWeek === undefined || league.standingsWeek < week - 1,
      rows: tableRows,
      them: table.get(String(oppId)) || null,
    },
  };
}

/** A roster's problems against the league's rules: too many at a position, too many players, slots overfilled. */
function rosterProblems(players, league) {
  const out = [];
  const size = Object.entries(league.slots || {}).reduce((a, [, n]) => a + (num(n) || 0), 0);
  const active = players.filter((p) => p.slot !== "IR").length;
  const activeMax = size - (num(league.slots?.IR) || 0);
  if (active > activeMax) out.push(`${active} players on the active roster; the league allows ${activeMax} plus IR.`);
  for (const [pos, max] of Object.entries(league.maxes || {})) {
    const n = players.filter((p) => p.position === pos).length;
    if (max && n > max) out.push(`${n} ${pos}s; the league allows ${max}.`);
  }
  for (const slot of [...STARTING, "IR"]) {
    const n = players.filter((p) => p.slot === slot).length;
    const allowed = num(league.slots?.[slot]) || 0;
    if (n > allowed) out.push(`${n} players in ${slot}; the lineup has ${allowed}.`);
    if (slot !== "IR") for (const p of players.filter((x) => x.slot === slot)) if (!eligible(slot).includes(p.position)) out.push(`${p.name} (${p.position}) can't play ${slot}.`);
  }
  return out;
}

/** A new league from your settings, with its teams (the first is yours until you say otherwise). */
function fromPreset(preset = PRESET) {
  return {
    name: preset.name,
    platform: preset.platform,
    teamCount: preset.teamCount,
    scoringId: preset.scoringId,
    scoringType: preset.scoringType,
    slots: { ...preset.slots },
    maxes: { ...preset.maxes },
    regularSeasonWeeks: preset.regularSeasonWeeks,
    playoffTeams: preset.playoffTeams,
    playoffRounds: [...preset.playoffRounds],
    tradeDeadline: preset.tradeDeadline,
    rules: [...preset.rules],
    teams: preset.teams.map((name) => ({ name, mine: false, players: [] })),
  };
}

module.exports = { rosterPlan, dropFor, holeTrades, planTheWeek, byeIndex, isBye, matchupWeeks, weekProjection, matchupProjection, poolHasWeek, bestLineup, lineupMoves, leagueRanks, strengths, pickups, tradeIdeas, winChance, slotEdges, analyzeMatchup, rosterProblems, fromPreset };
