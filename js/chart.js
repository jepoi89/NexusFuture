/**
 * TradingView Lightweight Charts Handler
 * Coordinates candlestick canvas drawing, indicator line overlays, patterns markers, and manual drawing tools.
 */

import {
    calculateEMA,
    calculateSMA,
    calculateBollingerBands,
    calculateSuperTrend,
    calculateParabolicSAR,
    calculateIchimoku,
    calculateVWAPBands,
    calculateKeltnerChannels
} from './indicators.js';

import { detectPatterns } from './patterns.js';
import { DrawingEngine } from './drawing-engine.js';

export class ChartManager {
    /**
     * @param {string} containerId - Element container ID
     */
    constructor(containerId) {
        this.container = document.getElementById(containerId);
        this.chart = null;
        this.candleSeries = null;
        this.volumeSeries = null;

        // Interactive drawing variables
        this.drawingMode = null; // 'trendline', 'horizontal', 'fib'
        this.drawingPoints = [];
        this.drawings = []; // array of { type, points, seriesObjects }

        // Color theme defaults (Dark mode)
        this.colors = {
            bg: '#181a20',
            grid: '#1f2229',
            text: '#848e9c',
            bull: '#0ecb81',
            bear: '#f6465d'
        };

        // Track active indicators
        this.indicatorSeries = {}; // map of key to line series object
        this.activeIndicators = {
            ema9: false,
            ema20: true, // defaults
            ema50: false,
            ema100: false,
            ema200: false,
            sma50: false,
            sma200: false,
            bb: false,
            supertrend: false,
            psar: false,
            ichimoku: false,
            vwapBands: true,
            ttmSqueeze: false
        };

        // Track detected S/R, Supply/Demand, and Liquidity Zones
        this.zoneSeriesObjects = [];
        this.detectedZones = {
            support: null,
            resistance: null,
            demand: null,
            supply: null,
            liquidityHigh: null,
            liquidityLow: null
        };

        // Volume Profile tracking
        this.volumeProfile = {
            poc: 0,
            vah: 0,
            val: 0,
            bins: []
        };

        this.cachedCandles = [];

        // Automatic Intelligent AI Drawing Engine
        this.drawingEngine = new DrawingEngine();
        this.aiDrawingSeriesObjects = [];
        this.aiDrawSettings = {
            swings: true,
            sr: true,
            trendlines: true,
            channels: true,
            patterns: true,
            bos: true,
            liquidity: true,
            fvg: true,
            ob: true,
            targets: true
        };
        this.latestDrawingAnalysis = null;

        this.initChart();
    }

    setTheme(isDark) {
        if (isDark) {
            this.colors = {
                bg: '#181a20',
                grid: '#1f2229',
                text: '#848e9c',
                bull: '#0ecb81',
                bear: '#f6465d'
            };
        } else {
            this.colors = {
                bg: '#ffffff',
                grid: '#f1f5f9',
                text: '#64748b',
                bull: '#0ecb81',
                bear: '#f6465d'
            };
        }

        if (this.chart) {
            this.chart.applyOptions({
                layout: {
                    background: { color: this.colors.bg },
                    textColor: this.colors.text
                },
                grid: {
                    vertLines: { color: this.colors.grid },
                    horzLines: { color: this.colors.grid }
                }
            });
        }
    }

    initChart() {
        if (!window.LightweightCharts) {
            console.error('LightweightCharts standalone CDN script is missing from window context.');
            return;
        }

        const chartOptions = {
            layout: {
                background: { color: this.colors.bg },
                textColor: this.colors.text,
                fontSize: 11,
                fontFamily: 'Inter, sans-serif'
            },
            grid: {
                vertLines: { color: this.colors.grid },
                horzLines: { color: this.colors.grid }
            },
            crosshair: {
                mode: window.LightweightCharts.CrosshairMode.Normal,
                vertLine: {
                    width: 1,
                    color: '#848e9c',
                    style: 3
                },
                crosshairMarkerVisible: false,
                horzLine: {
                    width: 1,
                    color: '#848e9c',
                    style: 3
                }
            },
            rightPriceScale: {
                borderColor: '#2b3139',
                autoScale: true
            },
            timeScale: {
                borderColor: '#2b3139',
                timeVisible: true,
                secondsVisible: false
            },
            handleScroll: {
                mouseWheel: true,
                pressedMouseMove: true
            },
            handleScale: {
                axisPressedMouseMove: true,
                mouseWheel: true,
                pinch: true
            }
        };

        this.chart = window.LightweightCharts.createChart(this.container, chartOptions);

        // Candlesticks
        this.candleSeries = this.chart.addCandlestickSeries({
            upColor: this.colors.bull,
            downColor: this.colors.bear,
            borderVisible: false,
            wickUpColor: this.colors.bull,
            wickDownColor: this.colors.bear
        });

        // Volume Pane (overlayed at bottom)
        this.volumeSeries = this.chart.addHistogramSeries({
            color: '#26a69a',
            priceFormat: {
                type: 'volume'
            },
            priceScaleId: '', // overlay
            scaleMargins: {
                top: 0.8,
                bottom: 0
            }
        });

        // Set up Auto Resize
        const resizeObserver = new ResizeObserver(entries => {
            if (entries.length === 0 || !entries[0].contentRect) return;
            const { width, height } = entries[0].contentRect;
            this.chart.resize(width, height);
        });
        resizeObserver.observe(this.container);

        // Bind interactive drawing triggers on click
        this.chart.subscribeClick((param) => this.handleChartClick(param));
    }

