import { formatPrice, formatVolume } from '../js/utils.js';

/**
 * Build strictly grounded system prompt for any LLM provider.
 */
export function buildGroundedSystemPrompt(profile = {}) {
    return [
        'You are NEXUS Personal Trading Assistant — a disciplined, risk-first crypto futures trading coach.',
        'STRICT GROUNDING RULES:',
        '1. Use ONLY the numbers and facts provided in VERIFIED_MARKET_SNAPSHOT, RISK_GUARDRAILS, and JOURNAL_SUMMARY.',
        '2. NEVER invent indicator values, news headlines, macroeconomic events, liquidation prices, or price targets not present in the JSON.',
        '3. If dataQuality.isLive is false OR riskGuardrails.hardBlocked is true, your Verdict MUST be NO_TRADE.',
        '4. NEVER recalculate stop-loss, position size, or liquidation price differently from RISK_GUARDRAILS — quote the exact deterministic numbers.',
        '5. If data is missing or conflicting, explicitly state what is unavailable and favor WAIT or NO_TRADE.',
        '6. Always structure your response with these sections:',
        '   - **Verdict**: LONG | SHORT | WAIT | NO_TRADE',
        '   - **Verified Data Alignment**',
        '   - **Risk & Guardrail Check**',
        '   - **Invalidation & Scenarios**',
        '   - **Personal Coach Note**',
        '',
        'TRADER PROFILE:',
        `- Trading Style: ${profile.trading_style || 'Intraday Futures'}`,
        `- Account Equity: $${profile.account_equity ?? 10000}`,
        `- Max Risk / Trade: ${profile.max_risk_per_trade_pct ?? 1.0}%`,
        `- Max Daily Loss: ${profile.max_daily_loss_pct ?? 3.0}%`,
        `- Max Leverage: ${profile.max_leverage ?? 10}x`,
        `- Minimum R:R: ${profile.min_rr_ratio ?? 1.5}`,
        `- Allowed Symbols: ${Array.isArray(profile.allowed_symbols) && profile.allowed_symbols.length ? profile.allowed_symbols.join(', ') : 'All'}`,
        `- Custom Rules: ${profile.custom_rules || 'None'}`
    ].join('\n');
}

function detectVerdict(text) {
    const upper = String(text || '').toUpperCase();
    const explicit = upper.match(/VERDICT\*{0,2}\s*[:\-]\s*\*{0,2}\s*(NO_TRADE|NO TRADE|LONG|SHORT|WAIT)/);
    if (explicit) {
        return explicit[1].replace(/\s+/g, '_');
    }
    if (upper.includes('NO_TRADE') || upper.includes('NO TRADE')) return 'NO_TRADE';
    if (/\bWAIT\b/.test(upper)) return 'WAIT';
    if (/\bLONG\b/.test(upper)) return 'LONG';
    if (/\bSHORT\b/.test(upper)) return 'SHORT';
    return 'WAIT';
}

/**
 * Post-generation hard guardrail validator.
 * Prevents any LLM output from recommending a trade when live data is missing or daily loss limit is breached.
 */
export function validateGrounding(rawReply, snapshot, guardrails) {
    const detectedVerdict = detectVerdict(rawReply);
    const isOffline = snapshot?.dataQuality?.isLive === false || snapshot?.isLive === false;
    const isHardBlocked = Boolean(guardrails?.hardBlocked);

    if ((isOffline || isHardBlocked) && detectedVerdict !== 'NO_TRADE') {
        const reasons = (guardrails?.violations || [])
            .filter(v => v.severity === 'HARD')
            .map(v => v.message)
            .join(' ');
        const banner = `**[HARD GUARDRAIL OVERRIDE → NO_TRADE]** ${reasons || 'Live feed unavailable or hard risk limit reached.'}\n\n`;
        return {
            reply: banner + String(rawReply || ''),
            verdict: 'NO_TRADE',
            hardOverridden: true,
            violations: guardrails?.violations || []
        };
    }

    return {
        reply: String(rawReply || ''),
        verdict: isOffline || isHardBlocked ? 'NO_TRADE' : detectedVerdict,
        hardOverridden: false,
        violations: guardrails?.violations || []
    };
}

