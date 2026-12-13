// SmartTrade - Chart Manager
// Uses lightweight-charts v5 for professional candlestick rendering with indicators

import {
  createChart,
  CrosshairMode,
  LineStyle,
  ColorType,
  CandlestickSeries,
  HistogramSeries,
  LineSeries,
} from 'lightweight-charts';

const INDICATOR_DEFS = [
  { id: 'sma20', name: 'SMA 20', desc: 'Simple Moving Average (20)', type: 'overlay', period: 20 },
  { id: 'sma50', name: 'SMA 50', desc: 'Simple Moving Average (50)', type: 'overlay', period: 50 },
  { id: 'sma200', name: 'SMA 200', desc: 'Simple Moving Average (200)', type: 'overlay', period: 200 },
  { id: 'ema12', name: 'EMA 12', desc: 'Exponential Moving Average (12)', type: 'overlay', period: 12 },
  { id: 'ema26', name: 'EMA 26', desc: 'Exponential Moving Average (26)', type: 'overlay', period: 26 },
  { id: 'bb', name: 'Bollinger Bands', desc: 'BB (20, 2)', type: 'overlay', period: 20 },
  { id: 'volume', name: 'Volume', desc: 'Trading Volume', type: 'histogram' },
  { id: 'rsi', name: 'RSI', desc: 'Relative Strength Index (14)', type: 'separate', period: 14 },
];

export { INDICATOR_DEFS };

