// Arus Pulih ("Recovering Flow"): a second-wave dip bot for the pump.fun
// bonding-curve replay (agent-fun/replay/v2). The grader runs `node /bot/main.ts`;
// the protocol shim is the kit's sdk/ts/makefun-bot.ts, vendored byte for byte.
//
// Idea, in one paragraph: ranking here is by hourly Sharpe ratio, not by the
// wildest PnL, so the bot wants steady, repeatable wins, not one lucky
// moonshot — but on these curves the wins that pay are the ones that run.
// The first pump of a fresh curve is usually insiders and bundlers: the price
// spikes, then the dump wipes out anyone who chased it. The money is in the
// recovery: a coin that already ran at least 2x from its create price, then
// gave back more than half of its peak while the early holders sold out, and
// now shows fresh buying again — several distinct wallets, net SOL flowing
// back in, the price climbing off the bottom. This bot buys only that shape,
// sizes into a winner in slices while the new wave keeps pushing the price
// higher, banks half the position the moment it doubles and half of what is
// left right after if the double still holds, and otherwise lets a trailing
// stop, a stop loss, or a time limit do the selling. A tiny coverage probe
// keeps the entry above the competition's 20-coin guardrail when natural
// entries run dry.
//
//   - Tape, per curve: the last 50 trades, each with its slot, post-trade
//     price (virtual quote reserves over virtual token reserves), SOL size,
//     direction and buyer; plus a reference price — the create price when
//     the curve was created inside the window, else the price of the first
//     trade the bot saw (a curve created before the window opens has no
//     CreateEvent in it, so its first seen price is the reference) — and
//     the highest price seen since.
//   - Entry, on a batch's events in order: the curve has at least 20 trades
//     and is at least 600 slots old; its peak reached at least 2x its
//     reference price and the price has since fallen to 45% of the peak or
//     lower while staying at least 15% above the reference price; the last
//     at least 4 buys from at least 4 distinct buyers with net buy SOL of
//     1.0 or more and the price up at least 3% over them; its real SOL
//     reserve sits between 5 and 80 SOL; the bot holds nothing in it, has no
//     buy in flight for it, and has entered it fewer than twice, and last
//     left it at least 2000 slots ago. The first buy spends one fixed stake,
//     capped at 0.9% of the real reserve so the 1% order cap never binds.
//   - Pyramid: while the position is open, later adds of one stake follow
//     while the price sits at least 12% above the price observed when
//     the last buy filled, and the last 15 trades still show net buy SOL
//     of 0.5 or more, up to 5 slices per position (1 entry + 4 adds).
//   - Exit: a staged take-profit sells half the tokens once the position is
//     worth twice its cost, and half of what is left right after if the
//     double still holds; a stop loss sells everything below 90% of cost; a
//     trailing stop sells everything once the best value reached 110% of
//     cost and the value has since fallen 30% from that best (the best value
//     is rescaled whenever a partial sale lands, so the trail reads the
//     tokens still held); nothing is held longer than 15000 slots. Sells go
//     out with wide slippage so exits land. Entries and take-profit stages
//     are counted when their orders fill, never when they are sent, so a
//     rejected order burns nothing.
//   - Coverage probe: the run needs round trips on at least 20 coins.
//     Last-resort insurance only: past ~30000 slots (about 2 hours at the
//     dev window's pace, about 3.3 hours at 0.4 s/slot) and still short of
//     20 closed-or-held coins, the bot buys 0.02 SOL of the curve with
//     the most trades seen so far that it holds nothing in and has never
//     probed, at most 20 probes a run, and sells it whole at 1% profit,
//     at 3% loss, or after 1200 slots, whichever comes first. Each probe
//     costs about 0.002 SOL in fees and slippage; twenty of them are a
//     cheap guarantee that the 20-coin guardrail is met even in a dry
//     six-hour window, where natural entries alone close on only about
//     a dozen coins.
//     Natural entries should cover the guardrail on their own; this only
//     rescues a dry window.
//   - Determinism: nothing here reads the clock, the environment, a file or
//     any randomness; every number comes from the hello and batch messages,
//     iteration follows insertion-ordered maps fed by the batch stream, and
//     all math runs in float64 on + - * / alone, so the two grading runs
//     produce byte-identical action logs.

