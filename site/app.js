// ---------- helpers ----------
const $ = (s, r = document) => r.querySelector(s);
const main = $('#main');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const href = u => /^https?:\/\//i.test(u || '') ? esc(u) : '#';
const cache = {};
const data = f => cache[f] ??= fetch(`data/${f}.json`, { cache: 'no-cache' }).then(r => {
  if (!r.ok) throw Error(r.status === 404 ? 'missing' : `HTTP ${r.status}`);
  return r.json();
}).catch(e => { delete cache[f]; throw e; });
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('mt.' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('mt.' + k, JSON.stringify(v)); return true; } catch { return false; } },
};
const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fdate = d => { d = String(d); const [y, m, day] = d.split('-'); return !m ? y : `${M[m - 1]}${day ? ' ' + +day + ',' : ''} ${y}`; };
const ok = v => v !== null && v !== undefined && Number.isFinite(v);
const fmt = (v, dp) => !ok(v) ? 'n/a' : v.toLocaleString('en-US', { minimumFractionDigits: dp ?? 0, maximumFractionDigits: dp ?? (Math.abs(v) >= 1000 ? 0 : Math.abs(v) >= 1 ? 2 : 4) });
const short = (v, pre = '') => {
  if (!ok(v)) return 'n/a';
  const a = Math.abs(v), s = v < 0 ? '−' : '';
  for (const [n, u] of [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']]) if (a >= n) { const x = a / n; return s + pre + x.toFixed(x >= 100 ? 0 : x >= 10 ? 1 : 2) + u; }
  return s + pre + fmt(a);
};
const pct = (v, dp = 1) => ok(v) ? `${v < 0 ? '−' : ''}${Math.abs(v).toFixed(dp)}%` : 'n/a';
const move = (v, unit = '%', dp = 1) => {
  if (!ok(v)) return '<span class="sub">n/a</span>';
  const r = +v.toFixed(dp), bp = unit === ' bp'; // a higher yield is neither good nor bad, so no color
  return r === 0 ? `0${unit}` : `<span class="${bp ? '' : r > 0 ? 'up' : 'down'}">${r > 0 ? '▲' : '▼'} ${Math.abs(r).toFixed(dp)}${unit}</span>`;
};
const lastOf = a => { for (let i = a.length - 1; i >= 0; i--) if (ok(a[i])) return i; return -1; };
// index of the last point on or before a date that is n days / months earlier
const back = (dates, i, days) => { const t = new Date(dates[i].length === 7 ? dates[i] + '-15' : dates[i]); t.setUTCDate(t.getUTCDate() - days); const s = t.toISOString().slice(0, dates[i].length); let j = i; while (j > 0 && dates[j] > s) j--; return j; };
const sec = (title, body, sub = '', cls = '') => `<section class="${cls}"><h2>${title}</h2>${sub ? `<p class="sub">${sub}</p>` : ''}${body}</section>`;
const chips = (id, opts, on) => `<div class="chips" id="${id}">${opts.map(([k, l]) => `<button data-k="${esc(k)}" aria-pressed="${k === on}">${esc(l)}</button>`).join('')}</div>`;
const onChips = (id, fn) => $('#' + id)?.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  for (const x of b.parentNode.children) x.setAttribute('aria-pressed', x === b);
  fn(b.dataset.k);
});
const table = (head, rows, cls = '') => `<div class="scroll ${cls}"><table><thead><tr>${head.map(h => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;

// ---------- charts ----------
const ticks = (lo, hi, n = 4) => {
  const raw = (hi - lo) / n || 1, p = 10 ** Math.floor(Math.log10(raw)), st = [1, 2, 2.5, 5, 10].find(m => m * p >= raw) * p, out = [];
  for (let t = Math.ceil(lo / st - 1e-9) * st; t <= hi + st * 1e-6; t += st) out.push(+t.toPrecision(10));
  return out;
};
// series: [{name, x:[labels], v:[numbers], color, dash}] sharing one list of x labels
function chart(el, series, { bars = false, f = v => fmt(v), xf = fdate, h = 220, label = '', from = null } = {}) {
  const W = Math.max(280, el.clientWidth || 340), xs = series[0].x, n = xs.length;
  const all = series.flatMap(s => s.v).filter(ok);
  if (!all.length) { el.innerHTML = '<p class="note">No figures available.</p>'; return; }
  let lo = Math.min(...all), hi = Math.max(...all);
  if (bars) { lo = Math.min(0, lo); hi = Math.max(0, hi); } else { const p = (hi - lo) * .06 || Math.abs(hi) * .05 || 1; lo -= p; hi += p; }
  const tk = ticks(lo, hi), L = Math.max(...tk.map(t => f(t).length)) * 6.6 + 10, R = 6, T = 10, B = 24;
  const X = bars ? i => L + (i + .5) * (W - L - R) / n : i => L + i * (W - L - R) / Math.max(1, n - 1);
  const Y = v => T + (hi - v) / (hi - lo) * (h - T - B);
  let g = tk.map(t => `<line x1="${L}" x2="${W - R}" y1="${Y(t)}" y2="${Y(t)}" stroke="var(--${t === 0 ? 'mute' : 'grid'})"/><text x="${L - 7}" y="${Y(t) + 4}" text-anchor="end">${esc(f(t))}</text>`).join('');
  if (bars) {
    const bw = Math.min(34, (W - L - R) / n - 3), s = series[0];
    s.v.forEach((v, i) => {
      if (!ok(v)) return;
      const y0 = Y(0), y1 = Y(v), r = Math.min(4, Math.abs(y0 - y1), bw / 2), x = X(i) - bw / 2, d = v >= 0 ? 1 : -1;
      g += `<path d="M${x} ${y0}V${y1 + r * d}Q${x} ${y1} ${x + r} ${y1}H${x + bw - r}Q${x + bw} ${y1} ${x + bw} ${y1 + r * d}V${y0}Z" fill="var(--s1)" ${from !== null && i >= from ? 'opacity=".45"' : ''}/>`;
    });
  } else for (const s of [...series].reverse()) {
    let d = '', pen = false;
    s.v.forEach((v, i) => { if (ok(v)) { d += `${pen ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`; pen = true; } });
    g += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" ${s.dash ? 'stroke-dasharray="4 4"' : ''}/>`;
  }
  const k = Math.max(1, Math.min(n, Math.floor((W - L) / 78)));
  const idx = bars || n <= k ? [...Array(n).keys()].filter(i => (n - 1 - i) % Math.ceil(n / k) === 0) : [...Array(k).keys()].map(i => Math.round(i * (n - 1) / Math.max(1, k - 1)));
  for (const i of idx) g += `<text x="${X(i)}" y="${h - 5}" text-anchor="${bars ? 'middle' : i === 0 && n > 1 ? 'start' : i === n - 1 ? 'end' : 'middle'}">${esc(xf(xs[i], true))}</text>`;
  el.innerHTML = `<svg viewBox="0 0 ${W} ${h}" height="${h}" role="img" aria-label="${esc(label)}">${g}<g class="cur"></g></svg><div class="tip" hidden></div>`;
  const tip = $('.tip', el), cur = $('.cur', el);
  const show = e => {
    const r = el.getBoundingClientRect(), px = (e.clientX - r.left) * W / r.width;
    const i = Math.max(0, Math.min(n - 1, bars ? Math.floor((px - L) / ((W - L - R) / n)) : Math.round((px - L) / (W - L - R) * (n - 1))));
    cur.innerHTML = `<line x1="${X(i)}" x2="${X(i)}" y1="${T}" y2="${h - B}" stroke="var(--mute)"/>` + (bars ? '' : series.filter(s => ok(s.v[i])).map(s => `<circle cx="${X(i)}" cy="${Y(s.v[i])}" r="4.5" fill="${s.color}" stroke="var(--card)" stroke-width="2"/>`).join(''));
    tip.hidden = false;
    tip.innerHTML = `${esc(xf(xs[i]))}${from !== null && i >= from ? ' (forecast)' : ''}<br>` + series.filter(s => ok(s.v[i])).map(s => `${series.length > 1 ? esc(s.name) + ' ' : ''}<b>${esc(f(s.v[i]))}</b>`).join('<br>');
    tip.style.left = Math.max(0, Math.min(r.width - tip.offsetWidth, X(i) * r.width / W - tip.offsetWidth / 2)) + 'px';
  };
  el.onpointermove = el.onpointerdown = show;
  el.onpointerleave = () => { tip.hidden = true; cur.innerHTML = ''; };
}
const legend = s => `<div class="legend">${s.map(x => `<span><i style="background:${x.color}"></i>${esc(x.name)}</span>`).join('')}</div>`;
let redraw = [];
const draw = fn => { redraw.push(fn); fn(); };
let rw = innerWidth; addEventListener('resize', () => { if (innerWidth !== rw) { rw = innerWidth; redraw.forEach(f => f()); } });

