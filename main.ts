// Tetesan: a pullback-in-uptrend paper bot for the pump.fun bonding-curve
// replay (agent-fun/replay/v2). The grader runs `node /bot/main.ts`; the
// strategy lives in strategy.ts and the SDK shim is the kit's
// sdk/ts/makefun-bot.ts, vendored byte for byte under vendor/.

import { main } from './strategy.ts';

await main();
