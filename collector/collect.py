"""Collects public data into site/data as small JSON files.

Each source runs on its own: if one fails, its last good files are kept and
the failure is recorded in status.json, which the app shows on the page.
"""
import csv
import datetime as dt
import io
import json
import os
import re
import sys
import threading
import time
import traceback
import xml.etree.ElementTree as ET
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import openpyxl
import requests

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "site" / "data"
UA = "Market Terminal (https://github.com/clmeranus/market-terminal)"
# The SEC requires automated tools to identify themselves as "name contact-email".
# The email is a private repository secret, sent only to the SEC and never printed.
SEC_EMAIL = os.environ.get("SEC_CONTACT_EMAIL", "").strip()
NOW = dt.datetime.now(dt.timezone.utc)
TODAY = NOW.date()
FORCE = os.environ.get("FORCE", "") == "true"


def get(url, tries=4, timeout=60, **kw):
    err = None
    for i in range(tries):
        try:
            r = requests.get(url, headers={"User-Agent": f"Market Terminal {SEC_EMAIL}" if SEC_EMAIL and ".sec.gov/" in url else UA}, timeout=timeout, **kw)
            if r.status_code == 404:
                r.raise_for_status()
            if r.status_code in (403, 429) or r.status_code >= 500:
                body = re.sub(r"<[^>]+>|\\s+", " ", r.text[:6000])
                raise IOError(f"HTTP {r.status_code} {' '.join(body.split())[:300]}")
            r.raise_for_status()
            return r
        except requests.HTTPError:
            raise
        except Exception as e:  # network trouble or a busy server
            err = e
            time.sleep(2 * (i + 1) ** 2)
    raise IOError(f"{url.split('?')[0]}: {err}")


def save(name, obj):
    p = OUT / name
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix(".tmp")
    tmp.write_text(json.dumps(obj, separators=(",", ":"), ensure_ascii=False, allow_nan=False))
    tmp.replace(p)


def num(s):
    try:
        v = float(s)
        return v if v == v and abs(v) != float("inf") else None
    except (TypeError, ValueError):
        return None


def sig(v, n=6):
    return None if v is None else float(f"{v:.{n}g}")


# ---------- US Treasury yields ----------
def yields():
    rows = {}
    for year in range(TODAY.year - 4, TODAY.year + 1):
        url = ("https://home.treasury.gov/resource-center/data-chart-center/interest-rates/"
               f"daily-treasury-rates.csv/{year}/all?type=daily_treasury_yield_curve"
               f"&field_tdr_date_value={year}&page&_format=csv")
        for r in csv.DictReader(io.StringIO(get(url).content.decode("utf-8-sig"))):
            d = dt.datetime.strptime(r.pop("Date"), "%m/%d/%Y").date().isoformat()
            rows[d] = {k.strip(): num(v) for k, v in r.items() if k}
    order = ["1 Mo", "1.5 Month", "2 Mo", "3 Mo", "4 Mo", "6 Mo", "1 Yr", "2 Yr", "3 Yr",
             "5 Yr", "7 Yr", "10 Yr", "20 Yr", "30 Yr"]
    dates = sorted(rows)
    assert len(dates) > 800, f"only {len(dates)} days"
    terms = [t for t in order if any(rows[d].get(t) is not None for d in dates[-5:])]
    save("yields.json", {"terms": terms, "dates": dates,
                         "values": {t: [rows[d].get(t) for d in dates] for t in terms}})
    return f"{len(dates)} days to {dates[-1]}"


