const express = require("express");
const asyncHandler = require("../utils/asyncHandler");
const { requireAuth } = require("../middleware/auth");
const { dbReady } = require("../config/db");
const c = require("../controllers/os.controller");
const g = require("../controllers/gifting.controller");
const st = require("../controllers/style.controller");
const ev = require("../controllers/events.controller");
const fd = require("../controllers/food.controller");
const pu = require("../controllers/push.controller");

const router = express.Router();

// The personal OS needs its database; say so plainly instead of hanging.
router.use((req, res, next) => {
  if (!dbReady()) return res.status(503).json({ success: false, error: { message: "The personal OS database isn't connected (MONGODB_URI)." } });
  return next();
});

router.post("/auth/login", asyncHandler(c.login));
// Push: the runner (outside pinger, secret key) and notification buttons (action token) don't use the sign-in token.
router.all("/push/run", asyncHandler(pu.run));
router.post("/push/action", asyncHandler(pu.action));
router.use(requireAuth);
router.get("/auth/me", asyncHandler(c.me));
router.post("/auth/password", asyncHandler(c.changePassword));

router.get("/framework", c.framework);
router.get("/today", asyncHandler(c.today));

router.get("/goals", asyncHandler(c.listGoals));
router.post("/goals", asyncHandler(c.createGoal));
router.patch("/goals/:id", asyncHandler(c.updateGoal));
router.delete("/goals/:id", asyncHandler(c.deleteGoal));
router.post("/goals/:id/close", asyncHandler(c.closeGoal));

router.get("/logs", asyncHandler(c.listLogs));
router.post("/logs", asyncHandler(c.createLog));
router.delete("/logs/:id", asyncHandler(c.deleteLog));

router.get("/review", asyncHandler(c.getReview));
router.post("/review", asyncHandler(c.saveReview));

// Gifting
const bass = require("../controllers/bass.controller");
router.get("/bass", asyncHandler(bass.overview));
router.patch("/bass", asyncHandler(bass.settings));
router.post("/bass/attempt", asyncHandler(bass.attempt));
router.post("/bass/practice", asyncHandler(bass.practice));

// Trading desk: ideas and tracking only; it never places trades.
const tr = require("../controllers/trading.controller");
router.get("/trading", asyncHandler(tr.overview));
router.post("/trading/scan", asyncHandler(tr.scanNow));
router.get("/trading/symbol/:symbol", asyncHandler(tr.lookup));
router.get("/trading/discover", asyncHandler(tr.discover));
router.patch("/trading/settings", asyncHandler(tr.updateSettings));
router.post("/trading/watchlist", asyncHandler(tr.addSymbol));
router.delete("/trading/watchlist/:symbol", asyncHandler(tr.removeSymbol));
router.post("/trading/plays", asyncHandler(tr.addPlay));
router.post("/trading/plays/refresh", asyncHandler(tr.refresh));
router.patch("/trading/plays/:id", asyncHandler(tr.updatePlay));
router.delete("/trading/plays/:id", asyncHandler(tr.deletePlay));

// Sports bets: ideas from ESPN's lines and a tracker; it never places bets.
const sp = require("../controllers/sports.controller");
router.get("/sports/board", asyncHandler(sp.board));
router.get("/sports/futures", asyncHandler(sp.futures));
router.get("/sports/props", asyncHandler(sp.props));
router.get("/sports/bets", asyncHandler(sp.bets));
router.post("/sports/bets", asyncHandler(sp.addBet));
router.patch("/sports/bets/:id", asyncHandler(sp.updateBet));
router.delete("/sports/bets/:id", asyncHandler(sp.deleteBet));
router.get("/gifting", asyncHandler(g.overview));
router.post("/gifting/people", asyncHandler(g.createPerson));
router.patch("/gifting/people/:id", asyncHandler(g.updatePerson));
router.delete("/gifting/people/:id", asyncHandler(g.deletePerson));
router.post("/gifting/people/:id/gifts", asyncHandler(g.logGift));
router.delete("/gifting/people/:id/gifts/:giftId", asyncHandler(g.deleteGift));
router.post("/gifting/plans/preview", asyncHandler(g.previewPlan));
router.post("/gifting/plans", asyncHandler(g.createPlan));
router.patch("/gifting/plans/:id", asyncHandler(g.updatePlan));
router.delete("/gifting/plans/:id", asyncHandler(g.deletePlan));
router.post("/gifting/link-preview", asyncHandler(g.linkPreview));
router.get("/gifting/care", asyncHandler(g.careOverview));
router.patch("/gifting/care", asyncHandler(g.updateCare));
router.post("/gifting/care/log", asyncHandler(g.addCareLog));
router.patch("/gifting/care/log/:id", asyncHandler(g.updateCareLog));
router.delete("/gifting/care/log/:id", asyncHandler(g.deleteCareLog));
router.post("/gifting/ideas", asyncHandler(g.createIdea));
router.patch("/gifting/ideas/:id", asyncHandler(g.updateIdea));
router.delete("/gifting/ideas/:id", asyncHandler(g.deleteIdea));

