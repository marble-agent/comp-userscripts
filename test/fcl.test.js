'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

class Element {
    attrs = new Map();
    children = [];
    append(...xs) { this.children.push(...xs); }
    prepend(x) { this.children.unshift(x); }
    setAttribute(k, v) { this.attrs.set(k, v); }
    hasAttribute(k) { return this.attrs.has(k); }
    getAttribute(k) { return this.attrs.get(k); }
    removeAttribute(k) { this.attrs.delete(k); }
    closest() { return null; }
    get textContent() { return this.children.map(x => x.textContent ?? x).join(''); }
    set textContent(s) { this.children = [s]; }
}

const { readFileSync } = require('node:fs');
const fixture = name => readFileSync(__dirname + '/fixtures/' + name);
const duell = fixture('duell.map26');
const tinsel = fixture('tinsel_loop.map26');
const poolResponse = require('./fixtures/maps-pool-response.json');
const giftResponse = require('./fixtures/gift-run-response.json');
const files = new Map([['duell', duell], ['new event', tinsel], ['broken', Buffer.from('oops')]]);
const downloads = [];
const replies = new Map();
Object.defineProperty(global, 'localStorage', { value: { getItem: () => null, setItem() {} } });
global.window = {
    async fetch(url) {
        if (url.startsWith('/api/maps/download?name=')) {
            downloads.push(url);
            const bytes = files.get(decodeURIComponent(url.split('=')[1]));
            return { ok: !!bytes, arrayBuffer: async () => Uint8Array.from(bytes).buffer };
        }
        const data = replies.get(url.split('?')[0].split('/').pop());
        if (!data) throw new Error('Unexpected fake request ' + url);
        return { ok: true, headers: new Map([['content-type', 'application/json'], ['x-tss-serialized', data.t === 10 ? '1' : '']]), json: async () => data };
    },
};
global.document = {
    head: new Element(), createElement: () => new Element(), createTextNode: s => s,
    getElementById: () => null, querySelectorAll: () => [],
};
global.__FPT_NO_BOOT__ = global.__FPT_TEST_HOOK__ = true;
require('../fcl-script.user.js');
const f = global.__FPT_EXPORTS__;
const match = {
    id: 'm', teamAId: 'a', teamBId: 'b', teamAVersion: 1, teamBVersion: 2,
    rated: false, status: 'complete', completedAt: Date.now(),
};
const regular = { mapName: 'Arena', winnerSide: 'b', gameMode: 'capture_flag' };
const gift = { mapName: 'Snow', winnerId: 'a', gameMode: 'GIFT_RUN' };

test('mixed match contributes only eligible games in both orientations', () => {
    const games = [gift, regular, { ...gift, gameMode: 'giftRun' }];
    assert.deepEqual(f.eligibleScore(match, games), { a: 0, b: 1, gift: true });
    for (const side of ['a', 'b']) {
        const records = games.map(g => f.extractGameRec(match, g, side)).filter(Boolean);
        assert.equal(records.length, 1);
        assert.equal(f.mapNormWR(records).wr, Number(side === 'b'));
        assert.equal(f.normWR(records).raw, Number(side === 'b'));
    }
    assert.equal(f.extractGameRec({ ...match, mode: 'Gift Run' }, regular, 'b'), null);
    assert.equal(f.extractGameRec(match, { winCondition: 'gift-run' }, 'b'), null);
    assert.ok(f.extractGameRec(match, { mapName: 'Gift Shop' }, 'b'));
});

test('field predictor ignores aggregate scores that include gift wins', async () => {
    const hashes = f.DEFAULT_HASHES;
    replies.set(hashes.matchesHistory, { matches: [{ ...match, rated: true, scoreA: 2, scoreB: 1, games: [{ gameNumber: 2, mode: 'gift_run' }] }] });
    replies.set(hashes.matchGames, [gift, { gameNumber: 2, winnerSide: 'a' }, regular]);
    replies.set(hashes.mapsPool, poolResponse);
    await f.ensureFieldH2H(['a'], new Set(['a', 'b']));
    const pair = f.fieldPairs().get('a|b');
    assert.equal(pair.raw, 1);
    assert.equal(pair.w, 0);
});

