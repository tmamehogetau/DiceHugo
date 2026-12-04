/**
 * カードの定義と、出された組み合わせの強さ計算。
 * ここはルールの数式だけを持ち、状態は持たない。
 */

export type DiceFaces = 4 | 6 | 8 | 12 | 20;

export type MutationCode =
  | "m1"
  | "m3"
  | "m6"
  | "m7"
  | "m10"
  | "m13"
  | "mD6x3"
  | "mD8x2"
  | "mD12p3"
  | "mD20D6";

export interface NumberCard {
  id: string;
  kind: "number";
  value: number;
}

export interface DiceCard {
  id: string;
  kind: "dice";
  faces: DiceFaces;
}

export interface JokerCard {
  id: string;
  kind: "joker";
  joker: "number" | "dice";
}

export interface MutationCard {
  id: string;
  kind: "mutation";
  code: MutationCode;
}

export type Card = NumberCard | DiceCard | JokerCard | MutationCard;

/** 数字カードの内訳（docs/rules.md 2章）。 */
export const NUMBER_COUNTS: ReadonlyArray<readonly [number, number]> = [
  [3, 5],
  [4, 6],
  [5, 4],
  [6, 3],
  [7, 2],
  [8, 1],
  [9, 1],
  [10, 1],
  [11, 1],
];

/** ダイスカードの内訳（docs/rules.md 2章）。 */
export const DICE_COUNTS: ReadonlyArray<readonly [DiceFaces, number]> = [
  [4, 6],
  [6, 10],
  [8, 8],
  [12, 4],
  [20, 4],
];

export const MUTATION_CODES: readonly MutationCode[] = [
  "m1",
  "m3",
  "m6",
  "m7",
  "m10",
  "m13",
  "mD6x3",
  "mD8x2",
  "mD12p3",
  "mD20D6",
];

/** 数字カードとして扱える突然変異の値。 */
const NUMERIC_MUTATIONS: Readonly<Partial<Record<MutationCode, number>>> = {
  m1: 1,
  m3: 3,
  m6: 6,
  m7: 7,
  m10: 10,
  m13: 13,
};

/** ダイスカードとして扱える突然変異。weight はダイス何個分か。 */
const DICE_MUTATIONS: Readonly<
  Partial<Record<MutationCode, { faces: DiceFaces; weight: number; plus3?: boolean }>>
> = {
  mD6x3: { faces: 6, weight: 3 },
  mD8x2: { faces: 8, weight: 2 },
  mD12p3: { faces: 12, weight: 1, plus3: true },
};

/** 数字カードの併用が認められている突然変異（※〜と同時に出せる）。 */
const NUMERIC_COMBINABLE: ReadonlySet<MutationCode> = new Set(["m3", "m6", "m7", "m10"]);

export function buildDeck(): Card[] {
  const deck: Card[] = [];
  for (const [value, count] of NUMBER_COUNTS) {
    for (let i = 0; i < count; i++) {
      deck.push({ id: `n${value}-${i + 1}`, kind: "number", value });
    }
  }
  for (const [faces, count] of DICE_COUNTS) {
    for (let i = 0; i < count; i++) {
      deck.push({ id: `d${faces}-${i + 1}`, kind: "dice", faces });
    }
  }
  deck.push({ id: "joker-number", kind: "joker", joker: "number" });
  deck.push({ id: "joker-dice", kind: "joker", joker: "dice" });
  return deck;
}

export function buildMutationDeck(): Card[] {
  return MUTATION_CODES.map((code) => ({ id: `mut-${code}`, kind: "mutation" as const, code }));
}

export function isMutationCode(value: string): value is MutationCode {
  return (MUTATION_CODES as readonly string[]).includes(value);
}

export type PlayError =
  | "empty"
  | "mixed"
  | "jokerNeedsPartner"
  | "numberJokerRange"
  | "diceJokerRange"
  | "inconsistentNumber"
  | "inconsistentDice"
  | "mutationCannotCombine"
  | "mutationAloneOnly";

