import {
  buildDeck,
  buildMutationDeck,
  describePlay,
  maxRank,
  needsRoll,
  rankDice,
  resolvePlay,
} from "./cards.js";
import type { Card, DiceFaces, MutationCard, PlayStrength } from "./cards.js";
import { nextInt, shuffleInPlace } from "./random.js";
import { GameError } from "./types.js";
import type { Action, GameState, PlayerState, RoundPlayerResult } from "./types.js";

export const HAND_SIZE = 8;
export const TOTAL_ROUNDS = 3;

export interface CreateGameOptions {
  seed: number;
  players: Array<{ id: string; name: string }>;
}

export function createGame(options: CreateGameOptions): GameState {
  const { seed, players } = options;
  if (players.length < 2 || players.length > 6) {
    throw new GameError("playerCount", "2〜6人で遊べます");
  }
  const ids = new Set(players.map((p) => p.id));
  if (ids.size !== players.length) throw new GameError("duplicatePlayer", "プレイヤーIDが重複しています");

  const state: GameState = {
    seed: seed >>> 0,
    rng: seed >>> 0,
    version: 0,
    players: players.map((p, seat) => ({
      id: p.id,
      name: p.name,
      seat,
      hand: [],
      score: 0,
      rank: null,
      finishedAt: null,
    })),
    round: 0,
    phase: "play",
    turnSeat: 0,
    leaderSeat: 0,
    field: null,
    pendingRoll: null,
    idleSincePlay: 0,
    deck: [],
    discard: [],
    mutationDeck: [],
    pendingMutations: [],
    awaiting: null,
    log: [],
    rounds: [],
    winnerSeats: [],
  };

  startRound(state, 1);
  return state;
}

export function applyAction(state: GameState, action: Action): GameState {
  const s: GameState = structuredClone(state);
  switch (action.type) {
    case "play":
      playCards(s, action.seat, action.cardIds);
      break;
    case "roll":
      rollPending(s, action.seat);
      break;
    case "pass":
      passTurn(s, action.seat);
      break;
    case "mutationChoice":
      chooseMutation(s, action.seat, action.take);
      break;
    case "mutation7":
      resolveMutation7(s, action.seat, action.targetSeat, action.cardId);
      break;
    case "mutation10":
      resolveMutation10(s, action.seat, action.cardId);
      break;
    case "nextRound":
      advanceRound(s);
      break;
  }
  s.version += 1;
  return s;
}

// ---------------------------------------------------------------- ラウンド進行

function startRound(s: GameState, round: number): void {
  s.round = round;
  s.phase = "play";
  s.deck = shuffleInPlace(buildDeck(), s);
  s.discard = [];
  s.mutationDeck = shuffleInPlace(buildMutationDeck(), s);
  s.field = null;
  s.pendingRoll = null;
  s.idleSincePlay = 0;
  s.awaiting = null;
  s.pendingMutations = [];

  for (const player of s.players) {
    player.hand = [];
    player.rank = null;
    player.finishedAt = null;
  }
  for (let i = 0; i < HAND_SIZE; i++) {
    for (const player of s.players) {
      const card = drawOne(s);
      if (card) player.hand.push(card);
    }
  }

  const leaderSeat = round === 1 ? nextInt(s, s.players.length) : topScoreSeat(s);
  s.leaderSeat = leaderSeat;
  s.turnSeat = leaderSeat;
  s.log.push({ type: "roundStart", round, leaderSeat });

  const top = Math.max(...s.players.map((p) => p.score));
  const qualifiers = s.players.filter((p) => p.score <= top - 3).map((p) => p.seat);
  if (round >= 2 && qualifiers.length > 0) {
    s.pendingMutations = qualifiers;
    s.phase = "mutation";
  }
}

function advanceRound(s: GameState): void {
  if (s.phase !== "roundEnd") throw new GameError("phase", "ラウンドはまだ終わっていません");
  if (s.round >= TOTAL_ROUNDS) {
    s.phase = "gameEnd";
    const best = Math.max(...s.players.map((p) => p.score));
    s.winnerSeats = s.players.filter((p) => p.score === best).map((p) => p.seat);
    s.log.push({ type: "gameEnd", winnerSeats: s.winnerSeats });
    return;
  }
  startRound(s, s.round + 1);
}