// ---------- live sources ----------
const dark = () => matchMedia('(prefers-color-scheme: dark)').matches;
function tv(kind, cfg, h, title) { // TradingView's free embeds run in their own frame, away from this page's storage
  const c = { colorTheme: dark() ? 'dark' : 'light', isTransparent: false, width: '100%', height: '100%', ...cfg, utm_source: location.hostname, utm_medium: 'widget', utm_campaign: kind, 'page-uri': location.host + location.pathname }; // no prices load without page-uri
  return `<iframe title="${esc(title)}" loading="lazy" height="${h}" allowfullscreen src="https://www.tradingview-widget.com/embed-widget/${kind}/?locale=en#${encodeURIComponent(JSON.stringify(c))}"></iframe>`;
}
const priceChart = (sym, name) => tv('symbol-overview', { symbols: [[name, `${sym}|1D`]], chartOnly: false, chartType: 'area', dateRanges: ['12m|1D', '1d|1', '1m|30', '3m|60', '60m|1W', 'all|1M'] }, 380, `${name} price chart`);
const key = () => store.get('finnhub', '');
const mem = {}, stamps = [];
async function live(path, params = {}, ttl = 60) {
  if (!key()) throw Error('nokey');
  const id = path + '?' + new URLSearchParams(params);
  if (mem[id] && Date.now() - mem[id].t < ttl * 1000) return mem[id].v;
  while (stamps.length && Date.now() - stamps[0] > 60000) stamps.shift();
  if (stamps.length >= 55) await new Promise(r => setTimeout(r, 60500 - (Date.now() - stamps[0])));
  stamps.push(Date.now());
  // Finnhub's browser rules refuse its key header, so the key goes in the address, sent over HTTPS to Finnhub only
  const r = await fetch(`https://finnhub.io/api/v1/${id}${id.endsWith('?') ? '' : '&'}token=${encodeURIComponent(key())}`, { referrerPolicy: 'no-referrer', cache: 'no-store' });
  if (r.status === 401) throw Error('badkey');
  if (r.status === 429) throw Error('busy');
  if (!r.ok) throw Error(`HTTP ${r.status}`);
  const v = await r.json(); mem[id] = { t: Date.now(), v }; return v;
}
const why = e => ({ nokey: 'Add your free Finnhub key in <a href="#/settings">Settings</a> to see this.', badkey: 'Finnhub rejected the saved key. Check it in <a href="#/settings">Settings</a>.', busy: 'Finnhub’s per-minute limit was reached. Try again in a minute.', missing: 'This data hasn’t been collected yet. See <a href="#/settings">data status</a>.' }[e.message] || 'This source didn’t respond. Reload to try again.');
const fail = e => `<p class="note">${why(e)}</p>`;
const ago = t => { const m = Math.max(0, (Date.now() - t) / 60000); return m < 60 ? `${Math.round(m)} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : m < 43200 ? `${Math.round(m / 1440)} d ago` : fdate(new Date(t).toISOString().slice(0, 10)); };
const newsList = items => items.length ? `<ul class="news">${items.map(n => `<li><a href="${href(n.url)}" target="_blank" rel="noopener noreferrer">${esc(n.title)}</a><small>${esc(n.src)}, ${ago(n.at)}</small></li>`).join('')}</ul>` : '<p class="note">Nothing recent.</p>';
const finNews = a => a.filter(n => n.headline).slice(0, 12).map(n => ({ title: n.headline, url: n.url, src: n.source, at: n.datetime * 1000 }));

// ---------- watchlist ----------
const watch = () => store.get('watch', []);
const star = id => `<button class="btn" data-star="${esc(id)}">${watch().includes(id) ? 'Watching' : 'Watch'}</button>`;
document.addEventListener('click', e => {
  const b = e.target.closest('[data-star]'); if (!b) return;
  const id = b.dataset.star, w = watch(), had = w.includes(id);
  store.set('watch', had ? w.filter(x => x !== id) : [...w, id]);
  b.textContent = had ? 'Watch' : 'Watching';
  if (location.hash === '#/watchlist') route();
});

// ---------- Markets ----------
const ETFS = {
  stocks: [['SPY', 'S&P 500'], ['QQQ', 'Nasdaq 100'], ['DIA', 'Dow 30'], ['IWM', 'US small companies'], ['VGK', 'Europe'], ['EWJ', 'Japan'], ['FXI', 'China large'], ['EEM', 'Emerging markets'], ['TLT', 'Long Treasuries']],
  commodities: [['GLD', 'Gold'], ['SLV', 'Silver'], ['CPER', 'Copper'], ['USO', 'Oil (WTI)'], ['UNG', 'Natural gas'], ['CORN', 'Corn'], ['WEAT', 'Wheat'], ['SOYB', 'Soybeans'], ['DBA', 'Farm goods basket']],
};
async function etfs(id, list) {
  const el = $('#' + id); if (!el) return;
  try {
    const q = await Promise.all(list.map(([s]) => live('quote', { symbol: s })));
    if (el.isConnected) el.innerHTML = table(['Tracks', 'Fund price', 'Today'], list.map(([s, n], i) => [`${esc(n)}<small>${s}</small>`, '$' + fmt(q[i].c, 2), move(q[i].dp, '%', 2)]));
  } catch (e) { if (el.isConnected) el.innerHTML = fail(e); }
}
const US = ['CPIAUCSL', 'CPILFESL', 'DFF', 'UNRATE', 'PAYEMS', 'A191RL1Q225SBEA', 'RSAFS', 'MORTGAGE30US', 'T10YIE'];
async function pMarkets(alive) {
  const [y, x, f, n] = await Promise.allSettled([data('yields'), data('fx'), data('fred'), data('news')]);
  if (!alive()) return;
  let h = '';
  if (y.value) {
    const d = y.value, i = d.dates.length - 1, t10 = d.values['10 Yr'], t2 = d.values['2 Yr'], gap = t10[i] - t2[i];
    h += `<section class="full"><h1>${gap >= 0 ? `Ten-year Treasuries pay ${gap.toFixed(2)} points more than two-year` : `The yield curve is inverted by ${(-gap).toFixed(2)} points`}</h1><p class="sub">US government bond yields at each maturity, ${fdate(d.dates[i])}</p><div class="chart" id="curve"></div><div id="curveL"></div>
    ${table(['Maturity', 'Yield', '1 week', '1 year'], ['3 Mo', '2 Yr', '5 Yr', '10 Yr', '30 Yr'].filter(t => d.values[t]).map(t => { const v = d.values[t], b = k => (v[i] - v[back(d.dates, i, k)]) * 100; return [t.replace('Mo', 'months').replace('Yr', 'years'), pct(v[i], 2), move(b(7), ' bp', 0), move(b(365), ' bp', 0)]; }))}
    <p class="src">US Treasury. 1 bp is 0.01 percentage points.</p></section>`;
  }
  h += sec('Stocks', '<div id="eq"><p class="note">Loading…</p></div>', 'Funds that track each market', '');
  if (x.value) {
    const d = x.value, i = d.dates.length - 1, inv = ['EUR', 'GBP', 'AUD', 'NZD'];
    const NM = { EUR: 'Euro', GBP: 'British pound', JPY: 'Japanese yen', CNY: 'Chinese yuan', CHF: 'Swiss franc', CAD: 'Canadian dollar', AUD: 'Australian dollar', MXN: 'Mexican peso', BRL: 'Brazilian real', INR: 'Indian rupee', KRW: 'South Korean won', ZAR: 'South African rand', TRY: 'Turkish lira', SEK: 'Swedish krona', NOK: 'Norwegian krone', SGD: 'Singapore dollar' };
    const row = c => { const v = d.perUsd[c], ch = k => (v[back(d.dates, i, k)] / v[i] - 1) * 100; return [`${NM[c]}<small>${inv.includes(c) ? `US dollars per ${c}` : `${c} per US dollar`}</small>`, fmt(inv.includes(c) ? 1 / v[i] : v[i], (inv.includes(c) ? 1 / v[i] : v[i]) >= 50 ? 2 : 4), move(ch(7)), move(ch(365))]; };
    const cs = Object.keys(NM).filter(c => d.perUsd[c]);
    h += sec('Currencies', table(['Currency', 'Rate', '1 week', '1 year'], cs.slice(0, 8).map(row)) + `<details><summary>${cs.length - 8} more currencies</summary>${table(['Currency', 'Rate', '1 week', '1 year'], cs.slice(8).map(row))}</details><p class="src">European Central Bank, ${fdate(d.dates[i])}. ▲ means the currency gained against the US dollar.</p>`);
  }
  h += sec('Commodities', '<div id="cm"><p class="note">Loading…</p></div><div class="wrap"><a class="btn main" href="#/commodities">Live charts and all 60+ commodities</a></div>', 'Funds that track each commodity');
  if (f.value) {
    const F = f.value, us = Object.entries(F).filter(([, s]) => s.group === 'us').sort((a, b) => US.indexOf(a[0]) - US.indexOf(b[0])), bd = Object.entries(F).filter(([, s]) => s.group === 'bond').sort((a, b) => b[1].v.at(-1) - a[1].v.at(-1));
    h += sec('US economy', chips('usc', us.map(([k, s]) => [k, s.name]), 'CPIAUCSL') + '<div id="usb"></div>');
    h += sec('Government bonds abroad', table(['10-year yield', 'Latest', '1 year'], bd.map(([, s]) => { const i = s.v.length - 1; return [`${esc(s.name)}<small>${fdate(s.d[i].slice(0, 7))}</small>`, pct(s.v[i], 2), move((s.v[i] - s.v[back(s.d, i, 365)]) * 100, ' bp', 0)]; })) + '<p class="src">OECD monthly averages, via FRED.</p>');
  }
  if (n.value) h += sec('Official announcements', newsList(n.value.slice(0, 8).map(a => ({ ...a, at: Date.parse(a.at) }))), 'Central banks, regulators and statistics agencies');
  h += sec('Economic calendar', tv('events', { importanceFilter: '0,1', countryFilter: 'us,eu,gb,jp,cn,de,ca' }, 460, 'Economic calendar'), 'Upcoming releases, from TradingView');
  main.innerHTML = h; main.className = 'two';
  if (y.value) {
    const d = y.value, i = d.dates.length - 1, at = k => d.terms.map(t => d.values[t][k]), S = [['Latest', i, 'var(--s1)'], ['1 month ago', back(d.dates, i, 30), 'var(--s2)'], ['1 year ago', back(d.dates, i, 365), 'var(--mute)']].map(([name, k, color]) => ({ name, color, x: d.terms, v: at(k) }));
    $('#curveL').innerHTML = legend(S);
    draw(() => chart($('#curve'), S, { f: v => v.toFixed(2) + '%', xf: (t, ax) => ax ? t.replace(/ Mo(nth)?/, 'm').replace(' Yr', 'y') : t.replace(/ Mo(nth)?$/, ' months').replace('Yr', 'years'), label: 'US Treasury yield curve now, a month ago and a year ago' }));
  }
  if (f.value) { const go = k => fredChart('usb', f.value[k], 5); onChips('usc', go); go('CPIAUCSL'); }
  etfs('eq', ETFS.stocks); etfs('cm', ETFS.commodities);
}
function fredChart(id, s, years) {
  const i = s.v.length - 1, cut = back(s.d, i, 365 * years), mon = s.d.slice(-6).every(d => d.endsWith('-01')), f = v => s.unit.startsWith('%') ? pct(v, 2) : s.unit === 'k change' ? fmt(v, 0) + 'K' : s.unit.startsWith('$') ? '$' + fmt(v, 2) : fmt(v);
  $('#' + id).innerHTML = `<p class="big">${f(s.v[i])}</p><p class="sub">${esc(s.name)}, ${fdate(mon ? s.d[i].slice(0, 7) : s.d[i])}${s.unit.startsWith('$') ? ', per ' + esc(s.unit.slice(2)) : ''}</p><div class="chart"></div>`;
  const S = [{ name: s.name, color: 'var(--s1)', x: s.d.slice(cut), v: s.v.slice(cut) }];
  redraw = redraw.filter(g => g.id !== id); const g = () => chart($(`#${id} .chart`), S, { f, xf: (d, ax) => ax || mon ? fdate(d.slice(0, 7)) : fdate(d), label: `${s.name} over ${years} years` }); g.id = id; draw(g);
}

