// SmartTrade - Main Application
// AI-Powered Daily Stock Ranking and Investment Decision Support System
// Wires together DataService, ChartManager, TradingEngine, and AIEngine

import './style.css';
import { DataService, TF_MAP } from './dataService.js';
import { ChartManager, INDICATOR_DEFS } from './chartManager.js';
import { TradingEngine } from './tradingEngine.js';
import { AIEngine, AI_SIGNALS } from './aiEngine.js';
import { SimulationEngine } from './simulationEngine.js';

// ===== GLOBALS =====
let dataService, chartManager, tradingEngine, aiEngine, simulationEngine;
let currentSymbol = 'BTCUSDT';
let currentTf = '60';
let currentSide = 'buy';
let currentOrderType = 'market';
let currentCategory = 'USDT';

// ===== HELPERS =====
function formatNum(n, decimals = 2) {
  if (n === null || n === undefined || isNaN(n)) return '--';
  return n.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

function formatUSD(n) {
  if (n === null || n === undefined || isNaN(n)) return '--';
  const prefix = n < 0 ? '-$' : '$';
  return prefix + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatVolume(v) {
  if (v >= 1e9) return (v / 1e9).toFixed(2) + 'B';
  if (v >= 1e6) return (v / 1e6).toFixed(2) + 'M';
  if (v >= 1e3) return (v / 1e3).toFixed(1) + 'K';
  return v.toFixed(0);
}

function formatTime(ts) {
  return new Date(ts).toLocaleString('en-US', {
    month: 'short', day: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hour12: false,
  });
}

function getDecimals(symbol) {
  return dataService.getDecimals(symbol);
}

function showToast(msg, type = 'info') {
  const container = document.getElementById('toast-container');
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.textContent = msg;
  container.appendChild(toast);
  setTimeout(() => {
    toast.classList.add('exit');
    setTimeout(() => toast.remove(), 300);
  }, 3000);
}

function getSignalColor(signal) {
  return AI_SIGNALS[signal]?.color || '#ffc107';
}

// ===== INITIALIZATION =====
async function init() {
  // Initialize services
  dataService = new DataService();
  tradingEngine = new TradingEngine();
  aiEngine = new AIEngine();
  simulationEngine = new SimulationEngine();

  // Show loading state
  updateConnectionStatus('connecting');

  // Step 1: Load ALL symbols from Binance
  showToast('Loading all trading pairs from Binance...', 'info');
  await dataService.loadAllSymbols();
  showToast(`Loaded ${dataService.allSymbols.length} trading pairs!`, 'success');

  // Step 2: Fetch 24h tickers for prices/volumes (needed for AI ranking)
  try {
    await dataService.fetchAll24hTickers();
  } catch (err) {
    console.warn('Initial 24h ticker load failed, continuing with live WebSocket feed:', err);
  }

  // Setup chart
  const chartContainer = document.getElementById('chart-container');
  chartManager = new ChartManager(chartContainer);

  // Setup all event listeners
  setupSymbolSelector();
  setupTimeframeButtons();
  setupChartTypeButtons();
  setupDrawingToolbar();
  setupIndicatorModal();
  setupTradingPanel();
  setupSidebarTabs();
  setupBottomTabs();
  setupConnectionStatus();
  setupCrosshairLegend();
  setupAIPanel();
  setupAIRankings();
  setupSimulation();

  // Connect data service events
  dataService.onConnectionStatus(updateConnectionStatus);
  dataService.on('kline', handleKline);
  dataService.on('price', handlePrice);
  dataService.on('miniTicker', handleMiniTicker);

  // Trading engine events
  tradingEngine.on('update', updateUI);
  tradingEngine.on('orderFilled', (data) => {
    showToast(`${data.side.toUpperCase()} ${data.amount} ${data.symbol} @ ${formatNum(data.price, getDecimals(data.symbol))}`, 'success');
  });
  tradingEngine.on('orderTriggered', (order) => {
    showToast(`${order.type} order triggered: ${order.side.toUpperCase()} ${order.symbol}`, 'info');
  });
  tradingEngine.on('tpslTriggered', ({ pos, reason, price }) => {
    const label = reason === 'tp' ? 'Take Profit' : 'Stop Loss';
    showToast(`${label} hit for ${pos.symbol} @ ${formatNum(price, getDecimals(pos.symbol))}`, reason === 'tp' ? 'success' : 'warning');
  });

  // Load initial chart data
  await loadChartData();

  // Connect websockets
  dataService.connectKline();
  dataService.connectAllTicker(); // Streams ALL symbols in one connection

  // Setup watchlist
  setupWatchlist();

  // Initial UI update
  updateUI();

  // Run initial AI quick analysis on current symbol
  runQuickAI();

  // Periodic checks (orders, TP/SL, position P&L)
  setInterval(() => {
    tradingEngine.checkOrders(dataService.prices);
    tradingEngine.checkTpSl(dataService.prices);
    updatePositionPnl();
  }, 1000);
}

// ===== DATA LOADING =====
async function loadChartData() {
  try {
    const interval = TF_MAP[currentTf];
    const data = await dataService.fetchKlines(currentSymbol, interval);
    chartManager.setData(data);

    // Fetch 24h ticker for initial price display
    const ticker = await dataService.fetch24hTicker(currentSymbol);
    updatePriceTicker(parseFloat(ticker.lastPrice), parseFloat(ticker.priceChangePercent));

    // Run AI quick analysis on the new data
    runQuickAI(data);
  } catch (err) {
    console.error('Failed to load chart data:', err);
    showToast('Failed to load market data', 'error');
  }
}

// ===== AI QUICK ANALYSIS =====
function runQuickAI(klines) {
  const data = klines || chartManager.data;
  if (!data || data.length < 30) return;

  const result = aiEngine.quickAnalyze(data);
  if (!result) return;

  // Update chart overlay
  const overlay = document.getElementById('ai-chart-signal');
  overlay.classList.remove('hidden');
  const signalEl = document.getElementById('ai-cs-signal');
  signalEl.textContent = result.signalInfo.label;
  signalEl.style.color = result.signalInfo.color;
  document.getElementById('ai-cs-rsi').textContent = result.rsi;
  document.getElementById('ai-cs-macd').textContent = result.macdTrend;
  document.getElementById('ai-cs-bb').textContent = result.bbPosition;

  // Update header badge
  const badge = document.getElementById('ai-signal-badge');
  badge.classList.remove('hidden');
  document.getElementById('ai-signal-icon').textContent = result.signalInfo.icon;
  document.getElementById('ai-signal-label').textContent = result.signalInfo.label;
  badge.style.borderColor = result.signalInfo.color + '40';
  badge.style.background = result.signalInfo.color + '10';
}

// ===== EVENT HANDLERS =====
function handleKline(candle) {
  chartManager.updateCandle(candle);
}

function handlePrice({ symbol, price }) {
  if (symbol === currentSymbol) {
    const decimals = getDecimals(symbol);
    const el = document.getElementById('ticker-price');
    el.textContent = formatNum(price, decimals);

    // Flash effect
    el.style.transition = 'none';
    el.style.color = price > (el._lastPrice || price) ? '#00c853' : price < (el._lastPrice || price) ? '#ff1744' : '#e1e8f0';
    el._lastPrice = price;
    setTimeout(() => {
      el.style.transition = 'color 0.5s';
      el.style.color = '#e1e8f0';
    }, 200);

    // Update estimated cost
    updateEstCost();
  }
}

function handleMiniTicker(data) {
  // Update watchlist item
  const item = document.querySelector(`.watchlist-item[data-symbol="${data.symbol}"]`);
  if (item) {
    const priceEl = item.querySelector('.wl-price');
    const changeEl = item.querySelector('.wl-change');
    const decimals = getDecimals(data.symbol);
    priceEl.textContent = formatNum(data.price, decimals);
    changeEl.textContent = `${data.changePct >= 0 ? '+' : ''}${data.changePct.toFixed(2)}%`;
    changeEl.className = `wl-change ${data.changePct >= 0 ? 'up' : 'down'}`;
  }
}

function updatePriceTicker(price, changePct) {
  const decimals = getDecimals(currentSymbol);
  document.getElementById('ticker-price').textContent = formatNum(price, decimals);
  const changeEl = document.getElementById('ticker-change');
  changeEl.textContent = `${changePct >= 0 ? '+' : ''}${changePct.toFixed(2)}%`;
  changeEl.className = `ticker-change ${changePct >= 0 ? 'up' : 'down'}`;
}

function updateConnectionStatus(status) {
  const dot = document.querySelector('.status-dot');
  const text = document.querySelector('.status-text');
  dot.className = `status-dot ${status}`;
  text.textContent = status === 'connected' ? 'Live' : status === 'disconnected' ? 'Reconnecting...' : 'Connecting...';
}

// ===== SYMBOL SELECTOR (with categories) =====
function setupSymbolSelector() {
  const btn = document.getElementById('symbol-btn');
  const dropdown = document.getElementById('symbol-dropdown');
  const search = document.getElementById('symbol-search');
  const list = document.getElementById('symbol-list');
  const countEl = document.getElementById('symbol-count');

  // Category buttons
  document.querySelectorAll('.cat-btn').forEach(catBtn => {
    catBtn.addEventListener('click', () => {
      document.querySelectorAll('.cat-btn').forEach(b => b.classList.remove('active'));
      catBtn.classList.add('active');
      currentCategory = catBtn.dataset.cat;
      renderSymbols(search.value);
    });
  });

  function renderSymbols(filter = '') {
    const filtered = dataService.searchSymbols(filter, currentCategory);
    const total = currentCategory === 'ALL'
      ? dataService.allSymbols.length
      : dataService.getSymbolsByCategory(currentCategory).length;

    countEl.textContent = `Showing ${filtered.length} of ${total} ${currentCategory === 'ALL' ? '' : currentCategory + ' '}pairs`;

    list.innerHTML = filtered.map(s => {
      const price = dataService.getPrice(s.symbol);
      const change = dataService.getChange(s.symbol);
      return `
        <div class="symbol-item ${s.symbol === currentSymbol ? 'active' : ''}" data-symbol="${s.symbol}">
          <div class="symbol-item-left">
            <span class="symbol-item-name">${s.symbol}</span>
            <span class="symbol-item-desc">${s.baseAsset} / ${s.quoteAsset}</span>
          </div>
          <div style="text-align:right">
            <div class="symbol-item-price">${price ? formatNum(price, s.decimals) : '--'}</div>
            <div class="wl-change ${change.changePct >= 0 ? 'up' : 'down'}" style="font-size:10px">${change.changePct ? (change.changePct >= 0 ? '+' : '') + change.changePct.toFixed(2) + '%' : ''}</div>
          </div>
        </div>
      `;
    }).join('');

    list.querySelectorAll('.symbol-item').forEach(item => {
      item.addEventListener('click', () => {
        const symbol = item.dataset.symbol;
        switchSymbol(symbol);
        dropdown.classList.add('hidden');
        search.value = '';
      });
    });
  }

  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    dropdown.classList.toggle('hidden');
    if (!dropdown.classList.contains('hidden')) {
      search.focus();
      renderSymbols();
    }
  });

  search.addEventListener('input', () => renderSymbols(search.value));

  // Close dropdown on outside click
  document.addEventListener('click', (e) => {
    if (!dropdown.contains(e.target) && e.target !== btn && !btn.contains(e.target)) {
      dropdown.classList.add('hidden');
    }
  });
}

