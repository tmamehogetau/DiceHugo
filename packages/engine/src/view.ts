import type { Card, SetDescriptor } from "./cards.js";
import type { AwaitingChoice, GameState, LogEntry, Phase, RoundResult } from "./types.js";

export interface CardView {
  id: string;
  kind: Card["kind"];
  value?: number;
  faces?: number;
  joker?: "number" | "dice";
  code?: string;
}

export interface PlayerSummary {
  seat: number;
  name: string;
  handCount: number;
  score: number;
  rank: number | null;
  finishedAt: number | null;
}

export interface FieldView {
  value: number;
  ownerSeat: number;
  turnover: boolean;
  /** 場に出ているカード。強さは value を見る。 */
  cards: CardView[];
  /** 振ったダイスの出目。数字札だけなら空。 */
  dice: Array<{ faces: number; pips: number }>;
}

/** ログの通し番号付き。クライアントが「まだ見ていない演出」を判別するために使う。 */
export type LogEntryView = LogEntry & { seq: number };

export interface MeView {
  seat: number;
  hand: CardView[];
  score: number;
  rank: number | null;
  finishedAt: number | null;
}

/** 場に置かれたが、まだ振っていないダイス。 */
export interface PendingRollView {
  seat: number;
  cards: CardView[];
  /** 振るダイスの面数。D20&D6 は [20, 6]。 */
  faces: number[];
  /** ダイス何個分か。 */
  weight: number;
}

export interface PlayerView {
  version: number;
  round: number;
  phase: Phase;
  turnSeat: number;
  leaderSeat: number;
  field: FieldView | null;
  pendingRoll: PendingRollView | null;
  me: MeView;
  players: PlayerSummary[];
  deckCount: number;
  discardCount: number;
  pendingMutations: number[];
  awaiting: AwaitingChoice | null;
  rounds: RoundResult[];
  winnerSeats: number[];
  lastEvents: LogEntryView[];
}

export function toCardView(card: Card): CardView {  switch (card.kind) {
    case "number":
      return { id: card.id, kind: "number", value: card.value };
    case "dice":
      return { id: card.id, kind: "dice", faces: card.faces };
    case "joker":
      return { id: card.id, kind: "joker", joker: card.joker };
    case "mutation":
      return { id: card.id, kind: "mutation", code: card.code };
  }
}

/** 席から見える情報だけを返す。他人の手札は枚数だけ。 */
export function getPlayerView(state: GameState, seat: number): PlayerView {  const me = state.players[seat];
  if (!me) throw new Error(`no such seat: ${seat}`);

  return {
    version: state.version,
    round: state.round,
    phase: state.phase,
    turnSeat: state.turnSeat,
    leaderSeat: state.leaderSeat,
    field: state.field
      ? {
          value: state.field.value,
          ownerSeat: state.field.ownerSeat,
          turnover: state.field.turnover,
          cards: state.field.cards.map(toCardView),
          dice: state.field.dice.map((die) => ({ faces: die.faces, pips: die.pips })),
        }
      : null,
    pendingRoll: state.pendingRoll
      ? {
          seat: state.pendingRoll.seat,
          cards: state.pendingRoll.cards.map(toCardView),
          faces: pendingFaces(state.pendingRoll.descriptor),
          weight: state.pendingRoll.descriptor.kind === "dice" ? state.pendingRoll.descriptor.weight : 1,
        }
      : null,
    me: {
      seat,
      hand: me.hand.map(toCardView),
      score: me.score,
      rank: me.rank,
      finishedAt: me.finishedAt,
    },
    players: state.players.map((player) => ({
      seat: player.seat,
      name: player.name,
      handCount: player.hand.length,
      score: player.score,
      rank: player.rank,
      finishedAt: player.finishedAt,
    })),
    deckCount: state.deck.length,
    discardCount: state.discard.length,
    pendingMutations: [...state.pendingMutations],
    awaiting: state.awaiting ? { ...state.awaiting } : null,
    rounds: state.rounds,
    winnerSeats: state.winnerSeats,
    lastEvents: state.log
      .slice(Math.max(0, state.log.length - 20))
      .map((entry, index) => ({ ...entry, seq: Math.max(0, state.log.length - 20) + index })),
  };
}

function pendingFaces(descriptor: SetDescriptor): number[] {
  if (descriptor.kind === "dice") return [descriptor.faces];
  if (descriptor.kind === "doubleDice") return [20, 6];
  return [];
}
