# Market Terminal: notes for whoever edits this next

A personal, phone-first market research page (a small take on a Bloomberg Terminal). No build step.

- `collector/collect.py` runs on GitHub Actions and writes JSON to `site/data` (not committed to `main`).
  Each source is a separate job. A failed job keeps its last good files and is reported in `status.json`.
- `.github/workflows/update.yml` runs every 3 hours and on each push, stores the data as a single
  commit on the `data` branch, then publishes `site/` to GitHub Pages.
- `site/app.js` is the whole app (hash routes, SVG charts, search). `site/style.css` holds the colors.

Scope the owner chose: stocks, government bonds (not corporate), forex, commodities, US companies
(S&P 500 preloaded, more in `config/extra-tickers.txt`) and annual country data. No crypto or trading.

Rules
- The site and repository are public. Never commit keys or emails. The Finnhub key lives only in the
  viewer's browser. `SEC_CONTACT_EMAIL` is a repository secret the SEC requires for automated access.
- Don't republish Finnhub or TradingView data: Finnhub is called from the browser, TradingView is embedded.
- Finnhub refuses its `X-Finnhub-Token` header from browsers (CORS), so send the key as `token=`.
- After changing `app.js` or `style.css`, raise the `?v=` number in `index.html` so phones reload it.
- Keep SEC requests under 10 a second (currently 6).
- Third-party pages go in iframes, never as scripts, so they can't read the saved key.

Preview: fetch the `data` branch into `site/data`, then `python3 -m http.server -d site`.

## Status on 2026-12-27

Working: all seven data sources, S&P 500 financials, embedded TradingView charts, Finnhub key entry.

Known gaps
- About 22 companies (Citigroup, Duke Energy, Prologis and others) have nothing recent in the SEC's data feed.
  The page says so. Their filings list is current.
- L3Harris and Comfort Systems have no usable revenue total for 2025 under standard labels.
- HONA, SKYD and VYLR are new companies with little or no annual history.
- Country headlines: the GDELT news service timed out in testing, so pages fall back to a Google News link.
- The economic calendar embed was never seen loading. Check it.
- The Colombian peso has only annual rates, because the ECB doesn't publish it.
- The `probe-finnhub` branch is a leftover test and can be deleted.

When company figures look wrong, check `REV`, `revenue()` and `fiscal_ends()` in the collector, compare with the
actual 10-K, then raise the number in `LOGIC` so every company is read again.
