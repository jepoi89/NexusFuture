/**
 * Curated Tradeable Crypto Assets Catalog (Binance USDT-M Futures)
 * Always available in the Markets panel even if live price feeds are reconnecting.
 */

export const TOKEN_CATEGORIES = [
    'All',
    'Favorites',
    'Majors',
    'Layer 1',
    'Layer 2',
    'DeFi',
    'AI & Infra',
    'Meme'
];

export const QUICK_PIN_SYMBOLS = [
    'BTCUSDT',
    'ETHUSDT',
    'SOLUSDT',
    'BNBUSDT',
    'XRPUSDT'
];

export const TOKEN_CATALOG = [
    // Majors
    { symbol: 'BTCUSDT', base: 'BTC', name: 'Bitcoin', category: 'Majors' },
    { symbol: 'ETHUSDT', base: 'ETH', name: 'Ethereum', category: 'Majors' },
    { symbol: 'BNBUSDT', base: 'BNB', name: 'BNB', category: 'Majors' },
    { symbol: 'SOLUSDT', base: 'SOL', name: 'Solana', category: 'Majors' },
    { symbol: 'XRPUSDT', base: 'XRP', name: 'XRP', category: 'Majors' },
    { symbol: 'ADAUSDT', base: 'ADA', name: 'Cardano', category: 'Majors' },
    { symbol: 'LTCUSDT', base: 'LTC', name: 'Litecoin', category: 'Majors' },
    { symbol: 'TRXUSDT', base: 'TRX', name: 'TRON', category: 'Majors' },
    { symbol: 'TONUSDT', base: 'TON', name: 'Toncoin', category: 'Majors' },
    { symbol: 'AVAXUSDT', base: 'AVAX', name: 'Avalanche', category: 'Majors' },

    // Layer 1
    { symbol: 'SUIUSDT', base: 'SUI', name: 'Sui', category: 'Layer 1' },
    { symbol: 'DOTUSDT', base: 'DOT', name: 'Polkadot', category: 'Layer 1' },
    { symbol: 'NEARUSDT', base: 'NEAR', name: 'NEAR Protocol', category: 'Layer 1' },
    { symbol: 'APTUSDT', base: 'APT', name: 'Aptos', category: 'Layer 1' },
    { symbol: 'ATOMUSDT', base: 'ATOM', name: 'Cosmos', category: 'Layer 1' },
    { symbol: 'HBARUSDT', base: 'HBAR', name: 'Hedera', category: 'Layer 1' },
    { symbol: 'XLMUSDT', base: 'XLM', name: 'Stellar', category: 'Layer 1' },
    { symbol: 'ICPUSDT', base: 'ICP', name: 'Internet Computer', category: 'Layer 1' },
    { symbol: 'SEIUSDT', base: 'SEI', name: 'Sei', category: 'Layer 1' },
    { symbol: 'INJUSDT', base: 'INJ', name: 'Injective', category: 'Layer 1' },
    { symbol: 'TIAUSDT', base: 'TIA', name: 'Celestia', category: 'Layer 1' },
    { symbol: 'ALGOUSDT', base: 'ALGO', name: 'Algorand', category: 'Layer 1' },
    { symbol: 'EGLDUSDT', base: 'EGLD', name: 'MultiversX', category: 'Layer 1' },
    { symbol: 'KASUSDT', base: 'KAS', name: 'Kaspa', category: 'Layer 1' },
    { symbol: 'VETUSDT', base: 'VET', name: 'VeChain', category: 'Layer 1' },
    { symbol: 'STXUSDT', base: 'STX', name: 'Stacks', category: 'Layer 1' },
    { symbol: 'FILUSDT', base: 'FIL', name: 'Filecoin', category: 'Layer 1' },
    { symbol: 'FLOWUSDT', base: 'FLOW', name: 'Flow', category: 'Layer 1' },
    { symbol: 'NEOUSDT', base: 'NEO', name: 'Neo', category: 'Layer 1' },
    { symbol: 'EOSUSDT', base: 'EOS', name: 'EOS', category: 'Layer 1' },

    // Layer 2
    { symbol: 'POLUSDT', base: 'POL', name: 'Polygon', category: 'Layer 2' },
    { symbol: 'ARBUSDT', base: 'ARB', name: 'Arbitrum', category: 'Layer 2' },
    { symbol: 'OPUSDT', base: 'OP', name: 'Optimism', category: 'Layer 2' },
    { symbol: 'STRKUSDT', base: 'STRK', name: 'Starknet', category: 'Layer 2' },
    { symbol: 'IMXUSDT', base: 'IMX', name: 'Immutable', category: 'Layer 2' },
    { symbol: 'MANTAUSDT', base: 'MANTA', name: 'Manta Network', category: 'Layer 2' },
    { symbol: 'METISUSDT', base: 'METIS', name: 'Metis', category: 'Layer 2' },
    { symbol: 'LRCUSDT', base: 'LRC', name: 'Loopring', category: 'Layer 2' },

    // DeFi
    { symbol: 'LINKUSDT', base: 'LINK', name: 'Chainlink', category: 'DeFi' },
    { symbol: 'UNIUSDT', base: 'UNI', name: 'Uniswap', category: 'DeFi' },
    { symbol: 'AAVEUSDT', base: 'AAVE', name: 'Aave', category: 'DeFi' },
    { symbol: 'MKRUSDT', base: 'MKR', name: 'Maker', category: 'DeFi' },
    { symbol: 'LDOUSDT', base: 'LDO', name: 'Lido DAO', category: 'DeFi' },
    { symbol: 'JUPUSDT', base: 'JUP', name: 'Jupiter', category: 'DeFi' },
    { symbol: 'PENDLEUSDT', base: 'PENDLE', name: 'Pendle', category: 'DeFi' },
    { symbol: 'ENAUSDT', base: 'ENA', name: 'Ethena', category: 'DeFi' },
    { symbol: 'ONDOUSDT', base: 'ONDO', name: 'Ondo Finance', category: 'DeFi' },
    { symbol: 'CRVUSDT', base: 'CRV', name: 'Curve DAO', category: 'DeFi' },
    { symbol: 'RUNEUSDT', base: 'RUNE', name: 'THORChain', category: 'DeFi' },
    { symbol: 'DYDXUSDT', base: 'DYDX', name: 'dYdX', category: 'DeFi' },
    { symbol: 'COMPUSDT', base: 'COMP', name: 'Compound', category: 'DeFi' },
    { symbol: 'CAKEUSDT', base: 'CAKE', name: 'PancakeSwap', category: 'DeFi' },
    { symbol: 'SNXUSDT', base: 'SNX', name: 'Synthetix', category: 'DeFi' },

    // AI & Infra
    { symbol: 'RENDERUSDT', base: 'RENDER', name: 'Render', category: 'AI & Infra' },
    { symbol: 'FETUSDT', base: 'FET', name: 'Fetch.ai / ASI', category: 'AI & Infra' },
    { symbol: 'GRTUSDT', base: 'GRT', name: 'The Graph', category: 'AI & Infra' },
    { symbol: 'TAOUSDT', base: 'TAO', name: 'Bittensor', category: 'AI & Infra' },
    { symbol: 'WLDUSDT', base: 'WLD', name: 'Worldcoin', category: 'AI & Infra' },
    { symbol: 'PYTHUSDT', base: 'PYTH', name: 'Pyth Network', category: 'AI & Infra' },
    { symbol: 'AKTUSDT', base: 'AKT', name: 'Akash Network', category: 'AI & Infra' },
    { symbol: 'LPTUSDT', base: 'LPT', name: 'Livepeer', category: 'AI & Infra' },
    { symbol: 'ENSUSDT', base: 'ENS', name: 'Ethereum Name Service', category: 'AI & Infra' },
    { symbol: 'ARUSDT', base: 'AR', name: 'Arweave', category: 'AI & Infra' },

    // Meme
    { symbol: 'DOGEUSDT', base: 'DOGE', name: 'Dogecoin', category: 'Meme' },
    { symbol: 'SHIBUSDT', base: 'SHIB', name: 'Shiba Inu', category: 'Meme' },
    { symbol: 'PEPEUSDT', base: 'PEPE', name: 'Pepe', category: 'Meme' },
    { symbol: 'WIFUSDT', base: 'WIF', name: 'dogwifhat', category: 'Meme' },
    { symbol: 'BONKUSDT', base: 'BONK', name: 'Bonk', category: 'Meme' },
    { symbol: 'FLOKIUSDT', base: 'FLOKI', name: 'Floki', category: 'Meme' }
];

