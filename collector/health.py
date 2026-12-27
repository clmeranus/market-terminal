"""Checks the numbers the site shows against something other than where they came from.

Companies: each figure is looked up in the statements printed in the company's own 10-K and 10-Q.
Markets and countries: each is compared with a second official source.
Results go to site/data/health.json, which the app shows under TEST. Nothing here changes the data.
"""
import csv
import datetime as dt
import hashlib
import html
import io
import json
import os
import re
import sys
import time
import traceback
from concurrent.futures import ThreadPoolExecutor

import collect as c

VERSION = 1  # raise after changing how companies are checked, to check them all again
BUDGET = int(os.environ.get("HEALTH_SECONDS", "900"))  # companies left over are checked on the next run
OUT = c.OUT


def load(name):
    return json.loads((OUT / name).read_text())


# ---------- markets ----------
def fred(sid, since):
    r = c.get(f"https://fred.stlouisfed.org/graph/fredgraph.csv?id={sid}&cosd={since}", tries=3, timeout=40)
    time.sleep(0.2)
    return {a: v for a, b in list(csv.reader(io.StringIO(r.text)))[1:] if (v := c.num(b)) is not None}


class Area:
    """One group of checks. Each check compares many days or items and is reported with its worst difference."""
    def __init__(self, name, what, against):
        self.d = {"name": name, "what": what, "against": against, "checked": 0, "matched": 0, "off": [], "error": None}

    def add(self, name, shown, ref, tol, when="", relative=True, unit=""):
        if shown is None or ref is None:
            return
        gap = abs(shown - ref) / abs(ref) * 100 if relative and ref else abs(shown - ref)
        self.d["checked"] += 1
        if gap <= tol + 1e-9:
            self.d["matched"] += 1
        else:
            self.d["off"].append({"name": name, "when": when, "shown": c.sig(shown), "ref": c.sig(ref), "unit": unit})


def yields(a):
    y = load("yields.json")
    ids = {"1 Mo": "DGS1MO", "3 Mo": "DGS3MO", "6 Mo": "DGS6MO", "1 Yr": "DGS1", "2 Yr": "DGS2", "3 Yr": "DGS3",
           "5 Yr": "DGS5", "7 Yr": "DGS7", "10 Yr": "DGS10", "20 Yr": "DGS20", "30 Yr": "DGS30"}
    at = {d: i for i, d in enumerate(y["dates"])}
    for t, sid in ids.items():
        for d, v in fred(sid, y["dates"][-250]).items():
            if d in at:
                a.add(f"{t} Treasury", y["values"][t][at[d]], v, 0.011, d, False, "%")


def fx(a):
    x = load("fx.json")
    ids = {"EUR": "DEXUSEU", "GBP": "DEXUSUK", "AUD": "DEXUSAL", "NZD": "DEXUSNZ", "JPY": "DEXJPUS", "CNY": "DEXCHUS", "CHF": "DEXSZUS",
           "CAD": "DEXCAUS", "MXN": "DEXMXUS", "BRL": "DEXBZUS", "INR": "DEXINUS", "KRW": "DEXKOUS", "ZAR": "DEXSFUS", "SEK": "DEXSDUS",
           "NOK": "DEXNOUS", "DKK": "DEXDNUS", "SGD": "DEXSIUS", "HKD": "DEXHKUS", "THB": "DEXTHUS", "MYR": "DEXMAUS"}
    at = {d: i for i, d in enumerate(x["dates"])}
    for k, sid in ids.items():
        rows = [(d, v) for d, v in fred(sid, x["dates"][-60]).items() if d in at and k in x["perUsd"]]
        for d, v in rows:  # taken hours apart, so a day's move of up to 2.5% is allowed
            a.add(f"{k} per US dollar", x["perUsd"][k][at[d]], 1 / v if k in ("EUR", "GBP", "AUD", "NZD") else v, 2.5, d)


def energy(a):
    f, m = load("fred.json"), load("commodities.json")
    for sid, name in (("DCOILWTICO", "Crude oil, WTI"), ("DCOILBRENTEU", "Crude oil, Brent"), ("DHHNGSP", "Natural gas, US")):
        by = {}
        for d, v in zip(f[sid]["d"], f[sid]["v"]):
            by.setdefault(d[:7], []).append(v)
        it = next(i for i in m["items"] if i["name"] == name)
        for d, v in list(zip(m["dates"], it["v"]))[-18:]:
            if len(by.get(d, [])) >= 15:
                a.add(f"{name}, month average", sum(by[d]) / len(by[d]), v, 4, d, unit="$")


