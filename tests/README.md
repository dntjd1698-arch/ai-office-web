# 화면 동작 테스트 (jsdom)

`index.html` · `js/app.js` · `css/style.css` 를 실제로 읽어 jsdom 에서 실행하고,
릴레이(`fetch`)만 스텁해 화면 동작을 검사합니다. 서버·브라우저 없이 돌아갑니다.

```sh
cd tests
npm install     # jsdom 24 (devDependency)
npm test        # node app.test.js
```

## 검사 항목 (120건)

- 로그인 화면 로고 잘림·Google 버튼 배경(v63 · 2026-12-28): 로그인 카드 상단 `.logo` 가 68×68 정사각 고정·`overflow: hidden` 없이 가로로 확장(`width: 100%` · `max-width: 200px` · `overflow: visible`)되고 `img` 가 `width: 100%` · `height: auto` · `object-fit: contain` 으로 잘림 없이 표시되는지, `index.html` 의 로고 마크업에 인라인 `width: 200px` 스타일이 남지 않았는지, 채팅 헤더 `.brand-wordmark`(118px)와 별개이며 `.logo` 클래스가 로그인 화면 한 곳에서만 쓰이는지, 로그인 하단 문구가 14인 기준(`영업부 7인(마케팅팀 포함) · 경영지원부 6인 · 사장님 직속 자산운용실 1인`)이고 구버전(6인·5인·4인) 문구가 없는지, `.gsi` 에 `color-scheme: light` 가 들어가고 flex 가운데 정렬이 유지되는지, 캐시 버전(`css/style.css?v=44`)을 검사합니다.

- 신규 2인 반영(v61 · 2026-12-28): 크리에이티브팀 신규 피클 **손사원**(`creative3`, `CREATIVE3_LABEL` · 심계장 아래 · 마사원 협조 · 이미지·그래픽 제작)과 영업1팀 응모 담당 신규 뮤즈 **황사원**(`contest`, `CONTEST_LABEL` · 박과장 아래 · 응모 담당)의 직원 카드(`data-room="creative3"`·`"contest"`, `#creative3-via`·`#creative3-pending`·`#contest-via`·`#contest-pending`)·조직도 산하 자리(`영업1팀 ↳ 응모 담당`, `크리에이티브팀 ↳ 신규 피클`)·확정 프로필 사진(v62: `assets/avatars/creative3.jpg`·`contest.jpg` 512×512 원본 + `thumb/` 256×256 · 수령 원본과 바이트 동일 · 카드 `avi avi-lg avi-photo` + 썸네일 `src`/`data-full`/`onerror` 폴백 🖌/📮 · `CREATIVE3_AVATAR_VER`·`CONTEST_AVATAR_VER` `?v=1` · `PHOTOS`·`SPEAKERS`·`ROOMS`·`CREATIVE_MEMBERS`/`ALL_MEMBERS` 연결 · 말풍선 사진 아바타)·인원 표기 `2본부 9팀 14인`(영업부 7 · 경영지원부 6)·1:1 방(`source creative3 room creative` · `source contest room sales`)·답변 말풍선·제9조 노출 범위(creative3 는 크리에이티브팀·전직원 방, contest 는 영업부 방 전용·전직원 방 `data-all="hide"`·회의 참여자 옵션 제외)·`/healthz` `creative3_pending`/`creative3_via`·`contest_pending`/`contest_via`·`rooms.creative` 4·`rooms.sales` 8·연결 점 `실시간 연결 n/10`·creative3 합류 전 3인 기본값 → 4인 기본값 승격을 검사합니다.

- 아바타 경량 썸네일(v59 · v62): `assets/avatars/thumb/*.jpg` 15장이 모두 256×256 JPEG·각 30KB 미만·총 150KB 이하(원본 합계 2.4MB+ 대비 10% 이하)인지, 원본 13장(1024×1024)과 신규 2장(수령 원본 512×512)이 그대로 보존됐는지, `index.html` 의 사진 아바타 `<img>` 17개가 모두 `src="assets/avatars/thumb/…` + `data-full="assets/avatars/…`(같은 파일명·같은 `?v=` 버전) · `width="256" height="256"` · `onerror` 폴백인지(원본 직링크 잔존 0), `js/app.js` 의 `AVATAR_THUMB_DIR`·`PHOTOS`(16키 모두 썸네일 경로)·`avatarFullURL` 이 썸네일→원본 경로를 잇는지, 채팅 말풍선 아바타도 썸네일 `src` + `data-full` 원본인지, `aiOfficeAvatarFallback` 이 썸네일 실패 시 원본을 한 번 시도한 뒤 이모지로 되돌아가는지를 검사합니다. 캐시 버전(`js/app.js?v=58`·`css/style.css?v=42`)도 함께 확인합니다.