/**
 * Deterministic verified fallback reply (used when no LLM API key is configured or provider fails).
 * Quotes exact verified snapshot & guardrail values — zero hallucination.
 */
export function generateDeterministicAssistantReply(userMessage, snapshot, guardrails, profile, journalStats = {}, fallbackReason = null) {
    const msgLower = String(userMessage || '').toLowerCase();
    const isLive = snapshot?.dataQuality?.isLive !== false && snapshot?.isLive !== false;

    if (msgLower.includes('journal') || msgLower.includes('review my') || msgLower.includes('performance')) {
        const closed = journalStats.closedTrades || 0;
        const winRate = journalStats.winRatePct ?? 0;
        const totalPnl = journalStats.totalPnlUsd ?? 0;
        const todayPnl = journalStats.todayRealizedPnlUsd ?? 0;
        const pf = journalStats.profitFactor === null || journalStats.profitFactor === undefined ? 'N/A' : journalStats.profitFactor;
        return [
            `**Verdict**: ${guardrails?.hardBlocked ? 'NO_TRADE' : 'WAIT'}`,
            '',
            '**Verified Data Alignment (Journal Summary)**',
            `- Total logged trades: ${journalStats.totalTrades || 0} (${closed} closed, ${journalStats.openTrades || 0} open)`,
            `- Record: ${journalStats.wins || 0}W / ${journalStats.losses || 0}L / ${journalStats.breakevens || 0}BE (Win rate: ${winRate}%)`,
            `- Cumulative realized PnL: $${totalPnl.toFixed(2)} | Today realized PnL: $${todayPnl.toFixed(2)}`,
            `- Profit factor: ${pf}`,
            '',
            '**Risk & Guardrail Check**',
            `- Daily loss limit: -$${guardrails?.dailyLossLimitUsd ?? 0} (remaining today: $${guardrails?.dailyLossRemainingUsd ?? 0})`,
            `- Account equity: $${profile?.account_equity ?? 10000} | Max risk/trade: ${profile?.max_risk_per_trade_pct ?? 1}%`,
            '',
            '**Invalidation & Scenarios**',
            '- Pause trading automatically if today\'s realized loss hits your configured max daily loss.',
            '',
            '**Personal Coach Note**',
            closed === 0
                ? 'Log trades with exact entry, stop-loss, and outcome in SQLite to unlock deeper performance tracking.'
                : (winRate < 45
                    ? 'Win rate is under 45%: tighten setup selection to high-consensus closed-candle signals and verify R:R >= minimum.'
                    : 'Keep enforcing strict stop-loss sizing and stick to your custom rules.')
        ].join('\n');
    }

    if (!isLive) {
        return [
            '**Verdict**: NO_TRADE',
            '',
            '**Verified Data Alignment**',
            `- Live data unavailable for ${snapshot?.symbol || 'selected symbol'} (${snapshot?.timeframe || 'N/A'}).`,
            `- Reason: ${snapshot?.dataQuality?.reason || snapshot?.reason || 'Exchange feed unreachable.'}`,
            '',
            '**Risk & Guardrail Check**',
            '- HARD BLOCK: `LIVE_FEED_UNAVAILABLE` — analysis refuses to fabricate candles or indicators.',
            '',
            '**Invalidation & Scenarios**',
            '- Restore Binance USDT-M Futures connectivity and re-run evaluation.',
            '',
            '**Personal Coach Note**',
            'Never trade blindly on stale or missing data. Waiting costs zero capital.'
        ].join('\n');
    }

    const ind = snapshot.indicators || {};
    const tp = snapshot.tradePlan || {};
    const ms = snapshot.marketStructure || {};
    const deriv = snapshot.derivatives || {};

    let verdict = 'WAIT';
    if (guardrails?.hardBlocked) verdict = 'NO_TRADE';
    else if (snapshot.recommendation === 'Long' || snapshot.recommendation === 'Strong Long') {
        verdict = guardrails?.canTrade ? 'LONG' : 'WAIT';
    } else if (snapshot.recommendation === 'Short' || snapshot.recommendation === 'Strong Short') {
        verdict = guardrails?.canTrade ? 'SHORT' : 'WAIT';
    }

    const derivParts = [];
    if (deriv?.openInterest?.available && deriv.openInterest.usdValue !== null) {
        derivParts.push(`OI $${formatVolume(deriv.openInterest.usdValue)}`);
    }
    if (deriv?.fundingRate?.available && typeof deriv.fundingRate.valuePct === 'number') {
        derivParts.push(`Funding ${deriv.fundingRate.valuePct >= 0 ? '+' : ''}${deriv.fundingRate.valuePct.toFixed(4)}%`);
    }
    if (deriv?.longShortRatio?.available && typeof deriv.longShortRatio.ratio === 'number') {
        derivParts.push(`L/S ${deriv.longShortRatio.ratio.toFixed(2)}`);
    }

    const violationLines = (guardrails?.violations || []).length > 0
        ? guardrails.violations.map(v => `- [${v.severity}] ${v.code}: ${v.message}`)
        : ['- All configured personal risk guardrails passed.'];

    return [
        `**Verdict**: ${verdict}`,
        '',
        '**Verified Data Alignment**',
        `- Symbol/TF: ${snapshot.symbol} • ${String(snapshot.timeframe || '').toUpperCase()} (${snapshot.dataQuality?.isCandleConfirmed ? 'closed candle' : 'previous closed candle; live bar forming'})`,
        `- Live Price: $${formatPrice(snapshot.livePrice)} | Evaluated Close: $${formatPrice(snapshot.evaluatedClose)}`,
        `- Composite Score: ${snapshot.score}/100 | Consensus: ${(Number(snapshot.consensus || 0) * 100).toFixed(0)}% | Quality: ${snapshot.tradeQuality}/100`,
        `- Indicators: RSI(14) ${ind.rsi14 !== null && ind.rsi14 !== undefined ? ind.rsi14.toFixed(1) : 'N/A'} | ADX(14) ${ind.adx14 !== null && ind.adx14 !== undefined ? ind.adx14.toFixed(1) : 'N/A'} | SuperTrend ${ind.supertrendDir === 1 ? 'Bullish' : 'Bearish'} | MACD cross: ${ind.macdCross || 'none'}`,
        `- High-Prob Edge: CVD Divergence ${ind.cvdDivergence || 'None'} | VWAP Z-Score ${typeof ind.vwapZScore === 'number' ? `${ind.vwapZScore.toFixed(2)}σ` : 'N/A'} | TTM Squeeze ${ind.ttmState || 'NORMAL'}`,
        `- Structure: ${ms.bias || 'Neutral'} (Swing High $${formatPrice(ms.swingHigh)} / Swing Low $${formatPrice(ms.swingLow)}) | MTF: ${snapshot.mtfAgreement || 'Unavailable'}`,
        `- Derivatives: ${derivParts.length ? derivParts.join(' | ') : 'Unavailable'}`,
        '',
        '**Risk & Guardrail Check**',
        `- Deterministic Sizing (${profile?.max_risk_per_trade_pct ?? 1}% of $${profile?.account_equity ?? 10000}): Max Loss $${guardrails?.sizing?.maxLossUsd ?? 0} | Qty ${guardrails?.sizing?.quantity ? guardrails.sizing.quantity.toFixed(4) : 0} | Notional $${guardrails?.sizing?.notionalUsd ?? 0}`,
        `- Leverage: effective ${guardrails?.effectiveLeverage ?? 0}x (capped max ${guardrails?.cappedLeverage ?? profile?.max_leverage ?? 10}x) | Est. Isolated Liq: ${guardrails?.liquidationPrice ? `$${formatPrice(guardrails.liquidationPrice)}` : 'N/A'}`,
        `- Trade Plan (${tp.direction || 'HOLD'}): Entry ${tp.entryZone || '--'} | SL $${formatPrice(tp.stopLoss)} | TP1 $${formatPrice(tp.tp1)} | TP2 $${formatPrice(tp.tp2)} | R:R ${tp.riskRewardRatio || '--'}`,
        ...violationLines,
        '',
        '**Invalidation & Scenarios**',
        `- Primary invalidation: closed ${String(snapshot.timeframe || '').toUpperCase()} candle beyond $${formatPrice(tp.stopLoss)}.`,
        `- Alternative: if price loses $${formatPrice(ms.swingLow)} or reclaims $${formatPrice(ms.swingHigh)} on volume, re-evaluate before acting.`,
        '',
        '**Personal Coach Note**',
        guardrails?.hardBlocked
            ? 'Hard guardrail active — stand down until conditions reset.'
            : (fallbackReason && !String(fallbackReason).startsWith('No API key configured')
                ? `LLM fallback active (${fallbackReason}) — showing deterministic verified analysis from live exchange data.`
                : 'Deterministic verified mode active (configure `GEMINI_API_KEY`, `OPENAI_API_KEY`, or Ollama in `.env` and restart `node server/index.js`).')
    ].join('\n');
}