const groups = xs => f.foldRuns(xs.map((x, i) => ({ ...match, id: i, ...x }))).map(r => r.matches.map(m => m.id));
test('UR blocks merge across intervening opponents and rated rows with reversed sides', () => {
    const other = { teamBId: 'c' };
    const reversed = { teamAId: 'b', teamBId: 'a', teamAVersion: 2, teamBVersion: 1 };
    assert.deepEqual(groups([{}, {}, other, { rated: true }, reversed, {}, other]), [[0, 1, 4, 5], [2, 6], [3]]);
    for (const x of [{ teamAVersion: 3 }, { teamBVersion: null }, { status: 'running' }, { completedAt: match.completedAt - 7200000 }]) {
        assert.deepEqual(groups([{}, x]), [[0], [1]]);
    }
});

test('Gift Run, mixed matches and pending checks stay standalone and split UR blocks', () => {
    for (const x of [{ game_mode: 'gift run' }, { games: [regular, gift] }, { gift: true }, { pendingGames: true }]) {
        assert.deepEqual(groups([{}, {}, x, {}, {}]), [[0, 1], [2], [3, 4]]);
    }
});

test('interest card sticks above opponent history and never mounts on own or signed-out pages', () => {
    const history = new Element(), card = new Element(), right = new Element();
    right.append(history);
    const grid = { children: [new Element(), right] };
    f.mountInterest(grid, card, 'a', 'a');
    f.mountInterest(grid, card, null, 'b');
    assert.deepEqual(right.children, [history]);
    assert.equal(card.hasAttribute('data-fpt-interest'), false);
    f.mountInterest(grid, card, 'a', 'b');
    assert.deepEqual(right.children, [card, history]);
    assert.ok(card.hasAttribute('data-fpt-interest'));
    f.injectStyle();
    assert.match(document.head.textContent, /\[data-fpt-interest\]\s*\{[^}]*position: sticky;[^}]*top: 0;/);
});

test('pool and game metadata label tables, tooltips and native labels without changing map keys', () => {
    const names = f.indexMaps([{ name: 'Ice', mode: 'gift_run' }, { mapName: 'Rock', gameMode: 'kingOfHill' }, 'Plain']);
    assert.deepEqual(names, ['Ice', 'Rock', 'Plain']);
    assert.equal(f.extractGameRec(match, { mapName: 'Ice' }, 'a'), null);
    assert.deepEqual(groups([{}, { mapNames: ['Ice'] }, {}]), [[0], [1], [2]]);
    assert.equal(f.mapLabel('Plain'), 'Plain');
    assert.equal(f.mapLabel('Rock'), 'Rock (King Of Hill)');
    const g = f.compactGame({ map: { name: 'Lake', mode: 'control_point' }, winnerSide: 'a' });
    const record = f.extractGameRec(match, g, 'a');
    assert.equal(record.map, 'Lake');
    const label = 'Lake (Control Point)';
    assert.ok(f.mapTable([{ map: record.map, s: { n: 1, wr: 1 } }]).textContent.includes(label));
    assert.ok(f.vsCellInfo('b', new Map([['b', [record]]]), 'a').title.includes(label));
    const native = new Element();
    native.textContent = 'Rock';
    const option = new Element();
    option.textContent = 'Ice';
    const main = { querySelectorAll: selector => selector === 'select option' ? [option] : [native] };
    f.labelNativeMaps(main);
    assert.equal(option.getAttribute('label'), 'Ice (Gift Run)');
    assert.equal(option.textContent, 'Ice');
    assert.equal(native.getAttribute('data-fpt-mode'), ' (King Of Hill)');
    assert.equal(native.textContent, 'Rock');
    native.textContent = 'Plain';
    f.labelNativeMaps(main);
    assert.equal(native.hasAttribute('data-fpt-mode'), false);
});

