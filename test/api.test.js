"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const apiSource = fs.readFileSync(path.join(__dirname, "..", "js", "api.js"), "utf8");

function createStorage() {
  const values = new Map();
  return {
    get length() { return values.size; },
    getItem(key) { return values.get(key) || null; },
    setItem(key, value) { values.set(key, String(value)); },
    removeItem(key) { values.delete(key); },
    key(index) { return [...values.keys()][index] || null; }
  };
}

function loadApi(storage, fetch) {
  const window = {
    DEADLOCK_API_BASE: "https://api.deadlock-api.com",
    localStorage: storage,
    location: { href: "https://deadlockprofile.com/" }
  };
  vm.runInNewContext(apiSource, {
    window,
    fetch,
    AbortController,
    URL,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    console: { warn() {} }
  });
  return window.DeadlockAPI;
}

function jsonResponse(data, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    json: async () => data,
    text: async () => JSON.stringify({ error: "upstream failure" })
  };
}

test("coalesces requests and persists fresh API results across page loads", async () => {
  const storage = createStorage();
  let requests = 0;
  const fetch = async () => {
    requests += 1;
    return jsonResponse({ distribution: [1, 2, 3] });
  };
  const api = loadApi(storage, fetch);

  const [first, concurrent] = await Promise.all([api.rankDistribution(), api.rankDistribution()]);
  assert.deepEqual(first, { distribution: [1, 2, 3] });
  assert.deepEqual(concurrent, first);
  assert.deepEqual(await api.rankDistribution(), first);
  assert.equal(requests, 1);

  const reloadedApi = loadApi(storage, fetch);
  assert.equal(JSON.stringify(await reloadedApi.rankDistribution()), JSON.stringify(first));
  assert.equal(requests, 1);
});

test("does not cache failed API responses", async () => {
  let requests = 0;
  const api = loadApi(createStorage(), async () => {
    requests += 1;
    return requests === 1 ? jsonResponse(null, 503) : jsonResponse({ entries: [] });
  });

  await assert.rejects(api.leaderboard("NAmerica"), /API returned 503/);
  assert.deepEqual(await api.leaderboard("NAmerica"), { entries: [] });
  assert.equal(requests, 2);
});

test("deduplicates account IDs and reuses equivalent batch requests", async () => {
  const requestedUrls = [];
  const api = loadApi(createStorage(), async url => {
    requestedUrls.push(url);
    return jsonResponse([]);
  });

  await Promise.all([
    api.playerRanks(["20", "10", "20"]),
    api.playerRanks(["10", "20"])
  ]);
  assert.equal(requestedUrls.length, 1);
  assert.deepEqual(new URL(requestedUrls[0]).searchParams.getAll("account_ids"), ["10", "20"]);
});
