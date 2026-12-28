/**
 * Derivatives & Sentiment Market Intelligence Engine
 * Strictly uses verified live API payloads (Binance USDT-M Futures + Alternative.me).
 * ZERO fabricated metrics, ZERO ASCII hashing, ZERO hardcoded coin biases.
 */

import { formatPrice, formatVolume } from './utils.js';

export class DerivativesEngine {
    constructor() {}

    /**
     * Build derivatives & sentiment intelligence strictly from real feed data.
     * @param {string} symbol - Active trading symbol (e.g. BTCUSDT)
     * @param {Array<object>} candles - Historical candles
     * @param {object|null} liveDerivatives - Payload from BinanceAPI.fetchDerivativesSnapshot()
     * @param {object|null} fearGreed - Payload from BinanceAPI.fetchFearGreedIndex()
     * @param {Array<object>} observedLiquidations - Real forceOrder events seen during session
     */
    analyze(symbol, candles, liveDerivatives = null, fearGreed = null, observedLiquidations = []) {
        if (!symbol || !candles || candles.length === 0) {
            return this.getDefaultMetrics(symbol);
        }

        const cleanSymbol = symbol.toUpperCase().replace('USDT', '');
        const lastPrice = candles[candles.length - 1].close;

        // Estimate 24h price change from candle range (~last 24 or available window)
        const refIdx = Math.max(0, candles.length - 25);
        const refPrice = candles[refIdx].close;
        const priceChangePct = refPrice > 0 ? ((lastPrice - refPrice) / refPrice) * 100 : 0;

        // Structural reference high/low from real candle history
        const lookback = candles.slice(-Math.min(candles.length, 96));
        const structHigh = Math.max(...lookback.map(c => c.high));
        const structLow = Math.min(...lookback.map(c => c.low));

        // 1. OPEN INTEREST (verified Binance Futures only)
        const oiInput = liveDerivatives?.openInterest;
        let openInterest;
        if (oiInput && oiInput.available) {
            const oiVal = oiInput.usdValue;
            const oiChg = oiInput.change24hPct;
            let oiTrend = 'Flat';
            if (typeof oiChg === 'number') {
                oiTrend = oiChg > 0.25 ? 'Rising' : (oiChg < -0.25 ? 'Falling' : 'Flat');
            }

            let relationship = 'Range Consolidation';
            if (typeof oiChg === 'number') {
                if (priceChangePct > 0.2 && oiChg > 0.25) {
                    relationship = 'Bullish Expansion (Long Build-up)';
                } else if (priceChangePct < -0.2 && oiChg > 0.25) {
                    relationship = 'Bearish Expansion (Short Build-up)';
                } else if (priceChangePct > 0.2 && oiChg < -0.25) {
                    relationship = 'Short Covering / De-leveraging';
                } else if (priceChangePct < -0.2 && oiChg < -0.25) {
                    relationship = 'Long Liquidation / Unwinding';
                }
            }

            openInterest = {
                available: true,
                value: oiVal,
                contracts: oiInput.contracts,
                change24h: typeof oiChg === 'number' ? oiChg : null,
                trend: oiTrend,
                relationship,
                source: oiInput.source || 'binance-futures'
            };
        } else {
            openInterest = {
                available: false,
                value: null,
                contracts: null,
                change24h: null,
                trend: 'Unavailable',
                relationship: 'Live OI feed unavailable',
                source: 'unavailable'
            };
        }

        // 2. FUNDING RATE (verified Binance Futures only)
        const fundInput = liveDerivatives?.fundingRate;
        let fundingRate;
        if (fundInput && fundInput.available && typeof fundInput.valuePct === 'number') {
            const valuePct = fundInput.valuePct;
            const annualised = valuePct * 3 * 365;
            let biasImpact = 'Balanced Funding (Neutral Carry)';
            if (valuePct > 0.03) {
                biasImpact = 'Overleveraged Longs (Long Squeeze Risk)';
            } else if (valuePct < -0.01) {
                biasImpact = 'Aggressive Shorts Paying Longs (Short Squeeze Risk)';
            } else if (valuePct > 0.01) {
                biasImpact = 'Mildly Bullish Carry (Positive Funding)';
            }

            fundingRate = {
                available: true,
                value: valuePct,
                annualised,
                nextFundingTime: fundInput.nextFundingTime || null,
                trend: valuePct > 0.01 ? 'Elevated Positive' : (valuePct < 0 ? 'Negative' : 'Neutral'),
                biasImpact,
                source: fundInput.source || 'binance-futures'
            };
        } else {
            fundingRate = {
                available: false,
                value: null,
                annualised: null,
                nextFundingTime: null,
                trend: 'Unavailable',
                biasImpact: 'Live funding feed unavailable',
                source: 'unavailable'
            };
        }

        // 3. LONG / SHORT RATIO (verified Binance Futures global account ratio only)
        const lsInput = liveDerivatives?.longShortRatio;
        let longShortRatio;
        if (lsInput && lsInput.available && typeof lsInput.ratio === 'number') {
            longShortRatio = {
                available: true,
                ratio: parseFloat(lsInput.ratio.toFixed(2)),
                longsPct: parseFloat(lsInput.longsPct.toFixed(1)),
                shortsPct: parseFloat(lsInput.shortsPct.toFixed(1)),
                trend: lsInput.trend || 'Flat',
                exchangeBreakdown: [
                    {
                        exchange: 'Binance Futures',
                        ratio: parseFloat(lsInput.ratio.toFixed(2)),
                        longs: parseFloat(lsInput.longsPct.toFixed(1)),
                        shorts: parseFloat(lsInput.shortsPct.toFixed(1))
                    }
                ],
                source: lsInput.source || 'binance-futures'
            };
        } else {
            longShortRatio = {
                available: false,
                ratio: null,
                longsPct: null,
                shortsPct: null,
                trend: 'Unavailable',
                exchangeBreakdown: [],
                source: 'unavailable'
            };
        }

        // 4. LIQUIDATIONS (real forceOrder stream observations + structural swing references)
        const liqs = Array.isArray(observedLiquidations) ? observedLiquidations : [];
        let observedLongUsd = 0;
        let observedShortUsd = 0;
        for (const ev of liqs) {
            const notional = Number(ev.notional) || 0;
            if (ev.side === 'SELL') observedLongUsd += notional;
            else if (ev.side === 'BUY') observedShortUsd += notional;
        }

        let riskLevel = 'Insufficient Data';
        if (fundingRate.available && longShortRatio.available) {
            if (longShortRatio.longsPct > 62 && fundingRate.value > 0.03) {
                riskLevel = 'High Long Squeeze Risk';
            } else if (longShortRatio.shortsPct > 58 && fundingRate.value < -0.01) {
                riskLevel = 'High Short Squeeze Risk';
            } else {
                riskLevel = 'Moderate / Balanced';
            }
        }

        const liquidation = {
            available: liqs.length > 0,
            observedCount: liqs.length,
            observedLongUsd,
            observedShortUsd,
            clusters: [
                { price: structLow, type: 'Structural Liquidity Reference (Swing Low)' },
                { price: structHigh, type: 'Structural Liquidity Reference (Swing High)' }
            ],
            longSqueezePrice: structLow,
            shortSqueezePrice: structHigh,
            riskLevel
        };

        // 5. ESTIMATED LEVERAGE (not provided by public Binance REST without paid analytics)
        const estimatedLeverage = {
            available: false,
            value: null,
            trend: 'Unavailable',
            riskAssessment: 'Requires paid derivatives analytics provider'
        };

        // 6. TAKER FLOW (replaces fabricated Whale Activity with real Binance takerlongshortRatio)
        const takerInput = liveDerivatives?.takerFlow;
        let whaleActivity;
        if (takerInput && takerInput.available) {
            const ratio = takerInput.buySellRatio;
            const buyVol = takerInput.buyVol;
            const sellVol = takerInput.sellVol;
            const netDelta = (buyVol !== null && sellVol !== null) ? buyVol - sellVol : null;
            const scoreLabel = ratio > 1.1
                ? 'Taker Buy Dominance'
                : (ratio < 0.9 ? 'Taker Sell Dominance' : 'Balanced Taker Flow');
            const normScore = Math.max(0, Math.min(100, Math.round((ratio / (ratio + 1)) * 100)));

            whaleActivity = {
                available: true,
                flowValue: netDelta,
                buyVol,
                sellVol,
                buySellRatio: ratio,
                netAccumulationScore: normScore,
                scoreLabel,
                source: takerInput.source || 'binance-futures'
            };
        } else {
            whaleActivity = {
                available: false,
                flowValue: null,
                buyVol: null,
                sellVol: null,
                buySellRatio: null,
                netAccumulationScore: null,
                scoreLabel: 'No Live Taker Feed',
                source: 'unavailable'
            };
        }

        // 7. EXCHANGE ON-CHAIN FLOW (not available via free Binance REST)
        const exchangeFlow = {
            available: false,
            flowValue: null,
            stablecoinIndex: null,
            trend: 'Requires paid on-chain provider'
        };

        // 8. SENTIMENT (Alternative.me Fear & Greed only; no fake news/social/institutional scores)
        const fgAvailable = Boolean(fearGreed && fearGreed.available && typeof fearGreed.value === 'number');
        const sentiment = {
            fearGreedAvailable: fgAvailable,
            fearGreedScore: fgAvailable ? fearGreed.value : null,
            fearGreedLabel: fgAvailable ? fearGreed.label : 'Unavailable',
            fearGreedSource: fgAvailable ? (fearGreed.source || 'alternative.me') : 'unavailable',
            newsSentiment: null,
            socialSentiment: null,
            institutionalSentiment: null
        };

        const explanations = {
            institutions: this.explainTakerFlow(cleanSymbol, whaleActivity),
            leverage: 'Estimated market-wide leverage requires a third-party on-chain/derivatives analytics feed and is excluded rather than fabricated.',
            funding: this.explainFunding(fundingRate),
            liquidations: this.explainLiquidations(cleanSymbol, liquidation)
        };

        const narrative = this.generateNarrative(cleanSymbol, openInterest, fundingRate, longShortRatio, whaleActivity, sentiment);

        return {
            symbol,
            available: openInterest.available || fundingRate.available || longShortRatio.available || whaleActivity.available,
            openInterest,
            fundingRate,
            longShortRatio,
            liquidation,
            estimatedLeverage,
            whaleActivity,
            exchangeFlow,
            sentiment,
            narrative,
            explanations
        };
    }

