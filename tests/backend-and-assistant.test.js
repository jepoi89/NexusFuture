import test from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase } from '../server/db.js';
import { evaluateRiskGuardrails, parseRequestedMarketContext } from '../server/market-service.js';
import {
    buildGroundedSystemPrompt,
    validateGrounding,
    generateDeterministicAssistantReply,
    LLMClient
} from '../server/llm-client.js';
import { createAppServer } from '../server/index.js';

function makeLiveSnapshot(overrides = {}) {
    return {
        symbol: 'BTCUSDT',
        timeframe: '15m',
        livePrice: 100000,
        evaluatedClose: 99950,
        score: 68,
        consensus: 0.88,
        tradeQuality: 84,
        recommendation: 'Strong Long',
        currentMarketBias: 'Bullish',
        indicators: {
            rsi14: 61.2,
            adx14: 29.4,
            supertrendDir: 1,
            macdCross: 'up'
        },
        marketStructure: {
            bias: 'Strong Uptrend',
            swingHigh: 101500,
            swingLow: 98200
        },
        mtfAgreement: 'Full Alignment',
        derivatives: {
            openInterest: { available: true, usdValue: 5_000_000_000 },
            fundingRate: { available: true, valuePct: 0.01 },
            longShortRatio: { available: true, ratio: 1.4 }
        },
        tradePlan: {
            direction: 'LONG',
            entryZone: '$99500.0000 - $100200.0000',
            stopLoss: 98000,
            tp1: 103000,
            tp2: 105000,
            tp3: 108000,
            riskRewardValue: 1.5,
            riskRewardRatio: '1:1.50',
            suggestedLeverageValue: 10
        },
        dataQuality: {
            isLive: true,
            isCandleConfirmed: true,
            source: 'binance-futures'
        },
        ...overrides
    };
}

test('SQLite DB manages trader profile, journal CRUD, stats, and assistant messages', () => {
    const db = createDatabase(':memory:');
    try {
        // Default profile seeded
        const def = db.getProfile();
        assert.equal(def.account_equity, 10000);
        assert.equal(def.max_risk_per_trade_pct, 1.0);

        const updated = db.updateProfile({
            account_equity: 25000,
            max_risk_per_trade_pct: 1.5,
            allowed_symbols: 'BTCUSDT, ethusdt'
        });
        assert.equal(updated.account_equity, 25000);
        assert.equal(updated.max_risk_per_trade_pct, 1.5);
        assert.deepEqual(updated.allowed_symbols, ['BTCUSDT', 'ETHUSDT']);

        // Journal CRUD & stats
        const j1 = db.createJournalEntry({ symbol: 'BTCUSDT', timeframe: '15m', direction: 'LONG', entry_price: 90000, stop_loss: 88000, outcome: 'WIN', pnl_usd: 300 });
        const j2 = db.createJournalEntry({ symbol: 'ETHUSDT', timeframe: '1h', direction: 'SHORT', entry_price: 3000, stop_loss: 3100, outcome: 'LOSS', pnl_usd: -100 });
        const j3 = db.createJournalEntry({ symbol: 'SOLUSDT', timeframe: '15m', direction: 'LONG', entry_price: 150, stop_loss: 145, outcome: 'OPEN' });

        let stats = db.getJournalStats();
        assert.equal(stats.totalTrades, 3);
        assert.equal(stats.openTrades, 1);
        assert.equal(stats.closedTrades, 2);
        assert.equal(stats.wins, 1);
        assert.equal(stats.losses, 1);
        assert.equal(stats.winRatePct, 50);
        assert.equal(stats.totalPnlUsd, 200);
        assert.equal(stats.todayRealizedPnlUsd, 200);
        assert.equal(stats.profitFactor, 3);

        // Update open -> LOSS
        const closedJ3 = db.updateJournalEntry(j3.id, { outcome: 'LOSS', pnl_usd: -50 });
        assert.equal(closedJ3.outcome, 'LOSS');
        assert.ok(closedJ3.closed_at);

        // Delete one
        assert.equal(db.deleteJournalEntry(j1.id), true);
        assert.equal(db.deleteJournalEntry('missing'), false);
        assert.equal(db.listJournal().length, 2);

        // Assistant message history
        db.addMessage({ sessionId: 's1', role: 'user', symbol: 'BTCUSDT', timeframe: '15m', content: 'Check BTC' });
        db.addMessage({ sessionId: 's1', role: 'assistant', symbol: 'BTCUSDT', timeframe: '15m', content: 'Verdict: WAIT', verdict: { verdict: 'WAIT' } });
        const msgs = db.listMessages('s1', 10);
        assert.equal(msgs.length, 2);
        assert.equal(msgs[0].role, 'user');
        assert.equal(msgs[1].verdict.verdict, 'WAIT');
        assert.equal(db.clearMessages('s1'), 2);
        assert.equal(db.listMessages('s1', 10).length, 0);
        assert.ok(j2.id);
    } finally {
        db.close();
    }
});

