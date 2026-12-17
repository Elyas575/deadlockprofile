/* Deadlock API adapter. Keep endpoint paths here so the data provider can be replaced later. */
window.DeadlockAPI = (() => {
  const BASE = String(window.DEADLOCK_API_BASE || "https://api.deadlock-api.com").replace(/\/+$/, "");
  const timeoutMs = 15000;

  async function request(path) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(`${BASE}${path}`, {
        signal: controller.signal,
        headers: { Accept: "application/json" }
      });
      if (!response.ok) {
        const detail = await response.text();
        const retryAfter = response.headers.get("Retry-After");
        const retryMessage = retryAfter ? ` Retry after ${retryAfter} seconds.` : "";
        throw new Error(`API returned ${response.status}${detail ? `: ${detail.slice(0, 160)}` : ""}.${retryMessage}`);
      }
      return await response.json();
    } catch (error) {
      if (error.name === "AbortError") throw new Error("The API request timed out. Please try again.");
      if (error instanceof TypeError) throw new Error("Could not reach the API. This may be a network issue, CORS restriction, or missing API proxy in the deployment.");
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  const encoded = value => encodeURIComponent(String(value).trim());
  const query = values => new URLSearchParams(values).toString();
  return {
    base: BASE,
    health: () => request("/"),
    searchPlayers: name => request(`/v1/players/steam-search?${query({ search_query: name, limit: 8, min_matches_played_last_30d: 0 })}`),
    playerSteam: id => request(`/v1/players/steam?account_ids=${encoded(id)}`),
    playerSteams: ids => request(`/v1/players/steam?${ids.map(id => `account_ids=${encoded(id)}`).join("&")}`),
    playerMatches: id => request(`/v1/players/${encoded(id)}/match-history`),
    matchMetadata: id => request(`/v1/matches/${encoded(id)}/metadata`),
    activeMatches: () => request("/v1/matches/active"),
    playerRank: id => request(`/v1/players/${encoded(id)}/rank`),
    playerRanks: ids => request(`/v1/players/rank?${ids.map(id => `account_ids=${encoded(id)}`).join("&")}`),
    playerRegion: id => request(`/v1/players/${encoded(id)}/region`),
    rankAssets: () => request("/v1/assets/ranks"),
    heroStats: id => request(`/v1/players/hero-stats?account_ids=${encoded(id)}`),
    heroAssets: () => request("/v1/assets/heroes?language=english"),
    itemAssets: () => request("/v1/assets/items"),
    heroLeaderboard: (region, heroId) => request(`/v1/leaderboard/${encoded(region)}/${encoded(heroId)}`),
    heroBuildStats: heroId => request(`/v1/analytics/hero-build-stats/${encoded(heroId)}`),
    buildDetail: (heroId, buildId) => request(`/v1/builds/${encoded(heroId)}/${encoded(buildId)}`),
    rankDistribution: () => request("/v1/players/rank/distribution"),
    leaderboard: region => request(`/v1/leaderboard/${encoded(region || "Europe")}`)
  };
})();
