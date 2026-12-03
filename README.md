# Gold Macro Dashboard

A browser-based dashboard that tracks gold against the forces that usually move it: real rates, the dollar, Fed policy and US labour data. On top of that sit four quantitative models: a GARCH(1,1) volatility forecast, a rolling factor regression, a mean-reversion signal on the gold/silver ratio, and an event study of gold around US payrolls releases.

Everything runs client-side. The page fetches daily data from [Alpha Vantage](https://www.alphavantage.co/) with your own API key, then computes every figure and model in the browser. There is no build step, no backend and no framework beyond [D3](https://d3js.org/) for the charts.

## What it shows

**Headline figures**
- Gold's last close, daily change and drawdown from its 12-month closing high
- 20-day realized volatility, the typical daily move it implies (in % and $/oz), and its percentile over the past year
- US 10-year Treasury yield, EUR/USD (as a dollar proxy) and the effective Fed funds rate, with recent changes
- Gold/silver ratio
- US job growth as a 12-month average (the source series is not seasonally adjusted)

Changes are colored by what they usually mean for gold: green is supportive (gold up, yields or Fed funds down, dollar weaker), red is a headwind.

**Charts** (3M to 5Y range switch)
- Gold price, gold vs the 10-year yield, gold vs EUR/USD
- 60-day rolling correlation of gold with rates and with the dollar
- Volatility, gold/silver ratio, Fed funds, job growth
- A stacked daily view of gold, volatility, the 10-year yield and the gold/silver ratio on one shared date axis

## The models

### 1. GARCH(1,1) volatility forecast

$$\sigma^2_{t+1} = \omega + \alpha\,\varepsilon^2_t + \beta\,\sigma^2_t$$

Tomorrow's variance is a weighted mix of today's squared return shock (ε², the "news"), today's variance (σ², the "memory") and a constant ω that pulls volatility back to its long-run level.

- **Fit:** weekday gold log returns since 2020, demeaned. ω is set by variance targeting, ω = σ̄²(1 − α − β), and α and β are chosen by Gaussian maximum likelihood over a grid (α from 0.02 to 0.20, β from 0.70 to 0.985).
- **Outputs:** the next session's expected one-standard-deviation move in % and $/oz, persistence α + β, and the half-life of a volatility shock, ln(0.5) / ln(α + β).
- **Comparison:** the chart plots the GARCH path against an EWMA (λ = 0.94, RiskMetrics) and 20-day realized volatility. EWMA is the special case ω = 0, α + β = 1: it never mean-reverts.

### 2. Rolling factor regression: rates and the dollar

$$r^{gold}_t = c + \beta_1\,\Delta y^{10Y}_t + \beta_2\,r^{EURUSD}_t + \epsilon_t$$

An ordinary least squares regression fitted on rolling 60-day windows.

- **Sensitivities:** gold's move per +10 bp in the 10-year yield, and per +1% in EUR/USD.
- **R²:** how much of gold's daily variance rates and the dollar explain.
- **Unexplained move:** each day's residual is computed out of sample, using the model fitted on the 60 days before it, then summed over time. When R² collapses and the cumulative residual trends, something else is driving gold: flows, positioning, geopolitics or central-bank buying.

### 3. Gold/silver ratio: mean-reversion signal

- **Z-score:** the log ratio against its 120-day mean, in standard deviations, with ±2σ bands.
- **Half-life:** an AR(1) / discrete Ornstein–Uhlenbeck fit of the daily change in the log ratio on its previous level over the last 252 days, giving the half-life of a deviation as ln(0.5) / ln(1 + b).

### 4. Payrolls event study

- **Event window:** average gold returns from 3 weekdays before to 3 after each US nonfarm payrolls release since 2020, with t-statistics and hit rates.
- **Day-0 moves:** the average absolute move on payrolls days, compared with all other days, plus its 90th percentile and its dollar value at the latest price.
- **Release dates** are approximated as the first Friday of each month, so a few are off, including the releases delayed by the 2025 US government shutdown.

## Running it

**Online:** open the GitHub Pages site for this repository, paste an Alpha Vantage API key and press *Load dashboard*. A free key is available [here](https://www.alphavantage.co/support/#api-key).

**Locally:** any static file server works, for example

```bash
python3 -m http.server 8000
# then open http://localhost:8000
```

Opening `index.html` straight from disk may also work, but some browsers restrict `fetch` from `file://` pages.

## API key and rate limits

- **Where the key goes:** it is stored only in your browser's `localStorage` and sent only to Alpha Vantage. It never touches this repository. *Forget key* removes it and clears cached data.
- **Request budget:** the free Alpha Vantage plan allows **25 requests per day** and **one per second**. A full load makes 6 requests, sent one at a time 1.5 seconds apart, with one automatic retry if a request is refused for going too fast.
- **Caching:** responses are cached in the browser for 3 hours, so reloading within that window costs nothing. *Refresh data* forces a new load.

## Data sources (Alpha Vantage endpoints)

| Series | Endpoint |
|---|---|
| Gold, silver (daily) | `GOLD_SILVER_HISTORY` |
| US 10-year Treasury yield (daily) | `TREASURY_YIELD` |
| EUR/USD (daily) | `FX_DAILY` |
| Effective Fed funds rate (weekly) | `FEDERAL_FUNDS_RATE` |
| Total nonfarm payrolls (monthly) | `NONFARM_PAYROLL` |

## Caveats

- **Daily closes only:** gold and silver are daily prices, so the latest point is the last close, not live spot.
- **Dollar proxy:** EUR/USD stands in for the dollar index (the euro is about 58% of DXY).
- **Payrolls data:** the series is not seasonally adjusted, so single-month changes differ from the headline print. The dashboard uses a 12-month average instead.
- **Model scope:** the models are descriptive and fitted on data since 2020. This is a research tool, not investment advice.

## Project structure

```
index.html          page layout
css/style.css       styles (light and dark themes)
js/data.js          Alpha Vantage requests, pacing and caching
js/models.js        all calculations and models (pure functions, also runnable in Node)
js/app.js           API key handling, figures and charts
vendor/d3.v7.min.js D3 v7 (ISC licence)
```
