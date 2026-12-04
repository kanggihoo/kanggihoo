// 자체 검사 (SPEC.md 10절). 합성 fixture만 쓴다. 실행: node --test check.ts
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { pathToFileURL } from "node:url";
import zlib from "node:zlib";
import {
  agyCall,
  CACHE_VERSION,
  type Cache,
  type Call,
  costOf,
  dedupAll,
  localDate,
  newCodexState,
  parseAgyDb,
  parseClaude,
  parseCodex,
  priceOf,
  type Source,
  summarize,
  updateCache,
  windowStart,
} from "./build.ts";
import { type Card, colorLevel, renderCard } from "./render.ts";

const J = JSON.stringify;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "usage-card-check-"));
const newCache = (): Cache => ({ version: CACHE_VERSION, files: {} });
const sum = (calls: Call[]) =>
  calls.reduce(
    (s, c) => ({
      input: s.input + c.input,
      output: s.output + c.output,
      cache_read: s.cache_read + c.cache_read,
      cache_write: s.cache_write + c.cache_write,
    }),
    { input: 0, output: 0, cache_read: 0, cache_write: 0 },
  );

// ── fixture

const claudeLine = (id: string, ts: string, output: number) =>
  J({
    type: "assistant",
    timestamp: ts,
    requestId: "req",
    message: {
      id,
      model: "claude-opus-5-5",
      usage: {
        input_tokens: 10,
        output_tokens: output,
        output_tokens_details: { thinking_tokens: 3 },
        cache_read_input_tokens: 100,
        cache_creation_input_tokens: 50,
        cache_creation: { ephemeral_5m_input_tokens: 30, ephemeral_1h_input_tokens: 20 },
      },
    },
  });

const CLAUDE = `${[
  claudeLine("m1", "2026-12-01T00:00:02Z", 5),
  claudeLine("m1", "2026-12-01T00:00:01Z", 20),
  claudeLine("m1", "2026-12-01T00:00:03Z", 12),
  J({ type: "user", message: { content: "usage" } }),
  claudeLine("m2", "2026-12-01T00:01:00Z", 7),
  J({ type: "assistant", timestamp: "2026-12-01T00:02:00Z", message: { id: "m3", model: "<synthetic>", usage: {} } }),
].join("\n")}\n`;

type U = { input_tokens: number; cached_input_tokens: number; output_tokens: number; reasoning_output_tokens: number };
const u = (i: number, c: number, o: number, r = 0): U => ({
  input_tokens: i,
  cached_input_tokens: c,
  output_tokens: o,
  reasoning_output_tokens: r,
});
const meta = (id: string, parent?: string) =>
  J({ type: "session_meta", timestamp: "2026-12-01T00:00:00Z", payload: { id, forked_from_id: parent } });
const ctx = J({ type: "turn_context", timestamp: "2026-12-01T00:00:00Z", payload: { model: "gpt-6.1-sol" } });
const tc = (ts: string, total: U, last?: U) =>
  J({
    type: "event_msg",
    timestamp: ts,
    payload: { type: "token_count", info: { total_token_usage: total, last_token_usage: last } },
  });
const rec = (ts: string, rid: string, usage: U) =>
  J({ type: "token_usage_record", timestamp: ts, payload: { response_id: rid, usage } });
const lines = (...l: string[]) => `${l.join("\n")}\n`;

// 정상 2, 같은 total 재기록 1, last 없이 total만 1 (+ rate-limit ping)
const CODEX_B = lines(
  meta("s-b"),
  ctx,
  tc("2026-12-01T01:00:00Z", u(100, 40, 10), u(100, 40, 10)),
  J({ type: "event_msg", timestamp: "2026-12-01T01:00:01Z", payload: { type: "token_count", info: null } }),
  tc("2026-12-01T01:01:00Z", u(250, 100, 30, 5), u(150, 60, 20, 5)),
  tc("2026-12-01T01:02:00Z", u(250, 100, 30, 5), u(150, 60, 20, 5)),
  tc("2026-12-01T01:03:00Z", u(300, 120, 40, 5)),
);
const CODEX_A = lines(
  meta("s-a"),
  ctx,
  rec("2026-12-01T02:00:00Z", "r1", u(100, 0, 10)),
  tc("2026-12-01T02:00:01Z", u(100, 0, 10), u(100, 0, 10)),
  rec("2026-12-01T02:01:00Z", "r2", u(50, 20, 5)),
  tc("2026-12-01T02:01:01Z", u(150, 20, 15), u(50, 20, 5)),
);
const CODEX_B_SUM = { input: 60 + 90 + 30, output: 10 + 20 + 10, cache_read: 40 + 60 + 20, cache_write: 0 };

