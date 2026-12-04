/*
 * AI 사용량 카드 SVG 렌더러 (SPEC.md 7절).
 *
 * 원본: tokscale packages/frontend/src/lib/embed/renderIsometric3DSvg.ts (255ef33)
 *       와 그 import(../themes, ../format, ./embedShared)에서 쓰는 함수·상수만 가져와 고쳤다.
 *       https://github.com/junhoyeo/tokscale
 *
 * MIT License
 *
 * Copyright (c) 2025 Junho Yeo
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

export type Agent = "claude" | "codex" | "agy";
export type Theme = "dark" | "light";

export type Period = "1y" | "30d" | "7d";
export type Usage = { tokens: number; cost: number };

/** 격자 한 칸. 1y·30d는 하루(col=주, row=요일), 7d는 한 시간(col=시, row=날짜) */
export type Cell = Usage & { col: number; row: number; label: string; agents: Record<Agent, Usage> };

export type Card = {
  period: Period;
  start: string; // 기간 첫날, YYYY-MM-DD
  end: string; // 오늘, YYYY-MM-DD
  cols: number;
  rows: number;
  cells: Cell[]; // 기간 안의 모든 칸 (0인 칸 포함)
  tokens: number;
  cost: number;
  activeDays: number;
  agents: (Usage & { agent: Agent })[];
  unpricedShare: number; // 가격 미확인 토큰 비율 0..1
  estimated: boolean;
  updated: string; // YYYY-MM-DD
};

type ThemePalette = {
  surface: string;
  border: string;
  borderOpacity: number;
  text: string;
  muted: string;
  accent: string;
  divider: string;
  dividerOpacity: number;
  graphGrade: [string, string, string, string, string];
};

const LEFT_FACTOR = 0.8367; // 0.7^0.5  — d3 .darker(0.5)
const RIGHT_FACTOR = 0.7; //   0.7^1.0  — d3 .darker(1.0)

function darken(hex: string, factor: number): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v * factor)));
  return `rgb(${c(r)},${c(g)},${c(b)})`;
}

function buildFaceCSS(theme: string, grades: readonly string[]): string {
  let css = "";
  grades.forEach((hex, i) => {
    css += `.${theme}${i}-t{fill:${hex}}`;
    css += `.${theme}${i}-l{fill:${darken(hex, LEFT_FACTOR)}}`;
    css += `.${theme}${i}-r{fill:${darken(hex, RIGHT_FACTOR)}}`;
  });
  return css;
}

const THEMES: Record<Theme, ThemePalette> = {
  dark: {
    surface: "#131822",
    border: "#FFFFFF",
    borderOpacity: 0.09,
    text: "#F4F7FB",
    muted: "#A8B3C5",
    accent: "#57A5FF",
    divider: "#FFFFFF",
    dividerOpacity: 0.09,
    // 원본은 getDarkGradeColors(colorPalettes.blue)로 계산한다. 그 결과값을 그대로 적었다.
    graphGrade: ["#191F2B", "#4069b2", "#1f6feb", "#388bfd", "#79b8ff"],
  },
  light: {
    surface: "#FFFFFF",
    border: "#1F2328",
    borderOpacity: 0.14,
    text: "#1F2328",
    muted: "#59636E",
    accent: "#0969DA",
    divider: "#1F2328",
    dividerOpacity: 0.12,
    graphGrade: ["#E8ECF1", "#79B8FF", "#388BFD", "#1F6FEB", "#0D419D"],
  },
};

const FONT_STACK = "-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif";

const CELL = 10;
const W = 9;
const TAN30 = 0.5774;
const DY = +(CELL * TAN30).toFixed(2);
const RIGHT_DY = +(W * TAN30).toFixed(2);
const MAX_HEIGHT = 35;
const MIN_HEIGHT = 2;
const MIN_NON_ZERO_HEIGHT = 8;

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function formatCompact(value: number): string {
  const v = Math.max(0, Number.isFinite(value) ? value : 0);
  return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: v >= 100 ? 1 : 2 }).format(
    Math.round(v),
  );
}

function formatCurrency(value: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Math.max(0, Number.isFinite(value) ? value : 0));
}

