// Settings sync: which localStorage keys travel between devices.
'use strict';
var test = require('node:test'), assert = require('node:assert/strict');
var fs = require('fs'), path = require('path');
var load = require('./load');

// Every "cf." key the chart scripts write, sorted into what syncs and what stays on the device. A key that is in neither
// list fails the last test: decide which it is (see HANDOFF.md, "동기화에 새 저장 키를 추가할 때") and add it here, and to
// DEVICE_KEYS in sync.js if it changes often or belongs to one device.
var SYNCED = ['alertProfileInitV129', 'alertProfiles', 'alertsDev', 'liqCountV200', 'defaultsV200', 'resetAt', 'cfg', 'cfgTpl', 'cfgTplCur', 'compare', 'compareCol', 'curAlertProfile', 'vpInkV199165', 'vpInkAdvV199165',
    'curIndProfile', 'dr.', 'drHidden', 'drTpl', 'ind', 'indFav', 'indHidden', 'indProfileInitV129', 'indSets', 'ivFav', 'magnet',
    'paneLay', 'theses', 'type', 'watch', 'web.fav'];
var DEVICE = ['barSpacing', 'domShut', 'domTab', 'heatIdx', 'indPrev', 'indTab', 'interval', 'legendOpen', 'liq.', 'liq.idx', 'liq.m.', 'noSpot',
    'ofBin', 'ofTicks', 'priceView', 'rail', 'railCur', 'sheetH', 'web.last', 'web.sort'];

function J(v) { return JSON.stringify(v); }

test('the automatic sync leaves out device keys', function () {
    var s = load.sync({ 'cf.ind': J({ ma: true }), 'cf.interval': J('1h'), 'cf.barSpacing': J(6), 'cf.liq.BTCUSDT': J([1, 2]),
        'cf.liq.m.BTCUSDT': J({}), 'cf.dr.BTCUSDT': J([{ t: 'hline' }]), 'cf.web.last': J('ETHUSDT'), 'other': 'x' });
    var out = s.api.collectSync();
    assert.deepEqual(Object.keys(out.ls), ['dr.BTCUSDT', 'ind']);
    assert.equal(out.kind, 'coinfloat-settings');
});

test('the synced keys come out in a stable order, so an unchanged state compares equal', function () {
    var a = load.sync({ 'cf.theses': J('x'), 'cf.cfg': J({}), 'cf.ind': J({}) }).api.collectSync();
    var b = load.sync({ 'cf.ind': J({}), 'cf.theses': J('x'), 'cf.cfg': J({}) }).api.collectSync();
    assert.equal(J(a), J(b));
});

test('applying a sync keeps this device\'s keys and replaces the rest', function () {
    var s = load.sync({ 'cf.ind': J({ old: 1 }), 'cf.cfg': J({ gone: 1 }), 'cf.interval': J('5m'), 'cf.liq.ETHUSDT': J([9]), 'cf.alertsDev': J({ rules: [], history: [7], enabled: false }) });
    s.api.applySync({ kind: 'coinfloat-settings', v: 1, ls: { ind: { new: 1 }, interval: '1d', theses: 'p' }, alerts: [{ id: 1 }] });
    assert.equal(s.store['cf.ind'], J({ new: 1 }));
    assert.equal(s.store['cf.cfg'], undefined, 'a setting the other device no longer has is removed');
    assert.equal(s.store['cf.interval'], J('5m'), 'the interval stays this device\'s');
    assert.equal(s.store['cf.liq.ETHUSDT'], J([9]));
    assert.equal(s.store['cf.theses'], J('p'));
    assert.deepEqual(JSON.parse(s.store['cf.alertsDev']), { rules: [{ id: 1 }], history: [7], enabled: false }, 'alert history and the all-alerts switch stay');
    assert.equal(s.reloads, 1);
});

test('a file from a newer version or another app is refused', function () {
    var s = load.sync({});
    assert.throws(function () { s.api.applySync({ kind: 'coinfloat-settings', v: 99, ls: {} }); });
    assert.throws(function () { s.api.applySync({ kind: 'something', v: 1, ls: {} }); });
    assert.equal(s.reloads, 0);
});

test('the device list here matches sync.js', function () {
    var s = load.sync({});
    DEVICE.forEach(function (k) {
        var name = /\.$/.test(k) ? k + 'X' : k;
        s.store['cf.' + name] = J(1);
    });
    SYNCED.forEach(function (k) { s.store['cf.' + (/\.$/.test(k) ? k + 'X' : k)] = J(1); });
    var kept = Object.keys(s.api.collectSync().ls).map(function (k) { return k === 'dr.X' ? 'dr.' : k; }).sort();
    assert.deepEqual(kept, SYNCED.filter(function (k) { return k !== 'alertsDev'; }).sort(), 'synced keys');
});

test('every storage key in the scripts is listed as synced or device-only', function () {
    var files = fs.readdirSync(load.ASSETS).filter(function (f) { return /\.js$/.test(f) && !/^lightweight-charts\.js$/.test(f); })
        .map(function (f) { return path.join(load.ASSETS, f); }).concat([path.join(__dirname, '..', '..', 'web', 'web.js')]);
    var src = files.map(function (f) { return fs.readFileSync(f, 'utf8'); }).join('\n'), found = {};
    var re = /LS\.(?:set|get)\(\s*'([^']+)'|'cf\.([A-Za-z0-9_.]+)'|HEAT_IDX = '([^']+)'|mkey = '([^']+)'/g, m;
    while ((m = re.exec(src))) found[m[1] || m[2] || m[3] || m[4]] = 1;
    found['liq.'] = 1;                                              // liqKey() builds "liq.<coin>"
    var known = SYNCED.concat(DEVICE), missing = Object.keys(found).filter(function (k) { return known.indexOf(k) < 0; });
    assert.deepEqual(missing, [], 'new storage keys: decide whether each syncs (see the comment at the top of this file)');
});

test('a backup file from before a default changed gets the new default at the next start; a newer file keeps its choice', function () {
    // made before 1.99.15 / 1.99.20: no flags for those changes, the old defaults stored (here in a profile too)
    var old = { kind: 'coinfloat-settings', v: 1, at: '2026-12-01T10:00:00Z', from: 'app', ls: { cfg: { liqmap: { count: 6 } }, indSets: [{ name: 'A', cfg: { liqmap: { count: 6 } } }] }, alerts: [] };
    var s = load.sync({ 'cf.liqCountV200': J(true), 'cf.defaultsV200': J(true), 'cf.indProfileInitV129': J(true) });
    s.api.importText(J(old));
    assert.equal(s.reloads, 1);
    assert.equal(s.store['cf.liqCountV200'], undefined, 'the change is still to be made on these settings');
    assert.equal(s.store['cf.defaultsV200'], undefined);
    assert.equal(s.store['cf.indProfileInitV129'], 'true', 'not a first run: no default profile over the file');
    assert.equal(s.store['cf.alertProfileInitV129'], 'true');
    // a file made after: its flags come with it, and the count chosen after the change stays
    var now = { kind: 'coinfloat-settings', v: 1, ls: { cfg: { liqmap: { count: 6 } }, liqCountV200: true, defaultsV200: true, indProfileInitV129: true }, alerts: [] };
    s.api.importText(J(now));
    assert.equal(s.store['cf.liqCountV200'], 'true');
    assert.equal(s.store['cf.defaultsV200'], 'true');
});
