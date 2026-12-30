curl -s -m 15 "https://fapi.binance.com/futures/data/openInterestHist?symbol=BTCUSDT&period=1h&limit=3" | head -c 600; echo; date -u
node tools/backtest/zz-explore.js btdata BTCUSDT ETHUSDT HYPEUSDT
