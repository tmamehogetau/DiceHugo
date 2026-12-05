import type { Card, DiceFaces, MutationCode, PlayStrength, SetDescriptor } from "./cards.js";

export type Phase = "mutation" | "play" | "roundEnd" | "gameEnd";

export interface PlayerState {
  id: string;
  name: string;
  seat: number;
  hand: Card[];
  score: number;
  /** 1〜5。6位カードは存在しないので、6人戦の最下位は null。 */
  rank: number | null;
  /** 上がった順（1始まり）。まだ上がっていなければ null。 */
  finishedAt: number | null;
}

export interface FieldState {
  value: number;
  ownerSeat: number;
  turnover: boolean;
  cards: Card[];
  /** 場に出ているダイスの出目。数字札だけなら空。 */
  dice: Array<{ faces: DiceFaces; pips: number }>;
}

/** ダイスを振る待ち。カードは場に置かれているが、強さはまだ決まっていない。 */
export interface PendingRoll {
  seat: number;
  cards: Card[];
  descriptor: SetDescriptor;
}

export type LogEntry =
  | { type: "roundStart"; round: number; leaderSeat: number }
  | { type: "place"; seat: number; cards: Card[] }
  | {
      type: "play";
      seat: number;
      cards: Card[];
      strength: PlayStrength;
      result: "conquer" | "defeat";
      /** 出したあとの場札の強さ。敗退なら直前の場札のまま。 */
      field: number | null;
      turnover: boolean;
    }
  | { type: "pass"; seat: number }
  | { type: "flow"; leaderSeat: number }
  | { type: "finish"; seat: number; rank: number | null }
  | { type: "mutation"; seat: number; code: MutationCode }
  | { type: "score"; round: number; players: RoundPlayerResult[] }
  | { type: "gameEnd"; winnerSeats: number[] };

export interface RoundPlayerResult {
  seat: number;
  rank: number;
  roll: number | null;
  points: number;
}

export interface RoundResult {
  round: number;
  players: RoundPlayerResult[];
}

export type AwaitingChoice = { type: "mutation7" | "mutation10"; seat: number };

export interface GameState {
  seed: number;
  rng: number;
  /** アクションごとに 1 増える。クライアントが古いビューを捨てるために使う。 */
  version: number;
  players: PlayerState[];
  round: number;
  phase: Phase;
  turnSeat: number;
  leaderSeat: number;
  field: FieldState | null;
  /** ダイスを振るのを待っている出し方。 */
  pendingRoll: PendingRoll | null;
  /** 直近の場札以降、場札を更新しなかった手番の数（パスも敗退も数える）。 */
  idleSincePlay: number;
  deck: Card[];
  discard: Card[];
  mutationDeck: Card[];
  /** 突然変異カードを引くかどうかを決めていない席。 */
  pendingMutations: number[];
  awaiting: AwaitingChoice | null;
  log: LogEntry[];
  rounds: RoundResult[];
  winnerSeats: number[];
}

export type Action =
  | { type: "play"; seat: number; cardIds: string[] }
  | { type: "roll"; seat: number }
  | { type: "pass"; seat: number }
  | { type: "mutationChoice"; seat: number; take: boolean }
  | { type: "mutation7"; seat: number; targetSeat: number; cardId: string }
  | { type: "mutation10"; seat: number; cardId: string }
  | { type: "nextRound" };

export class GameError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "GameError";
    this.code = code;
  }
}

export type { Card, DiceFaces, MutationCode, PlayStrength };