# ---------- FRED public series ----------
FRED = {
    # id: (name, unit, group)
    "DCOILWTICO": ("WTI crude oil", "$/barrel", "commodity"),
    "DCOILBRENTEU": ("Brent crude oil", "$/barrel", "commodity"),
    "DHHNGSP": ("Natural gas, Henry Hub", "$/MMBtu", "commodity"),
    "DGASNYH": ("Gasoline, New York Harbor", "$/gallon", "commodity"),
    "DDFUELNYH": ("Diesel, New York Harbor", "$/gallon", "commodity"),
    "DJFUELUSGULF": ("Jet fuel, US Gulf", "$/gallon", "commodity"),
    "DFF": ("Fed funds rate", "%", "us"),
    "T10YIE": ("10-year expected inflation", "%", "us"),
    "MORTGAGE30US": ("30-year mortgage rate", "%", "us"),
    "CPIAUCSL": ("Inflation (CPI, year over year)", "% yoy", "us"),
    "CPILFESL": ("Core inflation (year over year)", "% yoy", "us"),
    "UNRATE": ("Unemployment rate", "%", "us"),
    "PAYEMS": ("Jobs added in month", "k change", "us"),
    "A191RL1Q225SBEA": ("Real GDP growth, annualized", "%", "us"),
    "RSAFS": ("Retail sales (year over year)", "% yoy", "us"),
    "IRLTLT01DEM156N": ("Germany", "%", "bond"),
    "IRLTLT01GBM156N": ("United Kingdom", "%", "bond"),
    "IRLTLT01JPM156N": ("Japan", "%", "bond"),
    "IRLTLT01FRM156N": ("France", "%", "bond"),
    "IRLTLT01ITM156N": ("Italy", "%", "bond"),
    "IRLTLT01ESM156N": ("Spain", "%", "bond"),
    "IRLTLT01CAM156N": ("Canada", "%", "bond"),
    "IRLTLT01AUM156N": ("Australia", "%", "bond"),
    "IRLTLT01KRM156N": ("South Korea", "%", "bond"),
    "IRLTLT01MXM156N": ("Mexico", "%", "bond"),
    "IRLTLT01CHM156N": ("Switzerland", "%", "bond"),
    "IRLTLT01ZAM156N": ("South Africa", "%", "bond"),
}


def fred():
    out, bad = {}, []

    def one(sid):
        start = f"{TODAY.year - 11}-01-01"
        r = get(f"https://fred.stlouisfed.org/graph/fredgraph.csv?id={sid}&cosd={start}", timeout=40)
        rows = [(a, num(b)) for a, b in list(csv.reader(io.StringIO(r.text)))[1:]]
        rows = [(a, b) for a, b in rows if b is not None]
        name, unit, group = FRED[sid]
        if unit == "% yoy":
            by = dict(rows)
            rows = [(a, round((b / by[p] - 1) * 100, 2)) for a, b in rows
                    if (p := f"{int(a[:4]) - 1}{a[4:]}") in by]
        elif unit == "k change":
            rows = [(rows[i][0], round(rows[i][1] - rows[i - 1][1], 1)) for i in range(1, len(rows))]
        assert rows, "empty"
        # daily series: every day for two years, weekly points before that
        if len(rows) > 1500:
            rows = rows[:-520][::5] + rows[-520:]
        return {"name": name, "unit": unit, "group": group,
                "d": [a for a, _ in rows], "v": [sig(b) for _, b in rows]}

    for sid in FRED:
        try:
            out[sid] = one(sid)
        except Exception as e:
            bad.append(f"{sid} ({str(e)[:80]})")
            if len(bad) >= 4 and not out:
                break
        time.sleep(0.3)
    if not out:
        raise IOError("; ".join(bad))
    old = OUT / "fred.json"
    if bad and old.exists():
        prev = json.loads(old.read_text())
        for sid in FRED:
            if sid not in out and sid in prev:
                out[sid] = prev[sid]
    save("fred.json", out)
    return f"{len(out)} series" + (f"; missing: {', '.join(bad)}" if bad else "")


