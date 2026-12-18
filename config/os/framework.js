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
      { start: "14:00", end: "14:30", label: "Weekly goal review", review: true, note: "Goal block consistency, pacing and ceiling check, windows ending this week" },
      { start: "14:30", end: "24:00", label: "Free time" },
    ],
  },
};

// The 4 pacing boundaries: how a goal's blocks are run, from its obstacle
// structure and its time to result (per the longest causation option per obstacle).
const PACING = {
  b1: {
    name: "Boundary 1",
    short: "High-speed multiple obstacles",
    time: "Minutes or hours per obstacle",
    what: "Multiple single obstacles, each cleared quickly (50 outreach calls, 20 practice drills, a checklist of admin tasks).",
    execution: "Clear several obstacles per block: one at a time back to back until the clock runs out, or all at once when one stimulus can hit several.",
    expectation: "Count the obstacles you cleared in this block.",
  },
  b2: {
    name: "Boundary 2",
    short: "Medium-term single or sequential obstacle",
    time: "1 to 2 weeks per obstacle",
    what: "One single obstacle (or a series of prerequisite sub-goals) that takes 1 to 2 weeks to break through, by one continuous stimulus or repeated stimuli across sessions.",
    execution: "Lock onto one obstacle across consecutive blocks for a 1 to 2 week sprint until it clears, then step to the next.",
    expectation: "Don't expect it cleared on day one: keep the stimulus going steadily against that one target.",
  },
  b3: {
    name: "Boundary 3",
    short: "Long-horizon single obstacle",
    time: "1 to 6 months per obstacle",
    what: "One heavy obstacle that spans the whole window (a continuous caloric deficit, capital compounding), or stimuli adding up over months.",
    execution: "Every block keeps the sustained stimulus going against the same obstacle, or works this week's incremental sub-goal.",
    expectation: "Judge the day by showing up to the block, and the week by the trend, not by the obstacle giving way.",
  },
  b4: {
    name: "Boundary 4",
    short: "Live, time-bound recurring obstacles",
    time: "A fixed live event window",
    what: "Recurring obstacles that appear live and won't wait (a 90-minute game with 60 possessions, a live negotiation).",
    execution: "The block matches the live event: isolate and attack one recurring obstacle after another until the clock expires.",
    expectation: "Execute cleanly in real time until the window closes.",
  },
};

// The 5 causation permutations, with their trade-offs.
const PERMUTATIONS = [
  { n: 1, name: "Single stimulus", tag: "Your preference: fastest", profile: { probability: "Low to moderate", risk: "High", time: "Shortest", cost: "Low" }, what: "One stimulus, one magnitude, start to end, then it stops, producing the whole response on its own.", advice: "Use only when resistance is low or you have a clear surprise opening." },
  { n: 2, name: "Same type, one after another", tag: "Safest incremental", profile: { probability: "Moderate to high", risk: "Low", time: "Long", cost: "Low" }, what: "Repeated stimuli of the same type, each producing a smaller response that adds up.", advice: "Override the preference for speed when keeping risk low comes first." },
  { n: 3, name: "Same type, at the same time", tag: "Simultaneous power", profile: { probability: "Moderate to high", risk: "Moderate", time: "Short", cost: "Moderate to high" }, what: "Stimuli of the same type overlapping, combining their magnitudes.", advice: "Use when you want speed and one tool has hit its limit: combine tools at once." },
  { n: 4, name: "Different types, one after another", tag: "Best overall", profile: { probability: "High", risk: "Low to moderate", time: "Moderate to long", cost: "Moderate" }, what: "A first stimulus that unlocks, sets up or feints, then a different second stimulus that lands.", advice: "The best path for complex, guarded or animate obstacles: drop resistance with a setup or feint, then commit the primary stimulus." },
  { n: 5, name: "Different types, at the same time", tag: "Synchronized multi-channel", profile: { probability: "High", risk: "Moderate to high", time: "Short", cost: "High" }, what: "Two different stimuli working together at once.", advice: "Use only for fast results against high resistance, and when your coordination is clean." },
];

