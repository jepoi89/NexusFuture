import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
    TOKEN_CATALOG,
    TOKEN_CATEGORIES,
    QUICK_PIN_SYMBOLS,
    filterTokenCatalog,
    getAllCatalogSymbols
} from '../js/token-catalog.js';
import { createAppServer } from '../server/index.js';

test('TOKEN_CATALOG contains >= 50 unique valid USDT trading pairs across categories', () => {
    assert.ok(TOKEN_CATALOG.length >= 50, `expected >= 50 tokens, got ${TOKEN_CATALOG.length}`);
    const seen = new Set();
    const validCategories = new Set(TOKEN_CATEGORIES.filter(c => c !== 'All' && c !== 'Favorites'));

    for (const item of TOKEN_CATALOG) {
        assert.ok(item.symbol.endsWith('USDT'), `symbol must end with USDT: ${item.symbol}`);
        assert.ok(!seen.has(item.symbol), `duplicate symbol: ${item.symbol}`);
        seen.add(item.symbol);
        assert.ok(item.base && item.name, `missing base/name for ${item.symbol}`);
        assert.ok(validCategories.has(item.category), `invalid category ${item.category} for ${item.symbol}`);
    }

    assert.equal(getAllCatalogSymbols().length, TOKEN_CATALOG.length);
    for (const pin of QUICK_PIN_SYMBOLS) {
        assert.ok(seen.has(pin), `quick pin ${pin} must exist in catalog`);
    }
});

test('filterTokenCatalog filters by category, favorites, search query, and preserves offline pairs', () => {
    const tickersMap = new Map([
        ['BTCUSDT', { symbol: 'BTCUSDT', lastPrice: 95000, priceChangePercent: 2.5, quoteVolume: 5e9, highPrice: 96000, lowPrice: 93000 }],
        ['SOLUSDT', { symbol: 'SOLUSDT', lastPrice: 200, priceChangePercent: 8.1, quoteVolume: 1.5e9, highPrice: 210, lowPrice: 185 }],
        ['ETHUSDT', { symbol: 'ETHUSDT', lastPrice: 3400, priceChangePercent: -1.2, quoteVolume: 3e9, highPrice: 3500, lowPrice: 3350 }]
    ]);

    // Default volume sort puts live tokens first in descending volume order
    const allSorted = filterTokenCatalog(TOKEN_CATALOG, tickersMap, { sortBy: 'volume' });
    assert.equal(allSorted.length, TOKEN_CATALOG.length);
    assert.equal(allSorted[0].symbol, 'BTCUSDT');
    assert.equal(allSorted[1].symbol, 'ETHUSDT');
    assert.equal(allSorted[2].symbol, 'SOLUSDT');
    assert.equal(allSorted[3].hasLive, false);

    // Search by project name
    const solSearch = filterTokenCatalog(TOKEN_CATALOG, tickersMap, { query: 'solana' });
    assert.equal(solSearch.length, 1);
    assert.equal(solSearch[0].symbol, 'SOLUSDT');

    // Category filter
    const defi = filterTokenCatalog(TOKEN_CATALOG, tickersMap, { category: 'DeFi' });
    assert.ok(defi.length >= 10);
    assert.ok(defi.every(t => t.category === 'DeFi'));

    // Favorites filter
    const favs = filterTokenCatalog(TOKEN_CATALOG, tickersMap, { category: 'Favorites', favorites: ['BTCUSDT', 'PEPEUSDT'] });
    assert.equal(favs.length, 2);

    // Change % sort puts highest gainer first
    const byChange = filterTokenCatalog(TOKEN_CATALOG, tickersMap, { sortBy: 'change' });
    assert.equal(byChange[0].symbol, 'SOLUSDT');

    // Offline preservation (empty map keeps entire catalog visible with hasLive: false)
    const offline = filterTokenCatalog(TOKEN_CATALOG, new Map(), {});
    assert.equal(offline.length, TOKEN_CATALOG.length);
    assert.ok(offline.every(t => t.hasLive === false && t.lastPrice === null));
});

test('Backend market proxy routes serve klines, derivatives, depth, and fear-greed cleanly', async () => {
    const fakeCandles = [{ time: 1700000000, open: 100, high: 101, low: 99, close: 100.5, volume: 50, isClosed: true }];
    fakeCandles.meta = { source: 'binance-futures', isLive: true, fetchedAt: Date.now() };

    const mockMarketService = {
        api: {
            async fetchKlines() { return fakeCandles; },
            async fetchDerivativesSnapshot(sym) { return { symbol: sym, available: true, fundingRate: { available: true, valuePct: 0.01 } }; },
            async fetchOrderBookSnapshot(sym) { return { symbol: sym, available: true, bids: [[100, 1]], asks: [[101, 1]] }; }
        },
        async _getFearGreedCached() { return { available: true, value: 62, label: 'Greed', source: 'alternative.me' }; },
        async get24hTickers() { return []; },
        async getVerifiedSnapshot() { return { ok: false }; }
    };

    const { server } = createAppServer({ dbPath: ':memory:', marketService: mockMarketService });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    try {
        const kl = await fetch(`${baseUrl}/api/market/klines?symbol=BTCUSDT&interval=15m&limit=10`).then(r => r.json());
        assert.equal(kl.ok, true);
        assert.equal(kl.candles.length, 1);

        const dv = await fetch(`${baseUrl}/api/market/derivatives?symbol=ETHUSDT`).then(r => r.json());
        assert.equal(dv.available, true);
        assert.equal(dv.symbol, 'ETHUSDT');

        const dp = await fetch(`${baseUrl}/api/market/depth?symbol=SOLUSDT&limit=10`).then(r => r.json());
        assert.equal(dp.available, true);
        assert.equal(dp.bids.length, 1);

        const fg = await fetch(`${baseUrl}/api/market/fear-greed`).then(r => r.json());
        assert.equal(fg.available, true);
        assert.equal(fg.value, 62);
    } finally {
        await new Promise(resolve => server.close(resolve));
    }
});

test('Redesigned index.html contains all required UX, Markets, Right-Panel, and AI Coach IDs (unique)', () => {
    const html = fs.readFileSync(path.resolve('index.html'), 'utf8');
    const requiredIds = [
        'marketsSidebar',
        'marketsSearchInput',
        'marketsCategoryTabs',
        'marketsQuickPins',
        'marketsCountBadge',
        'marketsRefreshBtn',
        'watchlistContainer',
        'watchlistSortSelect',
        'toggleMarketsSidebarBtn',
        'headerOpenCoachBtn',
        'rightTabSignal',
        'rightTabIntel',
        'rightTabCoach',
        'rightOpenFullCoachBtn',
        'nexusToastContainer',
        'personalAssistantModal',
        'aiRecCard',
        'aiGaugeCanvas',
        'executionActionDeck',
        'chartDiv',
        'connectionStatusDot',
        'connectionStatusText'
    ];

    for (const id of requiredIds) {
        const matches = html.match(new RegExp(`id="${id}"`, 'g')) || [];
        assert.equal(matches.length, 1, `expected unique id="${id}" in index.html, found ${matches.length}`);
    }
});