// Style
router.get("/style", asyncHandler(st.overview));
router.post("/style/suggest", asyncHandler(st.suggest));
router.put("/style/profile", asyncHandler(st.saveProfile));
router.post("/style/wardrobe", asyncHandler(st.addItem));
router.patch("/style/wardrobe/:id", asyncHandler(st.updateItem));
router.delete("/style/wardrobe/:id", asyncHandler(st.deleteItem));
router.post("/style/worn", asyncHandler(st.logOutfit));
router.delete("/style/worn/:id", asyncHandler(st.deleteLog));
router.post("/style/shop", asyncHandler(st.addShop));
router.patch("/style/shop/:id", asyncHandler(st.updateShop));
router.delete("/style/shop/:id", asyncHandler(st.deleteShop));

// Events & concerts
router.get("/events", asyncHandler(ev.overview));
router.put("/events/settings", asyncHandler(ev.saveSettings));
router.get("/events/search", asyncHandler(ev.searchAttractions));
router.post("/events/follows", asyncHandler(ev.follow));
router.delete("/events/follows/:id", asyncHandler(ev.unfollow));
router.get("/events/following", asyncHandler(ev.following));
router.get("/events/nearby", asyncHandler(ev.nearby));
router.post("/events/saved", asyncHandler(ev.save));
router.patch("/events/saved/:id", asyncHandler(ev.updateSaved));
router.delete("/events/saved/:id", asyncHandler(ev.removeSaved));

// Food
router.get("/food", asyncHandler(fd.overview));
router.post("/food/suggest", asyncHandler(fd.suggest));
router.put("/food/settings", asyncHandler(fd.saveSettings));
router.post("/food/vote", asyncHandler(fd.vote));
router.post("/food/ate", asyncHandler(fd.ate));
router.delete("/food/ate/:id", asyncHandler(fd.unate));
router.post("/food/plan/preview", asyncHandler(fd.previewPlan));
router.post("/food/plan", asyncHandler(fd.savePlan));
router.patch("/food/plan/:id", asyncHandler(fd.tickGrocery));
router.delete("/food/plan/:id", asyncHandler(fd.deletePlan));
router.post("/food/meals", asyncHandler(fd.addMeal));
router.delete("/food/meals/:id", asyncHandler(fd.deleteMeal));

// NFL fantasy: your league, every team's roster, and the matchup report
const fl = require("../controllers/fantasyLeague.controller");
router.get("/fantasy-leagues", asyncHandler(fl.list));
router.post("/fantasy-leagues", asyncHandler(fl.create));
router.get("/fantasy-leagues/:id", asyncHandler(fl.get));
router.patch("/fantasy-leagues/:id", asyncHandler(fl.update));
router.delete("/fantasy-leagues/:id", asyncHandler(fl.remove));
router.post("/fantasy-leagues/:id/teams", asyncHandler(fl.addTeam));
router.patch("/fantasy-leagues/:id/teams/:teamId", asyncHandler(fl.updateTeam));
router.delete("/fantasy-leagues/:id/teams/:teamId", asyncHandler(fl.removeTeam));
router.put("/fantasy-leagues/:id/schedule", asyncHandler(fl.setOpponent));
router.put("/fantasy-leagues/:id/scores", asyncHandler(fl.saveScore));
router.put("/fantasy-leagues/:id/standings", asyncHandler(fl.saveStandings));
router.post("/fantasy-leagues/:id/standings/read", asyncHandler(fl.readStandings));
router.get("/fantasy-leagues/:id/players", asyncHandler(fl.players));
router.get("/fantasy-leagues/:id/matchup", asyncHandler(fl.matchup));

