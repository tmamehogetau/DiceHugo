import type { PlayerView } from "@dicehugo/engine";

export interface LobbySeat {
  seat: number;
  playerId: string;
  name: string;
  bot: boolean;
  connected: boolean;
  /** ラウンド終了画面で「次へ」を押したか。ボットと切断中の席は常に準備完了扱い。 */
  ready: boolean;
}

export type ClientMessage =
  | { t: "hello"; name: string; code?: string }
  | { t: "resume"; code: string; playerId: string; token: string }
  | { t: "addBot" }
  | { t: "removeBot"; seat: number }
  | { t: "start" }
  | { t: "play"; cardIds: string[] }
  | { t: "roll" }
  | { t: "pass" }
  | { t: "mutation"; take: boolean }
  | { t: "mutation7"; targetSeat: number; cardId: string }
  | { t: "mutation10"; cardId: string }
  | { t: "nextRound" }
  | { t: "leave" };

export type ServerMessage =
  | { t: "welcome"; code: string; playerId: string; token: string; seat: number }
  | {
      t: "lobby";
      code: string;
      started: boolean;
      hostSeat: number;
      seats: LobbySeat[];
    }
  | { t: "state"; view: PlayerView }
  | { t: "error"; code: string; message: string };
