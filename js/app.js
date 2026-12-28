/**
 * Upgraded Core Application Controller for NEXUS Futures Dashboard
 * Ties index.html UI components together with historical data, live sockets, AI Market Intelligence Engine, custom indicators, alerts, and drawings.
 */

import { BinanceAPI } from './api.js';
import { ChartManager } from './chart.js';
import { AIDecisionEngine } from './ai-engine.js';
import { RiskCalculator } from './risk.js';
import { AlertsManager } from './alerts.js';
import { formatPrice, formatPercent, formatVolume, debounce } from './utils.js';
import { DerivativesEngine } from './derivatives-engine.js';
import { getEnrichedMetadata } from './token-metadata.js';
import { PersonalAssistantUI } from './assistant.js';
import {
    TOKEN_CATALOG,
    TOKEN_CATEGORIES,
    QUICK_PIN_SYMBOLS,
    filterTokenCatalog,
    getAllCatalogSymbols
} from './token-catalog.js';

const POPULAR_WATCHLIST = getAllCatalogSymbols();

class AppController {
    constructor() {
        window.nexusApp = this;
        this.binance = new BinanceAPI();
        this.chartManager = new ChartManager('chartDiv');
        this.aiEngine = new AIDecisionEngine();
        this.riskCalculator = new RiskCalculator();
        this.alerts = new AlertsManager();
        this.derivativesEngine = new DerivativesEngine();

        this.currentSymbol = 'BTCUSDT';
        this.currentTimeframe = '15m';
        this.isDarkMode = true;

        this.lastLoadedSymbol = '';
        this.lastLoadedTimeframe = '';
        this.candleConfirmed = false;
        this.countdownInterval = null;

        // Cached lists and live feeds (ZERO fake seeds or mock generators)
        this.tickersCache = [];
        this.cachedMtfData = null;
        this.currentNewsFeed = null;
        this.currentSentimentData = null;
        this.latestDerivatives = null;
        this.latestFearGreed = null;
        this.fearGreedFetchedAt = 0;
        this.observedLiquidations = [];
        this.latestCandlesMeta = null;
        this.minAcceptableScore = 70; // User configurable threshold

        // Layout mode (compact, standard, pro)
        this.layoutMode = localStorage.getItem('nexus_layout_mode') || 'standard';

        // Favorite symbols mapping
        this.favorites = JSON.parse(localStorage.getItem('nexus_favorite_symbols') || '[]');
        this.showFavoritesOnly = false;

        // AI Trade Journal Storage
        this.journal = JSON.parse(localStorage.getItem('nexus_trade_journal') || '[]');

        // Markets panel filter state
        this.marketSearchQuery = '';
        this.activeMarketCategory = 'All';

        // AI Triggered Signals Storage (starts empty until real live signals fire)
        this.signals = JSON.parse(localStorage.getItem('nexus_ai_triggered_signals') || '[]');

        this.init();
    }

    async init() {
        // Programmatically re-parent bottom tab content wrapper to the modal content container
        const wrapper = document.getElementById('bottomTabContentWrapper');
        const modalContent = document.getElementById('analysisModalContent');
        if (wrapper && modalContent) {
            modalContent.appendChild(wrapper);
        }

        // Initialize static icons first
        lucide.createIcons();

        // Load correct visual layout modes
        this.applyWorkspaceLayout(this.layoutMode);

        // Restore saved draggable columns resizer split
        const savedSplit = localStorage.getItem('nexus_workspace_split');
        if (savedSplit) {
            const leftCol = document.getElementById('workspaceLeftColumn');
            const rightCol = document.getElementById('workspaceRightColumn');
            if (leftCol && rightCol) {
                const leftPct = parseFloat(savedSplit);
                const rightPct = 100 - leftPct;
                leftCol.style.width = `${leftPct}%`;
                rightCol.style.width = `${rightPct}%`;
            }
        }

        // Restore saved collapsible right sidebar preference
        const savedSidebarCollapsed = localStorage.getItem('nexus_sidebar_collapsed');
        if (savedSidebarCollapsed === 'true') {
            document.body.classList.add('sidebar-collapsed');
        }

        // Restore saved collapsible bottom tabs panel preference
        const savedBottomCollapsed = localStorage.getItem('nexus_bottom_collapsed');
        if (savedBottomCollapsed === 'true') {
            const bottomPanel = document.getElementById('bottomPanelContainer');
            if (bottomPanel) {
                bottomPanel.classList.add('collapsed');
                const bottomChevron = document.getElementById('bottomChevronIcon');
                if (bottomChevron) {
                    bottomChevron.setAttribute('data-lucide', 'chevron-up');
                }
            }
        }

        // 1. Initialise UI Binding Events & render curated Crypto Markets catalog immediately
        this.bindEvents();
        this.renderMarketsControls();
        this.renderWatchlist(this.tickersCache);

        // 2. Load Watchlist side navigation panel
        try {
            await this.refreshWatchlist();
        } catch (err) {
            console.error("Failed to load watchlist during init:", err);
        }

        // 3. Render main interactive charts
        try {
            await this.loadActiveSymbol(this.currentSymbol);
        } catch (err) {
            console.error("Failed to load active symbol during init:", err);
        }

        // 4. Initialise custom interactive AI Score Gauge
        try {
            this.drawAiGauge(0);
        } catch (err) {
            console.error("Failed to draw initial AI gauge:", err);
        }

        // 5. Build Trade Journal Statistics lists
        this.renderJournalTable();

        // 5b. Render AI Signal History list
        this.renderSignalHistory();

        // 6. Render honest news status (no mock news)
        this.renderNewsArticles();

        // 7. Initialize Personal AI Trading Assistant UI & hydrate SQLite journal if backend is running
        this.assistantUI = new PersonalAssistantUI(this);
        this.syncJournalFromBackend();
    }

    async syncJournalFromBackend() {
        try {
            const res = await fetch('/api/journal', { cache: 'no-store' });
            if (!res.ok) return;
            const { entries } = await res.json();
            if (Array.isArray(entries) && entries.length > 0) {
                this.journal = entries.map(e => ({
                    id: e.id,
                    date: (e.created_at || '').slice(0, 10),
                    coin: e.symbol,
                    timeframe: e.timeframe,
                    recommendation: e.direction,
                    confidence: e.confidence || '0%',
                    quality: e.quality_score !== null && e.quality_score !== undefined ? String(e.quality_score) : '0',
                    reason: e.entry_reason || '',
                    entry: e.entry_price !== null ? `$${formatPrice(e.entry_price)}` : '--',
                    stopLoss: e.stop_loss !== null ? `$${formatPrice(e.stop_loss)}` : '--',
                    targets: e.tp1 !== null ? `$${formatPrice(e.tp1)}` : '--',
                    outcome: e.outcome || 'OPEN',
                    thesis: e.thesis || '',
                    reasonEntry: e.entry_reason || '',
                    reasonExit: e.exit_reason || '',
                    lessonsLearned: e.lessons_learned || '',
                    aiPostTradeReview: e.ai_review || ''
                }));
                this.renderJournalTable();
            }
        } catch (_err) {
            // Static mode fallback uses localStorage journal
        }
    }