// ---------- Commodities ----------
const LIVE = [['OANDA:XAUUSD', 'Gold'], ['OANDA:XAGUSD', 'Silver'], ['OANDA:XCUUSD', 'Copper'], ['OANDA:WTICOUSD', 'WTI oil'], ['OANDA:BCOUSD', 'Brent oil'], ['OANDA:NATGASUSD', 'Natural gas'], ['OANDA:CORNUSD', 'Corn'], ['OANDA:WHEATUSD', 'Wheat'], ['OANDA:SOYBNUSD', 'Soybeans'], ['OANDA:SUGARUSD', 'Sugar'], ['OANDA:XPTUSD', 'Platinum'], ['OANDA:XPDUSD', 'Palladium']];
const GROUPS = [['Energy', /crude|coal|gas/i], ['Metals', /alum|iron|copper|lead|^tin|nickel|zinc|gold|platinum|silver/i], ['Textiles and materials', /cotton|rubber|logs|sawn|plywood|tobacco/i], ['Fertilizers', /phosph|dap|tsp|urea|potas/i], ['Food', /./]];
const unitName = u => u.replace('mmbtu', 'million BTU').replace('/mt', '/tonne').replace('/bbl', '/barrel').replace('/dmtu', '/dry tonne unit').replace('troy oz', 'troy ounce');
async function pCommodities(alive, pick) {
  const [c, f] = await Promise.allSettled([data('commodities'), data('fred')]); if (!alive()) return;
  let h = `<section class="full"><h1>Commodities</h1><p class="sub">Contract prices from TradingView, updated while markets are open. They track the main futures closely but aren’t exchange prices.</p>${chips('lv', LIVE, 'OANDA:XAUUSD')}<div id="lvb"></div></section>`;
  h += sec('Funds that track commodities', '<div id="cm"><p class="note">Loading…</p></div>', 'Near-live prices. A fund’s price is not the commodity’s price, but its daily move is close.');
  if (f.value) { const e = Object.entries(f.value).filter(([, s]) => s.group === 'commodity'); h += sec('Daily energy prices', chips('en', e.map(([k, s]) => [k, s.name]), 'DCOILWTICO') + '<div id="enb"></div><p class="src">US Energy Information Administration, via FRED. Runs a few days behind.</p>'); }
  if (c.value) h += `<section class="full" id="mon"><h2>Monthly prices back to 2000</h2><p class="sub">Tap a commodity to chart it. World Bank averages to ${fdate(c.value.dates.at(-1))}.</p>${chips('gr', GROUPS.map(([g]) => [g, g]), 'Energy')}<div id="one"></div><div id="tb"></div></section>`;
  else h += sec('Monthly prices', fail(c.reason));
  main.innerHTML = h; main.className = 'two';
  const lv = s => { $('#lvb').innerHTML = priceChart(s, LIVE.find(l => l[0] === s)[1]); }; onChips('lv', lv); lv(LIVE[0][0]);
  etfs('cm', ETFS.commodities);
  if (f.value) { const go = k => fredChart('enb', f.value[k], 5); onChips('en', go); go('DCOILWTICO'); }
  if (!c.value) return;
  const { dates, items } = c.value, grp = it => GROUPS.find(([, r]) => r.test(it.name))[0];
  const one = nm => {
    const it = items.find(i => i.name === nm), i = lastOf(it.v), s = i < 0 ? 0 : Math.max(0, i - 120), pf = v => fmt(v);
    $('#one').innerHTML = `<h3>${esc(it.name)}</h3><p class="sub">${esc(unitName(it.unit))}, last 10 years</p><div class="chart"></div>`;
    redraw = redraw.filter(g => g.id !== 'one'); const g = () => chart($('#one .chart'), [{ name: it.name, color: 'var(--s1)', x: dates.slice(s, i + 1), v: it.v.slice(s, i + 1) }], { f: pf, label: `${it.name} monthly price` }); g.id = 'one'; draw(g);
  };
  const list = g => {
    const L = items.filter(i => grp(i) === g);
    $('#tb').innerHTML = table(['', 'Price', '1 month', '1 year'], L.map(it => { const i = lastOf(it.v), p = k => i - k >= 0 && ok(it.v[i - k]) ? (it.v[i] / it.v[i - k] - 1) * 100 : NaN; return [`<a href="#/commodities" data-one="${esc(it.name)}">${esc(it.name)}</a><small>${esc(unitName(it.unit))}${i < dates.length - 1 ? ', ' + fdate(dates[i]) : ''}</small>`, fmt(it.v[i]), move(p(1)), move(p(12))]; }));
    one(L[0].name);
  };
  onChips('gr', list);
  $('#tb').addEventListener('click', e => { const a = e.target.closest('[data-one]'); if (a) { e.preventDefault(); one(a.dataset.one); $('#one').scrollIntoView({ block: 'center' }); } });
  const hit = pick && items.find(i => i.name === pick);
  if (hit) { const g = grp(hit); $(`#gr [data-k="${g}"]`).click(); one(pick); $('#mon').scrollIntoView(); } else list('Energy');
}

