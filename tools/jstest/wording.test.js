// The writing rules of AGENTS.md, checked on the chart's sources: no explanation in brackets outside a setting label's
// "name (detail)", choices without brackets. alerts.js keeps its own wording tests.
'use strict';
var test = require('node:test');
var assert = require('node:assert');
var fs = require('fs'), path = require('path');
var load = require('./load');

var ASSETS = path.join(__dirname, '..', '..', 'app', 'src', 'main', 'assets');
var FILES = fs.readdirSync(ASSETS).filter(function (f) { return /\.js$/.test(f) && f !== 'lightweight-charts.js' && f !== 'alerts.js'; });
var KO = /[가-힣]/;

// every '...' literal of a source, with the line it starts on
function literals(src) {
    var out = [], re = /'((?:[^'\\\n]|\\.)*)'/g, m;
    while ((m = re.exec(src))) out.push({ s: m[1], line: src.slice(0, m.index).split('\n').length });
    return out;
}
// the labels of every `opts: [[value, 'label'], ...]` of a settings schema
function optLabels(src) {
    var out = [], re = /opts:\s*\[/g, m;
    while ((m = re.exec(src))) {
        var i = m.index + m[0].length - 1, d = 0, j = i;
        for (; j < src.length; j++) { if (src[j] === '[') d++; else if (src[j] === ']' && !--d) break; }
        var body = src.slice(i, j + 1), r = /\[\s*[^,[\]]+,\s*'([^']*)'/g, x;
        while ((x = r.exec(body))) out.push(x[1]);
    }
    return out;
}

test('choices (segmented buttons) carry no brackets', function () {
    FILES.forEach(function (f) {
        optLabels(load.read(f)).forEach(function (l) { assert.ok(!/[()]/.test(l), f + ': choice "' + l + '"'); });
    });
});

test('messages, notes, hints, buttons and placeholders carry no explanation in brackets', function () {
    // only what a person reads as a sentence or a button: toasts, notes, hints, button text, placeholders
    var call = /(?:toast|noteRow|showHint|CF\.toast)\(\s*'([^']*)'/g, prop = /(?:textContent|placeholder)\s*=\s*'([^']*)'/g, attr = /placeholder="([^"]*)"/g;
    FILES.concat(['chart.html']).forEach(function (f) {
        var src = load.read(f);
        [call, prop, attr].forEach(function (re) {
            re.lastIndex = 0; var m;
            while ((m = re.exec(src))) if (KO.test(m[1]) && m[1].indexOf("'") < 0) assert.ok(!/\(/.test(m[1]), f + ': "' + m[1] + '"');
        });
    });
});

test('texts that explained themselves in brackets stay without them', function () {
    var all = FILES.map(function (f) { return load.read(f); }).join('\n') + load.read('chart.html');
    ['↶로 되돌릴 수 있어요', '(파일로 옮겨 주세요)', '롱숏 비율 (최근 30일만)', '(매수 − 매도)', '(평균, 되돌린 방향 기준)', 'OTE (ICT)', '(중심 0.705)', '이름 (예:', '(달러 환산)']
        .forEach(function (t) { assert.ok(all.indexOf(t) < 0, t); });
});

test('a setting label "name (detail)" puts the detail on its own small line in the drawing sheets too', function () {
    var sh = load.read('chart_sheets.js'), dr = load.read('chart_drsheet.js');
    assert.match(sh, /function fldRow\(label, right\) \{[^}]*labelHtml\(label\)/, 'fldRow (switches, colours)');
    assert.match(sh, /labelHtml: labelHtml/, 'shared with chart_drsheet.js');
    // every row builder of the drawing sheet writes its label through labelHtml, never raw
    assert.deepEqual(dr.match(/<span>' \+ label \+ '/g) || [], []);
    assert.equal((dr.match(/<span>' \+ labelHtml\(label\) \+ '/g) || []).length, 4, 'segRow, rangeRow, numRow, anchorRows');
    var vm = require('vm'), ctx = {};
    vm.runInNewContext(sh.slice(sh.indexOf('function labelHtml('), sh.indexOf('\n', sh.indexOf('function labelHtml('))) + '\nthis.f = labelHtml;', ctx);
    assert.equal(ctx.f('추세선 (두 점 연결)'), '추세선<small>두 점 연결</small>');
    assert.equal(ctx.f('가운데 선'), '가운데 선');
});

