import { randomUUID } from "node:crypto";
import { applyAction, createGame, getPlayerView } from "@dicehugo/engine";
import type { Action, GameState } from "@dicehugo/engine";
import type { ServerMessage } from "@dicehugo/protocol";
import { chooseAction } from "./bots.js";

export const MAX_SEATS = 6;
const ROOM_IDLE_MS = 1000 * 60 * 60 * 3;
const AUTO_ROLL_MS = 30_000;

export interface Connection {
  send(message: ServerMessage): void;
}

export interface Seat {
  playerId: string;
  name: string;
  token: string;
  bot: boolean;
  conn: Connection | null;
}

export class RoomError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export class Room {
  readonly code: string;
  readonly seats: (Seat | null)[] = Array.from({ length: MAX_SEATS }, () => null);
  /** ラウンド終了画面で「次へ」を押した席。接続中の人間だけが入る。 */
  readonly readySeats = new Set<number>();
  state: GameState | null = null;
  hostSeat = 0;
  lastActivity = Date.now();
  private versionBase = 0;
  private botTimer: ReturnType<typeof setTimeout> | null = null;
  private rollTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(code: string) {
    this.code = code;
  }

  players(): { seat: number; seatInfo: Seat }[] {
    return this.seats.flatMap((seatInfo, seat) => (seatInfo ? [{ seat, seatInfo }] : []));
  }

  get started(): boolean {
    return this.state !== null;
  }

  takeSeat(name: string): { seat: number; seatInfo: Seat } {
    const index = this.seats.findIndex((s) => s === null);
    if (index < 0) throw new RoomError("room_full", "この部屋は満員です");
    const seatInfo: Seat = {
      playerId: randomUUID(),
      name,
      token: randomUUID(),
      bot: false,
      conn: null,
    };
    this.seats[index] = seatInfo;
    if (this.players().length === 1) this.hostSeat = index;
    return { seat: index, seatInfo };
  }

  addBot(): number {
    if (this.started) throw new RoomError("already_started", "対戦開始後はボットを追加できません");
    const index = this.seats.findIndex((s) => s === null);
    if (index < 0) throw new RoomError("room_full", "この部屋は満員です");
    this.seats[index] = {
      playerId: `bot-${randomUUID()}`,
      name: `ヒューゴ${index + 1}`,
      token: randomUUID(),
      bot: true,
      conn: null,
    };
    return index;
  }

  removeSeat(seat: number): void {
    const seatInfo = this.seats[seat];
    if (!seatInfo) throw new RoomError("no_such_seat", "その席には誰もいません");
    if (this.started) throw new RoomError("already_started", "対戦開始後は席を削除できません");
    this.seats[seat] = null;
    this.readySeats.delete(seat);
    if (this.hostSeat === seat) {
      const next = this.players()[0];
      this.hostSeat = next ? next.seat : 0;
    }
  }

  start(seed?: number): void {
    const seated = this.players();
    if (seated.length < 2) throw new RoomError("not_enough_players", "2人以上で開始できます");
    this.versionBase = (this.state?.version ?? -1) + 1;
    this.readySeats.clear();
    this.state = createGame({
      players: seated.map(({ seatInfo }) => ({ id: seatInfo.playerId, name: seatInfo.name })),
      seed: seed ?? Math.floor(Math.random() * 0x7fffffff),
    });
    this.state.version = this.versionBase;
    this.lastActivity = Date.now();
    this.scheduleBot();
  }

  act(action: Action): void {
    if (!this.state) throw new RoomError("not_started", "まだ対戦が始まっていません");
    this.state = applyAction(this.state, action);
    this.lastActivity = Date.now();
    this.scheduleBot();
    this.scheduleAutoRoll();
    broadcast(this);
  }

  /**
   * 「振る」を押さないまま放置されると場が止まるので、20秒で代わりに振る。
   * 切断した人・押し忘れた人の両方をここで拾う。
   */
  private scheduleAutoRoll(): void {
    if (this.rollTimer) {
      clearTimeout(this.rollTimer);
      this.rollTimer = null;
    }
    const state = this.state;
    if (!state?.pendingRoll) return;
    const seat = state.pendingRoll.seat;
    if (this.seats[seat]?.bot) return;

    this.rollTimer = setTimeout(() => {
      this.rollTimer = null;
      const current = this.state;
      if (!current?.pendingRoll) return;
      try {
        this.act({ type: "roll", seat: current.pendingRoll.seat });
      } catch (error) {
        console.error("auto roll failed", error);
      }
    }, AUTO_ROLL_MS);
  }