const FRAMEWORK = {
  intro:
    "Life is shaped by the pursuit of goals, the obstacles that arise along the way, and the solutions that overcome them. At the core is the principle of causation: cause and effect.",
  sequence: ["Goal", "Obstacle classification (single, or multiple as sub-goals)", "Possible cause (causation permutation)", "Stimulus: channel and function, magnitude, continuous duration", "Immediate response", "Desired effect"],
  terms: [
    { term: "Goal", text: "A result an agent wants to achieve." },
    { term: "Obstacle", text: "Something that prevents or restricts an agent from achieving a goal." },
    { term: "Cause", text: "Something that produces or contributes to an effect." },
    { term: "Effect", text: "The change or result that actually happens." },
    { term: "Solution", text: "The cause the agent selects to produce the desired effect and achieve the goal." },
  ],
  obstacles: {
    note: "Every obstacle gets both classifications at once: single or multiple, and animate or inanimate. Neither answer decides the other.",
    single: {
      about: "One coupled obstacle system: changing one part changes the conditions or possible responses of the others. It can have many parts and still be one obstacle.",
      forms: [
        { key: "rigid", name: "Rigid body", text: "One solid body that moves as a whole.", examples: "A crate, a boulder, a steel bar" },
        { key: "articulated", name: "Articulated body", text: "Rigid parts joined by joints or hinges: force on one part affects the others.", examples: "A hinged door, a robotic arm, a human body" },
        { key: "network", name: "Multi-agent network", text: "Several agents coupled through communication or coordinated responses.", examples: "A coordinated basketball defense, a team" },
      ],
    },
    multiple: {
      about: "Two or more separate obstacles that are not coupled to each other. Each one may itself be a rigid body, articulated body or network.",
      arrangements: [
        { key: "series", name: "Concurrent, in series", text: "Separate obstacles along a required route, one after another.", examples: "Locked doors along a hallway", subGoal: "prerequisite" },
        { key: "distributed", name: "Concurrent, distributed", text: "Separate obstacles spread across positions or choices.", examples: "Independent vendors in different areas", subGoal: "incremental" },
        { key: "recurring-time", name: "Recurring across time", text: "One instance, then another later.", examples: "Possession after possession", subGoal: "incremental" },
        { key: "recurring-place", name: "Recurring across place", text: "Separate instances in different locations.", examples: "Store after store across territories", subGoal: "incremental" },
        { key: "recurring-both", name: "Recurring across time and place", text: "Instances at different places and times.", examples: "A salesperson visiting markets over several weeks", subGoal: "incremental" },
      ],
      subGoals: "Clearing each obstacle creates a sub-goal: a prerequisite sub-goal when obstacles sit in series and one blocks the next, an incremental sub-goal when they're distributed or recurring and each one cleared adds partial progress.",
    },
    animate: {
      about: "Living agents that sense and respond. Their behavior changes with what they notice, want and encounter.",
      situations: [
        { key: "zero-sum", name: "Zero-sum", text: "One side's gain is the other's loss.", examples: "Two tennis players" },
        { key: "non-zero-sum", name: "Non-zero-sum", text: "Both sides can benefit from an exchange.", examples: "A buyer and a seller" },
        { key: "mixed", name: "Mixed", text: "Shared and competing interests at once.", examples: "Partners who disagree on the split" },
      ],
    },
    inanimate: "Non-living things or systems. Their response depends on properties, structure and conditions; they have no wants, so zero-sum and non-zero-sum don't apply.",
    internal: "When the obstacle is yourself (habits, fatigue, thoughts, missing skills): a single obstacle (articulated body) and an animate obstacle (mixed situation). Part of you wants the goal; another drive (comfort, habit, saving energy) resists it.",
    naming: "Main classification (form) AND main classification (situation). Example: Single obstacle (multi-agent network form) AND Animate obstacle (zero-sum situation).",
  },
  stimulus: {
    definition: "A single thing with a specific magnitude (amount or strength) and a continuous duration (start to end) that causes a reaction or change.",
    single: "One event: a magnitude, a start, continuing to its end, then it stops. Stop and start again and it's a new stimulus.",
    multiple: "Two or more separate events, each with its own magnitude, start and end, one after another or overlapping.",
    countNote: "The number of stimuli is separate from the number of obstacles: one obstacle can need several stimuli, and one stimulus can hit several obstacles.",
    origin: [
      { name: "Internal", text: "Starts inside the body or system (hunger, fatigue, an internal alert)." },
      { name: "External", text: "Comes from outside and acts on it." },
    ],
    channels: [
      { name: "Physical / sensory", text: "Direct force or physical energy: a push, strike, restraint, vibration, sound, light, heat. Measured by strength and uninterrupted time." },
      { name: "Material / monetary / social", text: "Resources, money or social signals: cash, gifts, fines, praise, awards, threats. Measured by amount or signal strength and time from delivery start to finish." },
    ],
    functions: [
      { name: "Neutral", text: "Neither rewarding nor punishing: applied to an inanimate obstacle that can't feel or want." },
      { name: "Rewarding", text: "Something an animate obstacle wants or values, encouraging a desired response." },
      { name: "Punishing", text: "Something that produces an unpleasant reaction in an animate obstacle, deterring or stopping behavior." },
    ],
    feigned: "Feigned: showing the appearance of a reward or punishment without delivering it (a pump-fake, a bluff, an empty threat). The signal itself, start to end, is the stimulus.",
  },
  causation: {
    principle:
      "An agent, using a tool, applies either a single stimulus that produces the whole desired response, or multiple single stimuli that produce smaller responses which add up to or enable it. Against an animate obstacle, an unpredictable start time is more potent than a predictable one.",
    clauses: [
      "Start to end: one stimulus is one uninterrupted active window. Stop and restart, and it's a new stimulus.",
      "Independence: when several stimuli happen, even overlapping, each keeps its own magnitude, start and end.",
    ],
    timing: "Against an animate obstacle, any permutation can start at a predictable or an unpredictable time. Unpredictable raises the chance of success.",
    preference: "Your preference is speed: permutation 1, one continuous window, accepting the higher risk of an all-or-nothing effort. Against heavy resistance, guarded targets or complex obstacles, override it.",
  },
  rules: [
    { key: "single-rigid-inanimate", title: "Single (rigid body) and inanimate", examples: "A crate, a boulder, a steel bar", core: "It can't anticipate, negotiate, or feel reward or punishment. Only a physical, neutral stimulus works, and timing makes no difference.", best: [1, 3, 2], tip: "Push through the center of mass, or along the direction you want it to move, so no force is wasted." },
    { key: "single-articulated-inanimate", title: "Single (articulated body) and inanimate", examples: "A hinged door, a lever, a lock", core: "Resistance is uneven across the joints. Only a physical, neutral stimulus applies, and where and at what angle matters more than raw force.", best: [1, 4], tip: "Apply force at the point of most leverage, or release the joint or lock first, then move the body." },
    { key: "single-animate-zero-sum", title: "Single and animate, zero-sum", examples: "A defender, an opponent", core: "Cooperation fails. Use physical punishing stimuli with feigned signals.", best: [4, 1], tip: "Feint at an unpredictable moment to pull them out of position, then commit. Go straight in only when you catch them completely off guard." },
    { key: "single-animate-non-zero-sum", title: "Single and animate, non-zero-sum", examples: "A buyer, a supplier, a customer", core: "Punishment fails or backfires. Use rewarding stimuli: money, value, recognition.", best: [1, 5, 2], tip: "A clean single offer, money plus trust or recognition together, or step-by-step concessions." },
    { key: "single-animate-mixed", title: "Single and animate, mixed (a partner, a co-worker, or yourself)", examples: "A business partner, your own habit", core: "Combine positive incentives with clear boundaries.", best: [4, 5], tip: "Pair a reward (shared upside, a personal reward) with a boundary (a penalty, loss of access, a walk-away line)." },
    { key: "single-network-zero-sum", title: "Single (multi-agent network) and animate, zero-sum", examples: "A coordinated defense, an opposing team", core: "Raw force on the whole group usually fails. Attack the coupling (communication and timing) or isolate the weak link.", best: [4, 3], tip: "Unpredictable timing and feints plus pressure, faster than the network can communicate." },
    { key: "single-network-cooperative", title: "Single (multi-agent network) and animate, non-zero-sum or mixed", examples: "A committee, a team", core: "Agreement has to build across the network.", best: [2, 4], tip: "Rewarding inputs to the key decision-makers, one after another." },
    { key: "multiple-series", title: "Multiple, concurrent in series", examples: "Locked doors down a hallway", core: "Each obstacle blocks the next: each one cleared is a prerequisite sub-goal.", best: [2, 4], tip: "Finish a separate stimulus (or chain) for each obstacle, in order." },
    { key: "multiple-distributed", title: "Multiple, concurrent and distributed", examples: "Independent customers or vendors", core: "They're uncoupled: each one cleared is an incremental sub-goal, and failing on one doesn't block the others.", best: [2, 3], tip: "One after another when working alone; at the same time when you have several people or tools." },
    { key: "multiple-recurring-inanimate", title: "Multiple, recurring, inanimate", examples: "The same physical task again and again", core: "Each instance follows its own form's rules and adds incremental progress.", best: [1, 2], tip: "Repeat the proven stimulus with consistent magnitude and duration." },
    { key: "multiple-recurring-animate", title: "Multiple, recurring, animate", examples: "Possessions, sales calls, recurring opponents", core: "Each instance adds incremental progress, but animate obstacles learn and adapt across instances.", best: [2, 4], tip: "Rotate permutations and vary your start times and stimuli, mixing real and feigned. The same move at a predictable time gets anticipated." },
  ],
  setup: [
    "Define a complete outcome, scoped to fit the category's 1, 3 or 6 month window.",
    "Classify the obstacle: single or multiple (prerequisite sub-goals in series, incremental sub-goals when distributed or recurring), animate or inanimate. Tool check: if a tool is missing, getting it is the first prerequisite sub-goal.",
    "Estimate the time to result for the longest causation option per obstacle, and pick the pacing boundary.",
  ],
  dailyWin: "You control applying the cause, not when the obstacle gives way. A good day is showing up to your goal blocks and applying your chosen cause to the active obstacle within that goal's pacing boundary.",
  windowEnd: [
    { when: "Completed early", then: "Expand the scope for depth or polish, pull in bonus incremental sub-goals, or start the next goal early." },
    { when: "Completed on time", then: "Set the next goal in that category and assign its pacing boundary before scheduling it." },
    { when: "Not completed", then: "Roll it over one full window. Tool ceiling check: if steady execution stalled, upgrade the tool or switch causation permutations instead of repeating the same approach." },
  ],
  weeklyReview: [
    "Goal block execution: how consistent were you across all six categories?",
    "Pacing and ceiling check: confirm cleared prerequisite or incremental sub-goals. If an obstacle went past its estimated time to result without progress, upgrade the tool or switch permutations for Monday.",
    "Window-end check: any 1, 3 or 6 month windows ending this week? Set the next goals.",
  ],
};

// Kept for older clients and saved reviews: the pacing boundaries are the modes now.
const MODES = Object.fromEntries(Object.entries(PACING).map(([k, v]) => [k, { name: `${v.name}: ${v.short}`, short: v.short, what: `${v.what} ${v.execution}` }]));

const QUOTES = [
  "What would the best performers in this field do to achieve my current goal? Do that, because it increases your chances. Anything else reduces them.",
  "Fear not… there is always a way, always an action to get your goal. If you execute the wrong action, you will be stopped, but now you know what the right action is not. Act now, act again.",
  "You're always one right move within the right range of time from a hit, and a hit from a hot streak. Don't miss your move. Don't miss your time. But if you do, go again. Keep moving. Never give up.",
];

module.exports = { CATEGORIES, SCHEDULES, PACING, PERMUTATIONS, MODES, FRAMEWORK, QUOTES };
