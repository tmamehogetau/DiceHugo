// ボット4人で3ラウンドを最後まで回し、破綻しないことと得点の出方を見る。
// 使い方: npm run build && node apps/server/scripts/simulate.mjs [seed]

import { applyAction, createGame } from "@dicehugo/engine";
import { chooseAction } from "../dist/bots.js";

const seed = Number(process.argv[2] ?? 20261128);
const names = ["アオ", "イソ", "ウミ", "エビ", "オニ", "カイ"];

let state = createGame({
  seed,
  players: names.slice(0, 4).map((name, i) => ({ id: `p${i}`, name })),
});

const seatForPhase = (s) => {
  if (s.phase === "mutation") return s.pendingMutations[0] ?? null;
  if (s.awaiting) return s.awaiting.seat;
  if (s.phase === "play") return s.turnSeat;
  return null;
};

let guard = 0;
while (state.phase !== "gameEnd") {
  guard += 1;
  if (guard > 20000) throw new Error("game did not finish");

  if (state.phase === "roundEnd") {
    const last = state.rounds.at(-1);
    console.log(`ラウンド${last.round} 終了`);
    for (const p of last.players) {
      const player = state.players[p.seat];
      console.log(`  ${player.name}: ${p.rank}位 / ${p.roll === null ? "固定" : `ダイス${p.roll}`} → ${p.points}点 (累計 ${player.score})`);
    }
    state = applyAction(state, { type: "nextRound" });
    continue;
  }

  const seat = seatForPhase(state);
  if (seat === null) throw new Error(`no seat for phase ${state.phase}`);
  const action = chooseAction(state, seat);
  if (!action) throw new Error(`bot has no action in ${state.phase} (seat ${seat})`);

  if (action.type === "play") {
    const cards = state.players[seat].hand.filter((c) => action.cardIds.includes(c.id));
    const label = cards.map((c) => (c.kind === "number" ? c.value : c.kind === "dice" ? `D${c.faces}` : c.kind === "joker" ? "ジョーカー" : c.code)).join("+");
    console.log(`R${state.round} ${state.players[seat].name}: ${label} を出す`);
  }
  state = applyAction(state, action);
}

console.log("\n最終結果");
for (const player of state.players) {
  console.log(`  ${player.name}: ${player.score}点`);
}
console.log(`勝者: ${state.winnerSeats.map((s) => state.players[s].name).join(", ")}`);
console.log(`手番解決回数: ${guard}`);