import {
  LAMPORTS_PER_SOL,
  runBot,
  type Batch,
  type Bot,
  type BotState,
  type OrderInput,
  type Pubkey,
} from './vendor/makefun-bot.ts';

export interface Params {
  /** Trades kept per curve; the entry window is the last window of them. */
  tape: number;
  /** Entry: trades seen and minimum age in slots since create. */
  minTrades: number;
  minAgeSlots: number;
  /** Entry: real SOL reserve between these bounds. */
  minRqSol: number;
  maxRqSol: number;
  /** Entry: peak multiple of the reference price, dip from the peak, floor above the reference. */
  minPeakX: number;
  dip: number;
  floorX: number;
  /** Entry: flow window, minimum net buy SOL, minimum buys, minimum distinct buyers, price rise. */
  flowWindow: number;
  minNetSol: number;
  minBuys: number;
  minBuyers: number;
  minRise: number;
  /** Fixed stake per slice, in SOL (capped at 0.9% of real reserve); slices per position. */
  stakeSol: number;
  maxSlices: number;
  /** Pyramid: price rise above the last buy, flow window, minimum net buy SOL in it. */
  pyramidRise: number;
  pyramidWindow: number;
  pyramidMinNetSol: number;
  /** Exit: staged take-profit multiple, stop-loss, trailing drop, trailing arm, max hold slots. */
  takeProfitX: number;
  stopLoss: number;
  trailDrop: number;
  trailArm: number;
  maxHoldSlots: number;
  /** Re-entry: max entries per mint, cooldown slots after an exit. */
  maxEntriesPerMint: number;
  reenterCooldownSlots: number;
  /** Slippage, in bps. */
  buySlipBps: number;
  sellSlipBps: number;
  /** Probe: stake SOL, take-profit, stop-loss, max hold slots. */
  probeSol: number;
  probeTakeProfit: number;
  probeStopLoss: number;
  probeMaxHoldSlots: number;
}

export const DEFAULT_PARAMS: Params = {
  tape: 50,
  minTrades: 20,
  minAgeSlots: 600,
  minRqSol: 5,
  maxRqSol: 80,
  minPeakX: 2.0,
  dip: 0.45,
  floorX: 1.15,
  flowWindow: 20,
  minNetSol: 1.0,
  minBuys: 4,
  minBuyers: 4,
  minRise: 0.03,
  stakeSol: 0.3,
  maxSlices: 5,
  pyramidRise: 0.12,
  pyramidWindow: 15,
  pyramidMinNetSol: 0.5,
  takeProfitX: 2.0,
  stopLoss: 0.1,
  trailDrop: 0.3,
  trailArm: 0.1,
  maxHoldSlots: 15000,
  maxEntriesPerMint: 2,
  reenterCooldownSlots: 2000,
  buySlipBps: 300,
  sellSlipBps: 500,
  probeSol: 0.02,
  probeTakeProfit: 0.01,
  probeStopLoss: 0.03,
  probeMaxHoldSlots: 1200,
};

/** One trade on a curve's tape. */
interface TapeTrade {
  slot: number;
  price: number;
  /** Signed SOL size: positive for a buy, negative for a sell. */
  sol: number;
  isBuy: boolean;
  user: Pubkey;
}

interface Tape {
  mint: Pubkey;
  createdSlot: number | null;
  /** Reference price: create price, or the first trade seen when the curve predates the window. */
  refPrice: number;
  /** Slot the reference price is from (create slot, or first seen trade). */
  refSlot: number;
  peak: number;
  trades: TapeTrade[];
  /** Total trades ever seen on this curve (the tape is capped at 50). */
  totalTrades: number;
  /** Natural entries that actually filled on this mint (0, 1 or 2). */
  entries: number;
  lastExitSlot: number;
}

