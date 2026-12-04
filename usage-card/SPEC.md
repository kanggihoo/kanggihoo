# usage-card 스펙

GitHub 프로필 README에 붙일 **AI 에이전트 사용량 카드(SVG)** 를 이 Mac의 로컬 로그로 만든다. 대상은 Claude Code, Codex CLI, Antigravity CLI(`agy`)다.

- 작성: 2026-12-04
- 근거 코드: oss-analysis의 분석 clone. 2026-12-04에 최신으로 pull한 뒤 다시 확인했다.
  - codeburn `88054de` (2026-12-03): `/Users/kkh/Desktop/oss-analysis/repos/codeburn`
  - tokscale `255ef33` (2026-12-03): `/Users/kkh/Desktop/oss-analysis/repos/tokscale`
- 이 문서의 줄 번호는 모두 위 SHA 기준이다. "로컬 확인"이라고 적은 것은 2026-12-04에 이 Mac의 실제 로그로 확인한 내용이다.

---

## 1. 결정 사항

| # | 결정 | 이유 |
|---|---|---|
| D-1 | 코드는 프로필 repo의 `usage-card/`에 둔다. 별도 repo는 만들지 않는다 | 생성부터 commit·push까지 repo 하나에서 끝난다. 공개 도구로 키우게 되면 그때 `git subtree split`으로 분리한다 |
| D-2 | codeburn이나 tokscale을 실행하지 않고, 세 도구만 읽는 parser를 직접 작성한다 | 필요한 것은 파싱 규칙과 증분 규칙(8절)뿐이다. 두 도구의 분류, 대시보드, 다른 provider 수십 개는 쓰지 않는다. 참고로 tokscale HEAD는 이제 세 도구를 모두 읽는다(3.3절). 직접 만들기로 한 결정은 의존성을 늘리지 않고 카드에 필요한 만큼만 갖기 위해서다 |
| D-3 | TypeScript로 쓰고, Homebrew Node 26(`/opt/homebrew/bin/node`, 로컬 확인 v26.10.0)의 내장 모듈만 쓴다: `node:sqlite`, `node:zlib`(`zstdDecompressSync`), `node:fs`, `fetch`. `node build.ts`로 바로 실행한다(Node 내장 TS type stripping. 로컬 확인) (2026-12-04 사용자 결정) | 설치할 것이 없다. 렌더러(D-5)를 원본 TS에서 거의 그대로 가져올 수 있고, codeburn과 언어가 같아 대조하기 쉽다. 첫 실행 실측: Codex 2.0GB(압축 해제 후) 9.4초, Claude 1.47GB 6.5초. zstd 해제, `JSON.parse`, SQLite가 이미 네이티브 코드라 Rust 등으로 옮길 이득이 없다. 느린 곳이 생기면 그 부분만 napi-rs로 뗀다. Python(렌더러 번역 필요)과 Rust(crate 의존성, 빌드, 렌더러 번역)는 이 이유로 택하지 않았다 |
| D-4 | 카드에는 토큰과 **API 환산 비용**을 함께 보여 준다 | 에이전트마다 토큰의 무게가 달라서 토큰 합만으로는 비교가 왜곡된다(5절). 구독료가 아니므로 "API 환산"이라고 적는다 |
| D-5 | 시각화는 tokscale의 isometric 3D SVG(`renderIsometric3DSvg.ts`)를 TS 그대로 가져와 필요한 부분만 고친다 | 순수 SVG 문자열이라 README의 `<img>`에서도 그려진다. MIT 라이선스 |
| D-6 | 생성은 이 Mac에서 launchd로 하루 1회 돌린다 | 로그가 이 Mac에만 있다. GitHub Actions에서는 읽을 수 없다 |
| D-7 | 사용량 데이터 중 commit하는 것은 생성된 SVG뿐이다 | public repo다. 프로젝트명, 경로, 세션 ID는 SVG에도 넣지 않는다 |
| D-8 | 파일별 Call 캐시로 증분 처리한다. 원본 로그가 사라져도 캐시의 기록은 지우지 않는다 | 속도보다 기록 보존이 더 큰 이유다. 원본 로그가 정리되면 그날 사용량은 캐시에만 남는다(8.2절 4번) |
| D-9 | 기간은 GitHub 잔디와 같다. 약 1년, 53열 격자(4절) (2026-12-04 사용자 결정) | 프로필의 다른 활동 그래프와 같은 모양이다 |
| D-10 | 잔디 색 단계는 비용 기준이다. tokscale CLI `wrapped`와 같다 (2026-12-04 사용자 결정) | 기둥 높이는 양(토큰), 색은 무게(비용)로 서로 다른 정보를 보여 준다 |
| D-11 | `gemini-3.8-flash-n`은 LiteLLM에서 빠진 모델이라, 사용자가 준 가격을 날짜 구간별 수동 가격으로 넣는다 (2026-12-04) | 6.1절 |
| D-12 | 카드를 기간별로 3장 만든다: 1년(53주 × 7일, D-9 그대로), 30일(주 × 요일), 7일(24시간 × 7일, 시간 단위). README에는 1년을 펼쳐 두고 나머지는 `<details>`로 접는다 (2026-12-05 사용자 요청) | README의 SVG는 클릭으로 기간을 바꿀 수 없어서 파일을 나눈다. 7일을 날짜 단위로 그리면 기둥이 7개뿐이라 시간 단위로 그린다. 1일 카드는 만들지 않는다. 하루 1회 갱신이라 늘 그날 23:30까지의 스냅숏이고, 7일 카드에 이미 들어 있다 |
| D-13 | 칸마다 `<title>` 툴팁(날짜·토큰·비용·에이전트별 내역)을 넣는다 (2026-12-05) | README의 `<img>` 안에서는 호버가 동작하지 않는다. SVG를 직접 열었을 때만 보인다. Pages 연결은 12절 |
| D-14 | 칸이 한 번 차례로 떠오르는 CSS 애니메이션을 넣는다(`@keyframes`, 칸마다 `animation-delay`, `backwards`) (2026-12-05) | `<img>` 안에서도 CSS 애니메이션은 재생된다(github-readme-stats `src/common/Card.js`와 같은 방식). 칸마다 SMIL `<animate>`를 붙이는 것보다 짧다. `backwards`라 애니메이션을 지원하지 않는 곳에서도 칸이 보인다 |

## 2. 전체 흐름

```
collect(도구별 parser) → Call 레코드 → dedup → 일별 집계(로컬 날짜) → 비용 계산 → SVG 렌더(dark/light) → 바뀌었으면 commit·push
```

모든 parser는 다음 공통 레코드 `Call`을 내보낸다.

```
agent        : "claude" | "codex" | "agy"
model        : str            # 가격표 조회용 이름
ts           : datetime(UTC)
input        : int            # cache를 뺀 순수 input
output       : int            # reasoning/thinking 포함
cache_read   : int
cache_write  : int
cache_write_1h : int          # cache_write 중 1시간 TTL 분량 (Claude만, 가격 계산용)
dedup_key    : str
estimated    : bool           # 모델명을 추정했으면 true
```