async function switchSymbol(symbol) {
  currentSymbol = symbol;
  dataService.switchSymbol(symbol);
  document.getElementById('symbol-name').textContent = symbol;
  document.getElementById('chart-watermark').textContent = symbol;
  document.getElementById('ai-panel-symbol').textContent = symbol;

  // Update order button text
  updateOrderBtnText();

  await loadChartData();
  updateAISidebarPanel();
  updateUI();
}

// ===== TIMEFRAME BUTTONS =====
function setupTimeframeButtons() {
  const group = document.getElementById('timeframe-group');
  group.querySelectorAll('.tf-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      group.querySelectorAll('.tf-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      currentTf = btn.dataset.tf;
      dataService.switchTimeframe(currentTf);
      await loadChartData();
    });
  });
}

// ===== CHART TYPE =====
function setupChartTypeButtons() {
  document.querySelectorAll('.chart-type-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.chart-type-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
    });
  });
}

// ===== DRAWING TOOLBAR =====
function setupDrawingToolbar() {
  document.querySelectorAll('.draw-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      if (btn.dataset.tool === 'delete') {
        showToast('Drawings cleared', 'info');
        return;
      }
      document.querySelectorAll('.draw-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
    });
  });
}

// ===== INDICATOR MODAL =====
function setupIndicatorModal() {
  const btn = document.getElementById('indicator-btn');
  const modal = document.getElementById('indicator-modal');
  const closeBtn = document.getElementById('indicator-modal-close');
  const overlay = modal.querySelector('.modal-overlay');
  const grid = document.getElementById('indicator-grid');
  const search = document.getElementById('indicator-search');

  function renderIndicators(filter = '') {
    const filtered = INDICATOR_DEFS.filter(d =>
      d.name.toLowerCase().includes(filter.toLowerCase()) ||
      d.desc.toLowerCase().includes(filter.toLowerCase())
    );
    grid.innerHTML = filtered.map(d => `
      <div class="indicator-item ${chartManager.activeIndicators.has(d.id) ? 'active' : ''}" data-id="${d.id}">
        <div class="indicator-icon">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5">
            <path d="M1 12L5 6L9 9L15 3"/>
          </svg>
        </div>
        <div class="indicator-info">
          <span class="indicator-name">${d.name}</span>
          <span class="indicator-desc">${d.desc}</span>
        </div>
      </div>
    `).join('');

    grid.querySelectorAll('.indicator-item').forEach(item => {
      item.addEventListener('click', () => {
        const id = item.dataset.id;
        chartManager.toggleIndicator(id);
        item.classList.toggle('active');
      });
    });
  }

  btn.addEventListener('click', () => {
    modal.classList.remove('hidden');
    search.value = '';
    renderIndicators();
    search.focus();
  });

  search.addEventListener('input', () => renderIndicators(search.value));
  closeBtn.addEventListener('click', () => modal.classList.add('hidden'));
  overlay.addEventListener('click', () => modal.classList.add('hidden'));
}

