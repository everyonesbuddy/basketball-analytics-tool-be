/**
 * The personal OS's written content: the goal framework, the six categories,
 * the two weekday schedules and the weekend, and the quotes. Static on
 * purpose: it changes rarely, and when it does it's an edit here.
 */

// One active goal per category. Window length in months.
const CATEGORIES = [
  { key: "P1", name: "Physical 1", group: "Physical", months: 1, about: "Core health, fitness, strength, conditioning and daily energy. Daily anchor, every weekday." },
  { key: "P2", name: "Physical 2", group: "Physical", months: 1, about: "Sport-specific skill, athletics or active play (basketball training or runs). Tuesday and Thursday." },
  { key: "PF1", name: "Professional/Financial 1", group: "Professional/Financial", months: 6, about: "Primary career, main business or core income engine. Daily anchor, every weekday." },
  { key: "PF2", name: "Professional/Financial 2", group: "Professional/Financial", months: 3, about: "Side hustle, secondary venture or high-leverage financial project. Monday, Wednesday and Friday." },
  { key: "PC1", name: "Personal/Creative 1", group: "Personal/Creative", months: 1, about: "Primary creative output, learning or skill mastery. Monday, Wednesday and Friday." },
  { key: "PC2", name: "Personal/Creative 2", group: "Personal/Creative", months: 1, about: "Secondary hobby, personal exploration or creative experiment. Tuesday and Thursday." },
];

// A block's `goal` is the category it's for; blocks without one are rest, prep or breaks.
// The day runs 6:30 AM to 11:30 PM; sleep is 11:30 PM to 6:30 AM.
const MORNING = [
  { start: "06:30", end: "06:40", label: "Wake & prime", note: "Hydrate, no phone, confirm today's active obstacles" },
  { start: "06:40", end: "07:25", label: "Physical 1", goal: "P1", note: "Daily anchor: primary fitness and health" },
  { start: "07:25", end: "08:30", label: "Morning prep & fuel", note: "Shower, breakfast, unhurried transition" },
  { start: "08:30", end: "12:00", label: "Professional/Financial 1, block 1", goal: "PF1", note: "Daily anchor: primary career or business" },
  { start: "12:00", end: "13:00", label: "Midday reset", note: "Lunch and a screen-free walk or rest" },
];
const EVENING = [
  { start: "17:00", end: "19:00", label: "Life & recovery buffer", note: "Dinner, errands, family and friends. No scheduled work" },
];
const NIGHT = [
  { start: "20:15", end: "23:15", label: "Free time", note: "Relax, read, socialize, decompress without guilt" },
  { start: "23:15", end: "23:30", label: "Daily victory log", note: "Check off finished goal blocks and note cleared obstacles" },
  { start: "23:30", end: "24:00", label: "Sleep", note: "7 hours, so fatigue never becomes an obstacle" },
];

const SCHEDULES = {
  v1: {
    name: "Monday, Wednesday, Friday",
    blocks: [
      ...MORNING,
      { start: "13:00", end: "15:00", label: "Professional/Financial 1, block 2", goal: "PF1", note: "Daily anchor: primary career or business" },
      { start: "15:00", end: "17:00", label: "Professional/Financial 2", goal: "PF2", note: "Side hustle or secondary venture" },
      ...EVENING,
      { start: "19:00", end: "20:15", label: "Personal/Creative 1", goal: "PC1", note: "Primary creative work or learning" },
      ...NIGHT,
    ],
  },
  v2: {
    name: "Tuesday, Thursday",
    blocks: [
      ...MORNING,
      { start: "13:00", end: "15:30", label: "Professional/Financial 1, block 2", goal: "PF1", note: "Daily anchor: primary career or business" },
      { start: "15:30", end: "17:00", label: "Physical 2", goal: "P2", note: "Sport or basketball (or swap to 7:00 to 8:30 PM for an evening run)" },
      ...EVENING,
      { start: "19:00", end: "20:15", label: "Personal/Creative 2", goal: "PC2", note: "Secondary hobby or project" },
      ...NIGHT,
    ],
  },
  saturday: {
    name: "Saturday",
    blocks: [
      { start: "06:30", end: "24:00", label: "Free time", note: "Unstructured: rest, socialize, or an optional bonus session just because you want to" },
    ],
  },
  weekend: {
    name: "Sunday",
    blocks: [
      { start: "06:30", end: "14:00", label: "Free time" },
      { start: "14:00", end: "14:30", label: "Weekly goal review", review: true, note: "Goal block consistency, progress check, windows ending this week" },
      { start: "14:30", end: "24:00", label: "Free time" },
    ],
  },
};

const FRAMEWORK = {
  intro: "Goals, a window to finish each one in, and a daily schedule with a block for each. In every block, apply your cause to the obstacle in front of you.",
  dailyWin: "You control applying the cause, not when the obstacle gives way. A good day is showing up to your goal blocks and executing.",
  windowEnd: [
    { when: "Completed early", then: "Expand the scope for depth or polish, pull in bonus sub-goals, or start the next goal early." },
    { when: "Completed on time", then: "Set the next goal in that category." },
    { when: "Not completed", then: "Roll it over one full window. If steady work stalled, upgrade the tool or switch your approach instead of repeating it." },
  ],
  weeklyReview: [
    "Goal blocks: how consistent were you across all six categories?",
    "Progress check: anything that went past its expected time without progress? Upgrade the tool or switch the approach for Monday.",
    "Windows: any ending this week? Set the next goals.",
  ],
};

// No modes any more: how to execute is a reminder, and the call is yours.
const MODES = {};

const QUOTES = [
  "What would the best performers in this field do to achieve my current goal? Do that, because it increases your chances. Anything else reduces them.",
  "Fear not… there is always a way, always an action to get your goal. If you execute the wrong action, you will be stopped, but now you know what the right action is not. Act now, act again.",
  "You're always one right move within the right range of time from a hit, and a hit from a hot streak. Don't miss your move. Don't miss your time. But if you do, go again. Keep moving. Never give up.",
];

module.exports = { CATEGORIES, SCHEDULES, MODES, FRAMEWORK, QUOTES };
