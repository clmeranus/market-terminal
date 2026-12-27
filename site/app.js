// ---------- helpers ----------
const $ = (s, r = document) => r.querySelector(s);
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
// ---------- live sources ----------
function tv(kind, cfg, h, title) { // TradingView's free embeds run in their own frame, away from this page's storage
  const c = { colorTheme: 'dark', isTransparent: false, width: '100%', height: '100%', ...cfg, utm_source: location.hostname, utm_medium: 'widget', utm_campaign: kind, 'page-uri': location.host + location.pathname }; // no prices load without page-uri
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
const why = e => ({ nokey: 'Add your free Finnhub key in <a href="#/SET">Settings</a> to see this.', badkey: 'Finnhub rejected the saved key. Check it in <a href="#/SET">Settings</a>.', busy: 'Finnhub’s per-minute limit was reached. Try again in a minute.', missing: 'This data hasn’t been collected yet. See <a href="#/SET">data status</a>.' }[e.message] || 'This source didn’t respond. Reload to try again.');
const fail = e => `<p class="note">${why(e)}</p>`;
const ago = t => { const m = Math.max(0, (Date.now() - t) / 60000); return m < 60 ? `${Math.round(m)} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : m < 43200 ? `${Math.round(m / 1440)} d ago` : fdate(new Date(t).toISOString().slice(0, 10)); };
const newsList = items => items.length ? `<ol class="news">${items.map(n => `<li><a href="${href(n.url)}" target="_blank" rel="noopener noreferrer">${esc(n.title)}</a><small>${esc(n.src)} · ${ago(n.at)}</small></li>`).join('')}</ol>` : '<p class="note">Nothing recent.</p>';
const finNews = (a, n = 12) => a.filter(x => x.headline).slice(0, n).map(n => ({ title: n.headline, url: n.url, src: n.source, at: n.datetime * 1000 }));

// ---------- panels ----------
// Each panel is its own workspace: P.q finds things inside it, P.alive() is false once it has moved on.
const sec = (title, body, sub = '', cls = '') => `<section class="${cls}"><h2>${title}</h2>${sub ? `<p class="sub">${sub}</p>` : ''}${body}</section>`;
const box = (name, body = '<p class="note">Loading…</p>') => `<div data-b="${name}">${body}</div>`;
const chips = (name, opts, on) => `<div class="chips" data-c="${name}">${opts.map(([k, l]) => `<button data-k="${esc(k)}" aria-pressed="${k === on}">${esc(l)}</button>`).join('')}</div>`;
const table = (head, rows, cls = '') => `<div class="scroll ${cls}"><table><thead><tr>${head.map(h => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
const spark = v => {
  v = v.filter(ok); if (v.length < 2) return '';
  const lo = Math.min(...v), hi = Math.max(...v), n = v.length - 1;
  return `<svg class="spark" viewBox="0 0 64 18" aria-hidden="true"><path d="${v.map((x, i) => `${i ? 'L' : 'M'}${(i * 64 / n).toFixed(1)} ${(16 - (x - lo) / (hi - lo || 1) * 14).toFixed(1)}`).join('')}"/></svg>`;
};
const link = (code, arg, text) => `<a href="#/${code}${arg === undefined ? '' : '/' + encodeURIComponent(arg)}">${esc(text)}</a>`;
const fact = (l, v, s = '') => `<div><dt>${l}</dt><dd>${v}${s ? `<small>${s}</small>` : ''}</dd></div>`;
const facts = f => `<dl class="facts">${f.join('')}</dl>`;

class Panel {
  constructor(i) {
    this.i = i; this.turn = 0; this.past = []; this.draws = new Map(); this.w = 0;
    this.el = document.createElement('article'); this.el.className = 'panel'; this.el.setAttribute('aria-label', `Panel ${i + 1}`);
    this.el.innerHTML = '<div class="ptop"><button class="back" title="Back">&lt;MENU</button><b class="psec"></b><span class="pcode"></span><span class="pname"></span><button class="exp" title="Save the tables in this panel as a CSV file">Export</button></div><div class="tabs" hidden></div><div class="pbody" tabindex="-1"></div>';
    this.body = $('.pbody', this.el);
    $('.back', this.el).onclick = () => this.back();
    $('.exp', this.el).onclick = () => this.save();
    this.el.addEventListener('pointerdown', () => activate(this), true);
    this.el.addEventListener('focusin', () => activate(this));
    this.el.addEventListener('click', e => {
      const a = e.target.closest('a[href^="#/"]'); if (!a || e.ctrlKey || e.metaKey) return;
      e.preventDefault(); this.go(a.getAttribute('href'));
    });
    new ResizeObserver(() => { const w = this.body.clientWidth; if (Math.abs(w - this.w) > 2) { this.w = w; this.draws.forEach(f => f()); } }).observe(this.body);
  }
  q(s) { return $(s, this.body); }
  b(name) { return this.q(`[data-b="${name}"]`); }
  set(name, html) { const e = this.b(name); if (e) e.innerHTML = html; }
  draw(name, fn) { this.draws.set(name, fn); fn(); }
  chart(name, series, opt) { this.draw(name, () => { const e = this.b(name); if (e) chart(e, series, opt); }); }
  chips(name, fn) {
    this.q(`[data-c="${name}"]`)?.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      for (const x of b.parentNode.children) x.setAttribute('aria-pressed', x === b);
      fn(b.dataset.k);
    });
  }
  back() { const h = this.past.pop(); this.go(h || '#/MAIN', true); }
  go(hash, isBack = false) {
    if (!isBack && this.hash && this.hash !== hash) { this.past.push(this.hash); if (this.past.length > 40) this.past.shift(); }
    this.hash = hash; if (active === this) syncHash(); remember(); return this.load();
  }
  async load() {
    const me = ++this.turn, [code, arg] = parse(this.hash), f = FN[code];
    this.code = code; this.arg = arg; this.alive = () => me === this.turn; this.draws.clear();
    if (f.of === 'co') this.sec = arg;
    $('.psec', this.el).textContent = f.of === 'co' ? `${arg} US Equity` : f.of === 'ctry' ? arg : '';
    $('.pcode', this.el).textContent = code; $('.pname', this.el).textContent = f.t;
    const t = $('.tabs', this.el), rel = f.of === 'co' ? Object.keys(FN).filter(k => FN[k].of === 'co') : [];
    t.hidden = !rel.length; t.innerHTML = rel.map(k => `<a href="#/${k}/${encodeURIComponent(arg)}" ${k === code ? 'aria-current="page"' : ''}>${k}<span> ${FN[k].t}</span></a>`).join('');
    this.body.innerHTML = '<p class="note pad">Loading…</p>'; this.body.scrollTop = 0; if (single()) scrollTo(0, 0);
    if (active === this) titles();
    const alive = this.alive, P = new Proxy(this, { get: (o, k) => k === 'alive' ? alive : typeof o[k] === 'function' ? o[k].bind(o) : o[k] });
    try { await f.fn(P, arg); } catch (e) { console.error(e); if (alive()) this.body.innerHTML = `<section>${fail(e)}</section>`; }
  }
  save() {
    const cell = c => { const s = c.innerText.replace(/\s+/g, ' ').trim(); return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const out = [...this.body.querySelectorAll('table')].map(t => [...t.rows].map(r => [...r.cells].map(cell).join(',')).join('\r\n')).join('\r\n\r\n');
    if (!out) return say('This panel has no table to export.');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + out], { type: 'text/csv' }));
    a.download = `${[this.code, this.arg].filter(Boolean).join('-')}.csv`.replace(/[^\w.-]/g, '_'); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); say('Saved the tables as a CSV file.');
  }
}
// ---------- watchlist ----------
const watch = () => store.get('watch', []);
const star = id => `<button class="btn" data-star="${esc(id)}">${watch().includes(id) ? '− Watching' : '+ Watch'}</button>`;
document.addEventListener('click', e => {
  const b = e.target.closest('[data-star]'); if (!b) return;
  const id = b.dataset.star, w = watch(), had = w.includes(id);
  store.set('watch', had ? w.filter(x => x !== id) : [...w, id]);
  document.querySelectorAll('[data-star]').forEach(x => { if (x.dataset.star === id) x.textContent = had ? '+ Watch' : '− Watching'; });
  panels.forEach(p => p.code === 'W' && p.load());
});

