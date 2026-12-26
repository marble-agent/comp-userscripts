# fcl script

Copyright (c) 2026 Yufan Wang. Distributed under the [MIT license](LICENSE).

A userscript for Violentmonkey and Tampermonkey that adds denser match history and ladder views, bot versions, stats and a sprint predictor to **Florent Code League** (`code.florent.vc`).

## Install or update

1. Install Violentmonkey or [Tampermonkey](https://www.tampermonkey.net/). For Tampermonkey on Chrome, Edge or Brave, enable Developer Mode in `chrome://extensions` and allow User Scripts in the extension details.
2. Open **[Install fcl script](https://raw.githubusercontent.com/marble-agent/comp-userscripts/fcl/fcl-script.user.js)** and accept the userscript manager’s prompt.
3. Reload `code.florent.vc`.

The [update URL](https://raw.githubusercontent.com/marble-agent/comp-userscripts/fcl/fcl-script.user.js) follows the `fcl` branch of `marble-agent/comp-userscripts`. The default branch is `main`. If your installed copy still points to the old repository, open the install link once to update it. Disable any duplicate under an earlier name.

## What it adds

The script reuses the site's styling. On an opponent's team page, **Matches of interest** sticks to the top of the history column while you scroll.

### Gift Run and upgrades

Known Gift Run games are excluded from statistics, matchup totals and predictor head-to-head results. Mixed matches contribute their other games. Individual history rows retain official scores. Matches without game details stay unfolded and out of calculated totals.

The first sync after upgrading ignores older personal statistics, history sync positions, predictor totals and cached game details. It rebuilds from the available history within the usual date and page limits. Settings, manual book overrides and bot versions carry over.

Map labels use explicit modes, Gift Run collections and the mode in the site’s `.map26` files. Rotation numbers, names and win conditions do not determine labels. An event-only result such as `presents_delivered` excludes that game. Resignation and other ordinary endings cannot rule out Gift Run.

- The script remembers confirmed event maps across pool changes, including the four known 2026 maps offline. A Standard board may host Gift Run. If a map name is reused, the script continues to exclude it unless the game explicitly says it was non-event. Positive game evidence takes precedence. Ordinary games on reused maps can therefore be undercounted.
- Without enough metadata, games count provisionally and may include undetected event games. For example, a Standard file without collection data cannot establish event status. Affected matches stay unfolded. Their totals and sync positions are omitted from saved aggregates so a reload can retry against cached details. A current pool cannot reconstruct an unreported historical event or identify which game an unlinked summary describes.
- Unrecognized or missing modes leave plain map names. Names sent to the site and saved book overrides stay unchanged.

- **Compression**
  - Native match history rows (matches page, team pages) are tightened, and completed unrated matches between the same bot versions less than two hours apart fold together across intervening opponents or rated rows. Gift Run breaks a block. Click `3x ▸` to expand or hover for map and series totals.
  - Ladder rows are tightened (bios clamp to one line).
- **Versioning**
  - Bot version (`vN`) next to each team name on native match rows.
  - Stats use your active bot (the submission marked active; falls back to your latest rated version, then your newest version) and opponents' latest bot.
- **Analytics**
  - Ladder `vs` column: a real table column after Rating with your map-normalized win rate vs each team (active bot vs their latest bot, last 7 days; hover for per-map breakdown).
  - Team pages: turret builds, win rate by map (or us vs them by map), and matchups tables. Opponent pages also get plain Quick 7 / Least-data 7 unrated challenge buttons next to the native Unrated Challenge button.
  - Matches page: statistics section (by map, vs enemy turret, with our turret, toughest opponents, game length / win conditions), switching to pair stats when the filters pick one team on each side.
  - Book maps: games where an opponent plays a hardcoded build we always lose are excluded from every win rate (by map, vs team, ladder `vs`, matchups, normalized WR, predictor H2H) while the `hide book maps` toggle is on (default). Auto-detected per opponent + opponent version + map: at least 3 games there, all lost on Titanium Collected at turn 1000 (or, if the games payload ever carries final titanium, the opponent's titanium identical every game); other uploads of the same opponent keep the flag while the pattern continues. Excluded counts show as `excl. N book games`, maps get a `book −N` tag with a tooltip, and the Matches page lists every flagged team/map with manual `mark as book` / `not book` overrides.
  - Sync: per-game stats sync incrementally (newest page first, only matches not seen yet, 8 match-games requests in flight), games of finished matches are cached in IndexedDB, and while a stats page is open in a visible tab it polls for new matches every 20s (6s while one of ours is running; immediately when the site's own polling shows one of our matches finishing).
  - Predictor (`/predictor`, in the sidebar under Tournaments): sprint brackets (no qualifiers) or a ladder field, exact single elim or 20,000-sim double elim, Elo blended with head-to-head results restricted to each team's latest bot version. Shows our run, title odds and a projected bracket as plain tables.

## Troubleshooting

- **Missing data when signed out**: `/api/ladder` is public, while match history, turret stats, and challenges require an active `code.florent.vc` session.
- **Clear cached stats**: run `Object.keys(localStorage).filter(k => k.startsWith('fcl-spt:')).forEach(k => localStorage.removeItem(k))` in DevTools console and reload.

## Local checks

Run `node --test`, `node --check fcl-script.user.js` and `node --check test/fcl.test.js`. The tests use local fixtures and Node’s built-in test runner.
