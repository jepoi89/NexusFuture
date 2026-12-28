/**
 * Deterministic Market Intelligence Engine
 * Evaluates verified closed-candle technical, structural, volume, momentum,
 * multi-timeframe, and optional live news/sentiment layers.
 * Produces a single validated MarketContextSnapshot for both UI and future AI/LLM synthesis.
 */

import {
    calculateEMA,
    calculateSMA,
    calculateRSI,
    calculateMACD,
    calculateATR,
    calculateADX,
    calculateStochasticRSI,
    calculateBollingerBands,
    calculateParabolicSAR,
    calculateSuperTrend,
    calculateIchimoku,
    calculateCCI,
    calculateROC,
    calculateMomentum,
    calculateHistoricalVolatility,
    calculateBBW,
    calculateKeltnerChannels,
    calculateVWAP,
    calculateOBV,
    calculateCVD,
    calculateVWAPBands,
    calculateTTMSqueeze
} from './indicators.js';

import { detectPatterns } from './patterns.js';
import { formatPrice, formatVolume } from './utils.js';
import { SMCEngine } from './smc-engine.js';
import { RiskCalculator } from './risk.js';

export class AIDecisionEngine {
    constructor() {
        this.smcEngine = new SMCEngine();
        this.riskCalculator = new RiskCalculator();
    }

