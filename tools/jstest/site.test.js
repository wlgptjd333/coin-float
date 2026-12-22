// The web version as pages.yml assembles it: the "Assemble site" step is run as written into a temporary folder, and the
// page, its scripts and the install manifest are checked.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process');
var ROOT = path.join(__dirname, '..', '..');

function assemble() {
    var yml = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'pages.yml'), 'utf8');
    var m = /- name: Assemble site\n\s+run: \|\n((?:\s{10}.*\n)+)/.exec(yml);
    assert.ok(m, 'the Assemble site step');
    var script = m[1].split('\n').map(function (l) { return l.replace(/^ {10}/, ''); }).join('\n');
    var tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cfsite-'));
    // the step runs from the checkout and writes _site there: here it writes into the temporary folder instead
    var out = path.join(tmp, '_site');
    cp.execSync('set -e\n' + script.replace(/_site/g, out), { cwd: ROOT, shell: '/bin/bash', env: Object.assign({}, process.env, { GITHUB_SHA: '0123456789abcdef' }) });
    return out;
}

test('the assembled page: web.js before chart.js, every script there, a description and the install manifest', function (t) {
    var site = assemble(), html = fs.readFileSync(path.join(site, 'index.html'), 'utf8');
    t.after(function () { fs.rmSync(path.dirname(site), { recursive: true, force: true }); });
    var srcs = []; html.replace(/<script src="([^"]+)"><\/script>/g, function (_, s) { srcs.push(s); });
    // web.js, then the chart engine, then chart.js; nothing in <head> holds back the first paint
    var w = srcs.indexOf('web.js?v=01234567'), lw = srcs.indexOf('lightweight-charts.js?v=01234567'), c = srcs.indexOf('chart.js?v=01234567');
    assert.ok(w >= 0 && lw === w + 1 && c === w + 2, 'web.js, lightweight-charts.js, chart.js in a row: ' + srcs.slice(0, 4));
    assert.ok(!/<script/.test(html.slice(0, html.indexOf('</head>'))), 'no script in <head>');
    // the page's own top bar is in the markup, so a paint before web.js runs already shows it (no jump)
    assert.match(html, /<div id="app" class="rail-closed web immersive">/);
    assert.match(html, /<style>#app\.web #exit_btn \{ display: none !important; \}<\/style>\n<\/head>/, 'the app\'s ✕ hidden from the start');
    assert.match(html, /<span id="sym_name"><\/span>/, 'no built-in coin name before web.js writes the address\'s');
    srcs.forEach(function (s) { assert.ok(fs.existsSync(path.join(site, s.split('?')[0])), s); });
    assert.match(html, /<html lang="ko">/);
    assert.match(html, /<meta name="description" content="[^"]*[가-힣][^"]*">/, 'a Korean description for search results and link previews');
    assert.match(html, /<link rel="manifest" href="manifest.webmanifest">/);
    assert.match(html, /<title>CoinFloat<\/title>/);
});

test('the install manifest: Korean, valid icon purposes, icons that exist', function (t) {
    var site = assemble();
    t.after(function () { fs.rmSync(path.dirname(site), { recursive: true, force: true }); });
    var man = JSON.parse(fs.readFileSync(path.join(site, 'manifest.webmanifest'), 'utf8'));
    assert.equal(man.lang, 'ko');
    assert.match(man.description, /[가-힣]/, 'the description in the language the manifest declares');
    assert.ok(man.icons.length >= 1);
    man.icons.forEach(function (ic) {
        assert.ok(fs.existsSync(path.join(site, ic.src)), ic.src);
        // one purpose per icon: "any maskable" makes browsers use a maskable icon as a plain one too (cropped corners)
        assert.ok(['any', 'maskable', 'monochrome'].indexOf(ic.purpose || 'any') >= 0, 'purpose ' + ic.purpose);
    });
    assert.ok(man.icons.some(function (ic) { return (ic.purpose || 'any') === 'any'; }), 'an icon for plain use');
});

test('the web page is not deployed without its web parts when chart.html changes under it', function () {
    var webPage = require('../site/page.js').webPage, html = fs.readFileSync(path.join(ROOT, 'app', 'src', 'main', 'assets', 'chart.html'), 'utf8');
    assert.throws(function () { webPage(html.replace('<div id="app" class="rail-closed">', '<div id="app">')); }, /expected exactly one/);
    assert.throws(function () { webPage(html.replace('<script src="chart.js"></script>', '<script src="chart.js"></script><script src="chart.js"></script>')); }, /expected exactly one/);
});

test('a chart.html checked out with Windows line ends makes the same page', function () {
    var webPage = require('../site/page.js').webPage, html = fs.readFileSync(path.join(ROOT, 'app', 'src', 'main', 'assets', 'chart.html'), 'utf8');
    assert.equal(webPage(html.replace(/\r?\n/g, '\r\n')), webPage(html));
});