    getDefaultMetrics(symbol) {
        return {
            symbol,
            available: false,
            openInterest: { available: false, value: null, contracts: null, change24h: null, trend: 'Unavailable', relationship: 'Awaiting live feed', source: 'unavailable' },
            fundingRate: { available: false, value: null, annualised: null, nextFundingTime: null, trend: 'Unavailable', biasImpact: 'Awaiting live feed', source: 'unavailable' },
            longShortRatio: { available: false, ratio: null, longsPct: null, shortsPct: null, exchangeBreakdown: [], trend: 'Unavailable', source: 'unavailable' },
            liquidation: { available: false, observedCount: 0, observedLongUsd: 0, observedShortUsd: 0, clusters: [], longSqueezePrice: null, shortSqueezePrice: null, riskLevel: 'Insufficient Data' },
            estimatedLeverage: { available: false, value: null, trend: 'Unavailable', riskAssessment: 'Requires paid derivatives analytics provider' },
            whaleActivity: { available: false, flowValue: null, buyVol: null, sellVol: null, buySellRatio: null, netAccumulationScore: null, scoreLabel: 'Unavailable', source: 'unavailable' },
            exchangeFlow: { available: false, flowValue: null, stablecoinIndex: null, trend: 'Requires paid on-chain provider' },
            sentiment: { fearGreedAvailable: false, fearGreedScore: null, fearGreedLabel: 'Unavailable', fearGreedSource: 'unavailable', newsSentiment: null, socialSentiment: null, institutionalSentiment: null },
            narrative: 'Awaiting live Binance USDT-M Futures data feed...',
            explanations: { institutions: '', leverage: '', funding: '', liquidations: '' }
        };
    }