- 신규 2인 확정 프로필 사진(v62 · 2026-12-28): `assets/avatars/contest.jpg`(512×512 JPEG · 37,050 bytes · sha256 `d7243893…`)·`creative3.jpg`(512×512 JPEG · 35,309 bytes · sha256 `b448ca06…`)가 수령 원본과 바이트 동일한지, `thumb/contest.jpg`(256×256 · 8,574 bytes)·`thumb/creative3.jpg`(256×256 · 8,425 bytes)가 `build_avatar_thumbs.py` 결과와 같은지, 손사원·황사원 직원 카드가 `avi avi-lg avi-photo`(`avi-choi` / `avi-team1`) + 썸네일 `src`·`data-full`·`onerror` 폴백(`🖌` / `📮`)인지, `CREATIVE3_AVATAR_VER`·`CONTEST_AVATAR_VER` `?v=1` 인지, `PHOTOS`·`SPEAKERS`·`ROOMS`(1:1 방)·`CREATIVE_MEMBERS`/`ALL_MEMBERS`(손사원)에 photo 가 연결됐는지, 말풍선이 사진 아바타로 보이는지, 옛 이모지 카드·스피커가 남지 않았는지, 캐시 버전(`app.js?v=61`)을 검사합니다.

- 장기 미접속·대기 적체 가시화(v57): `formatAgo` 헬퍼 단위 테스트(방금·N분 전·H시간 전/H시간 M분 전·D일 전), 7시간 미접속 직원 태그·타이틀 `7시간 전` 표시(`420분` 잔존 0), `creative_pending`+7시간 stale 시 요약 배지 `⚠️ 끊김 1명 · 대기 적체: 심계장 1건`·상세 패널 표시·배지 클릭 토글(`aria-expanded`)·알림 항목 클릭 시 직원 카드 강조(`is-alert-focus`)·개별 카드 `대기 1건 · 끊김`/`data-stuck`/`is-stuck`/타이틀, `/healthz source_health`(신규)의 `last_seen_at`·`pending` 반영과 live 직원 제외, `marketing_pending`·`asset_pending`·`system_pending` 반영(기록 없는 pending 은 `확인 기록 없음`), live/recent 직원의 대기는 적체 경고로 몰지 않음, 이상 없을 때 배지·패널 숨김, 구조(배지·패널·CSS·`formatAgo`)와 캐시 버전(`app.js?v=56`·`style.css?v=42`).

- 직원 탭 운영규칙 전체 펼치기/접기 토글(v56): 운영규칙 헤더 행(`rule-head-row`)에 `#org-rules-toggle` 토글 버튼(`type="button"`·`aria-controls="org-rules"`·초기 '전체 펼치기'·`aria-pressed="false"`), 클릭 시 제1조~제10조 `details.rule-fold` 일괄 펼침('전체 접기'·`aria-pressed="true"`)·일괄 접힘('전체 펼치기'·`aria-pressed="false"`)·재펼침, 개별 조항 `summary` 클릭 및 `toggle` 이벤트 시 버튼 라벨·`aria-pressed` 동기화, 콘솔 오류 0건, `style.css` 의 `.rule-head-row`/`.rule-toggle` 스타일과 캐시 버전(`app.js?v=55`·`style.css?v=41`).