    /**
     * Core Market Intelligence Multi-Layer Evaluation
     * @param {Array<object>} candles - Historical candles (last may have isClosed: false)
     * @param {object|null} mtfData - Optional multi-timeframe candles map
     * @param {object|null} newsFeed - Optional live news input (requires isLive: true)
     * @param {object|null} sentimentData - Optional live sentiment input (requires available: true)
     * @param {number} minAcceptableScore - User configurable trade quality threshold (0-100)
     * @param {object} options - { timeframe, derivativesData, dataMeta, symbol }
     */
    analyze(candles, mtfData = null, newsFeed = null, sentimentData = null, minAcceptableScore = 70, options = {}) {
        const timeframe = options.timeframe || '15m';
        const derivativesData = options.derivativesData || null;
        const dataMeta = options.dataMeta || (candles && candles.meta) || null;
        const symbol = options.symbol || (candles && candles.symbol) || '';

        // Fail-closed check when live market feed is unavailable
        if (dataMeta && dataMeta.isLive === false) {
            return this._buildUnavailablePayload(
                dataMeta.error || 'No live exchange feed available. Analysis paused to prevent inaccurate signals.',
                symbol,
                timeframe,
                dataMeta
            );
        }

        if (!candles || candles.length < 100) {
            return this._buildUnavailablePayload(
                'Not enough candle data (minimum 100 bars required) for Market Intelligence evaluation.',
                symbol,
                timeframe,
                dataMeta
            );
        }

        // Closed-candle separation: never fire signals from a forming/repainting candle
        const rawLast = candles[candles.length - 1];
        const livePrice = rawLast.close;
        const hasUnclosedLast = rawLast.isClosed === false && candles.length > 100;
        const evalCandles = hasUnclosedLast ? candles.slice(0, -1) : candles;
        const isCandleConfirmed = !hasUnclosedLast;

        const idx = evalCandles.length - 1;
        const currentCandle = evalCandles[idx];
        const lastClose = currentCandle.close;

        // ==========================================
        // 0. COMPUTE ALL PRIMARY TECHNICAL INDICATORS
        // ==========================================
        const ema9 = calculateEMA(evalCandles, 9);
        const ema20 = calculateEMA(evalCandles, 20);
        const ema50 = calculateEMA(evalCandles, 50);
        const ema100 = calculateEMA(evalCandles, 100);
        const ema200 = calculateEMA(evalCandles, 200);
        const sma200 = calculateSMA(evalCandles, 200);
        const vwap = calculateVWAP(evalCandles);
        const obv = calculateOBV(evalCandles);
        const atr = calculateATR(evalCandles, 14);
        const adx = calculateADX(evalCandles, 14);
        const rsi = calculateRSI(evalCandles, 14);
        const macd = calculateMACD(evalCandles, 12, 26, 9);
        const stochRsi = calculateStochasticRSI(evalCandles, 14, 14, 3, 3);
        const bb = calculateBollingerBands(evalCandles, 20, 2);
        const supertrend = calculateSuperTrend(evalCandles, 10, 3);
        const ichimoku = calculateIchimoku(evalCandles);
        const psar = calculateParabolicSAR(evalCandles);

        const cci = calculateCCI(evalCandles, 20);
        const roc = calculateROC(evalCandles, 14);
        const momentum = calculateMomentum(evalCandles, 14);
        const hv = calculateHistoricalVolatility(evalCandles, 20, timeframe);
        const bbw = calculateBBW(evalCandles, 20, 2);
        const kc = calculateKeltnerChannels(evalCandles, 20, 10, 2);

        // High-probability edge indicators (Order Flow Delta, Fair Value Stretch, Volatility Squeeze)
        const cvdRes = calculateCVD(evalCandles);
        const vwapBands = calculateVWAPBands(evalCandles);
        const ttm = calculateTTMSqueeze(evalCandles, 20, 2, 20, 20, 1.5);

        const currentRsi = rsi[idx];
        const currentAdx = adx.adx[idx];
        const currentAtr = atr[idx] || (lastClose * 0.01);
        const currentHv = hv[idx] !== null ? hv[idx] : 0;
        const currentBbw = bbw[idx] !== null ? bbw[idx] : 0;

        // CVD slope & Absorption / Exhaustion Divergence (5-bar closed lookback)
        const curCvd = cvdRes.cvd[idx];
        const curDelta = cvdRes.delta[idx];
        let cvdDivergence = 'None';
        let cvdScoreAdjust = 0;
        if (idx >= 5) {
            const cvdSlope = curCvd - cvdRes.cvd[idx - 5];
            const priceDiff = lastClose - evalCandles[idx - 5].close;
            if (priceDiff < 0 && cvdSlope > 0) {
                cvdDivergence = 'Bullish Absorption';
                cvdScoreAdjust = 35;
            } else if (priceDiff > 0 && cvdSlope < 0) {
                cvdDivergence = 'Bearish Exhaustion';
                cvdScoreAdjust = -35;
            } else if (curDelta > 0 && cvdSlope > 0) {
                cvdScoreAdjust = 20;
            } else if (curDelta < 0 && cvdSlope < 0) {
                cvdScoreAdjust = -20;
            }
        }

        // TTM Squeeze regime state
        const ttmOn = ttm.squeezeOn[idx];
        const ttmFired = ttm.squeezeFired[idx];
        const ttmMom = ttm.momentum[idx];
        let ttmState = 'NORMAL';
        if (ttmFired && ttmMom !== null && ttmMom > 0) ttmState = 'FIRED_BULL';
        else if (ttmFired && ttmMom !== null && ttmMom < 0) ttmState = 'FIRED_BEAR';
        else if (ttmOn === true) ttmState = 'SQUEEZE_ON';

        const currentVwapZ = vwapBands.zScore[idx];

        // Exact crossover flags (for Alerts & Explainability)
        let macdCross = 'none';
        if (idx > 0 && macd.macdLine[idx] !== null && macd.signalLine[idx] !== null &&
            macd.macdLine[idx - 1] !== null && macd.signalLine[idx - 1] !== null) {
            if (macd.macdLine[idx] > macd.signalLine[idx] && macd.macdLine[idx - 1] <= macd.signalLine[idx - 1]) {
                macdCross = 'up';
            } else if (macd.macdLine[idx] < macd.signalLine[idx] && macd.macdLine[idx - 1] >= macd.signalLine[idx - 1]) {
                macdCross = 'down';
            }
        }

        let ema9_20Cross = 'none';
        if (idx > 0 && ema9[idx] !== null && ema20[idx] !== null && ema9[idx - 1] !== null && ema20[idx - 1] !== null) {
            if (ema9[idx] > ema20[idx] && ema9[idx - 1] <= ema20[idx - 1]) {
                ema9_20Cross = 'up';
            } else if (ema9[idx] < ema20[idx] && ema9[idx - 1] >= ema20[idx - 1]) {
                ema9_20Cross = 'down';
            }
        }

        const indicators = {
            ema9: ema9[idx],
            ema20: ema20[idx],
            ema50: ema50[idx],
            ema100: ema100[idx],
            ema200: ema200[idx],
            sma200: sma200[idx],
            vwap: vwap[idx],
            rsi14: currentRsi,
            adx14: currentAdx,
            plusDI: adx.plusDI[idx],
            minusDI: adx.minusDI[idx],
            atr14: currentAtr,
            macdLine: macd.macdLine[idx],
            macdSignal: macd.signalLine[idx],
            macdHistogram: macd.histogram[idx],
            macdCross,
            ema9_20Cross,
            stochK: stochRsi.k[idx],
            stochD: stochRsi.d[idx],
            bbUpper: bb.upper[idx],
            bbMiddle: bb.middle[idx],
            bbLower: bb.lower[idx],
            bbw: currentBbw,
            hvAnnualized: currentHv,
            supertrendValue: supertrend.supertrend[idx],
            supertrendDir: supertrend.trend[idx],
            psar: psar[idx],
            cci20: cci[idx],
            roc14: roc[idx],
            momentum14: momentum[idx],
            cvd: curCvd,
            cvdDelta: curDelta,
            cvdDivergence,
            cvdExactTakerData: cvdRes.hasExactTakerData,
            vwapUpper1: vwapBands.upper1[idx],
            vwapLower1: vwapBands.lower1[idx],
            vwapUpper2: vwapBands.upper2[idx],
            vwapLower2: vwapBands.lower2[idx],
            vwapZScore: currentVwapZ,
            ttmSqueezeOn: ttmOn,
            ttmSqueezeFired: ttmFired,
            ttmMomentum: ttmMom,
            ttmState
        };

        // ==========================================
        // LAYERS 1 - 10
        // ==========================================
        const marketStructure = this.evaluateMarketStructure(evalCandles, ema20, ema50, ema200, adx);
        const priceAction = this.evaluatePriceAction(evalCandles, marketStructure, ema50, ema200, vwap, bb);
        const volumeInt = this.evaluateVolume(evalCandles, obv);
        volumeInt.cvd = curCvd;
        volumeInt.cvdDelta = curDelta;
        volumeInt.cvdDivergence = cvdDivergence;
        volumeInt.cvdExactTakerData = cvdRes.hasExactTakerData;
        volumeInt.score = Math.max(-100, Math.min(100, volumeInt.score + cvdScoreAdjust));
        const momentumInt = this.evaluateMomentum(evalCandles, rsi, macd, stochRsi, adx, cci, roc, momentum);
        const trendConfirmation = this.evaluateTrendConfirmation(evalCandles, ema9, ema20, ema50, ema100, ema200, sma200, vwap, supertrend, ichimoku, psar);
        const volatilityInt = this.evaluateVolatility(evalCandles, currentAtr, currentHv, currentBbw, kc);
        const candlestickInt = this.evaluateCandlesticks(evalCandles, priceAction, rsi);
        const mtfInt = this.evaluateMultiTimeframe(mtfData);
        const newsInt = this.evaluateNews(newsFeed);
        const sentimentInt = this.evaluateSentiment(sentimentData);

        // ==========================================
        // LAYER 11 — Directional Probability Engine
        // (No double counting, no volatility in direction, normalize over available layers only)
        // ==========================================
        const layerEntries = [
            { key: 'trendConfirmation', weight: 0.25, score: trendConfirmation.score, active: true },
            { key: 'marketStructure', weight: 0.20, score: marketStructure.score, active: true },
            { key: 'momentum', weight: 0.15, score: momentumInt.score, active: true },
            { key: 'multiTimeframe', weight: 0.15, score: mtfInt.score, active: mtfInt.available },
            { key: 'volume', weight: 0.10, score: volumeInt.score, active: true },
            { key: 'priceAction', weight: 0.10, score: priceAction.score, active: true },
            { key: 'candlesticks', weight: 0.05, score: candlestickInt.score, active: true },
            { key: 'news', weight: 0.10, score: newsInt.influence, active: newsInt.available },
            { key: 'sentiment', weight: 0.05, score: sentimentInt.score, active: sentimentInt.available }
        ];

        const activeEntries = layerEntries.filter(e => e.active);
        const totalActiveWeight = activeEntries.reduce((sum, e) => sum + e.weight, 0) || 1;

        const dynamicAdjustmentReasons = [];
        if (newsInt.available && Math.abs(newsInt.influence) > 30) {
            dynamicAdjustmentReasons.push('High live news impact detected in composite score.');
        }

        const normalizedEntries = activeEntries.map(e => ({
            ...e,
            normWeight: e.weight / totalActiveWeight
        }));

        const weightedScore = normalizedEntries.reduce((sum, e) => sum + e.score * e.normWeight, 0);
        const weightedAbsSum = normalizedEntries.reduce((sum, e) => sum + Math.abs(e.score) * e.normWeight, 0);

        // Consensus ratio: 1.0 = full directional agreement, 0.0 = complete contradiction
        const consensusRatio = weightedAbsSum > 0 ? Math.abs(weightedScore) / weightedAbsSum : 0;

        // Probabilities (always sum to 100)
        let bullishProb = 0;
        let bearishProb = 0;
        let neutralProb = 0;

        if (weightedScore > 10) {
            bullishProb = Math.min(95, 33 + Math.round((weightedScore - 10) * 0.62));
            bearishProb = Math.max(5, Math.round((100 - bullishProb) * 0.3));
            neutralProb = 100 - bullishProb - bearishProb;
        } else if (weightedScore < -10) {
            bearishProb = Math.min(95, 33 + Math.round((Math.abs(weightedScore) - 10) * 0.62));
            bullishProb = Math.max(5, Math.round((100 - bearishProb) * 0.3));
            neutralProb = 100 - bearishProb - bullishProb;
        } else {
            neutralProb = Math.min(85, 34 + Math.round((10 - Math.abs(weightedScore)) * 4));
            bullishProb = Math.round((100 - neutralProb) / 2);
            bearishProb = 100 - neutralProb - bullishProb;
        }
        const sumProbs = bullishProb + bearishProb + neutralProb;
        if (sumProbs !== 100) neutralProb += (100 - sumProbs);

        // ==========================================
        // LAYER 12 — Trade Quality Engine (rewards consensus, penalizes contradiction)
        // ==========================================
        let qualityScore = Math.round((Math.abs(weightedScore) * 0.7 + weightedAbsSum * 0.3) * consensusRatio);

        if (marketStructure.trendStrength === 'Strong') qualityScore += 10;
        else if (marketStructure.trendStrength === 'Moderate') qualityScore += 5;

        if (mtfInt.available) {
            if (mtfInt.agreement === 'Full Alignment') qualityScore += 10;
            else if (mtfInt.agreement === 'Trend Conflict') qualityScore -= 12;
        }

        qualityScore += volatilityInt.qualityModifier;

        // VWAP ±2σ Stretch Filter (penalizes chasing overextended entries; rewards pullbacks within ±1σ)
        const edgeReasons = [];
        if (cvdDivergence === 'Bullish Absorption') {
            edgeReasons.push(`CVD Bullish Absorption detected (${cvdRes.hasExactTakerData ? 'exact taker flow' : 'intrabar estimate'}).`);
        } else if (cvdDivergence === 'Bearish Exhaustion') {
            edgeReasons.push(`CVD Bearish Exhaustion detected (${cvdRes.hasExactTakerData ? 'exact taker flow' : 'intrabar estimate'}).`);
        }

        if (weightedScore > 20 && currentVwapZ > 2.0) {
            qualityScore -= 12;
            edgeReasons.push(`Overextended above VWAP +2σ (Z=${currentVwapZ.toFixed(2)}) — chasing risk.`);
        } else if (weightedScore < -20 && currentVwapZ < -2.0) {
            qualityScore -= 12;
            edgeReasons.push(`Overextended below VWAP -2σ (Z=${currentVwapZ.toFixed(2)}) — mean-reversion risk.`);
        } else if (Math.abs(weightedScore) >= 20 && Math.abs(currentVwapZ) <= 1.0) {
            qualityScore += 5;
            edgeReasons.push(`High-probability entry zone within VWAP ±1σ (Z=${currentVwapZ.toFixed(2)}).`);
        }

        // TTM Squeeze Regime & Breakout Release
        if (ttmState === 'FIRED_BULL' && weightedScore > 0) {
            qualityScore += 10;
            edgeReasons.push('TTM Squeeze fired bullish — high-probability volatility expansion.');
        } else if (ttmState === 'FIRED_BEAR' && weightedScore < 0) {
            qualityScore += 10;
            edgeReasons.push('TTM Squeeze fired bearish — high-probability volatility expansion.');
        } else if (ttmState === 'SQUEEZE_ON') {
            qualityScore -= 5;
            edgeReasons.push('TTM Squeeze active (compression) — wait for breakout release.');
        }

        if (newsInt.available) {
            if (weightedScore > 20 && newsInt.influence < -20) qualityScore -= 15;
            if (weightedScore < -20 && newsInt.influence > 20) qualityScore -= 15;
        }

        qualityScore = Math.max(0, Math.min(100, qualityScore));

        let tradeQualityRating = 'Avoid Trade';
        if (qualityScore >= 90) tradeQualityRating = 'High Probability';
        else if (qualityScore >= 80) tradeQualityRating = 'Good Setup';
        else if (qualityScore >= 70) tradeQualityRating = 'Average';
        else if (qualityScore >= 55) tradeQualityRating = 'Weak';

        // Clean short recommendation string + separate summary
        let recommendedAction = 'WAIT';
        let currentBias = 'Neutral';
        let recommendationSummary = 'No high-conviction setup is currently present. Market conditions remain mixed; waiting for additional confirmation is the lower-risk approach.';

        if (weightedScore >= 55 && qualityScore >= minAcceptableScore) {
            recommendedAction = 'Strong Long';
            currentBias = 'Bullish';
            recommendationSummary = `Strong bullish confluence across closed ${timeframe} candles (score ${Math.round(weightedScore)}, quality ${qualityScore}/100).`;
        } else if (weightedScore >= 25 && qualityScore >= minAcceptableScore) {
            recommendedAction = 'Long';
            currentBias = 'Bullish';
            recommendationSummary = `Bullish alignment meets threshold on closed ${timeframe} candles (score ${Math.round(weightedScore)}, quality ${qualityScore}/100).`;
        } else if (weightedScore <= -55 && qualityScore >= minAcceptableScore) {
            recommendedAction = 'Strong Short';
            currentBias = 'Bearish';
            recommendationSummary = `Strong bearish confluence across closed ${timeframe} candles (score ${Math.round(weightedScore)}, quality ${qualityScore}/100).`;
        } else if (weightedScore <= -25 && qualityScore >= minAcceptableScore) {
            recommendedAction = 'Short';
            currentBias = 'Bearish';
            recommendationSummary = `Bearish alignment meets threshold on closed ${timeframe} candles (score ${Math.round(weightedScore)}, quality ${qualityScore}/100).`;
        } else if (weightedScore >= 12) {
            recommendedAction = 'WAIT';
            currentBias = 'Bullish';
            recommendationSummary = `Mild bullish lean (score ${Math.round(weightedScore)}), but quality (${qualityScore}/100) or score is below threshold (${minAcceptableScore}).`;
        } else if (weightedScore <= -12) {
            recommendedAction = 'WAIT';
            currentBias = 'Bearish';
            recommendationSummary = `Mild bearish lean (score ${Math.round(weightedScore)}), but quality (${qualityScore}/100) or score is below threshold (${minAcceptableScore}).`;
        }

        const confidenceBreakdown = this.calculateConfidenceBreakdown(
            marketStructure,
            priceAction,
            volumeInt,
            momentumInt,
            trendConfirmation,
            volatilityInt,
            newsInt,
            consensusRatio
        );

        const tradePlan = this.generateTradePlan(evalCandles, recommendedAction, currentBias, priceAction, currentAtr);
        const smc = this.smcEngine.analyze(evalCandles);

        const explainability = this.generateExplainability(
            evalCandles,
            recommendedAction,
            currentBias,
            qualityScore,
            marketStructure,
            priceAction,
            volumeInt,
            momentumInt,
            trendConfirmation,
            volatilityInt,
            newsInt,
            sentimentInt,
            tradePlan,
            indicators,
            timeframe,
            derivativesData,
            smc
        );

        const transparentReasons = [];
        if (marketStructure.bias === 'Strong Uptrend') transparentReasons.push('Strong uptrend market structure confirmed.');
        else if (marketStructure.bias === 'Strong Downtrend') transparentReasons.push('Strong downtrend market structure confirmed.');
        else transparentReasons.push(`Market structure evaluated as ${marketStructure.bias.toLowerCase()}.`);

        if (trendConfirmation.reasons.length > 0) transparentReasons.push(...trendConfirmation.reasons.slice(0, 3));
        if (priceAction.patternsDetected.length > 0) transparentReasons.push(`Price action patterns: ${priceAction.patternsDetected.join(', ')}.`);
        transparentReasons.push(`Volume confirmation: ${volumeInt.confirmation} (RVOL ${volumeInt.rvol.toFixed(2)}x, OBV ${volumeInt.obvTrend}).`);
        if (candlestickInt.reasons.length > 0) transparentReasons.push(...candlestickInt.reasons);
        if (momentumInt.reasons.length > 0) transparentReasons.push(...momentumInt.reasons.slice(0, 2));
        if (newsInt.available && newsInt.headline) transparentReasons.push(`Live News: "${newsInt.headline}"`);
        if (sentimentInt.available && sentimentInt.reasons.length > 0) transparentReasons.push(sentimentInt.reasons[0]);
        transparentReasons.push(...edgeReasons);
        transparentReasons.push(...dynamicAdjustmentReasons);

        const dataQuality = {
            isLive: dataMeta ? Boolean(dataMeta.isLive) : true,
            source: dataMeta?.source || 'provided',
            fetchedAt: dataMeta?.fetchedAt || Date.now(),
            isCandleConfirmed,
            evaluatedCandleTime: currentCandle.time,
            livePrice,
            newsAvailable: newsInt.available,
            sentimentAvailable: sentimentInt.available,
            derivativesAvailable: Boolean(derivativesData && derivativesData.available)
        };

        const snapshot = {
            symbol,
            timeframe,
            livePrice,
            evaluatedClose: lastClose,
            evaluatedCandleTime: currentCandle.time,
            isCandleConfirmed,
            score: Math.round(weightedScore),
            consensus: Number(consensusRatio.toFixed(3)),
            tradeQuality: qualityScore,
            recommendation: recommendedAction,
            currentMarketBias: currentBias,
            indicators,
            marketStructure: {
                bias: marketStructure.bias,
                structure: marketStructure.currentMarketStructure,
                trendStrength: marketStructure.trendStrength,
                swingHigh: marketStructure.swingHigh,
                swingLow: marketStructure.swingLow,
                bos: marketStructure.bos,
                choch: marketStructure.choch,
                liquiditySweep: marketStructure.liquiditySweep
            },
            mtfAgreement: mtfInt.agreement,
            derivatives: derivativesData,
            tradePlan,
            dataQuality
        };

        return {
            score: Math.round(weightedScore),
            consensus: Number(consensusRatio.toFixed(3)),
            recommendation: recommendedAction,
            recommendationSummary,
            confidence: `${qualityScore}%`,
            reasons: transparentReasons,
            probabilities: {
                bullish: bullishProb,
                bearish: bearishProb,
                neutral: neutralProb
            },
            tradeQuality: qualityScore,
            tradeQualityRating,
            currentMarketBias: currentBias,
            trendStrength: marketStructure.trendStrength,
            volatilityRating: volatilityInt.rating,
            riskLevel: volatilityInt.suitability === 'High-Risk Conditions' ? 'High' : (volatilityInt.suitability === 'No Trade' ? 'Extreme' : 'Moderate'),
            confidenceBreakdown,
            explainability,
            indicators,
            dataQuality,
            snapshot,
            layers: {
                marketStructure,
                priceAction,
                volume: volumeInt,
                momentum: momentumInt,
                trendConfirmation,
                volatility: volatilityInt,
                candlesticks: candlestickInt,
                multiTimeframe: mtfInt,
                news: newsInt,
                sentiment: sentimentInt
            },
            tradePlan,
            smc
        };
    }

