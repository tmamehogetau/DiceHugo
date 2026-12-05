import assert from "node:assert/strict";
import test from "node:test";

import {
  applyAction,
  buildDeck,
  buildMutationDeck,
  createGame,
  evaluatePlay,
  rankDice,
} from "../src/index.js";
import type { Card, DiceFaces, GameState, MutationCode } from "../src/index.js";

const DECK = buildDeck();
const byId = (id: string): Card => {
  const card = DECK.find((c) => c.id === id);
  if (!card) throw new Error(`no card ${id}`);
  return card;
};
const mutation = (code: MutationCode): Card => ({
  id: `mut-${code}`,
  kind: "mutation",
  code,
});

function strengthOf(cards: Card[], roller: (faces: DiceFaces) => number = () => 3) {
  const result = evaluatePlay(cards, roller);
  if (!result.ok) throw new Error(`unexpected error: ${result.error}`);
  return result.strength;
}

function errorOf(cards: Card[], roller: (faces: DiceFaces) => number = () => 3) {
  const result = evaluatePlay(cards, roller);
  if (result.ok) throw new Error("expected an error");
  return result.error;
}

function gameWith(hands: Card[][], seed = 7): GameState {
  const state = createGame({
    seed,
    players: hands.map((_, seat) => ({ id: `p${seat}`, name: `P${seat}` })),
  });
  state.players.forEach((player, seat) => {
    player.hand = (hands[seat] ?? []).map((card) => ({ ...card }));
  });
  state.field = null;
  state.idleSincePlay = 0;
  state.turnSeat = 0;
  state.leaderSeat = 0;
  state.log = [];
  return state;
}

// ---------------------------------------------------------------- カード構成

test("山札は58枚で、内訳が仕様どおり", () => {
  const deck = buildDeck();
  assert.equal(deck.length, 58);
  const count = (pred: (c: Card) => boolean) => deck.filter(pred).length;
  assert.equal(count((c) => c.kind === "number"), 24);
  assert.equal(count((c) => c.kind === "number" && c.value === 3), 5);
  assert.equal(count((c) => c.kind === "number" && c.value === 8), 1);
  assert.equal(count((c) => c.kind === "dice"), 32);
  assert.equal(count((c) => c.kind === "dice" && c.faces === 6), 10);
  assert.equal(count((c) => c.kind === "dice" && c.faces === 20), 4);
  assert.equal(count((c) => c.kind === "joker"), 2);
  assert.equal(buildMutationDeck().length, 10);
});

test("6人戦は8枚ずつ配って山札が10枚残る", () => {
  const state = createGame({
    seed: 1,
    players: Array.from({ length: 6 }, (_, i) => ({ id: `p${i}`, name: `P${i}` })),
  });
  assert.equal(state.players.every((p) => p.hand.length === 8), true);
  assert.equal(state.deck.length, 58 - 48);
});

test("同じシードなら同じ配り方になる", () => {
  const a = createGame({ seed: 42, players: [{ id: "a", name: "A" }, { id: "b", name: "B" }] });
  const b = createGame({ seed: 42, players: [{ id: "a", name: "A" }, { id: "b", name: "B" }] });
  assert.deepEqual(
    a.players.map((p) => p.hand.map((c) => c.id)),
    b.players.map((p) => p.hand.map((c) => c.id)),
  );
});

// ---------------------------------------------------------------- 強さの計算

test("同じ数字を2枚出すと数字×枚数になり、8ならターンオーバー", () => {
  const s = strengthOf([byId("n4-1"), byId("n4-2")]);
  assert.equal(s.value, 8);
  assert.equal(s.turnover, true);
  assert.equal(s.weight, 2);
});

test("数字ジョーカーは3〜9と組み合わせると枚数が1枚増える", () => {
  const s = strengthOf([byId("n3-1"), byId("joker-number")]);
  assert.equal(s.value, 6);
  assert.equal(errorOf([byId("n10-1"), byId("joker-number")]), "numberJokerRange");
});

test("ジョーカー単体は敗退扱いの強さ0になる", () => {
  const s = strengthOf([byId("joker-number")]);
  assert.equal(s.jokerOnly, true);
  assert.equal(s.value, 0);
});

test("ダイスカードは複数枚でも1回しか振らず、出目×枚数", () => {
  let rolls = 0;
  const s = strengthOf([byId("d6-1"), byId("d6-2"), byId("d6-3")], () => {
    rolls += 1;
    return 4;
  });
  assert.equal(rolls, 1);
  assert.equal(s.value, 12);
});

test("ダイスジョーカーはダイスカードと組めて、D20とは組めない", () => {
  const s = strengthOf([byId("d8-1"), byId("joker-dice")], () => 5);
  assert.equal(s.value, 10);
  assert.equal(errorOf([byId("d20-1"), byId("joker-dice")]), "diceJokerRange");
});

