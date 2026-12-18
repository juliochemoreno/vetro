'use strict';
// The TV's Picture mode card for a custom launcher, on the service side: what is read from Samsung's AV daemon, the card it makes, and
// the two routes (text, always answered).
const assert = require('assert').strict, fs = require('fs'), os = require('os'), path = require('path');
const { Dock, pictureCard, pictureGroupAnswers, PICTURE_CANDIDATES } = require('../service/dock.js');
const { PluginHost } = require('../service/plugin-host.js');
const launcher = require('../service/plugin-launcher.js');

function res() { const r = { code: 0, head: null, body: null, headersSent: false, setHeader() {}, writeHead(c, h) { r.code = c; r.head = h; r.headersSent = true; }, end(b) { r.body = b; } }; return r; }
function json(r, obj, code) { r.code = code || 200; r.headersSent = true; r.body = obj; }
const sleep = ms => new Promise(r => setTimeout(r, ms));
const keepAlive = setInterval(() => {}, 1000);
const answersFor = offered => PICTURE_CANDIDATES.map(id => offered.includes(id) ? 1 : 2);
const group = offered => '   array [\n' + answersFor(offered).map(v => '      int32 ' + v + '\n').join('') + '   ]\n   int32 0\n';

function fixture(tv) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vetro-tvcard-'));
    tv.scripts = [];
    const execute = async function (cmd) {
        tv.scripts.push(cmd);
        if (cmd.includes('SetPictureMode')) { if (tv.setWorks !== false) tv.mode = parseInt(/SetPictureMode ii (\d+) 1/.exec(cmd)[1], 10); return { exit_code: 0, stdout: 'i 0\n' }; }
        if (cmd.includes('CheckPictureModeByGroup')) return { exit_code: 0, stdout: (tv.stuck ? 'x' : 'ii ' + tv.mode + ' 0') + '\n__GROUP__\n' + (tv.noGroup ? 'x\n' : group(tv.offered)) };
        if (cmd.includes('CheckPictureModeByMode')) return { exit_code: 0, stdout: answersFor(tv.offered).map(v => 'i ' + v).join('\n') + '\n' };
        return { exit_code: 0, stdout: '' };
    };
    const dock = new Dock({ execute, dir: path.join(tmpDir, 'dock'), stateFile: path.join(tmpDir, 'state.json'), appsFile: path.join(tmpDir, 'apps.tsv'), port: 8099 });
    const host = new PluginHost({ dir: path.join(tmpDir, 'p'), external: false, stableMs: 10,
        services: { agentConnected: () => true, json, readJson: (req, r, cb) => cb(JSON.parse(req.body)) } });
    host.register(launcher.definition(dock, { tickMs: 1000 }));
    host.start();
    return { dock, host, tv };
}
const call = async (f, method, url) => { const r = res(); f.host.handle({ method, url, headers: {} }, r, url.split('?')[0], json); for (let i = 0; i < 50 && r.body === null; i++) await sleep(5); return r; };