    _buildUnavailablePayload(reason, symbol, timeframe, dataMeta) {
        return {
            score: 0,
            consensus: 0,
            recommendation: 'DATA UNAVAILABLE',
            recommendationSummary: reason,
            confidence: '0%',
            reasons: [reason],
            probabilities: { bullish: 0, bearish: 0, neutral: 100 },
            tradeQuality: 0,
            tradeQualityRating: 'Avoid Trade',
            currentMarketBias: 'Neutral',
            trendStrength: 'Unavailable',
            volatilityRating: 'Unavailable',
            riskLevel: 'Extreme',
            confidenceBreakdown: { trend: 0, marketStructure: 0, momentum: 0, volume: 0, news: 0, supportResistance: 0, risk: 0 },
            explainability: {
                marketContext: reason,
                whySetupExists: `<p class="text-xs text-red-400">${reason}</p>`,
                tradeThesisHtml: `<p class="text-xs text-red-400">${reason}</p>`,
                supportingEvidence: [],
                contradictingEvidence: [reason],
                currentRiskFactors: reason,
                invalidationLevel: 0,
                confidenceLevel: '0%',
                alternativeScenario: 'Restore live data connection before evaluating trades.',
                keyLevelsToWatch: []
            },
            indicators: {},
            dataQuality: {
                isLive: false,
                source: dataMeta?.source || 'unavailable',
                fetchedAt: dataMeta?.fetchedAt || Date.now(),
                isCandleConfirmed: false,
                reason
            },
            snapshot: { symbol, timeframe, isLive: false, reason },
            layers: {
                marketStructure: {}, priceAction: {}, volume: {}, momentum: {},
                trendConfirmation: {}, volatility: {}, candlesticks: {},
                multiTimeframe: { available: false, agreement: 'Unavailable', bias: 'Neutral', score: 0, matrix: null },
                news: { available: false, headline: null, influence: 0 },
                sentiment: { available: false, score: 0, reasons: ['Unavailable'] }
            },
            tradePlan: {
                direction: 'HOLD', entryMin: 0, entryMax: 0, entryZone: '--',
                confirmationTrigger: 'Restore live feed', stopLoss: 0, tp1: 0, tp2: 0, tp3: 0,
                riskRewardValue: 0, riskRewardRatio: '--', suggestedLeverage: '--', notes: reason
            },
            smc: {
                institutionalBias: { bias: 'Neutral Bias', explanation: reason },
                liquidity: { equalHighs: null, equalLows: null, pools: [], sweeps: [], stopHunts: [], imbalances: [] },
                zones: { orderBlocks: [], breakerBlocks: [], mitigationBlocks: [], fvgs: [], ifvgs: [], supplyDemand: [], premiumDiscount: null }
            }
        };
    }

