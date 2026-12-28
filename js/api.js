/**
 * Binance USDT-M Futures API Client (REST & Combined WebSockets)
 * Fail-closed design: ZERO mock/simulated candles, tickers, or ticks.
 * Every payload is tagged with source provenance metadata.
 */

const BINANCE_FAPI_REST = 'https://fapi.binance.com';
const BINANCE_FAPI_WS_STREAM = 'wss://fstream.binance.com/stream';
const BINANCE_SPOT_REST = 'https://api.binance.com';
const ALTERNATIVE_FNG_REST = 'https://api.alternative.me/fng/?limit=1';

/**
 * Helper to fetch a resource with a timeout
 */
async function fetchWithTimeout(resource, options = {}) {
    const { timeout = 6000, ...fetchOptions } = options;

    const controller = new AbortController();
    const id = setTimeout(() => controller.abort(), timeout);

    try {
        const response = await fetch(resource, {
            ...fetchOptions,
            signal: controller.signal
        });
        clearTimeout(id);
        return response;
    } catch (err) {
        clearTimeout(id);
        throw err;
    }
}

export class BinanceAPI {
    constructor() {
        this.activeWs = null;
        this.reconnectTimeout = null;
        this.reconnectAttempts = 0;
        this.intentionalClose = false;

        this.currentSymbol = null;
        this.currentInterval = null;
        this.callbacks = {};
    }

    /**
     * Map common charting intervals to Binance intervals
     */
    mapInterval(interval) {
        const mapping = {
            '1m': '1m', '3m': '3m', '5m': '5m', '15m': '15m', '30m': '30m',
            '1h': '1h', '4h': '4h', '1d': '1d', '1w': '1w'
        };
        return mapping[String(interval || '15m').toLowerCase()] || '15m';
    }

