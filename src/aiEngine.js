// ============================================================
//  SmartTrade AI Engine
//  "AI-Powered Daily Stock Ranking and Investment Decision
//   Support System Using Machine Learning"
//
//  Implements:
//  1. Technical Analysis (RSI, MACD, Bollinger Bands, ATR, OBV)
//  2. Momentum & Trend Scoring
//  3. Volume Analysis & Anomaly Detection
//  4. Multi-Factor ML-Style Composite Scoring
//  5. Daily Stock Ranking with Buy/Sell/Hold signals
//  6. Confidence-weighted recommendations
// ============================================================

export const AI_SIGNALS = {
  STRONG_BUY: { label: 'Strong Buy', color: '#00e676', icon: '⬆⬆' },
  BUY: { label: 'Buy', color: '#00c853', icon: '⬆' },
  HOLD: { label: 'Hold', color: '#ffc107', icon: '⬌' },
  SELL: { label: 'Sell', color: '#ff5252', icon: '⬇' },
  STRONG_SELL: { label: 'Strong Sell', color: '#ff1744', icon: '⬇⬇' },
};

export class AIEngine {
  constructor() {
    this.rankings = [];       // Sorted array of ranked symbols
    this.analyses = {};       // symbol -> full analysis object
    this.lastRankTime = null;
    this.isProcessing = false;
  }

  // =========================================
  //  MAIN: GENERATE AI RANKINGS
  //  Fetches klines for top symbols, runs
  //  technical analysis, scores & ranks them
  // =========================================
  async generateRankings(dataService, options = {}) {
    if (this.isProcessing) return this.rankings;
    this.isProcessing = true;

    try {
      const {
        quoteAsset = 'USDT',
        minVolume = 1000000,  // Min 24h quote volume in USDT
        topN = 50,            // Analyze top N by volume
        interval = '1h',     // Kline interval for analysis
        klineLimit = 100,    // Number of candles for analysis
      } = options;

      // Step 1: Get all USDT pairs sorted by 24h volume
      const usdtSymbols = dataService.getSymbolsByCategory(quoteAsset)
        .filter(s => {
          const vol = dataService.volumes[s.symbol] || 0;
          return vol >= minVolume;
        })
        .sort((a, b) => (dataService.volumes[b.symbol] || 0) - (dataService.volumes[a.symbol] || 0))
        .slice(0, topN);

      console.log(`AI Engine: Analyzing ${usdtSymbols.length} symbols...`);

      // Step 2: Fetch klines for each and run analysis
      const results = [];
      const batchSize = 5;

      for (let i = 0; i < usdtSymbols.length; i += batchSize) {
        const batch = usdtSymbols.slice(i, i + batchSize);
        const batchResults = await Promise.all(
          batch.map(async (sym) => {
            try {
              const klines = await dataService.fetchKlines(sym.symbol, interval, klineLimit);
              if (klines.length < 30) return null;

              const analysis = this.analyzeSymbol(sym.symbol, klines, dataService);
              this.analyses[sym.symbol] = analysis;
              return analysis;
            } catch (err) {
              console.warn(`AI: Failed to analyze ${sym.symbol}:`, err.message);
              return null;
            }
          })
        );
        results.push(...batchResults.filter(Boolean));

        // Small delay to avoid API rate limits
        if (i + batchSize < usdtSymbols.length) {
          await new Promise(r => setTimeout(r, 200));
        }
      }

      // Step 3: Rank by composite score
      this.rankings = results.sort((a, b) => b.compositeScore - a.compositeScore);
      this.lastRankTime = Date.now();

      console.log(`AI Engine: Rankings complete. Top pick: ${this.rankings[0]?.symbol}`);
      return this.rankings;
    } finally {
      this.isProcessing = false;
    }
  }