test("同種でないカードの混在は拒否する", () => {
  assert.equal(errorOf([byId("n4-1"), byId("n5-1")]), "inconsistentNumber");
  assert.equal(errorOf([byId("d4-1"), byId("d6-1")]), "inconsistentDice");
  assert.equal(errorOf([byId("n4-1"), byId("d4-1")]), "mixed");
});

// ---------------------------------------------------------------- 突然変異の強さ

test("D6×3は出目×3、D6と併用すると出目×4", () => {
  assert.equal(strengthOf([mutation("mD6x3")], () => 5).value, 15);
  assert.equal(strengthOf([mutation("mD6x3"), byId("d6-1")], () => 5).value, 20);
});

test("D8×2は出目×2、D12+3は出目×2+3", () => {
  assert.equal(strengthOf([mutation("mD8x2")], () => 4).value, 8);
  assert.equal(strengthOf([mutation("mD12p3"), byId("d12-1")], () => 5).value, 13);
  assert.equal(strengthOf([mutation("mD12p3")], () => 5).value, 8);
});

test("D20&D6は2個振って合計、他のカードとは併用できない", () => {
  const s = strengthOf([mutation("mD20D6")], (faces) => (faces === 20 ? 13 : 4));
  assert.equal(s.value, 17);
  assert.equal(s.dice.length, 2);
  assert.equal(errorOf([mutation("mD20D6"), byId("d6-1")]), "mutationAloneOnly");
});

test("数字系突然変異: 13は単体、3は3と併用できる", () => {
  assert.equal(strengthOf([mutation("m13")]).value, 13);
  assert.equal(errorOf([mutation("m13"), byId("n11-1")]), "inconsistentNumber");
  assert.equal(strengthOf([mutation("m3"), byId("n3-1")]).value, 6);
});

// ---------------------------------------------------------------- 判定

test("敗退すると出したカードを捨てて枚数分引く", () => {
  const state = gameWith([
    [byId("n5-1"), byId("n9-1"), byId("n11-1")],
    [byId("n4-1"), byId("n4-2"), byId("n6-1")],
    [byId("n3-1"), byId("n3-2"), byId("n6-2")],
  ]);
  let s = applyAction(state, { type: "play", seat: 0, cardIds: ["n5-1"] });
  assert.equal(s.field?.value, 5);
  assert.equal(s.turnSeat, 1);

  const deckBefore = s.deck.length;
  s = applyAction(s, { type: "play", seat: 1, cardIds: ["n4-1"] });
  const log = s.log.at(-1);
  assert.equal(log?.type === "play" && log.result, "defeat");
  assert.equal(s.field?.value, 5);
  assert.equal(s.players[1]?.hand.length, 3);
  assert.equal(s.deck.length, deckBefore - 1);
});

test("ターンオーバー中は小さい数字が制圧になり、8以上は敗退になる", () => {
  const state = gameWith([
    [byId("n5-1"), byId("n10-1")],
    [byId("n6-1"), byId("n4-1"), byId("n4-2")],
    [byId("n3-1"), byId("n3-2")],
  ]);
  state.field = { value: 8, ownerSeat: 0, turnover: true, cards: [], dice: [] };
  state.turnSeat = 1;

  const s = applyAction(state, { type: "play", seat: 1, cardIds: ["n6-1"] });
  assert.equal(s.field?.value, 6);
  assert.equal(s.field?.turnover, true);

  const t = applyAction(state, { type: "play", seat: 1, cardIds: ["n4-1", "n4-2"] });
  assert.equal(t.field?.value, 8);
  const last = t.log.at(-1);
  assert.equal(last?.type === "play" && last.result, "defeat");
});

test("全員がパスすると場が流れて最後に出した人が親になる", () => {
  const state = gameWith([
    [byId("n5-1"), byId("n9-1")],
    [byId("n4-1"), byId("n6-1")],
    [byId("n4-2"), byId("n7-1")],
  ]);
  let s = applyAction(state, { type: "play", seat: 0, cardIds: ["n5-1"] });
  s = applyAction(s, { type: "pass", seat: 1 });
  s = applyAction(s, { type: "pass", seat: 2 });
  assert.equal(s.field, null);
  assert.equal(s.turnSeat, 0);
  assert.equal(s.log.at(-1)?.type, "flow");
});