function endRound(s: GameState): void {
  const remaining = s.players.find((p) => p.hand.length > 0);
  if (remaining) {
    takeRank(s, remaining);
  }

  const results: RoundPlayerResult[] = s.players.map((player) => {
    if (player.rank === null) return { seat: player.seat, rank: 0, roll: null, points: 0 };
    const spec = rankDice(player.rank, s.round);
    if (!spec) return { seat: player.seat, rank: player.rank, roll: null, points: 0 };
    if (spec.kind === "fixed") {
      const points = spec.points ?? 0;
      player.score += points;
      return { seat: player.seat, rank: player.rank, roll: null, points };
    }
    const faces = spec.faces ?? 6;
    const roll = rollDie(s, faces);
    player.score += roll;
    return { seat: player.seat, rank: player.rank, roll, points: roll };
  });

  s.rounds.push({ round: s.round, players: results });
  s.log.push({ type: "score", round: s.round, players: results });
  s.phase = "roundEnd";
}

function takeRank(s: GameState, player: PlayerState): void {
  const done = s.players.filter((p) => p.finishedAt !== null).length;
  const order = done + 1;
  player.finishedAt = order;
  player.rank = order <= maxRank(s.players.length) ? order : null;
  s.log.push({ type: "finish", seat: player.seat, rank: player.rank });
}

function finishIfEmpty(s: GameState, player: PlayerState): void {
  if (player.hand.length === 0 && player.finishedAt === null) takeRank(s, player);
}

// ---------------------------------------------------------------- 手番

function playCards(s: GameState, seat: number, cardIds: string[]): void {
  if (s.phase !== "play") throw new GameError("phase", "いまはカードを出せません");
  if (s.awaiting) throw new GameError("awaiting", "先に選択を済ませてください");
  if (s.pendingRoll) throw new GameError("pendingRoll", "先にダイスを振ってください");
  if (s.turnSeat !== seat) throw new GameError("notYourTurn", "手番ではありません");

  const player = playerBySeat(s, seat);
  const cards = pickCards(player, cardIds);
  const described = describePlay(cards);
  if (!described.ok) throw new GameError(described.error, playErrorMessage(described.error));

  const played = new Set(cardIds);
  player.hand = player.hand.filter((card) => !played.has(card.id));

  if (needsRoll(described.descriptor)) {
    // カードは場に置くが、強さは「振る」を押すまで決まらない
    s.pendingRoll = { seat, cards, descriptor: described.descriptor };
    s.log.push({ type: "place", seat, cards });
    return;
  }

  resolvePlayed(
    s,
    player,
    cards,
    resolvePlay(described.descriptor, (faces) => rollDie(s, faces)),
  );
}

function rollPending(s: GameState, seat: number): void {
  if (s.phase !== "play") throw new GameError("phase", "いまは振れません");
  const pending = s.pendingRoll;
  if (!pending) throw new GameError("noPendingRoll", "振るダイスがありません");
  if (pending.seat !== seat) throw new GameError("notYourRoll", "あなたが振る番ではありません");

  const player = playerBySeat(s, seat);
  const strength = resolvePlay(pending.descriptor, (faces) => rollDie(s, faces));
  s.pendingRoll = null;
  resolvePlayed(s, player, pending.cards, strength);
}

function resolvePlayed(s: GameState, player: PlayerState, cards: Card[], strength: PlayStrength): void {
  const seat = player.seat;

  if (strength.jokerOnly) {
    s.discard.push(...cards);
    drawCards(s, player, cards.length);
    noteFieldIdle(s, seat);
    s.log.push({
      type: "play",
      seat,
      cards,
      strength,
      result: "defeat",
      field: s.field?.value ?? null,
      turnover: s.field?.turnover ?? false,
    });
    finishIfEmpty(s, player);
    if (flowIfIdle(s, seat)) return;
    advanceTurn(s);
    return;
  }

  const previous = s.field;
  const conquer =
    previous === null
      ? true
      : previous.turnover
        ? strength.value < previous.value
        : strength.value > previous.value;

  if (conquer) {
    if (previous) s.discard.push(...previous.cards);
    const turnover = (previous?.turnover ?? false) || strength.value === 8;
    s.field = { value: strength.value, ownerSeat: seat, turnover, cards, dice: strength.dice };
    s.idleSincePlay = 0;
    s.log.push({
      type: "play",
      seat,
      cards,
      strength,
      result: "conquer",
      field: strength.value,
      turnover,
    });
    applyMutationEffects(s, player, cards);
  } else {
    s.discard.push(...cards);
    drawCards(s, player, cards.length);
    noteFieldIdle(s, seat);
    s.log.push({
      type: "play",
      seat,
      cards,
      strength,
      result: "defeat",
      field: previous?.value ?? null,
      turnover: previous?.turnover ?? false,
    });
  }

  finishIfEmpty(s, player);
  if (s.awaiting) return;
  if (!conquer && flowIfIdle(s, seat)) return;
  advanceTurn(s);
}