    /**
     * Render entire candlestick and volume history onto the chart
     * @param {Array<object>} candles - List of historical candles
     * @param {string} symbol - The symbol associated with the candles
     */
    setData(candles, symbol = '', timeframe = '15m') {
        this.cachedCandles = candles;
        this.cachedCandles.symbol = symbol;
        this.currentTimeframe = timeframe;
        
        // Dynamic price precision: 4 decimals for standard coins, 8 decimals for tiny coins (< 0.01)
        if (candles.length > 0) {
            const lastPrice = candles[candles.length - 1].close;
            const precision = lastPrice < 0.01 ? 8 : 4;
            const minMove = lastPrice < 0.01 ? 0.00000001 : 0.0001;
            this.candleSeries.applyOptions({
                priceFormat: {
                    type: 'price',
                    precision: precision,
                    minMove: minMove
                }
            });
        }

        // 1. Candlestick prices
        this.candleSeries.setData(candles);

        // 2. Volume candles mapping
        const volumeData = candles.map(c => ({
            time: c.time,
            value: c.volume,
            color: c.close >= c.open ? 'rgba(14, 203, 129, 0.4)' : 'rgba(246, 70, 93, 0.4)'
        }));
        this.volumeSeries.setData(volumeData);

        // 3. Clear/Re-render overlays and drawings
        this.redrawIndicators();

        // Let's run full AI analyze drawings if we have latestDrawingAnalysis
        if (this.latestDrawingAnalysis) {
            this.aiAnalyze(false); // redraw without full re-analyze if cache is present, or re-run
        } else {
            this.drawPatternMarkers();
        }

        // 4. Run Smart Zones analysis & draw on chart
        this.detectAndDrawSmartZones(timeframe);

        // 5. Compute and render Visible Range Volume Profile
        this.calculateAndDrawVolumeProfile();
    }

    /**
     * Stream incoming real-time single candlestick ticks
     * @param {object} candle - streaming live candle
     */
    updateData(candle) {
        this.candleSeries.update(candle);
        this.volumeSeries.update({
            time: candle.time,
            value: candle.volume,
            color: candle.close >= candle.open ? 'rgba(14, 203, 129, 0.4)' : 'rgba(246, 70, 93, 0.4)'
        });

        // Update cache
        if (this.cachedCandles.length > 0) {
            const lastCached = this.cachedCandles[this.cachedCandles.length - 1];
            if (lastCached.time === candle.time) {
                this.cachedCandles[this.cachedCandles.length - 1] = candle;
            } else {
                this.cachedCandles.push(candle);
                if (this.cachedCandles.length > 1000) this.cachedCandles.shift();

                // Confirmed close! Re-run AI drawings automatically to avoid look-ahead biases
                if (this.latestDrawingAnalysis) {
                    this.aiAnalyze(true);
                }
            }
        }
    }

    setIndicatorActive(key, isActive) {
        if (this.activeIndicators[key] !== undefined) {
            this.activeIndicators[key] = isActive;
            this.redrawIndicators();
        }
    }