// ---------- market functions ----------
const ETFS = {
  stocks: [['SPY', 'S&P 500'], ['QQQ', 'Nasdaq 100'], ['DIA', 'Dow 30'], ['IWM', 'US small companies'], ['EWC', 'Canada'], ['EWZ', 'Brazil'], ['EWW', 'Mexico'], ['VGK', 'Europe'], ['EWU', 'United Kingdom'], ['EWG', 'Germany'], ['EWQ', 'France'], ['EWJ', 'Japan'], ['FXI', 'China large'], ['EWH', 'Hong Kong'], ['INDA', 'India'], ['EWY', 'South Korea'], ['EWA', 'Australia'], ['EEM', 'Emerging markets']],
  sectors: [['XLK', 'Technology'], ['XLF', 'Financials'], ['XLV', 'Health care'], ['XLY', 'Consumer discretionary'], ['XLC', 'Communications'], ['XLI', 'Industrials'], ['XLP', 'Consumer staples'], ['XLE', 'Energy'], ['XLU', 'Utilities'], ['XLRE', 'Real estate'], ['XLB', 'Materials']],
  commodities: [['GLD', 'Gold'], ['SLV', 'Silver'], ['CPER', 'Copper'], ['USO', 'Oil (WTI)'], ['UNG', 'Natural gas'], ['CORN', 'Corn'], ['WEAT', 'Wheat'], ['SOYB', 'Soybeans'], ['DBA', 'Farm goods basket']],
};
async function etfs(P, name, list) {
  try {
    const q = await Promise.all(list.map(([s]) => live('quote', { symbol: s })));
    if (P.alive()) P.set(name, table(['Market', 'Fund', 'Last', 'Chg', '%Chg'], list.map(([s, n], i) => [esc(n), link('GP', s, s), fmt(q[i].c, 2), move(q[i].d, '', 2), move(q[i].dp, '%', 2)])));
  } catch (e) { if (P.alive()) P.set(name, fail(e)); }
}
const US = ['CPIAUCSL', 'CPILFESL', 'PCEPILFE', 'DFF', 'UNRATE', 'PAYEMS', 'ICSA', 'A191RL1Q225SBEA', 'RSAFS', 'INDPRO', 'HOUST', 'MORTGAGE30US', 'T10YIE', 'DTWEXBGS', 'WALCL'];
const CCY = { EUR: 'Euro', GBP: 'British pound', JPY: 'Japanese yen', CNY: 'Chinese yuan', CHF: 'Swiss franc', CAD: 'Canadian dollar', AUD: 'Australian dollar', NZD: 'New Zealand dollar', MXN: 'Mexican peso', BRL: 'Brazilian real', INR: 'Indian rupee', KRW: 'South Korean won', ZAR: 'South African rand', TRY: 'Turkish lira', SEK: 'Swedish krona', NOK: 'Norwegian krone', DKK: 'Danish krone', PLN: 'Polish zloty', CZK: 'Czech koruna', HUF: 'Hungarian forint', RON: 'Romanian leu', ILS: 'Israeli shekel', HKD: 'Hong Kong dollar', SGD: 'Singapore dollar', THB: 'Thai baht', IDR: 'Indonesian rupiah', MYR: 'Malaysian ringgit', PHP: 'Philippine peso', ISK: 'Icelandic krona', USD: 'US dollar' };
const INV = ['EUR', 'GBP', 'AUD', 'NZD'];
const term = t => t.replace(/ Mo(nth)?$/, 'M').replace(' Yr', 'Y');
const pair = c => INV.includes(c) ? `${c}USD` : `USD${c}`;
const fxNow = (d, c, i = d.dates.length - 1) => INV.includes(c) ? 1 / d.perUsd[c][i] : d.perUsd[c][i];
const fxp = v => fmt(v, v >= 1000 ? 0 : v >= 50 ? 2 : 4);
const gain = (d, c, k) => { const i = d.dates.length - 1, v = d.perUsd[c]; return (v[back(d.dates, i, k)] / v[i] - 1) * 100; }; // how much the currency rose against the dollar
const yRows = (d, terms) => { const i = d.dates.length - 1; return terms.filter(t => d.values[t]).map(t => { const v = d.values[t], b = k => (v[i] - v[back(d.dates, i, k)]) * 100; return [term(t), pct(v[i], 2), move(b(1), ' bp', 0), move(b(7), ' bp', 0), move(b(365), ' bp', 0), spark(v.slice(-60))]; }); };
const yHead = ['Maturity', 'Yield', '1D', '1W', '1Y', '3M trend'];
const unit = s => v => s.unit.startsWith('%') ? pct(v, 2) : s.unit === 'k change' ? fmt(v, 0) + 'K' : s.unit.startsWith('$') ? '$' + fmt(v, 2) : fmt(v);
const monthly = s => s.d.slice(-6).every(d => d.endsWith('-01'));
const stamp = (s, i = s.d.length - 1) => fdate(monthly(s) ? s.d[i].slice(0, 7) : s.d[i]);
const RATES = { SOFR: 'Secured overnight', EFFR: 'Fed funds, effective', OBFR: 'Overnight bank funding', BGCR: 'Broad collateral', TGCR: 'Tri-party collateral' };
const NYFED = names => `<p class="src">The ${names} data is subject to the Terms of Use posted at newyorkfed.org. The New York Fed is not responsible for publication of the ${names} data by this page, does not sanction or endorse any particular republication, and has no liability for your use. SOFR and BGCR are calculated using data licensed to the New York Fed by DTCC Solutions LLC.</p>`;
const official = (n, k) => newsList(n.slice(0, k).map(a => ({ ...a, at: Date.parse(a.at) })));

