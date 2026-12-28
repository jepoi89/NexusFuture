/**
 * Deterministic Risk Management & Position Sizing Calculator
 * Computes entry, stop loss, take profits, R:R ratio, leverage suggestions, position sizing, and liquidation estimates.
 */

import { calculateATR } from './indicators.js';

export class RiskCalculator {
    constructor() {}

    /**
     * Build risk-reward profile using ATR
     * @param {Array<object>} candles - Candle sequence
     * @param {string} recType - Direction: e.g. "LONG", "SHORT", "BUY", "SELL"
     * @param {number} atrMultiplier - Stop Loss distance multiplier
     */
    calculateProfile(candles, recType, atrMultiplier = 2) {
        if (!candles || candles.length < 20) {
            return this.defaultProfile();
        }

        const idx = candles.length - 1;
        const currentClose = candles[idx].close;

        // Calculate ATR to judge volatility & risk distances
        const atrArray = calculateATR(candles, 14);
        const currentAtr = atrArray[idx] || (currentClose * 0.01);

        const upperRec = String(recType || '').toUpperCase();
        const isLong = upperRec.includes('LONG') || upperRec.includes('BUY');
        const isShort = upperRec.includes('SHORT') || upperRec.includes('SELL');

        if (!isLong && !isShort) {
            return this.defaultProfile();
        }

        // 1. Suggested entry target near current close
        const entryPrice = currentClose;

        // 2. Stop Loss based on ATR
        const stopDistance = currentAtr * atrMultiplier;
        const stopLoss = isLong
            ? Math.max(0, entryPrice - stopDistance)
            : (entryPrice + stopDistance);

        // 3. Three Take Profit targets
        const tp1Dist = stopDistance * 1.5;
        const tp2Dist = stopDistance * 2.5;
        const tp3Dist = stopDistance * 4.0;

        const tp1 = isLong ? (entryPrice + tp1Dist) : Math.max(0, entryPrice - tp1Dist);
        const tp2 = isLong ? (entryPrice + tp2Dist) : Math.max(0, entryPrice - tp2Dist);
        const tp3 = isLong ? (entryPrice + tp3Dist) : Math.max(0, entryPrice - tp3Dist);

        // 4. Risk-Reward Ratio (numeric + formatted)
        const actualRisk = Math.abs(entryPrice - stopLoss);
        const actualReward = Math.abs(tp1 - entryPrice);
        const rrValue = actualRisk > 0 ? Number((actualReward / actualRisk).toFixed(2)) : 1.5;

        // 5. Suggested Leverage based on bar ATR%
        const volatilityPercent = entryPrice > 0 ? (currentAtr / entryPrice) * 100 : 1.0;
        let leverage = 10;
        if (volatilityPercent < 0.2) leverage = 25;
        else if (volatilityPercent < 0.5) leverage = 20;
        else if (volatilityPercent < 1.0) leverage = 15;
        else if (volatilityPercent < 2.0) leverage = 10;
        else if (volatilityPercent < 3.5) leverage = 5;
        else leverage = 2;

        // 6. Liquidation warning flag
        const isHighVolatility = volatilityPercent > 2.5;

        return {
            positionType: isLong ? 'LONG' : 'SHORT',
            entryPrice,
            stopLoss,
            tp1,
            tp2,
            tp3,
            atr: currentAtr,
            volatilityPercent: Number(volatilityPercent.toFixed(3)),
            riskRewardValue: rrValue,
            riskRewardRatio: `1:${rrValue.toFixed(2)}`,
            suggestedLeverageValue: leverage,
            suggestedLeverage: `${leverage}x`,
            highRiskWarning: isHighVolatility
        };
    }

    /**
     * Exact fixed-fractional position sizing formula:
     * quantity = (accountBalance * riskPct / 100) / |entryPrice - stopLoss|
     */
    calculatePositionSizing(accountBalance, riskPct, entryPrice, stopLoss) {
        const balance = Number(accountBalance);
        const risk = Number(riskPct);
        const entry = Number(entryPrice);
        const stop = Number(stopLoss);

        if (!Number.isFinite(balance) || balance <= 0 ||
            !Number.isFinite(risk) || risk <= 0 ||
            !Number.isFinite(entry) || entry <= 0 ||
            !Number.isFinite(stop) || stop <= 0) {
            return { maxLossUsd: 0, stopDistance: 0, stopDistancePct: 0, quantity: 0, notionalUsd: 0 };
        }

        const stopDistance = Math.abs(entry - stop);
        if (stopDistance === 0) {
            return { maxLossUsd: 0, stopDistance: 0, stopDistancePct: 0, quantity: 0, notionalUsd: 0 };
        }

        const maxLossUsd = balance * (risk / 100);
        const stopDistancePct = (stopDistance / entry) * 100;
        const quantity = maxLossUsd / stopDistance;
        const notionalUsd = quantity * entry;

        return {
            maxLossUsd,
            stopDistance,
            stopDistancePct,
            quantity,
            notionalUsd
        };
    }

    /**
     * Estimated isolated-margin liquidation price (simplified Binance USDT-M approximation)
     */
    calculateLiquidationPrice(entryPrice, leverage, isLong, mmr = 0.004) {
        const entry = Number(entryPrice);
        const lev = Number(leverage);
        const maintRate = Number(mmr);

        if (!Number.isFinite(entry) || entry <= 0 || !Number.isFinite(lev) || lev <= 0) {
            return null;
        }

        if (isLong) {
            return Math.max(0, entry * (1 - (1 / lev) + maintRate));
        }
        return entry * (1 + (1 / lev) - maintRate);
    }

    defaultProfile() {
        return {
            positionType: 'HOLD',
            entryPrice: 0,
            stopLoss: 0,
            tp1: 0,
            tp2: 0,
            tp3: 0,
            atr: 0,
            volatilityPercent: 0,
            riskRewardValue: 0,
            riskRewardRatio: '--',
            suggestedLeverageValue: 1,
            suggestedLeverage: '--',
            highRiskWarning: false
        };
    }
}
