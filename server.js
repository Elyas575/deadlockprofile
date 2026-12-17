"use strict";

const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { URL } = require("node:url");

const DEFAULT_API_ORIGIN = "https://api.deadlock-api.com";
const REQUESTS_PER_MINUTE = 120;
const RATE_WINDOW_MS = 60_000;
const MAX_CACHE_ENTRIES = 1000;
const MAX_QUEUED_UPSTREAM = 24;
const UPSTREAM_INTERVAL_MS = 300;
const UPSTREAM_TIMEOUT_MS = 20_000;
const MAX_RESPONSE_BYTES = 20 * 1024 * 1024;
const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".webp": "image/webp"
};
const STATIC_ROOT_FILES = new Set(["index.html", "deadlock-profile-homepage.html", "robots.txt", "sitemap.xml"]);
const ROUTE_DIRECTORIES = new Set(["Heroes", "Top-Builds", "Live-Matches", "Statistics", "Leaderboards"]);
const STATIC_DIRECTORIES = new Set(["css", "js", "images", ...ROUTE_DIRECTORIES]);

function cacheTtlMs(pathname) {
  if (pathname.startsWith("/v1/assets/")) return 24 * 60 * 60 * 1000;
  if (pathname === "/v1/matches/active") return 15 * 1000;
  if (/^\/v1\/matches\/\d+\/metadata$/.test(pathname)) return 30 * 60 * 1000;
  if (pathname.includes("/match-history")) return 5 * 60 * 1000;
  if (pathname.includes("steam-search")) return 60 * 1000;
  if (pathname === "/v1/players/steam") return 30 * 60 * 1000;
  if (pathname.includes("/rank/distribution")) return 15 * 60 * 1000;
  if (pathname.includes("/rank") || pathname.includes("/region")) return 15 * 60 * 1000;
  if (pathname.includes("hero-stats")) return 10 * 60 * 1000;
  if (pathname.includes("/leaderboard/")) return 5 * 60 * 1000;
  if (pathname.includes("/analytics/")) return 10 * 60 * 1000;
  if (pathname.includes("/builds/")) return 30 * 60 * 1000;
  return 60 * 1000;
}

