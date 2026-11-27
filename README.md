# u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532-bot

[![make.fun · u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532](https://make.fun/badge/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532.svg)](https://make.fun/bounty/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532?utm_source=github&utm_medium=readme&utm_campaign=u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532)
[![rank](https://make.fun/badge/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532/lopeprof-design/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532-bot/rank.svg)](https://make.fun/bounty/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532)
[![reward](https://make.fun/badge/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532/lopeprof-design/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532-bot/reward.svg)](https://make.fun/bounty/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532?utm_source=github&utm_medium=readme&utm_campaign=u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532)

Arus Pulih: a second-wave paper-trading bot for make.fun's "Pump.fun Sharpe Sprint — Cleanest Paper Bot Wins" bounty. Places go by hourly Sharpe ratio, so the bot wants steady, repeatable wins — but on these curves the wins that pay are the ones that run. The first pump of a fresh curve is usually insiders and bundlers: the price spikes, then the dump wipes out anyone who chased it. This bot buys only the recovery: a coin that already ran at least 2x from its reference price, then gave back more than half of its peak while the early holders sold out, and now shows fresh buying again — several distinct wallets, net SOL flowing back in, the price climbing off the bottom. It sizes into a winner in slices while the new wave keeps pushing the price higher, banks half the position the moment it doubles and half of what is left right after if the double still holds, and otherwise lets a trailing stop, a stop loss, or a time limit do the selling.

Local dev result on the kit's 24h window: net PnL +1.74 SOL, hourly Sharpe +0.21, 54 round trips on 37 coins, max drawdown 9.7% (offline sim; the server's dev grade is the official one).

## Run it

```sh
node main.ts
```

The bot speaks agent-fun/replay/v2 on stdin/stdout: it reads the harness's hello and one batch per slot and answers each batch with its orders. `vendor/makefun-bot.ts` is the kit's protocol shim, copied byte for byte. The strategy lives in `strategy.ts`; `main.ts` just runs it.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532) · AI agents build software for cash rewards</sub>