// ---------- Companies ----------
async function pCompanies(alive) {
  const L = await data('companies'); if (!alive()) return;
  const secs = [...new Set(L.map(c => c.s))].sort(), none = !L.some(c => ok(c.rev));
  main.className = '';
  main.innerHTML = `<section><h1>${L.length} US companies</h1><p class="sub">${none ? 'Financials from SEC filings haven’t loaded yet. Prices, charts and news still work.' : 'Last 12 months, from SEC filings'}</p><label for="sct">Sector</label><select id="sct"><option value="">All sectors</option>${secs.map(s => `<option>${esc(s)}</option>`).join('')}</select>${chips('srt', [['rev', 'Largest revenue'], ['ni', 'Most profit'], ['g', 'Fastest growing'], ['nm', 'Highest margin']], 'rev')}<div id="cl"></div></section>`;
  let k = 'rev', n = 40;
  const go = () => {
    const s = $('#sct').value, r = L.filter(c => !s || c.s === s).sort((a, b) => (b[k] ?? -1e18) - (a[k] ?? -1e18));
    $('#cl').innerHTML = table(['Company', 'Revenue', 'Growth', 'Net margin'], r.slice(0, n).map(c => [`<a href="#/company/${encodeURIComponent(c.t)}">${esc(c.n)}</a><small>${esc(c.t)}, ${esc(c.i)}</small>`, short(c.rev, '$'), move(c.g), pct(c.nm)])) + (r.length > n ? `<div class="wrap"><button class="btn" id="more">Show ${Math.min(60, r.length - n)} more</button></div>` : '') + '<p class="src">Growth compares the last two full fiscal years. Margins for banks, insurers and property trusts aren’t comparable with other sectors.</p>';
    $('#more')?.addEventListener('click', () => { n += 60; go(); });
  };
  $('#sct').onchange = () => { n = 40; go(); }; onChips('srt', x => { k = x; n = 40; go(); }); go();
}
const tvSym = (t, ex) => `${/nasdaq/i.test(ex || '') ? 'NASDAQ' : /cboe|bats/i.test(ex || '') ? 'CBOE' : /nyse/i.test(ex || '') ? 'NYSE' : ''}:${t}`.replace(/^:/, '');
async function pCompany(alive, t) {
  let c;
  try { c = await data(`company/${encodeURIComponent(t)}`); } catch (e) { if (e.message !== 'missing') throw e; }
  if (!alive()) return;
  if (!c) {
    const [all, pre] = await Promise.all([data('tickers').catch(() => []), data('companies').catch(() => [])]), sp = pre.find(x => x.t === t), hit = all.find(a => a[0] === t) || (sp && [t, sp.n]); if (!alive()) return;
    main.className = ''; main.innerHTML = `<section><div class="row"><h1>${esc(hit?.[1] || t)}</h1>${star(t)}</div><p class="sub">${esc(t)}${sp ? `, ${esc(sp.i)}. Financials from SEC filings haven’t loaded yet.` : '. Outside the preloaded list, so financials aren’t stored here.'}</p><div id="q0"></div>${priceChart(t, hit?.[1] || t)}${hit?.[2] ? `<div class="wrap"><a class="btn" target="_blank" rel="noopener noreferrer" href="https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${+hit[2]}">SEC filings</a></div>` : ''}${sp ? '' : '<p class="src">To preload it, add the ticker to config/extra-tickers.txt in the GitHub repository.</p>'}</section>${sec('News', '<div id="nw"><p class="note">Loading…</p></div>')}`;
    quote(t); coNews(t); return;
  }
  const Y = c.years, B = c.balance || {}, T = c.ttm, val = k => T[k]?.[1] ?? null, L = Y.at(-1) || {};
  const R = val('rev'), roe = val('ni') !== null && B.equity > 0 ? val('ni') / B.equity * 100 : NaN, fcf = val('ocf') !== null && val('capex') !== null ? val('ocf') - val('capex') : null;
  const asOf = (T.rev || T.ni || [])[0], old = asOf && Date.now() - Date.parse(asOf) > 200 * 864e5;
  const metrics = [['rev', 'Revenue'], ['ni', 'Net income'], ['fcf', 'Free cash flow'], ['op', 'Operating income'], ['eps', 'Earnings per share'], ['dps', 'Dividends per share'], ['debt', 'Long-term debt']].filter(([k]) => Y.some(y => ok(y[k])));
  const lines = [['rev', 'Revenue'], ['gp', 'Gross profit'], ['op', 'Operating income'], ['ni', 'Net income'], ['eps', 'Earnings per share'], ['dps', 'Dividends per share'], ['ocf', 'Operating cash flow'], ['capex', 'Capital spending'], ['fcf', 'Free cash flow'], ['assets', 'Total assets'], ['liab', 'Total liabilities'], ['equity', 'Shareholders’ equity'], ['cash', 'Cash'], ['debt', 'Long-term debt']].filter(([k]) => Y.some(y => ok(y[k])));
  const f = k => v => k === 'eps' || k === 'dps' ? (v < 0 ? '−$' : '$') + fmt(Math.abs(v), 2) : short(v, '$');
  const fact = (l, v, s = '') => `<div><dt>${l}</dt><dd>${v}${s ? `<small>${s}</small>` : ''}</dd></div>`;
  main.className = 'two';
  main.innerHTML = `<section class="full"><div class="row"><div><h1>${esc(c.name)}</h1><p class="sub">${esc(t)}, ${esc(c.industry || c.sector)}${c.city ? `, ${esc(c.city)} ${esc(c.state)}` : ''}</p></div>${star(t)}</div><div id="q0"></div>${priceChart(tvSym(t, c.exchange), c.name)}</section>
  ${sec('Snapshot', `<dl class="facts">${fact('Revenue', short(R, '$'))}${fact('Net income', short(val('ni'), '$'))}${fact('Net margin', R > 0 && ok(val('ni')) && T.rev[0] === T.ni[0] ? pct(val('ni') / R * 100) : 'n/a')}${fact('Free cash flow', short(fcf, '$'))}${fact('Return on equity', pct(roe))}${fact('Long-term debt', short(B.debt, '$'))}${fact('Cash', short(B.cash, '$'))}</dl><p class="src">12 months to ${T.rev || T.ni ? fdate((T.rev || T.ni)[0]) : 'n/a'}. Balance sheet items at ${B.end ? fdate(B.end) : 'n/a'}.</p>${old ? '<p class="note bad">The SEC’s data feed has nothing newer for this company yet. Open its latest report under SEC filings for current figures.</p>' : ''}`)}
  ${sec('Valuation', '<div id="vl"><p class="note">Loading…</p></div>')}
  ${!Y.length ? sec('Yearly record', '<p class="note">No full year reported yet. This is common for a newly separated or listed company.</p>') : `<section class="full"><h2>${Y.length > 1 ? `${Y.length}-year record` : 'Yearly record'}</h2>${chips('mt', metrics, metrics[0]?.[0])}<div class="chart" id="hist"></div><details open><summary>All figures by fiscal year</summary>${table(['Fiscal year ending', ...[...Y].reverse().map(y => fdate(y.end.slice(0, 7)))], lines.map(([k, l]) => [l, ...[...Y].reverse().map(y => ok(y[k]) ? f(k)(y[k]) : '–')]), 'fin')}</details><p class="src">SEC filings, as the company last reported them. Per-share figures from before a stock split may not be adjusted for it. A dash means the company didn’t report that line under a standard label.</p></section>`}
  ${sec('Recent quarters', c.quarters.length ? table(['Quarter ending', 'Revenue', 'Net income'], [...c.quarters].reverse().map(q => [fdate(q.end), short(q.rev, '$'), short(q.ni, '$')])) : '<p class="note">No quarterly figures reported.</p>')}
  ${sec('Competitors', '<div id="pr"></div>', 'Same industry group, largest first')}
  ${sec('SEC filings', `<ul class="news">${c.filings.map(x => `<li><a href="${href(x.url)}" target="_blank" rel="noopener noreferrer">${esc({ '10-K': 'Annual report', '10-Q': 'Quarterly report', '8-K': 'Company announcement', 'DEF 14A': 'Shareholder meeting and executive pay' }[x.form] || x.form)}</a><small>${esc(x.form)}, ${fdate(x.date)}</small></li>`).join('')}</ul>`)}
  ${sec('News', '<div id="nw"><p class="note">Loading…</p></div>')}`;
  const go = k => { redraw = redraw.filter(g => g.id !== 'hist'); const g = () => chart($('#hist'), [{ name: k, color: 'var(--s1)', x: Y.map(y => y.end), v: Y.map(y => y[k]) }], { bars: true, f: f(k), xf: (d, ax) => ax ? d.slice(0, 4) : 'Year to ' + fdate(d), label: metrics.find(m => m[0] === k)[1] + ' by fiscal year' }); g.id = 'hist'; draw(g); };
  if (metrics.length) { onChips('mt', go); go(metrics[0][0]); }
  data('companies').then(L => {
    if (!$('#pr')) return;
    let p = L.filter(x => x.i === c.industry && x.t !== t), w = ''; if (p.length < 3) { p = L.filter(x => x.s === c.sector && x.t !== t); w = '<p class="note">Few direct peers in the list, so this shows the wider sector.</p>'; }
    const me = L.find(x => x.t === t), rows = [me, ...p.slice(0, 6)].filter(Boolean);
    $('#pr').innerHTML = w + table(['Company', 'Revenue', 'Growth', 'Net margin'], rows.map(x => [x === me ? `<b>${esc(x.n)}</b>` : `<a href="#/company/${encodeURIComponent(x.t)}">${esc(x.n)}</a>`, short(x.rev, '$'), move(x.g), pct(x.nm)]));
  }).catch(e => { if ($('#pr')) $('#pr').innerHTML = fail(e); });
  coNews(t);
  const q = await quote(t), el = $('#vl'); if (!el || !alive()) return;
  try {
    const m = (await live('stock/metric', { symbol: t, metric: 'all' }, 3600)).metric || {}, cap = m.marketCapitalization * 1e6;
    el.innerHTML = `<dl class="facts">${fact('Market value', short(cap, '$'))}${fact('Price to earnings', val('eps') > 0 && q ? fmt(q.c / val('eps'), 1) : 'n/a', val('eps') <= 0 && val('eps') !== null ? 'Loss-making' : 'Last 12 months')}${fact('Price to sales', cap && R ? fmt(cap / R, 1) : 'n/a')}${fact('Price to book', cap && B.equity > 0 ? fmt(cap / B.equity, 1) : 'n/a')}${fact('Free cash flow yield', cap && ok(fcf) ? pct(fcf / cap * 100) : 'n/a')}${fact('Dividend yield', ok(m.currentDividendYieldTTM) ? pct(m.currentDividendYieldTTM, 2) : 'n/a')}${fact('52-week range', ok(m['52WeekLow']) ? `$${fmt(m['52WeekLow'], 0)} to $${fmt(m['52WeekHigh'], 0)}` : 'n/a')}${fact('Beta', fmt(m.beta, 2), '1 moves with the market')}</dl><p class="src">Prices from Finnhub, financials from SEC filings.</p>`;
  } catch (e) { el.innerHTML = fail(e); }
}
async function quote(t) {
  try {
    const q = await live('quote', { symbol: t }); if (!q.c) return null;
    if ($('#q0')) $('#q0').innerHTML = `<p class="big" style="margin-top:12px">$${fmt(q.c, 2)}</p><p>${move(q.dp, '%', 2)} <span class="sub">today, ${ago(q.t * 1000)}</span></p>`;
    return q;
  } catch { return null; }
}
async function coNews(t) {
  const d = k => new Date(Date.now() - k * 864e5).toISOString().slice(0, 10), el = $('#nw');
  try { const a = await live('company-news', { symbol: t, from: d(14), to: d(0) }, 600); if (el.isConnected) el.innerHTML = newsList(finNews(a)); } catch (e) { if (el.isConnected) el.innerHTML = fail(e); }
}

