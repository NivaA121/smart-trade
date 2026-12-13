// SmartTrade - WebSocket & Data Service
// Dynamically loads ALL trading pairs from Binance and streams real-time data

const BINANCE_WS_ENDPOINTS = [
  'wss://data-stream.binance.vision/ws',
  'wss://stream.binance.com:9443/ws',
  'wss://stream.binance.com:443/ws',
];
const BINANCE_API_ENDPOINTS = [
  'https://data-api.binance.vision/api/v3',
  'https://api.binance.com/api/v3',
];
const WS_CONNECT_TIMEOUT_MS = 5000;

// Map timeframe to Binance kline interval
export const TF_MAP = {
  '1': '1m',
  '5': '5m',
  '15': '15m',
  '60': '1h',
  '240': '4h',
  'D': '1d',
  'W': '1w',
};

// Categories to organize symbols
export const CATEGORIES = {
  ALL: 'All',
  USDT: 'USDT Pairs',
  BTC: 'BTC Pairs',
  ETH: 'ETH Pairs',
  BNB: 'BNB Pairs',
  FDUSD: 'FDUSD Pairs',
  USDC: 'USDC Pairs',
};

// Popular / top-volume symbols shown by default in the watchlist
const DEFAULT_WATCHLIST = [
  'BTCUSDT', 'ETHUSDT', 'BNBUSDT', 'SOLUSDT', 'XRPUSDT',
  'DOGEUSDT', 'ADAUSDT', 'AVAXUSDT', 'DOTUSDT', 'LINKUSDT',
  'LTCUSDT', 'MATICUSDT', 'TRXUSDT', 'SHIBUSDT', 'ATOMUSDT',
  'UNIUSDT', 'NEARUSDT', 'AAVEUSDT', 'ARBUSDT', 'OPUSDT',
];

export class DataService {
  constructor() {
    this.ws = null;
    this.allTickerWs = null;
    this.currentSymbol = 'BTCUSDT';
    this.currentTf = '60';
    this.listeners = new Map();
    this.reconnectAttempts = 0;
    this.maxReconnectAttempts = 10;
    this.reconnectDelay = 1000;
    this.wsEndpointIdx = 0;
    this.allTickerEndpointIdx = 0;
    this.apiEndpointIdx = 0;
    this._reconnectTimer = null;
    this._allTickerReconnectTimer = null;
    this._klineConnectTimer = null;
    this._allTickerConnectTimer = null;

    // Dynamic data stores
    this.prices = {};        // symbol -> last price
    this.changes = {};       // symbol -> { change, changePct }
    this.volumes = {};       // symbol -> 24h volume
    this.allSymbols = [];    // Array of { symbol, baseAsset, quoteAsset, status }
    this.symbolMap = {};     // symbol string -> symbol info object
    this.symbolsLoaded = false;

    this._connectionStatusCb = null;
  }

  onConnectionStatus(cb) {
    this._connectionStatusCb = cb;
  }

  _emitConnectionStatus(status) {
    if (this._connectionStatusCb) this._connectionStatusCb(status);
  }

  on(event, cb) {
    if (!this.listeners.has(event)) this.listeners.set(event, []);
    this.listeners.get(event).push(cb);
  }

  off(event, cb) {
    const cbs = this.listeners.get(event);
    if (cbs) {
      const idx = cbs.indexOf(cb);
      if (idx >= 0) cbs.splice(idx, 1);
    }
  }

  emit(event, data) {
    const cbs = this.listeners.get(event);
    if (cbs) cbs.forEach(cb => cb(data));
  }

  async _fetchJson(path) {
    let lastError = null;
    for (let i = 0; i < BINANCE_API_ENDPOINTS.length; i++) {
      const idx = (this.apiEndpointIdx + i) % BINANCE_API_ENDPOINTS.length;
      const base = BINANCE_API_ENDPOINTS[idx];
      try {
        const res = await fetch(`${base}${path}`);
        if (!res.ok) throw new Error(`HTTP ${res.status} from ${base}`);
        this.apiEndpointIdx = idx;
        return await res.json();
      } catch (err) {
        lastError = err;
        console.warn(`REST request failed (${path}) on ${base}:`, err);
      }
    }
    throw lastError || new Error(`All Binance REST endpoints failed for ${path}`);
  }

