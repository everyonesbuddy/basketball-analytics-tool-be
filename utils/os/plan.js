/**
 * The goal system's rules, as pure functions (no database), so they're easy
 * to test: which schedule today follows, which block is now, what's next,
 * each goal's window, and what to do when a window ends.
 */
const { CATEGORIES, SCHEDULES, MODES, PACING, PERMUTATIONS, FRAMEWORK, QUOTES } = require("../../config/os/framework");

const DAY = 24 * 60 * 60 * 1000;
const DEFAULT_TZ = "America/New_York";
const zone = () => process.env.OS_TIMEZONE || DEFAULT_TZ;

/** Local date parts in the owner's time zone. */
function localParts(at = new Date(), tz = zone()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23" })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
    weekday: parts.weekday, // Mon, Tue, …
  };
}

const toMin = (hhmm) => {
  const [h, m] = String(hhmm).split(":").map(Number);
  return h * 60 + m;
};

/** v1 on Mon/Wed/Fri, v2 on Tue/Thu, a free Saturday, and Sunday ("weekend") with the review. */
function dayType(weekday) {
  if (weekday === "Sat") return "saturday";
  if (weekday === "Sun") return "weekend";
  if (["Tue", "Thu"].includes(weekday)) return "v2";
  return "v1";
}

/** The block that holds `minutes` (the schedule runs 6:30 to midnight; before 6:30 is sleep). */
function blockAt(blocks, minutes) {
  return blocks.find((b) => minutes >= toMin(b.start) && minutes < toMin(b.end)) || null;
}

/** Add whole months to a YYYY-MM-DD date (clamped to the month's last day). */
function addMonths(date, months) {
  const [y, m, d] = date.split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  return target.toISOString().slice(0, 10);
}

/** A category's window from a start date: ends the day before the same date N months later. */
function windowFor(category, start) {
  const cat = CATEGORIES.find((c) => c.key === category);
  if (!cat) throw new Error(`Unknown category ${category}`);
  const endExclusive = addMonths(start, cat.months);
  const end = new Date(Date.parse(`${endExclusive}T00:00:00Z`) - DAY).toISOString().slice(0, 10);
  return { start, end };
}

const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);

const round = (n) => Math.round(n * 10) / 10;

const byTime = (a, b) => String(a.date).localeCompare(String(b.date)) || String(a.createdAt || "").localeCompare(String(b.createdAt || ""));

const pick = (v, list) => (list.includes(v) ? v : null);
const ARRANGEMENTS = ["series", "distributed", "recurring-time", "recurring-place", "recurring-both"];

/**
 * A goal's obstacle as saved: only known values, the parts that don't apply
 * cleared (a form for a single obstacle, an arrangement for multiple, a
 * situation only when animate), and the old `kind` kept in step.
 */
function cleanObstacle(o = {}) {
  const internal = o.internal === true;
  // The obstacle is yourself: single (articulated body) and animate (mixed).
  let structure = internal ? "single" : pick(o.structure, ["single", "multiple"]);
  if (!structure && o.kind === "tiered") structure = "multiple";
  const nature = internal ? "animate" : pick(o.nature, ["animate", "inanimate"]);
  const perm = Number(o.permutation);
  return {
    text: String(o.text || "").trim().slice(0, 1000),
    kind: structure === "multiple" ? "tiered" : "single",
    bounded: null,
    parallel: null,
    structure,
    form: structure === "single" ? (internal ? "articulated" : pick(o.form, ["rigid", "articulated", "network"])) : null,
    arrangement: structure === "multiple" ? pick(o.arrangement, ARRANGEMENTS) : null,
    nature,
    situation: nature === "animate" ? (internal ? "mixed" : pick(o.situation, ["zero-sum", "non-zero-sum", "mixed"])) : null,
    internal,
    hasTool: typeof o.hasTool === "boolean" ? o.hasTool : null,
    timeToResult: pick(o.timeToResult, ["short", "medium", "long", "live"]),
    pacing: pick(o.pacing, ["b1", "b2", "b3", "b4"]),
    permutation: Number.isInteger(perm) && perm >= 1 && perm <= 5 ? perm : null,
  };
}

