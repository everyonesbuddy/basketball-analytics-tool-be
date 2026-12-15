const mongoose = require("mongoose");
const { SLOTS } = require("../config/os/fantasyLeague");

// A player on a team: ESPN's player id, a copy of who they are (so the roster shows without ESPN), and their slot.
const playerSchema = new mongoose.Schema(
  {
    playerId: { type: Number, required: true },
    name: { type: String, trim: true, maxlength: 120, default: "" },
    position: { type: String, trim: true, maxlength: 6, default: "" },
    proTeam: { type: String, trim: true, maxlength: 6, default: "" },
    slot: { type: String, enum: SLOTS, default: "BE" },
  },
  { _id: false },
);

const teamSchema = new mongoose.Schema({
  name: { type: String, trim: true, maxlength: 80, required: true },
  mine: { type: Boolean, default: false },
  // Standings, kept up to date by you (paste from ESPN or +W/+L).
  wins: { type: Number, min: 0, max: 30, default: 0 },
  losses: { type: Number, min: 0, max: 30, default: 0 },
  ties: { type: Number, min: 0, max: 30, default: 0 },
  pointsFor: { type: Number, min: 0, max: 10000, default: 0 }, // points scored: the tiebreaker
  // Playoff status you set ("in", "bubble", "out"); empty = worked out from the standings.
  status: { type: String, enum: ["in", "bubble", "out", null], default: null },
  // Older "out of the playoffs" mark (same as status "out").
  eliminated: { type: Boolean, default: false },
  players: { type: [playerSchema], default: [] },
});

// An NFL fantasy league you play in: its settings, every team's roster, and who you play each week.
const leagueSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: "OsUser", required: true, index: true },
    name: { type: String, trim: true, maxlength: 120, required: true },
    platform: { type: String, trim: true, maxlength: 40, default: "ESPN" },
    teamCount: { type: Number, min: 2, max: 32, default: 8 },
    scoringId: { type: Number, enum: [1, 3, 4], default: 3 },
    scoringType: { type: String, trim: true, maxlength: 120, default: "" },
    slots: { type: Object, default: {} }, // QB, RB, WR, TE, FLEX, DST, K, BE, IR → how many
    maxes: { type: Object, default: {} }, // most of a position on one roster
    regularSeasonWeeks: { type: Number, min: 1, max: 18, default: 13 },
    playoffTeams: { type: Number, min: 0, max: 16, default: 4 },
    playoffRounds: { type: [Number], default: [2, 2] }, // weeks in each playoff round
    tradeDeadline: { type: Date, default: null },
    standingsWeek: { type: Number, min: 0, max: 18, default: null }, // standings are as of this week
    rules: { type: [String], default: [] },
    teams: { type: [teamSchema], default: [] },
    // Your opponent each week, and once a week is played, its final score (yours and theirs) from ESPN.
    // In a two-week playoff round the first week's final counts toward the round.
    schedule: {
      type: [{ week: Number, teamId: String, myScore: { type: Number, default: null }, theirScore: { type: Number, default: null }, _id: false }],
      default: [],
    },
  },
  { timestamps: true },
);

module.exports = mongoose.models.FantasyLeague || mongoose.model("FantasyLeague", leagueSchema);
