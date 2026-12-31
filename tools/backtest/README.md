# Alert backtest

Checks the alert rules of `app/src/main/java/com/coinfloat/app/alerts/AlertEngine.kt` against Binance USD-M futures 1m
candles. The rules are re-implemented in `Bt.java` with the same formulas; an entry is the close of the minute on which
the alert would have fired, and what happens next is read from the 1m path (forward returns, take-profit / stop races
with the stop checked first inside a minute, worst and best excursions). Fees: 0.1 % round trip.

Needs only a JDK 17 (single-file programs, no build):

```powershell
$java = "$env:LOCALAPPDATA\Programs\jdk-17.0.20.1+1\bin\java.exe"
& $java Fetch.java data 180 BTCUSDT ETHUSDT SOLUSDT XRPUSDT DOGEUSDT HYPEUSDT BNBUSDT   # public market data, ~15 MB a coin, cached
& $java -Xmx3g Bt.java data pick  BTCUSDT ETHUSDT SOLUSDT XRPUSDT DOGEUSDT HYPEUSDT BNBUSDT
```

Modes of `Bt.java`:

| mode | what it prints |
|---|---|
| `base` | every alert kind as a fade (counter-trend) entry: pooled, first two thirds, last third, per coin |
| `exh` | exhaustion grid: interval x volume multiple x candle height x wick (384 combinations, pooled rows only) |
| `exhx` | exhaustion with extra filters (RSI, size of the drop, longer look-back) and the failed-break variant |
| `pick` | the rules in the app's profiles and the candidates next to them, with in / out-of-sample and per-coin rows |
| `trend` | the trend-following rules of the other profiles, in their own direction |
| `deep` | one rule at a time: long vs short, how often the candle's extreme breaks, stop / target pairs, pullback entries |

Columns: mean return in the trade's direction after 5 m / 15 m / 1 h / 4 h with its t-statistic, then two races
(A: 0.5 % / 0.5 % within 1 h, B: 1 % / 1 % within 4 h) as win % / loss % and the mean result after fees.

## Price-move alarm (`move.js`)

How often a candle that moved p % fires, and how much the next hour moves compared with an ordinary hour, for 5m to 1h
candles, body and height, with the share the 5m volume alarm already sends (`results-2026-12-23-move.txt`):

```
node tools/backtest/move.js data BTCUSDT ETHUSDT SOLUSDT     # downloads Binance futures 1m months with curl + unzip
```

## Estimated liquidation map (`liqmap.js`)

The app's own `modelLiq` against the model before 1.99.160 and against sham maps (the position sizes of a week earlier on
today's prices), on Binance USD-M 5m candles and 5m open interest. What it measures is in the file's head comment, the
numbers and what they mean in `results-2026-12-31-liqmap.txt`:

```
node tools/backtest/liqdata.js data 2023-01 2026-11 BTCUSDT ETHUSDT     # downloads with curl + unzip, about 1,500 files a coin
node tools/backtest/liqmap.js data BTCUSDT all
```

`liqreal.js` checks the map against real liquidations, which Binance published for its coin-margined futures until 2024-10.
The numbers in `var LM` (flow.js) come from it; results and limits in `results-2026-12-31-liqreal.txt`:

```
node tools/backtest/liqreal.js get data BTCUSD_PERP      # downloads with curl + unzip, about 1,500 files a coin
node tools/backtest/liqreal.js data BTCUSD_PERP
```

## Pattern scan (`Analog.java`)

