import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadEnv, getConfig } from './env.js';
import { createDatabase } from './db.js';
import { MarketService, evaluateRiskGuardrails, parseRequestedMarketContext } from './market-service.js';
import { LLMClient } from './llm-client.js';
import { getAllCatalogSymbols } from '../js/token-catalog.js';

const MAX_BODY_BYTES = 1024 * 1024; // 1 MB

const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.webp': 'image/webp'
};

function sendJson(res, statusCode, payload) {
    const body = JSON.stringify(payload);
    res.writeHead(statusCode, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(body),
        'Cache-Control': 'no-store'
    });
    res.end(body);
}

function readJsonBody(req) {
    return new Promise((resolve, reject) => {
        let size = 0;
        const chunks = [];
        req.on('data', (chunk) => {
            size += chunk.length;
            if (size > MAX_BODY_BYTES) {
                reject(Object.assign(new Error('Request body too large'), { statusCode: 413 }));
                req.destroy();
                return;
            }
            chunks.push(chunk);
        });
        req.on('end', () => {
            const raw = Buffer.concat(chunks).toString('utf8').trim();
            if (!raw) {
                resolve({});
                return;
            }
            try {
                resolve(JSON.parse(raw));
            } catch (_err) {
                reject(Object.assign(new Error('Invalid JSON payload'), { statusCode: 400 }));
            }
        });
        req.on('error', reject);
    });
}

