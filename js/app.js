(() => {
  const $ = s => document.querySelector(s);
  const state = {
    view: "home", player: null, lastSearch: "",
    heroNames: new Map(), heroImages: new Map(), rankNames: new Map(), rankImages: new Map(), itemNames: new Map(), itemImages: new Map(), itemTypes: new Map(),
    heroRequestVersion: 0, matchDetailRequestVersion: 0, playerChoiceRequestVersion: 0, matchDetailTrigger: null, openMatchDetailId: "", selectedBuildHeroId: "",
    activeMatches: [], activeMatchesUpdatedAt: null, activeMatchesError: "", activeMatchesHeroError: "", activeMatchesLoading: false,
    leaderboardRegion: "Europe", leaderboardEntries: [], leaderboardSearch: "", leaderboardPage: 1, leaderboardHeroAssetError: "", leaderboardCandidateRankCache: new Map(), leaderboardCandidateLookupPending: false, leaderboardCandidateLookupError: "", leaderboardRankAssetError: "", leaderboardSteamProfileCache: new Map(), leaderboardSteamProfileLookupPending: false, leaderboardSteamProfileLookupError: "", playerReturnView: "home",
    activeMatchFilters: { mode: "all", type: "all", hero: "all", sort: "spectators", visible: 15 }
  };
  const MATCHES_PER_PAGE = 15;
  const ACTIVE_MATCHES_PER_PAGE = 15;
  const LEADERBOARD_REGIONS = [
    { value: "NAmerica", label: "North America" },
    { value: "Europe", label: "Europe" },
    { value: "Asia", label: "South East Asia" },
    { value: "SAmerica", label: "South America" },
    { value: "Oceania", label: "Oceania" }
  ];
  const VIEW_ROUTES = {
    home: "/",
    heroes: "/Heroes",
    builds: "/Top-Builds",
    matches: "/Live-Matches",
    statistics: "/Statistics",
    leaderboards: "/Leaderboards"
  };
  const PAGE_METADATA = {
    home: {
      title: "Deadlock Profile | Player Stats, Builds & Leaderboards",
      description: "Explore Deadlock player stats, match history, hero performance, live matches, ranked leaderboards and popular builds."
    },
    heroes: {
      title: "Deadlock Heroes | Hero Statistics & Performance",
      description: "Explore Deadlock hero statistics, regional top players, win rates and hero performance."
    },
    builds: {
      title: "Deadlock Top Builds | Hero Build Stats & Win Rates",
      description: "Browse popular Deadlock hero builds, match counts, player counts, wins and win rates."
    },
    matches: {
      title: "Deadlock Live Matches | Active Match Tracker",
      description: "Browse active Deadlock matches, hero lineups, game modes and spectator counts."
    },
    statistics: {
      title: "Deadlock Statistics | Rank Distribution & Game Data",
      description: "View Deadlock ranked distribution and game statistics from community API data."
    },
    leaderboards: {
      title: "Deadlock Leaderboards | Regional Player Rankings",
      description: "Explore Deadlock player leaderboards by region, with Steam profile links and top heroes."
    }
  };
  let heroAssetsPromise = null;
  let rankAssetsPromise = null;
  let itemAssetsPromise = null;
  let activeMatchesRefreshTimer = null;
  let currentWatchMatchId = "";
  let watchTrigger = null;
  const fmt = n => n == null || n === "" ? "—" : Number.isFinite(Number(n)) ? Number(n).toLocaleString() : String(n);
  const first = (...values) => values.find(v => v !== undefined && v !== null && v !== "");
  const asArray = value => Array.isArray(value) ? value : (value && typeof value === "object" ? Object.values(value) : []);
  const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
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
  const showToast = message => { const t=$("#toast"); t.textContent=message; t.classList.add("show"); setTimeout(()=>t.classList.remove("show"),3000); };

  function setApiStatus(text, good=false) {
    const status=$("#apiStatus");
    const dot=$(".live-dot");
    if(status) status.textContent=text;
    if(dot) dot.style.background=good?"var(--mint)":"var(--accent)";
  }

  function normalizeList(data) {
    if (Array.isArray(data)) return data;
    if (!data || typeof data !== "object") return [];
    for (const key of ["data","matches","players","results","items","entries","rankings"]) {
      if (Array.isArray(data[key])) return data[key];
    }
    return Object.values(data).filter(x => x && typeof x === "object");
  }

  function loadHeroAssets() {
    if (!heroAssetsPromise) {
      heroAssetsPromise = DeadlockAPI.heroAssets().then(assets => {
        state.heroNames = new Map(assets.map(hero => [String(hero.id), hero.name]));
        state.heroImages = new Map(assets.map(hero => [String(hero.id), first(hero.images?.icon_image_small_webp,hero.images?.icon_image_small)]));
        return assets;
      }).catch(error => {
        heroAssetsPromise = null;
        throw error;
      });
    }
    return heroAssetsPromise;
  }

  function loadItemAssets() {
    if (!itemAssetsPromise) {
      itemAssetsPromise = DeadlockAPI.itemAssets().then(assets => {
        state.itemNames = new Map(assets.map(item => [String(item.id), item.name]));
        state.itemImages = new Map(assets.map(item => {
          const abilityImage=first(item.image_webp,item.image,item.images?.image_webp,item.images?.icon_image_small_webp);
          const shopImage=first(item.shop_image_webp,item.shop_image);
          return [String(item.id),item.type==="ability"?first(abilityImage,shopImage):first(shopImage,abilityImage)];
        }));
        state.itemTypes = new Map(assets.map(item => [String(item.id), item.type]));
        return assets;
      }).catch(error => {
        itemAssetsPromise = null;
        throw error;
      });
    }
    return itemAssetsPromise;
  }

  function loadRankAssets() {
    if (!rankAssetsPromise) {
      rankAssetsPromise = DeadlockAPI.rankAssets().then(ranks => {
        state.rankNames = new Map(ranks.map(rank => [String(rank.tier), rank.name]));
        state.rankImages = new Map(ranks.map(rank => [String(rank.tier), rank.images || {}]));
        return ranks;
      }).catch(error => {
        rankAssetsPromise = null;
        throw error;
      });
    }
    return rankAssetsPromise;
  }

  const heroName = id => state.heroNames.get(String(id)) || `Hero ${id}`;
  const itemName = id => state.itemNames.get(String(id)) || `Item ${id}`;
  function safeItemImage(id) {
    const image=state.itemImages.get(String(id));
    if (!image) return "";
    try {
      const url=new URL(image);
      return url.protocol==="https:"&&["assets-bucket.deadlock-api.com","api.deadlock-api.com"].includes(url.hostname)?url.href:"";
    } catch { return ""; }
  }
  function safeHeroImage(id) {
    const image=state.heroImages.get(String(id));
    if (!image) return "";
    try {
      const url=new URL(image);
      return url.protocol==="https:"?url.href:"";
    } catch { return ""; }
  }
  function rankName(rank) {
    if (rank?.rank===undefined||rank?.rank===null||rank?.rank==="") return "—";
    const tier=Number(rank.rank);
    if (!Number.isInteger(tier)||tier<0) return "—";
    const name=state.rankNames.get(String(tier));
    const subrank=Number(rank.subrank);
    return name ? `${name}${subrank>0?` ${subrank}`:""}` : `Tier ${tier}${subrank>0?` · ${subrank}`:""}`;
  }
  function formatServerRegion(value) {
    if (!value) return "";
    const region=String(value).toLowerCase().replace(/^dpkt-/,"").replace(/[_-]+/g," ").trim();
    if (/^(eu\b|europe\b|frankfurt\b|london\b|vienna\b|falkenstein\b|spain\b|helsinki\b|amsterdam\b|paris\b|stockholm\b|madrid\b)/.test(region)) return "EU";
    if (/^(us\b|usa\b|na\b|namerica\b|north america\b|ashburn\b|atlanta\b|chicago\b|dallas\b|seattle\b|los angeles\b)/.test(region)) return "US";
    if (/^(sa\b|samerica\b|south america\b|brazil\b|sao paulo\b|santiago\b|chile\b|buenos aires\b|peru\b)/.test(region)) return "SA";
    if (/^(asia\b|hong kong\b|singapore\b|tokyo\b|japan\b|seoul\b|korea\b|taiwan\b|mumbai\b|india\b|manila\b)/.test(region)) return "Asia";
    if (/^(oceania\b|australia\b|sydney\b|melbourne\b|auckland\b)/.test(region)) return "Oceania";
    if (/^(africa\b|south africa\b|johannesburg\b|cape town\b)/.test(region)) return "Africa";
    return "—";
  }
  function rankIcon(rank, size="small") {
    const images=state.rankImages.get(String(rank?.rank));
    const subrank=Number(rank?.subrank);
    const fallbackSize=size==="small"?"large":"small";
    return first(
      images?.[`${size}_subrank${subrank}_webp`],
      images?.[`${size}_subrank${subrank}`],
      images?.[`${fallbackSize}_subrank${subrank}_webp`],
      images?.[`${fallbackSize}_subrank${subrank}`],
      images?.[`${size}_webp`],
      images?.[size],
      images?.[`${fallbackSize}_webp`],
      images?.[fallbackSize]
    );
  }

  function renderError(container, error, title="Unable to load data") {
    container.innerHTML = `<div class="error-panel"><b>${esc(title)}</b><br>${esc(error.message || error)}<br><br><span class="muted">The page is still usable, but this data source did not return a usable response.</span></div>`;
  }

  function leaderboardPlayerCell(player) {
    const accountIds=leaderboardAccountIds(player);
    const name=first(player.account_name,accountIds.length?"Player profile":"Find Steam profile");
    if(accountIds.length) {
      if(accountIds.length>1&&!player.candidate_profile_resolved) {
        const initial=esc(String(name).trim().slice(0,1).toLocaleUpperCase()||"?");
        return `<span class="leaderboard-player-cell"><span class="leaderboard-avatar leaderboard-avatar-fallback" aria-hidden="true">${initial}</span><span class="leaderboard-player">${esc(name)}<small> · selecting profile</small></span></span>`;
      }
      const accountId=player.resolved_account_id||accountIds[0];
      const profile=state.leaderboardSteamProfileCache.get(String(accountId));
      const avatarUrl=[profile?.avatarfull,profile?.avatarmedium,profile?.avatar].find(url=>/^https:\/\//i.test(String(url||"")))||"";
      const avatar=avatarUrl
        ?`<img class="leaderboard-avatar" src="${esc(avatarUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer">`
        :`<span class="leaderboard-avatar leaderboard-avatar-fallback" aria-hidden="true">${esc(String(name).trim().slice(0,1).toLocaleUpperCase()||"?")}</span>`;
      return `<span class="leaderboard-player-cell">${avatar}<button class="leaderboard-player" type="button" data-leaderboard-account-id="${esc(accountId)}" data-player-name="${esc(profile?.personaname||"")}" data-profile-url="${esc(profile?.profileurl||"")}" data-avatar="${esc(avatarUrl)}" title="Best available profile match">${esc(name)}</button></span>`;
    }
    return player.account_name
      ? `<button class="leaderboard-player" type="button" data-leaderboard-search-name="${esc(player.account_name)}">${esc(name)}</button>`
      : esc(name);
  }

  function leaderboardAccountIds(player) {
    if(player.resolved_account_id) return [String(player.resolved_account_id)];
    if(Array.isArray(player.ranked_candidate_ids)) return player.ranked_candidate_ids;
    return possibleLeaderboardAccountIds(player);
  }

  function possibleLeaderboardAccountIds(player) {
    return Array.isArray(player.possible_account_ids)
      ? [...new Set(player.possible_account_ids.map(String).filter(id=>/^\d{1,10}$/.test(id)&&BigInt(id)<=4294967295n))].slice(0,10)
      : [];
  }

  function resolveRankedLeaderboardCandidate(player, ranksById) {
    const candidateIds=possibleLeaderboardAccountIds(player);
    const candidates=candidateIds.map((id,index)=>({id,index,rank:ranksById.get(id)||null}));
    if(!candidates.length) return;
    candidates.sort((a,b)=>
      (Number(b.rank?.rank)||0)-(Number(a.rank?.rank)||0)
      ||(Number(b.rank?.subrank)||0)-(Number(a.rank?.subrank)||0)
      ||(Number(b.rank?.last_match?.start_time)||0)-(Number(a.rank?.last_match?.start_time)||0)
      ||a.index-b.index
    );
    const best=candidates[0];
    player.resolved_account_id=best.id;
    player.resolved_rank=best.rank;
    player.candidate_rank_data_complete=candidates.every(candidate=>candidate.rank!==null);
    player.candidate_resolution_source=Number(best.rank?.rank)>0?"rank":"fallback";
    player.candidate_profile_resolved=true;
  }

  async function resolveHeroLeaderboardCandidates(players, requestVersion) {
    const candidateIds=[...new Set(players
      .filter(player=>possibleLeaderboardAccountIds(player).length>1)
      .flatMap(possibleLeaderboardAccountIds))];
    const missingIds=candidateIds.filter(id=>!state.leaderboardCandidateRankCache.has(id));
    const lookupErrors=[];
    for(let offset=0;offset<missingIds.length;offset+=LEADERBOARD_CANDIDATE_BATCH_SIZE) {
      if(requestVersion!==state.heroRequestVersion||state.view!=="heroes") return {error:"",stale:true};
      const batch=missingIds.slice(offset,offset+LEADERBOARD_CANDIDATE_BATCH_SIZE);
      try {
        const records=normalizeList(await DeadlockAPI.playerRanks(batch));
        const returnedRanks=new Map(records.map(rank=>[String(rank.account_id),rank]));
        for(const id of batch) state.leaderboardCandidateRankCache.set(id,returnedRanks.get(id)||null);
      } catch(error) {
        lookupErrors.push(error.message||String(error));
      }
    }
    if(requestVersion!==state.heroRequestVersion||state.view!=="heroes") return {error:"",stale:true};
    const ranksById=new Map(candidateIds.map(id=>[id,state.leaderboardCandidateRankCache.get(id)||null]));
    for(const player of players) {
      const ids=possibleLeaderboardAccountIds(player);
      if(ids.length>1) resolveRankedLeaderboardCandidate(player,ranksById);
      else if(ids.length===1) {
        player.resolved_account_id=ids[0];
        player.candidate_profile_resolved=true;
      }
    }
    return {error:[...new Set(lookupErrors)].join(" "),stale:false};
  }

  function updateLeaderboardProfileNotes() {
    const top=state.leaderboardEntries[0];
    const topNote=$("#leaderboardTopEntryNote");
    const ids=top?possibleLeaderboardAccountIds(top):[];
    if(topNote) {
      if(!top) topNote.textContent="No ranked players were returned.";
      else if(ids.length<=1) topNote.textContent="The API returned a single account for this leaderboard entry.";
      else if(!top.candidate_profile_resolved) topNote.textContent="Selecting one profile using the latest available rank data…";
      else if(Number(top.resolved_rank?.rank)>0) {
        const rankLabel=state.rankNames.has(String(top.resolved_rank.rank))
          ?rankName(top.resolved_rank)
          :`Rank ${top.resolved_rank.rank}.${top.resolved_rank.subrank}`;
        topNote.textContent=`Selected account ${top.resolved_account_id} by highest latest-reported rank (${rankLabel}) among up to 10 API candidates. This is a best-match, not proof of account ownership.${top.candidate_rank_data_complete?"":" Some candidate rank records were unavailable."}`;
      } else if(Number(top.resolved_rank?.last_match?.start_time)>0) {
        topNote.textContent=`No candidate had a nonzero reported rank; selected account ${top.resolved_account_id} by the most recent available rank record.${state.leaderboardCandidateLookupError?" Some candidate rank records could not be compared.":""}`;
      } else if(state.leaderboardCandidateLookupError) {
        topNote.textContent=`Rank lookup was incomplete; selected account ${top.resolved_account_id} from available candidates. ${state.leaderboardCandidateLookupError}`;
      } else {
        topNote.textContent=`No candidate had a nonzero reported rank; using account ${top.resolved_account_id} from the API list as the best available match.`;
      }
    }
    const candidateNote=$("#leaderboardCandidateNote");
    if(candidateNote) {
      const notes=[state.leaderboardCandidateLookupError
        ?`Some profiles could not be compared by rank: ${state.leaderboardCandidateLookupError}. One best-available account is shown per row.`
        :"Each player name links to one account, selected by latest reported rank among up to 10 API candidates when available. This is a best-match, not proof of account ownership."];
      if(state.leaderboardRankAssetError) notes.push(`Rank names unavailable: ${state.leaderboardRankAssetError}.`);
      if(state.leaderboardSteamProfileLookupError) notes.push(`Steam profile pictures unavailable: ${state.leaderboardSteamProfileLookupError}.`);
      candidateNote.textContent=notes.join(" ");
    }
  }

  async function resolveVisibleLeaderboardCandidates(players) {
    if(state.leaderboardCandidateLookupPending) return;
    const unresolved=players.filter(player=>!player.candidate_profile_resolved&&possibleLeaderboardAccountIds(player).length>1);
    if(!unresolved.length) return;
    state.leaderboardCandidateLookupPending=true;
    const requestVersion=state.heroRequestVersion;
    const lookupRegion=state.leaderboardRegion;
    const lookupErrors=[];
    try {
      const candidateIds=[...new Set(unresolved.flatMap(possibleLeaderboardAccountIds))];
      const missingIds=candidateIds.filter(id=>!state.leaderboardCandidateRankCache.has(id));
      for(let offset=0;offset<missingIds.length;offset+=LEADERBOARD_CANDIDATE_BATCH_SIZE) {
        if(requestVersion!==state.heroRequestVersion||lookupRegion!==state.leaderboardRegion||state.view!=="leaderboards") break;
        const batch=missingIds.slice(offset,offset+LEADERBOARD_CANDIDATE_BATCH_SIZE);
        try {
          const records=normalizeList(await DeadlockAPI.playerRanks(batch));
          const returnedRanks=new Map(records.map(rank=>[String(rank.account_id),rank]));
          for(const id of batch) state.leaderboardCandidateRankCache.set(id,returnedRanks.get(id)||null);
        } catch(error) {
          lookupErrors.push(error.message||String(error));
        }
      }
      if(requestVersion===state.heroRequestVersion&&lookupRegion===state.leaderboardRegion&&state.view==="leaderboards") {
        const ranksById=new Map(candidateIds.map(id=>[id,state.leaderboardCandidateRankCache.get(id)||null]));
        for(const player of unresolved) resolveRankedLeaderboardCandidate(player,ranksById);
        state.leaderboardCandidateLookupError=[...new Set(lookupErrors)].join(" ");
      }
    } catch(error) {
      if(requestVersion===state.heroRequestVersion&&lookupRegion===state.leaderboardRegion&&state.view==="leaderboards") {
        state.leaderboardCandidateLookupError=error.message||String(error);
        for(const player of unresolved) {
          const firstCandidate=possibleLeaderboardAccountIds(player)[0];
          if(!firstCandidate) continue;
          player.resolved_account_id=firstCandidate;
          player.candidate_resolution_source="fallback";
          player.candidate_rank_data_complete=false;
          player.candidate_profile_resolved=true;
        }
      }
    } finally {
      state.leaderboardCandidateLookupPending=false;
      const top=state.leaderboardEntries[0];
      if(requestVersion===state.heroRequestVersion&&Number(top?.resolved_rank?.rank)>0&&!state.rankNames.size) {
        try {
          await loadRankAssets();
          state.leaderboardRankAssetError="";
        }
        catch(error) { state.leaderboardRankAssetError=error.message||String(error); }
      }
      if(state.view==="leaderboards") {
        updateLeaderboardProfileNotes();
        renderLeaderboardRows();
      }
    }
  }

  async function resolveVisibleLeaderboardAvatars(players) {
    if(state.leaderboardCandidateLookupPending||state.leaderboardSteamProfileLookupPending) return;
    const accountIds=[...new Set(players.flatMap(player=>{
      if(player.resolved_account_id) return [String(player.resolved_account_id)];
      const candidates=possibleLeaderboardAccountIds(player);
      return candidates.length===1?candidates:[];
    }))];
    const missingIds=accountIds.filter(id=>!state.leaderboardSteamProfileCache.has(id));
    if(!missingIds.length) return;
    state.leaderboardSteamProfileLookupPending=true;
    const requestVersion=state.heroRequestVersion;
    const lookupRegion=state.leaderboardRegion;
    const lookupPage=state.leaderboardPage;
    const lookupSearch=state.leaderboardSearch;
    let succeeded=false;
    try {
      await loadLeaderboardSteamProfiles(missingIds);
      if(requestVersion===state.heroRequestVersion&&lookupRegion===state.leaderboardRegion) {
        state.leaderboardSteamProfileLookupError="";
      }
      succeeded=true;
    } catch(error) {
      if(requestVersion===state.heroRequestVersion&&lookupRegion===state.leaderboardRegion) {
        state.leaderboardSteamProfileLookupError=error.message||String(error);
      }
    } finally {
      state.leaderboardSteamProfileLookupPending=false;
      if(state.view==="leaderboards") {
        updateLeaderboardProfileNotes();
        if(succeeded||requestVersion!==state.heroRequestVersion||lookupRegion!==state.leaderboardRegion||lookupPage!==state.leaderboardPage||lookupSearch!==state.leaderboardSearch) {
          renderLeaderboardRows();
        }
      }
    }
  }

  async function loadLeaderboardSteamProfiles(accountIds) {
    const validIds=[...new Set(accountIds.map(String).filter(id=>/^\d{1,10}$/.test(id)&&BigInt(id)<=4294967295n))];
    const missingIds=validIds.filter(id=>!state.leaderboardSteamProfileCache.has(id));
    if(!missingIds.length) return;
    const requestedIds=new Set(missingIds);
    const profiles=normalizeList(await DeadlockAPI.playerSteams(missingIds));
    const profilesById=new Map(profiles
      .filter(profile=>requestedIds.has(String(profile.account_id)))
      .map(profile=>[String(profile.account_id),profile]));
    for(const id of missingIds) state.leaderboardSteamProfileCache.set(id,profilesById.get(id)||null);
  }

  function configurePlayerBackButton() {
    const button=$("#playerBackHome");
    const returnTo=state.playerReturnView==="leaderboards"?"leaderboards":"home";
    button.dataset.view=returnTo;
    button.href=VIEW_ROUTES[returnTo];
    button.textContent=returnTo==="leaderboards"?"← BACK TO LEADERBOARD":"← BACK TO OVERVIEW";
    button.classList.remove("hidden");
  }

  function accountIdFromQuery(query) {
    const steam64 = query.match(/^https?:\/\/steamcommunity\.com\/profiles\/(\d+)/i);
    const numeric = steam64 ? steam64[1] : (/^\d+$/.test(query) ? query : null);
    if (numeric === null) return null;
    const value = BigInt(numeric);
    const base = 76561197960265728n;
    const max = 4294967295n;
    if (value >= base && value <= base + max) return String(value - base);
    if (value <= max) return String(value);
    throw new Error("Enter a valid 32-bit Steam account ID or SteamID64.");
  }

  function profileSearchQuery(query) {
    const vanity = query.match(/^https?:\/\/steamcommunity\.com\/id\/([^/?#]+)/i);
    return vanity ? decodeURIComponent(vanity[1]) : query;
  }

  function showPlayerChoices(players) {
    const requestVersion=++state.playerChoiceRequestVersion;
    const rows = players.map(player => {
      const avatar = /^https:\/\//i.test(player.avatarfull || "") ? `<img class="search-avatar" src="${esc(player.avatarfull)}" alt="" loading="lazy">` : "";
      return `<button class="player-choice" type="button" data-account-id="${esc(player.account_id)}" data-player-name="${esc(player.personaname)}" data-profile-url="${esc(player.profileurl)}" data-avatar="${esc(player.avatarfull)}">${avatar}<span class="player-choice-details"><b>${esc(player.personaname || "Unknown player")}</b><small>Account ID ${esc(player.account_id)}${player.countrycode ? ` · ${esc(player.countrycode)}` : ""}</small><span class="player-choice-rank" data-player-choice-rank="${esc(player.account_id)}">Loading rank…</span></span><i>${fmt(player.matches_played_last_30d)} recent matches</i></button>`;
    }).join("");
    $("#playerResult").innerHTML = players.length
      ? `<div class="player-choice-list"><p class="muted">Select the correct Steam profile:</p>${rows}</div>`
      : '<div class="empty-panel"><div><h3>No players found</h3><p>Try a more specific name or search using a Steam account ID.</p></div></div>';
    if(players.length) loadPlayerChoiceRanks(players,requestVersion);
  }

  async function loadPlayerChoiceRanks(players,requestVersion) {
    const ids=[...new Set(players.map(player=>String(player.account_id)).filter(id=>/^\d{1,10}$/.test(id)&&BigInt(id)<=4294967295n))];
    if(!ids.length) return;
    try {
      const ranks=normalizeList(await DeadlockAPI.playerRanks(ids));
      if(requestVersion!==state.playerChoiceRequestVersion||!$("#playerResult .player-choice-list")) return;
      let rankAssetError="";
      try { await loadRankAssets(); }
      catch(error) { rankAssetError=error.message||String(error); }
      const ranksById=new Map(ranks.map(rank=>[String(rank.account_id),rank]));
      for(const id of ids) {
        const element=[...document.querySelectorAll(".player-choice-rank")].find(node=>node.dataset.playerChoiceRank===id);
        if(!element) continue;
        const rank=ranksById.get(id);
        if(!rank||rank.rank===undefined||rank.rank===null) {
          element.textContent="No rank data returned";
          continue;
        }
        const image=rankIcon(rank,"small");
        element.innerHTML=`${image?`<img src="${esc(image)}" alt="" loading="lazy" referrerpolicy="no-referrer">`:""}<b>${esc(rankName(rank))}</b>`;
      }
      if(rankAssetError) {
        const note=document.createElement("p");
        note.className="api-note";
        note.textContent=`Rank names or icons are unavailable: ${rankAssetError}`;
        $("#playerResult .player-choice-list")?.append(note);
      }
    } catch(error) {
      if(requestVersion!==state.playerChoiceRequestVersion||!$("#playerResult .player-choice-list")) return;
      for(const element of document.querySelectorAll(".player-choice-rank")) element.textContent="Rank lookup unavailable";
      const note=document.createElement("p");
      note.className="api-note";
      note.textContent=`Could not load candidate ranks: ${error.message||error}`;
      $("#playerResult .player-choice-list")?.append(note);
    }
  }

  async function resolvePlayer(query) {
    state.matchDetailRequestVersion++;
    state.playerChoiceRequestVersion++;
    let id;
    try { id = accountIdFromQuery(query); }
    catch(error) { showToast(error.message); return; }
    if(state.view!=="profile") state.playerReturnView=state.view;
    state.view="profile";
    $("#homeHero").classList.add("hidden");
    $("#overviewStats").classList.add("hidden");
    $("#featureSection").classList.add("hidden");
    $("#dynamicSection").classList.add("hidden");
    $("#playerSection").classList.remove("hidden");
    configurePlayerBackButton();
    document.querySelectorAll(".nav-link").forEach(b=>b.classList.remove("active"));
    $("#playerResult").classList.remove("empty-panel");
    $("#playerResult").innerHTML='<div class="loading">SEARCHING PLAYERS…</div>';
    window.scrollTo({top:0,behavior:"smooth"});
    try {
      if (id !== null) {
        const profiles = await DeadlockAPI.playerSteam(id);
        await loadPlayer(id,Array.isArray(profiles)?profiles[0]:null);
        return;
      }
      const players=await DeadlockAPI.searchPlayers(profileSearchQuery(query));
      if (!Array.isArray(players) || !players.length) {
        showPlayerChoices([]);
        return;
      }
      if (players.length===1) {
        await loadPlayer(String(players[0].account_id),players[0]);
        return;
      }
      showPlayerChoices(players);
    } catch(error) {
      renderError($("#playerResult"),error,"Player search failed");
      setApiStatus("API UNAVAILABLE",false);
    }
  }

  async function loadPlayer(id, profile=null) {
    if (!/^\d{1,10}$/.test(String(id)) || BigInt(id)>4294967295n) { showToast("Please enter a valid Steam account ID."); return; }
    state.matchDetailRequestVersion++;
    state.heroRequestVersion++;
    state.playerChoiceRequestVersion++;
    if(state.view!=="profile") state.playerReturnView=state.view;
    state.lastSearch=id; state.view="profile";
    $("#homeHero").classList.add("hidden");
    $("#overviewStats").classList.add("hidden");
    $("#featureSection").classList.add("hidden");
    $("#dynamicSection").classList.add("hidden");
    $("#playerSection").classList.remove("hidden");
    configurePlayerBackButton();
    document.querySelectorAll(".nav-link").forEach(b=>b.classList.remove("active"));
    $("#playerResult").classList.remove("empty-panel");
    $("#playerResult").innerHTML='<div class="loading">LOADING PLAYER DATA…</div>';
    window.scrollTo({top:0,behavior:"smooth"});
    try {
      const data={profile,matches:[],rank:null,region:null,heroes:[]};
      const errors=[];
      if (!data.profile) {
        try { const profiles=await DeadlockAPI.playerSteam(id); data.profile=Array.isArray(profiles)?profiles[0]:null; }
        catch(error) {
          errors.push(error);
          if (/API returned 503|API returned 504/.test(error.message||"")) throw error;
        }
      }
      for (const [key,request] of [
        ["rank",()=>DeadlockAPI.playerRank(id)],
        ["region",()=>DeadlockAPI.playerRegion(id)],
        ["matches",()=>DeadlockAPI.playerMatches(id)],
        ["heroes",()=>DeadlockAPI.heroStats(id)]
      ]) {
        try {
          const value=await request();
          data[key]=key==="matches"||key==="heroes"?normalizeList(value):value;
        } catch(error) {
          errors.push(error);
          if (/API returned 503|API returned 504/.test(error.message||"")) break;
        }
      }
      const {matches,rank,region,heroes}=data;
      if (matches.length || heroes.length) {
        try { await loadHeroAssets(); }
        catch(error) { errors.push(error); }
      }
      const rankRecord=Array.isArray(rank)?rank[0]:rank;
      if (rankRecord?.rank!==undefined&&rankRecord?.rank!==null) {
        try { await loadRankAssets(); }
        catch(error) { errors.push(error); }
      }
      if (!matches.length && !rank && !region && !heroes.length) {
        const err = errors[0] || new Error("No player data was returned.");
        throw err;
      }
      state.player={id,matches,rank,region,heroes,profile:data.profile,matchesVisible:MATCHES_PER_PAGE,partialErrors:errors.length};
      renderPlayer(state.player, errors.length);
      setApiStatus("API CONNECTED",true);
    } catch(error) {
      renderError($("#playerResult"),error,"Player lookup failed");
      setApiStatus("API UNAVAILABLE",false);
    }
  }

  function buildPlayerActivity(matches) {
    const activityByDate=new Map();
    const today=new Date();
    today.setHours(0,0,0,0);
    const now=Date.now();
    const weekStart=new Date(today);
    weekStart.setDate(weekStart.getDate()-6);
    let weekMatches=0;
    let weekWins=0;
    let weekLosses=0;
    for(const match of matches) {
      const timestamp=Number(match.start_time);
      if(!Number.isFinite(timestamp)||timestamp<=0) continue;
      const date=new Date(timestamp*1000);
      const key=`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}`;
      const day=activityByDate.get(key)||{count:0,wins:0,losses:0};
      day.count++;
      if(match.player_match_outcome===1) day.wins++;
      if(match.player_match_outcome===2) day.losses++;
      activityByDate.set(key,day);
      if(date>=weekStart&&date.getTime()<=now) {
        weekMatches++;
        if(match.player_match_outcome===1) weekWins++;
        if(match.player_match_outcome===2) weekLosses++;
      }
    }
    const start=new Date(today);
    start.setDate(start.getDate()-77-start.getDay());
    const maxCount=Math.max(1,...Array.from(activityByDate.values(),day=>day.count));
    const cells=[];
    for(let index=0;index<84;index++) {
      const date=new Date(start);
      date.setDate(start.getDate()+index);
      const key=`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}`;
      const day=activityByDate.get(key)||{count:0,wins:0,losses:0};
      const level=day.count?Math.max(1,Math.ceil(day.count/maxCount*4)):0;
      const label=date.toLocaleDateString(undefined,{weekday:"short",month:"short",day:"numeric",year:"numeric"});
      const future=date>today;
      const description=future?"":`${day.count} matches · ${day.wins} wins · ${day.losses} losses`;
      cells.push(`<span class="profile-activity-day level-${future?0:level}${future?" is-future":""}" title="${esc(future?label:`${label}: ${description}`)}" aria-label="${esc(future?`${label}: no data`:`${label}: ${description}`)}"></span>`);
    }
    const labels=["Sun","Mon","Tue","Wed","Thu","Fri","Sat"].map(day=>`<span>${day}</span>`).join("");
    const gamesLabel=`${fmt(weekWins)}W ${fmt(weekLosses)}L · ${fmt(weekMatches)} games`;
    return `<section class="data-card profile-activity-card" id="profile-activity">
      <div class="profile-recent-heading"><h3>RECENT ACTIVITY</h3><span>LAST 12 WEEKS</span></div>
      <div class="profile-activity-chart"><div class="profile-activity-weekdays">${labels}</div><div class="profile-activity-grid" role="img" aria-label="Match activity for the last 12 weeks">${cells.join("")}</div></div>
      <div class="profile-activity-footer"><span>LESS <i class="level-0"></i><i class="level-1"></i><i class="level-2"></i><i class="level-3"></i><i class="level-4"></i> MORE</span><strong>PAST 7 DAYS <b>${gamesLabel}</b></strong></div>
      <p class="profile-activity-note">Based on match history returned by the API.</p>
    </section>`;
  }

  function renderPlayer(p, partialErrors=0) {
    state.matchDetailRequestVersion++;
    state.matchDetailTrigger=null;
    state.openMatchDetailId="";
    const rankObj = Array.isArray(p.rank) ? p.rank[0] : p.rank;
    const rankLabel = rankName(rankObj);
    const rankImage=rankIcon(rankObj,"large");
    const regionName = formatServerRegion(first(p.region?.region,p.region?.name,p.region?.current_region,p.region?.region_name));
    const wins = p.matches.filter(m=>m.player_match_outcome===1).length;
    const losses = p.matches.filter(m=>m.player_match_outcome===2).length;
    const matchCount = p.matches.length;
    const matchesVisible=Math.min(p.matchesVisible??MATCHES_PER_PAGE,p.matches.length);
    const winRatePercent=wins+losses?Math.round(wins/(wins+losses)*100):0;
    const winRate=wins+losses?`${winRatePercent}%`:"—";
    const averageKda=matchCount
      ? ["player_kills","player_deaths","player_assists"].map(key=>(p.matches.reduce((sum,match)=>sum+Number(match[key]||0),0)/matchCount).toFixed(1)).join(" / ")
      : "—";
    const heroMatchCount=h=>Number(first(h.matches_played,h.matches,h.match_count,h.games_played))||0;
    const orderedHeroes=p.heroes.slice().sort((a,b)=>heroMatchCount(b)-heroMatchCount(a));
    const heroRows=orderedHeroes.slice(0,8).map(h=>{
      const games=heroMatchCount(h);
      const heroWins=Number(first(h.wins,h.win_count))||0;
      return `<tr><td>${esc(first(h.hero_name,h.name,heroName(h.hero_id)))}</td><td>${fmt(games)}</td><td>${fmt(heroWins)}</td><td>${games?`${Math.round(heroWins/games*100)}%`:"—"}</td></tr>`;
    }).join("");
    const topHeroCards=orderedHeroes.slice(0,3).map((h,index)=>{
      const name=first(h.hero_name,h.name,heroName(h.hero_id));
      const image=safeHeroImage(h.hero_id);
      const games=heroMatchCount(h);
      const heroWins=Number(first(h.wins,h.win_count))||0;
      const heroWinRate=games?Math.round(heroWins/games*100):0;
      const kills=Number(h.kills)||0;
      const deaths=Number(h.deaths)||0;
      const assists=Number(h.assists)||0;
      const kda=deaths?((kills+assists)/deaths).toFixed(2):"—";
      return `<article class="profile-top-hero-card"><span class="profile-top-hero-number">${String(index+1).padStart(2,"0")}</span>${image?`<img src="${esc(image)}" alt="" loading="lazy" referrerpolicy="no-referrer">`:'<span class="profile-top-hero-placeholder">HERO</span>'}<div><strong>${esc(name)}</strong><small>${fmt(games)} matches · ${kda} KDA</small></div><b>${heroWinRate}%</b></article>`;
    }).join("");
    const compactMetric=value=>Number.isFinite(value)?new Intl.NumberFormat(undefined,{notation:"compact",maximumFractionDigits:1}).format(value):"—";
    const soulRows=p.matches.filter(match=>match.net_worth!==undefined&&match.net_worth!==null&&Number.isFinite(Number(match.net_worth)));
    const averageSouls=soulRows.length?soulRows.reduce((sum,match)=>sum+Number(match.net_worth),0)/soulRows.length:NaN;
    const damageRows=p.heroes.filter(hero=>hero.total_player_damage!==undefined&&hero.total_player_damage!==null&&heroMatchCount(hero)>0);
    const damageMatches=damageRows.reduce((sum,hero)=>sum+heroMatchCount(hero),0);
    const averageDamage=damageMatches?damageRows.reduce((sum,hero)=>sum+Number(hero.total_player_damage||0),0)/damageMatches:NaN;
    const networthRows=p.heroes.filter(hero=>hero.networth_per_min!==undefined&&hero.networth_per_min!==null&&Number.isFinite(Number(hero.networth_per_min))&&heroMatchCount(hero)>0);
    const networthMatches=networthRows.reduce((sum,hero)=>sum+heroMatchCount(hero),0);
    const averageNetworthPerMinute=networthMatches?networthRows.reduce((sum,hero)=>sum+Number(hero.networth_per_min)*heroMatchCount(hero),0)/networthMatches:NaN;
    const activityCard=buildPlayerActivity(p.matches);
    const matchRows = p.matches.slice(0,matchesVisible).map(m=>{
      const won = m.player_match_outcome===1;
      const lost = m.player_match_outcome===2;
      const result = matchOutcomeLabel(m.player_match_outcome);
      const hero = first(m.hero_name,m.hero,heroName(m.hero_id));
      const date = first(m.start_time,m.match_start_time,m.created_at,m.timestamp);
      const dateText = date ? new Date(Number(date)*1000).toLocaleString(undefined,{month:"short",day:"numeric",year:"numeric",hour:"numeric",minute:"2-digit"}) : "—";
      const matchDuration=Number(m.match_duration_s);
      const durationText=Number.isFinite(matchDuration)&&matchDuration>0?`${Math.floor(matchDuration/60)}:${String(matchDuration%60).padStart(2,"0")}`:"—";
      const icon=state.heroImages.get(String(m.hero_id));
      const resultClass=won?"match-win":lost?"match-loss":"match-unscored";
      const matchId=first(m.match_id,m.id);
      const hasDetails=/^\d+$/.test(String(matchId??""));
      const details=hasDetails?`<button class="match-detail-action" type="button" data-match-detail-id="${esc(matchId)}" aria-expanded="false" aria-controls="match-details-${esc(matchId)}">MATCH DETAILS <span aria-hidden="true">⌄</span></button>`:"";
      const detailDropdown=hasDetails?`<div class="match-detail-dropdown" id="match-details-${esc(matchId)}" data-match-detail-slot="${esc(matchId)}" hidden></div>`:"";
      return `<article class="profile-match-card ${resultClass}" tabindex="0" aria-label="Match ${fmt(matchId)}: ${esc(result)}, ${esc(hero)}, ${durationText}" aria-keyshortcuts="Enter Space"><div class="match-card-result"><b>${esc(result)}</b><small>${esc(dateText)}</small></div><div class="match-card-hero">${icon&&/^https:\/\//i.test(icon)?`<img src="${esc(icon)}" alt="" loading="lazy">`:""}<strong>${esc(hero)}</strong></div><div class="match-card-kda"><b>${fmt(first(m.player_kills,m.kills))} / ${fmt(first(m.player_deaths,m.deaths))} / ${fmt(first(m.player_assists,m.assists))}</b><small>K / D / A</small></div><div class="match-card-meta"><span>${durationText}</span><span>MATCH ${fmt(matchId)}</span>${details}</div>${detailDropdown}</article>`;
    }).join("");
    const profileName=first(p.profile?.personaname,"");
    const avatar=/^https:\/\//i.test(p.profile?.avatarfull||"")?`<img class="profile-avatar" src="${esc(p.profile.avatarfull)}" alt="" loading="lazy">`:"";
    const steamUrl=/^https:\/\/steamcommunity\.com\//i.test(p.profile?.profileurl||"")?p.profile.profileurl:"";
    $("#playerResult").innerHTML=`
      ${partialErrors?`<div class="api-note">${partialErrors} data request(s) could not be loaded. Some sections may be incomplete.</div>`:""}
      <div class="player-profile-layout">
        <header class="player-profile-header" id="profile-overview">
          ${avatar}<div class="player-profile-identity"><div class="profile-id">STEAM ACCOUNT // ${esc(p.id)}</div>${profileName?`<h3>${esc(profileName)}</h3>`:""}${steamUrl?`<a class="steam-profile-link" href="${esc(steamUrl)}" target="_blank" rel="noopener noreferrer">VIEW STEAM PROFILE ↗</a>`:""}</div>
          <div class="profile-region-chip"><span>REGION</span><b>${esc(regionName||"—")}</b></div>
        </header>
        <div class="profile-dashboard-grid">
          <aside class="profile-sidebar">
            <nav class="profile-section-nav" aria-label="Player profile sections">
              <span>PLAYER DASHBOARD</span>
              <button type="button" class="is-active" data-profile-target="profile-overview">OVERVIEW</button>
              <button type="button" data-profile-target="profile-heroes">HEROES</button>
              <button type="button" data-profile-target="profile-performance">PERFORMANCE</button>
              <button type="button" data-profile-target="profile-activity">ACTIVITY</button>
              <button type="button" data-profile-target="profile-matches">MATCH HISTORY</button>
            </nav>
            <section class="profile-rank-card"><span class="profile-panel-label">CURRENT RANK</span>${rankImage?`<img class="profile-rank-icon" src="${esc(rankImage)}" alt="" aria-hidden="true">`:""}<strong>${esc(rankLabel)}</strong></section>
            <div class="data-card profile-hero-card" id="profile-hero-performance"><h3>HERO PERFORMANCE</h3><div style="overflow-x:auto"><table class="data-table"><thead><tr><th>HERO</th><th>MATCHES</th><th>WINS</th><th>WIN RATE</th></tr></thead><tbody>${heroRows || '<tr><td colspan="4">No hero statistics returned for this player.</td></tr>'}</tbody></table></div></div>
            ${activityCard}
          </aside>
          <div class="profile-main-column">
            <section class="data-card profile-top-heroes" id="profile-heroes">
              <div class="profile-recent-heading"><h3>TOP HEROES</h3><span>${fmt(p.heroes.length)} heroes</span></div>
              <div class="profile-top-hero-grid">${topHeroCards||'<p class="muted">No hero performance data returned.</p>'}</div>
            </section>
            <section class="profile-summary-card" id="profile-performance">
              <div class="profile-winrate"><div class="profile-winrate-ring" style="--win-rate:${winRatePercent}%"><strong>${esc(winRate)}</strong></div><span>WIN RATE</span></div>
              <div class="profile-summary-stat"><span>WINS / LOSSES</span><strong>${fmt(wins)} / ${fmt(losses)}</strong><small>${fmt(wins+losses)} scored matches</small></div>
              <div class="profile-summary-stat"><span>MATCHES</span><strong>${fmt(matchCount)}</strong><small>Returned by the API</small></div>
              <div class="profile-summary-stat"><span>AVG K / D / A</span><strong>${esc(averageKda)}</strong><small>Across returned matches</small></div>
              <div class="profile-summary-stat"><span>AVG SOULS</span><strong>${esc(compactMetric(averageSouls))}</strong><small>Across matches with net-worth data</small></div>
              <div class="profile-summary-stat"><span>AVG DAMAGE</span><strong>${esc(compactMetric(averageDamage))}</strong><small>Per hero-stat match</small></div>
              <div class="profile-summary-stat"><span>NET WORTH / MIN</span><strong>${esc(compactMetric(averageNetworthPerMinute))}</strong><small>Weighted by hero matches</small></div>
            </section>
            <section class="data-card profile-recent-card" id="profile-matches">
              <div class="profile-recent-heading"><h3>RECENT MATCHES</h3><span>${fmt(matchCount)} matches</span></div>
              <div class="profile-match-list">${matchRows||'<div class="profile-empty-matches">No match history returned.</div>'}</div>
              ${matchesVisible<p.matches.length?'<button class="show-more-matches" type="button" data-show-more-matches>SHOW MORE MATCHES</button>':""}
            </section>
          </div>
        </div>
      </div>
      `;
  }

  function matchClock(seconds) {
    const value=Number(seconds);
    if (!Number.isFinite(value)||value<0) return "—";
    const total=Math.floor(value);
    return `${Math.floor(total/60)}:${String(total%60).padStart(2,"0")}`;
  }

  async function loadMatchDetails(matchId,accountId,trigger) {
    if (!/^\d+$/.test(String(matchId))) return;
    const container=document.querySelector(`[data-match-detail-slot="${matchId}"]`);
    if (!container) return;
    state.matchDetailTrigger=trigger;
    const requestVersion=++state.matchDetailRequestVersion;
    container.innerHTML='<div class="loading">LOADING MATCH DETAILS…</div>';
    try {
      const metadata=await DeadlockAPI.matchMetadata(matchId);
      if (requestVersion!==state.matchDetailRequestVersion||state.view!=="profile"||state.openMatchDetailId!==String(matchId)) return;
      const info=metadata?.match_info;
      const players=Array.isArray(info?.players)?info.players:[];
      if (!info||!players.length) throw new Error("The API did not return player metadata for this match.");
      const focus=players.find(player=>String(player.account_id)===String(accountId));
      if (!focus) throw new Error("This match's metadata does not include the selected player's account.");

      const errors=[];
      try { await loadHeroAssets(); }
      catch(error) { errors.push(`Hero names and portraits unavailable: ${error.message||error}`); }
      try { await loadItemAssets(); }
      catch(error) { errors.push(`Item and ability names and icons unavailable: ${error.message||error}`); }
      const accountIds=players.map(player=>String(player.account_id)).filter(id=>/^\d{1,10}$/.test(id));
      const profileById=new Map();
      if (accountIds.length) {
        try {
          const profiles=normalizeList(await DeadlockAPI.playerSteams(accountIds));
          profiles.forEach(profile=>{ if(profile?.account_id!=null) profileById.set(String(profile.account_id),profile); });
        } catch(error) {
          errors.push(`Steam display names unavailable: ${error.message||error}`);
        }
      }
      if (requestVersion!==state.matchDetailRequestVersion||state.view!=="profile"||state.openMatchDetailId!==String(matchId)||String(state.player?.id)!==String(accountId)) return;

      const team=Number(focus.team);
      const teammates=players.filter(player=>Number(player.team)===team);
      const opponents=players.filter(player=>Number(player.team)!==team);
      const playerRow=player=>{
        const id=String(player.account_id??"");
        const profile=profileById.get(id);
        const name=first(profile?.personaname,`Account ${id}`);
        const hero=heroName(player.hero_id);
        const image=safeHeroImage(player.hero_id);
        return `<div class="match-detail-player ${id===String(accountId)?"is-selected":""}">
          ${image?`<img src="${esc(image)}" alt="" loading="lazy" referrerpolicy="no-referrer">`:""}
          <div class="match-detail-player-name"><button class="match-player-profile" type="button" data-account-id="${esc(id)}" data-player-name="${esc(name)}" data-profile-url="${esc(profile?.profileurl||"")}" data-avatar="${esc(profile?.avatarfull||"")}">${esc(name)} ↗</button><small>${esc(hero)}${id===String(accountId)?" · YOU":""}</small></div>
          <b class="match-detail-kda">${fmt(player.kills)} / ${fmt(player.deaths)} / ${fmt(player.assists)}</b>
        </div>`;
      };
      const matchEvents=(Array.isArray(focus.items)?focus.items:[]).slice().sort((a,b)=>(Number(a.game_time_s)||0)-(Number(b.game_time_s)||0));
      const itemEvents=matchEvents.filter(event=>state.itemTypes.get(String(event.item_id))!=="ability");
      const abilityEvents=matchEvents.filter(event=>state.itemTypes.get(String(event.item_id))==="ability");
      const phases=[
        {name:"LANING",range:"0–10 MIN",start:0,end:600},
        {name:"MID GAME",range:"10–22 MIN",start:600,end:1320},
        {name:"LATE GAME",range:"22+ MIN",start:1320,end:Infinity}
      ];
      const renderItemEvent=item=>{
        const image=safeItemImage(item.item_id);
        const name=state.itemNames.get(String(item.item_id))||`Item ${item.item_id}`;
        const soldAt=Number(item.sold_time_s);
        return `<li class="match-item-event">
          <time>${matchClock(item.game_time_s)}</time>
          ${image?`<img src="${esc(image)}" alt="" loading="lazy" referrerpolicy="no-referrer">`:`<span class="match-item-image-fallback">ITEM</span>`}
          <strong>${esc(name)}</strong>
          ${Number.isFinite(soldAt)&&soldAt>0?`<small>SOLD ${matchClock(soldAt)}</small>`:""}
        </li>`;
      };
      const itemPhases=phases.map(phase=>{
        const events=itemEvents.filter(event=>{
          const time=Number(event.game_time_s);
          return Number.isFinite(time)&&time>=phase.start&&time<phase.end;
        });
        return `<section class="match-item-phase">
          <div class="match-item-phase-heading"><h5>${phase.name}</h5><span>${phase.range}</span></div>
          <ol class="match-item-phase-list">${events.map(renderItemEvent).join("")||'<li class="muted">No item purchases in this phase.</li>'}</ol>
        </section>`;
      }).join("");
      const abilityGroups=new Map();
      abilityEvents.forEach((ability,index)=>{
        const id=String(ability.item_id);
        if (!abilityGroups.has(id)) abilityGroups.set(id,{ability,events:[]});
        const group=abilityGroups.get(id);
        const rank=Number(ability.upgrade_id)===0?0:group.events.filter(entry=>Number(entry.event.upgrade_id)!==0).length+1;
        group.events.push({event:ability,order:index+1,rank});
      });
      const skillCount=abilityEvents.length;
      const skillHeaders=Array.from({length:skillCount},(_,index)=>`<span>${index+1}</span>`).join("");
      const abilityRows=[...abilityGroups.values()].map(group=>{
        const {ability,events}=group;
        const image=safeItemImage(ability.item_id);
        const name=state.itemNames.get(String(ability.item_id))||`Ability ${ability.item_id}`;
        const eventsByOrder=new Map(events.map(entry=>[entry.order,entry]));
        const cells=abilityEvents.map((_,index)=>{
          const entry=eventsByOrder.get(index+1);
          if (!entry) return '<span class="match-skill-cell"></span>';
          const unlocked=Number(entry.event.upgrade_id)===0;
          const marker=unlocked?"◆":entry.rank;
          const kind=unlocked?"unlock":"upgrade";
          const description=unlocked?"unlock":`upgrade ${entry.rank}`;
          return `<span class="match-skill-cell"><span class="match-skill-marker is-${kind}" title="${esc(name)} · ${description} · ${matchClock(entry.event.game_time_s)}" aria-label="${esc(name)} ${description} at ${matchClock(entry.event.game_time_s)}">${marker}</span></span>`;
        }).join("");
        return `<div class="match-skill-row">
          <div class="match-skill-ability">
            ${image?`<img src="${esc(image)}" alt="" loading="lazy" referrerpolicy="no-referrer">`:`<span class="match-item-image-fallback">ABILITY</span>`}
            <strong>${esc(name)}</strong>
          </div>
          ${cells}
        </div>`;
      }).join("");
      const outcome=focus.player_match_outcome==null
        ? (Number(info.winning_team)===team?"WIN":"LOSS")
        : matchOutcomeLabel(focus.player_match_outcome);
      const duration=matchClock(info.duration_s);
      const startTime=Number(info.start_time);
      const dateText=Number.isFinite(startTime)&&startTime>0?new Date(startTime*1000).toLocaleString(undefined,{month:"short",day:"numeric",year:"numeric",hour:"numeric",minute:"2-digit"}):"";
      container.innerHTML=`
        <section class="match-detail-panel" aria-label="Match ${esc(matchId)} details">
          <div class="match-detail-heading">
            <div><span class="profile-panel-label">MATCH DETAILS</span><h3>MATCH ${fmt(matchId)}</h3></div>
            <button type="button" class="match-detail-close" data-close-match-detail aria-label="Close match details">×</button>
          </div>
          <div class="match-detail-overview"><span>${esc(outcome)}</span><span>${esc(heroName(focus.hero_id))}</span><span>${esc(duration)}</span>${dateText?`<span>${esc(dateText)}</span>`:""}</div>
          ${errors.map(error=>`<div class="api-note">${esc(error)}</div>`).join("")}
          <div class="match-detail-team-grid">
            <section class="match-detail-team"><h4>YOUR TEAM</h4>${teammates.map(playerRow).join("")||'<p class="muted">Team lineup unavailable.</p>'}</section>
            <section class="match-detail-team"><h4>OPPONENTS</h4>${opponents.map(playerRow).join("")||'<p class="muted">Opponent lineup unavailable.</p>'}</section>
          </div>
          <section class="match-detail-build">
            <h4>ITEM BUILD · ${esc(heroName(focus.hero_id))}</h4>
            <p class="muted">Item purchases are grouped by match phase. Items sold during the match are marked where the API provides a sold time.</p>
            <div class="match-item-phases">${itemPhases}</div>
          </section>
          <section class="match-detail-build match-ability-build">
            <h4>SKILL ORDER</h4>
            <p class="muted">Columns show the order spells were leveled. Purple marks an unlock; numbered markers show upgrades. Hover a marker for its match time.</p>
            ${skillCount?`<div class="match-skill-order"><div class="match-skill-grid" style="--skill-count:${skillCount}">
              <div class="match-skill-header"><strong>SPELL</strong>${skillHeaders}</div>
              ${abilityRows}
            </div></div>
            <div class="match-skill-legend"><span><i class="is-unlock">◆</i> UNLOCK</span><span><i class="is-upgrade">1</i> UPGRADE</span></div>`:'<p class="muted">No ability upgrades were returned for this player.</p>'}
          </section>
        </section>`;
      if (trigger?.isConnected) trigger.setAttribute("aria-expanded","true");
    } catch(error) {
      if (requestVersion===state.matchDetailRequestVersion&&state.view==="profile"&&state.openMatchDetailId===String(matchId)) {
        renderError(container,error,"Match details unavailable");
        container.insertAdjacentHTML("beforeend",'<button class="match-detail-dismiss" type="button" data-close-match-detail>CLOSE DETAILS</button>');
      }
    }
  }

  function viewFromPath(pathname) {
    let normalized=decodeURIComponent(pathname).replace(/\/index\.html$/i,"").replace(/\/+$/,"").toLocaleLowerCase();
    if(!normalized) normalized="/";
    return Object.entries(VIEW_ROUTES).find(([,route])=>route!=="/"&&(route.toLocaleLowerCase()===normalized||normalized.endsWith(route.toLocaleLowerCase())))?.[0]||"home";
  }

  function updatePageMetadata(view) {
    const metadata=PAGE_METADATA[view];
    if(!metadata) return;
    document.title=metadata.title;
    const description=document.querySelector('meta[name="description"]');
    if(description) description.content=metadata.description;
    const canonical=document.querySelector('link[rel="canonical"]');
    if(canonical) canonical.href=`https://deadlockprofile.com${VIEW_ROUTES[view]}`;
    const openGraphTitle=document.querySelector('meta[property="og:title"]');
    if(openGraphTitle) openGraphTitle.content=metadata.title;
    const openGraphDescription=document.querySelector('meta[property="og:description"]');
    if(openGraphDescription) openGraphDescription.content=metadata.description;
    const openGraphUrl=document.querySelector('meta[property="og:url"]');
    if(openGraphUrl) openGraphUrl.content=`https://deadlockprofile.com${VIEW_ROUTES[view]}`;
  }

  function navigateToView(view) {
    const route=VIEW_ROUTES[view]||VIEW_ROUTES.home;
    if(["http:","https:"].includes(window.location.protocol)&&window.location.pathname!==route) {
      window.history.pushState({view},"",route);
    }
    setView(view);
  }

  function setView(view) {
    if(activeMatchesRefreshTimer) { clearTimeout(activeMatchesRefreshTimer); activeMatchesRefreshTimer=null; }
    state.matchDetailRequestVersion++;
    state.view=view;
    state.heroRequestVersion++;
    updatePageMetadata(view);
    document.querySelectorAll(".nav-link").forEach(b=>{b.classList.toggle("active",b.dataset.view===view);b.toggleAttribute("aria-current",b.dataset.view===view);});
    $("#homeHero").classList.toggle("hidden",view!=="home");
    $("#overviewStats").classList.toggle("hidden",view!=="home");
    $("#featureSection").classList.toggle("hidden",view!=="home");
    $("#playerSection").classList.toggle("hidden",view!=="profile");
    $("#dynamicSection").classList.toggle("hidden",view==="home" || view==="profile");
    $("#playerBackHome").classList.toggle("hidden",view!=="profile");
    $(".main-nav").classList.remove("open");
    $("#mobileMenu").setAttribute("aria-expanded","false");
    if(view==="home") window.scrollTo({top:0,behavior:"smooth"});
    if(view==="heroes") loadHeroes();
    if(view==="builds") loadBuildsPage();
    if(view==="matches") loadActiveMatches({silent:state.activeMatches.length>0});
    if(view==="leaderboards") loadLeaderboard();
    if(view==="statistics") loadStatistics();
  }

  async function loadHeroes() {
    $("#dynamicEyebrow").textContent="THE ROSTER"; $("#dynamicTitle").innerHTML='HERO <span>STATISTICS</span>';
    $("#dynamicContent").innerHTML='<div class="loading">LOADING HERO DATA…</div>';
    const requestVersion=state.heroRequestVersion;
    try {
      const heroes=(await loadHeroAssets()).filter(hero=>hero.player_selectable!==false&&hero.disabled!==true&&hero.in_development!==true&&hero.prerelease_only!==true).sort((a,b)=>a.name.localeCompare(b.name));
      if (requestVersion!==state.heroRequestVersion || state.view!=="heroes") return;
      if (!heroes.length) throw new Error("The API returned no selectable heroes.");
      const options=heroes.map(hero=>`<option value="${esc(hero.id)}">${esc(hero.name)}</option>`).join("");
      const regions=LEADERBOARD_REGIONS.map(({value,label})=>`<option value="${value}">${label}</option>`).join("");
      $("#dynamicContent").innerHTML=`
        <div class="hero-explorer-controls">
          <label>HERO<select id="heroSelector">${options}</select></label>
          <label>REGION<select id="heroRegion">${regions}</select></label>
        </div>
        <div id="heroExplorerData"></div>`;
      $("#heroSelector").addEventListener("change",loadHeroExplorer);
      $("#heroRegion").addEventListener("change",loadHeroExplorer);
      await loadHeroExplorer();
      setApiStatus("API CONNECTED",true);
    } catch(e) {
      if (requestVersion===state.heroRequestVersion && state.view==="heroes") renderError($("#dynamicContent"),e,"Hero statistics unavailable");
    }
  }

  async function loadBuildsPage() {
    $("#dynamicEyebrow").textContent="THE ARMORY";
    $("#dynamicTitle").innerHTML='TOP <span>BUILDS</span>';
    $("#dynamicContent").innerHTML='<div class="loading">LOADING HERO ROSTER…</div>';
    const requestVersion=state.heroRequestVersion;
    try {
      const heroes=(await loadHeroAssets()).filter(hero=>hero.player_selectable!==false&&hero.disabled!==true&&hero.in_development!==true&&hero.prerelease_only!==true).sort((a,b)=>a.name.localeCompare(b.name));
      if (requestVersion!==state.heroRequestVersion||state.view!=="builds") return;
      if (!heroes.length) throw new Error("The API returned no selectable heroes.");
      if (!heroes.some(hero=>String(hero.id)===String(state.selectedBuildHeroId))) state.selectedBuildHeroId=String(heroes[0].id);
      const heroButtons=heroes.map(hero=>{
        const id=String(hero.id);
        const image=safeHeroImage(id);
        return `<button class="build-hero-option" type="button" data-build-hero-id="${esc(id)}" aria-pressed="${id===state.selectedBuildHeroId}">${image?`<img src="${esc(image)}" alt="" loading="lazy" referrerpolicy="no-referrer">`:""}<span>${esc(hero.name)}</span></button>`;
      }).join("");
      $("#dynamicContent").innerHTML=`
        <p class="muted builds-page-intro">Choose a hero to see popular saved builds and their match statistics. Build data is loaded for one hero at a time.</p>
        <div class="builds-page-layout">
          <aside class="builds-hero-picker">
            <label class="builds-hero-search">FIND A HERO<input id="buildHeroSearch" type="search" placeholder="Search heroes…" autocomplete="off"></label>
            <div class="builds-hero-list" id="buildHeroList">${heroButtons}</div>
          </aside>
          <div class="builds-results" id="topBuildStats"></div>
        </div>`;
      $("#buildHeroSearch").addEventListener("input",event=>{
        const query=event.target.value.trim().toLocaleLowerCase();
        document.querySelectorAll("#buildHeroList [data-build-hero-id]").forEach(button=>{
          button.classList.toggle("hidden",!button.textContent.toLocaleLowerCase().includes(query));
        });
      });
      await loadTopBuilds(state.selectedBuildHeroId);
      if(state.view==="builds") setApiStatus("API CONNECTED",true);
    } catch(error) {
      if (requestVersion===state.heroRequestVersion&&state.view==="builds") renderError($("#dynamicContent"),error,"Top builds unavailable");
    }
  }

  async function loadTopBuilds(heroId) {
    const container=$("#topBuildStats");
    if (!container) return;
    const requestVersion=++state.heroRequestVersion;
    state.selectedBuildHeroId=String(heroId);
    document.querySelectorAll("#buildHeroList [data-build-hero-id]").forEach(button=>{
      button.setAttribute("aria-pressed",String(button.dataset.buildHeroId)===state.selectedBuildHeroId?"true":"false");
    });
    container.innerHTML='<div class="loading">LOADING BUILD STATISTICS…</div>';
    try {
      const builds=normalizeList(await DeadlockAPI.heroBuildStats(heroId))
        .filter(build=>Number(build.hero_build_id)>0)
        .sort((a,b)=>(Number(b.matches)||0)-(Number(a.matches)||0)||(Number(b.wins)||0)-(Number(a.wins)||0))
        .slice(0,20);
      if (requestVersion!==state.heroRequestVersion||state.view!=="builds") return;
      const heroNameValue=heroName(heroId);
      const rows=builds.map((build,index)=>{
        const matches=Number(build.matches);
        const wins=Number(build.wins);
        const winRate=Number.isFinite(matches)&&matches>0&&Number.isFinite(wins)?`${Math.round(wins/matches*100)}%`:"—";
        return `<tr><td>${String(index+1).padStart(2,"0")}</td><td>${fmt(build.players)}</td><td>${fmt(build.matches)}</td><td>${fmt(build.wins)}</td><td>${winRate}</td><td><button class="hero-action" type="button" data-hero-build-id="${esc(build.hero_build_id)}">VIEW BUILD</button></td></tr>`;
      }).join("");
      container.innerHTML=`
        <div class="data-card top-builds-card">
          <div class="top-builds-heading"><div><span class="profile-panel-label">POPULAR BUILDS</span><h3>${esc(heroNameValue.toUpperCase())}</h3></div><span class="top-build-count">TOP ${fmt(builds.length)}</span></div>
          <p class="muted">Ranked by matches in the API’s available build data. Match, player, win, and win-rate figures are reported by the Deadlock API.</p>
          <div class="top-builds-table-wrap"><table class="data-table"><thead><tr><th>#</th><th>PLAYERS</th><th>MATCHES</th><th>WINS</th><th>WIN RATE</th><th></th></tr></thead><tbody>${rows||'<tr><td colspan="6">No build statistics returned for this hero.</td></tr>'}</tbody></table></div>
          <div id="heroBuildDetail"></div>
        </div>`;
      setApiStatus("API CONNECTED",true);
    } catch(error) {
      if (requestVersion===state.heroRequestVersion&&state.view==="builds") renderError(container,error,"Build statistics unavailable");
    }
  }

  async function loadHeroExplorer() {
    const heroId=$("#heroSelector")?.value;
    const region=$("#heroRegion")?.value || "Europe";
    const container=$("#heroExplorerData");
    if (!heroId || !container) return;
    const requestVersion=++state.heroRequestVersion;
    container.innerHTML='<div class="loading">LOADING HERO PLAYERS AND BUILDS…</div>';
    let players=[];
    let builds=[];
    const errors=[];
    try {
      const data=await DeadlockAPI.heroLeaderboard(region,heroId);
      players=Array.isArray(data?.entries)?data.entries:[];
    } catch(error) {
      errors.push(`Top players: ${error.message||error}`);
    }
    if (!errors.some(message=>/API returned 503|API returned 504/.test(message))) {
      try { builds=normalizeList(await DeadlockAPI.heroBuildStats(heroId)); }
      catch(error) { errors.push(`Build statistics: ${error.message||error}`); }
    }
    if (requestVersion!==state.heroRequestVersion || !document.getElementById("heroExplorerData")) return;
    const visiblePlayers=players.slice(0,30);
    const resolution=await resolveHeroLeaderboardCandidates(visiblePlayers,requestVersion);
    if(resolution.stale||requestVersion!==state.heroRequestVersion) return;
    if(resolution.error) errors.push(`Player rank comparison incomplete: ${resolution.error} A best-available account is shown for each row.`);
    const accountIds=visiblePlayers.map(player=>player.resolved_account_id).filter(Boolean);
    try { await loadLeaderboardSteamProfiles(accountIds); }
    catch(error) { errors.push(`Steam profile pictures unavailable: ${error.message||error}`); }
    if(requestVersion!==state.heroRequestVersion||!document.getElementById("heroExplorerData")) return;
    const playerRows=visiblePlayers.map((player,index)=>{
      const topHeroes=Array.isArray(player.top_hero_ids)&&player.top_hero_ids.length?player.top_hero_ids.map(heroName).join(", "):"—";
      return `<tr><td>${fmt(first(player.rank,index+1))}</td><td>${leaderboardPlayerCell(player)}</td><td>${esc(topHeroes)}</td></tr>`;
    }).join("");
    const buildRows=builds.filter(build=>Number(build.hero_build_id)>0)
      .sort((a,b)=>(Number(b.matches)||0)-(Number(a.matches)||0)||(Number(b.wins)||0)-(Number(a.wins)||0))
      .slice(0,20).map(build=>{
      const matches=Number(build.matches);
      const wins=Number(build.wins);
      const rate=Number.isFinite(matches)&&matches>0&&Number.isFinite(wins)?`${Math.round(wins/matches*100)}%`:"—";
      return `<tr><td>${fmt(build.hero_build_id)}</td><td>${fmt(build.players)}</td><td>${fmt(build.matches)}</td><td>${fmt(build.wins)}</td><td>${rate}</td><td><button class="hero-action" type="button" data-hero-build-id="${esc(build.hero_build_id)}">VIEW BUILD</button></td></tr>`;
    }).join("");
    const errorNotes=errors.map(error=>`<div class="api-note">${esc(error)}</div>`).join("");
    container.innerHTML=`
      ${errorNotes}
      <div class="data-card"><h3>TOP ${esc(heroName(heroId))} PLAYERS · ${esc(leaderboardRegionName(region))}</h3><p class="muted">Each name opens one best-match Steam profile, selected by latest reported rank when available. This is not proof of account ownership.</p><div style="overflow-x:auto"><table class="data-table"><thead><tr><th>#</th><th>PLAYER</th><th>TOP HEROES</th></tr></thead><tbody>${playerRows||'<tr><td colspan="3">No leaderboard players returned.</td></tr>'}</tbody></table></div></div>
      <div class="data-card hero-build-card"><h3>TOP BUILDS FOR ${esc(heroName(heroId).toUpperCase())}</h3><p class="muted">Ranked by match count in the available API data. Open a build to view its saved item and ability order.</p><div style="overflow-x:auto"><table class="data-table"><thead><tr><th>BUILD ID</th><th>PLAYERS</th><th>MATCHES</th><th>WINS</th><th>WIN RATE</th><th></th></tr></thead><tbody>${buildRows||'<tr><td colspan="6">No build statistics returned for this hero.</td></tr>'}</tbody></table></div></div>
      <div id="heroBuildDetail"></div>`;
  }

  async function loadHeroBuildDetail(heroId,buildId) {
    const container=$("#heroBuildDetail");
    if (!container) return;
    const requestVersion=state.heroRequestVersion;
    container.innerHTML='<div class="loading">LOADING BUILD DETAILS…</div>';
    try {
      const result=await DeadlockAPI.buildDetail(heroId,buildId);
      if (requestVersion!==state.heroRequestVersion) return;
      const build=result?.hero_build;
      if (!build) throw new Error("No saved build details were returned for this build ID.");
      let itemAssetError="";
      try { await loadItemAssets(); }
      catch(error) { itemAssetError=error.message||String(error); }
      if (requestVersion!==state.heroRequestVersion) return;
      const categories=Array.isArray(build.details?.mod_categories)?build.details.mod_categories:[];
      const groups=categories.map(category=>{
        const mods=Array.isArray(category.mods)?category.mods:[];
        const items=mods.map(mod=>{
          const itemId=String(mod.ability_id);
          const name=state.itemNames.get(itemId)||`Ability ${mod.ability_id}`;
          const image=safeItemImage(itemId);
          return `<li class="build-item">${image?`<img src="${esc(image)}" alt="" loading="lazy" referrerpolicy="no-referrer">`:""}<span class="build-item-copy"><strong>${esc(name)}</strong>${mod.annotation?`<small>${esc(mod.annotation)}</small>`:""}</span></li>`;
        }).join("");
        return `<section class="build-category"><h4>${esc(category.name)}</h4><ul class="build-item-list">${items||"<li>No items listed</li>"}</ul></section>`;
      }).join("");
      const abilityOrder=build.details?.ability_order?.currency_changes||[];
      const skillHeaders=Array.from({length:abilityOrder.length},(_,index)=>`<span>${index+1}</span>`).join("");
      const skillGroups=new Map();
      abilityOrder.forEach((change,index)=>{
        const id=String(change.ability_id);
        if(!skillGroups.has(id)) skillGroups.set(id,{abilityId:id,events:[]});
        skillGroups.get(id).events.push({change,step:index+1});
      });
      const skillRows=[...skillGroups.values()].map(group=>{
        const name=state.itemNames.get(group.abilityId)||`Ability ${group.abilityId}`;
        const image=safeItemImage(group.abilityId);
        const eventsByStep=new Map(group.events.map(entry=>[entry.step,entry.change]));
        const cells=abilityOrder.map((_,index)=>{
          const change=eventsByStep.get(index+1);
          if(!change) return '<span class="match-skill-cell"></span>';
          const unlocked=Number(change.currency_type)===2;
          const cost=Math.abs(Number(change.delta));
          const marker=unlocked?"◆":Number.isFinite(cost)?fmt(cost):"↑";
          const description=unlocked?"unlock":`upgrade · ${Number.isFinite(cost)?`${fmt(cost)} AP`:"AP cost unavailable"}`;
          const annotation=change.annotation?` · ${change.annotation}`:"";
          return `<span class="match-skill-cell"><span class="match-skill-marker is-${unlocked?"unlock":"upgrade"}" title="${esc(name)} · ${description}${esc(annotation)}" aria-label="${esc(name)} ${description}${esc(annotation)}">${marker}</span></span>`;
        }).join("");
        return `<div class="match-skill-row"><div class="match-skill-ability">${image?`<img src="${esc(image)}" alt="" loading="lazy" referrerpolicy="no-referrer">`:`<span class="match-item-image-fallback">ABILITY</span>`}<strong>${esc(name)}</strong></div>${cells}</div>`;
      }).join("");
      const abilityGraph=abilityOrder.length?`<h4>ABILITY ORDER</h4><p class="muted">This build’s spell leveling path. Hover a marker to see its unlock or upgrade cost.</p><div class="match-skill-order"><div class="match-skill-grid" style="--skill-count:${abilityOrder.length}"><div class="match-skill-header"><strong>SPELL</strong>${skillHeaders}</div>${skillRows}</div></div><div class="match-skill-legend"><span><i class="is-unlock">◆</i> UNLOCK</span><span><i class="is-upgrade">1</i> UPGRADE (AP COST)</span></div>`:"";
      container.innerHTML=`<div class="data-card hero-build-detail"><h3>${esc(build.name||`Build ${buildId}`)}</h3>${build.description?`<p class="muted">${esc(build.description)}</p>`:""}<p class="api-note">Build ID ${fmt(buildId)} · Build content supplied by the Deadlock API.</p>${itemAssetError?`<p class="api-note">Item names and images unavailable: ${esc(itemAssetError)}</p>`:""}<div class="build-categories">${groups||'<p class="muted">No item categories were included in this saved build.</p>'}</div>${abilityGraph}</div>`;
      container.scrollIntoView({behavior:"smooth",block:"start"});
    } catch(error) { renderError(container,error,"Build details unavailable"); }
  }

  const LEADERBOARD_PAGE_SIZE = 25;
  const LEADERBOARD_CANDIDATE_BATCH_SIZE = 250;
  const leaderboardRegionName = region => LEADERBOARD_REGIONS.find(option=>option.value===region)?.label||region;

  function renderLeaderboardRows() {
    const body=$("#leaderboardTbody");
    if(!body) return;
    const query=state.leaderboardSearch.trim().toLocaleLowerCase();
    const filtered=state.leaderboardEntries.filter(player=>{
      if(!query) return true;
      const name=String(player.account_name||"").toLocaleLowerCase();
      const heroes=(Array.isArray(player.top_hero_ids)?player.top_hero_ids:[]).map(heroName).join(" ").toLocaleLowerCase();
      return name.includes(query)||heroes.includes(query);
    });
    const pageCount=Math.max(1,Math.ceil(filtered.length/LEADERBOARD_PAGE_SIZE));
    state.leaderboardPage=Math.min(Math.max(1,state.leaderboardPage),pageCount);
    const start=(state.leaderboardPage-1)*LEADERBOARD_PAGE_SIZE;
    const visible=filtered.slice(start,start+LEADERBOARD_PAGE_SIZE);
    body.innerHTML=visible.map((player,index)=>{
      const rank=Number(player.leaderboard_position)||start+index+1;
      const rankLabel=fmt(rank);
      const rankClass=rank>=1&&rank<=3?` leaderboard-place-top-${rank}`:"";
      const heroes=Array.isArray(player.top_hero_ids)&&player.top_hero_ids.length
        ?player.top_hero_ids.slice(0,3).map(id=>{
          const name=heroName(id);
          const image=safeHeroImage(id);
          return `<span class="leaderboard-hero" title="${esc(name)}">${image?`<img src="${esc(image)}" alt="" loading="lazy" referrerpolicy="no-referrer">`:""}<span>${esc(name)}</span></span>`;
        }).join("")
        :'<span class="muted">No hero data</span>';
      return `<tr${rank===1?' class="leaderboard-top-row"':""}><td><span class="leaderboard-place${rankClass}">${rankLabel}</span></td><td>${leaderboardPlayerCell(player)}</td><td><div class="leaderboard-heroes">${heroes}</div></td></tr>`;
    }).join("")||'<tr><td colspan="3" class="leaderboard-empty">No players match this search.</td></tr>';
    $("#leaderboardResultCount").textContent=query
      ?`${fmt(filtered.length)} matching players`
      :`${fmt(state.leaderboardEntries.length)} players`;
    $("#leaderboardPageStatus").textContent=`PAGE ${state.leaderboardPage} OF ${pageCount}`;
    $("#leaderboardPrevious").disabled=state.leaderboardPage<=1;
    $("#leaderboardNext").disabled=state.leaderboardPage>=pageCount;
    $("#leaderboardNoResults")?.classList.toggle("hidden",filtered.length>0);
    updateLeaderboardProfileNotes();
    void resolveVisibleLeaderboardCandidates(visible);
    void resolveVisibleLeaderboardAvatars(visible);
  }

  async function loadLeaderboard(region=state.leaderboardRegion||"Europe") {
    const regions=LEADERBOARD_REGIONS;
    if(!regions.some(option=>option.value===region)) region="Europe";
    state.leaderboardRegion=region;
    state.leaderboardSearch="";
    state.leaderboardPage=1;
    state.leaderboardCandidateLookupError="";
    state.leaderboardRankAssetError="";
    state.leaderboardSteamProfileLookupError="";
    const requestVersion=++state.heroRequestVersion;
    $("#dynamicEyebrow").textContent="THE LADDER"; $("#dynamicTitle").innerHTML='PLAYER <span>LEADERBOARDS</span>';
    $("#dynamicContent").innerHTML='<div class="loading">LOADING LEADERBOARD…</div>';
    try {
      const data=await DeadlockAPI.leaderboard(region);
      let heroAssetError="";
      try { await loadHeroAssets(); }
      catch(error) { heroAssetError=error.message||String(error); }
      if(requestVersion!==state.heroRequestVersion||state.view!=="leaderboards") return;
      const rows=Array.isArray(data?.entries)?data.entries:normalizeList(data);
      state.leaderboardEntries=rows
        .map((player,index)=>({player,index}))
        .sort((a,b)=>{
          const rankA=Number(a.player.rank),rankB=Number(b.player.rank);
          const validA=Number.isFinite(rankA)&&rankA>0,validB=Number.isFinite(rankB)&&rankB>0;
          if(!validA&&!validB) return a.index-b.index;
          if(!validA) return 1;
          if(!validB) return -1;
          return rankA-rankB||a.index-b.index;
        })
        .map(({player},index)=>({...player,leaderboard_position:index+1}));
      state.leaderboardHeroAssetError=heroAssetError;
      const topEntry=state.leaderboardEntries[0];
      const topName=topEntry?.account_name||"No ranked players returned";
      const options=regions.map(({value,label})=>`<option value="${value}" ${region===value?"selected":""}>${label}</option>`).join("");
      $("#dynamicContent").innerHTML=`
        <div class="leaderboard-summary">
          <div><span class="leaderboard-kicker">REGIONAL RANKINGS</span><h3>${esc(leaderboardRegionName(region))}</h3><p>Leaderboard positions and top heroes from the Deadlock API.</p></div>
          <div class="leaderboard-summary-stat"><strong id="leaderboardResultCount">—</strong><span>PLAYERS RETURNED</span></div>
        </div>
        <div class="leaderboard-card">
          <div class="leaderboard-top-entry"><span>TOP API ENTRY · #1</span><strong>${esc(topName)}</strong><p id="leaderboardTopEntryNote">Selecting one profile using the latest available rank data…</p></div>
          <div class="leaderboard-controls">
            <label class="leaderboard-region-control" for="leaderboardRegion"><span>REGION</span><select id="leaderboardRegion">${options}</select></label>
            <label class="leaderboard-search-control" for="leaderboardSearch"><span>FIND A PLAYER OR HERO</span><input id="leaderboardSearch" type="search" placeholder="Search leaderboard…" autocomplete="off"></label>
            <span class="leaderboard-live-label"><i></i> API LEADERBOARD</span>
          </div>
          <div class="leaderboard-table-wrap"><table class="data-table leaderboard-table"><thead><tr><th>#</th><th>PLAYER</th><th>TOP HEROES</th></tr></thead><tbody id="leaderboardTbody"></tbody></table></div>
          <div class="leaderboard-pagination"><span id="leaderboardPageStatus">PAGE 1 OF 1</span><div><button type="button" id="leaderboardPrevious" aria-label="Previous leaderboard page">← PREVIOUS</button><button type="button" id="leaderboardNext" aria-label="Next leaderboard page">NEXT  </button></div></div>
          <p class="api-note leaderboard-note">${heroAssetError?`Hero images unavailable: ${esc(heroAssetError)}. `:""}<span id="leaderboardCandidateNote">Resolving profile matches… </span>Places are numbered by leaderboard order so each player has a unique position. The API does not provide LP or match win rate for these rows.</p>
        </div>`;
      renderLeaderboardRows();
      setApiStatus("API CONNECTED",true);
    } catch(e) {
      if(requestVersion===state.heroRequestVersion&&state.view==="leaderboards") renderError($("#dynamicContent"),e,"Leaderboard unavailable");
    }
  }

  async function loadStatistics() {
    $("#dynamicEyebrow").textContent="THE NUMBERS"; $("#dynamicTitle").innerHTML='GAME <span>STATISTICS</span>';
    $("#dynamicContent").innerHTML='<div class="loading">LOADING RANK DISTRIBUTION…</div>';
    try {
      const data=await DeadlockAPI.rankDistribution();
      let rankAssetError="";
      try { await loadRankAssets(); }
      catch(error) { rankAssetError=error.message||String(error); }
      const rows=normalizeList(data);
      const distribution=rows.map(r=>{
        const players=Number(r.players);
        return {rank:Number(r.rank),subrank:Number(r.subrank),label:rankName(r),icon:rankIcon(r),players:Number.isFinite(players)&&players>0?players:0};
      }).filter(row=>Number.isInteger(row.rank)&&row.rank>0&&Number.isInteger(row.subrank)&&row.subrank>0)
        .sort((a,b)=>a.rank-b.rank||a.subrank-b.subrank);
      const totalPlayers=distribution.reduce((total,row)=>total+row.players,0);
      const maxPlayers=Math.max(0,...distribution.map(row=>row.players));
      const tierColors=["#8799ad","#76adc1","#62bdb2","#75c6a6","#b7c66d","#d5b45e","#df9856","#dc795d","#d86d7c","#aa7bd0","#e3d18e"];
      const tiers=Array.from(new Set(distribution.map(row=>row.rank))).map(rank=>{
        const tierRows=distribution.filter(row=>row.rank===rank);
        const players=tierRows.reduce((total,row)=>total+row.players,0);
        return {
          rank,
          name:state.rankNames.get(String(rank))||`Tier ${rank}`,
          icon:rankIcon({rank,subrank:1},"large")||tierRows[0]?.icon,
          players,
          color:tierColors[rank-1]||"#75d6b0",
          rows:tierRows
        };
      });
      const tierCards=tiers.map(tier=>{
        const percentage=totalPlayers?tier.players/totalPlayers*100:0;
        return `<div class="rank-tier-card" style="--rank-color:${tier.color}">${tier.icon?`<img src="${esc(tier.icon)}" alt="" aria-hidden="true" loading="lazy">`:""}<div><strong>${esc(tier.name)}</strong><b>${percentage.toFixed(2)}%</b><span>${fmt(tier.players)} players</span></div></div>`;
      }).join("");
      const histogram=tiers.map(tier=>{
        const bars=tier.rows.map(row=>{
          const percentage=totalPlayers?row.players/totalPlayers*100:0;
          const barHeight=maxPlayers?row.players/maxPlayers*100:0;
          const label=`${row.label}: ${percentage.toFixed(2)}% · ${fmt(row.players)} players`;
          return `<div class="rank-histogram-bar" role="img" title="${esc(label)}" aria-label="${esc(label)}"><span style="height:${barHeight.toFixed(2)}%"></span></div>`;
        }).join("");
        const subranks=tier.rows.map(row=>`<span>${row.subrank}</span>`).join("");
        return `<div class="rank-histogram-group" style="--rank-color:${tier.color}"><div class="rank-histogram-bars">${bars}</div><div class="rank-histogram-subranks">${subranks}</div><strong>${esc(tier.name)}</strong></div>`;
      }).join("");
      const rankChartDescription=totalPlayers
        ? `Percentages are shares of the ${fmt(totalPlayers)} players listed. Hover over a bar for its subrank percentage and count; bar height is relative to the most populated subrank.`
        : "No player counts were returned for this rank distribution.";
      $("#dynamicContent").innerHTML=`<div class="data-card"><h3>RANK DISTRIBUTION</h3><p class="muted">Players by rank at the end of their latest ranked match, over the last 30 days.</p>${rankAssetError?`<div class="api-note">Rank names unavailable: ${esc(rankAssetError)}</div>`:""}<div class="rank-tier-grid">${tierCards||'<div class="rank-chart-empty">No rank distribution data returned.</div>'}</div><div class="rank-chart-heading"><h4>SUBRANK DISTRIBUTION</h4><span>${esc(rankChartDescription)}</span></div><div class="rank-histogram-scroll" role="region" aria-label="Rank distribution by subrank" tabindex="0">${histogram?`<div class="rank-histogram">${histogram}</div>`:'<div class="rank-chart-empty">No subrank data to chart.</div>'}</div></div>`;
    } catch(e) { renderError($("#dynamicContent"),e,"Statistics unavailable"); }
  }

  function liveModeKey(match) {
    const mode=String(match.game_mode_parsed||"");
    if (/street.?brawl/i.test(mode)) return "street_brawl";
    if (/normal/i.test(mode)) return "normal";
    return "other";
  }

  function liveModeName(match) {
    const key=liveModeKey(match);
    if (key==="normal") return "Normal";
    if (key==="street_brawl") return "Street Brawl";
    return String(first(match.game_mode_parsed,match.game_mode,"Other mode")).replace(/^KECitadelGameMode/i,"").replace(/([a-z])([A-Z])/g,"$1 $2")||"Other mode";
  }

  function liveRegionName(value) {
    const raw=String(value||"").trim();
    if (!raw) return "REGION N/A";
    const key=raw.toLowerCase().replace(/[\s-]+/g,"_");
    const labels={europe:"EUROPE",se_asia:"SE ASIA",russia:"RUSSIA",oceania:"OCEANIA",row:"ROW"};
    return labels[key]||raw.replace(/[_-]+/g," ").toUpperCase();
  }

  function liveElapsed(startTime) {
    const start=Number(startTime);
    if (!Number.isFinite(start)||start<=0) return "TIME N/A";
    const seconds=Math.max(0,Math.floor(Date.now()/1000-start));
    return `${Math.floor(seconds/60)}m ${String(seconds%60).padStart(2,"0")}s`;
  }

  function liveTeamLineup(match,team) {
    const players=asArray(match.players).filter(player=>Number(player.team)===team);
    if (!players.length) return `<div class="live-team-empty">TEAM ${team+1}<span>LINEUP UNAVAILABLE</span></div>`;
    const heroes=players.map(player=>{
      const id=String(player.hero_id??"");
      const name=id?heroName(id):"Unknown hero";
      const image=id?safeHeroImage(id):"";
      return `<span class="live-team-hero" title="${esc(name)}">${image?`<img src="${esc(image)}" alt="${esc(name)}" loading="lazy" referrerpolicy="no-referrer">`:`<span class="live-team-hero-fallback">${esc(name)}</span>`}</span>`;
    }).join("");
    return `<div class="live-team-lineup" aria-label="Team ${team+1} heroes">${heroes}</div>`;
  }

  function liveTeamNetWorth(match,team) {
    const direct=match[`net_worth_team_${team}`];
    if (direct!==undefined&&direct!==null&&direct!=="") return Number(direct);
    const stats=asArray(match.team_stats).find(item=>Number(item.team)===team);
    return stats?.net_worth==null?NaN:Number(stats.net_worth);
  }

  function liveMatchCard(match) {
    const id=String(match.match_id??"");
    const matchType=String(match.match_mode_parsed||"Unknown");
    const spectators=Number(match.spectators);
    const team0=liveTeamNetWorth(match,0);
    const team1=liveTeamNetWorth(match,1);
    const score0=Number.isFinite(team0)?new Intl.NumberFormat(undefined,{notation:"compact",maximumFractionDigits:1}).format(team0):"—";
    const score1=Number.isFinite(team1)?new Intl.NumberFormat(undefined,{notation:"compact",maximumFractionDigits:1}).format(team1):"—";
    return `<article class="live-match-card">
      <div class="live-match-topline">
        <div class="live-match-tags"><span class="live-now-tag"><i></i> LIVE</span><span class="live-match-type">${esc(matchType.toUpperCase())}</span><span class="live-region">${esc(liveRegionName(match.region_mode_parsed))}</span><span class="live-match-mode">${esc(liveModeName(match))}</span></div>
        <div class="live-match-time">${esc(liveElapsed(match.start_time))}</div>
        <div class="live-match-id"><span>MATCH ID</span><b>${esc(id||"Unavailable")}</b></div>
        <div class="live-match-viewers"><span aria-hidden="true">◉</span> ${Number.isFinite(spectators)?fmt(spectators):"—"} <small>WATCHING</small></div>
        <button class="live-watch-button" type="button" data-watch-match-id="${esc(id)}" ${id?"":"disabled"}>WATCH <span>↗</span></button>
      </div>
      <div class="live-match-score-row">
        ${liveTeamLineup(match,0)}
        <div class="live-match-score"><div><strong>${score0}</strong><span>VS</span><strong>${score1}</strong></div><small>TEAM NET WORTH</small></div>
        ${liveTeamLineup(match,1)}
      </div>
    </article>`;
  }

  function renderActiveMatches() {
    const matches=state.activeMatches;
    const filters=state.activeMatchFilters;
    const counts={
      all:matches.length,
      normal:matches.filter(match=>liveModeKey(match)==="normal").length,
      street_brawl:matches.filter(match=>liveModeKey(match)==="street_brawl").length
    };
    const heroIds=Array.from(new Set(matches.flatMap(match=>asArray(match.players).map(player=>String(player.hero_id??"")).filter(Boolean))))
      .sort((a,b)=>heroName(a).localeCompare(heroName(b)));
    let rows=matches.filter(match=>{
      if (filters.mode!=="all"&&liveModeKey(match)!==filters.mode) return false;
      if (filters.type!=="all"&&String(match.match_mode_parsed||"").toLowerCase()!==filters.type) return false;
      if (filters.hero!=="all"&&!asArray(match.players).some(player=>String(player.hero_id)===filters.hero)) return false;
      return true;
    });
    if (filters.sort==="newest") rows.sort((a,b)=>(Number(b.start_time)||0)-(Number(a.start_time)||0));
    else if (filters.sort==="longest") rows.sort((a,b)=>(Number(a.start_time)||0)-(Number(b.start_time)||0));
    else rows.sort((a,b)=>(Number(b.spectators)||0)-(Number(a.spectators)||0));
    const shown=rows.slice(0,filters.visible);
    const heroOptions=heroIds.map(id=>`<option value="${esc(id)}" ${filters.hero===id?"selected":""}>${esc(heroName(id))}</option>`).join("");
    const modeTabs=[["all","ALL MODES",counts.all],["normal","NORMAL",counts.normal],["street_brawl","STREET BRAWL",counts.street_brawl]]
      .map(([key,label,count])=>`<button class="live-mode-tab ${filters.mode===key?"is-active":""}" type="button" data-active-mode="${key}" aria-pressed="${filters.mode===key}">${label}<span>${fmt(count)}</span></button>`).join("");
    const updated=state.activeMatchesUpdatedAt?`UPDATED ${new Date(state.activeMatchesUpdatedAt).toLocaleTimeString()}`:"";
    $("#dynamicContent").innerHTML=`
      <div class="live-matches-heading">
        <div><p class="muted">${fmt(matches.length)} matches currently returned by the in-game Watch feed.</p></div>
        <div class="live-refresh-wrap"><span>${esc(updated)}</span><button class="live-refresh-button" type="button" data-refresh-active-matches ${state.activeMatchesLoading?"disabled":""}>${state.activeMatchesLoading?"UPDATING…":"↻ REFRESH"}</button></div>
      </div>
      ${state.activeMatchesError?`<div class="live-match-notice" role="status">Could not refresh live matches: ${esc(state.activeMatchesError)}. Showing the last loaded data.</div>`:""}
      ${state.activeMatchesHeroError?`<div class="live-match-notice" role="status">Hero portraits unavailable: ${esc(state.activeMatchesHeroError)}. Match details are still available.</div>`:""}
      <div class="live-mode-tabs" role="group" aria-label="Filter by game mode">${modeTabs}</div>
      <div class="live-match-toolbar">
        <label>MATCH TYPE<select data-active-match-filter="type"><option value="all" ${filters.type==="all"?"selected":""}>All match types</option><option value="ranked" ${filters.type==="ranked"?"selected":""}>Ranked</option><option value="unranked" ${filters.type==="unranked"?"selected":""}>Unranked</option></select></label>
        <label>HERO<select data-active-match-filter="hero"><option value="all">All heroes</option>${heroOptions}</select></label>
        <label>SORT BY<select data-active-match-filter="sort"><option value="spectators" ${filters.sort==="spectators"?"selected":""}>Most spectators</option><option value="newest" ${filters.sort==="newest"?"selected":""}>Newest</option><option value="longest" ${filters.sort==="longest"?"selected":""}>Longest running</option></select></label>
        <span class="live-match-result-count">${fmt(rows.length)} MATCHES</span>
      </div>
      ${filters.type==="ranked"?'<p class="live-filter-note">Ranked filters the queue type only. Player rank tiers are not included in this active-match feed.</p>':""}
      <div class="live-match-list">${shown.map(liveMatchCard).join("")||'<div class="live-match-empty">No live matches match these filters.</div>'}</div>
      ${rows.length>shown.length?`<button class="live-load-more" type="button" data-load-more-active-matches>LOAD MORE MATCHES <span>${fmt(rows.length-shown.length)} REMAINING</span></button>`:""}
      <p class="api-note">Match details and hero lineups are supplied by the Deadlock API. The list refreshes automatically while this page is open.</p>`;
  }

  function scheduleActiveMatchesRefresh(requestVersion) {
    if (activeMatchesRefreshTimer) clearTimeout(activeMatchesRefreshTimer);
    if (state.view!=="matches") return;
    activeMatchesRefreshTimer=setTimeout(()=>{
      if (state.view!=="matches"||requestVersion!==state.heroRequestVersion) return;
      if (document.hidden) {
        scheduleActiveMatchesRefresh(requestVersion);
        return;
      }
      loadActiveMatches({silent:true});
    },30_000);
  }

  async function loadActiveMatches({silent=false}={}) {
    const requestVersion=state.heroRequestVersion;
    $("#dynamicEyebrow").textContent="DEADLOCK · MATCHES";
    $("#dynamicTitle").innerHTML='LIVE <span>MATCHES</span>';
    if (!state.activeMatches.length&&!silent) $("#dynamicContent").innerHTML='<div class="loading">LOADING LIVE MATCHES…</div>';
    state.activeMatchesLoading=true;
    if (state.activeMatches.length) renderActiveMatches();
    try {
      const [data,heroAssetError]=await Promise.all([
        DeadlockAPI.activeMatches(),
        loadHeroAssets().then(()=>"",error=>error.message||String(error))
      ]);
      if (requestVersion!==state.heroRequestVersion||state.view!=="matches") return;
      state.activeMatches=normalizeList(data).filter(match=>match&&typeof match==="object");
      state.activeMatchesUpdatedAt=Date.now();
      state.activeMatchesError="";
      state.activeMatchesHeroError=heroAssetError;
      if(state.activeMatchFilters.hero!=="all"&&!state.activeMatches.some(match=>asArray(match.players).some(player=>String(player.hero_id)===state.activeMatchFilters.hero))) {
        state.activeMatchFilters.hero="all";
      }
      renderActiveMatches();
      setApiStatus("API CONNECTED",true);
    } catch(error) {
      if (requestVersion===state.heroRequestVersion&&state.view==="matches") {
        state.activeMatchesError=error.message||String(error);
        if (state.activeMatches.length) renderActiveMatches();
        else renderError($("#dynamicContent"),error,"Live matches unavailable");
        setApiStatus("API UNAVAILABLE",false);
      }
    } finally {
      if (requestVersion===state.heroRequestVersion&&state.view==="matches") {
        state.activeMatchesLoading=false;
        if (state.activeMatches.length) renderActiveMatches();
        scheduleActiveMatchesRefresh(requestVersion);
      }
    }
  }

  async function copyMatchId(id) {
    try {
      if (navigator.clipboard&&window.isSecureContext) {
        await navigator.clipboard.writeText(id);
        return true;
      }
    } catch {}
    const input=document.createElement("textarea");
    input.value=id;
    input.setAttribute("readonly","");
    input.style.position="fixed";
    input.style.opacity="0";
    document.body.append(input);
    input.select();
    let copied=false;
    try { copied=document.execCommand("copy"); }
    catch { copied=false; }
    input.remove();
    return copied;
  }

  function updateWatchDialog(copied) {
    $("#watchDialogTitle").textContent=copied?"Match ID Copied!":"Copy the Match ID";
    $("#watchDialogStatus").textContent=copied?`${currentWatchMatchId} is in your clipboard`:"Clipboard access is unavailable. Select the Match ID below to copy it manually.";
  }

  async function openWatchDialog(id,trigger) {
    currentWatchMatchId=String(id);
    watchTrigger=trigger;
    $("#watchMatchId").textContent=currentWatchMatchId;
    const copied=await copyMatchId(currentWatchMatchId);
    updateWatchDialog(copied);
    $("#watchDialog").classList.remove("hidden");
    $(".watch-dialog-done").focus();
  }

  function closeWatchDialog() {
    $("#watchDialog").classList.add("hidden");
    if (watchTrigger?.isConnected) watchTrigger.focus();
    watchTrigger=null;
  }

  function closeMatchDetails(matchId,restoreFocus=true) {
    const id=String(matchId);
    const container=document.querySelector(`[data-match-detail-slot="${id}"]`);
    if (container) {
      container.innerHTML="";
      container.hidden=true;
    }
    const trigger=state.matchDetailTrigger?.dataset.matchDetailId===id
      ? state.matchDetailTrigger
      : document.querySelector(`[data-match-detail-id="${id}"]`);
    if (trigger) {
      trigger.setAttribute("aria-expanded","false");
      trigger.innerHTML='MATCH DETAILS <span aria-hidden="true">⌄</span>';
    }
    if (state.openMatchDetailId===id) {
      state.openMatchDetailId="";
      state.matchDetailRequestVersion++;
    }
    if (state.matchDetailTrigger===trigger) state.matchDetailTrigger=null;
    if (restoreFocus&&trigger?.isConnected) trigger.focus();
  }

  $("#searchForm").addEventListener("submit",e=>{e.preventDefault();const query=$("#playerSearch").value.trim();if(query)resolvePlayer(query);});
  $("#playerResult").addEventListener("click",e=>{
    const profileSection=e.target.closest("[data-profile-target]");
    if(profileSection) {
      const target=document.getElementById(profileSection.dataset.profileTarget);
      if(target&&$("#playerResult").contains(target)) {
        document.querySelectorAll(".profile-section-nav [data-profile-target]").forEach(button=>button.classList.toggle("is-active",button===profileSection));
        target.scrollIntoView({behavior:"smooth",block:"start"});
      }
      return;
    }
    const closeDetails=e.target.closest("[data-close-match-detail]");
    if(closeDetails) {
      const dropdown=closeDetails.closest("[data-match-detail-slot]");
      if(dropdown) closeMatchDetails(dropdown.dataset.matchDetailSlot,true);
      return;
    }
    const matchDetails=e.target.closest("[data-match-detail-id]");
    if(matchDetails&&state.player) {
      const matchId=matchDetails.dataset.matchDetailId;
      if (state.openMatchDetailId===matchId) {
        closeMatchDetails(matchId,true);
        return;
      }
      if (state.openMatchDetailId) closeMatchDetails(state.openMatchDetailId,false);
      const dropdown=document.querySelector(`[data-match-detail-slot="${matchId}"]`);
      if (!dropdown) return;
      state.openMatchDetailId=matchId;
      state.matchDetailTrigger=matchDetails;
      matchDetails.setAttribute("aria-expanded","true");
      matchDetails.innerHTML='MATCH DETAILS <span aria-hidden="true">⌃</span>';
      dropdown.hidden=false;
      loadMatchDetails(matchId,state.player.id,matchDetails);
      return;
    }
    const matchCard=e.target.closest(".profile-match-card");
    if(matchCard&&!e.target.closest("a,button,input,select,textarea,[data-match-detail-slot]")) {
      const detailsButton=matchCard.querySelector("[data-match-detail-id]");
      if(detailsButton) {
        detailsButton.focus({preventScroll:true});
        detailsButton.click();
      }
      return;
    }
    const more=e.target.closest("[data-show-more-matches]");
    if(more&&state.player) {
      state.player.matchesVisible=Math.min(state.player.matchesVisible+MATCHES_PER_PAGE,state.player.matches.length);
      renderPlayer(state.player,state.player.partialErrors);
      const next=$("#playerResult [data-show-more-matches]");
      if(next) { next.focus(); next.scrollIntoView({block:"nearest"}); }
      return;
    }
    const choice=e.target.closest("[data-account-id]");
    if(choice) loadPlayer(choice.dataset.accountId,{account_id:choice.dataset.accountId,personaname:choice.dataset.playerName,profileurl:choice.dataset.profileUrl,avatarfull:choice.dataset.avatar});
  });
  $("#playerResult").addEventListener("keydown",e=>{
    const matchCard=e.target.closest(".profile-match-card");
    if(matchCard&&e.target===matchCard&&(e.key==="Enter"||e.key===" ")) {
      e.preventDefault();
      matchCard.querySelector("[data-match-detail-id]")?.click();
    }
  });
  $("#dynamicContent").addEventListener("click",async e=>{
    if(e.target.closest("#leaderboardPrevious")&&state.leaderboardPage>1) {
      state.leaderboardPage--;
      renderLeaderboardRows();
      return;
    }
    if(e.target.closest("#leaderboardNext")) {
      state.leaderboardPage++;
      renderLeaderboardRows();
      return;
    }
    const activeMode=e.target.closest("[data-active-mode]");
    if(activeMode) {
      state.activeMatchFilters.mode=activeMode.dataset.activeMode;
      state.activeMatchFilters.visible=ACTIVE_MATCHES_PER_PAGE;
      renderActiveMatches();
      return;
    }
    if(e.target.closest("[data-refresh-active-matches]")) {
      if(!state.activeMatchesLoading) loadActiveMatches({silent:true});
      return;
    }
    if(e.target.closest("[data-load-more-active-matches]")) {
      state.activeMatchFilters.visible+=ACTIVE_MATCHES_PER_PAGE;
      renderActiveMatches();
      return;
    }
    const watch=e.target.closest("[data-watch-match-id]");
    if(watch&&!watch.disabled) {
      await openWatchDialog(watch.dataset.watchMatchId,watch);
      return;
    }
    const buildHero=e.target.closest("[data-build-hero-id]");
    if(buildHero) {
      loadTopBuilds(buildHero.dataset.buildHeroId);
      return;
    }
    const leaderboardAccount=e.target.closest("[data-leaderboard-account-id]");
    if(leaderboardAccount) {
      const profile=leaderboardAccount.dataset.playerName||leaderboardAccount.dataset.profileUrl||leaderboardAccount.dataset.avatar?{
        account_id:leaderboardAccount.dataset.leaderboardAccountId,
        personaname:leaderboardAccount.dataset.playerName,
        profileurl:leaderboardAccount.dataset.profileUrl,
        avatarfull:leaderboardAccount.dataset.avatar
      }:null;
      loadPlayer(leaderboardAccount.dataset.leaderboardAccountId,profile);
    }
    const leaderboardSearch=e.target.closest("[data-leaderboard-search-name]");
    if(leaderboardSearch) resolvePlayer(leaderboardSearch.dataset.leaderboardSearchName);
    const build=e.target.closest("[data-hero-build-id]");
    if(build) {
      const heroId=$("#heroSelector")?.value||state.selectedBuildHeroId;
      if(heroId) loadHeroBuildDetail(heroId,build.dataset.heroBuildId);
    }
  });
  $("#dynamicContent").addEventListener("change",e=>{
    const leaderboardRegion=e.target.closest("#leaderboardRegion");
    if(leaderboardRegion) {
      loadLeaderboard(leaderboardRegion.value);
      return;
    }
    const filter=e.target.closest("[data-active-match-filter]");
    if(!filter) return;
    state.activeMatchFilters[filter.dataset.activeMatchFilter]=filter.value;
    state.activeMatchFilters.visible=ACTIVE_MATCHES_PER_PAGE;
    renderActiveMatches();
  });
  $("#dynamicContent").addEventListener("input",e=>{
    if(!e.target.closest("#leaderboardSearch")) return;
    state.leaderboardSearch=e.target.value;
    state.leaderboardPage=1;
    renderLeaderboardRows();
  });
  document.addEventListener("click",async e=>{
    if(e.target.closest("[data-close-watch-dialog]")) {
      closeWatchDialog();
      return;
    }
    if(e.target.closest("[data-copy-current-match]")) {
      const copied=currentWatchMatchId?await copyMatchId(currentWatchMatchId):false;
      updateWatchDialog(copied);
    }
  });
  document.addEventListener("keydown",e=>{
    if(e.key==="Escape"&&!$("#watchDialog").classList.contains("hidden")) closeWatchDialog();
  });
  document.querySelectorAll("[data-view]").forEach(button=>button.addEventListener("click",event=>{
    if(button.tagName==="A") event.preventDefault();
    navigateToView(button.dataset.view);
  }));
  window.addEventListener("popstate",()=>setView(viewFromPath(window.location.pathname)));
  $("#mobileMenu").addEventListener("click",()=>{const open=$(".main-nav").classList.toggle("open");$("#mobileMenu").setAttribute("aria-expanded",String(open));});
  // API connectivity is tested on demand to avoid blocking the initial render.
  setApiStatus("READY",false);
  setView(viewFromPath(window.location.pathname));
})();
