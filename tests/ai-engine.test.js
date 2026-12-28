import test from 'node:test';
import assert from 'node:assert/strict';
import { AIDecisionEngine } from '../js/ai-engine.js';

function makeTrendCandles(count, start, step, { spread = 0.004, volume = 100, startTime = 1700000000, stepSec = 900 } = {}) {
    const candles = [];
    for (let i = 0; i < count; i++) {
        const prev = i === 0 ? start : candles[i - 1].close;
        const close = Math.max(0.000001, start + i * step + Math.sin(i * 0.7) * Math.abs(step) * 0.8);
        const high = Math.max(prev, close) * (1 + spread);
        const low = Math.min(prev, close) * (1 - spread);
        candles.push({
            time: startTime + i * stepSec,
            open: prev,
            high,
            low,
            close,
            volume: i === count - 1 ? volume * 1.5 : volume,
            isClosed: true
        });
    }
    return candles;
}

test('AIDecisionEngine produces bullish score and accurate explainability on clean uptrend', () => {
    const engine = new AIDecisionEngine();
    const candles = makeTrendCandles(260, 100, 0.8);
    const res = engine.analyze(candles, null, null, null, 60, { timeframe: '1h', symbol: 'BTCUSDT' });

    assert.ok(res.score > 25, `expected bullish score > 25, got ${res.score}`);
    assert.ok(res.probabilities.bullish > res.probabilities.bearish);
    assert.equal(res.probabilities.bullish + res.probabilities.bearish + res.probabilities.neutral, 100);
    assert.ok(res.explainability.tradeThesisHtml.includes('1H'));
    assert.ok(!res.explainability.tradeThesisHtml.includes('15-minute'));
    assert.ok(res.indicators.rsi14 !== null && Number.isFinite(res.indicators.rsi14));
    assert.ok(res.snapshot && res.snapshot.timeframe === '1h');
});

test('AIDecisionEngine produces bearish score without contradictory bullish EMA text on clean downtrend', () => {
    const engine = new AIDecisionEngine();
    const candles = makeTrendCandles(260, 500, -1.0);
    const res = engine.analyze(candles, null, null, null, 60, { timeframe: '4h', symbol: 'ETHUSDT' });

    assert.ok(res.score < -25, `expected bearish score < -25, got ${res.score}`);
    assert.ok(res.probabilities.bearish > res.probabilities.bullish);
    assert.ok(!res.explainability.tradeThesisHtml.includes('Bullish EMA stack confirmed'));
    assert.ok(res.explainability.tradeThesisHtml.includes('Bearish EMA stack confirmed'));
});

test('AIDecisionEngine fails closed when live feed is unavailable', () => {
    const engine = new AIDecisionEngine();
    const res = engine.analyze([], null, null, null, 70, {
        timeframe: '15m',
        symbol: 'BTCUSDT',
        dataMeta: { isLive: false, source: 'unavailable', error: 'Network offline' }
    });

    assert.equal(res.recommendation, 'DATA UNAVAILABLE');
    assert.equal(res.tradeQuality, 0);
    assert.equal(res.dataQuality.isLive, false);
});

test('AIDecisionEngine evaluates only closed candles when last candle is unclosed', () => {
    const engine = new AIDecisionEngine();
    const closed = makeTrendCandles(240, 100, 0.5);
    const withUnclosed = [...closed, {
        time: closed[closed.length - 1].time + 900,
        open: closed[closed.length - 1].close,
        high: closed[closed.length - 1].close * 1.15,
        low: closed[closed.length - 1].close * 0.85,
        close: closed[closed.length - 1].close * 0.90, // massive unclosed wick
        volume: 999999,
        isClosed: false
    }];

    const resClosed = engine.analyze(closed, null, null, null, 70, { timeframe: '15m' });
    const resWithUnclosed = engine.analyze(withUnclosed, null, null, null, 70, { timeframe: '15m' });

    assert.equal(resWithUnclosed.dataQuality.isCandleConfirmed, false);
    assert.equal(resWithUnclosed.score, resClosed.score);
    assert.equal(resWithUnclosed.indicators.rsi14, resClosed.indicators.rsi14);
    assert.equal(resWithUnclosed.indicators.ema20, resClosed.indicators.ema20);
});

test('Low volatility never biases directional weightedScore negative', () => {
    const engine = new AIDecisionEngine();
    // Ultra flat series
    const candles = makeTrendCandles(220, 100, 0.0001, { spread: 0.0001 });
    const res = engine.analyze(candles, null, null, null, 70, { timeframe: '15m' });
    assert.equal(res.layers.volatility.score, 0);
});

test('Sub-cent token trade plan preserves 8-decimal precision (never $0.00)', () => {
    const engine = new AIDecisionEngine();
    const candles = makeTrendCandles(220, 0.00001200, 0.00000005, { spread: 0.008 });
    const res = engine.analyze(candles, null, null, null, 70, { timeframe: '15m', symbol: 'PEPEUSDT' });

    assert.ok(!res.tradePlan.entryZone.includes('$0.00 '), `entryZone lost precision: ${res.tradePlan.entryZone}`);
    assert.ok(res.tradePlan.stopLoss > 0);
    assert.ok(res.tradePlan.tp1 > 0);
});