  // =========================================
  //  FETCH ALL SYMBOLS FROM BINANCE
  // =========================================
  async loadAllSymbols() {
    try {
      const data = await this._fetchJson('/exchangeInfo');

      this.allSymbols = data.symbols
        .filter(s => s.status === 'TRADING')
        .map(s => {
          // Determine price decimal precision from filters
          let decimals = 2;
          const priceFilter = s.filters.find(f => f.filterType === 'PRICE_FILTER');
          if (priceFilter) {
            const tickSize = priceFilter.tickSize;
            const dotIdx = tickSize.indexOf('.');
            if (dotIdx >= 0) {
              const afterDot = tickSize.substring(dotIdx + 1);
              const firstNonZero = afterDot.indexOf('1');
              decimals = firstNonZero >= 0 ? firstNonZero + 1 : 2;
            }
          }

          // Determine quantity step precision
          let qtyDecimals = 3;
          const lotFilter = s.filters.find(f => f.filterType === 'LOT_SIZE');
          if (lotFilter) {
            const stepSize = lotFilter.stepSize;
            const dotIdx = stepSize.indexOf('.');
            if (dotIdx >= 0) {
              const afterDot = stepSize.substring(dotIdx + 1);
              const firstNonZero = afterDot.indexOf('1');
              qtyDecimals = firstNonZero >= 0 ? firstNonZero + 1 : 3;
            }
          }

          return {
            symbol: s.symbol,
            baseAsset: s.baseAsset,
            quoteAsset: s.quoteAsset,
            decimals,
            qtyDecimals,
            minQty: lotFilter ? parseFloat(lotFilter.minQty) : 0.001,
            minNotional: (() => {
              const nf = s.filters.find(f => f.filterType === 'NOTIONAL' || f.filterType === 'MIN_NOTIONAL');
              return nf ? parseFloat(nf.minNotional || nf.minNotional || 10) : 10;
            })(),
          };
        });

      // Build lookup map
      this.allSymbols.forEach(s => {
        this.symbolMap[s.symbol] = s;
      });

      this.symbolsLoaded = true;
      this.emit('symbolsLoaded', this.allSymbols);
      console.log(`Loaded ${this.allSymbols.length} trading pairs from Binance`);
      return this.allSymbols;
    } catch (err) {
      console.error('Failed to load exchange info:', err);
      return [];
    }
  }

  // Get symbols filtered by quote asset category
  getSymbolsByCategory(category = 'ALL') {
    if (category === 'ALL') return this.allSymbols;
    return this.allSymbols.filter(s => s.quoteAsset === category);
  }

  // Search symbols by name
  searchSymbols(query, category = 'ALL') {
    const q = query.toUpperCase();
    let pool = this.getSymbolsByCategory(category);
    if (!q) return pool.slice(0, 100); // Limit initial display
    return pool.filter(s =>
      s.symbol.includes(q) || s.baseAsset.includes(q)
    ).slice(0, 100);
  }

  getSymbolInfo(symbol) {
    return this.symbolMap[symbol] || { symbol, baseAsset: symbol, quoteAsset: 'USDT', decimals: 2, qtyDecimals: 3 };
  }

  getDecimals(symbol) {
    const info = this.symbolMap[symbol];
    return info ? info.decimals : 2;
  }

  // =========================================
  //  FETCH HISTORICAL KLINES
  // =========================================
  async fetchKlines(symbol, interval, limit = 500) {
    const data = await this._fetchJson(`/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`);
    return data.map(k => ({
      time: Math.floor(k[0] / 1000),
      open: parseFloat(k[1]),
      high: parseFloat(k[2]),
      low: parseFloat(k[3]),
      close: parseFloat(k[4]),
      volume: parseFloat(k[5]),
    }));
  }

  // Fetch 24h ticker for a symbol
  async fetch24hTicker(symbol) {
    return await this._fetchJson(`/ticker/24hr?symbol=${symbol}`);
  }

