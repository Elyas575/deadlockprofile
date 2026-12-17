/* Deadlock API adapter. Keep endpoint paths here so the data provider can be replaced later. */
window.DeadlockAPI = (() => {
  const BASE = String(window.DEADLOCK_API_BASE || "https://api.deadlock-api.com").replace(/\/+$/, "");
  const timeoutMs = 15000;
  const CACHE_PREFIX = "deadlock-api-cache:v1:";
  const MAX_MEMORY_CACHE_ENTRIES = 200;
  const MAX_PERSISTED_CACHE_ENTRIES = 100;
  const MAX_PERSISTED_CACHE_BYTES = 2 * 1024 * 1024;
  const MAX_PERSISTED_ENTRY_BYTES = 512 * 1024;
  const CACHE_MISS = Symbol("cache miss");
  const memoryCache = new Map();
  const inFlight = new Map();
  let persistentStorage = null;
  try {
    persistentStorage = window.localStorage;
  } catch (error) {
    console.warn("Persistent API caching is unavailable; using in-memory caching.", error);
  }

  function cacheTtlMs(path) {
    const pathname = path.split("?", 1)[0];
    if (pathname.startsWith("/v1/assets/")) return 24 * 60 * 60 * 1000;
    if (pathname === "/v1/matches/active") return 15 * 1000;
    if (/^\/v1\/matches\/\d+\/metadata$/.test(pathname)) return 30 * 60 * 1000;
    if (pathname.includes("/match-history")) return 5 * 60 * 1000;
    if (pathname.includes("steam-search")) return 60 * 1000;
    if (pathname.startsWith("/v1/players/steam")) return 30 * 60 * 1000;
    if (pathname.includes("/rank/distribution")) return 15 * 60 * 1000;
    if (pathname.includes("/rank") || pathname.includes("/region")) return 15 * 60 * 1000;
    if (pathname.includes("hero-stats")) return 10 * 60 * 1000;
    if (pathname.includes("/leaderboard/")) return 5 * 60 * 1000;
    if (pathname.includes("/analytics/")) return 10 * 60 * 1000;
    if (pathname.includes("/builds/")) return 30 * 60 * 1000;
    return 60 * 1000;
  }

  function cacheKey(path) {
    const baseUrl = window.location?.href || "https://deadlockprofile.com/";
    const url = new URL(`${BASE}${path}`, baseUrl);
    const accountIds = url.searchParams.getAll("account_ids").sort();
    if (accountIds.length) {
      url.searchParams.delete("account_ids");
      for (const id of accountIds) url.searchParams.append("account_ids", id);
    }
    url.searchParams.sort();
    return `${url.origin}${url.pathname}${url.search}`;
  }

  function readCache(key, now) {
    const cached = memoryCache.get(key);
    if (cached) {
      if (cached.expiresAt > now) return cached.data;
      memoryCache.delete(key);
    }
    if (!persistentStorage) return CACHE_MISS;

    const storageKey = CACHE_PREFIX + encodeURIComponent(key);
    try {
      const serialized = persistentStorage.getItem(storageKey);
      if (!serialized) return CACHE_MISS;
      const entry = JSON.parse(serialized);
      if (!entry || !Number.isFinite(entry.expiresAt) || entry.expiresAt <= now || !("data" in entry)) {
        persistentStorage.removeItem(storageKey);
        return CACHE_MISS;
      }
      memoryCache.set(key, entry);
      return entry.data;
    } catch (error) {
      console.warn("Could not read the persistent API cache; disabling it for this page.", error);
      persistentStorage = null;
      return CACHE_MISS;
    }
  }

  function persistCache(key, entry) {
    if (!persistentStorage) return;
    const storageKey = CACHE_PREFIX + encodeURIComponent(key);
    const serialized = JSON.stringify({ ...entry, storedAt: Date.now() });
    const bytes = serialized.length * 2;
    if (bytes > MAX_PERSISTED_ENTRY_BYTES) return;

    try {
      const existing = [];
      const expiredKeys = [];
      for (let index = 0; index < persistentStorage.length; index += 1) {
        const existingKey = persistentStorage.key(index);
        if (!existingKey?.startsWith(CACHE_PREFIX) || existingKey === storageKey) continue;
        const value = persistentStorage.getItem(existingKey);
        try {
          const cached = JSON.parse(value);
          if (!Number.isFinite(cached.expiresAt) || cached.expiresAt <= Date.now()) {
            expiredKeys.push(existingKey);
          } else {
            existing.push({ key: existingKey, storedAt: Number(cached.storedAt) || 0, bytes: value.length * 2 });
          }
        } catch {
          expiredKeys.push(existingKey);
        }
      }
      for (const expiredKey of expiredKeys) persistentStorage.removeItem(expiredKey);

      let totalBytes = existing.reduce((total, item) => total + item.bytes, bytes);
      while (existing.length >= MAX_PERSISTED_CACHE_ENTRIES || totalBytes > MAX_PERSISTED_CACHE_BYTES) {
        existing.sort((a, b) => a.storedAt - b.storedAt);
        const oldest = existing.shift();
        if (!oldest) break;
        persistentStorage.removeItem(oldest.key);
        totalBytes -= oldest.bytes;
      }
      persistentStorage.setItem(storageKey, serialized);
    } catch (error) {
      console.warn("Could not write the persistent API cache; disabling it for this page.", error);
      persistentStorage = null;
    }
  }

  function writeCache(key, data, ttl) {
    const entry = { data, expiresAt: Date.now() + ttl };
    memoryCache.set(key, entry);
    if (memoryCache.size > MAX_MEMORY_CACHE_ENTRIES) {
      memoryCache.delete(memoryCache.keys().next().value);
    }
    persistCache(key, entry);
  }

  async function fetchJson(path) {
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

  async function request(path) {
    const ttl = cacheTtlMs(path);
    const key = cacheKey(path);
    const cached = readCache(key, Date.now());
    if (cached !== CACHE_MISS) return cached;

    const pending = inFlight.get(key);
    if (pending) return pending;

    const requestPromise = fetchJson(path).then(data => {
      if (ttl > 0) writeCache(key, data, ttl);
      return data;
    }).finally(() => {
      if (inFlight.get(key) === requestPromise) inFlight.delete(key);
    });
    inFlight.set(key, requestPromise);
    return requestPromise;
  }

  const encoded = value => encodeURIComponent(String(value).trim());
  const query = values => new URLSearchParams(values).toString();
  const accountIdsQuery = ids => [...new Set(ids.map(String))].sort().map(id => `account_ids=${encoded(id)}`).join("&");
  return {
    base: BASE,
    health: () => request("/"),
    searchPlayers: name => request(`/v1/players/steam-search?${query({ search_query: name, limit: 8, min_matches_played_last_30d: 0 })}`),
    playerSteam: id => request(`/v1/players/steam?account_ids=${encoded(id)}`),
    playerSteams: ids => request(`/v1/players/steam?${accountIdsQuery(ids)}`),
    playerMatches: id => request(`/v1/players/${encoded(id)}/match-history`),
    matchMetadata: id => request(`/v1/matches/${encoded(id)}/metadata`),
    activeMatches: () => request("/v1/matches/active"),
    playerRank: id => request(`/v1/players/${encoded(id)}/rank`),
    playerRanks: ids => request(`/v1/players/rank?${accountIdsQuery(ids)}`),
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