function passTurn(s: GameState, seat: number): void {
  if (s.phase !== "play") throw new GameError("phase", "いまはパスできません");
  if (s.awaiting) throw new GameError("awaiting", "先に選択を済ませてください");
  if (s.pendingRoll) throw new GameError("pendingRoll", "先にダイスを振ってください");
  if (s.turnSeat !== seat) throw new GameError("notYourTurn", "手番ではありません");
  if (!s.field) throw new GameError("cannotPassOnLead", "場札がないときは必ずカードを出します");

  s.log.push({ type: "pass", seat });
  noteFieldIdle(s, seat);
  if (flowIfIdle(s, seat)) return;
  s.turnSeat = nextActiveSeat(s, seat);
}

/**
 * 場札を更新しなかった手番を数える。場札を出した本人の手番は数えない
 * （場が流れるのは「他の全員が場札を更新しなかったとき」なので、本人は対象外）。
 */
function noteFieldIdle(s: GameState, seat: number): void {
  if (!s.field) return;
  if (s.field.ownerSeat === seat) return;
  s.idleSincePlay += 1;
}

/** 他の全員が場札を更新しなかったら場を流す。流したら true。 */
function flowIfIdle(s: GameState, seat: number): boolean {
  const field = s.field;
  if (!field) return false;
  const owner = playerBySeat(s, field.ownerSeat);
  const ownerActive = owner.hand.length > 0;
  const activeCount = s.players.filter((p) => p.hand.length > 0).length;
  const needed = ownerActive ? activeCount - 1 : activeCount;
  if (s.idleSincePlay < needed) return false;

  s.discard.push(...field.cards);
  s.field = null;
  s.idleSincePlay = 0;
  s.turnSeat = ownerActive ? field.ownerSeat : nextActiveSeat(s, seat);
  s.log.push({ type: "flow", leaderSeat: s.turnSeat });
  return true;
}

function advanceTurn(s: GameState): void {
  const activeCount = s.players.filter((p) => p.hand.length > 0).length;
  if (activeCount <= 1) {
    endRound(s);
    return;
  }
  s.turnSeat = nextActiveSeat(s, s.turnSeat);
}

function nextActiveSeat(s: GameState, from: number): number {
  const count = s.players.length;
  for (let i = 1; i <= count; i++) {
    const seat = (from + i) % count;
    const player = s.players[seat];
    if (player && player.hand.length > 0) return seat;
  }
  return from;
}

// ---------------------------------------------------------------- 突然変異

function chooseMutation(s: GameState, seat: number, take: boolean): void {
  if (s.phase !== "mutation") throw new GameError("phase", "いまは突然変異カードを選べません");
  const index = s.pendingMutations.indexOf(seat);
  if (index < 0) throw new GameError("notPending", "この席は突然変異カードを引けません");
  s.pendingMutations.splice(index, 1);

  if (take) {
    const card = s.mutationDeck.pop();
    if (card && card.kind === "mutation") {
      playerBySeat(s, seat).hand.push(card);
      s.log.push({ type: "mutation", seat, code: card.code });
    }
  }

  if (s.pendingMutations.length === 0) {
    s.phase = "play";
    s.turnSeat = s.leaderSeat;
  }
}

function applyMutationEffects(s: GameState, player: PlayerState, cards: Card[]): void {
  const mutations = cards.filter((card): card is MutationCard => card.kind === "mutation");
  for (const mutation of mutations) {
    switch (mutation.code) {
      case "m1":
        if (player.hand.length === 0) {
          player.score += 5;
          s.log.push({ type: "mutation", seat: player.seat, code: "m1" });
        }
        break;
      case "m3":
        player.score += 2;
        s.log.push({ type: "mutation", seat: player.seat, code: "m3" });
        break;
      case "m6":
        for (const other of s.players) {
          if (other.seat !== player.seat && other.hand.length > 0) drawCards(s, other, 1);
        }
        s.log.push({ type: "mutation", seat: player.seat, code: "m6" });
        break;
      case "m7": {
        const hasTarget = s.players.some((p) => p.seat !== player.seat && p.hand.length > 0);
        if (hasTarget && player.hand.length > 0) s.awaiting = { type: "mutation7", seat: player.seat };
        break;
      }
      case "m10":
        if (player.hand.length > 0) s.awaiting = { type: "mutation10", seat: player.seat };
        break;
      default:
        break;
    }
  }
}

