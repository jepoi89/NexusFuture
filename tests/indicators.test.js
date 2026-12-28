import test from 'node:test';
import assert from 'node:assert/strict';
import {
    calculateSMA,
    calculateEMA,
    calculateRSI,
    calculateMACD,
    calculateATR,
    calculateSuperTrend,
    calculateHistoricalVolatility,
    calculateVWAP,
    calculateIchimoku,
    calculateStochasticRSI,
    calculateCVD,
    calculateVWAPBands,
    calculateTTMSqueeze
} from '../js/indicators.js';

function makeCandles(closes, { startTime = 1700000000, stepSec = 900, spread = 0.005, volume = 100 } = {}) {
    return closes.map((close, i) => ({
        time: startTime + i * stepSec,
        open: i === 0 ? close : closes[i - 1],
        high: close * (1 + spread),
        low: close * (1 - spread),
        close,
        volume,
        isClosed: true
    }));
}

test('SMA computes exact sliding mean', () => {
    const candles = makeCandles([10, 20, 30, 40, 50]);
    const sma = calculateSMA(candles, 3);
    assert.deepEqual(sma, [null, null, 20, 30, 40]);
});

test('EMA seeds with SMA and applies smoothing factor', () => {
    const candles = makeCandles([10, 20, 30, 40, 50]);
    const ema = calculateEMA(candles, 3);
    assert.equal(ema[0], null);
    assert.equal(ema[1], null);
    assert.equal(ema[2], 20); // SMA(10,20,30)
    assert.equal(ema[3], 30); // 40 * 0.5 + 20 * 0.5
    assert.equal(ema[4], 40); // 50 * 0.5 + 30 * 0.5
});

test('RSI returns 100 on strictly rising series and ~0 on strictly falling series', () => {
    const rising = makeCandles(Array.from({ length: 30 }, (_, i) => 100 + i));
    const falling = makeCandles(Array.from({ length: 30 }, (_, i) => 200 - i));
    const rsiUp = calculateRSI(rising, 14);
    const rsiDown = calculateRSI(falling, 14);
    assert.equal(rsiUp[13], null);
    assert.equal(rsiUp[29], 100);
    assert.equal(rsiDown[29], 0);
});

test('MACD signal line starts only after valid MACD warm-up (no zero-padding)', () => {
    const closes = Array.from({ length: 60 }, (_, i) => 100 + i * 0.5);
    const candles = makeCandles(closes);
    const { macdLine, signalLine, histogram } = calculateMACD(candles, 12, 26, 9);

    // slowEma (26) first valid index is 25
    for (let i = 0; i < 25; i++) assert.equal(macdLine[i], null);
    assert.ok(typeof macdLine[25] === 'number');

    // signalLine (9) over valid MACD starting at 25 -> first valid index is 25 + 8 = 33
    for (let i = 0; i < 33; i++) {
        assert.equal(signalLine[i], null);
        assert.equal(histogram[i], null);
    }

    // Verify exact SMA seed at index 33
    const expectedSeed = macdLine.slice(25, 34).reduce((s, v) => s + v, 0) / 9;
    assert.ok(Math.abs(signalLine[33] - expectedSeed) < 1e-10);
    assert.ok(Math.abs(histogram[33] - (macdLine[33] - signalLine[33])) < 1e-10);
});

test('ATR initializes bar 0 with high-low and computes Wilder smoothing', () => {
    const candles = Array.from({ length: 20 }, (_, i) => ({
        time: 1700000000 + i * 900,
        open: 100,
        high: 105,
        low: 95,
        close: 100,
        volume: 100
    }));
    const atr = calculateATR(candles, 14);
    assert.equal(atr[12], null);
    // Every TR is exactly 10 (no artificial 0 at index 0)
    assert.ok(Math.abs(atr[13] - 10) < 1e-10);
    assert.ok(Math.abs(atr[19] - 10) < 1e-10);
});

