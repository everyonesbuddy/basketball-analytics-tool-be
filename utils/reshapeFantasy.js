const { NFL } = require("../config/fantasySports");

// The shared usageValue.toNumber coerces null to 0 (Number(null) === 0), which would
// turn "no projection" into a real 0. Fantasy paths need absent to stay absent.
function finiteNumber(value) {
  if (value === null || value === undefined || value === "") {
    return null;
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function roundNullable(value, decimals = 2) {
  const parsed = finiteNumber(value);
  if (parsed === null) {
    return null;
  }

  return Number(parsed.toFixed(decimals));
}

const POSITION_BY_ID = NFL.positionById;

const FLEX_POSITIONS = new Set(NFL.flexSlots.FLEX);

// ESPN keys stats[].stats by numeric stat id, and the id ranges are disjoint by
// position group (verified: QB 0-40, skill 23-119, K 74-88/198-216, D/ST 89-137).
const STAT_IDS = NFL.statIds;

const GAMES_PLAYED_STAT_ID = NFL.gamesPlayedStatId;

const STAT_GROUPS_BY_POSITION = NFL.statGroupsByPosition;

// ESPN caps ADP at ~170 for players outside the draftable pool, with small jitter.
// Anything in this band carries no usable draft signal.
const ADP_PLACEHOLDER_FLOOR = NFL.adpPlaceholderFloor;

function resolvePosition(defaultPositionId, sport = NFL) {
  return sport.positionById[Number(defaultPositionId)] || null;
}

function isPlaceholderAdp(value, sport = NFL) {
  const adp = finiteNumber(value);
  return adp === null || adp <= 0 || adp >= sport.adpPlaceholderFloor;
}

function findStatEntry(
  stats = [],
  { statSourceId, statSplitTypeId, seasonId },
) {
  if (!Array.isArray(stats)) {
    return null;
  }

  return (
    stats.find(
      (entry) =>
        Number(entry?.statSourceId) === statSourceId &&
        Number(entry?.statSplitTypeId) === statSplitTypeId &&
        (seasonId === undefined || Number(entry?.seasonId) === seasonId),
    ) || null
  );
}

function extractKeyStats(position, statMap = {}, sport = NFL) {
  const groups = sport.statGroupsByPosition[position];

  // K and D/ST use a wholly separate id range that is not mapped yet; exposing a
  // skill-position shape for them would be wrong, so callers get rawStats only.
  if (!groups || !groups.length) {
    return null;
  }

  if (!statMap || !Object.keys(statMap).length) {
    return null;
  }

  const keyStats = {};

  for (const group of groups) {
    const dictionary = sport.statIds[group];
    if (!dictionary) {
      continue;
    }

    for (const [label, statId] of Object.entries(dictionary)) {
      keyStats[label] = roundNullable(statMap?.[statId], 1);
    }
  }

  // NBA stat maps are season totals; per-game averages are what users actually read.
  if (sport.perGameStats) {
    const games = finiteNumber(statMap?.[sport.gamesPlayedStatId]);
    keyStats.games = games;
    keyStats.perGame = {};
    for (const label of sport.perGameStats) {
      keyStats.perGame[label] =
        games > 0 && finiteNumber(keyStats[label]) !== null
          ? roundNullable(keyStats[label] / games, 1)
          : null;
    }
  }

  return keyStats;
}

/**
 * The positions a player is eligible at. ESPN lists lineup slot ids; for the
 * NBA 0-4 are PG, SG, SF, PF, C (5+ are combo, UTIL, bench and IR slots).
 * The NFL keeps its single position.
 */
function eligiblePositions(slots, sport, position) {
  if (sport.key !== "nba" || !Array.isArray(slots)) return position ? [position] : [];
  const out = slots.map((id) => sport.positionById[Number(id) + 1]).filter(Boolean);
  if (position && !out.includes(position)) out.unshift(position);
  return [...new Set(out)];
}

function normalizeWeeklySplits(stats = [], seasonId, sport = NFL) {
  if (!Array.isArray(stats)) {
    return [];
  }

  return stats
    .filter(
      (entry) =>
        Number(entry?.statSplitTypeId) === sport.gameSplitTypeId &&
        (seasonId === undefined || Number(entry?.seasonId) === seasonId),
    )
    .map((entry) => ({
      scoringPeriodId: finiteNumber(entry?.scoringPeriodId),
      isProjection: Number(entry?.statSourceId) === 1,
      appliedTotal: roundNullable(entry?.appliedTotal, 2),
    }))
    .filter((entry) => entry.scoringPeriodId !== null)
    .sort((a, b) => a.scoringPeriodId - b.scoringPeriodId);
}

function normalizePlayer(rawEntry = {}, options = {}) {
  const { seasonId, teamsById = null, sport = NFL } = options;
  const player = rawEntry?.player || {};
  const id = finiteNumber(player?.id ?? rawEntry?.id);

  if (id === null) {
    return null;
  }

  const position = resolvePosition(player?.defaultPositionId, sport);
  const flexPositions = new Set(Object.values(sport.flexSlots).flat());
  const ownership = player?.ownership || {};
  const stats = Array.isArray(player?.stats) ? player.stats : [];

  const projection = findStatEntry(stats, {
    statSourceId: 1,
    statSplitTypeId: 0,
    seasonId,
  });
  const actual = findStatEntry(stats, {
    statSourceId: 0,
    statSplitTypeId: 0,
    seasonId,
  });

  const proTeamId = finiteNumber(player?.proTeamId);
  const team = teamsById?.get(proTeamId) || null;
  const adp = finiteNumber(ownership?.averageDraftPosition);

  const actualStatMap = actual?.stats || {};
  // Last 15 days (statSplitTypeId 2), for recent form; not every payload has it.
  const last15 = findStatEntry(stats, { statSourceId: 0, statSplitTypeId: 2, seasonId });
  const hasActualProduction = Object.keys(actualStatMap).length > 0;

  // NBA ESPN sends appliedTotal 0 for unprojected players; that means "no projection", not zero points.
  const rawProjectedTotal = finiteNumber(projection?.appliedTotal);
  const hasProjectionValue =
    rawProjectedTotal !== null &&
    (!sport.requirePositiveProjection || rawProjectedTotal > 0);

  return {
    id,
    name: player?.fullName || null,
    position,
    isFlexEligible: flexPositions.has(position),
    team: {
      proTeamId,
      abbreviation: team?.abbreviation || null,
      displayName: team?.displayName || null,
    },
    injuryStatus: player?.injuryStatus || null,
    isInjured: Boolean(player?.injured),
    adp: roundNullable(adp, 2),
    adpIsPlaceholder: isPlaceholderAdp(adp, sport),
    ownershipPct: roundNullable(ownership?.percentOwned, 2),
    startedPct: roundNullable(ownership?.percentStarted, 2),
    auctionValue: roundNullable(ownership?.auctionValueAverage, 2),
    projectedTotal: hasProjectionValue
      ? roundNullable(projection?.appliedTotal, 2)
      : null,
    projectedAverage: hasProjectionValue
      ? roundNullable(projection?.appliedAverage, 2)
      : null,
    projectedGames: finiteNumber(projection?.stats?.[sport.gamesPlayedStatId]),
    // Before kickoff ESPN sends an actuals row of 0; that is "not played yet", not a score.
    actualTotal: hasActualProduction
      ? roundNullable(actual?.appliedTotal, 2)
      : null,
    actualAverage: hasActualProduction
      ? roundNullable(actual?.appliedAverage, 2)
      : null,
    actualGames: hasActualProduction
      ? finiteNumber(actualStatMap?.[sport.gamesPlayedStatId])
      : null,
    draftRank: {
      ppr: finiteNumber(player?.draftRanksByRankType?.PPR?.rank),
      standard: finiteNumber(player?.draftRanksByRankType?.STANDARD?.rank),
    },
    positionalRanking: finiteNumber(
      rawEntry?.ratings?.["0"]?.positionalRanking,
    ),
    keyStats: {
      projected: hasProjectionValue
        ? extractKeyStats(position, projection?.stats || {}, sport)
        : null,
      actual: extractKeyStats(position, actualStatMap, sport),
    },
    rawStats: {
      projected: projection?.stats || {},
      actual: actualStatMap,
      last15: last15?.stats || {},
    },
    // Every position the player can fill (ESPN's eligibleSlots, real positions only).
    eligiblePositions: eligiblePositions(player?.eligibleSlots, sport, position),
    weeklySplits: normalizeWeeklySplits(stats, seasonId, sport),
  };
}

function normalizePlayerList(rawEntries = [], options = {}) {
  if (!Array.isArray(rawEntries)) {
    return [];
  }

  const normalized = [];

  for (const rawEntry of rawEntries) {
    // One malformed entry must not sink the whole pool.
    try {
      const player = normalizePlayer(rawEntry, options);
      if (player) {
        normalized.push(player);
      }
    } catch (_error) {
      continue;
    }
  }

  return normalized;
}

module.exports = {
  finiteNumber,
  roundNullable,
  POSITION_BY_ID,
  FLEX_POSITIONS,
  STAT_IDS,
  STAT_GROUPS_BY_POSITION,
  ADP_PLACEHOLDER_FLOOR,
  resolvePosition,
  isPlaceholderAdp,
  findStatEntry,
  extractKeyStats,
  normalizePlayer,
  eligiblePositions,
  normalizePlayerList,
};
