import { h } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import htmImport from "htm";
import type { ClientMessage, LobbySeat, ServerMessage } from "@dicehugo/protocol";
import type { CardView, LogEntry, LogEntryView, PlayerView } from "@dicehugo/engine";
import {
  rankDieFaces,
  artKey,
  cardInk,
  cardFace,
  cardSub,
  cardTone,
  mutationDiceIcon,
  mutationEffect,
  mutationFace,
  mutationHint,
} from "./cards.js";
import { connect, type Net, type NetStatus } from "./net.js";
import { startKeepalive } from "./keepalive.js";
import { Die, dieColor } from "./dice.js";
import {
  isMuted,
  playClack,
  playConquer,
  playDefeat,
  playRattle,
  playScore,
  playTurnover,
  setMuted,
} from "./sound.js";

// htm の型は default で bind を持つオブジェクトを返す形になっているので合わせる
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Template = (strings: TemplateStringsArray, ...values: unknown[]) => any;
const html = (htmImport as unknown as { bind(h: unknown): Template }).bind(h);

interface Session {
  code: string;
  playerId: string;
  token: string;
  seat: number;
}

interface LobbyState {
  code: string;
  started: boolean;
  hostSeat: number;
  seats: LobbySeat[];
}

type StagePhase = "roll" | "settle" | "verdict";

const MUTATION_ORDER: Record<string, number> = {
  m1: 1,
  m3: 3,
  m6: 6,
  m7: 7,
  m10: 10,
  m13: 13,
  mD6x3: 6,
  mD8x2: 8,
  mD12p3: 12,
  mD20D6: 20,
};

/** 手札の並び: 数字 → 突然変異 → ダイス → ジョーカー、それぞれ小さい順。 */
function handSortKey(card: CardView): [number, number] {
  if (card.kind === "number") return [0, card.value ?? 0];
  if (card.kind === "mutation") return [1, MUTATION_ORDER[card.code ?? ""] ?? 99];
  if (card.kind === "dice") return [2, card.faces ?? 0];
  return [3, 0];
}

interface Presentation {
  entry: LogEntryView;
  phase: StagePhase;
  /** このカードが出される直前に場札が存在したか（親のリードなら false）。 */
  hadFieldBefore: boolean;
}

/** サーバーから届いた1回ぶんの更新。演出を出し切るまで、この中の状態は画面に出さない。 */
interface Batch {
  events: LogEntryView[];
  snapshot: PlayerView;
}

