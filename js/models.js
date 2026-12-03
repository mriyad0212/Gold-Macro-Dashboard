/*
 * Gold Macro Dashboard — models.
 * Pure functions: each takes arrays of rows sorted oldest first and returns plain data.
 * No DOM access, so the file also runs under Node for testing.
 */
(function (root) {
  'use strict';

  const isWeekday = (date) => {
    const d = new Date(date + 'T00:00:00Z').getUTCDay();
    return d > 0 && d < 6;
  };
  const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
  const sd = (a) => {
    const m = mean(a);
    return Math.sqrt(a.reduce((s, v) => s + (v - m) * (v - m), 0) / (a.length - 1));
  };

  // ---------- Headline figures ----------

  function kpiGold(goldAll, silver) {
    const gold = goldAll.filter((r) => isWeekday(r.date));
    if (gold.length < 2 || silver.length < 2) return null;
    const last = gold[gold.length - 1], prev = gold[gold.length - 2];
    const d = new Date(last.date + 'T00:00:00Z');
    d.setUTCFullYear(d.getUTCFullYear() - 1);
    const from = d.toISOString().slice(0, 10);
    const year = gold.filter((r) => r.date > from);
    const hi = year.reduce((a, r) => (r.price > a.price ? r : a), year[0]);
    const sLast = silver[silver.length - 1], sPrev = silver[silver.length - 2];
    const sSame = silver.find((r) => r.date === last.date) || sLast;
    return {
      gold_date: last.date,
      gold_last: last.price,
      gold_chg_pct: (last.price / prev.price - 1) * 100,
      gold_high_12m: hi.price,
      gold_high_date: hi.date,
      gold_off_high_pct: (last.price / hi.price - 1) * 100,
      silver_last: sLast.price,
      silver_chg_pct: (sLast.price / sPrev.price - 1) * 100,
      gs_ratio: last.price / sSame.price,
    };
  }

  function kpiRates(ust10y, fedfunds) {
    if (ust10y.length < 22 || fedfunds.length < 27) return null;
    const y = ust10y, f = fedfunds;
    const yl = y[y.length - 1], fl = f[f.length - 1];
    return {
      y10_date: yl.date,
      y10_last: yl.value,
      y10_chg_bp: (yl.value - y[y.length - 2].value) * 100,
      y10_chg_1m_bp: (yl.value - y[y.length - 22].value) * 100,
      ff_date: fl.date,
      ff_last: fl.value,
      ff_chg_6m_bp: (fl.value - f[f.length - 27].value) * 100,
    };
  }

  function kpiFx(eurusd) {
    if (eurusd.length < 22) return null;
    const e = eurusd, last = e[e.length - 1];
    return {
      eur_date: last.date,
      eur_last: last.close,
      eur_chg_pct: (last.close / e[e.length - 2].close - 1) * 100,
      eur_chg_1m_pct: (last.close / e[e.length - 22].close - 1) * 100,
    };
  }

  // Alpha Vantage's payroll series is not seasonally adjusted, so use a 12-month average gain.
  function jobs12(nfp) {
    return nfp.slice(12).map((r, i) => ({ date: r.date, avg12: (r.value - nfp[i].value) / 12 }));
  }

  function kpiJobs(j) {
    if (j.length < 13) return null;
    const last = j[j.length - 1];
    return { nfp_month: last.date, nfp_avg12: last.avg12, nfp_avg12_prev: j[j.length - 13].avg12 };
  }

  // ---------- Volatility ----------

  function goldVol(gold) {
    const g = gold.filter((r) => isWeekday(r.date));
    const ret = [];
    for (let i = 1; i < g.length; i++) ret.push({ date: g[i].date, r: Math.log(g[i].price / g[i - 1].price) });
    const W = 20, out = [];
    for (let i = W - 1; i < ret.length; i++) {
      const w = ret.slice(i - W + 1, i + 1).map((x) => x.r);
      out.push({ date: ret[i].date, vol20: sd(w) * Math.sqrt(252) * 100 });
    }
    return out;
  }

  function kpiVol(vol, gold) {
    if (vol.length < 2) return null;
    const g = gold.filter((r) => isWeekday(r.date));
    const last = vol[vol.length - 1].vol20;
    const yr = vol.slice(-252).map((r) => r.vol20);
    const daily = last / Math.sqrt(252);
    return {
      vol_last: last,
      daily_move_pct: daily,
      daily_move_usd: (g[g.length - 1].price * daily) / 100,
      vol_pctile_1y: (yr.filter((v) => v < last).length / yr.length) * 100,
      vol_low_1y: Math.min(...yr),
      vol_high_1y: Math.max(...yr),
    };
  }

  function demeanedReturns(gold) {
    const g = gold.filter((r) => isWeekday(r.date));
    const r = [], dates = [];
    for (let i = 1; i < g.length; i++) {
      r.push(Math.log(g[i].price / g[i - 1].price));
      dates.push(g[i].date);
    }
    const mu = mean(r);
    const e = r.map((v) => v - mu);
    const v0 = e.reduce((s, v) => s + v * v, 0) / e.length;
    return { g, e, dates, v0 };
  }

  // GARCH(1,1) with variance targeting; alpha and beta by Gaussian maximum likelihood over a grid.
  function garchFit(gold) {
    const { g, e, v0 } = demeanedReturns(gold);
    const n = e.length;
    if (n < 250) return null;
    let best = null;
    for (let ia = 2; ia <= 20; ia++) {
      for (let ib = 140; ib <= 197; ib++) {
        const a = ia / 100, b = ib / 200;
        if (a + b >= 0.999) continue;
        const w = v0 * (1 - a - b);
        let h = v0, ll = 0;
        for (let t = 0; t < n; t++) {
          ll -= 0.5 * (Math.log(h) + (e[t] * e[t]) / h);
          h = w + a * e[t] * e[t] + b * h;
        }
        if (!best || ll > best.ll) best = { ll, a, b, w };
      }
    }
    let h = v0;
    for (let t = 0; t < n; t++) h = best.w + best.a * e[t] * e[t] + best.b * h;
    const p = best.a + best.b;
    const move = Math.sqrt(h) * 100;
    return {
      alpha: best.a,
      beta: best.b,
      persistence: p,
      half_life_days: Math.log(0.5) / Math.log(p),
      long_run_vol: Math.sqrt(v0 * 252) * 100,
      next_vol: Math.sqrt(h * 252) * 100,
      next_move_pct: move,
      next_move_usd: (g[g.length - 1].price * move) / 100,
    };
  }

  // Each day's volatility forecast made the evening before: GARCH(1,1) and EWMA (lambda 0.94).
  function garchPath(gold, fit) {
    if (!fit) return [];
    const { e, dates, v0 } = demeanedReturns(gold);
    const w = v0 * (1 - fit.alpha - fit.beta);
    let h = v0, ew = v0;
    const out = [];
    for (let t = 0; t < e.length; t++) {
      out.push({ date: dates[t], garch_vol: Math.sqrt(h * 252) * 100, ewma_vol: Math.sqrt(ew * 252) * 100 });
      h = w + fit.alpha * e[t] * e[t] + fit.beta * h;
      ew = 0.94 * ew + 0.06 * e[t] * e[t];
    }
    return out;
  }

  // ---------- Rates and the dollar ----------

  function alignedReturns(gold, ust10y, eurusd) {
    const y = new Map(ust10y.map((r) => [r.date, r.value]));
    const e = new Map(eurusd.map((r) => [r.date, r.close]));
    const days = gold.filter((r) => y.has(r.date) && e.has(r.date));
    const ret = [];
    for (let i = 1; i < days.length; i++) {
      const a = days[i - 1], b = days[i];
      ret.push({
        date: b.date,
        g: Math.log(b.price / a.price),
        y: y.get(b.date) - y.get(a.date),
        e: Math.log(e.get(b.date) / e.get(a.date)),
      });
    }
    return ret;
  }

  function corr(gold, ust10y, eurusd) {
    const ret = alignedReturns(gold, ust10y, eurusd);
    const cor = (xs, ys) => {
      const mx = mean(xs), my = mean(ys);
      let sxy = 0, sxx = 0, syy = 0;
      for (let i = 0; i < xs.length; i++) {
        const dx = xs[i] - mx, dy = ys[i] - my;
        sxy += dx * dy; sxx += dx * dx; syy += dy * dy;
      }
      return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : null;
    };
    const W = 60, out = [];
    for (let i = W - 1; i < ret.length; i++) {
      const w = ret.slice(i - W + 1, i + 1);
      const g = w.map((r) => r.g);
      out.push({ date: ret[i].date, corr_10y: cor(g, w.map((r) => r.y)), corr_eurusd: cor(g, w.map((r) => r.e)) });
    }
    return out;
  }

  // Rolling 60-day OLS of gold returns on 10-year yield changes and EUR/USD returns.
  // The residual for each day uses the model fitted on the 60 days before it.
  function regress(gold, ust10y, eurusd) {
    const ret = alignedReturns(gold, ust10y, eurusd);
    const W = 60, out = [];
    let cum = 0;
    for (let i = W; i < ret.length; i++) {
      const w = ret.slice(i - W, i);
      const my = mean(w.map((r) => r.g)), m1 = mean(w.map((r) => r.y)), m2 = mean(w.map((r) => r.e));
      let s11 = 0, s12 = 0, s22 = 0, s1y = 0, s2y = 0, syy = 0;
      for (const r of w) {
        const a = r.y - m1, b = r.e - m2, c = r.g - my;
        s11 += a * a; s12 += a * b; s22 += b * b; s1y += a * c; s2y += b * c; syy += c * c;
      }
      const det = s11 * s22 - s12 * s12;
      if (!(det > 0) || !(syy > 0)) continue;
      const b1 = (s22 * s1y - s12 * s2y) / det;
      const b2 = (s11 * s2y - s12 * s1y) / det;
      const c0 = my - b1 * m1 - b2 * m2;
      const r2 = (b1 * s1y + b2 * s2y) / syy;
      const resid = (ret[i].g - (c0 + b1 * ret[i].y + b2 * ret[i].e)) * 100;
      cum += resid;
      out.push({ date: ret[i].date, beta_10y: b1 * 10, beta_eur: b2, r2: r2 * 100, resid, cum_resid: cum });
    }
    return out;
  }

  function kpiRegress(reg) {
    if (reg.length < 20) return null;
    const last = reg[reg.length - 1];
    return {
      beta_10y: last.beta_10y,
      beta_eur: last.beta_eur,
      r2: last.r2,
      unexplained_20d: reg.slice(-20).reduce((s, r) => s + r.resid, 0),
    };
  }

  // ---------- Gold/silver ratio ----------

  function gsRatio(gold, silver) {
    const s = new Map(silver.map((r) => [r.date, r.price]));
    return gold
      .filter((r) => s.has(r.date) && s.get(r.date) > 0)
      .map((r) => ({ date: r.date, ratio: r.price / s.get(r.date) }));
  }

  function gsZ(ratio) {
    const s = ratio.filter((r) => isWeekday(r.date));
    const x = s.map((r) => Math.log(r.ratio));
    const W = 120, out = [];
    for (let i = W - 1; i < x.length; i++) {
      const w = x.slice(i - W + 1, i + 1);
      const m = mean(w), d = sd(w);
      out.push({ date: s[i].date, ratio: s[i].ratio, z: d > 0 ? (x[i] - m) / d : null });
    }
    return out;
  }

  // AR(1) on the daily change in the log ratio gives the half-life of a deviation.
  function kpiGsZ(ratio) {
    const s = ratio.filter((r) => isWeekday(r.date));
    if (s.length < 253) return null;
    const x = s.map((r) => Math.log(r.ratio));
    const w = x.slice(-120);
    const m = mean(w), d = sd(w);
    const y = x.slice(-253);
    const lag = y.slice(0, -1), dx = y.slice(1).map((v, i) => v - y[i]);
    const ml = mean(lag), md = mean(dx);
    let sxy = 0, sxx = 0;
    for (let i = 0; i < lag.length; i++) {
      sxy += (lag[i] - ml) * (dx[i] - md);
      sxx += (lag[i] - ml) * (lag[i] - ml);
    }
    const b = sxy / sxx;
    return {
      ratio_last: s[s.length - 1].ratio,
      z_last: (x[x.length - 1] - m) / d,
      mean_ratio: Math.exp(m),
      band_lo: Math.exp(m - 2 * d),
      band_hi: Math.exp(m + 2 * d),
      half_life: b < 0 && b > -1 ? Math.log(0.5) / Math.log(1 + b) : null,
    };
  }

  // ---------- Payrolls days ----------

  // Release dates are approximated as the first Friday of each month.
  function payrollsDays(g, minIndex, maxIndex) {
    const idx = new Map(g.map((r, i) => [r.date, i]));
    const out = [];
    const last = g[g.length - 1].date;
    for (let d = new Date(Date.UTC(2020, 1, 1)); d.toISOString().slice(0, 10) <= last; d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))) {
      const f = new Date(d);
      while (f.getUTCDay() !== 5) f.setUTCDate(f.getUTCDate() + 1);
      const k = idx.get(f.toISOString().slice(0, 10));
      if (k != null && k >= minIndex && k <= maxIndex) out.push(k);
    }
    return out;
  }

  function nfpEvent(gold) {
    const g = gold.filter((r) => isWeekday(r.date));
    if (g.length < 10) return [];
    const ret = (i) => Math.log(g[i].price / g[i - 1].price) * 100;
    const events = payrollsDays(g, 4, g.length - 4);
    const out = [];
    let car = 0;
    for (let o = -3; o <= 3; o++) {
      const v = events.map((k) => ret(k + o));
      const n = v.length;
      if (n < 2) continue;
      const m = mean(v), d = sd(v);
      car += m;
      out.push({ offset: o, mean_ret: m, t_stat: d > 0 ? m / (d / Math.sqrt(n)) : null, pct_up: (v.filter((x) => x > 0).length / n) * 100, cum_ret: car, n });
    }
    return out;
  }

  function kpiNfpEvent(gold) {
    const g = gold.filter((r) => isWeekday(r.date));
    if (g.length < 10) return null;
    const absret = (i) => Math.abs(Math.log(g[i].price / g[i - 1].price) * 100);
    const ev = new Set(payrollsDays(g, 1, g.length - 1));
    if (ev.size < 5) return null;
    const day0 = [...ev].map(absret).sort((a, b) => a - b);
    const other = [];
    for (let i = 1; i < g.length; i++) if (!ev.has(i)) other.push(absret(i));
    const m0 = mean(day0), mo = mean(other);
    return {
      n: day0.length,
      day0_mean_abs: m0,
      normal_mean_abs: mo,
      ratio: m0 / mo,
      day0_p90_abs: day0[Math.min(day0.length - 1, Math.floor(0.9 * day0.length))],
      day0_mean_usd: (g[g.length - 1].price * m0) / 100,
    };
  }

  // ---------- Everything at once ----------

  function computeAll(d) {
    const out = {};
    out.vol = goldVol(d.gold);
    out.gsratio = gsRatio(d.gold, d.silver);
    out.jobs = jobs12(d.nfp);
    out.corr = corr(d.gold, d.ust10y, d.eurusd);
    out.garchFit = garchFit(d.gold);
    out.garch = garchPath(d.gold, out.garchFit);
    out.regress = regress(d.gold, d.ust10y, d.eurusd);
    out.gsz = gsZ(out.gsratio);
    out.nfpEvent = nfpEvent(d.gold);
    out.k = {
      gold: kpiGold(d.gold, d.silver),
      rates: kpiRates(d.ust10y, d.fedfunds),
      fx: kpiFx(d.eurusd),
      jobs: kpiJobs(out.jobs),
      vol: kpiVol(out.vol, d.gold),
      garch: out.garchFit,
      regress: kpiRegress(out.regress),
      gsz: kpiGsZ(out.gsratio),
      nfp: kpiNfpEvent(d.gold),
    };
    return out;
  }

  const Models = {
    isWeekday, kpiGold, kpiRates, kpiFx, jobs12, kpiJobs, goldVol, kpiVol, garchFit, garchPath,
    corr, regress, kpiRegress, gsRatio, gsZ, kpiGsZ, nfpEvent, kpiNfpEvent, computeAll,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = Models;
  else root.Models = Models;
})(typeof window !== 'undefined' ? window : globalThis);