function writeSource(dir: string, name: string, body: string | Uint8Array, agent: Source["agent"]): Source {
  const p = path.join(dir, name);
  fs.writeFileSync(p, body);
  return { path: p, agent };
}

// protobuf 인코딩
const varint = (n: number): number[] => {
  const out: number[] = [];
  let v = n;
  while (v >= 128) {
    out.push((v % 128) | 128);
    v = Math.floor(v / 128);
  }
  out.push(v);
  return out;
};
const pv = (no: number, v: number) => [...varint(no * 8), ...varint(v)];
const pb = (no: number, b: number[] | string) => {
  const bytes = typeof b === "string" ? [...new TextEncoder().encode(b)] : b;
  return [...varint(no * 8 + 2), ...varint(bytes.length), ...bytes];
};
const AGY_SEC = Date.parse("2026-11-20T03:04:05Z") / 1000;
const agyRow = (chatExtra: number[]) =>
  Uint8Array.from(
    pb(1, [
      ...pb(4, [...pv(2, 1200), ...pv(3, 345), ...pv(5, 9000), ...pv(9, 300), ...pv(10, 45), ...pb(11, "resp-xyz")]),
      ...pb(9, pb(4, pv(1, AGY_SEC))),
      ...chatExtra,
    ]),
  );

// ── 검사

test("Claude: 같은 message.id 3줄 → Call 1개, 필드별 최댓값, 가장 이른 시각", () => {
  const calls = [...parseClaude(CLAUDE).values()];
  assert.equal(calls.length, 2);
  const m1 = calls.find((c) => c.dedup_key === "claude:m1");
  assert.ok(m1);
  assert.equal(m1.output, 20);
  assert.equal(m1.ts, "2026-12-01T00:00:01.000Z");
  assert.equal(m1.cache_write, 50);
  assert.equal(m1.cache_write_1h, 20);
});

test("Codex (b): token_count 증분 합, cached는 input에서 빠진다", () => {
  const calls = parseCodex(CODEX_B, newCodexState("x"));
  assert.equal(calls.length, 3);
  assert.deepEqual(sum(calls), CODEX_B_SUM);
  assert.ok(calls.every((c) => c.model === "gpt-6.1-sol" && !c.estimated));
});

test("Codex (a)+(b): record와 바로 뒤 token_count 쌍 2개 → 응답 2개", () => {
  const calls = parseCodex(CODEX_A, newCodexState("x"));
  assert.deepEqual(
    calls.map((c) => c.dedup_key),
    ["codex:s-a:resp:r1", "codex:s-a:resp:r2"],
  );
  assert.deepEqual(sum(calls), { input: 130, output: 15, cache_read: 20, cache_write: 0 });
});

test("Codex .zst: 압축본도 같은 결과, .jsonl → .zst로 바뀌어도 합계 유지", () => {
  const dir = tmp();
  const cache = newCache();
  const plain = writeSource(dir, "rollout-b.jsonl", CODEX_B, "codex");
  updateCache(cache, [plain]);
  const before = dedupAll(Object.values(cache.files));
  assert.deepEqual(sum(before), CODEX_B_SUM);

  fs.rmSync(plain.path);
  const zst = writeSource(dir, "rollout-b.jsonl.zst", zlib.zstdCompressSync(CODEX_B), "codex");
  const stats = updateCache(cache, [zst]);
  assert.equal(stats.gone, 1);
  assert.equal(stats.new, 1);
  assert.deepEqual(sum(cache.files[zst.path]?.calls ?? []), CODEX_B_SUM);
  const after = dedupAll(Object.values(cache.files));
  assert.equal(after.length, before.length);
  assert.deepEqual(sum(after), CODEX_B_SUM);
});

