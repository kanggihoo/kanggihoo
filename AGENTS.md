# kanggihoo

GitHub 프로필 README repo. public이다.

| 경로 | 무엇 | 규칙 |
|---|---|---|
| `README.md`, `assets/` | 프로필 문서 | `/Users/kkh/Desktop/portfolio/AGENTS.md` 6장 |
| `usage-card/` | README의 AI 사용량 카드(SVG)를 만드는 코드 | 코드를 수정할 때만 `usage-card/SPEC.md`를 읽고 따른다 |

- 카드 SVG만 갱신할 때는 `/opt/homebrew/bin/node usage-card/build.ts`를 실행한 뒤 `git commit -m "chore: update AI usage card" -- 'assets/ai-usage-*.svg' && git push`한다.
- `usage-card/` 코드를 고치면 `cd usage-card && npm run verify`(tsc, biome, `node --test check.ts`)를 통과시킨다. 처음이면 `npm install`.
- commit하는 사용량 데이터는 `assets/ai-usage-*.svg`뿐이다. 로그에서 나온 중간 산출물은 `usage-card/out/`에 두고 `.gitignore`로 제외한다.
- commit prefix: README 작업은 `docs:`, `usage-card/` 코드는 `feat:`나 `fix:`, launchd가 SVG만 갱신하는 자동 commit은 `chore: update AI usage card`를 쓴다.