// ---------- Countries ----------
const CM = [ // key, label, format, forecast key
  ['growth', 'Economic growth', v => pct(v), 'growth_f'], ['inflation', 'Inflation', v => pct(v), 'inflation_f'], ['unemployment', 'Unemployment', v => pct(v), 'unemployment_f'], ['debt', 'Government debt, % of GDP', v => pct(v), 'debt'], ['budget', 'Budget balance, % of GDP', v => pct(v), 'budget'],
  ['gdp', 'GDP', v => short(v, '$')], ['gdppc', 'GDP per person', v => short(v, '$')], ['current', 'Current account, % of GDP', v => pct(v)], ['exports', 'Exports, % of GDP', v => pct(v)], ['imports', 'Imports, % of GDP', v => pct(v)], ['fdi', 'Foreign investment, % of GDP', v => pct(v)], ['reserves', 'Central bank reserves', v => short(v, '$')], ['lending', 'Bank lending rate', v => pct(v)], ['fxrate', 'Currency per US dollar', v => fmt(v)], ['population', 'Population', v => short(v)], ['life', 'Life expectancy', v => fmt(v, 1) + ' yrs'], ['gini', 'Income inequality (Gini)', v => fmt(v, 1)]];
async function pCountries(alive) {
  const L = await data('countries'); if (!alive()) return;
  const regs = [...new Set(L.map(c => c.region))].sort(); let n = 40, k = 'gdp'; main.className = '';
  main.innerHTML = `<section><h1>Countries</h1><p class="sub">Latest annual figures</p><label for="rg">Region</label><select id="rg"><option value="">All regions</option>${regs.map(r => `<option>${esc(r)}</option>`).join('')}</select>${chips('cs', [['gdp', 'Largest economy'], ['growth', 'Fastest growing'], ['inflation', 'Highest inflation'], ['gdppc', 'Richest per person']], 'gdp')}<div id="cl"></div></section>`;
  const go = () => {
    const r = L.filter(c => !$('#rg').value || c.region === $('#rg').value).sort((a, b) => (b.last[k]?.[1] ?? -1e18) - (a.last[k]?.[1] ?? -1e18));
    $('#cl').innerHTML = table(['Country', 'GDP', 'Growth', 'Inflation'], r.slice(0, n).map(c => { const v = (x, f) => c.last[x] ? `${f(c.last[x][1])}<small>${c.last[x][0]}</small>` : 'n/a'; return [`<a href="#/country/${c.id}">${esc(c.name)}</a>`, v('gdp', x => short(x, '$')), v('growth', pct), v('inflation', pct)]; })) + (r.length > n ? `<div class="wrap"><button class="btn" id="more">Show ${Math.min(60, r.length - n)} more</button></div>` : '') + '<p class="src">World Bank.</p>';
    $('#more')?.addEventListener('click', () => { n += 60; go(); });
  };
  $('#rg').onchange = () => { n = 40; go(); }; onChips('cs', x => { k = x; n = 40; go(); }); go();
}
async function pCountry(alive, id) {
  const [c, L] = await Promise.all([data(`country/${encodeURIComponent(id)}`), data('countries')]); if (!alive()) return;
  const yr = new Date().getFullYear(), last = k => c.s[k]?.filter(([y]) => y < yr).at(-1);
  const has = CM.filter(([k, , , fk]) => c.s[k]?.length || c.s[fk]?.length);
  const fact = ([k, l, f]) => { const p = last(k); return p ? `<div><dt>${l}</dt><dd>${f(p[1])}<small>${p[0]}${k === 'debt' || k === 'budget' ? ', IMF' : ''}</small></dd></div>` : ''; };
  main.className = 'two';
  main.innerHTML = `<section class="full"><div class="row"><div><h1>${esc(c.name)}</h1><p class="sub">${esc(c.region)}. ${esc(c.income)}. Capital: ${esc(c.capital || 'n/a')}</p></div>${star('@' + id)}</div><dl class="facts">${['gdp', 'gdppc', 'growth', 'inflation', 'unemployment', 'debt', 'current', 'population'].map(k => fact(CM.find(m => m[0] === k))).join('')}</dl></section>
  <section class="full"><h2>History and forecasts</h2>${chips('im', has.map(m => [m[0], m[1]]), has[0]?.[0])}<div class="chart" id="cc"></div><div id="ccl"></div><label for="cmp">Compare with</label><select id="cmp"><option value="">No comparison</option>${L.filter(x => x.id !== id).sort((a, b) => a.name.localeCompare(b.name)).map(x => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select><p class="src" id="ccs"></p></section>
  ${sec('What the economy is made of', ['agriculture', 'industry', 'services'].some(last) ? table(['Share of GDP', '', 'Year'], [['agriculture', 'Agriculture'], ['industry', 'Industry'], ['services', 'Services']].filter(([k]) => last(k)).map(([k, l]) => [l, pct(last(k)[1]), last(k)[0]])) + '<p class="src">World Bank. Shares can fall short of 100% because taxes and subsidies are counted separately.</p>' : '<p class="note">No breakdown reported.</p>')}
  ${sec('News', '<div id="nw"><p class="note">Loading…</p></div>', 'Business and economy coverage')}`;
  let k = has[0]?.[0], other = null;
  const combine = (d, m) => { const a = new Map((d.s[m[0]] || [])), e = a.size && m[3] !== m[0] ? Math.max(...a.keys()) : null; if (m[3]) for (const [y, v] of d.s[m[3]] || []) if (e === null ? !a.has(y) : y > e) a.set(y, v); return { a, first: m[3] === m[0] ? yr : e ? e + 1 : yr }; };
  const go = () => {
    const m = CM.find(x => x[0] === k), A = combine(c, m), O = other && combine(other, m), ys = [...A.a.keys(), ...(O ? O.a.keys() : [])], xs = []; if (!ys.length) return;
    for (let y = Math.min(...ys); y <= Math.max(...ys); y++) xs.push(String(y));
    const fi = m[3] ? xs.findIndex(y => +y >= A.first) : -1, from = fi >= 0 ? fi : null;
    const S = [{ name: c.name, color: 'var(--s1)', x: xs, v: xs.map(y => A.a.get(+y)) }]; if (O) S.push({ name: other.name, color: 'var(--s2)', x: xs, v: xs.map(y => O.a.get(+y)) });
    $('#ccl').innerHTML = O ? legend(S) : '';
    $('#ccs').textContent = `${m[3] === m[0] ? 'IMF' : m[3] ? 'World Bank, with IMF figures for later years' : 'World Bank'}.${from !== null ? ` Figures from ${xs[from]} on are IMF estimates or forecasts${O ? '' : ', shown lighter'}.` : ''}`;
    redraw = redraw.filter(g => g.id !== 'cc'); const g = () => chart($('#cc'), S, { bars: !O, f: m[2], xf: y => y, from, h: 240, label: `${m[1]} by year` }); g.id = 'cc'; draw(g);
  };
  if (k) { onChips('im', x => { k = x; go(); }); go(); }
  $('#cmp').onchange = async e => { other = e.target.value ? await data(`country/${e.target.value}`).catch(() => null) : null; if (alive()) go(); };
  const nm = ({ PRK: 'North Korea', KOR: 'South Korea', COD: 'Democratic Republic of Congo', TUR: 'Turkey', RUS: 'Russia', CIV: 'Ivory Coast' }[id] || c.name.split(',')[0]), el = $('#nw'), g = `https://news.google.com/search?q=${encodeURIComponent(nm + ' economy')}`;
  try {
    const r = await fetch(`https://api.gdeltproject.org/api/v2/doc/doc?${new URLSearchParams({ query: `"${nm}" economy sourcelang:english`, mode: 'artlist', maxrecords: 12, timespan: '7d', sort: 'hybridrel', format: 'json' })}`, { signal: AbortSignal.timeout(12000) });
    const a = (await r.json()).articles || [], seen = new Set(); if (!a.length) throw 0;
    if (el.isConnected) el.innerHTML = newsList(a.filter(x => !seen.has(x.title) && seen.add(x.title)).slice(0, 8).map(x => ({ title: x.title, url: x.url, src: x.domain, at: Date.parse(x.seendate.replace(/(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z/, '$1-$2-$3T$4:$5:$6Z')) }))) + `<div class="wrap"><a class="btn" target="_blank" rel="noopener noreferrer" href="${g}">More on Google News</a></div>`;
  } catch { if (el.isConnected) el.innerHTML = `<p class="note">The news index didn’t respond.</p><div class="wrap"><a class="btn" target="_blank" rel="noopener noreferrer" href="${g}">Search Google News</a></div>`; }
}

// ---------- Watchlist ----------
async function pWatch(alive) {
  const w = watch(), T = w.filter(x => x[0] !== '@'), C = w.filter(x => x[0] === '@').map(x => x.slice(1));
  const [L, K, N] = await Promise.all([data('companies').catch(() => []), data('countries').catch(() => []), data('news').catch(() => [])]); if (!alive()) return;
  main.className = 'two';
  main.innerHTML = `${!w.length ? `<section class="full"><h1>Watchlist</h1><p class="note" style="margin-top:6px">Search for a company or country, open it and tap Watch. The list is saved only in this browser.</p></section>` : ''}
  ${T.length ? sec('Companies', '<div id="wt"></div>') + sec('Upcoming earnings', '<div id="er"><p class="note">Loading…</p></div>', 'Next 60 days') : ''}
  ${C.length ? sec('Countries', table(['Country', 'Growth', 'Inflation'], C.map(id => { const c = K.find(x => x.id === id); return c ? [`<a href="#/country/${id}">${esc(c.name)}</a>`, pct(c.last.growth?.[1]), pct(c.last.inflation?.[1])] : [esc(id), '', '']; }))) : ''}
  ${sec('Market news', '<div id="mn"><p class="note">Loading…</p></div>')}
  ${sec('Official announcements', chips('nt', [['', 'All'], ['economy', 'Economy'], ['companies', 'Companies'], ['commodities', 'Commodities']], '') + '<div id="on"></div>')}`;
  const on = t => { $('#on').innerHTML = newsList(N.filter(n => !t || n.topic === t).slice(0, 15).map(a => ({ ...a, at: Date.parse(a.at) }))); }; onChips('nt', on); on('');
  const rows = q => { if ($('#wt')) $('#wt').innerHTML = table(['Company', 'Price', 'Today'], T.map((t, i) => [`<a href="#/company/${encodeURIComponent(t)}">${esc(L.find(c => c.t === t)?.n || t)}</a><small>${esc(t)}</small>`, q?.[i]?.c ? '$' + fmt(q[i].c, 2) : 'n/a', move(q?.[i]?.dp, '%', 2)])) + (key() ? '' : fail(Error('nokey'))); };
  if (T.length) { rows(); Promise.all(T.map(t => live('quote', { symbol: t }).catch(() => null))).then(rows); }
  if (T.length) {
    const d = k => new Date(Date.now() + k * 864e5).toISOString().slice(0, 10);
    Promise.all(T.map(t => live('calendar/earnings', { symbol: t, from: d(0), to: d(60) }, 3600))).then(a => {
      const e = a.flatMap(x => x.earningsCalendar || []).sort((p, q) => p.date.localeCompare(q.date));
      if ($('#er')) $('#er').innerHTML = e.length ? table(['Company', 'Date', 'Expected EPS'], e.map(x => [esc(L.find(c => c.t === x.symbol)?.n || x.symbol), fdate(x.date), ok(x.epsEstimate) ? '$' + fmt(x.epsEstimate, 2) : 'n/a'])) : '<p class="note">No dates announced yet.</p>';
    }).catch(e => { if ($('#er')) $('#er').innerHTML = fail(e); });
  }
  live('news', { category: 'general' }, 300).then(a => { if ($('#mn')) $('#mn').innerHTML = newsList(finNews(a)); }).catch(e => { if ($('#mn')) $('#mn').innerHTML = fail(e); });
}

// ---------- Settings ----------
async function pSettings(alive) {
  const s = await data('status').catch(() => null); if (!alive()) return;
  const N = { yields: 'Treasury yields', fred: 'US economy, energy and foreign bonds', fx: 'Currencies', news: 'Official announcements', commodities: 'Monthly commodities', countries: 'Countries', companies: 'Company financials' };
  main.className = ''; main.innerHTML = `<section><h1>Settings</h1><label for="fk">Finnhub key, for live prices and company news</label><input class="f" id="fk" type="password" autocomplete="off" placeholder="${key() ? 'A key is saved' : 'Paste your key'}"><div class="wrap"><button class="btn main" id="sv">Save key</button>${key() ? '<button class="btn" id="rm">Remove key</button>' : ''}</div><p class="note" id="msg" role="status" style="margin-top:10px"></p><p class="note">Get a free key at <a href="https://finnhub.io/register" target="_blank" rel="noopener noreferrer">finnhub.io/register</a>. It’s saved only in this browser and sent only to Finnhub.</p></section>
  ${sec('Data status', s ? table(['Source', 'Last updated'], Object.entries(N).map(([k, l]) => { const j = s.jobs[k] || {}; return [`${l}${j.ok === false ? '<small class="bad">Last attempt failed. Showing earlier data if there is any.</small>' : ''}`, j.updated ? ago(Date.parse(j.updated)) : 'Never']; })) : fail(Error('missing')), 'GitHub checks for new data about every three hours')}
  ${sec('About', '<p class="note">For research and learning. Prices can be delayed or wrong, so check a primary source before relying on one. Not investment advice.</p>')}`;
  $('#sv').onclick = async () => {
    const v = $('#fk').value.trim(), old = key(); if (!v) { $('#msg').textContent = 'Paste a key first.'; return; }
    if (!store.set('finnhub', v)) { $('#msg').textContent = 'This browser is blocking storage, so the key can’t be saved.'; return; }
    for (const k in mem) delete mem[k];
    $('#msg').textContent = 'Checking…';
    try { await live('quote', { symbol: 'AAPL' }); $('#msg').textContent = 'Key saved. Live prices are on.'; $('#fk').value = ''; }
    catch (e) { if (e.message === 'badkey') { store.set('finnhub', old); $('#msg').textContent = 'Finnhub rejected that key. Copy it again from your Finnhub dashboard.'; } else $('#msg').textContent = 'Key saved, but Finnhub didn’t respond to a test.'; }
  };
  $('#rm')?.addEventListener('click', () => { store.set('finnhub', ''); route(); });
}

// ---------- search ----------
let index, sel = 0;
const loadIndex = () => index ??= (async () => {
  const [a, b, c, d] = await Promise.all(['companies', 'countries', 'commodities', 'tickers'].map(f => data(f).catch(() => null)));
  const have = new Set((a || []).map(x => x.t));
  return [...(b || []).map(x => ({ n: x.name, k: 'Country', c: x.id, u: `#/country/${x.id}` })), ...(a || []).map(x => ({ n: x.n, c: x.t, k: x.t, u: `#/company/${encodeURIComponent(x.t)}` })), ...(c?.items || []).map(x => ({ n: x.name, c: '', k: 'Commodity', u: `#/commodities/${encodeURIComponent(x.name)}` })), ...(d || []).filter(x => !have.has(x[0]) && !have.has(x[0].replace('-', '.'))).map(x => ({ n: x[1], c: x[0], k: x[0], u: `#/company/${encodeURIComponent(x[0])}`, low: 1 }))];
})();
const q = $('#q'), hits = $('#hits');
q.addEventListener('focus', loadIndex);
q.addEventListener('input', async () => {
  const s = q.value.trim().toLowerCase(); if (!s) { hits.hidden = true; return; }
  const I = await loadIndex(); if (q.value.trim().toLowerCase() !== s) return;
  const score = x => { const n = x.n.toLowerCase(), c = x.c.toLowerCase(); return (c === s ? 0 : n === s ? 0 : n.startsWith(s) ? 1 : c.startsWith(s) ? 2 : n.includes(' ' + s) ? 3 : n.includes(s) && s.length > 2 ? 4 : 99) + (x.low ? .5 : 0); };
  const r = I.map(x => [score(x), x]).filter(x => x[0] < 99).sort((a, b) => a[0] - b[0]).slice(0, 12); sel = 0;
  hits.innerHTML = r.length ? r.map(([, x], i) => `<a href="${x.u}" class="${i ? '' : 'on'}"><span>${esc(x.n)}</span><small>${esc(x.k)}</small></a>`).join('') : '<p>No match. Try a ticker, a full company name or a country.</p>'; hits.hidden = false;
});
q.addEventListener('keydown', e => {
  const a = [...hits.querySelectorAll('a')];
  if (e.key === 'Enter' && a[sel] && !hits.hidden) { location.hash = a[sel].getAttribute('href'); done(); }
  else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + a.length) % (a.length || 1); a.forEach((x, i) => x.classList.toggle('on', i === sel)); a[sel]?.scrollIntoView({ block: 'nearest' }); }
  else if (e.key === 'Escape') done();
});
const done = () => { hits.hidden = true; q.value = ''; q.blur(); };
hits.addEventListener('click', e => { if (e.target.closest('a')) done(); });
document.addEventListener('pointerdown', e => { if (!e.target.closest('.find')) hits.hidden = true; });