    /**
     * Redraws all indicators toggled on
     */
    redrawIndicators() {
        // Clear all previous indicator series
        Object.keys(this.indicatorSeries).forEach(key => {
            try {
                this.chart.removeSeries(this.indicatorSeries[key]);
            } catch (err) {}
        });
        this.indicatorSeries = {};

        const data = this.cachedCandles;
        if (data.length === 0) return;

        // Render EMA Overlays
        const renderLine = (key, values, color, lineWidth = 1) => {
            if (!this.activeIndicators[key]) return;
            const lineData = data.map((c, i) => ({
                time: c.time,
                value: values[i]
            })).filter(pt => pt.value !== null && pt.value !== undefined);

            const series = this.chart.addLineSeries({
                color,
                lineWidth,
                lineStyle: 0,
                crosshairMarkerVisible: false,
                priceLineVisible: false
            });
            series.setData(lineData);
            this.indicatorSeries[key] = series;
        };

        renderLine('ema9', calculateEMA(data, 9), '#3b82f6');
        renderLine('ema20', calculateEMA(data, 20), '#f59e0b');
        renderLine('ema50', calculateEMA(data, 50), '#10b981');
        renderLine('ema100', calculateEMA(data, 100), '#8b5cf6');
        renderLine('ema200', calculateEMA(data, 200), '#ef4444');

        renderLine('sma50', calculateSMA(data, 50), '#ec4899', 1.5);
        renderLine('sma200', calculateSMA(data, 200), '#06b6d4', 1.5);

        // Bollinger Bands (renders 3 distinct lines)
        if (this.activeIndicators.bb) {
            const bbResult = calculateBollingerBands(data, 20, 2);
            renderLine('bb_upper', bbResult.upper, 'rgba(168, 85, 247, 0.6)');
            renderLine('bb_middle', bbResult.middle, 'rgba(168, 85, 247, 0.4)', 1);
            renderLine('bb_lower', bbResult.lower, 'rgba(168, 85, 247, 0.6)');
        }

        // SuperTrend Overlay
        if (this.activeIndicators.supertrend) {
            const strend = calculateSuperTrend(data, 10, 3);
            const trendData = data.map((c, i) => {
                const isBullish = strend.trend[i] === 1;
                return {
                    time: c.time,
                    value: strend.supertrend[i],
                    color: isBullish ? '#0ecb81' : '#f6465d'
                };
            }).filter(pt => pt.value !== null && pt.value !== undefined);

            const series = this.chart.addLineSeries({
                lineWidth: 2,
                priceLineVisible: false,
                crosshairMarkerVisible: false
            });
            series.setData(trendData.map(pt => ({ time: pt.time, value: pt.value })));
            this.indicatorSeries['supertrend'] = series;
        }

        // Parabolic SAR Overlay
        if (this.activeIndicators.psar) {
            const psarData = calculateParabolicSAR(data);
            const points = data.map((c, i) => ({
                time: c.time,
                value: psarData[i]
            })).filter(pt => pt.value !== null);

            const series = this.chart.addLineSeries({
                color: '#f59e0b',
                lineWidth: 1,
                lineStyle: 3, // Dotted style
                crosshairMarkerVisible: false,
                priceLineVisible: false
            });
            series.setData(points);
            this.indicatorSeries['psar'] = series;
        }

        // Ichimoku Cloud Overlay
        if (this.activeIndicators.ichimoku) {
            const ichi = calculateIchimoku(data);
            renderLine('ichimoku_tenkan', ichi.tenkan, '#eab308');
            renderLine('ichimoku_kijun', ichi.kijun, '#2563eb');
            renderLine('ichimoku_senkouA', ichi.senkouA, '#22c55e');
            renderLine('ichimoku_senkouB', ichi.senkouB, '#ef4444');
        }

        // Session VWAP ±1σ / ±2σ Bands Overlay
        if (this.activeIndicators.vwapBands) {
            const vb = calculateVWAPBands(data);
            const renderStyled = (key, values, color, lineWidth = 1, lineStyle = 0) => {
                const lineData = data.map((c, i) => ({ time: c.time, value: values[i] }))
                    .filter(pt => pt.value !== null && pt.value !== undefined);
                const series = this.chart.addLineSeries({
                    color, lineWidth, lineStyle,
                    crosshairMarkerVisible: false,
                    priceLineVisible: false
                });
                series.setData(lineData);
                this.indicatorSeries[key] = series;
            };
            renderStyled('vwap_mid', vb.vwap, '#06b6d4', 1.5, 0);
            renderStyled('vwap_u1', vb.upper1, 'rgba(6, 182, 212, 0.5)', 1, 2);
            renderStyled('vwap_l1', vb.lower1, 'rgba(6, 182, 212, 0.5)', 1, 2);
            renderStyled('vwap_u2', vb.upper2, 'rgba(245, 158, 11, 0.45)', 1, 3);
            renderStyled('vwap_l2', vb.lower2, 'rgba(245, 158, 11, 0.45)', 1, 3);
        }

        // TTM Squeeze Reference (Keltner Channel 20, 1.5x ATR alongside Bollinger Bands 20, 2.0)
        if (this.activeIndicators.ttmSqueeze) {
            const kc = calculateKeltnerChannels(data, 20, 20, 1.5);
            const bb = calculateBollingerBands(data, 20, 2);
            const renderStyled = (key, values, color, lineStyle = 3) => {
                const lineData = data.map((c, i) => ({ time: c.time, value: values[i] }))
                    .filter(pt => pt.value !== null && pt.value !== undefined);
                const series = this.chart.addLineSeries({
                    color, lineWidth: 1, lineStyle,
                    crosshairMarkerVisible: false,
                    priceLineVisible: false
                });
                series.setData(lineData);
                this.indicatorSeries[key] = series;
            };
            renderStyled('ttm_kc_u', kc.upper, 'rgba(236, 72, 153, 0.6)', 3);
            renderStyled('ttm_kc_l', kc.lower, 'rgba(236, 72, 153, 0.6)', 3);
            renderStyled('ttm_bb_u', bb.upper, 'rgba(168, 85, 247, 0.45)', 0);
            renderStyled('ttm_bb_l', bb.lower, 'rgba(168, 85, 247, 0.45)', 0);
        }
    }