export interface PlayStrength {
  value: number;
  /** 振ったダイス。UI の演出用。 */
  dice: Array<{ faces: DiceFaces; pips: number }>;
  /** ダイス何個分か（数字札なら枚数）。 */
  weight: number;
  /** 場札が 8 になったか（ターンオーバー発生）。 */
  turnover: boolean;
  /** ジョーカー単体。必ず敗退する。 */
  jokerOnly: boolean;
}

export type EvaluateResult =
  | { ok: true; strength: PlayStrength }
  | { ok: false; error: PlayError };

/**
 * 出されたカードの「型」だけを決める。まだダイスは振らない。
 * 振る必要があるかどうかは needsRoll で判定する。
 */
export type SetDescriptor =
  | { kind: "number"; value: number; count: number }
  | { kind: "dice"; faces: DiceFaces; weight: number; plus3: boolean }
  | { kind: "doubleDice" }
  | { kind: "jokerOnly" };

export type DescribeResult =
  | { ok: true; descriptor: SetDescriptor }
  | { ok: false; error: PlayError };

export function needsRoll(descriptor: SetDescriptor): boolean {
  return descriptor.kind === "dice" || descriptor.kind === "doubleDice";
}

export function describePlay(cards: Card[]): DescribeResult {
  if (cards.length === 0) return { ok: false, error: "empty" };

  const numberCards = cards.filter((c): c is NumberCard => c.kind === "number");
  const diceCards = cards.filter((c): c is DiceCard => c.kind === "dice");
  const numberJoker = cards.find((c): c is JokerCard => c.kind === "joker" && c.joker === "number");
  const diceJoker = cards.find((c): c is JokerCard => c.kind === "joker" && c.joker === "dice");
  const mutations = cards.filter((c): c is MutationCard => c.kind === "mutation");
  const numericMutations = mutations.filter((c) => NUMERIC_MUTATIONS[c.code] !== undefined);
  const diceMutations = mutations.filter((c) => DICE_MUTATIONS[c.code] !== undefined);

  const hasDoubleDice = mutations.some((c) => c.code === "mD20D6");
  const numberish = numberCards.length + numericMutations.length + (numberJoker ? 1 : 0);
  const diceish = diceCards.length + diceMutations.length + (diceJoker ? 1 : 0) + (hasDoubleDice ? 1 : 0);

  if (numberish > 0 && diceish > 0) return { ok: false, error: "mixed" };
  if (numberish === 0 && diceish === 0) return { ok: false, error: "empty" };

  if (diceish > 0) return describeDice(cards, diceCards, mutations, diceJoker);
  return describeNumber(cards, numberCards, numericMutations, numberJoker);
}

/** 型と出目から強さを確定する。 */
export function resolvePlay(
  descriptor: SetDescriptor,
  roll: (faces: DiceFaces) => number,
): PlayStrength {
  switch (descriptor.kind) {
    case "number": {
      const value = descriptor.value * descriptor.count;
      return { value, dice: [], weight: descriptor.count, turnover: value === 8, jokerOnly: false };
    }
    case "dice": {
      const pips = roll(descriptor.faces);
      const value = pips * descriptor.weight + (descriptor.plus3 ? 3 : 0);
      return {
        value,
        dice: [{ faces: descriptor.faces, pips }],
        weight: descriptor.weight,
        turnover: value === 8,
        jokerOnly: false,
      };
    }
    case "doubleDice": {
      const d20 = roll(20);
      const d6 = roll(6);
      const value = d20 + d6;
      return {
        value,
        dice: [
          { faces: 20, pips: d20 },
          { faces: 6, pips: d6 },
        ],
        weight: 1,
        turnover: value === 8,
        jokerOnly: false,
      };
    }
    case "jokerOnly":
      return { value: 0, dice: [], weight: 1, turnover: false, jokerOnly: true };
  }
}

/** 検証と解決をまとめて行う（テストと、振る必要がない出し方で使う）。 */
export function evaluatePlay(cards: Card[], roll: (faces: DiceFaces) => number): EvaluateResult {
  const described = describePlay(cards);
  if (!described.ok) return { ok: false, error: described.error };
  return { ok: true, strength: resolvePlay(described.descriptor, roll) };
}

