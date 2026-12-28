/**
 * NBA fantasy leagues: lineup slots, scoring, and your league's settings as a
 * preset (copied from the ESPN settings page of The Boys).
 */

// Starting slots, in lineup order. G takes a PG or SG, F a SF or PF, UTIL anyone.
const STARTING = ["PG", "SG", "SF", "PF", "C", "G", "F", "UTIL"];
const POSITIONS = ["PG", "SG", "SF", "PF", "C"];
const FITS = { PG: ["PG"], SG: ["SG"], SF: ["SF"], PF: ["PF"], C: ["C"], G: ["PG", "SG"], F: ["SF", "PF"], UTIL: POSITIONS };
// Where a player sits on the roster: active (the lineup is picked fresh each day) or IR.
const ROSTER_SLOTS = ["ACTIVE", "IR"];

// ESPN's NBA stat ids (season totals in ESPN's player data).
const STAT = { PTS: 0, BLK: 1, STL: 2, AST: 3, OREB: 4, DREB: 5, REB: 6, EJ: 7, TF: 10, TO: 11, DQ: 12, FGM: 13, FGA: 14, FTM: 15, FTA: 16, "3PM": 17, DD: 37, TD: 38, QD: 39, MIN: 40, GP: 42 };
const STAT_LABEL = { PTS: "Points", BLK: "Blocks", STL: "Steals", AST: "Assists", OREB: "Offensive rebounds", DREB: "Defensive rebounds", REB: "Rebounds", EJ: "Ejections", TF: "Technical fouls", TO: "Turnovers", DQ: "Disqualifications", FGM: "Field goals made", FGA: "Field goals attempted", FTM: "Free throws made", FTA: "Free throws attempted", "3PM": "Three pointers made", DD: "Double doubles", TD: "Triple doubles", QD: "Quadruple doubles" };

// The Boys🔥🔥 (ESPN, 2026-27). Head to head points, 10 teams, daily lineups.
const PRESET = {
  name: "The Boys🔥🔥",
  platform: "ESPN",
  teamCount: 10,
  slots: { PG: 1, SG: 1, SF: 1, PF: 1, C: 1, G: 1, F: 1, UTIL: 3, BE: 3, IR: 1 },
  maxes: { C: 5 },
  scoring: { FGM: 2, FTM: 1, "3PM": 3, OREB: 2, DREB: 1, REB: 2, AST: 2, STL: 4, BLK: 4, TO: -1, EJ: -2, TF: -1, DQ: -2, DD: 10, TD: 20, QD: 30, PTS: 2 },
  addsPerMatchup: 7,
  regularSeasonMatchups: 20,
  playoffTeams: 0,
  // Matchup 1 starts the week of the season's first games (Monday, Oct 19, 2026).
  seasonStart: "2026-10-19",
  tradeDeadline: "2027-02-26T17:00:00.000Z", // Feb 26, 2027, 12:00 PM ET
  rules: [
    "Lineups change daily; each player locks at his game time.",
    "7 adds per matchup (Monday to Sunday). Unused adds don't carry over.",
    "Waivers: 1 day. Order moves to last after a claim and never resets.",
    "Trades: no limit, 1-day review, 5 votes to veto. Deadline Feb 26, 2027 at 12:00 PM ET.",
    "No games-played limits. Max 5 centers. ESPN's undroppable list applies.",
    "20 regular season matchups; no playoffs. No tie breakers.",
  ],
  teams: [
    "Go Beyound Plus Ultra!!!!",
    "The Olly-oop Show",
    "Vaughn's Spirited Team",
    "AktiveBOYS BASKETBALL CLUB",
    "Dannie's Dimes",
    "Nika",
    "jo's Scary Team",
    "PhenomB",
    "Derick's Dangerous Team",
    "Dilly Dally hoopers",
  ],
  mine: "jo's Scary Team",
};

module.exports = { STARTING, POSITIONS, FITS, ROSTER_SLOTS, STAT, STAT_LABEL, PRESET };