test("誰も場札を超えられずに一周したら場が流れる", () => {
  const state = gameWith([
    [byId("n7-1"), byId("n9-1"), byId("n11-1")],
    [byId("n3-1"), byId("n3-2"), byId("n6-1")],
    [byId("n4-1"), byId("n4-2"), byId("n6-2")],
  ]);

  // 0 が 7 で制圧
  let s = applyAction(state, { type: "play", seat: 0, cardIds: ["n7-1"] });
  assert.equal(s.field?.value, 7);

  // 1 は 3 で敗退。まだ他の全員ぶんが残っているので場は 7 のまま
  s = applyAction(s, { type: "play", seat: 1, cardIds: ["n3-1"] });
  assert.equal(s.field?.value, 7);

  // 2 も 4 で敗退。他の全員が更新できなかったので、場が流れて 0 が親に戻る
  s = applyAction(s, { type: "play", seat: 2, cardIds: ["n4-1"] });
  assert.equal(s.field, null);
  assert.equal(s.turnSeat, 0);
  assert.equal(s.log.at(-1)?.type, "flow");
});

test("他の全員が更新しきるまでは場が流れない", () => {
  const state = gameWith([
    [byId("n5-1"), byId("n9-1")],
    [byId("n4-1"), byId("n4-2")],
    [byId("n3-1"), byId("n3-2")],
    [byId("n6-1"), byId("n6-2")],
  ]);

  let s = applyAction(state, { type: "play", seat: 0, cardIds: ["n5-1"] });
  s = applyAction(s, { type: "pass", seat: 1 });
  s = applyAction(s, { type: "pass", seat: 2 });
  // 4人なので、まだ 1 人ぶん残っている
  assert.equal(s.field?.value, 5);
  assert.equal(s.turnSeat, 3);

  s = applyAction(s, { type: "pass", seat: 3 });
  assert.equal(s.field, null);
  assert.equal(s.turnSeat, 0);
});

test("親が上がったあとは、残った全員が更新しないと場が流れない", () => {
  const state = gameWith([
    [byId("n9-1")],
    [byId("n4-1"), byId("n4-2")],
    [byId("n3-1"), byId("n3-2")],
  ]);

  // 0 が最後の1枚で 9 を制圧して上がる
  let s = applyAction(state, { type: "play", seat: 0, cardIds: ["n9-1"] });
  assert.equal(s.players[0]?.rank, 1);
  assert.equal(s.field?.value, 9);
  assert.equal(s.turnSeat, 1);

  s = applyAction(s, { type: "play", seat: 1, cardIds: ["n4-1"] });
  assert.equal(s.field?.value, 9);

  // 親はもう手札にいないので、残り全員（2人）が失敗して初めて流れる
  s = applyAction(s, { type: "play", seat: 2, cardIds: ["n3-1"] });
  assert.equal(s.field, null);
  assert.equal(s.turnSeat, 1);
});

test("場札がないときにパスはできない", () => {
  const state = gameWith([[byId("n5-1")], [byId("n4-1")]]);
  assert.throws(() => applyAction(state, { type: "pass", seat: 0 }), /場札がない/);
});

test("ダイスは出してから振る。置いた時点では判定しない", () => {
  const state = gameWith([
    [byId("d6-1"), byId("n5-1")],
    [byId("n4-1"), byId("n6-1")],
  ]);

  let s = applyAction(state, { type: "play", seat: 0, cardIds: ["d6-1"] });
  assert.equal(s.pendingRoll?.seat, 0);
  assert.equal(s.field, null);
  assert.equal(s.turnSeat, 0);
  assert.equal(s.players[0]?.hand.length, 1);
  assert.equal(s.log.at(-1)?.type, "place");
  assert.throws(() => applyAction(s, { type: "pass", seat: 0 }), /ダイスを振って/);
  assert.throws(() => applyAction(s, { type: "roll", seat: 1 }), /振る番ではありません/);

  s = applyAction(s, { type: "roll", seat: 0 });
  assert.equal(s.pendingRoll, null);
  assert.ok((s.field?.value ?? 0) >= 1);
  assert.equal(s.turnSeat, 1);
});

test("手札を出し切ると順位カードを取り、残り1人が最後のカードを取る", () => {
  const state = gameWith([
    [byId("n9-1")],
    [byId("n4-1"), byId("n5-1")],
  ]);
  state.field = { value: 3, ownerSeat: 1, turnover: false, cards: [], dice: [] };

  const s = applyAction(state, { type: "play", seat: 0, cardIds: ["n9-1"] });
  assert.equal(s.players[0]?.rank, 1);
  assert.equal(s.players[1]?.rank, 2);
  assert.equal(s.phase, "roundEnd");
});

// ---------------------------------------------------------------- 得点

test("順位カードのダイスは仕様どおり", () => {
  const die = (rank: number, round: number) => {
    const spec = rankDice(rank, round);
    return spec?.kind === "die" ? spec.faces : spec?.kind === "fixed" ? `fixed${spec.points}` : null;
  };
  assert.equal(die(1, 1), 12);
  assert.equal(die(1, 3), 20);
  assert.equal(die(4, 1), 4);
  assert.equal(die(5, 1), "fixed1");
  assert.equal(die(5, 3), 4);
  assert.equal(die(6, 1), null);
});

