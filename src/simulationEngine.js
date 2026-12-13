// ============================================================
//  SmartTrade Simulation Engine
//  "Follower vs Contrarian" — AI Signal Backtesting
//
//  Simulates two virtual traders over historical data:
//  • Person A (Follower): Follows AI signals exactly
//  • Person B (Contrarian): Does the OPPOSITE of AI signals
//
//  Uses real historical kline data from Binance and runs the
//  same AI Engine analysis at each step to generate signals.
// ============================================================

import { AIEngine, AI_SIGNALS } from './aiEngine.js';

const INITIAL_CAPITAL = 100000;  // $100K starting capital

// Invert a signal: Buy → Sell, Sell → Buy, Hold stays Hold
function invertSignal(signal) {
  const map = {
    'STRONG_BUY': 'STRONG_SELL',
    'BUY': 'SELL',
    'HOLD': 'HOLD',
    'SELL': 'BUY',
    'STRONG_SELL': 'STRONG_BUY',
  };
  return map[signal] || 'HOLD';
}

export class SimulationEngine {
  constructor() {
    this.aiEngine = new AIEngine();
    this.results = null;
    this.isRunning = false;
    this.progress = 0;
    this.onProgress = null;
  }

  /**
   * Run a full simulation over historical data.
   *
   * @param {Object} dataService - The app's DataService instance
   * @param {Object} options
   * @param {string} options.symbol - Symbol to simulate (e.g. 'BTCUSDT')
   * @param {string} options.interval - Kline interval ('1h', '4h', '1d')
   * @param {number} options.totalCandles - Number of historical candles to fetch
   * @param {number} options.analysisWindow - Candles used per analysis (lookback)
   * @param {number} options.checkEvery - Evaluate signal every N candles
   * @param {number} options.positionSizePct - % of capital per trade (default 20%)
   * @returns {Object} Simulation results
   */
  async run(dataService, options = {}) {
    if (this.isRunning) return null;
    this.isRunning = true;
    this.progress = 0;

    const {
      symbol = 'BTCUSDT',
      interval = '1h',
      totalCandles = 500,
      analysisWindow = 100,
      checkEvery = 6,
      positionSizePct = 20,
    } = options;

    try {
      // 1. Fetch historical kline data
      if (this.onProgress) this.onProgress(5, 'Fetching historical data...');
      const allKlines = await dataService.fetchKlines(symbol, interval, totalCandles);

      if (allKlines.length < analysisWindow + 20) {
        throw new Error(`Not enough data: got ${allKlines.length} candles, need at least ${analysisWindow + 20}`);
      }

      // 2. Initialize both traders
      const follower = this._createTrader('Follower', INITIAL_CAPITAL);
      const contrarian = this._createTrader('Contrarian', INITIAL_CAPITAL);

      // Track equity over time for the chart
      const timeline = [];
      const signals = [];

      // 3. Walk forward through the data
      const startIdx = analysisWindow;
      const totalSteps = Math.floor((allKlines.length - startIdx) / checkEvery);
      let stepCount = 0;

      for (let i = startIdx; i < allKlines.length; i += checkEvery) {
        // Get the analysis window
        const windowKlines = allKlines.slice(i - analysisWindow, i);
        const currentPrice = allKlines[i].close;
        const currentTime = allKlines[i].time;

        // Run AI analysis on this window
        const analysis = this.aiEngine.quickAnalyze(windowKlines);
        if (!analysis) continue;

        const aiSignal = analysis.signal;
        const contraSignal = invertSignal(aiSignal);

        // Execute trades for both traders
        this._executeTrade(follower, aiSignal, currentPrice, positionSizePct, currentTime);
        this._executeTrade(contrarian, contraSignal, currentPrice, positionSizePct, currentTime);

        // Calculate current equity for both
        const followerEquity = this._calcEquity(follower, currentPrice);
        const contrarianEquity = this._calcEquity(contrarian, currentPrice);

        // Record timeline point
        timeline.push({
          time: currentTime,
          price: currentPrice,
          followerEquity,
          contrarianEquity,
          followerReturn: ((followerEquity - INITIAL_CAPITAL) / INITIAL_CAPITAL) * 100,
          contrarianReturn: ((contrarianEquity - INITIAL_CAPITAL) / INITIAL_CAPITAL) * 100,
        });

        // Record signal
        signals.push({
          time: currentTime,
          price: currentPrice,
          aiSignal,
          contraSignal,
          followerAction: this._signalToAction(aiSignal),
          contrarianAction: this._signalToAction(contraSignal),
          rsi: analysis.rsi,
          macdTrend: analysis.macdTrend,
        });

        stepCount++;
        const pct = Math.round(5 + (stepCount / totalSteps) * 90);
        if (this.onProgress) this.onProgress(pct, `Analyzing step ${stepCount}/${totalSteps}...`);

        // Yield to UI every 10 steps
        if (stepCount % 10 === 0) {
          await new Promise(r => setTimeout(r, 0));
        }
      }

      // 4. Final close — close any open positions at last price
      const lastPrice = allKlines[allKlines.length - 1].close;
      const lastTime = allKlines[allKlines.length - 1].time;
      this._closeAllPositions(follower, lastPrice, lastTime);
      this._closeAllPositions(contrarian, lastPrice, lastTime);

      const followerFinalEquity = follower.balance;
      const contrarianFinalEquity = contrarian.balance;

      // 5. Compile results
      this.results = {
        symbol,
        interval,
        totalCandles: allKlines.length,
        analysisWindow,
        checkEvery,
        positionSizePct,
        startTime: allKlines[startIdx].time,
        endTime: allKlines[allKlines.length - 1].time,
        startPrice: allKlines[startIdx].close,
        endPrice: lastPrice,
        buyAndHoldReturn: ((lastPrice - allKlines[startIdx].close) / allKlines[startIdx].close) * 100,

        follower: {
          ...this._getTraderStats(follower),
          finalEquity: followerFinalEquity,
          totalReturn: ((followerFinalEquity - INITIAL_CAPITAL) / INITIAL_CAPITAL) * 100,
        },
        contrarian: {
          ...this._getTraderStats(contrarian),
          finalEquity: contrarianFinalEquity,
          totalReturn: ((contrarianFinalEquity - INITIAL_CAPITAL) / INITIAL_CAPITAL) * 100,
        },

        timeline,
        signals,
        winner: followerFinalEquity >= contrarianFinalEquity ? 'follower' : 'contrarian',
      };

      if (this.onProgress) this.onProgress(100, 'Simulation complete!');
      return this.results;
    } finally {
      this.isRunning = false;
    }
  }

