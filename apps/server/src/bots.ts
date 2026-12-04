import type { Action, Card, GameState, PlayerState } from "@dicehugo/engine";

/** ダイスの期待値の代わりに使う目安。大きいほど強い。 */
function roughValue(card: Card): number {
  switch (card.kind) {
    case "number":
      return card.value;
    case "dice":
      return Math.ceil(card.faces / 2);
    case "mutation":
      switch (card.code) {
        case "m1":
          return 1;
        case "m3":
          return 3;
        case "m6":
          return 6;
        case "m7":
          return 7;
        case "m10":
          return 10;
        case "m13":
          return 13;
        case "mD6x3":
          return 10;
        case "mD8x2":
          return 9;
        case "mD12p3":
          return 10;
        case "mD20D6":
          return 13;
      }
      return 10;
    case "joker":
      return 0;
  }
}

function activePlayers(state: GameState): PlayerState[] {
  return state.players.filter((player) => player.hand.length > 0);
}

/**
 * ボットの手。強さの目安で「勝てる一番弱いカード」を出し、勝てないならパスする。
 * 複数枚出しはしない（v1 の割り切り）。
 */
export function chooseAction(state: GameState, seat: number): Action | null {
  const player = state.players[seat];
  if (!player) return null;

  if (state.phase === "mutation") {
    if (state.pendingMutations.includes(seat)) return { type: "mutationChoice", seat, take: true };
    return null;
  }

  if (state.pendingRoll) {
    if (state.pendingRoll.seat !== seat) return null;
    return { type: "roll", seat };
  }

  if (state.awaiting) {
    if (state.awaiting.seat !== seat) return null;
    const cards = [...player.hand].sort((a, b) => roughValue(b) - roughValue(a));
    const worst = cards[0];
    if (!worst) return null;
    if (state.awaiting.type === "mutation10") {
      return { type: "mutation10", seat, cardId: worst.id };
    }
    const targets = state.players
      .filter((other) => other.seat !== seat && other.hand.length > 0)
      .sort((a, b) => b.score - a.score);
    const target = targets[0];
    if (!target) {
      // 渡せる相手がいなければ捨てる扱いにする
      return { type: "mutation10", seat, cardId: worst.id };
    }
    return { type: "mutation7", seat, targetSeat: target.seat, cardId: worst.id };
  }

  if (state.phase !== "play" || state.turnSeat !== seat) return null;

  const hand = player.hand;
  if (hand.length === 0) return null;
  const field = state.field;

  // ジョーカーは単体で出すと必ず敗退するので、他に候補があるうちは出さない
  const nonJokers = hand.filter((card) => card.kind !== "joker");
  const candidates = nonJokers.length > 0 ? nonJokers : hand;

  if (!field) {
    // 親。弱いカードから流していく。
    const sorted = [...candidates].sort((a, b) => roughValue(a) - roughValue(b));
    const pick = sorted[0];
    return pick ? { type: "play", seat, cardIds: [pick.id] } : null;
  }

  const sorted = [...candidates].sort((a, b) => roughValue(a) - roughValue(b));
  const pick = field.turnover
    ? sorted.find((card) => roughValue(card) < field.value)
    : sorted.find((card) => roughValue(card) > field.value);

  if (pick) return { type: "play", seat, cardIds: [pick.id] };

  // ジョーカーしか残っていないなら、出して敗退するしかない
  const joker = hand.find((card) => card.kind === "joker");
  if (joker && hand.length === 1) return { type: "play", seat, cardIds: [joker.id] };

  if (activePlayers(state).length >= 2) return { type: "pass", seat };
  return null;
}