def money(a):
    m = load("money.json")
    for k in ("SOFR", "EFFR", "OBFR"):
        s = m["rates"][k]
        ref = fred(k, s["d"][0])
        for d, v in zip(s["d"], s["v"]):
            a.add(k, v, ref.get(d), 0.0051, d, False, "%")
    for d, v in fred("GFDEBTN", m["debt"]["d"][0]).items():  # quarter-end totals, dated at the quarter's first day
        q = c.day(d)
        end = (dt.date(q.year + (q.month > 9), (q.month + 2) % 12 + 1, 1) - dt.timedelta(days=1)).isoformat()
        near = min(m["debt"]["d"], key=lambda x: abs((c.day(x) - c.day(end)).days))
        if c.near(near, end, 7):
            a.add("Total federal debt", m["debt"]["v"][m["debt"]["d"].index(near)], v * 1e6, 1, end, unit="$")


def auctions(a):
    y, r = load("yields.json"), load("auctions.json")["results"]
    at = {d: i for i, d in enumerate(y["dates"])}
    yrs = {t: int(t.split()[0]) for t in y["terms"] if t.endswith("Yr")}
    for x in r:
        if x["what"] != "yield" or x["type"] not in ("Note", "Bond") or x["date"] not in at:
            continue
        life = (c.day(x["matures"]) - c.day(x["issue"])).days / 365.25
        t = min(yrs, key=lambda t: abs(yrs[t] - life))
        if abs(yrs[t] - life) < 0.6:
            a.add(f"{x['term']} {x['type']} auction yield", x["high"], y["values"][t][at[x["date"]]], 0.15, x["date"], False, "%")


def cot(a):
    ref = {}
    for ds in ("72hh-3qpy", "gpe5-46if"):
        for r in c.get(f"https://publicreporting.cftc.gov/resource/{ds}.json", tries=3, timeout=60, params={
                "$select": "cftc_contract_market_code as k,report_date_as_yyyy_mm_dd as d,open_interest_all as oi",
                "$where": f"d > '{(c.TODAY - dt.timedelta(days=30)).isoformat()}'", "$limit": "20000"}).json():
            ref[r["k"].strip(), r["d"][:10]] = c.num(r["oi"])
    codes = {n: k for g in c.COT.values() for k, n in g.items()}
    for i in load("cot.json"):
        a.add(f"{i['name']} open interest", i["oi"], ref.get((codes[i["name"]], i["d"][-1])), 0.001, i["d"][-1])


def economy(a):
    f, s = load("fred.json"), load("country/USA.json")["s"]
    for sid, key, tol, name in (("CPIAUCSL", "inflation", 0.2, "US inflation, year average"), ("UNRATE", "unemployment", 0.3, "US unemployment, year average")):
        by = {}
        for d, v in zip(f[sid]["d"], f[sid]["v"]):
            by.setdefault(int(d[:4]), []).append(v)
        for y, v in s.get(key, []):
            if len(by.get(y, [])) >= 11:
                a.add(name, sum(by[y]) / len(by[y]), v, tol, str(y), False, "%")


def countries(a):
    imf = {}
    for code, key in (("NGDPD", "gdp"), ("NGDP_RPCH", "growth"), ("PCPIPCH", "inflation")):
        imf[key] = c.get(f"https://www.imf.org/external/datamapper/api/v1/{code}", tries=2).json()["values"][code]
    names = {"gdp": ("GDP", 10, True, "$"), "growth": ("growth", 1.5, False, "%"), "inflation": ("inflation", 1.5, False, "%")}
    for x in load("countries.json"):
        for key, (label, tol, rel, unit) in names.items():
            if key not in x["last"]:
                continue
            y, v = x["last"][key]
            ref = imf[key].get("UVK" if x["id"] == "XKX" else x["id"], {}).get(str(y))
            if ref is not None:
                ref = ref * 1e9 if key == "gdp" else ref
                a.add(f"{x['name']} {label}", v, ref, max(tol, abs(ref) * 0.1) if key == "inflation" else tol, str(y), rel, unit)