function describeNumber(
  cards: Card[],
  numberCards: NumberCard[],
  mutations: MutationCard[],
  joker: JokerCard | undefined,
): DescribeResult {
  if (cards.length === 1 && joker) return { ok: true, descriptor: { kind: "jokerOnly" } };

  const values = new Set<number>();
  for (const card of numberCards) values.add(card.value);
  for (const card of mutations) {
    const v = NUMERIC_MUTATIONS[card.code];
    if (v !== undefined) values.add(v);
  }

  if (values.size > 1) return { ok: false, error: "inconsistentNumber" };
  const value = values.values().next().value;
  if (value === undefined) return { ok: false, error: "jokerNeedsPartner" };

  if (joker) {
    if (numberCards.length === 0) return { ok: false, error: "jokerNeedsPartner" };
    if (value < 3 || value > 9) return { ok: false, error: "numberJokerRange" };
  }

  if (cards.length > 1) {
    for (const card of mutations) {
      if (!NUMERIC_COMBINABLE.has(card.code)) return { ok: false, error: "mutationCannotCombine" };
    }
  }

  return { ok: true, descriptor: { kind: "number", value, count: cards.length } };
}

function describeDice(
  cards: Card[],
  diceCards: DiceCard[],
  mutations: MutationCard[],
  joker: JokerCard | undefined,
): DescribeResult {
  const doubleDice = mutations.find((c) => c.code === "mD20D6");
  if (doubleDice) {
    if (cards.length > 1) return { ok: false, error: "mutationAloneOnly" };
    return { ok: true, descriptor: { kind: "doubleDice" } };
  }

  if (cards.length === 1 && joker) return { ok: true, descriptor: { kind: "jokerOnly" } };

  const facesSet = new Set<DiceFaces>();
  for (const card of diceCards) facesSet.add(card.faces);
  for (const card of mutations) {
    const info = DICE_MUTATIONS[card.code];
    if (info) facesSet.add(info.faces);
  }

  if (facesSet.size > 1) return { ok: false, error: "inconsistentDice" };
  const faces = facesSet.values().next().value;
  if (faces === undefined) return { ok: false, error: "jokerNeedsPartner" };

  if (joker) {
    if (diceCards.length === 0) return { ok: false, error: "jokerNeedsPartner" };
    if (faces === 20) return { ok: false, error: "diceJokerRange" };
  }

  let weight = diceCards.length + (joker ? 1 : 0);
  let plus3 = false;
  for (const card of mutations) {
    const info = DICE_MUTATIONS[card.code];
    if (!info) continue;
    weight += info.weight;
    if (info.plus3) plus3 = true;
  }

  return { ok: true, descriptor: { kind: "dice", faces, weight, plus3 } };
}

export interface RankDice {
  kind: "die" | "fixed";
  faces?: DiceFaces;
  points?: number;
}

const RANK_TABLE: ReadonlyArray<readonly [RankDice, RankDice, RankDice]> = [
  [
    { kind: "die", faces: 12 },
    { kind: "die", faces: 12 },
    { kind: "die", faces: 20 },
  ],
  [
    { kind: "die", faces: 8 },
    { kind: "die", faces: 8 },
    { kind: "die", faces: 12 },
  ],
  [
    { kind: "die", faces: 6 },
    { kind: "die", faces: 6 },
    { kind: "die", faces: 8 },
  ],
  [
    { kind: "die", faces: 4 },
    { kind: "die", faces: 4 },
    { kind: "die", faces: 6 },
  ],
  [
    { kind: "fixed", points: 1 },
    { kind: "fixed", points: 1 },
    { kind: "die", faces: 4 },
  ],
];

/** 順位カードの得点方法。6位はカードが存在しない。 */
export function rankDice(rank: number, round: number): RankDice | null {
  const row = RANK_TABLE[rank - 1];
  if (!row) return null;
  return row[round - 1] ?? null;
}

/** 使う順位カードの枚数。6人戦では6位が無いので5枚。 */
export function maxRank(playerCount: number): number {
  return Math.min(playerCount, 5);
}

export function cardLabel(card: Card): string {
  switch (card.kind) {
    case "number":
      return String(card.value);
    case "dice":
      return `D${card.faces}`;
    case "joker":
      return card.joker === "number" ? "数字ジョーカー" : "ダイスジョーカー";
    case "mutation":
      return `突然変異 ${card.code}`;
  }
}