test('SuperTrend stays bullish in steady uptrend and flips only on proper band breach', () => {
    const closes = Array.from({ length: 60 }, (_, i) => 100 + i * 2);
    const candles = makeCandles(closes, { spread: 0.005 });
    const st = calculateSuperTrend(candles, 10, 3);

    // After warm-up, steady uptrend must remain +1 without whipsawing
    for (let i = 15; i < candles.length; i++) {
        assert.equal(st.trend[i], 1, `expected bullish trend at index ${i}`);
        assert.ok(st.supertrend[i] < candles[i].close);
    }

    // Append sharp breakdown below finalLower
    const lastSt = st.supertrend[st.supertrend.length - 1];
    candles.push({
        time: candles[candles.length - 1].time + 900,
        open: candles[candles.length - 1].close,
        high: candles[candles.length - 1].close,
        low: lastSt - 10,
        close: lastSt - 8,
        volume: 500
    });
    const stAfterDrop = calculateSuperTrend(candles, 10, 3);
    assert.equal(stAfterDrop.trend[stAfterDrop.trend.length - 1], -1);
});

test('Historical Volatility scales accurately by timeframe', () => {
    const closes = Array.from({ length: 40 }, (_, i) => 100 * (1 + (i % 2 === 0 ? 0.005 : -0.005)));
    const candles = makeCandles(closes);
    const hv1d = calculateHistoricalVolatility(candles, 20, '1d');
    const hv15m = calculateHistoricalVolatility(candles, 20, '15m');

    const last1d = hv1d[hv1d.length - 1];
    const last15m = hv15m[hv15m.length - 1];
    // 15m has 96 bars/day => sqrt(96) ~= 9.798x higher annualized HV than 1d for same bar returns
    const ratio = last15m / last1d;
    assert.ok(Math.abs(ratio - Math.sqrt(96)) < 0.01, `expected ratio ~9.80, got ${ratio}`);
});

test('VWAP resets at UTC 00:00 daily boundary', () => {
    const dayStart = Math.floor(1700000000 / 86400) * 86400;
    const candles = [
        { time: dayStart + 3600, open: 100, high: 102, low: 98, close: 100, volume: 1000 },
        { time: dayStart + 7200, open: 100, high: 102, low: 98, close: 100, volume: 1000 },
        // Next UTC day jumps to 200
        { time: dayStart + 86400 + 3600, open: 200, high: 203, low: 197, close: 200, volume: 10 }
    ];
    const vwap = calculateVWAP(candles);
    assert.equal(vwap[0], 100);
    assert.equal(vwap[1], 100);
    // Reset cleanly on new day — must equal 200, NOT weighted average with day 1's 1000 volume!
    assert.equal(vwap[2], 200);
});

test('Ichimoku displaces Senkou A/B forward by 26 bars without look-ahead chikou', () => {
    const closes = Array.from({ length: 120 }, (_, i) => 100 + i);
    const candles = makeCandles(closes);
    const ichi = calculateIchimoku(candles, 9, 26, 52, 26);

    // At bar 90, senkouA should equal spanARaw at bar 64 (90 - 26)
    assert.equal(ichi.senkouA[90], ichi.spanARaw[64]);
    assert.equal(ichi.senkouB[90], ichi.spanBRaw[64]);
    // Chikou at bar 90 equals close at bar 90 (no look-ahead)
    assert.equal(ichi.chikou[90], candles[90].close);
});

test('Stochastic RSI returns null cleanly during warm-up without NaN/zero artifacts', () => {
    const closes = Array.from({ length: 60 }, (_, i) => 100 + Math.sin(i / 3) * 5 + i * 0.2);
    const candles = makeCandles(closes);
    const { k, d } = calculateStochasticRSI(candles, 14, 14, 3, 3);
    assert.equal(k[0], null);
    assert.equal(d[0], null);
    const lastK = k[k.length - 1];
    const lastD = d[d.length - 1];
    assert.ok(Number.isFinite(lastK) && lastK >= 0 && lastK <= 100);
    assert.ok(Number.isFinite(lastD) && lastD >= 0 && lastD <= 100);
});

