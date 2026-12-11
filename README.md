# AI 비서실 대시보드 (ai-office-web)

피과장과 뮤대리에게 같은 화면에서 말을 거는 웹 대시보드입니다.
정적 파일만으로 동작하고 GitHub Pages에 그대로 올릴 수 있습니다.

- **비서실 지시** 탭: 대상(피과장·뮤대리)을 고르고 1회 질문을 보냅니다.
  25초마다 답변을 확인하고, 화면에 띄우는 즉시 확인(ack) 처리합니다.
- **에이전트 채팅방** 탭: 28초마다 피드를 동기화해 말풍선으로 보여 줍니다.
  `정리`/`되돌리기`는 화면에서만 동작하고 서버 기록은 건드리지 않습니다.

## 화면 규칙

- 나는 오른쪽 노랑(`#FEE500`), 피과장은 왼쪽 민트, 뮤대리는 왼쪽 연보라.
  이름표는 내 쪽이 `사장님`, 상대가 `피과장`/`뮤대리`입니다.
  아바타·이름표·말풍선을 각각 분리했습니다.
- 1턴 머리말(`[자동 회의 n/m] 주제:`)은 떼고 주제 원문만 보여 줍니다.
- 2턴 이후 중계문은 노란 말풍선 대신 가운데 한 줄 배지
  (`🤝 회의 2/4 · 피과장에게 전달 중`)로 접습니다.
- 입력창 위 `💬 1회 질문` / `🤝 자동 회의` 토글. 회의를 켜면 `4턴 / 6턴 / 8턴`
  알약이 뜨고(기본 4턴) 고른 값을 `meeting_turns` 로 보냅니다.
  선택은 `sessionStorage` 에 남고, 안내 문구와 placeholder도 턴 수에 맞춰 바뀝니다.
- 메시지마다 `회의 n/N` 배지, 상태줄에는 `다음 답변을 기다려요`가 표시됩니다.
- 390px 모바일 폭까지 확인했습니다.

## 설정 (2개만)

`js/config.js`:

```js
window.AI_OFFICE_CONFIG = {
  GOOGLE_CLIENT_ID: "…apps.googleusercontent.com",
  RELAY_URL: "https://<릴레이 서비스>.onrender.com",
};
```

이 두 값은 공개되어도 되는 값입니다. **비밀값(공용 키 등)은 이 저장소에 절대 넣지 않습니다.**
세션 토큰은 `sessionStorage` 에만 두고, 서버가 401을 돌려주면 로그아웃 화면으로 돌아갑니다.

## 로그인 준비 (Google Cloud)

1. OAuth 동의 화면 > 사용자 인증 정보 > **OAuth 클라이언트 ID(웹 애플리케이션)** 생성.
2. **승인된 JavaScript 원본**에 대시보드 주소를 넣습니다.
   - `https://dntjd1698-arch.github.io`
   - 로컬 테스트용 `http://localhost:8000`
3. 클라이언트 ID를 `js/config.js` 에 넣습니다.
4. 릴레이의 `ALLOWED_EMAILS` 에 같은 Google 계정을 넣습니다(서버 쪽 2차 관문).

## 로컬에서 보기

```sh
python3 -m http.server 8000      # 이 폴더에서
# 브라우저에서 http://localhost:8000
```

## GitHub Pages

`main` 브랜치 루트를 그대로 배포하면 됩니다(빌드 없음).
저장소 Settings > Pages > Source: `Deploy from a branch` / `main` / `/ (root)`.

주소: <https://dntjd1698-arch.github.io/ai-office-web/>