test('evaluateRiskGuardrails enforces sizing, daily loss limit, leverage, R:R, symbol, and live-feed blocks', () => {
    const profile = {
        account_equity: 10000,
        max_risk_per_trade_pct: 1.0,
        max_daily_loss_pct: 3.0,
        max_leverage: 10,
        min_rr_ratio: 1.5,
        allowed_symbols: ['BTCUSDT']
    };

    // Valid live setup: risk $100, stop dist 2000 (2%) => qty 0.05, notional $5000 (0.5x eff lev)
    const pass = evaluateRiskGuardrails(makeLiveSnapshot(), profile, { todayRealizedPnlUsd: 0 });
    assert.equal(pass.hardBlocked, false);
    assert.equal(pass.canTrade, true);
    assert.equal(pass.sizing.maxLossUsd, 100);
    assert.equal(pass.sizing.notionalUsd, 5000);
    assert.equal(pass.effectiveLeverage, 0.5);
    assert.ok(pass.liquidationPrice > 0 && pass.liquidationPrice < 100000);

    // Offline hard block
    const offline = evaluateRiskGuardrails(
        makeLiveSnapshot({ dataQuality: { isLive: false, reason: 'Offline' } }),
        profile,
        { todayRealizedPnlUsd: 0 }
    );
    assert.equal(offline.hardBlocked, true);
    assert.equal(offline.canTrade, false);
    assert.ok(offline.violations.some(v => v.code === 'LIVE_FEED_UNAVAILABLE'));

    // Daily loss limit hard block
    const dailyBlocked = evaluateRiskGuardrails(makeLiveSnapshot(), profile, { todayRealizedPnlUsd: -300 });
    assert.equal(dailyBlocked.hardBlocked, true);
    assert.ok(dailyBlocked.violations.some(v => v.code === 'DAILY_LOSS_LIMIT_REACHED'));

    // Disallowed symbol + low R:R + leverage exceeded (very tight stop loss)
    const ruleViolations = evaluateRiskGuardrails(
        makeLiveSnapshot({
            symbol: 'DOGEUSDT',
            livePrice: 100,
            tradePlan: { direction: 'LONG', stopLoss: 99.95, riskRewardValue: 1.1, suggestedLeverageValue: 20 }
        }),
        profile,
        { todayRealizedPnlUsd: 0 }
    );
    assert.equal(ruleViolations.canTrade, false);
    assert.ok(ruleViolations.violations.some(v => v.code === 'SYMBOL_NOT_ALLOWED'));
    assert.ok(ruleViolations.violations.some(v => v.code === 'RR_BELOW_MINIMUM'));
    assert.ok(ruleViolations.violations.some(v => v.code === 'LEVERAGE_EXCEEDS_MAX'));
});