test("agy: 직접 인코딩한 protobuf 1행", () => {
  const c = agyCall(agyRow(pb(19, "gemini-4-neon")), "db:0", null, "2026-01-01T00:00:00.000Z");
  assert.ok(c);
  assert.equal(c.input, 1200);
  assert.equal(c.output, 345); // #3 (thinking + response)
  assert.equal(c.cache_read, 9000);
  assert.equal(c.model, "gemini-4-neon");
  assert.equal(c.ts, new Date(AGY_SEC * 1000).toISOString());
  assert.equal(c.dedup_key, "agy:resp-xyz");
  assert.equal(c.estimated, false);

  // #19가 없으면 placeholder enum(#20 model_enum)으로 추정
  const p = agyCall(agyRow(pb(20, [...pb(1, "model_enum"), ...pb(2, "MODEL_PLACEHOLDER_M18")])), "db:1", null, "x");
  assert.equal(p?.model, "gemini-3-flash");
  assert.equal(p?.estimated, true);
});

test("증분: 반으로 나눠 appended로 두 번 처리 = 한 번에 처리, 지워도 합계 유지(gone)", () => {
  for (const [agent, body] of [
    ["claude", CLAUDE],
    ["codex", CODEX_B],
    ["codex", CODEX_A],
  ] as const) {
    const dir = tmp();
    const once = newCache();
    const full = writeSource(dir, `once-${agent}.jsonl`, body, agent);
    updateCache(once, [full]);

    const cache = newCache();
    const src = writeSource(dir, `half-${agent}.jsonl`, body.slice(0, Math.floor(body.length / 2)), agent);
    assert.equal(updateCache(cache, [src]).new, 1);
    fs.appendFileSync(src.path, body.slice(Math.floor(body.length / 2)));
    assert.equal(updateCache(cache, [src]).appended, 1, agent);
    assert.equal(updateCache(cache, [src]).unchanged, 1, agent);

    // 파일 단위(전역 dedup 전) Call 수도 같아야 한다. 처음부터 다시 읽으면 record가 두 번 들어간다
    assert.equal(cache.files[src.path]?.calls.length, once.files[full.path]?.calls.length, agent);
    const a = dedupAll(Object.values(once.files));
    const b = dedupAll(Object.values(cache.files));
    assert.deepEqual(sum(b), sum(a), agent);
    assert.deepEqual(b.map((c) => c.dedup_key).sort(), a.map((c) => c.dedup_key).sort(), agent);

    fs.rmSync(src.path);
    assert.equal(updateCache(cache, []).gone, 1);
    assert.equal(cache.files[src.path]?.gone, true);
    assert.deepEqual(sum(dedupAll(Object.values(cache.files))), sum(a), agent);
  }
});

test("캐시 version이 바뀌면 gone이 아닌 항목만 다시 읽고 gone은 남긴다", () => {
  const dir = tmp();
  const cache = newCache();
  const live = writeSource(dir, "live.jsonl", CLAUDE, "claude");
  const dead = writeSource(dir, "dead.jsonl", CLAUDE.replaceAll("m1", "d1").replaceAll("m2", "d2"), "claude");
  updateCache(cache, [live, dead]);
  fs.rmSync(dead.path);
  updateCache(cache, [live]);
  cache.version = -1;
  const stats = updateCache(cache, [live]);
  assert.equal(stats.new, 1);
  assert.equal(cache.files[dead.path]?.gone, true);
  assert.equal(dedupAll(Object.values(cache.files)).length, 4);
});

