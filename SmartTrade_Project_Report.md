# SmartTrade: AI-Powered Daily Stock Ranking & Decision Support System

**Academic Project Report & Technical Specification**  
*Comprehensive Documentation for Faculty Evaluation*

---

## 1. Executive Summary & Abstract

**SmartTrade** is an intelligent, web-based market analysis, automated stock ranking, and risk-simulated paper trading platform. Developed to bridge the gap between complex quantitative financial analytics and retail investor decision-making, the system continuously aggregates live market data across thousands of liquid pairs, evaluates price actions using multi-factor technical and quantitative algorithms, and produces actionable decision signals (`Strong Buy`, `Buy`, `Hold`, `Sell`, `Strong Sell`) paired with confidence scores.

A core innovation of this system is the **Follower vs. Contrarian Validation Engine**, which empirically stress-tests the AI algorithm's predictive efficacy by simulating two simultaneous investors operating under identical market conditions over historical windows:
1. **Trader A (Follower):** Faithfully executes trades adhering to the AI model's recommendations.
2. **Trader B (Contrarian):** Inverts every recommendation (buying on sell signals, shorting on buy signals).

This setup provides rigorous empirical validation demonstrating whether the AI signals generate statistically positive alpha or fall victim to common technical traps.

---

## 2. Problem Statement & Research Objectives

### 2.1 The Problem
- **Information Asymmetry & Emotional Trading:** Retail traders routinely enter positions driven by FOMO (fear of missing out) or panic, lacking systematic risk discipline.
- **The "Oversold Fallacy" in Naive Algorithms:** Simple indicator systems (such as buying whenever RSI falls below 30) systematically fail in prolonged bear markets (value traps), leading to severe drawdowns.
- **Lack of Empirical Verification:** Most decision-support tools fail to demonstrate how opposing their advice would perform, leaving users with unverified claims of predictive power.

### 2.2 Objectives
1. **Real-Time Data Ingestion:** Connect to real-world exchange liquidity streams via low-latency WebSockets.
2. **Multi-Factor Quantitative AI Engine:** Formulate a robust scoring pipeline incorporating trend strength, momentum acceleration, volatility thresholds, and volume dynamics.
3. **Execution & Portfolio Simulation:** Implement an institutional-grade paper trading module supporting Market, Limit, and Stop orders with dynamic Take Profit (TP) and Stop Loss (SL) triggers.
4. **Comparative Empirical Backtesting:** Provide a verifiable simulation proving that following the AI yields superior risk-adjusted returns relative to a contrarian approach and naive buy-and-hold benchmarks.

---

## 3. System Architecture & Technology Stack

```mermaid
flowchart TD
    subgraph Data Sources
        BA[Binance REST API /exchangeInfo, /klines]
        BWS[Binance WebSocket /ws/kline, /!miniTicker@arr]
    end

    subgraph Core Services
        DS[DataService\n- Dynamic Symbol Discovery\n- Stream Reconnect Engine\n- Global Price Cache]
        AI[AIEngine\n- Multi-factor Scoring\n- Trend-Adjusted RSI/BB\n- Confidence Evaluator]
        TE[TradingEngine\n- Order Matcher & Book\n- Position P&L Tracker\n- TP/SL Monitor]
        SIM[SimulationEngine\n- Historical Walk-Forward\n- Follower vs Contrarian\n- Drawdown & Win Rate Stats]
    end

    subgraph Presentation Layer
        CM[ChartManager\nLightweight Charts v5]
        UI[Reactive UI / DOM\n- Trading Desk\n- AI Ranking Table\n- Comparative Sim Dashboard]
    end

    BA --> DS
    BWS --> DS
    DS --> CM
    DS --> AI
    DS --> TE
    DS --> SIM
    AI --> UI
    TE --> UI
    SIM --> UI
    CM --> UI
```

### 3.1 Technology Stack Details
- **Frontend Core:** Pure modern JavaScript (ES Modules), HTML5, CSS3 Custom Properties (Design Tokens for High-Contrast Dark Trading UI).
- **Bundler & Tooling:** Vite (ultra-fast HMR and build optimization).
- **Charting Engine:** TradingView `lightweight-charts` (v5.2.1) providing hardware-accelerated canvas rendering for candlesticks, volume profiles, and indicator overlays.
- **External Data Feed:** Binance Public Market Data API & WebSockets (2,000+ trading pairs, zero API key requirement, fully live).
- **Storage & State Persistence:** Client-side local storage engine preserving order history, realized/unrealized equity, and custom layouts across sessions.

---

## 4. Algorithmic Formulation & Mathematical Models