  // Fetch 24h tickers for ALL symbols (for AI ranking)
  async fetchAll24hTickers() {
    const data = await this._fetchJson('/ticker/24hr');
    const tickers = {};
    data.forEach(t => {
      tickers[t.symbol] = {
        lastPrice: parseFloat(t.lastPrice),
        priceChange: parseFloat(t.priceChange),
        priceChangePercent: parseFloat(t.priceChangePercent),
        highPrice: parseFloat(t.highPrice),
        lowPrice: parseFloat(t.lowPrice),
        volume: parseFloat(t.volume),
        quoteVolume: parseFloat(t.quoteVolume),
        weightedAvgPrice: parseFloat(t.weightedAvgPrice),
        openPrice: parseFloat(t.openPrice),
        count: parseInt(t.count),
      };
      this.prices[t.symbol] = parseFloat(t.lastPrice);
      this.changes[t.symbol] = {
        change: parseFloat(t.priceChange),
        changePct: parseFloat(t.priceChangePercent),
      };
      this.volumes[t.symbol] = parseFloat(t.quoteVolume);
    });
    return tickers;
  }

  // =========================================
  //  WEBSOCKET HELPERS
  // =========================================
  _clearTimer(timerKey) {
    if (this[timerKey]) {
      clearTimeout(this[timerKey]);
      this[timerKey] = null;
    }
  }

  _closeSocket(ws) {
    if (!ws) return;
    ws._intentionalClose = true;  // Flag to prevent reconnect
    ws.onopen = null;
    ws.onmessage = null;
    ws.onclose = null;            // Remove handler before closing
    ws.onerror = null;
    ws.close();
  }

  /**
   * Open a WebSocket with connect timeout and automatic endpoint rotation.
   */
  _createManagedSocket({
    wsKey,
    endpointIdxKey,
    connectTimerKey,
    reconnectTimerKey,
    stream,
    fallbackAttempt = 0,
    onConnecting,
    onOpen,
    onMessage,
    onDisconnect,
  }) {
    this._clearTimer(reconnectTimerKey);
    this._clearTimer(connectTimerKey);
    this._closeSocket(this[wsKey]);
    this[wsKey] = null;

    const idx = this[endpointIdxKey] % BINANCE_WS_ENDPOINTS.length;
    const base = BINANCE_WS_ENDPOINTS[idx];
    const url = `${base}/${stream}`;

    if (onConnecting) onConnecting();

    const socket = new WebSocket(url);
    let didOpen = false;
    this[wsKey] = socket;

    const handleConnectFailure = () => {
      this[endpointIdxKey] = (idx + 1) % BINANCE_WS_ENDPOINTS.length;
      if (fallbackAttempt + 1 < BINANCE_WS_ENDPOINTS.length) {
        this._createManagedSocket({
          wsKey,
          endpointIdxKey,
          connectTimerKey,
          reconnectTimerKey,
          stream,
          fallbackAttempt: fallbackAttempt + 1,
          onConnecting,
          onOpen,
          onMessage,
          onDisconnect,
        });
      } else if (onDisconnect) {
        onDisconnect();
      }
    };

    this[connectTimerKey] = setTimeout(() => {
      if (this[wsKey] === socket && socket.readyState === WebSocket.CONNECTING) {
        console.warn(`WebSocket connect timeout (${stream}) on ${base}, trying fallback endpoint`);
        this._closeSocket(socket);
        this[wsKey] = null;
        handleConnectFailure();
      }
    }, WS_CONNECT_TIMEOUT_MS);

    socket.onopen = () => {
      if (this[wsKey] !== socket) return;
      didOpen = true;
      this._clearTimer(connectTimerKey);
      if (onOpen) onOpen();
    };

    socket.onmessage = (e) => {
      if (this[wsKey] !== socket) return;
      if (onMessage) onMessage(e);
    };

    socket.onclose = () => {
      this._clearTimer(connectTimerKey);
      // Only handle if this wasn't superseded or closed intentionally (e.g., symbol switch)
      if (this[wsKey] !== socket || socket._intentionalClose) return;
      this[wsKey] = null;
      if (!didOpen) {
        handleConnectFailure();
        return;
      }
      if (onDisconnect) onDisconnect();
    };

    socket.onerror = (err) => {
      // Don't show disconnected immediately — timeout or onclose will handle failover
      console.warn(`WebSocket error (${stream}) on ${base}:`, err);
    };
  }

