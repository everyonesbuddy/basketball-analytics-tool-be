const mongoose = require("mongoose");
const { ROSTER_SLOTS } = require("../config/os/nbaLeague");

// A player on a team: ESPN's player id, a copy of who he is (so the roster shows without ESPN), and active or IR.
const playerSchema = new mongoose.Schema(
  {
    playerId: { type: Number, required: true },
    name: { type: String, trim: true, maxlength: 120, default: "" },
    position: { type: String, trim: true, maxlength: 12, default: "" },
    proTeam: { type: String, trim: true, maxlength: 6, default: "" },
    slot: { type: String, enum: ROSTER_SLOTS, default: "ACTIVE" },
  },
  { _id: false },
);

const teamSchema = new mongoose.Schema({
  name: { type: String, trim: true, maxlength: 80, required: true },
  mine: { type: Boolean, default: false },
  wins: { type: Number, min: 0, max: 40, default: 0 },
  losses: { type: Number, min: 0, max: 40, default: 0 },
  ties: { type: Number, min: 0, max: 40, default: 0 },
  pointsFor: { type: Number, min: 0, max: 100000, default: 0 },
  players: { type: [playerSchema], default: [] },
});

// One matchup week (Monday to Sunday): who you play, the score so far from ESPN, and adds used.
const weekSchema = new mongoose.Schema(
  {
    start: { type: String, required: true }, // YYYY-MM-DD, a Monday
    teamId: { type: String, default: "" },
    myScore: { type: Number, default: null },
    theirScore: { type: Number, default: null },
    addsUsed: { type: Number, min: 0, max: 30, default: 0 },
    scoredAt: { type: Date, default: null },
  },
  { _id: false },
);

// An NBA fantasy league you play in: its settings, every team's roster, and each week's matchup.
const leagueSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: "OsUser", required: true, index: true },
    name: { type: String, trim: true, maxlength: 120, required: true },
    platform: { type: String, trim: true, maxlength: 40, default: "ESPN" },
    teamCount: { type: Number, min: 2, max: 30, default: 10 },
    slots: { type: Object, default: {} }, // PG, SG, SF, PF, C, G, F, UTIL, BE, IR → how many
    maxes: { type: Object, default: {} },
    scoring: { type: Object, default: {} }, // stat (PTS, REB, ...) → points
    addsPerMatchup: { type: Number, min: 0, max: 30, default: 7 },
    regularSeasonMatchups: { type: Number, min: 1, max: 30, default: 20 },
    playoffTeams: { type: Number, min: 0, max: 16, default: 0 },
    seasonStart: { type: String, default: "" }, // Monday of matchup 1
    tradeDeadline: { type: Date, default: null },
    rules: { type: [String], default: [] },
    teams: { type: [teamSchema], default: [] },
    weeks: { type: [weekSchema], default: [] },
  },
  { timestamps: true },
);

module.exports = mongoose.models.NbaLeague || mongoose.model("NbaLeague", leagueSchema);
