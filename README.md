# 슬립테크 연관 기업·산업 통합 관리시스템

창원산업진흥원 **「슬립테크 연관 기업 및 산업 현황조사」** 과업 수행 및 기관 지속 운영을 위한 React + Python(FastAPI) 기반 통합 관리시스템입니다.

- **운영 도메인 / IP**: `portal.esgmi.com` (`49.247.212.55`)
- **현재 접속 주소**: `http://portal.esgmi.com:7000` (향후 7000 포트 삭제 → 80/443 전환 무코드 대응 완료)

---

## 주요 기능

1. **AI 기반 멀티소스 기업 DB 확보 · 자동 요약·분류 (`/discovery`)**
   - 5대 소스 지원: ① 기업 홈페이지 검색/URL 크롤링 ② 특허 검색(KIPRIS) ③ 연구개발과제(NTIS) ④ 협회 회원사 ⑤ 전시박람회 참가기업(목록 붙여넣기 일괄 파싱 포함)
   - LLM(`OPENAI_API_KEY` / `GEMINI_API_KEY`) 연동 및 API 키 미설정 시 내장 슬립테크 도메인 분석 엔진 자동 폴백
   - 발굴 후보 큐(Staging)에서 중복 감지 → 연구원 원클릭 승인(DB 편입) / 제외 처리
2. **슬립테크 관련 기업활동 여부 검증 (`/companies`, `/discovery`)**
   - AI 사전 적합도(0~100) 및 활동 판정(`활동 확인` / `추가 확인 필요` / `비슬립테크` / `활동 중단`)
   - 5대 근거 체크리스트(홈페이지·제품 실재, 최근 3년 특허, 최근 3년 R&D, 협회·전시회 참가, 정상 영업 상태) 및 제외 사유 관리
   - 모수 검증 퍼널(총 발굴 → 슬립테크 활동 확인 → 설문 응답 → 해외실증 유망기업) 자동 집계
3. **기업 대상 온라인 수요조사 (`/surveys`, `/s/:token`)**
   - 기업별 고유 응답 링크(`http://portal.esgmi.com:7000/s/:token`) 일괄 생성 및 로그인 없는 외부 반응형 설문 폼 제공
4. **생태계 대시보드 · 교차분석 · 국제협력 후보 발굴 (`/`, `/analytics`)**
   - 분야·지역·규모·사업화단계 분포, 기업규모 × 사업화단계 교차표, AI 기반 슬립테크 국제협력 실증 확산 지원사업 적합도 스코어링, 산·학·연·병 협력 노트
5. **과업 성과물 원클릭 출력 (`/exports`)**
   - 5개 시트 제출용 **기업 데이터베이스 엑셀(`.xlsx`, 네이티브 차트 포함)**
   - 한글(HWP)에서 바로 열어 편집 가능한 **설문·산업현황 분석 보고서 초안(`.docx`)**
6. **보안 및 감사 로그 (`/admin`)**
   - JWT 기반 역할 권한(`ADMIN` / `RESEARCHER` / `VIEWER`), 조회·수정·다운로드 감사 로그 자동 기록

---

## 1. 로컬 개발 환경 실행

### 백엔드 (FastAPI, 포트 8000)
```powershell
cd backend
.\.venv\Scripts\uvicorn.exe app.main:app --reload --host 0.0.0.0 --port 8000
```

### 프론트엔드 (React + Vite, 포트 5173)
```powershell
cd frontend
npm.cmd run dev
```

### 기본 시연·관리자 계정
| 역할 | 이메일 | 비밀번호 |
| --- | --- | --- |
| 총괄관리자 (`ADMIN`) | `admin@esgmi.com` | `admin1234!` |
| 조사연구원 (`RESEARCHER`) | `researcher@esgmi.com` | `research1234!` |
| 기관 열람자 (`VIEWER`) | `viewer@cwip.or.kr` | `viewer1234!` |

---

## 2. 운영 서버 배포 (`portal.esgmi.com:7000` / `49.247.212.55:7000`)

1. `.env.example`을 `.env`로 복사하고 비밀번호·JWT 시크릿(및 선택적 OpenAI/Gemini/KIPRIS/NTIS API 키)을 입력합니다.
2. 서버 방화벽에서 `7000/tcp` 포트를 허용한 뒤 실행합니다.
   ```bash
   cp .env.example .env
   docker compose up -d --build
   ```
3. 접속 확인: `http://portal.esgmi.com:7000`

### 향후 7000 포트 삭제(80/443 표준 포트 전환) 방법
프론트엔드는 상대경로(`/api`)만 사용하므로 **소스코드 수정이 필요 없습니다.**
1. `.env` 파일에서 아래 두 줄만 변경합니다.
   ```env
   APP_PORT=80
   PUBLIC_BASE_URL=http://portal.esgmi.com
   ```
   *(HTTPS SSL 인증서 적용 시 `PUBLIC_BASE_URL=https://portal.esgmi.com`)*
2. `docker compose up -d`로 재기동하면 모든 설문 링크와 접속 주소가 포트 없이 자동 전환됩니다.
