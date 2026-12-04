import { h } from "preact";
import { useEffect, useState } from "preact/hooks";
import htmImport from "htm";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Template = (strings: TemplateStringsArray, ...values: unknown[]) => any;
const html = (htmImport as unknown as { bind(h: unknown): Template }).bind(h);

/** 面数ごとのシルエット。物理ダイスの見た目に寄せる。 */
const SHAPES: Record<number, string> = {
  4: "50,6 95,92 5,92",
  6: "14,10 86,10 86,90 14,90",
  8: "50,4 94,50 50,96 6,50",
  12: "50,4 88,22 94,62 68,94 32,94 6,62 12,22",
  20: "50,3 90,27 90,73 50,97 10,73 10,27",
};

const COLORS: Record<number, string> = {
  4: "#7fd6a2",
  6: "#8fb9f2",
  8: "#ff8b74",
  12: "#e8618f",
  20: "#5fe3c0",
};

export interface DieProps {
  faces: number;
  pips: number;
  rolling: boolean;
  size?: number;
  /** 出目の代わりに表示する文字（振る前の「?」など）。 */
  label?: string;
}

export function Die({ faces, pips, rolling, size = 64, label }: DieProps) {  const [shown, setShown] = useState(pips);

  useEffect(() => {
    if (!rolling) {
      setShown(pips);
      return;
    }
    const timer = window.setInterval(() => {
      setShown(1 + Math.floor(Math.random() * faces));
    }, 55);
    return () => window.clearInterval(timer);
  }, [rolling, faces, pips]);

  const display = label ?? String(shown);

  const color = COLORS[faces] ?? "#8fb9f2";
  const shape = SHAPES[faces] ?? SHAPES[6];

  return html`<span
    class=${`die${rolling ? " rolling" : ""}`}
    style=${`--die-color:${color};--die-size:${size}px;width:${size}px;height:${size}px`}
  >
    <svg viewBox="0 0 100 100" class="die-shape" aria-hidden="true">
      <polygon points=${shape} />
      <polygon points=${shape} class="die-inner" />
    </svg>
    <span class="die-face">${display}</span>
  </span>`;
}

/** 面数ごとの色。バッジやアイコンで共有する。 */
export function dieColor(faces: number): string {
  return COLORS[faces] ?? "#8fb9f2";
}

/** 小さなダイスのアイコン。効果の表示に使う。 */
export function DieIcon({ faces, size = 16 }: { faces: number; size?: number }) {
  const shape = SHAPES[faces] ?? SHAPES[6];
  const color = dieColor(faces);
  return html`<svg
    class="die-icon"
    viewBox="0 0 100 100"
    width=${size}
    height=${size}
    style=${`--die-color:${color}`}
    aria-hidden="true"
  >
    <polygon points=${shape} />
  </svg>`;
}