// ===== TRADING PANEL =====
function setupTradingPanel() {
  // Trade side toggle
  document.querySelectorAll('.trade-type-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.trade-type-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      currentSide = btn.dataset.side;
      updateOrderBtnText();
    });
  });

  // Order type
  const orderTypeSelect = document.getElementById('order-type');
  const limitGroup = document.getElementById('limit-price-group');
  orderTypeSelect.addEventListener('change', () => {
    currentOrderType = orderTypeSelect.value;
    limitGroup.style.display = currentOrderType === 'market' ? 'none' : 'flex';
    if (currentOrderType !== 'market') {
      const price = dataService.getPrice(currentSymbol);
      if (price) {
        document.getElementById('limit-price').value = price.toFixed(getDecimals(currentSymbol));
      }
    }
  });

  // Amount adjustment buttons
  document.querySelectorAll('.input-adj-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const target = document.getElementById(btn.dataset.target);
      const dir = parseInt(btn.dataset.dir);
      const step = parseFloat(target.step) || 0.001;
      let val = parseFloat(target.value) || 0;
      val = Math.max(0, val + dir * step);
      target.value = val;
      updateEstCost();
    });
  });

  // Amount input change
  document.getElementById('trade-amount').addEventListener('input', updateEstCost);
  document.getElementById('limit-price').addEventListener('input', updateEstCost);

  // Percentage buttons
  document.querySelectorAll('.pct-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const pct = parseInt(btn.dataset.pct) / 100;
      const available = tradingEngine.getAvailableBalance();
      const price = dataService.getPrice(currentSymbol) || 1;
      const amount = (available * pct) / price;
      document.getElementById('trade-amount').value = amount.toFixed(6);
      updateEstCost();
    });
  });

  // Place order button
  document.getElementById('place-order-btn').addEventListener('click', placeOrder);

  // Cancel all orders
  document.getElementById('cancel-all-orders').addEventListener('click', () => {
    tradingEngine.cancelAllOrders();
    showToast('All orders cancelled', 'info');
  });

  // Close all positions
  document.getElementById('close-all-positions').addEventListener('click', () => {
    tradingEngine.closeAllPositions(dataService.prices);
    showToast('All positions closed', 'info');
  });
}

function updateOrderBtnText() {
  const btn = document.getElementById('place-order-btn');
  const sideLabel = currentSide === 'buy' ? 'Buy / Long' : 'Sell / Short';
  btn.textContent = `${sideLabel} ${currentSymbol}`;
  btn.className = `place-order-btn ${currentSide}`;
}

function updateEstCost() {
  const amount = parseFloat(document.getElementById('trade-amount').value) || 0;
  const price = currentOrderType === 'market'
    ? (dataService.getPrice(currentSymbol) || 0)
    : (parseFloat(document.getElementById('limit-price').value) || 0);
  const cost = amount * price;
  document.getElementById('est-cost').textContent = formatUSD(cost);
}

function placeOrder() {
  const amount = parseFloat(document.getElementById('trade-amount').value);
  const tp = parseFloat(document.getElementById('take-profit').value) || null;
  const sl = parseFloat(document.getElementById('stop-loss').value) || null;

  if (!amount || amount <= 0) {
    showToast('Please enter a valid amount', 'error');
    return;
  }

  let result;
  if (currentOrderType === 'market') {
    const price = dataService.getPrice(currentSymbol);
    if (!price) {
      showToast('Price not available yet', 'error');
      return;
    }
    result = tradingEngine.placeMarketOrder(currentSymbol, currentSide, amount, price, tp, sl);
  } else if (currentOrderType === 'limit') {
    const price = parseFloat(document.getElementById('limit-price').value);
    if (!price || price <= 0) {
      showToast('Please enter a valid price', 'error');
      return;
    }
    result = tradingEngine.placeLimitOrder(currentSymbol, currentSide, amount, price, tp, sl);
    if (result.success) showToast('Limit order placed', 'info');
  } else if (currentOrderType === 'stop') {
    const price = parseFloat(document.getElementById('limit-price').value);
    if (!price || price <= 0) {
      showToast('Please enter a valid price', 'error');
      return;
    }
    result = tradingEngine.placeStopOrder(currentSymbol, currentSide, amount, price, tp, sl);
    if (result.success) showToast('Stop order placed', 'info');
  }

  if (result && result.error) {
    showToast(result.error, 'error');
  }
}

// ===== SIDEBAR TABS =====
function setupSidebarTabs() {
  document.querySelectorAll('.sidebar-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.sidebar-tab').forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.sidebar-panel').forEach(p => p.classList.remove('active'));
      tab.classList.add('active');
      document.getElementById(`panel-${tab.dataset.panel}`).classList.add('active');
      if (tab.dataset.panel === 'ai') {
        updateAISidebarPanel();
      }
    });
  });
}