test('real serialized Gift Run and alternate endings stay out of scores, records and runs', async () => {
    const games = f.decodeSerovalResponse(giftResponse);
    assert.equal(games.length, 7);
    const m = { ...match, id: games[0].matchId, teamBId: games[0].winnerId };
    replies.set(f.DEFAULT_HASHES.matchGames, giftResponse);
    const details = await f.getMatchGames(m);
    assert.equal(details.length, games.length);
    assert.deepEqual(f.matchScores.get(m.id), { a: 0, b: 0, gift: true });
    assert.deepEqual([...new Set(details.map(g => g.mapName))], ['tinsel_loop', 'chimney_row', 'snowdrift', 'frostpine']);
    for (const winCondition of ['presents_delivered', 'resigned', 'core_destroyed', 'titanium_collected', null]) {
        const alternate = details.map(g => ({ ...g, winCondition }));
        assert.deepEqual(f.eligibleScore(m, alternate), { a: 0, b: 0, gift: true });
        for (const g of alternate) {
            assert.equal(f.mapLabel(g.mapName), g.mapName + ' (Gift Run)');
            for (const side of [m.teamAId, m.teamBId]) assert.equal(f.extractGameRec(m, g, side), null);
            assert.deepEqual(groups([{}, { games: [g] }, {}]), [[0], [1], [2]]);
        }
    }
});

test('real collections identify event maps independently of result and rotation', () => {
    const pool = f.decodeSerovalResponse(poolResponse);
    const event = pool.find(x => x.name === 'chimney_row');
    const normal = pool.find(x => x.name === 'snofnugg');
    assert.deepEqual(event.collections, ['Gift Run 2026']);
    assert.deepEqual(normal.collections, ['Rotation 6']);
    f.indexMaps([{ ...event, name: 'additional' }, normal, { name: 'gift_shop', collections: ['Gift Run practice'] }]);
    assert.equal(f.mapLabel('additional'), 'additional (Gift Run)');
    assert.deepEqual(groups([{}, { mapNames: ['additional'] }, {}]), [[0], [1], [2]]);
    for (const mapName of ['snofnugg', 'gift_shop', 'gift_run', 'unknown']) {
        const g = { mapName, winnerSide: 'b', winCondition: 'core_destroyed' };
        assert.equal(f.mapLabel(mapName), mapName);
        assert.ok(f.extractGameRec(match, g, 'b'));
        assert.deepEqual(groups([{}, { games: [g] }, {}]), [[0, 1, 2]]);
    }
    assert.equal(f.extractGameRec(match, { mapName: 'unknown', winCondition: 'presents_delivered' }, 'a'), null);
    assert.equal(f.mapLabel('unknown'), 'unknown');
});

test('map26 reads top-level game_mode, skips nested bytes and rejects malformed data', () => {
    assert.equal(f.decodeMapMode(duell), 'Capture the flag');
    assert.equal(f.decodeMapMode(tinsel), 'Gift Run');
    const board = [8, 2, 16, 1, 26, 4, 10, 2, 56, 4];
    assert.equal(f.decodeMapMode(Uint8Array.from(board)), 'Standard');
    for (const [id, label] of ['Standard', 'Economy', 'Capture the flag', 'Blood Moon', 'Gift Run', null].entries()) {
        assert.equal(f.decodeMapMode(Uint8Array.from([...board, 56, id])), label);
    }
    for (const bytes of [[], [56, 2], [...board, 56, 128], [...board, 58, 0], duell.subarray(0, -1), Buffer.from('<html>')]) {
        assert.equal(f.decodeMapMode(Uint8Array.from(bytes)), null);
    }
});

