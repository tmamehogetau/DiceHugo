import type { CardView } from "@dicehugo/engine";

export type CardTone = "number" | "dice" | "joker" | "mutation";

export function cardTone(card: CardView): CardTone {
  return card.kind;
}

export function mutationFace(code: string): string {
  switch (code) {
    case "m1":
      return "1";
    case "m3":
      return "3";
    case "m6":
      return "6";
    case "m7":
      return "7";
    case "m10":
      return "10";
    case "m13":
      return "13";
    case "mD6x3":
      return "D6×3";
    case "mD8x2":
      return "D8×2";
    case "mD12p3":
      return "D12+3";
    case "mD20D6":
      return "D20&D6";
    default:
      return code;
  }
}

export function mutationHint(code: string): string {
  switch (code) {
    case "m1":
      return "最後の1枚なら+5点";
    case "m3":
      return "勝てば+2点";
    case "m6":
      return "自分以外が山札から1枚引く";
    case "m7":
      return "手札1枚を渡す";
    case "m10":
      return "手札1枚を捨てる";
    case "m13":
      return "13として出す";
    case "mD6x3":
      return "D6を3個分";
    case "mD8x2":
      return "D8を2個分";
    case "mD12p3":
      return "D12の出目+3";
    case "mD20D6":
      return "2個振って合計";
    default:
      return "";
  }
}

export function cardFace(card: CardView): string {
  switch (card.kind) {
    case "number":
      return String(card.value ?? "");
    case "dice":
      return `D${card.faces ?? ""}`;
    case "joker":
      return "?";
    case "mutation":
      return mutationFace(card.code ?? "");
  }
}

export function cardSub(card: CardView): string {
  switch (card.kind) {
    case "number":
      return "数字";
    case "dice":
      return "ダイス";
    case "joker":
      return card.joker === "number" ? "数字ジョーカー" : "ダイスジョーカー";
    case "mutation":
      return mutationHint(card.code ?? "");
  }
}

export function cardLabel(card: CardView): string {
  if (card.kind === "joker") return card.joker === "number" ? "数字ジョーカー" : "ダイスジョーカー";
  if (card.kind === "mutation") return `突然変異${mutationFace(card.code ?? "")}`;
  return cardFace(card);
}

/**
 * 順位カードの得点ダイス。サーバー側の実装（engine の rankDice）と同じ表を持つ。
 * 画面はエンジンをバンドルしないので、表示用にここへ写している。
 */
const RANK_DICE: Record<number, ReadonlyArray<number | "fixed">> = {
  1: [12, 12, 20],
  2: [8, 8, 12],
  3: [6, 6, 8],
  4: [4, 4, 6],
  5: ["fixed", "fixed", 4],
};

export function rankDieFaces(rank: number, round: number): number | "fixed" | null {
  const row = RANK_DICE[rank];
  if (!row) return null;
  return row[round - 1] ?? null;
}

/**
 * 札ごとの数字の色。元ゲームの「地色×数字色」の組み合わせに合わせている。
 * 地色は生成した絵に焼いてあるので、ここでは文字色だけ持つ。
 */
const CARD_INK: Record<string, string> = {
  n3: "#e2662a",
  n4: "#6b3f9e",
  n5: "#145c46",
  n6: "#8c1b3f",
  n7: "#1f4e79",
  n8: "#c81e5b",
  n9: "#dfae1f",
  n10: "#2b2a5e",
  n11: "#e2543c",
  d4: "#2f9e5a",
  d6: "#1f3a5f",
  d8: "#d9673a",
  d12: "#8c1b2e",
  d20: "#f4fbfb",
};

export function cardInk(key: string): string {
  return CARD_INK[key] ?? "#14313b";
}

/**
 * 突然変異のカードに書く効果。
 * 13は数字そのもの、ダイス系は左上のバッジで分かるので、下部の文は出さない。
 */
export function mutationEffect(code: string): string | null {
  switch (code) {
    case "m1":
      return "最後の1枚 +5点";
    case "m3":
      return "勝利点 +2";
    case "m6":
      return "自分以外1枚ドロー";
    case "m7":
      return "手札1枚を渡す";
    case "m10":
      return "手札1枚を捨てる";
    default:
      return null;
  }
}

/** ダイスの突然変異は、左上に積むダイスのアイコンで示す。 */
export function mutationDiceIcon(code: string): { faces: number[]; plus: string | null } | null {
  switch (code) {
    case "mD6x3":
      return { faces: [6, 6, 6], plus: null };
    case "mD8x2":
      return { faces: [8, 8], plus: null };
    case "mD12p3":
      return { faces: [12], plus: "+3" };
    case "mD20D6":
      return { faces: [20, 6], plus: null };
    default:
      return null;
  }
}

/** 突然変異のうち、焼いたラベルに足りない部分（×3、+3 など）。 */
export function mutationModifier(code: string): string | null {
  switch (code) {
    case "mD6x3":
      return "×3";
    case "mD8x2":
      return "×2";
    case "mD12p3":
      return "+3";
    case "mD20D6":
      return "&D6";
    default:
      return null;
  }
}

/** 絵のファイル名のキー。数字なら n7、ダイスなら d6、突然変異なら mut-m3。 */
export function artKey(card: CardView): string | null {
  if (card.kind === "number") return `n${card.value}`;
  if (card.kind === "dice") return `d${card.faces}`;
  if (card.kind === "joker") return card.joker === "number" ? "joker-number" : "joker-dice";
  if (card.kind === "mutation") return `mut-${card.code}`;
  return null;
}