  // =========================================
  //  TRADER MANAGEMENT
  // =========================================

  _createTrader(name, capital) {
    return {
      name,
      balance: capital,
      position: null,    // { side, amount, entryPrice, entryTime }
      trades: [],         // Completed trades
      totalBuys: 0,
      totalSells: 0,
      totalHolds: 0,
    };
  }

  _executeTrade(trader, signal, price, sizePct, time) {
    const action = this._signalToAction(signal);

    if (action === 'hold') {
      trader.totalHolds++;
      return;
    }

    if (action === 'buy') {
      trader.totalBuys++;

      // Close any short position first
      if (trader.position && trader.position.side === 'short') {
        this._closePosition(trader, price, time);
      }

      // Open long if not already long
      if (!trader.position) {
        const investAmount = trader.balance * (sizePct / 100);
        const qty = investAmount / price;
        trader.balance -= investAmount;
        trader.position = {
          side: 'long',
          amount: qty,
          entryPrice: price,
          entryTime: time,
          cost: investAmount,
        };
      }
    } else if (action === 'sell') {
      trader.totalSells++;

      // Close any long position first
      if (trader.position && trader.position.side === 'long') {
        this._closePosition(trader, price, time);
      }

      // Open short if not already short
      if (!trader.position) {
        const investAmount = trader.balance * (sizePct / 100);
        const qty = investAmount / price;
        trader.balance -= investAmount;
        trader.position = {
          side: 'short',
          amount: qty,
          entryPrice: price,
          entryTime: time,
          cost: investAmount,
        };
      }
    }
  }

  _closePosition(trader, price, time) {
    if (!trader.position) return;
    const pos = trader.position;
    let pnl;

    if (pos.side === 'long') {
      pnl = (price - pos.entryPrice) * pos.amount;
      trader.balance += pos.cost + pnl;
    } else {
      // Short: profit when price goes down
      pnl = (pos.entryPrice - price) * pos.amount;
      trader.balance += pos.cost + pnl;
    }

    trader.trades.push({
      side: pos.side,
      entryPrice: pos.entryPrice,
      exitPrice: price,
      entryTime: pos.entryTime,
      exitTime: time,
      amount: pos.amount,
      pnl,
      pnlPct: (pnl / pos.cost) * 100,
    });

    trader.position = null;
  }

  _closeAllPositions(trader, price, time) {
    if (trader.position) {
      this._closePosition(trader, price, time);
    }
  }

  _calcEquity(trader, currentPrice) {
    let equity = trader.balance;
    if (trader.position) {
      const pos = trader.position;
      if (pos.side === 'long') {
        equity += pos.cost + (currentPrice - pos.entryPrice) * pos.amount;
      } else {
        equity += pos.cost + (pos.entryPrice - currentPrice) * pos.amount;
      }
    }
    return equity;
  }

  _signalToAction(signal) {
    if (signal === 'STRONG_BUY' || signal === 'BUY') return 'buy';
    if (signal === 'STRONG_SELL' || signal === 'SELL') return 'sell';
    return 'hold';
  }

  _getTraderStats(trader) {
    const wins = trader.trades.filter(t => t.pnl > 0);
    const losses = trader.trades.filter(t => t.pnl <= 0);
    const totalPnl = trader.trades.reduce((s, t) => s + t.pnl, 0);
    const avgPnl = trader.trades.length > 0 ? totalPnl / trader.trades.length : 0;
    const maxWin = wins.length > 0 ? Math.max(...wins.map(t => t.pnl)) : 0;
    const maxLoss = losses.length > 0 ? Math.min(...losses.map(t => t.pnl)) : 0;
    const maxDrawdown = this._calcMaxDrawdown(trader);

    return {
      totalTrades: trader.trades.length,
      wins: wins.length,
      losses: losses.length,
      winRate: trader.trades.length > 0 ? (wins.length / trader.trades.length * 100).toFixed(1) : '0.0',
      totalPnl,
      avgPnl,
      maxWin,
      maxLoss,
      maxDrawdown,
      totalBuys: trader.totalBuys,
      totalSells: trader.totalSells,
      totalHolds: trader.totalHolds,
      trades: trader.trades,
    };
  }

  _calcMaxDrawdown(trader) {
    let peak = INITIAL_CAPITAL;
    let maxDD = 0;
    let running = INITIAL_CAPITAL;

    for (const trade of trader.trades) {
      running += trade.pnl;
      if (running > peak) peak = running;
      const dd = ((peak - running) / peak) * 100;
      if (dd > maxDD) maxDD = dd;
    }

    return maxDD;
  }
}
