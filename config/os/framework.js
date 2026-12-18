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
  { start: "06:30", end: "06:40", label: "Wake & prime", note: "Hydrate, no phone, confirm today's 1 active obstacle per block" },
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
  { start: "23:15", end: "23:30", label: "Tomorrow's target check", note: "Pick tomorrow's 1 isolated obstacle per block" },
  { start: "23:30", end: "24:00", label: "Sleep", note: "7 hours, so fatigue never becomes an internal obstacle" },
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
      { start: "14:00", end: "14:30", label: "Weekly goal review", review: true, note: "Check resistance, spot tool ceilings, set next targets" },
      { start: "14:30", end: "24:00", label: "Free time" },
    ],
  },
};

// The goal's pointers, from the toggles set when it was made.
const POINTERS = {
  target: "Isolate 1 single obstacle in front of you right now. Ignore the rest until it clears.",
  causation: {
    animate: "Animate target: a setup or feint first (permutation 4) beats a raw single push. Vary your start time so they can't brace.",
    inanimate: "Inanimate target: apply clean magnitude and continuous duration. If 1 tool stalls, combine forces or leverage.",
    unset: "Pick your pathway: a fast single strike (permutation 1), or a setup then your primary strike (permutation 4).",
  },
  pacing: {
    short: { tag: "Several quick obstacles", line: "Several quick obstacles: clear them one after another until the clock runs out." },
    medium: { tag: "1 obstacle sprint (1 to 2 weeks)", line: "1 obstacle sprint: stay locked on this target block after block until it clears." },
    long: { tag: "Heavy obstacle (1 to 6 months)", line: "Heavy obstacle: apply steady pressure; showing up to this block is the win." },
    live: { tag: "Live clock", line: "Live clock: take obstacles one after another in real time until the buzzer." },
  },
  tool: "Missing tool: this block goes to getting it first.",
  stalled: "Tool ceiling alert: stop repeating the same stimulus. Upgrade your tool, switch to a setup and primary strike (different stimuli, one after another), or vary your start time.",
};

// The Framework page: a field manual.
const FRAMEWORK = {
  title: "Goal Pursuit & Causation Framework",
  sub: "Goals, obstacles, stimuli, and the schedule that runs them.",
  sequence: ["Goal", "Immediate obstacle", "Principle of causation", "Effect"],
  coreRule: "In every block, isolate 1 single obstacle in front of your goal and apply your chosen cause. You control applying the cause, not when the obstacle gives way. Showing up to your goal blocks and executing is the win.",
  quickPicker: [
    { name: "Personal preference (fast, higher risk)", path: "1 single stimulus", text: "One continuous input (magnitude and uninterrupted start-to-end duration) that clears the obstacle outright. Use when resistance is low or you have a clear surprise opening." },
    { name: "Best strategic path (highest success)", path: "Different stimuli, one after another", text: "Use a setup, unlock or feint first to drop resistance before landing your primary stimulus." },
    { name: "Safest path (lowest risk)", path: "Same stimulus, repeated over time", text: "Apply smaller, repeatable stimuli one after another to build progress steadily." },
    { name: "Tool ceiling override", path: "Same or different stimuli, at the same time", text: "Combine forces or channels at once when one tool hits its limit." },
    { name: "Animate target rule", path: "Unpredictable timing", text: "Against living obstacles or habits, predictable start times are weaker. Choose an unpredictable, unexpected start time so the obstacle can't brace." },
  ],
  pacingNote: "Set by obstacle structure and the time to result per the longest causation option per obstacle.",
  pacing: [
    { name: "Short", when: "Minutes or hours per obstacle", text: "Several quick obstacles: go after as many as you can, one after another (or batch them at once)." },
    { name: "Moderate", when: "1 to 2 weeks per obstacle", text: "Stay locked on 1 single obstacle across consecutive blocks until it clears." },
    { name: "Long", when: "1 to 6 months per obstacle", text: "One heavy obstacle: keep steady continuous or repeated stimuli; showing up is the win." },
    { name: "Live event", when: "A fixed real-time clock", text: "Take recurring obstacles one after another in real time until the clock runs out." },
    { name: "Missing a tool", when: "Any goal", text: "Today's block goes straight to getting the missing tool first." },
  ],
};

// No modes any more: how to execute is a reminder, and the call is yours.
const MODES = {};

const QUOTES = [
  "What would the best performers in this field do to achieve my current goal? Do that, because it increases your chances. Anything else reduces them.",
  "Fear not… there is always a way, always an action to get your goal. If you execute the wrong action, you will be stopped, but now you know what the right action is not. Act now, act again.",
  "You're always one right move within the right range of time from a hit, and a hit from a hot streak. Don't miss your move. Don't miss your time. But if you do, go again. Keep moving. Never give up.",
];

module.exports = { CATEGORIES, SCHEDULES, POINTERS, MODES, FRAMEWORK, QUOTES };