    calculateConfidenceBreakdown(marketStructure, priceAction, volumeInt, momentumInt, trendConfirmation, volatilityInt, newsInt, consensusRatio) {
        const trendConf = Math.round((Math.abs(trendConfirmation.score) + consensusRatio * 100) / 2);

        let structConf = 40;
        if (marketStructure.bias.includes('Strong')) structConf = 85;
        else if (marketStructure.bias.includes('Uptrend') || marketStructure.bias.includes('Downtrend')) structConf = 70;
        if (marketStructure.bos) structConf = Math.min(100, structConf + 10);
        if (marketStructure.choch) structConf = Math.min(100, structConf + 5);

        const momConf = Math.max(10, Math.min(100, Math.round(Math.abs(momentumInt.score) * 0.7 + 30)));
        const volConf = volumeInt.confirmation === 'Confirmed'
            ? Math.min(100, Math.round(50 + Math.min(2.5, volumeInt.rvol) * 20))
            : Math.max(15, Math.round(45 - Math.abs(volumeInt.rvol - 1) * 15));
        const newsConf = newsInt.available
            ? Math.min(100, Math.round(50 + Math.abs(newsInt.influence) * 0.5))
            : 0;
        const srConf = Math.min(100, Math.max(priceAction.breakoutProb, priceAction.reversalProb));

        let riskConf = 80;
        if (volatilityInt.suitability === 'High-Risk Conditions') riskConf = 40;
        else if (volatilityInt.suitability === 'No Trade') riskConf = 20;
        else if (volatilityInt.suitability === 'Scalping') riskConf = 65;

        return {
            trend: Math.max(0, Math.min(100, trendConf)),
            marketStructure: Math.max(0, Math.min(100, structConf)),
            momentum: Math.max(0, Math.min(100, momConf)),
            volume: Math.max(0, Math.min(100, volConf)),
            news: Math.max(0, Math.min(100, newsConf)),
            supportResistance: Math.max(0, Math.min(100, srConf)),
            risk: Math.max(0, Math.min(100, riskConf))
        };
    }

    /**
     * Strictly evidence-grounded explainability builder.
     * Every statement is derived from actual calculated indicator and market structure values.
     */
    generateExplainability(candles, recommendation, bias, quality, marketStructure, priceAction, volume, momentum, trend, volatility, news, sentiment, tradePlan, ind, timeframe, derivativesData, smc) {
        const lastClose = candles[candles.length - 1].close;
        const tfLabel = String(timeframe || '15m').toUpperCase();

        const supportingEvidence = [];
        const contradictingEvidence = [];

        // Dynamic EMA alignment statement
        const e9 = ind.ema9, e20 = ind.ema20, e50 = ind.ema50, e200 = ind.ema200;
        const bullStack = e9 !== null && e20 !== null && e50 !== null && e200 !== null && lastClose > e9 && e9 > e20 && e20 > e50 && e50 > e200;
        const bearStack = e9 !== null && e20 !== null && e50 !== null && e200 !== null && lastClose < e9 && e9 < e20 && e20 < e50 && e50 < e200;

        let emaSummary;
        if (bullStack) {
            emaSummary = `Bullish EMA stack confirmed (${formatPrice(e9)} > ${formatPrice(e20)} > ${formatPrice(e50)} > ${formatPrice(e200)}).`;
            supportingEvidence.push(emaSummary);
        } else if (bearStack) {
            emaSummary = `Bearish EMA stack confirmed (${formatPrice(e9)} < ${formatPrice(e20)} < ${formatPrice(e50)} < ${formatPrice(e200)}).`;
            contradictingEvidence.push(emaSummary);
        } else {
            emaSummary = `Mixed EMA alignment (EMA20: ${formatPrice(e20)}, EMA50: ${formatPrice(e50)}, EMA200: ${e200 !== null ? formatPrice(e200) : 'N/A'}).`;
        }

        // Dynamic RSI & MACD statements
        const rsiText = ind.rsi14 !== null ? ind.rsi14.toFixed(1) : 'N/A';
        if (ind.rsi14 !== null) {
            if (ind.rsi14 >= 55 && ind.rsi14 <= 70) supportingEvidence.push(`RSI(14) bullish momentum at ${rsiText}.`);
            else if (ind.rsi14 > 70) contradictingEvidence.push(`RSI(14) overbought at ${rsiText} — pullback risk.`);
            else if (ind.rsi14 <= 45 && ind.rsi14 >= 30) contradictingEvidence.push(`RSI(14) bearish momentum at ${rsiText}.`);
            else if (ind.rsi14 < 30) supportingEvidence.push(`RSI(14) oversold at ${rsiText} — bounce potential.`);
        }

        let macdSummary = 'MACD data warming up.';
        if (ind.macdLine !== null && ind.macdSignal !== null) {
            if (ind.macdCross === 'up') {
                macdSummary = `MACD bullish crossover on latest closed ${tfLabel} bar (hist ${ind.macdHistogram.toFixed(4)}).`;
                supportingEvidence.push(macdSummary);
            } else if (ind.macdCross === 'down') {
                macdSummary = `MACD bearish crossover on latest closed ${tfLabel} bar (hist ${ind.macdHistogram.toFixed(4)}).`;
                contradictingEvidence.push(macdSummary);
            } else if (ind.macdLine > ind.macdSignal) {
                macdSummary = `MACD remains above signal (${ind.macdLine.toFixed(4)} > ${ind.macdSignal.toFixed(4)}).`;
                supportingEvidence.push(macdSummary);
            } else {
                macdSummary = `MACD remains below signal (${ind.macdLine.toFixed(4)} < ${ind.macdSignal.toFixed(4)}).`;
                contradictingEvidence.push(macdSummary);
            }
        }

        // Dynamic Volume statement
        if (volume.confirmation === 'Confirmed' && volume.score > 0) {
            supportingEvidence.push(`Buying volume confirmation (RVOL ${volume.rvol.toFixed(2)}x, OBV ${volume.obvTrend}).`);
        } else if (volume.confirmation === 'Confirmed' && volume.score < 0) {
            contradictingEvidence.push(`Selling volume confirmation (RVOL ${volume.rvol.toFixed(2)}x, OBV ${volume.obvTrend}).`);
        } else {
            contradictingEvidence.push(`Volume lacks strong directional confirmation (RVOL ${volume.rvol.toFixed(2)}x).`);
        }

        if (marketStructure.swingHigh) {
            contradictingEvidence.push(`Overhead swing high resistance at $${formatPrice(marketStructure.swingHigh)}.`);
        }
        if (marketStructure.swingLow) {
            supportingEvidence.push(`Recent swing low support at $${formatPrice(marketStructure.swingLow)}.`);
        }

        // Derivatives summary (verified only)
        let derivSummary = 'Live derivatives feed unavailable.';
        if (derivativesData && derivativesData.available) {
            const parts = [];
            if (derivativesData.openInterest?.available && derivativesData.openInterest.usdValue !== null) {
                const chg = derivativesData.openInterest.change24hPct !== null ? `${derivativesData.openInterest.change24hPct >= 0 ? '+' : ''}${derivativesData.openInterest.change24hPct.toFixed(2)}%` : 'N/A';
                parts.push(`OI: $${formatVolume(derivativesData.openInterest.usdValue)} (24h ${chg})`);
            }
            if (derivativesData.fundingRate?.available) {
                const f = derivativesData.fundingRate.valuePct;
                parts.push(`Funding: ${f >= 0 ? '+' : ''}${f.toFixed(4)}%`);
            }
            if (derivativesData.longShortRatio?.available) {
                parts.push(`Binance L/S: ${derivativesData.longShortRatio.ratio.toFixed(2)} (${derivativesData.longShortRatio.longsPct.toFixed(1)}%L)`);
            }
            derivSummary = parts.length ? parts.join(' | ') : derivSummary;
        }

        const newsSummary = news.available
            ? `Live headline (${news.credibility}): "${news.headline}" (influence ${news.influence}%).`
            : 'No live news feed connected (excluded from AI score).';

        const sentSummary = sentiment.available
            ? `Crypto Fear & Greed Index: ${sentiment.rawValue}/100 (${sentiment.label}).`
            : 'Live sentiment index unavailable (excluded from AI score).';

        const sec1 = `Closed ${tfLabel} candle analysis shows a ${bias.toLowerCase()} bias (recommendation: ${recommendation}, quality: ${quality}/100).`;
        const sec2 = `${emaSummary} SuperTrend is ${ind.supertrendDir === 1 ? 'Bullish' : 'Bearish'}. ADX(14) = ${ind.adx14 !== null ? ind.adx14.toFixed(1) : 'N/A'} (${marketStructure.trendStrength}).`;
        const sec3 = `${marketStructure.explanation} Swing High: $${formatPrice(marketStructure.swingHigh)} | Swing Low: $${formatPrice(marketStructure.swingLow)}.`;
        const sec4 = `Momentum: ${macdSummary} RSI(14) = ${rsiText}. Divergence: ${momentum.divergence}.`;
        const sec5 = `Volume: RVOL ${volume.rvol.toFixed(2)}x (${volume.volumeTrend}), OBV trend: ${volume.obvTrend}.`;
        const sec6 = `Volatility (${tfLabel}): annualized HV ${volatility.hv.toFixed(1)}%, BBW ${(volatility.bbw * 100).toFixed(2)}%, ATR(14) $${formatPrice(volatility.atr)} — ${volatility.suitability}.`;
        const sec7 = `SMC Bias: ${smc?.institutionalBias?.bias || 'Neutral Bias'}. ${smc?.institutionalBias?.explanation || ''}`;
        const sec8 = `Derivatives: ${derivSummary}`;
        const sec9 = `News & Sentiment: ${newsSummary} ${sentSummary}`;
        const sec10 = `Invalidation: thesis invalidates on a closed ${tfLabel} candle beyond $${formatPrice(tradePlan.stopLoss)}.`;
        const sec11 = `Targets (${tradePlan.direction}): Entry ${tradePlan.entryZone} | SL $${formatPrice(tradePlan.stopLoss)} | TP1 $${formatPrice(tradePlan.tp1)} | TP2 $${formatPrice(tradePlan.tp2)} | TP3 $${formatPrice(tradePlan.tp3)} (R:R ${tradePlan.riskRewardRatio}).`;

        const tradeThesisHtml = `
<div class="space-y-3 text-xs text-gray-300 leading-relaxed">
    <div class="border-l-2 border-amber-500 pl-3 py-1 bg-amber-500/5 rounded"><h4 class="text-amber-500 font-extrabold uppercase text-[10px] mb-0.5">1. Market Context (${tfLabel} Closed)</h4><p>${sec1}</p></div>
    <div class="border-l-2 border-amber-500 pl-3 py-1 bg-amber-500/5 rounded"><h4 class="text-amber-500 font-extrabold uppercase text-[10px] mb-0.5">2. Trend & Moving Averages</h4><p>${sec2}</p></div>
    <div class="border-l-2 border-amber-500 pl-3 py-1 bg-amber-500/5 rounded"><h4 class="text-amber-500 font-extrabold uppercase text-[10px] mb-0.5">3. Market Structure</h4><p>${sec3}</p></div>
    <div class="border-l-2 border-amber-500 pl-3 py-1 bg-amber-500/5 rounded"><h4 class="text-amber-500 font-extrabold uppercase text-[10px] mb-0.5">4. Momentum (RSI / MACD)</h4><p>${sec4}</p></div>
    <div class="border-l-2 border-amber-500 pl-3 py-1 bg-amber-500/5 rounded"><h4 class="text-amber-500 font-extrabold uppercase text-[10px] mb-0.5">5. Volume Profile</h4><p>${sec5}</p></div>
    <div class="border-l-2 border-amber-500 pl-3 py-1 bg-amber-500/5 rounded"><h4 class="text-amber-500 font-extrabold uppercase text-[10px] mb-0.5">6. Volatility Regime</h4><p>${sec6}</p></div>
    <div class="border-l-2 border-amber-500 pl-3 py-1 bg-amber-500/5 rounded"><h4 class="text-amber-500 font-extrabold uppercase text-[10px] mb-0.5">7. Smart Money Concepts</h4><p>${sec7}</p></div>
    <div class="border-l-2 border-amber-500 pl-3 py-1 bg-amber-500/5 rounded"><h4 class="text-amber-500 font-extrabold uppercase text-[10px] mb-0.5">8. Derivatives</h4><p>${sec8}</p></div>
    <div class="border-l-2 border-amber-500 pl-3 py-1 bg-amber-500/5 rounded"><h4 class="text-amber-500 font-extrabold uppercase text-[10px] mb-0.5">9. News & Sentiment</h4><p>${sec9}</p></div>
    <div class="border-l-2 border-red-500 pl-3 py-1 bg-red-500/5 rounded"><h4 class="text-red-400 font-extrabold uppercase text-[10px] mb-0.5">10. Invalidation</h4><p>${sec10}</p></div>
    <div class="border-l-2 border-green-500 pl-3 py-1 bg-green-500/5 rounded"><h4 class="text-green-400 font-extrabold uppercase text-[10px] mb-0.5">11. Deterministic Trade Plan</h4><p>${sec11}</p></div>
</div>`;

        const aiRecommendationHtml = `
<div class="space-y-2.5 text-xs text-gray-300 leading-relaxed">
    <div class="border-b border-gray-800 pb-1.5"><h4 class="text-amber-500 font-bold uppercase text-[9px] mb-0.5">Summary</h4><p>${sec1}</p></div>
    <div class="border-b border-gray-800 pb-1.5"><h4 class="text-amber-500 font-bold uppercase text-[9px] mb-0.5">Trend & Structure</h4><p>${sec2} ${sec3}</p></div>
    <div class="border-b border-gray-800 pb-1.5"><h4 class="text-amber-500 font-bold uppercase text-[9px] mb-0.5">Momentum & Volume</h4><p>${sec4} ${sec5}</p></div>
    <div class="border-b border-gray-800 pb-1.5"><h4 class="text-amber-500 font-bold uppercase text-[9px] mb-0.5">Derivatives & Volatility</h4><p>${sec8} ${sec6}</p></div>
    <div class="pb-1"><h4 class="text-red-400 font-bold uppercase text-[9px] mb-0.5">Invalidation & Plan</h4><p>${sec10} ${sec11}</p></div>
</div>`;

        return {
            marketContext: sec1,
            whySetupExists: aiRecommendationHtml,
            tradeThesisHtml,
            supportingEvidence: supportingEvidence.length ? supportingEvidence : ['No strong supporting signals on current closed bar.'],
            contradictingEvidence: contradictingEvidence.length ? contradictingEvidence : ['No major contradicting signals detected.'],
            currentRiskFactors: `${sec6} Capital preservation takes priority; size positions strictly from stop-loss distance.`,
            invalidationLevel: tradePlan.stopLoss,
            confidenceLevel: `${quality}%`,
            alternativeScenario: `If $${formatPrice(tradePlan.stopLoss)} breaks on a closed ${tfLabel} candle, step aside and reassess market structure.`,
            keyLevelsToWatch: [
                `Resistance (Swing High): $${formatPrice(marketStructure.swingHigh)}`,
                `Support (Swing Low): $${formatPrice(marketStructure.swingLow)}`,
                `Invalidation (SL): $${formatPrice(tradePlan.stopLoss)}`
            ]
        };
    }

