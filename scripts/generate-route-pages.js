"use strict";

const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const source = fs.readFileSync(path.join(root, "index.html"), "utf8");
const pages = [
  {
    directory: "Heroes",
    view: "heroes",
    title: "Deadlock Heroes | Hero Statistics & Performance",
    description: "Explore Deadlock hero statistics, regional top players, win rates and hero performance.",
    eyebrow: "THE ROSTER",
    heading: 'HERO <span>STATISTICS</span>',
    introHeading: "Deadlock hero statistics and performance",
    intro: "Explore hero performance, regional player rankings and popular builds using available Deadlock game data."
  },
  {
    directory: "Top-Builds",
    view: "builds",
    title: "Deadlock Top Builds | Hero Build Stats & Win Rates",
    description: "Browse popular Deadlock hero builds, match counts, player counts, wins and win rates.",
    eyebrow: "THE ARMORY",
    heading: 'TOP <span>BUILDS</span>',
    introHeading: "Popular Deadlock hero builds",
    intro: "Browse saved builds by hero and compare their reported player counts, matches, wins and win rates."
  },
  {
    directory: "Live-Matches",
    view: "matches",
    title: "Deadlock Live Matches | Active Match Tracker",
    description: "Browse active Deadlock matches, hero lineups, game modes and spectator counts.",
    eyebrow: "LIVE FEED",
    heading: 'LIVE <span>MATCHES</span>',
    introHeading: "Deadlock live match tracker",
    intro: "Browse active matches, see the heroes in each lineup, filter by mode and view available spectator counts."
  },
  {
    directory: "Statistics",
    view: "statistics",
    title: "Deadlock Statistics | Rank Distribution & Game Data",
    description: "View Deadlock ranked distribution and game statistics from community API data.",
    eyebrow: "THE NUMBERS",
    heading: 'GAME <span>STATISTICS</span>',
    introHeading: "Deadlock rank distribution and statistics",
    intro: "Explore ranked distribution and game statistics made available by the Deadlock community API."
  },
  {
    directory: "Leaderboards",
    view: "leaderboards",
    title: "Deadlock Leaderboards | Regional Player Rankings",
    description: "Explore Deadlock player leaderboards by region, with Steam profile links and top heroes.",
    eyebrow: "THE LADDER",
    heading: 'PLAYER <span>LEADERBOARDS</span>',
    introHeading: "Deadlock regional player leaderboards",
    intro: "Browse player rankings for North America, Europe, South East Asia, South America and Oceania."
  }
];

function replaceOnce(html, search, replacement, route) {
  const found = typeof search === "string" ? html.includes(search) : search.test(html);
  if (!found) throw new Error(`Could not find route template content for ${route}: ${search}`);
  return html.replace(search, replacement);
}

for (const page of pages) {
  const url = `https://deadlockprofile.com/${page.directory}`;
  let html = source;
  html = replaceOnce(html, "<head>", '<head>\n  <base href="/">', page.directory);
  html = replaceOnce(html, /<title>[\s\S]*?<\/title>/, `<title>${page.title}</title>`, page.directory);
  html = replaceOnce(html, /<meta name="description" content="[^"]*">/, `<meta name="description" content="${page.description}">`, page.directory);
  html = replaceOnce(html, /<link rel="canonical" href="[^"]*">/, `<link rel="canonical" href="${url}">`, page.directory);
  html = replaceOnce(html, /<meta property="og:title" content="[^"]*">/, `<meta property="og:title" content="${page.title}">`, page.directory);
  html = replaceOnce(html, /<meta property="og:description" content="[^"]*">/, `<meta property="og:description" content="${page.description}">`, page.directory);
  html = replaceOnce(html, /<meta property="og:url" content="[^"]*">/, `<meta property="og:url" content="${url}">`, page.directory);
  html = replaceOnce(html, "</head>", `  <script type="application/ld+json">${JSON.stringify({
    "@context": "https://schema.org",
    "@type": "WebPage",
    name: page.title,
    description: page.description,
    url
  })}</script>\n</head>`, page.directory);
  html = replaceOnce(html, '<section class="hero-section" id="homeHero">', '<section class="hero-section hidden" id="homeHero">', page.directory);
  html = replaceOnce(html, 'class="nav-link active" aria-current="page" href="/" data-view="home"', 'class="nav-link" href="/" data-view="home"', page.directory);
  html = replaceOnce(html, new RegExp(`class="nav-link" href="[^"]*" data-view="${page.view}"`), match => match.replace("class=\"nav-link\"", 'class="nav-link active" aria-current="page"'), page.directory);
  html = replaceOnce(html, '<section class="stats-strip" id="overviewStats">', '<section class="stats-strip hidden" id="overviewStats">', page.directory);
  html = replaceOnce(html, '<section class="content-section" id="featureSection">', '<section class="content-section hidden" id="featureSection">', page.directory);
  html = replaceOnce(html, '<section class="content-section hidden" id="dynamicSection">', '<section class="content-section" id="dynamicSection">', page.directory);
  html = replaceOnce(html, '<div class="eyebrow" id="dynamicEyebrow">DATABASE</div>', `<div class="eyebrow" id="dynamicEyebrow">${page.eyebrow}</div>`, page.directory);
  html = replaceOnce(html, '<h2 id="dynamicTitle">HERO <span>STATISTICS</span></h2>', `<h1 class="route-page-title" id="dynamicTitle">${page.heading}</h1>`, page.directory);
  html = replaceOnce(html, '<div id="dynamicContent"></div>', `<div id="dynamicContent"><article class="seo-intro"><h3>${page.introHeading}</h3><p>${page.intro}</p></article></div>`, page.directory);

  const outputDirectory = path.join(root, page.directory);
  fs.mkdirSync(outputDirectory, { recursive: true });
  fs.writeFileSync(path.join(outputDirectory, "index.html"), html);
}

console.log(`Generated ${pages.length} SEO route pages.`);