const structureOf = (o = {}) => o.structure || (o.kind === "tiered" ? "multiple" : o.kind === "single" && (o.form || o.nature) ? "single" : null);

/** The obstacle in the framework's naming: "Single obstacle (articulated body form) AND Animate obstacle (mixed situation)". */
function obstacleLabel(o = {}) {
  const structure = structureOf(o);
  const forms = Object.fromEntries(FRAMEWORK.obstacles.single.forms.map((f) => [f.key, f.name.toLowerCase()]));
  const arr = { series: "concurrent arrangement, in series", distributed: "concurrent arrangement, distributed", "recurring-time": "recurring arrangement, across time", "recurring-place": "recurring arrangement, across place", "recurring-both": "recurring arrangement, across time and place" };
  const one =
    structure === "single" ? `Single obstacle${o.form ? ` (${forms[o.form]} form)` : ""}` : structure === "multiple" ? `Multiple obstacles${o.arrangement ? ` (${arr[o.arrangement]})` : ""}` : null;
  const plural = structure === "multiple" ? "obstacles" : "obstacle";
  const two = o.nature === "animate" ? `Animate ${plural}${o.situation ? ` (${o.situation} situation)` : ""}` : o.nature === "inanimate" ? `Inanimate ${plural}` : null;
  if (!one && !two) return null;
  return [one, two].filter(Boolean).join(" AND ");
}

/** Prerequisite (in series, or a missing tool) or incremental (distributed or recurring) sub-goals. */
function subGoalFor(o = {}) {
  if (o.hasTool === false) return { kind: "prerequisite", text: "Missing tool: getting it is the first prerequisite sub-goal." };
  if (structureOf(o) !== "multiple") return null;
  if (o.arrangement === "series") return { kind: "prerequisite", text: "Each obstacle cleared is a prerequisite sub-goal for the next." };
  if (o.arrangement) return { kind: "incremental", text: "Each obstacle cleared is an incremental sub-goal: partial progress toward the goal." };
  return null;
}

/** Which causal rule fits the obstacle, and its best permutations (4E). */
function ruleFor(o = {}) {
  const structure = structureOf(o);
  const key =
    structure === "multiple"
      ? o.arrangement === "series"
        ? "multiple-series"
        : o.arrangement === "distributed"
          ? "multiple-distributed"
          : o.arrangement && o.nature
            ? `multiple-recurring-${o.nature}`
            : null
      : structure === "single" && o.nature === "inanimate"
        ? o.form === "rigid"
          ? "single-rigid-inanimate"
          : o.form
            ? "single-articulated-inanimate"
            : null
        : structure === "single" && o.nature === "animate" && o.situation
          ? o.form === "network"
            ? o.situation === "zero-sum"
              ? "single-network-zero-sum"
              : "single-network-cooperative"
            : `single-animate-${o.situation}`
          : null;
  return key ? FRAMEWORK.rules.find((r) => r.key === key) || null : null;
}

/** The pacing boundary: set by hand, else from the time to result. */
function pacingKey(o = {}) {
  if (o.pacing) return o.pacing;
  return { short: "b1", medium: "b2", long: "b3", live: "b4" }[o.timeToResult] || null;
}

/**
 * How to run a goal's blocks, from its obstacle: the classification, sub-goal
 * type, pacing boundary, and the causal rule with its best permutations.
 * Unclassified parts are left out, and the overall best path (permutation 4)
 * is the fallback.
 */
function adviceFor(goal) {
  if (!goal) return null;
  const o = goal.obstacle || {};
  const rule = ruleFor(o);
  const pk = pacingKey(o);
  const best = rule ? rule.best : [4];
  const perm = (n) => PERMUTATIONS.find((p) => p.n === n);
  return {
    label: obstacleLabel(o),
    subGoal: subGoalFor(o),
    pacing: pk ? { key: pk, ...PACING[pk] } : null,
    rule: rule ? { key: rule.key, title: rule.title, core: rule.core, tip: rule.tip } : null,
    permutations: best.map((n) => ({ n, name: perm(n).name, tag: perm(n).tag, profile: perm(n).profile })),
    chosen: o.permutation ? { n: o.permutation, name: perm(o.permutation).name } : null,
    timing: o.nature === "animate" ? "Animate: an unpredictable start time raises the chance of success." : null,
    classified: Boolean(rule && pk),
  };
}

