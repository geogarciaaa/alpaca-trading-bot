const Alpaca = require('@alpacahq/alpaca-trade-api');

const API_KEY = process.env.ALPACA_KEY;
const SECRET_KEY = process.env.ALPACA_SECRET;

const alpaca = new Alpaca({
  keyId: API_KEY,
  secretKey: SECRET_KEY,
  paper: true,  // Paper trading
  usePolygon: false
});

// === STRATEGY: Simple Moving Average Crossover ===
// Buy when 9-period SMA crosses above 21-period SMA
// Sell when 9-period SMA crosses below 21-period SMA
// Stocks: SPY, QQQ (liquid, low spread)

const SYMBOLS = ['SPY', 'QQQ'];
const TRADE_AMOUNT_USD = 40; // ~$40 per position, $80 total out of $100

function sma(data, period) {
  if (data.length < period) return null;
  const slice = data.slice(-period);
  return slice.reduce((a, b) => a + b, 0) / period;
}

async function getAccount() {
  const account = await alpaca.getAccount();
  console.log(`\n💰 Account: $${parseFloat(account.cash).toFixed(2)} cash | Portfolio: $${parseFloat(account.portfolio_value).toFixed(2)}`);
  return account;
}

async function getBars(symbol) {
  const now = new Date();
  const start = new Date(now - 90 * 24 * 60 * 60 * 1000); // 90 days ago

  const bars = await alpaca.getBarsV2(symbol, {
    start: start.toISOString(),
    end: now.toISOString(),
    timeframe: '1Day',
    limit: 50,
    feed: 'iex'
  });

  const closes = [];
  for await (const bar of bars) {
    closes.push(bar.ClosePrice);
  }
  return closes;
}

async function getPositions() {
  const positions = await alpaca.getPositions();
  const map = {};
  for (const p of positions) {
    map[p.symbol] = p;
  }
  return map;
}

async function runStrategy() {
  console.log('\n🦞 GeoClaw Trading Bot - SMA Crossover Strategy');
  console.log('='.repeat(50));

  try {
    const account = await getAccount();
    const cash = parseFloat(account.cash);
    const positions = await getPositions();

    // Check if market is open
    const clock = await alpaca.getClock();
    if (!clock.is_open) {
      console.log(`\n⏰ Market is closed. Next open: ${clock.next_open}`);
      console.log('Running analysis anyway for when market opens...');
    }

    for (const symbol of SYMBOLS) {
      console.log(`\n📊 Analyzing ${symbol}...`);

      const closes = await getBars(symbol);
      if (closes.length < 21) {
        console.log(`  Not enough data for ${symbol}`);
        continue;
      }

      const sma9 = sma(closes, 9);
      const sma21 = sma(closes, 21);
      const prevSma9 = sma(closes.slice(0, -1), 9);
      const prevSma21 = sma(closes.slice(0, -1), 21);
      const currentPrice = closes[closes.length - 1];

      console.log(`  Price: $${currentPrice.toFixed(2)} | SMA9: $${sma9.toFixed(2)} | SMA21: $${sma21.toFixed(2)}`);

      const inPosition = !!positions[symbol];
      const bullishCross = prevSma9 <= prevSma21 && sma9 > sma21;
      const bearishCross = prevSma9 >= prevSma21 && sma9 < sma21;

      if (bullishCross && !inPosition && cash >= TRADE_AMOUNT_USD) {
        const qty = Math.floor(TRADE_AMOUNT_USD / currentPrice);
        if (qty > 0) {
          console.log(`  🟢 BUY SIGNAL! Buying ${qty} shares of ${symbol}`);
          if (clock.is_open) {
            await alpaca.createOrder({
              symbol,
              qty,
              side: 'buy',
              type: 'market',
              time_in_force: 'day'
            });
            console.log(`  ✅ Order placed: BUY ${qty} ${symbol}`);
          } else {
            console.log(`  📝 Would place: BUY ${qty} ${symbol} @ ~$${currentPrice.toFixed(2)}`);
          }
        }
      } else if (bearishCross && inPosition) {
        const qty = positions[symbol].qty;
        console.log(`  🔴 SELL SIGNAL! Selling ${qty} shares of ${symbol}`);
        if (clock.is_open) {
          await alpaca.createOrder({
            symbol,
            qty,
            side: 'sell',
            type: 'market',
            time_in_force: 'day'
          });
          console.log(`  ✅ Order placed: SELL ${qty} ${symbol}`);
        } else {
          console.log(`  📝 Would place: SELL ${qty} ${symbol}`);
        }
      } else if (inPosition) {
        const pos = positions[symbol];
        const pnl = parseFloat(pos.unrealized_pl);
        const pnlPct = parseFloat(pos.unrealized_plpc) * 100;
        console.log(`  📦 Holding ${pos.qty} shares | P&L: $${pnl.toFixed(2)} (${pnlPct.toFixed(2)}%)`);
      } else {
        console.log(`  ⏳ No signal (SMA9 ${sma9 > sma21 ? 'above' : 'below'} SMA21, no crossover yet)`);
      }
    }

    console.log('\n✅ Strategy run complete.');
  } catch (err) {
    console.error('❌ Error:', err.message);
  }
}

runStrategy();