def fresh():
    """How old the newest figure in each file may be before something has gone wrong."""
    f, out = load("fred.json"), []

    def add(name, last, days):
        last = last + "-28" if len(last) == 7 else last
        age = (c.TODAY - c.day(last[:10])).days
        out.append({"name": name, "last": last[:10], "age": age, "limit": days, "ok": age <= days})
    add("Treasury yields", load("yields.json")["dates"][-1], 6)
    add("Currencies", load("fx.json")["dates"][-1], 6)
    add("Overnight rates", load("money.json")["rates"]["SOFR"]["d"][-1], 7)
    add("Federal debt", load("money.json")["debt"]["d"][-1], 8)
    add("Treasury auctions", load("auctions.json")["results"][0]["date"], 14)
    add("Futures positions", max(i["d"][-1] for i in load("cot.json")), 18)
    add("Daily energy prices", f["DCOILWTICO"]["d"][-1], 14)
    add("US inflation", f["CPIAUCSL"]["d"][-1], 85)
    add("US unemployment", f["UNRATE"]["d"][-1], 75)
    add("US GDP", f["A191RL1Q225SBEA"]["d"][-1], 215)
    add("Foreign bond yields", max(s["d"][-1] for s in f.values() if s["group"] == "bond"), 85)
    add("Monthly commodities", load("commodities.json")["dates"][-1], 50)
    add("Official announcements", load("news.json")[0]["at"], 10)
    add("Country headlines", max(json.loads(p.read_text()).get("to", "") for p in (OUT / "news").glob("???.json")), 2)
    return out


