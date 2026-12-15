const test = require("node:test");
const assert = require("node:assert/strict");
const L = require("../utils/os/fantasyLeague");
const { PRESET } = require("../config/os/fantasyLeague");

// A made-up pool: weekly projections for week 13 (and 14/15 for the playoffs).
let nextId = 1;
const P = (name, position, pts, extra = {}) => ({
  id: nextId++,
  name,
  position,
  team: { abbreviation: "NFL" },
  ownershipPct: 50,
  weeklySplits: [
    { scoringPeriodId: 11, isProjection: false, appliedTotal: pts },
    { scoringPeriodId: 12, isProjection: false, appliedTotal: pts },
    ...[13, 14, 15].map((w) => ({ scoringPeriodId: w, isProjection: true, appliedTotal: pts })),
  ],
  ...extra,
});

function league() {
  nextId = 1;
  const filler = Array.from({ length: 60 }, (_, i) => P(`Filler ${i}`, ["QB", "RB", "WR", "TE", "K", "DST"][i % 6], 1));
  const me = [P("My QB", "QB", 20), P("My RB1", "RB", 15), P("My RB2", "RB", 8), P("My WR1", "WR", 16), P("My WR2", "WR", 11), P("My TE", "TE", 6), P("Bench WR", "WR", 13), P("My K", "K", 8), P("My DST", "DST", 7), P("Hurt RB", "RB", 18, { injuryStatus: "OUT" })];
  const them = [P("Their QB", "QB", 18), P("Their RB1", "RB", 17), P("Their RB2", "RB", 14), P("Their WR1", "WR", 12), P("Their WR2", "WR", 10), P("Their TE", "TE", 12), P("Their bench TE", "TE", 9), P("Their K", "K", 7), P("Their DST", "DST", 6), P("Their WR3", "WR", 9.5)];
  // A bye: projected for other weeks, not week 13.
  const bye = P("Bye WR", "WR", 14);
  bye.weeklySplits = bye.weeklySplits.filter((s) => s.scoringPeriodId !== 13);
  const freeAgents = [P("Free TE", "TE", 10), P("Free K", "K", 9.5)];
  const pool = [...me, ...them, bye, ...freeAgents, ...filler];
  const slot = (p, s) => ({ playerId: p.id, name: p.name, position: p.position, slot: s });
  const lg = {
    ...L.fromPreset(),
    teams: [
      { _id: "a", name: "Mine", mine: true, players: [slot(me[0], "QB"), slot(me[1], "RB"), slot(me[9], "RB"), slot(me[3], "WR"), slot(me[4], "WR"), slot(me[5], "TE"), slot(me[2], "FLEX"), slot(me[6], "BE"), slot(me[7], "K"), slot(me[8], "DST"), slot(bye, "BE")] },
      { _id: "b", name: "Them", players: them.map((p, i) => slot(p, ["QB", "RB", "RB", "WR", "WR", "TE", "BE", "K", "DST", "FLEX"][i])) },
    ],
  };
  return { lg, pool, me, them, bye };
}

test("preset: your league's slots, size, playoffs and deadline", () => {
  const lg = L.fromPreset();
  assert.equal(lg.teamCount, 8);
  assert.equal(lg.scoringId, 3);
  assert.deepEqual(lg.slots, { QB: 1, RB: 2, WR: 2, TE: 1, FLEX: 1, DST: 1, K: 1, BE: 7, IR: 1 });
  assert.equal(Object.values(lg.slots).reduce((a, b) => a + b, 0), 17, "16 on the roster plus 1 IR");
  assert.equal(lg.teams.length, 8);
  assert.equal(lg.tradeDeadline, PRESET.tradeDeadline);
});

test("matchup weeks: regular season is one week; each playoff round is two", () => {
  const lg = L.fromPreset();
  assert.deepEqual(L.matchupWeeks(lg, 13).weeks, [13]);
  assert.match(L.matchupWeeks(lg, 13).label, /last week of the regular season/);
  assert.deepEqual(L.matchupWeeks(lg, 14).weeks, [14, 15]);
  assert.deepEqual(L.matchupWeeks(lg, 15).weeks, [14, 15]);
  assert.deepEqual(L.matchupWeeks(lg, 16).weeks, [16, 17]);
  assert.match(L.matchupWeeks(lg, 17).label, /^Championship/);
});

test("projections: weekly when ESPN has it, a bye is 0, out is 0, otherwise recent form", () => {
  const { pool, me, bye } = league();
  assert.equal(L.weekProjection(me[0], 13, { hasWeek: true }).points, 20);
  assert.equal(L.weekProjection(bye, 13, { hasWeek: true }).source, "bye", "no projection in a projected week, and no schedule: a bye");
  assert.equal(L.weekProjection(me[9], 13, { hasWeek: true }).source, "out");
  assert.equal(L.weekProjection(me[0], 16, { hasWeek: false }).source, "recent");
  assert.equal(L.poolHasWeek(pool, 13), true);
});

test("best lineup fills your slots, FLEX last, and never starts the hurt or bye player", () => {
  const { lg, pool } = league();
  const r = L.analyzeMatchup({ league: lg, pool, week: 13, mineId: "a", oppId: "b", now: new Date("2026-12-01T12:00:00Z") });
  const names = r.mine.starters.map((s) => `${s.slot}:${s.player?.name}`);
  assert.deepEqual(names, ["QB:My QB", "RB:My RB1", "RB:My RB2", "WR:My WR1", "WR:Bench WR", "TE:My TE", "FLEX:My WR2", "DST:My DST", "K:My K"]);
  assert.equal(r.mine.total, 20 + 15 + 8 + 16 + 13 + 6 + 11 + 7 + 8);
  // You started the hurt RB: the fix is to start the bench WR instead.
  assert.equal(r.moves.moves.length, 1);
  assert.equal(r.moves.moves[0].start.name, "Bench WR");
  assert.equal(r.moves.moves[0].sit.name, "Hurt RB");
  assert.match(r.moves.moves[0].why, /Out/);
  assert.ok(r.ideas[0].startsWith("Lineup changes to consider"));
});

