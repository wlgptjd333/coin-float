// flow.js xSock: the sockets to Bybit, OKX, Bitget and Hyperliquid (cross-exchange books, liquidations, trades).
'use strict';
var test = require('node:test'), assert = require('node:assert/strict'), vm = require('vm');
var load = require('./load');

function FakeWS(url) { this.url = url; this.sent = []; FakeWS.all.push(this); }
FakeWS.prototype.send = function (m) { this.sent.push(m); };
FakeWS.prototype.close = function () { this.closed = true; };
function xsockCtx() {
    FakeWS.all = [];
    var src = load.read('flow.js'), a = src.indexOf('function xSock('), b = src.indexOf('// Shared multiplexed WebSocket hub', a);
    if (a < 0 || b < 0) throw new Error('marker not found in flow.js');
    var now = 1000000, timers = [], ids = 0, intervals = [];
    var ctx = {
        WebSocket: FakeWS, JSON: JSON, console: console,
        Date: { now: function () { return now; } },
        setTimeout: function (fn, ms) { var t = { fn: fn, ms: ms, id: ++ids }; timers.push(t); return t.id; },
        clearTimeout: function (id) { for (var i = timers.length; i--;) if (timers[i].id === id) timers.splice(i, 1); },
        setInterval: function (fn, ms) { var t = { fn: fn, ms: ms, on: true }; intervals.push(t); return intervals.length; },
        clearInterval: function (id) { if (intervals[id - 1]) intervals[id - 1].on = false; },
        CF: { nextDelay: function (o) { return o.delay; } }
    };
    vm.createContext(ctx);
    vm.runInContext(src.slice(a, b) + '\nthis.xSock = xSock;', ctx);
    return { ctx: ctx, timers: timers, intervals: intervals, tick: function (ms) { now += ms; intervals.forEach(function (t) { if (t.on) t.fn(); }); } };
}

test('a socket that stops answering its pings is dropped and opened again', function () {
    var x = xsockCtx(), states = [];
    var s = x.ctx.xSock('wss://ws.okx.com/ws/v5/public', function (ws) { ws.send('sub'); }, function () {}, 'ping', 25000, function (st) { states.push(st); });
    var ws = FakeWS.all[0]; ws.onopen();
    x.tick(25000); ws.onmessage({ data: 'pong' });                    // answered
    x.tick(25000); x.tick(25000);                                     // two pings with no answer: still within 2.5
    assert.equal(ws.closed, undefined);
    x.tick(25000);                                                    // 75 s of silence
    assert.equal(ws.closed, true); assert.equal(s.ws, null);
    assert.deepEqual(states, ['wait', 'retry']);
    assert.equal(x.timers.length, 1); x.timers.shift().fn();               // the reconnect
    var ws2 = FakeWS.all[1]; assert.ok(ws2); ws2.onopen();
    assert.deepEqual(ws2.sent, ['sub']);
    ws.onclose();                                                     // the dead socket's close, long after
    assert.equal(s.ws, ws2, 'a late close of the old socket leaves the new one alone');
    assert.equal(x.timers.length, 0, 'and schedules no second reconnect');
});

test('messages from the dropped socket are ignored; close() stops for good', function () {
    var x = xsockCtx(), got = [];
    var s = x.ctx.xSock('wss://a', function () {}, function (m) { got.push(m); }, 'ping', 20000, function () {});
    var ws = FakeWS.all[0]; ws.onopen();
    x.tick(60000);
    x.timers.shift().fn(); FakeWS.all[1].onopen();
    ws.onmessage({ data: '{"old":1}' }); FakeWS.all[1].onmessage({ data: '{"new":1}' });
    assert.deepEqual(got, [{ new: 1 }]);
    s.close(); FakeWS.all[1].onclose();
    assert.equal(x.timers.length, 0);
});

test('an attempt that never opens is given up and made again', function () {
    var x = xsockCtx(), states = [];
    var s = x.ctx.xSock('wss://a', function () {}, function () {}, 'ping', 20000, function (st) { states.push(st); });
    assert.equal(x.timers.length, 1); x.timers.shift().fn();          // the time limit
    assert.equal(FakeWS.all[0].closed, true); assert.equal(s.ws, null); assert.deepEqual(states, ['retry']);
    x.timers.shift().fn();                                            // the reconnect
    assert.equal(s.ws, FakeWS.all[1]); s.ws.onopen();
    assert.equal(x.timers.length, 0, 'open: no limit left running');
});