// ===== BOTTOM TABS =====
function setupBottomTabs() {
  document.querySelectorAll('.bottom-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.bottom-tab').forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.bottom-panel').forEach(p => p.classList.remove('active'));
      tab.classList.add('active');
      document.getElementById(`btab-${tab.dataset.btab}`).classList.add('active');
    });
  });
}

// ===== CONNECTION STATUS =====
function setupConnectionStatus() {
  updateConnectionStatus('connecting');
}

// ===== CROSSHAIR LEGEND =====
function setupCrosshairLegend() {
  chartManager.onCrosshairMove((param) => {
    const data = chartManager.getCandleSeriesData(param);
    if (data) {
      const up = data.close >= data.open;
      const cls = up ? 'up' : 'down';
      const decimals = getDecimals(currentSymbol);
      document.getElementById('ohlc-o').textContent = formatNum(data.open, decimals);
      document.getElementById('ohlc-o').className = `ohlc-value ${cls}`;
      document.getElementById('ohlc-h').textContent = formatNum(data.high, decimals);
      document.getElementById('ohlc-h').className = `ohlc-value ${cls}`;
      document.getElementById('ohlc-l').textContent = formatNum(data.low, decimals);
      document.getElementById('ohlc-l').className = `ohlc-value ${cls}`;
      document.getElementById('ohlc-c').textContent = formatNum(data.close, decimals);
      document.getElementById('ohlc-c').className = `ohlc-value ${cls}`;
    }
  });
}

// ===== AI SIDEBAR PANEL =====
function setupAIPanel() {
  document.getElementById('ai-refresh-btn').addEventListener('click', async () => {
    showToast('Refreshing AI analysis...', 'info');
    const data = chartManager.data;
    if (data && data.length >= 30) {
      const analysis = aiEngine.analyzeSymbol(currentSymbol, data, dataService);
      aiEngine.analyses[currentSymbol] = analysis;
      updateAISidebarPanel();
      runQuickAI(data);
      showToast('AI analysis updated!', 'success');
    }
  });

  // AI Rank header button - switch to AI rankings bottom tab
  document.getElementById('ai-rank-btn').addEventListener('click', () => {
    document.querySelectorAll('.bottom-tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.bottom-panel').forEach(p => p.classList.remove('active'));
    document.querySelector('[data-btab="ai-rankings"]').classList.add('active');
    document.getElementById('btab-ai-rankings').classList.add('active');
  });
}

function updateAISidebarPanel() {
  const analysis = aiEngine.getAnalysis(currentSymbol);
  document.getElementById('ai-panel-symbol').textContent = currentSymbol;

  if (!analysis) {
    document.getElementById('ai-panel-signal-badge').textContent = 'Not analyzed';
    document.getElementById('ai-panel-signal-badge').style.background = '#1e2a3a';
    document.getElementById('ai-panel-signal-badge').style.color = '#5a6578';
    document.getElementById('ai-score-value').textContent = '--';
    document.getElementById('ai-factors').innerHTML = '<p style="color: var(--text-tertiary); font-size: 11px; text-align:center;">Click Refresh to analyze this symbol</p>';
    document.getElementById('ai-indicators-detail').innerHTML = '';
    return;
  }

  // Signal badge
  const badge = document.getElementById('ai-panel-signal-badge');
  badge.textContent = analysis.signalInfo.label;
  badge.style.background = analysis.signalInfo.color + '20';
  badge.style.color = analysis.signalInfo.color;

  // Score ring
  const score = analysis.compositeScore;
  const normalizedScore = (score + 100) / 200; // 0 to 1
  const circumference = 2 * Math.PI * 35; // ~220
  const offset = circumference * (1 - normalizedScore);
  const circle = document.getElementById('ai-score-circle');
  circle.setAttribute('stroke-dashoffset', offset);
  circle.setAttribute('stroke', analysis.signalInfo.color);
  document.getElementById('ai-score-value').textContent = score.toFixed(1);
  document.getElementById('ai-score-value').style.color = analysis.signalInfo.color;

  // Factor bars
  const factors = analysis.factorScores;
  const factorNames = {
    rsi: 'RSI', macd: 'MACD', bollingerBands: 'BB',
    trend: 'Trend', volume: 'Volume', momentum: 'Momentum',
    volatility: 'Volatility', supportResistance: 'S/R',
  };
  document.getElementById('ai-factors').innerHTML = Object.entries(factors).map(([key, val]) => {
    const pct = (val + 100) / 200 * 100; // Convert -100..100 to 0..100%
    const barColor = val > 10 ? '#00c853' : val < -10 ? '#ff1744' : '#ffc107';
    const isPositive = val >= 0;
    const barLeft = isPositive ? '50%' : `${pct}%`;
    const barWidth = isPositive ? `${pct - 50}%` : `${50 - pct}%`;
    return `
      <div class="ai-factor-row">
        <span class="ai-factor-name">${factorNames[key]}</span>
        <div class="ai-factor-bar-track">
          <div class="ai-factor-bar" style="left:${barLeft};width:${barWidth};background:${barColor}"></div>
        </div>
        <span class="ai-factor-value" style="color:${barColor}">${val > 0 ? '+' : ''}${val}</span>
      </div>
    `;
  }).join('');

  // Indicator details
  const ind = analysis.indicators;
  document.getElementById('ai-indicators-detail').innerHTML = `
    <div class="ai-ind-card"><span class="ai-ind-name">RSI (14)</span><span class="ai-ind-value" style="color:${ind.rsi.value < 30 ? '#00c853' : ind.rsi.value > 70 ? '#ff1744' : '#ffc107'}">${ind.rsi.value}</span></div>
    <div class="ai-ind-card"><span class="ai-ind-name">MACD</span><span class="ai-ind-value" style="color:${ind.macd.value > ind.macd.signal ? '#00c853' : '#ff1744'}">${ind.macd.value}</span></div>
    <div class="ai-ind-card"><span class="ai-ind-name">BB Position</span><span class="ai-ind-value">${ind.bollingerBands.position}%</span></div>
    <div class="ai-ind-card"><span class="ai-ind-name">SMA 20</span><span class="ai-ind-value">${formatNum(ind.trend.sma20, getDecimals(currentSymbol))}</span></div>
    <div class="ai-ind-card"><span class="ai-ind-name">SMA 50</span><span class="ai-ind-value">${formatNum(ind.trend.sma50, getDecimals(currentSymbol))}</span></div>
    <div class="ai-ind-card"><span class="ai-ind-name">Vol Ratio</span><span class="ai-ind-value">${ind.volume.ratio}x</span></div>
    <div class="ai-ind-card"><span class="ai-ind-name">Volatility</span><span class="ai-ind-value">${ind.volatility.atrPct}%</span></div>
    <div class="ai-ind-card"><span class="ai-ind-name">Support</span><span class="ai-ind-value">${formatNum(ind.supportResistance.support, getDecimals(currentSymbol))}</span></div>
    <div class="ai-ind-card"><span class="ai-ind-name">Resistance</span><span class="ai-ind-value">${formatNum(ind.supportResistance.resistance, getDecimals(currentSymbol))}</span></div>
    <div class="ai-ind-card"><span class="ai-ind-name">Confidence</span><span class="ai-ind-value" style="color:${analysis.confidence > 60 ? '#00c853' : '#ffc107'}">${analysis.confidence}%</span></div>
  `;
}