    explainTakerFlow(coin, taker) {
        if (!taker.available) {
            return `Live Binance Futures taker buy/sell flow for ${coin} is currently unavailable. On-chain whale wallet tracking requires a dedicated provider and is not fabricated.`;
        }
        return `Verified Binance Futures 1H taker buy/sell ratio for ${coin} is **${taker.buySellRatio.toFixed(2)}** (**${taker.scoreLabel}**). Buy volume: ${taker.buyVol !== null ? formatVolume(taker.buyVol) : '---'} | Sell volume: ${taker.sellVol !== null ? formatVolume(taker.sellVol) : '---'}. Note: Exchange on-chain wallet flows require a separate paid provider.`;
    }

    explainFunding(funding) {
        if (!funding.available) {
            return 'Live perpetual funding rate is currently unavailable from Binance Futures.';
        }
        const sign = funding.value >= 0 ? '+' : '';
        return `Verified Binance Futures funding rate is **${sign}${funding.value.toFixed(4)}%** (annualized: **${sign}${funding.annualised.toFixed(2)}%**). Assessment: **${funding.biasImpact}**.`;
    }

    explainLiquidations(coin, liq) {
        const refText = `Structural liquidity references from recent candle swings sit at **$${formatPrice(liq.longSqueezePrice)}** (swing low) and **$${formatPrice(liq.shortSqueezePrice)}** (swing high).`;
        if (!liq.available) {
            return `Listening to live Binance Futures \`!forceOrder\` liquidation stream for ${coin} (0 events recorded this session). ${refText}`;
        }
        return `Observed live session liquidations for ${coin}: **$${formatVolume(liq.observedLongUsd)}** longs liquidated, **$${formatVolume(liq.observedShortUsd)}** shorts liquidated across ${liq.observedCount} events. Squeeze risk: **${liq.riskLevel}**. ${refText}`;
    }