(async function () {
    // the group call's answer: one number per candidate, only when it ended with 0 and gave them all
    assert.deepEqual(pictureGroupAnswers(group([65536, 65537])), answersFor([65536, 65537]));
    assert.equal(pictureGroupAnswers('x\n'), null);
    assert.equal(pictureGroupAnswers('array [ int32 1 int32 2 ] int32 0'), null, 'too few answers');
    assert.equal(pictureGroupAnswers(group([65536]).replace(/int32 0\n$/, 'int32 -1\n')), null, 'the daemon refused');

    // the card: offered modes in Samsung's order, one row per name, the current one ticked
    let card = pictureCard('ii 65538 0', answersFor([65536, 65537, 65552, 65538]));
    assert.deepEqual(card.rows.map(r => r.label + (r.ticked ? '*' : '')), ['Dynamic', 'Standard', 'Eco', 'Movie*']);
    assert.equal(card.rows[3].id, '65538');
    assert.equal(card.choosable, true);
    // an HDR variant shares its mode's row
    card = pictureCard('ii 393216 0', answersFor([65537, 393216, 65538]));
    assert.deepEqual(card.rows.map(r => r.label + (r.ticked ? '*' : '')), ['Standard*', 'Movie']);
    // Samsung's Home picture and a mode with no name: nothing ticked, still choosable
    assert.equal(pictureCard('ii 327705 0', answersFor([65537, 65538])).choosable, true);
    card = pictureCard('ii 327719 0', answersFor([65537, 65538]));
    assert.equal(card.choosable, true);
    assert.equal(card.rows.some(r => r.ticked), false);
    // Game: only that mode, to be changed in Samsung's menu
    card = pictureCard('ii 65547 0', answersFor([65537, 65538]));
    assert.deepEqual(card.rows.map(r => r.label), ['Game']);
    assert.equal(card.choosable, false);
    assert.equal(card.note, "Set in Samsung's menu");
    // nothing read, or nothing offered
    assert.equal(pictureCard('x', answersFor([65537])).ok, false);
    assert.equal(pictureCard('ii 65537 5', answersFor([65537])).ok, false, 'the read failed');
    assert.equal(pictureCard('ii 65537 0', answersFor([])).ok, false);

    // the routes
    const tv = { mode: 65537, offered: [65536, 65537, 65552, 65538] }, f = fixture(tv);
    let r = await call(f, 'GET', '/plugins/launcher/api/tv-card?card=picture');
    assert.equal(r.code, 200);
    assert.equal(r.body, 'status\tok\nchoosable\t1\nrow\t65536\tDynamic\t\t0\nrow\t65537\tStandard\t\t1\nrow\t65552\tEco\t\t0\nrow\t65538\tMovie\t\t0\n');
    r = await call(f, 'POST', '/plugins/launcher/api/tv-card-select?card=picture&row=65538');
    assert.match(r.body, /^status\tok\nresult\tok\nchoosable\t1\n/);
    assert.match(r.body, /row\t65538\tMovie\t\t1\n/);
    assert.ok(tv.scripts.some(c => / SetPictureMode ii 65538 1$/.test(c)));
    // a mode the TV did not take: the card as it is, and "fail"
    tv.setWorks = false;
    r = await call(f, 'POST', '/plugins/launcher/api/tv-card-select?card=picture&row=65536');
    assert.match(r.body, /^status\tok\nresult\tfail\nnote\tIt did not work\n/);
    assert.match(r.body, /row\t65538\tMovie\t\t1\n/);
    // nothing but a candidate's id reaches the shell
    const before = tv.scripts.filter(c => c.includes('SetPictureMode')).length;
    for (const row of ['65547', '1', '65538;reboot', '65538 1; reboot', '', '-65538', '$(reboot)']) {
        r = await call(f, 'POST', '/plugins/launcher/api/tv-card-select?card=picture&row=' + encodeURIComponent(row));
        assert.match(r.body, /result\tfail\n/, row);
    }
    assert.equal(tv.scripts.filter(c => c.includes('SetPictureMode')).length, before);
    assert.equal(tv.scripts.some(c => c.includes('reboot')), false);
    // another card name
    r = await call(f, 'GET', '/plugins/launcher/api/tv-card?card=sleep');
    assert.equal(r.body, 'status\tunavailable\nnote\tUnknown card\nchoosable\t0\n');
    r = await call(f, 'POST', '/plugins/launcher/api/tv-card-select?card=audio&row=65538');
    assert.match(r.body, /^status\tunavailable\nresult\tfail\n/);
    // an older TV refuses the group call: each mode is asked on its own
    tv.noGroup = true;
    r = await call(f, 'GET', '/plugins/launcher/api/tv-card?card=picture');
    assert.match(r.body, /row\t65538\tMovie\t\t1\n/);
    // the daemon is stuck
    tv.stuck = true;
    r = await call(f, 'GET', '/plugins/launcher/api/tv-card?card=picture');
    assert.equal(r.body, 'status\tunavailable\nnote\tNot available\nchoosable\t0\n');
    f.host.stop();

    // more cards while a custom launcher is on: it draws them its own way, so Vetro's four do not bind it
    const five = ['tasks', 'audio', 'picture', 'sleep', 'shard:match-alerts'];
    assert.equal(f.dock.maxCards({ customApp: null }), 4);
    assert.equal(f.dock.maxCards({ customApp: 'Some.App' }), 6);
    f.dock.cardShards = () => ({ 'shard:match-alerts': 'Desporto' });
    await assert.rejects(f.dock.setCards(five), /At most 4 cards/);
    f.dock.patchState({ customApp: 'Some.App' });
    f.dock.refreshOr = function (fn) { fn(); return Promise.resolve(); };
    await f.dock.setCards(five);
    assert.deepEqual(f.dock.readState().cards, five, 'all five are kept');
    assert.equal(f.dock.cardsArg(f.dock.readState()), 'tasks,audio,picture,sleep', "Vetro's own launcher would still be started with four");
    await assert.rejects(f.dock.setCards(five.concat(['shard:a-b', 'shard:c-d'])), /Unknown card|At most 6 cards/);

    clearInterval(keepAlive);
    console.log('dock-tv-card: ok');
})().catch(e => { console.error(e); process.exit(1); });