// ===== AI RANKINGS (Bottom Tab) =====
function setupAIRankings() {
  const runBtn = document.getElementById('ai-run-ranking');
  const filterSelect = document.getElementById('ai-rank-filter');

  runBtn.addEventListener('click', () => runAIRankings());
  filterSelect.addEventListener('change', () => renderAIRankings());
}

async function runAIRankings() {
  const runBtn = document.getElementById('ai-run-ranking');
  const loading = document.getElementById('ai-rankings-loading');
  const empty = document.getElementById('ai-rankings-empty');

  runBtn.disabled = true;
  runBtn.textContent = '⏳ Analyzing...';
  loading.classList.remove('hidden');
  empty.style.display = 'none';

  try {
    await aiEngine.generateRankings(dataService, {
      quoteAsset: 'USDT',
      minVolume: 500000,
      topN: 50,
      interval: '1h',
      klineLimit: 100,
    });

    renderAIRankings();
    showToast(`AI Rankings complete! ${aiEngine.rankings.length} symbols analyzed.`, 'success');
  } catch (err) {
    console.error('AI Ranking failed:', err);
    showToast('AI Analysis failed. Try again.', 'error');
  } finally {
    runBtn.disabled = false;
    runBtn.textContent = '⟳ Run AI Analysis';
    loading.classList.add('hidden');
  }
}

function renderAIRankings() {
  const body = document.getElementById('ai-rankings-body');
  const empty = document.getElementById('ai-rankings-empty');
  const timeEl = document.getElementById('ai-rank-time');
  const countEl = document.getElementById('ai-rank-count');
  const filter = document.getElementById('ai-rank-filter').value;

  if (aiEngine.rankings.length === 0) {
    body.innerHTML = '';
    empty.style.display = 'flex';
    return;
  }

  empty.style.display = 'none';
  timeEl.textContent = `Updated: ${formatTime(aiEngine.lastRankTime)}`;

  let rankings = aiEngine.rankings;
  if (filter !== 'all') {
    rankings = rankings.filter(r => r.signal === filter);
  }

  countEl.textContent = `${rankings.length} symbols`;

  body.innerHTML = rankings.map((r, i) => {
    const decimals = getDecimals(r.symbol);
    const changePct = r.priceChange24h;
    const changeClass = changePct >= 0 ? 'up' : 'down';
    const scoreColor = r.compositeScore > 20 ? '#00c853' : r.compositeScore < -20 ? '#ff1744' : '#ffc107';
    const scorePct = Math.max(0, Math.min(100, (r.compositeScore + 100) / 2));
    const trendLabel = r.indicators.trend.score > 20 ? '↑ Up' : r.indicators.trend.score < -20 ? '↓ Down' : '→ Side';
    const trendColor = r.indicators.trend.score > 20 ? '#00c853' : r.indicators.trend.score < -20 ? '#ff1744' : '#ffc107';

    return `
      <tr>
        <td style="color:${i < 3 ? '#ffc107' : 'var(--text-tertiary)'};font-weight:${i < 3 ? '700' : '400'}">#${i + 1}</td>
        <td style="font-weight:600;color:var(--text-primary)">${r.symbol}</td>
        <td>${formatNum(r.currentPrice, decimals)}</td>
        <td class="wl-change ${changeClass}">${changePct >= 0 ? '+' : ''}${changePct.toFixed(2)}%</td>
        <td style="color:var(--text-secondary)">${formatVolume(r.volume24h)}</td>
        <td><span class="signal-badge" style="background:${r.signalInfo.color}20;color:${r.signalInfo.color}">${r.signalInfo.label}</span></td>
        <td>
          <span class="score-bar">
            <span style="color:${scoreColor};font-weight:600">${r.compositeScore.toFixed(1)}</span>
            <span class="score-bar-fill"><span class="score-bar-fill-inner" style="width:${scorePct}%;background:${scoreColor}"></span></span>
          </span>
        </td>
        <td style="color:${r.confidence > 60 ? '#00c853' : '#ffc107'}">${r.confidence}%</td>
        <td style="color:${r.indicators.rsi.value < 30 ? '#00c853' : r.indicators.rsi.value > 70 ? '#ff1744' : 'var(--text-secondary)'}">${r.indicators.rsi.value}</td>
        <td style="color:${r.indicators.macd.score > 0 ? '#00c853' : '#ff1744'}">${r.indicators.macd.score > 0 ? '↑' : '↓'}</td>
        <td style="color:${trendColor}">${trendLabel}</td>
        <td><button class="ai-trade-btn" onclick="window.__aiTrade('${r.symbol}')">Trade</button></td>
      </tr>
    `;
  }).join('');
}

// ===== WATCHLIST =====
function setupWatchlist() {
  const container = document.getElementById('watchlist');
  const watchlistSymbols = dataService.getDefaultWatchlist();

  container.innerHTML = watchlistSymbols.map(sym => {
    const info = dataService.getSymbolInfo(sym);
    return `
      <div class="watchlist-item ${sym === currentSymbol ? 'active' : ''}" data-symbol="${sym}">
        <div class="wl-left">
          <span class="wl-symbol">${sym}</span>
          <span class="wl-name">${info.baseAsset} / ${info.quoteAsset}</span>
        </div>
        <div class="wl-right">
          <span class="wl-price">--</span>
          <span class="wl-change">--</span>
        </div>
      </div>
    `;
  }).join('');

  container.querySelectorAll('.watchlist-item').forEach(item => {
    item.addEventListener('click', () => {
      container.querySelectorAll('.watchlist-item').forEach(i => i.classList.remove('active'));
      item.classList.add('active');
      switchSymbol(item.dataset.symbol);
    });
  });
}