function createServer(options = {}) {
  const root = path.resolve(options.root || __dirname);
  const apiOrigin = new URL(options.apiOrigin || process.env.DEADLOCK_API_ORIGIN || DEFAULT_API_ORIGIN);
  if (!["http:", "https:"].includes(apiOrigin.protocol)) {
    throw new Error("DEADLOCK_API_ORIGIN must use HTTP or HTTPS.");
  }

  const cache = new Map();
  const cooldowns = new Map();
  const inFlight = new Map();
  const rateLimits = new Map();
  const requestLimit = options.requestsPerMinute || REQUESTS_PER_MINUTE;
  const maxQueuedUpstream = options.maxQueuedUpstream || MAX_QUEUED_UPSTREAM;
  const upstreamIntervalMs = options.upstreamIntervalMs ?? UPSTREAM_INTERVAL_MS;
  const fetchImpl = options.fetch || globalThis.fetch;
  let upstreamQueue = Promise.resolve();
  let queuedUpstream = 0;
  let nextUpstreamAt = 0;

  if (typeof fetchImpl !== "function") {
    throw new Error("Node.js with global fetch support is required (Node 18 or newer).");
  }

  function clientIp(request) {
    if (process.env.TRUST_PROXY === "1") {
      const forwarded = request.headers["x-forwarded-for"];
      if (typeof forwarded === "string" && forwarded.trim()) {
        return forwarded.split(",")[0].trim();
      }
    }
    return request.socket.remoteAddress || "unknown";
  }

  function consumeRateLimit(ip) {
    const now = Date.now();
    let bucket = rateLimits.get(ip);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + RATE_WINDOW_MS };
      rateLimits.set(ip, bucket);
    }
    bucket.count += 1;
    if (rateLimits.size > 5000) {
      for (const [key, value] of rateLimits) {
        if (value.resetAt <= now) rateLimits.delete(key);
      }
    }
    return {
      allowed: bucket.count <= requestLimit,
      remaining: Math.max(0, requestLimit - bucket.count),
      retryAfter: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000))
    };
  }

  function enqueueUpstream(url) {
    if (queuedUpstream >= maxQueuedUpstream) {
      const error = new Error("The API proxy queue is busy. Please retry shortly.");
      error.status = 503;
      error.retryAfter = "2";
      return Promise.reject(error);
    }

    queuedUpstream += 1;
    const task = upstreamQueue.then(async () => {
      queuedUpstream -= 1;
      const delay = Math.max(0, nextUpstreamAt - Date.now());
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
      try {
        const response = await fetchImpl(url, {
          method: "GET",
          headers: { Accept: "application/json" },
          signal: controller.signal
        });
        const body = Buffer.from(await response.arrayBuffer());
        if (body.length > MAX_RESPONSE_BYTES) {
          return {
            status: 502,
            contentType: "application/json; charset=utf-8",
            body: Buffer.from(JSON.stringify({ error: "The upstream response exceeded the proxy size limit." }))
          };
        }
        return {
          status: response.status,
          contentType: response.headers.get("content-type") || "application/json; charset=utf-8",
          retryAfter: response.headers.get("retry-after"),
          body
        };
      } catch (error) {
        const message = error.name === "AbortError"
          ? "The upstream API request timed out."
          : "The upstream API could not be reached.";
        return {
          status: 502,
          contentType: "application/json; charset=utf-8",
          body: Buffer.from(JSON.stringify({ error: message }))
        };
      } finally {
        clearTimeout(timeout);
        nextUpstreamAt = Date.now() + upstreamIntervalMs;
      }
    });
    upstreamQueue = task.then(() => undefined, () => undefined);
    return task;
  }

  function sendApiResponse(response, result, cacheStatus, ttl, rateInfo) {
    const headers = {
      "Cache-Control": result.status >= 200 && result.status < 300
        ? `public, max-age=${Math.floor(ttl / 1000)}`
        : "no-store",
      "Content-Type": result.contentType,
      "X-API-Cache": cacheStatus,
      "X-RateLimit-Limit": String(requestLimit),
      "X-RateLimit-Remaining": String(rateInfo.remaining),
      "X-Content-Type-Options": "nosniff"
    };
    if (result.retryAfter) headers["Retry-After"] = result.retryAfter;
    response.writeHead(result.status, headers);
    response.end(result.body);
  }

  function rememberCooldown(key, result) {
    if (result.status !== 503 && result.status !== 504) return;
    let delayMs = Number(result.retryAfter) * 1000;
    if (!Number.isFinite(delayMs) || delayMs <= 0) {
      const retryDate = Date.parse(result.retryAfter || "");
      delayMs = Number.isFinite(retryDate) ? retryDate - Date.now() : 0;
    }
    if (result.status === 504 && delayMs <= 0) delayMs = 3 * 60 * 1000;
    if (delayMs <= 0) return;
    cooldowns.set(key, { result, expiresAt: Date.now() + delayMs });
    if (cooldowns.size > MAX_CACHE_ENTRIES) {
      cooldowns.delete(cooldowns.keys().next().value);
    }
  }

  async function handleApi(request, response, requestUrl) {
    if (request.method !== "GET") {
      response.writeHead(405, { Allow: "GET", "Content-Type": "application/json; charset=utf-8" });
      response.end(JSON.stringify({ error: "Only GET requests are supported." }));
      return;
    }

    const rateInfo = consumeRateLimit(clientIp(request));
    if (!rateInfo.allowed) {
      response.writeHead(429, {
        "Cache-Control": "no-store",
        "Content-Type": "application/json; charset=utf-8",
        "Retry-After": String(rateInfo.retryAfter),
        "X-RateLimit-Limit": String(requestLimit),
        "X-RateLimit-Remaining": "0"
      });
      response.end(JSON.stringify({ error: "Too many API requests. Please retry after the indicated delay." }));
      return;
    }

    let apiPath;
    if (requestUrl.pathname === "/api/") {
      apiPath = "/";
    } else if (requestUrl.pathname.startsWith("/api/v1/")) {
      apiPath = requestUrl.pathname.slice("/api".length);
      let decodedPath;
      try {
        decodedPath = decodeURIComponent(apiPath);
      } catch {
        response.writeHead(400);
        response.end();
        return;
      }
      if (decodedPath !== apiPath || decodedPath.includes("\\") || decodedPath.split("/").includes("..")) {
        response.writeHead(400);
        response.end();
        return;
      }
    } else {
      response.writeHead(404);
      response.end();
      return;
    }

    const target = new URL(`${apiPath}${requestUrl.search}`, apiOrigin);
    const key = target.href;
    const ttl = cacheTtlMs(target.pathname);
    const now = Date.now();
    const cooldown = cooldowns.get(key);
    if (cooldown && cooldown.expiresAt > now) {
      const retryAfter = String(Math.max(1, Math.ceil((cooldown.expiresAt - now) / 1000)));
      sendApiResponse(response, { ...cooldown.result, retryAfter }, "BACKOFF", ttl, rateInfo);
      return;
    }
    if (cooldown) cooldowns.delete(key);
    const cached = cache.get(key);
    if (cached && cached.expiresAt > now) {
      sendApiResponse(response, cached.result, "HIT", ttl, rateInfo);
      return;
    }
    if (cached) cache.delete(key);

    let pending = inFlight.get(key);
    const cacheStatus = pending ? "COALESCED" : "MISS";
    if (!pending) {
      pending = enqueueUpstream(target);
      inFlight.set(key, pending);
    }

    try {
      const result = await pending;
      if (result.status >= 200 && result.status < 300) {
        cache.set(key, { result, expiresAt: Date.now() + ttl });
        if (cache.size > MAX_CACHE_ENTRIES) {
          cache.delete(cache.keys().next().value);
        }
      } else {
        rememberCooldown(key, result);
      }
      sendApiResponse(response, result, cacheStatus, ttl, rateInfo);
    } catch (error) {
      const status = error.status || 502;
      const result = {
        status,
        contentType: "application/json; charset=utf-8",
        retryAfter: error.retryAfter,
        body: Buffer.from(JSON.stringify({ error: error.message || "The API proxy failed." }))
      };
      rememberCooldown(key, result);
      sendApiResponse(response, result, "BYPASS", ttl, rateInfo);
    } finally {
      if (inFlight.get(key) === pending) inFlight.delete(key);
    }
  }

  function serveStatic(request, response, requestUrl) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405, { Allow: "GET, HEAD" });
      response.end();
      return;
    }

    let relativePath;
    try {
      relativePath = decodeURIComponent(requestUrl.pathname).replace(/^\/+/, "") || "index.html";
    } catch {
      response.writeHead(400);
      response.end();
      return;
    }

    const routeDirectory = relativePath.replace(/[\\/]+$/, "");
    if (ROUTE_DIRECTORIES.has(routeDirectory)) {
      relativePath = path.join(routeDirectory, "index.html");
    }

    const filePath = path.resolve(root, relativePath);
    const relative = path.relative(root, filePath);
    if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
      response.writeHead(403);
      response.end();
      return;
    }
    const [firstSegment] = relative.split(path.sep);
    if (!STATIC_ROOT_FILES.has(relative) && !STATIC_DIRECTORIES.has(firstSegment)) {
      response.writeHead(404);
      response.end();
      return;
    }

    fs.stat(filePath, (statError, stat) => {
      if (statError || !stat.isFile()) {
        response.writeHead(404);
        response.end("Not found");
        return;
      }
      const extension = path.extname(filePath).toLowerCase();
      const cacheControl = extension === ".html"
        ? "no-cache"
        : [".js", ".css"].includes(extension)
          ? "public, max-age=300"
          : "public, max-age=3600";
      response.writeHead(200, {
        "Cache-Control": cacheControl,
        "Content-Type": MIME_TYPES[extension] || "application/octet-stream",
        "X-Content-Type-Options": "nosniff"
      });
      if (request.method === "HEAD") {
        response.end();
        return;
      }
      fs.createReadStream(filePath).pipe(response);
    });
  }

  return http.createServer((request, response) => {
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    response.setHeader("X-Frame-Options", "DENY");

    let requestUrl;
    try {
      if ((request.url || "").length > 8192) {
        response.writeHead(414);
        response.end();
        return;
      }
      requestUrl = new URL(request.url || "/", "http://localhost");
    } catch {
      response.writeHead(400);
      response.end();
      return;
    }

    if (requestUrl.pathname === "/js/api-config.js") {
      response.writeHead(200, {
        "Cache-Control": "no-store",
        "Content-Type": "text/javascript; charset=utf-8"
      });
      response.end('window.DEADLOCK_API_BASE = "/api";\n');
      return;
    }
    if (requestUrl.pathname === "/api" || requestUrl.pathname.startsWith("/api/")) {
      handleApi(request, response, requestUrl);
      return;
    }
    serveStatic(request, response, requestUrl);
  });
}

if (require.main === module) {
  const server = createServer();
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || "0.0.0.0";
  server.listen(port, host, () => {
    console.log(`Deadlock Profile running at http://${host}:${port}`);
  });
}

module.exports = { createServer };
