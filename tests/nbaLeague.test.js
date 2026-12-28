const test = require("node:test");
const assert = require("node:assert/strict");
const N = require("../utils/os/nbaLeague");
const C = require("../config/os/nbaLeague");
const { _readRosterText } = require("../controllers/nbaLeague.controller");

const S = C.STAT;
// A stat line of season totals over `gp` games with per-game numbers.
const line = (gp, per) => Object.fromEntries([[S.GP, gp], ...Object.entries(per).map(([k, v]) => [S[k], v * gp])]);
let nextId = 1;
const player = ({ name = `P${nextId}`, pos = ["PG"], team = 1, avg = 40, out = false, slot = "ACTIVE" } = {}) => ({
  id: nextId++,
  name,
  position: pos[0],
  eligiblePositions: pos,
  team: { proTeamId: team, abbreviation: `T${team}` },
  injuryStatus: out ? "OUT" : "ACTIVE",
  slot,
  // PTS only, at 2 a point: avg / 2 points a game.
  rawStats: { actual: line(20, { PTS: avg / 2 }), last15: {}, projected: {} },
});
const scoring = { PTS: 2 };
const valueOf = (p) => N.playerValue(p, scoring);

test("perGame uses the league's scoring (The Boys)", () => {
  const cade = line(30, { PTS: 25, FGM: 9, FTM: 6, "3PM": 2, OREB: 1, DREB: 5, REB: 6, AST: 9, STL: 1.3, BLK: 0.7, TO: 4, DD: 0.5 });
  // 50 + 18 + 6 + 6 + 2 + 5 + 12 + 18 + 5.2 + 2.8 - 4 + 5
  assert.equal(N.perGame(cade, C.PRESET.scoring), 126);
  assert.equal(N.perGame({}, C.PRESET.scoring), null);
});

test("playerValue blends the season with the last 15 days once there are 3+ recent games", () => {
  const p = player({ avg: 40 });
  p.rawStats.last15 = line(5, { PTS: 30 });
  const v = N.playerValue(p, scoring);
  assert.equal(v.season, 40);
  assert.equal(v.recent, 60);
  assert.equal(v.avg, 50);
  assert.equal(v.source, "blend");
  assert.equal(N.playerValue(player({ out: true }), scoring).out, true);
});

test("matchupWeek: Monday to Sunday, numbered from the season's first Monday", () => {
  const w = N.matchupWeek("2026-12-31", "2026-10-19");
  assert.equal(w.start, "2026-12-28");
  assert.equal(w.end, "2027-01-03");
  assert.equal(w.number, 11);
  assert.equal(N.matchupWeek("2027-01-03", "2026-10-19").start, "2026-12-28", "Sunday belongs to the week before");
});

test("bestLineup fits players by position, rearranging when that lets a better player in", () => {
  const slots = N.slotList(C.PRESET.slots);
  assert.equal(slots.length, 10);
  // Three point guards and a center: PG, G and one UTIL take the guards; C the center.
  const ps = [
    { key: 1, positions: ["PG"], pts: 50 },
    { key: 2, positions: ["PG"], pts: 45 },
    { key: 3, positions: ["PG", "SG"], pts: 40 },
    { key: 4, positions: ["C"], pts: 30 },
  ];
  const b = N.bestLineup(ps, slots);
  assert.equal(b.points, 165);
  assert.equal(b.empty, 6);
  assert.equal(b.benched.length, 0);
  // 12 guards: only PG, SG, G and 3 UTIL can hold them; the 6 best start.
  const guards = Array.from({ length: 12 }, (_, i) => ({ key: 10 + i, positions: ["PG"], pts: 60 - i }));
  const g = N.bestLineup(guards, slots);
  assert.equal(g.lineup.filter((l) => l.player).length, 5, "PG, G and 3 UTIL (SG needs a SG)");
  assert.equal(g.points, 60 + 59 + 58 + 57 + 56);
  assert.equal(g.benched.length, 7);
});

test("weekPlan: only games left, no IR or out players, and counts empty slots", () => {
  const games = [
    { date: "2026-12-29T00:30:00Z", state: "pre", home: { id: "1" }, away: { id: "2" } }, // Mon Dec 28 evening ET
    { date: "2026-12-30T00:30:00Z", state: "pre", home: { id: "3" }, away: { id: "4" } }, // Tue Dec 29
  ];
  const schedule = N.gamesByDay(games);
  assert.ok(schedule.get("2026-12-28").left.has("1"));
  const roster = [player({ team: 1, avg: 50 }), player({ team: 1, avg: 40, slot: "IR" }), player({ team: 3, avg: 30, out: true }), player({ team: 4, avg: 20, pos: ["C"] })];
  const plan = N.weekPlan(roster, valueOf, schedule, ["2026-12-28", "2026-12-29", "2026-12-30"], C.PRESET.slots);
  assert.equal(plan.total, 70);
  assert.equal(plan.days[0].empty, 9);
  assert.equal(plan.days[2].empty, 0, "no NBA games that day: nothing to fill");
  assert.equal(plan.emptySlots, 18);
});

