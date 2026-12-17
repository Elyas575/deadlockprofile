"use strict";

const assert = require("node:assert/strict");
const http = require("node:http");
const test = require("node:test");
const { createServer } = require("../server");

function listen(server) {
  return new Promise(resolve => {
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });
}

function close(server) {
  return new Promise(resolve => {
    if (!server.listening) {
      resolve();
      return;
    }
    server.close(resolve);
    if (typeof server.closeAllConnections === "function") server.closeAllConnections();
  });
}

async function startProxy(t, upstreamHandler, options = {}) {
  const upstream = http.createServer(upstreamHandler);
  const upstreamPort = await listen(upstream);
  const proxy = createServer({
    apiOrigin: `http://127.0.0.1:${upstreamPort}`,
    upstreamIntervalMs: 0,
    ...options
  });
  const proxyPort = await listen(proxy);
  t.after(async () => {
    await Promise.all([close(proxy), close(upstream)]);
  });
  return `http://127.0.0.1:${proxyPort}`;
}

test("coalesces concurrent identical requests and caches successful responses", async t => {
  let upstreamRequests = 0;
  const base = await startProxy(t, (_request, response) => {
    upstreamRequests += 1;
    setTimeout(() => {
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify({ requests: upstreamRequests }));
    }, 20);
  });

  const url = `${base}/api/v1/players/rank/distribution`;
  const responses = await Promise.all([fetch(url), fetch(url)]);
  const cacheStates = responses.map(response => response.headers.get("x-api-cache")).sort();
  assert.deepEqual(cacheStates, ["COALESCED", "MISS"]);
  assert.equal(upstreamRequests, 1);
  assert.deepEqual(await responses[0].json(), await responses[1].json());

  const cached = await fetch(url);
  assert.equal(cached.headers.get("x-api-cache"), "HIT");
  assert.equal(upstreamRequests, 1);
});

test("caches the active match feed for a short live-data window", async t => {
  let upstreamRequests = 0;
  const base = await startProxy(t, (_request, response) => {
    upstreamRequests += 1;
    response.setHeader("Content-Type", "application/json");
    response.end("[]");
  });
  const url = `${base}/api/v1/matches/active`;

  const first = await fetch(url);
  assert.equal(first.headers.get("cache-control"), "public, max-age=15");
  assert.equal(first.headers.get("x-api-cache"), "MISS");
  const cached = await fetch(url);
  assert.equal(cached.headers.get("x-api-cache"), "HIT");
  assert.equal(upstreamRequests, 1);
});

test("caches match metadata for thirty minutes", async t => {
  const base = await startProxy(t, (_request, response) => {
    response.setHeader("Content-Type", "application/json");
    response.end('{"match_info":{}}');
  });
  const response = await fetch(`${base}/api/v1/matches/155456129/metadata`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "public, max-age=1800");
});

test("serializes uncached upstream requests", async t => {
  let activeRequests = 0;
  let maxActiveRequests = 0;
  const base = await startProxy(t, (_request, response) => {
    activeRequests += 1;
    maxActiveRequests = Math.max(maxActiveRequests, activeRequests);
    setTimeout(() => {
      activeRequests -= 1;
      response.setHeader("Content-Type", "application/json");
      response.end("[]");
    }, 20);
  });

  await Promise.all([
    fetch(`${base}/api/v1/players/steam-search?search_query=first`),
    fetch(`${base}/api/v1/players/steam-search?search_query=second`)
  ]);
  assert.equal(maxActiveRequests, 1);
});

test("forwards Retry-After and backs off repeated timed-out queries", async t => {
  let upstreamRequests = 0;
  const base = await startProxy(t, (_request, response) => {
    upstreamRequests += 1;
    if (upstreamRequests === 1) {
      response.writeHead(504, { "Retry-After": "7", "Content-Type": "application/json" });
      response.end('{"error":"timeout"}');
      return;
    }
    response.setHeader("Content-Type", "application/json");
    response.end("[]");
  });

  const url = `${base}/api/v1/players/rank/distribution`;
  const first = await fetch(url);
  assert.equal(first.status, 504);
  assert.equal(first.headers.get("retry-after"), "7");
  const second = await fetch(url);
  assert.equal(second.status, 504);
  assert.equal(second.headers.get("x-api-cache"), "BACKOFF");
  assert.ok(Number(second.headers.get("retry-after")) > 0);
  assert.equal(upstreamRequests, 1);

  const narrowed = await fetch(`${url}?rank=1`);
  assert.equal(narrowed.status, 200);
  assert.equal(upstreamRequests, 2);
});