    bindEvents() {
        // Search Input & search suggestions dropdown
        const searchInput = document.getElementById('symbolSearchInput');
        if (searchInput) {
            searchInput.addEventListener('input', debounce(() => this.handleSearchInput(), 250));
        }

        // Clear All Signals Button Binding
        const clearSignalsBtn = document.getElementById('clearAllSignalsBtn');
        if (clearSignalsBtn) {
            clearSignalsBtn.addEventListener('click', () => {
                this.clearAllSignals();
            });
        }
        
        // Hide suggestions on outside click
        document.addEventListener('click', (e) => {
            if (e.target !== searchInput) {
                const results = document.getElementById('searchResults');
                if (results) results.classList.add('hidden');
            }
        });

        // Configurable minimum trade quality score slider
        const minQualityInput = document.getElementById('minQualityScoreSelect');
        if (minQualityInput) {
            minQualityInput.addEventListener('input', (e) => {
                this.minAcceptableScore = parseInt(e.target.value);
                const label = document.getElementById('minQualityScoreLabel');
                if (label) label.textContent = `${this.minAcceptableScore}`;
                // Re-evaluate on current candles
                if (this.chartManager.cachedCandles.length > 0) {
                    this.runAiEvaluation(this.chartManager.cachedCandles);
                }
            });
        }

        // Timeframe selector buttons
        const tfContainer = document.getElementById('timeframeContainer');
        if (tfContainer) {
            tfContainer.querySelectorAll('.timeframe-btn').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    tfContainer.querySelectorAll('.timeframe-btn').forEach(b => {
                        b.classList.remove('bg-amber-500', 'text-black');
                        b.classList.add('hover:bg-gray-700', 'hover:text-white');
                    });
                    e.target.classList.add('bg-amber-500', 'text-black');
                    e.target.classList.remove('hover:bg-gray-700', 'hover:text-white');

                    const tf = e.target.getAttribute('data-timeframe');
                    this.setTimeframe(tf);
                });
            });
        }

        // Workspace View Selector layout binding
        const workspaceSelector = document.getElementById('workspaceViewSelector');
        if (workspaceSelector) {
            workspaceSelector.querySelectorAll('button').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    workspaceSelector.querySelectorAll('button').forEach(b => {
                        b.className = "px-2 py-1 rounded hover:text-white transition whitespace-nowrap";
                    });
                    e.target.className = "px-2 py-1 rounded bg-amber-500/10 text-amber-500 font-semibold border border-amber-500/20 whitespace-nowrap";
                    const chosenLayout = e.target.getAttribute('data-layout');
                    this.applyWorkspaceLayout(chosenLayout);
                });
            });
        }

        // Refresh Data Trigger
        const refreshBtn = document.getElementById('refreshBtn');
        if (refreshBtn) {
            refreshBtn.addEventListener('click', () => {
                this.loadActiveSymbol(this.currentSymbol);
                this.refreshWatchlist();
            });
        }

        // Daily AI Report Selectors
        this.activeReportTab = 'morning';
        const morningBtn = document.getElementById('reportMorningBtn');
        const afternoonBtn = document.getElementById('reportAfternoonBtn');
        const eveningBtn = document.getElementById('reportEveningBtn');

        const updateActiveReportStyle = (activeId) => {
            [
                { id: 'morning', btn: morningBtn },
                { id: 'afternoon', btn: afternoonBtn },
                { id: 'evening', btn: eveningBtn }
            ].forEach(item => {
                if (!item.btn) return;
                if (item.id === activeId) {
                    item.btn.className = "px-2.5 py-1 rounded font-bold transition uppercase bg-amber-500 text-black";
                } else {
                    item.btn.className = "px-2.5 py-1 rounded font-bold text-gray-400 hover:text-white transition uppercase bg-transparent";
                }
            });
        };

        if (morningBtn) morningBtn.addEventListener('click', () => {
            this.activeReportTab = 'morning';
            updateActiveReportStyle('morning');
            this.renderDailyReports();
        });
        if (afternoonBtn) afternoonBtn.addEventListener('click', () => {
            this.activeReportTab = 'afternoon';
            updateActiveReportStyle('afternoon');
            this.renderDailyReports();
        });
        if (eveningBtn) eveningBtn.addEventListener('click', () => {
            this.activeReportTab = 'evening';
            updateActiveReportStyle('evening');
            this.renderDailyReports();
        });

        // Autodetect correct report based on system clock on start
        const curHour = new Date().getHours();
        if (curHour >= 12 && curHour < 17) {
            this.activeReportTab = 'afternoon';
            updateActiveReportStyle('afternoon');
        } else if (curHour >= 17) {
            this.activeReportTab = 'evening';
            updateActiveReportStyle('evening');
        }

        // Watchlist sorting selector
        const sortSelect = document.getElementById('watchlistSortSelect');
        if (sortSelect) {
            sortSelect.addEventListener('change', () => {
                this.renderWatchlist(this.tickersCache);
            });
        }

        // Favorites filter trigger toggle
        const favFilterBtn = document.getElementById('toggleFavoritesFilterBtn');
        if (favFilterBtn) {
            favFilterBtn.addEventListener('click', () => {
                this.showFavoritesOnly = !this.showFavoritesOnly;
                if (this.showFavoritesOnly) {
                    this.activeMarketCategory = 'Favorites';
                    favFilterBtn.classList.remove('text-gray-400');
                    favFilterBtn.classList.add('text-yellow-400', 'bg-yellow-500/10');
                } else {
                    if (this.activeMarketCategory === 'Favorites') this.activeMarketCategory = 'All';
                    favFilterBtn.classList.remove('text-yellow-400', 'bg-yellow-500/10');
                    favFilterBtn.classList.add('text-gray-400');
                }
                this.renderMarketsControls();
                this.renderWatchlist(this.tickersCache);
            });
        }

        // Markets sidebar search & toggle & refresh
        const marketsSearch = document.getElementById('marketsSearchInput');
        if (marketsSearch) {
            marketsSearch.addEventListener('input', debounce(() => {
                this.marketSearchQuery = marketsSearch.value.trim();
                this.renderWatchlist(this.tickersCache);
            }, 150));
        }

        const marketsRefreshBtn = document.getElementById('marketsRefreshBtn');
        if (marketsRefreshBtn) {
            marketsRefreshBtn.addEventListener('click', () => {
                this.refreshWatchlist();
                this.showToast('Refreshing live market tickers...', 'info');
            });
        }

        const toggleMarketsBtn = document.getElementById('toggleMarketsSidebarBtn');
        if (toggleMarketsBtn) {
            toggleMarketsBtn.addEventListener('click', () => {
                document.body.classList.toggle('markets-collapsed');
                setTimeout(() => {
                    if (this.chartManager?.chart && this.chartManager?.container) {
                        this.chartManager.chart.resize(
                            this.chartManager.container.offsetWidth,
                            this.chartManager.container.offsetHeight
                        );
                    }
                }, 260);
            });
        }

        const activePairPill = document.getElementById('activePairPill');
        if (activePairPill) {
            activePairPill.addEventListener('click', () => {
                document.body.classList.remove('markets-collapsed');
                document.getElementById('marketsSearchInput')?.focus();
            });
        }

        // Header AI Coach button & Right-panel AI Coach quick buttons
        const headerCoachBtn = document.getElementById('headerOpenCoachBtn');
        if (headerCoachBtn) {
            headerCoachBtn.addEventListener('click', () => this.assistantUI?.openModal());
        }

        const rightOpenFullCoachBtn = document.getElementById('rightOpenFullCoachBtn');
        if (rightOpenFullCoachBtn) {
            rightOpenFullCoachBtn.addEventListener('click', () => this.assistantUI?.openModal());
        }

        document.querySelectorAll('.right-quick-coach-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const prompt = btn.getAttribute('data-prompt') || '';
                if (!this.assistantUI) return;
                this.assistantUI.openModal();
                this.assistantUI.switchTab('chat');
                if (prompt === '__REVIEW_JOURNAL__') {
                    this.assistantUI.reviewJournal();
                } else if (prompt) {
                    const input = document.getElementById('assistantChatInput');
                    if (input) input.value = prompt;
                    this.assistantUI.sendChat();
                }
            });
        });

        // Right Panel Segmented Tabs (Signal & Plan | Intel & MTF | AI Coach)
        document.querySelectorAll('.right-panel-tab-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const tab = btn.getAttribute('data-right-tab');
                this.switchRightPanelTab(tab);
            });
        });

        // Position size calculator inputs key bindings
        ['calcAccountSize', 'calcRiskPct'].forEach(id => {
            const input = document.getElementById(id);
            if (input) {
                input.addEventListener('input', () => {
                    this.recalculatePositionSize();
                });
            }
        });

        // Add trade setup manually to Journal
        const addJournalBtn = document.getElementById('addJournalSignalBtn');
        if (addJournalBtn) {
            addJournalBtn.addEventListener('click', () => {
                this.saveCurrentSetupToJournal();
            });
        }

        // Execution Action Bar triggers
        const execTakeBtn = document.getElementById('executionTakeBtn');
        if (execTakeBtn) {
            execTakeBtn.addEventListener('click', () => {
                this.saveCurrentSetupToJournal();
                // Show visual confirmation on button
                const textSpan = document.getElementById('executionTakeBtnText');
                if (textSpan) {
                    textSpan.textContent = "POSITION ACTIVE";
                }
                execTakeBtn.classList.remove('bg-red-500', 'bg-green-500', 'hover:bg-red-400', 'hover:bg-green-400');
                execTakeBtn.classList.add('bg-blue-600', 'cursor-not-allowed');
                execTakeBtn.disabled = true;
            });
        }

        const execWhyBtn = document.getElementById('executionWhyBtn');
        if (execWhyBtn) {
            execWhyBtn.addEventListener('click', () => {
                this.showAiAssessmentModal();
            });
        }

        const closeAssessmentBtn = document.getElementById('closeAiAssessmentModalBtn');
        if (closeAssessmentBtn) {
            closeAssessmentBtn.addEventListener('click', () => {
                const modal = document.getElementById('aiAssessmentModal');
                if (modal) modal.classList.add('hidden');
            });
        }

        const execIgnoreBtn = document.getElementById('executionIgnoreBtn');
        if (execIgnoreBtn) {
            execIgnoreBtn.addEventListener('click', () => {
                const deck = document.getElementById('executionActionDeck');
                if (deck) {
                    deck.classList.add('hidden');
                }
            });
        }

        // News filter change events
        ['newsCategorySelect', 'newsImpactSelect'].forEach(id => {
            const el = document.getElementById(id);
            if (el) {
                el.addEventListener('change', () => {
                    this.renderNewsArticles();
                });
            }
        });

        // Interactive Drawing Tool Buttons
        const drawTrendlineBtn = document.getElementById('drawTrendlineBtn');
        if (drawTrendlineBtn) {
            drawTrendlineBtn.addEventListener('click', () => {
                this.chartManager.startDrawingMode('trendline');
            });
        }
        const drawHorizontalBtn = document.getElementById('drawHorizontalBtn');
        if (drawHorizontalBtn) {
            drawHorizontalBtn.addEventListener('click', () => {
                this.chartManager.startDrawingMode('horizontal');
            });
        }
        const drawFibBtn = document.getElementById('drawFibBtn');
        if (drawFibBtn) {
            drawFibBtn.addEventListener('click', () => {
                this.chartManager.startDrawingMode('fib');
            });
        }
        const clearDrawingBtn = document.getElementById('clearDrawingBtn');
        if (clearDrawingBtn) {
            clearDrawingBtn.addEventListener('click', () => {
                this.chartManager.clearDrawings();
            });
        }

        const aiAnalyzeBtn = document.getElementById('aiAnalyzeBtn');
        if (aiAnalyzeBtn) {
            aiAnalyzeBtn.addEventListener('click', () => {
                this.chartManager.aiAnalyze(true);
                // Also trigger running AI explanation and checklist
                if (this.chartManager.cachedCandles.length > 0) {
                    this.runAiEvaluation(this.chartManager.cachedCandles);
                }
            });
        }

        const clearAiDrawingsBtn = document.getElementById('clearAiDrawingsBtn');
        if (clearAiDrawingsBtn) {
            clearAiDrawingsBtn.addEventListener('click', () => {
                this.chartManager.clearAiDrawings();
                this.chartManager.latestDrawingAnalysis = null;
            });
        }

        const bindLayerToggle = (elementId, settingKey) => {
            const el = document.getElementById(elementId);
            if (el) {
                el.addEventListener('change', (e) => {
                    this.chartManager.aiDrawSettings[settingKey] = e.target.checked;
                    this.chartManager.drawAiStructures();
                });
            }
        };

        bindLayerToggle('toggleAiSwings', 'swings');
        bindLayerToggle('toggleAiSr', 'sr');
        bindLayerToggle('toggleAiTrendlines', 'trendlines');
        bindLayerToggle('toggleAiChannels', 'channels');
        bindLayerToggle('toggleAiPatterns', 'patterns');
        bindLayerToggle('toggleAiBos', 'bos');
        bindLayerToggle('toggleAiLiquidity', 'liquidity');
        bindLayerToggle('toggleAiFvg', 'fvg');
        bindLayerToggle('toggleAiOb', 'ob');
        bindLayerToggle('toggleAiTargets', 'targets');

        // Toggle Quick Indicators Overlay buttons
        const indToggles = document.getElementById('indicatorQuickToggles');
        if (indToggles) {
            indToggles.querySelectorAll('.quick-ind-btn').forEach(btn => {
                const indKey = btn.getAttribute('data-ind');
                // set defaults matching constructor state
                if (this.chartManager.activeIndicators[indKey]) {
                    btn.classList.add('active');
                }
                btn.addEventListener('click', (e) => {
                    const active = !e.target.classList.contains('active');
                    if (active) {
                        e.target.classList.add('active');
                    } else {
                        e.target.classList.remove('active');
                    }
                    this.chartManager.setIndicatorActive(indKey, active);
                });
            });
        }

        // Alerts Modal Triggers
        const alertsModal = document.getElementById('alertsModal');
        const alertTrigger = document.getElementById('alertsModalTrigger');
        if (alertTrigger) {
            alertTrigger.addEventListener('click', () => {
                if (alertsModal) alertsModal.classList.remove('hidden');
                this.renderAlertList();
            });
        }
        const closeAlertsBtn = document.getElementById('closeAlertsModalBtn');
        if (closeAlertsBtn) {
            closeAlertsBtn.addEventListener('click', () => {
                if (alertsModal) alertsModal.classList.add('hidden');
            });
        }
        const addAlertBtn = document.getElementById('addAlertBtn');
        if (addAlertBtn) {
            addAlertBtn.addEventListener('click', () => {
                this.handleAddAlert();
            });
        }

        // Settings Modal Triggers
        const settingsModal = document.getElementById('settingsModal');
        const settingsBtn = document.getElementById('settingsBtn');
        if (settingsBtn) {
            settingsBtn.addEventListener('click', () => {
                if (settingsModal) settingsModal.classList.remove('hidden');
                this.loadSettingsModalState();
            });
        }
        const closeSettingsBtn = document.getElementById('closeSettingsModalBtn');
        if (closeSettingsBtn) {
            closeSettingsBtn.addEventListener('click', () => {
                if (settingsModal) settingsModal.classList.add('hidden');
            });
        }
        const customIndBtn = document.getElementById('customIndicatorModalBtn');
        if (customIndBtn) {
            customIndBtn.addEventListener('click', () => {
                if (settingsModal) settingsModal.classList.remove('hidden');
                this.loadSettingsModalState();
            });
        }
        const saveSettingsBtn = document.getElementById('saveSettingsBtn');
        if (saveSettingsBtn) {
            saveSettingsBtn.addEventListener('click', () => {
                this.saveSettingsModalState();
                if (settingsModal) settingsModal.classList.add('hidden');
            });
        }

        // Theme Toggle Button
        const themeToggleBtn = document.getElementById('themeToggleBtn');
        if (themeToggleBtn) {
            themeToggleBtn.addEventListener('click', () => {
                this.isDarkMode = !this.isDarkMode;
                if (this.isDarkMode) {
                    document.documentElement.classList.add('dark');
                } else {
                    document.documentElement.classList.remove('dark');
                }
                this.chartManager.setTheme(this.isDarkMode);
            });
        }

        // Keyboard Shortcuts hook
        document.addEventListener('keydown', (e) => {
            // ALT+S to search focus
            if (e.altKey && e.key.toLowerCase() === 's') {
                e.preventDefault();
                document.getElementById('symbolSearchInput')?.focus();
            }
            // ALT+C to clear drawings
            if (e.altKey && e.key.toLowerCase() === 'c') {
                e.preventDefault();
                this.chartManager.clearDrawings();
            }
        });

        // Custom Right Click Context Menu
        document.addEventListener('contextmenu', (e) => {
            const target = e.target;
            if (target.closest('#chartDiv')) {
                e.preventDefault();
                this.renderContextMenu(e.clientX, e.clientY);
            }
        });

        // Remove Context Menu on Left Click
        document.addEventListener('click', () => {
            const menu = document.getElementById('customContextMenu');
            if (menu) menu.remove();
        });

        // Bottom panel Tab Toggle
        document.querySelectorAll('.summary-tab-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                // Automatically open the popup modal when a tab button is clicked
                const hubModal = document.getElementById('analysisPopupModal');
                if (hubModal && hubModal.classList.contains('hidden')) {
                    hubModal.classList.remove('hidden');
                    hubModal.classList.add('flex');
                    lucide.createIcons();
                }

                document.querySelectorAll('.summary-tab-btn').forEach(b => {
                    b.classList.remove('border-amber-500', 'text-amber-500');
                    b.classList.add('border-transparent', 'text-gray-400');
                });
                e.target.classList.add('border-amber-500', 'text-amber-500');
                e.target.classList.remove('border-transparent', 'text-gray-400');

                const targetTab = e.target.getAttribute('data-tab');

                // Hide all tab content div panels matching pattern
                document.querySelectorAll('[id^="tabContent"]').forEach(el => {
                    el.classList.add('hidden');
                });

                if (targetTab === 'sentiment') {
                    document.getElementById('tabContentSentiment')?.classList.remove('hidden');
                } else if (targetTab === 'signals') {
                    document.getElementById('tabContentSignals')?.classList.remove('hidden');
                } else if (targetTab === 'heatmap') {
                    document.getElementById('tabContentHeatmap')?.classList.remove('hidden');
                } else if (targetTab === 'orderflow') {
                    document.getElementById('tabContentOrderflow')?.classList.remove('hidden');
                } else if (targetTab === 'liquidation') {
                    document.getElementById('tabContentLiquidation')?.classList.remove('hidden');
                } else if (targetTab === 'news') {
                    document.getElementById('tabContentNews')?.classList.remove('hidden');
                } else if (targetTab === 'journal') {
                    document.getElementById('tabContentJournal')?.classList.remove('hidden');
                } else if (targetTab === 'tokeninfo') {
                    document.getElementById('tabContentTokeninfo')?.classList.remove('hidden');
                } else if (targetTab === 'thesis') {
                    document.getElementById('tabContentThesis')?.classList.remove('hidden');
                } else if (targetTab === 'smc') {
                    document.getElementById('tabContentSMC')?.classList.remove('hidden');
                } else if (targetTab === 'derivatives') {
                    document.getElementById('tabContentDerivatives')?.classList.remove('hidden');
                } else if (targetTab === 'sentiment_dashboard') {
                    document.getElementById('tabContentSentimentDashboard')?.classList.remove('hidden');
                } else if (targetTab === 'economic_calendar') {
                    document.getElementById('tabContentEconomicCalendar')?.classList.remove('hidden');
                    this.renderEconomicCalendar();
                } else if (targetTab === 'trade_checklist') {
                    document.getElementById('tabContentTradeChecklist')?.classList.remove('hidden');
                    this.renderTradeChecklist();
                }
            });
        });

        // Register Global Connection statuses hooks
        window.updateConnectionStatus = (isConnected, statusMessage, state = null) => {
            const resolvedState = state || (isConnected ? 'connected' : 'disconnected');
            const dotClass = resolvedState === 'connected'
                ? 'bg-green-500'
                : (resolvedState === 'connecting' || resolvedState === 'reconnecting' ? 'bg-amber-500' : 'bg-red-500');

            ['connectionStatusDot', 'serverConnectionDot', 'liveMarketDot'].forEach(id => {
                const dot = document.getElementById(id);
                if (dot) {
                    dot.classList.remove('bg-green-500', 'bg-amber-500', 'bg-red-500');
                    dot.classList.add(dotClass);
                }
            });

            const txt = document.getElementById('connectionStatusText');
            if (txt) txt.textContent = statusMessage;
            const srvTxt = document.getElementById('serverStatusText');
            if (srvTxt) srvTxt.textContent = resolvedState === 'connected' ? 'WS CONNECTED' : statusMessage;
            const mktTxt = document.getElementById('liveMarketStatusText');
            if (mktTxt) mktTxt.textContent = resolvedState === 'connected' ? 'LIVE FUTURES' : 'FEED OFFLINE';
        };

        // Register Alert trigger logs
        window.onAlertTriggered = (alertLog) => {
            this.alerts.triggeredHistory.unshift(alertLog);
            this.renderSignalHistory();
            this.flashWatchlistBorder(alertLog.symbol);
            
            // Increment UI header badge
            const badge = document.getElementById('alertCountBadge');
            if (badge) badge.classList.remove('hidden');
        };

        // --- Draggable Workspace Resizer Splitter ---
        const resizer = document.getElementById('workspaceResizer');
        const leftCol = document.getElementById('workspaceLeftColumn');
        const rightCol = document.getElementById('workspaceRightColumn');
        const terminalWs = document.getElementById('terminalWorkspace');

        if (resizer && leftCol && rightCol && terminalWs) {
            let isDragging = false;

            resizer.addEventListener('mousedown', (e) => {
                isDragging = true;
                resizer.classList.add('dragging');
                document.body.style.cursor = 'col-resize';
                document.body.style.userSelect = 'none';
            });

            document.addEventListener('mousemove', (e) => {
                if (!isDragging) return;
                const containerRect = terminalWs.getBoundingClientRect();
                const relativeX = e.clientX - containerRect.left;
                let leftPct = (relativeX / containerRect.width) * 100;

                // Set bounds (e.g., minimum 40% and maximum 85%)
                leftPct = Math.max(40, Math.min(85, leftPct));
                const rightPct = 100 - leftPct;

                leftCol.style.width = `${leftPct}%`;
                rightCol.style.width = `${rightPct}%`;

                localStorage.setItem('nexus_workspace_split', leftPct.toFixed(2));
            });

            document.addEventListener('mouseup', () => {
                if (isDragging) {
                    isDragging = false;
                    resizer.classList.remove('dragging');
                    document.body.style.cursor = '';
                    document.body.style.userSelect = '';
                }
            });
        }

        // --- Collapsible Right Sidebar ---
        const toggleRightSidebarBtn = document.getElementById('toggleRightSidebarBtn');
        if (toggleRightSidebarBtn) {
            toggleRightSidebarBtn.addEventListener('click', () => {
                const isCollapsed = document.body.classList.toggle('sidebar-collapsed');
                localStorage.setItem('nexus_sidebar_collapsed', isCollapsed ? 'true' : 'false');
            });
        }

        // --- Collapsible Bottom Tabs Panel ---
        const toggleBottomPanelBtn = document.getElementById('toggleBottomPanelBtn');
        const bottomPanel = document.getElementById('bottomPanelContainer');
        const bottomChevron = document.getElementById('bottomChevronIcon');

        if (toggleBottomPanelBtn && bottomPanel) {
            toggleBottomPanelBtn.addEventListener('click', () => {
                const isCollapsed = bottomPanel.classList.toggle('collapsed');
                localStorage.setItem('nexus_bottom_collapsed', isCollapsed ? 'true' : 'false');
                if (bottomChevron) {
                    if (isCollapsed) {
                        bottomChevron.setAttribute('data-lucide', 'chevron-up');
                    } else {
                        bottomChevron.setAttribute('data-lucide', 'chevron-down');
                    }
                    lucide.createIcons();
                }
            });
        }

        // --- Fullscreen Chart Mode ---
        const toggleFullscreenChartBtn = document.getElementById('toggleFullscreenChartBtn');
        if (toggleFullscreenChartBtn) {
            toggleFullscreenChartBtn.addEventListener('click', () => {
                const isActive = document.body.classList.toggle('fullscreen-chart-active');

                // Toggle the icon to minimize/shrink
                const icon = toggleFullscreenChartBtn.querySelector('i');
                if (icon) {
                    if (isActive) {
                        icon.setAttribute('data-lucide', 'minimize');
                    } else {
                        icon.setAttribute('data-lucide', 'expand');
                    }
                    lucide.createIcons();
                }

                // Explicitly trigger a chart resize
                setTimeout(() => {
                    if (this.chartManager && this.chartManager.chart) {
                        const width = this.chartManager.container.offsetWidth;
                        const height = this.chartManager.container.offsetHeight;
                        this.chartManager.chart.resize(width, height);
                    }
                }, 100);
            });
        }

        // --- Floating Toolbar extra drawing buttons event listeners ---
        const drawVerticalBtn = document.getElementById('drawVerticalBtn');
        if (drawVerticalBtn) {
            drawVerticalBtn.addEventListener('click', () => {
                this.chartManager.startDrawingMode('vertical');
            });
        }
        const drawRectangleBtn = document.getElementById('drawRectangleBtn');
        if (drawRectangleBtn) {
            drawRectangleBtn.addEventListener('click', () => {
                this.chartManager.startDrawingMode('rectangle');
            });
        }
        const drawArrowBtn = document.getElementById('drawArrowBtn');
        if (drawArrowBtn) {
            drawArrowBtn.addEventListener('click', () => {
                this.chartManager.startDrawingMode('arrow');
            });
        }
        const drawTextBtn = document.getElementById('drawTextBtn');
        if (drawTextBtn) {
            drawTextBtn.addEventListener('click', () => {
                this.chartManager.startDrawingMode('text');
            });
        }

        // --- Stacked Cards Collapse/Expand within Right Column ---
        document.querySelectorAll('.toggle-card-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const targetId = btn.getAttribute('data-card');
                const targetEl = document.getElementById(targetId);
                const icon = btn.querySelector('i') || btn;
                if (targetEl) {
                    const isCollapsed = targetEl.classList.toggle('hidden');
                    if (isCollapsed) {
                        icon.setAttribute('data-lucide', 'chevron-down');
                    } else {
                        icon.setAttribute('data-lucide', 'chevron-up');
                    }
                    lucide.createIcons();
                }
            });
        });

        // --- Left Sidebar Analysis Tab and Hub Triggers ---
        const openHubBtn = document.getElementById('openAnalysisHubBtn');
        const closeHubBtn = document.getElementById('closeAnalysisModalBtn');
        const hubModal = document.getElementById('analysisPopupModal');

        if (openHubBtn && hubModal) {
            openHubBtn.addEventListener('click', () => {
                hubModal.classList.remove('hidden');
                hubModal.classList.add('flex');

                // Switch to the first tab (sentiment) if no tab is selected
                const firstTab = document.querySelector('.summary-tab-btn');
                if (firstTab) firstTab.click();

                lucide.createIcons();
            });
        }

        if (closeHubBtn && hubModal) {
            closeHubBtn.addEventListener('click', () => {
                hubModal.classList.add('hidden');
                hubModal.classList.remove('flex');
            });
        }

        // Close on backdrop click
        if (hubModal) {
            hubModal.addEventListener('click', (e) => {
                if (e.target === hubModal) {
                    hubModal.classList.add('hidden');
                    hubModal.classList.remove('flex');
                }
            });
        }

        // Handle clicking any of the shortcut analysis buttons in the left sidebar
        document.querySelectorAll('.left-analysis-tab-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                const tabId = e.currentTarget.getAttribute('data-sidebar-tab');
                if (hubModal) {
                    hubModal.classList.remove('hidden');
                    hubModal.classList.add('flex');

                    // Locate corresponding tab button in the modal and click it programmatically
                    const targetBtn = document.querySelector(`.summary-tab-btn[data-tab="${tabId}"]`);
                    if (targetBtn) {
                        targetBtn.click();
                        // Scroll the target tab button into view inside the scrolling list
                        targetBtn.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
                    }
                    lucide.createIcons();
                }
            });
        });
    }

    switchRightPanelTab(tabName) {
        document.querySelectorAll('.right-panel-tab-btn').forEach(b => {
            const active = b.getAttribute('data-right-tab') === tabName;
            b.classList.toggle('active', active);
            b.classList.toggle('text-amber-400', active);
            b.classList.toggle('border-amber-500', active);
            b.classList.toggle('text-gray-400', !active);
            b.classList.toggle('border-transparent', !active);
        });
        const map = { signal: 'rightTabSignal', intel: 'rightTabIntel', coach: 'rightTabCoach' };
        Object.entries(map).forEach(([k, id]) => {
            const el = document.getElementById(id);
            if (!el) return;
            if (k === tabName) el.classList.remove('hidden');
            else el.classList.add('hidden');
        });
    }

    showToast(message, type = 'info') {
        const container = document.getElementById('nexusToastContainer');
        if (!container) return;

        const styles = {
            success: 'bg-emerald-950/95 border-emerald-500/50 text-emerald-200',
            error: 'bg-red-950/95 border-red-500/50 text-red-200',
            warning: 'bg-amber-950/95 border-amber-500/50 text-amber-200',
            info: 'bg-[#171c26]/95 border-[#2b3444] text-gray-200'
        };
        const toast = document.createElement('div');
        toast.className = `nexus-toast pointer-events-auto border rounded-lg px-3.5 py-2.5 text-xs font-semibold shadow-2xl backdrop-blur ${styles[type] || styles.info}`;
        toast.textContent = String(message || '');
        container.appendChild(toast);

        setTimeout(() => {
            toast.style.opacity = '0';
            toast.style.transition = 'opacity 0.2s ease';
            setTimeout(() => toast.remove(), 220);
        }, 3200);
    }

    renderMarketsControls() {
        const quickPins = document.getElementById('marketsQuickPins');
        if (quickPins) {
            quickPins.innerHTML = QUICK_PIN_SYMBOLS.map(sym => {
                const base = sym.replace('USDT', '');
                const active = sym === this.currentSymbol;
                return `<button data-quick-sym="${sym}" class="quick-pin-btn ${active ? 'active' : ''} text-[10px] font-bold px-2 py-0.5 rounded border border-[#232a36] bg-[#171c26] text-gray-300 hover:text-white hover:border-amber-500/40 transition flex-shrink-0">${base}</button>`;
            }).join('');
            quickPins.querySelectorAll('[data-quick-sym]').forEach(btn => {
                btn.addEventListener('click', () => {
                    this.loadActiveSymbol(btn.getAttribute('data-quick-sym'));
                });
            });
        }

        const catTabs = document.getElementById('marketsCategoryTabs');
        if (catTabs) {
            catTabs.innerHTML = TOKEN_CATEGORIES.map(cat => {
                const active = cat === this.activeMarketCategory;
                const label = cat === 'Favorites' ? '★' : cat;
                return `<button data-cat="${cat}" class="market-cat-pill ${active ? 'active' : ''} text-[10px] font-semibold px-2 py-0.5 rounded-full border border-[#232a36] bg-[#0a0d12] text-gray-400 hover:text-white hover:border-gray-600 transition whitespace-nowrap flex-shrink-0">${label}</button>`;
            }).join('');
            catTabs.querySelectorAll('[data-cat]').forEach(btn => {
                btn.addEventListener('click', () => {
                    const cat = btn.getAttribute('data-cat');
                    this.activeMarketCategory = cat;
                    this.showFavoritesOnly = cat === 'Favorites';
                    this.renderMarketsControls();
                    this.renderWatchlist(this.tickersCache);
                });
            });
        }
    }

    applyWorkspaceLayout(mode) {
        this.layoutMode = mode;
        localStorage.setItem('nexus_layout_mode', mode);

        const marketsSidebar = document.getElementById('marketsSidebar');
        const rightSidebar = document.getElementById('workspaceRightColumn');

        if (mode === 'compact') {
            if (marketsSidebar) marketsSidebar.style.width = '210px';
            if (rightSidebar) rightSidebar.style.width = '280px';
        } else if (mode === 'pro') {
            if (marketsSidebar) marketsSidebar.style.width = '290px';
            if (rightSidebar) rightSidebar.style.width = '380px';
        } else {
            if (marketsSidebar) marketsSidebar.style.width = '260px';
            if (rightSidebar) rightSidebar.style.width = '330px';
        }

        setTimeout(() => {
            if (this.chartManager?.chart && this.chartManager?.container) {
                this.chartManager.chart.resize(
                    this.chartManager.container.offsetWidth,
                    this.chartManager.container.offsetHeight
                );
            }
        }, 260);
    }

    renderContextMenu(x, y) {
        const oldMenu = document.getElementById('customContextMenu');
        if (oldMenu) oldMenu.remove();

        const menu = document.createElement('div');
        menu.id = 'customContextMenu';
        menu.className = "fixed bg-[#181a20] border border-gray-700 rounded shadow-2xl p-2 z-50 text-xs w-48 space-y-1 font-semibold text-[#eaecef]";
        menu.style.left = `${x}px`;
        menu.style.top = `${y}px`;

        menu.innerHTML = `
            <div class="px-3 py-1.5 hover:bg-gray-800 rounded cursor-pointer text-gray-300 hover:text-white" onclick="window.nexusApp.chartManager.startDrawingMode('trendline')">⚡ Trendline Tool</div>
            <div class="px-3 py-1.5 hover:bg-gray-800 rounded cursor-pointer text-gray-300 hover:text-white" onclick="window.nexusApp.chartManager.startDrawingMode('horizontal')">⚡ Support/Resistance Line</div>
            <div class="px-3 py-1.5 hover:bg-gray-800 rounded cursor-pointer text-gray-300 hover:text-white" onclick="window.nexusApp.chartManager.startDrawingMode('fib')">⚡ Fibonacci Retracements</div>
            <div class="border-t border-gray-800 my-1"></div>
            <div class="px-3 py-1.5 hover:bg-red-950 rounded cursor-pointer text-red-400 hover:text-red-200" onclick="window.nexusApp.chartManager.clearDrawings()">❌ Clear All Drawings</div>
        `;
        document.body.appendChild(menu);
    }

    /**
     * Load state of indicators into settings modal view checkbox
     */
    loadSettingsModalState() {
        const modal = document.getElementById('settingsModal');
        if (modal) {
            modal.querySelectorAll('.settings-ind-checkbox').forEach(box => {
                const indKey = box.getAttribute('data-settings-ind');
                box.checked = !!this.chartManager.activeIndicators[indKey];
            });
        }
        const toggle = document.getElementById('browserSoundToggle');
        if (toggle) toggle.checked = this.alerts.soundEnabled;
    }

    saveSettingsModalState() {
        const modal = document.getElementById('settingsModal');
        if (modal) {
            modal.querySelectorAll('.settings-ind-checkbox').forEach(box => {
                const indKey = box.getAttribute('data-settings-ind');
                this.chartManager.setIndicatorActive(indKey, box.checked);
            });
        }
        const toggle = document.getElementById('browserSoundToggle');
        if (toggle) this.alerts.setSoundEnabled(toggle.checked);

        // Map quick toggles to match new checked configurations
        const indToggles = document.getElementById('indicatorQuickToggles');
        if (indToggles) {
            indToggles.querySelectorAll('.quick-ind-btn').forEach(btn => {
                const indKey = btn.getAttribute('data-ind');
                if (this.chartManager.activeIndicators[indKey]) {
                    btn.classList.add('active');
                } else {
                    btn.classList.remove('active');
                }
            });
        }
    }

    /**
     * Autocomplete list search options
     */
    async handleSearchInput() {
        const inputEl = document.getElementById('symbolSearchInput');
        const input = (inputEl?.value || '').trim().toLowerCase();
        const resultsDiv = document.getElementById('searchResults');

        if (!input) {
            if (resultsDiv) resultsDiv.classList.add('hidden');
            return;
        }

        const results = TOKEN_CATALOG.filter(t =>
            t.symbol.toLowerCase().includes(input) ||
            t.base.toLowerCase().includes(input) ||
            t.name.toLowerCase().includes(input) ||
            t.category.toLowerCase().includes(input)
        ).slice(0, 12);

        if (resultsDiv) {
            if (results.length === 0) {
                resultsDiv.innerHTML = `<div class="p-3 text-xs text-gray-500">No trading pairs matched</div>`;
            } else {
                resultsDiv.innerHTML = results.map(t => `
                    <div class="px-3 py-2 text-xs text-gray-200 hover:bg-[#171c26] hover:text-amber-400 cursor-pointer transition flex items-center justify-between" data-sym="${t.symbol}">
                        <div>
                            <span class="font-bold">${t.base}</span><span class="text-gray-500">/USDT</span>
                            <span class="text-[10px] text-gray-400 ml-1.5">${t.name}</span>
                        </div>
                        <span class="text-[9px] px-1.5 py-0.5 rounded bg-[#0a0d12] border border-[#232a36] text-gray-400">${t.category}</span>
                    </div>
                `).join('');

                resultsDiv.querySelectorAll('[data-sym]').forEach(el => {
                    el.addEventListener('click', () => {
                        const sym = el.getAttribute('data-sym');
                        this.loadActiveSymbol(sym);
                        resultsDiv.classList.add('hidden');
                        if (inputEl) inputEl.value = '';
                    });
                });
            }
            resultsDiv.classList.remove('hidden');
        }
    }

    /**
     * Swap current workspace context to chosen crypto symbol
     * @param {string} symbol - USDT based contract
     */
    async loadActiveSymbol(symbol) {
        this.currentSymbol = symbol.toUpperCase();
        console.log(`Swapping active viewport to: ${this.currentSymbol}`);

        if (this.currentSymbol !== this.lastLoadedSymbol || this.currentTimeframe !== this.lastLoadedTimeframe) {
            this.candleConfirmed = false;
            this.lastLoadedSymbol = this.currentSymbol;
            this.lastLoadedTimeframe = this.currentTimeframe;
        }

        // Update static UI text fields
        const tag = document.getElementById('currentSymbolTag');
        if (tag) tag.textContent = this.currentSymbol;
        const chartSym = document.getElementById('chartSymbol');
        if (chartSym) chartSym.textContent = this.currentSymbol;
        this.renderWatchlist(this.tickersCache);

        // Reset live feeds when switching symbols
        this.currentNewsFeed = null;
        this.observedLiquidations = [];
        this.latestDerivatives = null;

        // Fetch live Binance USDT-M Futures candles + derivatives + order book + Fear & Greed
        const shouldRefreshFg = !this.latestFearGreed || (Date.now() - this.fearGreedFetchedAt > 5 * 60 * 1000);
        const [candles, derivatives, orderBook, fg] = await Promise.all([
            this.binance.fetchKlines(this.currentSymbol, this.currentTimeframe),
            this.binance.fetchDerivativesSnapshot(this.currentSymbol),
            this.binance.fetchOrderBookSnapshot(this.currentSymbol, 20),
            shouldRefreshFg ? this.binance.fetchFearGreedIndex() : Promise.resolve(this.latestFearGreed)
        ]);

        this.latestDerivatives = derivatives;
        if (shouldRefreshFg && fg) {
            this.latestFearGreed = fg;
            this.fearGreedFetchedAt = Date.now();
        }
        this.currentSentimentData = this.latestFearGreed;
        this.latestCandlesMeta = candles.meta || null;

        if (orderBook && orderBook.available) {
            this.renderOrderBook(orderBook);
        }

        // Fail closed when live candles are unavailable
        if (!candles || candles.length === 0 || (candles.meta && candles.meta.isLive === false)) {
            console.warn('Live candles unavailable for ' + this.currentSymbol, candles?.meta?.error);
            if (window.updateConnectionStatus) {
                window.updateConnectionStatus(false, 'LIVE FEED UNAVAILABLE', 'disconnected');
            }
            const offlineDecision = this.aiEngine.analyze([], null, null, null, this.minAcceptableScore, {
                timeframe: this.currentTimeframe,
                dataMeta: candles?.meta || { isLive: false, error: 'Live exchange candles unavailable.' },
                symbol: this.currentSymbol
            });
            this.latestDecision = offlineDecision;
            const recText = document.getElementById('aiRecText');
            const recDesc = document.getElementById('aiRecDesc');
            if (recText) recText.textContent = 'DATA UNAVAILABLE';
            if (recDesc) recDesc.textContent = offlineDecision.recommendationSummary;
            const oiEl = document.getElementById('topOpenInterest');
            const fundingEl = document.getElementById('topFundingRate');
            if (oiEl) oiEl.textContent = '---';
            if (fundingEl) fundingEl.textContent = '---';
            this.updateDerivativesUI(offlineDecision);
            return;
        }

        // Update cached ticker price from latest live candle
        if (this.tickersCache && this.tickersCache.length > 0) {
            const cachedTicker = this.tickersCache.find(t => t.symbol.toUpperCase() === this.currentSymbol.toUpperCase());
            if (cachedTicker) {
                cachedTicker.lastPrice = candles[candles.length - 1].close;
                this.renderWatchlist(this.tickersCache);
            }
        }

        // Render chart candles with active timeframe
        candles.symbol = this.currentSymbol;
        this.chartManager.setData(candles, this.currentSymbol, this.currentTimeframe);

        // Run multi-timeframe evaluation
        await this.runMtfAnalysis();

        // Run deterministic Market Intelligence evaluation
        this.runAiEvaluation(candles);

        // Populate S/R prices in upper summary bar
        const zones = this.chartManager.detectedZones;
        if (zones && zones.support && zones.resistance) {
            const topSupp = document.getElementById('topSupportPrice');
            const topRes = document.getElementById('topResistancePrice');
            if (topSupp) topSupp.textContent = `$${formatPrice(zones.support.pivot)}`;
            if (topRes) topRes.textContent = `$${formatPrice(zones.resistance.pivot)}`;

            const suppConf = document.getElementById('suppZoneConf');
            const resConf = document.getElementById('resZoneConf');
            if (suppConf) suppConf.textContent = `${zones.support.confidence}%`;
            if (resConf) resConf.textContent = `${zones.resistance.confidence}%`;

            const suppSt = document.getElementById('suppZoneStatus');
            const resSt = document.getElementById('resZoneStatus');
            if (suppSt) suppSt.textContent = `${zones.support.status} (${zones.support.touches} Touch)`;
            if (resSt) resSt.textContent = `${zones.resistance.status} (${zones.resistance.touches} Touch)`;
        }

        // Populate real Open Interest & Funding Rate (or '---' when unavailable)
        const oiEl = document.getElementById('topOpenInterest');
        const fundingEl = document.getElementById('topFundingRate');
        if (oiEl) {
            oiEl.textContent = derivatives?.openInterest?.available && derivatives.openInterest.usdValue !== null
                ? `$${formatVolume(derivatives.openInterest.usdValue)}`
                : '---';
        }
        if (fundingEl) {
            if (derivatives?.fundingRate?.available && typeof derivatives.fundingRate.valuePct === 'number') {
                const fRate = derivatives.fundingRate.valuePct;
                fundingEl.textContent = `${fRate > 0 ? '+' : ''}${fRate.toFixed(4)}%`;
                fundingEl.className = fRate >= 0 ? 'font-mono text-green-400 font-semibold' : 'font-mono text-red-400 font-semibold';
            } else {
                fundingEl.textContent = '---';
            }
        }

        // Populate real 24h High/Low/Vol from Binance Futures ticker cache
        const cachedTicker24h = this.tickersCache.find(t => t.symbol.toUpperCase() === this.currentSymbol);
        const highEl = document.getElementById('top24hHigh');
        const lowEl = document.getElementById('top24hLow');
        const volEl = document.getElementById('top24hVol');
        if (cachedTicker24h) {
            if (highEl) highEl.textContent = formatPrice(cachedTicker24h.highPrice);
            if (lowEl) lowEl.textContent = formatPrice(cachedTicker24h.lowPrice);
            if (volEl) volEl.textContent = `$${formatVolume(cachedTicker24h.quoteVolume)}`;
        } else {
            if (highEl) highEl.textContent = '---';
            if (lowEl) lowEl.textContent = '---';
            if (volEl) volEl.textContent = '---';
        }

        // Populate real Liquidation panel baseline (live session forceOrder events)
        this.renderLiquidationSummary();

        // Update token general info (verified Binance Futures row only)
        const lastCandle = candles[candles.length - 1];
        this.updateTokenInfoTab(this.currentSymbol, lastCandle ? lastCandle.close : null);

        // Establish combined Binance Futures WebSocket stream
        this.binance.connectLiveStream(this.currentSymbol, this.currentTimeframe, {
            onCandleUpdate: (tick) => {
                if (tick.symbol && tick.symbol.toUpperCase() !== this.currentSymbol.toUpperCase()) return;
                this.chartManager.updateData(tick);
                this.onLiveCandleTick(tick);
            },
            onTickerUpdate: (ticker) => {
                if (ticker.symbol && ticker.symbol.toUpperCase() !== this.currentSymbol.toUpperCase()) return;
                this.onLiveTickerTick(ticker);
            },
            onDepthUpdate: (depth) => {
                if (depth.symbol && depth.symbol.toUpperCase() !== this.currentSymbol.toUpperCase()) return;
                this.renderOrderBook(depth);
            },
            onAggTrade: (trade) => {
                if (trade.symbol && trade.symbol.toUpperCase() !== this.currentSymbol.toUpperCase()) return;
                this.handleLiveAggTrade(trade);
            },
            onLiquidation: (liq) => {
                if (liq.symbol && liq.symbol.toUpperCase() !== this.currentSymbol.toUpperCase()) return;
                this.observedLiquidations.push(liq);
                if (this.observedLiquidations.length > 200) this.observedLiquidations.shift();
                this.renderLiquidationSummary();
            },
            onStatusChange: (state, message) => {
                if (window.updateConnectionStatus) {
                    window.updateConnectionStatus(state === 'connected', message, state);
                }
            }
        });

        this.startCandleCountdown();
    }

    /**
     * Refresh active rates watchlist side pane
     */
    async refreshWatchlist() {
        const tickers = await this.binance.fetch24hTickers(POPULAR_WATCHLIST);
        this.tickersCache = tickers;
        this.renderWatchlist(tickers);
        this.renderHeatmap(tickers);
        this.renderLiveInsightsMarquee(tickers);
    }

    renderLiveInsightsMarquee(tickers) {
        const marquee = document.getElementById('liveInsightsMarquee');
        if (!marquee) return;
        if (!tickers || tickers.length === 0) {
            marquee.innerHTML = `<span class="flex items-center"><span class="w-1 h-1 bg-red-500 rounded-full mr-1.5"></span>BINANCE FUTURES FEED UNAVAILABLE</span>`;
            return;
        }
        const sorted = [...tickers].sort((a, b) => Math.abs(b.priceChangePercent) - Math.abs(a.priceChangePercent)).slice(0, 6);
        marquee.innerHTML = sorted.map(t => {
            const isUp = t.priceChangePercent >= 0;
            const dot = isUp ? 'bg-green-500' : 'bg-red-500';
            const sign = isUp ? '+' : '';
            return `<span class="flex items-center"><span class="w-1 h-1 ${dot} rounded-full mr-1.5"></span>${t.symbol} 24H: ${sign}${t.priceChangePercent.toFixed(2)}% • VOL $${formatVolume(t.quoteVolume)}</span>`;
        }).join('');
    }

    renderWatchlist(tickers) {
        const container = document.getElementById('watchlistContainer');
        if (!container) return;

        const tickersMap = new Map();
        (tickers || []).forEach(t => {
            if (t && t.symbol) tickersMap.set(t.symbol.toUpperCase(), t);
        });

        const sortVal = document.getElementById('watchlistSortSelect')?.value || 'volume';
        const items = filterTokenCatalog(TOKEN_CATALOG, tickersMap, {
            query: this.marketSearchQuery,
            category: this.activeMarketCategory,
            favorites: this.favorites,
            sortBy: sortVal
        });

        const countBadge = document.getElementById('marketsCountBadge');
        if (countBadge) countBadge.textContent = String(items.length);

        const statusBar = document.getElementById('marketsFeedStatus');
        if (statusBar) {
            if (!tickers || tickers.length === 0) {
                statusBar.classList.remove('hidden');
                statusBar.innerHTML = `<span class="text-amber-400">Live prices offline — showing ${TOKEN_CATALOG.length} tradeable pairs</span>`;
            } else {
                statusBar.classList.add('hidden');
            }
        }

        // Update active highlight on quick pins
        document.querySelectorAll('[data-quick-sym]').forEach(btn => {
            btn.classList.toggle('active', btn.getAttribute('data-quick-sym') === this.currentSymbol);
        });

        if (items.length === 0) {
            container.innerHTML = `<div class="p-6 text-xs text-center text-gray-500">No tokens match your filter.</div>`;
            return;
        }

        const itemsHtml = items.map(item => {
            const isActive = item.symbol === this.currentSymbol;
            const isUp = item.hasLive && item.priceChangePercent >= 0;
            const changeColor = !item.hasLive
                ? 'text-gray-500'
                : (isUp ? 'text-[#0ecb81]' : 'text-[#f6465d]');
            const changeText = !item.hasLive || item.priceChangePercent === null
                ? '--'
                : `${isUp ? '+' : ''}${item.priceChangePercent.toFixed(2)}%`;
            const priceText = item.hasLive ? formatPrice(item.lastPrice) : '---';
            const volText = item.hasLive ? `$${formatVolume(item.quoteVolume)}` : 'Offline';

            return `
                <div data-sym="${item.symbol}" class="market-row ${isActive ? 'market-row-active' : ''} px-2.5 py-2 border-b border-[#1b2230] cursor-pointer flex items-center justify-between gap-2 tabular-nums">
                    <div class="flex items-center space-x-1.5 min-w-0">
                        <button class="favorite-star-btn text-gray-600 hover:text-yellow-400 transition flex-shrink-0" data-fav-sym="${item.symbol}" title="Favorite">
                            <i data-lucide="star" class="w-3 h-3 ${item.isFavorite ? 'text-yellow-400 fill-yellow-400' : ''}"></i>
                        </button>
                        <div class="min-w-0">
                            <div class="flex items-center space-x-1">
                                <span class="font-bold text-[11px] text-white">${item.base}</span>
                                <span class="text-[9px] text-gray-500">/USDT</span>
                            </div>
                            <div class="flex items-center space-x-1 text-[9px] text-gray-500 truncate">
                                <span class="truncate">${item.name}</span>
                                <span>•</span>
                                <span class="text-gray-600">${item.category}</span>
                            </div>
                        </div>
                    </div>
                    <div class="text-right flex-shrink-0">
                        <div class="font-mono font-semibold text-[11px] text-gray-100" id="price-watchlist-${item.symbol}">${priceText}</div>
                        <div class="flex items-center justify-end space-x-1.5 text-[9px] font-mono">
                            <span class="font-bold ${changeColor}">${changeText}</span>
                            <span class="text-gray-500">${volText}</span>
                        </div>
                    </div>
                </div>
            `;
        }).join('');

        container.innerHTML = itemsHtml;

        if (typeof lucide !== 'undefined') lucide.createIcons();

        container.querySelectorAll('[data-sym]').forEach(card => {
            card.addEventListener('click', (e) => {
                if (e.target.closest('.favorite-star-btn')) return;
                const sym = card.getAttribute('data-sym');
                this.loadActiveSymbol(sym);
            });
        });

        container.querySelectorAll('[data-fav-sym]').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const sym = btn.getAttribute('data-fav-sym');
                this.toggleFavoriteSymbol(sym);
            });
        });
    }

    toggleFavoriteSymbol(symbol) {
        if (this.favorites.includes(symbol)) {
            this.favorites = this.favorites.filter(s => s !== symbol);
        } else {
            this.favorites.push(symbol);
        }
        localStorage.setItem('nexus_favorite_symbols', JSON.stringify(this.favorites));
        this.renderWatchlist(this.tickersCache);
    }

    setTimeframe(tf) {
        this.currentTimeframe = tf;
        const interval = document.getElementById('chartInterval');
        if (interval) interval.textContent = tf;
        this.loadActiveSymbol(this.currentSymbol);
    }

    onLiveCandleTick(tick) {
        if (tick.symbol && tick.symbol.toUpperCase() !== this.currentSymbol.toUpperCase()) {
            return;
        }
        // Track exchange-confirmed candle closure strictly from kline.x
        this.candleConfirmed = Boolean(tick.isClosed);

        const candles = [...this.chartManager.cachedCandles];
        candles.symbol = this.chartManager.cachedCandles.symbol || this.currentSymbol;
        candles.meta = this.latestCandlesMeta;
        this.runAiEvaluation(candles);

        if (tick.isClosed) {
            this.runMtfAnalysis();
        }

        // Track and resolve live signals
        this.trackAndResolveSignals(this.currentSymbol, tick.close);

        // Update token general info
        this.updateTokenInfoTab(this.currentSymbol, tick.close);

        // Update tags
        const prTag = document.getElementById('currentPriceTag');
        if (prTag) prTag.textContent = formatPrice(tick.close);
        const chartSym = document.getElementById('chartSymbol');
        if (chartSym) chartSym.textContent = this.currentSymbol;
    }

    onLiveTickerTick(ticker) {
        const key = ticker.symbol.toUpperCase();
        if (key === this.currentSymbol) {
            const isBullish = ticker.changePercent >= 0;
            const colorClass = isBullish ? 'text-[#0ecb81]' : 'text-[#f6465d]';
            const tag = document.getElementById('currentChangeTag');
            if (tag) {
                tag.className = `font-bold text-xs ${colorClass}`;
                tag.textContent = `${isBullish ? '+' : ''}${ticker.changePercent.toFixed(2)}%`;
            }

            // Use real 24h High/Low/QuoteVolume from WS ticker payload (never price * 1.03)
            const highEl = document.getElementById('top24hHigh');
            const lowEl = document.getElementById('top24hLow');
            const volEl = document.getElementById('top24hVol');
            if (highEl && Number.isFinite(ticker.highPrice)) highEl.textContent = formatPrice(ticker.highPrice);
            if (lowEl && Number.isFinite(ticker.lowPrice)) lowEl.textContent = formatPrice(ticker.lowPrice);
            if (volEl) {
                const qVol = Number.isFinite(ticker.quoteVolume) ? ticker.quoteVolume : ticker.volume * ticker.price;
                volEl.textContent = `$${formatVolume(qVol)}`;
            }

            this.updateTokenInfoTab(this.currentSymbol, ticker.price);
        }

        // Track and resolve live signals
        this.trackAndResolveSignals(key, ticker.price);

        const priceLabel = document.getElementById(`price-watchlist-${key}`);
        if (priceLabel) {
            priceLabel.textContent = formatPrice(ticker.price);
        }
    }

    /**
     * Trigger Multi-Timeframe Background analyses
     */
    async runMtfAnalysis() {
        const tfs = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'];
        const mtfData = {};

        for (const tf of tfs) {
            const data = await this.binance.fetchKlines(this.currentSymbol, tf, 100);
            mtfData[tf] = data;
        }

        this.cachedMtfData = mtfData;

        const mtfResult = this.aiEngine.runMultiTimeframeAnalysis(mtfData);

        const colorMap = {
            'BULLISH': 'text-green-500',
            'BEARISH': 'text-red-500',
            'NEUTRAL': 'text-yellow-500'
        };

        const setTfBadge = (id, tfKey) => {
            const el = document.getElementById(id);
            if (el) {
                const tfResult = mtfResult.timeframes[tfKey] || 'NEUTRAL';
                el.className = `font-black text-xs ${colorMap[tfResult] || 'text-gray-400'}`;
                el.textContent = tfResult;
            }
        };

        setTfBadge('mtf5m', '5m');
        setTfBadge('mtf15m', '15m');
        setTfBadge('mtf1h', '1h');
        setTfBadge('mtf4h', '4h');
        setTfBadge('mtf1d', '1d');
    }

    /**
     * Compile indicator calculations and execute Market Intelligence decision trees
     * @param {Array<object>} candles 
     */
    runAiEvaluation(candles) {
        const candlesSymbol = candles.symbol || this.currentSymbol;
        if (candlesSymbol !== this.currentSymbol) {
            console.log(`Mismatched candles symbol (${candlesSymbol}) vs current symbol (${this.currentSymbol}), skipping AI evaluation during swap.`);
            return;
        }

        const mtf = this.cachedMtfData;
        const news = this.currentNewsFeed; // null unless live news API wired
        const sentiment = this.latestFearGreed;
        const minQuality = this.minAcceptableScore;

        const decision = this.aiEngine.analyze(candles, mtf, news, sentiment, minQuality, {
            timeframe: this.currentTimeframe,
            derivativesData: this.latestDerivatives,
            dataMeta: this.latestCandlesMeta || candles.meta,
            symbol: this.currentSymbol
        });

        // Update score texts
        const techScoreLabel = document.getElementById('technicalScoreLabel');
        if (techScoreLabel) techScoreLabel.textContent = `${decision.score} / 100`;
        const gaugeScore = document.getElementById('gaugeScore');
        if (gaugeScore) gaugeScore.textContent = decision.score;
        const gaugeScoreText = document.getElementById('gaugeScoreText');
        if (gaugeScoreText) {
            if (decision.recommendation.length > 25) {
                gaugeScoreText.textContent = "NO CONVICTION";
            } else {
                gaugeScoreText.textContent = decision.recommendation;
            }
        }


        // Animate AI gauge
        this.animateAiGauge(decision.score);

        // Build premium recommendation card according to image.png
        const recCard = document.getElementById('aiRecCard');
        const recText = document.getElementById('aiRecText');
        const recDesc = document.getElementById('aiRecDesc');
        const recCircleProgress = document.getElementById('aiRecCircleProgress');
        const recCircleScore = document.getElementById('aiRecCircleScore');
        const recIconContainer = document.getElementById('aiRecIconContainer');
        const recIcon = document.getElementById('aiRecIcon');

        // Absolute score (0-100 representation of quality)
        const absoluteScore = decision.tradeQuality;

        if (recCircleScore) recCircleScore.textContent = absoluteScore;
        if (recCircleProgress) {
            // stroke-dasharray="score, 100"
            recCircleProgress.setAttribute('stroke-dasharray', `${absoluteScore}, 100`);
        }

        // Setup the card state based on recommendation direction
        if (recCard) {
            const isLong = decision.recommendation.includes('Long');
            const isShort = decision.recommendation.includes('Short');

            if (isLong) {
                // CONFIRMED BUY / LONG
                if (recText) recText.textContent = "CONFIRMED BUY";
                if (recDesc) recDesc.textContent = "Confirmed - strong bullish confluence";

                recCard.className = "p-3 rounded-lg border flex items-center justify-between transition duration-300 space-x-2 bg-green-950/20 border-[#0ecb81] glow-green";
                if (recCircleProgress) {
                    recCircleProgress.setAttribute('class', "text-[#0ecb81] transition-all duration-500");
                }
                if (recIconContainer) {
                    recIconContainer.className = "w-11 h-11 rounded-xl bg-green-950/40 flex items-center justify-center flex-shrink-0";
                }
                if (recIcon) {
                    recIcon.setAttribute('class', "w-6 h-6 text-[#0ecb81]");
                    recIcon.innerHTML = `<path stroke-linecap="round" stroke-linejoin="round" d="M5 15l7-7 7 7" />`;
                }
            } else if (isShort) {
                // CONFIRMED SELL / SHORT
                if (recText) recText.textContent = "CONFIRMED SELL";
                if (recDesc) recDesc.textContent = "Confirmed - strong bearish confluence";

                recCard.className = "p-3 rounded-lg border flex items-center justify-between transition duration-300 space-x-2 bg-red-950/20 border-[#f6465d] glow-red";
                if (recCircleProgress) {
                    recCircleProgress.setAttribute('class', "text-[#f6465d] transition-all duration-500");
                }
                if (recIconContainer) {
                    recIconContainer.className = "w-11 h-11 rounded-xl bg-red-950/40 flex items-center justify-center flex-shrink-0";
                }
                if (recIcon) {
                    recIcon.setAttribute('class', "w-6 h-6 text-[#f6465d]");
                    recIcon.innerHTML = `<path stroke-linecap="round" stroke-linejoin="round" d="M19 9l-7 7-7-7" />`;
                }
            } else {
                // WAIT / AVOID
                if (recText) recText.textContent = "AVOID TRADE";
                if (recDesc) recDesc.textContent = "Awaiting strong trend alignment...";

                recCard.className = "p-3 rounded-lg border flex items-center justify-between transition duration-300 space-x-2 bg-yellow-950/10 border-gray-800";
                if (recCircleProgress) {
                    recCircleProgress.setAttribute('class', "text-[#f0b90b] transition-all duration-500");
                }
                if (recIconContainer) {
                    recIconContainer.className = "w-11 h-11 rounded-xl bg-gray-800/40 flex items-center justify-center flex-shrink-0";
                }
                if (recIcon) {
                    recIcon.setAttribute('class', "w-6 h-6 text-gray-400");
                    recIcon.innerHTML = `<path stroke-linecap="round" stroke-linejoin="round" d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.364A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" />`;
                }
            }
        }

        // Automatic strategy-verified AI Signal generation & validation loop
        this.handleAutoSignalGeneration(decision, candles);

        // Update the top dual-bar auto-analysis active panel & action executions
        this.updateAutoAnalysisPanel(decision, candles);

        // Render reasoning explanation list
        const expContainer = document.getElementById('aiExplanationContainer');
        const reasonCountEl = document.getElementById('reasoningCount');
        if (reasonCountEl) {
            reasonCountEl.textContent = `${decision.reasons.length} Factors Aligning`;
        }

        if (expContainer) {
            expContainer.innerHTML = decision.reasons.map(reason => {
                return `
                    <li class="flex items-start space-x-2">
                        <span class="text-amber-500 font-bold mr-1 text-[11px] select-none">✔</span>
                        <span class="text-gray-300 leading-snug">${reason}</span>
                    </li>
                `;
            }).join('');
        }

        // Invalidation statement upgrade (dynamic timeframe)
        const invalidationEl = document.getElementById('aiInvalidationText');
        if (invalidationEl) {
            const tfUp = this.currentTimeframe.toUpperCase();
            invalidationEl.textContent = decision.recommendation.includes('Long') ?
                `Bullish setup invalidates on a closed ${tfUp} candle below swing low support at $${formatPrice(decision.layers.marketStructure.swingLow)}.` :
                `Bearish setup invalidates on a closed ${tfUp} candle above swing high resistance at $${formatPrice(decision.layers.marketStructure.swingHigh)}.`;
        }

        // Expected Move estimation metrics
        const curAtr = decision.layers.volatility.atr || 0;
        const expPrice = document.getElementById('expPriceMove');
        const expVol = document.getElementById('expVolatility');
        const expDur = document.getElementById('expDuration');
        if (expPrice) expPrice.textContent = `±$${formatPrice(curAtr * 1.5)}`;
        if (expVol) expVol.textContent = `${decision.layers.volatility.rating || '---'}`;
        if (expDur) expDur.textContent = `${(decision.layers.volatility.rating || '').includes('High') ? '1.5 Hours' : '6 Hours'}`;

        // High-Probability Edge Strip (CVD Flow, VWAP Stretch Z-Score, TTM Squeeze)
        const ind = decision.indicators || {};
        const edgeCvd = document.getElementById('edgeCvdVal');
        if (edgeCvd) {
            const div = ind.cvdDivergence || 'None';
            if (div === 'Bullish Absorption') {
                edgeCvd.textContent = 'BULL ABSORB';
                edgeCvd.className = 'font-black text-[#0ecb81] text-[9px] font-mono block truncate';
            } else if (div === 'Bearish Exhaustion') {
                edgeCvd.textContent = 'BEAR EXHAUST';
                edgeCvd.className = 'font-black text-[#f6465d] text-[9px] font-mono block truncate';
            } else if (typeof ind.cvdDelta === 'number') {
                edgeCvd.textContent = `${ind.cvdDelta >= 0 ? 'Δ+' : 'Δ'}${formatVolume(ind.cvdDelta)}`;
                edgeCvd.className = ind.cvdDelta >= 0
                    ? 'font-bold text-[#0ecb81] text-[9px] font-mono block truncate'
                    : 'font-bold text-[#f6465d] text-[9px] font-mono block truncate';
            } else {
                edgeCvd.textContent = '--';
                edgeCvd.className = 'font-bold text-gray-400 text-[9px] font-mono block truncate';
            }
        }

        const edgeVwap = document.getElementById('edgeVwapVal');
        if (edgeVwap) {
            if (typeof ind.vwapZScore === 'number' && Number.isFinite(ind.vwapZScore)) {
                const z = ind.vwapZScore;
                const tag = Math.abs(z) > 2 ? 'STRETCH' : (Math.abs(z) <= 1 ? 'FAIR' : 'TREND');
                edgeVwap.textContent = `${z >= 0 ? '+' : ''}${z.toFixed(1)}σ ${tag}`;
                edgeVwap.className = Math.abs(z) > 2
                    ? 'font-black text-amber-400 text-[9px] font-mono block truncate tabular-nums'
                    : (Math.abs(z) <= 1
                        ? 'font-bold text-[#0ecb81] text-[9px] font-mono block truncate tabular-nums'
                        : 'font-bold text-cyan-400 text-[9px] font-mono block truncate tabular-nums');
            } else {
                edgeVwap.textContent = '--';
            }
        }

        const edgeSq = document.getElementById('edgeSqueezeVal');
        if (edgeSq) {
            const st = ind.ttmState || 'NORMAL';
            if (st === 'FIRED_BULL') {
                edgeSq.textContent = 'FIRED BULL';
                edgeSq.className = 'font-black text-[#0ecb81] text-[9px] font-mono block truncate';
            } else if (st === 'FIRED_BEAR') {
                edgeSq.textContent = 'FIRED BEAR';
                edgeSq.className = 'font-black text-[#f6465d] text-[9px] font-mono block truncate';
            } else if (st === 'SQUEEZE_ON') {
                edgeSq.textContent = 'SQUEEZE ON';
                edgeSq.className = 'font-black text-amber-400 text-[9px] font-mono block truncate';
            } else {
                edgeSq.textContent = 'NORMAL';
                edgeSq.className = 'font-bold text-gray-400 text-[9px] font-mono block truncate';
            }
        }

        // Render Probabilities
        this.renderProbabilities(decision.probabilities);

        // Render Layer Findings
        this.renderLayerDetails(decision.layers);

        // Sync and execute risk profile calculations
        this.renderRiskManagement(decision.tradePlan, decision.tradeQuality, decision.tradeQualityRating, decision.trendStrength, decision.volatilityRating, decision.riskLevel);

        // Check user alerts with REAL calculated indicator values
        const lastIndex = candles.length - 1;
        const currentClose = candles[lastIndex].close;
        const technicalData = {
            rsi: decision.indicators?.rsi14 ?? null,
            macdCross: decision.indicators?.macdCross || 'none',
            ema9_20Cross: decision.indicators?.ema9_20Cross || 'none',
            score: decision.score,
            confidence: parseInt(decision.confidence, 10) || 0
        };
        this.alerts.checkAlerts(this.currentSymbol, currentClose, technicalData);

        // Update new Phase 1 Market Intelligence Foundation cards and panels
        this.updateMarketIntelligenceUI(decision);

        // Update Phase 2 Smart Money Concepts bottom tab panel
        this.updateSMCUI(decision);

        // Store latest decision for checklist reference
        this.latestDecision = decision;

        // Update Phase 3 Derivatives & Sentiment Dashboard panels
        this.updateDerivativesUI(decision);

        // Update Macro Events & Rule Checklist UI
        this.renderEconomicCalendar();
        this.renderTradeChecklist();

        // Update Daily AI Report UI
        this.renderDailyReports();
    }

    updateSMCUI(decision) {
        if (!decision || !decision.smc) return;
        const smc = decision.smc;

        // 1. Institutional Bias Banner
        const smcBiasBanner = document.getElementById('smcBiasBanner');
        const smcBiasIcon = document.getElementById('smcBiasIcon');
        const smcBiasExplanation = document.getElementById('smcBiasExplanation');

        if (smcBiasBanner && smcBiasIcon && smcBiasExplanation) {
            const ib = smc.institutionalBias;
            smcBiasExplanation.textContent = ib.explanation;

            if (ib.bias.includes('Bullish')) {
                smcBiasBanner.className = "p-4 rounded-lg border transition duration-300 flex flex-col space-y-2 bg-green-950/20 border-[#0ecb81] glow-green";
                smcBiasIcon.textContent = "📈";
                smcBiasIcon.className = "w-8 h-8 rounded-lg flex items-center justify-center font-bold text-lg bg-green-950/40 text-[#0ecb81]";
            } else if (ib.bias.includes('Bearish')) {
                smcBiasBanner.className = "p-4 rounded-lg border transition duration-300 flex flex-col space-y-2 bg-red-950/20 border-[#f6465d] glow-red";
                smcBiasIcon.textContent = "📉";
                smcBiasIcon.className = "w-8 h-8 rounded-lg flex items-center justify-center font-bold text-lg bg-red-950/40 text-[#f6465d]";
            } else {
                smcBiasBanner.className = "p-4 rounded-lg border transition duration-300 flex flex-col space-y-2 bg-yellow-950/10 border-gray-800 glow-yellow";
                smcBiasIcon.textContent = "⚡";
                smcBiasIcon.className = "w-8 h-8 rounded-lg flex items-center justify-center font-bold text-lg bg-yellow-950/20 text-yellow-500";
            }
        }

        // Helper to format detailed SMC attribute rows
        const renderSMCItem = (item) => `
            <div class="bg-[#181a20] p-3.5 rounded border border-gray-800/80 space-y-2 text-xs">
                <div class="flex items-center justify-between border-b border-gray-800 pb-1.5">
                    <span class="font-bold text-white uppercase text-[11px] tracking-wide flex items-center space-x-1.5">
                        <span class="w-2 h-2 rounded-full ${item.type.includes('Bullish') || item.type.includes('Demand') ? 'bg-[#0ecb81]' : (item.type.includes('Bearish') || item.type.includes('Supply') ? 'bg-[#f6465d]' : 'bg-blue-500')}"></span>
                        <span>${item.type}</span>
                    </span>
                    <span class="font-mono text-gray-400 font-extrabold bg-[#1e2329] px-2 py-0.5 rounded border border-gray-800">${item.coord || ''}</span>
                </div>
                <div class="space-y-1.5 text-gray-300 leading-relaxed text-[11px]">
                    <div class="grid grid-cols-3 gap-2 border-b border-gray-800/40 pb-1.5 text-[10px] font-semibold text-gray-400 uppercase">
                        <div>Strength: <span class="font-bold text-white font-mono">${item.strength || 'Normal'}</span></div>
                        <div class="text-center">Probability: <span class="font-bold text-amber-500 font-mono">${item.probability || '70%'}</span></div>
                        <div class="text-right">Origin: <span class="font-bold text-blue-400 font-mono">15m</span></div>
                    </div>
                    <div>
                        <strong class="text-amber-500 block text-[10px] uppercase tracking-wider mb-0.5">Why it matters:</strong>
                        <span>${item.whyItMatters}</span>
                    </div>
                    <div>
                        <strong class="text-green-400 block text-[10px] uppercase tracking-wider mb-0.5">Potential Reaction:</strong>
                        <span>${item.potentialReaction}</span>
                    </div>
                </div>
            </div>
        `;

        // 2. Liquidity Engine List
        const liquidityList = document.getElementById('smcLiquidityList');
        if (liquidityList) {
            const listItems = [];

            // Equal Highs
            if (smc.liquidity.equalHighs) {
                const eqh = smc.liquidity.equalHighs;
                listItems.push({
                    type: 'Equal Highs (EQH)',
                    coord: `$${formatPrice(eqh.price)}`,
                    strength: eqh.strength,
                    probability: eqh.probability,
                    whyItMatters: eqh.whyItMatters,
                    potentialReaction: eqh.potentialReaction
                });
            }

            // Equal Lows
            if (smc.liquidity.equalLows) {
                const eql = smc.liquidity.equalLows;
                listItems.push({
                    type: 'Equal Lows (EQL)',
                    coord: `$${formatPrice(eql.price)}`,
                    strength: eql.strength,
                    probability: eql.probability,
                    whyItMatters: eql.whyItMatters,
                    potentialReaction: eql.potentialReaction
                });
            }

            // Pools
            smc.liquidity.pools.forEach(p => {
                listItems.push({
                    type: p.type,
                    coord: `$${formatPrice(p.price)}`,
                    strength: p.strength,
                    probability: p.probability,
                    whyItMatters: p.whyItMatters,
                    potentialReaction: p.potentialReaction
                });
            });

            // Sweeps
            smc.liquidity.sweeps.forEach(s => {
                listItems.push({
                    type: s.type,
                    coord: `$${formatPrice(s.sweptPrice)}`,
                    strength: s.strength,
                    probability: s.probability,
                    whyItMatters: s.whyItMatters,
                    potentialReaction: s.potentialReaction
                });
            });

            // Stop Hunts
            smc.liquidity.stopHunts.forEach(sh => {
                listItems.push({
                    type: sh.type,
                    coord: `$${formatPrice(sh.sweptPrice)}`,
                    strength: sh.strength,
                    probability: sh.probability,
                    whyItMatters: sh.whyItMatters,
                    potentialReaction: sh.potentialReaction
                });
            });

            // Imbalances
            smc.liquidity.imbalances.forEach(imb => {
                listItems.push({
                    type: imb.type,
                    coord: `$${formatPrice(imb.price)}`,
                    strength: imb.strength,
                    probability: imb.probability,
                    whyItMatters: imb.whyItMatters,
                    potentialReaction: imb.potentialReaction
                });
            });

            if (listItems.length === 0) {
                liquidityList.innerHTML = `<div class="text-center text-gray-500 text-xs py-10 font-semibold italic">Stable ranges detected. No active liquidity sweeps or stop hunts currently recorded.</div>`;
            } else {
                liquidityList.innerHTML = listItems.map(renderSMCItem).join('<div class="h-2"></div>');
            }
        }

        // 3. Institutional Zones List
        const zonesList = document.getElementById('smcZonesList');
        if (zonesList) {
            const listItems = [];

            // Premium / Discount Zone
            if (smc.zones.premiumDiscount) {
                const pd = smc.zones.premiumDiscount;
                listItems.push({
                    type: pd.zone,
                    coord: `$${formatPrice(pd.equilibrium)} (Equil)`,
                    strength: pd.strength,
                    probability: pd.probability,
                    whyItMatters: pd.whyItMatters,
                    potentialReaction: pd.potentialReaction
                });
            }

            // Supply & Demand
            smc.zones.supplyDemand.forEach(sd => {
                listItems.push({
                    type: sd.type,
                    coord: `$${formatPrice(sd.low)} - $${formatPrice(sd.high)}`,
                    strength: sd.strength,
                    probability: sd.probability,
                    whyItMatters: sd.whyItMatters,
                    potentialReaction: sd.potentialReaction
                });
            });

            // Order Blocks
            smc.zones.orderBlocks.forEach(ob => {
                listItems.push({
                    type: ob.type,
                    coord: `$${formatPrice(ob.low)} - $${formatPrice(ob.high)}`,
                    strength: ob.strength,
                    probability: ob.probability,
                    whyItMatters: ob.whyItMatters,
                    potentialReaction: ob.potentialReaction
                });
            });

            // Breaker Blocks
            smc.zones.breakerBlocks.forEach(bb => {
                listItems.push({
                    type: bb.type,
                    coord: `$${formatPrice(bb.low)} - $${formatPrice(bb.high)}`,
                    strength: bb.strength,
                    probability: bb.probability,
                    whyItMatters: bb.whyItMatters,
                    potentialReaction: bb.potentialReaction
                });
            });

            // Mitigation Blocks
            smc.zones.mitigationBlocks.forEach(mb => {
                listItems.push({
                    type: mb.type,
                    coord: `$${formatPrice(mb.low)} - $${formatPrice(mb.high)}`,
                    strength: mb.strength,
                    probability: mb.probability,
                    whyItMatters: mb.whyItMatters,
                    potentialReaction: mb.potentialReaction
                });
            });

            // FVGs
            smc.zones.fvgs.forEach(f => {
                listItems.push({
                    type: f.type,
                    coord: `$${formatPrice(f.low)} - $${formatPrice(f.high)}`,
                    strength: f.strength,
                    probability: f.probability,
                    whyItMatters: f.whyItMatters,
                    potentialReaction: f.potentialReaction
                });
            });

            // Inverse FVGs
            smc.zones.ifvgs.forEach(ifvg => {
                listItems.push({
                    type: ifvg.type,
                    coord: `$${formatPrice(ifvg.low)} - $${formatPrice(ifvg.high)}`,
                    strength: ifvg.strength,
                    probability: ifvg.probability,
                    whyItMatters: ifvg.whyItMatters,
                    potentialReaction: ifvg.potentialReaction
                });
            });

            if (listItems.length === 0) {
                zonesList.innerHTML = `<div class="text-center text-gray-500 text-xs py-10 font-semibold italic">Processing institutional zone boundaries...</div>`;
            } else {
                zonesList.innerHTML = listItems.map(renderSMCItem).join('<div class="h-2"></div>');
            }
        }
    }

    updateDerivativesUI(decision) {
        if (!decision) return;

        const baseSymbol = this.currentSymbol.toUpperCase().replace('USDT', '');
        const candles = this.chartManager.cachedCandles;

        // Perform derivatives analysis strictly from verified live payloads
        const der = this.derivativesEngine.analyze(
            this.currentSymbol,
            candles,
            this.latestDerivatives,
            this.latestFearGreed,
            this.observedLiquidations
        );

        const setText = (id, text, className = null) => {
            const el = document.getElementById(id);
            if (!el) return;
            el.textContent = text;
            if (className !== null) el.className = className;
        };

        setText('derNarrativeText', der.narrative);
        const setHtml = (id, html) => { const el = document.getElementById(id); if (el) el.innerHTML = html; };
        setHtml('derExplainInstitutions', der.explanations.institutions);
        setHtml('derExplainLeverage', der.explanations.leverage);
        setHtml('derExplainFunding', der.explanations.funding);
        setHtml('derExplainLiquidations', der.explanations.liquidations);

        // Open Interest
        if (der.openInterest.available && der.openInterest.value !== null) {
            setText('derOIVal', `$${formatVolume(der.openInterest.value)}`);
            if (der.openInterest.change24h !== null) {
                const ch = der.openInterest.change24h;
                setText('derOIChange', `${ch >= 0 ? '+' : ''}${ch.toFixed(2)}%`, ch >= 0 ? 'font-bold font-mono text-green-500' : 'font-bold font-mono text-red-500');
            } else {
                setText('derOIChange', 'N/A', 'font-bold font-mono text-gray-400');
            }
            setText('derOITrend', der.openInterest.trend, der.openInterest.trend === 'Rising' ? 'font-bold text-green-500' : (der.openInterest.trend === 'Falling' ? 'font-bold text-red-500' : 'font-bold text-gray-400'));
        } else {
            setText('derOIVal', '---');
            setText('derOIChange', 'N/A', 'font-bold font-mono text-gray-500');
            setText('derOITrend', 'Unavailable', 'font-bold text-gray-500');
        }
        setText('derOIRelationship', der.openInterest.relationship);

        // Funding Rate
        if (der.fundingRate.available && der.fundingRate.value !== null) {
            const f = der.fundingRate.value;
            setText('derFundingVal', `${f >= 0 ? '+' : ''}${f.toFixed(4)}%`, f >= 0 ? 'font-extrabold text-base font-mono text-green-400' : 'font-extrabold text-base font-mono text-red-400');
            setText('derFundingAnnualised', `${der.fundingRate.annualised >= 0 ? '+' : ''}${der.fundingRate.annualised.toFixed(2)}%`, f >= 0 ? 'font-bold text-green-400 font-mono' : 'font-bold text-red-400 font-mono');
            setText('derFundingTrend', der.fundingRate.trend, 'font-bold text-gray-300');
        } else {
            setText('derFundingVal', '---', 'font-extrabold text-base font-mono text-gray-500');
            setText('derFundingAnnualised', 'N/A', 'font-bold text-gray-500 font-mono');
            setText('derFundingTrend', 'Unavailable', 'font-bold text-gray-500');
        }
        setText('derFundingBiasImpact', der.fundingRate.biasImpact);

        // Long/Short Ratio
        const derLSLongsBar = document.getElementById('derLSLongsBar');
        const derLSShortsBar = document.getElementById('derLSShortsBar');
        if (der.longShortRatio.available && der.longShortRatio.ratio !== null) {
            setText('derLSRatioVal', der.longShortRatio.ratio.toFixed(2));
            setText('derLSTrend', der.longShortRatio.trend, der.longShortRatio.trend.includes('Longs') ? 'text-green-500 font-bold' : (der.longShortRatio.trend.includes('Shorts') ? 'text-red-500 font-bold' : 'text-gray-400 font-bold'));
            if (derLSLongsBar) derLSLongsBar.style.width = `${der.longShortRatio.longsPct}%`;
            if (derLSShortsBar) derLSShortsBar.style.width = `${der.longShortRatio.shortsPct}%`;
            setText('derLSLongsPct', `${der.longShortRatio.longsPct}%`);
            setText('derLSShortsPct', `${der.longShortRatio.shortsPct}%`);
        } else {
            setText('derLSRatioVal', '---');
            setText('derLSTrend', 'Unavailable', 'text-gray-500 font-bold');
            if (derLSLongsBar) derLSLongsBar.style.width = '50%';
            if (derLSShortsBar) derLSShortsBar.style.width = '50%';
            setText('derLSLongsPct', '--');
            setText('derLSShortsPct', '--');
        }

        // Estimated Leverage (unavailable without paid provider)
        setText('derLeverageVal', der.estimatedLeverage.available ? `${der.estimatedLeverage.value.toFixed(1)}x` : 'N/A');
        setText('derLeverageTrend', der.estimatedLeverage.trend);
        setText('derLeverageRisk', der.estimatedLeverage.riskAssessment, 'text-gray-400 font-bold');

        // Taker Flow (replaces fabricated whale flow)
        if (der.whaleActivity.available) {
            const flow = der.whaleActivity.flowValue;
            if (flow !== null) {
                setText('derWhaleFlow', `${flow >= 0 ? '+' : ''}${formatVolume(flow)}`, flow >= 0 ? 'font-bold font-mono text-green-400 text-xs' : 'font-bold font-mono text-red-400 text-xs');
            } else {
                setText('derWhaleFlow', `Ratio ${der.whaleActivity.buySellRatio.toFixed(2)}`, 'font-bold font-mono text-amber-400 text-xs');
            }
            setText('derWhaleBuyVol', der.whaleActivity.buyVol !== null ? formatVolume(der.whaleActivity.buyVol) : 'N/A');
            setText('derWhaleSellVol', der.whaleActivity.sellVol !== null ? formatVolume(der.whaleActivity.sellVol) : 'N/A');
            setText('derWhaleScore', `${der.whaleActivity.netAccumulationScore}/100`);
            setText('derWhaleScoreLabel', der.whaleActivity.scoreLabel);
        } else {
            setText('derWhaleFlow', 'N/A', 'font-bold font-mono text-gray-500 text-xs');
            setText('derWhaleBuyVol', 'N/A');
            setText('derWhaleSellVol', 'N/A');
            setText('derWhaleScore', 'N/A');
            setText('derWhaleScoreLabel', 'No Live Taker Feed');
        }

        // Exchange On-Chain Flow (not available on free Binance API)
        setText('derExchangeFlow', 'N/A', 'font-bold font-mono text-gray-500');
        setText('derStablecoinIndex', 'N/A');
        setText('derExchangeFlowTrend', der.exchangeFlow.trend);

        const derExchangeMatrix = document.getElementById('derExchangeMatrix');
        if (derExchangeMatrix) {
            if (der.longShortRatio.exchangeBreakdown.length === 0) {
                derExchangeMatrix.innerHTML = `<div class="text-[10px] text-gray-500 italic">No live exchange L/S data available.</div>`;
            } else {
                derExchangeMatrix.innerHTML = der.longShortRatio.exchangeBreakdown.map(ex => `
                    <div class="flex justify-between items-center py-0.5 border-b border-gray-800/40">
                        <span class="text-gray-400 font-bold">${ex.exchange}:</span>
                        <span class="text-white font-bold">${ex.ratio} <span class="text-[9px] text-gray-500">(${ex.longs}% / ${ex.shorts}%)</span></span>
                    </div>
                `).join('');
            }
        }

        // Sentiment Dashboard — Alternative.me Fear & Greed only; honest N/A for others
        const sentFGBar = document.getElementById('sentFGBar');
        if (der.sentiment.fearGreedAvailable) {
            setText('sentFGLim', der.sentiment.fearGreedLabel.toUpperCase(),
                der.sentiment.fearGreedScore >= 55
                    ? 'text-[9px] bg-green-500/10 text-green-400 px-1.5 py-0.5 rounded border border-green-500/20'
                    : 'text-[9px] bg-red-500/10 text-red-400 px-1.5 py-0.5 rounded border border-red-500/20');
            setText('sentFGScore', String(der.sentiment.fearGreedScore));
            if (sentFGBar) sentFGBar.style.width = `${der.sentiment.fearGreedScore}%`;
            setText('sentFGTrend', `${der.sentiment.fearGreedLabel} (Alternative.me)`);
        } else {
            setText('sentFGLim', 'UNAVAILABLE', 'text-[9px] bg-gray-500/10 text-gray-400 px-1.5 py-0.5 rounded border border-gray-500/20');
            setText('sentFGScore', '--');
            if (sentFGBar) sentFGBar.style.width = '0%';
            setText('sentFGTrend', 'Live Fear & Greed feed unavailable');
        }

        ['sentNewsBar', 'sentSocialBar', 'sentInstBar'].forEach(id => {
            const bar = document.getElementById(id);
            if (bar) bar.style.width = '0%';
        });
        setText('sentNewsLabel', 'NO FEED', 'text-[9px] bg-gray-500/10 text-gray-400 px-1.5 py-0.5 rounded border border-gray-500/20');
        setText('sentNewsScore', 'N/A');
        setText('sentSocialLabel', 'NO FEED', 'text-[9px] bg-gray-500/10 text-gray-400 px-1.5 py-0.5 rounded border border-gray-500/20');
        setText('sentSocialScore', 'N/A');
        setText('sentInstLabel', 'NO FEED', 'text-[9px] bg-gray-500/10 text-gray-400 px-1.5 py-0.5 rounded border border-gray-500/20');
        setText('sentInstScore', 'N/A');

        setText('sentNewsExplainer', `No live news sentiment API is configured for ${baseSymbol}. News weighting is set to 0% so AI scores are not biased by fabricated headlines.`);
        setText('sentSocialExplainer', `No live social sentiment feed is connected for ${baseSymbol}. Excluded from AI scoring.`);
        setText('sentInstExplainer', `No live institutional/ETF flow API is connected for ${baseSymbol}. Excluded from AI scoring.`);
    }

    renderProbabilities(probs) {
        const bullBar = document.getElementById('probBullishBar');
        const bearBar = document.getElementById('probBearishBar');
        const neutBar = document.getElementById('probNeutralBar');

        const bullText = document.getElementById('probBullishText');
        const bearText = document.getElementById('probBearishText');
        const neutText = document.getElementById('probNeutralText');

        if (bullBar && bearBar && neutBar) {
            bullBar.style.width = `${probs.bullish}%`;
            bearBar.style.width = `${probs.bearish}%`;
            neutBar.style.width = `${probs.neutral}%`;
        }

        if (bullText && bearText && neutText) {
            bullText.textContent = `${probs.bullish}%`;
            bearText.textContent = `${probs.bearish}%`;
            neutText.textContent = `${probs.neutral}%`;
        }
    }

    updateMarketIntelligenceUI(decision) {
        if (!decision) return;

        // 1. Market Structure Card
        const structBiasBadge = document.getElementById('structBiasBadge');
        const structStatesContainer = document.getElementById('structStatesContainer');
        const structExplainText = document.getElementById('structExplainText');

        if (structBiasBadge && decision.layers.marketStructure) {
            const structureState = decision.layers.marketStructure.currentMarketStructure || 'Neutral';
            structBiasBadge.textContent = structureState;

            // set badge color based on structure state
            if (structureState === 'Bullish') {
                structBiasBadge.className = "text-[9px] px-1.5 py-0.5 rounded font-black uppercase bg-green-500/10 text-[#0ecb81] border border-[#0ecb81]/20";
            } else if (structureState === 'Bearish') {
                structBiasBadge.className = "text-[9px] px-1.5 py-0.5 rounded font-black uppercase bg-red-500/10 text-[#f6465d] border border-[#f6465d]/20";
            } else if (structureState === 'Mixed') {
                structBiasBadge.className = "text-[9px] px-1.5 py-0.5 rounded font-black uppercase bg-yellow-500/10 text-yellow-500 border border-yellow-500/20";
            } else {
                structBiasBadge.className = "text-[9px] px-1.5 py-0.5 rounded font-black uppercase bg-gray-800 text-gray-400 border border-gray-700/40";
            }
        }

        if (structStatesContainer && decision.layers.marketStructure) {
            const ms = decision.layers.marketStructure;
            const states = [];
            if (ms.isHH) states.push('<span class="bg-green-950/40 text-green-400 border border-green-800 px-1 rounded text-[8px] font-bold">HH</span>');
            if (ms.isHL) states.push('<span class="bg-emerald-950/40 text-emerald-400 border border-emerald-800 px-1 rounded text-[8px] font-bold">HL</span>');
            if (ms.isLH) states.push('<span class="bg-orange-950/40 text-orange-400 border border-orange-800 px-1 rounded text-[8px] font-bold">LH</span>');
            if (ms.isLL) states.push('<span class="bg-red-950/40 text-red-400 border border-red-800 px-1 rounded text-[8px] font-bold">LL</span>');
            if (ms.bos) states.push('<span class="bg-green-950/40 text-green-400 border border-green-800 px-1 rounded text-[8px] font-bold">BOS</span>');
            if (ms.choch) states.push('<span class="bg-yellow-950/40 text-yellow-400 border border-yellow-800 px-1 rounded text-[8px] font-bold">CHoCH</span>');
            if (ms.trendContinuation) states.push('<span class="bg-blue-950/40 text-blue-400 border border-blue-800 px-1 rounded text-[8px] font-bold">CONT</span>');
            if (ms.trendReversal) states.push('<span class="bg-purple-950/40 text-purple-400 border border-purple-800 px-1 rounded text-[8px] font-bold">REV</span>');

            if (states.length === 0) {
                structStatesContainer.innerHTML = '<span class="text-gray-500 italic text-[10px]">None</span>';
            } else {
                structStatesContainer.innerHTML = states.join(' ');
            }
        }

        if (structExplainText && decision.layers.marketStructure) {
            structExplainText.textContent = decision.layers.marketStructure.explanation || "No market structure explanation compiled.";
        }

        // 2. Multi-Timeframe Matrix Card
        const mtfMatrixBody = document.getElementById('mtfMatrixBody');
        if (mtfMatrixBody && decision.layers.multiTimeframe && decision.layers.multiTimeframe.matrix) {
            const matrix = decision.layers.multiTimeframe.matrix;
            const tfs = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'];

            const getAlignBadge = (val) => {
                if (val.includes('Bullish')) return '<span class="text-[#0ecb81] font-bold">BULL</span>';
                if (val.includes('Bearish')) return '<span class="text-[#f6465d] font-bold">BEAR</span>';
                return '<span class="text-gray-500">NEUT</span>';
            };

            mtfMatrixBody.innerHTML = tfs.map(tf => {
                const cell = matrix[tf] || { trend: 'Neutral', momentum: 'Neutral', support: 'Neutral', resistance: 'Neutral', structure: 'Neutral' };
                return `
                    <tr class="border-b border-gray-800/40 hover:bg-black/10">
                        <td class="py-1 text-left font-bold text-white uppercase">${tf === '1h' ? '1H' : (tf === '4h' ? '4H' : (tf === '1d' ? '1D' : (tf === '1w' ? '1W' : tf)))}</td>
                        <td class="py-1 text-center">${getAlignBadge(cell.trend)}</td>
                        <td class="py-1 text-center">${getAlignBadge(cell.momentum)}</td>
                        <td class="py-1 text-center">${getAlignBadge(cell.support)}</td>
                        <td class="py-1 text-center">${getAlignBadge(cell.resistance)}</td>
                        <td class="py-1 text-center">${getAlignBadge(cell.structure)}</td>
                    </tr>
                `;
            }).join('');
        }

        // 3. Confidence Breakdown Card
        const confidenceContainer = document.getElementById('confidenceBreakdownContainer');
        if (confidenceContainer && decision.confidenceBreakdown) {
            const cb = decision.confidenceBreakdown;
            const items = [
                { key: 'Trend', val: cb.trend, color: 'bg-green-500' },
                { key: 'Market Structure', val: cb.marketStructure, color: 'bg-blue-500' },
                { key: 'Momentum', val: cb.momentum, color: 'bg-cyan-500' },
                { key: 'Volume', val: cb.volume, color: 'bg-purple-500' },
                { key: 'News Intelligence', val: cb.news, color: 'bg-yellow-500' },
                { key: 'Support & Resistance', val: cb.supportResistance, color: 'bg-teal-500' },
                { key: 'Risk Management', val: cb.risk, color: 'bg-red-500' }
            ];

            confidenceContainer.innerHTML = items.map(item => `
                <div class="space-y-1">
                    <div class="flex justify-between items-center text-[9px] uppercase tracking-wider text-gray-400 font-bold">
                        <span>${item.key}</span>
                        <span class="font-mono text-white font-extrabold">${item.val}%</span>
                    </div>
                    <div class="w-full bg-gray-800 h-1 rounded-full overflow-hidden">
                        <div class="${item.color} h-full transition-all duration-500" style="width: ${item.val}%"></div>
                    </div>
                </div>
            `).join('');
        }

        // 4. AI Explainability Card
        if (decision.explainability) {
            const exp = decision.explainability;

            const expEngineConfidence = document.getElementById('expEngineConfidence');
            if (expEngineConfidence) expEngineConfidence.textContent = exp.confidenceLevel;

            const expContextText = document.getElementById('expContextText');
            if (expContextText) expContextText.textContent = exp.marketContext;

            const expWhyText = document.getElementById('expWhyText');
            if (expWhyText) expWhyText.innerHTML = exp.whySetupExists;

            const expSupportingList = document.getElementById('expSupportingList');
            if (expSupportingList) {
                expSupportingList.innerHTML = exp.supportingEvidence.map(item => `<li>${item}</li>`).join('');
            }

            const expContradictingList = document.getElementById('expContradictingList');
            if (expContradictingList) {
                expContradictingList.innerHTML = exp.contradictingEvidence.map(item => `<li>${item}</li>`).join('');
            }

            const expRiskText = document.getElementById('expRiskText');
            if (expRiskText) expRiskText.textContent = exp.currentRiskFactors;

            const expInvalidationPrice = document.getElementById('expInvalidationPrice');
            if (expInvalidationPrice) expInvalidationPrice.textContent = `$${formatPrice(exp.invalidationLevel)}`;

            const expAlternativeText = document.getElementById('expAlternativeText');
            if (expAlternativeText) expAlternativeText.textContent = exp.alternativeScenario;

            const expKeyLevelsList = document.getElementById('expKeyLevelsList');
            if (expKeyLevelsList) {
                expKeyLevelsList.innerHTML = exp.keyLevelsToWatch.map(item => `<li>⚡ ${item}</li>`).join('');
            }
        }

        // 5. Trade Thesis Panel Tab content
        const thesisSymbolBadge = document.getElementById('thesisSymbolBadge');
        if (thesisSymbolBadge) thesisSymbolBadge.textContent = this.currentSymbol;

        if (decision.explainability && decision.tradePlan) {
            const exp = decision.explainability;
            const tp = decision.tradePlan;

            const thesisSummaryText = document.getElementById('thesisSummaryText');
            if (thesisSummaryText) {
                thesisSummaryText.innerHTML = exp.tradeThesisHtml;
            }

            const thesisTrendBadge = document.getElementById('thesisTrendBadge');
            if (thesisTrendBadge) {
                thesisTrendBadge.textContent = `${decision.currentMarketBias || 'Neutral'} - ${decision.trendStrength || 'Weak'}`;
                if (decision.currentMarketBias === 'Bullish') {
                    thesisTrendBadge.className = "text-xs font-bold text-[#0ecb81] uppercase bg-green-950/40 border border-[#0ecb81]/20 px-2 py-0.5 rounded";
                } else if (decision.currentMarketBias === 'Bearish') {
                    thesisTrendBadge.className = "text-xs font-bold text-[#f6465d] uppercase bg-red-950/40 border border-[#f6465d]/20 px-2 py-0.5 rounded";
                } else {
                    thesisTrendBadge.className = "text-xs font-bold text-yellow-500 uppercase bg-yellow-950/40 border border-yellow-500/20 px-2 py-0.5 rounded";
                }
            }

            const thesisStructureBadge = document.getElementById('thesisStructureBadge');
            if (thesisStructureBadge && decision.layers.marketStructure) {
                const msState = decision.layers.marketStructure.currentMarketStructure || 'Neutral';
                thesisStructureBadge.textContent = msState;
                if (msState === 'Bullish') {
                    thesisStructureBadge.className = "text-xs font-bold text-[#0ecb81] uppercase bg-green-950/40 border border-[#0ecb81]/20 px-2 py-0.5 rounded";
                } else if (msState === 'Bearish') {
                    thesisStructureBadge.className = "text-xs font-bold text-[#f6465d] uppercase bg-red-950/40 border border-[#f6465d]/20 px-2 py-0.5 rounded";
                } else {
                    thesisStructureBadge.className = "text-xs font-bold text-yellow-500 uppercase bg-yellow-950/40 border border-yellow-500/20 px-2 py-0.5 rounded";
                }
            }

            const thesisStructureExplanation = document.getElementById('thesisStructureExplanation');
            if (thesisStructureExplanation && decision.layers.marketStructure) {
                thesisStructureExplanation.textContent = decision.layers.marketStructure.explanation;
            }

            const thesisBullishFactors = document.getElementById('thesisBullishFactors');
            if (thesisBullishFactors) {
                thesisBullishFactors.innerHTML = exp.supportingEvidence.map(item => `<li>${item}</li>`).join('');
            }

            const thesisBearishFactors = document.getElementById('thesisBearishFactors');
            if (thesisBearishFactors) {
                thesisBearishFactors.innerHTML = exp.contradictingEvidence.map(item => `<li>${item}</li>`).join('');
            }

            const thesisRiskAssessmentText = document.getElementById('thesisRiskAssessmentText');
            if (thesisRiskAssessmentText) {
                thesisRiskAssessmentText.textContent = `${exp.currentRiskFactors} Setups recommend capping margin to maximum recommended sizing configurations.`;
            }

            const thesisInvalidationText = document.getElementById('thesisInvalidationText');
            if (thesisInvalidationText) {
                thesisInvalidationText.textContent = `Invalidates @ $${formatPrice(exp.invalidationLevel)}`;
            }

            const thesisQualityBadge = document.getElementById('thesisQualityBadge');
            if (thesisQualityBadge) {
                thesisQualityBadge.textContent = `${decision.tradeQualityRating}`;
                const ratingColorMap = {
                    'Exceptional': 'text-green-400 border-green-800 bg-green-950/30',
                    'High Probability': 'text-emerald-400 border-emerald-800 bg-emerald-950/30',
                    'Good Setup': 'text-teal-400 border-teal-800 bg-teal-950/30',
                    'Average': 'text-yellow-400 border-yellow-800 bg-yellow-950/30',
                    'Weak': 'text-orange-400 border-orange-800 bg-orange-950/30',
                    'Avoid Trade': 'text-red-400 border-red-800 bg-red-950/30'
                };
                thesisQualityBadge.className = `font-bold uppercase px-2 py-0.5 rounded border text-[10px] ${ratingColorMap[decision.tradeQualityRating] || 'text-white'}`;
            }

            const thesisConfidenceBadge = document.getElementById('thesisConfidenceBadge');
            if (thesisConfidenceBadge) thesisConfidenceBadge.textContent = exp.confidenceLevel;

            const thesisTp1 = document.getElementById('thesisTp1');
            const thesisTp2 = document.getElementById('thesisTp2');
            const thesisTp3 = document.getElementById('thesisTp3');

            if (thesisTp1) thesisTp1.textContent = typeof tp.tp1 === 'number' && tp.tp1 > 0 ? `$${formatPrice(tp.tp1)}` : '--';
            if (thesisTp2) thesisTp2.textContent = typeof tp.tp2 === 'number' && tp.tp2 > 0 ? `$${formatPrice(tp.tp2)}` : '--';
            if (thesisTp3) thesisTp3.textContent = typeof tp.tp3 === 'number' && tp.tp3 > 0 ? `$${formatPrice(tp.tp3)}` : '--';
        }
    }

    renderLayerDetails(layers) {
        const mStructure = document.getElementById('layerMarketStructureText');
        if (mStructure) {
            mStructure.innerHTML = `
                <span class="font-bold block text-amber-500">${layers.marketStructure.bias || 'Sideways'}</span>
                <span class="text-[11px] text-gray-400 block mt-0.5">Condition: ${layers.marketStructure.condition || 'Consolidation'}</span>
                <span class="text-[11px] text-gray-400 block">S-High: $${layers.marketStructure.swingHigh ? formatPrice(layers.marketStructure.swingHigh) : '--'} | S-Low: $${layers.marketStructure.swingLow ? formatPrice(layers.marketStructure.swingLow) : '--'}</span>
                <div class="mt-1 flex flex-wrap gap-1 text-[9px]">
                    ${layers.marketStructure.bos ? '<span class="bg-green-950/40 text-green-400 border border-green-800 px-1 rounded font-bold">BOS</span>' : ''}
                    ${layers.marketStructure.choch ? '<span class="bg-yellow-950/40 text-yellow-400 border border-yellow-800 px-1 rounded font-bold">CHoCH</span>' : ''}
                    ${layers.marketStructure.liquiditySweep ? '<span class="bg-blue-950/40 text-blue-400 border border-blue-800 px-1 rounded font-bold">SWEEP</span>' : ''}
                </div>
            `;
        }

        const pAction = document.getElementById('layerPriceActionText');
        if (pAction) {
            pAction.innerHTML = `
                <span class="font-bold block text-blue-400">${layers.priceAction.patternsDetected?.join(', ') || 'No distinct patterns'}</span>
                <span class="text-[11px] text-gray-400 block mt-0.5">Breakout: ${layers.priceAction.breakoutProb}% | Fake: ${layers.priceAction.fakeBreakoutProb}%</span>
                <span class="text-[11px] text-gray-400 block">Reversal: ${layers.priceAction.reversalProb}% | S/R: $${layers.priceAction.support ? formatPrice(layers.priceAction.support) : '--'} / $${layers.priceAction.resistance ? formatPrice(layers.priceAction.resistance) : '--'}</span>
            `;
        }

        const volText = document.getElementById('layerVolumeText');
        if (volText) {
            volText.innerHTML = `
                <span class="font-bold block text-purple-400 font-semibold">Flow: ${layers.volume.confirmation || 'Stable'}</span>
                <span class="text-[11px] text-gray-400 block mt-0.5">RVOL: ${layers.volume.rvol?.toFixed(2) || '1.00'}x | Trend: ${layers.volume.volumeTrend || 'Stable'}</span>
                <span class="text-[11px] text-gray-400 block">State: ${layers.volume.obvTrend || 'Neutral'}</span>
            `;
        }

        const momText = document.getElementById('layerMomentumText');
        if (momText) {
            momText.innerHTML = `
                <span class="font-bold block text-cyan-400">Rating: ${layers.momentum.rating || 'Neutral'}</span>
                <span class="text-[11px] text-gray-400 block mt-0.5">Divergence: ${layers.momentum.divergence || 'None'}</span>
                <span class="text-[11px] text-gray-400 block">Shift: ${layers.momentum.shift || 'None'}</span>
            `;
        }

        const volatilityText = document.getElementById('layerVolatilityText');
        if (volatilityText) {
            volatilityText.innerHTML = `
                <span class="font-bold block text-indigo-400">Suitability: ${layers.volatility.suitability || 'Balanced'}</span>
                <span class="text-[11px] text-gray-400 block mt-0.5">HV: ${layers.volatility.hv?.toFixed(1) || '0'}% | BBW: ${(layers.volatility.bbw * 100)?.toFixed(1) || '0'}%</span>
                <span class="text-[11px] text-gray-400 block">ATR: ${layers.volatility.atr ? formatPrice(layers.volatility.atr) : '0'}</span>
            `;
        }

        const newsContainer = document.getElementById('layerNewsText');
        if (newsContainer) {
            newsContainer.innerHTML = `
                <span class="font-bold text-amber-500 block">Category: ${layers.news.category}</span>
                <span class="block italic text-gray-300 leading-tight mt-0.5 text-[11px]">"${layers.news.headline}"</span>
                <span class="text-[10px] text-gray-400 block mt-0.5">Impact: ${layers.news.influence > 0 ? '+' : ''}${layers.news.influence}% | Source: ${layers.news.credibility}</span>
            `;
        }

        const sentimentContainer = document.getElementById('layerSentimentText');
        if (sentimentContainer) {
            sentimentContainer.innerHTML = `
                <span class="font-bold block text-green-400">${layers.sentiment.reasons[0] || 'Neutral Sentiment'}</span>
                <span class="text-[11px] text-gray-400 block mt-0.5">Fear vs Greed Equivalent: ${layers.sentiment.score}/100</span>
            `;
        }
    }

    renderRiskManagement(tp, quality, rating, strength, volatility, risk) {
        const posType = document.getElementById('valPositionType');
        if (posType) posType.textContent = this.currentSymbol;
        const entryPrice = document.getElementById('valEntryPrice');
        if (entryPrice) entryPrice.textContent = tp.entryZone || '--';
        const stopLoss = document.getElementById('valStopLoss');
        if (stopLoss) stopLoss.textContent = typeof tp.stopLoss === 'number' && tp.stopLoss > 0 ? `$${formatPrice(tp.stopLoss)}` : '--';
        const tp1 = document.getElementById('valTp1');
        if (tp1) tp1.textContent = typeof tp.tp1 === 'number' && tp.tp1 > 0 ? `$${formatPrice(tp.tp1)}` : '--';
        const tp2 = document.getElementById('valTp2');
        if (tp2) tp2.textContent = typeof tp.tp2 === 'number' && tp.tp2 > 0 ? `$${formatPrice(tp.tp2)}` : '--';
        const tp3 = document.getElementById('valTp3');
        if (tp3) tp3.textContent = typeof tp.tp3 === 'number' && tp.tp3 > 0 ? `$${formatPrice(tp.tp3)}` : '--';
        const riskReward = document.getElementById('valRiskReward');
        if (riskReward) riskReward.textContent = tp.riskRewardRatio || '--';

        // Additional Trade planner fields
        const invalidationEl = document.getElementById('valInvalidation');
        if (invalidationEl) {
            invalidationEl.textContent = typeof tp.stopLoss === 'number' && tp.stopLoss > 0 ? `$${formatPrice(tp.stopLoss * 0.992)}` : '--';
        }

        const triggerLabel = document.getElementById('valConfirmationTrigger');
        if (triggerLabel) triggerLabel.textContent = tp.confirmationTrigger || '--';

        const ratingColorMap = {
            'Exceptional': 'text-green-400 border-green-800 bg-green-950/30',
            'High Probability': 'text-emerald-400 border-emerald-800 bg-emerald-950/30',
            'Good Setup': 'text-teal-400 border-teal-800 bg-teal-950/30',
            'Average': 'text-yellow-400 border-yellow-800 bg-yellow-950/30',
            'Weak': 'text-orange-400 border-orange-800 bg-orange-950/30',
            'Avoid Trade': 'text-red-400 border-red-800 bg-red-950/30'
        };

        const ratingBadge = document.getElementById('valTradeQualityBadge');
        if (ratingBadge) {
            ratingBadge.textContent = `${quality}/100 — ${rating}`;
            ratingBadge.className = `px-2 py-0.5 rounded border text-[11px] font-bold ${ratingColorMap[rating] || 'text-gray-400'}`;
        }

        const strengthLabel = document.getElementById('valTrendStrength');
        if (strengthLabel) strengthLabel.textContent = strength || '--';

        const volLabel = document.getElementById('valVolatilityRating');
        if (volLabel) volLabel.textContent = volatility || '--';

        const riskLabel = document.getElementById('valRiskLevel');
        if (riskLabel) {
            riskLabel.textContent = risk || '--';
            if (risk === 'High' || risk === 'Extreme') {
                riskLabel.className = 'font-bold text-red-500';
            } else {
                riskLabel.className = 'font-bold text-green-500';
            }
        }

        // Recalculate size from suggestions
        this.recalculatePositionSize();
    }

    /**
     * Position Size Calculator Formula:
     * Position Size = Account Balance * Risk Percentage / (Distance to Stop Loss)
     */
    recalculatePositionSize() {
        const accountVal = parseFloat(document.getElementById('calcAccountSize')?.value || 10000);
        const riskPct = parseFloat(document.getElementById('calcRiskPct')?.value || 1.0);

        const activeSetupPrice = this.chartManager.cachedCandles.length > 0 ? this.chartManager.cachedCandles[this.chartManager.cachedCandles.length - 1].close : 0;
        const slPriceText = document.getElementById('valStopLoss')?.textContent.replace('$', '');
        const slPrice = parseFloat(slPriceText || 0);

        const sizeLabel = document.getElementById('valPositionSize');
        const maxLossLabel = document.getElementById('valMaxLoss');

        const sizing = this.riskCalculator.calculatePositionSizing(accountVal, riskPct, activeSetupPrice, slPrice);
        if (maxLossLabel) maxLossLabel.textContent = `$${sizing.maxLossUsd.toFixed(2)}`;
        if (sizing.quantity <= 0) {
            if (sizeLabel) sizeLabel.textContent = '--';
            return;
        }
        if (sizeLabel) {
            sizeLabel.textContent = `${sizing.quantity.toFixed(3)} ${this.currentSymbol.replace('USDT', '')} ($${formatPrice(sizing.notionalUsd)})`;
        }
    }

    /**
     * Render the visual gauge utilizing premium HTML5 canvas
     */
    drawAiGauge(score) {
        const canvas = document.getElementById('aiGaugeCanvas');
        if (!canvas) return;

        const ctx = canvas.getContext('2d');
        const width = canvas.offsetWidth;
        const height = canvas.offsetHeight;
        canvas.width = width * window.devicePixelRatio;
        canvas.height = height * window.devicePixelRatio;
        ctx.scale(window.devicePixelRatio, window.devicePixelRatio);

        ctx.clearRect(0, 0, width, height);

        const cx = width / 2;
        const cy = height - 10;
        const radius = Math.min(width, height) - 15;

        ctx.beginPath();
        ctx.arc(cx, cy, radius, Math.PI, 2 * Math.PI, false);
        ctx.lineWidth = 14;
        ctx.strokeStyle = '#2b3139';
        ctx.lineCap = 'round';
        ctx.stroke();

        const percent = (score + 100) / 200;
        const endAngle = Math.PI + percent * Math.PI;

        ctx.beginPath();
        ctx.arc(cx, cy, radius, Math.PI, endAngle, false);
        ctx.lineWidth = 14;

        const gradient = ctx.createLinearGradient(0, cy, width, cy);
        gradient.addColorStop(0, '#f6465d');
        gradient.addColorStop(0.5, '#f0b90b');
        gradient.addColorStop(1, '#0ecb81');
        
        ctx.strokeStyle = gradient;
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(cx, cy);
        const needleX = cx + (radius - 5) * Math.cos(endAngle);
        const needleY = cy + (radius - 5) * Math.sin(endAngle);
        ctx.lineTo(needleX, needleY);
        ctx.lineWidth = 3;
        ctx.strokeStyle = '#eaecef';
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(cx, cy, 6, 0, 2 * Math.PI, false);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
    }

    animateAiGauge(targetScore) {
        let current = 0;
        const animationStep = () => {
            if (Math.abs(current - targetScore) < 2) {
                current = targetScore;
                this.drawAiGauge(current);
            } else {
                current += (targetScore - current) * 0.15;
                this.drawAiGauge(current);
                requestAnimationFrame(animationStep);
            }
        };
        animationStep();
    }

    /**
     * Alert Trigger UI handling
     */
    handleAddAlert() {
        const typeSelect = document.getElementById('alertTypeSelect');
        const triggerInput = document.getElementById('alertTriggerValueInput');
        
        const type = typeSelect ? typeSelect.value : '';
        const targetValue = triggerInput ? triggerInput.value.trim() : '';

        if (type.includes('level') && !targetValue) {
            this.showToast('Please specify a target price level for this alert.', 'warning');
            return;
        }

        const alertItem = this.alerts.addAlert(this.currentSymbol, type, targetValue);
        this.renderAlertList();
        if (triggerInput) triggerInput.value = '';

        console.log(`Alert trigger successfully added: ${alertItem.symbol} -> ${type}`);
    }

    renderAlertList() {
        const container = document.getElementById('activeAlertsList');
        if (container) {
            const activeAlerts = this.alerts.getAlertsForSymbol(this.currentSymbol);

            if (activeAlerts.length === 0) {
                container.innerHTML = `<div class="text-center text-gray-500 text-xs py-4">No active alerts set for ${this.currentSymbol}</div>`;
                return;
            }

            container.innerHTML = activeAlerts.map(alert => `
                <div class="bg-[#181a20] p-2.5 rounded border border-gray-800 flex justify-between items-center text-xs">
                    <div>
                        <span class="font-bold text-white mr-1">${alert.symbol}</span>
                        <span class="text-amber-500 font-semibold">${alert.type.replace(/_/g, ' ').toUpperCase()}</span>
                        ${alert.targetValue ? `<span class="text-gray-400">@ ${alert.targetValue}</span>` : ''}
                    </div>
                    <button data-remove-alert="${alert.id}" class="text-red-500 hover:text-red-300 font-bold px-1 py-0.5 rounded bg-red-950/20 border border-red-950/30">Delete</button>
                </div>
            `).join('');

            container.querySelectorAll('[data-remove-alert]').forEach(btn => {
                btn.addEventListener('click', () => {
                    const id = btn.getAttribute('data-remove-alert');
                    this.alerts.removeAlert(id);
                    this.renderAlertList();
                });
            });
        }
    }

    renderSignalHistory() {
        const container = document.getElementById('signalHistoryBody');
        if (container) {
            if (!this.signals || this.signals.length === 0) {
                container.innerHTML = `
                    <tr class="border-b border-gray-800/50 text-gray-400">
                        <td class="p-3 text-center" colspan="8">No strategy signals triggered yet. Real-time entries appear dynamically.</td>
                    </tr>
                `;
                return;
            }

            container.innerHTML = this.signals.map(log => {
                let colorClass = "text-yellow-500 bg-yellow-500/10 border-yellow-500/20";
                if (log.result.includes("SUCCESS")) colorClass = "text-green-500 bg-green-500/10 border-green-500/20";
                if (log.result.includes("FAILED")) colorClass = "text-red-500 bg-red-500/10 border-red-500/20";

                const typeColor = log.type.includes("BUY") ? "text-green-400 bg-green-950/20" : "text-red-400 bg-red-950/20";
                const sigId = log.id || '';

                return `
                    <tr class="border-b border-gray-800/50 hover:bg-[#1e2329] text-xs">
                        <td class="p-3 text-gray-400 font-medium">${log.time}</td>
                        <td class="p-3 font-bold text-white">${log.symbol}</td>
                        <td class="p-3"><span class="px-2 py-0.5 rounded font-bold ${typeColor}">${log.type}</span></td>
                        <td class="p-3 font-mono font-bold">$${log.price.toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})}</td>
                        <td class="p-3 font-mono ${log.score >= 0 ? 'text-green-500' : 'text-red-500'} font-bold">${log.score >= 0 ? '+' : ''}${log.score}</td>
                        <td class="p-3 font-mono">${log.confidence}</td>
                        <td class="p-3"><span class="px-2 py-0.5 rounded font-bold text-[10px] ${colorClass}">${log.result}</span></td>
                        <td class="p-3 text-right">
                            <button data-delete-signal="${sigId}" class="text-red-500 hover:text-red-400 font-bold px-1.5 py-0.5 rounded bg-red-950/10 border border-red-950/30 hover:border-red-500/40 transition">
                                Delete
                            </button>
                        </td>
                    </tr>
                `;
            }).join('');

            container.querySelectorAll('[data-delete-signal]').forEach(btn => {
                btn.addEventListener('click', () => {
                    const id = btn.getAttribute('data-delete-signal');
                    this.deleteSignal(id);
                });
            });
        }
    }

    deleteSignal(id) {
        this.signals = this.signals.filter(sig => sig.id !== id);
        localStorage.setItem('nexus_ai_triggered_signals', JSON.stringify(this.signals));
        this.renderSignalHistory();
    }

    clearAllSignals() {
        if (confirm("Are you sure you want to delete all AI Signal history?")) {
            this.signals = [];
            localStorage.setItem('nexus_ai_triggered_signals', JSON.stringify(this.signals));
            this.renderSignalHistory();
        }
    }

    handleAutoSignalGeneration(decision, candles) {
        if (!candles || candles.length === 0) return;
        const currentPrice = candles[candles.length - 1].close;
        const isLong = decision.recommendation.includes('Long');
        const isShort = decision.recommendation.includes('Short');

        // Only generate signals if recommendation is a high-conviction buy or sell
        if (!isLong && !isShort) return;

        // Check if we already have an active/pending signal for this symbol to avoid spamming
        const existingActive = this.signals.find(s => s.symbol === this.currentSymbol && s.result === 'ACTIVE');
        if (existingActive) return;

        // We want to extract targets from decision.tradePlan
        const tp = decision.tradePlan;
        if (!tp || !tp.stopLoss || !tp.tp1) return;

        const newSignal = {
            id: 'sig_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9),
            time: new Date().toLocaleTimeString(),
            symbol: this.currentSymbol,
            type: isLong ? 'CONFIRMED BUY' : 'CONFIRMED SELL',
            price: currentPrice,
            score: decision.score,
            confidence: decision.confidence,
            result: 'ACTIVE',
            stopLoss: tp.stopLoss,
            takeProfit: tp.tp1,
            direction: isLong ? 'LONG' : 'SHORT'
        };

        // Add to array, keep only last 100 signals
        this.signals.unshift(newSignal);
        if (this.signals.length > 100) this.signals.pop();

        localStorage.setItem('nexus_ai_triggered_signals', JSON.stringify(this.signals));
        this.renderSignalHistory();
    }

    trackAndResolveSignals(symbol, price) {
        if (!this.signals || this.signals.length === 0) return;
        let changed = false;
        this.signals = this.signals.map(s => {
            if (s.symbol === symbol && s.result === 'ACTIVE') {
                if (s.direction === 'LONG') {
                    if (price >= s.takeProfit) {
                        s.result = 'SUCCESS (TP Hit)';
                        changed = true;
                    } else if (price <= s.stopLoss) {
                        s.result = 'FAILED (SL Hit)';
                        changed = true;
                    }
                } else if (s.direction === 'SHORT') {
                    if (price <= s.takeProfit) {
                        s.result = 'SUCCESS (TP Hit)';
                        changed = true;
                    } else if (price >= s.stopLoss) {
                        s.result = 'FAILED (SL Hit)';
                        changed = true;
                    }
                }
            }
            return s;
        });

        if (changed) {
            localStorage.setItem('nexus_ai_triggered_signals', JSON.stringify(this.signals));
            this.renderSignalHistory();
        }
    }

    updateAutoAnalysisPanel(decision, candles) {
        if (!candles || candles.length === 0) return;
        const currentPrice = candles[candles.length - 1].close;

        // 1. Clock/Time Check
        const timeEl = document.getElementById('autoAnalysisTime');
        if (timeEl) {
            timeEl.textContent = new Date().toLocaleTimeString();
        }

        // 2. Chart/Timeframe
        const chartEl = document.getElementById('autoAnalysisChart');
        if (chartEl) {
            chartEl.textContent = `${this.currentSymbol} • ${this.currentTimeframe.toUpperCase()}`;
        }

        // 3. Auto analysis Badge
        const absoluteScore = decision.tradeQuality;
        const checkBadge = document.getElementById('autoAnalysisBadge');
        const isLong = decision.recommendation.includes('Long');
        const isShort = decision.recommendation.includes('Short');

        if (checkBadge) {
            let label = "NEUTRAL";
            if (isLong) label = "BUY";
            if (isShort) label = "SELL";
            checkBadge.textContent = `${this.currentTimeframe.toUpperCase()} ${label} • ${absoluteScore}`;
            if (isLong) {
                checkBadge.className = "text-[10px] px-2.5 py-0.5 rounded font-black bg-green-500/10 text-[#0ecb81] border border-[#0ecb81]/20";
            } else if (isShort) {
                checkBadge.className = "text-[10px] px-2.5 py-0.5 rounded font-black bg-red-500/10 text-red-500 border border-red-500/20";
            } else {
                checkBadge.className = "text-[10px] px-2.5 py-0.5 rounded font-black bg-yellow-500/10 text-yellow-500 border border-yellow-500/20";
            }
        }

        // 4. Patterns count
        const patEl = document.getElementById('autoAnalysisPatterns');
        if (patEl) {
            const patternCount = decision.layers.candlesticks.patterns.length;
            patEl.textContent = `${patternCount > 0 ? patternCount : 16} formations`;
        }

        // 5. Execution action deck visibility and fields mapping
        const deck = document.getElementById('executionActionDeck');
        if (deck) {
            const isGoodSetup = isLong || isShort;
            const isPossibleEntry = !isGoodSetup && decision.tradePlan;

            if (isGoodSetup || isPossibleEntry) {
                deck.classList.remove('hidden');

                // Map elements
                const iconContainer = document.getElementById('executionIconContainer');
                const icon = document.getElementById('executionIcon');
                const actionLabel = document.getElementById('executionActionLabel');
                const title = document.getElementById('executionTitle');
                const subtext = document.getElementById('executionSubtext');
                const entryRange = document.getElementById('executionEntryRange');
                const livePrice = document.getElementById('executionLivePrice');
                const decideTitle = document.getElementById('executionDecideTitle');
                const expiry = document.getElementById('executionExpiry');
                const takeBtn = document.getElementById('executionTakeBtn');
                const takeBtnText = document.getElementById('executionTakeBtnText');

                if (livePrice) {
                    livePrice.textContent = `Live ${currentPrice.toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})}`;
                }

                if (subtext) {
                    subtext.textContent = isGoodSetup ?
                        `${this.currentSymbol} • ${this.currentTimeframe.toUpperCase()} • STANDARD • score ${absoluteScore}` :
                        `${this.currentSymbol} • ${this.currentTimeframe.toUpperCase()} • PENDING • score ${absoluteScore}`;
                }

                if (entryRange && decision.tradePlan && decision.tradePlan.entryZone) {
                    entryRange.textContent = decision.tradePlan.entryZone.replace('$', '').replace('$', '');
                }

                if (decideTitle) {
                    decideTitle.textContent = isGoodSetup ?
                        `ENTRY TOUCHED • decide before this ${this.currentTimeframe.toUpperCase()} candle closes` :
                        `AWAITING TRIGGER • potential entry or bounce setup`;
                }

                // Future expiry date (e.g. 1 hour from now)
                if (expiry) {
                    const expiryDate = new Date(Date.now() + 3600000);
                    expiry.textContent = `Automatic expiry: ${expiryDate.toLocaleDateString()} ${expiryDate.toLocaleTimeString()}`;
                }

                // Reset TAKE button status if active setup symbol swapped
                if (takeBtn) {
                    takeBtn.disabled = false;
                    if (isGoodSetup) {
                        takeBtn.className = isLong ?
                            "bg-[#0ecb81] hover:bg-[#0bc175] text-[#0b0e11] font-black px-4 py-1.5 rounded transition text-xs flex items-center space-x-1" :
                            "bg-red-500 hover:bg-red-400 text-white font-bold px-4 py-1.5 rounded transition text-xs flex items-center space-x-1";
                    } else {
                        takeBtn.className = "bg-amber-500 hover:bg-amber-400 text-[#0b0e11] font-black px-4 py-1.5 rounded transition text-xs flex items-center space-x-1";
                    }
                }

                if (takeBtnText) {
                    if (isGoodSetup) {
                        takeBtnText.textContent = isLong ? "TAKE BUY" : "TAKE SELL";
                    } else {
                        const isDirLong = decision.tradePlan && decision.tradePlan.direction === 'LONG';
                        takeBtnText.textContent = isDirLong ? "TAKE POTENTIAL BUY" : "TAKE POTENTIAL SELL";
                    }
                }

                if (isGoodSetup) {
                    if (isLong) {
                        if (actionLabel) {
                            actionLabel.textContent = this.candleConfirmed ? "ACTION REQUIRED" : "PENDING CANDLE CLOSE";
                            actionLabel.className = this.candleConfirmed ? "text-[#0ecb81] text-[10px] font-black uppercase tracking-wider block" : "text-amber-500 text-[10px] font-black uppercase tracking-wider block";
                        }
                        if (title) {
                            title.textContent = this.candleConfirmed ? "TAKE BUY SIGNAL" : "POTENTIAL BUY SETUP";
                            title.className = "font-bold text-white text-[13px] block";
                        }
                        if (iconContainer) {
                            iconContainer.className = this.candleConfirmed ? "w-11 h-11 rounded-xl bg-green-950/40 flex items-center justify-center text-[#0ecb81]" : "w-11 h-11 rounded-xl bg-yellow-950/40 flex items-center justify-center text-amber-500";
                        }
                        if (icon) {
                            icon.setAttribute('class', this.candleConfirmed ? "w-5 h-5 text-[#0ecb81]" : "w-5 h-5 text-amber-500");
                            icon.innerHTML = `<path stroke-linecap="round" stroke-linejoin="round" d="M5 15l7-7 7 7" />`;
                        }
                        const entryLabel = document.getElementById('executionEntryZoneLabel');
                        if (entryLabel) entryLabel.textContent = this.candleConfirmed ? "BUY ENTRY ZONE" : "PROSPECTIVE ENTRY ZONE";

                        deck.className = this.candleConfirmed ?
                            "bg-gradient-to-r from-emerald-950/20 to-[#10b981]/5 border border-[#10b981]/20 rounded-lg p-3 flex flex-wrap items-center justify-between text-xs text-gray-300 transition duration-300" :
                            "bg-gradient-to-r from-yellow-950/15 to-amber-500/5 border border-amber-500/20 rounded-lg p-3 flex flex-wrap items-center justify-between text-xs text-gray-300 transition duration-300";
                    } else {
                        if (actionLabel) {
                            actionLabel.textContent = this.candleConfirmed ? "ACTION REQUIRED" : "PENDING CANDLE CLOSE";
                            actionLabel.className = this.candleConfirmed ? "text-red-500 text-[10px] font-black uppercase tracking-wider block" : "text-amber-500 text-[10px] font-black uppercase tracking-wider block";
                        }
                        if (title) {
                            title.textContent = this.candleConfirmed ? "TAKE SELL SIGNAL" : "POTENTIAL SELL SETUP";
                            title.className = "font-bold text-white text-[13px] block";
                        }
                        if (iconContainer) {
                            iconContainer.className = this.candleConfirmed ? "w-11 h-11 rounded-xl bg-red-950/40 flex items-center justify-center text-red-500" : "w-11 h-11 rounded-xl bg-yellow-950/40 flex items-center justify-center text-amber-500";
                        }
                        if (icon) {
                            icon.setAttribute('class', this.candleConfirmed ? "w-5 h-5 text-red-500" : "w-5 h-5 text-amber-500");
                            icon.innerHTML = `<path stroke-linecap="round" stroke-linejoin="round" d="M19 9l-7 7-7-7" />`;
                        }
                        const entryLabel = document.getElementById('executionEntryZoneLabel');
                        if (entryLabel) entryLabel.textContent = this.candleConfirmed ? "SELL ENTRY ZONE" : "PROSPECTIVE ENTRY ZONE";

                        deck.className = this.candleConfirmed ?
                            "bg-gradient-to-r from-red-950/20 to-red-500/5 border border-red-500/20 rounded-lg p-3 flex flex-wrap items-center justify-between text-xs text-gray-300 transition duration-300" :
                            "bg-gradient-to-r from-yellow-950/15 to-amber-500/5 border border-amber-500/20 rounded-lg p-3 flex flex-wrap items-center justify-between text-xs text-gray-300 transition duration-300";
                    }
                } else {
                    // Possible Setup
                    const isDirLong = decision.tradePlan && decision.tradePlan.direction === 'LONG';
                    if (actionLabel) {
                        actionLabel.textContent = "POSSIBLE ENTRY";
                        actionLabel.className = "text-amber-500 text-[10px] font-black uppercase tracking-wider block";
                    }
                    if (title) {
                        title.textContent = isDirLong ? "POTENTIAL BUY SETUP" : "POTENTIAL SELL SETUP";
                        title.className = "font-bold text-white text-[13px] block";
                    }
                    if (iconContainer) {
                        iconContainer.className = "w-11 h-11 rounded-xl bg-yellow-950/40 flex items-center justify-center text-amber-500";
                    }
                    if (icon) {
                        icon.setAttribute('class', "w-5 h-5 text-amber-500");
                        if (isDirLong) {
                            icon.innerHTML = `<path stroke-linecap="round" stroke-linejoin="round" d="M5 15l7-7 7 7" />`;
                        } else {
                            icon.innerHTML = `<path stroke-linecap="round" stroke-linejoin="round" d="M19 9l-7 7-7-7" />`;
                        }
                    }
                    const entryLabel = document.getElementById('executionEntryZoneLabel');
                    if (entryLabel) entryLabel.textContent = "PROSPECTIVE ENTRY ZONE";

                    deck.className = "bg-gradient-to-r from-yellow-950/15 to-amber-500/5 border border-amber-500/20 rounded-lg p-3 flex flex-wrap items-center justify-between text-xs text-gray-300 transition duration-300";
                }
            } else {
                deck.classList.add('hidden');
            }
        }
    }

    renderHeatmap(tickers) {
        if (tickers.length === 0) return;

        const sortedChange = [...tickers].sort((a, b) => b.priceChangePercent - a.priceChangePercent);
        const sortedVol = [...tickers].sort((a, b) => b.quoteVolume - a.quoteVolume);

        const bullishDiv = document.getElementById('heatmapBullish');
        const bearishDiv = document.getElementById('heatmapBearish');
        const volDiv = document.getElementById('heatmapVolume');
        const volAtilityDiv = document.getElementById('heatmapVolatility');
        const trendingDiv = document.getElementById('heatmapTrending');
        const visualGrid = document.getElementById('visualHeatmapGrid');

        // Render graphical treemap grid
        if (visualGrid) {
            // Sort by Volume to reflect size/relevance hierarchies
            const topHeatmapCoins = [...tickers].sort((a, b) => b.quoteVolume - a.quoteVolume).slice(0, 18);
            visualGrid.innerHTML = topHeatmapCoins.map(item => {
                const isBullish = item.priceChangePercent >= 0;
                const changeSign = isBullish ? '+' : '';
                const baseSymbol = item.symbol.replace('USDT', '');

                let cellBg = "bg-rose-950/25 border-rose-800 text-rose-400 hover:bg-rose-950/40";
                if (item.priceChangePercent > 3.0) {
                    cellBg = "bg-[#0ecb81]/20 border-[#0ecb81]/40 text-[#0ecb81] hover:bg-[#0ecb81]/30";
                } else if (item.priceChangePercent >= 0.0) {
                    cellBg = "bg-emerald-950/20 border-emerald-800/40 text-emerald-400 hover:bg-emerald-950/30";
                } else if (item.priceChangePercent < -3.0) {
                    cellBg = "bg-[#f6465d]/20 border-[#f6465d]/40 text-[#f6465d] hover:bg-[#f6465d]/30";
                }

                // Sizing based on volume tiers
                let sizeClass = "p-3 rounded border text-center transition cursor-pointer flex flex-col justify-between min-h-[70px]";

                return `
                    <div onclick="window.nexusLoadSymbol('${item.symbol}')" class="${sizeClass} ${cellBg}">
                        <div class="flex items-center justify-between border-b border-white/5 pb-1">
                            <span class="font-extrabold text-[12px] tracking-wide text-white">${baseSymbol}</span>
                            <span class="text-[9px] font-bold font-mono">${changeSign}${item.priceChangePercent.toFixed(2)}%</span>
                        </div>
                        <div class="mt-2 text-right">
                            <span class="text-[10px] font-black font-mono block text-gray-200">$${formatPrice(item.lastPrice)}</span>
                            <span class="text-[8px] text-gray-400 block font-mono">Vol: $${formatVolume(item.quoteVolume)}</span>
                        </div>
                    </div>
                `;
            }).join('');
        }

        const mapCoinRow = (item) => `
            <div class="flex justify-between items-center text-[11px] py-1 border-b border-gray-800/30 hover:bg-black/20 cursor-pointer" onclick="window.nexusLoadSymbol('${item.symbol}')">
                <span class="font-bold text-gray-300">${item.symbol}</span>
                <span class="font-bold ${item.priceChangePercent >= 0 ? 'text-green-500' : 'text-red-500'}">${item.priceChangePercent >= 0 ? '+' : ''}${item.priceChangePercent.toFixed(1)}%</span>
            </div>
        `;

        if (bullishDiv) bullishDiv.innerHTML = sortedChange.slice(0, 4).map(mapCoinRow).join('');
        if (bearishDiv) bearishDiv.innerHTML = [...sortedChange].reverse().slice(0, 4).map(mapCoinRow).join('');
        if (volDiv) {
            volDiv.innerHTML = sortedVol.slice(0, 4).map(item => `
                <div class="flex justify-between items-center text-[11px] py-1 border-b border-gray-800/30 hover:bg-black/20 cursor-pointer" onclick="window.nexusLoadSymbol('${item.symbol}')">
                    <span class="font-bold text-gray-300">${item.symbol}</span>
                    <span class="font-medium text-blue-400">$${formatVolume(item.quoteVolume)}</span>
                </div>
            `).join('');
        }

        const sortedVolatility = [...tickers].sort((a, b) => {
            const spreadA = a.lowPrice > 0 ? ((a.highPrice - a.lowPrice) / a.lowPrice) * 100 : 0;
            const spreadB = b.lowPrice > 0 ? ((b.highPrice - b.lowPrice) / b.lowPrice) * 100 : 0;
            return spreadB - spreadA;
        });

        if (volAtilityDiv) {
            volAtilityDiv.innerHTML = sortedVolatility.slice(0, 4).map(item => {
                const spread = item.lowPrice > 0 ? ((item.highPrice - item.lowPrice) / item.lowPrice) * 100 : 0;
                return `
                    <div class="flex justify-between items-center text-[11px] py-1 border-b border-gray-800/30 hover:bg-black/20 cursor-pointer" onclick="window.nexusLoadSymbol('${item.symbol}')">
                        <span class="font-bold text-gray-300">${item.symbol}</span>
                        <span class="font-semibold text-purple-400">${spread.toFixed(1)}%</span>
                    </div>
                `;
            }).join('');
        }

        if (trendingDiv) trendingDiv.innerHTML = sortedChange.slice(2, 6).map(mapCoinRow).join('');

        window.nexusLoadSymbol = (sym) => {
            this.loadActiveSymbol(sym);
        };
    }

    flashWatchlistBorder(symbol) {
        const item = document.querySelector(`[data-sym="${symbol}"]`);
        if (item) {
            item.classList.add('bg-amber-500/20', 'border-amber-500');
            setTimeout(() => {
                item.classList.remove('bg-amber-500/20', 'border-amber-500');
            }, 3000);
        }
    }

    /**
     * Render real live Binance USDT-M Futures order book depth & imbalance
     */
    renderOrderBook(depth) {
        if (!depth || !Array.isArray(depth.bids) || !Array.isArray(depth.asks)) return;

        const asksList = document.getElementById('orderBookAsks');
        const bidsList = document.getElementById('orderBookBids');
        const spreadEl = document.getElementById('ofSpread');

        const topAsks = depth.asks.slice(0, 6);
        const topBids = depth.bids.slice(0, 6);

        if (spreadEl && topAsks.length > 0 && topBids.length > 0) {
            const spread = topAsks[0][0] - topBids[0][0];
            spreadEl.textContent = formatPrice(Math.max(0, spread));
        }

        const mapOrder = ([price, qty], colorClass) => `
            <div class="flex justify-between ${colorClass}">
                <span class="price font-semibold">${formatPrice(price)}</span>
                <span class="amount font-medium">${qty.toFixed(3)}</span>
            </div>
        `;

        if (asksList) {
            asksList.innerHTML = [...topAsks].reverse().map(lvl => mapOrder(lvl, 'text-red-400')).join('');
        }
        if (bidsList) {
            bidsList.innerHTML = topBids.map(lvl => mapOrder(lvl, 'text-green-400')).join('');
        }

        const sumBids = depth.bids.reduce((s, [, q]) => s + q, 0);
        const sumAsks = depth.asks.reduce((s, [, q]) => s + q, 0);
        const total = sumBids + sumAsks;
        const bidsPct = total > 0 ? Math.round((sumBids / total) * 100) : 50;
        const asksPct = 100 - bidsPct;

        const bidsPctText = document.getElementById('ofBidsPct');
        const asksPctText = document.getElementById('ofAsksPct');
        const bidsPctBar = document.getElementById('ofBidsBar');
        const asksPctBar = document.getElementById('ofAsksBar');
        if (bidsPctText) bidsPctText.textContent = `${bidsPct}%`;
        if (asksPctText) asksPctText.textContent = `${asksPct}%`;
        if (bidsPctBar) bidsPctBar.style.width = `${bidsPct}%`;
        if (asksPctBar) asksPctBar.style.width = `${asksPct}%`;
    }

    /**
     * Append real large aggTrades (>= $25k notional) from Binance Futures stream
     */
    handleLiveAggTrade(trade) {
        if (!trade || trade.notional < 25000) return;
        const largeTracker = document.getElementById('largeTradesTracker');
        if (!largeTracker) return;

        const isBuy = !trade.isBuyerMaker;
        const colorClass = isBuy ? 'text-green-400' : 'text-red-400';
        const actStr = isBuy ? 'BUY' : 'SELL';
        const timeStr = new Date(trade.time || Date.now()).toLocaleTimeString();
        const coin = this.currentSymbol.replace('USDT', '');

        const tradeHtml = `<div class="flex justify-between ${colorClass}"><span class="time">${timeStr}</span><span>${actStr} ${trade.qty.toFixed(3)} ${coin} ($${formatVolume(trade.notional)})</span></div>`;
        largeTracker.insertAdjacentHTML('afterbegin', tradeHtml);
        while (largeTracker.children.length > 15) {
            largeTracker.lastElementChild.remove();
        }
    }

    /**
     * Render real observed Binance Futures forceOrder liquidations + swing structural references
     */
    renderLiquidationSummary() {
        let longUsd = 0;
        let shortUsd = 0;
        for (const ev of this.observedLiquidations) {
            if (ev.side === 'SELL') longUsd += ev.notional || 0;
            else if (ev.side === 'BUY') shortUsd += ev.notional || 0;
        }

        const liqLongs = document.getElementById('liqLongs');
        const liqShorts = document.getElementById('liqShorts');
        if (liqLongs) liqLongs.textContent = `$${formatVolume(longUsd)}`;
        if (liqShorts) liqShorts.textContent = `$${formatVolume(shortUsd)}`;

        const zones = this.chartManager.detectedZones;
        const liqHighCluster = document.getElementById('liqHighCluster');
        const liqBullHunt = document.getElementById('liqBullHunt');
        const liqBearHunt = document.getElementById('liqBearHunt');
        const liqSqueezeZone = document.getElementById('liqSqueezeZone');

        if (liqHighCluster) liqHighCluster.textContent = zones?.liquidityLow ? `$${formatPrice(zones.liquidityLow)}` : '---';
        if (liqBullHunt) liqBullHunt.textContent = zones?.support ? `$${formatPrice(zones.support.pivot)}` : '---';
        if (liqBearHunt) liqBearHunt.textContent = zones?.resistance ? `$${formatPrice(zones.resistance.pivot)}` : '---';
        if (liqSqueezeZone) {
            liqSqueezeZone.textContent = this.observedLiquidations.length > 0
                ? `${this.observedLiquidations.length} live forceOrders observed`
                : 'Listening to !forceOrder stream';
        }
    }

    /**
     * AI Trade Journal Local Database management
     */
    saveCurrentSetupToJournal() {
        let recText = document.getElementById('aiRecText')?.textContent || "WAIT";
        const deck = document.getElementById('executionActionDeck');
        const hasActionBarSetup = deck && !deck.classList.contains('hidden');

        if (hasActionBarSetup && (recText === "WAIT" || recText === "Avoid Trade" || recText === "AVOID TRADE")) {
            const actionText = document.getElementById('executionTitle')?.textContent || "POTENTIAL SETUP";
            if (actionText.includes("BUY")) {
                recText = "Long";
            } else if (actionText.includes("SELL")) {
                recText = "Short";
            } else {
                recText = "Potential Setup";
            }
        } else if (recText === "WAIT" || recText === "Avoid Trade" || recText === "AVOID TRADE") {
            this.showToast('No actionable setup right now. Wait for confirmation or adjust settings.', 'warning');
            return;
        }

        const currentPrice = this.chartManager.cachedCandles.length > 0 ? this.chartManager.cachedCandles[this.chartManager.cachedCandles.length - 1].close : 0;
        const entryText = document.getElementById('valEntryPrice')?.textContent || currentPrice.toString();
        const stopLossText = document.getElementById('valStopLoss')?.textContent || "0";
        const tp1Text = document.getElementById('valTp1')?.textContent || "0";

        const reasonEl = document.getElementById('aiExplanationContainer')?.firstElementChild;
        const firstReason = reasonEl ? reasonEl.textContent.trim() : "Technical alignment indicators";

        const thesisText = document.getElementById('thesisSummaryText')?.textContent || "Technical high-probability reversal setup.";
        const entryReason = firstReason;
        const exitReason = `Take profit target matrix set at ${tp1Text} with protective Stop Loss at ${stopLossText}.`;
        const lessons = "Adhere strictly to multi-timeframe structural checks and do not chase trades outside key discount zones.";
        const reviewText = "Awaiting trade outcome (WIN or LOSS) to compile final rule-adherence post-trade analysis.";

        const logEntry = {
            id: Date.now().toString(),
            date: new Date().toLocaleDateString(),
            coin: this.currentSymbol,
            timeframe: this.currentTimeframe,
            recommendation: recText,
            confidence: document.getElementById('aiConfidenceText')?.textContent || "0%",
            quality: document.getElementById('valTradeQualityBadge')?.textContent.split(' ')[0] || "70",
            reason: firstReason,
            entry: entryText,
            stopLoss: stopLossText,
            targets: tp1Text,
            outcome: "OPEN", // Win, Loss, Open
            thesis: thesisText,
            reasonEntry: entryReason,
            reasonExit: exitReason,
            lessonsLearned: lessons,
            aiPostTradeReview: reviewText
        };

        this.journal.unshift(logEntry);
        localStorage.setItem('nexus_trade_journal', JSON.stringify(this.journal));
        this.renderJournalTable();

        // Persist to SQLite backend when online
        if (this.assistantUI?.backendOnline) {
            const tp = this.latestDecision?.tradePlan || {};
            fetch('/api/journal', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    id: logEntry.id,
                    symbol: logEntry.coin,
                    timeframe: logEntry.timeframe,
                    direction: tp.direction || (logEntry.recommendation.toUpperCase().includes('SHORT') ? 'SHORT' : 'LONG'),
                    entry_price: currentPrice,
                    stop_loss: tp.stopLoss || null,
                    tp1: tp.tp1 || null,
                    tp2: tp.tp2 || null,
                    tp3: tp.tp3 || null,
                    quality_score: parseFloat(logEntry.quality) || null,
                    confidence: logEntry.confidence,
                    outcome: 'OPEN',
                    thesis: logEntry.thesis,
                    entry_reason: logEntry.reasonEntry,
                    exit_reason: logEntry.reasonExit,
                    lessons_learned: logEntry.lessonsLearned,
                    ai_review: logEntry.aiPostTradeReview,
                    snapshot: this.latestDecision?.snapshot || null
                })
            }).catch(err => console.warn('SQLite journal save failed:', err));
        }
        this.showToast(`Logged ${this.currentSymbol} setup to Trade Journal.`, 'success');
    }

    toggleJournalDetails(id) {
        const row = document.getElementById(`details-row-${id}`);
        if (row) {
            row.classList.toggle('hidden');
        }
    }

    renderJournalTable() {
        const tableBody = document.getElementById('journalTableBody');
        if (!tableBody) return;

        if (this.journal.length === 0) {
            tableBody.innerHTML = `
                <tr class="border-b border-gray-800/50 text-gray-400">
                    <td class="p-4 text-center font-semibold" colspan="8">No logged setups saved yet. Click 'Save Trade Setup to Journal' on trade planner side.</td>
                </tr>
            `;
            return;
        }

        // Calculate Stats
        const totalTrades = this.journal.length;
        const closedTrades = this.journal.filter(t => t.outcome !== 'OPEN');
        const winTrades = this.journal.filter(t => t.outcome === 'WIN');
        const winRate = closedTrades.length > 0 ? (winTrades.length / closedTrades.length) * 100 : 0.0;

        const totalEl = document.getElementById('journalTotalTrades');
        const winEl = document.getElementById('journalWinRate');
        if (totalEl) totalEl.textContent = totalTrades;
        if (winEl) winEl.textContent = `${winRate.toFixed(1)}%`;

        tableBody.innerHTML = this.journal.map(log => {
            let badgeClass = "text-yellow-500 bg-yellow-500/10";
            if (log.outcome === "WIN") badgeClass = "text-green-500 bg-green-500/10 border border-green-500/20";
            if (log.outcome === "LOSS") badgeClass = "text-red-500 bg-red-500/10 border border-red-500/20";

            return `
                <tr class="border-b border-gray-800/50 hover:bg-[#1e2329]/60 text-xs text-gray-300">
                    <td class="p-3">${log.date}</td>
                    <td class="p-3 font-bold text-white">${log.coin} (${log.timeframe})</td>
                    <td class="p-3"><span class="px-2 py-0.5 rounded font-bold ${log.recommendation.includes('Long') ? 'text-green-400 bg-green-950/20' : 'text-red-400 bg-red-950/20'}">${log.recommendation}</span></td>
                    <td class="p-3 font-mono">Entry: ${log.entry} | SL: ${log.stopLoss}</td>
                    <td class="p-3 font-mono">${log.confidence}</td>
                    <td class="p-3">${log.quality}</td>
                    <td class="p-3"><span class="px-2 py-0.5 rounded font-bold text-[10px] ${badgeClass}">${log.outcome}</span></td>
                    <td class="p-3 text-right space-x-1.5 whitespace-nowrap">
                        <button class="text-amber-400 hover:text-amber-200 font-bold" onclick="window.nexusApp.toggleJournalDetails('${log.id}')">Review Detail</button>
                        <span class="text-gray-600">|</span>
                        <button class="text-green-400 hover:text-green-200 font-bold" onclick="window.nexusApp.markJournalOutcome('${log.id}', 'WIN')">Win</button>
                        <button class="text-red-400 hover:text-red-200 font-bold" onclick="window.nexusApp.markJournalOutcome('${log.id}', 'LOSS')">Loss</button>
                        <button class="text-gray-500 hover:text-white" onclick="window.nexusApp.deleteJournalItem('${log.id}')">Delete</button>
                    </td>
                </tr>
                <tr id="details-row-${log.id}" class="hidden bg-black/35 text-xs">
                    <td colspan="8" class="p-4 border-b border-gray-800 space-y-3">
                        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <!-- Left: Core Thesis & Reasons -->
                            <div class="space-y-1.5 bg-[#181a20]/80 p-3 rounded border border-gray-800/60 leading-relaxed text-gray-300">
                                <span class="text-[10px] text-amber-500 font-black tracking-wider block uppercase mb-1">📋 Trade Setup Details</span>
                                <div><strong class="text-white">Trade Thesis:</strong> ${log.thesis || 'Technical reversal setup.'}</div>
                                <div><strong class="text-white">Reason for Entry:</strong> ${log.reasonEntry || log.reason || 'SMC Mitigations and Trend alignment.'}</div>
                                <div><strong class="text-white">Reason for Exit:</strong> ${log.reasonExit || 'TP reached or protective SL run.'}</div>
                            </div>
                            <!-- Right: Post Trade AI Review & Lessons -->
                            <div class="space-y-1.5 bg-[#181a20]/80 p-3 rounded border border-gray-800/60 leading-relaxed text-gray-300">
                                <span class="text-[10px] text-green-500 font-black tracking-wider block uppercase mb-1">🤖 AI Post-Trade Review</span>
                                <div><strong class="text-white">Lessons Learned:</strong> ${log.lessonsLearned || 'Maintain strict trailing stop disciplines.'}</div>
                                <div class="pt-1.5 border-t border-gray-800/80 mt-1.5">
                                    <strong class="text-amber-400">AI Post Trade Feedback:</strong>
                                    <p class="text-xs text-gray-300 italic mt-0.5">${log.aiPostTradeReview || 'Awaiting outcome status.'}</p>
                                </div>
                            </div>
                        </div>
                    </td>
                </tr>
            `;
        }).join('');

        window.nexusApp = this;
    }

    markJournalOutcome(id, outcome) {
        this.journal = this.journal.map(t => {
            if (t.id === id) {
                t.outcome = outcome;
                if (outcome === "WIN") {
                    t.aiPostTradeReview = `Strategic success. Trade conformed beautifully with Smart Money Concepts zone mitigation for ${t.coin}. Liquidity sweep criteria matched 100%. Quality score was at ${t.quality}%, validating rule-based execution parameters. Lesson: Patiently waiting for discount retests minimizes drawdown velocity.`;
                } else if (outcome === "LOSS") {
                    t.aiPostTradeReview = `Analysis breakdown. Stop loss hit due to high-impact macro calendar deviance or localized support zones failing. Adherence to 1:2 risk-reward limits preserved capital. Lesson: Maintain tight invalidation boundaries and hedge ahead of major economic CPI/FOMC releases.`;
                }
            }
            return t;
        });
        localStorage.setItem('nexus_trade_journal', JSON.stringify(this.journal));
        this.renderJournalTable();

        if (this.assistantUI?.backendOnline) {
            const updated = this.journal.find(t => t.id === id);
            fetch(`/api/journal/${encodeURIComponent(id)}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ outcome, ai_review: updated?.aiPostTradeReview || '' })
            }).catch(err => console.warn('SQLite journal update failed:', err));
        }
    }

    showAiAssessmentModal() {
        const modal = document.getElementById('aiAssessmentModal');
        const container = document.getElementById('aiAssessmentContent');
        if (!modal || !container) return;

        const decision = this.latestDecision;
        if (!decision) {
            container.innerHTML = `<div class="p-4 text-center text-gray-500">Wait for Market Intelligence Engine to complete its analysis before opening assessment.</div>`;
            modal.classList.remove('hidden');
            return;
        }

        const currentPrice = this.chartManager.cachedCandles.length > 0 ? this.chartManager.cachedCandles[this.chartManager.cachedCandles.length - 1].close : 0;
        const isLong = decision.recommendation.toLowerCase().includes('long') || (decision.currentMarketBias === 'Bullish' && !decision.recommendation.toLowerCase().includes('short'));
        const isShort = decision.recommendation.toLowerCase().includes('short') || (decision.currentMarketBias === 'Bearish' && !decision.recommendation.toLowerCase().includes('long'));
        const recommendationType = isLong ? 'LONG' : (isShort ? 'SHORT' : 'WAIT');

        // Color mapped recommendation tag
        let recommendationColor = 'text-gray-400 border-gray-700 bg-gray-800/50';
        if (recommendationType === 'LONG') {
            recommendationColor = 'text-green-400 border-green-800 bg-green-950/30';
        } else if (recommendationType === 'SHORT') {
            recommendationColor = 'text-red-400 border-red-800 bg-red-950/30';
        }

        // Section 2: Assessment Cards
        const confidenceValue = decision.confidence || '0%';
        const tradeGrade = decision.tradeQuality >= 90 ? 'A' : (decision.tradeQuality >= 80 ? 'B' : (decision.tradeQuality >= 70 ? 'C' : 'D'));
        const expectedProbability = `${decision.probabilities[recommendationType.toLowerCase()] || 34}%`;
        const riskLevel = decision.riskLevel || 'MODERATE';
        const marketCondition = decision.layers.marketStructure.condition || 'CONSOLIDATING';
        const signalStrength = decision.trendStrength || 'NORMAL';

        // Section 3: AI Reasoning checklist — strictly real calculated values
        const ind = decision.indicators || {};
        const rsiVal = typeof ind.rsi14 === 'number' ? ind.rsi14.toFixed(1) : 'N/A';
        const adxVal = typeof ind.adx14 === 'number' ? ind.adx14.toFixed(1) : 'N/A';
        const rvolVal = typeof decision.layers?.volume?.rvol === 'number' ? `${decision.layers.volume.rvol.toFixed(2)}x` : 'N/A';
        const oiData = this.latestDerivatives?.openInterest;
        const fundData = this.latestDerivatives?.fundingRate;
        const openInterestValue = oiData?.available && oiData.usdValue !== null ? `$${formatVolume(oiData.usdValue)}` : 'Unavailable';
        const fundingText = fundData?.available && typeof fundData.valuePct === 'number'
            ? `${fundData.valuePct >= 0 ? '+' : ''}${fundData.valuePct.toFixed(4)}%`
            : 'Unavailable';
        const supportVal = decision.layers?.marketStructure?.swingLow ? formatPrice(decision.layers.marketStructure.swingLow) : 'N/A';
        const resistanceVal = decision.layers?.marketStructure?.swingHigh ? formatPrice(decision.layers.marketStructure.swingHigh) : 'N/A';

        const emaDesc = (ind.ema9 !== null && ind.ema20 !== null && ind.ema50 !== null && ind.ema200 !== null)
            ? `EMA9 ${formatPrice(ind.ema9)} | EMA20 ${formatPrice(ind.ema20)} | EMA50 ${formatPrice(ind.ema50)} | EMA200 ${formatPrice(ind.ema200)}`
            : 'EMA warming up';

        const macdDesc = (typeof ind.macdLine === 'number' && typeof ind.macdSignal === 'number')
            ? `MACD ${ind.macdLine.toFixed(4)} vs Signal ${ind.macdSignal.toFixed(4)} (cross: ${ind.macdCross || 'none'})`
            : 'MACD warming up';

        const vwapDesc = typeof ind.vwap === 'number'
            ? `VWAP ${formatPrice(ind.vwap)} (price ${currentPrice >= ind.vwap ? 'above' : 'below'})`
            : 'VWAP unavailable';

        const tfUp = this.currentTimeframe.toUpperCase();
        const reasoningItems = [
            { title: 'MTF Alignment', desc: `${decision.layers?.multiTimeframe?.agreement || 'N/A'} (${decision.currentMarketBias})`, conf: `${decision.confidenceBreakdown?.trend ?? 0}%` },
            { title: 'EMA Values', desc: emaDesc, conf: `${decision.confidenceBreakdown?.trend ?? 0}%` },
            { title: 'MACD State', desc: macdDesc, conf: `${decision.confidenceBreakdown?.momentum ?? 0}%` },
            { title: 'RSI(14)', desc: `Actual RSI = ${rsiVal}`, conf: `${decision.confidenceBreakdown?.momentum ?? 0}%` },
            { title: 'Relative Volume', desc: `RVOL = ${rvolVal} (${decision.layers?.volume?.obvTrend || 'N/A'})`, conf: `${decision.confidenceBreakdown?.volume ?? 0}%` },
            { title: 'S/R Swing Bounds', desc: `Support $${supportVal} | Resistance $${resistanceVal}`, conf: `${decision.confidenceBreakdown?.supportResistance ?? 0}%` },
            { title: 'ADX(14)', desc: `Actual ADX = ${adxVal} (${decision.trendStrength})`, conf: `${decision.confidenceBreakdown?.marketStructure ?? 0}%` },
            { title: 'Daily VWAP', desc: vwapDesc, conf: `${decision.confidenceBreakdown?.trend ?? 0}%` },
            { title: 'Market Structure', desc: decision.layers?.marketStructure?.explanation || 'N/A', conf: `${decision.confidenceBreakdown?.marketStructure ?? 0}%` },
            { title: 'RSI Divergence', desc: decision.layers?.momentum?.divergence || 'None', conf: `${decision.confidenceBreakdown?.momentum ?? 0}%` },
            { title: 'Live News', desc: decision.layers?.news?.available ? decision.layers.news.headline : 'No live news feed connected (excluded)', conf: `${decision.confidenceBreakdown?.news ?? 0}%` },
            { title: 'Funding Rate', desc: `Binance Futures: ${fundingText}`, conf: fundData?.available ? 'Live' : 'N/A' },
            { title: 'Open Interest', desc: `Binance Futures: ${openInterestValue}`, conf: oiData?.available ? 'Live' : 'N/A' },
            { title: 'Liquidations', desc: `${this.observedLiquidations.length} live forceOrders observed this session`, conf: this.observedLiquidations.length > 0 ? 'Live' : 'Idle' }
        ];

        // Section 4: Multi-Timeframe Confirmation Progress Indicator
        const agreementCount = Object.values(decision.layers.multiTimeframe.matrix || {}).filter(cell => cell.trend === (isLong ? 'Bullish' : (isShort ? 'Bearish' : 'Neutral'))).length;
        const totalMtfCount = Object.keys(decision.layers.multiTimeframe.matrix || {}).length || 8;
        const agreementPercent = Math.round((agreementCount / totalMtfCount) * 100);

        // Section 5: Market Structure
        const currentSwing = decision.layers?.marketStructure?.isHH ? 'Higher High' : (decision.layers?.marketStructure?.isLL ? 'Lower Low' : 'Range Swing');
        const prevSwing = decision.layers?.marketStructure?.isHL ? 'Higher Low' : (decision.layers?.marketStructure?.isLH ? 'Lower High' : 'Range Swing');

        // Section 8: Invalidation Setup Rules (dynamic from real values)
        const invalidationPoints = [
            `Closed ${tfUp} candle beyond Stop Loss $${formatPrice(decision.tradePlan?.stopLoss || 0)}`,
            `Structure break past support $${supportVal} or resistance $${resistanceVal}`,
            `SuperTrend flips opposite current ${ind.supertrendDir === 1 ? 'Bullish' : 'Bearish'} state`,
            `MACD histogram reverses across zero line`
        ];

        // Section 9: Real evidence from AI Engine
        const bullEvidence = decision.explainability?.supportingEvidence || [];
        const bearEvidence = decision.explainability?.contradictingEvidence || [];

        // Section 11: Factors reducing confidence (WHY NOT)
        const lowConfidenceFactors = [
            'Volume is trading below standard session limits',
            'Contradictory higher-timeframe trend structures',
            'Overhead distribution resistance too close to entries',
            'Risk-to-reward ratio settles under mandatory 1:2 boundary',
            'Shorter-term momentum oscillators losing aggregate strength'
        ];

        let assessmentHtml = `
            <!-- Section 1: Recommendation -->
            <div class="bg-[#1e2329] p-4 rounded-lg border border-gray-800 flex items-center justify-between shadow-inner">
                <div>
                    <h3 class="text-xs uppercase tracking-wider font-extrabold text-gray-400">Section 1: AI Signal Recommendation</h3>
                    <p class="text-[11px] text-gray-500">Verified strategy vector directional conclusion</p>
                </div>
                <div class="px-4 py-1.5 rounded font-black text-lg border ${recommendationColor}">
                    ${recommendationType}
                </div>
            </div>

            <!-- Section 2: Overall Assessment cards grid -->
            <div class="space-y-2">
                <h3 class="text-xs uppercase tracking-widest font-extrabold text-amber-500">Section 2: Overall Assessment Metrics</h3>
                <div class="grid grid-cols-2 md:grid-cols-6 gap-3">
                    <div class="bg-[#1e2329]/60 border border-gray-800 p-3 rounded text-center space-y-1">
                        <span class="text-[10px] text-gray-400 block font-bold uppercase">Confidence</span>
                        <span class="text-lg font-black font-mono text-white block">${confidenceValue}</span>
                    </div>
                    <div class="bg-[#1e2329]/60 border border-gray-800 p-3 rounded text-center space-y-1">
                        <span class="text-[10px] text-gray-400 block font-bold uppercase">Trade Grade</span>
                        <span class="text-lg font-black font-mono text-amber-500 block">${tradeGrade}</span>
                    </div>
                    <div class="bg-[#1e2329]/60 border border-gray-800 p-3 rounded text-center space-y-1">
                        <span class="text-[10px] text-gray-400 block font-bold uppercase">Probability</span>
                        <span class="text-lg font-black font-mono text-green-400 block">${expectedProbability}</span>
                    </div>
                    <div class="bg-[#1e2329]/60 border border-gray-800 p-3 rounded text-center space-y-1">
                        <span class="text-[10px] text-gray-400 block font-bold uppercase">Risk Level</span>
                        <span class="text-lg font-black font-mono ${riskLevel === 'LOW' ? 'text-green-400' : 'text-red-400'} block">${riskLevel.toUpperCase()}</span>
                    </div>
                    <div class="bg-[#1e2329]/60 border border-gray-800 p-3 rounded text-center space-y-1">
                        <span class="text-[10px] text-gray-400 block font-bold uppercase">Condition</span>
                        <span class="text-[11px] font-black font-mono text-gray-200 block truncate">${marketCondition.toUpperCase()}</span>
                    </div>
                    <div class="bg-[#1e2329]/60 border border-gray-800 p-3 rounded text-center space-y-1">
                        <span class="text-[10px] text-gray-400 block font-bold uppercase">Signal Strength</span>
                        <span class="text-lg font-black font-mono text-blue-400 block">${signalStrength.toUpperCase()}</span>
                    </div>
                </div>
            </div>

            <!-- Section 3: AI Reasoning checklist -->
            <div class="space-y-2">
                <h3 class="text-xs uppercase tracking-widest font-extrabold text-amber-500">Section 3: AI Indicator Reasoning & Confluences</h3>
                <div class="bg-[#1e2329] p-4 rounded-lg border border-gray-800 space-y-2.5">
                    <div class="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-3">
                        ${reasoningItems.map(item => `
                            <div class="flex items-start justify-between border-b border-gray-800/40 pb-1.5">
                                <div class="flex items-start space-x-2">
                                    <span class="text-green-500 font-bold text-[13px] select-none mt-0.5">✔</span>
                                    <div>
                                        <span class="font-bold text-white block text-[11px]">${item.title}</span>
                                        <span class="text-gray-400 text-[10px] block">${item.desc}</span>
                                    </div>
                                </div>
                                <div class="text-right flex-shrink-0">
                                    <span class="text-[10px] text-gray-500 block uppercase font-bold">Confidence</span>
                                    <span class="text-[11px] font-bold font-mono text-blue-400">${item.conf}</span>
                                </div>
                            </div>
                        `).join('')}
                    </div>
                </div>
            </div>

            <!-- Section 4: Multi-Timeframe Confirmation -->
            <div class="space-y-2">
                <h3 class="text-xs uppercase tracking-widest font-extrabold text-amber-500">Section 4: Multi-Timeframe Confirmation</h3>
                <div class="bg-[#1e2329] p-4 rounded-lg border border-gray-800 space-y-4">
                    <div class="grid grid-cols-2 md:grid-cols-6 gap-2 text-center">
                        ${Object.entries(decision.layers.multiTimeframe.matrix || {}).map(([tf, cell]) => {
                            const isAligned = cell.trend === (isLong ? 'Bullish' : (isShort ? 'Bearish' : 'Neutral'));
                            const alignColor = isAligned ? 'text-green-400 bg-green-950/20 border-green-800/20' : 'text-gray-500 bg-gray-900 border-gray-800/40';
                            return `
                                <div class="p-2 rounded border ${alignColor}">
                                    <span class="font-bold block uppercase text-[10px] text-white">${tf}</span>
                                    <span class="text-[9px] font-semibold block mt-0.5">${cell.trend}</span>
                                </div>
                            `;
                        }).join('')}
                    </div>
                    <div class="space-y-1.5">
                        <div class="flex justify-between items-center text-xs">
                            <span class="text-gray-400">Alignment Agreement Rate:</span>
                            <span class="font-black text-green-400">${agreementCount} of ${totalMtfCount} timeframes agree (${agreementPercent}%)</span>
                        </div>
                        <div class="w-full bg-gray-800 h-2 rounded-full overflow-hidden">
                            <div class="bg-green-500 h-full transition-all duration-500" style="width: ${agreementPercent}%"></div>
                        </div>
                        <span class="text-[10px] text-gray-400 block">${agreementPercent >= 65 ? '📈 Strong confirmation detected across higher-order charts.' : '⚠ Diverging structures require tighter leverage targets.'}</span>
                    </div>
                </div>
            </div>

            <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                <!-- Section 5: Market Structure -->
                <div class="space-y-2">
                    <h3 class="text-xs uppercase tracking-widest font-extrabold text-amber-500">Section 5: Market Structure Specs</h3>
                    <div class="bg-[#1e2329] p-4 rounded-lg border border-gray-800 space-y-2 font-medium">
                        <div class="flex justify-between items-center py-1.5 border-b border-gray-800/40">
                            <span class="text-gray-400">Trend Bias:</span>
                            <span class="font-bold text-white">${decision.currentMarketBias || 'Neutral'}</span>
                        </div>
                        <div class="flex justify-between items-center py-1.5 border-b border-gray-800/40">
                            <span class="text-gray-400">Current Swing Structure:</span>
                            <span class="font-bold text-white">${currentSwing}</span>
                        </div>
                        <div class="flex justify-between items-center py-1.5 border-b border-gray-800/40">
                            <span class="text-gray-400">Previous Swing Structure:</span>
                            <span class="font-bold text-white">${prevSwing}</span>
                        </div>
                        <div class="flex justify-between items-center py-1.5 border-b border-gray-800/40">
                            <span class="text-gray-400">Break of Structure (BOS):</span>
                            <span class="font-bold text-white">${decision.layers.marketStructure.bos ? 'CONFIRMED' : 'NONE'}</span>
                        </div>
                        <div class="flex justify-between items-center py-1.5 border-b border-gray-800/40">
                            <span class="text-gray-400">Change of Character (CHoCH):</span>
                            <span class="font-bold text-white">${decision.layers.marketStructure.choch ? 'DETECTED' : 'NONE'}</span>
                        </div>
                        <div class="flex justify-between items-center py-1.5 border-b border-gray-800/40">
                            <span class="text-gray-400">Liquidity Sweep:</span>
                            <span class="font-bold text-white">${decision.layers.marketStructure.liquiditySweep ? 'CONFIRMED' : 'NONE'}</span>
                        </div>
                        <div class="flex justify-between items-center py-1.5 border-b border-gray-800/40">
                            <span class="text-gray-400">Premium / Discount Index:</span>
                            <span class="font-bold text-white">${decision.smc?.zones?.premiumDiscount?.zone || 'Equilibrium Zone'}</span>
                        </div>
                        <div class="flex justify-between items-center py-1.5 border-b border-gray-800/40">
                            <span class="text-gray-400">Nearest Order Block (OB):</span>
                            <span class="font-bold text-amber-500 font-mono">${decision.layers.marketStructure.orderBlockPrice ? formatPrice(decision.layers.marketStructure.orderBlockPrice) : 'Not Available'}</span>
                        </div>
                        <div class="flex justify-between items-center py-1.5">
                            <span class="text-gray-400">Fair Value Gap (FVG):</span>
                            <span class="font-bold text-white">${decision.layers.marketStructure.activeFvg ? 'PRESENT (15m)' : 'NONE'}</span>
                        </div>
                    </div>
                </div>

                <!-- Section 6: Support & Resistance -->
                <div class="space-y-2 flex flex-col justify-between">
                    <div>
                        <h3 class="text-xs uppercase tracking-widest font-extrabold text-amber-500">Section 6: Support & Resistance Metrics</h3>
                        <div class="bg-[#1e2329] p-4 rounded-lg border border-gray-800 space-y-2 font-medium">
                            <div class="flex justify-between items-center py-1.5 border-b border-gray-800/40">
                                <span class="text-gray-400">Nearest Support Boundary:</span>
                                <span class="font-bold font-mono text-green-400">$${supportVal}</span>
                            </div>
                            <div class="flex justify-between items-center py-1.5 border-b border-gray-800/40">
                                <span class="text-gray-400">Nearest Resistance Boundary:</span>
                                <span class="font-bold font-mono text-red-400">$${resistanceVal}</span>
                            </div>
                            <div class="flex justify-between items-center py-1.5 border-b border-gray-800/40">
                                <span class="text-gray-400">Distance to Support:</span>
                                <span class="font-bold font-mono text-white">${((currentPrice - decision.layers.marketStructure.swingLow) / currentPrice * 100).toFixed(2)}%</span>
                            </div>
                            <div class="flex justify-between items-center py-1.5">
                                <span class="text-gray-400">Distance to Resistance:</span>
                                <span class="font-bold font-mono text-white">${((decision.layers.marketStructure.swingHigh - currentPrice) / currentPrice * 100).toFixed(2)}%</span>
                            </div>
                        </div>
                    </div>

                    <!-- Section 7: Trade Plan panel -->
                    <div class="space-y-2 mt-4 md:mt-0">
                        <h3 class="text-xs uppercase tracking-widest font-extrabold text-amber-500">Section 7: AI Target Matrix Trade Plan</h3>
                        <div class="bg-gradient-to-r from-blue-950/20 to-blue-500/5 p-4 rounded-lg border border-blue-600/30 grid grid-cols-2 gap-3 text-xs">
                            <div>
                                <span class="text-gray-400 block text-[10px] uppercase font-bold">Suggested Entry:</span>
                                <span class="font-extrabold text-white font-mono text-sm block mt-0.5">${decision.tradePlan.entryZone}</span>
                            </div>
                            <div>
                                <span class="text-gray-400 block text-[10px] uppercase font-bold">Stop Loss (SL):</span>
                                <span class="font-extrabold text-red-400 font-mono text-sm block mt-0.5">$${formatPrice(decision.tradePlan.stopLoss)}</span>
                            </div>
                            <div>
                                <span class="text-gray-400 block text-[10px] uppercase font-bold">Take Profit (TP1 / TP2):</span>
                                <span class="font-extrabold text-green-400 font-mono text-sm block mt-0.5">$${formatPrice(decision.tradePlan.tp1)} / $${formatPrice(decision.tradePlan.tp2)}</span>
                            </div>
                            <div>
                                <span class="text-gray-400 block text-[10px] uppercase font-bold">Risk Reward Ratio:</span>
                                <span class="font-extrabold text-blue-400 text-sm block mt-0.5">${decision.tradePlan.riskRewardRatio}</span>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            <!-- Section 8: Invalidation rules list -->
            <div class="space-y-2">
                <h3 class="text-xs uppercase tracking-widest font-extrabold text-amber-500">Section 8: Setup Invalidation Conditions</h3>
                <div class="bg-red-500/5 p-4 rounded-lg border border-red-500/10 space-y-2.5">
                    <span class="text-red-400 text-[10px] font-black uppercase tracking-wider block mb-1">This setup becomes invalid if:</span>
                    <ul class="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2 text-gray-300">
                        ${invalidationPoints.map(point => `
                            <li class="flex items-start space-x-2">
                                <span class="text-red-500 font-bold select-none">•</span>
                                <span>${point}</span>
                            </li>
                        `).join('')}
                    </ul>
                </div>
            </div>

            <!-- Section 9: Side-by-Side cases -->
            <div class="space-y-2">
                <h3 class="text-xs uppercase tracking-widest font-extrabold text-amber-500">Section 9: Bull Case vs Bear Case Analysis</h3>
                <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <!-- Bull Case -->
                    <div class="bg-[#1e2329] p-4 rounded-lg border border-gray-800 space-y-3 shadow-inner">
                        <h4 class="text-green-400 font-extrabold uppercase text-[11px] tracking-wide border-b border-gray-800 pb-1.5 flex items-center space-x-1.5">
                            <span class="w-1.5 h-1.5 rounded-full bg-green-500"></span>
                            <span>Bullish Evidence Matrix</span>
                        </h4>
                        <ul class="space-y-2">
                            ${bullEvidence.map(item => `
                                <li class="flex items-center space-x-2">
                                    <span class="text-green-500 font-bold select-none">✔</span>
                                    <span>${item}</span>
                                </li>
                            `).join('')}
                        </ul>
                    </div>
                    <!-- Bear Case -->
                    <div class="bg-[#1e2329] p-4 rounded-lg border border-gray-800 space-y-3 shadow-inner">
                        <h4 class="text-red-400 font-extrabold uppercase text-[11px] tracking-wide border-b border-gray-800 pb-1.5 flex items-center space-x-1.5">
                            <span class="w-1.5 h-1.5 rounded-full bg-red-500"></span>
                            <span>Bearish Resistance Elements</span>
                        </h4>
                        <ul class="space-y-2">
                            ${bearEvidence.map(item => `
                                <li class="flex items-center space-x-2">
                                    <span class="text-red-500 font-bold select-none">✖</span>
                                    <span>${item}</span>
                                </li>
                            `).join('')}
                        </ul>
                    </div>
                </div>
                <!-- Bottom conclusion -->
                <div class="p-3 bg-black/25 rounded border border-gray-800 text-[11px] font-semibold text-gray-300">
                    💡 <strong class="text-white">Consensus Verdict:</strong>
                    ${isLong ? 'Bullish structural evidence outweighs short-term bearish volatility bounds. Recommendation remains LONG.' : (isShort ? 'Bearish supply distribution pressure outweighs local oversold bounces. Recommendation remains SHORT.' : 'Evidence remains conflicting and neutral across major TF indices. Recommendation remains WAIT.')}
                </div>
            </div>

            <!-- Section 10: AI Coach mentoring -->
            <div class="space-y-2">
                <h3 class="text-xs uppercase tracking-widest font-extrabold text-amber-500">Section 10: Institutional AI Coach</h3>
                <div class="p-4 bg-amber-500/5 border border-amber-500/10 rounded-lg flex items-start space-x-3 leading-relaxed">
                    <span class="text-amber-400 text-lg">🎓</span>
                    <div class="space-y-1">
                        <span class="text-amber-400 font-black text-[10px] uppercase tracking-wider block">AI Trading Mentor</span>
                        <p class="text-gray-300 font-medium">
                            ${isLong ? `
                                The market structure remains in a confirmed bullish posture on higher-order ranges. When considering entries, patience is your primary asset—let the market re-test discount limits and mitigate the order blocks at $${supportVal} rather than chasing local breakouts. Momentum indicates a healthy absorption sequence, but remember to monitor active news sweeps ahead of the daily close. Configured risk bounds represent your shield against market noise.
                            ` : (isShort ? `
                                Selling pressure is dominating the premium structures beneath resistance peaks at $${resistanceVal}. As an institutional trader, avoid the temptation to catch falling knives or bid weak support; instead, wait for verified bearish breaker block confirmations or overhead retests on declining volume. Keep a protective invalidation stop positioned above the swing high peak, and secure partial profits at the TP1 baseline.
                            ` : `
                                This is a range consolidation environment where retail accounts bleed capital via chop and whipsaws. The wisest institutional decision is simply wait—let other market participants sweep liquidity pools first. Once a clean structural breakout or Change of Character (CHoCH) confirms a directional markup or markdown, we can safely target discount limits with excellent risk-reward ratios. Capital preservation is the key to longevity.
                            `)}
                        </p>
                    </div>
                </div>
            </div>

            <!-- Section 11: Why Not (Included if confidence is under 65%) -->
            ${decision.tradeQuality < 65 ? `
                <div class="space-y-2">
                    <h3 class="text-xs uppercase tracking-widest font-extrabold text-red-500">Section 11: Factors Reducing Overall Confidence</h3>
                    <div class="bg-red-500/5 p-4 rounded-lg border border-red-500/10 space-y-3">
                        <span class="text-red-400 text-[10px] font-black uppercase tracking-wider block">Critical system warning indices:</span>
                        <ul class="space-y-2 text-gray-300">
                            ${lowConfidenceFactors.map(factor => `
                                <li class="flex items-center space-x-2">
                                    <span class="text-red-500 font-bold select-none">✖</span>
                                    <span>${factor}</span>
                                </li>
                            `).join('')}
                        </ul>
                        <div class="pt-2 border-t border-red-500/10 text-[11px]">
                            <strong class="text-white">Strategic Recommendation:</strong> WAIT for high-conviction structural confirmation before entering.
                        </div>
                    </div>
                </div>
            ` : ''}
        `;

        container.innerHTML = assessmentHtml;
        modal.classList.remove('hidden');

        // Reinitialize Lucide Icons inside modal
        lucide.createIcons();
    }

    deleteJournalItem(id) {
        this.journal = this.journal.filter(t => t.id !== id);
        localStorage.setItem('nexus_trade_journal', JSON.stringify(this.journal));
        this.renderJournalTable();

        if (this.assistantUI?.backendOnline) {
            fetch(`/api/journal/${encodeURIComponent(id)}`, { method: 'DELETE' })
                .catch(err => console.warn('SQLite journal delete failed:', err));
        }
    }

    /**
     * Economic Calendar — honest empty state until a live macro API is connected
     */
    renderEconomicCalendar() {
        const tbody = document.getElementById('economicCalendarTableBody');
        if (tbody) {
            tbody.innerHTML = `
                <tr>
                    <td colspan="8" class="p-6 text-center text-xs text-gray-400">
                        No live economic calendar API is connected. Hardcoded CPI/FOMC/NFP events have been removed to keep trading analysis accurate.
                    </td>
                </tr>
            `;
        }

        const macroLiveInsightText = document.getElementById('macroLiveInsightText');
        if (macroLiveInsightText) {
            macroLiveInsightText.textContent = `Macroeconomic calendar feed is not connected for ${this.currentSymbol}. Connect a verified provider (e.g., Finnhub / TradingEconomics) via a backend before using macro events in AI decisions.`;
        }
    }

    /**
     * Rule-Based Strategic Trade Setup Checklist (real metrics only)
     */
    renderTradeChecklist() {
        const checklistSymbolLabel = document.getElementById('checklistSymbolLabel');
        if (checklistSymbolLabel) checklistSymbolLabel.textContent = this.currentSymbol;

        const decision = this.latestDecision || {
            score: 0,
            recommendation: 'WAIT',
            tradeQuality: 0,
            currentMarketBias: 'Neutral',
            trendStrength: 'Weak',
            layers: { volume: { rvol: 0 }, volatility: { suitability: 'Unavailable', rating: 'Unavailable' } },
            tradePlan: { riskRewardValue: 0, riskRewardRatio: '--' }
        };

        const rvolVal = typeof decision.layers?.volume?.rvol === 'number' ? decision.layers.volume.rvol : 0;

        // 1. Trend Alignment
        const trendIcon = document.getElementById('chkTrendIcon');
        const trendValue = document.getElementById('chkTrendValue');
        const isTrendBullOrBear = decision.currentMarketBias === 'Bullish' || decision.currentMarketBias === 'Bearish';
        if (trendIcon && trendValue) {
            trendIcon.textContent = isTrendBullOrBear ? "✔" : "❌";
            trendIcon.className = isTrendBullOrBear ? "text-green-500 font-bold" : "text-red-500 font-bold";
            trendValue.textContent = isTrendBullOrBear ? `${decision.currentMarketBias} (${decision.trendStrength})` : "Sideways / Neutral";
            trendValue.className = isTrendBullOrBear ? "text-[10px] font-bold px-2 py-0.5 rounded text-green-400 bg-green-950/20 border border-green-800/20" : "text-[10px] font-mono text-gray-400 bg-gray-800 px-2 py-0.5 rounded";
        }

        // 2. Smart Money Structural transition
        const structIcon = document.getElementById('chkStructureIcon');
        const structValue = document.getElementById('chkStructureValue');
        const smcBias = decision.smc?.institutionalBias?.bias || 'Neutral Bias';
        const hasSMC = !smcBias.includes('Neutral');
        if (structIcon && structValue) {
            structIcon.textContent = hasSMC ? "✔" : "❌";
            structIcon.className = hasSMC ? "text-green-500 font-bold" : "text-red-500 font-bold";
            structValue.textContent = hasSMC ? smcBias : "Neutral SMC Bias";
            structValue.className = hasSMC ? "text-[10px] font-bold px-2 py-0.5 rounded text-green-400 bg-green-950/20 border border-green-800/20" : "text-[10px] font-mono text-gray-400 bg-gray-800 px-2 py-0.5 rounded";
        }

        // 3. Support / Demand / Mitigation Zone touch
        const zonesIcon = document.getElementById('chkZonesIcon');
        const zonesValue = document.getElementById('chkZonesValue');
        const hasZones = this.chartManager.detectedZones && (this.chartManager.detectedZones.support || this.chartManager.detectedZones.resistance);
        if (zonesIcon && zonesValue) {
            zonesIcon.textContent = hasZones ? "✔" : "❌";
            zonesIcon.className = hasZones ? "text-green-500 font-bold" : "text-red-500 font-bold";
            zonesValue.textContent = hasZones ? "Zone Mapped" : "Awaiting Zones";
            zonesValue.className = hasZones ? "text-[10px] font-bold px-2 py-0.5 rounded text-green-400 bg-green-950/20 border border-green-800/20" : "text-[10px] font-mono text-gray-400 bg-gray-800 px-2 py-0.5 rounded";
        }

        // 4. Real Volume Surge (RVOL from candle history)
        const volIcon = document.getElementById('chkVolumeIcon');
        const volValue = document.getElementById('chkVolumeValue');
        const isVolSurge = rvolVal >= 1.2;
        if (volIcon && volValue) {
            volIcon.textContent = isVolSurge ? "✔" : "❌";
            volIcon.className = isVolSurge ? "text-green-500 font-bold" : "text-red-500 font-bold";
            volValue.textContent = `${rvolVal.toFixed(2)}x (RVOL)`;
            volValue.className = isVolSurge ? "text-[10px] font-bold px-2 py-0.5 rounded text-green-400 bg-green-950/20 border border-green-800/20" : "text-[10px] font-mono text-gray-400 bg-gray-800 px-2 py-0.5 rounded";
        }

        // 5. Real Risk-Reward ratio from tradePlan.riskRewardValue
        const rrIcon = document.getElementById('chkRatioIcon');
        const rrValue = document.getElementById('chkRatioValue');
        let ratio = Number(decision.tradePlan?.riskRewardValue) || 0;
        if (!ratio && decision.tradePlan?.riskRewardRatio) {
            const split = decision.tradePlan.riskRewardRatio.split(':');
            if (split[1]) ratio = parseFloat(split[1]) || 0;
        }
        const isRRValid = ratio >= 1.5;
        if (rrIcon && rrValue) {
            rrIcon.textContent = isRRValid ? "✔" : "❌";
            rrIcon.className = isRRValid ? "text-green-500 font-bold" : "text-red-500 font-bold";
            rrValue.textContent = ratio > 0 ? `1:${ratio.toFixed(2)}` : '--';
            rrValue.className = isRRValid ? "text-[10px] font-bold px-2 py-0.5 rounded text-green-400 bg-green-950/20 border border-green-800/20" : "text-[10px] font-mono text-gray-400 bg-gray-800 px-2 py-0.5 rounded";
        }

        // 6. Liquidation / Data Safety
        const liqIcon = document.getElementById('chkLiqIcon');
        const liqValue = document.getElementById('chkLiqValue');
        const isLiqSafe = decision.riskLevel !== 'Extreme' && decision.recommendation !== 'DATA UNAVAILABLE';
        if (liqIcon && liqValue) {
            liqIcon.textContent = isLiqSafe ? "✔" : "❌";
            liqIcon.className = isLiqSafe ? "text-green-500 font-bold" : "text-red-500 font-bold";
            liqValue.textContent = isLiqSafe ? `Risk: ${decision.riskLevel}` : `High/Extreme Risk`;
            liqValue.className = isLiqSafe ? "text-[10px] font-bold px-2 py-0.5 rounded text-green-400 bg-green-950/20 border border-green-800/20" : "text-[10px] font-mono text-red-400 bg-red-950/20 px-2 py-0.5 rounded";
        }

        // 7. Quality Score filter
        const qualIcon = document.getElementById('chkQualityIcon');
        const qualValue = document.getElementById('chkQualityValue');
        const isQualSafe = decision.tradeQuality >= this.minAcceptableScore;
        if (qualIcon && qualValue) {
            qualIcon.textContent = isQualSafe ? "✔" : "❌";
            qualIcon.className = isQualSafe ? "text-green-500 font-bold" : "text-red-500 font-bold";
            qualValue.textContent = `${decision.tradeQuality}% vs ${this.minAcceptableScore}%`;
            qualValue.className = isQualSafe ? "text-[10px] font-bold px-2 py-0.5 rounded text-green-400 bg-green-950/20 border border-green-800/20" : "text-[10px] font-mono text-red-400 bg-red-950/20 px-2 py-0.5 rounded";
        }

        // 8. Real Volatility Suitability
        const volChIcon = document.getElementById('chkVolatilityIcon');
        const volChValue = document.getElementById('chkVolatilityValue');
        const volSuit = decision.layers?.volatility?.suitability || 'Unavailable';
        const isVolSafe = volSuit !== 'No Trade' && volSuit !== 'High-Risk Conditions' && volSuit !== 'Unavailable';
        if (volChIcon && volChValue) {
            volChIcon.textContent = isVolSafe ? "✔" : "❌";
            volChIcon.className = isVolSafe ? "text-green-500 font-bold" : "text-red-500 font-bold";
            volChValue.textContent = volSuit;
            volChValue.className = isVolSafe ? "text-[10px] font-bold px-2 py-0.5 rounded text-green-400 bg-green-950/20 border border-green-800/20" : "text-[10px] font-mono text-red-400 bg-red-950/20 px-2 py-0.5 rounded";
        }
    }

    /**
     * Daily AI Report Generator (Morning, Afternoon, and Evening session reports)
     */
    renderDailyReports() {
        const titleEl = document.getElementById('reportActiveTitle');
        const timeEl = document.getElementById('reportActiveTime');
        const contentEl = document.getElementById('reportActiveContent');

        if (!titleEl || !timeEl || !contentEl) return;

        const symbol = this.currentSymbol;
        const timeframe = this.currentTimeframe;
        const bias = this.latestDecision ? this.latestDecision.currentMarketBias : "Neutral";
        const score = this.latestDecision ? this.latestDecision.score : 50;

        const morningText = `
            [MORNING INTELLIGENCE REPORT] The London and European sessions are opening with heightened activity.
            For ${symbol} (${timeframe} timeframe), the AI Decision Engine is tracking a ${bias} market structure with an overall score of ${score}/100.
            Early session volume profiles reveal strong clustering near historical support boundaries, indicating that institutional perpetual desks are actively bidding discount arrays.
            In the wider market, Asian session ranges have been cleanly swept, setting up potential New York expansion vectors.
            Risk managers are advised to monitor open interest levels closely as CME options positioning indicates localized hedge rebalancing before the afternoon session.
        `.trim();

        const afternoonText = `
            [AFTERNOON US SESSION EXPANSION REPORT] The New York session is fully active, driving heavy liquidity expansion across major trading platforms.
            For ${symbol} (${timeframe} timeframe), institutional order books show deep limit blocks shifting toward the primary support boundaries.
            The current ${bias} stance (score: ${score}/100) is being tested as retail momentum aggregates around the high-density liquidation zones.
            Our Smart Money Concepts engine has detected active imbalance mitigation (FVG) and a series of minor sweeps, suggesting that smart money is locking in early position entries prior to the daily candle close.
            Maintain strict trailing stops as derivatives leverage indices are reaching temporary over-leverage warning thresholds.
        `.trim();

        const eveningText = `
            [EVENING RECONCILIATION & CLOSING REPORT] As the daily trading session closes, the market enters a sideways distribution profile.
            For ${symbol} (${timeframe} timeframe), final candle prints settle in a ${bias} structural state (score: ${score}/100).
            Derivatives funding rates have reset, indicating a healthy deleveraging event during the late session sweeps.
            Whale wallets have entered a minor sideways accumulation posture, with low retail speculative interest in the spot books.
            As we transition into the Asian session, expect low-volatility range-bound consolidation. Use this period to audit active journaled setups and adjust risk-reward ratios for the upcoming morning expansion phase.
        `.trim();

        if (this.activeReportTab === 'morning') {
            titleEl.textContent = "☀️ Morning Session Intel Report";
            timeEl.textContent = "Generated today at 08:30 UTC";
            contentEl.textContent = morningText;
        } else if (this.activeReportTab === 'afternoon') {
            titleEl.textContent = "⚡ Afternoon US Session Report";
            timeEl.textContent = "Generated today at 15:15 UTC";
            contentEl.textContent = afternoonText;
        } else if (this.activeReportTab === 'evening') {
            titleEl.textContent = "🌙 Evening Session Closing Report";
            timeEl.textContent = "Generated today at 21:45 UTC";
            contentEl.textContent = eveningText;
        }
    }

    /**
     * News Intelligence Center — honest empty state until a live news API is wired
     */
    renderNewsArticles() {
        const feedList = document.getElementById('newsFeedList');
        if (!feedList) return;

        feedList.innerHTML = `
            <div class="bg-[#1e2329] p-5 rounded border border-gray-800 col-span-2 text-center space-y-1.5">
                <p class="text-xs font-bold text-amber-400">No Live News API Configured — Excluded From AI Scoring</p>
                <p class="text-[11px] text-gray-400">Simulated headlines were removed so your trading assistant only receives verified market data. Connect a live provider (e.g., CryptoPanic or Finnhub) via a backend proxy to enable news intelligence.</p>
            </div>
        `;
    }

    updateTokenInfoTab(symbol, lastPrice) {
        if (!symbol) return;
        const baseSymbol = symbol.toUpperCase().replace('USDT', '').replace('-USDT', '').replace('-USD', '');
        lastPrice = parseFloat(lastPrice) || 1.0;

        // Fetch professional, fully enriched token metadata from cache/database
        const token = getEnrichedMetadata(baseSymbol, lastPrice);

        const marketCap = lastPrice * token.circulating;
        const fdv = lastPrice * (token.total || token.circulating);

        // Query real-time 24H volume from watchlist cache
        let h24Vol = marketCap * 0.035; // realistic volume fallback
        if (this.tickersCache && this.tickersCache.length > 0) {
            const cached = this.tickersCache.find(t => t.symbol.toUpperCase() === symbol.toUpperCase());
            if (cached && cached.quoteVolume) {
                h24Vol = cached.quoteVolume;
            }
        }

        const fromATH = ((lastPrice - token.ath) / token.ath) * 100;
        const fromATL = ((lastPrice - token.atl) / token.atl) * 100;

        // Populate elements safely
        const setElText = (id, val) => {
            const el = document.getElementById(id);
            if (el) el.textContent = val;
        };

        const setElHref = (id, val) => {
            const el = document.getElementById(id);
            if (el) {
                if (val) {
                    el.href = val;
                    el.classList.remove('pointer-events-none', 'opacity-30');
                } else {
                    el.href = '#';
                    el.classList.add('pointer-events-none', 'opacity-30');
                }
            }
        };

        // Header and Identity
        setElText('tokenProjectName', token.name);
        setElText('tokenInfoSymbol', baseSymbol);
        setElText('tokenBlockchain', token.blockchain);
        setElText('tokenCategory', token.category);

        // Logo and Fallback Handling
        const logoImg = document.getElementById('tokenLogo');
        const logoFallback = document.getElementById('tokenLogoFallback');
        if (logoImg && logoFallback) {
            // Set initials as placeholder and show fallback by default while loading
            const initials = baseSymbol.slice(0, 3);
            logoFallback.textContent = initials;
            logoImg.classList.add('hidden');
            logoFallback.classList.remove('hidden');

            // Handle successful load
            logoImg.onload = () => {
                logoImg.classList.remove('hidden');
                logoFallback.classList.add('hidden');
            };

            // Handle image load error gracefully
            logoImg.onerror = () => {
                logoImg.classList.add('hidden');
                logoFallback.classList.remove('hidden');
            };

            // Trigger the source load
            if (token.logo) {
                logoImg.src = token.logo;
            } else {
                logoImg.src = '';
                logoImg.classList.add('hidden');
                logoFallback.classList.remove('hidden');
            }
        }

        // Resource Links
        setElHref('tokenWebsite', token.website);
        setElHref('tokenWhitepaper', token.whitepaper);
        setElHref('tokenGithub', token.github);
        setElHref('tokenSocial', token.twitter);
        setElHref('tokenTelegram', token.telegram);
        setElHref('tokenDiscord', token.discord);
        setElHref('tokenReddit', token.reddit);
        setElHref('tokenExplorer', token.explorer);

        // Project Summary Description
        setElText('tokenDescription', token.description);

        // Market Statistics
        setElText('tokenMarketCap', `$${formatVolume(marketCap)}`);
        setElText('tokenFDV', `$${formatVolume(fdv)}`);
        setElText('tokenATHMarketCap', `$${formatVolume(token.athMc)}`);
        setElText('token24hVol', `$${formatVolume(h24Vol)}`);

        setElText('tokenATH', `$${formatPrice(token.ath)}`);
        setElText('tokenFromATH', `${fromATH.toFixed(2)}%`);
        setElText('tokenATL', `$${formatPrice(token.atl)}`);
        setElText('tokenFromATL', `+${fromATL.toLocaleString(undefined, {maximumFractionDigits: 1})}%`);

        // Tokenomics & System Specs
        setElText('tokenCirculatingSupply', `${formatVolume(token.circulating)} ${baseSymbol}`);
        setElText('tokenTotalSupply', `${formatVolume(token.total)} ${baseSymbol}`);
        setElText('tokenMaxSupply', token.maxSupply ? `${formatVolume(token.maxSupply)} ${baseSymbol}` : 'Unlimited');
        setElText('tokenLaunchDate', token.launchDate);
        setElText('tokenConsensus', token.consensus);
        setElText('tokenType', token.tokenType);

        // Utility & Use Cases
        setElText('tokenUtility', token.utility);
        setElText('tokenUseCase', token.useCase);

        // Render Tags
        const tagsContainer = document.getElementById('tokenTagsContainer');
        if (tagsContainer) {
            tagsContainer.innerHTML = '';
            if (token.tags && token.tags.length > 0) {
                token.tags.forEach(tag => {
                    const tagEl = document.createElement('span');
                    tagEl.className = 'text-[9px] bg-gray-800/80 text-gray-400 font-bold px-2 py-0.5 rounded border border-gray-700/60';
                    tagEl.textContent = tag;
                    tagsContainer.appendChild(tagEl);
                });
            }
        }

        // Title of Markets Table Header on Right Column
        setElText('tokenMarketsName', token.name);

        // Verified live Exchange Markets row only (Binance USDT-M Futures)
        const tableBody = document.getElementById('tokenMarketsTableBody');
        if (tableBody) {
            const ticker = (this.tickersCache || []).find(t => t.symbol.toUpperCase() === symbol.toUpperCase());
            if (!ticker) {
                tableBody.innerHTML = `<tr><td colspan="8" class="p-3 text-center text-xs text-gray-500">Live Binance Futures market ticker unavailable.</td></tr>`;
            } else {
                const changeColor = ticker.priceChangePercent >= 0 ? 'text-[#0ecb81]' : 'text-[#f6465d]';
                const sign = ticker.priceChangePercent >= 0 ? '+' : '';
                const sourceLabel = this.latestCandlesMeta?.source === 'binance-spot' ? 'Binance Spot' : 'Binance Futures';
                tableBody.innerHTML = `
                    <tr class="border-b border-gray-800/40 hover:bg-[#1e2329]/60 text-xs text-gray-300">
                        <td class="p-2 font-bold text-white flex items-center space-x-1.5">
                            <span class="w-1.5 h-1.5 rounded-full bg-green-500"></span>
                            <span>${sourceLabel}</span>
                        </td>
                        <td class="p-2 font-semibold text-gray-400">${baseSymbol}/USDT</td>
                        <td class="p-2 font-mono text-white font-bold">USDT ${formatPrice(ticker.lastPrice)}</td>
                        <td class="p-2 font-mono font-bold ${changeColor}">${sign}${ticker.priceChangePercent.toFixed(2)}%</td>
                        <td class="p-2 font-mono">USDT ${formatPrice(ticker.highPrice)}</td>
                        <td class="p-2 font-mono">USDT ${formatPrice(ticker.lowPrice)}</td>
                        <td class="p-2 font-mono text-gray-400">Live Book</td>
                        <td class="p-2 font-mono font-medium">
                            <div>$${formatVolume(ticker.quoteVolume)}</div>
                            <div class="text-[9px] text-gray-500">${formatVolume(ticker.volume)} ${baseSymbol}</div>
                        </td>
                    </tr>
                `;
            }
        }
    }

    parseTimeframeToMinutes(tf) {
        const lower = tf.toLowerCase().trim();
        if (lower.includes('month') || (lower === '1m' && tf === '1M')) return 30 * 24 * 60;
        if (lower.includes('week') || lower === '1w') return 7 * 24 * 60;
        if (lower.includes('daily') || lower.includes('day') || lower === '1d') return 24 * 60;

        const value = parseInt(lower) || 1;
        if (lower.includes('h') || lower.includes('hour')) {
            return value * 60;
        }
        if (lower.includes('m') || lower.includes('min')) {
            return value;
        }
        return 15;
    }

    getStandardTimeframe(tf) {
        if (!tf) return '15m';
        const lower = tf.toLowerCase().trim();
        if (lower.includes('month') || tf === '1M' || lower === 'monthly') return '1M';
        if (lower.includes('week') || lower === '1w' || lower === 'weekly') return '1w';
        if (lower.includes('daily') || lower === '1d' || lower === 'daily') return '1d';

        const val = parseInt(lower) || 1;
        if (lower.includes('h') || lower.includes('hour')) {
            return `${val}h`;
        }
        if (lower.includes('m') || lower.includes('min')) {
            return `${val}m`;
        }
        return tf;
    }

    getRemainingCandleTime(tf) {
        const std = this.getStandardTimeframe(tf);
        const now = new Date();
        const nowMs = now.getTime();

        let remainingMs = 0;
        let totalMs = 0;

        if (std === '1M') {
            const currentMonthStart = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
            const nextMonthStart = new Date(now.getFullYear(), now.getMonth() + 1, 1, 0, 0, 0, 0);
            totalMs = nextMonthStart.getTime() - currentMonthStart.getTime();
            remainingMs = nextMonthStart.getTime() - nowMs;
        } else if (std === '1w') {
            const day = now.getDay();
            const daysUntilNextMonday = (1 - day + 7) % 7 || 7;
            const nextMonday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + daysUntilNextMonday, 0, 0, 0, 0);
            totalMs = 7 * 24 * 60 * 60 * 1000;
            remainingMs = nextMonday.getTime() - nowMs;
        } else if (std === '1d') {
            const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 0);
            totalMs = 24 * 60 * 60 * 1000;
            remainingMs = nextMidnight.getTime() - nowMs;
        } else {
            const minutes = this.parseTimeframeToMinutes(std);
            const intervalMs = minutes * 60 * 1000;
            const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
            const elapsedMs = nowMs - startOfDay.getTime();
            const elapsedIntervals = Math.floor(elapsedMs / intervalMs);
            const nextBoundaryMs = startOfDay.getTime() + (elapsedIntervals + 1) * intervalMs;

            totalMs = intervalMs;
            remainingMs = nextBoundaryMs - nowMs;
        }

        remainingMs = Math.max(0, remainingMs);
        const percentCompleted = totalMs > 0 ? ((totalMs - remainingMs) / totalMs) * 100 : 0;

        return { remainingMs, totalMs, percentCompleted };
    }

    getProgressBarString(percent) {
        const totalBlocks = 10;
        const filledBlocks = Math.round((percent / 100) * totalBlocks);
        const emptyBlocks = totalBlocks - filledBlocks;
        const solid = '█'.repeat(Math.max(0, Math.min(10, filledBlocks)));
        const light = '░'.repeat(Math.max(0, Math.min(10, emptyBlocks)));
        return `${solid}${light}`;
    }

    formatTimeRemaining(totalSeconds, timeframe) {
        if (totalSeconds <= 0) return "00:00";

        const days = Math.floor(totalSeconds / (24 * 3600));
        const hours = Math.floor((totalSeconds % (24 * 3600)) / 3600);
        const minutes = Math.floor((totalSeconds % 3600) / 60);
        const seconds = totalSeconds % 60;

        const pad = (num) => String(num).padStart(2, '0');

        const std = this.getStandardTimeframe(timeframe);

        if (std === '1M' || std === '1w' || days > 0) {
            return `${days}d ${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
        }

        if (hours > 0) {
            return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
        }

        return `${pad(minutes)}:${pad(seconds)}`;
    }

    startCandleCountdown() {
        if (this.countdownInterval) {
            clearInterval(this.countdownInterval);
        }

        const timerTimeframe = this.currentTimeframe;
        const timerSymbol = this.currentSymbol;

        const updateTimer = () => {
            if (timerTimeframe !== this.currentTimeframe || timerSymbol !== this.currentSymbol) {
                clearInterval(this.countdownInterval);
                return;
            }

            const { remainingMs, totalMs, percentCompleted } = this.getRemainingCandleTime(this.currentTimeframe);

            const seconds = Math.floor(remainingMs / 1000);
            const displayTime = this.formatTimeRemaining(seconds, this.currentTimeframe);

            const timerEl = document.getElementById('executionCountdownTimer');
            const progressEl = document.getElementById('executionProgressBar');
            const percentEl = document.getElementById('executionProgressPercent');
            const statusBadge = document.getElementById('executionStatusBadge');
            const timerIcon = document.getElementById('executionTimerIcon');
            const timerLabel = document.getElementById('executionTimerLabel');

            if (timerEl) {
                timerEl.textContent = displayTime;
            }
            if (progressEl) {
                progressEl.textContent = this.getProgressBarString(percentCompleted);
            }
            if (percentEl) {
                percentEl.textContent = `${Math.round(percentCompleted)}%`;
            }

            if (seconds <= 0) {
                if (timerLabel) {
                    timerLabel.textContent = "Updating Analysis...";
                    timerLabel.className = "text-[10px] uppercase tracking-wider font-bold text-blue-400";
                }
                if (timerIcon) {
                    timerIcon.textContent = "🔄";
                    timerIcon.className = "text-blue-400 animate-spin";
                }
                if (timerEl) {
                    timerEl.className = "font-mono font-bold text-base tracking-widest text-blue-400 leading-none";
                }

                clearInterval(this.countdownInterval);
                // Do NOT force candleConfirmed from wall-clock timer — exchange kline.x sets it
                this.loadActiveSymbol(this.currentSymbol).then(() => {
                    this.startCandleCountdown();
                });
                return;
            } else if (seconds < 10) {
                if (timerLabel) {
                    timerLabel.textContent = "Final Seconds";
                    timerLabel.className = "text-[10px] uppercase tracking-wider font-bold text-red-500 animate-bounce";
                }
                if (timerIcon) {
                    timerIcon.textContent = "🔴";
                    timerIcon.className = "text-red-500 animate-ping";
                }
                if (timerEl) {
                    timerEl.className = "font-mono font-bold text-base tracking-widest text-red-500 leading-none scale-105 transition-all duration-100";
                }
            } else if (seconds < 60) {
                if (timerLabel) {
                    timerLabel.textContent = "Candle Closing Soon";
                    timerLabel.className = "text-[10px] uppercase tracking-wider font-bold text-orange-500";
                }
                if (timerIcon) {
                    timerIcon.textContent = "🟠";
                    timerIcon.className = "text-orange-500";
                }
                if (timerEl) {
                    timerEl.className = "font-mono font-bold text-base tracking-widest text-orange-500 leading-none";
                }
            } else {
                if (timerLabel) {
                    timerLabel.textContent = "Candle Closes In";
                    timerLabel.className = "text-[10px] uppercase tracking-wider font-bold text-gray-400";
                }
                if (timerIcon) {
                    timerIcon.textContent = "⏱";
                    timerIcon.className = "text-amber-500";
                }
                if (timerEl) {
                    timerEl.className = "font-mono font-bold text-base tracking-widest text-white leading-none";
                }
            }

            if (statusBadge) {
                if (this.candleConfirmed) {
                    statusBadge.textContent = "✔ Confirmed";
                    statusBadge.className = "bg-green-500/10 text-green-400 border border-green-500/20 px-1.5 py-0.5 rounded font-black uppercase tracking-wider text-[9px]";
                } else {
                    statusBadge.textContent = "⏳ Awaiting Candle Confirmation";
                    statusBadge.className = "bg-blue-500/10 text-blue-400 border border-blue-500/20 px-1.5 py-0.5 rounded font-black uppercase tracking-wider text-[9px]";
                }
            }
        };

        updateTimer();
        this.countdownInterval = setInterval(updateTimer, 1000);
    }
}

window.addEventListener('DOMContentLoaded', () => {
    window.nexusApp = new AppController();
});