/**
 * The goal's pacing boundary as its "mode", with today's expectation as the
 * reason. A missing tool comes first: the block goes to getting it.
 */
function modeFor(goal) {
  if (!goal) return null;
  const o = goal.obstacle || {};
  const pk = pacingKey(o);
  const multiple = structureOf(o) === "multiple";
  const pct = multiple ? ` ${round(goal.percent || 0)}% so far.` : "";
  if (o.hasTool === false) return { mode: pk, reason: `Missing tool: today's block goes to getting it (a prerequisite sub-goal).${pct}` };
  if (pk) return { mode: pk, reason: `${PACING[pk].expectation}${pct}` };
  return { mode: null, reason: multiple ? `Chip away: each obstacle cleared adds progress.${pct}` : "Work on it. At the end of the block, tap how it went." };
}

/** Where a goal stands in its window, and what the framework says to do at the end. */
function windowStatus(goal, today) {
  const total = daysBetween(goal.windowStart, goal.windowEnd) + 1;
  const left = daysBetween(today, goal.windowEnd);
  const done = goal.status === "completed" || (goal.percent || 0) >= 100;
  let next = null;
  if (done && left > 0) next = { scenario: "early", text: "Done early: expand the scope for depth or polish, pull in bonus incremental sub-goals, or start the next goal early." };
  else if (left < 0 && done) next = { scenario: "on-time", text: "Window over and goal done: set the next goal and assign its pacing boundary before scheduling it." };
  else if (left < 0) next = { scenario: "rollover", text: "Window over and not done: roll it over one full window. Tool ceiling check: if steady work stalled, upgrade the tool or switch permutations." };
  return { totalDays: total, daysLeft: Math.max(left, 0), ended: left < 0, done, next };
}