    evaluateMarketStructure(candles, ema20, ema50, ema200, adx) {
        const idx = candles.length - 1;
        const currentCandle = candles[idx];
        const lastClose = currentCandle.close;

        const swings = this.detectSwings(candles, 3);
        const lastSwingHigh = swings.highs[swings.highs.length - 1] || currentCandle.high;
        const lastSwingLow = swings.lows[swings.lows.length - 1] || currentCandle.low;
        const prevSwingHigh = swings.highs[swings.highs.length - 2] || lastSwingHigh;
        const prevSwingLow = swings.lows[swings.lows.length - 2] || lastSwingLow;

        const isEqualHighs = lastSwingHigh > 0 && Math.abs(lastSwingHigh - prevSwingHigh) / lastSwingHigh < 0.001;
        const isEqualLows = lastSwingLow > 0 && Math.abs(lastSwingLow - prevSwingLow) / lastSwingLow < 0.001;

        const isHH = lastSwingHigh > prevSwingHigh;
        const isLH = lastSwingHigh < prevSwingHigh;
        const isHL = lastSwingLow > prevSwingLow;
        const isLL = lastSwingLow < prevSwingLow;

        let bos = false;
        let choch = false;

        if (lastClose > prevSwingHigh || lastClose < prevSwingLow) bos = true;

        const prevCandle = candles[idx - 1];
        if ((lastClose < prevSwingLow && prevCandle.close >= prevSwingLow) ||
            (lastClose > prevSwingHigh && prevCandle.close <= prevSwingHigh)) {
            choch = true;
        }

        const liquiditySweep =
            (currentCandle.high > lastSwingHigh && lastClose < lastSwingHigh) ||
            (currentCandle.low < lastSwingLow && lastClose > lastSwingLow);

        const fvgs = [];
        for (let i = Math.max(2, idx - 10); i < idx; i++) {
            const c1 = candles[i - 2];
            const c3 = candles[i];
            if (c1.high < c3.low) {
                fvgs.push({ type: 'bullish', low: c1.high, high: c3.low, width: c3.low - c1.high });
            } else if (c1.low > c3.high) {
                fvgs.push({ type: 'bearish', low: c3.high, high: c1.low, width: c1.low - c3.high });
            }
        }
        const activeFvg = fvgs.length > 0 ? fvgs[fvgs.length - 1] : null;

        let orderBlockType = 'None';
        let orderBlockPrice = 0;
        if (bos) {
            const isImpulseUp = lastClose > prevSwingHigh;
            for (let i = idx - 1; i > Math.max(-1, idx - 15); i--) {
                const c = candles[i];
                if (isImpulseUp && c.close < c.open) {
                    orderBlockType = 'Bullish Demand OB';
                    orderBlockPrice = c.low;
                    break;
                } else if (!isImpulseUp && c.close > c.open) {
                    orderBlockType = 'Bearish Supply OB';
                    orderBlockPrice = c.high;
                    break;
                }
            }
        }

        const last10 = candles.slice(-10);
        const ranges = last10.map(c => c.high - c.low);
        const avgRange = ranges.reduce((s, r) => s + r, 0) / 10;
        const prevRange = last10[8].high - last10[8].low;

        let condition = 'Consolidation';
        if (prevRange > 0 && avgRange > prevRange * 1.5) condition = 'Expansion';
        else if (prevRange > 0 && avgRange < prevRange * 0.7) condition = 'Compression';

        let bias = 'Sideways';
        let score = 0;
        const e20 = ema20[idx];
        const e50 = ema50[idx];
        const e200 = ema200[idx];

        if (e20 !== null && e50 !== null && e200 !== null) {
            if (lastClose > e20 && e20 > e50 && e50 > e200) {
                bias = isHH ? 'Strong Uptrend' : 'Uptrend';
                score = isHH ? 100 : 60;
            } else if (lastClose < e20 && e20 < e50 && e50 < e200) {
                bias = isLL ? 'Strong Downtrend' : 'Downtrend';
                score = isLL ? -100 : -60;
            } else {
                bias = 'Sideways';
                score = 0;
            }
        }

        const currentAdx = adx.adx[idx] || 0;
        let trendStrength = 'Weak';
        if (currentAdx > 35) trendStrength = 'Strong';
        else if (currentAdx > 20) trendStrength = 'Moderate';

        let trendContinuation = false;
        let trendReversal = false;
        if (bias.includes('Uptrend')) {
            if (isHH || isHL) trendContinuation = true;
            if (isLH || isLL || choch) trendReversal = true;
        } else if (bias.includes('Downtrend')) {
            if (isLL || isLH) trendContinuation = true;
            if (isHL || isHH || choch) trendReversal = true;
        } else if (bos || choch) {
            trendReversal = true;
        }

        let currentMarketStructure = 'Neutral';
        if (bias.includes('Uptrend')) currentMarketStructure = 'Bullish';
        else if (bias.includes('Downtrend')) currentMarketStructure = 'Bearish';
        else if (e20 !== null && e50 !== null && ((lastClose > e20 && e20 < e50) || (lastClose < e20 && e20 > e50))) {
            currentMarketStructure = 'Mixed';
        }

        const valE20 = formatPrice(e20 !== null ? e20 : lastClose);
        const valE50 = formatPrice(e50 !== null ? e50 : lastClose);
        let explanation = '';
        if (currentMarketStructure === 'Bullish') {
            explanation = `Bullish structure: price is above EMA20 (${valE20}) and EMA50 (${valE50}) with EMA20 > EMA50.`;
        } else if (currentMarketStructure === 'Bearish') {
            explanation = `Bearish structure: price is below EMA20 (${valE20}) and EMA50 (${valE50}) with EMA20 < EMA50.`;
        } else if (currentMarketStructure === 'Mixed') {
            explanation = `Mixed structure: price is crossing between EMA20 (${valE20}) and EMA50 (${valE50}) without directional alignment.`;
        } else {
            explanation = 'Neutral structure: price is consolidating inside a sideways range.';
        }

        return {
            score, bias, trendStrength,
            swingHigh: lastSwingHigh, swingLow: lastSwingLow,
            isHH, isLH, isHL, isLL, isEqualHighs, isEqualLows,
            bos, choch, trendContinuation, trendReversal,
            currentMarketStructure, explanation,
            liquiditySweep, activeFvg, orderBlockType, orderBlockPrice, condition
        };
    }