    generateNarrative(coin, oi, funding, ls, taker, sentiment) {
        const parts = [];
        if (oi.available) {
            const chg = oi.change24h !== null ? `${oi.change24h >= 0 ? '+' : ''}${oi.change24h.toFixed(2)}%` : 'N/A';
            parts.push(`${coin} Open Interest is $${formatVolume(oi.value)} (24h: ${chg}, ${oi.trend} — ${oi.relationship}).`);
        } else {
            parts.push(`${coin} live Open Interest is currently unavailable.`);
        }

        if (funding.available) {
            parts.push(`Funding rate is ${funding.value >= 0 ? '+' : ''}${funding.value.toFixed(4)}% (${funding.biasImpact}).`);
        }

        if (ls.available) {
            parts.push(`Binance global L/S account ratio is ${ls.ratio} (${ls.longsPct}% longs / ${ls.shortsPct}% shorts, ${ls.trend}).`);
        }

        if (taker.available) {
            parts.push(`1H taker buy/sell ratio is ${taker.buySellRatio.toFixed(2)} (${taker.scoreLabel}).`);
        }

        if (sentiment.fearGreedAvailable) {
            parts.push(`Crypto Fear & Greed Index (Alternative.me): ${sentiment.fearGreedScore}/100 (${sentiment.fearGreedLabel}).`);
        }

        return parts.join(' ');
    }
}
