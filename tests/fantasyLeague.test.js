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
  assert.ok(r.ideas[0].startsWith("Fix your lineup first"));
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

test("playoff matchups add up both weeks", () => {
  const { lg, pool } = league();
  const r = L.analyzeMatchup({ league: lg, pool, week: 14, mineId: "a", oppId: "b" });
  assert.deepEqual(r.weeks, [14, 15]);
  assert.equal(r.mine.starters[0].player.points, 40, "the QB's two weeks");
  assert.equal(r.trades.length, 0, "no trades in the playoffs");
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
  assert.match(r.ideas[0], /Hurt RB is Out \(0\): start Bench WR \(13\) in his place\. That's \+[\d.]+ to your projected score\./);
  const game = r.improve.game;
  assert.equal(game[0].kind, "lineup");
  const te = game.find((g) => g.kind === "add" && g.position === "TE");
  assert.match(te.text, /^TE: My TE is projected 6\. Add Free TE \(10\), \+4 for this game\. You have an open roster spot, so no drop needed\./);
  // For the season, TE is your weak spot; the fixes are the free TE and their bench TE.
  const season = r.improve.league.find((x) => x.position === "TE");
  assert.ok(season, "TE is a season-long weakness");
  assert.equal(season.freeAgents[0].name, "Free TE");
  assert.equal(season.trades[0].player.name, "Their bench TE");
  assert.match(season.text, /To fix it, add Free TE \(10 a game\) \(you have an open roster spot\), or trade for Their bench TE \(9 a game, on Them's bench\)\./);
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
  assert.match(qb.text, /^QB is 1st of 2 in the league: your starters project 20 a game, 1 above the league average \(My QB\)\. Don't touch it\.$/);
  assert.ok(!r.improve.strong.some((x) => r.improve.league.some((y) => y.position === x.position)), "a position is strong or weak, never both");
});

test("keep, trade or cut: a pickup comes with a drop, and never costs you a better player", () => {
  nextId = 1000;
  const filler = Array.from({ length: 60 }, (_, i) => P(`Filler ${i}`, ["QB", "RB", "WR", "TE", "K", "DST"][i % 6], 1));
  // A full roster (16 active): starters, real depth, a bench RB other teams would start, a dud, and a second kicker.
  const mine = [
    P("QB1", "QB", 20), P("RB1", "RB", 15), P("RB2", "RB", 12), P("WR1", "WR", 16), P("WR2", "WR", 14), P("TE1", "TE", 10), P("FLEX WR", "WR", 12),
    P("Brandon Aubrey", "K", 10), P("Jags DST", "DST", 5),
    P("Bench RB star", "RB", 13), P("Depth WR", "WR", 8), P("Dud WR", "WR", 2), P("Backup K", "K", 7), P("Depth RB", "RB", 7), P("Depth TE", "TE", 6), P("Backup QB", "QB", 12),
  ];
  // Other teams: thin at RB, so the bench RB would start for both.
  const other = (tag) => [P(`${tag} QB`, "QB", 18), P(`${tag} RB1`, "RB", 9), P(`${tag} RB2`, "RB", 8), P(`${tag} WR1`, "WR", 12), P(`${tag} WR2`, "WR", 11), P(`${tag} TE`, "TE", 9), P(`${tag} FLEX`, "WR", 9), P(`${tag} K`, "K", 8), P(`${tag} DST`, "DST", 6)];
  const b = other("B");
  const c = other("C");
  const fas = [P("Stevens K", "K", 10.6), P("Free WR", "WR", 5), P("Eagles DST", "DST", 9)];
  const pool = [...mine, ...b, ...c, ...fas, ...filler];
  const slots = ["QB", "RB", "RB", "WR", "WR", "TE", "FLEX", "K", "DST", "BE", "BE", "BE", "BE", "BE", "BE", "BE"];
  const lg = {
    ...L.fromPreset(),
    teams: [
      { _id: "a", name: "Mine", mine: true, players: mine.map((p, i) => ({ playerId: p.id, name: p.name, position: p.position, slot: slots[i] })) },
      { _id: "b", name: "B", players: b.map((p, i) => ({ playerId: p.id, name: p.name, position: p.position, slot: slots[i] })) },
      { _id: "c", name: "C", players: c.map((p, i) => ({ playerId: p.id, name: p.name, position: p.position, slot: slots[i] })) },
    ],
  };
  const r = L.analyzeMatchup({ league: lg, pool, week: 13, mineId: "a", oppId: "b", now: new Date("2026-12-01T12:00:00Z") });
  const plan = r.improve.plan;
  assert.equal(plan.openSpots, 0);
  assert.ok(plan.keep.some((k) => k.name === "Brandon Aubrey"), "Aubrey is a keeper");
  // The 13-a-game RB wins your FLEX, so he's a keeper; the 12-a-game WR he pushes to the bench would start for both other teams.
  assert.ok(plan.keep.some((k) => k.name === "Bench RB star"));
  assert.ok(plan.chips.some((x) => x.name === "FLEX WR"), "would start for both other teams: trade chip");
  assert.ok(!plan.cut.some((x) => plan.chips.some((y) => y.name === x.name)), "a chip is never a cut");
  assert.equal(plan.cut[0].name, "Backup K", "a second kicker goes first (lowest value)");
  assert.ok(plan.cut.some((x) => x.name === "Dud WR"), "no better than waivers: cut");
  // +0.6 at kicker over Aubrey: not worth a roster move.
  assert.ok(!r.improve.game.some((g) => g.position === "K"), "no kicker pickup for +0.6");
  assert.ok(!r.improve.league.some((x) => x.freeAgents.some((f) => f.position === "K")), "nor for the season");
  // D/ST +4: worth it, and the drop is a cut, never Aubrey or a chip.
  const dst = r.improve.game.find((g) => g.position === "DST");
  assert.ok(dst);
  assert.equal(dst.drop.name, "Backup K");
  assert.match(dst.text, /Drop Backup K \(K, 7 a game\)\./);
  assert.ok(r.adds.every((a) => a.drop && a.drop.name !== "Brandon Aubrey"));
});