/** One quote per day, rotating. */
function quoteFor(date) {
  const n = daysBetween("2026-01-01", date);
  return QUOTES[((n % QUOTES.length) + QUOTES.length) % QUOTES.length];
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const LONG_DAY = { Sun: "Sunday", Mon: "Monday", Tue: "Tuesday", Wed: "Wednesday", Thu: "Thursday", Fri: "Friday", Sat: "Saturday" };
const addDays = (date, n) => new Date(Date.parse(`${date}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const weekdayOf = (date) => WEEKDAYS[new Date(`${date}T12:00:00Z`).getUTCDay()];

/**
 * The next goal block or due weekly review after now, looking up to a week
 * ahead: what's next and when ("Monday 6:15 AM").
 */
function upcoming({ date, minutes, perGoal, reviewDone }) {
  const thisWeek = weekOf(date).start;
  for (let i = 0; i <= 7; i += 1) {
    const d = addDays(date, i);
    const wd = weekdayOf(d);
    for (const b of SCHEDULES[dayType(wd)].blocks) {
      if (i === 0 && toMin(b.start) <= minutes) continue;
      if (b.review && reviewDone && weekOf(d).start === thisWeek) continue;
      if (!b.goal && !b.review) continue;
      const info = b.goal ? perGoal.get(b.goal) : null;
      return {
        date: d,
        day: i === 0 ? "Today" : i === 1 ? "Tomorrow" : LONG_DAY[wd],
        start: b.start,
        end: b.end,
        label: b.label,
        review: Boolean(b.review),
        category: b.goal || null,
        goalId: info ? String(info.goal._id) : null,
        goalTitle: info?.goal.title || null,
        minutesAway: i * 1440 + toMin(b.start) - minutes,
      };
    }
  }
  return null;
}

/**
 * The one thing to know right now: the goal block you're in (and its next
 * step), the review if it's due, or that nothing's scheduled, and in every
 * case what's next and when.
 */
function buildFocus({ date, minutes, weekday, nowBlock, perGoal, reviewDone, reviewBlock }) {
  const next = upcoming({ date, minutes, perGoal, reviewDone });
  const base = { next, until: nowBlock ? nowBlock.end : null };
  if (nowBlock?.category) {
    return { ...base, state: "goal", block: nowBlock, text: nowBlock.goalTitle ? `Work on: ${nowBlock.goalTitle}` : `${nowBlock.label}: no goal set yet. Set one and use this block.` };
  }
  if (nowBlock?.review && !reviewDone) return { ...base, state: "review", block: nowBlock, text: "Weekly review: 30 minutes. Where each goal stands this week." };
  // Review slot passed and not done: on Sunday it's still due before Monday.
  if (reviewBlock && !reviewDone && weekday === "Sun" && minutes >= toMin(reviewBlock.end)) {
    return { ...base, state: "review", block: null, text: "The weekly review is still due. Do it before Monday." };
  }
  if (nowBlock?.label === "Sleep") return { ...base, state: "off", block: null, text: "Sleep. The day starts at 6:30 AM." };
  if (nowBlock && nowBlock.label !== "Free time") return { ...base, state: "break", block: nowBlock, text: `${nowBlock.label} until the next block.` };
  if (nowBlock) return { ...base, state: "free", block: nowBlock, text: "Free time. Nothing scheduled right now." };
  return { ...base, state: "off", block: null, text: minutes < 390 ? "Sleep. The day starts at 6:30 AM." : "Nothing scheduled." };
}

/**
 * Today: the schedule with each block's goal, mode and reason, the block
 * that's on now and the next goal block, plus anything that needs a decision
 * (a missing goal, a window that ended, the weekly review).
 */
function buildToday({ goals = [], logs = [], at = new Date(), tz = zone(), reviewDone = false }) {
  const { date, minutes, weekday } = localParts(at, tz);
  const type = dayType(weekday);
  const schedule = SCHEDULES[type];
  const active = new Map(goals.filter((g) => g.status === "active").map((g) => [g.category, g]));
  const logsFor = (g) => logs.filter((l) => String(l.goal) === String(g._id));
  const loggedToday = (g) => logsFor(g).some((l) => l.date === date);
  // A block counts as logged when a log names it; older logs (no block) count for the goal's first block today.
  const blockLog = (g, start, firstStart) => logsFor(g).filter((l) => l.date === date && (l.block ? l.block === start : start === firstStart)).sort(byTime).at(-1);
  const loggedBlock = (g, start, firstStart) => Boolean(blockLog(g, start, firstStart));
  // What today's check-in said ("progress", "cleared", "blocked"), for showing it back.
  const outcomeOf = (l) => (l ? (l.outcome === "cleared" || l.cleared ? "cleared" : "progress") : null);
  const todayLog = (g) => logsFor(g).filter((l) => l.date === date).sort(byTime).at(-1);
  const todayOutcome = (g) => outcomeOf(todayLog(g));

  const perGoal = new Map();
  for (const c of CATEGORIES) {
    const g = active.get(c.key);
    if (!g) continue;
    perGoal.set(c.key, { goal: g, ...modeFor(g), advice: adviceFor(g), window: windowStatus(g, date), loggedToday: loggedToday(g), outcomeToday: todayOutcome(g), logIdToday: todayLog(g)?._id ? String(todayLog(g)._id) : null });
  }

  const firstStartOf = (cat) => schedule.blocks.find((x) => x.goal === cat)?.start;
  const blocks = schedule.blocks.map((b) => {
    const info = b.goal ? perGoal.get(b.goal) : null;
    return {
      ...b,
      now: minutes >= toMin(b.start) && minutes < toMin(b.end),
      past: minutes >= toMin(b.end),
      category: b.goal || null,
      goalId: info ? String(info.goal._id) : null,
      goalTitle: info?.goal.title || null,
      mode: info?.mode || null,
      modeName: info ? (info.mode ? MODES[info.mode].name : null) : null,
      reason: info?.reason || (b.goal ? "No active goal in this category yet." : null),
      tiered: structureOf(info?.goal.obstacle) === "multiple",
      loggedToday: info ? loggedBlock(info.goal, b.start, firstStartOf(b.goal)) : false,
      outcomeToday: info ? outcomeOf(blockLog(info.goal, b.start, firstStartOf(b.goal))) : null,
      logIdToday: info && blockLog(info.goal, b.start, firstStartOf(b.goal))?._id ? String(blockLog(info.goal, b.start, firstStartOf(b.goal))._id) : null,
    };
  });

  const attention = [];
  for (const c of CATEGORIES) {
    const info = perGoal.get(c.key);
    if (!info) {
      attention.push({ kind: "missing", category: c.key, text: `${c.name} has no active goal. Set one (${c.months}-month window).` });
      continue;
    }
    if (info.window.next) attention.push({ kind: info.window.next.scenario, category: c.key, goalId: String(info.goal._id), text: `${info.goal.title}: ${info.window.next.text}` });
  }
  const reviewBlock = schedule.blocks.find((b) => b.review);
  if (reviewBlock && !reviewDone && minutes >= toMin(reviewBlock.start)) attention.push({ kind: "review", text: "Weekly goal review is due: where each goal stands this week." });

  const now = blockAt(schedule.blocks, minutes);
  const nextGoalBlock = blocks.find((b) => b.category && !b.past && !b.now) || null;
  const nowBlock = now ? blocks.find((b) => b.start === now.start) : null;
  const focus = buildFocus({ date, minutes, weekday, nowBlock, blocks, perGoal, reviewDone, reviewBlock });
  return {
    focus,
    date,
    weekday,
    dayType: type,
    scheduleName: schedule.name,
    now: now ? blocks.find((b) => b.start === now.start) : null,
    nextGoalBlock,
    blocks,
    goals: CATEGORIES.map((c) => {
      const info = perGoal.get(c.key);
      return {
        category: c.key,
        categoryName: c.name,
        goal: info?.goal || null,
        mode: info?.mode || null,
        modeName: info ? (info.mode ? MODES[info.mode].name : null) : null,
        reason: info?.reason || null,
        advice: info?.advice || null,
        window: info?.window || null,
        loggedToday: info?.loggedToday || false,
        outcomeToday: info?.outcomeToday || null,
        logIdToday: info?.logIdToday || null,
      };
    }),
    attention,
    quote: quoteFor(date),
  };
}

/** Week starting Monday, in the owner's time zone. */
function weekOf(date) {
  const d = new Date(`${date}T12:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7; // Monday = 0
  const start = new Date(d.getTime() - dow * DAY).toISOString().slice(0, 10);
  const end = new Date(d.getTime() + (6 - dow) * DAY).toISOString().slice(0, 10);
  return { start, end };
}

/** The weekly review's numbers for each active goal. */
function buildReview({ goals = [], logs = [], date }) {
  const { start, end } = weekOf(date);
  return goals
    .filter((g) => g.status === "active")
    .map((g) => {
      const mine = logs.filter((l) => String(l.goal) === String(g._id));
      const week = mine.filter((l) => l.date >= start && l.date <= end);
      const m = modeFor(g);
      return {
        goalId: String(g._id),
        category: g.category,
        title: g.title,
        mode: m.mode,
        modeName: m.mode ? MODES[m.mode].name : null,
        reason: m.reason,
        advice: adviceFor(g),
        // Check-ins this week: days you moved it forward, and whether you cleared it.
        sessions: week.length,
        daysWorked: new Set(week.map((l) => l.date)).size,
        cleared: week.some((l) => l.outcome === "cleared" || l.cleared),
        window: windowStatus(g, date),
      };
    });
}

module.exports = { cleanObstacle, obstacleLabel, subGoalFor, ruleFor, pacingKey, adviceFor, upcoming, buildFocus, addDays, weekdayOf, localParts, dayType, blockAt, addMonths, windowFor, modeFor, windowStatus, buildToday, buildReview, weekOf, quoteFor, toMin };
