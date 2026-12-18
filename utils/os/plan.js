/**
 * The goal system's rules, as pure functions (no database), so they're easy
 * to test: which schedule today follows, which block is now, what's next,
 * each goal's window, and what to do when a window ends.
 */
const { CATEGORIES, SCHEDULES, POINTERS, QUOTES } = require("../../config/os/framework");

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

/** Which weekdays a category has a block: "Every weekday", "Mon, Wed, Fri" or "Tue, Thu". */
function daysFor(category) {
  const v1 = SCHEDULES.v1.blocks.some((b) => b.goal === category);
  const v2 = SCHEDULES.v2.blocks.some((b) => b.goal === category);
  if (v1 && v2) return "Every weekday";
  if (v1) return "Mon, Wed, Fri";
  if (v2) return "Tue, Thu";
  return "Not scheduled";
}

/**
 * A goal's execution pointers, from the toggles set when it was made: the
 * target, a causation check (by animate or inanimate), the pacing rule (by
 * time to result) and the tool line when a tool is missing, plus a one-line
 * tag for its card ("Multiple obstacles · Animate · Several quick obstacles").
 */
function pointersFor(goal) {
  if (!goal) return null;
  const o = goal.obstacle || {};
  const pace = POINTERS.pacing[o.timeToResult] || null;
  const tag = [
    o.structure === "multiple" ? "Multiple obstacles" : o.structure === "single" ? "1 single obstacle" : null,
    o.nature === "animate" ? "Animate" : o.nature === "inanimate" ? "Inanimate" : null,
    pace ? `Pacing: ${pace.tag}` : null,
    o.hasTool === false ? "Missing tool" : null,
  ].filter(Boolean);
  return {
    target: POINTERS.target,
    causation: POINTERS.causation[o.nature] || POINTERS.causation.unset,
    pacing: pace ? pace.line : null,
    tool: o.hasTool === false ? POINTERS.tool : null,
    tag: tag.length ? tag.join(" · ") : null,
  };
}

/** Kept for the response shape: no modes now, the execution reminder is the same for every block. */
function modeFor(goal) {
  if (!goal) return null;
  return { mode: null, reason: null };
}

/** Where a goal stands in its window, and what the framework says to do at the end. */
function windowStatus(goal, today) {
  const total = daysBetween(goal.windowStart, goal.windowEnd) + 1;
  const left = daysBetween(today, goal.windowEnd);
  const done = goal.status === "completed" || (goal.percent || 0) >= 100;
  let next = null;
  if (done && left > 0) next = { scenario: "early", text: "Done early: expand the scope for depth or polish, pull in bonus sub-goals, or start the next goal early." };
  else if (left < 0 && done) next = { scenario: "on-time", text: "Window over and goal done: set the next goal in this category." };
  else if (left < 0) next = { scenario: "rollover", text: "Window over and not done: roll it over one full window. If steady work stalled, upgrade the tool or switch your approach." };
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
    perGoal.set(c.key, { goal: g, ...modeFor(g), pointers: pointersFor(g), window: windowStatus(g, date), loggedToday: loggedToday(g), outcomeToday: todayOutcome(g), logIdToday: todayLog(g)?._id ? String(todayLog(g)._id) : null });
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
      pointers: info?.pointers || null,
      daysLeft: info ? info.window.daysLeft : null,
      mode: info?.mode || null,
      modeName: null,
      reason: info?.reason || (b.goal ? "No active goal in this category yet." : null),
      tiered: info?.goal.obstacle?.kind === "tiered",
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
        // Goals alternate: only the categories with a block on today's schedule are on today.
        scheduledToday: schedule.blocks.some((b) => b.goal === c.key),
        pointers: info?.pointers || null,
        days: daysFor(c.key),
        goal: info?.goal || null,
        mode: info?.mode || null,
        modeName: null,
        reason: info?.reason || null,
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
        modeName: null,
        reason: m.reason,
        days: daysFor(g.category),
        pointers: pointersFor(g),
        // Check-ins this week: days you moved it forward, and whether you cleared it.
        sessions: week.length,
        daysWorked: new Set(week.map((l) => l.date)).size,
        cleared: week.some((l) => l.outcome === "cleared" || l.cleared),
        window: windowStatus(g, date),
      };
    });
}

module.exports = { pointersFor, daysFor, upcoming, buildFocus, addDays, weekdayOf, localParts, dayType, blockAt, addMonths, windowFor, modeFor, windowStatus, buildToday, buildReview, weekOf, quoteFor, toMin };