**토큰 합계 공식** (근거는 5절):

```
tokens = input + output + cache_read + cache_write
```

reasoning은 output 안에 이미 들어 있다. 별도 칸을 두지 않는다.

## 3. 도구별 파싱 규칙

### 3.1 Claude Code

| 항목 | 값 |
|---|---|
| 위치 | `~/.claude/projects/**/*.jsonl`. `subagents/` 하위도 포함한다(로컬 확인: 1054개 중 582개). `CLAUDE_CONFIG_DIR`가 있으면 그 아래 `projects/`를 본다(tokscale `clients.rs:441`) |
| 대상 줄 | `type == "assistant"`이고 `message.usage`가 있는 줄 |
| 필드 | `message.usage.input_tokens` → input, `output_tokens` → output, `cache_read_input_tokens` → cache_read, `cache_creation_input_tokens` → cache_write |
| 1h cache | `message.usage.cache_creation.ephemeral_1h_input_tokens` → cache_write_1h. cache_write는 split 합계(5m + 1h)와 legacy 합계 중 큰 값을 쓴다(codeburn `parser.ts:1352-1371`) |
| thinking | `output_tokens_details.thinking_tokens`는 output에 포함된 내역이다. 더하지 않는다(codeburn `parser.ts:1557`, #1848. 화면 표시용) |
| 모델 | `message.model`. `<synthetic>`은 버린다 |
| 시각 | 그 줄의 `timestamp` (ISO, UTC) |
| dedup | `message.id`만 키로 쓰고, 모든 파일에 걸쳐 적용한다(codeburn 방식). tokscale은 `message.id:requestId`를 쓰고 requestId가 없을 때만 `message.id`를 쓴다(`claudecode.rs:1061-1078`). 하지만 같은 메시지인데 requestId가 있는 줄과 없는 줄이 섞이면 키가 달라져 두 번 센다 |

**dedup 규칙.** 스트리밍 응답이라 같은 `message.id`가 여러 줄에 기록되고, 뒤에 나온 줄일수록 토큰 값이 완전한 경우가 많다.
- tokscale: 필드별 최댓값으로 합친다(`claudecode.rs:1553-1600`). 파일 사이 병합은 `merge_message_completeness`(`:1620`)가 한다.
- codeburn: 마지막 줄을 남기고, 시각은 첫 줄 값을 쓴다(`parser.ts:1718-1752`).
- **이 구현은 필드별 최댓값을 쓰고, 시각은 가장 이른 값을 쓴다.** "처음 본 값"은 파일을 읽는 순서에 따라 달라지기 때문이다.

파일 전체에 걸쳐 dedup하는 이유는 subagent와 resume된 세션이 같은 메시지를 다시 기록하기 때문이다.

**advisor.** codeburn은 `message.usage.iterations[]` 중 `type == "advisor_message"`인 항목을 별도 Call로 센다(`parser.ts:443-456`, `:1657-1715`). 로컬 최근 30개 파일에는 이 항목이 없었다. 1차 구현에서는 빼고, 발견되면 그때 추가한다.

**계정 분리.** codeburn HEAD는 `/login`으로 계정을 바꾸면 사용량을 계정별로 나눈다(#1875, #1949). 카드는 계정을 구분하지 않으므로 무시한다.

### 3.2 Codex CLI

| 항목 | 값 |
|---|---|
| 위치 | `~/.codex/sessions/**/rollout-*.jsonl`, `**/rollout-*.jsonl.zst`, `~/.codex/archived_sessions/rollout-*.jsonl(.zst)` |
| 로컬 확인 | 일반 `.jsonl` 109개(2026-11-12~11-27), **`.jsonl.zst` 1,579개**(sessions 1,530개 + archived 49개, 2026-02-25~11-11, 786MB). Codex가 오래된 rollout을 zstd로 압축해 두므로 **과거 기록 대부분이 `.zst`에 있다** |
| 압축 파일 | `zlib.zstdDecompressSync(fs.readFileSync(path))`로 푼다(Node 22.15+. codeburn도 Node 22.15를 요구한다). 압축 파일은 이어 읽지 않고 통째로 파싱한다. 같은 세션의 `.jsonl`과 `.jsonl.zst`가 둘 다 있으면 일반 파일만 센다(codeburn #1786, #1846. 로컬에는 둘 다 있는 경우가 없었다) |
| 모델 | 직전 `turn_context` 줄의 `payload.model` (로컬 확인: `gpt-6.1-sol`). `turn_context`가 아직 없으면 `unknown`으로 두고 `estimated=true`로 한다(로컬 확인: `.zst` 1,579개 중 8개에 `turn_context`가 없음) |
| 세션 id | 첫 줄 `session_meta`의 `payload.id`. 없으면 파일명 끝의 UUID를 쓴다. `payload.forked_from_id`가 있으면 그 세션이 부모다 |
| 시각 | 그 줄의 `timestamp` |

사용량을 담은 줄은 두 종류다.

**(a) `type == "token_usage_record"`** — 새 Codex가 응답마다 하나씩 남긴다.
- `payload.usage`가 그 응답 한 번의 사용량이고, `payload.response_id`가 있다.
- 로컬 확인: 최신 rollout에서 `token_count`와 1:1(29개 : 29개)이었다.
- dedup_key: `codex:<root>:resp:<response_id>`. `<root>`는 아래 "fork된 세션"에서 정한다(codeburn `codex.ts:1530`의 `forkedFromId || threadId`와 같은 생각)

**(b) `type == "event_msg"`, `payload.type == "token_count"`** — 예전부터 있던 형식이다.
- `payload.info.last_token_usage`(이번 증분)와 `total_token_usage`(세션 누적)가 들어 있다.
- `payload.info`가 null이면 rate-limit ping이므로 버린다(codeburn #1903).

**두 형식이 함께 있을 때.** `token_usage_record`가 있으면 그 직후의 `token_count`는 같은 응답이다. 이때 `token_count`는 세지 않고 기준 total만 갱신한다. 앞에 record가 없는 `token_count`만 (b) 규칙으로 센다. 두 프로젝트 모두 이렇게 짝지어 한 번만 센다(tokscale `codex.rs:414-500`, codeburn `codex.ts`의 token_usage_record 처리). 예전 `.zst` 로그에는 (b)만 있다(추론).

**필드 정규화** — (a)·(b) 공통. OpenAI 방식이라 `input_tokens`에 cache가 포함돼 있다(codeburn `codex.ts:1046-1092`, tokscale `codex.rs:275-301`).

```
cached      = max(cached_input_tokens, cache_read_input_tokens)   # 있는 쪽
cached      = min(cached, input_tokens)
cache_write = min(cache_write_input_tokens or 0, input_tokens - cached)
input       = input_tokens - cached - cache_write
output      = output_tokens          # reasoning_output_tokens 포함
cache_read  = cached
```

- 로컬 확인: `total_tokens == input_tokens + output_tokens`였다. `reasoning_output_tokens`는 `output_tokens` 안에 포함된 값이다.
- tokscale도 이 이중 계산을 #1146(`1c18006`)에서 고쳤다. 지금은 `output`에서 reasoning을 빼서 따로 담는다(`codex.rs:279-291` 주석).

**(b)의 증분 규칙** (tokscale `codex.rs:1583-1700`, codeburn `codex.ts:1630-1660`):
- `total_token_usage`는 압축이나 컨텍스트 창 제한 때 다시 쓰이는 스냅숏이다. 증분 계산에는 쓰지 않는다.
- 증분은 항상 `last_token_usage`로 센다.
- total은 다음 경우에만 쓴다.
  1. 직전 total과 같으면 같은 기록이 반복된 것이므로 건너뛴다. 바이트까지 똑같은 연속 `token_count`도 건너뛴다(codeburn).
  2. 직전보다 줄었는데 오래된 스냅숏으로 보이면 건너뛴다. 조건은 tokscale `looks_like_stale_regression`(`codex.rs:258-273`)을 따른다. 세 값(직전 total, 현재 total, last 합)이 모두 양수이고, `현재 × 100 ≥ 직전 × 98`이거나 `현재 + 2 × last ≥ 직전`이면 오래된 스냅숏이다. 이 조건에 맞지 않게 줄었으면 카운터가 재시작된 것으로 보고 last를 센다.
- 세션의 첫 이벤트도 last로 센다. resume된 세션이 부모의 누적값을 다시 세지 않게 하기 위해서다.
- last 없이 total만 있으면 직전 total과의 차이를 센다. 차이가 음수면 세지 않고 기준만 새 total로 바꾼다(tokscale). codeburn은 total이 직전 합계의 1/10 이하로 떨어지면 카운터가 재시작된 것으로 본다(`restartEpoch`).
- 증분이 전부 0이면 건너뛰고 기준도 바꾸지 않는다.
- dedup_key: `codex:<root>:total:<input>:<cached>:<output>:<reasoning>:r<epoch>`. 네 값은 **total_token_usage의 누적값**이고, `epoch`는 위의 "카운터 재시작"을 감지할 때마다 1씩 올리는 정수다(0부터). timestamp는 넣지 않는다(아래 fork 근거). 두 프로젝트의 키도 같은 구성이다. codeburn은 `codex:${forkedFromId || threadId}:${cumulativeTotal}:${prevInput}:${prevCached}:${prevOutput}:${prevReasoning}[:r${restartEpoch}]`(`codex.ts:1715-1717`), tokscale은 `codex:token_count-total:{scope}:{provider}:{model}:{input}:{output}:{cached}:{reasoning}`(`codex.rs:2216-2235`)를 쓴다. total이 없는 줄은 `codex:<root>:ord:<이벤트 순번>:<last 네 값>`을 쓴다(tokscale `set_codex_fallback_dedup_key`와 같은 생각)

**fork된 세션** (로컬 확인: rollout 1,688개 중 fork된 자식 34개, 중첩 fork 0개)
- **예전 형식(record 없음)**: 자식이 부모의 `token_count`를 앞부분에 다시 기록한다. **total 값은 부모와 같지만 timestamp는 자식 시각으로 바뀐다.**
  - 예: 부모의 첫 token_count는 `12:44:29`에 total 14,533이고, 자식은 `13:27:01`에 total 14,533으로 다시 기록했다.
  - 그래서 timestamp를 넣은 키로는 합칠 수 없다. 예전 형식 fork 대부분에서 자식 total 일부(예: 43개 중 18개)가 부모 total과 정확히 같았다. fork 뒤의 새 total은 부모 최댓값보다 컸다.
- **새 형식(record 있음)**: 자식의 response_id와 total이 부모와 하나도 겹치지 않았다. 다시 기록하지 않는 것으로 보인다.
- **규칙**: `<root>`는 `forked_from_id`를 끝까지 따라 올라간 최상위 세션 id다. fork되지 않은 세션은 자기 id가 root다. 부모 파일이 없으면 `forked_from_id`를 그대로 root로 쓴다. 이렇게 하면 부모와 자식이 다시 기록한 줄이 같은 키(`root:total:N`)가 되고, 8.2절의 전역 dedup이 한 번만 센다. Codex가 `.jsonl`을 `.zst`로 압축하는 경우도 같은 키로 합쳐진다.
- 두 프로젝트도 키를 1차 방어선으로 쓴다. tokscale `codex.rs:2223-2226` 주석: "fork/subagent 로그는 같은 upstream token_count 이력을 child-local timestamp로 여러 자식 파일에 다시 기록한다. 누적 total이 안정적인 upstream 식별자이고, timestamp는 total이 없는 옛 줄의 fallback일 뿐이다." 로컬 확인 결과와 같다. 그 위에 2차 방어선을 하나씩 더 둔다. tokscale은 자식 쪽 기준선(`forked_child_should_skip_inherited_snapshot`, `codex.rs:2356-2374`), codeburn은 부모 rollout을 찾아 만든 replay 인덱스(`loadCodexParentReplayIndex`, `isParentReplay`, `codex-fork-replay.ts:218`, `codex.ts:1264`, `:1526`)다. 이 구현은 키만 쓴다. 10절 fork 테스트가 깨지면 2차 방어선을 추가한다.
- 키의 `r<epoch>`는 같은 root 안에서 카운터가 재시작된 뒤 누적값이 예전 값과 우연히 같아져 합쳐지는 일을 막는다(codeburn `restartEpoch`).
- `root`를 최상위까지 따라 올라가는 것은 두 프로젝트보다 한 단계 더 간 처리다. 두 프로젝트는 바로 위 부모(`forked_from_id`)만 scope로 쓴다(codeburn `forkedFromId || threadId`, tokscale `session_forked_from_id.or(session_id_from_meta)`, `codex.rs:2005-2011`). 로컬에는 중첩 fork가 없어서 결과는 같다.

### 3.3 Antigravity CLI (`agy`)

| 항목 | 값 |
|---|---|
| 위치 | `~/.gemini/antigravity-cli/conversations/*.db` (로컬 확인: 240개, agy 1.5.24). `$GEMINI_CLI_HOME`이 있으면 그 아래를 본다(tokscale `clients.rs:767-786`) |
| 열기 | codeburn `sqlite.ts:388-409` 방식을 따른다. **`-wal`이 없거나 0바이트면** `new DatabaseSync(pathToFileURL(path).href + "?immutable=1", { readOnly: true })`로 연다(codeburn과 같은 호출). **`-wal`에 내용이 있으면** `.db`와 `-wal`을 임시 디렉터리에 같이 복사하고 보통 방식으로 연다. `immutable`은 WAL을 아예 읽지 않으므로, checkpoint되지 않은 내용이 통째로 빠진다(재현 확인: WAL에만 있는 테이블이 `no such table`로 나옴). 지금 로컬 `conversations/`에는 `-wal` 파일이 0개다. agy가 실행 중일 때만 생긴다 |
| 대상 | `SELECT idx, data FROM gen_metadata ORDER BY idx` (codeburn `antigravity.ts:1254`) |
| 제외 | `antigravity-cli/implicit/*.pb` (로컬 33개). 실행 중인 language server에 RPC를 보내야만 읽힌다(codeburn `antigravity.ts:1660`, `:1832`). 범위 밖이다 |

**protobuf 경로.** codeburn(`antigravity.ts:1040-1062`)과 tokscale(`sessions/antigravity_cli.rs:408-433`)이 같은 필드 번호를 쓴다.

```
data(root) #1 → chat
chat #4  → ModelUsageStats
            #2 input(cache 제외)  #3 output(thinking+response)
            #4 cache write        #5 cache read
            #9 thinking           #10 response    #11 response id
chat #19 → 모델 이름(문자열)
chat #21 → display name
chat #9  → ChatStartMetadata, 그 안의 #4가 created_at
```

- **output은 #3을 쓴다.** 로컬 확인: 4,577행 합계에서 #9 + #10 = #3 = 5,173,093이었다.
  - tokscale은 #10을 output, #9를 reasoning으로 나눠 담는다(#10이 없으면 #3 − #9). 합계는 같다.
  - codeburn은 `reconcileOutputSplit(#3, #9, #10)`으로 맞춘다.
- input, output, cache가 모두 0이면 버린다.
- **모델**은 #19를 쓴다(로컬 확인: `gemini-4-hydrogen` 2,455행, `gemini-4-neon` 1,353행, `gemini-3.8-flash-n` 309행, `gemini-4-hydrogen-tiered-xhigh` 300행, `claude-sonnet-5-5-medium` 72행 등). #19가 없으면 placeholder enum을 codeburn의 `PLACEHOLDER_MODELS` 표(`antigravity.ts:829-847` 부근)로 바꾸고 `estimated=true`로 둔다. 그것도 없으면 `unknown`이다(로컬 30행).
- **시각**은 다음 순서로 정한다.
  1. created_at (`antigravity.ts:881-886`). ISO 문자열, Timestamp 서브메시지(#1 초 + #2 나노초), unix varint 중 하나다.
  2. 그 generation의 첫 step의 `steps.metadata` #1 (`:1122`)
  3. `.db` 파일의 mtime. 이때는 `estimated=true`
- dedup_key: `agy:<#11 response id>`. #11이 없으면 `agy:<db stem>:<idx>`

**두 프로젝트의 지원 현황.**
- tokscale HEAD에는 `antigravity-cli` 클라이언트가 있어서 `.db`를 RPC 없이 SQLite로 직접 읽는다(`sessions/antigravity_cli.rs`).
- `tokscale antigravity sync`(RPC → JSONL 캐시)는 IDE 경로(`~/.gemini/antigravity-ide`, `antigravity`, `antigravity-backup`; `cli/src/antigravity.rs:116-126`)용이다.
- 이 문서 초안에 적었던 "tokscale은 agy CLI를 읽지 않는다"는 틀렸다. `cli/src/antigravity.rs`의 IDE 경로만 보고 내린 결론이었다.

로컬 확인 합계(전체 기간): input 67.6M, output 5.2M, cache read 419.4M, cache write 0.

## 4. 일별 집계

- 날짜는 **로컬 시간대(Asia/Seoul)** 로 자른다. 두 도구는 UTC 일 단위 캐시를 쓰지만, 카드는 내 하루 기준이 자연스럽다.
- 하루마다 `{date, agent별 tokens·cost, 전체 tokens·cost, tokens_nocache}`를 만든다. `tokens_nocache = input + output`이다.
- 기간은 GitHub 잔디와 같다(D-9). 시작일은 `오늘 − 364일`이 속한 주의 일요일이고, 끝은 오늘이다. 격자는 **53열 × 7행**이고, 마지막 열은 오늘 요일까지만 채운다. 헤더 합계도 시작일부터 오늘까지로 계산한다.
- 기간별 카드(D-12): 30일은 `오늘 − 29일`부터 오늘까지를 주(열) × 요일(행) 격자로 그린다. 첫 주는 시작일 앞 칸을 비운다. 7일은 `오늘 − 6일`부터 오늘까지를 시(열 0~23) × 날짜(행) 격자로 그리고, 시간도 서울 시각으로 자른다. 헤더 합계와 활동일 수는 카드마다 그 기간으로 계산한다.
- 중간 산출물 `usage-card/out/daily.json`은 `.gitignore`에 넣는다.

## 5. 토큰 단순 합의 문제와 비용

두 프로젝트 모두 토큰은 단순 합으로 보여 준다.
- tokscale: `TokenBreakdown::total()` = input + output + cache_read + cache_write + reasoning(`lib.rs:357-365`). reasoning 칸은 output에서 빼서 담으므로(3.2절, 3.3절) 실제 합은 이 문서의 공식과 같다. `cache_write_1h`는 합에 넣지 않는다.
- codeburn: `in + out + cacheR + cacheW` (`overview.ts:259`). `REASONING_INCLUDED_IN_OUTPUT = {claude, codex, copilot, dsh, hermes}`(`models.ts:64-71`)로 이중 계산을 막는다.

주 지표는 프로젝트마다 다르다.
- codeburn은 **비용**이다. 헤더 숫자와 일별 막대 모두 비용이다(`dashboard.tsx:675-689`).
- tokscale은 CLI(`wrapped`)가 **비용** 기준이고(`wrapped.rs:1312-1327`), 웹과 README embed는 **토큰** 기준으로 바꿨다(`publicProfileData.ts:659-665`). 바꾼 이유는 두 가지다. embed마다 진하기가 서로 달라졌고, 가격을 모르는 클라이언트를 쓴 날이 빈칸으로 보였다.

단순 합이 왜곡되는 지점은 세 가지다.

1. **도구마다 input의 정의가 다르다.** Codex만 input에 cache가 들어 있다. 3.2절처럼 정규화하지 않으면 cache를 두 번 센다.
2. **reasoning을 두 번 셀 수 있다.** Codex와 agy는 output에 reasoning이 들어 있다. reasoning을 따로 더하면 두 번 세게 된다. tokscale도 Codex에서 이 실수를 했다가 #1146에서 고쳤다.
3. **cache_read의 무게가 다르다.** 단가는 input의 0.05~0.1배인데 토큰 수로는 가장 크다. 로컬 확인: Codex 한 세션에서 input의 97%가 cached였고, agy는 전체의 약 85%가 cache read였다. 같은 10k라도 cache_read와 output은 비용이 수십 배 차이 난다.

그래서 카드는 이렇게 보여 준다.
- **양**: 토큰(공식은 2절)
- **무게**: API 환산 비용
- 잔디 색 단계는 비용 기준이다(D-10).

## 6. 비용 계산

- **가격표**는 LiteLLM `https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json`이다(codeburn `models.ts:97`). 실행할 때 받아서 `usage-card/out/prices.json`에 24시간 캐시한다. 받지 못하면 직전 캐시를 쓴다.
- **쓰는 필드**: `input_cost_per_token`, `output_cost_per_token`, `cache_read_input_token_cost`, `cache_creation_input_token_cost`, `cache_creation_input_token_cost_above_1hr`

```
cost = input*in + output*out + cache_read*cr + (cache_write - cache_write_1h)*cw + cache_write_1h*cw1h
```

- `cache_read_input_token_cost`가 없으면 input 단가를 쓴다.
- `cw`(`cache_creation_input_token_cost`)가 없으면 cache write는 5m, 1h 모두 0으로 계산한다. codeburn도 명시된 단가가 있을 때만 cache write 할증을 붙인다(`cacheWriteCostIsExplicit`, `codex.ts:1087`).
- `cw1h`는 `cache_creation_input_token_cost_above_1hr`가 있으면 그 값을 쓰고, 없으면 `cw × 1.6`을 쓴다.
  - codeburn은 항상 `5m 단가 × 1.6`으로 계산한다(`ONE_HOUR_CACHE_WRITE_MULTIPLIER_FROM_FIVE_MINUTE_RATE`, `models.ts:117`). 6절 표의 Claude 단가와 결과가 같다. 예: Sonnet 2.5 × 1.6 = 4.
  - tokscale은 1h 단가가 없으면 "누락"으로 표시한다(`pricing/lookup.rs:2403-2410`).
- **모델명 매칭 순서**
  0. `PRICE_OVERRIDES`(6.1절)에 있으면 호출 시각에 맞는 구간 가격을 쓴다.
  1. 이름 그대로 찾는다.
  2. 앞에 `gemini/`, `anthropic/`, `openai/`를 붙여 찾는다.
  3. 뒤의 날짜·tier 접미사를 떼고(`-YYYYMMDD`, `-high`, `-medium`, `-low`, `-xhigh`, `-tiered-*`, `-thinking`) 1, 2단계를 반복한다.
  4. `usage-card/build.ts` 안의 `ALIASES` 객체를 본다.
- **매칭에 실패한 모델**은 비용을 0으로 두고, 토큰을 "가격 미확인"으로 따로 센다. 카드 하단에 `가격 미확인 n%`(토큰 기준)를 표시한다.

**로컬 모델명 매칭 확인** (LiteLLM main, 2026-12-04 조회, 모델 7,335개. 단가는 100만 토큰당 USD)

| 로그의 모델명 | LiteLLM 키 | input | output | cache read | cache write (5m / 1h) |
|---|---|---|---|---|---|
| `claude-opus-5-5` | `claude-opus-5-5` | 4 | 20 | 0.2 | 5 / 8 |
| `claude-sonnet-5-5` | `claude-sonnet-5-5` | 2 | 10 | 0.1 | 2.5 / 4 |
| `claude-haiku-5-5` | `claude-haiku-5-5` | 0.1 | 0.5 | 0.01 | 0.125 / 0.2 |
| `gpt-6.1-sol` (Codex) | `gpt-6.1-sol` | 2 | 10 | 0.1 | 2.5 / – |
| `gemini-4-hydrogen` (agy) | `gemini/gemini-4-hydrogen` (2단계) | 1.5 | 7.5 | 0.075 | – |
| `gemini-4-hydrogen-tiered-xhigh`, `-tiered-high` | 접미사 제거 후 `gemini/gemini-4-hydrogen` (3단계) | | | | |
| `gemini-4-neon` (agy) | `gemini/gemini-4-neon` | 3 | 15 | 0.15 | – |
| `claude-sonnet-5-5-medium` (agy) | `-medium` 제거 후 `claude-sonnet-5-5` | | | | |
| `gemini-3.8-flash-n` (agy) | **없음**(LiteLLM에서 빠짐). `PRICE_OVERRIDES`로 처리한다(6.1절) | 0.75 → 1.50 | 3.75 → 7.50 | 0.075 → 0.15 | – |

- Gemini 항목에는 cache write 단가가 없다. agy 로그의 cache write도 0이라 영향이 없다.
- `-tiered-xhigh` 같은 접미사는 reasoning 강도로 보인다(추론). 단가가 같다고 보고 뗀다.
### 6.1 수동 가격 (`PRICE_OVERRIDES`)

LiteLLM에 없거나 빠진 모델의 가격은 `build.ts` 안의 객체에 **적용 구간과 함께** 넣는다. Call의 `ts`(UTC)가 속한 구간의 가격을 쓴다.

```ts
const PRICE_OVERRIDES: Record<string, Array<[from: string, until: string | null, input: number, output: number, cacheRead: number]>> = {
  // 출처: 사용자 제공 Gemini API 가격표(Paid Tier), 2026-12-04. 100만 토큰당 USD. until은 미포함
  "gemini-3.8-flash-n": [
    ["0001-01-01", "2027-01-01", 0.75, 3.75, 0.075],
    ["2027-01-01", null,         1.50, 7.50, 0.15],
  ],
}
```

- 같은 가격표의 "context caching storage"(100만 토큰·시간당 $0.50, 2027년부터 $1.00)는 로그에 보관 시간이 없어서 계산하지 않는다. Grounding(Search, Maps) 요청 비용도 로그에 요청 수가 없어서 뺀다.
- 구간 경계는 UTC로 비교한다. 서울 시간 2027-01-01 00:00~08:59 사이의 호출은 아직 이전 가격이다. 하루 중 9시간만 해당하는 차이라 그대로 둔다.
- 날짜에 따라 다른 모델이나 가격으로 계산하는 방식은 codeburn에도 있다. `pricingModelAt`(`models.ts:1321-1330`)은 `codex-auto-review`를 2026-07-30 이전에는 `gpt-5.4`, 그 뒤로는 `gpt-5.6-luna` 가격으로 계산한다.
- `ponytail:` LiteLLM에서 받아 오는 가격은 구간 정보가 없다. 비용은 늘 현재 가격표로 다시 계산하므로(8.2절 6번), LiteLLM 쪽 가격이 바뀌면 과거 호출의 비용도 함께 바뀐다. 이걸 막아야 하는 모델이 생기면 이 객체에 구간으로 넣는다.

- **요청 크기별 단가 구간.** tokscale HEAD는 요청 하나의 전체 크기에 따라 단가를 바꾼다(`pricing/lookup.rs:3007-3030`). 경계는 Anthropic Haiku 5.5가 100k, Gemini가 200k, OpenAI가 272k다. 1차 구현에서는 적용하지 않으므로 긴 컨텍스트 호출은 실제보다 싸게 계산된다. fast/priority/ultrafast 할증(codeburn #1851)도 같은 이유로 빠진다.

## 7. 카드(SVG)

### 7.1 렌더러

원본은 tokscale `packages/frontend/src/lib/embed/renderIsometric3DSvg.ts`다. `usage-card/render.ts`로 복사한 뒤, 아래에 적은 대로 고친다(310줄, MIT, © 2025 Junho Yeo).
- import는 `../themes`, `../reportingPeriods`, `./embedShared`, `../format`이고 외부 의존성은 없다. 이 넷 중에서 쓰는 함수와 상수(팔레트, `escapeXml`, 숫자·통화 포맷, `FONT_STACK` 등)만 `render.ts` 안으로 가져온다. 파일은 하나로 유지한다.
- 입력 타입은 원본의 `UserEmbedStats`, `EmbedContributionDay` 대신 4절의 일별 레코드로 바꾼다. Node type stripping이 지원하지 않는 TS 문법(`enum`, `namespace`, parameter property)이 원본에 있으면 일반 문법으로 바꾼다.
- 크기는 680×482다. 격자 배율은 기간마다 격자가 헤더와 하단 막대 사이 영역에 맞도록 계산한다(원본은 1년 격자 전용 고정값 0.86).

유지할 것:
- 정육면체 한 칸은 `<rect>` 3개(윗면, 왼면, 오른면)로 그린다. 옆면은 원색에 0.8367, 0.7을 곱해 어둡게 한다.
- 높이: `round(t / max × (MAX_HEIGHT − 8) + 8)`. 값이 0인 날은 2다(`MAX_HEIGHT = 35`, `:84`, `:188-205`).
- 53열 × 7일 격자(4절)와 isometric 좌표 변환
- dark/light 팔레트(`../themes`)
- 시스템 `FONT_STACK`. HEAD에서는 웹폰트 `@import`와 `<animate>`가 빠졌다. 애니메이션은 D-14의 CSS 방식으로 다시 넣었다. 바깥 `<g>`는 위치(transform 속성), 안쪽 `<g class="c">`는 애니메이션을 맡는다. CSS `transform`이 transform 속성을 덮어쓰기 때문이다.

빼는 것: 순위, 하단 데이터 레일의 tokscale 전용 항목, 브랜드, `renderIsometric3DErrorSvg`

파일 머리에 원본 출처와 MIT copyright 고지를 남긴다.

웹 3D 그래프 `TokenGraph3D.tsx`(377줄)는 `obelisk.js`로 canvas에 그린다. README에서는 쓸 수 없으므로 참고만 한다.

### 7.2 인코딩

| 요소 | 값 | 근거 |
|---|---|---|
| 기둥 높이 | 그날 `tokens` ÷ 기간 최대 일 `tokens` (7.1절 공식) | tokscale `renderIsometric3DSvg.ts:188-205` |
| 색 단계 0~4 | 그날 비용 ÷ 기간 최대 일 비용(D-10). 0이면 0, 0.25 미만이면 1, 0.5 미만이면 2, 0.75 미만이면 3, 그 이상이면 4. **단, 토큰이 있는데 비용이 0인 날(가격 미확인 모델만 쓴 날)은 1로 둔다.** tokscale 웹이 토큰 기준으로 바꾼 이유인 "빈칸 문제"를 이 규칙으로 막는다 | tokscale CLI `wrapped.rs:1312-1327`. tokscale 웹(`utils.ts:190-197`)은 같은 구간을 토큰에 적용한다 |
| 헤더 | 기간 총 토큰, API 환산 비용, 활동일 수 | |
| 에이전트 막대 | Claude, Codex, agy 3줄. 줄마다 토큰, 비율, 비용 | |
| 하단 | "API 환산 · LiteLLM 가격 · 갱신 YYYY-MM-DD". 필요하면 `가격 미확인 n%`, "추정 포함"을 덧붙인다 | |
| 툴팁 | 칸마다 `<title>`: `<날짜[ 시각]> — <토큰> tokens · <비용>`과 에이전트별 줄. 0인 칸은 `no usage` (D-13) | |

### 7.3 README 연결

`assets/ai-usage-<기간>-<테마>.svg`(기간 `1y`·`30d`·`7d`, 테마 `dark`·`light`) 6장을 만든다. `<picture>`로 테마에 맞는 쪽을 고르게 한다. 위치는 README의 `## Activity` 절이고, 1년을 펼쳐 두고 30일·7일은 `<details>`로 접는다(D-12).

```html
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/ai-usage-1y-dark.svg">
  <img src="assets/ai-usage-1y-light.svg" alt="AI agent token usage (Claude Code · Codex · Antigravity)">
</picture>
```

## 8. 증분 처리

두 프로젝트 모두 "파일 fingerprint를 비교해 바뀐 파일만 다시 읽는" 구조다. 이 구현은 codeburn의 판정 규칙을 쓰고, 이어 읽을 때의 상태 저장은 tokscale을 참고한다.

### 8.1 참고한 방식 (코드 확인)

| | codeburn `88054de` | tokscale `255ef33` |
|---|---|---|
| fingerprint | `dev, ino, mtimeMs, size` (`session-cache.ts:2778-2808`). SQLite는 `-wal`까지 포함한 `fingerprintDatabase` (`sqlite.ts:226-230`) | `size, mtime_ns`, 파일 5곳의 4KB 표본 해시, `related_files`. 변경 여부는 **표본만** 비교하고, 전체 SHA-256은 메타데이터가 바뀌었을 때만 계산한다(`message_cache.rs:102-103`, `:298-321`, `ContentHashMode`) |
| 판정 | 4가지(아래 표) | 같으면 캐시를 쓴다. 다르면 Codex와 Claude는 이어 읽고, 나머지는 전체를 다시 읽는다 |
| 이어 읽기 | `lastCompleteLineOffset`부터. 같은 inode이고 크기가 커졌을 때만. `.zst`는 통째로 읽는다 | **Codex**: `consumed_offset`까지의 prefix SHA-256과 파서 상태(`CodexParseState`)를 저장하고, prefix가 같을 때만 이어 읽는다(`codex_prefix_matches`). **Claude**(HEAD에서 새로 생김): `ClaudeCheckpoint`(`claudecode.rs:452-467`)에 `consumed_offset`, `prefix_sha256`, digest, 파서 상태를 저장한다. `resume_claude_file`(`:627`)은 파일이 커졌고 prefix가 같을 때만 이어 읽는다 |
| Claude 중복 경계 | 이어 읽은 부분에 같은 키가 다시 나오면 합친다. 시각은 이른 쪽, 토큰은 새 값을 쓴다(`mergeCallByDedupKey`, `session-cache.ts:2816-2826`) | 필드별 최댓값으로 합친다(3.1절) |
| 비용 | **캐시에는 토큰만 두고**, 읽을 때마다 현재 가격표로 다시 계산한다(`parser.ts:2902-2912`, `cachedCallToApiCall` `:3086-3120`) | 집계할 때 `compute_cost`로 계산한다(`pricing/lookup.rs:3099`) |
| 사라진 원본 | 일별 캐시가 그날 합계를 끝까지 보존한다. v14 "NEVER-LOSE history"(`daily-cache.ts:109-123`). 캐시 버전이 75에서 81로 올랐어도 과거 일자는 넘겨받는다. HEAD는 원본이 사라진 세션에 `retainedSince`를 기록한다(#1868, 표시용) | **Claude만** 보존한다. `HistoryRetention::RetainObserved`(`lib.rs:2173`), `retained_history_key_filter`(`message_cache.rs:3764`). 키가 전역으로 안정적인 메시지만 남긴다. 그 밖의 클라이언트는 `prune_missing_files`(`:4221`)가 지운다 |

codeburn `reconcileFile`의 판정:

| 결과 | 조건 | 처리 |
|---|---|---|
| `unchanged` | dev, ino, mtime, size가 모두 같다 | 캐시된 Call을 그대로 쓴다 |
| `appended` | dev·ino가 같고, 크기가 커졌고, 캐시된 offset ≤ 현재 크기 | offset부터 끝까지만 읽는다 |
| `modified` | 그 밖의 경우 | 파일 전체를 다시 읽는다 |
| `new` | 캐시에 없다 | 파일 전체를 읽는다 |

두 프로젝트 모두 Claude 원본이 정리되는 상황을 대비한다. codeburn 주석에 따르면 Claude Code는 약 30일 지난 transcript를 지운다(`daily-cache.ts:109-111`). 다만 로컬에는 2026-08-04자 Claude 로그가 남아 있고 `cleanupPeriodDays` 설정은 찾지 못했다. 이 Mac에서 30일 정리가 실제로 일어나는지는 미확인이다. Codex는 지우는 대신 `.zst`로 압축한다(3.2절).

### 8.2 이 구현의 규칙

캐시는 `usage-card/out/cache.json` 파일 하나다.

```
{ "version": N,
  "files": { "<path>": { "fp": [dev, ino, mtime_ns, size],
                         "offset": int,          # 마지막 완전한 줄의 끝(.jsonl만)
                         "state": {...},         # Codex만: prev_total, model, 직전 record 여부
                         "calls": [Call, ...],   # 토큰만 저장, 비용 없음
                         "gone": bool } } }
```

1. 모든 소스 파일의 fingerprint를 떠서 위 4가지로 판정한다(codeburn 규칙). agy `.db`는 `.db`와 `.db-wal` 둘 다로 fingerprint를 뜬다.
2. `appended`이면 도구별로 이렇게 처리한다.
   - **Claude**: offset부터 읽는다. 새 Call의 dedup_key가 같은 파일의 기존 Call과 같으면 필드별 최댓값으로 합치고, 시각은 이른 쪽을 쓴다.
   - **Codex `.jsonl`**: 저장해 둔 `state`(직전 total, 재시작 epoch, 이벤트 순번, 현재 모델, 세션 id·root, 직전 record 여부)를 넣고 offset부터 이어서 파싱한다(tokscale 방식). prefix SHA 검증은 생략하고 codeburn의 inode + 크기 조건만 쓴다.
     - `ponytail:` 같은 inode로 더 크게 다시 쓰인 파일은 잘못된 상태로 이어 읽게 된다. 합계가 어긋나면 offset 직전 4KB 해시 비교를 추가한다(tokscale은 prefix 전체 SHA-256).
   - **Codex 압축본과 일반본 공존**: 압축하는 동안 같은 rollout의 `.jsonl`과 `.jsonl.zst`가 잠깐 둘 다 있을 수 있다. 이때는 일반본만 읽는다. codeburn은 탐색 단계에서 이렇게 처리한다(`codex.ts:676-690`, "plain wins because it may still be growing"). 같은 Call은 키로도 합쳐지지만, 압축본을 아예 열지 않는 편이 싸다.
   - **Codex `.jsonl.zst`, agy `.db`**: 이어 읽지 않는다. 바뀌었으면 파일 전체를 다시 읽는다. `.zst`는 이미 닫힌 세션이라 거의 바뀌지 않는다. `.db`는 평균 약 2MB다.
3. offset은 마지막 `\n`까지만 저장한다. 쓰는 중이던 반쪽 줄은 다음 실행에서 다시 읽는다.
4. 소스 파일이 사라졌으면 캐시 항목을 **지우지 않고** `gone: true`로 표시한다. 그 Call은 계속 집계에 넣는다. 원본 로그가 정리돼도 카드의 과거 기둥이 꺼지지 않게 하기 위해서다(codeburn v14, tokscale `RetainObserved`와 같은 목적). 같은 경로에 파일이 다시 생기면 `new`로 처리한다.
   - Codex가 `X.jsonl`을 `X.jsonl.zst`로 압축하면 원래 경로는 `gone`이 되고 새 경로는 `new`가 된다. 이때 같은 Call이 두 번 들어가지만 5번의 전역 dedup이 하나로 합친다. Codex dedup_key에 파일 경로가 아니라 root 세션 id를 쓰는 이유다(3.2절).
5. 전역 dedup은 매 실행마다 모든 캐시 Call에 대해 다시 한다. 파일 사이의 중복(Claude subagent·resume, Codex 압축 전후·fork)은 파일별 캐시로는 잡히지 않는다. Call 수십만 개를 `Map`에 넣는 일이라 싸다.
6. 비용은 캐시에 넣지 않고 집계할 때마다 계산한다. 가격표나 `ALIASES`가 바뀌어도 캐시를 다시 만들 필요가 없다.
7. `version`이 다르면(파싱 규칙이 바뀌면) `gone`이 아닌 파일만 다시 읽는다. `gone` 항목은 다시 만들 원본이 없으므로 **그대로 둔다**(codeburn v14의 교훈).
8. 저장은 임시 파일에 쓴 다음 `fs.renameSync`로 교체한다. 실행이 중간에 죽어도 캐시가 깨지지 않는다.

여러 프로세스가 동시에 도는 경우(codeburn의 refresh lock)는 고려하지 않는다. launchd 하루 1회 실행과 수동 실행이 겹칠 일이 거의 없다.

## 9. 실행과 갱신

```
usage-card/
  SPEC.md          # 이 문서
  build.ts         # parser + 집계 + 가격 (한 파일)
  render.ts        # tokscale renderIsometric3DSvg.ts에서 가져온 SVG 렌더러 (MIT 고지 포함)
  check.ts         # 자체 검사 (10절). node:test + node:assert만 사용
  package.json     # 개발 도구만(devDependencies: typescript, @types/node, @biomejs/biome). 실행에는 필요 없다
  tsconfig.json    # tsc --noEmit 타입 검사용. Node type stripping은 이 파일을 읽지 않는다
  biome.json       # lint + format
  launchd/com.kanggihoo.usage-card.plist
  out/             # .gitignore: cache.json, daily.json, prices.json
assets/ai-usage-{1y,30d,7d}-{dark,light}.svg
```

- `node usage-card/build.ts` 한 번이면 SVG 6장(기간 3 × 테마 2)이 갱신된다.
- launchd **LaunchAgent**(사용자 GUI 세션의 `gui/<uid>` 도메인)로 하루 1회 실행한다.
- **commit은 경로를 지정해서 한다.**

  ```
  git commit -m "chore: update AI usage card" -- 'assets/ai-usage-*.svg' && git push
  ```

  - `git add … && git commit`처럼 하면 원래 stage돼 있던 다른 변경까지 같이 commit돼서 D-7이 깨진다.
  - `--` 뒤에 경로를 적으면 그 SVG들만 commit된다. 따옴표로 감싼 `assets/ai-usage-*.svg`는 셸이 아니라 git이 pathspec으로 펼친다. 새로 생긴 파일일 때(첫 실행)는 그 직전에 `git add -N`을 한다.
  - SVG에는 갱신 날짜가 들어가고 1년 창도 매일 한 칸씩 밀리므로, SVG는 사실상 매일 바뀐다. 즉 **하루 1 commit**이다. 이를 감수한다.
- **plist는 node를 절대 경로로 부른다**: `/opt/homebrew/bin/node`. launchd의 기본 PATH(`/usr/bin:/bin:/usr/sbin:/sbin`)에는 node가 없다. `build.ts` 시작 부분에서 `typeof zlib.zstdDecompressSync === "function"`과 `node:sqlite` import를 확인하고, 하나라도 안 되면 바로 종료한다.
- **TCC(`~/Desktop` 보호)**: repo가 `~/Desktop` 아래에 있어서 launchd 작업이 파일을 읽거나 쓰다가 거부될 수 있다(미확인, 설치할 때 확인). 거부되면 둘 중 하나를 한다.
  1. 시스템 설정 → 개인정보 보호 및 보안 → 전체 디스크 접근 권한에 실제 node 바이너리(`/opt/homebrew/Cellar/node/<ver>/bin/node`)와 `/usr/bin/git`을 추가한다. Homebrew로 node를 업그레이드하면 Cellar 경로가 바뀌므로 다시 추가해야 한다.
  2. launchd 작업만 `~/Desktop` 밖의 별도 clone(예: `~/.local/share/usage-card/kanggihoo`)에서 돌린다. 로그 경로(`~/.claude`, `~/.codex`, `~/.gemini`)는 보호 폴더가 아니다.
- **push 인증**: remote는 HTTPS이고 `credential.helper=osxkeychain`이다(로컬 확인). LaunchAgent는 사용자 로그인 세션에서 돌아가므로 keychain을 쓸 수 있다. 실패하면 로그(`StandardErrorPath`)에 남기고 다음 날 다시 시도한다.
- plist 설치(`launchctl bootstrap gui/$(id -u) …`)는 사용자가 직접 한다. 첫 수동 실행으로 위 세 가지(node, TCC, push)를 확인한 다음 설치한다.
- 첫 실행에서만 로그 전체를 읽는다. 대략 Claude 1.6G, Codex 870M + `.zst` 786M(압축 상태), agy 543M다. 이후로는 8절의 증분 규칙을 따른다.
- 줄 단위로 거른 다음에만 `json.loads`를 한다.
  - Codex: `"token_count"`, `"token_usage_record"`, `"turn_context"` 중 하나가 들어 있는 줄
  - Claude: `"usage"`가 들어 있는 줄

## 10. 검사

`check.ts`(`node usage-card/check.ts`)에 합성 fixture로 검사 하나를 둔다. 실제 로그는 쓰지 않는다.

- **Claude**: 같은 `message.id`가 3줄 있고 output이 늘어나면 Call은 1개, output은 최댓값이어야 한다.
- **Codex (b)**: token_count 4개(정상 2, 같은 total 재기록 1, last 없이 total만 1)의 증분 합이 기대값과 같아야 한다. cached가 input에서 빠졌는지도 본다.
- **Codex (a)+(b)**: record와 바로 뒤의 token_count 쌍 2개가 응답 2개로 세어져야 한다(4개가 아니라).
- **Codex `.zst`**: 같은 fixture를 zstd로 압축해 읽어도 결과가 같아야 한다. `.jsonl`이 사라지고 `.zst`가 생기는 경우에도 합계가 같아야 한다.
- **agy**: 직접 인코딩한 protobuf 바이트 1행에서 input, output, cache_read, 모델명이 기대값과 같아야 한다.
- **증분**: fixture를 반으로 나눠 `appended`로 두 번 처리한 결과와 한 번에 처리한 결과가 같아야 한다(Claude, Codex). 파일을 지운 뒤 다시 실행해도 합계가 유지돼야 한다(`gone`).
- **비용**: 가짜 가격표 하나로 공식 결과를 확인한다. `PRICE_OVERRIDES`는 2026-12-31T23:59Z 호출과 2027-01-01T00:00Z 호출이 서로 다른 구간 가격으로 계산되는지 본다.
- **Codex fork**: 부모 fixture와 자식 fixture(부모 total을 다른 timestamp로 다시 기록함)를 함께 처리하면, 다시 기록된 부분은 한 번만 세어져야 한다.
- **agy WAL**: WAL에만 데이터가 있는 임시 DB에서 행이 읽혀야 한다(`immutable` 단독 경로로 가면 실패).
- **색 단계**: 토큰은 있는데 비용이 0인 날이 단계 1로 나와야 한다.
- **렌더**: 카드 3장 모두 출력이 well-formed XML이고, 격자 그룹(`<g id="grid">`) 안의 `<rect>` 수가 칸 수 × 3(1년은 53 × 7 × 3 이하)이어야 한다. 헤더와 막대의 rect는 세지 않는다. 칸마다 `<title>`이 하나씩 있고 애니메이션 CSS가 들어 있어야 한다. 7일 카드는 서울 시각 기준 시간 칸에 들어가야 한다(UTC 15:30 → 다음 날 00시 칸).

**Claude 비용 대조.** Claude Code는 일부 세션에 `type == "cost-state"` 줄을 남긴다. 세션 누적 `totalCostUSD`와 모델별 `modelUsage.<model>.costUSD`가 들어 있다(로컬 확인: 1054개 중 421개 파일).
- 호출 단위가 아니라서 일별로 나눌 수 없고, 오래된 세션에는 없다. 그래서 집계에는 쓰지 않는다.
- 같은 세션에 대해 우리가 계산한 비용과 비교하는 대조용으로만 쓴다. codeburn과 tokscale은 이 줄을 읽지 않는다.

**수동 대조.** 첫 실행 뒤 세 도구의 합계를 tokscale 결과와 한 번 비교한다. 이제 tokscale이 세 도구를 모두 읽기 때문이다. 실행 전에 사용자 허락을 받는다. 차이가 5%를 넘으면 원인을 이 문서에 기록한다.

## 11. 범위 밖 / 나중에

- agy `implicit/*.pb` (RPC가 필요함), Antigravity IDE 경로 `~/.gemini/antigravity*` (로컬에 없음)
- Claude advisor iterations (3.1절)
- 요청 크기별 단가 구간, fast·priority 할증 (6절)
- 다른 Mac이나 VPS의 사용량 합산
- 별도 공개 도구로 분리 (D-1)

## 12. 미결정

- **호버를 README에서 쓰는 방법**(D-13): GitHub Pages에 SVG를 올리고 README 카드를 그 페이지 링크로 감쌀지. 사용자 결정 대기.

2026-12-04에 기간(D-9), 색 기준(D-10), `gemini-3.8-flash-n` 가격(D-11)을, 2026-12-05에 기간별 카드(D-12), 툴팁(D-13), 애니메이션(D-14)을 정했다.