    evaluatePriceAction(candles, marketStructure, ema50, ema200) {
        const idx = candles.length - 1;
        const currentCandle = candles[idx];
        const lastClose = currentCandle.close;

        const support = marketStructure.swingLow;
        const resistance = marketStructure.swingHigh;
        const dynamicSupport = ema50[idx] || lastClose;
        const dynamicResistance = ema200[idx] || lastClose;

        const patternsDetected = [];
        const swings = this.detectSwings(candles, 3);
        const highs = swings.highs;
        const lows = swings.lows;

        if (highs.length >= 2) {
            const h1 = highs[highs.length - 1];
            const h2 = highs[highs.length - 2];
            if (h1 > 0 && Math.abs(h1 - h2) / h1 < 0.005) patternsDetected.push('Double Top');
        }
        if (lows.length >= 2) {
            const l1 = lows[lows.length - 1];
            const l2 = lows[lows.length - 2];
            if (l1 > 0 && Math.abs(l1 - l2) / l1 < 0.005) patternsDetected.push('Double Bottom');
        }

        if (marketStructure.isLH && marketStructure.isHL) patternsDetected.push('Symmetrical Triangle');
        else if (marketStructure.isLH && lastClose > 0 && Math.abs(support - lastClose) / lastClose < 0.015) patternsDetected.push('Descending Triangle');
        else if (marketStructure.isHL && lastClose > 0 && Math.abs(resistance - lastClose) / lastClose < 0.015) patternsDetected.push('Ascending Triangle');

        const avgVol = candles.slice(-20).reduce((sum, item) => sum + item.volume, 0) / 20;
        const isVolumeSpike = currentCandle.volume > 1.8 * avgVol;
        if (isVolumeSpike && marketStructure.condition === 'Compression') {
            patternsDetected.push(marketStructure.bias.includes('Uptrend') ? 'Bull Flag' : 'Bear Pennant');
        }

        let breakoutProb = 25, fakeBreakoutProb = 15, reversalProb = 30, continuationProb = 30;
        const distToResistance = lastClose > 0 ? Math.abs(resistance - lastClose) / lastClose : 1;
        const distToSupport = lastClose > 0 ? Math.abs(lastClose - support) / lastClose : 1;

        if (distToResistance < 0.01) {
            if (isVolumeSpike && lastClose >= currentCandle.open) {
                breakoutProb = 65; continuationProb = 50; reversalProb = 20;
            } else {
                reversalProb = 60; fakeBreakoutProb = 35; breakoutProb = 20;
            }
        } else if (distToSupport < 0.01) {
            if (isVolumeSpike && lastClose <= currentCandle.open) {
                breakoutProb = 60; continuationProb = 45; reversalProb = 25;
            } else {
                reversalProb = 65; fakeBreakoutProb = 30; breakoutProb = 20;
            }
        }

        let score = 0;
        if (patternsDetected.includes('Double Bottom') || patternsDetected.includes('Ascending Triangle') || patternsDetected.includes('Bull Flag')) {
            score = 75;
        } else if (patternsDetected.includes('Double Top') || patternsDetected.includes('Descending Triangle') || patternsDetected.includes('Bear Pennant')) {
            score = -75;
        }

        return {
            score, support, resistance, dynamicSupport, dynamicResistance,
            patternsDetected, breakoutProb, fakeBreakoutProb, reversalProb, continuationProb
        };
    }

    evaluateVolume(candles, obv) {
        const idx = candles.length - 1;
        const currentCandle = candles[idx];

        const averageVol20 = candles.slice(-20).reduce((sum, item) => sum + item.volume, 0) / 20;
        const rvol = averageVol20 > 0 ? currentCandle.volume / averageVol20 : 1;

        const recentVol5 = candles.slice(-5).reduce((sum, item) => sum + item.volume, 0) / 5;
        const prevVol15 = candles.slice(-20, -5).reduce((sum, item) => sum + item.volume, 0) / 15;
        const volumeTrend = recentVol5 > prevVol15 ? 'Increasing' : 'Decreasing';

        const range = currentCandle.high - currentCandle.low;
        const buyingPressure = range > 0 ? ((currentCandle.close - currentCandle.low) / range) * currentCandle.volume : currentCandle.volume / 2;
        const sellingPressure = range > 0 ? ((currentCandle.high - currentCandle.close) / range) * currentCandle.volume : currentCandle.volume / 2;

        const isVolumeSpike = rvol > 2.0;
        const isPullback = (currentCandle.close < currentCandle.open && rvol < 0.8);
        const obvTrend = obv[idx] > obv[Math.max(0, idx - 5)] ? 'Accumulation' : 'Distribution';

        let confirmation = 'Weakened';
        let score = 0;
        if (currentCandle.close >= currentCandle.open && rvol > 1.2) {
            confirmation = 'Confirmed';
            score = 80;
        } else if (currentCandle.close < currentCandle.open && rvol > 1.2) {
            confirmation = 'Confirmed';
            score = -80;
        } else if (isPullback) {
            confirmation = 'Confirmed';
            score = 20;
        }

        return { score, rvol, volumeTrend, buyingPressure, sellingPressure, isVolumeSpike, isPullback, obvTrend, confirmation };
    }