test('the app asks in one voice: "~해 주세요", never "~하세요" or "~합니다"', function () {
    FILES.forEach(function (f) {
        var src = load.read(f);
        // pro.js aiText builds the prompt pasted into an AI chat: it speaks to that AI, not to the person
        if (f === 'pro.js') src = src.slice(0, src.indexOf('function aiText(')) + src.slice(src.indexOf('function copyAi('));
        literals(src).forEach(function (l) {
            if (!KO.test(l.s)) return;
            var s = l.s.replace(/그려 보세요/g, '');            // "try drawing", not an order
            assert.ok(!/[가-힣](?<!주)세요/.test(s), f + ':' + l.line + ' "' + l.s + '"');
            assert.ok(!/(니다|십시오)(?![가-힣])/.test(s), f + ':' + l.line + ' "' + l.s + '"');
        });
    });
});

test('no judgement words in settings or messages: 추천, 권장, 검증된', function () {
    FILES.forEach(function (f) {
        var src = load.read(f);
        if (f === 'pro.js') src = src.slice(0, src.indexOf('function aiText(')) + src.slice(src.indexOf('function copyAi('));
        literals(src).forEach(function (l) {
            if (KO.test(l.s)) assert.ok(!/추천|권장|검증된/.test(l.s), f + ':' + l.line + ' "' + l.s + '"');
        });
    });
});

// ---- reading scale: nothing in a sheet under 13px (chart.html "reading scale") -------------------------------------------
// the last font size chart.html gives each selector (a later rule for the same selector wins, as in the browser)
function lastSizes() {
    var html = load.read('chart.html'), css = html.slice(html.indexOf('<style>'), html.indexOf('</style>')).replace(/\/\*[\s\S]*?\*\//g, '');
    var out = {}, re = /([^{}]+)\{([^{}]*)\}/g, m;
    while ((m = re.exec(css))) {
        var px = null, fs = /(?:^|;)\s*font-size:\s*([\d.]+)px/.exec(m[2]), sh = /(?:^|;)\s*font:\s*([\d.]+)px/.exec(m[2]);
        if (fs) px = +fs[1]; else if (sh) px = +sh[1];
        if (px == null) continue;
        m[1].split(',').forEach(function (s) { s = s.trim().replace(/\s+/g, ' '); if (s && s[0] !== '@') out[s] = px; });
    }
    return out;
}
// what a sheet shows: its rows, notes, choices, menus, the brief, the wiki, the footprint table, the drawing point rows
var SHEET = /(^|[ >])(#sheet|\.row-opt|\.fld|\.note|\.sec|\.seg|\.tag|\.hex|\.lbl2|\.tval|\.tstep|\.tplmenu|\.tplbox|\.tplrow|\.advb|\.thmore|\.thcard|\.bf-|\.edge-|\.help|\.fpi|\.dtabs|\.isearch|\.ind-tabs|\.reset|\.drow|\.ln|\.wl)/;
// on the chart, not in a sheet: these keep the chart's own small type
var CHART = /#(dr_bar|wside|wstrip|flowpanel|legend|replay_bar|rail|rail_fly|at_body|mstrip|topbar|scale_btns)\b/;

test('nothing in a sheet is set under 13px; toasts and drawing hints are 13px too', function () {
    var sz = lastSizes(), low = [];
    Object.keys(sz).forEach(function (s) { if (SHEET.test(s) && !CHART.test(s) && sz[s] < 13) low.push(s + ' ' + sz[s] + 'px'); });
    assert.deepEqual(low, []);
    ['#toast', '#toast button', '#hint'].forEach(function (s) { assert.ok(sz[s] >= 13, s + ' ' + sz[s]); });
    assert.ok(sz['#sheet h3'] === 20 && sz['.row-opt'] === 16, 'title 20, body 16');
});
