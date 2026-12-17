# Deadlock Profile

A responsive Deadlock stats website prototype inspired by the information architecture of LoLProfile.

## Run locally

This is a vanilla HTML/CSS/JavaScript project with a small Node.js API proxy. Node.js 18 or newer is required; the proxy uses Node's built-in `fetch` and has no package dependencies.

```bash
node scripts/generate-route-pages.js
node server.js
```

Open http://localhost:3000. The site includes `/Heroes`, `/Top-Builds`, `/Live-Matches`, `/Statistics`, and `/Leaderboards` pages, each served from its own folder `index.html`.

After editing the shared page shell in the root `index.html`, regenerate the route pages with `node scripts/generate-route-pages.js`.

Run the proxy tests with:

```bash
node --test
```

## Current functionality

- Dark responsive landing page and player search.
- Player lookup by Steam name, 32-bit account ID, SteamID64, or Steam profile URL, with candidate selection for duplicate names.
- Player rank, region, match history and hero-stat requests.
- Expandable per-match breakdowns inside match cards, with both teams, player K/D/A, Steam profile links, phase-grouped item purchases, and a separate spell unlock/upgrade sequence.
- Hero names resolved from game assets instead of displaying numeric hero IDs.
- Hero explorer with region-specific top players resolved to one best-match Steam profile, and builds used with win rates and build details.
- Top-builds page for every selectable hero, sorted by reported match volume and showing player/match/win-rate statistics.
- Live match browser with mode/type/hero filters, spectator counts, hero lineups, and match-ID spectating instructions.
- Regional player leaderboards for North America, Europe, South East Asia, South America, and Oceania.
- Click a leaderboard player to open one best-match Steam profile, selected by rank when multiple account IDs are returned.
- Search-engine-friendly route pages with page-specific titles, descriptions, canonical URLs, structured data, `robots.txt`, and `sitemap.xml`.
- Basic match and hero tables.
- Hero statistics, leaderboard and rank distribution navigation views.
- API adapter isolated in `js/api.js` so the provider can be changed later.

## API

When served by `server.js`, the browser calls the same-origin `/api` proxy, which forwards requests to `https://api.deadlock-api.com`. The API client also coalesces identical in-flight requests and caches successful JSON responses in memory and in a bounded browser `localStorage` cache. Opening the HTML directly or serving it from a static-only server uses the direct API fallback; browser caching still reduces repeat calls for that visitor, but there is no shared server cache or server-side rate limiting. Errors are not cached.

The client and proxy use short freshness windows appropriate to each endpoint: assets for 24 hours, active matches for 15 seconds, player search for 1 minute, leaderboards and match history for 5 minutes, hero stats and analytics for 10 minutes, ranks/regions for 15 minutes, Steam profile data and build details for 30 minutes, and match metadata for 30 minutes. Oversized responses are kept out of browser storage; the server cache remains available for them.

Player lookup uses:

- `/v1/players/steam-search?search_query={name}`
- `/v1/players/steam?account_ids={account_id}`
- `/v1/players/{account_id}/match-history`
- `/v1/matches/{match_id}/metadata`
- `/v1/players/{account_id}/rank`
- `/v1/players/{account_id}/region`
- `/v1/players/hero-stats?account_ids={account_id}`
- `/v1/players/rank/distribution`
- `/v1/matches/active`
- `/v1/leaderboard/{region}`

The hero explorer also uses:

- `/v1/assets/heroes`
- `/v1/leaderboard/{region}/{hero_id}`
- `/v1/analytics/hero-build-stats/{hero_id}`
- `/v1/builds/{hero_id}/{build_id}`
- `/v1/assets/items`

Requests for a selected player's rank, region, match history, and hero stats are made sequentially to respect the API's load-shedding guidance. The Node proxy coalesces identical requests, serializes uncached upstream requests, and applies a per-IP request limit. It forwards upstream `Retry-After` headers, backs off repeated 503/504 queries for the indicated interval, and does not automatically retry them.
The leaderboard API's `possible_account_ids` are ambiguous candidates, not a list of accounts owned by one person. When several IDs are returned, the site selects the highest-ranked available candidate; this is a best-match heuristic, not proof of account ownership. UI region labels map to the API's region keys (`NAmerica`, `Europe`, `Asia`, `SAmerica`, and `Oceania`).

The public API schema can evolve. Check the current API documentation before deploying.

## Proxy behavior

- Successful responses are cached in memory: game assets for 24 hours, active matches for 15 seconds, match metadata and Steam profile data for 30 minutes, match history and leaderboards for 5 minutes, player search for 1 minute, player rank/region and rank distribution for 15 minutes, and other endpoints according to their data type.
- Identical concurrent requests share one upstream request. Cache misses go through a single queue with a 300 ms minimum delay between requests.
- Each client IP is limited to 120 API requests per minute. A 429 response includes `Retry-After`; an overloaded upstream queue returns 503. Requests served from cache still count toward the per-IP limit.
- The cache, queue, and rate limits are shared by visitors on one Node process and reset when it restarts. Multiple server instances need a shared cache and rate limiter (such as Redis) for a global limit.
- By default, the proxy uses the API host above. `DEADLOCK_API_ORIGIN` can override the upstream for controlled testing. Set `TRUST_PROXY=1` only when deployed behind a trusted reverse proxy that sets `X-Forwarded-For`.

## Production deployment

- Deploy on a Node.js host that runs `node server.js`; static-only hosting needs an equivalent serverless/edge proxy to get shared caching and rate limits.
- Run behind HTTPS in production and configure `TRUST_PROXY=1` only if the host's reverse proxy is trusted.
- Add a privacy notice and contact method before collecting visitor data or storing player information.
- Confirm the API provider's current policy before monetizing or increasing traffic; free public access and rate limits may change.
- Keep response fields aligned with the live OpenAPI schema and do not present unavailable or inferred statistics as verified facts.

## Source-code license

This project currently has no project-level `LICENSE` file. That does not prevent you from hosting your own website. If you publish the source and want others to reuse it, choose and add a license intentionally; the Deadlock API's MIT license does not apply to this project's code, API data, or Valve game assets.

## Branding

Unofficial community project. Not affiliated with or endorsed by Valve.