export function App() {
  const [status, setStatus] = useState<NetStatus>("connecting");
  const [session, setSession] = useState<Session | null>(null);
  const [lobby, setLobby] = useState<LobbyState | null>(null);
  const [liveView, setLiveView] = useState<PlayerView | null>(null);
  /** 画面に出している状態。演出が終わるまで新しい状態を映さない。 */
  const [shown, setShown] = useState<PlayerView | null>(null);
  const [error, setError] = useState("");
  const [name, setName] = useState(() => localStorage.getItem("dh.name") ?? "");
  const [joinCode, setJoinCode] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [m7Target, setM7Target] = useState<number | null>(null);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [presentation, setPresentation] = useState<Presentation | null>(null);
  const [muted, setMutedState] = useState(() => isMuted());
  /** 得点ダイスを確定し終えた行数。1位から順に増える。 */
  const [scoredRows, setScoredRows] = useState(0);
  /** いま振っている行の添字。振っていないときは -1。 */
  const [scoringRow, setScoringRow] = useState(-1);
  const [dealing, setDealing] = useState(false);
  const dealtRoundRef = useRef(-1);
  const lastSeqRef = useRef(-1);
  const netRef = useRef<Net | null>(null);

  // 画面は「演出が終わった時点の状態」を映す。出目と結果を同時に見せないため。
  const view = shown ?? liveView;

  useEffect(() => {
    startKeepalive();
    const net = connect({
      onStatus: setStatus,
      onOpen: () => {
        const saved = localStorage.getItem("dh.session");
        if (!saved) return;
        try {
          const parsed = JSON.parse(saved) as { code: string; playerId: string; token: string };
          netRef.current?.send({
            t: "resume",
            code: parsed.code,
            playerId: parsed.playerId,
            token: parsed.token,
          });
        } catch {
          localStorage.removeItem("dh.session");
        }
      },
      onMessage: (message: ServerMessage) => {
        switch (message.t) {
          case "welcome":
            setSession({
              code: message.code,
              playerId: message.playerId,
              token: message.token,
              seat: message.seat,
            });
            localStorage.setItem(
              "dh.session",
              JSON.stringify({
                code: message.code,
                playerId: message.playerId,
                token: message.token,
              }),
            );
            break;
          case "lobby":
            setLobby({
              code: message.code,
              started: message.started,
              hostSeat: message.hostSeat,
              seats: message.seats,
            });
            break;
          case "state": {
            const next = message.view;
            setLiveView(next);
            setSelected([]);
            setM7Target(null);
            const last = next.lastEvents.length > 0 ? next.lastEvents[next.lastEvents.length - 1] : null;
            if (lastSeqRef.current < 0) {
              // 入室・再接続の最初の状態は、過去のログを流し直さない
              lastSeqRef.current = last ? last.seq : -1;
              setShown(next);
              break;
            }
            const incoming = next.lastEvents.filter((entry) => entry.seq > lastSeqRef.current);
            if (incoming.length > 0) {
              lastSeqRef.current = incoming[incoming.length - 1]?.seq ?? lastSeqRef.current;
            }
            // 「置いた」はダイス待ちの表示と重なるので演出しない
            const events = incoming.filter((entry) => entry.type !== "place");
            setBatches((prev) => [...prev, { events, snapshot: next }]);
            break;
          }
          case "error":
            setError(message.message);
            if (message.code === "room_not_found" || message.code === "bad_token") {
              localStorage.removeItem("dh.session");
              setSession(null);
              setLobby(null);
              setLiveView(null);
              setShown(null);
            }
            break;
        }
      },
    });
    netRef.current = net;
    return () => net.close();
  }, []);

  useEffect(() => {
    if (!error) return;
    const timer = window.setTimeout(() => setError(""), 4000);
    return () => window.clearTimeout(timer);
  }, [error]);

  // 演出: 届いた順に1つずつ見せ、その束を出し切ったら状態を反映する
  useEffect(() => {
    if (presentation || batches.length === 0) return;
    const [head, ...rest] = batches;
    if (!head) return;

    if (head.events.length === 0) {
      setBatches(rest);
      setShown(head.snapshot);
      return;
    }

    const [event, ...remain] = head.events;
    if (!event) return;

    const currentField = (shown ?? liveView)?.field ?? null;
    const hadFieldBefore = currentField !== null;

    // 場札がない親のリードで、ダイスも振らないカード（かつジョーカー単体敗退でもない）は
    // 制圧の衝突アニメを出さずにそのまま場札に収める
    if (
      event.type === "play" &&
      !hadFieldBefore &&
      event.strength.dice.length === 0 &&
      event.result === "conquer"
    ) {
      playConquer();
      if (event.turnover) playTurnover();
      if (remain.length === 0) {
        setBatches(rest);
        setShown(head.snapshot);
      } else {
        setBatches([{ events: remain, snapshot: head.snapshot }, ...rest]);
      }
      return;
    }

    setBatches([{ events: remain, snapshot: head.snapshot }, ...rest]);
    setPresentation({ entry: event, phase: "roll", hadFieldBefore });
  }, [batches, presentation, shown, liveView]);

  // 演出の進行（ダイス→確定→判定）。詰まってきたら自動で早める。
  useEffect(() => {
    if (!presentation) return;
    const { entry, phase, hadFieldBefore } = presentation;
    const remaining = batches.reduce((total, batch) => total + batch.events.length, 0);
    const fast = remaining > 2 ? 0.45 : remaining > 0 ? 0.75 : 1;
    const isPlay = entry.type === "play";
    const hasDice = isPlay && entry.strength.dice.length > 0;
    const skipVerdictClash = isPlay && !hadFieldBefore && entry.result === "conquer";

    if (phase === "roll" && hasDice) playRattle(0.6 * fast);
    if (phase === "settle" && skipVerdictClash) {
      playConquer();
      if (entry.turnover) playTurnover();
    }
    if (phase === "verdict" && isPlay) {
      if (entry.result === "conquer") playConquer();
      else playDefeat();
      if (entry.turnover) playTurnover();
    }

    const duration =
      phase === "roll"
        ? (hasDice ? 700 : 240) * fast
        : phase === "settle"
          ? (skipVerdictClash ? 480 : 280) * fast
          : (isPlay ? 620 : 360) * fast;

    const timer = window.setTimeout(() => {
      if (phase === "roll") {
        if (hasDice) {
          playClack();
          setPresentation({ entry, phase: "settle", hadFieldBefore });
        } else {
          setPresentation({ entry, phase: "verdict", hadFieldBefore });
        }
      } else if (phase === "settle") {
        if (skipVerdictClash) {
          // 場札がない親のダイスカードは、出目確定を見せたら衝突演出なしで場札に収める
          setPresentation(null);
        } else {
          setPresentation({ entry, phase: "verdict", hadFieldBefore });
        }
      } else {
        setPresentation(null);
      }
    }, duration);
    return () => window.clearTimeout(timer);
  }, [presentation, batches]);

  // ラウンドが変わったら配札アニメーション
  useEffect(() => {
    if (!view) return;
    if (dealtRoundRef.current === view.round) return;
    dealtRoundRef.current = view.round;
    setDealing(true);
    const timer = window.setTimeout(() => setDealing(false), 1100);
    return () => window.clearTimeout(timer);
  }, [view?.round]);

  // ラウンド結果の得点ダイス。1位から順に1つずつ振る。
  useEffect(() => {
    if (view?.phase !== "roundEnd") {
      setScoredRows(0);
      setScoringRow(-1);
      return;
    }
    const last = view.rounds[view.rounds.length - 1];
    if (!last) return;

    const total = last.players.length;
    let index = 0;
    setScoredRows(0);
    setScoringRow(0);
    playRattle(0.45);

    const timer = window.setInterval(() => {
      playClack();
      index += 1;
      setScoredRows(index);
      if (index >= total) {
        window.clearInterval(timer);
        setScoringRow(-1);
        playScore();
        return;
      }
      setScoringRow(index);
      playRattle(0.45);
    }, 560);

    return () => window.clearInterval(timer);
  }, [view?.phase, view?.round]);

  const send = (message: ClientMessage): void => {
    netRef.current?.send(message);
  };

  const enterRoom = (code?: string): void => {
    const nickname = name.trim() || "プレイヤー";
    localStorage.setItem("dh.name", nickname);
    send({ t: "hello", name: nickname, ...(code ? { code } : {}) });
  };

  /** 部屋から出てホームに戻る。セッションも捨てる。 */
  const leaveRoom = (): void => {
    send({ t: "leave" });
    localStorage.removeItem("dh.session");
    setSession(null);
    setLobby(null);
    setLiveView(null);
    setShown(null);
    setBatches([]);
    setPresentation(null);
    setSelected([]);
    setJoinCode("");
  };

  const mySeat = session?.seat ?? -1;
  const players = view?.players ?? [];
  const nameOf = (seat: number): string =>
    lobby?.seats.find((s) => s.seat === seat)?.name ??
    players.find((p) => p.seat === seat)?.name ??
    `席${seat + 1}`;

  /** 手札・場札・挑戦カードすべてで共通のカード見た目を描画する。 */
  const renderCardArtContent = (card: CardView) => {
    const code = card.kind === "mutation" ? (card.code ?? "") : "";
    const effect = card.kind === "mutation" ? mutationEffect(code) : null;
    const diceIcon = card.kind === "mutation" ? mutationDiceIcon(code) : null;
    return html`
      <span class="face">${cardFace(card)}</span>
      <span class="sub">${cardSub(card)}</span>
      ${effect ? html`<span class="mutation-effect">${effect}</span>` : null}
      ${diceIcon
        ? html`<span class="dice-stack">
            ${diceIcon.faces.map(
              (faces) => html`<span class="dice-badge" style=${`--die-color:${dieColor(faces)}`}>D${faces}</span>`,
            )}
            ${diceIcon.plus ? html`<span class="dice-plus">${diceIcon.plus}</span>` : null}
          </span>`
        : null}
    `;
  };

  const cardStyle = (card: CardView, extra = ""): string => {
    const key = artKey(card);
    const art = key ? `/assets/cards/${key}.webp` : null;
    return `${art ? `background-image:url(${art});--card-ink:${cardInk(key ?? "")};` : ""}${extra}`;
  };

  const cardButton = (
    card: CardView,
    options: {
      picked?: boolean;
      onClick?: () => void;
      disabled?: boolean;
      index?: number;
      dealing?: boolean;
    },
  ) => {
    const key = artKey(card);
    const code = card.kind === "mutation" ? (card.code ?? "") : "";
    return html`<button
      class=${`card tone-${cardTone(card)}${key ? " has-art" : ""}${options.picked ? " picked" : ""}${options.dealing ? " dealing" : ""}`}
      disabled=${options.disabled ?? false}
      onClick=${options.onClick}
      style=${cardStyle(card, options.dealing ? `animation-delay:${(options.index ?? 0) * 55}ms` : "")}
      title=${mutationHint(code) || undefined}
      aria-label=${`${cardFace(card)} ${cardSub(card)}`}
    >
      ${renderCardArtContent(card)}
    </button>`;
  };

  const renderFieldCardList = (cards: CardView[]) =>
    cards.map((card) => {
      const key = artKey(card);
      return html`<div
        class=${`card field-card tone-${cardTone(card)}${key ? " has-art" : ""}`}
        style=${cardStyle(card)}
      >
        ${renderCardArtContent(card)}
      </div>`;
    });

  const errorToast = error ? html`<div class="toast">${error}</div>` : null;

  if (!lobby) {
    return html`<div class="screen home">
      <div class="hero">
        <div class="logo">ダイス・ヒューゴ</div>
        <p class="tagline">
          数字とダイスで海の縄張り争い。手札を出し切った人から順位カードを引いて得点を稼ぐ、3ラウンドのゴーアウトゲームです。
        </p>
        <div class="field-row">
          <input
            class="text"
            value=${name}
            maxlength="12"
            placeholder="名前"
            onInput=${(event: Event) => setName((event.target as HTMLInputElement).value)}
          />
          <button class="primary" onClick=${() => enterRoom()}>部屋を作る</button>
        </div>
        <div class="field-row">
          <input
            class="text code"
            value=${joinCode}
            maxlength="4"
            placeholder="コード"
            onInput=${(event: Event) => setJoinCode((event.target as HTMLInputElement).value.toUpperCase())}
          />
          <button class="ghost" onClick=${() => enterRoom(joinCode.trim())} disabled=${joinCode.trim().length < 4}>
            参加する
          </button>
        </div>
        <p class="small">${status === "open" ? "サーバーに接続済み" : "サーバーに接続中…"}</p>
      </div>
      ${errorToast}
    </div>`;
  }

  if (!lobby.started) {
    const isHost = mySeat === lobby.hostSeat;
    return html`<div class="screen lobby">
      <div class="panel">
        <p class="label">ルームコード</p>
        <div class="code-badge">${lobby.code}</div>
        <ul class="seats">
          ${lobby.seats.map(
            (seat) => html`<li class=${seat.seat === mySeat ? "me" : ""}>
              <span class="seat-name">${seat.name}${seat.bot ? "（ボット）" : ""}</span>
              <span class="seat-tag">${seat.bot ? "自動" : seat.connected ? "接続中" : "切断"}</span>
            </li>`,
          )}
        </ul>
        <div class="lobby-actions">
          <button class="ghost" onClick=${() => send({ t: "addBot" })}>ボットを追加</button>
          ${isHost
            ? html`<button class="primary" onClick=${() => send({ t: "start" })}>はじめる</button>`
            : html`<span class="small">部屋主の開始を待っています</span>`}
        </div>
        <p class="small">
          無料プランで動かしているため、画面を開いていない状態が15分続くと部屋が消えます。開いている間は5分おきに起こしています。
        </p>
        <div class="dialog-actions">
          <button class="ghost" onClick=${leaveRoom}>退出する</button>
        </div>
      </div>
      ${errorToast}
    </div>`;
  }

  if (!view) {
    return html`<div class="screen"><p class="small">対戦を読み込んでいます…</p>${errorToast}</div>`;
  }

  const myTurn = view.turnSeat === mySeat;
  const pending = view.pendingRoll;
  const handCards = [...view.me.hand].sort((a, b) => {
    const [groupA, valueA] = handSortKey(a);
    const [groupB, valueB] = handSortKey(b);
    return groupA - groupB || valueA - valueB;
  });
  const awaitingMe = view.awaiting?.seat === mySeat;
  const mutationPendingMe = view.pendingMutations.includes(mySeat);
  const lastRound = view.rounds.length > 0 ? view.rounds[view.rounds.length - 1] : null;
  const scoreRows = lastRound
    ? lastRound.players.slice().sort((a, b) => (a.rank || 9) - (b.rank || 9))
    : [];
  const recent = view.lastEvents.slice(-6).reverse();

  const toggleCard = (id: string): void => {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const playPresentation =
    presentation && presentation.entry.type === "play" ? presentation : null;
  const staged = Boolean(pending) || Boolean(playPresentation);
  const verdictEntry =
    playPresentation &&
    playPresentation.phase === "verdict" &&
    playPresentation.entry.type === "play"
      ? playPresentation.entry
      : null;
  const fieldKnocked = Boolean(
    verdictEntry && verdictEntry.result === "conquer" && playPresentation?.hadFieldBefore,
  );
  const deckDrawing = Boolean(verdictEntry && verdictEntry.result === "defeat");
  const drawCount = deckDrawing && verdictEntry ? verdictEntry.cards.length : 0;

  const statusText =
    presentation && presentation.entry.type !== "play"
      ? describeEvent(presentation.entry, nameOf)
      : view.phase === "mutation"
        ? "突然変異カードを引くか選んでいます"
        : pending
          ? pending.seat === mySeat
            ? "ダイスをクリックして振ってください（30秒で自動）"
            : `${nameOf(pending.seat)} がダイスを振ります`
          : myTurn
            ? "あなたの番です"
            : `${nameOf(view.turnSeat)} の番です`;

  const renderChallengeSpot = () => {
    if (playPresentation && playPresentation.entry.type === "play") {
      const entry = playPresentation.entry;
      const dice = entry.strength.dice;
      const settled = playPresentation.phase !== "roll";
      const verdict = playPresentation.phase === "verdict";
      const won = entry.result === "conquer";
      const hasClash = playPresentation.hadFieldBefore;
      const pips = dice.length > 0 ? (dice[dice.length - 1]?.pips ?? 0) : 0;
      const extra = entry.strength.value - pips * entry.strength.weight;
      const showExpression =
        dice.length > 0 && (dice.length === 2 || entry.strength.weight > 1 || extra > 0);
      const expression =
        dice.length === 2
          ? `${dice[0]?.pips ?? 0} + ${dice[1]?.pips ?? 0}`
          : entry.strength.weight > 1
            ? `${pips} × ${entry.strength.weight}${extra > 0 ? ` + ${extra}` : ""}`
            : `${pips}${extra > 0 ? ` + ${extra}` : ""}`;

      const cardAnimClass = verdict
        ? won
          ? hasClash
            ? " wins"
            : " lead-settle"
          : " loses"
        : " ready";

      return html`<div
        class=${`challenge-spot${verdict ? (won ? " is-win" : " is-lose") : ""}`}
        onClick=${() => setPresentation(null)}
        title="クリックで演出をスキップ"
      >
        <div class="spot-main">
          <div class=${`field-cards challenge-cards${cardAnimClass}`}>
            ${renderFieldCardList(entry.cards)}
            ${settled && dice.length > 0
              ? html`<span class="field-pips">${dice.map((die) => die.pips).join("+")}</span>`
              : null}
          </div>

          ${dice.length > 0
            ? html`<div class="challenge-dice">
                <div class="dice-row">
                  ${dice.map(
                    (die) =>
                      html`<${Die}
                        faces=${die.faces}
                        pips=${die.pips}
                        rolling=${playPresentation.phase === "roll"}
                        size=${68}
                      />`,
                  )}
                </div>
                ${settled && showExpression
                  ? html`<div class="dice-formula">${expression}</div>`
                  : null}
              </div>`
            : null}

          <div class="field-info">
            <div class=${`field-value${settled ? "" : " pending-val"}`}>
              ${settled ? entry.strength.value : "?"}
            </div>
            <div class="field-owner">${nameOf(entry.seat)} のプレイ</div>
          </div>
        </div>
      </div>`;
    }

    if (pending) {
      const mine = pending.seat === mySeat;
      const formula = `${pending.faces.map((faces) => `D${faces}`).join(" + ")}${
        pending.weight > 1 ? ` × ${pending.weight}` : ""
      }`;
      return html`<div class=${`challenge-spot is-pending${mine ? " mine" : ""}`}>
        <div class="spot-main">
          <div class="field-cards challenge-cards ready">
            ${renderFieldCardList(pending.cards)}
          </div>

          <div class="challenge-dice">
            <button
              class="tray-die"
              disabled=${!mine}
              aria-label="ダイスを振る"
              onClick=${() => send({ t: "roll" })}
            >
              ${pending.faces.map(
                (faces) => html`<${Die} faces=${faces} pips=${1} rolling=${false} label="?" size=${74} />`,
              )}
            </button>
            <div class="dice-formula">${formula}</div>
            <div class="tray-hint">${mine ? "クリックして振る！" : "相手が振ります"}</div>
          </div>
        </div>
        <div class="field-owner">${nameOf(pending.seat)} がカードを出しました</div>
      </div>`;
    }

    return null;
  };

  const onHandClick = (card: CardView): void => {
    if (pending) return;
    if (view.awaiting?.type === "mutation10") {
      send({ t: "mutation10", cardId: card.id });
      return;
    }
    if (view.awaiting?.type === "mutation7") {
      if (m7Target === null) return;
      send({ t: "mutation7", targetSeat: m7Target, cardId: card.id });
      return;
    }
    if (!myTurn) return;
    toggleCard(card.id);
  };

  const showFieldSpot = view.field !== null || !staged;

  return html`<div class="screen table">
    <header class="topbar">
      <div class="brand">ダイス・ヒューゴ</div>
      <div class="chips">
        <span class="chip">部屋 ${lobby.code}</span>
        <span class="chip">ラウンド ${view.round} / 3</span>
        <span class="chip">山札 ${view.deckCount}</span>
        ${status !== "open" ? html`<span class="chip warn">再接続中</span>` : null}
        <button
          class="ghost small-btn"
          onClick=${() => {
            const next = !muted;
            setMutedState(next);
            setMuted(next);
          }}
        >
          ${muted ? "音 OFF" : "音 ON"}
        </button>
        <button class="ghost small-btn" onClick=${() => setRulesOpen(true)}>ルール</button>
        <button class="ghost small-btn" onClick=${leaveRoom}>退出</button>
      </div>
    </header>

    <section class="players">
      ${view.players
        .filter((player) => player.seat !== mySeat)
        .map(
          (player) => html`<div
            class=${`player${player.seat === view.turnSeat ? " active" : ""}${player.seat === mySeat ? " me" : ""}`}
          >
            <div class="pname">
              ${player.name}
              ${player.finishedAt
                ? html`<span class="badge done">あがり${player.rank ? ` ${player.rank}位` : ""}</span>`
                : null}
            </div>
            <div class="pmeta">
              <span class="mini-hand" aria-label="手札 ${player.handCount}枚">
                ${Array.from({ length: player.handCount }).map(() => html`<i class="mini-card"></i>`)}
              </span>
              <span>${player.score}点</span>
            </div>
          </div>`,
        )}
    </section>

    <section class="board">
      <div class="field-slot">
        <div class=${`field${view.field?.turnover ? " turnover" : ""}${staged ? " is-staged" : ""}`}>
          <div class="table-center">
            ${showFieldSpot
              ? html`<div
                  class=${`field-spot${staged && view.field ? " pushed" : ""}${fieldKnocked ? " knocked" : ""}`}
                >
                  ${view.field
                    ? html`<div class="spot-main">
                        <div class="field-cards">
                          ${renderFieldCardList(view.field.cards)}
                          ${view.field.dice.length > 0
                            ? html`<span class="field-pips">${view.field.dice.map((die) => die.pips).join("+")}</span>`
                            : null}
                        </div>
                        <div class="field-info">
                          <div class="field-value">${view.field.value}</div>
                          <div class="field-owner">${nameOf(view.field.ownerSeat)} の場札</div>
                        </div>
                      </div>`
                    : html`<div class="field-empty-box">
                        <div class="field-empty">場札なし</div>
                        <div class="field-owner">${nameOf(view.turnSeat)} から</div>
                      </div>`}
                </div>`
              : null}

            ${staged && view.field
              ? html`<div class="vs-arrow" aria-hidden="true">◀</div>`
              : null}

            ${renderChallengeSpot()}
          </div>

          <div class="deck-zone">
            <div class=${`deck-stack${deckDrawing ? " drawing" : ""}`}>
              <i class="deck-back"></i>
              <i class="deck-back"></i>
              <i class="deck-back"></i>
              ${deckDrawing
                ? Array.from({ length: Math.min(drawCount, 4) }).map(
                    (_, idx) =>
                      html`<i
                        class="draw-flyer"
                        style=${`animation-delay:${idx * 90}ms`}
                      ></i>`,
                  )
                : null}
            </div>
            <span class="deck-count">山札 ${view.deckCount}</span>
          </div>

          ${view.field?.turnover
            ? html`<div class="turnover-tag">ターンオーバー中：小さい数字が強い</div>`
            : null}
        </div>
      </div>

      <div class="status">${statusText}</div>

      <ul class="log">
        ${recent.map((entry) => html`<li>${describeEvent(entry, nameOf)}</li>`)}
      </ul>
    </section>

    <section class="handarea">
      <div class="hand">
        ${handCards.map((card, index) =>
          cardButton(card, {
            picked: selected.includes(card.id),
            disabled: !myTurn && !awaitingMe,
            index,
            dealing,
            onClick: () => onHandClick(card),
          }),
        )}
      </div>
      <div class="controls">
        <button
          class="primary"
          disabled=${!myTurn || awaitingMe || selected.length === 0 || presentation !== null || pending !== null}
          onClick=${() => send({ t: "play", cardIds: selected })}
        >
          出す${selected.length > 0 ? `（${selected.length}枚）` : ""}
        </button>
        <button
          class="ghost"
          disabled=${!myTurn || awaitingMe || view.field === null || presentation !== null || pending !== null}
          onClick=${() => send({ t: "pass" })}
        >
          パス
        </button>
        <span class="small">${view.me.score}点${view.me.rank ? ` / ${view.me.rank}位` : ""}</span>
      </div>
    </section>

    ${mutationPendingMe
      ? html`<div class="overlay">
          <div class="dialog">
            <h2>突然変異カード</h2>
            <p class="small">
              トップと3点以上差がついています。山から1枚引くと手札が9枚になります。引きますか？
            </p>
            <div class="dialog-actions">
              <button class="primary" onClick=${() => send({ t: "mutation", take: true })}>引く</button>
              <button class="ghost" onClick=${() => send({ t: "mutation", take: false })}>見送る</button>
            </div>
          </div>
        </div>`
      : null}

    ${awaitingMe && view.awaiting?.type === "mutation10"
      ? html`<div class="overlay">
          <div class="dialog">
            <h2>手札を1枚捨てる</h2>
            <p class="small">捨てるカードを手札から選んでください。</p>
          </div>
        </div>`
      : null}

    ${awaitingMe && view.awaiting?.type === "mutation7"
      ? html`<div class="overlay">
          <div class="dialog">
            <h2>手札を1枚渡す</h2>
            <p class="small">渡す相手を選んでから、手札のカードを選んでください。</p>
            <div class="targets">
              ${view.players
                .filter((p) => p.seat !== mySeat && p.handCount > 0)
                .map(
                  (p) => html`<button
                    class=${`ghost${m7Target === p.seat ? " picked" : ""}`}
                    onClick=${() => setM7Target(p.seat)}
                  >
                    ${p.name}（${p.handCount}枚）
                  </button>`,
                )}
            </div>
          </div>
        </div>`
      : null}

    ${view.phase === "roundEnd" && lastRound
      ? html`<div class="overlay">
          <div class="dialog">
            <h2>ラウンド ${lastRound.round} の結果</h2>
            <table class="scores">
              <thead>
                <tr><th>順位</th><th>プレイヤー</th><th>ダイス</th><th>得点</th></tr>
              </thead>
              <tbody>
                ${scoreRows.map((row, index) => {
                  const revealed = index < scoredRows;
                  const rolling = index === scoringRow;
                  const faces = row.rank > 0 ? rankDieFaces(row.rank, lastRound.round) : null;
                  return html`<tr class=${revealed ? "scored" : "waiting"}>
                    <td>${row.rank > 0 ? `${row.rank}位` : "—"}</td>
                    <td>${nameOf(row.seat)}</td>
                    <td>
                      ${(() => {
                        if (row.rank <= 0) return revealed ? "—" : html`<span class="score-wait">…</span>`;
                        if (faces === null || faces === "fixed") {
                          return revealed ? "固定1点" : html`<span class="score-wait">…</span>`;
                        }
                        return html`<${Die}
                          faces=${faces}
                          pips=${row.roll ?? 1}
                          rolling=${rolling}
                          label=${revealed ? undefined : "?"}
                          size=${38}
                        />`;
                      })()}
                    </td>
                    <td>${revealed ? row.points : ""}</td>
                  </tr>`;
                })}
              </tbody>
            </table>
            <div class="dialog-actions">
              <button class="primary" onClick=${() => send({ t: "nextRound" })}>
                ${view.round >= 3 ? "最終結果へ" : "次のラウンドへ"}
              </button>
            </div>
          </div>
        </div>`
      : null}

    ${view.phase === "gameEnd"
      ? html`<div class="overlay">
          <div class="dialog">
            <h2>ゲーム終了</h2>
            <ol class="ranking">
              ${view.players
                .slice()
                .sort((a, b) => b.score - a.score)
                .map(
                  (player) => html`<li>
                    <span>${player.name}</span>
                    <strong>${player.score}点</strong>
                  </li>`,
                )}
            </ol>
            <p class="small">
              ${view.winnerSeats.map((seat) => nameOf(seat)).join("・")} の勝ちです。
            </p>
            <div class="dialog-actions">
              <button class="ghost" onClick=${leaveRoom}>部屋を出る</button>
              ${mySeat === lobby.hostSeat
                ? html`<button class="primary" onClick=${() => send({ t: "start" })}>もう一度</button>`
                : null}
            </div>
          </div>
        </div>`
      : null}

    ${rulesOpen
      ? html`<div class="overlay" onClick=${() => setRulesOpen(false)}>
          <div class="dialog rules" onClick=${(event: Event) => event.stopPropagation()}>
            <h2>ルール</h2>
            <p>手札8枚から始め、場札より強いカードを出して手札を減らします。先に使い切った人から順位カードを取り、ラウンドに応じたダイスの出目が得点になります。</p>
            <ul>
              <li>数字カードは同じ数字をまとめて出せます。強さは数字×枚数。</li>
              <li>ダイスカードは出してから振ります。複数枚でも振るのは1回で、出目×枚数。</li>
              <li>場札と同点以下なら敗退。出したカードを捨てて、同じ枚数を山から引きます。</li>
              <li>場札が8になるとターンオーバー。場が流れるまで小さい数字が強くなります。</li>
              <li>他の全員が場札を更新できないまま一周すると場が流れ、最後に場札を出した人から再開します。</li>
              <li>ジョーカーは数字なら3〜9、ダイスならD20以外と一緒に出すと枚数が1枚増えます。単体で出すと必ず敗退します。</li>
              <li>ラウンド終了時、トップと3点以上差がある人は突然変異カードを1枚引けます。効果は制圧に成功したときだけ発動します。</li>
            </ul>
            <div class="dialog-actions">
              <button class="ghost" onClick=${() => setRulesOpen(false)}>閉じる</button>
            </div>
          </div>
        </div>`
      : null}

    ${errorToast}
  </div>`;
}

function describeEvent(entry: LogEntry, nameOf: (seat: number) => string): string {
  switch (entry.type) {
    case "roundStart":
      return `ラウンド${entry.round} 開始（親: ${nameOf(entry.leaderSeat)}）`;
    case "play": {
      const cards = entry.cards
        .map((card) => {
          if (card.kind === "number") return String(card.value);
          if (card.kind === "dice") return `D${card.faces}`;
          if (card.kind === "joker") return "ジョーカー";
          return mutationFace(card.code);
        })
        .join("+");
      const dice = entry.strength.dice.map((die) => `D${die.faces}=${die.pips}`).join(" ");
      return `${nameOf(entry.seat)}: ${cards}${dice ? `（${dice}）` : ""} → ${entry.strength.value} ${entry.result === "conquer" ? "制圧" : "敗退"}`;
    }
    case "pass":
      return `${nameOf(entry.seat)}: パス`;
    case "place":
      return `${nameOf(entry.seat)}: ${entry.cards
        .map((card) => {
          if (card.kind === "number") return String(card.value);
          if (card.kind === "dice") return `D${card.faces}`;
          if (card.kind === "joker") return "ジョーカー";
          return mutationFace(card.code);
        })
        .join("+")} を出した（ダイス待ち）`;
    case "flow":
      return `場が流れた（親: ${nameOf(entry.leaderSeat)}）`;
    case "finish":
      return `${nameOf(entry.seat)}: あがり${entry.rank ? ` ${entry.rank}位` : ""}`;
    case "mutation":
      return `${nameOf(entry.seat)}: 突然変異${mutationFace(entry.code)}（${mutationHint(entry.code)}）`;
    case "score":
      return `ラウンド${entry.round} の得点を計算`;
    case "gameEnd":
      return "ゲーム終了";
  }
}