    evaluateMomentum(candles, rsi, macd, stochRsi, adx, cci, roc, momentum) {
        const idx = candles.length - 1;
        const currentRsi = rsi[idx];
        const currentMacdH = macd.histogram[idx];
        const prevMacdH = idx > 0 ? macd.histogram[idx - 1] : null;
        const lastStochK = stochRsi.k[idx];
        const currentCci = cci[idx];
        const currentRoc = roc[idx];
        const currentMom = momentum[idx];
        const prevMom3 = idx >= 3 ? momentum[idx - 3] : null;

        let score = 0;
        const reasons = [];

        if (currentRsi !== null) {
            if (currentRsi > 65) {
                reasons.push(`RSI is high (${currentRsi.toFixed(1)}), strong upward drive.`);
                score += 25;
            } else if (currentRsi < 35) {
                reasons.push(`RSI is low (${currentRsi.toFixed(1)}), strong downward drive.`);
                score -= 25;
            }
        }

        if (currentMacdH !== null && prevMacdH !== null) {
            if (currentMacdH > 0 && prevMacdH <= 0) {
                reasons.push('MACD bullish crossover formed.');
                score += 30;
            } else if (currentMacdH < 0 && prevMacdH >= 0) {
                reasons.push('MACD bearish crossover formed.');
                score -= 30;
            } else if (currentMacdH > 0) {
                score += 10;
            } else if (currentMacdH < 0) {
                score -= 10;
            }
        }

        if (lastStochK !== null) {
            if (lastStochK > 80) score -= 10;
            else if (lastStochK < 20) score += 10;
        }

        if (currentCci !== null) {
            if (currentCci > 100) score += 15;
            else if (currentCci < -100) score -= 15;
        }
        if (currentRoc !== null) {
            if (currentRoc > 1.5) score += 15;
            else if (currentRoc < -1.5) score -= 15;
        }

        let shift = 'Neutral';
        if (currentMom !== null && prevMom3 !== null) {
            if (currentMom > 0 && prevMom3 <= 0) {
                shift = 'Bullish Shift';
                reasons.push('Bullish momentum shift on Momentum Oscillator.');
            } else if (currentMom < 0 && prevMom3 >= 0) {
                shift = 'Bearish Shift';
                reasons.push('Bearish momentum shift on Momentum Oscillator.');
            }
        }

        let divergence = 'None';
        if (idx >= 5 && currentRsi !== null && rsi[idx - 5] !== null) {
            if (candles[idx].close > candles[idx - 5].close && currentRsi < rsi[idx - 5]) {
                divergence = 'Bearish Divergence';
                reasons.push('Bearish RSI divergence: price higher while RSI lower.');
                score -= 40;
            } else if (candles[idx].close < candles[idx - 5].close && currentRsi > rsi[idx - 5]) {
                divergence = 'Bullish Divergence';
                reasons.push('Bullish RSI divergence: price lower while RSI higher.');
                score += 40;
            }
        }

        const momentumRating = Math.abs(score) > 40 ? 'Strong Momentum' : 'Weak Momentum';
        return { score: Math.max(-100, Math.min(100, score)), rating: momentumRating, shift, divergence, reasons };
    }

    evaluateTrendConfirmation(candles, ema9, ema20, ema50, ema100, ema200, sma200, vwap, supertrend, ichimoku, psar) {
        const idx = candles.length - 1;
        const lastClose = candles[idx].close;

        let bullCount = 0;
        let bearCount = 0;
        const reasons = [];

        const e9 = ema9[idx], e20 = ema20[idx], e50 = ema50[idx], e200 = ema200[idx];
        if (e9 !== null && e20 !== null && e50 !== null && e200 !== null) {
            if (lastClose > e9 && e9 > e20 && e20 > e50 && e50 > e200) {
                bullCount += 2;
                reasons.push('EMA trend stack aligned Bullish (9 > 20 > 50 > 200).');
            } else if (lastClose < e9 && e9 < e20 && e20 < e50 && e50 < e200) {
                bearCount += 2;
                reasons.push('EMA trend stack aligned Bearish (9 < 20 < 50 < 200).');
            }
        }

        const s200 = sma200[idx];
        if (s200 !== null) {
            if (lastClose > s200) {
                bullCount += 1;
                reasons.push('Price trading above SMA 200.');
            } else {
                bearCount += 1;
                reasons.push('Price trading below SMA 200.');
            }
        }

        const v = vwap[idx];
        if (v !== null) {
            if (lastClose > v) bullCount += 1;
            else bearCount += 1;
        }

        const stDir = supertrend.trend[idx];
        if (stDir === 1) {
            bullCount += 2;
            reasons.push('SuperTrend is Bullish (Green).');
        } else if (stDir === -1) {
            bearCount += 2;
            reasons.push('SuperTrend is Bearish (Red).');
        }

        const sA = ichimoku.senkouA[idx];
        const sB = ichimoku.senkouB[idx];
        if (sA !== null && sB !== null) {
            const cloudTop = Math.max(sA, sB);
            const cloudBot = Math.min(sA, sB);
            if (lastClose > cloudTop) {
                bullCount += 2;
                reasons.push('Price trading above the active Ichimoku Cloud.');
            } else if (lastClose < cloudBot) {
                bearCount += 2;
                reasons.push('Price trading below the active Ichimoku Cloud.');
            }
        }

        const p = psar[idx];
        if (p !== null) {
            if (lastClose > p) bullCount += 1;
            else bearCount += 1;
        }

        const total = bullCount + bearCount;
        const score = total > 0 ? Math.round(((bullCount - bearCount) / total) * 100) : 0;
        return { score, bullCount, bearCount, reasons };
    }

    /**
     * Layer 6 - Volatility Engine (properly calibrated for annualized 24/7 crypto HV)
     * Affects trade QUALITY only — NEVER directional weightedScore.
     */
    evaluateVolatility(candles, atr, hv, bbw) {
        let rating = 'Balanced';
        let suitability = 'Intraday / Swing';
        let qualityModifier = 5;

        if (hv > 110 || bbw > 0.14) {
            rating = 'Extreme';
            suitability = 'High-Risk Conditions';
            qualityModifier = -15;
        } else if (hv < 15 && bbw < 0.015) {
            rating = 'Extremely Low';
            suitability = 'No Trade';
            qualityModifier = -25;
        } else if (hv > 70) {
            rating = 'High';
            suitability = 'Scalping';
            qualityModifier = -5;
        }

        return {
            score: 0, // Never biases direction!
            qualityModifier,
            atr,
            hv,
            bbw,
            suitability,
            rating
        };
    }

    evaluateCandlesticks(candles, priceAction, rsi) {
        const idx = candles.length - 1;
        const patterns = detectPatterns(candles)[idx] || [];
        let score = 0;
        const reasons = [];

        const bullPatterns = ['Hammer', 'Morning Star', 'Bullish Engulfing', 'Three White Soldiers', 'Piercing Line'];
        const bearPatterns = ['Shooting Star', 'Evening Star', 'Bearish Engulfing', 'Three Black Crows', 'Dark Cloud Cover'];
        const curRsi = rsi[idx];

        patterns.forEach(pattern => {
            const isBull = bullPatterns.includes(pattern);
            const isBear = bearPatterns.includes(pattern);
            if (!isBull && !isBear) return;

            let mult = 1.0;
            if (isBull && curRsi !== null && curRsi < 35) mult = 2.0;
            else if (isBear && curRsi !== null && curRsi > 65) mult = 2.0;

            const pts = Math.round(30 * mult);
            if (isBull) {
                score += pts;
                reasons.push(`Bullish candlestick pattern: ${pattern}.`);
            } else {
                score -= pts;
                reasons.push(`Bearish candlestick pattern: ${pattern}.`);
            }
        });

        return { score: Math.max(-100, Math.min(100, score)), patterns, reasons };
    }

    evaluateMultiTimeframe(mtfData) {
        if (!mtfData || Object.keys(mtfData).length === 0) {
            return { available: false, agreement: 'No MTF Data Available', bias: 'Neutral', score: 0, bullishWeight: 0, bearishWeight: 0, matrix: null };
        }

        let bullishCount = 0;
        let bearishCount = 0;
        let validTfs = 0;

        for (const tf of Object.keys(mtfData)) {
            const candles = mtfData[tf];
            if (!candles || candles.length < 20) continue;
            validTfs++;

            const evalBars = candles[candles.length - 1].isClosed === false && candles.length > 20
                ? candles.slice(0, -1)
                : candles;
            const lastClose = evalBars[evalBars.length - 1].close;
            const ema20 = calculateEMA(evalBars, 20);
            const lastEma20 = ema20[evalBars.length - 1];

            let weight = 1;
            if (tf === '1d' || tf === '1w') weight = 4;
            else if (tf === '4h') weight = 3;
            else if (tf === '1h') weight = 2;

            if (lastEma20 !== null) {
                if (lastClose > lastEma20) bullishCount += weight;
                else if (lastClose < lastEma20) bearishCount += weight;
            }
        }

        const totalWeight = bullishCount + bearishCount;
        const score = totalWeight > 0 ? Math.round(((bullishCount - bearishCount) / totalWeight) * 100) : 0;

        let agreement = 'Trend Conflict';
        let bias = 'Neutral';
        if (validTfs === 0) {
            agreement = 'No MTF Data Available';
        } else if (bullishCount > bearishCount * 2) {
            agreement = 'Full Alignment';
            bias = 'Bullish';
        } else if (bearishCount > bullishCount * 2) {
            agreement = 'Full Alignment';
            bias = 'Bearish';
        } else if (bullishCount > bearishCount) {
            agreement = 'Partial Agreement';
            bias = 'Bullish';
        } else if (bearishCount > bullishCount) {
            agreement = 'Partial Agreement';
            bias = 'Bearish';
        }

        const matrix = validTfs > 0 ? this.calculateMtfMatrix(mtfData) : null;
        return {
            available: validTfs >= 2,
            agreement,
            bias,
            score,
            bullishWeight: bullishCount,
            bearishWeight: bearishCount,
            matrix
        };
    }