test("비용: 공식, 모델명 매칭, PRICE_OVERRIDES 구간", () => {
  const table = {
    "test-model": {
      input_cost_per_token: 1e-6,
      output_cost_per_token: 2e-6,
      cache_read_input_token_cost: 1e-7,
      cache_creation_input_token_cost: 1.25e-6,
    },
    "gemini/gemini-4-hydrogen": { input_cost_per_token: 1.5e-6, output_cost_per_token: 7.5e-6 },
  };
  const call: Call = {
    agent: "claude",
    model: "test-model",
    ts: "2026-12-01T00:00:00.000Z",
    input: 1000,
    output: 100,
    cache_read: 1000,
    cache_write: 400,
    cache_write_1h: 100,
    dedup_key: "k",
    estimated: false,
  };
  const p = priceOf("test-model", call.ts, table);
  assert.ok(p);
  // 1000×1 + 100×2 + 1000×0.1 + 300×1.25 + 100×(1.25×1.6), 100만 토큰당
  assert.ok(Math.abs(costOf(call, p) - (1000 + 200 + 100 + 375 + 200) / 1e6) < 1e-12);

  const h = priceOf("gemini-4-hydrogen-tiered-xhigh", call.ts, table); // 접미사 제거 + gemini/ 접두
  assert.equal(h?.input, 1.5e-6);
  assert.equal(h?.cacheRead, 1.5e-6); // cache read 단가가 없으면 input 단가
  assert.equal(h?.cacheWrite, 0);
  assert.equal(priceOf("no-such-model", call.ts, table), null);
  assert.equal(priceOf("constructor", call.ts, table), null);

  const before = priceOf("gemini-3.8-flash-n", "2026-12-31T23:59:00.000Z", {});
  const after = priceOf("gemini-3.8-flash-n", "2027-01-01T00:00:00.000Z", {});
  assert.equal(before?.input, 0.75e-6);
  assert.equal(after?.input, 1.5e-6);
});

test("Codex fork: 자식이 다른 시각으로 다시 기록한 부모 total은 한 번만 센다(중첩 fork 포함)", () => {
  const dir = tmp();
  const parent = lines(
    meta("P"),
    ctx,
    tc("2026-12-01T12:44:29Z", u(100, 0, 10), u(100, 0, 10)),
    tc("2026-12-01T12:45:00Z", u(300, 0, 30), u(200, 0, 20)),
    tc("2026-12-01T12:46:00Z", u(600, 0, 60), u(300, 0, 30)),
  );
  const child = lines(
    meta("C", "P"),
    ctx,
    tc("2026-12-01T13:27:01Z", u(100, 0, 10), u(100, 0, 10)),
    tc("2026-12-01T13:27:02Z", u(300, 0, 30), u(200, 0, 20)),
    tc("2026-12-01T13:30:00Z", u(650, 0, 65), u(350, 0, 35)),
  );
  const grandchild = lines(meta("G", "C"), ctx, tc("2026-12-01T14:00:00Z", u(100, 0, 10), u(100, 0, 10)));
  const cache = newCache();
  updateCache(cache, [
    writeSource(dir, "rollout-p.jsonl", parent, "codex"),
    writeSource(dir, "rollout-c.jsonl", child, "codex"),
    writeSource(dir, "rollout-g.jsonl", grandchild, "codex"),
  ]);
  const calls = dedupAll(Object.values(cache.files));
  assert.deepEqual(sum(calls), { input: 600 + 350, output: 60 + 35, cache_read: 0, cache_write: 0 });
  // 다시 기록된 줄은 부모의 시각을 남긴다
  assert.ok(calls.some((c) => c.ts === "2026-12-01T12:44:29.000Z"));
});

test("agy WAL: WAL에만 있는 행도 읽힌다", () => {
  const dir = tmp();
  const p = path.join(dir, "conv.db");
  const w = new DatabaseSync(p);
  try {
    w.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;");
    w.exec("CREATE TABLE gen_metadata(idx INTEGER PRIMARY KEY, data BLOB)");
    w.prepare("INSERT INTO gen_metadata VALUES (?, ?)").run(0, agyRow(pb(19, "gemini-4-neon")));
    assert.ok(fs.statSync(`${p}-wal`).size > 0);
    // immutable 단독으로 열면 WAL을 읽지 않아 테이블이 없다
    const imm = new DatabaseSync(`${pathToFileURL(p).href}?immutable=1`, { readOnly: true });
    assert.throws(() => imm.prepare("SELECT * FROM gen_metadata").all(), /no such table/);
    imm.close();

    const calls = parseAgyDb(p);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.input, 1200);
  } finally {
    w.close();
  }
});

test("색 단계: 토큰은 있는데 비용이 0인 날은 1", () => {
  assert.equal(colorLevel(0, 0, 10), 0);
  assert.equal(colorLevel(100, 0, 10), 1);
  assert.equal(colorLevel(100, 0, 0), 1);
  assert.equal(colorLevel(100, 2, 10), 1);
  assert.equal(colorLevel(100, 4.9, 10), 2);
  assert.equal(colorLevel(100, 7, 10), 3);
  assert.equal(colorLevel(100, 10, 10), 4);
});

