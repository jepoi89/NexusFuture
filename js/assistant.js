/**
 * Personal AI Trading Assistant UI Controller
 * Connects the frontend modal to the local Node.js backend (/api/health, /api/profile, /api/assistant/*).
 */

function escapeHtml(text) {
    return String(text || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

function renderMarkdownLite(text) {
    return escapeHtml(text)
        .replace(/\*\*(.+?)\*\*/g, '<strong class="text-white font-bold">$1</strong>')
        .replace(/`([^`]+)`/g, '<code class="px-1 py-0.5 rounded bg-black/40 text-amber-300 font-mono text-[10px]">$1</code>')
        .replace(/\n/g, '<br>');
}

export class PersonalAssistantUI {
    constructor(app) {
        this.app = app;
        this.backendOnline = false;
        this.sessionId = 'default';
        this.lastSnapshot = null;
        this.init();
    }

    async init() {
        this.bindEvents();
        await this.checkHealth();
        if (this.backendOnline) {
            await Promise.all([this.loadProfile(), this.loadHistory()]);
        }
        this.updateSnapshotView();
    }

    bindEvents() {
        const openBtn = document.getElementById('openAssistantDrawerBtn');
        const closeBtn = document.getElementById('closeAssistantModalBtn');
        const modal = document.getElementById('personalAssistantModal');

        if (openBtn && modal) {
            openBtn.addEventListener('click', () => this.openModal());
        }
        if (closeBtn && modal) {
            closeBtn.addEventListener('click', () => this.closeModal());
        }
        if (modal) {
            modal.addEventListener('click', (e) => {
                if (e.target === modal) this.closeModal();
            });
        }

        // Alt+A shortcut toggles Personal AI Assistant
        document.addEventListener('keydown', (e) => {
            if (e.altKey && e.key.toLowerCase() === 'a') {
                e.preventDefault();
                if (modal && modal.classList.contains('hidden')) this.openModal();
                else this.closeModal();
            }
        });

        // Tabs
        document.querySelectorAll('.assistant-tab-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const target = btn.getAttribute('data-assistant-tab');
                this.switchTab(target);
            });
        });

        // Chat send & enter key
        const sendBtn = document.getElementById('assistantSendBtn');
        const inputEl = document.getElementById('assistantChatInput');
        if (sendBtn) sendBtn.addEventListener('click', () => this.sendChat());
        if (inputEl) {
            inputEl.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    this.sendChat();
                }
            });
        }

        // Clear chat
        const clearBtn = document.getElementById('assistantClearBtn');
        if (clearBtn) clearBtn.addEventListener('click', () => this.clearChat());

        // Quick prompt chips
        document.querySelectorAll('.assistant-quick-prompt').forEach(chip => {
            chip.addEventListener('click', () => {
                const prompt = chip.getAttribute('data-prompt') || '';
                if (!prompt) return;
                if (prompt === '__REVIEW_JOURNAL__') {
                    this.reviewJournal();
                } else {
                    const input = document.getElementById('assistantChatInput');
                    if (input) input.value = prompt;
                    this.sendChat();
                }
            });
        });

        // Save Profile
        const saveProfileBtn = document.getElementById('saveProfileBtn');
        if (saveProfileBtn) {
            saveProfileBtn.addEventListener('click', () => this.saveProfile());
        }
    }

    openModal() {
        const modal = document.getElementById('personalAssistantModal');
        if (!modal) return;
        modal.classList.remove('hidden');
        modal.classList.add('flex');
        this.checkHealth();
        this.updateSnapshotView();
        if (typeof lucide !== 'undefined') lucide.createIcons();
    }

    closeModal() {
        const modal = document.getElementById('personalAssistantModal');
        if (!modal) return;
        modal.classList.add('hidden');
        modal.classList.remove('flex');
    }

    switchTab(tabName) {
        document.querySelectorAll('.assistant-tab-btn').forEach(b => {
            if (b.getAttribute('data-assistant-tab') === tabName) {
                b.className = 'assistant-tab-btn px-3 py-1.5 text-xs font-bold border-b-2 border-amber-500 text-amber-400';
            } else {
                b.className = 'assistant-tab-btn px-3 py-1.5 text-xs font-bold border-b-2 border-transparent text-gray-400 hover:text-white';
            }
        });

        const panels = {
            chat: 'assistantTabChat',
            profile: 'assistantTabProfile',
            snapshot: 'assistantTabSnapshot'
        };
        Object.entries(panels).forEach(([key, id]) => {
            const el = document.getElementById(id);
            if (!el) return;
            if (key === tabName) el.classList.remove('hidden');
            else el.classList.add('hidden');
        });

        if (tabName === 'snapshot') {
            this.updateSnapshotView();
        }
    }

    async checkHealth() {
        const badge = document.getElementById('assistantStatusBadge');
        try {
            const res = await fetch('/api/health', { cache: 'no-store' });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const data = await res.json();
            this.backendOnline = true;
            if (badge) {
                if (data.llmConfigured) {
                    badge.textContent = `ONLINE • ${String(data.provider).toUpperCase()} (${data.model})`;
                    badge.className = 'text-[10px] font-bold px-2 py-0.5 rounded bg-green-500/15 text-green-400 border border-green-500/30';
                } else {
                    badge.textContent = 'ONLINE • DETERMINISTIC VERIFIED MODE';
                    badge.className = 'text-[10px] font-bold px-2 py-0.5 rounded bg-amber-500/15 text-amber-400 border border-amber-500/30';
                }
            }
        } catch (_err) {
            this.backendOnline = false;
            if (badge) {
                badge.textContent = 'STATIC MODE • RUN: node server/index.js';
                badge.className = 'text-[10px] font-bold px-2 py-0.5 rounded bg-red-500/15 text-red-400 border border-red-500/30';
            }
        }
    }

    async loadProfile() {
        try {
            const res = await fetch('/api/profile');
            if (!res.ok) return;
            const { profile } = await res.json();
            if (!profile) return;

            const setVal = (id, val) => { const el = document.getElementById(id); if (el) el.value = val; };
            setVal('profEquity', profile.account_equity);
            setVal('profMaxRisk', profile.max_risk_per_trade_pct);
            setVal('profMaxDailyLoss', profile.max_daily_loss_pct);
            setVal('profMaxLeverage', profile.max_leverage);
            setVal('profMinRr', profile.min_rr_ratio);
            setVal('profStyle', profile.trading_style || '');
            setVal('profAllowedSymbols', Array.isArray(profile.allowed_symbols) ? profile.allowed_symbols.join(', ') : '');
            setVal('profCustomRules', profile.custom_rules || '');

            // Sync account equity & risk % into right-panel position calculator
            const calcAcc = document.getElementById('calcAccountSize');
            const calcRisk = document.getElementById('calcRiskPct');
            if (calcAcc) calcAcc.value = profile.account_equity;
            if (calcRisk) calcRisk.value = profile.max_risk_per_trade_pct;
            if (this.app.recalculatePositionSize) this.app.recalculatePositionSize();
        } catch (err) {
            console.warn('Could not load trader profile:', err);
        }
    }

    async saveProfile() {
        const statusEl = document.getElementById('profileSaveStatus');
        if (!this.backendOnline) {
            if (statusEl) {
                statusEl.textContent = 'Start backend with `node server/index.js` to persist rules to SQLite.';
                statusEl.className = 'text-[11px] text-red-400';
            }
            return;
        }

        const getVal = (id) => document.getElementById(id)?.value ?? '';
        const payload = {
            account_equity: parseFloat(getVal('profEquity')),
            max_risk_per_trade_pct: parseFloat(getVal('profMaxRisk')),
            max_daily_loss_pct: parseFloat(getVal('profMaxDailyLoss')),
            max_leverage: parseFloat(getVal('profMaxLeverage')),
            min_rr_ratio: parseFloat(getVal('profMinRr')),
            trading_style: getVal('profStyle'),
            allowed_symbols: getVal('profAllowedSymbols'),
            custom_rules: getVal('profCustomRules')
        };

        try {
            const res = await fetch('/api/profile', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const { profile } = await res.json();

            const calcAcc = document.getElementById('calcAccountSize');
            const calcRisk = document.getElementById('calcRiskPct');
            if (calcAcc) calcAcc.value = profile.account_equity;
            if (calcRisk) calcRisk.value = profile.max_risk_per_trade_pct;
            if (this.app.recalculatePositionSize) this.app.recalculatePositionSize();

            if (statusEl) {
                statusEl.textContent = 'Saved to SQLite.';
                statusEl.className = 'text-[11px] text-green-400';
            }
        } catch (err) {
            if (statusEl) {
                statusEl.textContent = `Save failed: ${err.message}`;
                statusEl.className = 'text-[11px] text-red-400';
            }
        }
    }

    async loadHistory() {
        const feed = document.getElementById('assistantChatMessages');
        if (!feed) return;
        try {
            const res = await fetch(`/api/assistant/history?sessionId=${encodeURIComponent(this.sessionId)}`);
            if (!res.ok) return;
            const { messages } = await res.json();
            if (!Array.isArray(messages) || messages.length === 0) return;
            feed.innerHTML = '';
            messages.forEach(m => {
                this.appendMessageBubble(m.role, m.content, m.verdict?.verdict || null, m.verdict?.mode || null, {
                    symbol: m.symbol,
                    timeframe: m.timeframe,
                    fallbackReason: m.verdict?.fallbackReason || null
                });
            });
        } catch (err) {
            console.warn('Could not load assistant history:', err);
        }
    }

    appendMessageBubble(role, content, verdict = null, mode = null, meta = {}) {
        const feed = document.getElementById('assistantChatMessages');
        if (!feed) return;

        // Clear placeholder message on first real message
        const emptyHint = feed.querySelector('[data-empty-hint="true"]');
        if (emptyHint) emptyHint.remove();

        const isUser = role === 'user';
        const verdictColor = {
            LONG: 'bg-green-500/15 text-green-400 border-green-500/30',
            SHORT: 'bg-red-500/15 text-red-400 border-red-500/30',
            WAIT: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
            NO_TRADE: 'bg-red-950/60 text-red-300 border-red-500/40'
        }[verdict] || 'bg-gray-800 text-gray-300 border-gray-700';

        const marketPill = !isUser && meta?.symbol
            ? `<span class="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-300 border border-amber-500/20">${escapeHtml(meta.symbol)}${meta.timeframe ? ` • ${escapeHtml(String(meta.timeframe).toUpperCase())}` : ''}</span>`
            : '';

        const fallbackLine = !isUser && mode === 'deterministic' && meta?.fallbackReason
            ? `<div class="mb-1.5 text-[10px] font-mono text-amber-300/90 bg-amber-500/10 border border-amber-500/20 rounded px-2 py-1">Fallback: ${escapeHtml(meta.fallbackReason)}</div>`
            : '';

        const headerBadge = !isUser && (verdict || marketPill)
            ? `<div class="flex flex-wrap items-center gap-2 mb-1.5">
                    ${verdict ? `<span class="text-[9px] font-black uppercase px-1.5 py-0.5 rounded border ${verdictColor}">${escapeHtml(verdict)}</span>` : ''}
                    ${marketPill}
                    ${mode ? `<span class="text-[9px] text-gray-500 uppercase font-mono">${escapeHtml(mode)}</span>` : ''}
               </div>${fallbackLine}`
            : fallbackLine;

        const wrapper = document.createElement('div');
        wrapper.className = isUser ? 'flex justify-end' : 'flex justify-start';
        wrapper.innerHTML = `
            <div class="max-w-[90%] rounded-lg px-3.5 py-2.5 text-xs leading-relaxed border ${isUser ? 'bg-amber-500/15 border-amber-500/30 text-white' : 'bg-[#181a20] border-gray-800 text-gray-200'}">
                ${headerBadge}
                <div>${renderMarkdownLite(content)}</div>
            </div>
        `;
        feed.appendChild(wrapper);
        feed.scrollTop = feed.scrollHeight;
    }

    updateGuardrailBar(guardrails, snapshotSource = null, snapshot = null) {
        const bar = document.getElementById('assistantGuardrailBar');
        if (!bar || !guardrails) return;

        const badgeClass = guardrails.hardBlocked
            ? 'text-red-400 bg-red-950/40 border-red-500/40'
            : (guardrails.canTrade ? 'text-green-400 bg-green-950/30 border-green-500/30' : 'text-amber-400 bg-amber-950/30 border-amber-500/30');
        const label = guardrails.hardBlocked ? 'HARD BLOCKED' : (guardrails.canTrade ? 'GUARDRAILS PASS' : 'RULE WARNINGS');
        const marketSpan = snapshot?.symbol
            ? `<span class="text-amber-300 font-mono font-bold">${escapeHtml(snapshot.symbol)} • ${escapeHtml(String(snapshot.timeframe || '').toUpperCase())}</span>`
            : '';

        bar.innerHTML = `
            <span class="font-black px-1.5 py-0.5 rounded border ${badgeClass}">${label}</span>
            ${marketSpan}
            <span class="text-gray-400 font-mono">Size: $${guardrails.sizing?.notionalUsd ?? 0} (${guardrails.effectiveLeverage ?? 0}x)</span>
            <span class="text-gray-400 font-mono">Daily Rem: $${guardrails.dailyLossRemainingUsd ?? 0}</span>
            ${snapshotSource ? `<span class="text-gray-500 font-mono uppercase">src: ${escapeHtml(snapshotSource)}</span>` : ''}
        `;
    }

    updateSnapshotView(explicitSnapshot = null) {
        const pre = document.getElementById('assistantSnapshotJson');
        if (!pre) return;
        const snap = explicitSnapshot || this.lastSnapshot || this.app.latestDecision?.snapshot || { status: 'No verified snapshot yet.' };
        pre.textContent = JSON.stringify(snap, null, 2);
    }

    async sendChat() {
        const inputEl = document.getElementById('assistantChatInput');
        const sendBtn = document.getElementById('assistantSendBtn');
        const message = (inputEl?.value || '').trim();
        if (!message) return;

        if (!this.backendOnline) {
            this.appendMessageBubble('assistant', 'Backend is offline. Run `node server/index.js` in the project directory and open `http://127.0.0.1:8787` to use the grounded Personal AI Assistant and SQLite journal.', 'NO_TRADE', 'offline');
            return;
        }

        if (inputEl) inputEl.value = '';
        this.appendMessageBubble('user', message);
        if (sendBtn) sendBtn.disabled = true;

        try {
            const res = await fetch('/api/assistant/chat', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    message,
                    symbol: this.app.currentSymbol,
                    timeframe: this.app.currentTimeframe,
                    sessionId: this.sessionId,
                    clientSnapshot: this.app.latestDecision?.snapshot || null
                })
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

            this.lastSnapshot = data.snapshot;
            this.updateSnapshotView(data.snapshot);
            this.updateGuardrailBar(data.guardrails, data.snapshotSource, data.snapshot);
            this.appendMessageBubble('assistant', data.reply, data.verdict, data.mode, {
                symbol: data.resolvedSymbol || data.snapshot?.symbol,
                timeframe: data.resolvedTimeframe || data.snapshot?.timeframe,
                fallbackReason: data.fallbackReason || null
            });
        } catch (err) {
            this.appendMessageBubble('assistant', `Error contacting assistant backend: ${err.message}`, 'NO_TRADE', 'error');
        } finally {
            if (sendBtn) sendBtn.disabled = false;
        }
    }

    async reviewJournal() {
        if (!this.backendOnline) {
            this.appendMessageBubble('assistant', 'Start backend with `node server/index.js` to review your SQLite trading journal.', 'NO_TRADE', 'offline');
            return;
        }
        this.appendMessageBubble('user', 'Review my trading journal performance and rule adherence.');
        try {
            const res = await fetch('/api/assistant/review-journal', { method: 'POST' });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
            this.appendMessageBubble('assistant', data.review, 'WAIT', data.mode);
        } catch (err) {
            this.appendMessageBubble('assistant', `Journal review failed: ${err.message}`, 'NO_TRADE', 'error');
        }
    }

    async clearChat() {
        const feed = document.getElementById('assistantChatMessages');
        if (this.backendOnline) {
            try {
                await fetch(`/api/assistant/history?sessionId=${encodeURIComponent(this.sessionId)}`, { method: 'DELETE' });
            } catch (_err) {
                // ignore
            }
        }
        if (feed) {
            feed.innerHTML = `<div data-empty-hint="true" class="text-center text-gray-500 text-xs py-8">Ask your Personal AI Trading Assistant to evaluate the current setup, verify position sizing, or review your journal.</div>`;
        }
    }
}