  // =========================================
  //  ANALYZE A SINGLE SYMBOL
  //  Returns a full analysis object
  // =========================================
  analyzeSymbol(symbol, klines, dataService) {
    const closes = klines.map(k => k.close);
    const highs = klines.map(k => k.high);
    const lows = klines.map(k => k.low);
    const volumes = klines.map(k => k.volume);
    const opens = klines.map(k => k.open);

    // --- Technical Indicators ---
    const rsi = this.calcRSI(closes, 14);
    const macd = this.calcMACD(closes);
    const bb = this.calcBollingerBands(closes, 20, 2);
    const sma20 = this.calcSMA(closes, 20);
    const sma50 = this.calcSMA(closes, 50);
    const ema12 = this.calcEMA(closes, 12);
    const ema26 = this.calcEMA(closes, 26);
    const atr = this.calcATR(highs, lows, closes, 14);
    const obv = this.calcOBV(closes, volumes);
    const vwap = this.calcVWAP(highs, lows, closes, volumes);

    const currentPrice = closes[closes.length - 1];
    const prevPrice = closes[closes.length - 2];
    const currentVol = volumes[volumes.length - 1];
    const avgVol = volumes.slice(-20).reduce((a, b) => a + b, 0) / 20;

    // --- SCORING FACTORS (each normalized to -100 to +100) ---

    // 4. Trend Score FIRST (needed by other factors for trend-adjustment)
    //    This is calculated first because RSI and BB scores are adjusted
    //    based on the trend context to avoid false signals in strong trends.
    const currentSMA20 = sma20[sma20.length - 1];
    const currentSMA50 = sma50.length > 0 ? sma50[sma50.length - 1] : currentSMA20;
    // SMA slope: is the moving average itself rising or falling?
    const prevSMA20 = sma20.length >= 5 ? sma20[sma20.length - 5] : currentSMA20;
    const sma20Slope = ((currentSMA20 - prevSMA20) / prevSMA20) * 100;
    const prevSMA50 = sma50.length >= 5 ? sma50[sma50.length - 5] : currentSMA50;
    const sma50Slope = ((currentSMA50 - prevSMA50) / prevSMA50) * 100;

    let trendScore = 0;
    // Full alignment: price > SMA20 > SMA50, and both rising
    if (currentPrice > currentSMA20 && currentSMA20 > currentSMA50) {
      trendScore = 70;
      if (sma20Slope > 0.1 && sma50Slope > 0) trendScore = 90; // Accelerating uptrend
    }
    else if (currentPrice > currentSMA20) trendScore = 25;
    else if (currentPrice < currentSMA20 && currentSMA20 < currentSMA50) {
      trendScore = -70;
      if (sma20Slope < -0.1 && sma50Slope < 0) trendScore = -90; // Accelerating downtrend
    }
    else if (currentPrice < currentSMA20) trendScore = -25;

    // Price-to-SMA divergence bonus
    const priceToSMA = ((currentPrice - currentSMA20) / currentSMA20) * 100;
    if (priceToSMA > 5) trendScore = Math.min(trendScore + 15, 100);
    if (priceToSMA < -5) trendScore = Math.max(trendScore - 15, -100);

    // Determine trend regime for adjusting other factors
    const isStrongDowntrend = trendScore <= -50;
    const isStrongUptrend = trendScore >= 50;
    const isDowntrend = trendScore < -15;
    const isUptrend = trendScore > 15;

    // 1. RSI Score (-100 to +100) — TREND-ADJUSTED
    //    Key fix: In a downtrend, oversold RSI should NOT give strong buy signals
    //    because "oversold can stay oversold" in a falling market.
    //    In an uptrend, overbought is less dangerous (momentum carries).
    const currentRSI = rsi[rsi.length - 1];
    let rsiScore = 0;
    if (isStrongDowntrend) {
      // In strong downtrend: oversold is a warning, NOT a buy signal
      if (currentRSI < 20) rsiScore = -10;       // Extreme weakness, don't buy
      else if (currentRSI < 30) rsiScore = -20;   // Still falling hard
      else if (currentRSI < 40) rsiScore = -30;
      else if (currentRSI < 50) rsiScore = -40;
      else if (currentRSI < 60) rsiScore = -20;
      else if (currentRSI < 70) rsiScore = -40;
      else rsiScore = -80;
    } else if (isStrongUptrend) {
      // In strong uptrend: overbought is okay (momentum), oversold = buying opportunity
      if (currentRSI < 20) rsiScore = 90;
      else if (currentRSI < 30) rsiScore = 75;
      else if (currentRSI < 40) rsiScore = 50;
      else if (currentRSI < 50) rsiScore = 30;
      else if (currentRSI < 60) rsiScore = 15;
      else if (currentRSI < 70) rsiScore = 5;
      else if (currentRSI < 80) rsiScore = -15;
      else rsiScore = -40;
    } else {
      // Neutral/sideways: traditional RSI interpretation
      if (currentRSI < 20) rsiScore = 70;
      else if (currentRSI < 30) rsiScore = 50;
      else if (currentRSI < 40) rsiScore = 20;
      else if (currentRSI < 50) rsiScore = 5;
      else if (currentRSI < 60) rsiScore = -5;
      else if (currentRSI < 70) rsiScore = -20;
      else if (currentRSI < 80) rsiScore = -50;
      else rsiScore = -70;
    }

    // 2. MACD Score (-100 to +100) — Enhanced with histogram momentum
    const macdLine = macd.macd[macd.macd.length - 1];
    const signalLine = macd.signal[macd.signal.length - 1];
    const histogram = macd.histogram[macd.histogram.length - 1];
    const prevHistogram = macd.histogram[macd.histogram.length - 2] || 0;
    // Check histogram trend over last 3 bars for more reliable signals
    const hist3Ago = macd.histogram.length >= 4 ? macd.histogram[macd.histogram.length - 4] : 0;
    const histogramAccelerating = histogram > prevHistogram && prevHistogram > hist3Ago;
    const histogramDecelerating = histogram < prevHistogram && prevHistogram < hist3Ago;

    let macdScore = 0;
    if (macdLine > signalLine) {
      macdScore = 40;
      if (histogram > prevHistogram) macdScore = 65;
      if (histogramAccelerating) macdScore = 80; // 3-bar acceleration
    } else {
      macdScore = -40;
      if (histogram < prevHistogram) macdScore = -65;
      if (histogramDecelerating) macdScore = -80;
    }
    // MACD crossover bonus (confirmed by trend)
    const prevMacd = macd.macd[macd.macd.length - 2];
    const prevSignal = macd.signal[macd.signal.length - 2];
    if (prevMacd <= prevSignal && macdLine > signalLine) {
      macdScore = isDowntrend ? 50 : 90; // Weaker crossover in downtrend
    }
    if (prevMacd >= prevSignal && macdLine < signalLine) {
      macdScore = isUptrend ? -50 : -90; // Weaker crossover in uptrend
    }

    // 3. Bollinger Band Score (-100 to +100) — TREND-ADJUSTED
    //    Key fix: In downtrend, touching lower band = trend continuation, not reversal
    const bbUpper = bb.upper[bb.upper.length - 1];
    const bbMiddle = bb.middle[bb.middle.length - 1];
    const bbLower = bb.lower[bb.lower.length - 1];
    const bbWidth = bbUpper - bbLower;
    const bbPosition = bbWidth > 0 ? (currentPrice - bbLower) / bbWidth : 0.5;
    let bbScore = 0;
    if (isStrongDowntrend) {
      // In downtrend: near lower band = bearish continuation (NOT buy)
      if (bbPosition < 0.1) bbScore = -50;
      else if (bbPosition < 0.3) bbScore = -30;
      else if (bbPosition < 0.5) bbScore = -10;
      else if (bbPosition < 0.7) bbScore = 10;
      else bbScore = 20;  // Bouncing back up in downtrend is mild positive
    } else if (isStrongUptrend) {
      // In uptrend: near upper band = riding momentum (mild positive)
      if (bbPosition > 0.9) bbScore = -20;
      else if (bbPosition > 0.7) bbScore = 10;
      else if (bbPosition > 0.5) bbScore = 20;
      else if (bbPosition < 0.2) bbScore = 60; // Pullback to lower band in uptrend = buy
      else bbScore = 40;
    } else {
      // Neutral: traditional mean-reversion
      if (bbPosition < 0.1) bbScore = 60;
      else if (bbPosition < 0.3) bbScore = 30;
      else if (bbPosition < 0.5) bbScore = 5;
      else if (bbPosition < 0.7) bbScore = -5;
      else if (bbPosition < 0.9) bbScore = -30;
      else bbScore = -60;
    }

    // Trend Score was already calculated above (moved to top)

    // 5. Volume Score (-100 to +100) — With trend confirmation
    const volumeRatio = avgVol > 0 ? currentVol / avgVol : 1;
    const obvTrend = obv.length >= 5
      ? (obv[obv.length - 1] - obv[obv.length - 5]) / Math.abs(obv[obv.length - 5] || 1)
      : 0;
    let volumeScore = 0;
    if (volumeRatio > 2 && currentPrice > prevPrice) volumeScore = 80;
    else if (volumeRatio > 2 && currentPrice < prevPrice) volumeScore = -70;
    else if (volumeRatio > 1.5 && currentPrice > prevPrice) volumeScore = 50;
    else if (volumeRatio > 1.5 && currentPrice < prevPrice) volumeScore = -40;
    else if (volumeRatio < 0.5) volumeScore = -10;
    else volumeScore = 5;
    // OBV trend confirmation
    if (obvTrend > 0.05) volumeScore = Math.min(volumeScore + 25, 100);
    if (obvTrend < -0.05) volumeScore = Math.max(volumeScore - 25, -100);

    // 6. Momentum Score — Enhanced with weighted multi-period returns
    const returns1 = closes.length >= 2 ? (closes[closes.length - 1] / closes[closes.length - 2] - 1) * 100 : 0;
    const returns3 = closes.length >= 4 ? (closes[closes.length - 1] / closes[closes.length - 4] - 1) * 100 : 0;
    const returns5 = closes.length >= 6 ? (closes[closes.length - 1] / closes[closes.length - 6] - 1) * 100 : 0;
    const returns10 = closes.length >= 11 ? (closes[closes.length - 1] / closes[closes.length - 11] - 1) * 100 : 0;
    const returns20 = closes.length >= 21 ? (closes[closes.length - 1] / closes[closes.length - 21] - 1) * 100 : 0;
    // Recent momentum weighted more heavily
    let momentumScore = (returns1 * 8 + returns3 * 6 + returns5 * 4 + returns10 * 3 + returns20 * 2);
    momentumScore = Math.max(-100, Math.min(100, momentumScore));

    // 7. Volatility Score (-50 to +50)
    const currentATR = atr[atr.length - 1];
    const atrPct = (currentATR / currentPrice) * 100;
    let volatilityScore = 0;
    if (atrPct < 1) volatilityScore = 15;
    else if (atrPct < 3) volatilityScore = 5;
    else if (atrPct < 5) volatilityScore = 0;
    else if (atrPct < 10) volatilityScore = -15;
    else volatilityScore = -35;

    // 8. Support/Resistance Score (-50 to +50)
    const { support, resistance } = this.findSupportResistance(highs, lows, closes);
    let srScore = 0;
    if (support > 0 && resistance > 0) {
      const range = resistance - support;
      const posInRange = range > 0 ? (currentPrice - support) / range : 0.5;
      if (posInRange < 0.2) srScore = isDowntrend ? -20 : 40; // Near support in downtrend = bearish break likely
      else if (posInRange < 0.4) srScore = isDowntrend ? -5 : 20;
      else if (posInRange > 0.8) srScore = isUptrend ? 10 : -40; // Near resistance in uptrend = breakout possible
      else if (posInRange > 0.6) srScore = isUptrend ? 5 : -20;
    }

    // =========================================
    //  COMPOSITE SCORE (weighted combination)
    //  Key change: Trend and Momentum have higher weight
    //  RSI and BB have lower weight to avoid contrarian traps
    // =========================================
    const weights = {
      rsi: 0.08,        // Reduced from 0.15 — contrarian indicator causes traps
      macd: 0.18,       // Slightly reduced
      bb: 0.05,         // Reduced from 0.10 — also contrarian
      trend: 0.30,      // INCREASED from 0.20 — "trend is your friend"
      volume: 0.10,
      momentum: 0.20,   // Increased from 0.15 — follows the flow
      volatility: 0.04,
      sr: 0.05,
    };

    const compositeScore =
      rsiScore * weights.rsi +
      macdScore * weights.macd +
      bbScore * weights.bb +
      trendScore * weights.trend +
      volumeScore * weights.volume +
      momentumScore * weights.momentum +
      volatilityScore * weights.volatility +
      srScore * weights.sr;

    // =========================================
    //  SIGNAL DETERMINATION
    // =========================================
    let signal;
    if (compositeScore >= 50) signal = 'STRONG_BUY';
    else if (compositeScore >= 20) signal = 'BUY';
    else if (compositeScore >= -20) signal = 'HOLD';
    else if (compositeScore >= -50) signal = 'SELL';
    else signal = 'STRONG_SELL';

    // =========================================
    //  CONFIDENCE CALCULATION (0-100%)
    // =========================================
    // Confidence is based on indicator agreement
    const scores = [rsiScore, macdScore, bbScore, trendScore, volumeScore, momentumScore];
    const positiveCount = scores.filter(s => s > 10).length;
    const negativeCount = scores.filter(s => s < -10).length;
    const agreement = Math.max(positiveCount, negativeCount) / scores.length;
    const confidence = Math.round(agreement * 100);

    // Market data from dataService
    const quoteVol = dataService.volumes[symbol] || 0;
    const changeData = dataService.changes[symbol] || { change: 0, changePct: 0 };

    return {
      symbol,
      currentPrice,
      priceChange24h: changeData.changePct,
      volume24h: quoteVol,
      compositeScore: Math.round(compositeScore * 100) / 100,
      signal,
      signalInfo: AI_SIGNALS[signal],
      confidence,
      indicators: {
        rsi: { value: Math.round(currentRSI * 100) / 100, score: rsiScore },
        macd: {
          value: Math.round(macdLine * 10000) / 10000,
          signal: Math.round(signalLine * 10000) / 10000,
          histogram: Math.round(histogram * 10000) / 10000,
          score: macdScore,
        },
        bollingerBands: {
          upper: Math.round(bbUpper * 100) / 100,
          middle: Math.round(bbMiddle * 100) / 100,
          lower: Math.round(bbLower * 100) / 100,
          position: Math.round(bbPosition * 100),
          score: bbScore,
        },
        trend: { sma20: Math.round(currentSMA20 * 100) / 100, sma50: Math.round(currentSMA50 * 100) / 100, score: trendScore },
        volume: { ratio: Math.round(volumeRatio * 100) / 100, obvTrend: Math.round(obvTrend * 1000) / 1000, score: volumeScore },
        momentum: { return1h: Math.round(returns1 * 100) / 100, return5h: Math.round(returns5 * 100) / 100, return20h: Math.round(returns20 * 100) / 100, score: momentumScore },
        volatility: { atrPct: Math.round(atrPct * 100) / 100, score: volatilityScore },
        supportResistance: { support: Math.round(support * 100) / 100, resistance: Math.round(resistance * 100) / 100, score: srScore },
      },
      factorScores: {
        rsi: rsiScore,
        macd: macdScore,
        bollingerBands: bbScore,
        trend: trendScore,
        volume: volumeScore,
        momentum: momentumScore,
        volatility: volatilityScore,
        supportResistance: srScore,
      },
      timestamp: Date.now(),
    };
  }

