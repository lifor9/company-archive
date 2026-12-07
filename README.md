# 단일 기업 분석 인터랙티브 웹 아카이브 (GitHub Pages 버전)

매일 생성되는 `YYYY-MM-DD_morning_briefing.md` 파일에서 **`오늘의 단일 기업 분석`** 섹션(개요, 수주 공시, 밸류체인, 5개년 재무제표, 분기 실적, 시나리오, 밸류에이션, 지분, 리스크 체크리스트)을 자동 추출·누적하여 **PC와 스마트폰 어디서나 열람**할 수 있는 정적 웹 아카이브입니다.

---

## 폴더 구조

```text
company-analysis-pages/
├── briefings/                  # 모닝 브리핑 원본 .md 파일을 넣어두는 폴더
│   └── 2026-12-08_morning_briefing.md
├── updates/
│   └── manual_updates.json     # 체크리스트 완료 상태, 후속 타임라인 메모, 방법 1 DB 호환 파일
├── scripts/
│   ├── build-archive.mjs       # 외부 패키지 설치 없이 동작하는 Node.js 정적 데이터 빌더
│   └── preview-server.mjs      # 로컬 테스트용 경량 웹 서버 (http://localhost:4173)
├── docs/                       # GitHub Pages 정적 웹사이트 루트
│   ├── index.html
│   ├── assets/ (style.css, app.js)
│   └── data/   (archive.json, archive.js)
├── .github/workflows/
│   └── deploy-pages.yml        # Git Push 시 자동 빌드 & GitHub Pages 배포 워크플로
└── sync_and_push.bat           # 다운로드 폴더 브리핑 자동 수집 + 빌드 + Git Push 원클릭 실행기
```

---

## 최초 GitHub Pages 배포 방법 (1회 설정)

1. GitHub에서 새 저장소(예: `company-archive`)를 생성합니다. *(개인 투자 노트라면 Public 또는 GitHub Pro의 Private Pages 사용 가능)*
2. 현재 `company-analysis-pages` 폴더에서 아래 명령어를 실행합니다:
   ```powershell
   cd e:\workspaces\works\sw\company-analysis-pages
   git init
   git branch -M main
   git add .
   git commit -m "init: company analysis interactive archive"
   git remote add origin https://github.com/<본인계정>/<저장소명>.git
   git push -u origin main
   ```
3. GitHub 저장소 웹페이지 → **Settings** → **Pages** 메뉴로 이동합니다.
   - **Build and deployment > Source**를 **`GitHub Actions`** 로 선택합니다.
   - 약 20~30초 뒤 `https://<본인계정>.github.io/<저장소명>/` 주소로 인터랙티브 웹이 게시됩니다. (스마트폰 홈 화면에 추가해 앱처럼 열람 가능)

---

## 일상 업데이트 방법 (3가지 중 편한 방법 선택)

1. **원클릭 배치파일 실행 (`sync_and_push.bat` 더블클릭)**
   - `Downloads` 폴더에 있는 `*_morning_briefing.md` 파일을 자동으로 `briefings/` 폴더에 복사하고, `archive.json` 빌드부터 `git commit & push`까지 한 번에 수행합니다.
2. **GitHub 웹 / 모바일 앱에서 바로 `.md` 업로드**
   - 외출 중이거나 다른 PC에서도 GitHub 저장소의 `briefings/` 폴더에 새 `.md` 파일만 업로드(Commit)하면, **GitHub Actions가 자동으로 파싱·빌드하여 웹페이지에 반영**합니다.
3. **방법 1(로컬 단일 HTML 웹앱)과 데이터 호환**
   - 방법 1(`단일기업분석_아카이브_웹앱.html`)에서 저장한 `단일기업분석_DB.json` 또는 웹 화면 상단 `[⬇️ 업데이트 JSON]`으로 받은 파일을 `updates/manual_updates.json`에 덮어쓰면 체크리스트와 후속 메모가 그대로 병합됩니다.

---

## 로컬에서 미리보기

별도의 `npm install` 없이 바로 실행됩니다:

```powershell
npm run build
npm run preview
```
(또는 `docs/index.html` 파일을 브라우저에서 직접 열어도 `archive.js` 폴백을 통해 즉시 동작합니다.)
