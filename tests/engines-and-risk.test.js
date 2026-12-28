import test from 'node:test';
import assert from 'node:assert/strict';
import { DerivativesEngine } from '../js/derivatives-engine.js';
import { DrawingEngine } from '../js/drawing-engine.js';
import { RiskCalculator } from '../js/risk.js';
import { AlertsManager } from '../js/alerts.js';

function makeFlatCandles(count, start = 100, step = 0.5) {
    return Array.from({ length: count }, (_, i) => {
        const c = start + i * step;
        return { time: 1700000000 + i * 3600, open: c - 0.1, high: c + 0.5, low: c - 0.5, close: c, volume: 1000 };
    });
}

test('DerivativesEngine returns available: false when no live feed is supplied (no ASCII hashing)', () => {
    const engine = new DerivativesEngine();
    const candles = makeFlatCandles(60);
    const res = engine.analyze('BTCUSDT', candles, null, null, []);

    assert.equal(res.available, false);
    assert.equal(res.openInterest.available, false);
    assert.equal(res.openInterest.value, null);
    assert.equal(res.fundingRate.available, false);
    assert.equal(res.fundingRate.value, null);
    assert.equal(res.longShortRatio.available, false);
    assert.equal(res.estimatedLeverage.available, false);
    assert.equal(res.sentiment.fearGreedAvailable, false);
    assert.deepEqual(res.longShortRatio.exchangeBreakdown, []);
});

test('DerivativesEngine computes exact OI-price relationship and funding annualization from live data', () => {
    const engine = new DerivativesEngine();
    const candles = makeFlatCandles(60, 100, 1.0); // price rising
    const liveDerivatives = {
        available: true,
        openInterest: { available: true, contracts: 50000, usdValue: 5000000, change24hPct: 4.5, source: 'binance-futures' },
        fundingRate: { available: true, valuePct: 0.01, source: 'binance-futures' },
        longShortRatio: { available: true, ratio: 1.5, longsPct: 60, shortsPct: 40, trend: 'Increasing Longs', source: 'binance-futures' },
        takerFlow: { available: true, buySellRatio: 1.25, buyVol: 5000, sellVol: 4000, source: 'binance-futures' }
    };
    const fg = { available: true, value: 68, label: 'Greed', source: 'alternative.me' };

    const res = engine.analyze('BTCUSDT', candles, liveDerivatives, fg, [
        { side: 'SELL', notional: 25000 },
        { side: 'BUY', notional: 10000 }
    ]);

    assert.equal(res.openInterest.available, true);
    assert.equal(res.openInterest.relationship, 'Bullish Expansion (Long Build-up)');
    assert.ok(Math.abs(res.fundingRate.annualised - 10.95) < 1e-6);
    assert.equal(res.longShortRatio.exchangeBreakdown.length, 1);
    assert.equal(res.longShortRatio.exchangeBreakdown[0].exchange, 'Binance Futures');
    assert.equal(res.liquidation.observedLongUsd, 25000);
    assert.equal(res.liquidation.observedShortUsd, 10000);
    assert.equal(res.sentiment.fearGreedScore, 68);
});

test('DrawingEngine does NOT fabricate fallback Ascending Triangle when no pattern exists', () => {
    const engine = new DrawingEngine();
    // Strictly monotonic series has zero swing highs/lows -> zero chart patterns
    const mono = Array.from({ length: 80 }, (_, i) => ({
        time: 1700000000 + i * 900,
        open: 100 + i,
        high: 100 + i + 0.5,
        low: 100 + i - 0.5,
        close: 100 + i + 0.4,
        volume: 100
    }));
    const analysis = engine.analyze(mono);
    assert.deepEqual(analysis.patterns, []);
});

test('RiskCalculator computes exact position sizing and liquidation prices', () => {
    const calc = new RiskCalculator();
    // $10,000 account, 1% risk = $100 max loss; entry 100, stop 95 (dist 5) => qty = 20, notional = $2,000
    const sizing = calc.calculatePositionSizing(10000, 1, 100, 95);
    assert.equal(sizing.maxLossUsd, 100);
    assert.equal(sizing.stopDistance, 5);
    assert.equal(sizing.quantity, 20);
    assert.equal(sizing.notionalUsd, 2000);

    // Isolated long 10x, mmr 0.4% => 100 * (1 - 0.1 + 0.004) = 90.4
    const liqLong = calc.calculateLiquidationPrice(100, 10, true, 0.004);
    assert.ok(Math.abs(liqLong - 90.4) < 1e-6);

    // Isolated short 10x, mmr 0.4% => 100 * (1 + 0.1 - 0.004) = 109.6
    const liqShort = calc.calculateLiquidationPrice(100, 10, false, 0.004);
    assert.ok(Math.abs(liqShort - 109.6) < 1e-6);
});

test('AlertsManager triggers RSI, MACD cross, and EMA cross accurately on real indicator values', () => {
    const mgr = new AlertsManager();
    mgr.alerts = [];
    const a1 = mgr.addAlert('BTCUSDT', 'rsi_below');
    const a2 = mgr.addAlert('BTCUSDT', 'macd_cross_up');
    const a3 = mgr.addAlert('BTCUSDT', 'ema_cross_down');

    // Should NOT trigger when RSI is asset price (e.g. 95000) or neutral 50
    mgr.checkAlerts('BTCUSDT', 95000, { rsi: 50, macdCross: 'none', ema9_20Cross: 'none', score: 0, confidence: 50 });
    assert.equal(a1.active, true);
    assert.equal(a2.active, true);
    assert.equal(a3.active, true);

    // Trigger all three cleanly with exact indicator flags
    mgr.checkAlerts('BTCUSDT', 95000, { rsi: 24.5, macdCross: 'up', ema9_20Cross: 'down', score: 10, confidence: 60 });
    assert.equal(a1.active, false);
    assert.equal(a2.active, false);
    assert.equal(a3.active, false);
});
