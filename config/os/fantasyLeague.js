/**
 * NFL fantasy leagues: the roster slots a league can have, and your league's
 * settings as a preset (copied from the ESPN settings page).
 */

// Every slot, in lineup order. FLEX takes a RB, WR or TE. BE is the bench; IR doesn't play.
const SLOTS = ["QB", "RB", "WR", "TE", "FLEX", "DST", "K", "BE", "IR"];
const STARTING = ["QB", "RB", "WR", "TE", "FLEX", "DST", "K"];
const POSITIONS = ["QB", "RB", "WR", "TE", "DST", "K"];
const FLEX = ["RB", "WR", "TE"];
const SLOT_LABELS = { QB: "QB", RB: "RB", WR: "WR", TE: "TE", FLEX: "FLEX (RB/WR/TE)", DST: "D/ST", K: "K", BE: "Bench", IR: "IR" };

// ESPN scoring presets the projections come in (ESPN's own league defaults).
const SCORING = {
  1: "Standard",
  3: "PPR (point per reception)",
  4: "Half PPR",
};

// Flock Around and Find Out (ESPN, 2026). Head to head points, PPR.
const PRESET = {
  name: "Flock Around and Find Out",
  platform: "ESPN",
  teamCount: 8,
  scoringId: 3,
  scoringType: "Head to Head Points, Point Per Reception",
  slots: { QB: 1, RB: 2, WR: 2, TE: 1, FLEX: 1, DST: 1, K: 1, BE: 7, IR: 1 },
  maxes: { QB: 4, RB: 8, WR: 8, TE: 3, DST: 3, K: 3 },
  regularSeasonWeeks: 13,
  playoffTeams: 4,
  // Round 1 is weeks 14 and 15, the championship weeks 16 and 17.
  playoffRounds: [2, 2],
  tradeDeadline: "2026-12-02T17:00:00.000Z", // Dec 2, 2026, 12:00 PM ET
  rules: [
    "Lineups lock one player at a time, at their game's kickoff.",
    "Waivers: 1 day, order resets each week to inverse standings. No acquisition limit.",
    "Trades: no limit, 1-day review, 2 votes to veto.",
    "Scoring: 1 per reception, 0.1 per rushing or receiving yard, 1 per 25 passing yards, 4 per passing TD, 6 per rushing or receiving TD, -2 per interception or fumble lost.",
    "Kickers: 3 / 4 / 5 / 6 by distance (under 40, 40s, 50s, 60+), -1 per missed FG, 1 per PAT.",
    "D/ST: points and yards allowed tiers, 1 per sack, 2 per interception or fumble recovery, 6 per return TD.",
    "Playoffs: top 4. Each round is two weeks (14–15, then 16–17). Ties in seeding go to total points for.",
  ],
  teams: [
    "Tomahawks Over Talons",
    "Winners Win",
    "Amon-Ra St. TD",
    "Not For Losers",
    "Top dawg Joe",
    "Lekan's Lucrative Team",
    "Goat misis goat team",
    "Mo's Vandals",
  ],
};

module.exports = { SLOTS, STARTING, POSITIONS, FLEX, SLOT_LABELS, SCORING, PRESET };