# ---------- European Central Bank reference exchange rates ----------
def fx():
    z = zipfile.ZipFile(io.BytesIO(get("https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist.zip").content))
    rows = list(csv.reader(io.StringIO(z.read(z.namelist()[0]).decode())))
    head = [h.strip() for h in rows[0]]
    cut = (TODAY - dt.timedelta(days=365 * 10 + 3)).isoformat()
    rows = sorted(r for r in rows[1:] if r and r[0] >= cut)
    rows = rows[:-520][::5] + rows[-520:]
    usd = head.index("USD")
    cur = {}
    for i, c in enumerate(head):
        if i == 0 or not c or c == "USD" or num(rows[-1][i]) is None:
            continue
        # units of the currency per 1 US dollar
        cur[c] = [sig(num(r[i]) / num(r[usd])) if num(r[i]) and num(r[usd]) else None for r in rows]
    cur["EUR"] = [sig(1 / num(r[usd])) for r in rows]
    save("fx.json", {"dates": [r[0] for r in rows], "perUsd": cur})
    return f"{len(cur)} currencies to {rows[-1][0]}"


# ---------- World Bank monthly commodity prices ----------
def commodities():
    url = None
    for page in ("https://www.worldbank.org/en/research/commodity-markets",):
        m = re.search(r'https?://[^"\s]+CMO-Historical-Data-Monthly\.xlsx', get(page).text)
        if m:
            url = m.group(0)
    if not url:
        raise IOError("monthly price file link not found")
    wb = openpyxl.load_workbook(io.BytesIO(get(url, timeout=120).content), data_only=True, read_only=True)
    rows = list(wb["Monthly Prices"].iter_rows(values_only=True))
    first = next(i for i, r in enumerate(rows) if re.fullmatch(r"\d{4}M\d\d", str(r[0] or "")))
    names, units = rows[first - 2], rows[first - 1]
    data = [r for r in rows[first:] if re.fullmatch(r"\d{4}M\d\d", str(r[0] or "")) and int(r[0][:4]) >= 2000]
    dates = [r[0].replace("M", "-") for r in data]
    items = []
    for i, n in enumerate(names):
        if i == 0 or not n:
            continue
        vals = [sig(num(r[i]) if len(r) > i else None) for r in data]
        if any(v is not None for v in vals[-6:]):
            items.append({"name": re.sub(r"[\s*]+", " ", str(n)).strip(),
                          "unit": str(units[i] or "").strip("() "), "v": vals})
    assert len(items) > 40, f"only {len(items)} items"
    save("commodities.json", {"dates": dates, "items": items})
    return f"{len(items)} commodities to {dates[-1]}"


# ---------- Countries ----------
WB = {
    "NY.GDP.MKTP.CD": "gdp", "NY.GDP.PCAP.CD": "gdppc", "NY.GDP.MKTP.KD.ZG": "growth",
    "FP.CPI.TOTL.ZG": "inflation", "SL.UEM.TOTL.ZS": "unemployment", "SP.POP.TOTL": "population",
    "NE.EXP.GNFS.ZS": "exports", "NE.IMP.GNFS.ZS": "imports", "BN.CAB.XOKA.GD.ZS": "current",
    "BX.KLT.DINV.WD.GD.ZS": "fdi", "FI.RES.TOTL.CD": "reserves", "FR.INR.LEND": "lending",
    "PA.NUS.FCRF": "fxrate", "NV.AGR.TOTL.ZS": "agriculture", "NV.IND.TOTL.ZS": "industry",
    "NV.SRV.TOTL.ZS": "services", "SI.POV.GINI": "gini", "SP.DYN.LE00.IN": "life",
}
IMF = {"NGDP_RPCH": "growth_f", "PCPIPCH": "inflation_f", "GGXWDG_NGDP": "debt",
       "GGXCNL_NGDP": "budget", "LUR": "unemployment_f", "NGDPD": "gdp_f"}


