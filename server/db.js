import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

function parseJsonSafe(raw, fallback) {
    if (typeof raw !== 'string') return fallback;
    try {
        return JSON.parse(raw);
    } catch (_err) {
        return fallback;
    }
}

function toPositiveNumber(val, fallback) {
    const num = Number(val);
    return Number.isFinite(num) && num > 0 ? num : fallback;
}

function normalizeStringArray(val, fallback = []) {
    if (Array.isArray(val)) {
        return val.map(v => String(v).trim().toUpperCase()).filter(Boolean);
    }
    if (typeof val === 'string') {
        const trimmed = val.trim();
        if (!trimmed) return [];
        if (trimmed.startsWith('[')) {
            const parsed = parseJsonSafe(trimmed, null);
            if (Array.isArray(parsed)) {
                return parsed.map(v => String(v).trim().toUpperCase()).filter(Boolean);
            }
        }
        return trimmed.split(',').map(v => v.trim().toUpperCase()).filter(Boolean);
    }
    return fallback;
}

function mapProfileRow(row) {
    if (!row) return null;
    return {
        id: row.id,
        account_equity: row.account_equity,
        max_risk_per_trade_pct: row.max_risk_per_trade_pct,
        max_daily_loss_pct: row.max_daily_loss_pct,
        max_leverage: row.max_leverage,
        min_rr_ratio: row.min_rr_ratio,
        preferred_timeframes: parseJsonSafe(row.preferred_timeframes, ['15m', '1h', '4h']),
        allowed_symbols: parseJsonSafe(row.allowed_symbols, []),
        trading_style: row.trading_style,
        custom_rules: row.custom_rules,
        updated_at: row.updated_at
    };
}

function mapJournalRow(row) {
    if (!row) return null;
    return {
        id: row.id,
        created_at: row.created_at,
        closed_at: row.closed_at,
        symbol: row.symbol,
        timeframe: row.timeframe,
        direction: row.direction,
        entry_price: row.entry_price,
        stop_loss: row.stop_loss,
        tp1: row.tp1,
        tp2: row.tp2,
        tp3: row.tp3,
        quantity: row.quantity,
        notional_usd: row.notional_usd,
        risk_usd: row.risk_usd,
        quality_score: row.quality_score,
        confidence: row.confidence,
        outcome: row.outcome,
        pnl_usd: row.pnl_usd,
        thesis: row.thesis,
        entry_reason: row.entry_reason,
        exit_reason: row.exit_reason,
        lessons_learned: row.lessons_learned,
        ai_review: row.ai_review,
        snapshot: parseJsonSafe(row.snapshot_json, null)
    };
}

function mapMessageRow(row) {
    if (!row) return null;
    return {
        id: row.id,
        session_id: row.session_id,
        role: row.role,
        symbol: row.symbol,
        timeframe: row.timeframe,
        content: row.content,
        verdict: parseJsonSafe(row.verdict_json, null),
        snapshot: parseJsonSafe(row.snapshot_json, null),
        created_at: row.created_at
    };
}