type FittedTextOptions = {
  text: string;
  x: number;
  y: number;
  maxWidth: number;
  fill: string;
  fontSize: number;
  minFontSize?: number;
  fontWeight?: number;
  textAnchor?: "start" | "middle" | "end";
};

function estimateTextUnits(value: string): number {
  let units = 0;
  for (const character of Array.from(value)) {
    const codePoint = character.codePointAt(0) ?? 0;
    const isCombiningMark =
      (codePoint >= 0x0300 && codePoint <= 0x036f) ||
      (codePoint >= 0x1ab0 && codePoint <= 0x1aff) ||
      (codePoint >= 0x1dc0 && codePoint <= 0x1dff) ||
      (codePoint >= 0x20d0 && codePoint <= 0x20ff) ||
      (codePoint >= 0xfe20 && codePoint <= 0xfe2f);
    if (isCombiningMark) continue;
    units += codePoint > 0xff ? 1 : 0.6;
  }
  return Math.max(1, units);
}

/** 폭 예산 안에 들어가게 글자 크기를 줄여 text 노드 하나를 만든다. */
function fittedText(options: FittedTextOptions): string {
  const { text, x, y, maxWidth, fill, fontSize, minFontSize = 8, fontWeight, textAnchor = "start" } = options;
  const characterUnits = estimateTextUnits(text);
  const idealSize = maxWidth / characterUnits;
  const fittedSize = Math.min(fontSize, Math.max(minFontSize, Math.floor(idealSize * 10) / 10));
  const needsLengthAdjustment = characterUnits * fittedSize > maxWidth;
  const size = Number.isInteger(fittedSize) ? String(fittedSize) : fittedSize.toFixed(1);

  return `<text x="${x}" y="${y}" fill="${fill}" font-size="${size}"${fontWeight ? ` font-weight="${fontWeight}"` : ""}${textAnchor === "start" ? "" : ` text-anchor="${textAnchor}"`} font-family="${FONT_STACK}"${needsLengthAdjustment ? ` textLength="${maxWidth}" lengthAdjust="spacingAndGlyphs"` : ""}>${escapeXml(text)}</text>`;
}

/**
 * Isometric cube via <rect> + CSS transforms (matches github-profile-3d-contrib).
 * Top face: skewY(-30) skewX(40.89) scale(1 1.15)
 * Left face: skewY(30) scale(1 1.15)
 * Right face: translate(W dy) skewY(-30) scale(1 1.15)
 */
// 바깥 g는 위치(transform 속성), 안쪽 g는 CSS 애니메이션. CSS transform이 transform 속성을 덮어쓰므로 나눴다
function renderCube(x: number, y: number, h: number, cls: string, title: string, delayMs: number): string {
  const SCALE_Y = 1.15;
  const faceH = +(h / SCALE_Y).toFixed(1);
  const topT = `skewY(-30) skewX(40.89) scale(1 ${SCALE_Y})`;
  const leftT = `skewY(30) scale(1 ${SCALE_Y})`;
  const rightT = `translate(${W} ${RIGHT_DY}) skewY(-30) scale(1 ${SCALE_Y})`;
  const fx = x.toFixed(1);
  const fy = y.toFixed(1);

  return `<g transform="translate(${fx} ${fy})"><g class="c" style="animation-delay:${delayMs}ms"><title>${escapeXml(title)}</title><rect stroke="none" x="0" y="0" width="${W}" height="${W}" transform="${topT}" class="${cls}-t"/><rect stroke="none" x="0" y="0" width="${W}" height="${faceH}" transform="${leftT}" class="${cls}-l"/><rect stroke="none" x="0" y="0" width="${W}" height="${faceH}" transform="${rightT}" class="${cls}-r"/></g></g>`;
}

function formatShortDate(dateStr: string, includeYear: boolean): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return dateStr;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    ...(includeYear ? { year: "numeric" } : {}),
    timeZone: "UTC",
  }).format(d);
}

/** 색 단계(SPEC 7.2, D-10): 비용 기준. 토큰은 있는데 비용이 0인 날은 1. */
export function colorLevel(tokens: number, cost: number, maxCost: number): 0 | 1 | 2 | 3 | 4 {
  if (tokens <= 0) return 0;
  if (cost <= 0 || maxCost <= 0) return 1;
  const r = cost / maxCost;
  return r < 0.25 ? 1 : r < 0.5 ? 2 : r < 0.75 ? 3 : 4;
}

