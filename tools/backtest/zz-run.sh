printf '%s\n' BTCUSDT ETHUSDT SOLUSDT XRPUSDT DOGEUSDT HYPEUSDT | xargs -P 4 -I{} sh -c 'node tools/backtest/liqmap.js btdata {} all > r-{}.txt 2>&1'
for s in BTCUSDT ETHUSDT SOLUSDT XRPUSDT DOGEUSDT HYPEUSDT; do cat r-$s.txt; done