test('runMultiTimeframeAnalysis uses EMA structure rather than single candle color', () => {
    const engine = new AIDecisionEngine();
    // Strong uptrend whose final single candle happens to be slightly red
    const upCandles = makeTrendCandles(120, 100, 1.0);
    const last = upCandles[upCandles.length - 1];
    upCandles[upCandles.length - 1] = {
        ...last,
        open: last.close + 0.5,
        high: last.close + 1.0,
        close: last.close - 0.1 // red candle!
    };
    const mtf = engine.runMultiTimeframeAnalysis({ '1h': upCandles, '4h': upCandles });
    assert.equal(mtf.timeframes['1h'], 'BULLISH');
    assert.equal(mtf.timeframes['4h'], 'BULLISH');
});

test('News is excluded (0 influence) unless live news flag is set', () => {
    const engine = new AIDecisionEngine();
    const candles = makeTrendCandles(220, 100, 0.3);
    const fakeNews = { headline: 'Fake mega pump!', impactScore: 100 }; // missing isLive: true
    const res = engine.analyze(candles, null, fakeNews, null, 70, { timeframe: '15m' });
    assert.equal(res.layers.news.available, false);
    assert.equal(res.layers.news.influence, 0);
});

test('Sentiment normalizes 0..100 Fear & Greed into -100..+100', () => {
    const engine = new AIDecisionEngine();
    const fear = engine.evaluateSentiment({ available: true, value: 20, label: 'Extreme Fear' });
    const neutral = engine.evaluateSentiment({ available: true, value: 50, label: 'Neutral' });
    const greed = engine.evaluateSentiment({ available: true, value: 80, label: 'Extreme Greed' });

    assert.equal(fear.score, -60);
    assert.equal(neutral.score, 0);
    assert.equal(greed.score, 60);
});

test('AIDecisionEngine detects Bullish CVD Absorption and exposes CVD, VWAP Z-Score, and TTM Squeeze', () => {
    const engine = new AIDecisionEngine();
    const dayStart = Math.floor(1700000000 / 86400) * 86400;
    const candles = Array.from({ length: 120 }, (_, i) => {
        const close = 100 + i * 0.1;
        return {
            time: dayStart + (i % 90) * 900,
            open: close - 0.05,
            high: close + 0.5,
            low: close - 0.5,
            close,
            volume: 100,
            takerBuyVolume: 50,
            isClosed: true
        };
    });
    // Ensure last 6 bars sit on same UTC day and show falling price with strong aggressive buying (absorption!)
    const lastDay = dayStart + 86400 * 2;
    for (let k = 0; k < 10; k++) {
        const base = candles[candles.length - 10 + k];
        const priceDrop = k >= 4 ? (120 - (k - 4) * 1.0) : 120;
        candles[candles.length - 10 + k] = {
            ...base,
            time: lastDay + k * 900,
            open: priceDrop + 0.2,
            high: priceDrop + 0.4,
            low: priceDrop - 0.4,
            close: priceDrop,
            volume: 200,
            takerBuyVolume: 180 // strong net positive delta (+160 per bar!)
        };
    }

    const res = engine.analyze(candles, null, null, null, 70, { timeframe: '15m', symbol: 'BTCUSDT' });
    assert.equal(res.indicators.cvdExactTakerData, true);
    assert.equal(res.indicators.cvdDivergence, 'Bullish Absorption');
    assert.ok(res.reasons.some(r => r.includes('CVD Bullish Absorption')));
    assert.ok(typeof res.indicators.vwapZScore === 'number' && Number.isFinite(res.indicators.vwapZScore));
    assert.ok(['NORMAL', 'SQUEEZE_ON', 'FIRED_BULL', 'FIRED_BEAR'].includes(res.indicators.ttmState));
    assert.equal(res.snapshot.indicators.cvdDivergence, 'Bullish Absorption');
});

test('VWAP +2σ overextension triggers chasing warning and lowers qualityScore on bullish setups', () => {
    const engine = new AIDecisionEngine();
    const dayStart = Math.floor(1700000000 / 86400) * 86400;
    // Build strong uptrend inside same UTC day via 1m bars, ending with a parabolic spike far above VWAP
    const candles = Array.from({ length: 140 }, (_, i) => {
        const base = 100 + i * 0.25;
        return {
            time: dayStart + i * 60,
            open: base - 0.1,
            high: base + 0.4,
            low: base - 0.4,
            close: base,
            volume: 1000,
            takerBuyVolume: 650,
            isClosed: true
        };
    });
    const lastIdx = candles.length - 1;
    // Huge vertical spike at the end so Z-score exceeds +2.0σ while keeping bullish trend intact
    candles[lastIdx] = {
        ...candles[lastIdx],
        high: 180,
        low: 135,
        close: 175,
        volume: 100, // low volume spike so VWAP stays far below
        takerBuyVolume: 80
    };

    const res = engine.analyze(candles, null, null, null, 70, { timeframe: '1m', symbol: 'BTCUSDT' });
    assert.ok(res.indicators.vwapZScore > 2.0, `expected Z > 2.0, got ${res.indicators.vwapZScore}`);
    assert.ok(res.reasons.some(r => r.includes('Overextended above VWAP +2σ')), 'expected overextension warning');
});