The "닮은 흐름" method, and the wider scan some sites offer (look-alikes from every interval of the coin, or from many
coins): at up to 500 points per coin and interval in the last 90 days, the last `L` closes are compared with every earlier
stretch (correlation of log prices), the `K` most alike whose next `H` bars had closed before that point are taken, and the
median of what followed them (scaled to today's bar-to-bar size) is compared with what really followed.

```powershell
& $java -Xmx3g "-Dpools=same,tf,all" "-Dclamp=0" Analog.java data BTCUSDT ETHUSDT SOLUSDT ...   # -DL=40 -DH=30 by default
```

Pools: `same` (this coin and interval), `tf` (this coin, 1m 5m 15m 1h 4h), `all` (every coin given, every interval).
`clamp=0` scales the look-alike's move by the plain ratio of bar-to-bar spreads (needed across intervals); without it the
ratio is clamped to 0.5–2. `results-2026-11-25-analog.txt` is the run behind 1.44.0.

## Bar stats delta check (`BarStats.java`)

The delta rows of the "봉 통계" pane, for counter-trend use. 5m / 15m / 1h bars are built from the 1m CSVs, and each bar
that makes a new 20-bar low (or high) is measured 1 h and 4 h later, in the reversal direction. Conditions added on top:
- a bottom- / top-decile delta % with the move,
- volume 2x,
- a wick back,
- delta against the move,
- weaker delta than the last extreme.

Trade counts, liquidations and open interest have no long history here, so they are not tested.

```powershell
& $java -Xmx3g BarStats.java data BTCUSDT ETHUSDT SOLUSDT ...
```

`results-2026-11-27-barstats.txt` (10 coins, 180 days):
- A plain new extreme fades 52–55 % of the time, with moves below fees.
- On 5m / 15m, none of the delta conditions improved on that.
- Only 1h flush lows (bottom-decile delta + volume 2x) went up 4 h later 61 % of the time in both halves of the period (n 398 on correlated coins).

`results-2026-11-10-*.txt` are the runs behind 1.39.0 (2026-05-14 to 2026-11-10). The `data/` folder is not committed.

Read the results as descriptions of that period, not as a forecast: one 180-day window, seven coins, many rules tried.
The last-third rows and the neighbouring settings are the guard against picking a lucky combination.

## Bar stats triangles (`bstat.js`, 2026-12-08)

The 봉 통계 triangles (signals.js `bsClusters`: piles of dark cells over several candles and rows) and the per-candle
reading of the same idea (소진: new extreme on weaker delta, 흡수: big delta on a small candle, 찐반: OI drop then a delta
flip), each against decoys of the same coin and interval, same side, same distance in ATR from the 20-bar extreme, within
+-1000 bars. Binance USD-M futures klines (taker buy) and 5-minute open interest from data.binance.vision, which the dev
container cannot reach: it was run by a temporary GitHub workflow. Liquidations have no history, so the triangles are
tested on the 델타 and OI rows.

```
node tools/backtest/bstat.js DATA_DIR BTCUSDT ETHUSDT ...      # DATA_DIR/<SYM>/{15m,1h,4h,oi}.csv
```

`results-2026-12-08-bstat.txt` (5 coins 2021-01 ~ 2026-11; OI from 2022, BTC ETH SOL): "+1 ATR before -1 ATR" within 16
bars, mark vs decoy: triangles +0.7 / +0.8 points overall, uneven across intervals (4h tops +5.5, 4h bottoms -2.2); 소진 / 찐반 within +-1; 흡수 is rare (a few hundred in six years) and flips between the halves.
No edge: the triangles ship off by default as a reading aid.

## Options expiry check (`OptFetch.java`, `OptBt.java`)

Is Deribit options data (Friday 08:00 UTC expiries, max pain, the biggest call / put strikes) useful for counter-trend
trades? Public data only: Binance 5m candles since 2020, Deribit delivery prices, and the daily traded volume of every
Friday-expiry option since 2023. Deribit has no public history of open interest per strike, so max pain and walls are
computed from cumulative traded volume; on today's live expiries that gives the same max pain as open interest (or one
strike off), with a 0.83-0.99 correlation between the two per strike.

```powershell
& $java OptFetch.java klines data 2020-01-01 BTCUSDT ETHUSDT
& $java OptFetch.java deribit data 2023-01-01 BTC ETH      # ~29,000 requests, about an hour
& $java OptFetch.java live data BTC ETH
& $java -Xmx3g OptBt.java data
```

Parts: A the move around 08:00 on expiry Fridays against Mon-Thu, B / B2 15m new extremes near expiry (B2 counts one number
per event), C round-strike pinning, D max pain pull with placebos (the same level a week later, a past-price average),
E the walls as barriers and the reaction after the first touch. `results-2026-11-30-options.txt` is the 2026-11-30 run.

## Pine oscillators as reversal entries (`PineBt.java`)

Thirteen oscillators of the Pine library (Fisher, KST, Vortex, BOP, WaveTrend, Stoch RSI, RSI, CCI, Williams %R, MFI,
TSI, CMO) with the formulas and default inputs of `pine_lib.js`, plus the app's exhaustion rule and a plain new
20-bar extreme as references. 15m / 1h / 4h bars built from the 1m CSVs; "turn up from oversold" is a long and "turn down
from overbought" a short at the signal bar's close, measured after two horizons per interval against the drift of a
random entry. One count per cluster (a repeat within the short horizon is skipped). No fees.

```powershell
& $java -Xmx4g PineBt.java data BTCUSDT ETHUSDT SOLUSDT HYPEUSDT XRPUSDT DOGEUSDT BNBUSDT ADAUSDT LINKUSDT SUIUSDT
```

`results-2026-12-01-pine.txt` is the run behind 1.49.0: no oscillator beat fees in both halves of the period; KST,
Vortex and BOP crosses did worse than a random entry as reversal signals.

## Divergences (`DivBt.java`)

BOP, CVD, Fisher and RSI divergences at a lower low / higher high than the last swing (a 3-bar pivot 5-60 bars back),
on 15m / 1h / 4h bars built from the 1m CSVs, with confirmations (the indicator already turning, the bar's delta flipping,
two or more agreeing). `results-2026-12-04-divergence.txt` is the run behind 1.50.0.

```powershell
& $java -Xmx4g DivBt.java data BTCUSDT ETHUSDT SOLUSDT HYPEUSDT XRPUSDT DOGEUSDT BNBUSDT ADAUSDT LINKUSDT SUIUSDT
```

## Every level kind, one fair test (`levels.js`, 2026-12-08)