async function fMain(P) {
  const [y, x, f, n, m, a] = (await Promise.allSettled(['yields', 'fx', 'fred', 'news', 'money', 'auctions'].map(data))).map(r => r.value); if (!P.alive()) return;
  const F = f || {}, h = [];
  if (y) h.push(sec(`US Treasuries ${link('GC', undefined, 'GC')}`, table(yHead, yRows(y, ['3 Mo', '2 Yr', '5 Yr', '10 Yr', '30 Yr'])), `2s10s ${fmt((y.values['10 Yr'].at(-1) - y.values['2 Yr'].at(-1)) * 100, 0)} bp, ${fdate(y.dates.at(-1))}`));
  if (x) h.push(sec(`Currencies ${link('WCRS', undefined, 'WCRS')}`, table(['Pair', 'Rate', '1W', '1Y', '3M trend'], ['EUR', 'JPY', 'GBP', 'CNY', 'CHF', 'CAD', 'AUD', 'MXN'].map(c => [pair(c), fxp(fxNow(x, c)), move(gain(x, c, 7)), move(gain(x, c, 365)), spark(x.perUsd[c].slice(-60).map(v => INV.includes(c) ? 1 / v : v))])), `ECB, ${fdate(x.dates.at(-1))}. ▲ gained on the dollar`));
  const en = Object.entries(F).filter(([, s]) => s.group === 'commodity');
  if (en.length) h.push(sec(`Energy ${link('GLCO', undefined, 'GLCO')}`, table(['Spot', 'Price', '1W', '1Y', '3M trend'], en.map(([, s]) => { const i = s.v.length - 1, c = k => (s.v[i] / s.v[back(s.d, i, k)] - 1) * 100; return [esc(s.name), '$' + fmt(s.v[i], 2), move(c(7)), move(c(365)), spark(s.v.slice(-60))]; })), `EIA via FRED, ${fdate(en[0][1].d.at(-1))}`));
  h.push(sec(`World equities ${link('WEI', undefined, 'WEI')}`, box('eq'), 'Funds that track each market'));
  if (f) h.push(sec(`US economy ${link('ECST', undefined, 'ECST')}`, econTable(F, US.slice(0, 9))));
  if (m) h.push(sec(`Money markets ${link('BTMM', undefined, 'BTMM')}`, table(['Rate', 'Last', '1D', '1M'], Object.keys(RATES).filter(k => m.rates[k]).map(k => { const r = m.rates[k], i = r.v.length - 1; return [k, pct(r.v[i], 2), move((r.v[i] - r.v[i - 1]) * 100, ' bp', 0), move((r.v[i] - r.v[back(r.d, i, 30)]) * 100, ' bp', 0)]; })) + NYFED('SOFR, EFFR, OBFR, BGCR and TGCR'), `New York Fed, ${fdate(m.rates.SOFR.d.at(-1))}`));
  if (a) h.push(sec(`Next Treasury auctions ${link('AUCT', undefined, 'AUCT')}`, a.upcoming.length ? table(['Date', 'Security', 'Size'], a.upcoming.slice(0, 6).map(r => [fdate(r.date), `${esc(r.term)} ${esc(r.type)}`, short(r.size, '$')])) : '<p class="note">None announced.</p>'));
  if (n) h.push(sec(`Official news ${link('TOP', undefined, 'TOP')}`, official(n, 7)));
  P.body.innerHTML = `<div class="cols">${h.join('')}</div>`;
  etfs(P, 'eq', ETFS.stocks.slice(0, 4).concat([['VGK', 'Europe'], ['EWJ', 'Japan'], ['FXI', 'China large'], ['EEM', 'Emerging markets']]));
}
async function fWei(P) {
  P.body.innerHTML = `<div class="cols">${sec('World equities', box('eq'), 'US-listed funds that track each market, in dollars')}${sec('US sectors', box('sc'), 'S&P 500 sector funds')}</div>${sec('S&P 500 map', tv('stock-heatmap', { dataSource: 'SPX500', grouping: 'sector', blockSize: 'market_cap_basic', blockColor: 'change', hasTopBar: false, isZoomEnabled: true, hasSymbolTooltip: true }, 420, 'S&P 500 heat map'), 'Size is market value, color is today’s move. From TradingView')}`;
  etfs(P, 'eq', ETFS.stocks); etfs(P, 'sc', ETFS.sectors);
}
async function fGc(P) {
  const d = await data('yields'); if (!P.alive()) return;
  const i = d.dates.length - 1, S = [['Latest', i, 'var(--s1)'], ['1 month ago', back(d.dates, i, 30), 'var(--s2)'], ['1 year ago', back(d.dates, i, 365), 'var(--mute)']].map(([name, k, color]) => ({ name, color, x: d.terms, v: d.terms.map(t => d.values[t][k]) }));
  P.body.innerHTML = `${sec('US Treasury yield curve', legend(S) + box('cv', ''), fdate(d.dates[i]))}<div class="cols">${sec('Yields', table(yHead, yRows(d, d.terms)) + '<p class="src">US Treasury. 1 bp is 0.01 percentage points.</p>')}${sec('History', chips('t', [['s', '10Y minus 2Y'], ...['3 Mo', '2 Yr', '10 Yr', '30 Yr'].map(t => [t, term(t)])], 's') + box('hs', ''))}</div>`;
  P.chart('cv', S, { f: v => v.toFixed(2) + '%', xf: term, h: 240, label: 'US Treasury yield curve now, a month ago and a year ago' });
  const go = k => P.chart('hs', [{ name: k, color: 'var(--s1)', x: d.dates, v: k === 's' ? d.dates.map((_, j) => ok(d.values['10 Yr'][j]) && ok(d.values['2 Yr'][j]) ? (d.values['10 Yr'][j] - d.values['2 Yr'][j]) * 100 : null) : d.values[k] }], { f: v => k === 's' ? fmt(v, 0) + ' bp' : pct(v, 2), xf: (t, ax) => fdate(ax ? t.slice(0, 7) : t), label: 'Yield history' });
  P.chips('t', go); go('s');
}
async function fWb(P) {
  const [f, y] = await Promise.all([data('fred'), data('yields').catch(() => null)]); if (!P.alive()) return;
  const us = {}; if (y) y.dates.forEach((d, i) => { const v = y.values['10 Yr'][i]; if (ok(v)) (us[d.slice(0, 7)] ??= []).push(v); });
  const L = Object.entries(f).filter(([, s]) => s.group === 'bond').sort((a, b) => b[1].v.at(-1) - a[1].v.at(-1));
  P.body.innerHTML = sec('10-year government bonds', table(['Country', 'Yield', 'Month', '1M', '1Y', 'vs US', '5Y trend'], L.map(([, s]) => { const i = s.v.length - 1, u = us[s.d[i].slice(0, 7)], b = k => (s.v[i] - s.v[back(s.d, i, k)]) * 100; return [esc(s.name), pct(s.v[i], 2), fdate(s.d[i].slice(0, 7)), move(b(28), ' bp', 0), move(b(365), ' bp', 0), u ? move((s.v[i] - u.reduce((p, q) => p + q) / u.length) * 100, ' bp', 0) : 'n/a', spark(s.v.slice(-60))]; })) + '<p class="src">OECD monthly averages, via FRED. “vs US” compares with the US 10-year average for the same month.</p>');
}
async function fBtmm(P) {
  const [m, y] = await Promise.all([data('money'), data('yields').catch(() => null)]); if (!P.alive()) return;
  const R = m.rates, D = m.debt, i = D.d.length - 1;
  P.body.innerHTML = `${sec('Overnight rates', `<p class="big">${pct(R.target[0], 2)} – ${pct(R.target[1], 2)}</p><p class="sub">Federal Reserve target range</p>` + table(['Rate', 'Last', '1D', 'Low–high', 'Volume', 'Date'], Object.entries(RATES).filter(([k]) => R[k]).map(([k, n]) => { const r = R[k], j = r.v.length - 1; return [`${k}<small>${n}</small>`, pct(r.v[j], 2), move((r.v[j] - r.v[j - 1]) * 100, ' bp', 0), `${fmt(r.p1, 2)}–${fmt(r.p99, 2)}`, `$${fmt(r.vol)}B`, fdate(r.d[j])]; })) + '<p class="src">Low–high is the 1st to 99th percentile of that day’s trades.</p>')}
  ${sec('SOFR and fed funds, past year', legend([{ name: 'SOFR', color: 'var(--s1)' }, { name: 'EFFR', color: 'var(--s2)' }]) + box('rt', '') + NYFED('SOFR, EFFR, OBFR, BGCR and TGCR'))}
  <div class="cols">${y ? sec('Treasury bills', table(yHead, yRows(y, y.terms.filter(t => /Mo|1 Yr/.test(t))))) : ''}
  ${sec('Federal debt', `<p class="big">${short(D.v[i], '$')}</p><p class="sub">${fdate(D.d[i])}. ${short(D.public, '$')} held by the public</p>${table(['Change', ''], [['1 month', 30], ['1 year', 365]].map(([l, k]) => [l, short(D.v[i] - D.v[back(D.d, i, k)], '$')]))}<div data-b="dt"></div><p class="src">US Treasury, Fiscal Data.</p>`)}</div>`;
  const at = new Map(R.EFFR.d.map((d, j) => [d, R.EFFR.v[j]]));
  P.chart('rt', [{ name: 'SOFR', color: 'var(--s1)', x: R.SOFR.d, v: R.SOFR.v }, { name: 'EFFR', color: 'var(--s2)', x: R.SOFR.d, v: R.SOFR.d.map(d => at.get(d)) }], { f: v => pct(v, 2), xf: (t, ax) => fdate(ax ? t.slice(0, 7) : t), h: 190, label: 'SOFR and effective fed funds rate' });
  P.chart('dt', [{ name: 'Debt', color: 'var(--s1)', x: D.d, v: D.v }], { f: v => short(v, '$'), xf: (t, ax) => fdate(ax ? t.slice(0, 7) : t), h: 170, label: 'Total federal debt' });
}
async function fAuct(P) {
  const a = await data('auctions'); if (!P.alive()) return;
  const nm = r => `${esc(r.term)} ${esc(r.type)}${r.reopen ? '<small>Reopening</small>' : ''}`;
  P.body.innerHTML = sec('Upcoming auctions', a.upcoming.length ? table(['Auction', 'Security', 'Size', 'Settles', 'Matures'], a.upcoming.map(r => [fdate(r.date), nm(r), short(r.size, '$'), fdate(r.issue), fdate(r.matures)])) : '<p class="note">None announced.</p>')
    + sec('Results, past 60 days', table(['Auction', 'Security', 'Size', 'High', 'Bid/cover', 'Indirect'], a.results.map(r => [fdate(r.date), nm(r), short(r.size, '$'), ok(r.high) ? `${pct(r.high, 3)}${r.what === 'yield' ? '' : `<small>${r.what === 'rate' ? 'discount rate' : 'spread'}</small>`}` : 'n/a', fmt(r.cover, 2), pct(r.indirect)])) + '<p class="src">TreasuryDirect. Indirect is the share of the offering won by indirect bidders, a group that includes foreign central banks.</p>');
}
const econTable = (F, keys) => table(['Series', 'Latest', 'Prior', 'Period', 'Trend'], keys.filter(k => F[k]).map(k => { const s = F[k], f = unit(s); return [link('ECST', k, s.name), f(s.v.at(-1)), f(s.v.at(-2)), stamp(s), spark(s.v.slice(-24))]; }));
async function fEcst(P, k) {
  const F = await data('fred'); if (!P.alive()) return;
  if (!F[k] || F[k].group !== 'us') k = 'CPIAUCSL';
  const s = F[k], f = unit(s), mon = monthly(s);
  P.body.innerHTML = `${sec(esc(s.name), `<p class="big">${f(s.v.at(-1))}</p><p class="sub">${stamp(s)}</p>${chips('y', [['1', '1Y'], ['5', '5Y'], ['11', '10Y']], '5')}${box('ch', '')}`)}${sec('All series', econTable(F, US) + '<p class="src">FRED, from the BLS, BEA, Census Bureau and Federal Reserve. Mortgage rates from Freddie Mac.</p>')}`;
  const go = y => { const c = back(s.d, s.d.length - 1, 365 * y); P.chart('ch', [{ name: s.name, color: 'var(--s1)', x: s.d.slice(c), v: s.v.slice(c) }], { f, xf: (d, ax) => ax || mon ? fdate(d.slice(0, 7)) : fdate(d), label: s.name }); };
  P.chips('y', go); go(5);
}
async function fEco(P) { P.body.innerHTML = sec('Economic calendar', tv('events', { importanceFilter: '0,1', countryFilter: 'us,eu,gb,jp,cn,de,ca' }, 620, 'Economic calendar'), 'Upcoming releases, from TradingView. F is the forecast, P the previous figure'); }
async function fWcrs(P) {
  const d = await data('fx'); if (!P.alive()) return;
  const all = Object.keys(d.perUsd).filter(c => ok(d.perUsd[c].at(-1))), opts = s => ['USD', ...all].sort().map(c => `<option value="${c}" ${c === s ? 'selected' : ''}>${c} ${esc(CCY[c] || '')}</option>`).join('');
  P.body.innerHTML = `${sec('Currency ranker', chips('p', [['1', '1D'], ['7', '1W'], ['30', '1M'], ['365', '1Y']], '30') + box('rk', ''), `Gain or loss against the US dollar to ${fdate(d.dates.at(-1))}`)}
  ${sec('Converter', `<div class="conv"><input class="f" data-b="am" type="number" inputmode="decimal" value="100" aria-label="Amount"><select data-b="fr" aria-label="From">${opts('USD')}</select><select data-b="to" aria-label="To">${opts('EUR')}</select></div><p class="big" data-b="cvo"></p>`)}
  ${sec('Rate history', chips('c', all.map(c => [c, pair(c)]), 'EUR') + box('hs', '') + `<p class="src">European Central Bank reference rates.</p>`)}`;
  const rk = k => { const r = all.map(c => [c, gain(d, c, +k)]).filter(r => ok(r[1])).sort((a, b) => b[1] - a[1]), mx = Math.max(...r.map(x => Math.abs(x[1])), .01); P.set('rk', table(['', 'Pair', 'Rate', 'Gain', ''], r.map(([c, g]) => [esc(CCY[c] || c), pair(c), fxp(fxNow(d, c)), move(g, '%', 2), `<span class="bar"><i class="${g < 0 ? 'neg' : ''}" style="width:${(Math.abs(g) / mx * 50).toFixed(1)}%"></i></span>`]))); };
  P.chips('p', rk); rk(30);
  const per = c => c === 'USD' ? 1 : d.perUsd[c].at(-1), cv = () => { const a = parseFloat(P.b('am').value), v = a / per(P.b('fr').value) * per(P.b('to').value); P.b('cvo').textContent = ok(v) ? `${fmt(v, 2)} ${P.b('to').value}` : ''; };
  ['am', 'fr', 'to'].forEach(n => P.b(n).addEventListener('input', cv)); cv();
  const hs = c => P.chart('hs', [{ name: pair(c), color: 'var(--s1)', x: d.dates, v: d.perUsd[c].map(v => ok(v) ? INV.includes(c) ? 1 / v : v : null) }], { f: fxp, xf: (t, ax) => fdate(ax ? t.slice(0, 7) : t), label: `${pair(c)} over 10 years` });
  P.chips('c', hs); hs('EUR');
}
async function fFxc(P) {
  const d = await data('fx'); if (!P.alive()) return;
  const C = ['USD', 'EUR', 'JPY', 'GBP', 'CHF', 'CAD', 'AUD', 'NZD', 'CNY', 'SEK', 'NOK', 'MXN'], per = c => c === 'USD' ? 1 : d.perUsd[c].at(-1);
  P.body.innerHTML = sec('Cross rates', table(['1 unit buys', ...C], C.map(a => [`<b>${a}</b><small>${CCY[a]}</small>`, ...C.map(b => a === b ? '<span class="sub">–</span>' : fxp(per(b) / per(a)))]), 'fin') + `<p class="src">European Central Bank reference rates, ${fdate(d.dates.at(-1))}. Read across: one unit of the row currency in each column’s currency.</p>`);
}

