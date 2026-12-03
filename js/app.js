/*
 * Gold Macro Dashboard — page logic: API key, loading, figures and charts.
 */
(function () {
  'use strict';

  const KEY_STORE = 'gmd:apikey';
  const DAYS = { '3M': 92, '6M': 183, '1Y': 366, '2Y': 731, '5Y': 1827 };
  const $ = (sel) => document.querySelector(sel);
  const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const colors = () => [css('--s0'), css('--s1'), css('--s2')];

  const state = { range: '1Y', data: null, out: null, loading: false };

  // ---------- Formatting ----------
  const pd = (s) => new Date(s + 'T00:00:00Z');
  const fmt = {
    usd: d3.format('$,.0f'), usd2: d3.format('$,.2f'),
    pct: (v) => d3.format('+.1f')(v) + '%', pct2: (v) => d3.format('+.2f')(v) + '%',
    pctabs: (v) => d3.format('.1f')(Math.abs(v)) + '%', pctu: (v) => d3.format('.2f')(v) + '%',
    rate: (v) => d3.format('.2f')(v) + '%', bp: (v) => d3.format('+.0f')(v) + ' bp',
    fx: d3.format('.4f'), ratio: d3.format('.1f'), kn: d3.format('+,.0f'),
    vol: (v) => d3.format('.1f')(v) + '%', pm: (v) => '±' + d3.format('.2f')(v) + '%',
    pmusd: (v) => '±' + d3.format('$,.0f')(v), int: d3.format('.0f'), dec3: d3.format('.3f'),
    z: d3.format('+.2f'), mult: d3.format('.1f'),
    date: (v) => d3.utcFormat('%-d %b %Y')(pd(v)), month: (v) => d3.utcFormat('%b %Y')(pd(v)),
  };

  // ---------- Key and status ----------
  // The key lives only in this browser. By default it is kept in sessionStorage, which is cleared
  // when the tab closes; "Remember on this device" moves it to localStorage. It is never written
  // into the page, the address bar, logs or the data cache, and is only ever sent to Alpha Vantage.
  const KEY_PATTERN = /^[A-Za-z0-9]{8,64}$/;
  let memoryKey = '';
  const store = (s) => { try { return window[s]; } catch (e) { return null; } };
  const getKey = () => {
    for (const s of ['sessionStorage', 'localStorage']) {
      const k = store(s) && store(s).getItem(KEY_STORE);
      if (k && KEY_PATTERN.test(k)) return k;
    }
    return memoryKey;
  };
  const setKey = (k, remember) => {
    memoryKey = k || '';
    ['sessionStorage', 'localStorage'].forEach((s) => { try { store(s) && store(s).removeItem(KEY_STORE); } catch (e) { /* ignore */ } });
    if (!k) return;
    try { store(remember ? 'localStorage' : 'sessionStorage').setItem(KEY_STORE, k); } catch (e) { /* storage blocked: key lasts for this page only */ }
  };

  function setStatus(text, isError) {
    $('#status').hidden = false;
    const el = $('#status-text');
    el.textContent = text;
    el.className = isError ? 'err' : '';
  }

  function showKeyForm(message) {
    $('#keybox').hidden = false;
    if (message) setStatus(message, true);
  }

  async function load(force) {
    const key = getKey();
    if (!key) return showKeyForm();
    if (state.loading) return;
    state.loading = true;
    $('#keybox').hidden = true;
    const total = GMData.SERIES.length;
    let done = 0;
    setStatus(force ? 'Refreshing data…' : 'Loading data from Alpha Vantage…');
    const labels = Object.fromEntries(GMData.SERIES.map((s) => [s.id, s.label]));
    const { data, errors } = await GMData.loadAll(key, {
      force,
      onProgress: (id, st) => {
        if (st === 'ok' || st === 'cached' || st === 'error') done++;
        if (st === 'loading') setStatus(`Loading ${labels[id]} (${done + 1} of ${total})… requests are spaced out to stay inside the free plan's limit.`);
      },
    });
    state.loading = false;
    const failed = Object.keys(errors);
    if (failed.length === total) {
      const msg = errors[failed[0]];
      const keyProblem = /api key|apikey|invalid/i.test(msg);
      if (keyProblem) setKey('', false);
      showKeyForm(`Couldn't load data: ${msg}`);
      return;
    }
    state.data = {};
    for (const s of GMData.SERIES) state.data[s.id] = data[s.id] || [];
    state.out = Models.computeAll(state.data);
    $('#dash').hidden = false;
    $('#summary').hidden = !state.out.k.gold;
    renderFigures();
    renderCharts();
    const lastGold = state.data.gold.length ? state.data.gold[state.data.gold.length - 1].date : null;
    const parts = [];
    if (lastGold) parts.push(`Data through ${fmt.date(lastGold)}.`);
    parts.push(`Saved in this browser for ${GMData.CACHE_HOURS} hours to spare your daily request limit.`);
    if (failed.length) parts.push(`Didn't load: ${failed.map((id) => labels[id]).join(', ')} (${errors[failed[0]]})`);
    setStatus(parts.join(' '), failed.length > 0);
  }

  // ---------- Figures ----------
  function renderFigures() {
    document.querySelectorAll('[data-k]').forEach((el) => {
      const [group, field] = el.dataset.k.split('.');
      const row = state.out.k[group];
      const v = row ? row[field] : null;
      const f = fmt[el.dataset.fmt] || String;
      el.textContent = v == null || (typeof v === 'number' && !Number.isFinite(v)) ? '—' : f(v);
      el.classList.remove('good', 'bad');
      if (el.dataset.tone && typeof v === 'number' && Math.abs(v) > 1e-9) {
        const good = el.dataset.tone === 'up' ? v > 0 : v < 0;
        el.classList.add(good ? 'good' : 'bad');
      }
    });
  }

  // ---------- Chart helpers ----------
  function cutoff() {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() - (DAYS[state.range] || 366));
    return d.toISOString().slice(0, 10);
  }
  const series = (rows, key, from) => rows.filter((r) => r.date >= from && r[key] != null).map((r) => ({ t: pd(r.date), v: r[key] }));

  function empty(el, msg) {
    el.replaceChildren();
    const p = document.createElement('p');
    p.className = 'empty';
    p.textContent = msg;
    el.append(p);
  }

  function measure(svg, texts) {
    const g = svg.append('g');
    let m = 0;
    texts.forEach((t) => { m = Math.max(m, g.append('text').text(t).node().getComputedTextLength()); });
    g.remove();
    return m;
  }

  function placeTip(tip, x, W) {
    const tw = tip.offsetWidth;
    let left = x + 10;
    if (left + tw > W) left = x - tw - 10;
    tip.style.left = Math.max(0, left) + 'px';
  }

  // cfg: {label, series:[{name, rows:[{t,v}], color, axis:'l'|'r', fmt}], fmtL, fmtR, step, refs:[{axis, v}]}
  function line(el, cfg) {
    el.replaceChildren();
    const all = cfg.series.flatMap((s) => s.rows);
    if (!all.length) return empty(el, 'No data in this range.');
    const W = Math.max(260, el.clientWidth), H = 240;
    const svg = d3.select(el).append('svg').attr('role', 'img').attr('aria-label', cfg.label).attr('width', W).attr('height', H);
    const scale = (axis) => {
      const rs = cfg.series.filter((s) => s.axis === axis).flatMap((s) => s.rows).filter((d) => Number.isFinite(d.v));
      if (!rs.length) return null;
      let [a, b] = d3.extent(rs, (d) => d.v);
      (cfg.refs || []).filter((r) => r.axis === axis).forEach((r) => { a = Math.min(a, r.v); b = Math.max(b, r.v); });
      const pad = (b - a) * 0.05 || Math.abs(a) * 0.05 || 1;
      return d3.scaleLinear().domain([a - pad, b + pad]).nice(5);
    };
    const yl = scale('l'), yr = scale('r');
    const fl = cfg.fmtL || String, fr = cfg.fmtR || String;
    const m = { t: 8, b: 24, l: yl ? measure(svg, yl.ticks(5).map(fl)) + 10 : 8, r: yr ? measure(svg, yr.ticks(5).map(fr)) + 10 : 14 };
    const x = d3.scaleUtc().domain(d3.extent(all, (d) => d.t)).range([m.l, W - m.r]);
    if (yl) yl.range([H - m.b, m.t]);
    if (yr) yr.range([H - m.b, m.t]);
    const days = (x.domain()[1] - x.domain()[0]) / 864e5;
    svg.append('g').attr('class', 'gridline').attr('transform', `translate(${m.l},0)`)
      .call(d3.axisLeft(yl || yr).ticks(5).tickSize(-(W - m.l - m.r)).tickFormat(''));
    svg.append('g').attr('transform', `translate(0,${H - m.b})`)
      .call(d3.axisBottom(x).ticks(Math.max(2, Math.floor((W - m.l - m.r) / 80))).tickFormat(days > 200 ? d3.utcFormat('%b %y') : d3.utcFormat('%-d %b')).tickSizeOuter(0));
    if (yl) svg.append('g').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(yl).ticks(5).tickFormat(fl).tickSize(0).tickPadding(6)).select('.domain').remove();
    if (yr) svg.append('g').attr('transform', `translate(${W - m.r},0)`).call(d3.axisRight(yr).ticks(5).tickFormat(fr).tickSize(0).tickPadding(6)).select('.domain').remove();
    (cfg.refs || []).forEach((r) => {
      const ys = r.axis === 'r' ? yr : yl;
      if (ys) svg.append('line').attr('class', 'ref').attr('x1', m.l).attr('x2', W - m.r).attr('y1', ys(r.v)).attr('y2', ys(r.v));
    });
    cfg.series.forEach((s) => {
      const ys = s.axis === 'r' ? yr : yl;
      svg.append('path').datum(s.rows).attr('fill', 'none').attr('stroke-width', 1.75).style('stroke', s.color)
        .attr('d', d3.line().defined((d) => Number.isFinite(d.v)).x((d) => x(d.t)).y((d) => ys(d.v)).curve(cfg.step ? d3.curveStepAfter : d3.curveLinear));
    });
    const rule = svg.append('line').attr('class', 'rule').attr('y1', m.t).attr('y2', H - m.b).style('display', 'none');
    const dots = cfg.series.map((s) => svg.append('circle').attr('r', 3.5).style('fill', s.color).style('display', 'none'));
    const tip = document.createElement('div');
    tip.className = 'tip';
    tip.hidden = true;
    el.append(tip);
    const bis = d3.bisector((d) => d.t).center;
    const hide = () => { tip.hidden = true; rule.style('display', 'none'); dots.forEach((d) => d.style('display', 'none')); };
    svg.append('rect').attr('x', m.l).attr('y', m.t).attr('width', Math.max(0, W - m.l - m.r)).attr('height', H - m.t - m.b)
      .attr('fill', 'transparent').style('touch-action', 'pan-y')
      .on('pointermove', (ev) => {
        const t = x.invert(d3.pointer(ev)[0]);
        const main = cfg.series[0].rows;
        const pt = main[bis(main, t)];
        if (!pt) return hide();
        const tx = x(pt.t);
        rule.attr('x1', tx).attr('x2', tx).style('display', null);
        tip.replaceChildren();
        const dd = document.createElement('div');
        dd.className = 'd';
        dd.textContent = d3.utcFormat('%a %-d %b %Y')(pt.t);
        tip.append(dd);
        cfg.series.forEach((s, k) => {
          const r = s.rows[bis(s.rows, pt.t)];
          if (!r || !Number.isFinite(r.v) || Math.abs(r.t - pt.t) > 6 * 864e5) { dots[k].style('display', 'none'); return; }
          const ys = s.axis === 'r' ? yr : yl;
          dots[k].attr('cx', x(r.t)).attr('cy', ys(r.v)).style('display', null);
          const row = document.createElement('div');
          row.textContent = `${s.name}: ${s.fmt(r.v)}`;
          tip.append(row);
        });
        tip.hidden = false;
        placeTip(tip, tx, W);
      })
      .on('pointerleave', hide);
  }

  function eventBars(el, rows) {
    el.replaceChildren();
    if (!rows.length) return empty(el, 'Not enough payrolls days in the data.');
    const [c0, c1] = colors();
    const lab = (o) => (o === 0 ? 'Payrolls day' : (o > 0 ? '+' : '−') + Math.abs(o) + 'd');
    const W = Math.max(260, el.clientWidth), H = 240;
    const svg = d3.select(el).append('svg').attr('role', 'img').attr('aria-label', 'Average gold return on each day from three weekdays before to three after US payrolls releases').attr('width', W).attr('height', H);
    let [a, b] = d3.extent(rows, (d) => d.mean_ret);
    a = Math.min(0, a); b = Math.max(0, b);
    const y = d3.scaleLinear().domain([a, b]).nice(4);
    const yf = (v) => d3.format('+.2f')(v) + '%';
    const m = { t: 8, r: 8, b: 24, l: measure(svg, y.ticks(4).map(yf)) + 10 };
    y.range([H - m.b, m.t]);
    const x = d3.scaleBand().domain(rows.map((d) => d.offset)).range([m.l, W - m.r]).padding(0.25);
    svg.append('g').attr('class', 'gridline').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(4).tickSize(-(W - m.l - m.r)).tickFormat(''));
    svg.append('g').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(4).tickFormat(yf).tickSize(0).tickPadding(6)).select('.domain').remove();
    svg.append('g').attr('transform', `translate(0,${H - m.b})`).call(d3.axisBottom(x).tickFormat(lab).tickSizeOuter(0));
    svg.append('line').attr('class', 'ref').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y(0)).attr('y2', y(0));
    const tip = document.createElement('div');
    tip.className = 'tip';
    tip.hidden = true;
    el.append(tip);
    svg.append('g').selectAll('rect').data(rows).join('rect')
      .attr('x', (d) => x(d.offset)).attr('width', x.bandwidth())
      .attr('y', (d) => y(Math.max(0, d.mean_ret))).attr('height', (d) => Math.max(1, Math.abs(y(d.mean_ret) - y(0))))
      .style('fill', (d) => (d.offset === 0 ? c1 : c0))
      .on('pointerenter pointermove', (ev, d) => {
        tip.replaceChildren();
        [lab(d.offset), `Average return: ${yf(d.mean_ret)}`, `t-stat: ${d.t_stat == null ? '—' : d3.format('+.2f')(d.t_stat)}`, `Up on ${d3.format('.0f')(d.pct_up)}% of ${d.n} events`]
          .forEach((t, i) => { const div = document.createElement('div'); if (i === 0) div.className = 'd'; div.textContent = t; tip.append(div); });
        tip.hidden = false;
        placeTip(tip, x(d.offset) + x.bandwidth() / 2, W);
      })
      .on('pointerleave', () => { tip.hidden = true; });
  }

  function dailyPanel(el, panels) {
    el.replaceChildren();
    panels = panels.filter((p) => p.rows.length);
    if (!panels.length) return empty(el, 'No data in this range.');
    const W = Math.max(260, el.clientWidth), PH = 110, GAP = 14, AX = 24;
    const H = panels.length * (PH + GAP) - GAP + AX;
    const svg = d3.select(el).append('svg').attr('role', 'img').attr('aria-label', 'Daily gold price, 20-day volatility, 10-year yield and gold/silver ratio on a shared date axis').attr('width', W).attr('height', H);
    panels.forEach((p, i) => {
      const [a, b] = d3.extent(p.rows, (d) => d.v);
      const pad = (b - a) * 0.08 || Math.abs(a) * 0.05 || 1;
      p.top = i * (PH + GAP);
      p.y = d3.scaleLinear().domain([a - pad, b + pad]).nice(3).range([p.top + PH, p.top + 18]);
    });
    const m = { l: Math.max(...panels.map((p) => measure(svg, p.y.ticks(3).map(p.tick)))) + 10, r: 12 };
    const x = d3.scaleUtc().domain(d3.extent(panels.flatMap((p) => p.rows), (d) => d.t)).range([m.l, W - m.r]);
    panels.forEach((p) => {
      svg.append('g').attr('class', 'gridline').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(p.y).ticks(3).tickSize(-(W - m.l - m.r)).tickFormat(''));
      svg.append('g').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(p.y).ticks(3).tickFormat(p.tick).tickSize(0).tickPadding(6)).select('.domain').remove();
      svg.append('text').attr('x', m.l + 4).attr('y', p.top + 10).text(p.name);
      svg.append('path').datum(p.rows).attr('fill', 'none').attr('stroke-width', 1.5).style('stroke', p.color)
        .attr('d', d3.line().defined((d) => Number.isFinite(d.v)).x((d) => x(d.t)).y((d) => p.y(d.v)));
      p.dot = svg.append('circle').attr('r', 3).style('fill', p.color).style('display', 'none');
    });
    const days = (x.domain()[1] - x.domain()[0]) / 864e5;
    svg.append('g').attr('transform', `translate(0,${H - AX})`)
      .call(d3.axisBottom(x).ticks(Math.max(2, Math.floor((W - m.l - m.r) / 80))).tickFormat(days > 200 ? d3.utcFormat('%b %y') : d3.utcFormat('%-d %b')).tickSizeOuter(0));
    const rule = svg.append('line').attr('class', 'rule').attr('y1', 0).attr('y2', H - AX).style('display', 'none');
    const tip = document.createElement('div');
    tip.className = 'tip';
    tip.hidden = true;
    el.append(tip);
    const bis = d3.bisector((d) => d.t).center;
    const hide = () => { tip.hidden = true; rule.style('display', 'none'); panels.forEach((p) => p.dot.style('display', 'none')); };
    svg.append('rect').attr('x', m.l).attr('y', 0).attr('width', Math.max(0, W - m.l - m.r)).attr('height', H - AX)
      .attr('fill', 'transparent').style('touch-action', 'pan-y')
      .on('pointermove', (ev) => {
        const t = x.invert(d3.pointer(ev)[0]);
        const base = panels[0].rows;
        const pt = base[bis(base, t)];
        if (!pt) return hide();
        const tx = x(pt.t);
        rule.attr('x1', tx).attr('x2', tx).style('display', null);
        tip.replaceChildren();
        const dd = document.createElement('div');
        dd.className = 'd';
        dd.textContent = d3.utcFormat('%a %-d %b %Y')(pt.t);
        tip.append(dd);
        panels.forEach((p) => {
          const r = p.rows[bis(p.rows, pt.t)];
          if (!r || !Number.isFinite(r.v) || Math.abs(r.t - pt.t) > 4 * 864e5) { p.dot.style('display', 'none'); return; }
          p.dot.attr('cx', x(r.t)).attr('cy', p.y(r.v)).style('display', null);
          const row = document.createElement('div');
          row.textContent = `${p.name}: ${p.fmt(r.v)}`;
          tip.append(row);
        });
        tip.hidden = false;
        placeTip(tip, tx, W);
      })
      .on('pointerleave', hide);
  }

  // ---------- All charts ----------
  function renderCharts() {
    if (!state.out) return;
    const d = state.data, o = state.out, k = o.k, from = cutoff();
    const [c0, c1, c2] = colors();
    const wk = (p) => { const w = p.t.getUTCDay(); return w > 0 && w < 6; };
    const pctTick = (dp) => (v) => d3.format(`.${dp}f`)(v) + '%';
    const goldRows = series(d.gold, 'price', from).filter(wk);

    line($('#ch-gold'), {
      label: 'Gold daily close in US dollars, with its 12-month high marked',
      series: [{ name: 'Gold', rows: goldRows, color: c0, axis: 'l', fmt: fmt.usd2 }],
      fmtL: fmt.usd, refs: k.gold ? [{ axis: 'l', v: k.gold.gold_high_12m }] : [],
    });
    line($('#ch-yield'), {
      label: 'Gold price and the US 10-year Treasury yield',
      series: [
        { name: 'Gold', rows: goldRows, color: c0, axis: 'l', fmt: fmt.usd2 },
        { name: '10-year', rows: series(d.ust10y, 'value', from), color: c1, axis: 'r', fmt: fmt.rate },
      ],
      fmtL: fmt.usd, fmtR: pctTick(1),
    });
    line($('#ch-dollar'), {
      label: 'Gold price and EUR/USD',
      series: [
        { name: 'Gold', rows: goldRows, color: c0, axis: 'l', fmt: fmt.usd2 },
        { name: 'EUR/USD', rows: series(d.eurusd, 'close', from), color: c1, axis: 'r', fmt: fmt.fx },
      ],
      fmtL: fmt.usd, fmtR: d3.format('.2f'),
    });
    line($('#ch-corr'), {
      label: 'Rolling 60-day correlation of gold returns with 10-year yield changes and EUR/USD returns',
      series: [
        { name: 'vs 10-year', rows: series(o.corr, 'corr_10y', from), color: c0, axis: 'l', fmt: d3.format('+.2f') },
        { name: 'vs EUR/USD', rows: series(o.corr, 'corr_eurusd', from), color: c1, axis: 'l', fmt: d3.format('+.2f') },
      ],
      fmtL: d3.format('+.1f'), refs: [{ axis: 'l', v: 0 }],
    });
    line($('#ch-vol'), {
      label: 'Gold 20-day annualized volatility, with the past year’s low and high marked',
      series: [{ name: 'Volatility', rows: series(o.vol, 'vol20', from), color: c0, axis: 'l', fmt: fmt.vol }],
      fmtL: pctTick(0), refs: k.vol ? [{ axis: 'l', v: k.vol.vol_low_1y }, { axis: 'l', v: k.vol.vol_high_1y }] : [],
    });
    line($('#ch-ratio'), {
      label: 'Gold to silver price ratio',
      series: [{ name: 'Ratio', rows: series(o.gsratio, 'ratio', from).filter(wk), color: c0, axis: 'l', fmt: fmt.ratio }],
      fmtL: d3.format('.0f'),
    });
    line($('#ch-ff'), {
      label: 'Effective Fed funds rate, weekly',
      series: [{ name: 'Fed funds', rows: series(d.fedfunds, 'value', from), color: c0, axis: 'l', fmt: fmt.rate }],
      fmtL: pctTick(2), step: true,
    });
    line($('#ch-jobs'), {
      label: 'Average monthly US job gain over the previous 12 months, last three years',
      series: [{ name: 'Avg monthly gain', rows: o.jobs.slice(-36).map((r) => ({ t: pd(r.date), v: r.avg12 })), color: c0, axis: 'l', fmt: (v) => d3.format('+,.0f')(v) + 'k' }],
      fmtL: (v) => d3.format(',.0f')(v) + 'k',
    });

    line($('#ch-garch'), {
      label: 'Gold volatility: GARCH(1,1), EWMA and 20-day realized, annualized',
      series: [
        { name: 'GARCH', rows: series(o.garch, 'garch_vol', from), color: c0, axis: 'l', fmt: fmt.vol },
        { name: 'EWMA', rows: series(o.garch, 'ewma_vol', from), color: c1, axis: 'l', fmt: fmt.vol },
        { name: '20-day', rows: series(o.vol, 'vol20', from), color: c2, axis: 'l', fmt: fmt.vol },
      ],
      fmtL: pctTick(0),
    });
    const reg = o.regress.filter((r) => r.date >= from);
    const base = reg.length ? reg[0].cum_resid - reg[0].resid : 0;
    line($('#ch-regress'), {
      label: 'Rolling 60-day R-squared of gold on rates and the dollar, and the cumulative unexplained gold move',
      series: [
        { name: 'R²', rows: reg.map((r) => ({ t: pd(r.date), v: r.r2 })), color: c0, axis: 'l', fmt: pctTick(0) },
        { name: 'Unexplained, cumulative', rows: reg.map((r) => ({ t: pd(r.date), v: r.cum_resid - base })), color: c1, axis: 'r', fmt: (v) => d3.format('+.1f')(v) + '%' },
      ],
      fmtL: pctTick(0), fmtR: (v) => d3.format('+.0f')(v) + '%', refs: [{ axis: 'r', v: 0 }],
    });
    line($('#ch-gsz'), {
      label: 'Z-score of the gold/silver ratio against its 120-day average, with bands at plus and minus two',
      series: [{ name: 'Z-score', rows: series(o.gsz, 'z', from), color: c0, axis: 'l', fmt: fmt.z }],
      fmtL: d3.format('+.0f'), refs: [{ axis: 'l', v: -2 }, { axis: 'l', v: 0 }, { axis: 'l', v: 2 }],
    });
    eventBars($('#ch-nfp'), o.nfpEvent);

    dailyPanel($('#ch-daily'), [
      { name: 'Gold, $/oz', rows: goldRows, color: c0, fmt: fmt.usd2, tick: fmt.usd },
      { name: '20-day volatility', rows: series(o.vol, 'vol20', from), color: c1, fmt: fmt.vol, tick: pctTick(0) },
      { name: '10-year yield', rows: series(d.ust10y, 'value', from), color: c2, fmt: fmt.rate, tick: pctTick(2) },
      { name: 'Gold/silver ratio', rows: series(o.gsratio, 'ratio', from).filter(wk), color: c0, fmt: fmt.ratio, tick: d3.format('.0f') },
    ]);
  }

  // ---------- Wiring ----------
  $('#keyform').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const k = $('#keyinput').value.trim();
    $('#keyinput').value = '';
    if (!KEY_PATTERN.test(k)) return showKeyForm('That doesn\'t look like an Alpha Vantage key: keys are letters and digits only.');
    setKey(k, $('#remember').checked);
    load(false);
  });
  $('#refresh').addEventListener('click', () => load(true));
  $('#forget').addEventListener('click', () => {
    setKey('', false);
    GMData.clearCache();
    state.data = state.out = null;
    $('#dash').hidden = true;
    $('#summary').hidden = true;
    $('#status').hidden = true;
    showKeyForm();
  });
  document.querySelectorAll('.range button').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.range = btn.dataset.range;
      document.querySelectorAll('.range button').forEach((b) => {
        const on = b === btn;
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      renderCharts();
    });
  });
  let resizeTimer = null, lastWidth = window.innerWidth;
  window.addEventListener('resize', () => {
    if (window.innerWidth === lastWidth) return;
    lastWidth = window.innerWidth;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(renderCharts, 150);
  });
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', renderCharts);

  // Don't run inside someone else's frame, where a look-alike page could overlay the key form.
  if (window.top !== window.self) {
    document.querySelector('main').replaceChildren();
    const p = document.createElement('p');
    p.textContent = 'This dashboard can only be used on its own page.';
    document.querySelector('main').append(p);
    return;
  }

  load(false);
})();