  // =========================================
  //  TECHNICAL INDICATOR CALCULATIONS
  // =========================================

  calcRSI(closes, period = 14) {
    const rsi = [];
    if (closes.length < period + 1) return [50]; // default

    let gains = 0, losses = 0;
    for (let i = 1; i <= period; i++) {
      const diff = closes[i] - closes[i - 1];
      if (diff >= 0) gains += diff;
      else losses -= diff;
    }
    let avgGain = gains / period;
    let avgLoss = losses / period;

    for (let i = 0; i < period; i++) rsi.push(50); // pad

    const rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
    rsi.push(100 - (100 / (1 + rs)));

    for (let i = period + 1; i < closes.length; i++) {
      const diff = closes[i] - closes[i - 1];
      const gain = diff >= 0 ? diff : 0;
      const loss = diff < 0 ? -diff : 0;
      avgGain = (avgGain * (period - 1) + gain) / period;
      avgLoss = (avgLoss * (period - 1) + loss) / period;
      const rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
      rsi.push(100 - (100 / (1 + rs)));
    }
    return rsi;
  }

  calcMACD(closes, fast = 12, slow = 26, signal = 9) {
    const emaFast = this._ema(closes, fast);
    const emaSlow = this._ema(closes, slow);
    const macdLine = emaFast.map((v, i) => v - emaSlow[i]);
    const signalLine = this._ema(macdLine, signal);
    const histogram = macdLine.map((v, i) => v - signalLine[i]);
    return { macd: macdLine, signal: signalLine, histogram };
  }