// ===== UI UPDATES =====
function updateUI() {
  const prices = dataService.prices;

  // Balance
  const available = tradingEngine.getAvailableBalance();
  const totalEquity = tradingEngine.getTotalEquity(prices);
  document.getElementById('account-balance').textContent = formatUSD(totalEquity);
  document.getElementById('available-balance').textContent = formatUSD(available);

  // Account summary
  document.getElementById('ac-total').textContent = formatUSD(totalEquity);
  document.getElementById('ac-available').textContent = formatUSD(available);
  document.getElementById('ac-in-positions').textContent = formatUSD(tradingEngine.getPositionValue(prices));

  const unrealized = tradingEngine.getUnrealizedPnl(prices);
  const unrealizedEl = document.getElementById('ac-unrealized');
  unrealizedEl.textContent = formatUSD(unrealized);
  unrealizedEl.className = `ac-value ${unrealized >= 0 ? 'profit' : 'loss'}`;

  const realizedEl = document.getElementById('ac-realized');
  realizedEl.textContent = formatUSD(tradingEngine.realizedPnl);
  realizedEl.className = `ac-value ${tradingEngine.realizedPnl >= 0 ? 'profit' : 'loss'}`;

  const stats = tradingEngine.getStats();
  document.getElementById('ac-total-trades').textContent = stats.totalTrades;
  document.getElementById('ac-winrate').textContent = stats.winRate;
  document.getElementById('ac-best').textContent = stats.bestTrade !== null ? formatUSD(stats.bestTrade) : '--';

  // Orders list
  renderOrders();
  // Positions list
  renderPositions();
  // History
  renderHistory();

  // Chart position markers
  const symbolPositions = tradingEngine.positions.filter(p => p.symbol === currentSymbol);
  chartManager.updatePositionMarkers(symbolPositions, prices);
}

function renderOrders() {
  const container = document.getElementById('orders-list');
  if (tradingEngine.orders.length === 0) {
    container.innerHTML = `<div class="empty-state">
      <svg width="40" height="40" viewBox="0 0 40 40" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.3"><rect x="6" y="8" width="28" height="24" rx="3"/><line x1="12" y1="16" x2="28" y2="16"/><line x1="12" y1="22" x2="24" y2="22"/><line x1="12" y1="28" x2="20" y2="28"/></svg>
      <p>No open orders</p>
    </div>`;
    return;
  }

  container.innerHTML = tradingEngine.orders.map(order => {
    const decimals = getDecimals(order.symbol);
    return `
      <div class="order-card">
        <div class="card-header">
          <span class="card-symbol">${order.symbol}</span>
          <span class="card-side ${order.side}">${order.side.toUpperCase()}</span>
        </div>
        <div class="card-details">
          <span class="card-detail-label">Type</span>
          <span class="card-detail-value">${order.type}</span>
          <span class="card-detail-label">Price</span>
          <span class="card-detail-value">${formatNum(order.price, decimals)}</span>
          <span class="card-detail-label">Amount</span>
          <span class="card-detail-value">${order.amount}</span>
          <span class="card-detail-label">Total</span>
          <span class="card-detail-value">${formatUSD(order.price * order.amount)}</span>
        </div>
        <div class="card-actions">
          <button class="card-action-btn danger" onclick="window.__cancelOrder('${order.id}')">Cancel</button>
        </div>
      </div>
    `;
  }).join('');
}

function renderPositions() {
  const container = document.getElementById('positions-list');
  if (tradingEngine.positions.length === 0) {
    container.innerHTML = `<div class="empty-state">
      <svg width="40" height="40" viewBox="0 0 40 40" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.3"><circle cx="20" cy="20" r="14"/><line x1="20" y1="12" x2="20" y2="22"/><line x1="20" y1="26" x2="20" y2="28"/></svg>
      <p>No open positions</p>
    </div>`;
    return;
  }

  container.innerHTML = tradingEngine.positions.map(pos => {
    const decimals = getDecimals(pos.symbol);
    const price = dataService.getPrice(pos.symbol) || pos.entryPrice;
    const pnl = pos.side === 'buy'
      ? (price - pos.entryPrice) * pos.amount
      : (pos.entryPrice - price) * pos.amount;
    const pnlPct = ((pnl / (pos.entryPrice * pos.amount)) * 100).toFixed(2);
    const pnlClass = pnl >= 0 ? 'profit' : 'loss';

    return `
      <div class="position-card">
        <div class="card-header">
          <span class="card-symbol">${pos.symbol}</span>
          <span class="card-side ${pos.side}">${pos.side.toUpperCase()}</span>
        </div>
        <div class="card-details">
          <span class="card-detail-label">Entry</span>
          <span class="card-detail-value">${formatNum(pos.entryPrice, decimals)}</span>
          <span class="card-detail-label">Current</span>
          <span class="card-detail-value">${formatNum(price, decimals)}</span>
          <span class="card-detail-label">Amount</span>
          <span class="card-detail-value">${pos.amount.toFixed(6)}</span>
          <span class="card-detail-label">P&L</span>
          <span class="card-detail-value pnl-value ${pnlClass}">${formatUSD(pnl)} (${pnlPct}%)</span>
          ${pos.tp ? `<span class="card-detail-label">TP</span><span class="card-detail-value">${formatNum(pos.tp, decimals)}</span>` : ''}
          ${pos.sl ? `<span class="card-detail-label">SL</span><span class="card-detail-value">${formatNum(pos.sl, decimals)}</span>` : ''}
        </div>
        <div class="card-actions">
          <button class="card-action-btn danger" onclick="window.__closePosition('${pos.id}')">Close Position</button>
        </div>
      </div>
    `;
  }).join('');
}