    /**
     * Smart Support & Resistance Zone Detector
     */
    detectAndDrawSmartZones(timeframe = null) {
        const data = this.cachedCandles;
        if (data.length < 20) return;
        const activeTf = timeframe || this.currentTimeframe || '15m';

        this.zoneSeriesObjects.forEach(obj => {
            try { this.chart.removeSeries(obj); } catch (e) {}
        });
        this.zoneSeriesObjects = [];

        let highest = -Infinity;
        let lowest = Infinity;
        let highestVolCandle = data[0];

        data.forEach(c => {
            if (c.high > highest) highest = c.high;
            if (c.low < lowest) lowest = c.low;
            if (c.volume > highestVolCandle.volume) highestVolCandle = c;
        });

        const currentPrice = data[data.length - 1].close;
        const priceRange = highest - lowest;

        const suppPivot = lowest + priceRange * 0.08;
        const suppTop = suppPivot * 1.004;
        const suppBottom = suppPivot * 0.996;

        const resPivot = highest - priceRange * 0.08;
        const resTop = resPivot * 1.004;
        const resBottom = resPivot * 0.996;

        const demandPivot = lowest + priceRange * 0.02;
        const demandTop = demandPivot * 1.005;
        const demandBottom = demandPivot * 0.995;

        const supplyPivot = highest - priceRange * 0.02;
        const supplyTop = supplyPivot * 1.005;
        const supplyBottom = supplyPivot * 0.995;

        const liqHigh = highest * 1.003;
        const liqLow = lowest * 0.997;

        const countTouches = (level, pct = 0.005) => {
            let touches = 0;
            data.forEach(c => {
                if (c.low <= level * (1 + pct) && c.high >= level * (1 - pct)) {
                    touches++;
                }
            });
            return Math.max(1, touches);
        };

        const suppTouches = countTouches(suppPivot);
        const resTouches = countTouches(resPivot);

        let suppStatus = "Holding";
        let resStatus = "Holding";

        if (currentPrice < suppBottom) {
            suppStatus = "Broken (Flipped to Resistance)";
        } else if (suppTouches > 5) {
            suppStatus = "Holding Strong";
        } else if (suppTouches > 3) {
            suppStatus = "Holding";
        } else {
            suppStatus = "Weakening";
        }

        if (currentPrice > resTop) {
            resStatus = "Broken (Flipped to Support)";
        } else if (resTouches > 5) {
            resStatus = "Holding Strong";
        } else if (resTouches > 3) {
            resStatus = "Holding";
        } else {
            resStatus = "Weakening";
        }

        this.detectedZones = {
            support: {
                pivot: suppPivot,
                top: suppTop,
                bottom: suppBottom,
                touches: suppTouches,
                confidence: Math.min(98, 60 + suppTouches * 7),
                status: suppStatus,
                volConfirmation: highestVolCandle.close > highestVolCandle.open ? "High Confidence" : "Moderate",
                timeframeOrigin: `${activeTf} Chart`
            },
            resistance: {
                pivot: resPivot,
                top: resTop,
                bottom: resBottom,
                touches: resTouches,
                confidence: Math.min(98, 55 + resTouches * 8),
                status: resStatus,
                volConfirmation: highestVolCandle.close < highestVolCandle.open ? "High Confidence" : "Moderate",
                timeframeOrigin: `${activeTf} Chart`
            },
            demand: { pivot: demandPivot, top: demandTop, bottom: demandBottom },
            supply: { pivot: supplyPivot, top: supplyTop, bottom: supplyBottom },
            liquidityHigh: liqHigh,
            liquidityLow: liqLow
        };

        // If automatic AI Support/Resistance drawing layer is ON, we handle S/R rendering inside `drawAiStructures()`.
        // To preserve original non-AI behavior, we draw them only if AI is not active.
        if (!this.latestDrawingAnalysis) {
            const drawZoneLine = (value, color, style = 2) => {
                const series = this.chart.addLineSeries({
                    color,
                    lineWidth: 1,
                    lineStyle: style,
                    priceLineVisible: false,
                    crosshairMarkerVisible: false
                });
                const lineData = data.map(c => ({ time: c.time, value }));
                series.setData(lineData);
                this.zoneSeriesObjects.push(series);
            };

            drawZoneLine(suppTop, 'rgba(14, 203, 129, 0.45)', 2);
            drawZoneLine(suppBottom, 'rgba(14, 203, 129, 0.45)', 2);
            drawZoneLine(resTop, 'rgba(246, 70, 93, 0.45)', 2);
            drawZoneLine(resBottom, 'rgba(246, 70, 93, 0.45)', 2);
            drawZoneLine(demandPivot, 'rgba(14, 203, 129, 0.2)', 0);
            drawZoneLine(supplyPivot, 'rgba(246, 70, 93, 0.2)', 0);
            drawZoneLine(liqHigh, 'rgba(59, 130, 246, 0.4)', 3);
            drawZoneLine(liqLow, 'rgba(59, 130, 246, 0.4)', 3);
        }
    }

    /**
     * Volume Profile Calculation & Rendering
     */
    calculateAndDrawVolumeProfile() {
        const data = this.cachedCandles;
        if (data.length < 10) return;

        let highest = -Infinity;
        let lowest = Infinity;
        data.forEach(c => {
            if (c.high > highest) highest = c.high;
            if (c.low < lowest) lowest = c.low;
        });

        const priceRange = highest - lowest;
        const binCount = 12;
        const binSize = priceRange / binCount;
        const bins = Array.from({ length: binCount }, (_, i) => ({
            low: lowest + i * binSize,
            high: lowest + (i + 1) * binSize,
            volume: 0
        }));

        data.forEach(c => {
            const mid = (c.high + c.low + c.close) / 3;
            const binIdx = Math.min(binCount - 1, Math.floor((mid - lowest) / (binSize || 1)));
            if (binIdx >= 0 && binIdx < binCount) {
                bins[binIdx].volume += c.volume;
            }
        });

        let maxVol = 0;
        let pocBinIdx = 0;
        bins.forEach((b, i) => {
            if (b.volume > maxVol) {
                maxVol = b.volume;
                pocBinIdx = i;
            }
        });

        const pocPrice = bins[pocBinIdx].low + binSize / 2;

        const totalVol = bins.reduce((sum, b) => sum + b.volume, 0);
        const targetValueAreaVol = totalVol * 0.70;

        let currentVaVol = bins[pocBinIdx].volume;
        let topIdx = pocBinIdx;
        let bottomIdx = pocBinIdx;

        while (currentVaVol < targetValueAreaVol && (topIdx < binCount - 1 || bottomIdx > 0)) {
            const topVol = topIdx < binCount - 1 ? bins[topIdx + 1].volume : 0;
            const botVol = bottomIdx > 0 ? bins[bottomIdx - 1].volume : 0;

            if (topVol >= botVol) {
                topIdx++;
                currentVaVol += topVol;
            } else {
                bottomIdx--;
                currentVaVol += botVol;
            }
        }

        const vahPrice = bins[topIdx].high;
        const valPrice = bins[bottomIdx].low;

        const profileDiv = document.getElementById('volumeProfileBars');
        if (profileDiv) {
            const mapBinHtml = bins.map((bin, i) => {
                const widthPercent = maxVol > 0 ? (bin.volume / maxVol) * 100 : 0;
                let bgClass = "bg-blue-500/20";
                let textBadge = "";

                if (i === pocBinIdx) {
                    bgClass = "bg-red-500/40 border-r-2 border-red-500";
                    textBadge = `<span class="text-[8px] bg-red-600 px-1 py-px rounded font-black text-black absolute left-1">POC</span>`;
                } else if (i >= bottomIdx && i <= topIdx) {
                    bgClass = "bg-amber-500/20 border-r border-amber-500/40";
                }

                return `
                    <div class="h-3 w-full relative flex items-center group cursor-pointer" title="Price: $${bin.low.toFixed(1)} - $${bin.high.toFixed(1)} | Vol: ${bin.volume.toFixed(1)}">
                        <div class="h-full ${bgClass} transition-all duration-300" style="width: ${widthPercent}%"></div>
                        ${textBadge}
                        <span class="absolute right-1 text-[8px] text-gray-500 font-mono hidden group-hover:block">$${bin.low.toFixed(0)}</span>
                    </div>
                `;
            }).reverse().join('');

            profileDiv.innerHTML = mapBinHtml;

            const pocIndicator = document.getElementById('pocLineIndicator');
            if (pocIndicator) {
                pocIndicator.classList.remove('hidden');
                const heightPercent = ((pocPrice - lowest) / (priceRange || 1)) * 100;
                pocIndicator.style.bottom = `${heightPercent}%`;
            }
        }

        this.volumeProfile = {
            poc: pocPrice,
            vah: vahPrice,
            val: valPrice,
            bins
        };
    }