  calcBollingerBands(closes, period = 20, multiplier = 2) {
    const upper = [], middle = [], lower = [];
    for (let i = 0; i < closes.length; i++) {
      if (i < period - 1) {
        upper.push(closes[i]); middle.push(closes[i]); lower.push(closes[i]);
        continue;
      }
      const slice = closes.slice(i - period + 1, i + 1);
      const mean = slice.reduce((a, b) => a + b, 0) / period;
      const variance = slice.reduce((s, v) => s + Math.pow(v - mean, 2), 0) / period;
      const std = Math.sqrt(variance);
      middle.push(mean);
      upper.push(mean + multiplier * std);
      lower.push(mean - multiplier * std);
    }
    return { upper, middle, lower };
  }

  calcSMA(data, period) {
    const result = [];
    for (let i = 0; i < data.length; i++) {
      if (i < period - 1) { result.push(data[i]); continue; }
      const slice = data.slice(i - period + 1, i + 1);
      result.push(slice.reduce((a, b) => a + b, 0) / period);
    }
    return result;
  }

  calcEMA(data, period) {
    return this._ema(data, period);
  }

  calcATR(highs, lows, closes, period = 14) {
    const tr = [highs[0] - lows[0]];
    for (let i = 1; i < highs.length; i++) {
      tr.push(Math.max(
        highs[i] - lows[i],
        Math.abs(highs[i] - closes[i - 1]),
        Math.abs(lows[i] - closes[i - 1])
      ));
    }
    return this._ema(tr, period);
  }