function resolveMutation7(s: GameState, seat: number, targetSeat: number, cardId: string): void {
  if (s.awaiting?.type !== "mutation7" || s.awaiting.seat !== seat) {
    throw new GameError("awaiting", "いまはこの選択ではありません");
  }
  if (targetSeat === seat) throw new GameError("invalidTarget", "自分には渡せません");
  const player = playerBySeat(s, seat);
  const target = playerBySeat(s, targetSeat);
  if (target.hand.length === 0) throw new GameError("invalidTarget", "そのプレイヤーは上がっています");
  const card = player.hand.find((c) => c.id === cardId);
  if (!card) throw new GameError("cardNotFound", "そのカードは手札にありません");

  player.hand = player.hand.filter((c) => c.id !== cardId);
  target.hand.push(card);
  s.awaiting = null;
  finishIfEmpty(s, player);
  advanceTurn(s);
}

function resolveMutation10(s: GameState, seat: number, cardId: string): void {
  if (s.awaiting?.type !== "mutation10" || s.awaiting.seat !== seat) {
    throw new GameError("awaiting", "いまはこの選択ではありません");
  }
  const player = playerBySeat(s, seat);
  const card = player.hand.find((c) => c.id === cardId);
  if (!card) throw new GameError("cardNotFound", "そのカードは手札にありません");
  player.hand = player.hand.filter((c) => c.id !== cardId);
  s.discard.push(card);
  s.awaiting = null;
  finishIfEmpty(s, player);
  advanceTurn(s);
}

// ---------------------------------------------------------------- 補助

function playerBySeat(s: GameState, seat: number): PlayerState {
  const player = s.players[seat];
  if (!player || player.seat !== seat) throw new GameError("unknownSeat", "その席は存在しません");
  return player;
}

function pickCards(player: PlayerState, cardIds: string[]): Card[] {
  if (cardIds.length === 0) throw new GameError("empty", "カードを選んでください");
  if (new Set(cardIds).size !== cardIds.length) {
    throw new GameError("duplicateCard", "同じカードは1枚までです");
  }
  const cards: Card[] = [];
  for (const id of cardIds) {
    const card = player.hand.find((c) => c.id === id);
    if (!card) throw new GameError("cardNotFound", "そのカードは手札にありません");
    cards.push(card);
  }
  return cards;
}

function drawOne(s: GameState): Card | null {
  if (s.deck.length === 0) {
    if (s.discard.length === 0) return null;
    s.deck = shuffleInPlace(s.discard, s);
    s.discard = [];
  }
  return s.deck.pop() ?? null;
}

function drawCards(s: GameState, player: PlayerState, count: number): void {
  for (let i = 0; i < count; i++) {
    const card = drawOne(s);
    if (!card) return;
    player.hand.push(card);
  }
}

function rollDie(s: GameState, faces: DiceFaces): number {
  return nextInt(s, faces) + 1;
}

function topScoreSeat(s: GameState): number {
  let best = s.players[0];
  if (!best) return 0;
  for (const player of s.players) {
    if (player.score > best.score) best = player;
  }
  return best.seat;
}

function playErrorMessage(error: string): string {
  switch (error) {
    case "empty":
      return "カードを選んでください";
    case "mixed":
      return "数字カードとダイスカードは同時に出せません";
    case "jokerNeedsPartner":
      return "ジョーカーは同じ種類のカードと一緒に出す必要があります";
    case "numberJokerRange":
      return "数字ジョーカーは3〜9の数字カードとしか組めません";
    case "diceJokerRange":
      return "ダイスジョーカーはD20と組めません";
    case "inconsistentNumber":
      return "同じ数字のカードだけをまとめて出せます";
    case "inconsistentDice":
      return "同じダイスのカードだけをまとめて出せます";
    case "mutationCannotCombine":
      return "その突然変異カードは他のカードと一緒に出せません";
    case "mutationAloneOnly":
      return "D20&D6は単体でしか出せません";
    default:
      return "その出し方はできません";
  }
}
