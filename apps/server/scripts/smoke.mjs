// サーバーの通し確認。ルームを作り、ボットを入れて、ダイスの「置く→振る」まで人が操作する。
// 使い方: サーバー起動中に node apps/server/scripts/smoke.mjs

import WebSocket from "ws";

const PORT = process.env.PORT ?? "8140";
const url = `ws://127.0.0.1:${PORT}/ws`;

const socket = new WebSocket(url);
let mySeat = -1;
let name = "";
let played = null;

const send = (message) => socket.send(JSON.stringify(message));

const timeout = setTimeout(() => {
  console.error("FAIL: 10秒以内にダイスの出し方が確認できませんでした");
  process.exit(1);
}, 10000);

socket.on("open", () => {
  send({ t: "hello", name: "スモーク" });
});

socket.on("message", (raw) => {
  const message = JSON.parse(String(raw));

  if (message.t === "welcome") {
    mySeat = message.seat;
    name = message.code;
    for (let i = 0; i < 2; i++) send({ t: "addBot" });
    setTimeout(() => send({ t: "start" }), 150);
    return;
  }

  if (message.t === "error") {
    console.error("error:", message.code, message.message);
    return;
  }

  if (message.t !== "state") return;
  const view = message.view;

  const mine = view.lastEvents.filter((e) => e.type === "play" && e.seat === mySeat);
  if (mine.length > 0) {
    const event = mine[mine.length - 1];
    played = event;
    const place = view.lastEvents.filter((e) => e.type === "place" && e.seat === mySeat);
    console.log(`置いた: ${place.length > 0 ? place[place.length - 1].cards.length : 0}枚`);
    console.log(`結果: ${event.strength.value} (${event.strength.dice.map((d) => `D${d.faces}=${d.pips}`).join(",")}) ${event.result}`);
    console.log(`ルーム ${name} で確認しました`);
    clearTimeout(timeout);
    socket.close();
    process.exit(0);
  }

  if (view.phase !== "play") return;

  if (view.pendingRoll && view.pendingRoll.seat === mySeat) {
    send({ t: "roll" });
    return;
  }

  if (view.turnSeat === mySeat) {
    const dice = view.me.hand.filter((card) => card.kind === "dice");
    if (dice.length > 0) {
      send({ t: "play", cardIds: [dice[0].id] });
    } else {
      // ダイスが無ければパスして次の手番を待つ
      if (view.field) send({ t: "pass" });
      else send({ t: "play", cardIds: [view.me.hand[0].id] });
    }
  }
});

socket.on("error", (error) => {
  console.error("socket error:", error.message);
  process.exit(1);
});