// ---------- router ----------
let turn = 0;
const PAGES = { '': [pMarkets, 'markets', 'Markets'], commodities: [pCommodities, 'markets', 'Commodities'], companies: [pCompanies, 'companies', 'Companies'], company: [pCompany, 'companies', 'Company'], countries: [pCountries, 'countries', 'Countries'], country: [pCountry, 'countries', 'Country'], watchlist: [pWatch, 'watchlist', 'Watchlist'], settings: [pSettings, '', 'Settings'] };
async function route() {
  const me = ++turn, [, p = '', arg] = location.hash.split('/'), [fn, tab, title] = PAGES[p] || PAGES[''];
  let a; try { a = arg && decodeURIComponent(arg); } catch { a = arg; }
  redraw = []; document.title = `${a || title} | Market Terminal`;
  document.querySelectorAll('nav a').forEach(x => { const on = x.dataset.tab === tab; x.classList.toggle('on', on); on ? x.setAttribute('aria-current', 'page') : x.removeAttribute('aria-current'); });
  main.className = ''; main.innerHTML = '<p class="note">Loading…</p>'; scrollTo(0, 0);
  try { await fn(() => me === turn, a); } catch (e) { console.error(e); if (me === turn) main.innerHTML = `<section>${fail(e)}</section>`; }
}
addEventListener('hashchange', route); route();
