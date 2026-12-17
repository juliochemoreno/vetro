'use strict';
// Each Quick settings switch reports its own result, not another switch's (remote support used to say "Ambient autostart").
const assert = require('assert').strict;
const vm = require('vm');
const html = require('../service/dashboard.js')({});
const fn = /function winMessage\(id,on,d\)\{[\s\S]*?\n\}/.exec(html)[0];
const copy = /winCopy=\{[\s\S]*?\n\};/.exec(html)[0];
const ctx = vm.createContext({t: (s, v) => v ? s.replace(/\{(\w+)\}/g, (m, k) => String(v[k])) : s});
vm.runInContext('var ' + copy + fn, ctx);
const winMessage = vm.runInContext('winMessage', ctx), ids = Object.keys(vm.runInContext('winCopy', ctx)).filter(id => id !== 'hbbtv');
for (const id of ids) for (const on of [true, false]) {
    const m = winMessage(id, on, {changed: true});
    assert.ok(m && typeof m === 'string', id + ' has a message');
    if (id !== 'ambient') assert.doesNotMatch(m, /Ambient/, id + ' does not report Ambient');
}
assert.match(winMessage('remotesupport', true, {changed: true}), /^Samsung remote support disabled/);
assert.match(winMessage('delivery', false, {changed: true}), /^Background app delivery back on/);
assert.match(winMessage('telemetry', true, {changed: true, dns: 'saved'}), /turn on Enable DNS blocking/);
assert.match(winMessage('ambient', true, {changed: true}), /^Ambient autostart disabled/);
console.log('PASS quick-wins messages: every switch reports its own result');