function renderHistory() {
  const body = document.getElementById('history-body');
  const empty = document.getElementById('history-empty');

  if (tradingEngine.history.length === 0) {
    body.innerHTML = '';
    empty.style.display = 'flex';
    return;
  }

  empty.style.display = 'none';
  body.innerHTML = tradingEngine.history.slice(0, 50).map(h => {
    const decimals = getDecimals(h.symbol);
    const pnlText = h.pnl !== null ? formatUSD(h.pnl) : '--';
    const pnlClass = h.pnl !== null ? (h.pnl >= 0 ? 'profit' : 'loss') : '';
    return `
      <tr>
        <td>${formatTime(h.time)}</td>
        <td>${h.symbol}</td>
        <td class="side-${h.side}">${h.side.toUpperCase()}</td>
        <td>${h.type}</td>
        <td>${formatNum(h.price, decimals)}</td>
        <td>${h.amount.toFixed(6)}</td>
        <td>${formatUSD(h.total)}</td>
        <td class="pnl-value ${pnlClass}">${pnlText}</td>
        <td>${h.status}</td>
      </tr>
    `;
  }).join('');
}

function updatePositionPnl() {
  const posCards = document.querySelectorAll('.position-card');
  if (posCards.length > 0) {
    renderPositions();
  }

  const prices = dataService.prices;
  const totalEquity = tradingEngine.getTotalEquity(prices);
  document.getElementById('account-balance').textContent = formatUSD(totalEquity);

  const unrealized = tradingEngine.getUnrealizedPnl(prices);
  const unrealizedEl = document.getElementById('ac-unrealized');
  unrealizedEl.textContent = formatUSD(unrealized);
  unrealizedEl.className = `ac-value ${unrealized >= 0 ? 'profit' : 'loss'}`;
}

// ===== GLOBAL HANDLERS =====
window.__cancelOrder = (id) => {
  tradingEngine.cancelOrder(id);
  showToast('Order cancelled', 'info');
};

window.__closePosition = (id) => {
  const pos = tradingEngine.positions.find(p => p.id === id);
  if (pos) {
    const price = dataService.getPrice(pos.symbol) || pos.entryPrice;
    const result = tradingEngine.closePosition(id, price);
    if (result.success) {
      showToast(`Position closed. P&L: ${formatUSD(result.pnl)}`, result.pnl >= 0 ? 'success' : 'warning');
    }
  }
};

window.__aiTrade = (symbol) => {
  switchSymbol(symbol);
  // Switch to trade tab
  document.querySelectorAll('.sidebar-tab').forEach(t => t.classList.remove('active'));
  document.querySelectorAll('.sidebar-panel').forEach(p => p.classList.remove('active'));
  document.querySelector('[data-panel="trade"]').classList.add('active');
  document.getElementById('panel-trade').classList.add('active');
};

// ===== SIMULATION: FOLLOWER VS CONTRARIAN =====
function setupSimulation() {
  const runBtn = document.getElementById('sim-run-btn');
  runBtn.addEventListener('click', () => runSimulation());
}

async function runSimulation() {
  const runBtn = document.getElementById('sim-run-btn');
  const progress = document.getElementById('sim-progress');
  const progressFill = document.getElementById('sim-progress-fill');
  const progressText = document.getElementById('sim-progress-text');
  const results = document.getElementById('sim-results');
  const empty = document.getElementById('sim-empty');

  // Read config
  const symbol = document.getElementById('sim-symbol').value;
  const interval = document.getElementById('sim-interval').value;
  const totalCandles = parseInt(document.getElementById('sim-candles').value);
  const checkEvery = parseInt(document.getElementById('sim-check-every').value);
  const positionSizePct = parseInt(document.getElementById('sim-position-size').value);

  // UI: show progress
  runBtn.disabled = true;
  runBtn.textContent = '⏳ Running...';
  progress.classList.remove('hidden');
  results.classList.add('hidden');
  empty.style.display = 'none';

  // Setup progress callback
  simulationEngine.onProgress = (pct, msg) => {
    progressFill.style.width = pct + '%';
    progressText.textContent = msg;
  };

  try {
    const result = await simulationEngine.run(dataService, {
      symbol,
      interval,
      totalCandles,
      checkEvery,
      positionSizePct,
    });

    if (result) {
      renderSimulationResults(result);
      showToast(`Simulation complete! Winner: ${result.winner === 'follower' ? '✅ Follower' : '🚫 Contrarian'}`, 'success');
    }
  } catch (err) {
    console.error('Simulation failed:', err);
    showToast(`Simulation failed: ${err.message}`, 'error');
    empty.style.display = 'flex';
  } finally {
    runBtn.disabled = false;
    runBtn.textContent = '▶ Run Simulation';
    progress.classList.add('hidden');
  }
}

