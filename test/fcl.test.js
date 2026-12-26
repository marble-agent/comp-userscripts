'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

class Element {
    attrs = new Map();
    children = [];
    append(...xs) { this.children.push(...xs); }
    prepend(x) { this.children.unshift(x); x.parentElement = this; }
    remove() { this.parentElement.children = this.parentElement.children.filter(x => x !== this); }
    setAttribute(k, v) { this.attrs.set(k, v); }
    hasAttribute(k) { return this.attrs.has(k); }
    getAttribute(k) { return this.attrs.get(k); }
    removeAttribute(k) { this.attrs.delete(k); }
    closest() { return null; }
    addEventListener(type, fn) { this[type] = fn; }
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
    for (const x of [{ teamAVersion: 3 }, { teamBVersion: null }, { status: 'running' }]) {
        assert.deepEqual(groups([{}, x]), [[0], [1]]);
    }
});

test('Gift Run, mixed matches and pending checks stay standalone without splitting eligible UR blocks', () => {
    for (const x of [{ game_mode: 'gift run' }, { games: [regular, gift] }, { gift: true }, { pendingGames: true }]) {
        assert.deepEqual(groups([{}, {}, x, {}, {}]), [[0, 1, 3, 4], [2]]);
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
    assert.deepEqual(groups([{}, { mapNames: ['Ice'] }, {}]), [[0, 2], [1]]);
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
            assert.deepEqual(groups([{}, { games: [g] }, {}]), [[0, 2], [1]]);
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
    assert.deepEqual(groups([{}, { mapNames: ['additional'] }, {}]), [[0, 2], [1]]);
    for (const mapName of ['snofnugg', 'gift_shop', 'gift_run', 'unknown']) {
        const g = { mapName, winnerSide: 'b', winCondition: 'core_destroyed' };
        assert.equal(f.mapLabel(mapName), mapName);
        assert.ok(f.extractGameRec(match, g, 'b'));
        assert.deepEqual(groups([{}, { games: [g] }, {}]), [[0, 2], [1]]);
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
    assert.deepEqual(f.matchScores.get(m.id), { a: 0, b: 4, gift: true, provisional: true, confirmed: { a: 0, b: 2, gift: true } });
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

test('UR spans missing timestamps and respects explicit rated status and version changes', () => {
    assert.deepEqual(groups([{}, { completedAt: null }, {}]), [[0, 1, 2]]);
    assert.deepEqual(groups([{}, { rated: true, triggeredBy: 'unrated' }, {}]), [[0, 2], [1]]);
    assert.deepEqual(groups([{}, { teamBVersion: 3 }, {}]), [[0, 2], [1]]);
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
    function reload(location, browser = {}) {
        const context = {
            location, URLSearchParams,
            window, document, __FPT_NO_BOOT__: true, ...browser, AbortController, clearTimeout, __FPT_TEST_HOOK__: true,
            setTimeout(fn, ms) {
                if (ms === 50 && browser.MutationObserver) queueMicrotask(fn);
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

test('legacy engines load saved settings without Object.hasOwn', () => {
    const vm = require('node:vm');
    const context = vm.createContext({
        __FPT_TEST_HOOK__: true, window,
        localStorage: { getItem: key => key === 'fcl-spt:settings' ? '{"foldRuns":false,"hideBooks":true}' : null },
    });
    vm.runInContext('delete Object.hasOwn', context);
    script.runInContext(context);
    const { settings } = context.__FPT_EXPORTS__;
    assert.equal(settings.foldRuns, false);
    assert.equal(settings.statsScope, 'latest');
    assert.equal('hideBooks' in settings, false);
});

function predictorBrowser(start = 'https://code.florent.vc/ladder?season=3#rank') {
    const url = new URL(start);
    const entries = [url.href], frames = [], clicks = [], nativeRoutes = [];
    const listeners = {};
    let index = 0;
    function emit(type) { for (const fn of listeners[type] || []) fn(); }
    function record() { entries.splice(++index, Infinity, url.href); }
    const location = {
        get pathname() { return url.pathname; },
        get search() { return url.search; },
        get hash() { return url.hash; },
        set hash(value) {
            if (url.hash === value) return;
            url.hash = value;
            record();
            emit('hashchange');
        },
    };
    // Model a router that renders on either History API write, even without popstate.
    const main = new Element();
    main.querySelectorAll = () => [];
    function renderNative() {
        const page = ['/ladder', '/tournaments'].includes(url.pathname) ? url.pathname : 'Not Found';
        nativeRoutes.push(page);
        main.textContent = page;
    }
    const history = {
        pushState(state, title, path) { url.href = new URL(path, url); record(); renderNative(); },
        replaceState(state, title, path) { url.href = new URL(path, url); entries[index] = url.href; renderNative(); },
        go(delta) {
            const previous = new URL(url);
            url.href = entries[index += delta];
            if (previous.pathname !== url.pathname) renderNative();
            emit('popstate');
            if (previous.hash !== url.hash) emit('hashchange');
        },
    };
    main.append = child => { child.parentElement = main; child.isConnected = true; main.children.push(child); };
    let predictor, anchor;
    const tournaments = {
        cloneNode() {
            anchor = new Element();
            const li = new Element();
            li.querySelector = () => anchor;
            return li;
        },
        after(li) { predictor = li; },
        querySelector: () => null,
    };
    const doc = {
        ...document, documentElement: new Element(), head: new Element(),
        createTreeWalker: () => ({ nextNode: () => null }),
        querySelector(selector) {
            if (selector === 'li[data-tour="nav-tournaments"]') return tournaments;
            if (selector === 'li[data-tour="nav-predictor"]') return predictor;
            if (selector === 'main') return main;
        },
        addEventListener(type, fn, capture) {
            if (type === 'click') {
                assert.equal(capture, true);
                clicks.push(fn);
            }
        },
    };
    installation().reload(location, {
        __FPT_NO_BOOT__: false, document: doc, NodeFilter: { SHOW_TEXT: 4 },
        window: {
            fetch: () => new Promise(() => {}),
            addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
            dispatchEvent() { assert.fail('unexpected synthetic navigation'); },
        },
        history,
        MutationObserver: class { observe() {} }, setInterval() {},
        requestAnimationFrame: fn => frames.push(fn),
    });
    function routeFrame() {
        assert.equal(frames.length, 1);
        frames.shift()();
        assert.equal(clicks.length, 1);
    }
    routeFrame();
    const icon = {
        closest(selector) {
            return selector === `li[data-tour="${predictor.getAttribute('data-tour')}"] a` ? anchor : null;
        },
    };
    function click(options) {
        const calls = [];
        clicks[0]({
            target: icon, button: 0, ...options,
            preventDefault() { calls.push('prevent'); },
            stopImmediatePropagation() { calls.push('stop'); },
        });
        return calls;
    }
    return {
        location, url, entries, frames, nativeRoutes, history, main, click, routeFrame,
        get anchor() { return anchor; },
        hydrate() { anchor = new Element(); anchor.setAttribute('href', '/tournaments'); },
    };
}

test('Predictor avoids router-observed history writes and restores path, query and fragment on Back', () => {
    const b = predictorBrowser();
    const { click, routeFrame, main, history, url, nativeRoutes } = b;
    const start = url.href;
    b.hydrate();
    assert.deepEqual(click(), ['prevent', 'stop']);
    routeFrame();
    assert.deepEqual(nativeRoutes, []);
    assert.equal(url.href, 'https://code.florent.vc/ladder?season=3#fpt-predictor');
    assert.equal(b.anchor.getAttribute('aria-current'), 'page');
    assert.equal(main.hasAttribute('data-fpt-pred'), true);
    click();
    routeFrame();
    assert.equal(main.children.length, 1);
    assert.equal(b.entries.length, 2);

    history.go(-1);
    routeFrame();
    assert.equal(url.href, start);
    assert.equal(b.anchor.hasAttribute('aria-current'), false);
    assert.equal(main.hasAttribute('data-fpt-pred'), false);
    assert.equal(main.children.length, 0);

    history.go(1);
    routeFrame();
    assert.equal(main.hasAttribute('data-fpt-pred'), true);
    assert.deepEqual(click({ target: new Element() }), []);
    history.pushState({}, '', '/tournaments');
    routeFrame();
    assert.equal(main.hasAttribute('data-fpt-pred'), false);
    assert.equal(main.textContent, '/tournaments');
    history.go(-1);
    routeFrame();
    assert.equal(main.hasAttribute('data-fpt-pred'), true);
    history.replaceState({}, '', '/ladder');
    routeFrame();
    assert.equal(main.hasAttribute('data-fpt-pred'), false);
    assert.deepEqual(nativeRoutes, ['/tournaments', '/ladder', '/ladder']);
});

test('Predictor modified clicks resolve to a native page and work on fresh boot and hashchange', () => {
    const b = predictorBrowser();
    assert.equal(b.anchor.getAttribute('href'), '#fpt-predictor');
    b.hydrate();
    for (const key of ['ctrlKey', 'metaKey', 'altKey', 'shiftKey']) assert.deepEqual(b.click({ [key]: true }), []);
    for (const button of [1, 2]) assert.deepEqual(b.click({ button }), []);
    assert.equal(b.frames.length, 0);
    assert.deepEqual(b.nativeRoutes, []);
    const href = new URL(b.anchor.getAttribute('href'), b.url);
    assert.equal(href.href, 'https://code.florent.vc/ladder?season=3#fpt-predictor');
    const tab = predictorBrowser(href);
    assert.equal(tab.main.hasAttribute('data-fpt-pred'), true);
    tab.location.hash = '#other';
    tab.routeFrame();
    assert.equal(tab.main.hasAttribute('data-fpt-pred'), false);
    tab.location.hash = href.hash;
    tab.routeFrame();
    assert.equal(tab.main.hasAttribute('data-fpt-pred'), true);
});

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
    set('settings', { statsScope: 'all' });
    for (const name of ['fcl-spt', 'fcl-spt-games-v2']) databases.set(name, new Map([['m', [{ winnerSide: 'a' }]]]));
    const client = reload();
    assert.equal(client.settings.statsScope, 'all');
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

test('same team/version pairs reunite over long gaps, with versions bound to team IDs', () => {
    const changed = { teamBVersion: 3 };
    const swappedVersions = { teamAVersion: 2, teamBVersion: 1 };
    const older = { completedAt: match.completedAt - 3 * 864e5 };
    assert.deepEqual(groups([{}, changed, swappedVersions, { teamAId: 'c' }, older, changed]),
        [[0, 4], [1, 5], [2], [3]]);
    for (const x of [{ provisional: true }, { teamBVersion: NaN }, { teamAVersion: '' },
        { teamAId: null }, { games: [{ mapName: 'unverified', gameMode: 'Standard' }] }]) {
        assert.deepEqual(groups([{}, x, {}, x]), [[0, 2], [1], [3]]);
    }
});

test('challenge direction requires a successful matching receipt and the current team', async () => {
    const { reload } = installation();
    async function as(team) {
        replies.set(hashes.teamCurrent, { team });
        const client = reload();
        await client.getMe();
        return client;
    }
    const sender = await as({ id: 'a' });
    const reversed = { ...match, teamAId: 'b', teamBId: 'a' };
    assert.equal(sender.scrimDirection({ ...match, triggeredBy: 'unrated' }), '');
    replies.set(hashes.createChallenge, { error: 'failed', matchId: match.id });
    await sender.sendQuickChallenge('b');
    assert.equal(sender.scrimDirection(match), '');
    replies.set(hashes.createChallenge, { matchId: match.id });
    await sender.sendQuickChallenge('b');
    assert.equal(sender.scrimDirection(reversed), 'Outgoing');
    for (const change of [{ rated: true }, { teamBId: 'c' }, { id: 'untracked' }]) {
        assert.equal(sender.scrimDirection({ ...match, ...change }), '');
    }
    assert.equal((await as({ id: 'a' })).scrimDirection(match), 'Outgoing');
    assert.equal((await as({ id: 'b' })).scrimDirection(reversed), 'Incoming');
    assert.equal((await as({ id: 'c' })).scrimDirection(match), '');
    assert.equal((await as(null)).scrimDirection(match), '');
});

test('history retains confirmed games only, even from cached mixed responses', async () => {
    const { reload } = installation();
    replies.set(hashes.mapsPool, []);
    replies.set(hashes.matchGames, [gift, { ...regular, gameMode: 'Economy' },
        { mapName: 'unverified', gameMode: 'Standard', winnerSide: 'a' }]);
    for (const expectedRequests of [1, 0]) {
        const client = reload();
        await client.getMatchGames(match);
        const score = client.historyScore(match);
        assert.deepEqual([score.a, score.b, score.gift], [0, 1, true]);
        assert.equal(client.net.matchGames, expectedRequests);
        replies.delete(hashes.matchGames);
    }
});

function nativeRow(id, left, right, score) {
    const row = new Element();
    row.tagName = 'A';
    row.className = 'grid-cols-[1fr_2.5rem_auto_2.5rem_1fr_7.5rem]';
    row.setAttribute('href', '/match/' + id);
    const side = team => {
        const link = new Element();
        link.setAttribute('href', '/team/' + team);
        link.textContent = team.toUpperCase();
        return { querySelector: selector => selector.startsWith('a[') ? link : null };
    };
    const meta = new Element();
    meta.querySelector = selector => meta.children.find(el => el.hasAttribute(selector.slice(1, -1)));
    row.append(side(left), new Element(), { textContent: score }, new Element(), side(right), meta);
    row.querySelector = meta.querySelector;
    row.querySelectorAll = () => [];
    return row;
}

test('collapsed tint follows aggregate maps, native perspective and late eligibility changes', () => {
    f.injectStyle();
    assert.match(document.head.textContent, /\[data-fpt-result="win"\][^}]*--color-green-500[^}]*8%/);
    assert.match(document.head.textContent, /\[data-fpt-result="loss"\][^}]*--color-red-500[^}]*8%/);
    assert.match(document.head.textContent, /\[data-fpt-result="tie"\][^}]*background-color: transparent/);
    const location = { pathname: '/matches', search: '' };
    const client = installation().reload(location);
    const head = nativeRow('one', 'a', 'b', '2-5');
    const tail = nativeRow('two', 'b', 'a', '1-6');
    head.className += ' hover:bg-muted/50 bg-red-500/8';
    tail.className += ' bg-green-500/8';
    const list = { children: [head, tail] };
    const paint = () => client.enhanceMatchList(list);
    const result = row => row.getAttribute('data-fpt-result');
    for (const [id, a, b] of [['one', 2, 5], ['two', 6, 1]]) {
        client.harvest({ ...match, id, scoreA: a, scoreB: b, winnerId: a > b ? 'a' : 'b' });
        client.matchScores.set(id, { a, b });
    }
    paint();
    const badge = head.querySelector('[data-fpt-run]');
    const toggle = () => badge.click({ currentTarget: badge, preventDefault() {}, stopPropagation() {} });
    assert.equal(head.children[2].textContent, '8-6');
    assert.equal(result(head), 'win');
    assert.equal(result(tail), undefined);
    assert.match(badge.getAttribute('title'), /1-1 in matches/);
    let writes = 0;
    head.setAttribute = (key, value) => { writes++; head.attrs.set(key, value); };
    head.removeAttribute = key => { writes++; head.attrs.delete(key); };
    paint();
    assert.equal(writes, 0);
    toggle();
    assert.equal(result(head), undefined);
    assert.equal(head.children[2].textContent, '2-5');
    assert.match(head.className, /bg-red-500\/8/);
    assert.match(tail.className, /bg-green-500\/8/);
    toggle();

    // Native styling can hydrate separately from the score, including a right-side focus.
    head.className = head.className.replace('bg-red-', 'bg-green-');
    paint();
    assert.equal(result(head), 'loss');
    tail.children[2] = { textContent: '2-5' };
    paint();
    assert.equal(head.children[2].textContent, '7-7');
    assert.equal(result(head), 'tie');
    toggle();
    assert.equal(result(head), undefined);
    assert.match(head.className, /bg-green-500\/8/);
    toggle();
    tail.children[2].textContent = '1-6';
    location.pathname = '/team/b';
    paint();
    assert.equal(result(head), 'loss');
    location.pathname = '/matches';
    location.search = '?teamIdsLeft=a&teamIdsRight=b';
    paint();
    assert.equal(result(head), 'win');
    location.pathname = '/team/b';
    head.closest = selector => selector === '[data-fpt-interest]' ? {} : null;
    paint();
    assert.equal(result(head), 'win');
    client.matchScores.get('two').provisional = true;
    paint();
    assert.equal(result(head), undefined);
    assert.equal(head.children[2].textContent, '2-5');
    assert.match(head.className, /bg-green-500\/8/);
});

test('native list renders 11-3 across excluded rows, reopens in place and survives reload', async () => {
    const { reload, set } = installation();
    set('challenges-v1', { first: { from: 'a', to: 'b' } });
    replies.set(hashes.teamCurrent, { team: { id: 'a' } });
    replies.set(hashes.mapsPool, []);
    const series = n => Array.from({ length: 7 }, (_, i) =>
        ({ gameMode: 'Economy', winnerSide: i < n ? 'a' : 'b' }));
    const data = [
        ['first', series(5)], ['event', [gift, ...series(6).slice(1)]],
        ['pending', [{ winnerSide: 'a' }, ...series(6).slice(1)]],
        ['short', series(6).slice(1)], ['last', series(6)],
    ];
    for (const cold of [true, false]) {
        const client = reload();
        await client.getMe();
        for (const [id, games] of data) {
            const m = { ...match, id, scoreA: id === 'first' ? 5 : 6, scoreB: id === 'first' ? 2 : 1 };
            client.harvest(m);
            if (cold) replies.set(hashes.matchGames, games);
            await client.getMatchGames(m);
        }
        replies.delete(hashes.matchGames);
        assert.equal(client.net.matchGames, cold ? data.length : 0);
        const rows = data.map(([id]) => id === 'last' ? nativeRow(id, 'b', 'a', '—')
            : nativeRow(id, 'a', 'b', id === 'first' ? '5-2' : '6-1'));
        let writes = 0, text = rows[0].children[2].textContent;
        rows[0].children[2] = { get textContent() { return text; }, set textContent(v) { writes++; text = v; } };
        const list = { children: rows };
        client.enhanceMatchList(list);
        const badge = rows[0].querySelector('[data-fpt-run]');
        const scores = () => rows.map(r => r.children[2].textContent);
        const results = () => rows.map(r => r.getAttribute('data-fpt-result'));
        assert.deepEqual(results(), ['win', undefined, undefined, undefined, undefined]);
        const toggle = () => badge.click({ currentTarget: badge, preventDefault() {}, stopPropagation() {} });
        assert.equal(badge.textContent, '2x ▸');
        assert.deepEqual(scores(), ['11-3', '6-1', '6-1', '6-1', '1-6']);
        for (const row of rows.slice(1, 4)) {
            assert.equal(row.querySelector('[data-fpt-run]'), undefined);
            assert.equal(row.querySelector('[data-fpt-direction]'), undefined);
        }
        const original = client.rowRecord(rows[0]);
        assert.deepEqual([original.scoreA, original.scoreB, original.pendingGames], [5, 2, false]);
        // An observer callback must settle without rewriting the total or counting it again.
        writes = 0;
        client.enhanceMatchList(list);
        assert.equal(writes, 0);
        client.enhanceMatchList(list);
        assert.equal(text, '11-3');
        assert.equal(writes, 0);
        assert.match(badge.getAttribute('title'), /A 11-3 B on maps, 2-0 in matches/);
        const marker = rows[0].querySelector('[data-fpt-direction]');
        assert.match(marker.getAttribute('title'), /^Outgoing: 1, Unknown: 1 · Expand/);
        assert.deepEqual(rows.map(r => r.getAttribute('data-fpt-fold')), [undefined, undefined, undefined, undefined, 'hidden']);
        toggle();
        assert.equal(badge.textContent, '2x ▾');
        assert.ok(results().every(v => v == null));
        assert.deepEqual(scores(), ['5-2', '6-1', '6-1', '6-1', '1-6']);
        assert.equal(rows[4].hasAttribute('data-fpt-fold'), false);
        assert.match(marker.getAttribute('title'), /^Outgoing: 1 · Quick Challenge/);
        assert.equal(rows[0].children[2].textContent, '5-2');
        assert.equal(client.rowRecord(rows[4]).scoreA, 1);
        toggle();
        assert.equal(scores()[0], '11-3');
        assert.equal(rows[4].getAttribute('data-fpt-fold'), 'hidden');

        // Native hydration can update the text node or replace the entire score cell.
        rows[0].children[2].textContent = '4-3';
        client.enhanceMatchList(list);
        assert.equal(scores()[0], '10-4');
        toggle();
        assert.equal(scores()[0], '4-3');
        toggle();
        rows[0].children[2] = { textContent: '5-2' };
        client.enhanceMatchList(list);
        assert.equal(scores()[0], '11-3');

        list.children = [...rows].reverse();
        client.enhanceMatchList(list);
        assert.deepEqual(scores(), ['5-2', '6-1', '6-1', '6-1', '3-11']);
        assert.deepEqual(results(), [undefined, undefined, undefined, undefined, 'win']);
        assert.equal(rows[0].querySelector('[data-fpt-run]'), undefined);
        assert.equal(rows[4].querySelector('[data-fpt-run]').textContent, '2x ▸');

        // A late exclusion must dissolve the group and restore both native cells.
        client.matchScores.get('last').gift = true;
        client.enhanceMatchList(list);
        assert.ok(results().every(v => v == null));
        assert.equal(rows[0].querySelector('[data-fpt-run]'), undefined);
        assert.equal(rows[4].querySelector('[data-fpt-run]'), undefined);
        assert.equal(rows[0].hasAttribute('data-fpt-fold'), false);
        assert.deepEqual(scores(), ['5-2', '6-1', '6-1', '6-1', '—']);
    }
});

test('legacy filters and cached classifications cannot suppress eligible games', () => {
    const { set, reload } = installation();
    const now = Date.now();
    set('settings', { hideBook: true, hideBooks: true, bookManual: { 'b|Fort': true }, foldRuns: false });
    const recs = [];
    function add(map, fields) {
        recs.push({ id: String(recs.length), mid: 'm', t: now, ver: 1, opp: 'b', oppVer: 2,
            map, res: 0, ...fields });
    }
    for (let i = 0; i < 3; i++) {
        add('Arena', { cond: 'titanium_collected', turns: 1000 });
        add('Hill', { cond: 'resigned', oppTi: 80 });
    }
    add('Fort', { res: 1, book: true });
    set('stats-v4', { teamId: 'a', main: 1, at: now, fullAt: now, seen: ['m'], recs });

    const client = reload();
    assert.equal(client.settings.foldRuns, false);
    for (const key of ['hideBook', 'hideBooks', 'bookManual']) assert.equal(key in client.settings, false);
    const games = client.vsRecs('b');
    assert.equal(games.length, 7);
    assert.equal(client.normWR(games).raw, 1 / 7);
    assert.equal(client.normWR(games).wr, 1 / 3);
    const index = client.vsIndex();
    assert.equal(index.get('b').length, 7);
    const cell = client.vsCellInfo('b', index, 'a');
    assert.equal(cell.text, '33%');
    assert.match(cell.title, /7 games over 3 maps/);
    assert.doesNotMatch(cell.title, /book|excl/i);
    const predict = client.buildPairPredictor([{ id: 'a' }, { id: 'b' }], 1, 'a');
    assert.ok(Math.abs(predict(0, 1) - (4 + 7 / 3) / 15) < 1e-12);
});

test('mixed match sync retains repeated losses on a previously hidden map and excludes Gift Run across reloads', async () => {
    const { set, reload } = installation();
    set('settings', { hideBooks: true, bookManual: { 'b|Arena': true } });
    replies.set(hashes.mapsPool, poolResponse);
    replies.set(hashes.matchGames, [gift, ...[1, 2, 3].map(id => ({
        ...regular, gameMode: 'Economy', id: String(id), winCondition: 'titanium_collected', turnsPlayed: 1000,
    }))]);
    const client = reload();
    await sync(client, match);
    for (const instance of [client, reload()]) {
        const games = instance.vsRecs('b');
        assert.deepEqual(Array.from(games, r => r.id).sort(), ['1', '2', '3']);
        assert.equal(instance.mapNormWR(games).wr, 0);
        assert.equal(instance.vsCellInfo('b', instance.vsIndex(), 'a').text, '0%');
    }
});

test('thin reversed history preserves side fields and cannot erase event evidence', () => {
    const client = installation().reload();
    client.harvest({ ...match, scoreA: 5, scoreB: 2, mapNames: ['snowdrift'] });
    client.harvest({ id: match.id, teamAId: 'b', teamBId: 'a', mapNames: [] });
    const row = client.rowRecord(nativeRow(match.id, 'b', 'a', '—'));
    assert.deepEqual([row.leftVer, row.rightVer, row.scoreA, row.scoreB, row.gift], [2, 1, 2, 5, true]);
});

test('persisted versions alone do not authorize folding before games are verified', async () => {
    const { reload, set } = installation();
    set('matchver-v1', { cached: { a: 1, b: 2 } });
    const client = reload();
    const row = nativeRow('cached', 'b', 'a', '2-5');
    row.querySelector = selector => selector.includes('Unrated match') ? {} : null;
    const before = client.rowRecord(row);
    assert.deepEqual([before.teamAVersion, before.teamBVersion, before.pendingGames], [2, 1, true]);
    replies.set(hashes.matchGames, Array.from({ length: 7 }, (_, i) =>
        ({ winnerId: i < 5 ? 'a' : 'b', gameMode: 'Economy' })));
    await client.getMatchGames(before);
    const after = client.rowRecord(row);
    assert.equal(after.pendingGames, false);
    const runs = client.foldRuns([before, after, { ...match, scoreA: 6, scoreB: 1 }]);
    assert.equal(runs.length, 2);
    assert.equal(client.runSummary(runs[1].matches).score, '3-11');
});

const issueId = '01234567-89ab-4cde-8fab-0123456789ab';
const secondId = '12345678-89ab-4cde-8fab-0123456789ab';
const outgoingJSON = (...outgoing) => JSON.stringify({ version: 1, outgoing });
async function directionClient(reload, id = 'a') {
    replies.set(hashes.teamCurrent, { team: { id } });
    const client = reload();
    await client.getMe();
    return client;
}

test('local import validates the whole file, normalizes UUIDs and merges across reloads and tabs', async () => {
    const { reload, get, set } = installation();
    const receipt = { m: { from: 'a', to: 'b' } };
    set('challenges-v1', receipt);
    const client = await directionClient(reload);
    const other = await directionClient(reload);
    const issued = { ...match, id: issueId, teamAId: 'b', teamBId: 'a' };
    assert.equal(other.scrimDirection(issued), '');
    assert.equal(client.importOutgoing(outgoingJSON(issueId, issueId.toUpperCase(), issueId)), 1);
    assert.equal(client.importOutgoing(outgoingJSON(issueId)), 0);
    assert.equal(client.importOutgoing(outgoingJSON()), 0);
    for (const raw of ['{', 'null', '[]', '{}', '{"version":1,"outgoing":"bad"}',
        '{"version":2,"outgoing":[]}', '{"version":1,"outgoing":[],"extra":true}',
        ...[42, null, {}, [issueId], 'nope', issueId + ' ', issueId.slice(1), 'g' + issueId.slice(1)]
            .map(bad => outgoingJSON(secondId, bad))]) {
        assert.throws(() => client.importOutgoing(raw));
    }
    assert.deepEqual(get('autoscrim-v1:a'), { version: 1, outgoing: [issueId] });
    assert.equal(other.importOutgoing(outgoingJSON(secondId)), 1);
    const restored = await directionClient(reload);
    assert.equal(restored.directionInfo(issued).source, 'Autoscrim import');
    assert.equal(restored.scrimDirection({ ...match, id: secondId }), 'Outgoing');
    assert.equal(restored.scrimDirection(match), 'Outgoing');
    assert.deepEqual(get('challenges-v1'), receipt);
    assert.equal((await directionClient(reload, 'b')).scrimDirection(issued), '');
    for (const change of [{ teamBId: 'c' }, { teamBId: 'b' }, { rated: true }, { gift: true },
        { games: [gift] }, { pendingGames: true }, { provisional: true }, { status: 'active' }]) {
        assert.equal(restored.directionInfo({ ...issued, ...change }), null);
    }
});

test('manual unknown suppresses evidence until cleared and manual marks stay with the team and opponent', async () => {
    const { reload, get, set } = installation();
    set('challenges-v1', { m: { from: 'a', to: 'b' } });
    const client = await directionClient(reload);
    client.setManualDirection(match, 'Unknown');
    assert.deepEqual(get('manual-direction-v1:a').m, { source: 'manual', direction: 'Unknown', opponent: 'b' });
    const restored = await directionClient(reload);
    assert.equal(restored.scrimDirection(match), '');
    assert.equal(restored.directionInfo(match).source, 'Manual override');
    restored.setManualDirection(match, null);
    assert.equal(restored.directionInfo(match).source, 'Quick Challenge');
    const manual = { ...match, id: issueId };
    restored.setManualDirection(manual, 'Incoming');
    restored.importOutgoing(outgoingJSON(issueId));
    assert.equal(restored.scrimDirection(manual), 'Incoming');
    restored.setManualDirection(manual, null);
    assert.equal(restored.scrimDirection(manual), 'Outgoing');
    const unscheduled = { ...match, id: 'unscheduled', triggeredBy: 'unrated' };
    assert.equal(restored.directionInfo(unscheduled).direction, 'Unknown');
    restored.setManualDirection(unscheduled, 'Outgoing');
    assert.equal((await directionClient(reload)).scrimDirection({ ...unscheduled, teamAId: 'b', teamBId: 'a' }), 'Outgoing');
    assert.equal(restored.scrimDirection({ ...unscheduled, teamBId: 'c' }), '');
    assert.equal((await directionClient(reload, 'b')).scrimDirection(unscheduled), '');
    assert.throws(() => restored.setManualDirection(match, 'auto'));
    assert.throws(() => restored.setManualDirection({ ...match, rated: true }, 'Incoming'));
});

test('marker dialog imports locally and edits only expanded matches while retaining mixed counts and scores', async t => {
    const original = { ...document };
    const fetch = window.fetch;
    t.after(() => { Object.assign(document, original); delete document.body; window.fetch = fetch; });
    const requests = [];
    window.fetch = (...args) => { requests.push(args); return fetch(...args); };
    const client = await directionClient(installation().reload);
    const rows = [issueId, secondId, 'other'].map(id => {
        client.harvest({ ...match, id, scoreA: 5, scoreB: 2 });
        client.matchScores.set(id, { a: 5, b: 2 });
        return nativeRow(id, 'a', 'b', '5-2');
    });
    const marker = i => rows[i].querySelector('[data-fpt-direction]');
    let input, dialog;
    document.body = new Element();
    document.createElement = tag => {
        const el = new Element();
        if (tag === 'dialog') el.showModal = () => { dialog = el; };
        if (tag === 'input') el.click = () => { input = el; };
        return el;
    };
    document.querySelectorAll = selector => rows.map(r => r.querySelector(selector)).filter(Boolean);
    const click = el => el.click({ currentTarget: el, preventDefault() {}, stopPropagation() {} });
    const buttons = el => el instanceof Element ? [el, ...el.children.flatMap(buttons)] : [];
    const find = label => buttons(dialog).find(el => el.textContent === label && el.click);
    client.enhanceMatchList({ children: rows });
    requests.length = 0;
    assert.equal(marker(0).textContent, '?3');
    click(marker(0));
    assert.equal(find('Incoming'), undefined);
    click(find('Import local JSON'));
    input.files = [{ text: async () => outgoingJSON(issueId, issueId) }];
    await input.change();
    assert.match(dialog.textContent, /Added 1 new/);
    assert.ok(!dialog.textContent.includes(issueId));
    assert.equal(marker(0).textContent, '↗1 ?2');
    const badge = rows[0].querySelector('[data-fpt-run]');
    click(badge);
    click(marker(1));
    click(find('Incoming'));
    assert.equal(marker(1).textContent, '↙');
    assert.match(dialog.textContent, /Incoming · Manual override/);
    assert.equal(rows[0].children[2].textContent, '5-2');
    assert.equal(marker(2).textContent, '?');
    click(badge);
    assert.equal(marker(0).textContent, '↗1 ↙1 ?1');
    assert.equal(rows[0].children[2].textContent, '15-6');
    assert.equal(rows[0].getAttribute('data-fpt-result'), 'win');
    assert.deepEqual(requests, []);
});

test('native and injected histories exclude only confirmed event series even with folding disabled', async () => {
    f.injectStyle();
    const client = installation().reload();
    client.settings.foldRuns = false;
    const ordinary = { winnerSide: 'b', gameMode: 'Economy' };
    const unknown = { winnerSide: 'b' };
    const matches = [
        { id: 'event', games: [gift, gift] },
        { id: 'explicit', isGiftRun: true },
        { id: 'regular', games: [ordinary, ordinary] },
        { id: 'unknown', games: [unknown, unknown] },
        { id: 'mixed', games: [gift, ordinary] },
        { id: 'partial', games: [gift] },
        { id: 'uncertain', games: [gift, unknown] },
        { id: 'contrary', isGiftRun: true, games: [gift, ordinary] },
        { id: 'map-only', mapNames: ['snowdrift'] },
        { id: 'zero', gift: true },
    ].map(m => ({ ...match, rated: true, scoreA: 1, scoreB: 1, ...m }));
    const original = structuredClone(matches);
    const rows = matches.map(m => nativeRow(m.id, 'b', 'a', '1-1'));
    for (const m of matches) {
        client.harvest(m);
        if (m.games) {
            replies.set(hashes.matchGames, m.games);
            await client.getMatchGames(m);
        } else client.matchScores.set(m.id, { a: 0, b: 0, gift: true });
    }
    replies.delete(hashes.matchGames);
    const list = { children: rows };
    const visible = () => rows.filter(row => !row.hasAttribute('data-fpt-gift'));
    for (let i = 0; i < 2; i++) {
        client.enhanceMatchList(list);
        assert.deepEqual(visible(), rows.slice(2));
        assert.deepEqual(client.visibleHistory(matches), matches.slice(2));
        assert.equal(rows[4].children[2].textContent, '1-1');
        assert.equal(rows[4].querySelector('[data-fpt-official]').textContent, '1-0 eligible');
        assert.equal(rows[6].querySelector('[data-fpt-official]').textContent, 'All modes');
        assert.ok(rows.every(r => !r.hasAttribute('data-fpt-fold')));
    }
    assert.deepEqual(matches, original);
    assert.equal(list.children.length, matches.length);
    assert.match(document.head.textContent, /data-fpt-gift="hidden"[^}]*display: none !important/);
});

test('delayed map evidence repaints rated histories, follows recycled IDs and clears on route teardown', async () => {
    const location = { pathname: '/team/a', search: '' };
    const row = nativeRow('late', 'a', 'b', '1-0');
    const list = new Element();
    list.isConnected = true;
    list.append(row);
    row.parentElement = list;
    list.querySelectorAll = () => [];
    let mutate, disconnected = false;
    const client = installation().reload(location, {
        document: { ...document, querySelector: () => ({ querySelectorAll: () => [row] }) },
        requestAnimationFrame: fn => fn(),
        MutationObserver: class {
            constructor(fn) { mutate = fn; }
            observe() {}
            disconnect() { disconnected = true; }
        },
    });
    client.settings.foldRuns = false;
    const m = { ...match, rated: true, id: 'late', scoreA: 1, scoreB: 0 };
    client.harvest(m);
    const hidden = () => row.hasAttribute('data-fpt-gift');
    replies.set(hashes.mapsPool, []);
    replies.set(hashes.matchGames, [{ mapName: 'delayed-file', winnerSide: 'a' }]);
    files.set('delayed-file', tinsel);
    client.scanMatchLists();
    assert.equal(hidden(), false);
    assert.deepEqual(client.visibleHistory([m]), [m]);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(client.net.matchGames, 1);
    assert.equal(hidden(), true);
    assert.deepEqual(client.visibleHistory([m]), []);
    replies.delete(hashes.matchGames);
    location.pathname = '/matches';
    client.scanMatchLists();
    row.setAttribute('href', '/match/unknown');
    mutate();
    assert.equal(hidden(), false);
    row.setAttribute('href', '/match/late');
    row.children[2] = { textContent: '2-1' };
    mutate();
    assert.equal(hidden(), false);
    row.children[2].textContent = '1-0';
    mutate();
    assert.equal(hidden(), true);
    row.className = '';
    mutate();
    assert.equal(hidden(), false);
    row.className = nativeRow('late', 'a', 'b', '1-0').className;
    mutate();
    assert.equal(hidden(), true);
    location.pathname = '/ladder';
    client.scanMatchLists();
    assert.equal(disconnected, true);
    assert.equal(hidden(), false);
    mutate();
    assert.equal(hidden(), false);
});

test('late event hydration dissolves an expanded run and survives a new collapse', () => {
    const client = installation().reload();
    const rows = ['first', 'middle', 'last'].map(id => {
        client.harvest({ ...match, id, scoreA: 1, scoreB: 0 });
        client.matchScores.set(id, { a: 1, b: 0 });
        return nativeRow(id, 'a', 'b', '1-0');
    });
    const paint = () => client.enhanceMatchList({ children: rows });
    paint();
    const badge = rows[0].querySelector('[data-fpt-run]');
    const toggle = () => badge.click({ currentTarget: badge, preventDefault() {}, stopPropagation() {} });
    toggle();
    client.harvest({ ...match, id: 'middle', games: [gift] });
    paint();
    assert.equal(rows[1].hasAttribute('data-fpt-gift'), true);
    assert.equal(rows[1].hasAttribute('data-fpt-fold'), false);
    toggle();
    assert.equal(rows[0].children[2].textContent, '2-0');
    assert.equal(rows[1].hasAttribute('data-fpt-gift'), true);
    toggle();
    assert.equal(rows[1].hasAttribute('data-fpt-gift'), true);
    assert.equal(rows[2].hasAttribute('data-fpt-fold'), false);
});

test('injected history can recover from an empty filtered page when ordinary details arrive', async () => {
    const client = installation().reload();
    const m = { ...match, id: 'hydrate', scoreA: 1, scoreB: 1, isGiftRun: true };
    const page = [m];
    client.harvest(m);
    assert.deepEqual(client.visibleHistory(page), []);
    replies.set(hashes.matchGames, [gift, { gameMode: 'Economy', winnerSide: 'b' }]);
    await client.getMatchGames(m);
    replies.delete(hashes.matchGames);
    assert.deepEqual(client.visibleHistory(page), [m]);
    const score = client.historyScore(m);
    assert.deepEqual([score.a, score.b], [0, 1]);
    const reversed = client.historyScore({ ...m, teamAId: 'b', teamBId: 'a' });
    assert.deepEqual([reversed.a, reversed.b], [1, 0]);
    const row = nativeRow(m.id, 'a', 'b', '2-0');
    client.enhanceMatchList({ children: [row] });
    assert.equal(row.hasAttribute('data-fpt-gift'), false);
    assert.equal(row.children[2].textContent, '2-0');
    assert.equal(row.querySelector('[data-fpt-official]').textContent, 'All modes');
});