test('LLM grounding prompt and hard override prevent unsafe recommendations', () => {
    const profile = { account_equity: 15000, max_risk_per_trade_pct: 1, max_daily_loss_pct: 2, max_leverage: 5, min_rr_ratio: 2, allowed_symbols: ['BTCUSDT'], trading_style: 'Swing', custom_rules: 'Wait for candle close.' };
    const prompt = buildGroundedSystemPrompt(profile);
    assert.ok(prompt.includes('ONLY the numbers and facts'));
    assert.ok(prompt.includes('NO_TRADE'));
    assert.ok(prompt.includes('Wait for candle close.'));

    // Override unsafe LONG when hardBlocked
    const overridden = validateGrounding(
        '**Verdict**: LONG\nLooks great!',
        makeLiveSnapshot(),
        { hardBlocked: true, violations: [{ severity: 'HARD', message: 'Daily max loss hit.' }] }
    );
    assert.equal(overridden.verdict, 'NO_TRADE');
    assert.equal(overridden.hardOverridden, true);
    assert.ok(overridden.reply.includes('HARD GUARDRAIL OVERRIDE'));

    // Deterministic reply cites exact snapshot numbers
    const snap = makeLiveSnapshot();
    const gr = evaluateRiskGuardrails(snap, profile, { todayRealizedPnlUsd: 0 });
    const det = generateDeterministicAssistantReply('Evaluate setup', snap, gr, profile, { totalTrades: 0 });
    assert.ok(det.includes('BTCUSDT'));
    assert.ok(det.includes('61.2')); // exact RSI
    assert.ok(det.includes('100000.0000')); // exact price
});

test('LLMClient falls back gracefully to deterministic mode when no API key is configured', async () => {
    const client = new LLMClient({ llmProvider: 'gemini', geminiApiKey: '' });
    assert.equal(client.isConfigured(), false);
    const snap = makeLiveSnapshot();
    const profile = { account_equity: 10000, max_risk_per_trade_pct: 1, max_daily_loss_pct: 3, max_leverage: 10, min_rr_ratio: 1.5, allowed_symbols: [] };
    const gr = evaluateRiskGuardrails(snap, profile, { todayRealizedPnlUsd: 0 });

    const res = await client.chat({ userMessage: 'Should I take this?', snapshot: snap, guardrails: gr, profile, journalStats: {} });
    assert.equal(res.mode, 'deterministic');
    assert.equal(res.verdict, 'LONG');
    assert.ok(res.fallbackReason);
});

test('parseRequestedMarketContext extracts explicit symbols and timeframes without false English-word matches', () => {
    const xrp = parseRequestedMarketContext('what is the good entry for xrp for 1 H time frame?', 'SOLUSDT', '1d');
    assert.deepEqual(xrp, { symbol: 'XRPUSDT', timeframe: '1h', symbolFromMessage: true, timeframeFromMessage: true });

    const nearWord = parseRequestedMarketContext('Should I buy near support on the daily chart?', 'BTCUSDT', '15m');
    assert.deepEqual(nearWord, { symbol: 'BTCUSDT', timeframe: '1d', symbolFromMessage: false, timeframeFromMessage: true });

    const nearCaps = parseRequestedMarketContext('Check NEAR 4h and order flow', 'BTCUSDT', '15m');
    assert.deepEqual(nearCaps, { symbol: 'NEARUSDT', timeframe: '4h', symbolFromMessage: true, timeframeFromMessage: true });

    const defaults = parseRequestedMarketContext('evaluate current setup', 'SOLUSDT', '15m');
    assert.deepEqual(defaults, { symbol: 'SOLUSDT', timeframe: '15m', symbolFromMessage: false, timeframeFromMessage: false });

    const ripple = parseRequestedMarketContext('what about ripple 15 min?', 'BTCUSDT', '1h');
    assert.deepEqual(ripple, { symbol: 'XRPUSDT', timeframe: '15m', symbolFromMessage: true, timeframeFromMessage: true });
});