function renderSimulationResults(result) {
  const container = document.getElementById('sim-results');
  container.classList.remove('hidden');

  const f = result.follower;
  const c = result.contrarian;

  // Winner card
  const isFollowerWinner = result.winner === 'follower';
  document.getElementById('sim-winner-name').textContent = isFollowerWinner ? '✅ Follower Wins!' : '🚫 Contrarian Wins!';
  document.getElementById('sim-winner-name').style.color = isFollowerWinner ? '#00c853' : '#ff1744';
  const winMargin = Math.abs(f.totalReturn - c.totalReturn).toFixed(2);
  document.getElementById('sim-winner-detail').textContent = `by ${winMargin}% margin`;

  // Follower card
  const fReturnColor = f.totalReturn >= 0 ? '#00c853' : '#ff1744';
  document.getElementById('sim-follower-return').textContent = `${f.totalReturn >= 0 ? '+' : ''}${f.totalReturn.toFixed(2)}%`;
  document.getElementById('sim-follower-return').style.color = fReturnColor;
  document.getElementById('sim-follower-equity').textContent = `$${f.finalEquity.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  // Contrarian card
  const cReturnColor = c.totalReturn >= 0 ? '#00c853' : '#ff1744';
  document.getElementById('sim-contrarian-return').textContent = `${c.totalReturn >= 0 ? '+' : ''}${c.totalReturn.toFixed(2)}%`;
  document.getElementById('sim-contrarian-return').style.color = cReturnColor;
  document.getElementById('sim-contrarian-equity').textContent = `$${c.finalEquity.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  // Market card (buy & hold)
  const bhColor = result.buyAndHoldReturn >= 0 ? '#00c853' : '#ff1744';
  document.getElementById('sim-market-return').textContent = `${result.buyAndHoldReturn >= 0 ? '+' : ''}${result.buyAndHoldReturn.toFixed(2)}%`;
  document.getElementById('sim-market-return').style.color = bhColor;
  document.getElementById('sim-market-detail').textContent = `${result.symbol} • ${formatSimTime(result.startTime)} → ${formatSimTime(result.endTime)}`;

  // Winner card highlight
  const fCard = document.querySelector('.sim-follower-card');
  const cCard = document.querySelector('.sim-contrarian-card');
  fCard.classList.toggle('winner', isFollowerWinner);
  cCard.classList.toggle('winner', !isFollowerWinner);

  // Stats comparison table
  const statsBody = document.getElementById('sim-stats-body');
  const metrics = [
    { label: 'Final Equity', f: `$${f.finalEquity.toLocaleString('en-US', { maximumFractionDigits: 2 })}`, c: `$${c.finalEquity.toLocaleString('en-US', { maximumFractionDigits: 2 })}`, higherBetter: true, fVal: f.finalEquity, cVal: c.finalEquity },
    { label: 'Total Return', f: `${f.totalReturn.toFixed(2)}%`, c: `${c.totalReturn.toFixed(2)}%`, higherBetter: true, fVal: f.totalReturn, cVal: c.totalReturn },
    { label: 'Total Trades', f: f.totalTrades, c: c.totalTrades, higherBetter: null, fVal: f.totalTrades, cVal: c.totalTrades },
    { label: 'Win Rate', f: `${f.winRate}%`, c: `${c.winRate}%`, higherBetter: true, fVal: parseFloat(f.winRate), cVal: parseFloat(c.winRate) },
    { label: 'Wins / Losses', f: `${f.wins} / ${f.losses}`, c: `${c.wins} / ${c.losses}`, higherBetter: null },
    { label: 'Total P&L', f: `$${f.totalPnl.toFixed(2)}`, c: `$${c.totalPnl.toFixed(2)}`, higherBetter: true, fVal: f.totalPnl, cVal: c.totalPnl },
    { label: 'Avg P&L / Trade', f: `$${f.avgPnl.toFixed(2)}`, c: `$${c.avgPnl.toFixed(2)}`, higherBetter: true, fVal: f.avgPnl, cVal: c.avgPnl },
    { label: 'Best Trade', f: `$${f.maxWin.toFixed(2)}`, c: `$${c.maxWin.toFixed(2)}`, higherBetter: true, fVal: f.maxWin, cVal: c.maxWin },
    { label: 'Worst Trade', f: `$${f.maxLoss.toFixed(2)}`, c: `$${c.maxLoss.toFixed(2)}`, higherBetter: false, fVal: f.maxLoss, cVal: c.maxLoss },
    { label: 'Max Drawdown', f: `${f.maxDrawdown.toFixed(2)}%`, c: `${c.maxDrawdown.toFixed(2)}%`, higherBetter: false, fVal: f.maxDrawdown, cVal: c.maxDrawdown },
    { label: 'Buy Signals', f: f.totalBuys, c: c.totalBuys, higherBetter: null },
    { label: 'Sell Signals', f: f.totalSells, c: c.totalSells, higherBetter: null },
    { label: 'Hold Signals', f: f.totalHolds, c: c.totalHolds, higherBetter: null },
  ];

  statsBody.innerHTML = metrics.map(m => {
    let fClass = '', cClass = '';
    if (m.higherBetter !== null && m.fVal !== undefined) {
      if (m.higherBetter) {
        fClass = m.fVal > m.cVal ? 'better' : m.fVal < m.cVal ? 'worse' : '';
        cClass = m.cVal > m.fVal ? 'better' : m.cVal < m.fVal ? 'worse' : '';
      } else {
        // Lower is better (drawdown, worst trade)
        fClass = m.fVal < m.cVal ? 'better' : m.fVal > m.cVal ? 'worse' : '';
        cClass = m.cVal < m.fVal ? 'better' : m.cVal > m.fVal ? 'worse' : '';
      }
    }
    return `<tr>
      <td class="metric-label">${m.label}</td>
      <td class="${fClass}">${m.f}</td>
      <td class="${cClass}">${m.c}</td>
    </tr>`;
  }).join('');

  // Signal log
  document.getElementById('sim-signal-count').textContent = `(${result.signals.length} signals)`;
  const signalsBody = document.getElementById('sim-signals-body');
  signalsBody.innerHTML = result.signals.map((s, i) => {
    const aiClass = getSignalClass(s.aiSignal);
    const fClass = getSignalClass(s.aiSignal);
    const cClass = getSignalClass(invertSignalLabel(s.aiSignal));
    return `<tr>
      <td style="color:var(--text-muted)">${i + 1}</td>
      <td>${formatSimTime(s.time)}</td>
      <td>${s.price.toFixed(2)}</td>
      <td class="${aiClass}">${formatSignalLabel(s.aiSignal)}</td>
      <td class="${fClass}">${s.followerAction.toUpperCase()}</td>
      <td class="${cClass}">${s.contrarianAction.toUpperCase()}</td>
      <td style="color:${s.rsi < 30 ? '#00c853' : s.rsi > 70 ? '#ff1744' : 'var(--text-secondary)'}">${s.rsi}</td>
      <td style="color:${s.macdTrend === 'bullish' ? '#00c853' : '#ff1744'}">${s.macdTrend === 'bullish' ? '↑' : '↓'}</td>
    </tr>`;
  }).join('');
}

function formatSimTime(ts) {
  return new Date(ts * 1000).toLocaleString('en-US', {
    month: 'short', day: 'numeric',
    hour: '2-digit', minute: '2-digit',
    hour12: false,
  });
}

function getSignalClass(signal) {
  if (signal === 'STRONG_BUY' || signal === 'BUY') return 'sim-signal-buy';
  if (signal === 'STRONG_SELL' || signal === 'SELL') return 'sim-signal-sell';
  return 'sim-signal-hold';
}

function formatSignalLabel(signal) {
  const labels = { STRONG_BUY: '⬆⬆ Strong Buy', BUY: '⬆ Buy', HOLD: '⬌ Hold', SELL: '⬇ Sell', STRONG_SELL: '⬇⬇ Strong Sell' };
  return labels[signal] || signal;
}

function invertSignalLabel(signal) {
  const map = { STRONG_BUY: 'STRONG_SELL', BUY: 'SELL', HOLD: 'HOLD', SELL: 'BUY', STRONG_SELL: 'STRONG_BUY' };
  return map[signal] || 'HOLD';
}

// ===== KEYBOARD SHORTCUTS =====
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    document.getElementById('indicator-modal').classList.add('hidden');
    document.getElementById('symbol-dropdown').classList.add('hidden');
  }
});

// Start the application
init();
