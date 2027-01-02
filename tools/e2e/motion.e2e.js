// How sheets, switches and small floating pieces move: they pass through in-between positions, everything else already
// sees the end state, and nothing is left behind or left running.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { open } = require('./harness');

// runs act() in the page, then the value of read() on every frame for ms
const film = (page, act, read, ms = 420) => page.evaluate(([a, r, t]) => new Promise(ok => {
  const read = eval(r), out = [], t0 = performance.now(); eval(a)();
  requestAnimationFrame(function f() { out.push(read()); if (performance.now() - t0 < t) requestAnimationFrame(f); else ok(out); });
}), [act.toString(), read.toString(), ms]);
const top = () => Math.round(document.querySelector('#sheet_grip').getBoundingClientRect().top);
const between = (vals, a, b) => vals.filter(v => v > Math.min(a, b) + 2 && v < Math.max(a, b) - 2).length;
const still = page => page.evaluate(() => ({
  cls: document.querySelector('#sheet_bg').className, disp: getComputedStyle(document.querySelector('#sheet_bg')).display,
  h: document.querySelector('#sheet').style.height, runs: document.querySelector('#sheet_bg').getAnimations({ subtree: true }).length
}));

test('sheet slides in and out, closing is immediate for everything else', async () => {
  const { browser, page, errors } = await open({ app: true, iv: '15m', mobile: true });
  try {
    const H = await page.evaluate(() => innerHeight);
    const up = await film(page, () => window.__cf.openSettings('chart'), top);
    const rest = up[up.length - 1];
    assert.ok(between(up, rest, H) >= 4, 'opens through in-between positions: ' + up.join());
    assert.ok(up.every((v, i) => !i || v <= up[i - 1] + 1), 'only upwards: ' + up.join());

    const down = await film(page, () => { CF.closeSheet(); window.__shown = document.querySelector('#sheet_bg').classList.contains('show'); }, top);
    assert.strictEqual(await page.evaluate(() => window.__shown), false, 'closed at once for the rest of the page');
    assert.ok(between(down, rest, H) >= 3, 'closes through in-between positions: ' + down.join());
    assert.deepStrictEqual(await still(page), { cls: '', disp: 'none', h: '', runs: 0 });

    // reopened half way out: it turns round and stays
    await page.evaluate(() => { window.__cf.openSettings('chart'); });
    await page.waitForTimeout(400);
    await page.evaluate(() => CF.closeSheet());
    await page.waitForTimeout(90);
    const again = await film(page, () => window.__cf.openSettings('chart'), top);
    assert.strictEqual(again[again.length - 1], rest);
    assert.ok((await still(page)).cls.includes('show') && !(await still(page)).cls.includes('closing'));

    // closed and another one opened in the same turn: no trip to the bottom and back
    const swap = await film(page, () => { CF.closeSheet(); window.__cf.openSettings('vol'); }, top);
    assert.ok(Math.max(...swap) < H - 60, 'stays up: ' + swap.join());
    assert.strictEqual((await still(page)).runs, 0);
    assert.deepStrictEqual(errors, []);
  } finally { await browser.close(); }
});

test('switch slides although its row is built again; toast fades out; grip flick closes', async () => {
  const { browser, page, errors } = await open({ app: true, iv: '15m', mobile: true });
  try {
    await page.evaluate(() => window.__cf.openSettings('chart')); await page.waitForTimeout(400);
    const head = await page.evaluate(() => {
      const r = [...document.querySelectorAll('#sheet .fld')].find(x => x.querySelector('.switch')); r.scrollIntoView({ block: 'center' });
      return r.querySelector('.top span').textContent;
    });
    await page.evaluate(h => { window.__h = h; }, head);
    const knob = () => { const r = [...document.querySelectorAll('#sheet .fld')].find(x => x.querySelector('.top span').textContent === window.__h); return new DOMMatrix(getComputedStyle(r.querySelector('.switch'), '::after').transform).m41; };
    for (let i = 0; i < 2; i++) {                                       // over and back
      const xs = await film(page, () => [...document.querySelectorAll('#sheet .fld')].find(x => x.querySelector('.top span').textContent === window.__h).querySelector('.switch').click(), knob);
      assert.ok(xs.filter(x => x > 0.5 && x < 17.5).length >= 3, 'knob passes through: ' + xs.join());
    }

    const op = await film(page, () => { CF.toast('확인'); setTimeout(() => { document.querySelector('#toast').className = ''; }, 300); }, () => +getComputedStyle(document.querySelector('#toast')).opacity, 600);
    assert.ok(op.slice(op.lastIndexOf(Math.max(...op))).filter(v => v > 0.02 && v < 0.98).length >= 2, 'fades out: ' + op.join());
    assert.strictEqual(await page.$eval('#toast', e => getComputedStyle(e).visibility), 'hidden');

    const g = await page.$eval('#sheet_grip', e => { const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + 10 }; });
    await page.mouse.move(g.x, g.y); await page.mouse.down();
    for (let i = 1; i <= 5; i++) await page.mouse.move(g.x, g.y + i * 24);
    await page.mouse.up(); await page.waitForTimeout(400);
    assert.deepStrictEqual(await still(page), { cls: '', disp: 'none', h: '', runs: 0 });
    assert.strictEqual(await page.evaluate(() => localStorage.getItem('cf.sheetH')), null, 'a flick is not a new height');
    assert.deepStrictEqual(errors, []);
  } finally { await browser.close(); }
});

test('the sheet follows a finger on its title strip (touch: the browser does not take it for a scroll)', async () => {
  const { browser, page, ctx, errors } = await open({ app: true, iv: '15m', mobile: true });
  try {
    await page.evaluate(() => window.__cf.openSettings('chart')); await page.waitForTimeout(450);
    const h3 = await page.$eval('#sheet > h3', e => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    const height = () => page.$eval('#sheet', e => e.getBoundingClientRect().height);
    const cdp = await ctx.newCDPSession(page), h0 = await height();
    const touch = (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: h3.x, y }] });
    await touch('touchStart', h3.y);
    for (let i = 1; i <= 12; i++) { await touch('touchMove', h3.y - i * 10); await page.waitForTimeout(16); }
    const held = await height();
    assert.ok(held > h0 + 90, 'taller under the finger: ' + h0 + ' → ' + held);
    await touch('touchEnd'); await page.waitForTimeout(400);
    assert.ok(Math.abs(await height() - held) < 4, 'and it stays');
    assert.deepStrictEqual(errors, []);
  } finally { await browser.close(); }
});