// ---------- commodities and futures ----------
const LIVE = [['OANDA:XAUUSD', 'Gold'], ['OANDA:XAGUSD', 'Silver'], ['OANDA:XCUUSD', 'Copper'], ['OANDA:WTICOUSD', 'WTI oil'], ['OANDA:BCOUSD', 'Brent oil'], ['OANDA:NATGASUSD', 'Natural gas'], ['OANDA:CORNUSD', 'Corn'], ['OANDA:WHEATUSD', 'Wheat'], ['OANDA:SOYBNUSD', 'Soybeans'], ['OANDA:SUGARUSD', 'Sugar'], ['OANDA:XPTUSD', 'Platinum'], ['OANDA:XPDUSD', 'Palladium']];
const GROUPS = [['Energy', /crude|coal|gas/i], ['Metals', /alum|iron|copper|lead|^tin|nickel|zinc|gold|platinum|silver/i], ['Materials', /cotton|rubber|logs|sawn|plywood|tobacco/i], ['Fertilizers', /phosph|dap|tsp|urea|potas/i], ['Food', /./]];
const unitName = u => u.replace('mmbtu', 'million BTU').replace('/mt', '/tonne').replace('/bbl', '/barrel').replace('/dmtu', '/dry tonne unit').replace('troy oz', 'troy ounce');
async function fGlco(P, pick) {
  const [cr, fr] = await Promise.allSettled([data('commodities'), data('fred')]); if (!P.alive()) return;
  const c = cr.value, f = fr.value, e = f ? Object.entries(f).filter(([, s]) => s.group === 'commodity') : [];
  const monthlyHtml = c ? sec('Monthly prices since 2000', chips('gr', GROUPS.map(([g]) => [g, g]), 'Energy') + box('one', '') + box('tb', ''), `World Bank averages to ${fdate(c.dates.at(-1))}. Tap a name to chart it`) : sec('Monthly prices', fail(cr.reason));
  const liveHtml = sec('Live contracts', chips('lv', LIVE, 'OANDA:XAUUSD') + box('lvb', ''), 'From TradingView. They track the main futures closely but aren’t exchange prices');
  P.body.innerHTML = `${pick ? monthlyHtml : liveHtml}<div class="cols">${e.length ? sec('Daily energy prices', chips('en', e.map(([k, s]) => [k, s.name]), 'DCOILWTICO') + '<p class="big" data-b="enp"></p>' + box('enb', '') + '<p class="src">US Energy Information Administration, via FRED. Runs a few days behind.</p>') : ''}${sec('Funds that track commodities', box('cm'))}</div>${pick ? liveHtml : monthlyHtml}`;
  const lv = s => P.set('lvb', priceChart(s, LIVE.find(l => l[0] === s)[1])); P.chips('lv', lv); lv(LIVE[0][0]);
  etfs(P, 'cm', ETFS.commodities);
  if (e.length) { const go = k => { const s = f[k], j = back(s.d, s.d.length - 1, 365 * 3); P.set('enp', `$${fmt(s.v.at(-1), 2)} <small class="sub">per ${esc(s.unit.slice(2))}, ${stamp(s)}</small>`); P.chart('enb', [{ name: s.name, color: 'var(--s1)', x: s.d.slice(j), v: s.v.slice(j) }], { f: unit(s), xf: (t, ax) => fdate(ax ? t.slice(0, 7) : t), h: 190, label: s.name }); }; P.chips('en', go); go('DCOILWTICO'); }
  if (!c) return;
  const { dates, items } = c, grp = it => GROUPS.find(([, r]) => r.test(it.name))[0];
  const one = nm => {
    const it = items.find(i => i.name === nm), i = lastOf(it.v), s = i < 0 ? 0 : Math.max(0, i - 120);
    P.set('one', `<h3>${esc(it.name)}</h3><p class="sub">${esc(unitName(it.unit))}, last 10 years</p><div data-b="onec"></div>`);
    P.chart('onec', [{ name: it.name, color: 'var(--s1)', x: dates.slice(s, i + 1), v: it.v.slice(s, i + 1) }], { f: v => fmt(v), label: `${it.name} monthly price` });
  };
  const list = (g, first) => {
    const L = items.filter(i => grp(i) === g);
    P.set('tb', table(['', 'Price', '1M', '1Y', '5Y trend'], L.map(it => { const i = lastOf(it.v), p = k => i - k >= 0 && ok(it.v[i - k]) ? (it.v[i] / it.v[i - k] - 1) * 100 : NaN; return [`<button class="lk" data-one="${esc(it.name)}">${esc(it.name)}</button><small>${esc(unitName(it.unit))}${i < dates.length - 1 ? ', ' + fdate(dates[i]) : ''}</small>`, fmt(it.v[i]), move(p(1)), move(p(12)), spark(it.v.slice(Math.max(0, i - 60), i + 1))]; })));
    one(first || L[0].name);
  };
  P.chips('gr', g => list(g));
  P.b('tb').addEventListener('click', ev => { const a = ev.target.closest('[data-one]'); if (a) { one(a.dataset.one); P.b('one').scrollIntoView({ block: 'center' }); } });
  const hit = pick && items.find(i => i.name === pick), g = hit ? grp(hit) : 'Energy';
  P.q('[data-c="gr"]').querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', b.dataset.k === g)); list(g, hit && pick);
}
async function fCot(P) {
  const L = await data('cot'); if (!P.alive()) return;
  const G = [...new Set(L.map(x => x.group))];
  P.body.innerHTML = sec('Speculative futures positions', box('hd', '') + box('ch', '') + G.map(g => `<h3 class="gh">${esc(g)}</h3>` + table(['Market', 'Net', '1W chg', '% of OI', '3Y rank', 'Trend'], L.filter(x => x.group === g).map(x => { const v = x.net, n = v.at(-1), r = v.filter(y => y < n).length / Math.max(1, v.length - 1) * 100; return [`<button class="lk" data-one="${esc(x.name)}">${esc(x.name)}</button>`, `<span class="${n >= 0 ? 'up' : 'down'}">${short(n)}</span>`, short(n - v.at(-2)), pct(n / x.oi * 100), `<span class="${r >= 90 || r <= 10 ? 'hot' : ''}">${fmt(r, 0)}</span>`, spark(v.slice(-52))]; }))).join('') + `<p class="src">CFTC Commitments of Traders, positions on ${fdate(L[0].d.at(-1))}. Net is long minus short contracts held by large speculators. 3Y rank runs from 0, the most bearish week in three years, to 100, the most bullish.</p>`);
  const one = nm => { const x = L.find(i => i.name === nm); P.set('hd', `<h3>${esc(nm)}</h3><p class="sub">${short(x.long)} long, ${short(x.short)} short, open interest ${short(x.oi)}</p>`); P.chart('ch', [{ name: nm, color: 'var(--s1)', x: x.d, v: x.net }], { f: v => short(v), xf: (t, ax) => fdate(ax ? t.slice(0, 7) : t), h: 190, label: `${nm} net speculative position` }); };
  P.q('section').addEventListener('click', e => { const a = e.target.closest('[data-one]'); if (a) { one(a.dataset.one); P.b('hd').scrollIntoView({ block: 'center' }); } }); one('S&P 500 E-mini');
}

