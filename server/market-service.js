import { BinanceAPI } from '../js/api.js';
import { AIDecisionEngine } from '../js/ai-engine.js';
import { DerivativesEngine } from '../js/derivatives-engine.js';
import { RiskCalculator } from '../js/risk.js';
import { TOKEN_CATALOG } from '../js/token-catalog.js';

const riskCalc = new RiskCalculator();

const AMBIGUOUS_BASE_TICKERS = new Set([
    'OP', 'AR', 'NEAR', 'FLOW', 'TON', 'RENDER', 'CAKE', 'COMP', 'LINK', 'ATOM'
]);

const COIN_NAME_ALIASES = {
    bitcoin: 'BTCUSDT',
    ethereum: 'ETHUSDT',
    ether: 'ETHUSDT',
    solana: 'SOLUSDT',
    ripple: 'XRPUSDT',
    cardano: 'ADAUSDT',
    litecoin: 'LTCUSDT',
    dogecoin: 'DOGEUSDT',
    avalanche: 'AVAXUSDT',
    polkadot: 'DOTUSDT',
    chainlink: 'LINKUSDT',
    arbitrum: 'ARBUSDT',
    optimism: 'OPUSDT',
    polygon: 'POLUSDT',
    toncoin: 'TONUSDT',
    uniswap: 'UNIUSDT',
    shiba: 'SHIBUSDT',
    injective: 'INJUSDT',
    celestia: 'TIAUSDT',
    aptos: 'APTUSDT',
    cosmos: 'ATOMUSDT',
    hedera: 'HBARUSDT',
    stellar: 'XLMUSDT',
    kaspa: 'KASUSDT',
    algorand: 'ALGOUSDT',
    filecoin: 'FILUSDT',
    arweave: 'ARUSDT',
    bittensor: 'TAOUSDT',
    worldcoin: 'WLDUSDT',
    pendle: 'PENDLEUSDT',
    ethena: 'ENAUSDT',
    ondo: 'ONDOUSDT',
    jupiter: 'JUPUSDT',
    starknet: 'STRKUSDT',
    pancakeswap: 'CAKEUSDT',
    thorchain: 'RUNEUSDT'
};

const CATALOG_BASE_SET = new Set(TOKEN_CATALOG.map(t => String(t.base || '').toUpperCase()).filter(Boolean));
const CATALOG_BASE_LIST = Array.from(CATALOG_BASE_SET).sort((a, b) => b.length - a.length);