    calculateMtfMatrix(mtfData) {
        if (!mtfData) return null;
        const timeframes = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'];
        const matrix = {};

        for (const tf of timeframes) {
            const rawCandles = mtfData[tf];
            if (!rawCandles || rawCandles.length < 20) {
                matrix[tf] = { trend: 'Neutral', momentum: 'Neutral', support: 'Neutral', resistance: 'Neutral', structure: 'Neutral' };
                continue;
            }
            const candles = rawCandles[rawCandles.length - 1].isClosed === false && rawCandles.length > 20
                ? rawCandles.slice(0, -1)
                : rawCandles;

            const idx = candles.length - 1;
            const lastCandle = candles[idx];
            const prevCandle = candles[idx - 1] || lastCandle;
            const close = lastCandle.close;

            const ema20 = calculateEMA(candles, 20);
            const ema50 = calculateEMA(candles, 50);
            const ema200 = calculateEMA(candles, 200);
            const rsi = calculateRSI(candles, 14);

            const e20 = ema20[idx];
            const e50 = ema50[idx];
            const e200 = ema200[idx];
            const currentRsi = rsi[idx];

            let trend = 'Neutral';
            if (e20 !== null && e50 !== null) {
                if (close > e20 && e20 > e50) trend = 'Bullish';
                else if (close < e20 && e20 < e50) trend = 'Bearish';
            }

            let momentum = 'Neutral';
            if (currentRsi !== null) {
                if (currentRsi > 55 && close >= prevCandle.close) momentum = 'Bullish';
                else if (currentRsi < 45 && close <= prevCandle.close) momentum = 'Bearish';
            }

            let support = 'Neutral';
            if (e50 !== null) {
                if (close > e50) support = ((close - e50) / close < 0.015) ? 'Bullish (Test)' : 'Bullish';
                else support = 'Bearish';
            }

            let resistance = 'Neutral';
            if (e200 !== null) {
                if (close < e200) resistance = ((e200 - close) / close < 0.015) ? 'Bearish (Test)' : 'Bearish';
                else resistance = 'Bullish';
            }

            let structure = 'Neutral';
            const swings = this.detectSwings(candles, 2);
            if (swings.highs.length >= 2 && swings.lows.length >= 2) {
                const lh = swings.highs[swings.highs.length - 1];
                const ph = swings.highs[swings.highs.length - 2];
                const ll = swings.lows[swings.lows.length - 1];
                const pl = swings.lows[swings.lows.length - 2];
                if (lh > ph && ll > pl) structure = 'Bullish';
                else if (lh < ph && ll < pl) structure = 'Bearish';
                else structure = 'Mixed';
            } else if (e200 !== null) {
                structure = close > e200 ? 'Bullish' : 'Bearish';
            }

            matrix[tf] = { trend, momentum, support, resistance, structure };
        }
        return matrix;
    }

    /**
     * Layer 9 - News Intelligence (ZERO fake headlines; only active when newsFeed.isLive === true)
     */
    evaluateNews(newsFeed) {
        if (newsFeed && newsFeed.isLive === true && newsFeed.headline) {
            return {
                available: true,
                headline: newsFeed.headline,
                influence: Math.max(-100, Math.min(100, Number(newsFeed.impactScore) || 0)),
                credibility: newsFeed.credibility || 'Live Source',
                recency: newsFeed.recency || 'Recent',
                category: newsFeed.category || 'Market'
            };
        }

        return {
            available: false,
            headline: null,
            influence: 0,
            credibility: 'None',
            recency: 'N/A',
            category: 'None'
        };
    }

    /**
     * Layer 10 - Sentiment Intelligence (normalizes 0..100 Fear & Greed to -100..+100)
     */
    evaluateSentiment(sentimentData) {
        if (sentimentData && sentimentData.available && typeof sentimentData.value === 'number' && Number.isFinite(sentimentData.value)) {
            const rawValue = Math.max(0, Math.min(100, sentimentData.value));
            const normalizedScore = Math.round((rawValue - 50) * 2);
            const label = sentimentData.label || (rawValue >= 60 ? 'Greed' : (rawValue <= 40 ? 'Fear' : 'Neutral'));
            return {
                available: true,
                score: normalizedScore,
                rawValue,
                label,
                source: sentimentData.source || 'alternative.me',
                reasons: [`Fear & Greed Index: ${label} (${rawValue}/100, normalized ${normalizedScore >= 0 ? '+' : ''}${normalizedScore}).`]
            };
        }

        return {
            available: false,
            score: 0,
            rawValue: null,
            label: 'Unavailable',
            source: 'unavailable',
            reasons: ['Live sentiment index unavailable.']
        };
    }

    detectSwings(candles, period = 3) {
        const highs = [];
        const lows = [];
        for (let i = period; i < candles.length - period; i++) {
            let isHigh = true;
            let isLow = true;
            const curHigh = candles[i].high;
            const curLow = candles[i].low;
            for (let j = 1; j <= period; j++) {
                if (candles[i - j].high >= curHigh || candles[i + j].high > curHigh) isHigh = false;
                if (candles[i - j].low <= curLow || candles[i + j].low < curLow) isLow = false;
            }
            if (isHigh) highs.push(curHigh);
            if (isLow) lows.push(curLow);
        }
        return { highs, lows };
    }

    /**
     * Trade Planning Engine using RiskCalculator + precision-safe formatPrice()
     */
    generateTradePlan(candles, action, bias, priceAction, atr) {
        const currentClose = candles[candles.length - 1].close;
        const lowerAction = String(action || '').toLowerCase();
        let isLong = lowerAction.includes('long');
        let isShort = lowerAction.includes('short');

        if (!isLong && !isShort) {
            if (bias === 'Bullish') isLong = true;
            else if (bias === 'Bearish') isShort = true;
            else isLong = currentClose >= (priceAction.support + priceAction.resistance) / 2;
        }

        const direction = isLong ? 'LONG' : 'SHORT';
        const profile = this.riskCalculator.calculateProfile(candles, direction, 2.2);

        const entryMin = isLong ? currentClose * 0.995 : currentClose * 1.001;
        const entryMax = isLong ? currentClose * 1.002 : currentClose * 1.005;
        const entryZone = `$${formatPrice(entryMin)} - $${formatPrice(entryMax)}`;

        const stopDistance = atr * 2.2;
        const stopLoss = profile.stopLoss || (isLong ? Math.max(0, currentClose - stopDistance) : currentClose + stopDistance);
        const tp1 = profile.tp1 || (isLong ? currentClose + stopDistance * 1.5 : Math.max(0, currentClose - stopDistance * 1.5));
        const tp2 = profile.tp2 || (isLong ? currentClose + stopDistance * 2.5 : Math.max(0, currentClose - stopDistance * 2.5));
        const tp3 = profile.tp3 || (isLong ? currentClose + stopDistance * 4.0 : Math.max(0, currentClose - stopDistance * 4.0));

        const confirmationTrigger = isLong
            ? `Candle close above resistance $${formatPrice(priceAction.resistance)}`
            : `Candle close below support $${formatPrice(priceAction.support)}`;

        const notes = isLong
            ? 'Wait for pullback toward support or confirmed breakout before entering. Enforce strict stop-loss sizing.'
            : 'Wait for verified breakdown below support or rejection from resistance before entering.';

        return {
            direction,
            entryMin,
            entryMax,
            entryZone,
            confirmationTrigger,
            stopLoss,
            tp1,
            tp2,
            tp3,
            riskRewardValue: profile.riskRewardValue || 1.5,
            riskRewardRatio: profile.riskRewardRatio || '1:1.50',
            suggestedLeverage: profile.suggestedLeverage || '10x',
            suggestedLeverageValue: profile.suggestedLeverageValue || 10,
            notes
        };
    }

    /**
     * Multi-Timeframe trend scanner using EMA20/EMA50 structure (never single-candle color)
     */
    runMultiTimeframeAnalysis(mtfData) {
        const mtf = this.evaluateMultiTimeframe(mtfData);
        const map = {
            'Full Alignment': 'STRONGLY ' + mtf.bias.toUpperCase(),
            'Partial Agreement': mtf.bias.toUpperCase(),
            'Trend Conflict': 'NEUTRAL'
        };

        const result = {};
        for (const tf of Object.keys(mtfData || {})) {
            const rawCandles = mtfData[tf];
            if (!rawCandles || rawCandles.length < 20) {
                result[tf] = 'NEUTRAL';
                continue;
            }
            const candles = rawCandles[rawCandles.length - 1].isClosed === false && rawCandles.length > 20
                ? rawCandles.slice(0, -1)
                : rawCandles;
            const idx = candles.length - 1;
            const close = candles[idx].close;
            const ema20 = calculateEMA(candles, 20)[idx];
            const ema50 = calculateEMA(candles, Math.min(50, candles.length))[idx];

            if (ema20 !== null && ema50 !== null) {
                if (close > ema20 && ema20 > ema50) result[tf] = 'BULLISH';
                else if (close < ema20 && ema20 < ema50) result[tf] = 'BEARISH';
                else result[tf] = 'NEUTRAL';
            } else if (ema20 !== null) {
                result[tf] = close > ema20 ? 'BULLISH' : (close < ema20 ? 'BEARISH' : 'NEUTRAL');
            } else {
                result[tf] = 'NEUTRAL';
            }
        }

        return {
            timeframes: result,
            overallTrend: map[mtf.agreement] || 'NEUTRAL'
        };
    }
}
