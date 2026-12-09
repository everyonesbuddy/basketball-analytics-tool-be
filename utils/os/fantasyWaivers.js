/**
 * Waiver strategy. Your league's waivers reset each week to inverse
 * standings: the team with the worst record claims first. So from the
 * standings you keep we know who claims before you, and from their lineups
 * this week, which of them needs the same player you want.
 *
 * The plan: your claims in order (the one that matters most first: after a
 * claim goes through you usually drop to the back until the order resets),
 * each with how likely you are to get him, and a backup for each need with
 * the same drop (ESPN skips a backup once the first claim has used that drop).
 */

const POS_NAME = { QB: "QB", RB: "RB", WR: "WR", TE: "TE", K: "K", DST: "D/ST" };
const posName = (p) => POS_NAME[p] || p;
const round = (n) => Math.round(n * 10) / 10;

/**
 * Waiver order from the standings: worst record first. rows: standings rows
 * (rank 1 = best). Teams with no record yet keep the league's team order.
 */
function waiverOrder(rows) {
  return [...rows].sort((a, b) => b.rank - a.rank).map((r, i) => ({ ...r, priority: i + 1 }));
}

/**
 * Would this team claim a player at this position, this week? Yes when their
 * starter there is out or on bye, or the player would beat their weakest
 * starter there by a couple of points. Teams out of the race claim less.
 */
function wouldClaim(lineup, position, points) {
  const starters = (lineup?.starters || []).filter((s) => s.slot === position || s.player?.position === position);
  const atPos = starters.filter((s) => s.player?.position === position);
  if (!atPos.length) return { yes: true, why: `nobody to start at ${posName(position)}` };
  const weakest = atPos.map((s) => s.player).sort((a, b) => (a.proj?.points || 0) - (b.proj?.points || 0))[0];
  if (weakest.proj?.noGame) return { yes: true, why: `${weakest.name} is on bye` };
  if (weakest.proj?.out || ["Out", "IR"].includes(weakest.injury)) return { yes: true, why: `${weakest.name} is out` };
  if ((points || 0) >= (weakest.proj?.points || 0) + 2) return { yes: true, why: `he'd beat ${weakest.name} (${round(weakest.proj?.points || 0)})` };
  return { yes: false };
}

/**
 * The claim plan.
 * needs: the week's pickups in priority order, each { position, missing,
 *   options: [{ playerId, name, points, ... }], drop: { name } | { none } }.
 * order: waiverOrder rows; myId; lineupsNow: { teamId: lineup } for this week.
 */
function claimPlan({ needs, order, myId, lineupsNow }) {
  const me = order.find((r) => r.teamId === myId);
  if (!me || !needs.length) return null;
  // Without records the order can't be worked out.
  if (!order.some((r) => r.wins || r.losses || r.ties)) {
    return { myPriority: null, of: order.length, ahead: [], claims: [], needsStandings: true, text: "Add the standings (Standings tab) to see your waiver priority and who else wants the same players.", tips: [] };
  }
  const ahead = order.filter((r) => r.priority < me.priority && r.teamId !== myId);
  const claims = [];
  let n = 0;
  for (const need of needs) {
    const opts = need.options.slice(0, 3);
    opts.forEach((o, i) => {
      // Who before you would want him: needs the position and is likely to put in claims.
      const rivals = ahead
        .map((t) => ({ t, c: wouldClaim(lineupsNow[t.teamId], need.position, o.points) }))
        .filter((x) => x.c.yes)
        .map((x) => ({ team: x.t.name, priority: x.t.priority, status: x.t.status || null, why: x.c.why }));
      const keen = rivals.filter((r) => r.status !== "out");
      const chance = !keen.length ? (rivals.length ? "likely" : "yours") : keen.length === 1 ? "contested" : "long shot";
      n += 1;
      claims.push({
        order: n,
        position: need.position,
        add: { playerId: o.playerId, name: o.name, points: o.points ?? null },
        drop: need.drop?.none ? null : need.drop?.name || null,
        backup: i > 0,
        chance,
        rivals,
      });
    });
  }
  // How many backups are worth putting in: stop after the first one you're likely to get.
  const trimmed = [];
  for (const need of needs) {
    const mine = claims.filter((c) => c.position === need.position && need.options.some((o) => o.playerId === c.add.playerId));
    for (const c of mine) {
      trimmed.push(c);
      if (c.chance === "yours" || c.chance === "likely") break;
    }
  }
  trimmed.forEach((c, i) => (c.order = i + 1));
  const label = { yours: "Nobody ahead of you needs him", likely: "Only teams out of the race ahead of you need him", contested: "One team ahead of you needs him too", "long shot": "Several teams ahead of you need him" };
  const lines = trimmed.map((c) => {
    const drop = c.drop ? `drop ${c.drop}` : "no drop (open spot)";
    const who = c.rivals.length ? ` (${c.rivals.map((r) => `${r.team}, ${ordinal(r.priority)} in line${r.status === "out" ? ", out of the race" : ""}: ${r.why}`).join("; ")})` : "";
    return `${c.order}) ${c.backup ? "Backup: " : ""}${c.add.name} (${posName(c.position)}), ${drop}. ${label[c.chance]}${who}.`;
  });
  return {
    myPriority: me.priority,
    of: order.length,
    ahead: ahead.map((t) => ({ team: t.name, priority: t.priority, status: t.status || null })),
    claims: trimmed,
    text: `You're ${ordinal(me.priority)} of ${order.length} in waiver order (worst record claims first). Put your claims in this order: ${lines.join(" ")}`,
    tips: [
      "Order matters: put the claim you need most first. After a claim goes through you usually move to the back of the order until it resets.",
      "A backup uses the same drop as the claim before it, so it only goes through if that one fails.",
      "If ESPN shows a player as a free agent (FA) rather than on waivers (WA), add him now: no claim needed.",
    ],
  };
}

const ordinal = (n) => `${n}${n % 10 === 1 && n % 100 !== 11 ? "st" : n % 10 === 2 && n % 100 !== 12 ? "nd" : n % 10 === 3 && n % 100 !== 13 ? "rd" : "th"}`;

module.exports = { waiverOrder, wouldClaim, claimPlan };