// ---------- news ----------
async function fTop(P) {
  P.body.innerHTML = sec('News', chips('s', [['m', 'Markets'], ['o', 'Official'], ['w', 'World economy']], 'm') + box('ls'));
  let on = 'm';
  const go = async k => {
    on = k; P.set('ls', '<p class="note">Loading…</p>'); let h;
    try {
      if (k === 'm') h = newsList(finNews(await live('news', { category: 'general' }, 300), 40));
      else if (k === 'o') h = official(await data('news'), 60);
      else {
        const r = (await Promise.all(['USA', 'CHN', 'DEU', 'JPN', 'IND', 'GBR', 'FRA', 'BRA', 'CAN', 'KOR'].map(c => data(`news/${c}`).catch(() => null)))).filter(Boolean), seen = new Set();
        if (!r.length) throw Error('missing');
        h = newsList(r.flatMap(c => c.items.slice(0, 6).map(x => ({ ...x, src: `${c.name.toUpperCase()}  ${x.src}`, at: Date.parse(x.at) }))).filter(x => !seen.has(x.url) && seen.add(x.url)).sort((a, b) => b.at - a.at).slice(0, 40)) + '<p class="src">Ten large economies, found by <a href="https://www.gdeltproject.org/" target="_blank" rel="noopener noreferrer">GDELT</a>. Matched automatically, so some may be off topic.</p>';
      }
    } catch (e) { h = fail(e); }
    if (P.alive() && on === k) P.set('ls', h);
  };
  P.chips('s', go); go(key() ? 'm' : 'o');
  if (!key()) P.q('[data-c="s"]').querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', b.dataset.k === 'o'));
}
// ---------- companies ----------
async function fEqs(P) {
  const L = await data('companies'); if (!P.alive()) return;
  const secs = [...new Set(L.map(c => c.s))].sort(), num = (n, l) => `<label>${l}<input class="f" type="number" inputmode="decimal" data-b="${n}" placeholder="Any"></label>`;
  P.body.innerHTML = sec('Equity screener', `<div class="filters"><label>Sector<select data-b="sct"><option value="">All sectors</option>${secs.map(s => `<option>${esc(s)}</option>`).join('')}</select></label>${num('rv', 'Min. revenue, $B')}${num('gr', 'Min. growth, %')}${num('mg', 'Min. net margin, %')}</div>${chips('k', [['rev', 'Revenue'], ['ni', 'Profit'], ['g', 'Growth'], ['nm', 'Margin']], 'rev')}<p class="sub" data-b="ct"></p>${box('cl', '')}`, 'Last 12 months, from SEC filings');
  let k = 'rev', n = 50;
  const go = () => {
    const min = b => { const v = parseFloat(P.b(b).value); return ok(v) ? v : null; }, s = P.b('sct').value, rv = min('rv'), gr = min('gr'), mg = min('mg');
    const r = L.filter(c => (!s || c.s === s) && (rv === null || c.rev >= rv * 1e9) && (gr === null || (ok(c.g) && c.g >= gr)) && (mg === null || (ok(c.nm) && c.nm >= mg))).sort((a, b) => (b[k] ?? -1e18) - (a[k] ?? -1e18));
    P.b('ct').textContent = `${r.length} of ${L.length} companies`;
    P.set('cl', table(['Ticker', 'Name', 'Revenue', 'Profit', 'Growth', 'Margin'], r.slice(0, n).map(c => [link('DES', c.t, c.t), `${esc(c.n)}<small>${esc(c.i)}</small>`, short(c.rev, '$'), short(c.ni, '$'), move(c.g), pct(c.nm)])) + (r.length > n ? `<div class="wrap"><button class="btn" data-b="more">Show ${Math.min(100, r.length - n)} more</button></div>` : '') + '<p class="src">Growth compares the last two full fiscal years. Margins for banks, insurers and property trusts aren’t comparable with other sectors.</p>');
    P.b('more')?.addEventListener('click', () => { n += 100; go(); });
  };
  ['sct', 'rv', 'gr', 'mg'].forEach(b => P.b(b).addEventListener('input', () => { n = 50; go(); })); P.chips('k', x => { k = x; n = 50; go(); }); go();
}
const tvSym = (t, ex) => `${/nasdaq/i.test(ex || '') ? 'NASDAQ' : /cboe|bats/i.test(ex || '') ? 'CBOE' : /nyse/i.test(ex || '') ? 'NYSE' : ''}:${t}`.replace(/^:/, '');
// a stored company, or just its name when its financials aren't kept here
async function company(t) {
  try { return await data(`company/${encodeURIComponent(t)}`); } catch (e) { if (e.message !== 'missing') throw e; }
  const [all, pre] = await Promise.all([data('tickers').catch(() => []), data('companies').catch(() => [])]), sp = pre.find(x => x.t === t), hit = all.find(a => a[0] === t);
  return { none: true, t, name: hit?.[1] || sp?.n || t, cik: hit?.[2], industry: sp?.i, sp: !!sp };
}
const coHead = (c, t, extra = '') => `<section><div class="row"><div><h1>${esc(c.name)}</h1><p class="sub">${esc([c.industry || c.sector, c.city && `${c.city} ${c.state}`, c.exchange].filter(Boolean).join(', '))}</p></div>${star(t)}</div>${box('q', '')}${box('hc', '')}${extra}</section>`;
const noFin = c => `<section><p class="note">${c.sp ? 'Financials from SEC filings haven’t loaded yet.' : 'This company is outside the preloaded list, so its financials aren’t stored here. To add it, put the ticker in config/extra-tickers.txt in the GitHub repository.'}</p>${c.cik ? `<div class="wrap"><a class="btn" target="_blank" rel="noopener noreferrer" href="https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${+c.cik}">SEC filings</a></div>` : ''}</section>`;
async function quote(P, t) {
  health(P, t);
  try {
    const q = await live('quote', { symbol: t }); if (!q.c) return null;
    if (P.alive()) P.set('q', `<p class="big">${fmt(q.c, 2)} <span class="chg">${move(q.d, '', 2)} ${move(q.dp, '%', 2)}</span></p><p class="ohlc"><span>O <b>${fmt(q.o, 2)}</b></span><span>H <b>${fmt(q.h, 2)}</b></span><span>L <b>${fmt(q.l, 2)}</b></span><span>Prev <b>${fmt(q.pc, 2)}</b></span><span>${ago(q.t * 1000)}</span></p>`);
    return q;
  } catch (e) { if (P.alive() && e.message !== 'nokey') P.set('q', fail(e)); else if (P.alive()) P.set('q', `<p class="note">${why(e)}</p>`); return null; }
}
const FIN = c => { const T = c.ttm, val = k => T[k]?.[1] ?? null; return { T, val, R: val('rev'), B: c.balance || {}, fcf: val('ocf') !== null && val('capex') !== null ? val('ocf') - val('capex') : null }; };
async function fDes(P, t) {
  const c = await company(t); if (!P.alive()) return;
  if (c.none) { P.body.innerHTML = coHead(c, t) + noFin(c) + sec('Price', priceChart(t, c.name)); quote(P, t); return; }
  const { T, val, R, B, fcf } = FIN(c), roe = val('ni') !== null && B.equity > 0 ? val('ni') / B.equity * 100 : NaN, asOf = (T.rev || T.ni || [])[0], old = asOf && Date.now() - Date.parse(asOf) > 200 * 864e5;
  P.body.innerHTML = `${coHead(c, t)}<div class="cols">${sec('Snapshot', facts([fact('Revenue', short(R, '$')), fact('Net income', short(val('ni'), '$')), fact('Net margin', R > 0 && ok(val('ni')) && T.rev[0] === T.ni[0] ? pct(val('ni') / R * 100) : 'n/a'), fact('Free cash flow', short(fcf, '$')), fact('Return on equity', pct(roe)), fact('Long-term debt', short(B.debt, '$')), fact('Cash', short(B.cash, '$')), fact('Diluted shares', short(c.shares))]) + `<p class="src">12 months to ${asOf ? fdate(asOf) : 'n/a'}. Balance sheet at ${B.end ? fdate(B.end) : 'n/a'}. SEC filings.</p>${old ? '<p class="note bad">The SEC’s data feed has nothing newer for this company yet. Open its latest report under CF for current figures.</p>' : ''}`)}${sec('Valuation', box('vl'))}</div>${sec('Price', priceChart(tvSym(t, c.exchange), c.name))}`;
  const q = await quote(P, t); if (!P.alive()) return;
  try {
    const m = (await live('stock/metric', { symbol: t, metric: 'all' }, 3600)).metric || {}, cap = m.marketCapitalization * 1e6; if (!P.alive()) return;
    P.set('vl', facts([fact('Market value', short(cap, '$')), fact('Price to earnings', val('eps') > 0 && q ? fmt(q.c / val('eps'), 1) : 'n/a', val('eps') <= 0 && val('eps') !== null ? 'Loss-making' : ''), fact('Price to sales', cap && R ? fmt(cap / R, 1) : 'n/a'), fact('Price to book', cap && B.equity > 0 ? fmt(cap / B.equity, 1) : 'n/a'), fact('Free cash flow yield', cap && ok(fcf) ? pct(fcf / cap * 100) : 'n/a'), fact('Dividend yield', ok(m.currentDividendYieldTTM) ? pct(m.currentDividendYieldTTM, 2) : 'n/a'), fact('52-week range', ok(m['52WeekLow']) ? `${fmt(m['52WeekLow'], 0)} – ${fmt(m['52WeekHigh'], 0)}` : 'n/a'), fact('Beta', fmt(m.beta, 2))]) + '<p class="src">Prices from Finnhub, financials from SEC filings.</p>');
  } catch (e) { if (P.alive()) P.set('vl', fail(e)); }
}
async function fGp(P, t) {
  const c = await company(t); if (!P.alive()) return;
  P.body.innerHTML = coHead(c, t) + sec('Price chart', tv('advanced-chart', { symbol: tvSym(t, c.exchange), interval: 'D', range: '12M', timezone: 'America/New_York', theme: 'dark', style: '1', allow_symbol_change: false, hide_side_toolbar: true, calendar: false, support_host: 'https://www.tradingview.com' }, 520, `${c.name} price chart`), 'From TradingView. Change the interval or add studies in the chart');
  quote(P, t);
}
async function fFa(P, t) {
  const c = await company(t); if (!P.alive()) return;
  if (c.none) { P.body.innerHTML = coHead(c, t) + noFin(c); quote(P, t); return; }
  const Y = c.years, rev = [...Y].reverse(), has = L => L.filter(([k]) => Y.some(y => ok(y[k])));
  const metrics = has([['rev', 'Revenue'], ['ni', 'Net income'], ['fcf', 'Free cash flow'], ['op', 'Operating income'], ['eps', 'Earnings per share'], ['dps', 'Dividends per share'], ['debt', 'Long-term debt']]);
  const ST = { 'Income statement': [['rev', 'Revenue'], ['gp', 'Gross profit'], ['op', 'Operating income'], ['ni', 'Net income'], ['eps', 'Earnings per share'], ['dps', 'Dividends per share']], 'Balance sheet': [['assets', 'Total assets'], ['liab', 'Total liabilities'], ['equity', 'Shareholders’ equity'], ['cash', 'Cash'], ['debt', 'Long-term debt']], 'Cash flow': [['ocf', 'Operating cash flow'], ['capex', 'Capital spending'], ['fcf', 'Free cash flow']] };
  const f = k => v => k === 'eps' || k === 'dps' ? (v < 0 ? '−$' : '$') + fmt(Math.abs(v), 2) : short(v, '$');
  P.body.innerHTML = coHead(c, t) + (Y.length ? sec('Financial history', chips('m', metrics, metrics[0]?.[0]) + box('ch', '')) + Object.entries(ST).filter(([, L]) => has(L).length).map(([n, L]) => sec(n, table(['Fiscal year ending', ...rev.map(y => fdate(y.end.slice(0, 7)))], has(L).map(([k, l]) => [l, ...rev.map(y => ok(y[k]) ? f(k)(y[k]) : '–')]), 'fin'))).join('') : sec('Financial history', '<p class="note">No full year reported yet. This is common for a newly separated or listed company.</p>'))
    + sec('Recent quarters', (c.quarters.length ? table(['Quarter ending', 'Revenue', 'Net income'], [...c.quarters].reverse().map(q => [fdate(q.end), short(q.rev, '$'), short(q.ni, '$')])) : '<p class="note">No quarterly figures reported.</p>') + '<p class="src">SEC filings, as the company last reported them. Per-share figures from before a stock split may not be adjusted for it. A dash means the company didn’t report that line under a standard label.</p>');
  const go = k => P.chart('ch', [{ name: k, color: 'var(--s1)', x: Y.map(y => y.end), v: Y.map(y => y[k]) }], { bars: true, f: f(k), xf: (d, ax) => ax ? d.slice(0, 4) : 'Year to ' + fdate(d), label: metrics.find(m => m[0] === k)[1] + ' by fiscal year' });
  if (Y.length && metrics.length) { P.chips('m', go); go(metrics[0][0]); } quote(P, t);
}
async function fRv(P, t) {
  const [c, L] = await Promise.all([company(t), data('companies')]); if (!P.alive()) return;
  const me = L.find(x => x.t === t); if (!me) { P.body.innerHTML = coHead(c, t) + noFin(c); quote(P, t); return; }
  let p = L.filter(x => x.i === me.i), w = ''; if (p.length < 4) { p = L.filter(x => x.s === me.s); w = '<p class="note">Few direct peers in the list, so this shows the wider sector.</p>'; }
  const top = p.filter(x => x !== me).slice(0, 14), rows = [me, ...top], med = k => { const v = p.map(x => x[k]).filter(ok).sort((a, b) => a - b); return v.length ? (v[(v.length - 1) >> 1] + v[v.length >> 1]) / 2 : NaN; };
  P.body.innerHTML = coHead(c, t) + sec('Relative value', w + table(['Ticker', 'Name', 'Revenue', 'Profit', 'Growth', 'Margin'], [...rows.map(x => [x === me ? `<b class="me">${esc(x.t)}</b>` : link('RV', x.t, x.t), esc(x.n), short(x.rev, '$'), short(x.ni, '$'), move(x.g), pct(x.nm)]), ['<b>Median</b>', `${p.length} companies`, short(med('rev'), '$'), short(med('ni'), '$'), move(med('g')), pct(med('nm'))]]), esc(me.i)); quote(P, t);
}
async function fCf(P, t) {
  const c = await company(t); if (!P.alive()) return;
  P.body.innerHTML = coHead(c, t) + (c.none ? noFin(c) : sec('SEC filings', table(['Date', 'Form', 'Document'], c.filings.map(x => [fdate(x.date), esc(x.form), `<a href="${href(x.url)}" target="_blank" rel="noopener noreferrer">${esc({ '10-K': 'Annual report', '10-Q': 'Quarterly report', '8-K': 'Company announcement', 'DEF 14A': 'Shareholder meeting and executive pay' }[x.form] || x.form)}</a>`]), 'txt'))); quote(P, t);
}
async function fCn(P, t) {
  const c = await company(t); if (!P.alive()) return; const d = k => new Date(Date.now() - k * 864e5).toISOString().slice(0, 10);
  P.body.innerHTML = coHead(c, t) + sec('Company news', box('nw'), 'Past two weeks'); quote(P, t);
  try { const a = await live('company-news', { symbol: t, from: d(14), to: d(0) }, 600); if (P.alive()) P.set('nw', newsList(finNews(a, 40))); } catch (e) { if (P.alive()) P.set('nw', fail(e)); }
}