test("집계: 서울 날짜로 자르고, 기간은 53주, 가격 미확인 비율", () => {
  assert.equal(localDate("2026-12-04T14:59:59Z"), "2026-12-04");
  assert.equal(localDate("2026-12-04T15:00:00Z"), "2026-12-05");
  for (const today of ["2026-12-05", "2026-12-06", "2027-03-01"]) {
    const start = windowStart(today);
    assert.equal(new Date(`${start}T00:00:00Z`).getUTCDay(), 0);
    const days = (Date.parse(today) - Date.parse(start)) / 86_400_000 + 1;
    assert.equal(Math.ceil(days / 7), 53, today);
  }
  const calls = [...parseClaude(CLAUDE).values(), ...parseClaude(claudeLine("m9", "2026-12-04T15:30:00Z", 1)).values()];
  const { cards, daily } = summarize(calls, {}, "2026-12-05");
  const yearDays = (Date.parse("2026-12-05") - Date.parse(windowStart("2026-12-05"))) / 86_400_000 + 1;
  assert.deepEqual(
    cards.map((c) => [c.period, c.cols, c.rows, c.cells.length]),
    [
      ["1y", 53, 7, yearDays],
      ["30d", 5, 7, 30],
      ["7d", 24, 7, 168],
    ],
  );
  for (const c of cards) {
    assert.equal(c.activeDays, 2, c.period); // 12-01, 그리고 UTC 12-04 15:30 = 서울 12-05 00:30
    assert.equal(c.unpricedShare, 1, c.period);
    assert.equal(c.tokens, cards[0]?.tokens, c.period);
  }
  // 7d는 서울 시각의 시간 칸에 들어간다: 12-01 00:00Z → 09시, 12-04 15:30Z → 12-05 00시
  const week = cards[2]?.cells ?? [];
  assert.equal(week.find((c) => c.label === "2026-12-01 09:00")?.row, 2);
  assert.ok((week.find((c) => c.label === "2026-12-01 09:00")?.tokens ?? 0) > 0);
  const midnight = week.find((c) => c.label === "2026-12-05 00:00");
  assert.deepEqual([midnight?.col, midnight?.row, (midnight?.tokens ?? 0) > 0], [0, 6, true]);
  assert.equal(daily[0]?.tokens_nocache, 10 + 20 + 10 + 7);
  assert.equal(summarize(calls, {}, "2028-01-01").cards[0]?.tokens, 0); // 기간 밖
});

test("렌더: well-formed XML, 칸마다 rect 3개와 호버 title, 등장 애니메이션", () => {
  const calls = [...parseClaude(CLAUDE).values(), ...parseCodex(CODEX_B, newCodexState("x"))];
  for (const card of summarize(calls, {}, "2026-12-05").cards) {
    card.unpricedShare = 0.5;
    card.estimated = true;
    for (const theme of ["dark", "light"] as const) {
      const svg = renderCard(card, theme);
      execFileSync("xmllint", ["--noout", "-"], { input: svg });
      const gridStart = svg.indexOf('<g id="grid"');
      const grid = svg.slice(gridStart, svg.indexOf("</g>\n", gridStart)); // 툴팁에 줄바꿈이 있어 격자 끝은 </g>+줄바꿈으로 찾는다
      const rects = grid.match(/<rect /g)?.length ?? 0;
      assert.equal(rects, card.cells.length * 3, card.period);
      assert.ok(rects <= card.cols * card.rows * 3);
      assert.equal(grid.match(/<title>/g)?.length, card.cells.length, card.period);
      assert.ok(svg.includes("@keyframes rise") && grid.includes('class="c" style="animation-delay:'));
      assert.ok(svg.includes("가격 미확인 50.0%") && svg.includes("추정 포함"));
    }
  }
  const week = renderCard(summarize(calls, {}, "2026-12-05").cards[2] as Card, "dark");
  assert.ok(week.includes("<title>2026-12-01 09:00 — "), "시간 칸 툴팁");
  assert.ok(week.includes("Claude Code "), "툴팁의 에이전트별 내역");
});