export function getAllCatalogSymbols() {
    return TOKEN_CATALOG.map(t => t.symbol);
}

/**
 * Merge curated catalog with optional live tickers map, filter by category/query/favorites, and sort.
 * Preserves catalog items even when tickersMap is empty so the user always sees tradeable tokens.
 */
export function filterTokenCatalog(catalog, tickersMap = new Map(), {
    query = '',
    category = 'All',
    favorites = [],
    sortBy = 'volume'
} = {}) {
    const q = String(query || '').trim().toLowerCase();
    const cat = String(category || 'All');
    const favSet = new Set((favorites || []).map(s => String(s).toUpperCase()));

    const lookup = tickersMap instanceof Map
        ? tickersMap
        : new Map(Object.entries(tickersMap || {}));

    const merged = (catalog || []).map(item => {
        const ticker = lookup.get(item.symbol) || null;
        const hasLive = Boolean(ticker && Number.isFinite(ticker.lastPrice));
        const high = hasLive ? Number(ticker.highPrice) : null;
        const low = hasLive ? Number(ticker.lowPrice) : null;
        const range24hPct = hasLive && low > 0 && high !== null ? ((high - low) / low) * 100 : null;

        return {
            ...item,
            isFavorite: favSet.has(item.symbol),
            hasLive,
            lastPrice: hasLive ? Number(ticker.lastPrice) : null,
            priceChangePercent: hasLive && Number.isFinite(ticker.priceChangePercent) ? Number(ticker.priceChangePercent) : null,
            quoteVolume: hasLive && Number.isFinite(ticker.quoteVolume) ? Number(ticker.quoteVolume) : 0,
            volume: hasLive && Number.isFinite(ticker.volume) ? Number(ticker.volume) : 0,
            highPrice: high,
            lowPrice: low,
            range24hPct
        };
    });

    const filtered = merged.filter(item => {
        if (cat === 'Favorites') {
            if (!item.isFavorite) return false;
        } else if (cat !== 'All' && item.category !== cat) {
            return false;
        }

        if (!q) return true;
        return (
            item.symbol.toLowerCase().includes(q) ||
            item.base.toLowerCase().includes(q) ||
            item.name.toLowerCase().includes(q) ||
            item.category.toLowerCase().includes(q)
        );
    });

    const sorted = [...filtered];
    if (sortBy === 'alphabetical') {
        sorted.sort((a, b) => a.symbol.localeCompare(b.symbol));
    } else if (sortBy === 'change' || sortBy === 'ai_score' || sortBy === 'bull_prob') {
        sorted.sort((a, b) => {
            if (a.hasLive !== b.hasLive) return a.hasLive ? -1 : 1;
            const ca = a.priceChangePercent ?? -Infinity;
            const cb = b.priceChangePercent ?? -Infinity;
            return cb - ca;
        });
    } else if (sortBy === 'volatility') {
        sorted.sort((a, b) => {
            if (a.hasLive !== b.hasLive) return a.hasLive ? -1 : 1;
            const va = a.range24hPct ?? -Infinity;
            const vb = b.range24hPct ?? -Infinity;
            return vb - va;
        });
    } else {
        // volume (default): live pairs sorted by quoteVolume desc, offline pairs preserve catalog order
        sorted.sort((a, b) => {
            if (a.hasLive !== b.hasLive) return a.hasLive ? -1 : 1;
            return b.quoteVolume - a.quoteVolume;
        });
    }

    return sorted;
}