    _canUseLocalProxy() {
        return (
            typeof window !== 'undefined' &&
            Boolean(window.location) &&
            (window.location.protocol === 'http:' || window.location.protocol === 'https:') &&
            (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost')
        );
    }

    /**
     * Fetch historical Klines (Candlesticks) via Binance USDT-M Futures,
     * with Spot fallback for non-futures symbols and local proxy fallback for CORS reliability.
     * Never generates simulated/fake data — fails closed with empty array + meta.isLive = false.
     */
    async fetchKlines(symbol, interval, limit = 500) {
        const sym = String(symbol || '').toUpperCase();
        const binanceInterval = this.mapInterval(interval);
        const now = Date.now();
        let lastError = null;

        // 1. Primary: Binance USDT-M Futures direct
        const fapiUrl = `${BINANCE_FAPI_REST}/fapi/v1/klines?symbol=${sym}&interval=${binanceInterval}&limit=${limit}`;
        try {
            const response = await fetchWithTimeout(fapiUrl, { timeout: 6000 });
            if (response.ok) {
                const data = await response.json();
                const candles = this.mapKlines(data);
                candles.symbol = sym;
                candles.meta = {
                    source: 'binance-futures',
                    isLive: true,
                    fetchedAt: Date.now(),
                    symbol: sym,
                    interval: binanceInterval
                };
                return candles;
            }
            if (response.status === 400) {
                // Symbol likely not listed on USDT-M Futures; try Spot explicitly tagged
                const spotUrl = `${BINANCE_SPOT_REST}/api/v3/klines?symbol=${sym}&interval=${binanceInterval}&limit=${limit}`;
                const spotRes = await fetchWithTimeout(spotUrl, { timeout: 6000 });
                if (spotRes.ok) {
                    const spotData = await spotRes.json();
                    const candles = this.mapKlines(spotData);
                    candles.symbol = sym;
                    candles.meta = {
                        source: 'binance-spot',
                        isLive: true,
                        fetchedAt: Date.now(),
                        symbol: sym,
                        interval: binanceInterval
                    };
                    return candles;
                }
                lastError = `Binance Spot HTTP error ${spotRes.status}`;
            } else {
                lastError = `Binance Futures HTTP error ${response.status}`;
            }
        } catch (error) {
            lastError = error?.message || 'Network or CORS error fetching Binance Futures klines';
        }

        // 2. Local backend CORS-free proxy fallback (when running via `node server/index.js`)
        if (this._canUseLocalProxy()) {
            try {
                const proxyUrl = `/api/market/klines?symbol=${encodeURIComponent(sym)}&interval=${encodeURIComponent(binanceInterval)}&limit=${limit}`;
                const proxyRes = await fetchWithTimeout(proxyUrl, { timeout: 8000 });
                if (proxyRes.ok) {
                    const payload = await proxyRes.json();
                    if (payload && payload.ok && Array.isArray(payload.candles) && payload.candles.length > 0) {
                        const candles = payload.candles;
                        candles.symbol = sym;
                        candles.meta = payload.meta || {
                            source: 'binance-futures-proxy',
                            isLive: true,
                            fetchedAt: Date.now(),
                            symbol: sym,
                            interval: binanceInterval
                        };
                        return candles;
                    }
                }
            } catch (proxyErr) {
                lastError = lastError || proxyErr?.message || 'Local proxy error';
            }
        }

        const empty = [];
        empty.symbol = sym;
        empty.meta = {
            source: 'unavailable',
            isLive: false,
            fetchedAt: now,
            symbol: sym,
            interval: binanceInterval,
            error: lastError || 'Symbol unavailable on Binance Futures and Spot'
        };
        return empty;
    }

    mapKlines(data) {
        const nowMs = Date.now();
        return data.map(item => ({
            time: item[0] / 1000,
            closeTime: item[6] / 1000,
            open: parseFloat(item[1]),
            high: parseFloat(item[2]),
            low: parseFloat(item[3]),
            close: parseFloat(item[4]),
            volume: parseFloat(item[5]),
            quoteVolume: parseFloat(item[7]),
            takerBuyVolume: item[9] !== undefined && Number.isFinite(parseFloat(item[9])) ? parseFloat(item[9]) : null,
            isClosed: nowMs >= item[6]
        }));
    }

    /**
     * Fetch 24H ticker stats from Binance USDT-M Futures.
     * Fails closed with [] on error (no fake tickers).
     */
    async fetch24hTickers(symbols) {
        const url = `${BINANCE_FAPI_REST}/fapi/v1/ticker/24hr`;
        try {
            const response = await fetchWithTimeout(url, { timeout: 6000 });
            if (!response.ok) throw new Error(`HTTP error ${response.status}`);
            const data = await response.json();
            return this.filterAndMapTickers(data, symbols, 'binance-futures');
        } catch (error) {
            if (this._canUseLocalProxy()) {
                try {
                    const proxyRes = await fetchWithTimeout(`/api/market/tickers?symbols=${encodeURIComponent(symbols.join(','))}`, { timeout: 8000 });
                    if (proxyRes.ok) {
                        const payload = await proxyRes.json();
                        if (payload && Array.isArray(payload.tickers) && payload.tickers.length > 0) {
                            return payload.tickers;
                        }
                    }
                } catch (_proxyErr) {
                    // fail closed below
                }
            }
            console.warn('Binance Futures 24h ticker fetch failed:', error?.message || error);
            return [];
        }
    }

    filterAndMapTickers(data, symbols, source = 'binance-futures') {
        const symbolSet = new Set(symbols.map(s => s.toUpperCase()));
        return data
            .filter(ticker => symbolSet.has(ticker.symbol))
            .map(item => ({
                symbol: item.symbol,
                lastPrice: parseFloat(item.lastPrice),
                priceChangePercent: parseFloat(item.priceChangePercent),
                volume: parseFloat(item.volume),
                quoteVolume: parseFloat(item.quoteVolume),
                highPrice: parseFloat(item.highPrice),
                lowPrice: parseFloat(item.lowPrice),
                source
            }));
    }

    /**
     * Fetch verified live derivatives metrics from Binance USDT-M Futures public APIs.
     */
    async fetchDerivativesSnapshot(symbol) {
        const sym = String(symbol || '').toUpperCase();
        const fetchedAt = Date.now();

        const [premRes, oiRes, oiHistRes, lsRes, takerRes] = await Promise.allSettled([
            fetchWithTimeout(`${BINANCE_FAPI_REST}/fapi/v1/premiumIndex?symbol=${sym}`, { timeout: 6000 }).then(r => r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))),
            fetchWithTimeout(`${BINANCE_FAPI_REST}/fapi/v1/openInterest?symbol=${sym}`, { timeout: 6000 }).then(r => r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))),
            fetchWithTimeout(`${BINANCE_FAPI_REST}/futures/data/openInterestHist?symbol=${sym}&period=1h&limit=25`, { timeout: 6000 }).then(r => r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))),
            fetchWithTimeout(`${BINANCE_FAPI_REST}/futures/data/globalLongShortAccountRatio?symbol=${sym}&period=1h&limit=2`, { timeout: 6000 }).then(r => r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))),
            fetchWithTimeout(`${BINANCE_FAPI_REST}/futures/data/takerlongshortRatio?symbol=${sym}&period=1h&limit=2`, { timeout: 6000 }).then(r => r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))
        ]);

        let markPrice = null;
        let indexPrice = null;
        let fundingRate = { available: false, valuePct: null, nextFundingTime: null, source: 'binance-futures' };

        if (premRes.status === 'fulfilled' && premRes.value) {
            const p = premRes.value;
            markPrice = parseFloat(p.markPrice);
            indexPrice = parseFloat(p.indexPrice);
            const rate = parseFloat(p.lastFundingRate);
            if (Number.isFinite(rate)) {
                fundingRate = {
                    available: true,
                    valuePct: rate * 100,
                    nextFundingTime: p.nextFundingTime || null,
                    source: 'binance-futures'
                };
            }
        }

        let openInterest = { available: false, contracts: null, usdValue: null, change24hPct: null, source: 'binance-futures' };
        if (oiRes.status === 'fulfilled' && oiRes.value) {
            const contracts = parseFloat(oiRes.value.openInterest);
            if (Number.isFinite(contracts)) {
                openInterest.available = true;
                openInterest.contracts = contracts;
                if (Number.isFinite(markPrice) && markPrice > 0) {
                    openInterest.usdValue = contracts * markPrice;
                }
            }
        }

        if (oiHistRes.status === 'fulfilled' && Array.isArray(oiHistRes.value) && oiHistRes.value.length >= 2) {
            const arr = oiHistRes.value;
            const oldest = parseFloat(arr[0].sumOpenInterestValue);
            const newest = parseFloat(arr[arr.length - 1].sumOpenInterestValue);
            if (Number.isFinite(oldest) && oldest > 0 && Number.isFinite(newest)) {
                openInterest.change24hPct = ((newest - oldest) / oldest) * 100;
                if (openInterest.usdValue === null) {
                    openInterest.usdValue = newest;
                    openInterest.available = true;
                }
            }
        }

        let longShortRatio = { available: false, ratio: null, longsPct: null, shortsPct: null, trend: 'Unavailable', source: 'binance-futures' };
        if (lsRes.status === 'fulfilled' && Array.isArray(lsRes.value) && lsRes.value.length > 0) {
            const arr = lsRes.value;
            const latest = arr[arr.length - 1];
            const prev = arr.length > 1 ? arr[arr.length - 2] : null;
            const ratio = parseFloat(latest.longShortRatio);
            const longsPct = parseFloat(latest.longAccount) * 100;
            const shortsPct = parseFloat(latest.shortAccount) * 100;
            let trend = 'Flat';
            if (prev) {
                const prevRatio = parseFloat(prev.longShortRatio);
                if (Number.isFinite(prevRatio)) {
                    trend = ratio > prevRatio ? 'Increasing Longs' : (ratio < prevRatio ? 'Increasing Shorts' : 'Flat');
                }
            }
            if (Number.isFinite(ratio)) {
                longShortRatio = {
                    available: true,
                    ratio,
                    longsPct,
                    shortsPct,
                    trend,
                    source: 'binance-futures'
                };
            }
        }

        let takerFlow = { available: false, buySellRatio: null, buyVol: null, sellVol: null, source: 'binance-futures' };
        if (takerRes.status === 'fulfilled' && Array.isArray(takerRes.value) && takerRes.value.length > 0) {
            const latest = takerRes.value[takerRes.value.length - 1];
            const buySellRatio = parseFloat(latest.buySellRatio);
            const buyVol = parseFloat(latest.buyVol);
            const sellVol = parseFloat(latest.sellVol);
            if (Number.isFinite(buySellRatio)) {
                takerFlow = {
                    available: true,
                    buySellRatio,
                    buyVol: Number.isFinite(buyVol) ? buyVol : null,
                    sellVol: Number.isFinite(sellVol) ? sellVol : null,
                    source: 'binance-futures'
                };
            }
        }

        const available = fundingRate.available || openInterest.available || longShortRatio.available || takerFlow.available;

        if (!available && this._canUseLocalProxy()) {
            try {
                const proxyRes = await fetchWithTimeout(`/api/market/derivatives?symbol=${encodeURIComponent(sym)}`, { timeout: 8000 });
                if (proxyRes.ok) {
                    const payload = await proxyRes.json();
                    if (payload && payload.available) return payload;
                }
            } catch (_proxyErr) {
                // fall through to unavailable response
            }
        }

        return {
            symbol: sym,
            fetchedAt,
            available,
            markPrice: Number.isFinite(markPrice) ? markPrice : null,
            indexPrice: Number.isFinite(indexPrice) ? indexPrice : null,
            fundingRate,
            openInterest,
            longShortRatio,
            takerFlow,
            source: 'binance-futures'
        };
    }

    /**
     * Fetch live order book depth snapshot from Binance USDT-M Futures.
     */
    async fetchOrderBookSnapshot(symbol, limit = 20) {
        const sym = String(symbol || '').toUpperCase();
        try {
            const url = `${BINANCE_FAPI_REST}/fapi/v1/depth?symbol=${sym}&limit=${limit}`;
            const response = await fetchWithTimeout(url, { timeout: 6000 });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const data = await response.json();
            return {
                symbol: sym,
                bids: (data.bids || []).map(([p, q]) => [parseFloat(p), parseFloat(q)]),
                asks: (data.asks || []).map(([p, q]) => [parseFloat(p), parseFloat(q)]),
                fetchedAt: Date.now(),
                source: 'binance-futures',
                available: true
            };
        } catch (err) {
            if (this._canUseLocalProxy()) {
                try {
                    const proxyRes = await fetchWithTimeout(`/api/market/depth?symbol=${encodeURIComponent(sym)}&limit=${limit}`, { timeout: 6000 });
                    if (proxyRes.ok) {
                        const payload = await proxyRes.json();
                        if (payload && payload.available) return payload;
                    }
                } catch (_proxyErr) {
                    // fail closed below
                }
            }
            console.warn(`Order book snapshot fetch failed for ${sym}:`, err?.message || err);
            return {
                symbol: sym,
                bids: [],
                asks: [],
                fetchedAt: Date.now(),
                source: 'unavailable',
                available: false
            };
        }
    }

    /**
     * Fetch live Crypto Fear & Greed Index from Alternative.me.
     */
    async fetchFearGreedIndex() {
        try {
            const response = await fetchWithTimeout(ALTERNATIVE_FNG_REST, { timeout: 6000 });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const json = await response.json();
            const entry = json?.data?.[0];
            if (!entry) throw new Error('Empty Fear & Greed payload');
            const val = parseInt(entry.value, 10);
            if (!Number.isFinite(val)) throw new Error('Invalid Fear & Greed value');
            return {
                value: val,
                label: entry.value_classification || 'Neutral',
                timestamp: entry.timestamp ? Number(entry.timestamp) * 1000 : Date.now(),
                available: true,
                source: 'alternative.me'
            };
        } catch (err) {
            if (this._canUseLocalProxy()) {
                try {
                    const proxyRes = await fetchWithTimeout('/api/market/fear-greed', { timeout: 6000 });
                    if (proxyRes.ok) {
                        const payload = await proxyRes.json();
                        if (payload && payload.available) return payload;
                    }
                } catch (_proxyErr) {
                    // fail closed below
                }
            }
            console.warn('Fear & Greed Index fetch failed:', err?.message || err);
            return {
                value: null,
                label: 'Unavailable',
                timestamp: Date.now(),
                available: false,
                source: 'unavailable'
            };
        }
    }

    /**
     * Establish Binance USDT-M Futures combined WebSocket stream.
     * Accepts either a callbacks object:
     *   { onCandleUpdate, onTickerUpdate, onDepthUpdate, onAggTrade, onLiquidation, onStatusChange }
     * or legacy positional arguments (onCandleUpdate, onTickerUpdate).
     */
    connectLiveStream(symbol, interval, callbacksOrOnCandle, onTickerLegacy = null) {
        this.currentSymbol = String(symbol || '').toLowerCase();
        this.currentInterval = this.mapInterval(interval);

        if (typeof callbacksOrOnCandle === 'function') {
            this.callbacks = {
                onCandleUpdate: callbacksOrOnCandle,
                onTickerUpdate: onTickerLegacy
            };
        } else {
            this.callbacks = callbacksOrOnCandle || {};
        }

        this.disconnect();
        this.intentionalClose = false;

        const s = this.currentSymbol;
        const iv = this.currentInterval;
        const streams = [
            `${s}@kline_${iv}`,
            `${s}@ticker`,
            `${s}@depth20@500ms`,
            `${s}@aggTrade`,
            `${s}@forceOrder`
        ].join('/');

        const wsUrl = `${BINANCE_FAPI_WS_STREAM}?streams=${streams}`;
        this._emitStatus('connecting', 'CONNECTING WS...');

        try {
            this.activeWs = new WebSocket(wsUrl);

            this.activeWs.onopen = () => {
                this.reconnectAttempts = 0;
                this._emitStatus('connected', 'LIVE FUTURES WS');
            };

            this.activeWs.onmessage = (event) => {
                try {
                    const parsed = JSON.parse(event.data);
                    const data = parsed && parsed.stream && parsed.data ? parsed.data : parsed;
                    if (!data) return;

                    if (data.e === 'kline' && data.k) {
                        const k = data.k;
                        const formattedCandle = {
                            symbol: data.s ? data.s.toUpperCase() : this.currentSymbol.toUpperCase(),
                            time: k.t / 1000,
                            closeTime: k.T / 1000,
                            open: parseFloat(k.o),
                            high: parseFloat(k.h),
                            low: parseFloat(k.l),
                            close: parseFloat(k.c),
                            volume: parseFloat(k.v),
                            takerBuyVolume: k.V !== undefined && Number.isFinite(parseFloat(k.V)) ? parseFloat(k.V) : null,
                            isClosed: Boolean(k.x)
                        };
                        if (this.callbacks.onCandleUpdate) {
                            this.callbacks.onCandleUpdate(formattedCandle);
                        }
                    } else if (data.e === '24hrTicker') {
                        const formattedTicker = {
                            symbol: data.s ? data.s.toUpperCase() : this.currentSymbol.toUpperCase(),
                            price: parseFloat(data.c),
                            changePercent: parseFloat(data.P),
                            volume: parseFloat(data.v),
                            quoteVolume: parseFloat(data.q),
                            highPrice: parseFloat(data.h),
                            lowPrice: parseFloat(data.l)
                        };
                        if (this.callbacks.onTickerUpdate) {
                            this.callbacks.onTickerUpdate(formattedTicker);
                        }
                    } else if (data.e === 'depthUpdate' || (data.b && data.a) || (data.bids && data.asks)) {
                        const rawBids = data.b || data.bids || [];
                        const rawAsks = data.a || data.asks || [];
                        if (this.callbacks.onDepthUpdate) {
                            this.callbacks.onDepthUpdate({
                                symbol: data.s ? data.s.toUpperCase() : this.currentSymbol.toUpperCase(),
                                bids: rawBids.map(([p, q]) => [parseFloat(p), parseFloat(q)]),
                                asks: rawAsks.map(([p, q]) => [parseFloat(p), parseFloat(q)])
                            });
                        }
                    } else if (data.e === 'aggTrade') {
                        const price = parseFloat(data.p);
                        const qty = parseFloat(data.q);
                        if (this.callbacks.onAggTrade) {
                            this.callbacks.onAggTrade({
                                symbol: data.s ? data.s.toUpperCase() : this.currentSymbol.toUpperCase(),
                                price,
                                qty,
                                notional: price * qty,
                                isBuyerMaker: Boolean(data.m),
                                time: data.T
                            });
                        }
                    } else if (data.e === 'forceOrder' && data.o) {
                        const o = data.o;
                        const price = parseFloat(o.ap || o.p);
                        const qty = parseFloat(o.q);
                        if (this.callbacks.onLiquidation) {
                            this.callbacks.onLiquidation({
                                symbol: o.s ? o.s.toUpperCase() : this.currentSymbol.toUpperCase(),
                                side: o.S, // SELL = long liquidation, BUY = short liquidation
                                price,
                                qty,
                                notional: price * qty,
                                time: o.T
                            });
                        }
                    }
                } catch (err) {
                    console.error('Error parsing live Futures WS payload:', err);
                }
            };

            this.activeWs.onerror = (error) => {
                console.error('WebSocket error:', error);
                this._emitStatus('reconnecting', 'WS ERROR');
            };

            this.activeWs.onclose = () => {
                if (!this.intentionalClose) {
                    this._emitStatus('reconnecting', 'WS RECONNECTING');
                    this.scheduleReconnect();
                }
            };
        } catch (wsErr) {
            console.error('Critical failure establishing Futures WS stream:', wsErr);
            this._emitStatus('disconnected', 'WS OFFLINE');
            this.scheduleReconnect();
        }
    }

    _emitStatus(state, message) {
        if (this.callbacks.onStatusChange) {
            this.callbacks.onStatusChange(state, message);
        }
        if (typeof window !== 'undefined' && window.updateConnectionStatus) {
            window.updateConnectionStatus(state === 'connected', message, state);
        }
    }

    scheduleReconnect() {
        if (this.reconnectTimeout) clearTimeout(this.reconnectTimeout);
        const delayMs = Math.min(30000, 3000 * Math.pow(1.5, this.reconnectAttempts));
        this.reconnectAttempts = Math.min(this.reconnectAttempts + 1, 10);

        this.reconnectTimeout = setTimeout(() => {
            if (!this.intentionalClose && this.currentSymbol && this.currentInterval) {
                this.connectLiveStream(this.currentSymbol, this.currentInterval, this.callbacks);
            }
        }, delayMs);
    }

    disconnect() {
        this.intentionalClose = true;
        if (this.reconnectTimeout) {
            clearTimeout(this.reconnectTimeout);
            this.reconnectTimeout = null;
        }
        if (this.activeWs) {
            this.activeWs.onopen = null;
            this.activeWs.onmessage = null;
            this.activeWs.onerror = null;
            this.activeWs.onclose = null;
            try {
                this.activeWs.close();
            } catch (_err) {
                // ignore close errors
            }
            this.activeWs = null;
        }
    }
}