/** 기둥 높이(SPEC 7.1): 토큰 기준. */
export function cubeHeight(tokens: number, maxTokens: number): number {
  if (tokens <= 0 || maxTokens <= 0) return MIN_HEIGHT;
  return Math.max(
    MIN_NON_ZERO_HEIGHT,
    Math.round((tokens / maxTokens) * (MAX_HEIGHT - MIN_NON_ZERO_HEIGHT) + MIN_NON_ZERO_HEIGHT),
  );
}

const AGENT_LABEL: Record<Agent, string> = { claude: "Claude Code", codex: "Codex", agy: "Antigravity" };
const PERIOD_LABEL: Record<Period, string> = { "1y": "1 year", "30d": "30 days", "7d": "7 days · hourly" };
const FACE_PAD = +(W * TAN30).toFixed(1); // 윗면·옆면이 바닥선 위아래로 튀어나오는 양
const ANIMATION_MS = 900; // 첫 칸부터 마지막 칸까지 등장이 퍼지는 시간
// 칸이 차례로 떠오른다. backwards라 애니메이션을 지원하지 않는 곳에서도 칸은 보인다
const ANIMATION_CSS =
  ".c{animation:rise .6s ease-out backwards}@keyframes rise{from{opacity:0;transform:translateY(10px)}}@media (prefers-reduced-motion:reduce){.c{animation:none}}";

function cellTitle(c: Cell): string {
  if (c.tokens <= 0) return `${c.label} — no usage`;
  const lines = [`${c.label} — ${formatCompact(c.tokens)} tokens · ${formatCurrency(c.cost)}`];
  for (const a of Object.keys(AGENT_LABEL) as Agent[]) {
    const u = c.agents[a];
    if (u.tokens > 0) lines.push(`${AGENT_LABEL[a]} ${formatCompact(u.tokens)} · ${formatCurrency(u.cost)}`);
  }
  return lines.join("\n");
}