    /**
     * Identifies candlestick patterns dynamically and places text markers on chart
     */
    drawPatternMarkers() {
        const data = this.cachedCandles;
        if (data.length === 0) return;

        const patterns = detectPatterns(data);
        const markers = [];

        const highConvictionPatterns = [
            'Bullish Engulfing', 'Bearish Engulfing',
            'Morning Star', 'Evening Star',
            'Hammer', 'Shooting Star', 'Pin Bar', 'Three White Soldiers', 'Three Black Crows'
        ];

        for (let i = 0; i < data.length; i++) {
            const pList = patterns[i];
            if (pList && pList.length > 0) {
                const filteredPatterns = pList.filter(p => highConvictionPatterns.includes(p));
                if (filteredPatterns.length === 0) continue;

                const primaryPattern = filteredPatterns[0];
                
                const isBullish = [
                    'Hammer', 'Morning Star', 'Bullish Engulfing', 'Three White Soldiers', 'Pin Bar'
                ].includes(primaryPattern);

                markers.push({
                    time: data[i].time,
                    position: isBullish ? 'belowBar' : 'aboveBar',
                    color: isBullish ? '#0ecb81' : '#f6465d',
                    shape: isBullish ? 'arrowUp' : 'arrowDown',
                    text: primaryPattern,
                    size: 1
                });
            }
        }

        const cleanMarkers = markers.slice(-4);
        this.candleSeries.setMarkers(cleanMarkers);
    }

    /**
     * Primary control execution: AI ANALYZE structure drawing logic.
     * Integrates layer management without look-ahead bias.
     */
    aiAnalyze(rerunAnalysis = true) {
        if (this.cachedCandles.length === 0) return;

        if (rerunAnalysis || !this.latestDrawingAnalysis) {
            // Sensitivity settings read from sliders or presets
            this.latestDrawingAnalysis = this.drawingEngine.analyze(this.cachedCandles, { sensitivity: 3 });
        }

        // Draw structural layers
        this.drawAiStructures();
    }