All the levels the chart draws, tested the same way so they can be ranked: auto support / resistance, FVG, order blocks,
Fibonacci, channel sides, one-timeframe-up S/R, previous day / week high and low, day / week open, 매물대 POC and value-area
edges. Each level is counted once (first sighting, closed candles only) and paired with decoys at the same distance from the
price, same side, clear of every real level; a level with no room for a decoy is skipped on both sides.

```
node tools/backtest/levels.js btc_15m.csv btc_4h.csv btc_1d.csv btc_1w.csv 72 6 2018   # chart TF, one TF up, day, week
```

`results-2026-12-08-levels.txt` (BTC 2018-2026, 15m / 1h / 4h): order blocks +2 to +3 points (all three TFs, z about 3);
POC pauses price on the touch (+4) but bounces less (-3 to -6); S/R, FVG, Fibonacci, channels and one-TF-up S/R within
±1; previous day / week high-low and the day open -3 to -5 (broken or swept more often than decoys). An earlier version of
this script let real levels count when no decoy could be placed, which inflated S/R to +6: pairing removed it.

`VAR=1` adds the forms traders use (1.69.1): FVG of any size, displacement gaps (≥ 1 ATR), the 50 % line (CE), the far
edge, gaps of the timeframe above; Fibonacci on the big swing and on the swing running now (zigzag 3 / 5 ATR, last swing
point to the live extreme, as TradingView's auto fib) at 0.382-0.786 incl. 0.634 (golden pocket) and 0.705 (OTE), the
golden pocket alone or inside an OB / FVG; and `hit` (is the level reached at all: the "gap fill" idea). Result: on the
swing running now 0.786 held +3 to +6 points (15m / 1h / 4h, both halves) and 0.705 +2 to +3; the golden pocket, 0.5, the
big swing and the overlaps showed nothing; no FVG form moved beyond ±2, and FVG edges were reached less often than decoys.

## Turning-point indicators (`turn.js`, 2026-12-09)

The user's pane set (RSI, Fisher, futures and spot CVD, OI, volume) and candidates (funding, long/short ratio) at turning
points: BTC ETH SOL 2020-2026, 15m / 1h / 4h, each signal against decoys at the same distance and age from the 20-bar
extreme. Data: `turnbuild.js` joins data.binance.vision futures + spot klines, 5m metrics and funding into one 15m CSV per
coin (built by a temporary GitHub workflow, not committed). `results-2026-12-09-turn.txt`: everything within about +-2
points except 4h RSI divergence and 4h funding extremes (+5..+7, both halves); volume spikes and OI flushes at a new
extreme are worse than decoys. The pivot-hit column is biased (a random walk shows +3..+8), read the race columns.

## Large trades (`bigtrades.py`, 2026-12-17)

The chart's large-trade bubbles: 7 days of Binance BTC / ETH aggTrades (data.binance.vision, fetched by a temporary
GitHub workflow), merged into taker orders as the app does. Per size line: orders an hour, follow-through at 1 / 5 / 15 /
60 min, how often the price comes back to the order's level, and the share of candles carrying a bubble.
`results-2026-12-17-bigtrades.txt`: no size followed through after fees (60 min about -0.09 % net for every line, the
same as random orders), and levels came back about as often as random orders' levels. The app's 0.5 % line meant about
220 (BTC) / 170 (ETH) bubbles an hour, one on most 1-minute candles; 1.90.4 made 0.1 % the default (about 40 / 30).
The aggTrade stream itself averaged 29 (BTC) / 16 (ETH) messages a second, p99 252 / 120.

## VWAP (`vwap.py`)

Does the daily VWAP (UTC) act as a level or a trend signal? BTC and ETH spot 15m / 1h, 2018-01 to 2026-11 from
data.binance.vision. Decoys are the same line shifted by +-1 / 1.5 / 2 ATR. `results-2026-12-21-vwap.txt` (1.99.4): the VWAP
is broken more often than its shifted copies (15m bounce-minus-break +8.5 points against +12 to +31), a cross has no
follow-through (+0.025 ATR, t 1.7), and price 1-3 ATR away keeps drifting away about 0.14 ATR in 4 h, the same as a plain
average of the day. Kept as a context line, not a level.

## FVG, iFVG and EQL / EQH drawn the ICT way (`ict.py`)

Retest of `levels.js` (which counted every gap regardless of trend) the way traders mark them up: unfilled gaps of 0.3 ATR+,
first retrace to the 50 % CE, split into with-structure-and-EMA-200, against and mixed; gaps closed through and retested from
the other side (iFVG); and two equal swing lows / highs swept by a wick and closed back inside, against the same sweep of a single
swing. Binance spot 1h / 4h, 2018-01 to 2026-11, BTC + ETH and then SOL, BNB, XRP, ADA, DOGE as an out-of-sample set.
`results-2026-12-22-ict.txt`: the real gap is at or below its decoy (the same zone 1-1.5 ATR further away) on every set, a trend
filter adds nothing, the one iFVG hint (BTC + ETH 4h) vanished on the other coins, and equal-level sweeps do no better than
single ones. FVG stays out of the app (removed in 1.98.7).