  /** ラウンド終了画面の「次へ」。接続中の人間が全員押したら進む。 */
  markReady(seat: number): void {
    const state = this.state;
    if (!state) throw new RoomError("not_started", "まだ対戦が始まっていません");
    if (state.phase !== "roundEnd") return;
    this.readySeats.add(seat);
    this.lastActivity = Date.now();
    this.advanceIfReady();
  }

  refreshReady(): void {
    this.advanceIfReady();
  }

  private waitingForReady(): number[] {
    const state = this.state;
    if (!state || state.phase !== "roundEnd") return [];
    return this.players()
      .filter(({ seat, seatInfo }) => !seatInfo.bot && seatInfo.conn !== null && !this.readySeats.has(seat))
      .map(({ seat }) => seat);
  }

  private advanceIfReady(): void {
    const state = this.state;
    if (!state || state.phase !== "roundEnd") return;
    if (this.waitingForReady().length > 0) {
      broadcast(this);
      return;
    }
    this.readySeats.clear();
    this.act({ type: "nextRound" });
  }

  private nextBotAction(): { seat: number; action: Action } | null {
    const state = this.state;
    if (!state) return null;

    const botSeats: number[] = [];
    if (state.phase === "mutation") {
      botSeats.push(...state.pendingMutations.filter((seat) => this.seats[seat]?.bot));
    } else if (state.pendingRoll) {
      if (this.seats[state.pendingRoll.seat]?.bot) botSeats.push(state.pendingRoll.seat);
    } else if (state.awaiting) {
      if (this.seats[state.awaiting.seat]?.bot) botSeats.push(state.awaiting.seat);
    } else if (state.phase === "play") {
      if (this.seats[state.turnSeat]?.bot) botSeats.push(state.turnSeat);
    }

    for (const seat of botSeats) {
      const action = chooseAction(state, seat);
      if (action) return { seat, action };
    }
    return null;
  }

  private scheduleBot(): void {
    if (this.botTimer) return;
    const state = this.state;
    if (!state || state.phase === "gameEnd" || state.phase === "roundEnd") return;
    if (!this.nextBotAction()) return;

    this.botTimer = setTimeout(() => {
      this.botTimer = null;
      const current = this.state;
      if (!current || current.phase === "gameEnd") return;
      const next = this.nextBotAction();
      if (!next) return;
      try {
        this.act(next.action);
      } catch (error) {
        console.error("bot action failed", error);
      }
    }, 1600);
  }

  dispose(): void {
    if (this.botTimer) clearTimeout(this.botTimer);
    if (this.rollTimer) clearTimeout(this.rollTimer);
    this.botTimer = null;
    this.rollTimer = null;
  }
}

export function lobbyMessage(room: Room): ServerMessage {
  return {
    t: "lobby",
    code: room.code,
    started: room.started,
    hostSeat: room.hostSeat,
    seats: room.players().map(({ seat, seatInfo }) => ({
      seat,
      playerId: seatInfo.playerId,
      name: seatInfo.name,
      bot: seatInfo.bot,
      connected: seatInfo.bot || seatInfo.conn !== null,
      ready: seatInfo.bot || seatInfo.conn === null || room.readySeats.has(seat),
    })),
  };
}

export function broadcast(room: Room): void {
  const lobby = lobbyMessage(room);
  for (const { seat, seatInfo } of room.players()) {
    if (!seatInfo.conn) continue;
    seatInfo.conn.send(lobby);
    if (room.state) {
      seatInfo.conn.send({ t: "state", view: getPlayerView(room.state, seat) });
    }
  }
}

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function newCode(): string {
  let code = "";
  for (let i = 0; i < 4; i++) {
    code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  }
  return code;
}

export class RoomManager {
  private readonly rooms = new Map<string, Room>();

  create(): Room {
    let code = newCode();
    while (this.rooms.has(code)) code = newCode();
    const room = new Room(code);
    this.rooms.set(code, room);
    return room;
  }

  get(code: string): Room | null {
    return this.rooms.get(code.toUpperCase()) ?? null;
  }

  getOrCreate(code?: string): Room {
    if (!code) return this.create();
    const existing = this.get(code);
    if (!existing) throw new RoomError("room_not_found", "そのルームコードは見つかりません");
    return existing;
  }

  remove(code: string): void {
    const room = this.rooms.get(code);
    room?.dispose();
    this.rooms.delete(code);
  }

  sweep(): void {
    const now = Date.now();
    for (const [code, room] of this.rooms) {
      const alive = room.players().some(({ seatInfo }) => seatInfo.conn !== null);
      if (!alive && now - room.lastActivity > ROOM_IDLE_MS) this.remove(code);
    }
  }

  get size(): number {
    return this.rooms.size;
  }
}