function escapeRegExp(str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Parse explicitly requested trading pair and timeframe from a user chat prompt.
 * Falls back to the active chart symbol/timeframe when not specified in the message.
 */
export function parseRequestedMarketContext(message, defaultSymbol = 'BTCUSDT', defaultTimeframe = '15m') {
    const text = String(message || '').trim();
    const fallbackSym = String(defaultSymbol || 'BTCUSDT').toUpperCase();
    const fallbackTf = String(defaultTimeframe || '15m').toLowerCase();

    let symbol = fallbackSym;
    let symbolFromMessage = false;

    if (text) {
        // 1. Explicit USDT pair (e.g., XRPUSDT, XRP/USDT, xrp-usdt)
        const pairMatch = text.match(/\b([A-Za-z0-9]{2,12})\s*[\/\-]?\s*USDT\b/i);
        if (pairMatch && pairMatch[1].toUpperCase() !== 'USDT') {
            symbol = `${pairMatch[1].toUpperCase()}USDT`;
            symbolFromMessage = true;
        }

        // 2. Explicit cashtag (e.g., $XRP, $BTC)
        if (!symbolFromMessage) {
            const cashMatch = text.match(/\$([A-Za-z0-9]{2,12})\b/);
            if (cashMatch) {
                const candidate = cashMatch[1].toUpperCase();
                if (candidate !== 'USDT' && candidate !== 'USD' && (CATALOG_BASE_SET.has(candidate) || /^[A-Z0-9]{2,10}$/.test(candidate))) {
                    symbol = `${candidate}USDT`;
                    symbolFromMessage = true;
                }
            }
        }

        // 3. Curated catalog base tickers (ALL CAPS required for ambiguous English words)
        if (!symbolFromMessage) {
            for (const base of CATALOG_BASE_LIST) {
                const flags = AMBIGUOUS_BASE_TICKERS.has(base) ? '' : 'i';
                const re = new RegExp(`\\b${escapeRegExp(base)}\\b`, flags);
                if (re.test(text)) {
                    symbol = `${base}USDT`;
                    symbolFromMessage = true;
                    break;
                }
            }
        }

        // 4. Common full coin names / aliases
        if (!symbolFromMessage) {
            for (const [alias, mappedSymbol] of Object.entries(COIN_NAME_ALIASES)) {
                const re = new RegExp(`\\b${escapeRegExp(alias)}\\b`, 'i');
                if (re.test(text)) {
                    symbol = mappedSymbol;
                    symbolFromMessage = true;
                    break;
                }
            }
        }
    }

    let timeframe = fallbackTf;
    let timeframeFromMessage = false;

    if (text) {
        const minMatch = text.match(/\b(1|3|5|15|30)\s*(?:m|min|mins|minute|minutes)\b/i);
        const hrMatch = text.match(/\b(1|4)\s*(?:h|hr|hrs|hour|hours)\b/i);
        if (minMatch) {
            timeframe = `${minMatch[1]}m`;
            timeframeFromMessage = true;
        } else if (hrMatch) {
            timeframe = `${hrMatch[1]}h`;
            timeframeFromMessage = true;
        } else if (/\bhourly\b/i.test(text)) {
            timeframe = '1h';
            timeframeFromMessage = true;
        } else if (/\b1\s*(?:d|day|days)\b/i.test(text) || /\bdaily\b/i.test(text)) {
            timeframe = '1d';
            timeframeFromMessage = true;
        } else if (/\b1\s*(?:w|wk|wks|week|weeks)\b/i.test(text) || /\bweekly\b/i.test(text)) {
            timeframe = '1w';
            timeframeFromMessage = true;
        }
    }

    return {
        symbol,
        timeframe,
        symbolFromMessage,
        timeframeFromMessage
    };
}

/**
 * Deterministic risk guardrail evaluation.
 * Never delegates arithmetic or limit enforcement to an LLM.
 */
export function evaluateRiskGuardrails(snapshot, profile, journalStats = {}) {
    const safeProfile = profile || {
        account_equity: 10000,
        max_risk_per_trade_pct: 1.0,
        max_daily_loss_pct: 3.0,
        max_leverage: 10,
        min_rr_ratio: 1.5,
        allowed_symbols: []
    };

    const violations = [];
    const warnings = [];

    const isLive = snapshot?.dataQuality?.isLive !== false && snapshot?.isLive !== false;
    let hardBlocked = false;

    if (!isLive) {
        hardBlocked = true;
        violations.push({
            code: 'LIVE_FEED_UNAVAILABLE',
            severity: 'HARD',
            message: 'Live exchange feed is unavailable. Trading is blocked (fail-closed).'
        });
    }

    const equity = Number(safeProfile.account_equity) || 0;
    const maxRiskPct = Number(safeProfile.max_risk_per_trade_pct) || 1;
    const maxDailyLossPct = Number(safeProfile.max_daily_loss_pct) || 3;
    const maxLeverage = Number(safeProfile.max_leverage) || 10;
    const minRrRatio = Number(safeProfile.min_rr_ratio) || 1.5;
    const allowedSymbols = Array.isArray(safeProfile.allowed_symbols) ? safeProfile.allowed_symbols : [];

    const dailyLossLimitUsd = equity * (maxDailyLossPct / 100);
    const todayRealizedPnlUsd = Number(journalStats?.todayRealizedPnlUsd || 0);
    const dailyLossRemainingUsd = Math.max(0, dailyLossLimitUsd + todayRealizedPnlUsd);

    if (dailyLossLimitUsd > 0 && todayRealizedPnlUsd <= -dailyLossLimitUsd) {
        hardBlocked = true;
        violations.push({
            code: 'DAILY_LOSS_LIMIT_REACHED',
            severity: 'HARD',
            message: `Daily realized loss (${todayRealizedPnlUsd.toFixed(2)} USD) reached max limit (-${dailyLossLimitUsd.toFixed(2)} USD).`
        });
    }

    const symbol = String(snapshot?.symbol || '').toUpperCase();
    const allowedSymbolPass = allowedSymbols.length === 0 || (symbol && allowedSymbols.includes(symbol));
    if (!allowedSymbolPass) {
        violations.push({
            code: 'SYMBOL_NOT_ALLOWED',
            severity: 'RULE',
            message: `${symbol || 'Symbol'} is not in your allowed_symbols list (${allowedSymbols.join(', ')}).`
        });
    }

    const tradePlan = snapshot?.tradePlan || {};
    const entryPrice = Number(snapshot?.livePrice || snapshot?.evaluatedClose || 0);
    const stopLoss = Number(tradePlan.stopLoss || 0);
    const direction = String(tradePlan.direction || 'LONG').toUpperCase();

    const sizing = riskCalc.calculatePositionSizing(equity, maxRiskPct, entryPrice, stopLoss);
    const effectiveLeverage = equity > 0 ? sizing.notionalUsd / equity : 0;
    const suggestedLev = Number(tradePlan.suggestedLeverageValue) || maxLeverage;
    const cappedLeverage = Math.min(maxLeverage, suggestedLev);

    const leveragePass = effectiveLeverage <= maxLeverage + 1e-9;
    if (!leveragePass && sizing.notionalUsd > 0) {
        violations.push({
            code: 'LEVERAGE_EXCEEDS_MAX',
            severity: 'RULE',
            message: `Position effective leverage (${effectiveLeverage.toFixed(2)}x) exceeds your max (${maxLeverage}x).`
        });
    }

    const rrValue = Number(tradePlan.riskRewardValue || 0);
    const rrPass = isLive ? rrValue >= minRrRatio : false;
    if (isLive && !rrPass) {
        violations.push({
            code: 'RR_BELOW_MINIMUM',
            severity: 'RULE',
            message: `Setup R:R (${rrValue.toFixed(2)}) is below your minimum (${minRrRatio.toFixed(2)}).`
        });
    }

    const liquidationPrice = entryPrice > 0 && cappedLeverage > 0
        ? riskCalc.calculateLiquidationPrice(entryPrice, Math.max(1, cappedLeverage), direction === 'LONG')
        : null;

    if (snapshot?.dataQuality?.isCandleConfirmed === false) {
        warnings.push('Latest candle is forming; indicators and signals are calculated from the previous closed candle.');
    }

    if (snapshot?.derivatives && snapshot.derivatives.available === false) {
        warnings.push('Live derivatives metrics (OI/funding/L-S ratio) are currently unavailable.');
    }

    const canTrade = !hardBlocked && violations.length === 0;

    return {
        hardBlocked,
        canTrade,
        violations,
        warnings,
        sizing: {
            maxLossUsd: Number(sizing.maxLossUsd.toFixed(2)),
            stopDistance: sizing.stopDistance,
            stopDistancePct: Number(sizing.stopDistancePct.toFixed(3)),
            quantity: sizing.quantity,
            notionalUsd: Number(sizing.notionalUsd.toFixed(2))
        },
        entryPrice,
        stopLoss,
        direction,
        effectiveLeverage: Number(effectiveLeverage.toFixed(2)),
        cappedLeverage,
        liquidationPrice,
        dailyLossLimitUsd: Number(dailyLossLimitUsd.toFixed(2)),
        todayRealizedPnlUsd: Number(todayRealizedPnlUsd.toFixed(2)),
        dailyLossRemainingUsd: Number(dailyLossRemainingUsd.toFixed(2)),
        rrValue,
        rrPass,
        leveragePass,
        allowedSymbolPass
    };
}

export class MarketService {
    constructor({ api = new BinanceAPI(), aiEngine = new AIDecisionEngine(), derivativesEngine = new DerivativesEngine() } = {}) {
        this.api = api;
        this.aiEngine = aiEngine;
        this.derivativesEngine = derivativesEngine;

        this.snapshotCache = new Map();
        this.tickersCache = { data: [], fetchedAt: 0 };
        this.fearGreedCache = { data: null, fetchedAt: 0 };
    }

    async _getFearGreedCached() {
        const now = Date.now();
        if (this.fearGreedCache.data && now - this.fearGreedCache.fetchedAt < 5 * 60 * 1000) {
            return this.fearGreedCache.data;
        }
        const fg = await this.api.fetchFearGreedIndex();
        this.fearGreedCache = { data: fg, fetchedAt: now };
        return fg;
    }

    async get24hTickers(symbols) {
        const now = Date.now();
        if (this.tickersCache.data.length > 0 && now - this.tickersCache.fetchedAt < 15000) {
            return this.tickersCache.data;
        }
        const tickers = await this.api.fetch24hTickers(symbols);
        if (tickers.length > 0) {
            this.tickersCache = { data: tickers, fetchedAt: now };
        }
        return tickers;
    }

    async getVerifiedSnapshot(symbol, timeframe = '15m', profile = null, journalStats = {}) {
        const sym = String(symbol || 'BTCUSDT').toUpperCase();
        const tf = this.api.mapInterval(timeframe);
        const cacheKey = `${sym}:${tf}`;
        const now = Date.now();

        let base = this.snapshotCache.get(cacheKey);
        if (!base || now - base.fetchedAt >= 15000) {
            const mtfTfs = ['15m', '1h', '4h', '1d'];
            const [primaryCandles, derivativesRaw, orderBook, fearGreed, ...mtfArr] = await Promise.all([
                this.api.fetchKlines(sym, tf, 300),
                this.api.fetchDerivativesSnapshot(sym),
                this.api.fetchOrderBookSnapshot(sym, 20),
                this._getFearGreedCached(),
                ...mtfTfs.map(mtf => this.api.fetchKlines(sym, mtf, 120))
            ]);

            const mtfData = {};
            mtfTfs.forEach((mtf, i) => {
                if (Array.isArray(mtfArr[i]) && mtfArr[i].length > 0) {
                    mtfData[mtf] = mtfArr[i];
                }
            });

            const decision = this.aiEngine.analyze(primaryCandles, mtfData, null, fearGreed, 70, {
                timeframe: tf,
                derivativesData: derivativesRaw,
                dataMeta: primaryCandles.meta,
                symbol: sym
            });

            const derivatives = this.derivativesEngine.analyze(sym, primaryCandles, derivativesRaw, fearGreed, []);

            base = {
                fetchedAt: Date.now(),
                decision,
                snapshot: decision.snapshot,
                derivatives,
                orderBook
            };
            this.snapshotCache.set(cacheKey, base);
        }

        const riskGuardrails = evaluateRiskGuardrails(base.snapshot, profile, journalStats);

        return {
            ok: Boolean(base.decision?.dataQuality?.isLive),
            fetchedAt: base.fetchedAt,
            snapshotSource: 'server-live',
            snapshot: base.snapshot,
            decision: base.decision,
            derivatives: base.derivatives,
            orderBook: base.orderBook,
            riskGuardrails
        };
    }
}