// Money: banks through Plaid (read-only), the budget, history and savings pools
const mo = require("../controllers/money.controller");
router.get("/money/status", asyncHandler(mo.status));
router.post("/money/link-token", asyncHandler(mo.linkToken));
router.post("/money/exchange", asyncHandler(mo.exchange));
router.post("/money/sync", asyncHandler(mo.sync));
router.delete("/money/banks/:id", asyncHandler(mo.removeBank));
router.patch("/money/accounts/:accountId", asyncHandler(mo.updateAccount));
router.get("/money/overview", asyncHandler(mo.overview));
router.get("/money/transactions", asyncHandler(mo.transactions));
router.patch("/money/transactions/:txnId", asyncHandler(mo.updateTransaction));
router.get("/money/rules", asyncHandler(mo.rules));
router.delete("/money/rules/:id", asyncHandler(mo.removeRule));
router.put("/money/budget", asyncHandler(mo.saveBudget));
router.get("/money/plan", asyncHandler(mo.plan));
router.put("/money/plan", asyncHandler(mo.savePlan));
router.post("/money/pools", asyncHandler(mo.createPool));
router.post("/money/pools/starter", asyncHandler(mo.starterPools));
router.post("/money/pools/fund", asyncHandler(mo.fundPools));
router.post("/money/pools/move", asyncHandler(mo.movePools));
router.patch("/money/pools/:id", asyncHandler(mo.updatePool));
router.delete("/money/pools/:id", asyncHandler(mo.removePool));
router.get("/money/pools/:id/entries", asyncHandler(mo.poolEntries));
router.post("/money/pools/:id/entries", asyncHandler(mo.addEntry));
router.delete("/money/pools/:id/entries/:entryId", asyncHandler(mo.removeEntry));

// NBA fantasy: your league, rosters (pasted from ESPN), standings, and the weekly matchup report
const nl = require("../controllers/nbaLeague.controller");
router.get("/nba-leagues", asyncHandler(nl.list));
router.post("/nba-leagues", asyncHandler(nl.create));
router.get("/nba-leagues/:id", asyncHandler(nl.get));
router.patch("/nba-leagues/:id", asyncHandler(nl.update));
router.delete("/nba-leagues/:id", asyncHandler(nl.remove));
router.post("/nba-leagues/:id/teams", asyncHandler(nl.addTeam));
router.patch("/nba-leagues/:id/teams/:teamId", asyncHandler(nl.updateTeam));
router.delete("/nba-leagues/:id/teams/:teamId", asyncHandler(nl.removeTeam));
router.post("/nba-leagues/:id/rosters/read", asyncHandler(nl.readRosters));
router.post("/nba-leagues/:id/standings/read", asyncHandler(nl.readStandings));
router.get("/nba-leagues/:id/players", asyncHandler(nl.players));
router.put("/nba-leagues/:id/week", asyncHandler(nl.saveWeek));
router.get("/nba-leagues/:id/matchup", asyncHandler(nl.matchup));

// Push notifications
router.get("/push/key", asyncHandler(pu.key));
router.post("/push/subscribe", asyncHandler(pu.subscribe));
router.get("/push/devices", asyncHandler(pu.devices));
router.delete("/push/devices/:id", asyncHandler(pu.removeDevice));
router.get("/push/settings", asyncHandler(pu.getSettings));
router.put("/push/settings", asyncHandler(pu.saveSettings));
router.post("/push/test", asyncHandler(pu.test));

module.exports = router;