test("head-to-head, league ranks, free agents, trade ideas", () => {
  const { lg, pool } = league();
  const r = L.analyzeMatchup({ league: lg, pool, week: 13, mineId: "a", oppId: "b", now: new Date("2026-12-01T12:00:00Z") });
  const te = r.edges.find((e) => e.slot === "TE");
  assert.equal(te.edge, "theirs");
  assert.equal(te.diff, -6);
  assert.ok(r.chance > 0 && r.chance < 100);
  assert.equal(r.margin, Math.round((r.mine.total - r.theirs.total) * 10) / 10);
  assert.ok(r.mine.weak.some((w) => w.position === "TE"), "TE is a weakness in this league");
  const teAdd = r.adds.find((a) => a.position === "TE");
  assert.equal(teAdd.options[0].name, "Free TE", "the free TE beats your starter");
  assert.equal(teAdd.replace.name, "My TE");
  assert.ok(!r.adds.some((a) => a.options.some((o) => /^(My|Their)/.test(o.name))), "rostered players aren't free agents");
  assert.equal(r.trades[0]?.get.name, "Their bench TE", "their bench TE would start for you");
  assert.equal(r.deadlinePassed, false);
  const after = L.analyzeMatchup({ league: lg, pool, week: 13, mineId: "a", oppId: "b", now: new Date("2026-12-03T12:00:00Z") });
  assert.equal(after.deadlinePassed, true);
  assert.ok(!after.ideas.some((i) => i.startsWith("Trade idea")), "no trade ideas after the deadline");
});

test("playoff matchups add up both weeks, each week its own lineup", () => {
  const { lg, pool } = league();
  const r = L.analyzeMatchup({ league: lg, pool, week: 14, mineId: "a", oppId: "b" });
  assert.deepEqual(r.weeks, [14, 15]);
  assert.equal(r.mine.starters[0].player.points, 20, "the lineup shown is this week's");
  assert.equal(r.byWeek.length, 2);
  assert.equal(r.mine.total, Math.round((r.byWeek[0].mine.total + r.byWeek[1].mine.total) * 10) / 10, "the round total is both weeks added up");
  assert.equal(r.byWeek[0].current, true);
  assert.equal(r.trades.length, 0, "no trades once the league's deadline has passed");
});

test("a player off in one week of a playoff round starts only the week he plays", () => {
  const { lg, pool, me } = league();
  // On bye in week 14, big in week 15. Added up (0 + 30) he'd beat My WR2 (11 + 11), but he can't play week 14.
  const late = { id: 999, name: "Late WR", position: "WR", team: { abbreviation: "NFL" }, ownershipPct: 50, weeklySplits: [{ scoringPeriodId: 15, isProjection: true, appliedTotal: 30 }] };
  const mine = lg.teams[0];
  const lg2 = { ...lg, teams: [{ ...mine, players: [...mine.players, { playerId: 999, name: "Late WR", position: "WR", slot: "BE" }] }, lg.teams[1]] };
  const r = L.analyzeMatchup({ league: lg2, pool: [...pool, late], week: 14, mineId: "a", oppId: "b" });
  const startsIn = (w) => r.byWeek.find((x) => x.week === w).mine.starters.some((s) => s.player?.name === "Late WR");
  assert.equal(startsIn(14), false, "sits the week he's off");
  assert.equal(startsIn(15), true, "starts the week he plays");
  assert.ok(!r.moves.moves.some((m) => m.start.name === "Late WR"), "this week's moves don't start him");
  assert.ok(r.byWeek[1].moves.moves.some((m) => m.start.name === "Late WR"), "next week's moves do");
  assert.ok(r.byWeek[0].mine.starters.some((s) => s.player?.name === me[4].name || s.player?.name === "Bench WR"), "week 14 uses who actually plays");

  // On week 2 of the round, that's the lineup shown, and week 1 is marked played.
  const r15 = L.analyzeMatchup({ league: lg2, pool: [...pool, late], week: 15, mineId: "a", oppId: "b" });
  assert.equal(r15.byWeek[0].played, true);
  assert.equal(r15.byWeek[1].current, true);
  assert.ok(r15.mine.starters.some((s) => s.player?.name === "Late WR"));
});

