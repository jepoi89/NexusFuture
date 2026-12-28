import fs from 'node:fs';
import path from 'node:path';

/**
 * Zero-dependency .env loader.
 * Populates process.env[key] only if it is not already defined in the environment.
 */
export function loadEnv(envPath = '.env') {
    const resolved = path.resolve(envPath);
    if (!fs.existsSync(resolved)) return;

    const raw = fs.readFileSync(resolved, 'utf8');
    const lines = raw.split(/\r?\n/);

    for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;

        const eqIndex = trimmed.indexOf('=');
        if (eqIndex <= 0) continue;

        const key = trimmed.slice(0, eqIndex).trim();
        let value = trimmed.slice(eqIndex + 1).trim();

        if (
            (value.startsWith('"') && value.endsWith('"')) ||
            (value.startsWith("'") && value.endsWith("'"))
        ) {
            value = value.slice(1, -1);
        }

        if (process.env[key] === undefined) {
            process.env[key] = value;
        }
    }
}

export function getConfig(env = process.env) {
    const portNum = parseInt(env.PORT || '8787', 10);
    return {
        port: Number.isFinite(portNum) && portNum > 0 ? portNum : 8787,
        llmProvider: String(env.LLM_PROVIDER || 'gemini').toLowerCase().trim(),
        geminiApiKey: String(env.GEMINI_API_KEY || '').trim(),
        geminiModel: String(env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim(),
        openaiApiKey: String(env.OPENAI_API_KEY || '').trim(),
        openaiBaseUrl: String(env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, ''),
        openaiModel: String(env.OPENAI_MODEL || 'gpt-4o-mini').trim(),
        ollamaBaseUrl: String(env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').replace(/\/+$/, ''),
        ollamaModel: String(env.OLLAMA_MODEL || 'llama3.1').trim(),
        sqlitePath: String(env.SQLITE_PATH || './data/nexus.db').trim()
    };
}