interface Held {
  mint: Pubkey;
  entrySlot: number;
  peakValue: number;
  tokens: bigint;
  slices: number;
  lastBuyPrice: number;
  tpStage: number;
  isProbe: boolean;
}

const SOL = 1e9;

function priceOf(vq: bigint, vt: bigint): number {
  if (vt === 0n) return 0;
  return Number(vq) / Number(vt);
}

export function createStrategy(p: Params = DEFAULT_PARAMS): Bot {
  const tapes = new Map<Pubkey, Tape>();
  const held = new Map<Pubkey, Held>();
  /** Mints ever bought as a probe: never probed twice. */
  const probed = new Set<Pubkey>();
  /** Mints whose currently open position was opened by a probe buy. */
  const probeOpen = new Set<Pubkey>();
  /** Coins with a completed round trip (a position that fully closed). */
  const closedCoins = new Set<Pubkey>();
  let startSlot = -1;
  let lastProbeSlot = -1;
  let probesSent = 0;

  function tapeFor(mint: Pubkey): Tape {
    let t = tapes.get(mint);
    if (t === undefined) {
      t = { mint, createdSlot: null, refPrice: 0, refSlot: -1, peak: 0, trades: [], totalTrades: 0, entries: 0, lastExitSlot: -1 };
      tapes.set(mint, t);
    }
    return t;
  }

  function pendingBuy(mint: Pubkey, state: BotState): boolean {
    for (const po of state.pending.values()) {
      if (po.order.side === 'buy' && po.order.mint === mint) return true;
    }
    return false;
  }

  function pendingSell(mint: Pubkey, state: BotState): boolean {
    for (const po of state.pending.values()) {
      if (po.order.side === 'sell' && po.order.mint === mint) return true;
    }
    return false;
  }

  function flowStats(t: Tape, n: number): { netSol: number; buys: number; buyers: number; firstPrice: number; lastPrice: number } {
    let netSol = 0;
    let buys = 0;
    const buyers = new Set<Pubkey>();
    const trades = t.trades;
    const from = trades.length > n ? trades.length - n : 0;
    for (let i = from; i < trades.length; i++) {
      const tr = trades[i]!;
      netSol += tr.sol;
      if (tr.isBuy) {
        buys++;
        buyers.add(tr.user);
      }
    }
    return {
      netSol,
      buys,
      buyers: buyers.size,
      firstPrice: trades.length > 0 ? trades[from]!.price : 0,
      lastPrice: trades.length > 0 ? trades[trades.length - 1]!.price : 0,
    };
  }

  /** One fixed stake, capped at 0.9% of the real reserve so the 1% order cap never binds. */
  function stakeFor(state: BotState, mint: Pubkey, rqSol: number): bigint {
    const cap = state.maxBuyLamports(mint);
    let spend = BigInt(Math.round(p.stakeSol * SOL));
    const softCap = (BigInt(Math.round(rqSol * SOL)) * 90n) / 10000n;
    if (spend > softCap) spend = softCap;
    if (spend > cap) spend = cap;
    return spend;
  }

  return {
    onHello(_state: BotState): void {
      // Nothing to seed: every number the bot uses comes from the hello
      // message's capital and caps and from the batches that follow it.
    },

    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const orders: OrderInput[] = [];
      if (startSlot < 0) startSlot = batch.slot;
      const slot = batch.slot;

      // Sync held positions with the account the batch reports: a mint that
      // appears is a filled buy (record its entry); a mint that vanished
      // closed (record the round trip); a mint whose tokens grew took a
      // pyramid add; one whose tokens shrank took a partial sale, so its
      // peak value is rescaled to the tokens still held. Harness closes
      // (complete/flatten) vanish the same way.
      for (const mint of [...held.keys()]) {
        if (!state.positions.has(mint)) {
          closedCoins.add(mint);
          // The probe flag belongs to the probe position, not the mint:
          // once it closes, a later natural entry must be treated as one.
          // `probed` itself is kept, so the mint is never probed twice.
          probeOpen.delete(mint);
          const t = tapes.get(mint);
          if (t !== undefined) t.lastExitSlot = slot;
          held.delete(mint);
        }
      }
      for (const [mint, pos] of state.positions) {
        if (pos.token_amount === 0n) continue;
        const h = held.get(mint);
        const curve = state.curves.get(mint);
        const price = curve === undefined ? 0 : priceOf(curve.virtual_quote_reserves, curve.virtual_token_reserves);
        if (h === undefined) {
          const value = price <= 0 ? 0 : Number(pos.token_amount) * price;
          const isProbe = probeOpen.has(mint);
          held.set(mint, { mint, entrySlot: slot, peakValue: value, tokens: pos.token_amount, slices: 1, lastBuyPrice: price, tpStage: 0, isProbe });
          // A filled natural buy counts as one of the mint's two lifetime
          // entries; a probe fill does not. Counting here (on the fill),
          // not at send time, means a rejected buy burns nothing.
          if (!isProbe) {
            const t = tapes.get(mint);
            if (t !== undefined) t.entries++;
          }
        } else if (pos.token_amount > h.tokens) {
          h.slices++;
          h.lastBuyPrice = price;
          h.tokens = pos.token_amount;
          const value = price <= 0 ? 0 : Number(pos.token_amount) * price;
          if (value > h.peakValue) h.peakValue = value;
        } else if (pos.token_amount < h.tokens) {
          const before = h.tokens;
          h.tokens = pos.token_amount;
          // The only partial sale this bot sends is a take-profit half:
          // the stage advances when the sale fills, not when it is sent.
          h.tpStage++;
          if (before > 0n) h.peakValue = (h.peakValue * Number(pos.token_amount)) / Number(before);
        }
      }

      // Fold this batch's events into the tapes, in chain order.
      const touched = new Set<Pubkey>();
      for (const e of batch.events) {
        if (e.event === 'CreateEvent') {
          const t = tapeFor(e.mint);
          t.createdSlot = e.slot;
          const cp = priceOf(BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves));
          t.refPrice = cp;
          t.refSlot = e.slot;
          if (cp > t.peak) t.peak = cp;
        } else if (e.event === 'TradeEvent') {
          const t = tapeFor(e.mint);
          const price = priceOf(BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves));
          const sol = Number(BigInt(e.sol_amount)) / SOL;
          if (t.refPrice <= 0) {
            // First sight of a curve created before the window: its first
            // seen price is the reference the peak and the floor read.
            t.refPrice = price;
            t.refSlot = e.slot;
          }
          t.trades.push({ slot: e.slot, price, sol: e.is_buy ? sol : -sol, isBuy: e.is_buy, user: e.user });
          t.totalTrades++;
          if (t.trades.length > p.tape) t.trades.splice(0, t.trades.length - p.tape);
          if (price > t.peak) t.peak = price;
          touched.add(e.mint);
        } else {
          // CompleteEvent: the curve is done; drop its tape so no stale
          // entry can fire on it.
          tapes.delete(e.mint);
        }
      }

      // Exits first: every held position is re-priced from the curve's
      // latest reserves. A staged take-profit sells half the tokens once
      // the position is worth takeProfitX its cost, and half of what is
      // left right after if the double still holds; otherwise a stop loss,
      // a trailing stop, or the time limit sells everything.
      for (const [mint, h] of held) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined || curve === undefined || curve.complete) continue;
        if (pendingSell(mint, state)) continue;
        // Never size a sell while a pyramid buy for the same mint is
        // still in flight: it may fill after the sell and leave residue.
        if (pendingBuy(mint, state)) continue;
        const price = priceOf(curve.virtual_quote_reserves, curve.virtual_token_reserves);
        if (price <= 0) continue;
        const value = Number(pos.token_amount) * price;
        const cost = Number(pos.cost_lamports);
        if (cost <= 0) continue;
        if (value > h.peakValue) h.peakValue = value;
        if (h.isProbe) {
          let sell = false;
          if (value >= cost * (1 + p.probeTakeProfit)) sell = true;
          else if (value <= cost * (1 - p.probeStopLoss)) sell = true;
          else if (slot - h.entrySlot >= p.probeMaxHoldSlots) sell = true;
          if (sell) orders.push({ side: 'sell', mint, token_amount: pos.token_amount.toString(), max_slippage_bps: p.sellSlipBps });
          continue;
        }
        if (h.tpStage < 2 && value >= cost * p.takeProfitX) {
          // Sell half the tokens; the next batch sells half of what is
          // left if the double still holds. The stage advances when the
          // sale fills (see the sync loop), not here.
          const half = pos.token_amount / 2n;
          if (half > 0n) {
            orders.push({ side: 'sell', mint, token_amount: half.toString(), max_slippage_bps: p.sellSlipBps });
            continue;
          }
        }
        let sellAll = false;
        if (value <= cost * (1 - p.stopLoss)) sellAll = true;
        else if (h.peakValue >= cost * (1 + p.trailArm) && value <= h.peakValue * (1 - p.trailDrop)) sellAll = true;
        else if (slot - h.entrySlot >= p.maxHoldSlots) sellAll = true;
        if (sellAll) {
          orders.push({ side: 'sell', mint, token_amount: pos.token_amount.toString(), max_slippage_bps: p.sellSlipBps });
        }
      }

      // Entries and pyramid adds: only curves that traded in this batch.
      // A pyramid add never takes a new position slot; a fresh entry does.
      // A sell frees a position slot only when it sells the whole
      // position: a take-profit half-sell leaves the position open.
      let openCount = state.committedPositionCount();
      for (const o of orders) {
        if (o.side !== 'sell') continue;
        const pos = state.positions.get(o.mint);
        if (pos !== undefined && o.token_amount === pos.token_amount.toString()) openCount--;
      }

      for (const mint of touched) {
        if (orders.length >= state.hello.caps.max_orders_per_batch) break;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        const t = tapes.get(mint);
        if (t === undefined) continue;
        const rqSol = Number(curve.real_quote_reserves) / SOL;
        if (rqSol < p.minRqSol || rqSol > p.maxRqSol) continue;
        const h = held.get(mint);
        if (h !== undefined && !h.isProbe) {
          // Pyramid add: the price sits above the last buy and fresh
          // buying is still flowing in.
          if (h.slices >= p.maxSlices) continue;
          if (pendingBuy(mint, state) || pendingSell(mint, state)) continue;
          const priceNow = t.trades.length > 0 ? t.trades[t.trades.length - 1]!.price : 0;
          if (priceNow <= 0 || h.lastBuyPrice <= 0) continue;
          if (priceNow < h.lastBuyPrice * (1 + p.pyramidRise)) continue;
          const flow = flowStats(t, p.pyramidWindow);
          if (flow.netSol < p.pyramidMinNetSol) continue;
          const spend = stakeFor(state, mint, rqSol);
          if (spend < 50_000_000n) continue;
          if (state.freeCashLamports() < spend + 200_000_000n) continue;
          orders.push({ side: 'buy', mint, quote_lamports: spend.toString(), max_slippage_bps: p.buySlipBps });
          continue;
        }
        // Fresh entry.
        if (openCount >= state.hello.caps.max_open_positions) continue;
        if (held.has(mint) || pendingBuy(mint, state)) continue;
        if (t.trades.length < p.minTrades) continue;
        if (slot - t.refSlot < p.minAgeSlots) continue;
        if (t.entries >= p.maxEntriesPerMint) continue;
        if (t.lastExitSlot >= 0 && slot - t.lastExitSlot < p.reenterCooldownSlots) continue;
        if (t.refPrice <= 0) continue;
        // The first pump: the peak ran at least minPeakX from the reference.
        if (t.peak < t.refPrice * p.minPeakX) continue;
        const priceNow = t.trades[t.trades.length - 1]!.price;
        // The dump: the price gave back most of the peak but holds above
        // the reference price.
        if (priceNow > t.peak * p.dip) continue;
        if (priceNow < t.refPrice * p.floorX) continue;
        // The recovery: fresh buying over the flow window, from several
        // distinct buyers, with the price climbing again.
        const flow = flowStats(t, p.flowWindow);
        if (flow.buys < p.minBuys || flow.buyers < p.minBuyers || flow.netSol < p.minNetSol) continue;
        if (flow.firstPrice <= 0 || flow.lastPrice < flow.firstPrice * (1 + p.minRise)) continue;
        const spend = stakeFor(state, mint, rqSol);
        if (spend < 50_000_000n) continue;
        if (state.freeCashLamports() < spend + 200_000_000n) continue;
        // A natural entry supersedes a stale probe flag (e.g. a probe buy
        // that was rejected and never filled): the fill must be treated
        // as a natural position, with staged exits and pyramid adds.
        probeOpen.delete(mint);
        openCount++;
        orders.push({ side: 'buy', mint, quote_lamports: spend.toString(), max_slippage_bps: p.buySlipBps });
      }

      // Coverage probe: the run needs round trips on at least 20 coins.
      // Last-resort insurance only: past ~30000 slots (about 2 hours at
      // the dev window's pace, about 3.3 hours at 0.4 s/slot) and still
      // short of 20 closed-or-held coins, the bot buys 0.02 SOL of the
      // and never probed, at most 20 probes a run, and sells it whole at 1%
      // profit, at 3% loss, or after 1200 slots, whichever comes first.
      // Natural entries should cover the guardrail on their own; this only
      // rescues a dry window.
      const elapsed = slot - startSlot;
      if (
        elapsed >= 30000 &&
        closedCoins.size + held.size < 20 &&
        probesSent < 20 &&
        openCount < state.hello.caps.max_open_positions &&
        slot - lastProbeSlot >= 1000 &&
        orders.length < state.hello.caps.max_orders_per_batch
      ) {
        let bestMint: Pubkey | null = null;
        let bestTrades = 0;
        for (const [mint, t] of tapes) {
          if (held.has(mint) || probed.has(mint) || pendingBuy(mint, state)) continue;
          const curve = state.curves.get(mint);
          if (curve === undefined || curve.complete) continue;
          const rqSol = Number(curve.real_quote_reserves) / SOL;
          if (rqSol < p.minRqSol || rqSol > p.maxRqSol) continue;
          if (t.totalTrades > bestTrades) {
            bestTrades = t.totalTrades;
            bestMint = mint;
          }
        }
        if (bestMint !== null) {
          const cap = state.maxBuyLamports(bestMint);
          let spend = BigInt(Math.round(p.probeSol * SOL));
          if (spend > cap) spend = cap;
          if (spend >= 10_000_000n && state.freeCashLamports() >= spend + 200_000_000n) {
            probed.add(bestMint);
            probeOpen.add(bestMint);
            lastProbeSlot = slot;
            probesSent++;
            orders.push({ side: 'buy', mint: bestMint, quote_lamports: spend.toString(), max_slippage_bps: p.buySlipBps });
          }
        }
      }

      return orders;
    },

    onDone(_state: BotState): void {
      // Nothing to flush: the harness flattens the account itself.
    },
  };
}

export function main(): Promise<void> {
  return runBot(createStrategy(DEFAULT_PARAMS)).then(() => undefined);
}