function serveStaticFile(reqPath, rootDir, res) {
    let decoded;
    try {
        decoded = decodeURIComponent(reqPath);
    } catch (_err) {
        sendJson(res, 400, { error: 'Malformed URL path' });
        return;
    }

    const rel = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
    if (rel.startsWith('.') || rel.includes('/.') || rel.includes('\\.')) {
        sendJson(res, 403, { error: 'Forbidden' });
        return;
    }

    const rootResolved = path.resolve(rootDir);
    const targetPath = path.resolve(rootResolved, rel);
    const rootWithSep = rootResolved.endsWith(path.sep) ? rootResolved : rootResolved + path.sep;

    if (targetPath !== rootResolved && !targetPath.startsWith(rootWithSep)) {
        sendJson(res, 403, { error: 'Forbidden' });
        return;
    }

    if (!fs.existsSync(targetPath) || fs.statSync(targetPath).isDirectory()) {
        sendJson(res, 404, { error: 'Not Found' });
        return;
    }

    const ext = path.extname(targetPath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': contentType });
    fs.createReadStream(targetPath).pipe(res);
}

const DEFAULT_TICKER_SYMBOLS = getAllCatalogSymbols();

export function createAppServer({
    dbPath,
    env = process.env,
    marketService = null,
    llmClient = null,
    rootDir = path.resolve(import.meta.dirname, '..')
} = {}) {
    const config = getConfig(env);
    const db = createDatabase(dbPath || config.sqlitePath);
    const mkt = marketService || new MarketService();
    const llm = llmClient || new LLMClient(config);

    const server = http.createServer(async (req, res) => {
        const parsedUrl = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
        const pathname = parsedUrl.pathname;
        const method = (req.method || 'GET').toUpperCase();

        try {
            // ===== HEALTH =====
            if (pathname === '/api/health' && method === 'GET') {
                sendJson(res, 200, {
                    status: 'ok',
                    llmConfigured: llm.isConfigured(),
                    provider: llm.provider,
                    model: llm.getActiveModel(),
                    dbReady: true,
                    timestamp: new Date().toISOString()
                });
                return;
            }

            // ===== MARKET DATA =====
            if (pathname === '/api/market/snapshot' && method === 'GET') {
                const symbol = (parsedUrl.searchParams.get('symbol') || 'BTCUSDT').toUpperCase();
                const timeframe = parsedUrl.searchParams.get('timeframe') || '15m';
                const profile = db.getProfile();
                const stats = db.getJournalStats();
                const data = await mkt.getVerifiedSnapshot(symbol, timeframe, profile, stats);
                sendJson(res, 200, data);
                return;
            }

            if (pathname === '/api/market/tickers' && method === 'GET') {
                const symsParam = parsedUrl.searchParams.get('symbols');
                const symbols = symsParam
                    ? symsParam.split(',').map(s => s.trim().toUpperCase()).filter(Boolean)
                    : DEFAULT_TICKER_SYMBOLS;
                const tickers = await mkt.get24hTickers(symbols);
                sendJson(res, 200, { ok: tickers.length > 0, tickers, fetchedAt: Date.now() });
                return;
            }

            if (pathname === '/api/market/klines' && method === 'GET') {
                const symbol = (parsedUrl.searchParams.get('symbol') || 'BTCUSDT').toUpperCase();
                const interval = parsedUrl.searchParams.get('interval') || '15m';
                const limit = Math.max(10, Math.min(1000, parseInt(parsedUrl.searchParams.get('limit') || '500', 10) || 500));
                const candles = await mkt.api.fetchKlines(symbol, interval, limit);
                sendJson(res, 200, {
                    ok: Boolean(candles.meta?.isLive),
                    candles,
                    meta: candles.meta || { source: 'unavailable', isLive: false }
                });
                return;
            }

            if (pathname === '/api/market/derivatives' && method === 'GET') {
                const symbol = (parsedUrl.searchParams.get('symbol') || 'BTCUSDT').toUpperCase();
                const snapshot = await mkt.api.fetchDerivativesSnapshot(symbol);
                sendJson(res, 200, snapshot);
                return;
            }

            if (pathname === '/api/market/depth' && method === 'GET') {
                const symbol = (parsedUrl.searchParams.get('symbol') || 'BTCUSDT').toUpperCase();
                const limit = Math.max(5, Math.min(100, parseInt(parsedUrl.searchParams.get('limit') || '20', 10) || 20));
                const depth = await mkt.api.fetchOrderBookSnapshot(symbol, limit);
                sendJson(res, 200, depth);
                return;
            }

            if (pathname === '/api/market/fear-greed' && method === 'GET') {
                const fg = await mkt._getFearGreedCached();
                sendJson(res, 200, fg);
                return;
            }

            // ===== TRADER PROFILE / RULES =====
            if (pathname === '/api/profile' && method === 'GET') {
                sendJson(res, 200, { profile: db.getProfile() });
                return;
            }

            if (pathname === '/api/profile' && method === 'PUT') {
                const body = await readJsonBody(req);
                const profile = db.updateProfile(body);
                sendJson(res, 200, { profile });
                return;
            }

            // ===== TRADE JOURNAL =====
            if (pathname === '/api/journal' && method === 'GET') {
                const limit = parseInt(parsedUrl.searchParams.get('limit') || '100', 10);
                sendJson(res, 200, { entries: db.listJournal(limit), stats: db.getJournalStats() });
                return;
            }

            if (pathname === '/api/journal' && method === 'POST') {
                const body = await readJsonBody(req);
                const entry = db.createJournalEntry(body);
                sendJson(res, 201, { entry, stats: db.getJournalStats() });
                return;
            }

            if (pathname.startsWith('/api/journal/')) {
                const id = decodeURIComponent(pathname.slice('/api/journal/'.length));
                if (!id) {
                    sendJson(res, 400, { error: 'Missing journal entry id' });
                    return;
                }
                if (method === 'PATCH') {
                    const body = await readJsonBody(req);
                    const updated = db.updateJournalEntry(id, body);
                    if (!updated) {
                        sendJson(res, 404, { error: 'Journal entry not found' });
                        return;
                    }
                    sendJson(res, 200, { entry: updated, stats: db.getJournalStats() });
                    return;
                }
                if (method === 'DELETE') {
                    const deleted = db.deleteJournalEntry(id);
                    if (!deleted) {
                        sendJson(res, 404, { error: 'Journal entry not found' });
                        return;
                    }
                    sendJson(res, 200, { ok: true, stats: db.getJournalStats() });
                    return;
                }
            }

            // ===== PERSONAL AI ASSISTANT =====
            if (pathname === '/api/assistant/history' && method === 'GET') {
                const sessionId = parsedUrl.searchParams.get('sessionId') || 'default';
                const limit = parseInt(parsedUrl.searchParams.get('limit') || '30', 10);
                sendJson(res, 200, { messages: db.listMessages(sessionId, limit) });
                return;
            }

            if (pathname === '/api/assistant/history' && method === 'DELETE') {
                const sessionId = parsedUrl.searchParams.get('sessionId') || 'default';
                const removed = db.clearMessages(sessionId);
                sendJson(res, 200, { ok: true, removed });
                return;
            }

            if (pathname === '/api/assistant/chat' && method === 'POST') {
                const body = await readJsonBody(req);
                const message = String(body.message || '').trim();
                if (!message) {
                    sendJson(res, 400, { error: 'Message is required' });
                    return;
                }

                const parsedCtx = parseRequestedMarketContext(message, body.symbol || 'BTCUSDT', body.timeframe || '15m');
                const symbol = parsedCtx.symbol;
                const timeframe = parsedCtx.timeframe;
                const sessionId = String(body.sessionId || 'default');
                const clientSnapshot = body.clientSnapshot || null;

                const profile = db.getProfile();
                const journalStats = db.getJournalStats();
                const history = db.listMessages(sessionId, 20);

                let mktResult = await mkt.getVerifiedSnapshot(symbol, timeframe, profile, journalStats);
                let snapshotSource = mktResult.snapshotSource || 'server-live';
                let snapshot = mktResult.snapshot;
                let guardrails = mktResult.riskGuardrails;

                // Only accept clientSnapshot if server fetch failed AND client snapshot is live AND matches target symbol/timeframe
                const clientMatchesTarget =
                    clientSnapshot &&
                    clientSnapshot?.dataQuality?.isLive === true &&
                    String(clientSnapshot.symbol || '').toUpperCase() === symbol &&
                    String(clientSnapshot.timeframe || '').toLowerCase() === timeframe;
                if (!mktResult.ok && clientMatchesTarget) {
                    snapshot = clientSnapshot;
                    snapshotSource = 'client-live';
                    guardrails = evaluateRiskGuardrails(snapshot, profile, journalStats);
                }

                const result = await llm.chat({
                    userMessage: message,
                    history,
                    snapshot,
                    guardrails,
                    profile,
                    journalStats
                });

                db.addMessage({
                    sessionId,
                    role: 'user',
                    symbol,
                    timeframe,
                    content: message
                });

                const savedAssistant = db.addMessage({
                    sessionId,
                    role: 'assistant',
                    symbol,
                    timeframe,
                    content: result.reply,
                    verdict: { verdict: result.verdict, hardOverridden: result.hardOverridden, mode: result.mode, fallbackReason: result.fallbackReason || null },
                    snapshot
                });

                sendJson(res, 200, {
                    reply: result.reply,
                    verdict: result.verdict,
                    hardOverridden: result.hardOverridden,
                    guardrails,
                    snapshot,
                    snapshotSource,
                    resolvedSymbol: symbol,
                    resolvedTimeframe: timeframe,
                    provider: result.provider,
                    model: result.model,
                    mode: result.mode,
                    fallbackReason: result.fallbackReason || null,
                    createdAt: savedAssistant.created_at
                });
                return;
            }

            if (pathname === '/api/assistant/review-journal' && method === 'POST') {
                const profile = db.getProfile();
                const stats = db.getJournalStats();
                const entries = db.listJournal(50);
                const result = await llm.reviewJournal({ entries, stats, profile });
                sendJson(res, 200, result);
                return;
            }

            // Unknown API route
            if (pathname.startsWith('/api/')) {
                sendJson(res, 404, { error: 'API route not found' });
                return;
            }

            // Static frontend serving with traversal protection
            serveStaticFile(pathname, rootDir, res);
        } catch (err) {
            const status = err?.statusCode || 500;
            sendJson(res, status, { error: err?.message || 'Internal server error' });
        }
    });

    server.on('close', () => {
        try {
            db.close();
        } catch (_err) {
            // ignore double-close
        }
    });

    return { server, db, marketService: mkt, llmClient: llm, config };
}

// Direct CLI execution
const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
    loadEnv();
    const { server, config } = createAppServer({ env: process.env });
    server.listen(config.port, '127.0.0.1', () => {
        console.log(`NEXUS Futures Personal AI Server running at http://127.0.0.1:${config.port}`);
        console.log(`LLM Provider: ${config.llmProvider} (${config.geminiApiKey || config.openaiApiKey ? 'configured' : 'deterministic verified mode'})`);
    });
}