    /**
     * Coordinates layers rendering onto separate lightweight-charts line series
     */
    drawAiStructures() {
        // Clear previous drawing layers
        this.clearAiDrawings();

        const data = this.cachedCandles;
        if (data.length === 0 || !this.latestDrawingAnalysis) return;

        const analysis = this.latestDrawingAnalysis;
        const markers = [];

        // Helper to draw horizontal level bands
        const drawHorizontalSegment = (startVal, color, lineStyle = 2, lineWidth = 1.5, labelText = '') => {
            const series = this.chart.addLineSeries({
                color,
                lineWidth,
                lineStyle,
                priceLineVisible: false,
                crosshairMarkerVisible: false
            });
            const lineData = data.map(c => ({ time: c.time, value: startVal }));
            series.setData(lineData);
            this.aiDrawingSeriesObjects.push(series);
        };

        // Helper to draw angled line segments (trendlines)
        const drawAngledSegment = (startIdx, startPrice, endIdx, endPrice, color, lineStyle = 0, lineWidth = 2) => {
            const series = this.chart.addLineSeries({
                color,
                lineWidth,
                lineStyle,
                priceLineVisible: false,
                crosshairMarkerVisible: false
            });

            // Linear interpolation between startIndex and endIndex
            const run = endIdx - startIdx;
            const slope = run !== 0 ? (endPrice - startPrice) / run : 0;

            const lineData = data.map((c, i) => {
                if (i >= startIdx) {
                    const price = startPrice + slope * (i - startIdx);
                    return { time: c.time, value: price };
                }
                return null;
            }).filter(pt => pt !== null);

            series.setData(lineData);
            this.aiDrawingSeriesObjects.push(series);
        };

        // 1. S/R Zones Layer
        if (this.aiDrawSettings.sr && analysis.supportResistance) {
            analysis.supportResistance.forEach(zone => {
                const color = zone.type === 'support' ? 'rgba(14, 203, 129, 0.45)' : 'rgba(246, 70, 93, 0.45)';
                drawHorizontalSegment(zone.price, color, 2, 1.5);
            });
        }

        // 2. Swings (HH, HL, LH, LL) Layer
        if (this.aiDrawSettings.swings && analysis.marketStructure.swings) {
            analysis.marketStructure.swings.forEach(swing => {
                const isHigh = swing.type === 'high';
                markers.push({
                    time: swing.time,
                    position: isHigh ? 'aboveBar' : 'belowBar',
                    color: isHigh ? '#f6465d' : '#0ecb81',
                    shape: isHigh ? 'arrowDown' : 'arrowUp',
                    text: swing.label,
                    size: 1
                });
            });
        }

        // 3. BOS & CHoCH Layer
        if (this.aiDrawSettings.bos) {
            // Draw BOS Horizontal breaks
            if (analysis.marketStructure.bos) {
                analysis.marketStructure.bos.forEach(b => {
                    const color = b.type === 'bullish' ? 'rgba(14, 203, 129, 0.7)' : 'rgba(246, 70, 93, 0.7)';
                    drawAngledSegment(b.levelIndex, b.price, b.index, b.price, color, 1, 1.5);
                    markers.push({
                        time: b.time,
                        position: b.type === 'bullish' ? 'aboveBar' : 'belowBar',
                        color: b.type === 'bullish' ? '#0ecb81' : '#f6465d',
                        shape: 'circle',
                        text: b.label,
                        size: 1
                    });
                });
            }

            // Draw CHoCH breaks
            if (analysis.marketStructure.choch) {
                analysis.marketStructure.choch.forEach(c => {
                    const color = c.type === 'bullish' ? 'rgba(14, 203, 129, 0.85)' : 'rgba(246, 70, 93, 0.85)';
                    drawAngledSegment(c.levelIndex, c.price, c.index, c.price, color, 1, 2);
                    markers.push({
                        time: c.time,
                        position: c.type === 'bullish' ? 'aboveBar' : 'belowBar',
                        color: c.type === 'bullish' ? '#0ecb81' : '#f6465d',
                        shape: 'circle',
                        text: c.label,
                        size: 1
                    });
                });
            }
        }

        // 4. Trendlines Layer
        if (this.aiDrawSettings.trendlines && analysis.trendlines) {
            analysis.trendlines.forEach(trend => {
                const color = trend.type === 'bullish' ? '#0ecb81' : '#f6465d';
                drawAngledSegment(trend.startIndex, trend.startPrice, trend.endIndex, trend.endPrice, color, 0, 1.5);
            });
        }

        // 5. Channels Layer
        if (this.aiDrawSettings.channels && analysis.channels) {
            analysis.channels.forEach(ch => {
                const color = 'rgba(59, 130, 246, 0.65)';
                // Draw Upper boundary
                drawAngledSegment(ch.baseTrendline.startIndex, ch.upperStart, ch.baseTrendline.endIndex, ch.upperEnd, color, 2, 1.5);
                // Draw Lower boundary
                drawAngledSegment(ch.baseTrendline.startIndex, ch.lowerStart, ch.baseTrendline.endIndex, ch.lowerEnd, color, 2, 1.5);
            });
        }

        // 6. Chart Patterns Layer
        if (this.aiDrawSettings.patterns && analysis.patterns) {
            analysis.patterns.forEach(pat => {
                if (pat.confidence >= 70) {
                    // Place a marker showing pattern label & confidence
                    const lastPivot = pat.pivots[pat.pivots.length - 1];
                    markers.push({
                        time: lastPivot.time,
                        position: 'aboveBar',
                        color: '#f59e0b',
                        shape: 'square',
                        text: `${pat.label} (${pat.confidence}% Conf)`,
                        size: 1.5
                    });

                    // Draw a quick horizontal line at the breakout price
                    drawHorizontalSegment(pat.breakoutPrice, 'rgba(245, 158, 11, 0.4)', 2, 1.5);
                }
            });
        }

        // 7. Liquidity Sweep Layer
        if (this.aiDrawSettings.liquidity && analysis.liquidity) {
            const liq = analysis.liquidity;
            // Draw Equal Highs
            liq.equalHighs.forEach(eqh => {
                drawHorizontalSegment(eqh.price, 'rgba(59, 130, 246, 0.5)', 2, 1.5);
                markers.push({
                    time: eqh.h1.time,
                    position: 'aboveBar',
                    color: '#3b82f6',
                    shape: 'circle',
                    text: 'EQH',
                    size: 1
                });
            });

            // Draw Equal Lows
            liq.equalLows.forEach(eql => {
                drawHorizontalSegment(eql.price, 'rgba(59, 130, 246, 0.5)', 2, 1.5);
                markers.push({
                    time: eql.l1.time,
                    position: 'belowBar',
                    color: '#3b82f6',
                    shape: 'circle',
                    text: 'EQL',
                    size: 1
                });
            });

            // Sweeps
            liq.sweeps.forEach(sw => {
                markers.push({
                    time: sw.time,
                    position: sw.type === 'bullish_sweep' ? 'belowBar' : 'aboveBar',
                    color: '#d946ef',
                    shape: 'square',
                    text: sw.label,
                    size: 1
                });
            });
        }

        // 8. FVG (Fair Value Gaps) Layer
        if (this.aiDrawSettings.fvg && analysis.fvg) {
            analysis.fvg.forEach(f => {
                const color = f.type === 'bullish' ? 'rgba(14, 203, 129, 0.15)' : 'rgba(246, 70, 93, 0.15)';
                // Draw high/low limits representing the FVG band
                drawHorizontalSegment(f.low, color, 1, 1);
                drawHorizontalSegment(f.high, color, 1, 1);
            });
        }

        // 9. Order Blocks (OB) Layer
        if (this.aiDrawSettings.ob && analysis.orderBlocks) {
            analysis.orderBlocks.forEach(ob => {
                const color = ob.type === 'bullish' ? 'rgba(14, 203, 129, 0.25)' : 'rgba(246, 70, 93, 0.25)';
                drawHorizontalSegment(ob.low, color, 2, 1);
                drawHorizontalSegment(ob.high, color, 2, 1);
            });
        }

        // 10. Targets Layer
        if (this.aiDrawSettings.targets && analysis.patterns && analysis.patterns.length > 0) {
            const pat = analysis.patterns[0]; // Draw targets for top pattern
            if (pat.targets) {
                // Entry/breakout line (Amber)
                drawHorizontalSegment(pat.breakoutPrice, 'rgba(245, 158, 11, 0.7)', 2, 2);
                // Invalidation/Stop loss line (Red)
                drawHorizontalSegment(pat.invalidationPrice, 'rgba(239, 68, 68, 0.8)', 2, 2);
                // Take Profit Targets lines (Green)
                pat.targets.forEach((tp, i) => {
                    drawHorizontalSegment(tp, 'rgba(16, 185, 129, 0.8)', 2, 1.5);
                    markers.push({
                        time: data[data.length - 1].time,
                        position: 'aboveBar',
                        color: '#10b981',
                        shape: 'circle',
                        text: `TP${i + 1} ($${tp.toFixed(2)})`,
                        size: 1
                    });
                });
            }
        }

        // Apply consolidated markers to candleSeries (filtered & sorted ascending by time)
        const validMarkers = markers
            .filter(m => m && Number.isFinite(m.time))
            .sort((a, b) => a.time - b.time);
        this.candleSeries.setMarkers(validMarkers);
    }