test("streamIdeas: adds a free agent who plays on empty days, dropping a low-value player", () => {
  const days = ["2026-12-28", "2026-12-29"];
  const schedule = new Map([
    ["2026-12-28", { all: new Set(["1", "2", "5", "6"]), left: new Set(["1", "2", "5", "6"]) }],
    ["2026-12-29", { all: new Set(["5", "6"]), left: new Set(["5", "6"]) }],
  ]);
  const roster = [player({ name: "Star", team: 1, avg: 60 }), player({ name: "Bench guy", team: 2, avg: 15 })];
  const fa = player({ name: "Streamer", team: 5, avg: 35, pos: ["SF"] });
  const base = N.weekPlan(roster, valueOf, schedule, days, C.PRESET.slots).total;
  const ideas = N.streamIdeas({ roster, freeAgents: [fa], valueOf, schedule, days, slots: C.PRESET.slots, addsLeft: 7, base });
  assert.equal(ideas.length, 1);
  assert.equal(ideas[0].add.name, "Streamer");
  assert.equal(ideas[0].drop.name, "Bench guy");
  assert.equal(ideas[0].gain, 55, "+70 for two games, -15 for the bench guy's one");
  assert.equal(ideas[0].keep, "season");
  assert.deepEqual(N.streamIdeas({ roster, freeAgents: [fa], valueOf, schedule, days, slots: C.PRESET.slots, addsLeft: 0, base }), []);
});

test("irMoves: a healthy player on IR, and an out player who could go there", () => {
  const healthyOnIr = player({ name: "Back", slot: "IR" });
  assert.equal(N.irMoves([healthyOnIr], valueOf, 1)[0].kind, "activate");
  const hurt = player({ name: "Hurt", out: true });
  assert.equal(N.irMoves([hurt], valueOf, 1)[0].kind, "to_ir");
  assert.equal(N.irMoves([hurt, player({ slot: "IR", out: true })], valueOf, 1).length, 0, "IR is full");
});

test("tradeIdeas: 2-for-1 that helps you and is about even for them", () => {
  const mine = { players: [player({ name: "A", avg: 60 }), player({ name: "B", avg: 55 }), player({ name: "Low", avg: 20 })] };
  const other = { _id: "t2", name: "Rival", players: [player({ name: "Big", avg: 90 }), player({ name: "Weak", avg: 15 })] };
  const ideas = N.tradeIdeas({ mine, others: [other], valueOf, streamer: 45 });
  assert.equal(ideas.length, 1);
  assert.equal(ideas[0].get.name, "Big");
  assert.deepEqual(ideas[0].give.map((g) => g.name).sort(), ["A", "B"]);
  assert.equal(ideas[0].myGain, 20, "90 + 45 - 60 - 55");
  assert.equal(ideas[0].theirGain, 10, "60 + 55 - 90 - 15");
});

test("readRosterText: team headings, players by name, IR marks", () => {
  const teams = [{ _id: "a", name: "jo's Scary Team" }, { _id: "b", name: "Nika" }];
  const pool = [
    { id: 1, name: "Cade Cunningham", position: "PG", eligiblePositions: ["PG", "SG"], team: { abbreviation: "DET" } },
    { id: 2, name: "Jalen Duren", position: "C", team: { abbreviation: "DET" } },
    { id: 3, name: "Luka Dončić", position: "PG", team: { abbreviation: "LAL" } },
  ];
  const text = "jo's Scary Team\nPG Cade Cunningham Det PG, SG\nIR Jalen Duren Det C O\nNika\nUTIL Luka Doncic LAL PG";
  const r = _readRosterText(text, teams, pool);
  assert.equal(r.teams.length, 2);
  const mine = r.teams.find((t) => t.teamId === "a").players;
  assert.deepEqual(mine.map((p) => [p.name, p.slot]), [["Cade Cunningham", "ACTIVE"], ["Jalen Duren", "IR"]]);
  assert.equal(r.teams.find((t) => t.teamId === "b").players[0].name, "Luka Dončić");
});