test("roster problems: position maximums, slot counts and who can play where", () => {
  const lg = L.fromPreset();
  const tes = Array.from({ length: 4 }, (_, i) => ({ playerId: i + 1, name: `TE ${i}`, position: "TE", slot: "BE" }));
  assert.ok(L.rosterProblems(tes, lg).some((p) => /4 TEs; the league allows 3/.test(p)));
  assert.ok(L.rosterProblems([{ playerId: 9, name: "A QB", position: "QB", slot: "FLEX" }], lg).some((p) => /can't play FLEX/.test(p)));
  assert.ok(L.rosterProblems([1, 2, 3].map((i) => ({ playerId: i, name: `RB ${i}`, position: "RB", slot: "RB" })), lg).some((p) => /3 players in RB/.test(p)));
  assert.deepEqual(L.rosterProblems([{ playerId: 1, name: "RB", position: "RB", slot: "FLEX" }], lg), []);
});

test("byes come from the NFL schedule, even when ESPN projects 0 for the week", () => {
  const schedules = [
    { proTeamId: 8, abbrev: "DET", byeWeek: 13, weeks: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 15, 16, 17, 18] },
    { proTeamId: 12, abbrev: "KC", byeWeek: 6, weeks: [13, 14, 15] },
  ];
  const byes = L.byeIndex(schedules);
  const split = (w, pts) => ({ scoringPeriodId: w, isProjection: true, appliedTotal: pts });
  const det = { id: 1, name: "Lions WR", position: "WR", team: { proTeamId: 8 }, weeklySplits: [split(13, 0), split(14, 15)] };
  const kc = { id: 2, name: "Chiefs RB", position: "RB", team: { proTeamId: 12 }, injuryStatus: "INJURY_RESERVE", weeklySplits: [split(13, 0)] };
  const p13 = L.weekProjection(det, 13, { hasWeek: true, byes });
  assert.equal(p13.source, "bye");
  assert.equal(p13.byeWeek, 13);
  assert.equal(L.weekProjection(det, 14, { hasWeek: true, byes }).points, 15);
  assert.equal(L.weekProjection(kc, 13, { hasWeek: true, byes }).source, "out", "IR is IR, not a bye");
  // A playoff round where he's off one of the two weeks.
  const lg = L.fromPreset();
  const pr = L.matchupProjection({ ...det, weeklySplits: [split(14, 15)] }, L.matchupWeeks(lg, 14).weeks, new Map([[14, true], [15, true]]), L.byeIndex([{ proTeamId: 8, byeWeek: 15, weeks: [14, 16] }]));
  assert.deepEqual(pr.byeWeeks, [15]);
  assert.equal(pr.noGame, false);
});

test("the lineup fix says why, and where to improve covers this game and the season", () => {
  const { lg, pool } = league();
  const r = L.analyzeMatchup({ league: lg, pool, week: 13, mineId: "a", oppId: "b", now: new Date("2026-12-01T12:00:00Z") });
  assert.match(r.ideas[0], /Hurt RB is Out \(0\): move My WR2 from WR to FLEX and My RB2 from FLEX to RB, and start Bench WR \(13\) at WR\. About \+[\d.]+ to your projected score\./);
  const game = r.improve.game;
  assert.equal(game[0].kind, "lineup");
  const te = game.find((g) => g.kind === "add" && g.position === "TE");
  assert.match(te.text, /^TE: My TE is projected 6\. Free TE \(10\) could be about \+4 for this game\. You have an open roster spot, so no drop needed\./);
  // For the season, TE is your weak spot; the fixes are the free TE and their bench TE.
  const season = r.improve.league.find((x) => x.position === "TE");
  assert.ok(season, "TE is a season-long weakness");
  assert.equal(season.freeAgents[0].name, "Free TE");
  assert.equal(season.trades[0].player.name, "Their bench TE");
  assert.match(season.text, /Potential fixes: add Free TE \(10 a game\) \(you have an open roster spot\), or reach out to Them for Their bench TE \(9 a game, on their bench\)\./);
  assert.match(r.improve.tradeNote, /Trades close Dec 2/);
});

test("strengths: where you beat them this game, and your strong positions for the season", () => {
  const { lg, pool } = league();
  const r = L.analyzeMatchup({ league: lg, pool, week: 13, mineId: "a", oppId: "b", now: new Date("2026-12-01T12:00:00Z") });
  const top = r.improve.gameStrong[0];
  assert.ok(top, "you're ahead somewhere");
  assert.match(top.text, /^\w+: .+ \([\d.]+\) vs .+, \+[\d.]+\.$/);
  assert.ok(r.improve.gameStrong.every((g) => r.edges.some((e) => e.slot === g.position && e.edge === "mine")));
  // QB 20 vs 18 a game: top half and above average.
  const qb = r.improve.strong.find((x) => x.position === "QB");
  assert.ok(qb);
  assert.match(qb.text, /^QB is 1st of 2 in the league: your starters project 20 a game, 1 above the league average \(My QB\)\. Probably best left alone\.$/);
  assert.ok(!r.improve.strong.some((x) => r.improve.league.some((y) => y.position === x.position)), "a position is strong or weak, never both");
});

test("roster plan: swaps use each free agent once, a drop order not a cut list, no extra kicker", () => {
  nextId = 1000;
  const filler = Array.from({ length: 60 }, (_, i) => P(`Filler ${i}`, ["QB", "RB", "WR", "TE", "K", "DST"][i % 6], 1));
  // Your situation: a full bench of decent players, one great WR on waivers.
  const mine = [
    P("QB1", "QB", 20), P("RB1", "RB", 20), P("RB2", "RB", 16), P("WR1", "WR", 17), P("WR2", "WR", 16.6), P("TE1", "TE", 15), P("FLEX RB", "RB", 14.7),
    P("Brandon Aubrey", "K", 10.3), P("Eagles DST", "DST", 6),
    P("Backup QB", "QB", 16), P("WR bench A", "WR", 12.5), P("WR bench B", "WR", 13), P("WR bench C", "WR", 13.9), P("TE bench", "TE", 7.8), P("RB bench", "RB", 12.7),
  ];
  const other = (tag) => [P(`${tag} QB`, "QB", 22), P(`${tag} RB1`, "RB", 18), P(`${tag} RB2`, "RB", 17), P(`${tag} WR1`, "WR", 18), P(`${tag} WR2`, "WR", 17), P(`${tag} TE`, "TE", 12), P(`${tag} FLEX`, "WR", 16), P(`${tag} K`, "K", 9), P(`${tag} DST`, "DST", 7)];
  const b = other("B");
  const c = other("C");
  const fas = [P("Deebo", "WR", 15), P("Stevens K", "K", 10.8), P("Bucs DST", "DST", 8), P("Strange TE", "TE", 9.5)];
  const pool = [...mine, ...b, ...c, ...fas, ...filler];
  const slots = ["QB", "RB", "RB", "WR", "WR", "TE", "FLEX", "K", "DST", "BE", "BE", "BE", "BE", "BE", "BE"];
  const lg = {
    ...L.fromPreset(),
    teams: [
      { _id: "a", name: "Mine", mine: true, players: mine.map((p, i) => ({ playerId: p.id, name: p.name, position: p.position, slot: slots[i] })) },
      { _id: "b", name: "B", players: b.map((p, i) => ({ playerId: p.id, name: p.name, position: p.position, slot: slots[i] })) },
      { _id: "c", name: "C", players: c.map((p, i) => ({ playerId: p.id, name: p.name, position: p.position, slot: slots[i] })) },
    ],
  };
  const r = L.analyzeMatchup({ league: lg, pool, week: 13, mineId: "a", oppId: "b", now: new Date("2026-12-03T12:00:00Z") });
  const plan = r.improve.plan;
  assert.equal(plan.openSpots, 1, "15 of 16");
  // Deebo is better than three of your bench WRs, but he's one player: one swap, for your worst WR.
  const wrSwaps = plan.swaps.filter((x) => x.add.position === "WR");
  assert.equal(wrSwaps.length, 1);
  assert.equal(wrSwaps[0].drop.name, "WR bench A");
  assert.equal(wrSwaps[0].add.name, "Deebo");
  // Not better by enough: no swap. The backup QB isn't touched (no better QB free).
  assert.ok(!plan.swaps.some((x) => x.drop.name === "Backup QB"));
  assert.ok(!plan.swaps.some((x) => x.add.position === "K"), "10.8 vs Aubrey's 10.3: keep Aubrey");
  assert.ok(plan.swaps.some((x) => x.add.name === "Bucs DST" && x.drop.name === "Eagles DST"), "D/ST +2 a game: swap them");
  // The drop order is an order: worst depth first.
  assert.equal(plan.dropOrder[0].name, "Eagles DST", "the one with a clear upgrade waiting goes first");
  assert.ok(plan.swaps.some((x) => x.drop.name === "TE bench" && x.add.name === "Strange TE"), "a better backup TE is on waivers: swap");
  assert.ok(plan.keep.some((k) => k.name === "Brandon Aubrey"));
  // No kicker pickup to the bench this week (Aubrey plays), even with an open spot.
  assert.ok(!r.improve.game.some((g) => g.position === "K"));
  assert.ok(!r.improve.league.some((x) => x.freeAgents.some((f) => f.position === "K")));
});

test("per-game value: this season and recent form, not just ESPN's projection", () => {
  const p = { position: "DST", actualAverage: 7, actualGames: 12, projectedAverage: 1.6, weeklySplits: [9, 10, 11, 12].map((w) => ({ scoringPeriodId: w, isProjection: false, appliedTotal: 8 })) };
  const { lg } = (() => ({ lg: L.fromPreset() }))();
  const players = [{ id: 1, name: "D", ...p, team: {} }];
  const r = L.analyzeMatchup({ league: { ...lg, teams: [{ _id: "a", name: "A", mine: true, players: [{ playerId: 1, position: "DST", slot: "DST" }] }, { _id: "b", name: "B", players: [] }] }, pool: players, week: 13, mineId: "a", oppId: "b" });
  const v = r.improve.plan.keep[0].perGame;
  assert.ok(v > 7 && v < 8, `blended about 7.4, not ESPN's 1.6 (got ${v})`);
});

test("lineup fixes pair players by slot: a kicker only for a kicker", () => {
  const pl = (playerId, name, position, slot, points, extra = {}) => ({ playerId, name, position, slot, proj: { points, ...extra } });
  const players = [
    pl(1, "Allen", "QB", "QB", 20.4),
    pl(2, "Hubbard", "RB", "RB", 19.2),
    pl(3, "Jeanty", "RB", "RB", 0, { noGame: true }),
    pl(4, "Golden", "WR", "WR", 16.7),
    pl(5, "McMillan", "WR", "WR", 13.7),
    pl(6, "McBride", "TE", "TE", 15),
    pl(7, "Warren", "RB", "FLEX", 13.9),
    pl(8, "Eagles", "DST", "DST", 7.5),
    pl(9, "Aubrey", "K", "K", 10),
    pl(10, "Charbonnet", "RB", "BE", 15.8),
    pl(11, "Higgins", "WR", "BE", 13.8),
    pl(12, "Stevens", "K", "BE", 10.6),
  ];
  const m = L.lineupMoves(players, L.fromPreset().slots);
  const pairs = m.moves.map((x) => `${x.start.name}>${x.sit?.name}`).sort();
  assert.deepEqual(pairs, ["Charbonnet>Jeanty", "Higgins>McMillan", "Stevens>Aubrey"]);
  assert.ok(m.moves.every((x) => x.gain > 0), "every swap gains");
  assert.equal(m.moves[0].start.name, "Charbonnet", "biggest first");
});

test("GM tiers: untouchables, core starters, protected depth, trade chips, the cut line", () => {
  const pl = (playerId, name, position, team, slot, perGame, ownershipPct) => ({ playerId, name, position, team, slot, perGame, ownershipPct, proj: { points: perGame } });
  const players = [
    pl(1, "Josh Allen", "QB", "BUF", "BE", 18.1, 99.8),
    pl(2, "Jordan Love", "QB", "GB", "QB", 18.3, 70),
    pl(3, "Hubbard", "RB", "CAR", "RB", 24.6, 98),
    pl(4, "Jeanty", "RB", "LV", "RB", 15.6, 99),
    pl(5, "Henry", "RB", "BAL", "FLEX", 14.7, 97),
    pl(6, "Warren", "RB", "PIT", "BE", 13.1, 80),
    pl(7, "Charbonnet", "RB", "SEA", "BE", 9.5, 45),
    pl(8, "Golden", "WR", "GB", "WR", 16.9, 85),
    pl(9, "Higgins", "WR", "CIN", "WR", 15.6, 96),
    pl(10, "McMillan", "WR", "CAR", "BE", 14.3, 88),
    pl(11, "Williams", "WR", "DET", "BE", 12.7, 60),
    pl(12, "Moore", "WR", "BUF", "BE", 12.5, 75),
    pl(13, "McBride", "TE", "ARI", "TE", 15.5, 99),
    pl(14, "Aubrey", "K", "DAL", "BE", 9.6, 95),
    pl(15, "Stevens", "K", "WSH", "K", 10.3, 8),
    pl(16, "Eagles DST", "DST", "PHI", "DST", 4.8, 60),
  ];
  const lg = L.fromPreset();
  const mine = { teamId: "a", players, lineup: L.bestLineup(players, lg.slots) };
  const other = { teamId: "b", name: "B", players: [], lineup: { starters: [{ slot: "WR", player: { perGame: 12.6 } }, { slot: "FLEX", player: { perGame: 11 } }], bench: [] } };
  const R = (rank, points, avg) => ({ rank, of: 8, points, avg });
  const names = (xs) => xs.map((x) => x.name);
  const fas = [{ playerId: 99, name: "49ers DST", position: "DST", perGame: 9.8 }, { playerId: 98, name: "Deebo", position: "WR", perGame: 15 }, { playerId: 97, name: "Etienne", position: "RB", perGame: 13.4 }];

  // Your league: weak at WR and QB, strong at RB and TE.
  const weakWr = { QB: R(5, 18.3, 19.5), RB: R(3, 54.9, 41.3), WR: R(6, 32.5, 40.6), TE: R(1, 15.5, 11.6), K: R(3, 10, 9), DST: R(8, 4.8, 7.7) };
  const plan = L.rosterPlan({ mine, season: [mine, other], freeAgents: fas, league: lg, phase: "regular", deadlinePassed: true, ranks: weakWr });
  assert.deepEqual(names(plan.untouchable).sort(), ["Golden", "Hubbard", "Josh Allen"], "your three best");
  assert.deepEqual(names(plan.core).sort(), ["Aubrey", "Henry", "Higgins", "Jeanty", "McBride"]);
  assert.deepEqual(names(plan.depth).sort(), ["Jordan Love", "McMillan", "Warren"], "top backup at QB, WR and RB");
  assert.deepEqual(names(plan.chips), ["Williams"], "bench value beyond your cover: tradeable depth");
  // Every player carries a trade stance; with trades closed they say so.
  assert.equal(plan.untouchable[0].trade, "Not a trade asset");
  assert.equal(plan.droppable[0].trade, "Trade asset: drop him if no deal", "the advice stays the same while trades are closed");
  assert.deepEqual(names(plan.droppable), ["Eagles DST", "Charbonnet", "Stevens", "Moore"], "the cut line: upgrades waiting, then the second K");
  // Deebo is spoken for (he's the swap for Moore), so Williams isn't "replaceable by Deebo": with no other WR free, he's cover.
  assert.ok(plan.swaps.some((x) => x.drop.name === "Moore" && x.add.name === "Deebo"));
  assert.match(plan.droppable.find((d) => d.name === "Stevens").why, /A second K: Aubrey looks like your long-term one/);
  const all = [plan.untouchable, plan.core, plan.depth, plan.chips, plan.droppable].flat().map((x) => x.name).sort();
  assert.deepEqual(all, players.map((p) => p.name).sort(), "every player in exactly one tier");

  // Strong at WR, and nothing as good on waivers: the extra WRs are trade chips (surplus to need).
  const strongWr = { ...weakWr, WR: R(2, 44, 36) };
  const open = L.rosterPlan({ mine, season: [mine, other], freeAgents: fas.filter((f) => f.position !== "WR"), league: lg, phase: "regular", deadlinePassed: false, ranks: strongWr });
  assert.deepEqual(names(open.chips).sort(), ["Moore", "Williams"]);
  assert.match(open.chips[0].why, /surplus at WR, where you're 2nd of 8/);
  assert.equal(open.chips[0].trade, "Trade asset");
  assert.equal(open.droppable.find((d) => d.name === "Stevens").trade, "Trade asset: drop him if no deal");
  assert.equal(open.core[0].trade, "Trade only for a clear upgrade");

  // The roster as it lines up: starters in lineup order, the bench most protected first, each with one stance.
  const g = plan.groups;
  assert.deepEqual(g.starters.map((x) => x.lineupSlot), ["QB", "RB", "RB", "WR", "WR", "TE", "FLEX", "DST", "K"]);
  assert.equal(g.starters.find((x) => x.name === "Josh Allen").stanceLabel, "Keep · not a trade asset");
  assert.equal(g.starters.find((x) => x.name === "Eagles DST").stance, "swap");
  assert.equal(g.starters.find((x) => x.name === "Jeanty").stanceLabel, "Keep starting · trade only for a clear upgrade");
  assert.deepEqual(g.bench.map((x) => x.name), ["Jordan Love", "McMillan", "Warren", "Williams", "Moore", "Charbonnet", "Stevens"], "most protected first: cover, open to offers, swaps, streamers");
  // Trades are closed here: same labels, plus a note on the players with trade advice.
  assert.equal(g.bench.find((x) => x.name === "Williams").stanceLabel, "Trade asset · keep as backup if no deal");
  assert.equal(g.bench.find((x) => x.name === "Williams").tradeNote, "Trades are currently closed, so keep him as a backup for now. When they open, use him as a trade asset.");
  assert.equal(g.starters.find((x) => x.name === "Josh Allen").tradeNote, null, "nothing to say about trades for an untouchable");
  assert.equal(open.groups.bench.find((x) => x.name === "Williams").tradeNote, null, "no note while trades are open");
  assert.equal(g.bench.find((x) => x.name === "Stevens").stanceLabel, "One-week pickup · drop after this week");
  assert.match(g.bench.find((x) => x.name === "McMillan").context, /^WR: you're 6th of 8 in the league$/);
  assert.equal(g.starters.length + g.bench.length + g.ir.length, players.length);
  assert.equal(open.groups.bench.find((x) => x.name === "Williams").stanceLabel, "Trade asset · keep as backup if no deal");
  assert.equal(open.groups.starters.find((x) => x.name === "Jeanty").stanceLabel, "Keep starting · trade only for a clear upgrade");

  // Widely rostered bench players aren't "starters": they're cover or tradeable depth, never the cut line.
  const famous = players.map((p) => (["Williams", "Moore"].includes(p.name) ? { ...p, ownershipPct: 94 } : p));
  const fp = L.rosterPlan({ mine: { ...mine, players: famous, lineup: L.bestLineup(famous, lg.slots) }, season: [mine, other], freeAgents: fas, league: lg, phase: "regular", deadlinePassed: true, ranks: weakWr });
  assert.ok(!names(fp.core).includes("Moore") && !names(fp.core).includes("Williams"));
  assert.ok(names(fp.chips).includes("Williams"));
  // A handcuff: a bench RB from your starting RB's NFL team is protected.
  const cuffed = players.map((p) => (p.name === "Charbonnet" ? { ...p, team: "CAR" } : p));
  const withCuff = L.rosterPlan({ mine: { ...mine, players: cuffed, lineup: L.bestLineup(cuffed, lg.slots) }, season: [mine, other], freeAgents: fas, league: lg, phase: "regular", deadlinePassed: true, ranks: weakWr });
  assert.match(withCuff.depth.find((d) => d.name === "Charbonnet").why, /Handcuff to Hubbard/);
});

// Your star TE is on bye in week 14 of a two-week playoff round and the roster is full of bench
// players worth more a game than any free agent TE: it still says who to pick up and who to drop.
function byeHole({ eliminated = false } = {}) {
  let id = 5000;
  const P2 = (name, position, pts, weeks = [11, 12, 13, 14, 15]) => ({ id: id++, name, position, team: { abbreviation: "NFL" }, ownershipPct: 60, weeklySplits: weeks.map((w) => ({ scoringPeriodId: w, isProjection: w >= 13, appliedTotal: pts })) });
  const lg0 = L.fromPreset();
  const size = Object.entries(lg0.slots).reduce((a, [k, n]) => a + (k === "IR" ? 0 : n), 0);
  const star = { ...P2("Star TE", "TE", 14, [11, 12, 13, 15]), team: { abbreviation: "ARI", proTeamId: 22 } };
  const core = [P2("QB1", "QB", 20), P2("RB1", "RB", 15), P2("RB2", "RB", 13), P2("WR1", "WR", 16), P2("WR2", "WR", 14), star, P2("K1", "K", 8), P2("D1", "DST", 7), P2("WR3", "WR", 12)];
  const bench = [];
  while (core.length + bench.length < size) bench.push(P2(`Bench ${bench.length}`, ["RB", "WR", "QB"][bench.length % 3], 11 - bench.length * 0.3));
  const fa = [P2("Waiver TE", "TE", 7), P2("Waiver TE2", "TE", 6)];
  const opp = [P2("O QB", "QB", 18), P2("O RB", "RB", 14), P2("O RB2", "RB", 12), P2("O WR", "WR", 13), P2("O WR2", "WR", 11), P2("O TE", "TE", 10), P2("O TE2", "TE", 8.5), P2("O K", "K", 7), P2("O D", "DST", 6), P2("O FLEX", "WR", 9)];
  const third = [P2("X QB", "QB", 15), P2("X TE", "TE", 12), P2("X WR", "WR", 10), P2("X WR2", "WR", 10), P2("X WR3", "WR", 10), P2("X RB", "RB", 10), P2("X RB2", "RB", 10), P2("X TE2", "TE", 8)];
  const slot = (p) => ({ playerId: p.id, name: p.name, position: p.position, slot: "BE" });
  const league = {
    ...lg0,
    teams: [
      { _id: "a", name: "Mine", mine: true, players: [...core, ...bench].map(slot) },
      { _id: "b", name: "Them", players: opp.map(slot) },
      { _id: "c", name: "Last Place", eliminated, players: third.map(slot) },
    ],
  };
  return { league, pool: [...core, ...bench, ...fa, ...opp, ...third], schedules: [{ proTeamId: 22, abbrev: "ARI", byeWeek: 14, weeks: [11, 12, 13, 15] }] };
}

test("a starter on bye: pick up a free agent for that week, with a drop, even on a full roster", () => {
  const { league, pool, schedules } = byeHole();
  const r = L.analyzeMatchup({ league, pool, week: 14, mineId: "a", oppId: "b", schedules, now: new Date("2026-12-09T12:00:00Z") });
  const add = r.improve.game.find((g) => g.kind === "add" && g.position === "TE");
  assert.ok(add, "suggests a TE");
  assert.equal(add.week, 14);
  assert.equal(add.options[0].name, "Waiver TE");
  assert.match(add.text, /^Week 14, TE: Star TE is on bye, so you have nobody good to start\. Pick up Waiver TE \(7\) from waivers or free agents\. To make room: drop Bench \d+/);
  assert.match(add.text, /Star TE is back after his bye, so Waiver TE can go then\./);
  // Never the star on bye, and never one of your starters or best players: the drop is chosen across
  // positions by value, not TE for TE.
  const keep = new Set([...r.improve.plan.untouchable, ...r.improve.plan.core].map((x) => x.playerId));
  assert.notEqual(add.drop.name, "Star TE");
  assert.ok(!keep.has(add.drop.playerId), "not a starter or one of your best");
  assert.notEqual(add.drop.position, "TE", "here the one to spare is a bench player at another position");
  assert.ok(!r.improve.game.some((g) => g.kind === "add" && g.week === 15 && g.position === "TE"), "nothing needed in week 15: he's back");
  assert.deepEqual(add.trades, [], "the league's trade deadline has passed");
});

test("while trades are open: reach out for another team's bench player, teams out of the playoffs first", () => {
  const { league, pool, schedules } = byeHole({ eliminated: true });
  const open = { ...league, tradeDeadline: "2026-12-20T17:00:00.000Z" };
  const r = L.analyzeMatchup({ league: open, pool, week: 14, mineId: "a", oppId: "b", schedules, now: new Date("2026-12-09T12:00:00Z") });
  const add = r.improve.game.find((g) => g.kind === "add" && g.position === "TE");
  assert.deepEqual(add.trades.map((t) => [t.team, t.player.name, t.eliminated]), [["Last Place", "X TE2", true], ["Them", "O TE2", false]]);
  assert.match(add.text, /Or reach out to Last Place \(out of the playoffs: likely to sell\) for X TE2 \(8\), or Them for O TE2 \(8\.5\)\./);
});

const S = require("../utils/os/fantasyStandings");

test("standings: ranked by record, in / bubble / out from the playoff spots, your marks win", () => {
  const T = (id, name, wins, losses, extra = {}) => ({ _id: id, name, wins, losses, ties: 0, ...extra });
  const lg = {
    playoffTeams: 4,
    teams: [T("a", "Aces", 10, 3), T("b", "Bears", 9, 4), T("c", "Cats", 8, 5), T("d", "Dogs", 7, 6), T("e", "Eels", 7, 6), T("f", "Foxes", 6, 7), T("g", "Gnus", 3, 10), T("h", "Hawks", 2, 11, { status: "in" })],
  };
  const rows = S.standings(lg);
  assert.deepEqual(rows.map((r) => [r.name, r.rank, r.status]), [
    ["Aces", 1, "in"], ["Bears", 2, "in"], ["Cats", 3, "in"],
    ["Dogs", 4, "bubble"], // the first team out is level with them
    ["Eels", 5, "bubble"], ["Foxes", 6, "bubble"], // within a game of the last spot
    ["Gnus", 7, "out"],
    ["Hawks", 8, "in"], // you said so
  ]);
  assert.equal(S.standingNote(rows[6]), "7th, 3-10, out of the playoffs: likely to sell");
  // In the playoffs: outside the bracket is out.
  const p = S.standings(lg, { playoffs: true });
  assert.equal(p.find((r) => r.name === "Eels").status, "out");
  // No records yet: nothing worked out, only what you set.
  assert.equal(S.standings({ playoffTeams: 4, teams: [T("x", "X", 0, 0)] })[0].status, null);
});

test("standings: read from a paste of ESPN's standings, either layout", () => {
  const teams = [{ _id: "a", name: "Aces" }, { _id: "b", name: "Big Bears" }, { _id: "c", name: "Bears" }, { _id: "d", name: "Dogs" }];
  // ESPN's standings table: rank, team (and owner), W, L, T, PCT, GB.
  const table = "RK\tTEAM\tW\tL\tT\tPCT\tGB\n1\tAces (Sam Lee)\t10\t3\t0\t.769\t--\n2\tBig Bears (Ana P)\t9\t4\t0\t.692\t1\n3\tBears\t8\t4\t1\t.654\t1.5\n";
  const a = S.parseStandings(table, teams);
  assert.deepEqual(a.rows.map((r) => [r.name, r.wins, r.losses, r.ties]), [["Aces", 10, 3, 0], ["Big Bears", 9, 4, 0], ["Bears", 8, 4, 1]]);
  assert.deepEqual(a.missing, ["Dogs"]);
  // ESPN's league page: "Team (10-3-0)".
  const b = S.parseStandings("Aces 10-3-0  Bears 8-4-1  Big Bears 9-4-0  Dogs 2-11-0", teams);
  assert.deepEqual(b.rows.map((r) => [r.name, r.wins, r.losses]), [["Aces", 10, 3], ["Bears", 8, 4], ["Big Bears", 9, 4], ["Dogs", 2, 11]]);
});

test("trade partners: sellers first, with where they stand", () => {
  const { league, pool, schedules } = byeHole();
  const open = {
    ...league,
    playoffTeams: 2,
    standingsWeek: 13,
    tradeDeadline: "2026-12-20T17:00:00.000Z",
    teams: league.teams.map((t) => ({ ...t, ...({ a: { wins: 10, losses: 3 }, b: { wins: 9, losses: 4 }, c: { wins: 2, losses: 11 } })[t._id] })),
  };
  const r = L.analyzeMatchup({ league: open, pool, week: 14, mineId: "a", oppId: "b", schedules, now: new Date("2026-12-09T12:00:00Z") });
  const add = r.improve.game.find((g) => g.kind === "add" && g.position === "TE");
  assert.equal(add.trades[0].team, "Last Place");
  assert.match(add.text, /reach out to Last Place \(3rd, 2-11, out of the playoffs: likely to sell\) for X TE2/);
  assert.equal(r.standings.week, 13);
  assert.equal(r.standings.stale, false);
  assert.equal(r.standings.them.rank, 2);
  assert.equal(L.analyzeMatchup({ league: { ...open, standingsWeek: 11 }, pool, week: 14, mineId: "a", oppId: "b", schedules }).standings.stale, true);
});

// Week 14 of a two-week round: McBride (TE) and Aubrey (K) on bye, Drew Stevens (a one-week kicker) on the
// bench, Eagles D/ST starting with Bears D/ST a clear upgrade on waivers, and a full roster.
function crowdedWeek() {
  let id = 7000;
  const P2 = (name, position, pts, { weeks = [10, 11, 12, 13, 14, 15], team = null } = {}) => ({ id: id++, name, position, team: team || { abbreviation: "NFL" }, ownershipPct: 60, weeklySplits: weeks.map((w) => ({ scoringPeriodId: w, isProjection: w >= 14, appliedTotal: pts })) });
  const lg0 = L.fromPreset();
  const mcb = P2("Trey McBride", "TE", 15, { weeks: [10, 11, 12, 13, 15], team: { abbreviation: "ARI", proTeamId: 22 } });
  const aubrey = P2("Brandon Aubrey", "K", 11, { weeks: [10, 11, 12, 13, 15], team: { abbreviation: "DAL", proTeamId: 6 } });
  const mine = [
    [P2("QB1", "QB", 21), "QB"], [P2("RB1", "RB", 16), "RB"], [P2("RB2", "RB", 13), "RB"], [P2("WR1", "WR", 17), "WR"], [P2("WR2", "WR", 14), "WR"],
    [mcb, "TE"], [P2("FLX", "WR", 12), "FLEX"], [P2("Eagles D/ST", "DST", 5), "DST"], [aubrey, "K"],
    [P2("Drew Stevens", "K", 7), "BE"], [P2("RB3", "RB", 9), "BE"], [P2("WR4", "WR", 8.5), "BE"], [P2("RB4", "RB", 8), "BE"], [P2("QB2", "QB", 12), "BE"], [P2("WR5", "WR", 7.5), "BE"], [P2("RB5", "RB", 7), "BE"],
  ];
  const fa = [P2("AJ Barner", "TE", 8), P2("Bears D/ST", "DST", 8.5)];
  const opp = [P2("O QB", "QB", 18), P2("O RB", "RB", 14), P2("O RB2", "RB", 12), P2("O WR", "WR", 13), P2("O WR2", "WR", 11), P2("O TE", "TE", 10), P2("O K", "K", 7), P2("O D", "DST", 6), P2("O FLEX", "WR", 9)];
  const league = {
    ...lg0,
    teams: [
      { _id: "a", name: "Mine", mine: true, players: mine.map(([p, slot]) => ({ playerId: p.id, name: p.name, position: p.position, slot })) },
      { _id: "b", name: "Them", players: opp.map((p) => ({ playerId: p.id, name: p.name, position: p.position, slot: "BE" })) },
    ],
  };
  const schedules = [
    { proTeamId: 22, abbrev: "ARI", byeWeek: 14, weeks: [10, 11, 12, 13, 15] },
    { proTeamId: 6, abbrev: "DAL", byeWeek: 14, weeks: [10, 11, 12, 13, 15] },
  ];
  return L.analyzeMatchup({ league, pool: [...mine.map(([p]) => p), ...fa, ...opp], week: 14, mineId: "a", oppId: "b", schedules, now: new Date("2026-12-09T12:00:00Z") });
}

test("the week's moves add up: one drop per pickup, nobody starting this week dropped, the one-week kicker kept", () => {
  const r = crowdedWeek();
  const wp = r.improve.weekPlan;
  assert.ok(wp, "a plan for the week");
  const steps = wp.steps.map((x) => x.text);
  assert.match(steps[0], /start Drew Stevens/, "the kicker filling in for Aubrey starts");
  const te = wp.steps.find((x) => x.add === "AJ Barner");
  assert.ok(te, "Barner for McBride's bye");
  assert.ok(!["Eagles D/ST", "Drew Stevens", "Trey McBride", "Brandon Aubrey"].includes(te.drop), `not ${te.drop}: starting this week, on bye, or a keeper`);
  const dst = wp.steps.find((x) => x.add === "Bears D/ST");
  assert.equal(dst.drop, "Eagles D/ST", "the D/ST swap uses its own drop");
  // Every drop is used once.
  const drops = wp.steps.filter((x) => x.drop).map((x) => x.drop);
  assert.equal(new Set(drops).size, drops.length);
  assert.match(wp.text, /Keep Drew Stevens this week: he starts for you\. After the week he's the first to drop\./);
  assert.match(wp.text, /Trey McBride is back after his bye, so AJ Barner can go then\./);
});

const W = require("../utils/os/fantasyWaivers");

test("waivers: worst record claims first; rivals ahead of you who need the same player; a backup with the same drop", () => {
  const rows = S.standings({ playoffTeams: 3, teams: [
    { _id: "me", name: "Mine", mine: true, wins: 10, losses: 3 },
    { _id: "b", name: "Bears Fan", wins: 9, losses: 4 },
    { _id: "c", name: "Cellar", wins: 2, losses: 11 },
    { _id: "d", name: "Dogs", wins: 5, losses: 8 },
  ] });
  const order = W.waiverOrder(rows);
  assert.deepEqual(order.map((r) => [r.name, r.priority]), [["Cellar", 1], ["Dogs", 2], ["Bears Fan", 3], ["Mine", 4]]);
  const te = (name, points, extra = {}) => ({ slot: "TE", player: { name, position: "TE", proj: { points, ...extra } } });
  const lineupsNow = {
    c: { starters: [te("Cellar TE", 4)] }, // Barner (8) beats him by 2+: wants him, but they're out of the race
    d: { starters: [te("Dogs TE", 0, { noGame: true })] }, // on bye: wants a TE
    b: { starters: [te("Good TE", 12)] }, // doesn't need one
    me: { starters: [] },
  };
  const needs = [{ position: "TE", missing: true, drop: { name: "WR5" }, options: [{ playerId: 1, name: "AJ Barner", points: 8 }, { playerId: 2, name: "Backup TE", points: 6.5 }, { playerId: 3, name: "Third TE", points: 6 }] }];
  const plan = W.claimPlan({ needs, order, myId: "me", lineupsNow });
  assert.equal(plan.myPriority, 4);
  assert.deepEqual(plan.claims.map((c) => [c.order, c.add.name, c.chance, c.drop, c.backup]), [
    [1, "AJ Barner", "contested", "WR5", false], // Dogs (2nd in line, TE on bye) wants him too
    [2, "Backup TE", "contested", "WR5", true],
    [3, "Third TE", "contested", "WR5", true],
  ]);
  assert.deepEqual(plan.claims[0].rivals.map((r) => r.team), ["Cellar", "Dogs"]);
  assert.match(plan.text, /You're 4th of 4 in waiver order/);
  assert.match(plan.text, /1\) AJ Barner \(TE\), drop WR5\. One team ahead of you needs him too \(Cellar, 1st in line, out of the race: he'd beat Cellar TE \(4\); Dogs, 2nd in line: Dogs TE is on bye\)\./);
  // Nobody ahead needs one: one claim is enough.
  const calm = W.claimPlan({ needs, order, myId: "me", lineupsNow: { ...lineupsNow, c: { starters: [te("X", 12)] }, d: { starters: [te("Y", 12)] } } });
  assert.deepEqual(calm.claims.map((c) => [c.add.name, c.chance]), [["AJ Barner", "yours"]]);
  // No records yet: ask for the standings.
  const none = W.claimPlan({ needs, order: W.waiverOrder(S.standings({ playoffTeams: 4, teams: [{ _id: "me", name: "Mine" }, { _id: "b", name: "B" }] })), myId: "me", lineupsNow });
  assert.equal(none.needsStandings, true);
});

test("the matchup report has the waiver plan for this week's pickups", () => {
  const r = crowdedWeek();
  assert.ok(r.waivers, "waivers in the report");
  assert.equal(r.waivers.needsStandings, true, "this league has no records yet");
});

test("standings: the same record is broken by points scored, and so is the waiver order", () => {
  const lg = { playoffTeams: 4, teams: [
    { _id: "mo", name: "Mo", wins: 8, losses: 5, pointsFor: 1480.2 },
    { _id: "me", name: "Mia", mine: true, wins: 8, losses: 5, pointsFor: 1523.4 },
    { _id: "z", name: "Zed", wins: 10, losses: 3, pointsFor: 1400 },
  ] };
  const rows = S.standings(lg);
  assert.deepEqual(rows.map((r) => [r.name, r.rank]), [["Zed", 1], ["Mia", 2], ["Mo", 3]]);
  // Waivers: worst first, so Mo (3rd) claims before Mia (2nd).
  assert.deepEqual(W.waiverOrder(rows).map((r) => r.name), ["Mo", "Mia", "Zed"]);
  // Read from ESPN's table, with PF after the record.
  const teams = [{ _id: "me", name: "Mia" }, { _id: "mo", name: "Mo" }];
  const table = "1\tMia\t8\t5\t0\t.615\t--\t1,523.4\t1,390.1\n2\tMo\t8\t5\t0\t.615\t--\t1,480.2\t1,402.7\n";
  assert.deepEqual(S.parseStandings(table, teams).rows.map((r) => [r.name, r.pointsFor]), [["Mia", 1523.4], ["Mo", 1480.2]]);
  assert.deepEqual(S.parseStandings("Mia 8-5-0 1,523.4 PF   Mo 8-5-0 1480.2", teams).rows.map((r) => r.pointsFor), [1523.4, 1480.2]);
});

test("two-week round: week 14's final score counts in place of its projection for week 15's plan", () => {
  const { lg, pool } = league();
  const at15 = L.analyzeMatchup({ league: lg, pool, week: 15, mineId: "a", oppId: "b" });
  // No final saved yet: both weeks are projections, and the plan asks for week 14's score.
  assert.equal(at15.byWeek[0].needsScore, true);
  assert.match(at15.ideas[0], /Week 14 is over: enter its final score/);
  const proj15 = at15.byWeek[1];

  // Down 20 after week 14: totals use the final, the plan says what week 15 has to make up.
  const behind = { ...lg, schedule: [{ week: 14, teamId: "b", myScore: 90, theirScore: 110 }, { week: 15, teamId: "b" }] };
  const r = L.analyzeMatchup({ league: behind, pool, week: 15, mineId: "a", oppId: "b" });
  assert.deepEqual(r.byWeek[0].final, { mine: 90, theirs: 110 });
  assert.equal(r.byWeek[0].needsScore, false);
  assert.equal(r.mine.total, Math.round((90 + proj15.mine.total) * 10) / 10);
  assert.equal(r.theirs.total, Math.round((110 + proj15.theirs.total) * 10) / 10);
  assert.equal(r.round.lead, -20);
  assert.match(r.ideas[0], /you trail Them by 20\.0/);
  assert.match(r.ideas[0], /outscore them by 20\.0\+ in week 15/);
  assert.ok(r.chance < at15.chance, "a 20-point hole lowers the chance");

  // A final saved against a different opponent doesn't count.
  const other = { ...lg, schedule: [{ week: 14, teamId: "c", myScore: 150, theirScore: 50 }] };
  assert.equal(L.analyzeMatchup({ league: other, pool, week: 15, mineId: "a", oppId: "b" }).byWeek[0].final, null);

  // Both weeks final: the round is decided.
  const done = { ...lg, schedule: [{ week: 14, teamId: "b", myScore: 120, theirScore: 100 }, { week: 15, teamId: "b", myScore: 95, theirScore: 105 }] };
  const d = L.analyzeMatchup({ league: done, pool, week: 15, mineId: "a", oppId: "b" });
  assert.equal(d.chance, 100);
  assert.match(d.ideas[0], /Round over .*you won it/);
});