test('file modes resolve before scoring, deduplicate and degrade to plain names', async () => {
    const template = f.decodeSerovalResponse(giftResponse)[0];
    const names = ['duell', 'duell', 'new event', 'broken', 'missing'];
    replies.set(f.DEFAULT_HASHES.matchGames, names.map((mapName, i) => ({
        ...template, id: String(i), mapName, winnerId: 'b', winCondition: 'core_destroyed',
    })));
    const m = { ...match, id: 'files' };
    const games = await f.getMatchGames(m);
    assert.deepEqual(f.matchScores.get(m.id), { a: 0, b: 4, gift: true, provisional: true });
    assert.equal(downloads.filter(url => url.endsWith('=duell')).length, 1);
    assert.ok(downloads.includes('/api/maps/download?name=new%20event'));
    assert.equal(f.mapLabel('new event'), 'new event (Gift Run)');
    assert.equal(f.extractGameRec(m, games[2], 'b'), null);
    assert.equal(f.mapLabel('duell'), 'duell (Capture the flag)');
    assert.equal(f.mapLabel('broken'), 'broken');
    assert.equal(f.mapLabel('missing'), 'missing');
    const recs = games.map(g => f.extractGameRec(m, g, 'b')).filter(Boolean);
    assert.equal(f.mapNormWR(recs).n, 4);
    assert.equal(f.normWR(recs).raw, 1);
    assert.match(f.vsCellInfo('a', new Map([['a', recs]]), 'b').title, /duell \(Capture the flag\)/);
});

test('UR requires known times and respects explicit rated status and version changes', () => {
    assert.deepEqual(groups([{}, { completedAt: null }, {}]), [[0], [1], [2]]);
    assert.deepEqual(groups([{}, { rated: true, triggeredBy: 'unrated' }, {}]), [[0, 2], [1]]);
    assert.deepEqual(groups([{}, { teamBVersion: 3 }, {}]), [[0], [1], [2]]);
});

test('seven Gift Run wins cannot create a field predictor pair even on resignation', async () => {
    const games = f.decodeSerovalResponse(giftResponse);
    const m = { ...match, id: 'event-resigns', teamAId: 'other', teamBId: games[0].winnerId, rated: true, scoreA: 0, scoreB: 7 };
    replies.set(f.DEFAULT_HASHES.matchesHistory, { matches: [m] });
    replies.set(f.DEFAULT_HASHES.matchGames, games.map(g => ({ ...g, matchId: m.id, winCondition: 'resigned' })));
    await f.ensureFieldH2H([m.teamAId], new Set([m.teamAId, m.teamBId]));
    assert.deepEqual(f.matchScores.get(m.id), { a: 0, b: 0, gift: true });
    assert.equal(f.fieldPairs().has([m.teamAId, m.teamBId].sort().join('|')), false);
});

test('serialized games use synthetic IDs and replay paths with consistent references', () => {
    const games = f.decodeSerovalResponse(giftResponse);
    assert.equal(new Set(games.map(g => g.id)).size, 7);
    for (const g of games) {
        assert.match(g.id, /^00000000-0000-4000-8000-00000000000[1-9]$/);
        assert.equal(g.matchId, '00000000-0000-4000-8000-000000000002');
        assert.equal(g.winnerId, '00000000-0000-4000-8000-000000000003');
        assert.equal(g.replayS3Key, g.matchId + '_game_' + g.gameNumber + '.replay26');
        assert.equal(f.compactGame(g).replayS3Key, undefined);
    }
});

