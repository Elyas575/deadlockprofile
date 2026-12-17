(() => {
  const form = document.getElementById("playerSearch");
  if (!form) return;

  const input = document.getElementById("player");
  const results = document.getElementById("playerResults");
  const button = form.querySelector('button[type="submit"]');
  const maxAccountId = 4294967295n;
  const steamIdBase = 76561197960265728n;
  let heroNamesPromise = null;
  let heroNames = new Map();
  let rankNamesPromise = null;
  let rankNames = new Map();

  function loadHeroNames() {
    if (!heroNamesPromise) {
      heroNamesPromise = DeadlockAPI.heroAssets().then(heroes => {
        heroNames = new Map(heroes.map(hero => [String(hero.id), hero.name]));
        return heroNames;
      }).catch(error => {
        heroNamesPromise = null;
        throw error;
      });
    }
    return heroNamesPromise;
  }

  const heroName = id => heroNames.get(String(id)) || `Hero ${id}`;

  function formatServerRegion(value) {
    if (!value) return "";
    const region = String(value).toLowerCase().replace(/^dpkt-/, "").replace(/[_-]+/g, " ").trim();
    if (/^(eu\b|europe\b|frankfurt\b|london\b|vienna\b|falkenstein\b|spain\b|helsinki\b|amsterdam\b|paris\b|stockholm\b|madrid\b)/.test(region)) return "EU";
    if (/^(us\b|usa\b|na\b|namerica\b|north america\b|ashburn\b|atlanta\b|chicago\b|dallas\b|seattle\b|los angeles\b)/.test(region)) return "US";
    if (/^(sa\b|samerica\b|south america\b|brazil\b|sao paulo\b|santiago\b|chile\b|buenos aires\b|peru\b)/.test(region)) return "SA";
    if (/^(asia\b|hong kong\b|singapore\b|tokyo\b|japan\b|seoul\b|korea\b|taiwan\b|mumbai\b|india\b|manila\b)/.test(region)) return "Asia";
    if (/^(oceania\b|australia\b|sydney\b|melbourne\b|auckland\b)/.test(region)) return "Oceania";
    if (/^(africa\b|south africa\b|johannesburg\b|cape town\b)/.test(region)) return "Africa";
    return "—";
  }

  function matchOutcomeLabel(outcome) {
    if (outcome === undefined || outcome === null || outcome === "") return "—";
    return ({
      0:"—",
      1:"WIN",
      2:"LOSS",
      3:"PENALIZED",
      4:"PENALIZED PARTY",
      5:"NOT SCORED"
    })[Number(outcome)] || "—";
  }

  function loadRankNames() {
    if (!rankNamesPromise) {
      rankNamesPromise = DeadlockAPI.rankAssets().then(ranks => {
        rankNames = new Map(ranks.map(rank => [String(rank.tier), rank.name]));
        return rankNames;
      }).catch(error => {
        rankNamesPromise = null;
        throw error;
      });
    }
    return rankNamesPromise;
  }

  function rankName(rank) {
    const tier = Number(rank?.rank);
    if (!tier) return "—";
    const name = rankNames.get(String(tier));
    const subrank = Number(rank.subrank);
    return name ? `${name}${subrank > 0 ? ` ${subrank}` : ""}` : `Tier ${tier} · ${subrank}`;
  }

  function safeUrl(value) {
    try {
      const url = new URL(value);
      return url.protocol === "https:" && url.hostname === "steamcommunity.com" ? url.href : "";
    } catch {
      return "";
    }
  }

  function profileUrl(query) {
    const vanity = query.match(/^https?:\/\/steamcommunity\.com\/id\/([^/?#]+)/i);
    const steam64 = query.match(/^https?:\/\/steamcommunity\.com\/profiles\/(\d+)/i);
    if (steam64) return steam64[1];
    if (!vanity) return query;
    try { return decodeURIComponent(vanity[1]); }
    catch { throw new Error("That Steam profile URL is not valid."); }
  }

  function accountId(query) {
    const value = query.match(/^\d+$/) ? BigInt(query) : null;
    if (value === null) return null;
    if (value >= steamIdBase && value <= steamIdBase + maxAccountId) return String(value - steamIdBase);
    if (value <= maxAccountId) return String(value);
    throw new Error("Enter a valid 32-bit Steam account ID or SteamID64.");
  }

  function setStatus(message, error = false) {
    results.replaceChildren();
    const status = document.createElement("p");
    status.className = `search-status${error ? " error" : ""}`;
    status.setAttribute("role", error ? "alert" : "status");
    status.textContent = message;
    results.append(status);
  }

  function profilePicture(profile, className) {
    const src = profile?.avatarfull || profile?.avatarmedium || profile?.avatar;
    if (!src || !/^https:\/\//i.test(src)) return null;
    const image = document.createElement("img");
    image.className = className;
    image.src = src;
    image.alt = "";
    image.loading = "lazy";
    image.referrerPolicy = "no-referrer";
    return image;
  }

  function showCandidates(players) {
    results.replaceChildren();
    if (!players.length) {
      setStatus("No players found. Try a more specific name or a Steam account ID.", true);
      return;
    }
    const list = document.createElement("div");
    list.className = "player-options";
    for (const player of players) {
      const option = document.createElement("button");
      option.type = "button";
      option.className = "player-option";
      option.dataset.accountId = String(player.account_id);
      const picture = profilePicture(player, "");
      if (picture) option.append(picture);
      const copy = document.createElement("span");
      copy.className = "player-option-copy";
      const name = document.createElement("strong");
      name.textContent = player.personaname || "Unknown player";
      const id = document.createElement("small");
      id.textContent = `Account ID ${player.account_id}${player.countrycode ? ` · ${player.countrycode}` : ""}`;
      copy.append(name, id);
      const activity = document.createElement("span");
      activity.className = "player-option-count";
      activity.textContent = `${Number(player.matches_played_last_30d || 0).toLocaleString()} recent matches`;
      option.append(copy, activity);
      list.append(option);
    }
    const label = document.createElement("p");
    label.className = "search-status";
    label.textContent = "Select the correct Steam profile:";
    results.append(label, list);
  }

  function metric(label, value) {
    const card = document.createElement("div");
    card.className = "profile-metric";
    const caption = document.createElement("span");
    caption.textContent = label;
    const content = document.createElement("strong");
    content.textContent = value;
    card.append(caption, content);
    return card;
  }

  function table(title, headings, rows, emptyMessage) {
    const section = document.createElement("section");
    const heading = document.createElement("h3");
    heading.className = "profile-section-title";
    heading.textContent = title;
    section.append(heading);
    const wrap = document.createElement("div");
    wrap.className = "profile-table-wrap";
    const tableElement = document.createElement("table");
    tableElement.className = "profile-table";
    const thead = document.createElement("thead");
    const headingRow = document.createElement("tr");
    for (const value of headings) {
      const cell = document.createElement("th");
      cell.textContent = value;
      headingRow.append(cell);
    }
    thead.append(headingRow);
    tableElement.append(thead);
    const tbody = document.createElement("tbody");
    if (!rows.length) {
      const row = document.createElement("tr");
      const cell = document.createElement("td");
      cell.colSpan = headings.length;
      cell.textContent = emptyMessage;
      row.append(cell);
      tbody.append(row);
    } else {
      for (const values of rows) {
        const row = document.createElement("tr");
        values.forEach((value, index) => {
          const cell = document.createElement("td");
          cell.textContent = String(value ?? "—");
          if (index === 0 && (value === "WIN" || value === "LOSS")) cell.className = value.toLowerCase();
          row.append(cell);
        });
        tbody.append(row);
      }
    }
    tableElement.append(tbody);
    wrap.append(tableElement);
    section.append(wrap);
    return section;
  }

  async function loadProfile(id, profile, initialErrors = []) {
    button.disabled = true;
    setStatus(`Loading ${profile?.personaname || `player ${id}`}…`);
    const data = {};
    const errors = [...initialErrors];
    for (const [key, request] of [
      ["rank", () => DeadlockAPI.playerRank(id)],
      ["region", () => DeadlockAPI.playerRegion(id)],
      ["matches", () => DeadlockAPI.playerMatches(id)],
      ["heroes", () => DeadlockAPI.heroStats(id)]
    ]) {
      try {
        data[key] = await request();
      } catch (error) {
        errors.push(error.message || String(error));
        if (/API returned 503|API returned 504/.test(error.message || "")) break;
      }
    }
    if (!Object.keys(data).length) {
      setStatus(errors[0] || "The API returned no player data.", true);
      button.disabled = false;
      return;
    }

    const matches = Array.isArray(data.matches) ? data.matches : [];
    const heroes = Array.isArray(data.heroes) ? data.heroes : [];
    if (matches.length || heroes.length) {
      try { await loadHeroNames(); }
      catch (error) { errors.push(error.message || String(error)); }
    }
    if (data.rank?.rank) {
      try { await loadRankNames(); }
      catch (error) { errors.push(error.message || String(error)); }
    }
    const wins = matches.filter(match => match.player_match_outcome === 1).length;
    const losses = matches.filter(match => match.player_match_outcome === 2).length;
    const player = document.createElement("article");
    player.className = "player-profile";
    const head = document.createElement("div");
    head.className = "player-profile-head";
    const avatar = profilePicture(profile, "profile-avatar");
    if (avatar) head.append(avatar);
    const nameBlock = document.createElement("div");
    nameBlock.className = "profile-name";
    const name = document.createElement("h2");
    name.textContent = profile?.personaname || "";
    const steamLink = safeUrl(profile?.profileurl);
    const steamLine = document.createElement("p");
    steamLine.textContent = `Steam account ${id}`;
    if (steamLink) {
      const link = document.createElement("a");
      link.href = steamLink;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = " View Steam profile";
      steamLine.append(link);
    }
    if (profile?.personaname) nameBlock.append(name);
    nameBlock.append(steamLine);
    head.append(nameBlock);
    player.append(head);

    const rankLabel = rankName(data.rank);
    const region = formatServerRegion(data.region?.region) || "—";
    const winRate = wins + losses ? `${Math.round(wins / (wins + losses) * 100)}%` : "—";
    const metrics = document.createElement("div");
    metrics.className = "profile-metrics";
    metrics.append(
      metric("Rank", rankLabel),
      metric("Region", region),
      metric("Recent matches", matches.length.toLocaleString()),
      metric("Win rate", winRate)
    );
    player.append(metrics);
    const heroRows = heroes.slice(0, 8).map(hero => [
      heroName(hero.hero_id),
      Number(hero.matches_played || 0).toLocaleString(),
      Number(hero.wins || 0).toLocaleString(),
      hero.matches_played ? `${Math.round(hero.wins / hero.matches_played * 100)}%` : "—"
    ]);
    player.append(table("Hero performance", ["HERO", "MATCHES", "WINS", "WIN RATE"], heroRows, "No hero statistics returned."));
    const matchRows = matches.slice(0, 10).map(match => {
      const outcome = matchOutcomeLabel(match.player_match_outcome);
      const date = match.start_time ? new Date(Number(match.start_time) * 1000).toLocaleDateString() : "—";
      return [outcome, heroName(match.hero_id), `${match.player_kills} / ${match.player_deaths} / ${match.player_assists}`, date, match.match_id];
    });
    player.append(table("Recent matches", ["RESULT", "HERO", "K / D / A", "DATE", "MATCH"], matchRows, "No match history returned."));
    if (errors.length) {
      const note = document.createElement("p");
      note.className = "profile-note";
      note.textContent = `Some profile data could not be loaded: ${errors.join(" ")}`;
      player.append(note);
    }
    results.replaceChildren(player);
    button.disabled = false;
  }

  async function search(query) {
    let steamProfileQuery;
    try { steamProfileQuery = profileUrl(query); }
    catch (error) {
      setStatus(error.message, true);
      return;
    }
    let id;
    try {
      id = accountId(steamProfileQuery);
    } catch (error) {
      setStatus(error.message, true);
      return;
    }
    button.disabled = true;
    try {
      if (id !== null) {
        setStatus("Looking up Steam profile…");
        let profile = null;
        const errors = [];
        try {
          const profiles = await DeadlockAPI.playerSteam(id);
          profile = Array.isArray(profiles) ? profiles[0] : null;
        } catch (error) {
          if (/API returned 503|API returned 504/.test(error.message || "")) {
            setStatus(error.message || "The API is busy. Please retry after the indicated delay.", true);
            button.disabled = false;
            return;
          }
          errors.push(error.message || String(error));
        }
        await loadProfile(id, profile, errors);
      } else {
        const players = await DeadlockAPI.searchPlayers(steamProfileQuery);
        if (players.length === 1) await loadProfile(String(players[0].account_id), players[0]);
        else showCandidates(players);
      }
    } catch (error) {
      setStatus(error.message || "Player lookup failed.", true);
    } finally {
      button.disabled = false;
    }
  }

  form.addEventListener("submit", event => {
    event.preventDefault();
    const query = input.value.trim();
    if (!query) {
      input.focus();
      return;
    }
    search(query);
  });

  results.addEventListener("click", event => {
    const option = event.target.closest("[data-account-id]");
    if (option) loadProfile(option.dataset.accountId, {
      account_id: option.dataset.accountId,
      personaname: option.querySelector(".player-option-copy strong")?.textContent,
      profileurl: "",
      avatar: option.querySelector("img")?.src
    });
  });

  document.addEventListener("keydown", event => {
    if (event.key === "/" && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName)) {
      event.preventDefault();
      input.focus();
    }
  });
})();
