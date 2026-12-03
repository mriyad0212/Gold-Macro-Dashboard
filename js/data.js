/*
 * Gold Macro Dashboard — data loading from Alpha Vantage.
 * The free plan allows 25 requests a day and one per second, so requests go out one at a time,
 * 1.5 seconds apart, and each answer is cached in this browser for a few hours.
 */
(function (root) {
  'use strict';

  const API = 'https://www.alphavantage.co/query';
  const CACHE_PREFIX = 'gmd:v1:';
  const CACHE_HOURS = 3;
  const FROM = '2020-01-01';

  const byDate = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0);

  const fromDataArray = (key, from) => (json) => {
    if (!Array.isArray(json.data)) throw new Error('No data in the answer.');
    return json.data
      .map((d) => ({ date: d.date, [key]: Number(d[key === 'price' ? 'price' : 'value']) }))
      .filter((r) => r.date >= from && Number.isFinite(r[key]))
      .sort(byDate);
  };

  const fromFx = (json) => {
    const ts = json['Time Series FX (Daily)'];
    if (!ts) throw new Error('No FX series in the answer.');
    return Object.keys(ts)
      .map((date) => ({ date, close: Number(ts[date]['4. close']) }))
      .filter((r) => r.date >= FROM && Number.isFinite(r.close))
      .sort(byDate);
  };

  // Loaded in this order; gold first since most of the page depends on it.
  const SERIES = [
    { id: 'gold', label: 'Gold', params: { function: 'GOLD_SILVER_HISTORY', symbol: 'GOLD', interval: 'daily' }, parse: fromDataArray('price', FROM) },
    { id: 'ust10y', label: '10-year yield', params: { function: 'TREASURY_YIELD', interval: 'daily', maturity: '10year' }, parse: fromDataArray('value', FROM) },
    { id: 'eurusd', label: 'EUR/USD', params: { function: 'FX_DAILY', from_symbol: 'EUR', to_symbol: 'USD', outputsize: 'full' }, parse: fromFx },
    { id: 'silver', label: 'Silver', params: { function: 'GOLD_SILVER_HISTORY', symbol: 'SILVER', interval: 'daily' }, parse: fromDataArray('price', FROM) },
    { id: 'fedfunds', label: 'Fed funds', params: { function: 'FEDERAL_FUNDS_RATE', interval: 'weekly' }, parse: fromDataArray('value', FROM) },
    { id: 'nfp', label: 'Payrolls', params: { function: 'NONFARM_PAYROLL' }, parse: fromDataArray('value', '2019-01-01') },
  ];

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function readCache(id) {
    try {
      const c = JSON.parse(localStorage.getItem(CACHE_PREFIX + id));
      if (c && Date.now() - c.at < CACHE_HOURS * 3600e3 && Array.isArray(c.rows)) return c;
    } catch (e) { /* storage unavailable or corrupt: ignore */ }
    return null;
  }

  function writeCache(id, rows) {
    try { localStorage.setItem(CACHE_PREFIX + id, JSON.stringify({ at: Date.now(), rows })); } catch (e) { /* full or blocked: skip */ }
  }

  function clearCache() {
    try {
      Object.keys(localStorage).filter((k) => k.startsWith(CACHE_PREFIX)).forEach((k) => localStorage.removeItem(k));
    } catch (e) { /* ignore */ }
  }

  // Alpha Vantage reports limits and errors inside a 200 response.
  function answerError(json) {
    return json && (json.Information || json.Note || json['Error Message']);
  }

  async function fetchSeries(s, key) {
    const url = API + '?' + new URLSearchParams({ ...s.params, datatype: 'json', apikey: key });
    for (let attempt = 0; attempt < 2; attempt++) {
      // no-store: the request URL carries the key, so keep it out of the browser's HTTP cache.
      // omit/no-referrer: send no cookies and don't tell Alpha Vantage which page asked.
      let res;
      try {
        res = await fetch(url, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', mode: 'cors' });
      } catch (e) {
        throw new Error('Network error reaching Alpha Vantage.');
      }
      if (!res.ok) throw new Error(`Alpha Vantage answered HTTP ${res.status}.`);
      const json = await res.json();
      const err = answerError(json);
      if (err) {
        // A per-second refusal is worth one retry; a daily-limit or key error is not.
        if (attempt === 0 && /per second|spreading out/i.test(err) && !/per day|daily/i.test(err)) { await sleep(2500); continue; }
        throw new Error(err);
      }
      return s.parse(json);
    }
    throw new Error('Alpha Vantage refused the request.');
  }

  // Loads every series. onProgress(id, state, info) is called as each one settles.
  async function loadAll(key, { onProgress = () => {}, force = false } = {}) {
    const data = {}, errors = {};
    let lastRequest = 0, cachedAll = true;
    for (const s of SERIES) {
      const cached = force ? null : readCache(s.id);
      if (cached) {
        data[s.id] = cached.rows;
        onProgress(s.id, 'cached', cached.at);
        continue;
      }
      cachedAll = false;
      const wait = lastRequest + 1500 - Date.now();
      if (wait > 0) await sleep(wait);
      onProgress(s.id, 'loading');
      lastRequest = Date.now();
      try {
        const rows = await fetchSeries(s, key);
        data[s.id] = rows;
        writeCache(s.id, rows);
        onProgress(s.id, 'ok', Date.now());
      } catch (e) {
        // Never echo the key back onto the page, whatever the error text holds.
        errors[s.id] = String(e.message || e).split(key).join('[key]');
        onProgress(s.id, 'error', errors[s.id]);
      }
    }
    return { data, errors, cachedAll };
  }

  root.GMData = { SERIES, loadAll, clearCache, CACHE_HOURS };
})(window);