// Reload the entire userscript against the same origin storage, with no browser or network.
const script = new (require('node:vm').Script)(readFileSync(require.resolve('../fcl-script.user.js'), 'utf8'));
function installation() {
    const storage = new Map(), databases = new Map();
    const set = (k, v) => storage.set('fcl-spt:' + k, JSON.stringify(v));
    const get = k => JSON.parse(storage.get('fcl-spt:' + k) ?? 'null');
    function request(result) {
        const req = { result };
        queueMicrotask(() => req.onsuccess());
        return req;
    }
    function reload() {
        const context = {
            window, document, AbortController, clearTimeout, __FPT_NO_BOOT__: true, __FPT_TEST_HOOK__: true,
            setTimeout(fn, ms) {
                if (ms === 300) queueMicrotask(fn); // flush IndexedDB writes
                return 1;
            },
            localStorage: { getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v) },
            indexedDB: {
                open(name) {
                    if (!databases.has(name)) databases.set(name, new Map());
                    const rows = databases.get(name);
                    const store = { get: id => request(structuredClone(rows.get(id))), put: (v, id) => rows.set(id, structuredClone(v)) };
                    return request({ transaction: () => ({ objectStore: () => store }) });
                },
            },
        };
        script.runInNewContext(context);
        return context.__FPT_EXPORTS__;
    }
    return { reload, databases, get, set };
}

const hashes = f.DEFAULT_HASHES;
async function sync(client, m) {
    replies.set(hashes.teamCurrent, { team: { id: 'a' } });
    replies.set(hashes.submissions, []);
    replies.set(hashes.matchesHistory, { matches: [m] });
    await client.ensureStats();
    await client.ensureFieldH2H(['a'], new Set(['a', 'b']));
}

test('upgrade discards fresh legacy history coverage, stats, games and field scores together', async () => {
    const { reload, databases, set, get } = installation();
    const now = Date.now();
    const m = { ...match, rated: true, scoreA: 6, scoreB: 1 };
    for (const v of [1, 2, 3]) set('stats-v' + v, {
        teamId: 'a', seen: ['m'], at: now, fullAt: now, recs: [{ id: 'legacy', mid: 'm', t: now, map: 'snowdrift' }],
    });
    for (const v of [2, 3, 4]) set('fieldH2H-v' + v, {
        v, ids: ['a', 'b'], t0: now, g: [[0, 0, 1, 6, 1, 1, 2]], teams: { a: { at: now, newest: now } },
    });
    set('settings', { hideBook: false });
    for (const name of ['fcl-spt', 'fcl-spt-games-v2']) databases.set(name, new Map([['m', [{ winnerSide: 'a' }]]]));
    const client = reload();
    assert.equal(client.settings.hideBook, false);
    assert.equal(client.stats.seenMatches.size + client.stats.recs.length + client.stats.fullAt + client.stats.at, 0);
    assert.equal(client.fieldPairs().size, 0);
    assert.equal(client.fieldH2H.teams.a, undefined);
    replies.set(hashes.mapsPool, poolResponse);
    replies.set(hashes.matchGames, [{ ...gift, id: 'event' }, { ...regular, id: 'ordinary', gameMode: 'Economy' }]);
    await sync(client, m);
    assert.equal(client.net.matchGames, 1);
    assert.deepEqual(get('stats-v4').recs.map(r => r.id), ['ordinary']);
    assert.deepEqual(get('stats-v4').seen, ['m']);
    assert.deepEqual(get('fieldH2H-v5').g[0].slice(3, 5), [0, 1]);
    const next = reload();
    await sync(next, m);
    assert.equal(next.net.history, 0);
    assert.equal(next.stats.recs[0].id, 'ordinary');
    assert.equal(next.fieldPairs().get('a|b').raw, 1);
});