test("ラウンド終了時に順位カードの出目が得点になる", () => {
  const state = gameWith([
    [byId("n9-1")],
    [byId("n4-1")],
  ]);
  state.field = { value: 3, ownerSeat: 1, turnover: false, cards: [], dice: [] };
  const s = applyAction(state, { type: "play", seat: 0, cardIds: ["n9-1"] });
  const result = s.rounds[0];
  assert.ok(result);
  const first = result.players.find((p) => p.seat === 0);
  const second = result.players.find((p) => p.seat === 1);
  assert.equal(first?.rank, 1);
  assert.ok((first?.roll ?? 0) >= 1 && (first?.roll ?? 0) <= 12);
  assert.equal(first?.points, first?.roll);
  assert.equal(second?.rank, 2);
  assert.ok((second?.roll ?? 0) >= 1 && (second?.roll ?? 0) <= 8);
});

// ---------------------------------------------------------------- 突然変異の配布

test("トップと3点以上差がある人だけが突然変異カードを引ける", () => {
  const state = createGame({
    seed: 3,
    players: [{ id: "a", name: "A" }, { id: "b", name: "B" }, { id: "c", name: "C" }],
  });
  state.players[0]!.score = 10;
  state.players[1]!.score = 6;
  state.players[2]!.score = 11;
  state.round = 1;
  state.phase = "roundEnd";

  let s = applyAction(state, { type: "nextRound" });
  assert.equal(s.round, 2);
  assert.deepEqual(s.pendingMutations, [1]);
  assert.equal(s.phase, "mutation");
  assert.equal(s.players.every((p) => p.hand.length === 8), true);

  assert.throws(() => applyAction(s, { type: "mutationChoice", seat: 0, take: true }), /突然変異/);

  s = applyAction(s, { type: "mutationChoice", seat: 1, take: true });
  assert.equal(s.players[1]?.hand.length, 9);
  assert.equal(s.phase, "play");
  assert.equal(s.turnSeat, 2);
});

// ---------------------------------------------------------------- 通し

test("ランダムに3ラウンド遊んでも破綻しない", () => {
  let seed = 11;
  let pickState = 20261128;
  for (let game = 0; game < 5; game++) {
    seed += 1;
    let s = createGame({
      seed,
      players: Array.from({ length: 4 }, (_, i) => ({ id: `p${i}`, name: `P${i}` })),
    });
    let guard = 0;
    while (s.phase !== "gameEnd") {
      guard += 1;
      if (guard > 5000) throw new Error("game did not finish");
      if (s.phase === "roundEnd") {
        s = applyAction(s, { type: "nextRound" });
        continue;
      }
      if (s.phase === "mutation") {
        const seat = s.pendingMutations[0]!;
        s = applyAction(s, { type: "mutationChoice", seat, take: guard % 2 === 0 });
        continue;
      }
      if (s.awaiting) {
        const seat = s.awaiting.seat;
        const player = s.players[seat]!;
        if (s.awaiting.type === "mutation10") {
          s = applyAction(s, { type: "mutation10", seat, cardId: player.hand[0]!.id });
        } else {
          const target = s.players.find((p) => p.seat !== seat && p.hand.length > 0)!;
          s = applyAction(s, {
            type: "mutation7",
            seat,
            targetSeat: target.seat,
            cardId: player.hand[0]!.id,
          });
        }
        continue;
      }

      if (s.pendingRoll) {
        s = applyAction(s, { type: "roll", seat: s.pendingRoll.seat });
        continue;
      }

      const seat = s.turnSeat;
      const player = s.players[seat]!;
      pickState = (Math.imul(pickState, 1664525) + 1013904223) >>> 0;
      const roughValue = (card: Card): number | null => {
        if (card.kind === "number") return card.value;
        if (card.kind === "dice") return card.faces;
        if (card.kind === "mutation") return 12;
        return null;
      };
      const options = player.hand
        .map((card) => ({ card, value: roughValue(card) }))
        .filter((entry): entry is { card: Card; value: number } => entry.value !== null)
        .sort((a, b) => a.value - b.value);

      const field = s.field;
      if (field) {
        const canWin = field.turnover
          ? options.some((o) => o.value < field.value)
          : options.some((o) => o.value > field.value);
        if (!canWin || pickState % 7 === 0) {
          s = applyAction(s, { type: "pass", seat });
          continue;
        }
      }

      const choice = field?.turnover
        ? (options.find((o) => o.value < field.value) ?? options[0])
        : options.at(-1);
      const cardId = choice?.card.id ?? player.hand[0]!.id;
      s = applyAction(s, { type: "play", seat, cardIds: [cardId] });
    }
    assert.ok(s.winnerSeats.length >= 1);
    assert.equal(s.rounds.length, 3);
    for (const player of s.players) {
      assert.ok(Number.isFinite(player.score));
    }
  }
});