def countries():
    meta = get("https://api.worldbank.org/v2/country?format=json&per_page=400").json()[1]
    C = {m["id"]: {"id": m["id"], "iso2": m["iso2Code"], "name": m["name"], "region": m["region"]["value"].strip(),
                   "income": m["incomeLevel"]["value"], "capital": m["capitalCity"], "s": {}}
         for m in meta if m["region"]["value"].strip() != "Aggregates"}
    bad = []
    for code, key in WB.items():
        try:
            js = get(f"https://api.worldbank.org/v2/country/all/indicator/{code}"
                     f"?format=json&per_page=20000&date=2000:{TODAY.year}", timeout=120).json()
            for r in js[1]:
                c = C.get(r["countryiso3code"])
                if c and r["value"] is not None:
                    c["s"].setdefault(key, {})[r["date"]] = sig(r["value"])
        except Exception as e:
            bad.append(f"{code} ({str(e)[:60]})")
    for code, key in IMF.items():
        try:
            vals = get(f"https://www.imf.org/external/datamapper/api/v1/{code}", tries=2).json()["values"][code]
            for iso, ser in vals.items():
                if iso in C:
                    C[iso]["s"][key] = {y: sig(v) for y, v in ser.items() if int(y) >= 2000 and v is not None}
        except Exception as e:
            bad.append(f"IMF {code} ({str(e)[:60]})")
    if len([b for b in bad if not b.startswith("IMF")]) > 5:
        raise IOError("; ".join(bad))
    index = []
    for iso, c in C.items():
        c["s"] = {k: [[int(y), v] for y, v in sorted(s.items())] for k, s in c["s"].items()}
        save(f"country/{iso}.json", c)
        last = {k: c["s"][k][-1] for k in ("gdp", "gdppc", "growth", "inflation", "unemployment", "population")
                if c["s"].get(k)}
        index.append({"id": iso, "iso2": c["iso2"], "name": c["name"], "region": c["region"], "last": last})
    index.sort(key=lambda c: -(c["last"].get("gdp", [0, 0])[1]))
    save("countries.json", index)
    return f"{len(index)} countries" + (f"; missing: {', '.join(bad)}" if bad else "")


# ---------- US companies (SEC EDGAR) ----------
class Pace:
    """Keeps requests under the SEC's limit of 10 a second."""
    def __init__(self, per_sec):
        self.gap, self.next, self.lock = 1 / per_sec, 0.0, threading.Lock()

    def wait(self):
        with self.lock:
            t = max(time.monotonic(), self.next)
            self.next = t + self.gap
        time.sleep(max(0, t - time.monotonic()))


SEC = Pace(6)
FLOW = {
    "ni": ["NetIncomeLoss", "ProfitLoss", "NetIncomeLossAvailableToCommonStockholdersBasic"],
    "op": ["OperatingIncomeLoss"],
    "gp": ["GrossProfit"],
    "cor": ["CostOfRevenue"],
    "eps": ["EarningsPerShareDiluted", "EarningsPerShareBasicAndDiluted", "EarningsPerShareBasic"],
    "ocf": ["NetCashProvidedByUsedInOperatingActivities",
            "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations"],
    "capex": ["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets",
              "PaymentsToAcquireOtherPropertyPlantAndEquipment"],
    "dps": ["CommonStockDividendsPerShareDeclared", "CommonStockDividendsPerShareCashPaid"],
    "shares": ["WeightedAverageNumberOfDilutedSharesOutstanding",
               "WeightedAverageNumberOfShareOutstandingBasicAndDiluted"],
}
REV = ["Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax", "SalesRevenueNet",
       "SalesRevenueGoodsNet", "RegulatedAndUnregulatedOperatingRevenue",
       "RevenueFromContractWithCustomerIncludingAssessedTax", "OperatingLeaseLeaseIncome"]