# ---------- companies ----------
TAG = re.compile(r"<[^>]+>")
DATE = re.compile(r"([A-Z][a-z]{2})[a-z]*\.? (\d{1,2}), (\d{4})")
MONTH = {m: i + 1 for i, m in enumerate("Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split())}
LABEL = {k: re.compile(v, re.I) for k, v in {
    "rev": r"^(total |net |consolidated |operating )*(revenues?|sales)( and other( income)?| and revenues)?(,? ?(net|total)( of interest expense)?)?$|^total (net )?(operating )?(revenues?|sales)\b(?!.*(cost|expens))|^revenues?, net",
    "gp": r"^(total )?gross (profit|margin)$", "op": r"^(total )?(operating (income|profit|earnings)|(income|earnings|profit|\(?loss\)?|income \(loss\)) from operations)( \(loss\))?$",
    "ni": r"^(consolidated )?net (income|earnings|loss|\(loss\))", "eps": r"dilut", "ocf": r"^(total )?(net )?cash.*operating activities$",
    "capex": r"^(total )?capital expenditures|(purchase|addition|expenditure|payment|acquisition|investment).*(property|plant).*equipment", "assets": r"^total assets$", "liab": r"^total liabilities$",
    "equity": r"^total (?!liabilit).*(equity|deficit)", "cash": r"^cash(?!.*restricted)"}.items()}
NAME = {"rev": "Revenue", "gp": "Gross profit", "op": "Operating income", "ni": "Net income", "eps": "Earnings per share", "ocf": "Operating cash flow",
        "capex": "Capital spending", "assets": "Total assets", "liab": "Total liabilities", "equity": "Shareholders' equity", "cash": "Cash"}


def text(x):
    return " ".join(html.unescape(TAG.sub(" ", x)).replace("\u200b", "").split())


def number(s):
    s = re.sub(r"\[[^\]]*\]", "", s).replace("$", "").replace(",", "").replace(" ", "")
    m = re.fullmatch(r"(\()?-?(\d+\.?\d*|\.\d+)(\))?", s)
    return None if not m else (-1 if m[1] or s.startswith("-") else 1) * float(m[2])


def statement(page):
    """[(label, {(end date, months or 0): value})] from one of the SEC's statement pages, plus its rounding unit."""
    t = re.search(r"<table class=\"report\".*?</table>", page, re.S)
    if not t:
        return [], 1
    trs = re.findall(r"<tr.*?</tr>", t[0], re.S)
    head = [re.findall(r"<th([^>]*)>(.*?)</th>", tr, re.S) for tr in trs[:2]]
    title = text(head[0][0][1]) if head[0] else ""
    m = re.search(r"\$ in (Thousands|Millions|Billions)", title)  # "shares in Thousands" says nothing about dollars
    unit = {"Thousands": 1e3, "Millions": 1e6, "Billions": 1e9}[m[1]] if m else 1
    span = lambda attrs: int((re.search(r'colspan="(\d+)"', attrs) or [0, 1])[1])
    durations, dates, pos = [], [], 0
    for attrs, x in head[0][1:]:
        m = re.search(r"(\d+) Months", text(x))
        durations += [int(m[1]) if m else 0] * span(attrs)
    row = head[1] if len(head) > 1 and any(DATE.search(text(x)) for _, x in head[1]) else head[0][1:]
    if row is not head[1] if len(head) > 1 else True:
        durations = []
    for attrs, x in row:
        m = DATE.search(text(x))
        if m and m[1] in MONTH:
            dates.append((dt.date(int(m[3]), MONTH[m[1]], int(m[2])).isoformat(), durations[pos] if pos < len(durations) else 0))
        pos += span(attrs)
    rows = []
    for tr in trs:
        cells = [(k, text(x)) for k, x in re.findall(r"<td class=\"(\w+)\"[^>]*>(.*?)</td>", tr, re.S)]
        vals = [x for k, x in cells[1:] if k not in ("fn", "fnt", "th")]
        if not cells or len(vals) != len(dates):
            continue
        lab = cells[0][1]
        per = 1 if re.search(r"per (basic |diluted |common |ordinary )*share|dollars per share|\$ / shares", lab, re.I) else unit
        v = {}
        for d, x in zip(dates, vals):
            n = number(x)
            if n is not None:
                v.setdefault(d, n * per)
        if v:
            rows.append((re.sub(r" \((in |usd|\$).*$", "", lab, flags=re.I).strip(), v))
    return rows, unit


def sec(url, tries=3):
    c.SEC.wait()
    return c.get(url, tries=tries, timeout=60).text


def filing(url):
    """The income statement, balance sheet and cash flow statement of one filing."""
    base = url.rsplit("/", 1)[0] + "/"
    reps = [(text(m[1]), m[0]) for r in re.findall(r"<Report[ >].*?</Report>", sec(base + "FilingSummary.xml"), re.S)
            if (f := re.search(r"<HtmlFileName>(.*?)</HtmlFileName>", r)) and (n := re.search(r"<ShortName>(.*?)</ShortName>", r, re.S))
            for m in [(f[1], n[1])]][:14]
    out = {}
    for kind, yes, no in (("is", r"income|operations|earnings|profit", r"comprehensive"), ("bs", r"balance sheet|financial (condition|position)", r"$^"), ("cf", r"cash flow", r"$^")):
        fit = [f for n, f in reps if re.search(yes, n, re.I) and not re.search(r"parenthe|equity|details|cover|\baudit(or)?\b|polic", n, re.I)]
        best = [f for n, f in reps if f in fit and not re.search(no, n, re.I)] or fit
        if kind != "is":
            best = [f for n, f in reps if f in best]
        if best:
            out[kind] = statement(sec(base + best[0]))
    return out


PAGE = {"rev": "is", "gp": "is", "op": "is", "ni": "is", "eps": "is", "ocf": "cf", "capex": "cf", "assets": "bs", "liab": "bs", "equity": "bs", "cash": "bs"}


def column(rows, end, months):
    """[(label, value, row number)] for the column nearest a date, for a period of about that many months (0: a balance)."""
    keys = {k for _, v in rows for k in v if c.near(k[0], end, 8) and (abs(k[1] - months) <= (1 if months > 3 else 0) or (months and not k[1]))}
    if not keys:
        return []
    k = min(keys, key=lambda k: (abs((c.day(k[0]) - c.day(end)).days), not k[1], abs(k[1] - months)))
    return [(lab, v[k], i) for i, (lab, v) in enumerate(rows) if k in v]


def same(a, b, unit):
    return abs(abs(a) - abs(b)) <= max(unit * 0.6, abs(b) * 0.0005) and (a * b >= 0 or abs(a) == abs(b))


def judge(key, shown, col, unit):
    """(status, figure in the filing). ok: printed in the right column. off: the filing's own line says otherwise."""
    if shown is None or not col:
        return "none", None
    if key == "eps":  # labels don't always say "per share", so the unit is tried both ways
        if any(abs(v / u - shown) < 0.0051 for n, v, _ in col if LABEL["eps"].search(n) for u in (1, unit)):
            return "ok", shown
        lab = [v for n, v, _ in col if LABEL["eps"].search(n) and re.search(r"per .*share|earnings|income|loss", n, re.I)
               and not re.search(r"weighted|average|number of|shares (used|outstanding)|dividend|effect", n, re.I) and abs(v) < 2000]
        return ("off", lab[-1]) if lab else ("none", None)
    if key == "capex":
        col = [(n, -v, i) for n, v, i in col]
    lab = [v for n, v, _ in col if LABEL[key].search(n)]
    if key == "rev" and any(same(shown, v, unit) for n, v, _ in col if re.search(r"^total (net )?revenues?,? net|^total net revenues?", n, re.I)):
        return "ok", shown  # after interest expense (Ameriprise prints both)
    if key == "rev" and lab and max(lab) > shown * 1.005 + unit:  # a figure on the statement, but only part of the total
        return "off", max(lab)
    if key == "ni":  # the total is also printed, but only the owners' share is the company's own profit
        mine = [v for n, v, _ in col if LABEL["ni"].search(n) and re.search(r"attributable to", n, re.I) and not re.search(r"non-?controlling|minority|common|participating|preferred|basic|diluted", n, re.I)]
        outside = any(abs(v) > unit for n, v, _ in col if re.search(r"non-?controlling|minority", n, re.I) and not re.search("before", n, re.I))
        if not mine and outside:
            mine = [v for n, v, _ in col if LABEL["ni"].search(n) and re.search(r"(attributable|available|applicable) to .*common", n, re.I) and abs(v) > 1e4]
        if mine and not any(same(shown, v, unit) for v in mine) and same(shown, lab[0], unit):
            return "off", mine[0]
    if any(same(shown, v, unit) for _, v, _ in col):
        return "ok", shown
    if key in ("ni", "equity"):  # the owners' share: the total less outside owners' part, which some pages leave blank
        part = [abs(v) for n, v, _ in col if re.search(r"non-?controlling|minority|redeemable", n, re.I)]
        if any(same(shown, t + s * q, unit * 2) for t in lab for q in part for s in (1, -1)):
            return "ok", shown
    if key in ("liab", "cash") and len(lab) > 1 and same(shown, sum(lab), unit * 3):  # listed by division, with no grand total
        return "ok", shown
    if key == "rev":  # banks: net interest income plus everything else
        n = [v for n, v, _ in col if re.search(r"^(total )?net interest income$", n, re.I)]
        o = [v for n, v, _ in col if re.search(r"^total non-?interest (income|revenues?)|^total (other|fee).*(income|revenues?)$", n, re.I)]
        if n and o:
            return ("ok", shown) if same(shown, n[0] + o[0], unit * 3) else ("off", n[0] + o[0])
    return ("off", min(lab, key=lambda v: abs(v - shown))) if lab else ("none", None)


def foot(F, end, shown):
    """Is this a cash balance on the cash flow statement? Banks' cash includes deposits held at other banks."""
    rows, unit = F.get("cf", ([], 1))
    return shown is not None and any(c.near(d[0], end, 8) and same(shown, x, unit) for n, v in rows
                                     if re.search(r"cash", n, re.I) and not re.search(r"beginning|january 1\b|change|net cash|cash (flow|provided|used)", n, re.I) for d, x in v.items())


def printed(url, key, shown):
    """Second look, for figures the SEC's page leaves blank: is this the first number on such a line of the report itself?"""
    for tr in re.findall(r"<tr.*?</tr>", sec(url, 2), re.S | re.I):
        cells = [t for t in (text(x) for x in re.findall(r"<td.*?</td>", tr, re.S | re.I)) if t and t not in "$)%"]
        if len(cells) < 2 or not LABEL[key].search(cells[0].rstrip(": ")):
            continue
        n = next((v for v in map(lambda x: number(x + ")" if x.startswith("(") and ")" not in x else x), cells[1:]) if v is not None), None)
        if n and any(abs(abs(n) * u - abs(shown)) <= u * 0.6 for u in (1e6, 1e3, 1)) and abs(n) > 20:
            return True
    return False


def check(co):
    """All checks for one company: {ok, un, bad: [[figure, period, shown, filing's]], late}"""
    ok, un, bad, late = 0, 0, [], None

    def note(status, key, when, shown, ref):
        nonlocal ok, un
        if status == "ok":
            ok += 1
        elif status == "off":
            bad.append([NAME[key], when, c.sig(shown), c.sig(ref)])
        elif shown is not None:
            un += 1
    y, a, q = (co["years"] or [None])[-1], co.get("annual"), co.get("interim")
    Q = None
    if a and (not y or not c.near(y["end"], a["period"], 10) and y["end"] < a["period"]):
        late = a["period"]
    elif a and y:
        A = filing(a["url"])
        for k, pg in PAGE.items():
            rows, unit = A.get(pg, ([], 1))
            st, ref = judge(k, y.get(k), column(rows, y["end"], 0 if pg == "bs" else 12), unit)
            if k == "cash" and st != "ok" and foot(A, y["end"], y[k]):
                st = "ok"
            if pg == "bs" and st == "off" and q and q["period"] > a["period"]:  # companies revise last year's balance after a sale or spin-off
                Q = Q or filing(q["url"])
                rows, unit = Q.get("bs", ([], 1))
                st = "ok" if judge(k, y[k], column(rows, y["end"], 0), unit)[0] == "ok" else st
            if st != "ok" and k in ("rev", "op", "ni") and y.get(k) and printed(a["url"], k, y[k]):
                st = "ok"
            note(st, k, "year to " + y["end"], y.get(k), ref)
    if q and a and q["period"] > a["period"]:
        T = co["ttm"]
        last = max((t[0] for t in T.values() if t), default="")
        if not late and last < q["period"] and not c.near(last or "2000-01-01", q["period"], 10):
            late = q["period"]
        if not late and y:
            Q = Q or filing(q["url"])
            for k in ("rev", "op", "ni", "ocf", "capex"):
                t = T.get(k)
                if not t or y.get(k) is None or not c.near(t[0], q["period"], 10):
                    continue
                rows, unit = Q.get(PAGE[k], ([], 1))
                since = (c.day(t[0]) - c.day(y["end"])).days / 30.44
                months = min((d[1] for _, v in rows for d in v if c.near(d[0], t[0], 8)), key=lambda m: abs(m - since), default=0)
                if abs(months - since) > 0.75:  # no column for the year so far
                    un += 1
                    continue
                year_ago = (c.day(t[0]) - dt.timedelta(days=364)).isoformat()
                cur, old = column(rows, t[0], months), {i: v for _, v, i in column(rows, year_ago, months)}  # by row: labels repeat
                est = [(n, y[k] + s * (v - old[i])) for n, v, i in cur if i in old for s in ((1, -1) if k == "capex" else (1,))]
                if k == "ni":  # the owners' share again: the total's change less that of outside owners' part
                    part = [abs(v) - abs(old[i]) for n, v, i in cur if i in old and re.search(r"non-?controlling|minority", n, re.I)]
                    est += [("", e + x * q) for n, e in est if LABEL["ni"].search(n) for q in part for x in (1, -1)]
                if k == "ocf":  # some list the business being sold on its own line
                    two = [e - y[k] for n, e in est if LABEL["ocf"].search(n) or re.search(r"operating activities.*(continuing|discontinued)", n, re.I)]
                    est += [("", y[k] + a + b) for i, a in enumerate(two) for b in two[i + 1:]]
                if any(same(t[1], e, unit * 3) for _, e in est):
                    ok += 1
                else:
                    e = [e for n, e in est if LABEL[k].search(n)]
                    note("off" if e else "none", k, "12 months to " + t[0], t[1], min(e, key=lambda v: abs(v - t[1])) if e else None)
            rows, unit = Q.get("is", ([], 1))
            z = co["quarters"][-1] if co["quarters"] else None
            if z and c.near(z["end"], q["period"], 10):
                for k in ("rev", "ni"):
                    note(*(lambda r: (r[0], k, "quarter to " + z["end"], z[k], r[1]))(judge(k, z[k], column(rows, z["end"], 3), unit)))
            rows, unit = Q.get("bs", ([], 1))
            b = co["balance"]
            if b and c.near(b["end"], q["period"], 10):
                for k in ("assets", "equity", "cash"):
                    st, ref = judge(k, b[k], column(rows, b["end"], 0), unit)
                    note("ok" if k == "cash" and st != "ok" and foot(Q, b["end"], b[k]) else st, k, "at " + b["end"], b[k], ref)
    return {"ok": ok, "un": un, "bad": bad, "late": late}


def companies(old):
    todo, out = [], {}
    for p in sorted((OUT / "company").glob("*.json")):
        co = json.loads(p.read_text())
        k = hashlib.md5(json.dumps([VERSION, co.get("annual"), co.get("interim"), (co["years"] or [None])[-1], co["ttm"], co["quarters"][-1:], co["balance"]]).encode()).hexdigest()[:12]
        was = old.get(co["t"])
        if was and was["k"] == k and not was.get("err"):
            out[co["t"]] = was
        else:
            todo.append((-((co["ttm"].get("rev") or [0, 0])[1] or 0), co["t"], k, co))
    end = time.time() + BUDGET

    def one(job):
        _, t, k, co = job
        if time.time() > end or not c.SEC_EMAIL:
            return
        try:
            out[t] = {**check(co), "k": k, "at": c.TODAY.isoformat()}
        except Exception as e:
            print("could not check", t, type(e).__name__, str(e)[:120])
            out[t] = {"ok": 0, "un": 0, "bad": [], "late": None, "k": k, "at": c.TODAY.isoformat(), "err": True}
    with ThreadPoolExecutor(6) as ex:
        list(ex.map(one, sorted(todo, key=lambda j: j[:2])))
    return out, len(todo)


def main():
    AREAS = [
        (yields, "Treasury yields", "11 maturities, every day for a year", "Federal Reserve, via FRED"),
        (fx, "Currencies", "20 currencies, last 60 days. Up to 2.5% apart is allowed, because the two are taken hours apart", "Federal Reserve daily rates"),
        (money, "Overnight rates and federal debt", "SOFR, EFFR and OBFR daily for a year; debt each quarter", "St. Louis Fed (FRED)"),
        (auctions, "Treasury auctions", "Note and bond auction yields, within 0.15 points", "That day's Treasury yield curve"),
        (energy, "Energy prices", "Oil and gas, monthly averages within 4%", "World Bank"),
        (cot, "Futures positions", "Open interest in each market", "The CFTC's separate detailed reports"),
        (economy, "US economy", "Inflation and unemployment, yearly averages", "World Bank"),
        (countries, "Countries", "GDP within 10%, growth and inflation within 1.5 points", "IMF"),
    ]
    old = load("health.json") if (OUT / "health.json").exists() else {}
    areas = []
    for fn, *names in AREAS:
        a = Area(*names)
        try:
            fn(a)
        except Exception as e:
            traceback.print_exc()
            a.d["error"] = f"{type(e).__name__}: {str(e)[:160]}"
        a.d["off"] = sorted(a.d["off"], key=lambda o: o["when"], reverse=True)[:60]
        areas.append(a.d)
        print("health", a.d["name"], a.d["matched"], "of", a.d["checked"], a.d["error"] or "", flush=True)
    try:
        dates = fresh()
    except Exception as e:
        traceback.print_exc()
        dates = [{"name": "Date check failed", "last": "", "age": None, "limit": None, "ok": False}]
    comp, todo = ({}, 0) if "markets" in sys.argv else companies(old.get("companies", {}))
    total = len(list((OUT / "company").glob("*.json")))
    c.save("health.json", {"ran": c.NOW.isoformat(timespec="seconds"), "areas": areas, "fresh": dates, "companies": comp, "total": total})
    good, off = sum(x["ok"] for x in comp.values()), sum(len(x["bad"]) for x in comp.values())
    print(f"health companies {good} of {good + off} figures match, {len(comp)} of {total} companies checked, {todo} needed checking", flush=True)
    wrong = off + sum(a["checked"] - a["matched"] for a in areas) + sum(not d["ok"] for d in dates)
    if wrong:
        print(f"::warning::Health test: {wrong} figures don't match or are out of date. See TEST on the site.")


if __name__ == "__main__":
    main()
