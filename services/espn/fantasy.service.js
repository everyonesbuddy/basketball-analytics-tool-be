const axios = require("axios");
const { endpoints } = require("../../config/nflEndpoints");
const { getSport } = require("../../config/fantasySports");

const DEFAULT_TIMEOUT_MS = 20000;

const client = axios.create({
  timeout: DEFAULT_TIMEOUT_MS,
  // fantasy.espn.com redirects to an HTML page; following it would yield a 200
  // with a string body that looks like "player has no data" downstream.
  maxRedirects: 0,
  headers: {
    Accept: "application/json",
    "User-Agent": "basketball-analytics-tool-be/1.0",
    "X-Fantasy-Source": "kona",
    "X-Fantasy-Platform": "kona-PROD",
  },
});

function upstreamError(message, statusCode, url) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.isUpstreamError = true;
  error.url = url;
  return error;
}

function buildPlayerFilter(options = {}) {
  const { limit = 1000, sortValue = "PPR" } = options;

  return {
    players: {
      limit,
      sortDraftRanks: {
        sortPriority: 100,
        sortAsc: true,
        value: sortValue,
      },
    },
  };
}

async function fetchFantasyPlayers(year, scoringId, filter, sportKey = "nfl") {
  const sport = getSport(sportKey);
  const url = endpoints.fantasyPlayers(year, scoringId, sport.gameKey);
  const appliedFilter = filter || buildPlayerFilter();

  let response;
  try {
    response = await client.get(url, {
      params: { view: "kona_player_info" },
      headers: { "X-Fantasy-Filter": JSON.stringify(appliedFilter) },
    });
  } catch (error) {
    if (error.response) {
      throw upstreamError(
        `ESPN fantasy request failed (${error.response.status}) for ${url}`,
        error.response.status,
        url,
      );
    }

    throw upstreamError(
      `ESPN fantasy request error for ${url}: ${error.message}`,
      502,
      url,
    );
  }

  if (response.status >= 300 && response.status < 400) {
    throw upstreamError(
      `ESPN fantasy endpoint redirected (${response.status}) to ${response.headers?.location || "unknown"} for ${url}; the reads host may have moved`,
      502,
      url,
    );
  }

  const payload = response.data;

  if (
    typeof payload === "string" ||
    payload === null ||
    typeof payload !== "object"
  ) {
    throw upstreamError(
      `ESPN fantasy returned a non-JSON body for ${url}`,
      502,
      url,
    );
  }

  if (!Array.isArray(payload.players)) {
    throw upstreamError(
      `ESPN fantasy response missing players array for ${url}`,
      502,
      url,
    );
  }

  return payload;
}

/**
 * The NFL schedule by fantasy week: for each pro team, its bye week and the
 * weeks it plays (ESPN's proTeamSchedules view). Kept for 12 hours.
 */
const scheduleCache = new Map();
async function fetchProTeamSchedules(season) {
  const hit = scheduleCache.get(season);
  if (hit && Date.now() - hit.at < 12 * 60 * 60 * 1000) return hit.data;
  const url = `${endpoints.fantasyGame("ffl")}/seasons/${season}`;
  let response;
  try {
    response = await client.get(url, { params: { view: "proTeamSchedules_wl" } });
  } catch (error) {
    throw upstreamError(`ESPN schedule request failed for ${url}: ${error.message}`, error.response?.status || 502, url);
  }
  const teams = response.data?.settings?.proTeams;
  if (!Array.isArray(teams)) throw upstreamError(`ESPN schedule response missing proTeams for ${url}`, 502, url);
  const data = teams
    .filter((t) => Number(t.id) > 0)
    .map((t) => ({
      proTeamId: Number(t.id),
      abbrev: t.abbrev || "",
      byeWeek: Number(t.byeWeek) || null,
      weeks: Object.keys(t.proGamesByScoringPeriod || {}).map(Number).filter(Number.isFinite),
    }));
  scheduleCache.set(season, { at: Date.now(), data });
  return data;
}

function describeScoring(scoringId, sportKey = "nfl") {
  return getSport(sportKey).scoring.labels[scoringId] || String(scoringId);
}

module.exports = {
  fetchFantasyPlayers,
  fetchProTeamSchedules,
  buildPlayerFilter,
  describeScoring,
};