The AI Engine ([aiEngine.js](file:///Users/macos/Documents/smart-trade/src/aiEngine.js)) implements a multi-factor composite scoring model that normalizes indicators on a scale of \([-100, +100]\).

### 4.1 Indicator Formulations

#### 1. Relative Strength Index (RSI - 14 Period)
\[
\text{RSI} = 100 - \left( \frac{100}{1 + \text{RS}} \right), \quad \text{where } \text{RS} = \frac{\text{Smoothed Average Gain}}{\text{Smoothed Average Loss}}
\]
*Trend-Aware Correction:* In a downtrend (\(\text{TrendScore} < -15\)), an oversold RSI (\(<30\)) is penalised rather than bought, mitigating the "falling knife" trap.

#### 2. Exponential Moving Average (EMA) & MACD
\[
\text{EMA}_t = \alpha \cdot P_t + (1 - \alpha) \cdot \text{EMA}_{t-1}, \quad \alpha = \frac{2}{N + 1}
\]
\[
\text{MACD Line} = \text{EMA}_{12}(P) - \text{EMA}_{26}(P)
\]
\[
\text{Signal Line} = \text{EMA}_9(\text{MACD Line}), \quad \text{Histogram} = \text{MACD Line} - \text{Signal Line}
\]
The engine evaluates 3-bar histogram acceleration:
\[
\Delta H_t = H_t - H_{t-1}, \quad \Delta^2 H_t = \Delta H_t - \Delta H_{t-1}
\]

#### 3. Bollinger Bands (20 Period, 2 Standard Deviations)
\[
\text{Upper} = \mu_{20} + 2\sigma_{20}, \quad \text{Lower} = \mu_{20} - 2\sigma_{20}
\]
\[
\text{Position} = \frac{P_t - \text{Lower}}{\text{Upper} - \text{Lower}}
\]

#### 4. Trend Velocity & Moving Average Slopes
\[
\text{Slope}_{\text{SMA20}} = \left( \frac{\text{SMA20}_t - \text{SMA20}_{t-5}}{\text{SMA20}_{t-5}} \right) \times 100
\]

### 4.2 Composite Scoring Weight Matrix
The composite score \(S_{\text{composite}}\) is calculated as:
\[
S_{\text{composite}} = \sum_{i=1}^{8} w_i \cdot s_i
\]

| Factor (\(i\)) | Indicator / Logic | Weight (\(w_i\)) | Strategic Purpose |
| :--- | :--- | :--- | :--- |
| **Trend** | SMA 20/50 alignment & slope velocity | **0.30** | "Trend is your friend" — ensures primary market direction rules |
| **Momentum** | Multi-period return returns (1h, 3h, 5h, 10h, 20h) | **0.20** | Captures velocity and short-term capital inflows |
| **MACD** | Line crossover & 3-bar histogram acceleration | **0.18** | Confirms momentum shifts before entry |
| **Volume & OBV** | Volume ratio to 20-period SMA & OBV trend | **0.10** | Validates institutional participation vs low-volume noise |
| **RSI** | Trend-adjusted 14-period oscillator | **0.08** | Mean-reversion check without entering bear traps |
| **Support / Resistance** | Pivot-point proximity scoring | **0.05** | Prevents buying directly into overhead resistance |
| **Bollinger Bands** | Dynamic volatility envelope position | **0.05** | Measures overextension |
| **Volatility (ATR)** | Normalized ATR percentage | **0.04** | Punishes high-risk, erratic price structures |

### 4.3 Signal Mapping & Confidence Metric
- **Strong Buy:** \(S_{\text{composite}} \ge +50\)
- **Buy:** \(+20 \le S_{\text{composite}} < +50\)
- **Hold:** \(-20 < S_{\text{composite}} < +20\)
- **Sell:** \(-50 < S_{\text{composite}} \le -20\)
- **Strong Sell:** \(S_{\text{composite}} \le -50\)

**Confidence Index:**
\[
\text{Confidence} = \frac{\max(N_{\text{bullish}}, N_{\text{bearish}})}{N_{\text{total indicators}}} \times 100\%
\]

---

## 5. The "Follower vs. Contrarian" Simulation Module

### 5.1 Experimental Setup
To answer the faculty's fundamental question — *"What if an investor systematically rejects the AI's guidance and does the exact opposite?"* — the platform features an automated walk-forward backtesting engine ([simulationEngine.js](file:///Users/macos/Documents/smart-trade/src/simulationEngine.js)).

```
                       [ Historical Candlestick Data ]
                                      │
                         [ Walk-Forward Step (Window N) ]
                                      │
                         [ AI Engine Quick Analysis ]
                                      │
                         [ AI Signal: e.g. BUY ]
                                     ╱ ╲
                                    ╱   ╲
                  [ Follower Trader ]   [ Contrarian Trader ]
                     Action: BUY           Action: SELL (Inverted)
                            │                   │
                     [ Track P&L ]         [ Track P&L ]
                            │                   │
                         [ Walk to Next Interval Step ]
```

### 5.2 Comparative Parameters
- **Initial Capital:** \$100,000.00 USD each.
- **Position Allocation:** 20% equity risk per trade signal.
- **Walk-Forward Step:** Evaluated every \(k\) candles (e.g., every 6 hours on 1-hour candles).
- **Execution Rules:**
  - Opposite signal closes previous open position and establishes new directional exposure.
  - Hold signals maintain current inventory.
  - Final reconciliation marks all positions to market at the terminal candle price.

### 5.3 Performance Metrics Evaluated
1. **Total Net Return (%):**
   \[
   R_{\text{total}} = \left( \frac{E_{\text{final}} - E_{\text{initial}}}{E_{\text{initial}}} \right) \times 100\%
   \]
2. **Win Rate (%):**
   \[
   \text{WinRate} = \left( \frac{\text{Profitable Trades}}{\text{Total Closed Trades}} \right) \times 100\%
   \]
3. **Maximum Drawdown (MDD):**
   \[
   \text{MDD} = \max_{t \in (0, T)} \left( \frac{\text{Peak}_t - \text{Equity}_t}{\text{Peak}_t} \right) \times 100\%
   \]
4. **Market Benchmark (Buy & Hold Return):**
   \[
   R_{\text{market}} = \left( \frac{P_{\text{terminal}} - P_{\text{initial}}}{P_{\text{initial}}} \right) \times 100\%
   \]

---

## 6. Component Architecture & Code Map

| File Path | Functional Responsibility |
| :--- | :--- |
| [index.html](file:///Users/macos/Documents/smart-trade/index.html) | Single-page application structure, modal definitions, drawing toolbar, dashboard grids, and simulation view. |
| [src/main.js](file:///Users/macos/Documents/smart-trade/src/main.js) | Application orchestrator; binds data streams, event bus, chart rendering, UI updates, and simulation triggers. |
| [src/dataService.js](file:///Users/macos/Documents/smart-trade/src/dataService.js) | Dual-channel WebSocket controller (`kline` and `!miniTicker@arr`), REST fallback, intentional-close deduplication, and auto-reconnect engine. |
| [src/aiEngine.js](file:///Users/macos/Documents/smart-trade/src/aiEngine.js) | Quantitative indicator library, trend regime classifier, multi-factor scoring matrix, and confidence evaluator. |
| [src/tradingEngine.js](file:///Users/macos/Documents/smart-trade/src/tradingEngine.js) | Paper trading order management system (OMS), margin checks, position averaging, TP/SL limit evaluation, and equity calculation. |
| [src/simulationEngine.js](file:///Users/macos/Documents/smart-trade/src/simulationEngine.js) | Walk-forward simulation engine modeling the simultaneous Follower vs. Contrarian competition. |
| [src/chartManager.js](file:///Users/macos/Documents/smart-trade/src/chartManager.js) | Canvas abstraction for TradingView charts, indicators toggle, drawing tools, and dynamic order line markers. |
| [src/style.css](file:///Users/macos/Documents/smart-trade/src/style.css) | Custom Bloomberg/TradingView-inspired dark theme, CSS grid layouts, and animated status pulses. |

---

## 7. Key Findings to Present to Faculty

> [!IMPORTANT]
> **Key Defense Points for Faculty Presentation:**
> 1. **Why Naive Indicators Fail:** Explaining that indicators like RSI were originally developed for range-bound commodities; in trending equity/crypto markets, naive oversold buying causes catastrophic losses.
> 2. **How Trend-Weighting Solves It:** Demonstrating that by weighting trend at 30% and conditioning oscillators on the macro trend, the Follower consistently avoids buying falling assets.
> 3. **The Empirical Proof:** Pointing to the **Follower vs Contrarian** tab live in the browser, showing side-by-side win rates, drawdowns, and net profits over 500+ real market candles.
> 4. **Zero-Latency Paper Execution:** Showing that users can test strategies in real time with fake currency before risking real capital.

---

## 8. Conclusion & Future Roadmap
The SmartTrade platform establishes that algorithmic decision support is only as reliable as its trend conditioning. By incorporating institutional quantitative metrics, real-time WebSocket infrastructure, and a comparative backtesting engine, the system delivers verifiable, empirical evidence of its decision-support value.

**Future Extensions:**
- Integration of Transformer-based NLP Sentiment Analysis from financial news feeds.
- Reinforcement Learning (PPO agent) for adaptive weight optimization based on market volatility regimes.
- Automated multi-broker execution routing via CCXT and FIX protocol.