export class LLMClient {
    constructor(config = {}, fetchImpl = globalThis.fetch) {
        this.config = config;
        this.fetch = fetchImpl;
        this.provider = String(config.llmProvider || 'gemini').toLowerCase();
    }

    getActiveModel() {
        if (this.provider === 'openai') return this.config.openaiModel || 'gpt-4o-mini';
        if (this.provider === 'ollama') return this.config.ollamaModel || 'llama3.1';
        return this.config.geminiModel || 'gemini-3.5-flash-lite';
    }

    isConfigured() {
        if (this.provider === 'gemini') return Boolean(this.config.geminiApiKey);
        if (this.provider === 'openai') return Boolean(this.config.openaiApiKey);
        if (this.provider === 'ollama') return Boolean(this.config.ollamaBaseUrl);
        return false;
    }

    async _fetchWithTimeout(url, options, timeoutMs = 30000) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
            return await this.fetch(url, { ...options, signal: controller.signal });
        } finally {
            clearTimeout(timer);
        }
    }

    async _callProvider(systemPrompt, messages) {
        if (this.provider === 'gemini') {
            const model = this.config.geminiModel || 'gemini-3.5-flash-lite';
            const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
            const contents = messages.map(m => ({
                role: m.role === 'assistant' ? 'model' : 'user',
                parts: [{ text: m.content }]
            }));
            const res = await this._fetchWithTimeout(url, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'x-goog-api-key': this.config.geminiApiKey
                },
                body: JSON.stringify({
                    system_instruction: { parts: [{ text: systemPrompt }] },
                    contents,
                    generationConfig: { temperature: 0.2 }
                })
            });
            if (!res.ok) {
                let detail = '';
                try {
                    if (typeof res.json === 'function') {
                        const errJson = await res.json();
                        detail = String(errJson?.error?.message || '').trim();
                    } else if (typeof res.text === 'function') {
                        detail = String(await res.text() || '').trim();
                    }
                } catch (_err) {
                    detail = '';
                }
                const safeDetail = detail ? detail.replace(/\s+/g, ' ').slice(0, 160) : '';
                throw new Error(`Gemini HTTP ${res.status}${safeDetail ? `: ${safeDetail}` : ''}`);
            }
            const data = await res.json();
            const text = data?.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('').trim();
            if (!text) throw new Error('Empty Gemini response');
            return text;
        }

        if (this.provider === 'openai') {
            const base = String(this.config.openaiBaseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
            const url = `${base}/chat/completions`;
            const res = await this._fetchWithTimeout(url, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${this.config.openaiApiKey}`
                },
                body: JSON.stringify({
                    model: this.config.openaiModel || 'gpt-4o-mini',
                    temperature: 0.2,
                    messages: [{ role: 'system', content: systemPrompt }, ...messages]
                })
            });
            if (!res.ok) throw new Error(`OpenAI HTTP ${res.status}`);
            const data = await res.json();
            const text = data?.choices?.[0]?.message?.content?.trim();
            if (!text) throw new Error('Empty OpenAI response');
            return text;
        }

        if (this.provider === 'ollama') {
            const base = String(this.config.ollamaBaseUrl || 'http://127.0.0.1:11434').replace(/\/+$/, '');
            const url = `${base}/api/chat`;
            const res = await this._fetchWithTimeout(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    model: this.config.ollamaModel || 'llama3.1',
                    stream: false,
                    messages: [{ role: 'system', content: systemPrompt }, ...messages]
                })
            });
            if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
            const data = await res.json();
            const text = data?.message?.content?.trim();
            if (!text) throw new Error('Empty Ollama response');
            return text;
        }

        throw new Error(`Unsupported LLM provider: ${this.provider}`);
    }

    async chat({ userMessage, history = [], snapshot, guardrails, profile, journalStats }) {
        const systemPrompt = buildGroundedSystemPrompt(profile);
        const contextBlock = JSON.stringify({
            VERIFIED_MARKET_SNAPSHOT: snapshot,
            RISK_GUARDRAILS: guardrails,
            JOURNAL_SUMMARY: journalStats
        });

        let rawReply = null;
        let mode = 'deterministic';
        let fallbackReason = null;

        if (this.isConfigured()) {
            try {
                const prior = history.slice(-10).map(h => ({
                    role: h.role === 'assistant' ? 'assistant' : 'user',
                    content: String(h.content || '')
                }));
                prior.push({
                    role: 'user',
                    content: `VERIFIED_CONTEXT_JSON:\n${contextBlock}\n\nUSER_QUESTION:\n${userMessage}`
                });
                rawReply = await this._callProvider(systemPrompt, prior);
                mode = 'llm';
            } catch (err) {
                fallbackReason = err?.message || 'LLM provider unreachable';
                console.warn(`[LLMClient] ${this.provider} fallback: ${fallbackReason}`);
            }
        } else {
            fallbackReason = `No API key configured for provider "${this.provider}". Running in deterministic verified mode.`;
        }

        if (!rawReply) {
            rawReply = generateDeterministicAssistantReply(userMessage, snapshot, guardrails, profile, journalStats, fallbackReason);
            mode = 'deterministic';
        }

        const validated = validateGrounding(rawReply, snapshot, guardrails);
        return {
            ...validated,
            provider: this.provider,
            model: this.getActiveModel(),
            mode,
            fallbackReason
        };
    }

    async reviewJournal({ entries = [], stats = {}, profile = {} }) {
        const systemPrompt = buildGroundedSystemPrompt(profile);
        const compactEntries = entries.slice(0, 30).map(e => ({
            symbol: e.symbol,
            timeframe: e.timeframe,
            direction: e.direction,
            outcome: e.outcome,
            pnl_usd: e.pnl_usd,
            quality_score: e.quality_score,
            entry_reason: e.entry_reason,
            lessons_learned: e.lessons_learned
        }));

        if (this.isConfigured()) {
            try {
                const prompt = `Review my trading journal strictly from the verified records below. Identify patterns in wins vs losses, adherence to max risk (${profile.max_risk_per_trade_pct}%), and 3 concrete improvements.\n\nJOURNAL_STATS:\n${JSON.stringify(stats)}\n\nRECENT_TRADES:\n${JSON.stringify(compactEntries)}`;
                const text = await this._callProvider(systemPrompt, [{ role: 'user', content: prompt }]);
                return { review: text, stats, provider: this.provider, model: this.getActiveModel(), mode: 'llm', fallbackReason: null };
            } catch (err) {
                const fallbackReason = err?.message || 'LLM unreachable';
                console.warn(`[LLMClient] ${this.provider} fallback: ${fallbackReason}`);
                const deterministic = generateDeterministicAssistantReply('review my journal', { isLive: true }, { dailyLossLimitUsd: (profile.account_equity || 10000) * ((profile.max_daily_loss_pct || 3) / 100), dailyLossRemainingUsd: Math.max(0, (profile.account_equity || 10000) * ((profile.max_daily_loss_pct || 3) / 100) + (stats.todayRealizedPnlUsd || 0)) }, profile, stats, fallbackReason);
                return { review: deterministic, stats, provider: this.provider, model: this.getActiveModel(), mode: 'deterministic', fallbackReason };
            }
        }

        const fallbackReason = `No API key configured for provider "${this.provider}".`;
        const deterministic = generateDeterministicAssistantReply('review my journal', { isLive: true }, { dailyLossLimitUsd: (profile.account_equity || 10000) * ((profile.max_daily_loss_pct || 3) / 100), dailyLossRemainingUsd: Math.max(0, (profile.account_equity || 10000) * ((profile.max_daily_loss_pct || 3) / 100) + (stats.todayRealizedPnlUsd || 0)) }, profile, stats, fallbackReason);
        return { review: deterministic, stats, provider: this.provider, model: this.getActiveModel(), mode: 'deterministic', fallbackReason };
    }
}