  calcOBV(closes, volumes) {
    const obv = [0];
    for (let i = 1; i < closes.length; i++) {
      if (closes[i] > closes[i - 1]) obv.push(obv[i - 1] + volumes[i]);
      else if (closes[i] < closes[i - 1]) obv.push(obv[i - 1] - volumes[i]);
      else obv.push(obv[i - 1]);
    }
    return obv;
  }

  calcVWAP(highs, lows, closes, volumes) {
    let cumVol = 0, cumTP = 0;
    return closes.map((c, i) => {
      const tp = (highs[i] + lows[i] + c) / 3;
      cumTP += tp * volumes[i];
      cumVol += volumes[i];
      return cumVol > 0 ? cumTP / cumVol : c;
    });
  }

  findSupportResistance(highs, lows, closes) {
    // Simple pivot-based S/R
    const recentLows = lows.slice(-20).sort((a, b) => a - b);
    const recentHighs = highs.slice(-20).sort((a, b) => b - a);
    const support = recentLows[Math.floor(recentLows.length * 0.1)] || recentLows[0];
    const resistance = recentHighs[Math.floor(recentHighs.length * 0.1)] || recentHighs[0];
    return { support, resistance };
  }

  _ema(data, period) {
    const result = [data[0]];
    const k = 2 / (period + 1);
    for (let i = 1; i < data.length; i++) {
      result.push(data[i] * k + result[i - 1] * (1 - k));
    }
    return result;
  }

