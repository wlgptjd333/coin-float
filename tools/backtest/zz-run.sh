curl -s -m 15 "https://fapi.binance.com/futures/data/openInterestHist?symbol=BTCUSDT&period=1h&limit=3" | head -c 600; echo; date -u
for s in BTCUSDT ETHUSDT HYPEUSDT; do node tools/backtest/zz-explore.js btdata $s > ex-$s.txt 2>&1 & done
for s in BTCUSDT ETHUSDT SOLUSDT; do node tools/backtest/zz-eval.js btdata $s tools/backtest/zz-conf.json 2 > ev-$s.txt 2>&1 & done
wait
for s in XRPUSDT DOGEUSDT HYPEUSDT; do node tools/backtest/zz-eval.js btdata $s tools/backtest/zz-conf.json 2 > ev-$s.txt 2>&1 & done
wait
cat ex-*.txt ev-*.txt; date -u
