"""Collects public data into site/data as small JSON files.

Each source runs on its own: if one fails, its last good files are kept and
the failure is recorded in status.json, which the app shows on the page.
"""
import csv
import datetime as dt
import html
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
    "PCEPILFE": ("Core PCE prices (year over year)", "% yoy", "us"),
    "ICSA": ("New jobless claims, weekly", "count", "us"),
    "HOUST": ("Housing starts, thousands a year", "count", "us"),
    "INDPRO": ("Industrial production (year over year)", "% yoy", "us"),
    "DTWEXBGS": ("US dollar index, broad", "index", "us"),
    "WALCL": ("Federal Reserve assets, $ millions", "count", "us"),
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
       "SalesRevenueGoodsNet", "RegulatedAndUnregulatedOperatingRevenue", "RegulatedOperatingRevenue",
       "RevenueFromContractWithCustomerIncludingAssessedTax", "OperatingLeaseLeaseIncome"]
STOCK = {
    "assets": ["Assets"], "liab": ["Liabilities"],
    "equity": ["StockholdersEquity", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"],
    "cash": ["CashAndCashEquivalentsAtCarryingValue",
             "CashAndCashEquivalentsAtCarryingValueIncludingDiscontinuedOperations",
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
    """{(start, end): value}, keeping the most recently filed figure for each period.
    For a full year an annual report beats a later quarterly one: Comfort Systems' 10-Q for early 2026
    put full-year dates on its first-quarter 2025 figures."""
    best = {}
    for unit, rows in (gaap.get(tag, {}).get("units") or {}).items():
        if unit not in ("USD", "USD/shares", "shares"):
            continue
        for r in rows:
            if r.get("form", "").replace("/A", "") not in FORMS or r.get("val") is None:
                continue
            k = (r.get("start"), r["end"])
            rank = (350 <= days(k) <= 380 and r["form"][:4] in ("10-K", "20-F", "40-F"), r["filed"])
            if k not in best or rank >= best[k][0]:
                best[k] = (rank, r["val"])
    return {k: v for k, (_, v) in best.items()}


def merge(maps):
    out = {}
    for m in maps:
        for k, v in m.items():
            out.setdefault(k, v)
    return out


def both(gaap, a, b, sign=1):
    """a + b (or a - b) for every period in which the company reported both."""
    x, y = spans(gaap, a), spans(gaap, b)
    return {k: x[k] + sign * y[k] for k in x if k in y}


def relabel(gaap, out):
    """Some annual reports (L3Harris) put fourth-quarter dates on the full-year total. Such a figure either equals
    the year's, or is what the first nine months plus one more ordinary quarter would come to."""
    for y in [k for k in merge([spans(gaap, "NetIncomeLoss"), spans(gaap, "ProfitLoss")]) if 350 <= days(k) <= 380]:
        for q in [k for k in out if k[1] == y[1] and 75 <= days(k) <= 105]:
            v = out[q]
            nine = next((x for k, x in out.items() if k[0] and near(k[0], y[0], 8) and 255 <= days(k) <= 290), None)
            if v and out.get(y) == v:
                del out[q]
            elif nine and nine > 0 and out.get(y, 0) < v and nine / 6 <= v - nine <= nine * 2 / 3:
                out[y] = v
                del out[q]


# Which label holds the figure printed in the company's 10-K, where the usual rules pick a figure before internal
# sales or hedging losses, or include restricted cash. The health test shows when a company needs adding.
_CONTRACT = "RevenueFromContractWithCustomerExcludingAssessedTax"
PREFER = {"RSG": {"rev": _CONTRACT}, "HAS": {"rev": _CONTRACT}, "WMB": {"rev": "Revenues"}, "LNG": {"rev": "Revenues"},
          "DVN": {"rev": "Revenues"}, "HIG": {"cash": "Cash"}, "AIG": {"cash": "Cash"},
          "MA": {"ni": "ProfitLoss"}, "ETR": {"ni": "NetIncomeLossAvailableToCommonStockholdersBasic"},
          "IVZ": {"ni": "NetIncomeLossAvailableToCommonStockholdersBasic"},
          "APA": {"rev": "none"}}  # its total isn't tagged, and what can be added up includes gains on sales


def revenue(gaap, prefer=None):
    if prefer == "none":
        return {}
    out, contract, total = {}, spans(gaap, _CONTRACT), spans(gaap, "Revenues")
    # The total is the largest of these: some companies tag only part of their revenue with one of them.
    # Banks report net interest income plus noninterest income. Landlords report lease income.
    for m in (spans(gaap, t) for t in REV):
        for k, v in m.items():
            out[k] = max(out.get(k, v), v)
    for m in both(gaap, "GrossProfit", "CostOfRevenue"), both(gaap, "GrossProfit", "CostOfGoodsAndServicesSold"):
        for k, v in m.items():  # a small gap means the costs include something else (Gartner), not that revenue is missing
            if k not in out or v > out[k] * 1.02:
                out[k] = v
    for k, v in both(gaap, "InterestIncomeExpenseNet", "NoninterestIncome").items():
        if k not in out or out[k] < v * 1.02:  # just above it is the tax-adjusted total some banks (US Bancorp) add
            out[k] = v
    for k, v in contract.items():  # hedging losses and refunds (Occidental, Con Edison) come off sales to customers
        if k in total and out[k] == v > total[k] > v * 0.92:
            out[k] = total[k]
    if prefer:
        out.update(spans(gaap, prefer))
    out.update(spans(gaap, "RevenuesNetOfInterestExpense"))
    # no total tagged: rebuild it from two lines that must add up to it
    for k, v in both(gaap, "OperatingIncomeLoss", "CostsAndExpenses").items():
        out.setdefault(k, v)
    relabel(gaap, out)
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
    # where only the parts are tagged: the owners' share of profit, and cash flow including a business being sold
    own, common = spans(gaap, "NetIncomeLoss"), spans(gaap, "NetIncomeLossAvailableToCommonStockholdersBasic")
    for k, v in both(gaap, "ProfitLoss", "NetIncomeLossAttributableToNoncontrollingInterest", -1).items():
        if k not in own and v >= common.get(k, v) - abs(v) * 0.005 and "ni" not in PREFER.get(row["t"], {}):
            flow["ni"][k] = v
    flow["ni"].update(spans(gaap, PREFER.get(row["t"], {}).get("ni", "")))
    whole = spans(gaap, "NetCashProvidedByUsedInOperatingActivities")
    full = max((k[1] for k in whole if 350 <= days(k) <= 380), default="")
    part = max((k[1] for k in flow["ocf"] if 350 <= days(k) <= 380), default="-")
    sold = both(gaap, "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations", "CashProvidedByUsedInOperatingActivitiesDiscontinuedOperations")
    going = spans(gaap, "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations")
    apart = any(whole.get(k) == going[k] != v for k, v in sold.items() if k[1][:4] >= full[:4])  # General Dynamics leaves it out of the total
    for k, v in sold.items() if full == part and not apart else ():  # only if the years are whole too, so the two match
        if k not in whole:
            flow["ocf"][k] = v
    flow["rev"] = revenue(gaap, PREFER.get(row["t"], {}).get("rev"))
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
    inst = {k: {p[1]: v for p, v in merge([spans(gaap, t) for t in [*filter(None, [PREFER.get(row["t"], {}).get(k)]), *tags]]).items()} for k, tags in STOCK.items()}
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
    # the newest annual and quarterly reports, for the health test
    def newest(form):
        return next(({"date": f["filingDate"][i], "period": f["reportDate"][i],
                      "url": f"https://www.sec.gov/Archives/edgar/data/{int(row['cik'])}/{f['accessionNumber'][i].replace('-', '')}/{f['primaryDocument'][i]}"}
                     for i, x in enumerate(f["form"]) if x == form and f["reportDate"][i]), None)
    return {**row, "fye": subs.get("fiscalYearEnd"), "city": (subs.get("addresses", {}).get("business", {}) or {}).get("city"),
            "state": (subs.get("addresses", {}).get("business", {}) or {}).get("stateOrCountry"),
            "exchange": (subs.get("exchanges") or [None])[0], "years": years, "quarters": qs, "ttm": t,
            "balance": {"end": latest, **bal(latest)} if latest else None,
            "shares": max(sh)[1] if sh else None, "filings": filings, "annual": newest("10-K"), "interim": newest("10-Q")}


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


# ---------- Money markets (New York Fed) and federal debt (Treasury) ----------
def money():
    base = "https://markets.newyorkfed.org/api/rates/"
    out = {}
    for name, path in {"SOFR": "secured/sofr", "BGCR": "secured/bgcr", "TGCR": "secured/tgcr",
                       "EFFR": "unsecured/effr", "OBFR": "unsecured/obfr"}.items():
        rows = sorted(get(f"{base}{path}/last/260.json", tries=3).json()["refRates"], key=lambda r: r["effectiveDate"])
        rows = [r for r in rows if r.get("percentRate") is not None]
        last = rows[-1]
        out[name] = {"d": [r["effectiveDate"] for r in rows], "v": [r["percentRate"] for r in rows],
                     "vol": last.get("volumeInBillions"), "p1": last.get("percentPercentile1"), "p99": last.get("percentPercentile99")}
        if last.get("targetRateFrom") is not None:
            out["target"] = [last["targetRateFrom"], last["targetRateTo"]]
    q = ("https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v2/accounting/od/debt_to_penny"
         f"?fields=record_date,tot_pub_debt_out_amt,debt_held_public_amt&page%5Bsize%5D=1300&sort=-record_date")
    rows = get(q, tries=3).json()["data"][::-1]
    rows = rows[:-60:5] + rows[-60:]
    debt = {"d": [r["record_date"] for r in rows], "v": [sig(num(r["tot_pub_debt_out_amt"]), 8) for r in rows],
            "public": sig(num(rows[-1]["debt_held_public_amt"]), 8)}
    save("money.json", {"rates": out, "debt": debt})
    return f"rates to {out['SOFR']['d'][-1]}, debt to {debt['d'][-1]}"


# ---------- Treasury auctions (TreasuryDirect) ----------
# FiscalData's auction tables stopped updating in October 2026, so this uses TreasuryDirect.
def auctions():
    def rows(kind):
        out = []
        for a in get(f"https://www.treasurydirect.gov/TA_WS/securities/{kind}", tries=3).json():
            rate, what = next(((num(a.get(k)), w) for k, w in (("highYield", "yield"), ("highRate", "rate"), ("highDiscountMargin", "margin"))
                               if num(a.get(k)) is not None), (None, None))
            day = a.get("competitiveAuctionCloseDate") or a.get("auctionDate") or ""
            got, ind = num(a.get("totalParAwardedInsideOfOfferingAmount")), num(a.get("indirectBiddersCompetitiveParAwarded"))
            out.append({"date": day[:10], "type": a["type"], "term": a["securityTerm"], "cusip": a["cusip"],
                        "size": num(a.get("offeringAmount")), "issue": (a.get("issueDate") or "")[:10],
                        "matures": (a.get("maturityDate") or "")[:10], "reopen": a.get("reopening") == "Yes",
                        "high": rate, "what": what, "cover": num(a.get("bidToCoverRatio")),
                        "indirect": round(ind / got * 100, 1) if got and ind is not None else None})
        return [r for r in out if r["date"]]
    past = sorted(rows("auctioned?format=json&days=60"), key=lambda r: r["date"], reverse=True)
    past = [r for r in past if r["cover"] is not None]
    done = {(r["cusip"], r["date"]) for r in past}
    ahead = sorted((r for r in rows("upcoming?format=json") if (r["cusip"], r["date"]) not in done and r["date"] >= TODAY.isoformat()),
                   key=lambda r: r["date"])
    assert past, "no results"
    save("auctions.json", {"upcoming": ahead, "results": past})
    return f"{len(ahead)} upcoming, {len(past)} results to {past[0]['date']}"


# ---------- Futures positions (CFTC Commitments of Traders) ----------
COT = {
    "Stock indexes": {"13874A": "S&P 500 E-mini", "209742": "Nasdaq 100 E-mini", "239742": "Russell 2000 E-mini", "124603": "Dow Jones E-mini", "1170E1": "VIX"},
    "Interest rates": {"042601": "2-year Treasury", "044601": "5-year Treasury", "043602": "10-year Treasury", "020601": "Treasury bond", "134741": "3-month SOFR", "045601": "Fed funds"},
    "Currencies": {"099741": "Euro", "097741": "Japanese yen", "096742": "British pound", "092741": "Swiss franc", "090741": "Canadian dollar", "232741": "Australian dollar", "112741": "New Zealand dollar", "095741": "Mexican peso"},
    "Energy": {"067651": "WTI crude oil", "023651": "Natural gas", "111659": "Gasoline", "022651": "Diesel"},
    "Metals": {"088691": "Gold", "084691": "Silver", "085692": "Copper", "076651": "Platinum"},
    "Farm goods": {"002602": "Corn", "005602": "Soybeans", "001602": "Wheat", "080732": "Sugar", "083731": "Coffee", "073732": "Cocoa", "033661": "Cotton", "057642": "Live cattle", "054642": "Lean hogs"},
}


def cot():
    names = {c: (n, g) for g, m in COT.items() for c, n in m.items()}
    since = (TODAY - dt.timedelta(days=365 * 3 + 7)).isoformat()
    rows = get("https://publicreporting.cftc.gov/resource/6dca-aqww.json", tries=3, timeout=90, params={
        "$select": "cftc_contract_market_code as c,report_date_as_yyyy_mm_dd as d,open_interest_all as oi,"
                   "noncomm_positions_long_all as l,noncomm_positions_short_all as s",
        "$where": f"d > '{since}' AND c in ({','.join(repr(c) for c in names)})", "$order": "d", "$limit": "20000"}).json()
    by = {}
    for r in rows:
        by.setdefault(r["c"].strip(), []).append(r)
    items = []
    for c, (n, g) in names.items():
        w = by.get(c)
        if w:
            items.append({"name": n, "group": g, "d": [r["d"][:10] for r in w], "net": [int(num(r["l"]) - num(r["s"])) for r in w],
                          "long": int(num(w[-1]["l"])), "short": int(num(w[-1]["s"])), "oi": int(num(w[-1]["oi"]))})
    assert len(items) > 20, f"only {len(items)} markets"
    save("cot.json", items)
    return f"{len(items)} markets to {max(i['d'][-1] for i in items)}"


# ---------- Country headlines (GDELT) ----------
# GDELT's search service refuses most requests, so this reads its bulk files instead:
# one every 15 minutes, listing every article it indexed, with page titles.
GDELT = "https://storage.googleapis.com/data.gdeltproject.org/gdeltv2/"
NEWS_DAYS, NEWS_KEEP, STEP = 7, 12, dt.timedelta(minutes=15)
# World Bank names that newspapers write differently. The first is the one shown in searches.
ALIAS = {
    "USA": ["United States", "U.S.", "US"], "GBR": ["United Kingdom", "UK", "U.K.", "Britain", "Northern Ireland"],
    "KOR": ["South Korea"], "PRK": ["North Korea"], "RUS": ["Russia"], "VNM": ["Vietnam", "Viet Nam"],
    "TUR": ["Turkey", "Türkiye", "Turkiye"], "ARE": ["United Arab Emirates", "UAE"], "CZE": ["Czech Republic", "Czechia"],
    "HKG": ["Hong Kong"], "MAC": ["Macau", "Macao"], "SVK": ["Slovakia"], "PRI": ["Puerto Rico"],
    "CIV": ["Ivory Coast", "Cote d'Ivoire", "Côte d'Ivoire"], "SAU": ["Saudi Arabia", "Saudi"], "MMR": ["Myanmar", "Burma"],
    "COD": ["Democratic Republic of Congo", "DR Congo", "DRC", "Congo"], "COG": ["Republic of Congo", "Congo-Brazzaville"],
    "BIH": ["Bosnia and Herzegovina", "Bosnia"], "TTO": ["Trinidad and Tobago", "Trinidad"], "SYR": ["Syria"],
    "KGZ": ["Kyrgyzstan"], "LAO": ["Laos"], "PSE": ["Palestine", "West Bank", "Gaza"], "BRN": ["Brunei"],
    "VIR": ["US Virgin Islands", "U.S. Virgin Islands"], "CUW": ["Curaçao", "Curacao"], "CPV": ["Cape Verde", "Cabo Verde"],
    "SWZ": ["Eswatini", "Swaziland"], "TLS": ["East Timor", "Timor-Leste"], "SXM": ["Sint Maarten"], "MAF": ["Saint Martin"],
    "LCA": ["Saint Lucia", "St. Lucia", "St Lucia"], "VCT": ["Saint Vincent", "St. Vincent", "St Vincent"],
    "KNA": ["Saint Kitts and Nevis", "St. Kitts", "St Kitts"], "STP": ["Sao Tome", "São Tomé"],
    "ATG": ["Antigua and Barbuda", "Antigua"], "TCA": ["Turks and Caicos"], "FSM": ["Micronesia"], "NRU": ["Nauru"],
}
# Names that are also people, US places or a bird: the article must also be tagged with the country (GDELT's own codes).
UNSURE = {"GEO": "GG", "JOR": "JO", "TCD": "CD", "TUR": "TU", "LBN": "LE", "PER": "PE", "GRD": "GJ"}
NOT_COUNTRIES = ["New Mexico", "Gulf of Mexico", "South China"]
ECON = re.compile(r"\b(econom\w*|inflation|gdp|central bank|interest rates?|rate (?:cut|hike)s?|exports?|imports?|trade|tariffs?"
                  r"|budget|debt|bonds?|currency|unemployment|jobs|invest(?:ment|ments|ors?)|stocks?|markets?|imf|recession"
                  r"|tax(?:es)?|oil|manufacturing|sanctions)\b", re.I)
SPAM = re.compile(r"\bCAGR\b|\bMarket (?:to|size|share|report|research|analysis|outlook|forecast|set|is|by)\b|US\$ ?[\d.]+ ?(?:Bn|Mn)\b"
                  r"|\bMarket$|black market|stock photo|farmers.? market|christmas market", re.I)
PR_SITES = ("openpr.com", "prnewswire.com", "globenewswire.com", "businesswire.com", "einpresswire.com", "einnews.com",
            "prweb.com", "accesswire.com", "newswire.com", "marketersmedia.com")


def clean_title(t, site):
    """Drops a trailing publication name such as "| The Star"."""
    t = " ".join(html.unescape(t).split())
    t = re.split(r" (?:\||::) ", t)[0]
    head, sep, tail = (t.rpartition(" – ") if " – " in t else t.rpartition(" - "))
    flat = re.sub(r"\W", "", tail.lower())
    if sep and flat and (flat in re.sub(r"\W", "", site) or re.sub(r"\W", "", site.split(".")[0]) in flat):
        t = head
    return t.strip()


def headlines():
    index = json.loads((OUT / "countries.json").read_text())
    names = {c["id"]: ALIAS.get(c["id"]) or [re.sub(r" \(.*", "", c["name"].split(",")[0])] for c in index}
    owner = {n: iso for iso, ns in names.items() for n in ns} | {n: None for n in NOT_COUNTRIES}
    find = re.compile(r"(?<!\w)(?:" + "|".join(map(re.escape, sorted(owner, key=len, reverse=True))) + r")(?!\w)")

    def read(stamp):
        try:
            z = zipfile.ZipFile(io.BytesIO(get(f"{GDELT}{stamp}.gkg.csv.zip", tries=2, timeout=30).content))
        except requests.HTTPError:  # GDELT skips a file now and then
            return []
        out = []
        for line in z.read(z.namelist()[0]).decode("utf-8", "replace").splitlines():
            m = re.search(r"<PAGE_TITLE>(.*?)</PAGE_TITLE>", line)
            f = line.split("\t")
            if not m or len(f) < 27 or not f[4].startswith("http") or f[3].endswith(PR_SITES):
                continue
            title = clean_title(m[1], f[3])
            if len(title) < 20 or not ECON.search(title) or SPAM.search(title):
                continue
            for iso in {owner[n] for n in find.findall(title) if not (n == "US" and title.isupper())} - {None}:
                if iso == "GEO" and "#USGA#" in f[9]:  # the US state
                    continue
                if iso not in UNSURE or f"#{UNSURE[iso]}#" in f[9]:
                    out.append((iso, {"title": title[:240], "url": f[4], "src": f[3], "at": at(stamp).isoformat(timespec="minutes")}))
        return out

    def at(stamp):
        return dt.datetime.strptime(stamp, "%Y%m%d%H%M%S").replace(tzinfo=dt.timezone.utc)

    latest = at(re.search(r"(\d{14})\.gkg", get(GDELT + "lastupdate.txt", tries=3, timeout=30).text)[1])
    state_file, oldest = OUT / "news" / "state.json", latest - dt.timedelta(days=NEWS_DAYS)
    state = json.loads(state_file.read_text()) if state_file.exists() else {}
    t = max(oldest, at(state["to"])) if state else oldest
    todo = [s for s in state.get("missed", []) if at(s) > oldest]
    while t < latest:
        t += STEP
        todo.append(t.strftime("%Y%m%d%H%M%S"))
    fresh, missed, err = {}, [], None
    with ThreadPoolExecutor(6) as pool:
        for stamp, job in [(s, pool.submit(read, s)) for s in todo]:
            try:
                for iso, item in job.result():
                    fresh.setdefault(iso, []).append(item)
            except Exception as e:  # tried again on the next run
                missed.append(stamp)
                err = e
    if todo and len(missed) == len(todo):
        raise IOError(f"no files could be read: {err}")
    filled = 0
    for iso, ns in names.items():
        p = OUT / "news" / f"{iso}.json"
        items = fresh.get(iso, []) + (json.loads(p.read_text())["items"] if p.exists() else [])
        keep, seen, sites = [], set(), {}
        for i in sorted(items, key=lambda i: i["at"], reverse=True):
            same = re.sub(r"\W+", " ", i["title"]).lower()[:60]
            if dt.datetime.fromisoformat(i["at"]) <= oldest or same in seen or sites.get(i["src"], 0) >= 3 or len(keep) == NEWS_KEEP:
                continue
            seen.add(same)
            sites[i["src"]] = sites.get(i["src"], 0) + 1
            keep.append(i)
        filled += bool(keep)
        save(f"news/{iso}.json", {"name": ns[0], "to": latest.isoformat(timespec="minutes"), "items": keep})
    save("news/state.json", {"to": latest.strftime("%Y%m%d%H%M%S"), "missed": missed})
    return f"{filled} of {len(names)} countries, {len(todo)} files" + (f"; {len(missed)} to retry" if missed else "")


JOBS = [  # name, function, hours between refreshes
    ("yields", yields, 2), ("fred", fred, 2), ("fx", fx, 2), ("news", news, 0),
    ("commodities", commodities, 20), ("countries", countries, 24 * 6), ("companies", companies, 20),
    ("headlines", headlines, 0), ("money", money, 2), ("auctions", auctions, 2), ("cot", cot, 11),
]


LOGIC = {"companies": 9, "fred": 2}  # raise a number after changing how a source is read, to refresh it on the next run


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