  // =========================================
  //  QUICK ANALYSIS (for current chart symbol)
  //  Now uses trend-aware logic matching the
  //  full analysis for consistent signals.
  // =========================================
  quickAnalyze(klines) {
    if (!klines || klines.length < 30) return null;

    const closes = klines.map(k => k.close);
    const highs = klines.map(k => k.high);
    const lows = klines.map(k => k.low);
    const volumes = klines.map(k => k.volume);

    const rsi = this.calcRSI(closes, 14);
    const macd = this.calcMACD(closes);
    const bb = this.calcBollingerBands(closes, 20, 2);
    const sma20 = this.calcSMA(closes, 20);
    const sma50 = this.calcSMA(closes, 50);

    const currentRSI = rsi[rsi.length - 1];
    const macdLine = macd.macd[macd.macd.length - 1];
    const signalLine = macd.signal[macd.signal.length - 1];
    const bbUpper = bb.upper[bb.upper.length - 1];
    const bbLower = bb.lower[bb.lower.length - 1];
    const bbPosition = (bbUpper - bbLower) > 0 ? (closes[closes.length - 1] - bbLower) / (bbUpper - bbLower) : 0.5;

    const currentPrice = closes[closes.length - 1];
    const currentSMA20 = sma20[sma20.length - 1];
    const currentSMA50 = sma50.length > 0 ? sma50[sma50.length - 1] : currentSMA20;

    // Determine trend
    const isUptrend = currentPrice > currentSMA20 && currentSMA20 > currentSMA50;
    const isDowntrend = currentPrice < currentSMA20 && currentSMA20 < currentSMA50;

    // Momentum (recent price action)
    const returns5 = closes.length >= 6 ? (closes[closes.length - 1] / closes[closes.length - 6] - 1) * 100 : 0;

    let buySignals = 0, sellSignals = 0;

    // Trend is the primary signal
    if (isUptrend) buySignals += 1.5;
    else if (isDowntrend) sellSignals += 1.5;

    // RSI: trend-adjusted
    if (isDowntrend) {
      // In downtrend: oversold ≠ buy
      if (currentRSI > 70) sellSignals++;
      else if (currentRSI > 50) sellSignals += 0.5;
    } else if (isUptrend) {
      // In uptrend: oversold = buy opportunity
      if (currentRSI < 30) buySignals += 1.5;
      else if (currentRSI < 50) buySignals += 0.5;
    } else {
      if (currentRSI < 30) buySignals++;
      else if (currentRSI > 70) sellSignals++;
    }

    // MACD
    if (macdLine > signalLine) buySignals++;
    else sellSignals++;

    // BB: trend-adjusted
    if (isDowntrend) {
      if (bbPosition < 0.2) sellSignals += 0.5; // Trend continuation
    } else if (isUptrend) {
      if (bbPosition < 0.3) buySignals++; // Buy the dip in uptrend
    } else {
      if (bbPosition < 0.2) buySignals++;
      else if (bbPosition > 0.8) sellSignals++;
    }

    // Momentum
    if (returns5 > 2) buySignals += 0.5;
    else if (returns5 < -2) sellSignals += 0.5;

    let quickSignal = 'HOLD';
    if (buySignals >= 3) quickSignal = buySignals >= 4 ? 'STRONG_BUY' : 'BUY';
    else if (sellSignals >= 3) quickSignal = sellSignals >= 4 ? 'STRONG_SELL' : 'SELL';

    return {
      signal: quickSignal,
      signalInfo: AI_SIGNALS[quickSignal],
      rsi: Math.round(currentRSI * 100) / 100,
      macdTrend: macdLine > signalLine ? 'bullish' : 'bearish',
      bbPosition: Math.round(bbPosition * 100),
    };
  }

  // Get analysis for a specific symbol
  getAnalysis(symbol) {
    return this.analyses[symbol] || null;
  }
}