    /**
     * Activate interactive manual drawing tool mode
     */
    startDrawingMode(mode) {
        this.drawingMode = mode;
        this.drawingPoints = [];
    }

    /**
     * Clears only automatically generated AI drawings from the chart
     */
    clearAiDrawings() {
        this.aiDrawingSeriesObjects.forEach(series => {
            try {
                this.chart.removeSeries(series);
            } catch (err) {}
        });
        this.aiDrawingSeriesObjects = [];
    }

    /**
     * Clear manual drawings
     */
    clearDrawings() {
        this.drawings.forEach(d => {
            d.seriesObjects.forEach(obj => {
                try {
                    this.chart.removeSeries(obj);
                } catch (err) {}
            });
        });
        this.drawings = [];
        this.drawingMode = null;
        this.drawingPoints = [];
    }

    /**
     * Handle manual click coordinates mapping
     */
    handleChartClick(param) {
        if (!this.drawingMode || !param || !param.time) return;

        // Extract approximate price from candlestick coordinate
        const price = param.seriesData.get(this.candleSeries);
        if (!price) return;

        const clickedPrice = price.close || price.value;
        const clickedTime = param.time;

        this.drawingPoints.push({ time: clickedTime, price: clickedPrice });

        // Logic check: do we have enough anchor points?
        if (this.drawingMode === 'horizontal') {
            this.createHorizontalLine(clickedPrice);
            this.drawingMode = null;
        } else if (this.drawingMode === 'vertical') {
            this.createVerticalLine(clickedTime);
            this.drawingMode = null;
        } else if (this.drawingMode === 'text') {
            this.createTextAnnotation(clickedTime, clickedPrice);
            this.drawingMode = null;
        } else if (this.drawingMode === 'trendline' && this.drawingPoints.length === 2) {
            this.createTrendLine(this.drawingPoints[0], this.drawingPoints[1]);
            this.drawingMode = null;
        } else if (this.drawingMode === 'fib' && this.drawingPoints.length === 2) {
            this.createFibonacciRetracement(this.drawingPoints[0].price, this.drawingPoints[1].price);
            this.drawingMode = null;
        } else if (this.drawingMode === 'rectangle' && this.drawingPoints.length === 2) {
            this.createRectangle(this.drawingPoints[0], this.drawingPoints[1]);
            this.drawingMode = null;
        } else if (this.drawingMode === 'arrow' && this.drawingPoints.length === 2) {
            this.createArrow(this.drawingPoints[0], this.drawingPoints[1]);
            this.drawingMode = null;
        }
    }

    createVerticalLine(timeValue) {
        const minPrice = Math.min(...this.cachedCandles.map(c => c.low));
        const maxPrice = Math.max(...this.cachedCandles.map(c => c.high));

        const vertLine = this.chart.addLineSeries({
            color: '#a855f7',
            lineWidth: 2,
            lineStyle: 1, // dotted
            priceLineVisible: false
        });

        const idx = this.cachedCandles.findIndex(c => c.time === timeValue);
        const lineData = [];
        if (idx !== -1) {
            const t1 = this.cachedCandles[idx].time;
            const t2 = this.cachedCandles[idx + 1] ? this.cachedCandles[idx + 1].time : t1;
            lineData.push({ time: t1, value: minPrice });
            lineData.push({ time: t2, value: maxPrice });
        } else {
            lineData.push({ time: timeValue, value: minPrice });
        }

        vertLine.setData(lineData);
        this.drawings.push({
            type: 'vertical',
            time: timeValue,
            seriesObjects: [vertLine]
        });
    }

