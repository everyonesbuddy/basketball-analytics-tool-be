const mongoose = require("mongoose");

const DATE = /^\d{4}-\d{2}-\d{2}$/;

// One goal in one category, with its window and how its obstacle is classified.
const goalSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: "OsUser", required: true, index: true },
    category: { type: String, enum: ["P1", "P2", "PF1", "PF2", "PC1", "PC2"], required: true },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    outcome: { type: String, trim: true, maxlength: 1000, default: "" }, // what "done" looks like
    status: { type: String, enum: ["active", "completed", "rolled", "archived"], default: "active", index: true },
    windowStart: { type: String, required: true, match: DATE },
    windowEnd: { type: String, required: true, match: DATE },
    obstacle: {
      text: { type: String, trim: true, maxlength: 1000, default: "" },
      // Older field: "tiered" means multiple obstacles, tracked as a % (kept in step with `structure`).
      kind: { type: String, enum: ["single", "tiered"], default: "single" },
      bounded: { type: Boolean, default: null },
      parallel: { type: Boolean, default: null },
      // Classification one: single (one coupled system, by form) or multiple (uncoupled, by arrangement).
      structure: { type: String, enum: ["single", "multiple", null], default: null },
      form: { type: String, enum: ["rigid", "articulated", "network", null], default: null },
      arrangement: { type: String, enum: ["series", "distributed", "recurring-time", "recurring-place", "recurring-both", null], default: null },
      // Classification two: animate (with its goal relationship) or inanimate.
      nature: { type: String, enum: ["animate", "inanimate", null], default: null },
      situation: { type: String, enum: ["zero-sum", "non-zero-sum", "mixed", null], default: null },
      internal: { type: Boolean, default: false }, // the obstacle is yourself
      hasTool: { type: Boolean, default: null }, // tool check; false makes getting it the first prerequisite sub-goal
      // Time to result per the longest causation option per obstacle, and the pacing boundary it gives.
      timeToResult: { type: String, enum: ["short", "medium", "long", "live", null], default: null },
      pacing: { type: String, enum: ["b1", "b2", "b3", "b4", null], default: null }, // set by hand; otherwise from timeToResult
      permutation: { type: Number, min: 1, max: 5, default: null }, // the causation permutation you chose
    },
    percent: { type: Number, min: 0, max: 100, default: 0 }, // 100 once cleared for the period
    notes: { type: String, trim: true, maxlength: 4000, default: "" },
    rolledFrom: { type: mongoose.Schema.Types.ObjectId, ref: "OsGoal", default: null },
    completedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

module.exports = mongoose.models.OsGoal || mongoose.model("OsGoal", goalSchema, "os_goals");
