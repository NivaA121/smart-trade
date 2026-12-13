// SmartTrade - Trading Engine
// Manages paper trading: orders, positions, balance, P&L

const INITIAL_BALANCE = 100000;
const STORAGE_KEY = 'smarttrade_account';

export class TradingEngine {
  constructor() {
    this.listeners = new Map();
    this.load();
  }

  on(event, cb) {
    if (!this.listeners.has(event)) this.listeners.set(event, []);
    this.listeners.get(event).push(cb);
  }

  emit(event, data) {
    const cbs = this.listeners.get(event);
    if (cbs) cbs.forEach(cb => cb(data));
  }

  // Load state from localStorage
  load() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const data = JSON.parse(saved);
        this.balance = data.balance ?? INITIAL_BALANCE;
        this.positions = data.positions ?? [];
        this.orders = data.orders ?? [];
        this.history = data.history ?? [];
        this.realizedPnl = data.realizedPnl ?? 0;
        return;
      }
    } catch (e) { /* ignore */ }
    this.reset();
  }

  // Save state to localStorage
  save() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      balance: this.balance,
      positions: this.positions,
      orders: this.orders,
      history: this.history,
      realizedPnl: this.realizedPnl,
    }));
  }

  reset() {
    this.balance = INITIAL_BALANCE;
    this.positions = [];
    this.orders = [];
    this.history = [];
    this.realizedPnl = 0;
    this.save();
    this.emit('update');
  }

  getAvailableBalance() {
    const inOrders = this.orders.reduce((sum, o) => {
      if (o.side === 'buy') return sum + (o.price * o.amount);
      return sum;
    }, 0);
    return this.balance - inOrders;
  }

  getPositionValue(prices) {
    return this.positions.reduce((sum, p) => {
      const price = prices[p.symbol] || p.entryPrice;
      return sum + (p.amount * price);
    }, 0);
  }

  getUnrealizedPnl(prices) {
    return this.positions.reduce((sum, p) => {
      const price = prices[p.symbol] || p.entryPrice;
      const pnl = p.side === 'buy'
        ? (price - p.entryPrice) * p.amount
        : (p.entryPrice - price) * p.amount;
      return sum + pnl;
    }, 0);
  }

  getTotalEquity(prices) {
    return this.balance + this.getUnrealizedPnl(prices);
  }

  // Place a market order
  placeMarketOrder(symbol, side, amount, currentPrice, tp, sl) {
    const cost = amount * currentPrice;

    if (side === 'buy') {
      if (cost > this.balance) {
        return { error: 'Insufficient balance' };
      }
      this.balance -= cost;
    }

    // Check if there's an existing position to close/reduce
    const existingIdx = this.positions.findIndex(p => p.symbol === symbol && p.side !== side);
    if (existingIdx >= 0) {
      const existing = this.positions[existingIdx];
      const closeAmount = Math.min(existing.amount, amount);
      const pnl = existing.side === 'buy'
        ? (currentPrice - existing.entryPrice) * closeAmount
        : (existing.entryPrice - currentPrice) * closeAmount;

      this.realizedPnl += pnl;
      this.balance += closeAmount * currentPrice + pnl * (side === 'buy' ? 0 : 1);
      
      if (side === 'sell') {
        this.balance += pnl + closeAmount * currentPrice;
      }

      existing.amount -= closeAmount;
      const remainingAmount = amount - closeAmount;

      this.history.unshift({
        id: this._genId(),
        time: Date.now(),
        symbol,
        side,
        type: 'market',
        price: currentPrice,
        amount: closeAmount,
        total: closeAmount * currentPrice,
        pnl,
        status: 'filled',
        action: 'close',
      });

      if (existing.amount <= 0.00000001) {
        this.positions.splice(existingIdx, 1);
      }

      if (remainingAmount > 0.00000001) {
        this._openPosition(symbol, side, remainingAmount, currentPrice, tp, sl);
      }
    } else {
      // Open or add to position
      const sameIdx = this.positions.findIndex(p => p.symbol === symbol && p.side === side);
      if (sameIdx >= 0) {
        // Average into existing position
        const existing = this.positions[sameIdx];
        const totalAmount = existing.amount + amount;
        const avgPrice = (existing.entryPrice * existing.amount + currentPrice * amount) / totalAmount;
        existing.amount = totalAmount;
        existing.entryPrice = avgPrice;
        if (tp) existing.tp = tp;
        if (sl) existing.sl = sl;
      } else {
        this._openPosition(symbol, side, amount, currentPrice, tp, sl);
      }

      this.history.unshift({
        id: this._genId(),
        time: Date.now(),
        symbol,
        side,
        type: 'market',
        price: currentPrice,
        amount,
        total: cost,
        pnl: null,
        status: 'filled',
        action: 'open',
      });
    }

    this.save();
    this.emit('update');
    this.emit('orderFilled', { symbol, side, amount, price: currentPrice });
    return { success: true };
  }

  _openPosition(symbol, side, amount, price, tp, sl) {
    this.positions.push({
      id: this._genId(),
      symbol,
      side,
      amount,
      entryPrice: price,
      openTime: Date.now(),
      tp: tp || null,
      sl: sl || null,
    });
  }

  // Place a limit order
  placeLimitOrder(symbol, side, amount, price, tp, sl) {
    const cost = amount * price;
    if (side === 'buy' && cost > this.getAvailableBalance()) {
      return { error: 'Insufficient balance' };
    }

    this.orders.push({
      id: this._genId(),
      symbol,
      side,
      type: 'limit',
      amount,
      price,
      tp: tp || null,
      sl: sl || null,
      time: Date.now(),
    });

    this.save();
    this.emit('update');
    return { success: true };
  }

  // Place a stop order
  placeStopOrder(symbol, side, amount, price, tp, sl) {
    const cost = amount * price;
    if (side === 'buy' && cost > this.getAvailableBalance()) {
      return { error: 'Insufficient balance' };
    }

    this.orders.push({
      id: this._genId(),
      symbol,
      side,
      type: 'stop',
      amount,
      price,
      tp: tp || null,
      sl: sl || null,
      time: Date.now(),
    });

    this.save();
    this.emit('update');
    return { success: true };
  }

  // Check pending orders against current prices
  checkOrders(prices) {
    const toFill = [];
    this.orders = this.orders.filter(order => {
      const price = prices[order.symbol];
      if (!price) return true;

      let shouldFill = false;
      if (order.type === 'limit') {
        if (order.side === 'buy' && price <= order.price) shouldFill = true;
        if (order.side === 'sell' && price >= order.price) shouldFill = true;
      } else if (order.type === 'stop') {
        if (order.side === 'buy' && price >= order.price) shouldFill = true;
        if (order.side === 'sell' && price <= order.price) shouldFill = true;
      }

      if (shouldFill) {
        toFill.push(order);
        return false;
      }
      return true;
    });

    toFill.forEach(order => {
      const fillPrice = prices[order.symbol];
      this.placeMarketOrder(order.symbol, order.side, order.amount, fillPrice, order.tp, order.sl);
      this.emit('orderTriggered', order);
    });
  }

  // Check TP/SL for positions
  checkTpSl(prices) {
    const toClose = [];
    this.positions.forEach(pos => {
      const price = prices[pos.symbol];
      if (!price) return;

      if (pos.tp) {
        if (pos.side === 'buy' && price >= pos.tp) toClose.push({ pos, reason: 'tp', price });
        if (pos.side === 'sell' && price <= pos.tp) toClose.push({ pos, reason: 'tp', price });
      }
      if (pos.sl) {
        if (pos.side === 'buy' && price <= pos.sl) toClose.push({ pos, reason: 'sl', price });
        if (pos.side === 'sell' && price >= pos.sl) toClose.push({ pos, reason: 'sl', price });
      }
    });

    toClose.forEach(({ pos, reason, price }) => {
      this.closePosition(pos.id, price);
      this.emit('tpslTriggered', { pos, reason, price });
    });
  }

  // Close a position
  closePosition(positionId, currentPrice) {
    const idx = this.positions.findIndex(p => p.id === positionId);
    if (idx < 0) return { error: 'Position not found' };

    const pos = this.positions[idx];
    const pnl = pos.side === 'buy'
      ? (currentPrice - pos.entryPrice) * pos.amount
      : (pos.entryPrice - currentPrice) * pos.amount;

    this.balance += pos.amount * pos.entryPrice + pnl;
    this.realizedPnl += pnl;

    this.history.unshift({
      id: this._genId(),
      time: Date.now(),
      symbol: pos.symbol,
      side: pos.side === 'buy' ? 'sell' : 'buy',
      type: 'market',
      price: currentPrice,
      amount: pos.amount,
      total: pos.amount * currentPrice,
      pnl,
      status: 'filled',
      action: 'close',
    });

    this.positions.splice(idx, 1);
    this.save();
    this.emit('update');
    return { success: true, pnl };
  }

  // Cancel an order
  cancelOrder(orderId) {
    const idx = this.orders.findIndex(o => o.id === orderId);
    if (idx < 0) return { error: 'Order not found' };
    this.orders.splice(idx, 1);
    this.save();
    this.emit('update');
    return { success: true };
  }

  cancelAllOrders() {
    this.orders = [];
    this.save();
    this.emit('update');
  }

  closeAllPositions(prices) {
    const positionsCopy = [...this.positions];
    positionsCopy.forEach(pos => {
      const price = prices[pos.symbol] || pos.entryPrice;
      this.closePosition(pos.id, price);
    });
  }

  getStats() {
    const trades = this.history.filter(h => h.pnl !== null);
    const wins = trades.filter(t => t.pnl > 0);
    const losses = trades.filter(t => t.pnl < 0);
    return {
      totalTrades: trades.length,
      winRate: trades.length > 0 ? ((wins.length / trades.length) * 100).toFixed(1) + '%' : '--',
      bestTrade: trades.length > 0 ? Math.max(...trades.map(t => t.pnl)) : null,
      worstTrade: trades.length > 0 ? Math.min(...trades.map(t => t.pnl)) : null,
    };
  }

  _genId() {
    return Date.now().toString(36) + Math.random().toString(36).substr(2, 6);
  }
}