export function createDatabase(dbPath = './data/nexus.db') {
    if (dbPath !== ':memory:') {
        fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
    }

    const db = new DatabaseSync(dbPath);
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA foreign_keys = ON;');

    db.exec(`
        CREATE TABLE IF NOT EXISTS trader_profile (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            account_equity REAL NOT NULL DEFAULT 10000,
            max_risk_per_trade_pct REAL NOT NULL DEFAULT 1.0,
            max_daily_loss_pct REAL NOT NULL DEFAULT 3.0,
            max_leverage REAL NOT NULL DEFAULT 10,
            min_rr_ratio REAL NOT NULL DEFAULT 1.5,
            preferred_timeframes TEXT NOT NULL DEFAULT '["15m","1h","4h"]',
            allowed_symbols TEXT NOT NULL DEFAULT '[]',
            trading_style TEXT NOT NULL DEFAULT 'Intraday Futures',
            custom_rules TEXT NOT NULL DEFAULT 'Never trade against higher-timeframe structure without a confirmed sweep and close.',
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS journal_entries (
            id TEXT PRIMARY KEY,
            created_at TEXT NOT NULL,
            closed_at TEXT,
            symbol TEXT NOT NULL,
            timeframe TEXT NOT NULL,
            direction TEXT NOT NULL,
            entry_price REAL,
            stop_loss REAL,
            tp1 REAL,
            tp2 REAL,
            tp3 REAL,
            quantity REAL,
            notional_usd REAL,
            risk_usd REAL,
            quality_score REAL,
            confidence TEXT,
            outcome TEXT NOT NULL DEFAULT 'OPEN',
            pnl_usd REAL DEFAULT 0,
            thesis TEXT,
            entry_reason TEXT,
            exit_reason TEXT,
            lessons_learned TEXT,
            ai_review TEXT,
            snapshot_json TEXT
        );

        CREATE TABLE IF NOT EXISTS assistant_messages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id TEXT NOT NULL,
            role TEXT NOT NULL,
            symbol TEXT,
            timeframe TEXT,
            content TEXT NOT NULL,
            verdict_json TEXT,
            snapshot_json TEXT,
            created_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_assistant_session ON assistant_messages(session_id, id);
        CREATE INDEX IF NOT EXISTS idx_journal_created ON journal_entries(created_at DESC);
    `);

    // Seed default profile row (id = 1) if missing
    const existingProfile = db.prepare('SELECT id FROM trader_profile WHERE id = 1').get();
    if (!existingProfile) {
        db.prepare(`
            INSERT INTO trader_profile (
                id, account_equity, max_risk_per_trade_pct, max_daily_loss_pct,
                max_leverage, min_rr_ratio, preferred_timeframes, allowed_symbols,
                trading_style, custom_rules, updated_at
            ) VALUES (1, 10000, 1.0, 3.0, 10, 1.5, '["15m","1h","4h"]', '[]',
                'Intraday Futures',
                'Never trade against higher-timeframe structure without a confirmed sweep and close.',
                ?)
        `).run(new Date().toISOString());
    }

    const getProfile = () => {
        const row = db.prepare('SELECT * FROM trader_profile WHERE id = 1').get();
        return mapProfileRow(row);
    };

    const updateProfile = (patch = {}) => {
        const current = getProfile();
        const next = {
            account_equity: patch.account_equity !== undefined ? toPositiveNumber(patch.account_equity, current.account_equity) : current.account_equity,
            max_risk_per_trade_pct: patch.max_risk_per_trade_pct !== undefined ? Math.min(25, toPositiveNumber(patch.max_risk_per_trade_pct, current.max_risk_per_trade_pct)) : current.max_risk_per_trade_pct,
            max_daily_loss_pct: patch.max_daily_loss_pct !== undefined ? Math.min(100, toPositiveNumber(patch.max_daily_loss_pct, current.max_daily_loss_pct)) : current.max_daily_loss_pct,
            max_leverage: patch.max_leverage !== undefined ? Math.min(125, toPositiveNumber(patch.max_leverage, current.max_leverage)) : current.max_leverage,
            min_rr_ratio: patch.min_rr_ratio !== undefined ? toPositiveNumber(patch.min_rr_ratio, current.min_rr_ratio) : current.min_rr_ratio,
            preferred_timeframes: patch.preferred_timeframes !== undefined
                ? (Array.isArray(patch.preferred_timeframes)
                    ? patch.preferred_timeframes.map(t => String(t).trim().toLowerCase()).filter(Boolean)
                    : String(patch.preferred_timeframes).split(',').map(t => t.trim().toLowerCase()).filter(Boolean))
                : current.preferred_timeframes,
            allowed_symbols: patch.allowed_symbols !== undefined
                ? normalizeStringArray(patch.allowed_symbols, current.allowed_symbols)
                : current.allowed_symbols,
            trading_style: patch.trading_style !== undefined ? String(patch.trading_style).trim() || current.trading_style : current.trading_style,
            custom_rules: patch.custom_rules !== undefined ? String(patch.custom_rules) : current.custom_rules,
            updated_at: new Date().toISOString()
        };

        db.prepare(`
            UPDATE trader_profile SET
                account_equity = ?,
                max_risk_per_trade_pct = ?,
                max_daily_loss_pct = ?,
                max_leverage = ?,
                min_rr_ratio = ?,
                preferred_timeframes = ?,
                allowed_symbols = ?,
                trading_style = ?,
                custom_rules = ?,
                updated_at = ?
            WHERE id = 1
        `).run(
            next.account_equity,
            next.max_risk_per_trade_pct,
            next.max_daily_loss_pct,
            next.max_leverage,
            next.min_rr_ratio,
            JSON.stringify(next.preferred_timeframes),
            JSON.stringify(next.allowed_symbols),
            next.trading_style,
            next.custom_rules,
            next.updated_at
        );

        return getProfile();
    };

    const listJournal = (limit = 100) => {
        const safeLimit = Math.max(1, Math.min(500, parseInt(limit, 10) || 100));
        const rows = db.prepare('SELECT * FROM journal_entries ORDER BY created_at DESC LIMIT ?').all(safeLimit);
        return rows.map(mapJournalRow);
    };

    const getJournalEntry = (id) => {
        const row = db.prepare('SELECT * FROM journal_entries WHERE id = ?').get(String(id));
        return mapJournalRow(row);
    };

    const createJournalEntry = (entry = {}) => {
        const id = entry.id ? String(entry.id) : `j_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const createdAt = entry.created_at || new Date().toISOString();
        const outcome = ['OPEN', 'WIN', 'LOSS', 'BREAKEVEN'].includes(String(entry.outcome || '').toUpperCase())
            ? String(entry.outcome).toUpperCase()
            : 'OPEN';
        const closedAt = entry.closed_at || (outcome !== 'OPEN' ? createdAt : null);

        db.prepare(`
            INSERT INTO journal_entries (
                id, created_at, closed_at, symbol, timeframe, direction,
                entry_price, stop_loss, tp1, tp2, tp3,
                quantity, notional_usd, risk_usd, quality_score, confidence,
                outcome, pnl_usd, thesis, entry_reason, exit_reason,
                lessons_learned, ai_review, snapshot_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
            id,
            createdAt,
            closedAt,
            String(entry.symbol || 'BTCUSDT').toUpperCase(),
            String(entry.timeframe || '15m'),
            String(entry.direction || 'LONG').toUpperCase(),
            entry.entry_price !== undefined && entry.entry_price !== null ? Number(entry.entry_price) : null,
            entry.stop_loss !== undefined && entry.stop_loss !== null ? Number(entry.stop_loss) : null,
            entry.tp1 !== undefined && entry.tp1 !== null ? Number(entry.tp1) : null,
            entry.tp2 !== undefined && entry.tp2 !== null ? Number(entry.tp2) : null,
            entry.tp3 !== undefined && entry.tp3 !== null ? Number(entry.tp3) : null,
            entry.quantity !== undefined && entry.quantity !== null ? Number(entry.quantity) : null,
            entry.notional_usd !== undefined && entry.notional_usd !== null ? Number(entry.notional_usd) : null,
            entry.risk_usd !== undefined && entry.risk_usd !== null ? Number(entry.risk_usd) : null,
            entry.quality_score !== undefined && entry.quality_score !== null ? Number(entry.quality_score) : null,
            entry.confidence ? String(entry.confidence) : null,
            outcome,
            Number.isFinite(Number(entry.pnl_usd)) ? Number(entry.pnl_usd) : 0,
            entry.thesis ? String(entry.thesis) : null,
            entry.entry_reason ? String(entry.entry_reason) : null,
            entry.exit_reason ? String(entry.exit_reason) : null,
            entry.lessons_learned ? String(entry.lessons_learned) : null,
            entry.ai_review ? String(entry.ai_review) : null,
            entry.snapshot ? JSON.stringify(entry.snapshot) : null
        );

        return getJournalEntry(id);
    };

    const updateJournalEntry = (id, patch = {}) => {
        const current = getJournalEntry(id);
        if (!current) return null;

        const nextOutcome = patch.outcome !== undefined && ['OPEN', 'WIN', 'LOSS', 'BREAKEVEN'].includes(String(patch.outcome).toUpperCase())
            ? String(patch.outcome).toUpperCase()
            : current.outcome;

        const closedAt = patch.closed_at !== undefined
            ? patch.closed_at
            : (nextOutcome !== 'OPEN' && !current.closed_at ? new Date().toISOString() : current.closed_at);

        const nextPnl = patch.pnl_usd !== undefined && Number.isFinite(Number(patch.pnl_usd))
            ? Number(patch.pnl_usd)
            : current.pnl_usd;

        db.prepare(`
            UPDATE journal_entries SET
                outcome = ?,
                closed_at = ?,
                pnl_usd = ?,
                exit_reason = ?,
                lessons_learned = ?,
                ai_review = ?
            WHERE id = ?
        `).run(
            nextOutcome,
            closedAt,
            nextPnl,
            patch.exit_reason !== undefined ? String(patch.exit_reason) : current.exit_reason,
            patch.lessons_learned !== undefined ? String(patch.lessons_learned) : current.lessons_learned,
            patch.ai_review !== undefined ? String(patch.ai_review) : current.ai_review,
            String(id)
        );

        return getJournalEntry(id);
    };

    const deleteJournalEntry = (id) => {
        const info = db.prepare('DELETE FROM journal_entries WHERE id = ?').run(String(id));
        return info.changes > 0;
    };

    const getJournalStats = () => {
        const rows = db.prepare('SELECT outcome, pnl_usd, closed_at, created_at FROM journal_entries').all();
        const todayPrefix = new Date().toISOString().slice(0, 10);

        let openTrades = 0;
        let wins = 0;
        let losses = 0;
        let breakevens = 0;
        let grossProfit = 0;
        let grossLoss = 0;
        let totalPnlUsd = 0;
        let todayRealizedPnlUsd = 0;

        for (const r of rows) {
            const pnl = Number(r.pnl_usd) || 0;
            if (r.outcome === 'OPEN') {
                openTrades++;
                continue;
            }
            if (r.outcome === 'WIN') wins++;
            else if (r.outcome === 'LOSS') losses++;
            else if (r.outcome === 'BREAKEVEN') breakevens++;

            totalPnlUsd += pnl;
            if (pnl > 0) grossProfit += pnl;
            else if (pnl < 0) grossLoss += Math.abs(pnl);

            const closedDate = (r.closed_at || r.created_at || '').slice(0, 10);
            if (closedDate === todayPrefix) {
                todayRealizedPnlUsd += pnl;
            }
        }

        const closedTrades = wins + losses + breakevens;
        const winRatePct = closedTrades > 0 ? Number(((wins / closedTrades) * 100).toFixed(2)) : 0;
        const profitFactor = grossLoss > 0
            ? Number((grossProfit / grossLoss).toFixed(2))
            : (grossProfit > 0 ? Infinity : 0);

        return {
            totalTrades: rows.length,
            openTrades,
            closedTrades,
            wins,
            losses,
            breakevens,
            winRatePct,
            totalPnlUsd: Number(totalPnlUsd.toFixed(2)),
            todayRealizedPnlUsd: Number(todayRealizedPnlUsd.toFixed(2)),
            profitFactor: Number.isFinite(profitFactor) ? profitFactor : null
        };
    };

    const listMessages = (sessionId = 'default', limit = 30) => {
        const safeLimit = Math.max(1, Math.min(200, parseInt(limit, 10) || 30));
        const rows = db.prepare(`
            SELECT * FROM (
                SELECT * FROM assistant_messages
                WHERE session_id = ?
                ORDER BY id DESC
                LIMIT ?
            ) sub ORDER BY id ASC
        `).all(String(sessionId), safeLimit);
        return rows.map(mapMessageRow);
    };

    const addMessage = ({ sessionId = 'default', role, symbol = null, timeframe = null, content, verdict = null, snapshot = null }) => {
        const createdAt = new Date().toISOString();
        const info = db.prepare(`
            INSERT INTO assistant_messages (
                session_id, role, symbol, timeframe, content, verdict_json, snapshot_json, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
            String(sessionId),
            String(role),
            symbol ? String(symbol).toUpperCase() : null,
            timeframe ? String(timeframe) : null,
            String(content),
            verdict ? JSON.stringify(verdict) : null,
            snapshot ? JSON.stringify(snapshot) : null,
            createdAt
        );
        const row = db.prepare('SELECT * FROM assistant_messages WHERE id = ?').get(info.lastInsertRowid);
        return mapMessageRow(row);
    };

    const clearMessages = (sessionId = 'default') => {
        const info = db.prepare('DELETE FROM assistant_messages WHERE session_id = ?').run(String(sessionId));
        return info.changes;
    };

    const close = () => {
        db.close();
    };

    return {
        getProfile,
        updateProfile,
        listJournal,
        getJournalEntry,
        createJournalEntry,
        updateJournalEntry,
        deleteJournalEntry,
        getJournalStats,
        listMessages,
        addMessage,
        clearMessages,
        close
    };
}