test('CVD uses exact takerBuyVolume (2 * takerBuy - vol) and resets at UTC midnight', () => {
    const dayStart = Math.floor(1700000000 / 86400) * 86400;
    const candles = [
        { time: dayStart + 900, open: 100, high: 102, low: 99, close: 101, volume: 100, takerBuyVolume: 70 }, // delta = +40
        { time: dayStart + 1800, open: 101, high: 103, low: 100, close: 100, volume: 100, takerBuyVolume: 30 }, // delta = -40 -> cvd = 0
        { time: dayStart + 2700, open: 100, high: 104, low: 99, close: 103, volume: 200, takerBuyVolume: 150 }, // delta = +100 -> cvd = 100
        // Next UTC day resets cvd to bar delta
        { time: dayStart + 86400 + 900, open: 103, high: 105, low: 102, close: 104, volume: 100, takerBuyVolume: 60 } // delta = +20 -> cvd = 20
    ];
    const res = calculateCVD(candles);
    assert.equal(res.hasExactTakerData, true);
    assert.deepEqual(res.delta, [40, -40, 100, 20]);
    assert.deepEqual(res.cvd, [40, 0, 100, 20]);
});

test('VWAP bands compute ordered ±1σ/±2σ bands, exact Z-score, and reset at UTC midnight', () => {
    const dayStart = Math.floor(1700000000 / 86400) * 86400;
    const candles = [
        { time: dayStart + 900, open: 100, high: 100, low: 100, close: 100, volume: 100 },
        { time: dayStart + 1800, open: 110, high: 110, low: 110, close: 110, volume: 100 },
        // New day resets variance cleanly
        { time: dayStart + 86400 + 900, open: 200, high: 200, low: 200, close: 200, volume: 50 }
    ];
    const vb = calculateVWAPBands(candles);
    // At bar 1: equal weights of 100 and 110 => vwap = 105, variance = 25, stdDev = 5
    assert.ok(Math.abs(vb.vwap[1] - 105) < 1e-10);
    assert.ok(Math.abs(vb.stdDev[1] - 5) < 1e-10);
    assert.ok(Math.abs(vb.upper1[1] - 110) < 1e-10);
    assert.ok(Math.abs(vb.lower1[1] - 100) < 1e-10);
    assert.ok(Math.abs(vb.upper2[1] - 115) < 1e-10);
    assert.ok(Math.abs(vb.lower2[1] - 95) < 1e-10);
    assert.ok(Math.abs(vb.zScore[1] - 1.0) < 1e-10);
    // New UTC day resets cleanly
    assert.equal(vb.vwap[2], 200);
    assert.equal(vb.stdDev[2], 0);
});

test('TTM Squeeze detects tight compression and breakout fire', () => {
    const start = 1700000000;
    // 35 tight low-close-variance bars with wide high-low wicks so BB sits strictly inside KC
    const candles = Array.from({ length: 35 }, (_, i) => ({
        time: start + i * 900,
        open: 100,
        high: 103,
        low: 97,
        close: 100 + (i % 2 === 0 ? 0.1 : -0.1),
        volume: 100
    }));
    const sqOn = calculateTTMSqueeze(candles);
    assert.equal(sqOn.squeezeOn[34], true, 'expected squeeze ON during tight closes with wide ATR wicks');

    // Sudden breakout bars push BB outside KC -> squeeze fires bullish!
    for (let i = 0; i < 6; i++) {
        const c = 108 + i * 6;
        candles.push({
            time: start + (35 + i) * 900,
            open: c - 2,
            high: c + 1,
            low: c - 2.5,
            close: c,
            volume: 500
        });
    }
    const sqFired = calculateTTMSqueeze(candles);
    const firedAny = sqFired.squeezeFired.slice(35).some(Boolean);
    assert.equal(firedAny, true, 'expected squeezeFired to trigger on breakout');
    assert.ok(sqFired.momentum[sqFired.momentum.length - 1] > 0);
});