export function renderCard(card: Card, theme: Theme): string {
  const palette = THEMES[theme];
  const cls = theme === "dark" ? "d" : "l";
  const maxTokens = card.cells.reduce((m, c) => Math.max(m, c.tokens), 0);
  const maxCost = card.cells.reduce((m, c) => Math.max(m, c.cost), 0);

  const px = 24;
  const width = 680;
  const height = 482;
  const rx = 12;
  const railY = 386;

  // 격자를 헤더와 하단 막대 사이 영역에 맞춘다. 원본은 1년 격자 전용 고정 배율(0.86)이었다
  const { cols, rows } = card;
  const x0 = -(rows - 1) * CELL;
  const x1 = (cols - 1) * CELL + 2 * W;
  const y0 = -MAX_HEIGHT - FACE_PAD;
  const y1 = (cols + rows - 2) * DY + FACE_PAD;
  const area = { x: px, y: 76, w: width - 2 * px, h: railY - 10 - 76 };
  const scale = +Math.min(area.w / (x1 - x0), area.h / (y1 - y0), 3).toFixed(3);
  const tx = +(area.x + (area.w - (x1 - x0) * scale) / 2 - x0 * scale).toFixed(1);
  const ty = +(area.y + (area.h - (y1 - y0) * scale) / 2 - y0 * scale).toFixed(1);

  let cubes = "";
  for (const c of [...card.cells].sort((a, b) => a.col - b.col || a.row - b.row)) {
    const h = cubeHeight(c.tokens, maxTokens);
    const delay = Math.round(((c.col + c.row) / Math.max(1, cols + rows - 2)) * ANIMATION_MS);
    cubes += renderCube(
      (c.col - c.row) * CELL,
      (c.col + c.row) * DY - h,
      h,
      `${cls}${colorLevel(c.tokens, c.cost, maxCost)}`,
      cellTitle(c),
      delay,
    );
  }

  // 헤더: 제목·기간(왼쪽), 총 토큰·API 환산 비용·활동일(오른쪽)
  const range = `${PERIOD_LABEL[card.period]} · ${formatShortDate(card.start, card.start.slice(0, 4) !== card.end.slice(0, 4))} → ${formatShortDate(card.end, true)}`;
  const metrics = [
    { label: "Tokens", value: formatCompact(card.tokens), color: palette.accent },
    { label: "API 환산 비용", value: formatCurrency(card.cost), color: palette.text },
    { label: "Active days", value: String(card.activeDays), color: palette.text },
  ];
  const metricW = 110;
  const metricMarkup = metrics
    .map((m, i) => {
      const x = width - px - metricW * (metrics.length - i) + 12;
      return `<text x="${x}" y="24" fill="${palette.muted}" font-size="10" font-weight="500" font-family="${FONT_STACK}">${escapeXml(m.label)}</text>${fittedText({ text: m.value, x, y: 47, maxWidth: metricW - 16, fill: m.color, fontSize: 16, minFontSize: 9, fontWeight: 600 })}`;
    })
    .join("");

  // 하단: 에이전트 막대 3줄 + 출처 한 줄
  const total = card.tokens || 1;
  const barX = px + 96;
  const barW = 330;
  const agentMarkup = card.agents
    .map((a, i) => {
      const y = railY + 22 + i * 20;
      const share = a.tokens / total;
      const fill = Math.max(0, Math.min(barW, share * barW));
      const info = `${formatCompact(a.tokens)} · ${(share * 100).toFixed(1)}% · ${formatCurrency(a.cost)}`;
      return `<text x="${px}" y="${y}" fill="${palette.text}" font-size="11" font-weight="500" font-family="${FONT_STACK}">${AGENT_LABEL[a.agent]}</text><rect x="${barX}" y="${y - 8}" width="${barW}" height="8" rx="4" fill="${palette.divider}" fill-opacity="${palette.dividerOpacity}"/><rect x="${barX}" y="${y - 8}" width="${fill.toFixed(1)}" height="8" rx="4" fill="${palette.accent}"/>${fittedText({ text: info, x: width - px, y, maxWidth: width - px * 2 - barW - 96 - 12, fill: palette.muted, fontSize: 11, minFontSize: 8, textAnchor: "end" })}`;
    })
    .join("");
  const notes = [`API 환산 · LiteLLM 가격 · 갱신 ${card.updated}`];
  if (card.unpricedShare > 0) notes.push(`가격 미확인 ${(card.unpricedShare * 100).toFixed(1)}%`);
  if (card.estimated) notes.push("추정 포함");

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" fill="none" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="AI agent token usage, ${PERIOD_LABEL[card.period]} (Claude Code · Codex · Antigravity)">
  <title>AI agent token usage, ${PERIOD_LABEL[card.period]} (Claude Code · Codex · Antigravity)</title>
  <style>${buildFaceCSS(cls, palette.graphGrade)}${ANIMATION_CSS}</style>
  <rect width="${width}" height="${height}" rx="${rx}" fill="${palette.surface}"/>
  <text x="${px}" y="29" fill="${palette.text}" font-size="16" font-weight="600" font-family="${FONT_STACK}">AI Agent Usage</text>
  <text x="${px}" y="47" fill="${palette.muted}" font-size="10" font-family="${FONT_STACK}">${escapeXml(range)}</text>
  <g font-variant-numeric="tabular-nums">${metricMarkup}</g>
  <line x1="${px}" y1="62.5" x2="${width - px}" y2="62.5" stroke="${palette.divider}" stroke-opacity="${palette.dividerOpacity}"/>
  <g id="grid" transform="translate(${tx} ${ty}) scale(${scale})">${cubes}</g>
  <line x1="${px}" y1="${railY + 0.5}" x2="${width - px}" y2="${railY + 0.5}" stroke="${palette.divider}" stroke-opacity="${palette.dividerOpacity}"/>
  <g font-variant-numeric="tabular-nums">${agentMarkup}</g>
  ${fittedText({ text: notes.join(" · "), x: px, y: height - 14, maxWidth: width - px * 2, fill: palette.muted, fontSize: 9.5, minFontSize: 7 })}
  <rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="${rx - 0.5}" fill="none" stroke="${palette.border}" stroke-opacity="${palette.borderOpacity}"/>
</svg>
`;
}