test('LLMClient authenticates Gemini via x-goog-api-key header without exposing key in URL', async () => {
    let capturedUrl = '';
    let capturedOptions = null;
    const sampleKey = 'AQ.sample-key';

    const client = new LLMClient(
        { llmProvider: 'gemini', geminiApiKey: sampleKey, geminiModel: 'gemini-3.5-flash-lite' },
        async (url, options) => {
            capturedUrl = url;
            capturedOptions = options;
            return {
                ok: true,
                status: 200,
                async json() {
                    return {
                        candidates: [{ content: { parts: [{ text: '**Verdict**: LONG\nVerified alignment.' }] } }]
                    };
                }
            };
        }
    );

    const snap = makeLiveSnapshot();
    const profile = { account_equity: 10000, max_risk_per_trade_pct: 1, max_daily_loss_pct: 3, max_leverage: 10, min_rr_ratio: 1.5, allowed_symbols: [] };
    const gr = evaluateRiskGuardrails(snap, profile, { todayRealizedPnlUsd: 0 });

    const res = await client.chat({ userMessage: 'Analyze BTC', snapshot: snap, guardrails: gr, profile, journalStats: {} });
    assert.equal(capturedUrl, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent');
    assert.equal(capturedUrl.includes('?key='), false);
    assert.equal(capturedUrl.includes(sampleKey), false);
    assert.equal(capturedOptions.headers['x-goog-api-key'], sampleKey);
    assert.equal(res.mode, 'llm');
    assert.equal(res.verdict, 'LONG');
    assert.equal(res.fallbackReason, null);

    // Error fallback surfaces concise HTTP detail without leaking the key
    const errClient = new LLMClient(
        { llmProvider: 'gemini', geminiApiKey: sampleKey, geminiModel: 'gemini-3.5-flash-lite' },
        async () => ({
            ok: false,
            status: 403,
            async json() {
                return { error: { message: 'API key invalid' } };
            }
        })
    );
    const errRes = await errClient.chat({ userMessage: 'Analyze BTC', snapshot: snap, guardrails: gr, profile, journalStats: {} });
    assert.equal(errRes.mode, 'deterministic');
    assert.ok(errRes.fallbackReason.includes('Gemini HTTP 403: API key invalid'));
    assert.ok(errRes.reply.includes('LLM fallback active (Gemini HTTP 403: API key invalid)'));
    assert.equal(errRes.reply.includes('configure `GEMINI_API_KEY`'), false);
});

test('HTTP Server integration: health, profile, journal CRUD, assistant chat, journal review, and path traversal block', async () => {
    const mockSnap = makeLiveSnapshot();
    const mockMarketService = {
        async getVerifiedSnapshot(symbol, timeframe, profile, stats) {
            const snap = { ...mockSnap, symbol, timeframe };
            return {
                ok: true,
                fetchedAt: Date.now(),
                snapshotSource: 'server-live',
                snapshot: snap,
                decision: { snapshot: snap, dataQuality: snap.dataQuality },
                derivatives: snap.derivatives,
                orderBook: { available: false, bids: [], asks: [] },
                riskGuardrails: evaluateRiskGuardrails(snap, profile, stats)
            };
        },
        async get24hTickers() {
            return [{ symbol: 'BTCUSDT', lastPrice: 100000, priceChangePercent: 2.5, quoteVolume: 1e9, highPrice: 101000, lowPrice: 98000 }];
        }
    };

    const { server } = createAppServer({
        dbPath: ':memory:',
        env: { LLM_PROVIDER: 'gemini', GEMINI_API_KEY: '' },
        marketService: mockMarketService
    });

    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
        // 1. Health
        const health = await fetch(`${baseUrl}/api/health`).then(r => r.json());
        assert.equal(health.status, 'ok');
        assert.equal(health.dbReady, true);
        assert.equal(health.llmConfigured, false);

        // 2. Profile PUT + GET
        const putProf = await fetch(`${baseUrl}/api/profile`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ account_equity: 20000, max_risk_per_trade_pct: 1.0, max_daily_loss_pct: 2.5 })
        }).then(r => r.json());
        assert.equal(putProf.profile.account_equity, 20000);

        const getProf = await fetch(`${baseUrl}/api/profile`).then(r => r.json());
        assert.equal(getProf.profile.max_daily_loss_pct, 2.5);

        // 3. Journal POST -> GET -> PATCH -> DELETE
        const created = await fetch(`${baseUrl}/api/journal`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ symbol: 'BTCUSDT', timeframe: '15m', direction: 'LONG', entry_price: 99000, stop_loss: 97000 })
        }).then(r => r.json());
        assert.ok(created.entry.id);

        const patched = await fetch(`${baseUrl}/api/journal/${encodeURIComponent(created.entry.id)}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ outcome: 'WIN', pnl_usd: 250 })
        }).then(r => r.json());
        assert.equal(patched.entry.outcome, 'WIN');
        assert.equal(patched.stats.winRatePct, 100);

        // 4. Assistant chat persists history and quotes verified data
        const chatRes = await fetch(`${baseUrl}/api/assistant/chat`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ message: 'Evaluate BTCUSDT setup', symbol: 'BTCUSDT', timeframe: '15m', sessionId: 'test-s' })
        }).then(r => r.json());
        assert.equal(chatRes.mode, 'deterministic');
        assert.equal(chatRes.verdict, 'LONG');
        assert.equal(chatRes.guardrails.sizing.maxLossUsd, 200); // 1% of 20000

        const hist = await fetch(`${baseUrl}/api/assistant/history?sessionId=test-s`).then(r => r.json());
        assert.equal(hist.messages.length, 2);

        // 4b. Assistant chat parses explicit symbol/timeframe from prompt (overrides chart default)
        const routedCalls = [];
        const origGetSnap = mockMarketService.getVerifiedSnapshot;
        mockMarketService.getVerifiedSnapshot = async (symbol, timeframe, profile, stats) => {
            routedCalls.push({ symbol, timeframe });
            return origGetSnap(symbol, timeframe, profile, stats);
        };
        const xrpChat = await fetch(`${baseUrl}/api/assistant/chat`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                message: 'what is the good entry for xrp for 1 H time frame?',
                symbol: 'SOLUSDT',
                timeframe: '1d',
                sessionId: 'test-route'
            })
        }).then(r => r.json());
        assert.deepEqual(routedCalls, [{ symbol: 'XRPUSDT', timeframe: '1h' }]);
        assert.equal(xrpChat.resolvedSymbol, 'XRPUSDT');
        assert.equal(xrpChat.resolvedTimeframe, '1h');
        assert.equal(xrpChat.snapshot.symbol, 'XRPUSDT');
        assert.equal(xrpChat.snapshot.timeframe, '1h');
        assert.ok(xrpChat.reply.includes('XRPUSDT • 1H'));

        // 5. Journal review
        const rev = await fetch(`${baseUrl}/api/assistant/review-journal`, { method: 'POST' }).then(r => r.json());
        assert.equal(rev.stats.wins, 1);
        assert.ok(rev.review.includes('Win rate: 100%'));

        // 6. Delete journal entry
        const del = await fetch(`${baseUrl}/api/journal/${encodeURIComponent(created.entry.id)}`, { method: 'DELETE' }).then(r => r.json());
        assert.equal(del.ok, true);

        // 7. Path traversal & dotfile protection
        const trav = await fetch(`${baseUrl}/..%2Fpackage.json`);
        assert.ok(trav.status === 403 || trav.status === 404, `expected 403/404, got ${trav.status}`);
        const envReq = await fetch(`${baseUrl}/.env`);
        assert.equal(envReq.status, 403);
    } finally {
        await new Promise(resolve => server.close(resolve));
    }
});