// ---------- countries ----------
const CM = [ // key, label, format, forecast key
  ['growth', 'Economic growth', v => pct(v), 'growth_f'], ['inflation', 'Inflation', v => pct(v), 'inflation_f'], ['unemployment', 'Unemployment', v => pct(v), 'unemployment_f'], ['debt', 'Government debt, % of GDP', v => pct(v), 'debt'], ['budget', 'Budget balance, % of GDP', v => pct(v), 'budget'],
  ['gdp', 'GDP', v => short(v, '$')], ['gdppc', 'GDP per person', v => short(v, '$')], ['current', 'Current account, % of GDP', v => pct(v)], ['exports', 'Exports, % of GDP', v => pct(v)], ['imports', 'Imports, % of GDP', v => pct(v)], ['fdi', 'Foreign investment, % of GDP', v => pct(v)], ['reserves', 'Central bank reserves', v => short(v, '$')], ['lending', 'Bank lending rate', v => pct(v)], ['fxrate', 'Currency per US dollar', v => fmt(v)], ['population', 'Population', v => short(v)], ['life', 'Life expectancy', v => fmt(v, 1) + ' yrs'], ['gini', 'Income inequality (Gini)', v => fmt(v, 1)]];
async function fEctr(P) {
  const L = await data('countries'); if (!P.alive()) return;
  const regs = [...new Set(L.map(c => c.region))].sort(); let n = 50, k = 'gdp';
  P.body.innerHTML = sec('Country statistics', `<div class="filters"><label>Region<select data-b="rg"><option value="">All regions</option>${regs.map(r => `<option>${esc(r)}</option>`).join('')}</select></label></div>${chips('k', [['gdp', 'GDP'], ['growth', 'Growth'], ['inflation', 'Inflation'], ['unemployment', 'Unemployment'], ['gdppc', 'GDP per person']], 'gdp')}${box('cl', '')}`, 'Latest annual figures');
  const go = () => {
    const g = P.b('rg').value, r = L.filter(c => !g || c.region === g).sort((a, b) => (b.last[k]?.[1] ?? -1e18) - (a.last[k]?.[1] ?? -1e18)), v = (c, x, f) => c.last[x] ? `${f(c.last[x][1])}<small>${c.last[x][0]}</small>` : 'n/a';
    P.set('cl', table(['Country', 'GDP', 'Per person', 'Growth', 'Inflation', 'Jobless'], r.slice(0, n).map(c => [link('CTRY', c.id, c.name), v(c, 'gdp', x => short(x, '$')), v(c, 'gdppc', x => short(x, '$')), v(c, 'growth', pct1), v(c, 'inflation', pct1), v(c, 'unemployment', pct1)])) + (r.length > n ? `<div class="wrap"><button class="btn" data-b="more">Show ${Math.min(100, r.length - n)} more</button></div>` : '') + '<p class="src">World Bank.</p>');
    P.b('more')?.addEventListener('click', () => { n += 100; go(); });
  };
  P.b('rg').onchange = () => { n = 50; go(); }; P.chips('k', x => { k = x; n = 50; go(); }); go();
}
const pct1 = v => pct(v);
async function fCtry(P, id) {
  const [c, L, N] = await Promise.all([data(`country/${encodeURIComponent(id)}`), data('countries'), data(`news/${encodeURIComponent(id)}`).catch(() => null)]); if (!P.alive()) return;
  const yr = new Date().getFullYear(), last = k => c.s[k]?.filter(([y]) => y < yr).at(-1), has = CM.filter(([k, , , fk]) => c.s[k]?.length || c.s[fk]?.length);
  const cf = ([k, l, f]) => { const p = last(k); return p ? fact(l, f(p[1]), `${p[0]}${k === 'debt' || k === 'budget' ? ', IMF' : ''}`) : ''; };
  const g = `https://news.google.com/search?q=${encodeURIComponent((N?.name || c.name.split(',')[0]) + ' economy')}`;
  P.body.innerHTML = `<section><div class="row"><div><h1>${esc(c.name)}</h1><p class="sub">${esc(c.region)}. ${esc(c.income)}. Capital: ${esc(c.capital || 'n/a')}</p></div>${star('@' + id)}</div>${facts(['gdp', 'gdppc', 'growth', 'inflation', 'unemployment', 'debt', 'current', 'population'].map(k => cf(CM.find(m => m[0] === k))))}</section>
  ${sec('History and forecasts', `${chips('im', has.map(m => [m[0], m[1]]), has[0]?.[0])}${box('cc', '')}${box('ccl', '')}<div class="filters"><label>Compare with<select data-b="cmp"><option value="">No comparison</option>${L.filter(x => x.id !== id).sort((a, b) => a.name.localeCompare(b.name)).map(x => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select></label></div><p class="src" data-b="ccs"></p>`)}
  <div class="cols">${sec('News', (N?.items.length ? newsList(N.items.slice(0, 8).map(x => ({ ...x, at: Date.parse(x.at) }))) + `<p class="src">Found by <a href="https://www.gdeltproject.org/" target="_blank" rel="noopener noreferrer">GDELT</a>, checked ${ago(Date.parse(N.to))}. Matched automatically, so some may be off topic.</p>` : `<p class="note">${N ? 'No matching headlines in the past week.' : 'Headlines haven’t been collected yet.'}</p>`) + `<div class="wrap"><a class="btn" target="_blank" rel="noopener noreferrer" href="${g}">${N?.items.length ? 'More on' : 'Search'} Google News</a></div>`)}
  ${sec('What the economy is made of', ['agriculture', 'industry', 'services'].some(last) ? table(['Share of GDP', '', 'Year'], [['agriculture', 'Agriculture'], ['industry', 'Industry'], ['services', 'Services']].filter(([k]) => last(k)).map(([k, l]) => [l, pct(last(k)[1]), last(k)[0]])) + '<p class="src">World Bank. Shares can fall short of 100% because taxes and subsidies are counted separately.</p>' : '<p class="note">No breakdown reported.</p>')}</div>`;
  let k = has[0]?.[0], other = null;
  const combine = (d, m) => { const a = new Map((d.s[m[0]] || [])), e = a.size && m[3] !== m[0] ? Math.max(...a.keys()) : null; if (m[3]) for (const [y, v] of d.s[m[3]] || []) if (e === null ? !a.has(y) : y > e) a.set(y, v); return { a, first: m[3] === m[0] ? yr : e ? e + 1 : yr }; };
  const go = () => {
    const m = CM.find(x => x[0] === k), A = combine(c, m), O = other && combine(other, m), ys = [...A.a.keys(), ...(O ? O.a.keys() : [])], xs = []; if (!ys.length) return;
    for (let y = Math.min(...ys); y <= Math.max(...ys); y++) xs.push(String(y));
    const fi = m[3] ? xs.findIndex(y => +y >= A.first) : -1, from = fi >= 0 ? fi : null;
    const S = [{ name: c.name, color: 'var(--s1)', x: xs, v: xs.map(y => A.a.get(+y)) }]; if (O) S.push({ name: other.name, color: 'var(--s2)', x: xs, v: xs.map(y => O.a.get(+y)) });
    P.set('ccl', O ? legend(S) : '');
    P.b('ccs').textContent = `${m[3] === m[0] ? 'IMF' : m[3] ? 'World Bank, with IMF figures for later years' : 'World Bank'}.${from !== null ? ` Figures from ${xs[from]} on are IMF estimates or forecasts${O ? '' : ', shown lighter'}.` : ''}`;
    P.chart('cc', S, { bars: !O, f: m[2], xf: y => y, from, h: 230, label: `${m[1]} by year` });
  };
  if (k) { P.chips('im', x => { k = x; go(); }); go(); }
  P.b('cmp').onchange = async e => { other = e.target.value ? await data(`country/${e.target.value}`).catch(() => null) : null; if (P.alive()) go(); };
}

// ---------- watchlist, help, settings ----------
async function fW(P) {
  const w = watch(), T = w.filter(x => x[0] !== '@'), C = w.filter(x => x[0] === '@').map(x => x.slice(1));
  const [L, K] = await Promise.all([data('companies').catch(() => []), data('countries').catch(() => [])]); if (!P.alive()) return;
  P.body.innerHTML = !w.length ? sec('Watchlist', '<p class="note">Open a company or country and press + Watch. The list is saved only in this browser.</p>') : `${T.length ? sec('Securities', box('wt', '')) + sec('Upcoming earnings', box('er'), 'Next 60 days') : ''}${C.length ? sec('Countries', table(['Country', 'Growth', 'Inflation'], C.map(id => { const c = K.find(x => x.id === id); return c ? [link('CTRY', id, c.name), pct(c.last.growth?.[1]), pct(c.last.inflation?.[1])] : [esc(id), '', '']; }))) : ''}`;
  if (!T.length) return;
  const nm = t => L.find(c => c.t === t)?.n || t, rows = q => P.set('wt', table(['Ticker', 'Name', 'Last', 'Chg', '%Chg', 'High', 'Low'], T.map((t, i) => { const x = q?.[i]?.c ? q[i] : {}; return [link('DES', t, t), esc(nm(t)), fmt(x.c, 2), move(x.d, '', 2), move(x.dp, '%', 2), fmt(x.h, 2), fmt(x.l, 2)]; })) + (key() ? '' : fail(Error('nokey'))));
  rows(); if (key()) Promise.all(T.map(t => live('quote', { symbol: t }).catch(() => null))).then(q => P.alive() && rows(q));
  const d = k => new Date(Date.now() + k * 864e5).toISOString().slice(0, 10);
  try {
    const a = await Promise.all(T.map(t => live('calendar/earnings', { symbol: t, from: d(0), to: d(60) }, 3600))), e = a.flatMap(x => x.earningsCalendar || []).sort((p, q) => p.date.localeCompare(q.date));
    if (P.alive()) P.set('er', e.length ? table(['Company', 'Date', 'Expected EPS'], e.map(x => [link('DES', x.symbol, nm(x.symbol)), fdate(x.date), ok(x.epsEstimate) ? '$' + fmt(x.epsEstimate, 2) : 'n/a'])) : '<p class="note">No dates announced yet.</p>');
  } catch (e) { if (P.alive()) P.set('er', fail(e)); }
}
async function fHelp(P) {
  const G = ['Markets', 'Rates', 'Currencies and commodities', 'Economies', 'Companies', 'This terminal'];
  const t = P.sec || 'AAPL';
  P.body.innerHTML = sec('How to use the command line', `<p class="note">Type a function code and press <b class="go">GO</b> (Enter). For a company, type the ticker and then the function.</p>${table(['Type this', 'To see'], [['WEI', 'World equity markets'], ['MSFT DES', 'Microsoft’s description page'], ['FA', 'Financials for the company already open in the panel'], ['JAPAN', 'Japan’s economy'], ['GOLD', 'Gold’s price history'], ['3', 'Item 3 in the panel’s news or function list']], 'txt')}<p class="src">Start typing anywhere on the page to use the command line. Esc clears it. On a wide screen, commands go to the panel with the amber border.</p>`)
    + `<div class="cols">${G.map(g => sec(g, `<ol class="menu">${Object.entries(FN).filter(([, f]) => f.g === g).map(([k, f]) => `<li><a href="#/${k}${f.of === 'co' ? '/' + encodeURIComponent(t) : f.of === 'ctry' ? '/USA' : ''}"><b>${k}</b> ${esc(f.t)}</a></li>`).join('')}</ol>`)).join('')}</div>`;
}
const hval = (v, u = '') => u === '%' ? pct(v, 2) : u === '$' ? short(v, '$') : u === 'co' ? (Math.abs(v) < 1e4 ? '$' + fmt(v, 2) : short(v, '$')) : Math.abs(v) >= 1e5 ? short(v) : fmt(v);
async function fTest(P) {
  const [H, L] = await Promise.all([data('health'), data('companies').catch(() => [])]); if (!P.alive()) return;
  const C = Object.entries(H.companies), sum = f => C.reduce((a, [, x]) => a + f(x), 0), good = sum(x => x.ok), bad = sum(x => x.bad.length), un = sum(x => x.un), late = C.filter(([, x]) => x.late), done = C.filter(([, x]) => !x.err).length;
  const M = H.areas.reduce((a, x) => a + x.matched, 0) + good, N = H.areas.reduce((a, x) => a + x.checked, 0) + good + bad, nm = t => L.find(c => c.t === t)?.n || t;
  const res = (m, n) => n ? `<span class="${m === n ? 'up' : ''}">${pct(Math.floor(m / n * 1000) / 10)}</span>` : 'n/a';
  const off = H.areas.flatMap(a => a.off), stale = H.fresh.filter(f => !f.ok), broke = H.areas.filter(a => a.error);
  P.body.innerHTML = sec('Accuracy test', `<p class="big">${pct(Math.floor(M / N * 1000) / 10)} <small class="sub">of ${fmt(N)} comparisons match</small></p><p class="note">Last run ${ago(Date.parse(H.ran))}. Each number is compared with a different source from the one it came from, or, for companies, with the statements printed in their own SEC reports.</p>${broke.length ? `<p class="note bad">Couldn’t finish: ${broke.map(a => esc(a.name)).join(', ')}. The other source didn’t respond.</p>` : ''}`)
    + sec('Results', table(['Data', 'Matched', 'Checked', 'Result'], [[`Company financials<small>Against each company’s latest 10-K and 10-Q. ${done} of ${H.total} companies checked</small>`, fmt(good), fmt(good + bad), res(good, good + bad)], ...H.areas.map(a => [`${esc(a.name)}<small>Against: ${esc(a.against)}. ${esc(a.what)}</small>`, fmt(a.matched), fmt(a.checked), a.error ? '<span class="bad">Not finished</span>' : res(a.matched, a.checked)])]))
    + `<div class="cols">${sec('Up to date?', table(['Data', 'Newest', 'Age', ''], H.fresh.map(f => [esc(f.name), f.last ? fdate(f.last) : 'n/a', ok(f.age) ? `${f.age} d` : 'n/a', f.ok ? '<span class="up">OK</span>' : '<span class="down">Late</span>'])))}
    ${sec('Behind their latest report', late.length ? `<p class="note">The SEC’s data feed doesn’t have these companies’ newest reports, so the figures shown are older.</p>${table(['Ticker', 'Company', 'Missing report to'], late.map(([t, x]) => [link('CF', t, t), esc(nm(t)), fdate(x.late)]))}` : '<p class="note">None.</p>')}</div>`
    + sec('Company figures that don’t match', bad ? table(['Ticker', 'Figure', 'Shown here', 'In the filing'], C.flatMap(([t, x]) => x.bad.map(b => [link('FA', t, t), `${esc(b[0])}<small>${esc(b[1].replace(/\d{4}-\d\d-\d\d/, d => fdate(d)))}</small>`, hval(b[2], 'co'), hval(b[3], 'co')]))) : '<p class="note">None.</p>')
    + sec('Market and country figures where sources differ', off.length ? table(['Figure', 'When', 'Shown here', 'Other source'], off.map(o => [esc(o.name), esc(o.when), hval(o.shown, o.unit), hval(o.ref, o.unit)])) : '<p class="note">None.</p>', 'A difference isn’t always an error: official agencies often measure or revise things differently')
    + sec('What this can’t tell you', `<p class="note">It can’t prove that every number is right. If a company or agency published a mistake, this will match the mistake. These aren’t compared with anything:</p><ul class="plain"><li>Live quotes and company news from Finnhub, and TradingView’s charts and calendar</li><li>${fmt(un)} company figures with no clearly labeled line in the filing, long-term debt, and years before the latest one</li><li>Foreign bond yields, metals and farm prices, and country figures other than GDP, growth and inflation</li><li>Which headlines are matched to which country</li></ul>`);
}
const health = async (P, t) => {
  const x = (await data('health').catch(() => null))?.companies[t]; if (!P.alive() || !x || x.err || !(x.ok || x.bad.length || x.late)) return;
  P.set('hc', x.late ? `<p class="note bad">Behind: the company’s report to ${fdate(x.late)} isn’t in the SEC’s data feed yet.</p>` : x.bad.length ? `<p class="note bad">Accuracy test: ${x.bad.length} of ${x.ok + x.bad.length} figures don’t match the filing (${esc([...new Set(x.bad.map(b => b[0].toLowerCase()))].join(', '))}). See ${link('TEST', undefined, 'TEST')}.</p>` : `<p class="note"><span class="up">✓</span> ${x.ok} figures match the company’s own filings. ${link('TEST', undefined, 'TEST')}</p>`);
};
async function fSet(P) {
  const s = await data('status').catch(() => null); if (!P.alive()) return;
  const N = { yields: ['Treasury yields', 'US Treasury'], money: ['Money market rates, federal debt', 'New York Fed, US Treasury'], auctions: ['Treasury auctions', 'TreasuryDirect'], fred: ['US economy, energy, foreign bonds', 'FRED'], fx: ['Currencies', 'European Central Bank'], cot: ['Futures positions', 'CFTC'], commodities: ['Monthly commodities', 'World Bank'], news: ['Official announcements', 'Central banks, agencies'], headlines: ['Country headlines', 'GDELT'], countries: ['Countries', 'World Bank, IMF'], companies: ['Company financials', 'SEC EDGAR'] };
  P.body.innerHTML = `${sec('Live prices', `<label>Finnhub key, for live prices and company news<input class="f" data-b="fk" type="password" autocomplete="off" placeholder="${key() ? 'A key is saved' : 'Paste your key'}"></label><div class="wrap"><button class="btn main" data-b="sv">Save key</button>${key() ? '<button class="btn" data-b="rm">Remove key</button>' : ''}</div><p class="note" data-b="msg" role="status"></p><p class="note">Get a free key at <a href="https://finnhub.io/register" target="_blank" rel="noopener noreferrer">finnhub.io/register</a>. It’s saved only in this browser and sent only to Finnhub.</p>`)}
  ${sec('Data status', s ? table(['Data', 'Source', 'Last updated'], Object.entries(N).map(([k, [l, src]]) => { const j = s.jobs[k] || {}; return [`${l}${j.ok === false ? '<small class="bad">Last attempt failed. Showing earlier data if there is any.</small>' : ''}`, src, j.updated ? ago(Date.parse(j.updated)) : 'Never']; })) : fail(Error('missing')), `GitHub checks for new data about every three hours. See ${link('TEST', undefined, 'TEST')} for how accurate it is`)}
  ${sec('About', '<p class="note">A personal project for research and learning, not connected to Bloomberg L.P. or any data provider. Prices can be delayed or wrong, so check a primary source before relying on one. Not investment advice.</p>')}`;
  P.b('sv').onclick = async () => {
    const v = P.b('fk').value.trim(), old = key(), msg = t => { if (P.b('msg')) P.b('msg').textContent = t; }; if (!v) return msg('Paste a key first.');
    if (!store.set('finnhub', v)) return msg('This browser is blocking storage, so the key can’t be saved.');
    for (const k in mem) delete mem[k];
    msg('Checking…');
    try { await live('quote', { symbol: 'AAPL' }); msg('Key saved. Live prices are on.'); P.b('fk').value = ''; panels.forEach(p => p.code !== 'SET' && p.load()); }
    catch (e) { if (e.message === 'badkey') { store.set('finnhub', old); msg('Finnhub rejected that key. Copy it again from your Finnhub dashboard.'); } else msg('Key saved, but Finnhub didn’t respond to a test.'); }
  };
  P.b('rm')?.addEventListener('click', () => { store.set('finnhub', ''); P.load(); });
}

// ---------- function list ----------
const FN = {
  MAIN: { t: 'Market monitor', g: 'Markets', fn: fMain }, WEI: { t: 'World equity markets', g: 'Markets', fn: fWei }, TOP: { t: 'Top news', g: 'Markets', fn: fTop }, W: { t: 'Watchlist', g: 'Markets', fn: fW }, ECO: { t: 'Economic calendar', g: 'Markets', fn: fEco },
  GC: { t: 'Treasury yield curve', g: 'Rates', fn: fGc }, WB: { t: 'World government bonds', g: 'Rates', fn: fWb }, BTMM: { t: 'Money markets and federal debt', g: 'Rates', fn: fBtmm }, AUCT: { t: 'Treasury auctions', g: 'Rates', fn: fAuct },
  WCRS: { t: 'Currency ranker and converter', g: 'Currencies and commodities', fn: fWcrs }, FXC: { t: 'Cross rates', g: 'Currencies and commodities', fn: fFxc }, GLCO: { t: 'Commodities', g: 'Currencies and commodities', fn: fGlco }, COT: { t: 'Futures positions', g: 'Currencies and commodities', fn: fCot },
  ECST: { t: 'US economy', g: 'Economies', fn: fEcst }, ECTR: { t: 'All countries', g: 'Economies', fn: fEctr }, CTRY: { t: 'Country profile', g: 'Economies', of: 'ctry', fn: fCtry },
  EQS: { t: 'Equity screener', g: 'Companies', fn: fEqs }, DES: { t: 'Description', g: 'Companies', of: 'co', fn: fDes }, GP: { t: 'Price chart', g: 'Companies', of: 'co', fn: fGp }, FA: { t: 'Financials', g: 'Companies', of: 'co', fn: fFa }, RV: { t: 'Peers', g: 'Companies', of: 'co', fn: fRv }, CF: { t: 'Filings', g: 'Companies', of: 'co', fn: fCf }, CN: { t: 'News', g: 'Companies', of: 'co', fn: fCn },
  TEST: { t: 'Accuracy test', g: 'This terminal', fn: fTest },
  HELP: { t: 'Help and functions', g: 'This terminal', fn: fHelp }, SET: { t: 'Settings and data status', g: 'This terminal', fn: fSet },
};
const OLD = { '': 'MAIN', commodities: 'GLCO', companies: 'EQS', company: 'DES', countries: 'ECTR', country: 'CTRY', watchlist: 'W', settings: 'SET' }; // addresses from the first version
function parse(hash) {
  let [, p = '', arg] = (hash || '').split('/'); try { arg = arg && decodeURIComponent(arg); } catch { /* keep as typed */ }
  let c = OLD[p] || p.toUpperCase(); if (!FN[c] || (FN[c].of && !arg)) c = 'MAIN';
  return [c, arg];
}

// ---------- layout ----------
const START = ['#/MAIN', '#/GC', '#/DES/AAPL', '#/TOP'];
const desk = $('#desk'), wide = matchMedia('(min-width:1100px)'), panels = [];
let active;
const single = () => !wide.matches;
const syncHash = () => { if (location.hash !== active.hash) history.pushState(null, '', active.hash); };
const remember = () => store.set('panels', panels.map(p => p.hash));
const titles = () => { document.title = `${[active.arg, active.code].filter(Boolean).join(' ')} | Market Terminal`; const g = FN[active.code]?.g; document.querySelectorAll('nav a[data-g]').forEach(a => a.dataset.g === g ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current')); };
function activate(p) { if (active === p) return; active = p; panels.forEach(x => x.el.classList.toggle('on', x === p)); if (p.hash) { history.replaceState(null, '', p.hash); titles(); } }
function layout() {
  const n = single() ? 1 : store.get('layout', 4), saved = store.get('panels', []);
  while (panels.length > n) { const i = panels.at(-1) === active ? panels.length - 2 : panels.length - 1, [p] = panels.splice(i, 1); p.turn++; p.el.remove(); }
  while (panels.length < n) { const p = new Panel(panels.length); panels.push(p); desk.append(p.el); if (!active) { active = p; p.el.classList.add('on'); } p.go(panels.length === 1 && location.hash.length > 2 ? location.hash : saved[p.i] || START[p.i]); }
  desk.dataset.n = n; document.querySelectorAll('[data-lay]').forEach(b => b.setAttribute('aria-pressed', +b.dataset.lay === n));
}
document.querySelectorAll('[data-lay]').forEach(b => b.onclick = () => { store.set('layout', +b.dataset.lay); layout(); });
wide.addEventListener('change', layout);
addEventListener('popstate', () => { if (active && location.hash !== active.hash) active.go(location.hash || '#/MAIN', true); });
document.querySelector('nav').addEventListener('click', e => { const a = e.target.closest('a'); if (a) { e.preventDefault(); active.go(a.getAttribute('href')); } });
let sayT; const say = t => { const s = $('#say'); s.textContent = t; s.hidden = false; clearTimeout(sayT); sayT = setTimeout(() => { s.hidden = true; }, 4000); };

// ---------- command line ----------
let index, sel = -1;
const loadIndex = () => index ??= (async () => {
  const [a, b, c, d] = await Promise.all(['companies', 'countries', 'commodities', 'tickers'].map(f => data(f).catch(() => null)));
  if (!a && !b && !c && !d) index = null;
  const have = new Set((a || []).map(x => x.t)), co = (t, n, low) => ({ n, c: t, k: `${t} US Equity`, u: `#/DES/${encodeURIComponent(t)}`, t, low });
  return [...(b || []).map(x => ({ n: x.name, k: 'Country', c: x.id, u: `#/CTRY/${x.id}` })), ...(a || []).map(x => co(x.t, x.n)), ...(c?.items || []).map(x => ({ n: x.name, c: '', k: 'Commodity', u: `#/GLCO/${encodeURIComponent(x.name)}` })), ...(d || []).filter(x => !have.has(x[0]) && !have.has(x[0].replace('-', '.'))).map(x => co(x[0], x[1], 1))];
})();
const q = $('#q'), hits = $('#hits');
// "AAPL US EQUITY FA" -> { fn: 'FA', sec: 'AAPL' }
function words(s) {
  const up = s.trim().toUpperCase().replace(/\s*<GO>$|\s+GO$/, ''), bare = up.replace(/\s+(US )?EQUITY\b/, '').replace(/\s+US(?=\s|$)/, '').trim();
  const w = bare.split(/\s+/).filter(Boolean), named = bare !== up && w.length === 1; // "CF US" is the company CF, not the filings function
  const fn = w.length && !named && FN[w.at(-1)] ? w.pop() : null;
  return { fn, sec: w.join(' ') };
}
const find = (I, s, n = 10) => {
  s = s.toLowerCase(); const score = x => { const nm = x.n.toLowerCase(), c = x.c.toLowerCase(); return (c === s || nm === s ? 0 : nm.startsWith(s) ? 1 : c.startsWith(s) ? 2 : nm.includes(' ' + s) ? 3 : nm.includes(s) && s.length > 2 ? 4 : 99) + (x.low ? .5 : 0); };
  return I.map(x => [score(x), x]).filter(x => x[0] < 99).sort((a, b) => a[0] - b[0]).slice(0, n).map(x => x[1]);
};
const fnUrl = k => FN[k].of === 'co' ? active.sec && `#/${k}/${encodeURIComponent(active.sec)}` : FN[k].of === 'ctry' ? null : `#/${k}`;
async function options(s) {
  const { fn, sec } = words(s), up = s.trim().toUpperCase(), out = [];
  if (!sec && fn && fnUrl(fn)) out.push({ n: FN[fn].t + (FN[fn].of ? ` for ${active.sec}` : ''), k: fn, u: fnUrl(fn) });
  const I = await loadIndex();
  if (sec) for (const x of find(I, sec)) out.push(fn && FN[fn].of === 'co' ? x.t && { n: `${x.n}, ${FN[fn].t.toLowerCase()}`, k: `${x.t} ${fn}`, u: `#/${fn}/${encodeURIComponent(x.t)}` } : x);
  else if (fn) out.push(...find(I, up, 4));
  if (up.length > 1 || !out.length) for (const [k, f] of Object.entries(FN)) if (k !== fn && fnUrl(k) && (k.startsWith(up) || f.t.toUpperCase().includes(up))) out.push({ n: f.t + (f.of ? ` for ${active.sec}` : ''), k, u: fnUrl(k) });
  return out.filter(Boolean).slice(0, 12);
}
let opts = [];
async function suggest() {
  const s = q.value; if (!s.trim() || /^\d+$/.test(s.trim())) { hits.hidden = true; opts = []; return; }
  const o = await options(s); if (q.value !== s) return;
  opts = o; sel = -1; hits.innerHTML = o.length ? o.map((x, i) => `<a href="${x.u}" id="h${i}"><span>${esc(x.n)}</span><small>${esc(x.k)}</small></a>`).join('') : '<p>No match. Try a function code, ticker, company or country.</p>'; hits.hidden = false;
}
async function run() {
  const s = q.value.trim(); if (!s) return;
  if (/^\d+$/.test(s)) { const a = active.body.querySelectorAll('ol.news>li>a,ol.menu>li>a')[+s - 1]; if (a) { a.click(); done(); } else say(`There’s no item ${s} in this panel.`); return; }
  const o = sel >= 0 && opts.length ? opts[sel] : (await options(s))[0];
  if (o) { active.go(o.u); done(); }
  else { const { fn } = words(s); say(fn && FN[fn].of === 'co' ? `Type a ticker first, such as AAPL ${fn}.` : `“${s}” isn’t a known function, company or country. Type HELP for the list.`); }
}
const done = () => { hits.hidden = true; $('#say').hidden = true; q.value = ''; sel = -1; if (single()) q.blur(); };
q.addEventListener('focus', loadIndex); q.addEventListener('input', suggest);
q.addEventListener('keydown', e => {
  if (e.key === 'Enter') { e.preventDefault(); run(); }
  else if (e.key === 'Escape') done();
  else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && opts.length) { e.preventDefault(); sel = e.key === 'ArrowDown' ? (sel + 1) % opts.length : (sel <= 0 ? opts.length : sel) - 1; hits.querySelectorAll('a').forEach((x, i) => x.classList.toggle('on', i === sel)); $('#h' + sel)?.scrollIntoView({ block: 'nearest' }); }
});
$('#go').onclick = run;
hits.addEventListener('click', e => { const a = e.target.closest('a'); if (a) { e.preventDefault(); active.go(a.getAttribute('href')); done(); } });
document.addEventListener('pointerdown', e => { if (!e.target.closest('.find')) hits.hidden = true; });
document.addEventListener('keydown', e => { // typing anywhere starts a command
  if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest('input,select,textarea')) return;
  if (e.key.length === 1 && /[a-z0-9]/i.test(e.key)) q.focus(); else if (e.key === 'Escape') done();
});

// ---------- clock ----------
const zones = [['NY', 'America/New_York'], ['LON', 'Europe/London'], ['TOK', 'Asia/Tokyo']].map(([n, timeZone]) => [n, new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone })]);
const tick = () => { $('#clock').innerHTML = zones.map(([n, f]) => `<span>${n} <b>${f.format(new Date())}</b></span>`).join(''); };
tick(); setInterval(tick, 10000);
layout();