test('offline Standard stays provisional through history, stats and predictor until pool recovery', async () => {
    const { reload, get } = installation();
    const m = { ...match, rated: true };
    files.set('reused', Buffer.from([8, 2, 16, 1, 26, 4, 10, 2, 56, 4]));
    replies.delete(hashes.mapsPool);
    replies.set(hashes.matchGames, [
        { id: 'uncertain', mapName: 'reused', winnerSide: 'a', winCondition: 'resigned' },
        { id: 'known', mapName: 'Arena', winnerSide: 'b', gameMode: 'Economy' },
    ]);
    const offline = reload();
    await sync(offline, m);
    assert.equal(offline.mapLabel('reused'), 'reused (Standard)');
    assert.equal(offline.matchScores.get('m').provisional, true);
    const row = { getAttribute: () => '/match/m', children: [], querySelector: () => null };
    assert.equal(offline.rowRecord(row).pendingGames, true);
    assert.equal(offline.stats.recs.length, 2);
    assert.equal(offline.fieldPairs().get('a|b').raw, 2);
    const stored = get('stats-v4');
    assert.deepEqual([stored.recs, stored.seen, stored.at, stored.fullAt], [[], [], 0, 0]);
    assert.deepEqual(get('fieldH2H-v5').g, []);
    assert.equal(get('fieldH2H-v5').teams.a, undefined);
    replies.set(hashes.mapsPool, [{ name: 'reused', collections: ['Gift Run 2027'] }]);
    replies.delete(hashes.matchGames);
    const online = reload();
    await sync(online, m);
    assert.equal(online.net.matchGames, 0);
    assert.equal(online.matchScores.get('m').gift, true);
    assert.deepEqual(get('stats-v4').recs.map(r => r.id), ['known']);
    assert.deepEqual(get('fieldH2H-v5').g[0].slice(3, 5), [0, 1]);
});

test('preserve event evidence across rotation, thinner history and reuse of a map name', async () => {
    const { reload, set } = installation();
    set('maps-v3', { at: 1, maps: [{ name: 'past', mode: 'Gift Run' }] });
    replies.set(hashes.mapsPool, [{ name: 'past', mode: 'Standard', collections: ['Rotation 7'] }]);
    replies.set(hashes.matchGames, [
        { id: 'a1', mapName: 'past', gameMode: 'Standard', winnerSide: 'a' },
        { id: 'a2', mapName: 'past', isGiftRun: false, winnerSide: 'b' },
        { id: 'a3', mapName: 'shared', gameMode: 'Standard', winnerSide: 'a' },
        { id: 'a4', map: { name: 'nested', collections: ['Gift Run 2026'] }, winnerSide: 'a' },
    ]);
    const client = reload();
    await client.getMatchGames({ ...match, games: [{ id: 'a3', gameMode: 'Gift Run' }] });
    for (const instance of [client, reload()]) {
        const games = await instance.getMatchGames(match);
        assert.equal(instance.mapLabel('past'), 'past (Gift Run)');
        assert.deepEqual(Array.from(games, g => !!instance.extractGameRec(match, g, 'a')), [false, true, false, false]);
        assert.equal(instance.matchScores.get('m').b, 1);
        assert.equal(instance.extractGameRec(match, { mapName: 'shared', gameMode: 'Standard' }, 'a').provisional, true);
    }
});

test('thinner history before scoring cannot erase a game marker or transfer it to another game', async () => {
    const client = installation().reload();
    replies.delete(hashes.mapsPool);
    const first = { id: 'first', gameNumber: 1, mapName: 'shared', gameMode: 'Standard' };
    const second = { ...first, id: 'second' };
    client.harvest({ ...match, games: [{ ...first, gameMode: 'Gift Run' }] });
    client.harvest({ ...match, games: [first] });
    replies.set(hashes.matchGames, [{ ...first, winnerSide: 'a' }, { ...second, winnerSide: 'b' }]);
    await client.getMatchGames(match);
    const score = client.matchScores.get(match.id);
    assert.deepEqual([score.a, score.b, score.gift, score.provisional], [0, 1, true, true]);
});

test('install and automatic update URLs follow the fork’s fcl branch', () => {
    const url = 'https://raw.githubusercontent.com/marble-agent/comp-userscripts/fcl/fcl-script.user.js';
    const source = readFileSync(require.resolve('../fcl-script.user.js'), 'utf8');
    const readme = readFileSync(__dirname + '/../README.md', 'utf8');
    for (const field of ['updateURL', 'downloadURL']) {
        assert.equal(source.split('\n').find(line => line.includes('@' + field)).trim().split(/\s+/).pop(), url);
    }
    assert.equal(readme.split('](' + url + ')').length - 1, 2);
});
