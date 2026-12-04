// AI 사용량 카드 생성: 로그 수집 → Call → dedup → 일별 집계 → 비용 → SVG. 규칙은 SPEC.md를 따른다.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import zlib from "node:zlib";
import { type Agent, type Card, type Period, renderCard, type Usage } from "./render.ts";

export type { Agent };

// ───────────────────────── 공통 레코드 (2절)

export type Call = {
  agent: Agent;
  model: string;
  ts: string; // ISO, UTC
  input: number; // cache를 뺀 순수 input
  output: number; // reasoning/thinking 포함
  cache_read: number;
  cache_write: number;
  cache_write_1h: number; // cache_write 중 1시간 TTL 분량 (Claude만)
  dedup_key: string;
  estimated: boolean; // 모델명이나 시각을 추정했으면 true
};

export const tokensOf = (c: Call) => c.input + c.output + c.cache_read + c.cache_write;

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);

function iso(v: unknown): string | null {
  if (typeof v !== "string" && typeof v !== "number") return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** 같은 dedup_key: 토큰은 필드별 최댓값, 시각은 이른 쪽, 모델은 추정이 아닌 쪽 (3.1절). */
export function mergeCall(a: Call, b: Call): Call {
  const m = a.estimated && !b.estimated ? b : a;
  return {
    ...a,
    model: m.model,
    estimated: m.estimated,
    ts: a.ts.localeCompare(b.ts) <= 0 ? a.ts : b.ts, // ISO 문자열이라 사전순 = 시간순
    input: Math.max(a.input, b.input),
    output: Math.max(a.output, b.output),
    cache_read: Math.max(a.cache_read, b.cache_read),
    cache_write: Math.max(a.cache_write, b.cache_write),
    cache_write_1h: Math.max(a.cache_write_1h, b.cache_write_1h),
  };
}

function addCall(map: Map<string, Call>, c: Call): void {
  const prev = map.get(c.dedup_key);
  map.set(c.dedup_key, prev ? mergeCall(prev, c) : c);
}

// ───────────────────────── Claude Code (3.1절)

type ClaudeLine = {
  type?: string;
  timestamp?: string;
  uuid?: string;
  message?: {
    id?: string;
    model?: string;
    usage?: {
      input_tokens?: number;
      output_tokens?: number;
      cache_read_input_tokens?: number;
      cache_creation_input_tokens?: number;
      cache_creation?: { ephemeral_5m_input_tokens?: number; ephemeral_1h_input_tokens?: number };
    };
  };
};

/** JSONL 텍스트를 읽어 calls(같은 파일의 기존 Call)에 합친다. */
export function parseClaude(text: string, calls = new Map<string, Call>()): Map<string, Call> {
  for (const line of text.split("\n")) {
    if (!line.includes('"usage"')) continue;
    let o: ClaudeLine;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    const m = o.message;
    const u = m?.usage;
    const ts = iso(o.timestamp);
    const id = m?.id ?? o.uuid;
    if (o.type !== "assistant" || !m || !u || !ts || !id || m.model === "<synthetic>") continue;
    const oneHour = num(u.cache_creation?.ephemeral_1h_input_tokens);
    const split = num(u.cache_creation?.ephemeral_5m_input_tokens) + oneHour;
    addCall(calls, {
      agent: "claude",
      model: m.model ?? "unknown",
      ts,
      input: num(u.input_tokens),
      output: num(u.output_tokens), // thinking 포함. output_tokens_details는 더하지 않는다
      cache_read: num(u.cache_read_input_tokens),
      cache_write: Math.max(num(u.cache_creation_input_tokens), split),
      cache_write_1h: oneHour,
      dedup_key: `claude:${id}`,
      estimated: !m.model,
    });
  }
  return calls;
}

// ───────────────────────── Codex CLI (3.2절)

type CodexUsage = {
  input_tokens?: number;
  cached_input_tokens?: number;
  cache_read_input_tokens?: number;
  cache_write_input_tokens?: number;
  output_tokens?: number;
  reasoning_output_tokens?: number;
};

type CodexLine = {
  type?: string;
  timestamp?: string;
  payload?: {
    type?: string;
    id?: string;
    forked_from_id?: string;
    model?: string;
    response_id?: string;
    usage?: CodexUsage;
    info?: { total_token_usage?: CodexUsage; last_token_usage?: CodexUsage } | null;
  };
};

/** 이어 읽기용 파서 상태. cache.json에 그대로 저장된다 (8.2절 2번). */
export type CodexState = {
  session: string;
  parent: string | null; // forked_from_id
  model: string;
  prevTotal: CodexUsage | null;
  epoch: number; // 카운터 재시작 횟수
  ord: number; // 이벤트 순번
  afterRecord: boolean; // 직전 사용량 줄이 token_usage_record였는가
  lastTc: string; // 직전 token_count 원문 (바이트까지 같은 반복 줄 제거)
};

export function newCodexState(file: string): CodexState {
  const m = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl/i.exec(file);
  return {
    session: m?.[1] ?? path.basename(file),
    parent: null,
    model: "unknown",
    prevTotal: null,
    epoch: 0,
    ord: 0,
    afterRecord: false,
    lastTc: "",
  };
}

/** [input(cache 포함), cached, output, reasoning] */
const quad = (u: CodexUsage) => [
  num(u.input_tokens),
  Math.max(num(u.cached_input_tokens), num(u.cache_read_input_tokens)),
  num(u.output_tokens),
  num(u.reasoning_output_tokens),
];
const usageSum = (u: CodexUsage) => num(u.input_tokens) + num(u.output_tokens);

/** OpenAI 방식(input에 cache 포함)을 공통 레코드로 정규화한다. */
export function normalizeCodex(u: CodexUsage) {
  const input = num(u.input_tokens);
  const cached = Math.min(Math.max(num(u.cached_input_tokens), num(u.cache_read_input_tokens)), input);
  const cacheWrite = Math.min(num(u.cache_write_input_tokens), input - cached);
  return {
    input: input - cached - cacheWrite,
    output: num(u.output_tokens),
    cache_read: cached,
    cache_write: cacheWrite,
  };
}

/** total만 있을 때의 증분. 음수 필드가 있으면 null */
function diffUsage(cur: CodexUsage, prev: CodexUsage): CodexUsage | null {
  const [a, b] = [quad(cur), quad(prev)];
  const d = a.map((v, i) => v - (b[i] ?? 0));
  if (d.some((v) => v < 0)) return null;
  const cw = num(cur.cache_write_input_tokens) - num(prev.cache_write_input_tokens);
  return {
    input_tokens: d[0],
    cached_input_tokens: d[1],
    output_tokens: d[2],
    reasoning_output_tokens: d[3],
    cache_write_input_tokens: Math.max(0, cw),
  };
}

/** tokscale looks_like_stale_regression (codex.rs:258-273) */
function staleRegression(before: number, cur: number, last: number): boolean {
  return before > 0 && cur > 0 && last > 0 && (cur * 100 >= before * 98 || cur + 2 * last >= before);
}

/**
 * 텍스트를 이어서 파싱한다. st는 제자리에서 갱신된다.
 * dedup_key의 scope는 forked_from_id ?? session이고, 최상위 root로 바꾸는 일은 dedupAll이 한다.
 */
export function parseCodex(text: string, st: CodexState): Call[] {
  const out: Call[] = [];
  for (const line of text.split("\n")) {
    if (!/token_count|token_usage_record|turn_context|session_meta/.test(line)) continue;
    let o: CodexLine;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    const p = o.payload;
    if (!p) continue;
    if (o.type === "session_meta") {
      if (p.id) st.session = p.id;
      st.parent = p.forked_from_id ?? null;
      continue;
    }
    if (o.type === "turn_context") {
      if (p.model) st.model = p.model;
      continue;
    }
    const isRecord = o.type === "token_usage_record";
    if (!isRecord && !(o.type === "event_msg" && p.type === "token_count")) continue;
    const ts = iso(o.timestamp);
    const scope = st.parent ?? st.session;
    const emit = (u: CodexUsage, key: string) => {
      if (!ts) return;
      const n = normalizeCodex(u);
      if (n.input + n.output + n.cache_read + n.cache_write === 0) return;
      out.push({
        agent: "codex",
        model: st.model,
        ts,
        ...n,
        cache_write_1h: 0,
        dedup_key: `codex:${scope}:${key}`,
        estimated: st.model === "unknown",
      });
    };

    // (a) token_usage_record: 응답 한 번의 사용량
    if (isRecord) {
      st.ord++;
      if (!p.usage) continue;
      emit(p.usage, p.response_id ? `resp:${p.response_id}` : `ord:${st.ord}:${quad(p.usage).join(":")}`);
      st.afterRecord = true;
      continue;
    }

    // (b) token_count
    const info = p.info;
    if (!info) continue; // rate-limit ping
    if (line === st.lastTc) continue;
    st.lastTc = line;
    st.ord++;
    const total = info.total_token_usage;
    const last = info.last_token_usage;
    if (st.afterRecord) {
      // 직전 record와 같은 응답이다. 세지 않고 기준 total만 갱신한다
      st.afterRecord = false;
      if (total) st.prevTotal = total;
      continue;
    }
    const prev = st.prevTotal;
    if (total && prev && quad(total).join() === quad(prev).join()) continue; // 같은 기록의 반복

    let delta: CodexUsage | null;
    if (total && prev && usageSum(total) < usageSum(prev)) {
      if (staleRegression(usageSum(prev), usageSum(total), last ? usageSum(last) : 0)) continue;
      st.epoch++; // 카운터 재시작
      delta = last ?? null;
    } else if (last) {
      delta = last;
    } else if (total) {
      delta = prev ? diffUsage(total, prev) : total;
    } else {
      continue;
    }
    if (delta && usageSum(delta) === 0 && quad(delta)[1] === 0) continue; // 증분 0: 기준도 그대로
    if (total) st.prevTotal = total;
    if (!delta) continue;
    const key = total ? `total:${quad(total).join(":")}:r${st.epoch}` : `ord:${st.ord}:${quad(last ?? {}).join(":")}`;
    emit(delta, key);
  }
  return out;
}

// ───────────────────────── Antigravity CLI (3.3절)

type ProtoField = { n: number; v?: number; b?: Uint8Array };

/** protobuf 바이트를 필드 목록으로 푼다. 깨진 꼬리는 버린다. */
export function parseProto(buf: Uint8Array): ProtoField[] {
  const out: ProtoField[] = [];
  let i = 0;
  const varint = (): number => {
    let r = 0;
    let mul = 1;
    for (;;) {
      if (i >= buf.length) throw new Error("eof");
      const x = buf[i++] as number;
      r += (x & 0x7f) * mul;
      if (x < 0x80) return r;
      mul *= 128;
    }
  };
  try {
    while (i < buf.length) {
      const key = varint();
      const n = Math.floor(key / 8);
      const wt = key % 8;
      if (wt === 0) out.push({ n, v: varint() });
      else if (wt === 2) {
        const len = varint();
        if (i + len > buf.length) break;
        out.push({ n, b: buf.subarray(i, i + len) });
        i += len;
      } else if (wt === 1) i += 8;
      else if (wt === 5) i += 4;
      else break;
    }
  } catch {
    // 잘린 varint
  }
  return out;
}

const field = (fs: readonly ProtoField[], n: number) => fs.find((f) => f.n === n);
const sub = (f?: ProtoField) => (f?.b ? parseProto(f.b) : []);
const utf8 = new TextDecoder("utf-8", { fatal: true });
function text(f?: ProtoField): string | undefined {
  if (!f?.b) return undefined;
  try {
    return utf8.decode(f.b) || undefined;
  } catch {
    return undefined;
  }
}

/** ISO 문자열, Timestamp 서브메시지(#1 초, #2 나노초), unix varint (codeburn protoTimestampToIso) */
function protoTime(f?: ProtoField): string | null {
  if (!f) return null;
  const t = text(f);
  if (t && !Number.isNaN(Date.parse(t))) return new Date(t).toISOString();
  if (f.b) {
    const ts = parseProto(f.b);
    const sec = field(ts, 1)?.v;
    if (sec !== undefined) {
      const ms = sec * 1000 + Math.floor((field(ts, 2)?.v ?? 0) / 1e6);
      if (ms > 0) return new Date(ms).toISOString();
    }
  }
  if (f.v !== undefined && f.v > 0) return new Date(f.v < 1e12 ? f.v * 1000 : f.v).toISOString();
  return null;
}

// codeburn antigravity.ts PLACEHOLDER_MODELS (2026-10-06 카탈로그 기준)
const PLACEHOLDER_MODELS: Record<string, string> = {
  MODEL_PLACEHOLDER_M16: "gemini-3.1-pro-high",
  MODEL_PLACEHOLDER_M37: "gemini-3.1-pro-high",
  MODEL_PLACEHOLDER_M36: "gemini-3.1-pro-low",
  MODEL_PLACEHOLDER_M84: "gemini-3.5-flash-high",
  MODEL_PLACEHOLDER_M18: "gemini-3-flash",
  MODEL_PLACEHOLDER_M318: "gemini-3.8-flash-high",
  MODEL_PLACEHOLDER_M319: "gemini-3.8-flash-medium",
  MODEL_PLACEHOLDER_M320: "gemini-3.8-flash-low",
  MODEL_PLACEHOLDER_M35: "claude-sonnet-4-6",
  MODEL_PLACEHOLDER_M26: "claude-opus-4-6-thinking",
};

/** gen_metadata 한 행 → Call. stepTime은 이 generation 첫 step의 시각, fallbackTs는 .db mtime. */
export function agyCall(
  data: Uint8Array,
  fallbackKey: string,
  stepTime: string | null,
  fallbackTs: string,
): Call | null {
  const chat = sub(field(parseProto(data), 1));
  const u = sub(field(chat, 4));
  const v = (n: number) => num(field(u, n)?.v);
  const output = field(u, 3)?.v !== undefined ? v(3) : v(9) + v(10);
  const call = { input: v(2), output, cache_write: v(4), cache_read: v(5) };
  if (call.input + call.output + call.cache_read + call.cache_write === 0) return null;

  let model = text(field(chat, 19));
  let estimated = false;
  if (!model) {
    const attrs = new Map<string, string>();
    for (const f of chat) {
      if (f.n !== 20) continue;
      const pair = sub(f);
      const k = text(field(pair, 1));
      const val = text(field(pair, 2));
      if (k && val) attrs.set(k, val);
    }
    const enumName = attrs.get("model_enum") ?? "";
    model = Object.hasOwn(PLACEHOLDER_MODELS, enumName) ? PLACEHOLDER_MODELS[enumName] : undefined;
    estimated = true;
  }

  let ts = protoTime(field(sub(field(chat, 9)), 4)) ?? stepTime;
  if (!ts) {
    ts = fallbackTs;
    estimated = true;
  }
  const rid = text(field(u, 11));
  return {
    agent: "agy",
    model: model ?? "unknown",
    ts,
    ...call,
    cache_write_1h: 0,
    dedup_key: rid && /^\S+$/.test(rid) ? `agy:${rid}` : `agy:${fallbackKey}`,
    estimated,
  };
}

/** -wal에 내용이 있으면 임시 디렉터리에 .db와 -wal을 함께 복사해 열고, 없으면 immutable로 연다. */
export function withDb<T>(dbPath: string, fn: (db: DatabaseSync) => T): T {
  const wal = `${dbPath}-wal`;
  if (fs.existsSync(wal) && fs.statSync(wal).size > 0) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "usage-card-"));
    try {
      const copy = path.join(dir, "copy.db");
      fs.copyFileSync(dbPath, copy);
      fs.copyFileSync(wal, `${copy}-wal`);
      const db = new DatabaseSync(copy);
      try {
        return fn(db);
      } finally {
        db.close();
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  const db = new DatabaseSync(`${pathToFileURL(dbPath).href}?immutable=1`, { readOnly: true });
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

const bytes = (v: unknown): Uint8Array | null =>
  v instanceof Uint8Array ? v : typeof v === "string" ? new TextEncoder().encode(v) : null;

export function parseAgyDb(dbPath: string): Call[] {
  const stem = path.basename(dbPath, ".db");
  const mtime = fs.statSync(dbPath).mtime.toISOString();
  return withDb(dbPath, (db) => {
    const steps = new Map<number, Uint8Array>();
    try {
      for (const r of db.prepare("SELECT idx, metadata FROM steps").all()) {
        const b = bytes(r.metadata);
        if (b) steps.set(Number(r.idx), b);
      }
    } catch {
      // steps 테이블이 없으면 첫 step 시각 없이 간다
    }
    const calls: Call[] = [];
    for (const r of db.prepare("SELECT idx, data FROM gen_metadata ORDER BY idx").all()) {
      const data = bytes(r.data);
      if (!data) continue;
      // 첫 step 시각: root #2(step index, packed 또는 반복 varint) → steps.metadata #1
      const root = parseProto(data);
      const f2 = field(root, 2);
      // packed면 tag(field 1, varint)를 앞에 붙여 첫 값만 읽는다
      const firstIdx = f2?.b ? parseProto(Uint8Array.of(0x08, ...f2.b))[0]?.v : f2?.v;
      const stepMeta = firstIdx !== undefined ? steps.get(firstIdx) : undefined;
      const stepTime = stepMeta ? protoTime(field(parseProto(stepMeta), 1)) : null;
      const c = agyCall(data, `${stem}:${String(r.idx)}`, stepTime, mtime);
      if (c) calls.push(c);
    }
    return calls;
  });
}

// ───────────────────────── 파일 탐색 (3절, 8.2절)

export type Source = { path: string; agent: Agent };

function listFiles(dir: string, test: (rel: string) => boolean): string[] {
  try {
    return fs
      .readdirSync(dir, { recursive: true, encoding: "utf8" })
      .filter(test)
      .map((rel) => path.join(dir, rel));
  } catch {
    return [];
  }
}

export function discover(home = os.homedir(), env = process.env): Source[] {
  const claudeDir = path.join(env.CLAUDE_CONFIG_DIR ?? path.join(home, ".claude"), "projects");
  const codexDir = env.CODEX_HOME ?? path.join(home, ".codex");
  const agyDir = path.join(env.GEMINI_CLI_HOME ?? path.join(home, ".gemini"), "antigravity-cli", "conversations");

  const rollout = (rel: string) => /(^|\/)rollout-[^/]*\.jsonl(\.zst)?$/.test(rel);
  const codex = [
    ...listFiles(path.join(codexDir, "sessions"), rollout),
    ...listFiles(path.join(codexDir, "archived_sessions"), rollout),
  ];
  const plain = new Set(codex.filter((p) => p.endsWith(".jsonl")));
  return [
    ...listFiles(claudeDir, (rel) => rel.endsWith(".jsonl")).map((p) => ({ path: p, agent: "claude" as const })),
    // 압축본과 일반본이 함께 있으면 일반본만 (아직 자라는 중일 수 있다)
    ...codex
      .filter((p) => !(p.endsWith(".zst") && plain.has(p.slice(0, -4))))
      .map((p) => ({ path: p, agent: "codex" as const })),
    ...listFiles(agyDir, (rel) => !rel.includes("/") && rel.endsWith(".db")).map((p) => ({
      path: p,
      agent: "agy" as const,
    })),
  ];
}

// ───────────────────────── 증분 캐시 (8.2절)

export const CACHE_VERSION = 1;

export type Entry = {
  agent: Agent;
  fp: string[]; // [dev, ino, mtime_ns, size] (+ agy는 -wal의 mtime_ns, size)
  offset: number; // 마지막 완전한 줄의 끝 (.jsonl만)
  state?: CodexState;
  calls: Call[]; // 토큰만. 비용 없음
  gone?: boolean;
};
export type Cache = { version: number; files: Record<string, Entry> };

export function fingerprint(s: Source): string[] {
  const st = fs.statSync(s.path, { bigint: true });
  const fp = [st.dev, st.ino, st.mtimeNs, st.size].map(String);
  if (s.agent === "agy") {
    const wal = fs.statSync(`${s.path}-wal`, { bigint: true, throwIfNoEntry: false });
    fp.push(String(wal?.mtimeNs ?? 0), String(wal?.size ?? 0));
  }
  return fp;
}

/** 파일 하나를 읽어 캐시 항목을 만든다. prev가 있으면 offset부터 이어 읽는다(appended). */
export function readSource(s: Source, fp: string[], prev?: Entry): Entry {
  if (s.agent === "agy") return { agent: s.agent, fp, offset: 0, calls: parseAgyDb(s.path) };

  const raw = fs.readFileSync(s.path);
  if (s.path.endsWith(".zst")) {
    // 압축본은 이어 읽지 않고 통째로
    const state = newCodexState(s.path);
    const calls = parseCodex(zlib.zstdDecompressSync(raw).toString("utf8"), state);
    return { agent: s.agent, fp, offset: 0, state, calls };
  }

  const start = prev?.offset ?? 0;
  const end = raw.lastIndexOf(10) + 1; // 쓰는 중이던 반쪽 줄은 다음 실행에서 다시 읽는다
  const chunk = end > start ? raw.subarray(start, end).toString("utf8") : "";
  if (s.agent === "claude") {
    const map = new Map((prev?.calls ?? []).map((c) => [c.dedup_key, c]));
    return { agent: s.agent, fp, offset: Math.max(start, end), calls: [...parseClaude(chunk, map).values()] };
  }
  const state = prev?.state ? structuredClone(prev.state) : newCodexState(s.path);
  const calls = [...(prev?.calls ?? []), ...parseCodex(chunk, state)];
  return { agent: s.agent, fp, offset: Math.max(start, end), state, calls };
}

export type Stats = { unchanged: number; appended: number; modified: number; new: number; gone: number };

/** codeburn reconcileFile의 4가지 판정으로 캐시를 갱신한다. 사라진 파일은 gone으로만 표시한다. */
export function updateCache(cache: Cache, sources: Source[]): Stats {
  const stats: Stats = { unchanged: 0, appended: 0, modified: 0, new: 0, gone: 0 };
  if (cache.version !== CACHE_VERSION) {
    // 파싱 규칙이 바뀌었다: 원본이 있는 항목만 다시 읽는다. gone은 다시 만들 원본이 없으니 둔다
    for (const [p, e] of Object.entries(cache.files)) if (!e.gone) delete cache.files[p];
    cache.version = CACHE_VERSION;
  }
  const seen = new Set<string>();
  for (const s of sources) {
    let fp: string[];
    try {
      fp = fingerprint(s);
    } catch {
      continue; // 탐색과 stat 사이에 사라졌다
    }
    seen.add(s.path);
    const prev = cache.files[s.path];
    const live = prev && !prev.gone ? prev : undefined;
    if (live && live.fp.join() === fp.join()) {
      stats.unchanged++;
      continue;
    }
    const appended =
      live !== undefined &&
      s.path.endsWith(".jsonl") &&
      live.fp[0] === fp[0] &&
      live.fp[1] === fp[1] &&
      BigInt(fp[3] ?? 0) > BigInt(live.fp[3] ?? 0) &&
      live.offset <= Number(fp[3]);
    stats[appended ? "appended" : live ? "modified" : "new"]++;
    cache.files[s.path] = readSource(s, fp, appended ? live : undefined);
  }
  for (const [p, e] of Object.entries(cache.files)) {
    if (!seen.has(p) && !e.gone) {
      e.gone = true;
      stats.gone++;
    }
  }
  return stats;
}

export function loadCache(file: string): Cache {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return { version: CACHE_VERSION, files: {} };
  }
}

/** 임시 파일에 쓰고 rename으로 교체한다 */
function writeAtomic(file: string, data: string): void {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

/** 모든 캐시 Call의 전역 dedup. Codex 키의 scope는 forked_from_id를 끝까지 따라간 root로 바꾼다. */
export function dedupAll(entries: Iterable<Entry>): Call[] {
  const list = [...entries];
  const parent = new Map<string, string>();
  for (const e of list) if (e.state?.parent) parent.set(e.state.session, e.state.parent);
  const root = (id: string): string => {
    const seen = new Set<string>();
    let cur = id;
    for (let next = parent.get(cur); next !== undefined && !seen.has(cur); next = parent.get(cur)) {
      seen.add(cur);
      cur = next;
    }
    return cur;
  };
  const map = new Map<string, Call>();
  for (const e of list) {
    for (const c of e.calls) {
      const key =
        c.agent === "codex" ? c.dedup_key.replace(/^codex:([^:]+)/, (_, s: string) => `codex:${root(s)}`) : c.dedup_key;
      addCall(map, key === c.dedup_key ? c : { ...c, dedup_key: key });
    }
  }
  return [...map.values()];
}

// ───────────────────────── 비용 (6절)

const LITELLM_URL = "https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json";

export type PriceEntry = {
  input_cost_per_token?: number;
  output_cost_per_token?: number;
  cache_read_input_token_cost?: number;
  cache_creation_input_token_cost?: number;
  cache_creation_input_token_cost_above_1hr?: number;
};
export type PriceTable = Record<string, PriceEntry>;
export type Price = { input: number; output: number; cacheRead: number; cacheWrite: number; cacheWrite1h: number };

/** 6.1절. 100만 토큰당 USD. from 포함, until 미포함, UTC로 비교 */
export const PRICE_OVERRIDES: Record<
  string,
  Array<[from: string, until: string | null, input: number, output: number, cacheRead: number]>
> = {
  // 출처: 사용자 제공 Gemini API 가격표(Paid Tier), 2026-12-04
  "gemini-3.8-flash-n": [
    ["0001-01-01", "2027-01-01", 0.75, 3.75, 0.075],
    ["2027-01-01", null, 1.5, 7.5, 0.15],
  ],
};

/** 매칭 1~3단계로 못 찾는 모델명 → LiteLLM 키. 필요할 때 추가한다 */
const ALIASES: Record<string, string> = {};

const SUFFIX = /(-\d{8}|-tiered-[a-z0-9-]+|-xhigh|-high|-medium|-low|-thinking)$/;

function lookup(model: string, table: PriceTable): PriceEntry | null {
  let name = model;
  for (;;) {
    for (const k of [name, `gemini/${name}`, `anthropic/${name}`, `openai/${name}`]) {
      if (Object.hasOwn(table, k)) return table[k] ?? null;
    }
    const stripped = name.replace(SUFFIX, "");
    if (stripped === name) break;
    name = stripped;
  }
  const alias = Object.hasOwn(ALIASES, model) ? ALIASES[model] : undefined;
  return alias && Object.hasOwn(table, alias) ? (table[alias] ?? null) : null;
}

/** 토큰당 단가. 매칭에 실패하면 null (가격 미확인) */
export function priceOf(model: string, ts: string, table: PriceTable): Price | null {
  const ov = (Object.hasOwn(PRICE_OVERRIDES, model) ? PRICE_OVERRIDES[model] : undefined)?.find(
    ([from, until]) => ts >= from && (until === null || ts < until),
  );
  if (ov) return { input: ov[2] / 1e6, output: ov[3] / 1e6, cacheRead: ov[4] / 1e6, cacheWrite: 0, cacheWrite1h: 0 };
  const e = lookup(model, table);
  if (!e || (e.input_cost_per_token === undefined && e.output_cost_per_token === undefined)) return null;
  const input = e.input_cost_per_token ?? 0;
  const cacheWrite = e.cache_creation_input_token_cost ?? 0;
  return {
    input,
    output: e.output_cost_per_token ?? 0,
    cacheRead: e.cache_read_input_token_cost ?? input,
    cacheWrite,
    cacheWrite1h: cacheWrite ? (e.cache_creation_input_token_cost_above_1hr ?? cacheWrite * 1.6) : 0,
  };
}

export function costOf(c: Call, p: Price): number {
  return (
    c.input * p.input +
    c.output * p.output +
    c.cache_read * p.cacheRead +
    (c.cache_write - c.cache_write_1h) * p.cacheWrite +
    c.cache_write_1h * p.cacheWrite1h
  );
}

/** LiteLLM 가격표를 24시간 캐시한다. 받지 못하면 직전 캐시, 그것도 없으면 빈 표 */
async function loadPrices(file: string): Promise<PriceTable> {
  const cached = fs.statSync(file, { throwIfNoEntry: false });
  if (cached && Date.now() - cached.mtimeMs < 86_400_000) return JSON.parse(fs.readFileSync(file, "utf8"));
  try {
    const res = await fetch(LITELLM_URL, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.text();
    const table = JSON.parse(body) as PriceTable;
    writeAtomic(file, body);
    return table;
  } catch (err) {
    console.warn(`LiteLLM 가격표를 받지 못했다: ${String(err)}`);
    return cached ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  }
}

// ───────────────────────── 집계 (4절)

const DAY_MS = 86_400_000;
// ponytail: Asia/Seoul 고정 +9h. 한국은 DST가 없다. 시간대를 바꾸려면 Intl.DateTimeFormat으로 바꾼다
const SEOUL_OFFSET_MS = 9 * 3_600_000;
const seoul = (ts: string | Date) => new Date(new Date(ts).getTime() + SEOUL_OFFSET_MS).toISOString();
export const localDate = (ts: string | Date) => seoul(ts).slice(0, 10);

export function addDays(date: string, n: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}
const dayDiff = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY_MS);
const sundayOf = (date: string) => addDays(date, -new Date(`${date}T00:00:00Z`).getUTCDay());

/** 1년 격자의 시작: 오늘 − 364일이 속한 주의 일요일 */
export const windowStart = (today: string) => sundayOf(addDays(today, -364));

const AGENTS: Agent[] = ["claude", "codex", "agy"];

type Bucket = Usage & {
  tokens_nocache: number;
  unpriced: number; // 가격 미확인 토큰
  estimated: boolean;
  agents: Record<Agent, Usage>;
};
const newBucket = (): Bucket => ({
  tokens: 0,
  cost: 0,
  tokens_nocache: 0,
  unpriced: 0,
  estimated: false,
  agents: { claude: { tokens: 0, cost: 0 }, codex: { tokens: 0, cost: 0 }, agy: { tokens: 0, cost: 0 } },
});

export type Daily = { date: string } & Bucket;

function makeCard(
  period: Period,
  start: string,
  today: string,
  cols: number,
  rows: number,
  slots: { col: number; row: number; label: string; b: Bucket | undefined }[],
  activeDays: number,
): Card {
  const empty = newBucket();
  const bs = slots.map((s) => s.b ?? empty);
  const sum = (f: (b: Bucket) => number) => bs.reduce((s, b) => s + f(b), 0);
  const tokens = sum((b) => b.tokens);
  return {
    period,
    start,
    end: today,
    cols,
    rows,
    cells: slots.map(({ col, row, label, b = empty }) => ({
      col,
      row,
      label,
      tokens: b.tokens,
      cost: b.cost,
      agents: b.agents,
    })),
    tokens,
    cost: sum((b) => b.cost),
    activeDays,
    agents: AGENTS.map((agent) => ({
      agent,
      tokens: sum((b) => b.agents[agent].tokens),
      cost: sum((b) => b.agents[agent].cost),
    })),
    unpricedShare: tokens ? sum((b) => b.unpriced) / tokens : 0,
    estimated: bs.some((b) => b.estimated),
    updated: today,
  };
}

/** 날짜 격자 카드: first부터 today까지. col = 그 주(일요일 시작), row = 요일 */
function dayCard(period: Period, first: string, today: string, daily: Map<string, Bucket>): Card {
  const gridStart = sundayOf(first);
  const slots = [];
  for (let d = first; d <= today; d = addDays(d, 1)) {
    const i = dayDiff(gridStart, d);
    slots.push({ col: Math.floor(i / 7), row: i % 7, label: d, b: daily.get(d) });
  }
  const active = slots.filter((s) => (s.b?.tokens ?? 0) > 0).length;
  return makeCard(period, first, today, Math.floor(dayDiff(gridStart, today) / 7) + 1, 7, slots, active);
}

/** 7일 × 24시간 카드: col = 시(0~23), row = 날짜(위가 6일 전, 아래가 오늘) */
function hourCard(today: string, hourly: Map<string, Bucket>, daily: Map<string, Bucket>): Card {
  const first = addDays(today, -6);
  const slots = [];
  for (let row = 0; row < 7; row++) {
    const d = addDays(first, row);
    for (let col = 0; col < 24; col++) {
      const hh = String(col).padStart(2, "0");
      slots.push({ col, row, label: `${d} ${hh}:00`, b: hourly.get(`${d}T${hh}`) });
    }
  }
  let active = 0;
  for (let d = first; d <= today; d = addDays(d, 1)) if ((daily.get(d)?.tokens ?? 0) > 0) active++;
  return makeCard("7d", first, today, 24, 7, slots, active);
}

/** Call → 날짜·시간 bucket → 기간별 카드 3장(1y, 30d, 7d)과 daily.json용 일별 기록 */
export function summarize(calls: Call[], table: PriceTable, today: string): { daily: Daily[]; cards: Card[] } {
  const start = windowStart(today);
  const weekStart = addDays(today, -6);
  const daily = new Map<string, Bucket>();
  const hourly = new Map<string, Bucket>();
  const add = (map: Map<string, Bucket>, key: string, c: Call, tokens: number, cost: number, priced: boolean) => {
    let b = map.get(key);
    if (!b) {
      b = newBucket();
      map.set(key, b);
    }
    b.tokens += tokens;
    b.cost += cost;
    b.tokens_nocache += c.input + c.output;
    if (!priced) b.unpriced += tokens;
    b.estimated ||= c.estimated;
    b.agents[c.agent].tokens += tokens;
    b.agents[c.agent].cost += cost;
  };
  for (const c of calls) {
    const local = seoul(c.ts);
    const date = local.slice(0, 10);
    if (date < start || date > today) continue;
    const tokens = tokensOf(c);
    const p = priceOf(c.model, c.ts, table);
    const cost = p ? costOf(c, p) : 0;
    add(daily, date, c, tokens, cost, p !== null);
    if (date >= weekStart) add(hourly, local.slice(0, 13), c, tokens, cost, p !== null);
  }
  return {
    daily: [...daily].map(([date, b]) => ({ date, ...b })).sort((a, b) => a.date.localeCompare(b.date)),
    cards: [
      dayCard("1y", start, today, daily),
      dayCard("30d", addDays(today, -29), today, daily),
      hourCard(today, hourly, daily),
    ],
  };
}

// ───────────────────────── 실행 (9절)

export async function main(): Promise<void> {
  if (typeof zlib.zstdDecompressSync !== "function") {
    console.error("zlib.zstdDecompressSync가 없다. Node 22.15+가 필요하다");
    process.exit(1);
  }
  const t0 = Date.now();
  const outDir = path.join(import.meta.dirname, "out");
  const assets = path.join(import.meta.dirname, "..", "assets");
  fs.mkdirSync(outDir, { recursive: true });
  fs.mkdirSync(assets, { recursive: true });

  const cacheFile = path.join(outDir, "cache.json");
  const cache = loadCache(cacheFile);
  const stats = updateCache(cache, discover());
  writeAtomic(cacheFile, JSON.stringify(cache));

  const calls = dedupAll(Object.values(cache.files));
  const table = await loadPrices(path.join(outDir, "prices.json"));
  const { cards, daily } = summarize(calls, table, localDate(new Date()));
  writeAtomic(path.join(outDir, "daily.json"), JSON.stringify(daily, null, 1));
  for (const card of cards) {
    for (const theme of ["dark", "light"] as const) {
      writeAtomic(path.join(assets, `ai-usage-${card.period}-${theme}.svg`), renderCard(card, theme));
    }
  }

  const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
  console.log(`files ${JSON.stringify(stats)} · calls ${calls.length} · ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  for (const card of cards) {
    console.log(
      `  ${card.period.padEnd(3)} tokens ${fmt(card.tokens)} · $${fmt(card.cost)} · active ${card.activeDays}d · unpriced ${(card.unpricedShare * 100).toFixed(2)}% · ${card.agents.map((a) => `${a.agent} $${fmt(a.cost)}`).join(", ")}`,
    );
  }
}

if (import.meta.main) await main();