- 직원 탭 운영규칙 제1조~제10조(v55): 조직도 아래 `#org-rules` 섹션, 제1~9조 접이식(`details.rule-card.rule-fold`, 9개 모두 `open` 없음)과 핵심 요약 1줄, 제10조만 기본 펼침(`open` · `rule-account`), 업무현황판 `RULES` 최신 원문(제1~9조 제목·문구·2본부 9팀 12인·최계장 전사 시스템 접근 예외), 제10조 4개 카테고리(① 핵심 메일·클라우드·개발/인프라 ② 수익·콘텐츠·SNS·간편인증 ③ 설문 패널(조회 전용 · 8곳) ④ 공모전·이벤트·공공기관)와 서비스·주소·계정 아이디, 비밀번호·API 키·토큰 등 민감값 미포함(패턴 검사), 공개본 마스킹(`010-****-1698`·`dnt***@gmail.com`·`dnt***@naver.com`·`yws***@hanmail.net`·일반 아이디 유지·비공개 `YOUNOVA 업무현황판` 미니앱 안내 1줄)과 앱 코드 전체에 원본 휴대폰 번호·이메일이 남지 않았는지(원본 문자열 스캔), 직원 탭 렌더링 시 10개 조항·카테고리 4개·콘솔 오류 0건.
- 직원 탭 문구 축약(v54): `YOUNOVA ORGANIZATION` 카드 본문(org-desc)·부서별 안내문(dept-note)·직원 카드 14인 소개(person-sub)가 한 줄 소개로 축약됐는지(문구·글자 수), 옛 장문(루틴 시각·피클 핸들·ffmpeg·기프티콘 등)이 남지 않았는지.
- 전직원 방(`all` · 전직원 방 14인, v53 · v61): 목록 맨 위 고정·인원 14명·전직원 방 아바타(`.avi-team.avi-all`), 열면 제목·인원·1회 지시 기본 대상(백부장)·전 직원 13인 안내, 대상·참여자 옵션 13인 전원(강이사 `data-target/data-member="asset" data-dept="all"` 포함 · 황사원 `contest` 는 전직원 방 대상 옵션에서 숨김), 1회 지시 `{source, room: "all"}`, 회의 기본 13인 참여(`room: "all"`, `2회씩 (26턴)`)·참여자 선택, `room: "all"` 항목만 전직원 방에 모이고 부서 방 전용 항목은 섞이지 않음, 협조(`room=all`) 항목은 전직원 방에 모이되 부서 방 노출 범위(PR #4) 유지, 전직원 방 대기 배지·배너·•••(v52 `reply_required:false` 방어 유지), 제9조 — 강이사 옵션은 전직원 방에서만 보임.
- 구조: 캐시 버전(`app.js?v=61`·`style.css?v=44`), 심계장 카드(`data-room="creative"`)·마사원(creative2) 카드(`data-room="creative2"`, `#creative2-via`·`#creative2-pending`)·손사원(creative3)·황사원(contest) 카드,
  보내기 설정의 심계장·creative2·creative3·최계장·contest 옵션(`data-dept`), 조직도 크리에이티브팀 산하 편집·후가공 전담(`team-subrow`)·단일 창구 표시, 크리에이티브팀 방 안내(심계장 카드·README `source: creative`), 협조 알약, 인원 표기 `2본부 9팀 14인`.
- 아바타: `assets/avatars/creative2.jpg` 가 기존 직원과 같은 1024×1024 JPEG 인지, 새 확정본 v3(502,488 bytes · sha256 `bb309fd5…`)와 동일한지, 캐시 버스터가 `creative2.jpg?v=3`(`CREATIVE2_AVATAR_VER` · `?v=2` 잔존 0, 다른 직원 버스터 유지)인지, 마사원 카드·말풍선이 기존 사진 아바타(`avi avi-lg avi-photo avi-choi`) 방식인지, 별도 스타일(`.avi-creative2`·`.chip-creative2`)을 새로 만들지 않았는지.
- 방 목록·방 열기: `크리에이티브팀 방`이 경영지원부 방 뒤에 4인 방으로 보이고, 열면 제목·인원·1회 지시 칩이 심계장, 안내에 creative3·creative2·단일 창구. `마사원`(creative2)·`손사원`(creative3) 1:1 방도 열린다.
- 보내기: 크리에이티브팀 1회 지시 `{source: "creative", room: "creative"}`, 회의 `{participants: ["creative","creative3","creative2","system"], room: "creative"}`, creative2 1:1 `{source: "creative2", room: "creative", meeting_turns: 1}`, creative3 1:1 `{source: "creative3", room: "creative", meeting_turns: 1}`, contest 1:1 `{source: "contest", room: "sales", meeting_turns: 1}`.
- 방 분류: `room: "creative"` 항목은 크리에이티브팀 방(+해당 1:1 방)에만, `room: "all"`(협조) 항목은 발신자·수신자 부서 방에만.
- 협조 표시: `🤝 타 부서 협조: 사유` 알약 + `📨 이과장 → 심계장` / `이과장 → 마사원` 발신자 알약, 직원 머리말은 본문에서 제거. 마케팅↔creative2 협업은 영업부·크리에이티브팀 방에만 보인다.
- 대시보드 상태: `/healthz` 의 `creative_pending`·`creative_via`·`creative2_pending`·`creative2_via`·`creative3_pending`·`creative3_via`·`contest_pending`·`contest_via`·`rooms.creative`(방 인원 4)·`rooms.sales`(방 인원 8).
- 연결 점: `source_last_seen.creative`·`creative2`·`creative3`·`contest` 로 초록 점, 머리 배지 `실시간 연결 n/10`.
- 제9조: 영업부·경영지원부 방에서는 심계장·creative2·creative3 가 숨고, 크리에이티브팀 방에서는 영업부 직원과 contest 가 숨는다. contest 는 영업부 방에서만 고를 수 있고 전직원 방 대상 옵션에서도 숨는다.
- 영업1팀(`team1`)·박과장 카드/1:1 방/선택 참여자·1팀 루틴·연결 점, 백부장 영업부 총괄·겸직 해제 표기 회귀.
- 회귀: 영업부·경영지원부·1:1 보내기 본문이 그대로인지, 콘솔 오류 0건.
- 발신 전용(`reply_required: false`) pending 방어: `reply_required:false` 항목이 `status:"pending"` 으로 와도 탭·방 배지, 방 미리보기(`답변 작성 중…`), `답변을 기다리는 중` 배너, 응답중(`•••`) 말풍선이 뜨지 않고, 실제 답변 대기·회의 턴 pending 은 그대로 센다.

`node_modules` 는 저장소에 넣지 않습니다.