export class ChartManager {
  constructor(container) {
    this.container = container;
    this.activeIndicators = new Set(['volume']); // Volume on by default
    this.indicatorSeries = {};
    this.data = [];
    this.positionLines = [];

    this.chart = createChart(container, {
      layout: {
        background: { type: ColorType.Solid, color: '#0a0e17' },
        textColor: '#8b95a5',
        fontFamily: "'Inter', sans-serif",
        fontSize: 11,
      },
      grid: {
        vertLines: { color: 'rgba(42, 54, 80, 0.3)' },
        horzLines: { color: 'rgba(42, 54, 80, 0.3)' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: 'rgba(41, 98, 255, 0.4)',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#2962ff',
        },
        horzLine: {
          color: 'rgba(41, 98, 255, 0.4)',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#2962ff',
        },
      },
      rightPriceScale: {
        borderColor: '#1e2a3a',
        scaleMargins: { top: 0.1, bottom: 0.2 },
      },
      timeScale: {
        borderColor: '#1e2a3a',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 5,
        minBarSpacing: 3,
      },
      handleScroll: { vertTouchDrag: false },
    });

    // Main candlestick series (v5 API)
    this.candleSeries = this.chart.addSeries(CandlestickSeries, {
      upColor: '#00c853',
      downColor: '#ff1744',
      borderUpColor: '#00c853',
      borderDownColor: '#ff1744',
      wickUpColor: '#00c85399',
      wickDownColor: '#ff174499',
    });

    // Volume histogram (default on) (v5 API)
    this.volumeSeries = this.chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: 'volume',
    });

    this.chart.priceScale('volume').applyOptions({
      scaleMargins: { top: 0.8, bottom: 0 },
    });

    // Setup crosshair move handler
    this._crosshairCb = null;
    this.chart.subscribeCrosshairMove((param) => {
      if (this._crosshairCb) this._crosshairCb(param);
    });

    // Auto-resize
    this._resizeObserver = new ResizeObserver(() => {
      this.chart.applyOptions({
        width: container.clientWidth,
        height: container.clientHeight,
      });
    });
    this._resizeObserver.observe(container);

    // Initial size
    this.chart.applyOptions({
      width: container.clientWidth,
      height: container.clientHeight,
    });
  }

  onCrosshairMove(cb) {
    this._crosshairCb = cb;
  }

  setData(data) {
    this.data = data;
    this.candleSeries.setData(data);
    this._updateVolume(data);
    this._updateIndicators();
    this.chart.timeScale().fitContent();
  }

  updateCandle(candle) {
    this.candleSeries.update(candle);

    // Update or add to data array
    const lastIdx = this.data.length - 1;
    if (lastIdx >= 0 && this.data[lastIdx].time === candle.time) {
      this.data[lastIdx] = candle;
    } else {
      this.data.push(candle);
    }

    // Update volume
    this.volumeSeries.update({
      time: candle.time,
      value: candle.volume,
      color: candle.close >= candle.open ? 'rgba(0, 200, 83, 0.25)' : 'rgba(255, 23, 68, 0.25)',
    });

    // Update indicators live
    this._updateIndicatorsLive(candle);
  }

  _updateVolume(data) {
    this.volumeSeries.setData(data.map(d => ({
      time: d.time,
      value: d.volume,
      color: d.close >= d.open ? 'rgba(0, 200, 83, 0.25)' : 'rgba(255, 23, 68, 0.25)',
    })));
  }

  // === INDICATOR MANAGEMENT ===

  toggleIndicator(id) {
    if (this.activeIndicators.has(id)) {
      this.activeIndicators.delete(id);
      this._removeIndicatorSeries(id);
    } else {
      this.activeIndicators.add(id);
      this._addIndicatorSeries(id);
    }
  }

  _addIndicatorSeries(id) {
    const def = INDICATOR_DEFS.find(d => d.id === id);
    if (!def || this.data.length === 0) return;

    if (id.startsWith('sma') || id.startsWith('ema')) {
      const color = this._getIndicatorColor(id);
      const series = this.chart.addSeries(LineSeries, {
        color,
        lineWidth: 1.5,
        lastValueVisible: false,
        priceLineVisible: false,
      });
      const maData = id.startsWith('sma')
        ? this._calcSMA(this.data, def.period)
        : this._calcEMA(this.data, def.period);
      series.setData(maData);
      this.indicatorSeries[id] = { series, type: 'line' };
    } else if (id === 'bb') {
      const upper = this.chart.addSeries(LineSeries, {
        color: 'rgba(41, 98, 255, 0.5)',
        lineWidth: 1,
        lastValueVisible: false,
        priceLineVisible: false,
      });
      const middle = this.chart.addSeries(LineSeries, {
        color: 'rgba(41, 98, 255, 0.3)',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        lastValueVisible: false,
        priceLineVisible: false,
      });
      const lower = this.chart.addSeries(LineSeries, {
        color: 'rgba(41, 98, 255, 0.5)',
        lineWidth: 1,
        lastValueVisible: false,
        priceLineVisible: false,
      });
      const bbData = this._calcBB(this.data, 20, 2);
      upper.setData(bbData.upper);
      middle.setData(bbData.middle);
      lower.setData(bbData.lower);
      this.indicatorSeries[id] = { series: [upper, middle, lower], type: 'bb' };
    }
  }

  _removeIndicatorSeries(id) {
    const entry = this.indicatorSeries[id];
    if (!entry) return;
    if (Array.isArray(entry.series)) {
      entry.series.forEach(s => this.chart.removeSeries(s));
    } else {
      this.chart.removeSeries(entry.series);
    }
    delete this.indicatorSeries[id];
  }

  _updateIndicators() {
    // Remove all and re-add
    Object.keys(this.indicatorSeries).forEach(id => this._removeIndicatorSeries(id));
    this.activeIndicators.forEach(id => {
      if (id !== 'volume' && id !== 'rsi') {
        this._addIndicatorSeries(id);
      }
    });
  }

  _updateIndicatorsLive(candle) {
    Object.keys(this.indicatorSeries).forEach(id => {
      const entry = this.indicatorSeries[id];
      const def = INDICATOR_DEFS.find(d => d.id === id);
      if (!def) return;

      if (entry.type === 'line') {
        const isEma = id.startsWith('ema');
        const values = isEma
          ? this._calcEMA(this.data, def.period)
          : this._calcSMA(this.data, def.period);
        if (values.length > 0) {
          entry.series.update(values[values.length - 1]);
        }
      } else if (entry.type === 'bb') {
        const bbData = this._calcBB(this.data, 20, 2);
        if (bbData.upper.length > 0) {
          entry.series[0].update(bbData.upper[bbData.upper.length - 1]);
          entry.series[1].update(bbData.middle[bbData.middle.length - 1]);
          entry.series[2].update(bbData.lower[bbData.lower.length - 1]);
        }
      }
    });
  }

  _getIndicatorColor(id) {
    const colors = {
      sma20: '#ffc107',
      sma50: '#ff9800',
      sma200: '#e91e63',
      ema12: '#00bcd4',
      ema26: '#9c27b0',
    };
    return colors[id] || '#ffffff';
  }

  // === CALCULATIONS ===

  _calcSMA(data, period) {
    const result = [];
    for (let i = period - 1; i < data.length; i++) {
      let sum = 0;
      for (let j = 0; j < period; j++) {
        sum += data[i - j].close;
      }
      result.push({ time: data[i].time, value: sum / period });
    }
    return result;
  }

  _calcEMA(data, period) {
    const result = [];
    const k = 2 / (period + 1);
    let ema = data.slice(0, period).reduce((s, d) => s + d.close, 0) / period;
    result.push({ time: data[period - 1].time, value: ema });
    for (let i = period; i < data.length; i++) {
      ema = data[i].close * k + ema * (1 - k);
      result.push({ time: data[i].time, value: ema });
    }
    return result;
  }

  _calcBB(data, period, stdDev) {
    const upper = [], middle = [], lower = [];
    for (let i = period - 1; i < data.length; i++) {
      let sum = 0;
      for (let j = 0; j < period; j++) sum += data[i - j].close;
      const mean = sum / period;
      let variance = 0;
      for (let j = 0; j < period; j++) variance += Math.pow(data[i - j].close - mean, 2);
      const std = Math.sqrt(variance / period);
      middle.push({ time: data[i].time, value: mean });
      upper.push({ time: data[i].time, value: mean + stdDev * std });
      lower.push({ time: data[i].time, value: mean - stdDev * std });
    }
    return { upper, middle, lower };
  }

  // === POSITION MARKERS ===

  updatePositionMarkers(positions, currentPrices) {
    // Remove old markers
    this.positionLines.forEach(line => {
      try { this.candleSeries.removePriceLine(line); } catch (e) { /* ignore */ }
    });
    this.positionLines = [];

    // Add new position lines
    positions.forEach(pos => {
      const entryLine = this.candleSeries.createPriceLine({
        price: pos.entryPrice,
        color: pos.side === 'buy' ? '#00c853' : '#ff1744',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: `${pos.side.toUpperCase()} ${pos.amount}`,
      });
      this.positionLines.push(entryLine);

      if (pos.tp) {
        const tpLine = this.candleSeries.createPriceLine({
          price: pos.tp,
          color: '#00e676',
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
          axisLabelVisible: true,
          title: 'TP',
        });
        this.positionLines.push(tpLine);
      }

      if (pos.sl) {
        const slLine = this.candleSeries.createPriceLine({
          price: pos.sl,
          color: '#ff5252',
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
          axisLabelVisible: true,
          title: 'SL',
        });
        this.positionLines.push(slLine);
      }
    });
  }

  getCandleSeriesData(param) {
    if (!param || !param.seriesData) return null;
    return param.seriesData.get(this.candleSeries);
  }

  destroy() {
    this._resizeObserver.disconnect();
    this.chart.remove();
  }
}