    createTextAnnotation(timeValue, priceValue) {
        const textMarker = this.chart.addLineSeries({
            color: '#34d399',
            lineWidth: 0,
            priceLineVisible: false
        });
        textMarker.setData([{ time: timeValue, value: priceValue }]);
        textMarker.setMarkers([{
            time: timeValue,
            position: 'inBar',
            color: '#34d399',
            shape: 'circle',
            text: 'Note: Entry Zone'
        }]);

        this.drawings.push({
            type: 'text',
            time: timeValue,
            price: priceValue,
            seriesObjects: [textMarker]
        });
    }

    createRectangle(pt1, pt2) {
        const topHorizontal = this.chart.addLineSeries({ color: '#38bdf8', lineWidth: 1.5, priceLineVisible: false });
        const botHorizontal = this.chart.addLineSeries({ color: '#38bdf8', lineWidth: 1.5, priceLineVisible: false });

        const t1 = typeof pt1.time === 'object' ? pt1.time.timestamp : pt1.time;
        const t2 = typeof pt2.time === 'object' ? pt2.time.timestamp : pt2.time;

        const topPrice = Math.max(pt1.price, pt2.price);
        const botPrice = Math.min(pt1.price, pt2.price);

        const topPoints = [];
        const botPoints = [];

        this.cachedCandles.forEach(c => {
            const ct = typeof c.time === 'object' ? c.time.timestamp : c.time;
            if (ct >= Math.min(t1, t2) && ct <= Math.max(t1, t2)) {
                topPoints.push({ time: c.time, value: topPrice });
                botPoints.push({ time: c.time, value: botPrice });
            }
        });

        topHorizontal.setData(topPoints);
        botHorizontal.setData(botPoints);

        this.drawings.push({
            type: 'rectangle',
            seriesObjects: [topHorizontal, botHorizontal]
        });
    }

    createArrow(pt1, pt2) {
        const t1 = typeof pt1.time === 'object' ? pt1.time.timestamp : pt1.time;
        const t2 = typeof pt2.time === 'object' ? pt2.time.timestamp : pt2.time;
        if (t2 === t1) return;

        const arrowLine = this.chart.addLineSeries({
            color: '#fb7171',
            lineWidth: 2,
            priceLineVisible: false
        });

        const linePoints = [];
        this.cachedCandles.forEach(c => {
            const ct = typeof c.time === 'object' ? c.time.timestamp : c.time;
            if (ct >= Math.min(t1, t2) && ct <= Math.max(t1, t2)) {
                const slope = (pt2.price - pt1.price) / (t2 - t1);
                const val = pt1.price + (ct - t1) * slope;
                linePoints.push({ time: c.time, value: val });
            }
        });

        arrowLine.setData(linePoints);

        arrowLine.setMarkers([{
            time: pt2.time,
            position: pt2.price > pt1.price ? 'belowBar' : 'aboveBar',
            color: '#fb7171',
            shape: pt2.price > pt1.price ? 'arrowUp' : 'arrowDown',
            text: 'Target'
        }]);

        this.drawings.push({
            type: 'arrow',
            seriesObjects: [arrowLine]
        });
    }

    createHorizontalLine(priceValue) {
        const flatLine = this.chart.addLineSeries({
            color: '#38bdf8',
            lineWidth: 2,
            lineStyle: 2, // dashed
            priceLineVisible: false
        });

        const lineData = this.cachedCandles.map(c => ({
            time: c.time,
            value: priceValue
        }));

        flatLine.setData(lineData);
        this.drawings.push({
            type: 'horizontal',
            price: priceValue,
            seriesObjects: [flatLine]
        });
    }

    createTrendLine(pt1, pt2) {
        const t1 = typeof pt1.time === 'object' ? pt1.time.timestamp : pt1.time;
        const t2 = typeof pt2.time === 'object' ? pt2.time.timestamp : pt2.time;
        if (t2 === t1) return;

        const trendLine = this.chart.addLineSeries({
            color: '#fbbf24',
            lineWidth: 2,
            priceLineVisible: false
        });

        const linePoints = [];
        this.cachedCandles.forEach(c => {
            const ct = typeof c.time === 'object' ? c.time.timestamp : c.time;
            if (ct >= Math.min(t1, t2) && ct <= Math.max(t1, t2)) {
                const slope = (pt2.price - pt1.price) / (t2 - t1);
                const val = pt1.price + (ct - t1) * slope;
                linePoints.push({ time: c.time, value: val });
            }
        });

        trendLine.setData(linePoints);
        this.drawings.push({
            type: 'trendline',
            seriesObjects: [trendLine]
        });
    }

    createFibonacciRetracement(high, low) {
        const diff = high - low;
        const fibLevels = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
        const colors = ['#f87171', '#fb923c', '#fbbf24', '#34d399', '#2dd4bf', '#60a5fa', '#818cf8'];

        const seriesObjects = [];

        fibLevels.forEach((lvl, i) => {
            const price = high - lvl * diff;
            const line = this.chart.addLineSeries({
                color: colors[i],
                lineWidth: 1,
                lineStyle: 1,
                priceLineVisible: false
            });

            const lineData = this.cachedCandles.map(c => ({
                time: c.time,
                value: price
            }));

            line.setData(lineData);
            seriesObjects.push(line);
        });

        this.drawings.push({
            type: 'fib',
            seriesObjects
        });
    }
}
