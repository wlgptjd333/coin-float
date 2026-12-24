// The web version's index.html, made from the app's chart.html. pages.yml runs this when it assembles the site, and the
// browser tests (tools/e2e/harness.js) and the preview (tools/preview/Serve.java) serve the page it makes, so they show what is deployed.
//   node tools/site/page.js app/src/main/assets/chart.html > _site/index.html
//
// - web.js (coin search, address bar, tab title; it stands in for the app) goes right before chart.js.
// - The page's own top bar is in the markup (#app.web.immersive, the app's ✕ hidden), so the first paint already has it:
//   web.js used to add it as it ran, and a paint that came before (a slow phone, a busy computer) showed the app's bar
//   first, and the buttons and the chart jumped.
// - lightweight-charts.js (about 200 KB) moves from <head> to just before chart.js, after web.js: in <head> it held back
//   the first paint and web.js (whose early request for the first candles then went out later).
'use strict';
var LWC = '<script src="lightweight-charts.js"></script>';

function webPage(html) {
    // a checkout with Windows line ends (git's autocrlf on the user's PC, where the preview runs): the steps below look for
    // "\n" between tags, found nothing and threw, and the preview fell back to a page unlike the deployed one
    html = String(html).replace(/\r\n/g, '\n');
    var steps = [
        ['<title>CoinFloat Chart</title>', '<title>CoinFloat</title>\n' +
            '<meta name="description" content="코인 선물 차트와 지표, 알람. 거래소 계정 없이 바로 써요.">\n' +
            '<link rel="manifest" href="manifest.webmanifest">\n<link rel="icon" href="icon.svg">\n' +
            '<link rel="apple-touch-icon" href="apple-touch-icon.png">\n' +
            '<meta name="theme-color" content="#131722">'],
        [LWC + '\n</head>', '<style>#app.web #exit_btn { display: none !important; }</style>\n</head>'],
        ['<div id="app" class="rail-closed">', '<div id="app" class="rail-closed web immersive">'],
        // the coin's name is web.js's to write (the address's coin, else the last one): a paint before it ran showed BTCUSDT
        ['<span id="sym_name">BTCUSDT</span>', '<span id="sym_name"></span>'],
        ['<script src="chart.js"></script>', '<script src="web.js"></script>\n' + LWC + '\n<script src="chart.js"></script>']
    ];
    steps.forEach(function (s) {
        var i = html.indexOf(s[0]);
        // chart.html changed under this file: fail the build rather than deploy a page without its web parts
        if (i < 0 || html.indexOf(s[0], i + 1) >= 0) throw new Error('chart.html: expected exactly one ' + JSON.stringify(s[0]));
        html = html.slice(0, i) + s[1] + html.slice(i + s[0].length);
    });
    return html;
}

// Script addresses carry their file's content hash (?v=<10 hex>): a changed script gets a new address, so a browser never
// mixes a cached old script with a new page. They used to carry the deploy's commit (?v=<sha>), so every deploy (several a
// day) made every visitor download all of them again, lightweight-charts.js (about 200 KB) and chart.js included, though
// most had not changed. dir: the folder the site's scripts are in; a script that is not there fails the build.
function stampScripts(html, dir) {
    var fs = require('fs'), path = require('path'), crypto = require('crypto');
    return html.replace(/<script src="([a-z_-]+\.js)"><\/script>/g, function (_, f) {
        var h = crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, f))).digest('hex').slice(0, 10);
        return '<script src="' + f + '?v=' + h + '"></script>';
    });
}

module.exports = { webPage: webPage, stampScripts: stampScripts };

// node tools/site/page.js chart.html [site folder: stamp the scripts with their content hash]
if (require.main === module) {
    var page = webPage(require('fs').readFileSync(process.argv[2], 'utf8'));
    process.stdout.write(process.argv[3] ? stampScripts(page, process.argv[3]) : page);
}