  // =========================================
  //  WEBSOCKET: KLINE STREAM (per symbol)
  // =========================================
  connectKline() {
    const stream = `${this.currentSymbol.toLowerCase()}@kline_${TF_MAP[this.currentTf]}`;

    this._createManagedSocket({
      wsKey: 'ws',
      endpointIdxKey: 'wsEndpointIdx',
      connectTimerKey: '_klineConnectTimer',
      reconnectTimerKey: '_reconnectTimer',
      stream,
      onConnecting: () => this._emitConnectionStatus('connecting'),
      onOpen: () => {
        this.reconnectAttempts = 0;
        this._emitConnectionStatus('connected');
      },
      onMessage: (e) => {
        const msg = JSON.parse(e.data);
        if (msg.e === 'kline') {
          const k = msg.k;
          const candle = {
            time: Math.floor(k.t / 1000),
            open: parseFloat(k.o),
            high: parseFloat(k.h),
            low: parseFloat(k.l),
            close: parseFloat(k.c),
            volume: parseFloat(k.v),
            isClosed: k.x,
          };
          this.prices[this.currentSymbol] = candle.close;
          this.emit('kline', candle);
          this.emit('price', { symbol: this.currentSymbol, price: candle.close });

          // Keep connection status as connected while receiving data
          this._emitConnectionStatus('connected');
        }
      },
      onDisconnect: () => {
        this._emitConnectionStatus('disconnected');
        this._reconnect();
      },
    });
  }

  // =========================================
  //  WEBSOCKET: ALL-MARKET MINI TICKER
  //  Streams ALL symbols in one connection
  // =========================================
  connectAllTicker() {
    // !miniTicker@arr streams EVERY symbol on Binance in one WS
    this._createManagedSocket({
      wsKey: 'allTickerWs',
      endpointIdxKey: 'allTickerEndpointIdx',
      connectTimerKey: '_allTickerConnectTimer',
      reconnectTimerKey: '_allTickerReconnectTimer',
      stream: '!miniTicker@arr',
      onMessage: (e) => {
        const arr = JSON.parse(e.data);
        arr.forEach(d => {
          const price = parseFloat(d.c);
          const openPrice = parseFloat(d.o);
          const change = price - openPrice;
          const changePct = openPrice > 0 ? (change / openPrice) * 100 : 0;

          this.prices[d.s] = price;
          this.changes[d.s] = { change, changePct };
          this.volumes[d.s] = parseFloat(d.q); // quote volume

          this.emit('miniTicker', {
            symbol: d.s,
            price,
            change,
            changePct,
            volume: parseFloat(d.q),
          });
        });
      },
      onDisconnect: () => {
        this._clearTimer('_allTickerReconnectTimer');
        this._allTickerReconnectTimer = setTimeout(() => this.connectAllTicker(), 5000);
      },
    });
  }

  _reconnect() {
    if (this.reconnectAttempts >= this.maxReconnectAttempts) return;
    this.reconnectAttempts++;
    const delay = this.reconnectDelay * Math.pow(2, this.reconnectAttempts - 1);
    this._clearTimer('_reconnectTimer');
    this._reconnectTimer = setTimeout(() => this.connectKline(), delay);
  }

  switchSymbol(symbol) {
    this.currentSymbol = symbol;
    this.connectKline();
  }

  switchTimeframe(tf) {
    this.currentTf = tf;
    this.connectKline();
  }

  getPrice(symbol) {
    return this.prices[symbol] || null;
  }

  getChange(symbol) {
    return this.changes[symbol] || { change: 0, changePct: 0 };
  }

  getDefaultWatchlist() {
    return DEFAULT_WATCHLIST.filter(s => this.symbolMap[s]);
  }

  destroy() {
    this._clearTimer('_reconnectTimer');
    this._clearTimer('_allTickerReconnectTimer');
    this._clearTimer('_klineConnectTimer');
    this._clearTimer('_allTickerConnectTimer');
    this._closeSocket(this.ws);
    this._closeSocket(this.allTickerWs);
    this.ws = null;
    this.allTickerWs = null;
  }
}