test("limits requests per client IP and returns Retry-After", async t => {
  const base = await startProxy(t, (_request, response) => {
    response.setHeader("Content-Type", "application/json");
    response.end("[]");
  }, { requestsPerMinute: 1 });
  const url = `${base}/api/v1/players/rank/distribution`;

  assert.equal((await fetch(url)).status, 200);
  const limited = await fetch(url);
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get("retry-after")) > 0);
});

test("serves the app and configures the same-origin proxy", async t => {
  let upstreamPath;
  const base = await startProxy(t, (request, response) => {
    upstreamPath = request.url;
    response.setHeader("Content-Type", "application/json");
    response.end('{"status":"ok"}');
  });

  const home = await fetch(`${base}/`);
  assert.equal(home.status, 200);
  assert.match(await home.text(), /id="searchForm"/);

  const config = await fetch(`${base}/js/api-config.js`);
  assert.match(await config.text(), /DEADLOCK_API_BASE = "\/api"/);

  const health = await fetch(`${base}/api/`);
  assert.equal(health.status, 200);
  assert.equal(upstreamPath, "/");
});

test("serves SEO route folders and the sitemap", async t => {
  const base = await startProxy(t, (_request, response) => {
    response.setHeader("Content-Type", "application/json");
    response.end("{}");
  });
  const routes = [
    ["Heroes", "Deadlock Heroes | Hero Statistics & Performance"],
    ["Top-Builds", "Deadlock Top Builds | Hero Build Stats & Win Rates"],
    ["Live-Matches", "Deadlock Live Matches | Active Match Tracker"],
    ["Statistics", "Deadlock Statistics | Rank Distribution & Game Data"],
    ["Leaderboards", "Deadlock Leaderboards | Regional Player Rankings"]
  ];

  for (const [route, title] of routes) {
    for (const suffix of ["", "/"]) {
      const response = await fetch(`${base}/${route}${suffix}`);
      const html = await response.text();
      assert.equal(response.status, 200);
      assert.ok(html.includes(`<title>${title}</title>`));
      assert.ok(html.includes(`href="https://deadlockprofile.com/${route}"`));
      assert.ok(html.includes('class="seo-intro"'));
    }
  }

  const sitemap = await fetch(`${base}/sitemap.xml`);
  assert.equal(sitemap.status, 200);
  assert.match(await sitemap.text(), /https:\/\/deadlockprofile\.com\/Leaderboards/);
  assert.equal((await fetch(`${base}/robots.txt`)).status, 200);
});

test("centers the main navigation and highlights the current route on every page", async t => {
  const base = await startProxy(t, (_request, response) => {
    response.setHeader("Content-Type", "application/json");
    response.end("{}");
  });

  const home = await (await fetch(`${base}/`)).text();
  assert.match(home, /<nav class="main-nav" id="mainNav" aria-label="Main navigation">/);
  assert.match(home, /<a class="nav-link active" aria-current="page" href="\/" data-view="home">Overview<\/a>/);
  assert.match(home, /id="mobileMenu"[^>]*aria-expanded="false" aria-controls="mainNav"/);

  const css = await (await fetch(`${base}/css/style.css`)).text();
  assert.match(css, /\.main-nav\{[^}]*flex:1;justify-content:center/);
  assert.match(css, /\.nav-link\{[^}]*display:inline-flex;align-items:center/);
  assert.match(css, /@media\(min-width:651px\) and \(max-width:1100px\)\{\.topbar\{justify-content:space-between/);

  const routes = [
    ["Heroes", "heroes", "Heroes"],
    ["Top-Builds", "builds", "Top Builds"],
    ["Live-Matches", "matches", "Live Matches"],
    ["Statistics", "statistics", "Statistics"],
    ["Leaderboards", "leaderboards", "Leaderboards"]
  ];

  for (const [route, view, label] of routes) {
    const html = await (await fetch(`${base}/${route}`)).text();
    assert.match(html, /<nav class="main-nav" id="mainNav" aria-label="Main navigation">/);
    assert.match(html, new RegExp(`<a class="nav-link active" aria-current="page" href="[^"]*" data-view="${view}">${label}<\\/a>`));
    assert.doesNotMatch(html, /<a class="nav-link active"[^>]*data-view="home">/);
    assert.equal(html.match(/nav-link active/g).length, 1);
  }
});