STOCK = {
    "assets": ["Assets"], "liab": ["Liabilities"],
    "equity": ["StockholdersEquity", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"],
    "cash": ["CashAndCashEquivalentsAtCarryingValue",
             "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents", "Cash"],
    "ltd_n": ["LongTermDebtNoncurrent", "LongTermDebtAndCapitalLeaseObligations"],
    "ltd_c": ["LongTermDebtCurrent", "LongTermDebtAndCapitalLeaseObligationsCurrent"],
    "ltd": ["LongTermDebt"],
}
FORMS = ("10-K", "10-Q", "10-KT", "20-F", "40-F")


def day(s):
    return dt.date.fromisoformat(s)


# Companies that moved to a new SEC number: {new: old}. The old filings hold the history.
PREDECESSOR = {"0002115436": "0000034088"}  # Exxon Mobil


def add_history(facts, old):
    new = facts.setdefault("facts", {}).setdefault("us-gaap", {})
    for tag, t in old.get("facts", {}).get("us-gaap", {}).items():
        units = new.setdefault(tag, {}).setdefault("units", {})
        for u, rows in (t.get("units") or {}).items():
            units[u] = rows + units.get(u, [])


def fiscal_ends(gaap):
    """Year-ends named in annual reports. Some companies (Amazon) also report rolling
    12-month figures in quarterly reports, which must not be taken for fiscal years."""
    ends = set()
    for tag in ("NetIncomeLoss", "ProfitLoss", "Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax", "SalesRevenueNet"):
        for r in (gaap.get(tag, {}).get("units") or {}).get("USD", []):
            if r.get("start") and r.get("form", "")[:4] in ("10-K", "20-F", "40-F") and 350 <= (day(r["end"]) - day(r["start"])).days <= 380:
                ends.add(r["end"])
    return ends


def spans(gaap, tag):
    """{(start, end): value}, keeping the most recently filed figure for each period."""
    best = {}
    for unit, rows in (gaap.get(tag, {}).get("units") or {}).items():
        if unit not in ("USD", "USD/shares", "shares"):
            continue
        for r in rows:
            if r.get("form", "").replace("/A", "") not in FORMS or r.get("val") is None:
                continue
            k = (r.get("start"), r["end"])
            if k not in best or r["filed"] >= best[k][0]:
                best[k] = (r["filed"], r["val"])
    return {k: v for k, (_, v) in best.items()}


def merge(maps):
    out = {}
    for m in maps:
        for k, v in m.items():
            out.setdefault(k, v)
    return out


def both(gaap, a, b):
    """a + b for every period in which the company reported both."""
    x, y = spans(gaap, a), spans(gaap, b)
    return {k: x[k] + y[k] for k in x if k in y}


def revenue(gaap):
    out = {}
    # The total is the largest of these: some companies tag only part of their revenue with one of them.
    # Banks report net interest income plus noninterest income. Landlords report lease income.
    for m in [*(spans(gaap, t) for t in REV), both(gaap, "InterestIncomeExpenseNet", "NoninterestIncome"),
              both(gaap, "GrossProfit", "CostOfRevenue"), both(gaap, "GrossProfit", "CostOfGoodsAndServicesSold")]:
        for k, v in m.items():
            out[k] = max(out.get(k, v), v)
    out.update(spans(gaap, "RevenuesNetOfInterestExpense"))
    # no total tagged: rebuild it from two lines that must add up to it
    for k, v in both(gaap, "OperatingIncomeLoss", "CostsAndExpenses").items():
        out.setdefault(k, v)
    # The newest year can't be smaller than part of itself: if it is, only a slice was tagged, so show nothing.
    # Older years can be, properly: they get restated after a business is sold, while their quarters don't.
    years = [k for k in out if 350 <= days(k) <= 380]
    for k in [k for k in years if k[1] == max(y[1] for y in years)]:
        if any(p != k and p[0] and k[0] <= p[0] and p[1] <= k[1] and days(p) < 300 and v > out[k] * 1.02 for p, v in list(out.items())):
            del out[k]
    return out


def days(k):
    return (day(k[1]) - day(k[0])).days if k[0] else 0


def near(a, b, tol):
    return abs((day(a) - day(b)).days) <= tol


def ttm(m, ends):
    """Last twelve months: last full year + this year to date - same stretch a year ago."""
    ann = {k[1]: v for k, v in m.items() if 350 <= days(k) <= 380}
    if not ends or ends[-1] not in ann:
        return None
    a = ends[-1]
    cur = [k for k in m if k[0] and 0 <= (day(k[0]) - day(a)).days <= 8 and 75 <= days(k) <= 290]
    if not cur:
        return [a, ann[a]]
    c = max(cur, key=lambda k: k[1])
    target = (day(c[1]) - dt.timedelta(days=365)).isoformat()
    prev = [k for k in m if k[0] and near(k[1], target, 10) and abs(days(k) - days(c)) <= 10]
    if not prev:
        return None
    return [c[1], ann[a] + m[c] - m[prev[0]]]


def quarters(m):
    q = {k[1]: v for k, v in m.items() if 75 <= days(k) <= 105}
    for k, v in m.items():  # the fourth quarter is the year minus the first nine months
        if 350 <= days(k) <= 380 and k[1] not in q:
            nine = [n for n in m if n[0] == k[0] and 255 <= days(n) <= 290]
            if nine:
                q[k[1]] = v - m[nine[0]]
    return q


def build_company(row, facts, subs):
    gaap = facts.get("facts", {}).get("us-gaap", {})
    flow = {k: merge([spans(gaap, t) for t in tags]) for k, tags in FLOW.items()}
    flow["rev"] = revenue(gaap)
    for k, v in flow["cor"].items():
        if k in flow["rev"]:
            flow["gp"].setdefault(k, flow["rev"][k] - v)
    ann = {k: {p[1]: v for p, v in m.items() if 350 <= days(p) <= 380} for k, m in flow.items()}
    ends = []
    for e in sorted((set(ann["ni"]) | set(ann["rev"])) & fiscal_ends(gaap)):
        if ends and near(ends[-1], e, 300):
            # overlapping year-ends (a change of fiscal year): keep the later one
            ends[-1] = e
        else:
            ends.append(e)
    ends = ends[-10:]
    inst = {k: {p[1]: v for p, v in merge([spans(gaap, t) for t in tags]).items()} for k, tags in STOCK.items()}
    alleq = {p[1]: v for p, v in spans(gaap, "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest").items()}

    def bal(e):
        o = {k: inst[k].get(e) for k in ("assets", "liab", "equity", "cash")}
        if o["liab"] is None and o["assets"] is not None:
            q = alleq.get(e, o["equity"])
            o["liab"] = o["assets"] - q if q is not None else None
        n = inst["ltd_n"].get(e)
        o["debt"] = n + (inst["ltd_c"].get(e) or 0) if n is not None else inst["ltd"].get(e)
        return o

    years = []
    for e in ends:
        y = {"end": e, **{k: ann[k].get(e) for k in ("rev", "gp", "op", "ni", "eps", "ocf", "capex", "dps", "shares")}, **bal(e)}
        y["fcf"] = y["ocf"] - y["capex"] if y["ocf"] is not None and y["capex"] is not None else None
        years.append(y)
    qr, qn = quarters(flow["rev"]), quarters(flow["ni"])
    qs = [{"end": e, "rev": qr.get(e), "ni": qn.get(e)} for e in sorted(set(qr) | set(qn))[-8:]]
    t = {k: ttm(flow[k], ends) for k in ("rev", "gp", "op", "ni", "eps", "ocf", "capex")}
    latest = max(inst["assets"], default=None)
    sh = [(k[1], v) for k, v in flow["shares"].items() if 75 <= days(k) <= 380 and v]
    f = subs["filings"]["recent"]
    want = {"10-K", "10-Q", "8-K", "DEF 14A", "10-K/A", "20-F", "S-4", "SC 13D"}
    filings = []
    for i, form in enumerate(f["form"]):
        if form in want and len(filings) < 15:
            acc = f["accessionNumber"][i]
            filings.append({"form": form, "date": f["filingDate"][i], "items": f["items"][i],
                            "url": f"https://www.sec.gov/Archives/edgar/data/{int(row['cik'])}/{acc.replace('-', '')}/{f['primaryDocument'][i]}"})
    return {**row, "fye": subs.get("fiscalYearEnd"), "city": (subs.get("addresses", {}).get("business", {}) or {}).get("city"),
            "state": (subs.get("addresses", {}).get("business", {}) or {}).get("stateOrCountry"),
            "exchange": (subs.get("exchanges") or [None])[0], "years": years, "quarters": qs, "ttm": t,
            "balance": {"end": latest, **bal(latest)} if latest else None,
            "shares": max(sh)[1] if sh else None, "filings": filings}


def sp500():
    url = "https://raw.githubusercontent.com/datasets/s-and-p-500-companies/main/data/constituents.csv"
    rows = []
    for r in csv.DictReader(io.StringIO(get(url).text)):
        rows.append({"t": r["Symbol"].strip(), "name": r["Security"].strip(), "sector": r["GICS Sector"].strip(),
                     "industry": r["GICS Sub-Industry"].strip(), "cik": r["CIK"].strip().zfill(10), "sp": True})
    assert len(rows) >= 495, f"only {len(rows)} members"
    return rows


def companies():
    members = sp500()
    have_old = OUT / "companies.json"
    if not have_old.exists() or not any(c.get("rev") for c in json.loads(have_old.read_text())):
        # names and sectors first, so search and price pages work without SEC figures
        save("companies.json", [{"t": m["t"], "n": m["name"], "s": m["sector"], "i": m["industry"], "sp": True,
                                 "rev": None, "ni": None, "g": None, "nm": None, "end": None} for m in members])
    if not SEC_EMAIL:
        raise IOError("no SEC_CONTACT_EMAIL secret, so company financials were skipped")
    have = {r["t"] for r in members}
    SEC.wait()
    try:
        allc = {v["ticker"]: v for v in get("https://www.sec.gov/files/company_tickers.json", tries=2).json().values()}
    except IOError as e:  # only needed for added tickers and the wider name search
        print("ticker list unavailable:", e)
        allc = {}
    extra = ROOT / "config" / "extra-tickers.txt"
    for line in extra.read_text().splitlines() if extra.exists() else []:
        t = line.split("#")[0].strip().upper()
        if t and t not in have and t.replace(".", "-") in allc:
            v = allc[t.replace(".", "-")]
            members.append({"t": t, "name": v["title"], "sector": "Added by you", "industry": "",
                            "cik": str(v["cik_str"]).zfill(10), "sp": False})
    done, bad, cache, lock = [], [], {}, threading.Lock()

    def one(row):
        if len(bad) >= 12 and len(bad) > len(done):
            return  # the SEC is refusing us: stop asking
        try:
            with lock:
                hit = cache.get(row["cik"])
            if not hit:
                SEC.wait()
                facts = get(f"https://data.sec.gov/api/xbrl/companyfacts/CIK{row['cik']}.json", tries=2).json()
                if row["cik"] in PREDECESSOR:
                    SEC.wait()
                    add_history(facts, get(f"https://data.sec.gov/api/xbrl/companyfacts/CIK{PREDECESSOR[row['cik']]}.json", tries=2).json())
                SEC.wait()
                subs = get(f"https://data.sec.gov/submissions/CIK{row['cik']}.json", tries=2).json()
                base = {k: v for k, v in build_company(row, facts, subs).items() if k not in row}
                hit = {**base, "industry": row["industry"] or subs.get("sicDescription") or ""}
                with lock:
                    cache[row["cik"]] = hit
            c = {**row, **hit}
            save(f"company/{row['t']}.json", c)
            y, t = c["years"], c["ttm"]
            rev = (t["rev"] or [None, None])[1]
            ni = (t["ni"] or [None, None])[1]
            g = None
            if len(y) > 1 and y[-1]["rev"] and y[-2]["rev"] and y[-2]["rev"] > 0:
                g = round((y[-1]["rev"] / y[-2]["rev"] - 1) * 100, 1)
            done.append({"t": row["t"], "n": row["name"], "s": row["sector"], "i": hit["industry"], "sp": row["sp"],
                         "rev": rev, "ni": ni, "g": g, "nm": round(ni / rev * 100, 1) if rev and rev > 0 and ni is not None and t["rev"][0] == t["ni"][0] else None,
                         "end": (t["rev"] or t["ni"] or [None])[0]})
        except Exception as e:
            bad.append(f"{row['t']} ({type(e).__name__}: {str(e)[:300]})")

    with ThreadPoolExecutor(6) as ex:
        list(ex.map(one, members))
    if len(done) < len(members) * 0.9:
        raise IOError(f"{len(bad)} failed: " + "; ".join(bad[:2]))
    done.sort(key=lambda c: -(c["rev"] or 0))
    save("companies.json", done)
    if allc:
        save("tickers.json", [[t, v["title"], v["cik_str"]] for t, v in allc.items()])
    return f"{len(done)} companies" + (f"; missing: {', '.join(bad)}" if bad else "")


# ---------- Official news feeds ----------
FEEDS = [
    ("Federal Reserve", "https://www.federalreserve.gov/feeds/press_all.xml", "economy"),
    ("European Central Bank", "https://www.ecb.europa.eu/rss/press.html", "economy"),
    ("Bank of England", "https://www.bankofengland.co.uk/rss/news", "economy"),
    ("US Energy Information Administration", "https://www.eia.gov/rss/todayinenergy.xml", "commodities"),
    ("SEC", "https://www.sec.gov/news/pressreleases.rss", "companies"),
    ("Bureau of Economic Analysis", "https://apps.bea.gov/rss/rss.xml", "economy"),
]


def news():
    from email.utils import parsedate_to_datetime
    items, bad = [], []
    for src, url, topic in FEEDS:
        try:
            root = ET.fromstring(get(url, tries=2, timeout=30).content)
            for e in [e for e in root.iter() if e.tag.split("}")[-1] == "item"][:15]:
                f = {c.tag.split("}")[-1]: (c.text or "").strip() for c in e}
                raw = f.get("pubDate") or f.get("date") or ""
                try:
                    d = parsedate_to_datetime(raw)
                except (ValueError, TypeError):
                    try:
                        d = dt.datetime.fromisoformat(raw.replace("Z", "+00:00"))
                    except ValueError:
                        continue
                if d.tzinfo is None:
                    d = d.replace(tzinfo=dt.timezone.utc)
                link = f.get("link", "")
                if f.get("title") and link.startswith("http"):
                    items.append({"src": src, "topic": topic, "title": f["title"][:240], "url": link,
                                  "at": d.astimezone(dt.timezone.utc).isoformat(timespec="minutes")})
        except Exception as e:
            bad.append(f"{src} ({str(e)[-60:]})")
    if not items:
        raise IOError("; ".join(bad))
    items.sort(key=lambda i: i["at"], reverse=True)
    save("news.json", items[:80])
    return f"{len(items)} items" + (f"; missing: {', '.join(bad)}" if bad else "")


JOBS = [  # name, function, hours between refreshes
    ("yields", yields, 2), ("fred", fred, 2), ("fx", fx, 2), ("news", news, 0),
    ("commodities", commodities, 20), ("countries", countries, 24 * 6), ("companies", companies, 20),
]


LOGIC = {"companies": 5}  # raise a number after changing how a source is read, to refresh it on the next run


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "diag.json").unlink(missing_ok=True)
    p = OUT / "status.json"
    status = json.loads(p.read_text()) if p.exists() else {"jobs": {}}
    only = set(sys.argv[1:])
    for name, fn, every in JOBS:
        s = status["jobs"].setdefault(name, {})
        if only and name not in only:
            continue
        changed = s.get("logic", 1) != LOGIC.get(name, 1)
        if not FORCE and not only and not changed and s.get("ok") and s.get("updated"):
            age = (NOW - dt.datetime.fromisoformat(s["updated"])).total_seconds() / 3600
            if age < every:
                continue
        t = time.time()
        try:
            s.update(ok=True, note=fn(), updated=NOW.isoformat(timespec="seconds"), logic=LOGIC.get(name, 1))
        except Exception as e:
            traceback.print_exc()
            s.update(ok=False, note=str(e)[:600])
        s["seconds"] = round(time.time() - t)
        print(name, s, flush=True)
    status["ran"] = NOW.isoformat(timespec="seconds")
    save("status.json", status)


if __name__ == "__main__":
    main()
