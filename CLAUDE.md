# Market Terminal: notes for whoever edits this next

A personal, phone-first market research page (a small take on a Bloomberg Terminal). No build step.

- `collector/collect.py` runs on GitHub Actions and writes JSON to `site/data` (not committed to `main`).
  Each source is a separate job. A failed job keeps its last good files and is reported in `status.json`.
- `.github/workflows/update.yml` runs every 3 hours and on each push, stores the data as a single
  commit on the `data` branch, then publishes `site/` to GitHub Pages.
- `site/app.js` is the whole app. `site/style.css` holds the colors (always dark, amber on black).
  It works like a Bloomberg terminal: function codes (`FN` lists them all) typed on a command line, in up to four
  panels on wide screens and one on phones. Addresses are `#/CODE` or `#/CODE/ARG`; `OLD` maps first-version addresses.
  Each `Panel` is separate: a function gets its panel as `P`, finds elements with `P.b(name)` (`data-b`), never by id,
  and checks `P.alive()` after every wait. To add a function, write `fXyz(P, arg)` and add it to `FN`.

Scope the owner chose: stocks, government bonds (not corporate), forex, commodities, US companies
(S&P 500 preloaded, more in `config/extra-tickers.txt`) and annual country data. No crypto or trading.

Rules
- The site and repository are public. Never commit keys or emails. The Finnhub key lives only in the
  viewer's browser. `SEC_CONTACT_EMAIL` is a repository secret the SEC requires for automated access.
- Don't republish Finnhub or TradingView data: Finnhub is called from the browser, TradingView is embedded.
- Finnhub refuses its `X-Finnhub-Token` header from browsers (CORS), so send the key as `token=`.
- After changing `app.js` or `style.css`, raise the `?v=` number in `index.html` so phones reload it.
- Keep SEC requests under 10 a second (currently 6).
- Copy the look of a terminal, not Bloomberg's name, logo or fonts. Settings says the page isn't connected to them.
- Only republish data whose terms allow it (government, central bank, World Bank, IMF, OECD, GDELT). Stock prices don't
  qualify, nor do S&P, Dow Jones, Nasdaq, Cboe or ICE series, even on FRED.
- The New York Fed's notice (`NYFED`) must stay beside its rates wherever they appear.
- Third-party pages go in iframes, never as scripts, so they can't read the saved key.
- Country headlines come from GDELT's bulk files (one every 15 minutes, last 7 days kept in `data/news`). Don't switch
  to its search API: it refused 9 of 10 requests from GitHub Actions and is as strict with browsers.

Health test: `collector/health.py` runs after the data jobs and writes `data/health.json` (shown under `TEST`, and as a line on
each company's pages). Companies are compared with the statements printed in their own 10-K and 10-Q, markets and countries with
a second official source. A company is checked again only when its figures change. It never changes data or stops an update.
Raise its `VERSION` after changing how companies are checked. When it flags a company, look at the filing first: if the
site is wrong, fix the rule in the collector, or name the right label in `PREFER`. Then raise `LOGIC`. If the test is wrong, fix
the test. Net income must be the owners' share, not the total that includes outside owners.

Preview: fetch the `data` branch into `site/data`, then `python3 -m http.server -d site`.

## Status on 2026-12-27

Working: all eleven data jobs, the health test, S&P 500 financials, embedded TradingView charts, Finnhub key entry.

Known gaps
- About 22 companies (Citigroup, Duke Energy, Prologis and others) have nothing recent in the SEC's data feed.
  The page says so. Their filings list is current.
- APA shows no revenue: its total isn't in the SEC's data under a standard label.
- HONA, SKYD and VYLR are new companies with little or no annual history.
- Country headlines match on the headline text alone, so some are off topic, and about 50 small countries have none.
  The page then shows only a Google News link.
- The economic calendar embed loads. Only high-importance events were seen, though medium ones are requested too.
- Central bank policy rates from the BIS (`stats.bis.org`, dataset WS_CBPOL) would be a good addition. Its service was
  down (HTTP 503) when tried. Read its terms first.
- FiscalData's auction tables stopped in October 2026, so auctions come from TreasuryDirect.
- The Colombian peso has only annual rates, because the ECB doesn't publish it.
- The `probe-finnhub` branch is a leftover test. Claude's sessions can't delete branches, so the owner has to.

Companies sometimes put the wrong dates on figures. Two cases are handled: full-year totals dated as the fourth quarter
(L3Harris, NiSource; see `relabel()`), and quarterly figures dated as a full year (Comfort Systems; see `spans()`).

When company figures look wrong, check `REV`, `revenue()` and `fiscal_ends()` in the collector, compare with the
actual 10-K, then raise the number in `LOGIC` so every company is read again.
