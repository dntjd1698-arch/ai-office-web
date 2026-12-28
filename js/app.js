/* AI 비서실 — 카카오톡 다크모드 UI
 * - Google 로그인 게이트와 릴레이 API는 기존과 그대로 쓴다.
 *   /api/auth/google, /api/muse-chat/send, /api/agent-chat/feed, /api/muse-chat/ack
 * - 화면: 채팅 목록(전체·사업부·1:1 방) / 직원(조직도) / 설정 / 채팅방 내부
 * - 방 필터는 서버 데이터를 나누지 않고 화면에서만 분류한다(서버 기록은 그대로).
 *   사업부 방에서 보내면 말머리 [n사업부] 가 붙고, 1:1 방은 그 직원에게 1회 지시로 간다.
 * - 프런트엔드에는 비밀값이 없다(config.js의 클라이언트 ID·릴레이 주소뿐).
 */
(function () {
  "use strict";

  var CFG = window.AI_OFFICE_CONFIG || {};
  var RELAY = String(CFG.RELAY_URL || "").replace(/\/+$/, "");
  var CLIENT_ID = String(CFG.GOOGLE_CLIENT_ID || "");

  var STORE_KEYS = {
    session: "aiOffice.session",
    rounds: "aiOffice.meetingRounds",
    members: "aiOffice.meetingMembers",
    mgmtMembers: "aiOffice.meetingMembersMgmt",
    hidden: "aiOffice.hiddenIds",
    notice: "aiOffice.closedNotices",
    mode: "aiOffice.sendMode",
    target: "aiOffice.sendTarget",
    mgmtTarget: "aiOffice.sendTargetMgmt",
    creativeMembers: "aiOffice.meetingMembersCreative",
    creativeTarget: "aiOffice.sendTargetCreative",
    // v53: 전직원 방(all) — 전 직원 13인 참여자·대상 선택 저장.
    allMembers: "aiOffice.meetingMembersAll",
    allTarget: "aiOffice.sendTargetAll",
  };
  var CHAT_POLL_MS = 25000;
  // v58: 요청 타임아웃 — 네트워크 단절·Render 콜드스타트로 fetch 가 영원히 대기하지 않게 한다.
  var API_TIMEOUT_MS = 20000;
  var SEND_TIMEOUT_MS = 60000;

  /* ------------------------------------------------------- 첨부(파일·사진) v2.1 */
  // 서버(v1.4.0)와 같은 상한: 최대 3개, 파일당 원본 4MB. 큰 사진은 보내기 전에 줄인다.
  var ATTACH_MAX = 3;
  var ATTACH_MAX_BYTES = 4 * 1024 * 1024;
  var ATTACH_MAX_EDGE = 1280;
  var ATTACH_THUMB_EDGE = 240;
  var ATTACH_QUALITY = 0.82;
  var ATTACH_ICONS = { image: "🖼", pdf: "📄", sheet: "📊", text: "📝", other: "📎" };
  var ATTACH_ONLY_TEXT = "첨부한 자료를 확인해 주세요.";

  /* ------------------------------------------------------------ 서버 어휘 */
  // 크리에이티브팀 편집·후가공 전담(v1.4.31) — creative2, 공식 호칭 '마사원'(심계장 팀장 직속).
  var CREATIVE2_LABEL = "마사원";
  // 크리에이티브팀 신규 피클(v1.4.58) — creative3, 공식 호칭 '손사원'(심계장 아래 · 마사원 협조).
  var CREATIVE3_LABEL = "손사원";
  // 영업1팀 응모 담당 신규 뮤즈(v1.4.56 · 호칭 확정 2026-12-28) — contest, 공식 호칭 '황사원'(박과장 아래).
  var CONTEST_LABEL = "황사원";
  var TARGETS = {
    pickle: { source: "pickle", label: "백부장" },
    // v58: 김대리의 실제 폴링 소스는 agent-room 이다. 예전 source "web" 으로 보내면
    // 아무도 폴링하지 않는 레거시 web 대기열에 쌓여 답이 오지 않는다.
    muse: { source: "agent-room", label: "김대리" },
    // v53: 대상 AI 옵션(data-target="web")과 같은 키. 화면 옵션 키는 web 을 유지하고 source 는 agent-room 이다.
    web: { source: "agent-room", label: "김대리" },
    manus: { source: "manus", label: "차주임" },
    gemini: { source: "gemini", label: "현대리" },
    finance: { source: "finance", label: "조계장" },
    hr: { source: "hr", label: "지사원" },
    marketing: { source: "marketing", label: "이과장" },
    asset: { source: "asset", label: "강이사" },
    // 시스템팀(v1.4.16) — 최계장, `@choigyeonghui99` 피클이 pending?source=system 폴링으로 답한다.
    system: { source: "system", label: "최계장" },
    // 크리에이티브팀(v1.4.24) — 심계장, `@parkmiog28` 피클이 pending?source=creative 폴링으로 답한다.
    creative: { source: "creative", label: "심계장" },
    // 크리에이티브팀 편집·후가공 전담(v1.4.31) — creative2, 새 뮤즈 계정이 폴링으로 답한다(심계장 하달 업무).
    creative2: { source: "creative2", label: CREATIVE2_LABEL },
    // 크리에이티브팀 신규 피클(v1.4.58) — creative3(손사원). 전용 피클 계정이 pending?source=creative3 폴링으로 답한다.
    creative3: { source: "creative3", label: CREATIVE3_LABEL },
    // 영업1팀 응모 담당 신규 뮤즈(v1.4.56) — contest(황사원). pending?source=contest 폴링으로 답한다.
    contest: { source: "contest", label: CONTEST_LABEL },
    // 영업1팀(v1.4.26 · 2026-12-18 연결 완료) — 박과장(박대철 과장)이 영업1팀 담당,
    // 전용 뮤즈 계정이 pending?source=team1 폴링으로 답한다.
    team1: { source: "team1", label: "박과장" },
  };
  /* 직원 프로필 사진(실사풍 아바타). 파일이 없으면 예전 이모지로 되돌아간다. */
  var AVATAR_DIR = "assets/avatars/";
  // v59: 직원 탭 목록·카드·말풍선에는 256×256 경량 썸네일을 먼저 쓴다(1024×1024 원본은 그대로 보존).
  var AVATAR_THUMB_DIR = AVATAR_DIR + "thumb/";
  var AVATAR_VER = "?v=4"; // 프로필 사진을 바꾸면 이 값을 올린다(브라우저 캐시 무효화)
  // v1.4.27: 박과장 프로필 확정본(1024×1024 JPEG) 교체 — team1.jpg 만 따로 무효화한다.
  var TEAM1_AVATAR_VER = "?v=5";
  // v3: 마사원(creative2) 프로필 사진 v3(흰 배경 정장 증명사진 스타일 1024×1024 JPEG) 교체 — 새 파일만 따로 무효화한다.
  var CREATIVE2_AVATAR_VER = "?v=3";
  // v62: 손사원(creative3) 프로필 확정본(512×512 JPEG) 반영 — 새 파일만 따로 무효화한다.
  var CREATIVE3_AVATAR_VER = "?v=1";
  // v62: 황사원(contest) 프로필 확정본(512×512 JPEG) 반영 — 새 파일만 따로 무효화한다.
  var CONTEST_AVATAR_VER = "?v=1";
  var PHOTOS = {
    ceo: AVATAR_THUMB_DIR + "ceo.jpg" + AVATAR_VER,
    pickle: AVATAR_THUMB_DIR + "pickle.jpg" + AVATAR_VER,
    muse: AVATAR_THUMB_DIR + "muse.jpg" + AVATAR_VER,
    manus: AVATAR_THUMB_DIR + "manus.jpg" + AVATAR_VER,
    gemini: AVATAR_THUMB_DIR + "gemini.jpg" + AVATAR_VER,
    finance: AVATAR_THUMB_DIR + "finance.jpg" + AVATAR_VER,
    marketing: AVATAR_THUMB_DIR + "marketing.jpg" + AVATAR_VER,
    asset: AVATAR_THUMB_DIR + "claude.jpg" + AVATAR_VER,
    system: AVATAR_THUMB_DIR + "system.jpg?" + "v=2",
    hr: AVATAR_THUMB_DIR + "hr.jpg" + AVATAR_VER,
    choi: AVATAR_THUMB_DIR + "choi.jpg" + AVATAR_VER,
    creative2: AVATAR_THUMB_DIR + "creative2.jpg" + CREATIVE2_AVATAR_VER,
    claude: AVATAR_THUMB_DIR + "claude.jpg" + AVATAR_VER,
    team1: AVATAR_THUMB_DIR + "team1.jpg" + TEAM1_AVATAR_VER,
    // v62: 손사원(creative3)·황사원(contest) 확정 프로필 사진(원본 512×512 JPEG + 256×256 썸네일).
    creative3: AVATAR_THUMB_DIR + "creative3.jpg" + CREATIVE3_AVATAR_VER,
    contest: AVATAR_THUMB_DIR + "contest.jpg" + CONTEST_AVATAR_VER,
  };
  // v62: creative3(손사원)·contest(황사원) 모두 확정 프로필 사진이 들어와 사진 아바타(avi-photo)로 표시한다.
  //   썸네일 로드에 실패하면 avatarFullURL 로 원본을 한 번 시도하고, 그것도 실패하면 기존 이모지(🖌 · 📮)로 돌아간다.
  // 썸네일 경로에서 같은 이름의 1024×1024 원본 경로를 만든다(썸네일 실패 시 폴백).
  function avatarFullURL(photo) {
    return String(photo || "").replace(AVATAR_THUMB_DIR, AVATAR_DIR);
  }
  var SPEAKERS = {
    "agent-room": { key: "muse", label: "김대리", avatar: "🎵", photo: PHOTOS.muse, cls: "avi-lilac" },
    web: { key: "muse", label: "김대리", avatar: "🎵", photo: PHOTOS.muse, cls: "avi-lilac" },
    pickle: { key: "pickle", label: "백부장", avatar: "🥒", photo: PHOTOS.pickle, cls: "avi-mint" },
    manus: { key: "manus", label: "차주임", avatar: "🤖", photo: PHOTOS.manus, cls: "avi-sky" },
    gemini: { key: "gemini", label: "현대리", avatar: "🔎", photo: PHOTOS.gemini, cls: "avi-gemini" },
    finance: { key: "finance", label: "조계장", avatar: "🧾", photo: PHOTOS.finance, cls: "avi-finance" },
    hr: { key: "hr", label: "지사원", avatar: "🗂️", photo: PHOTOS.hr, cls: "avi-hr" },
    marketing: { key: "marketing", label: "이과장", avatar: "📣", photo: PHOTOS.marketing, cls: "avi-marketing" },
    asset: { key: "asset", label: "강이사", avatar: "💹", photo: PHOTOS.asset, cls: "avi-asset" },
    system: { key: "system", label: "최계장", avatar: "🛠", photo: PHOTOS.choi, cls: "avi-system" },
    // 크리에이티브팀(v1.4.24) — 심계장. 별도 부서 방(`creative`)에서만 답한다.
    creative: { key: "creative", label: "심계장", avatar: "🎨", photo: PHOTOS.system, cls: "avi-choi" },
    // 크리에이티브팀 편집·후가공 전담(v1.4.31) — creative2 (마사원). 심계장과 같은 크리에이티브팀 사진 아바타 클래스를 그대로 쓴다.
    creative2: { key: "creative2", label: CREATIVE2_LABEL, avatar: "🎬", photo: PHOTOS.creative2, cls: "avi-choi" },
    // 크리에이티브팀 신규 피클(v1.4.58) — creative3 (손사원). v62: 프로필 사진 반영(avi-photo · 실패 시 🖌 폴백).
    creative3: { key: "creative3", label: CREATIVE3_LABEL, avatar: "🖌", photo: PHOTOS.creative3, cls: "avi-choi" },
    // 영업1팀(v47) — 박과장(박대철 과장)이 영업1팀 담당으로, 영업부 소속 1:1 방·선택 참여자로 답한다.
    team1: { key: "team1", label: "박과장", avatar: "💼", photo: PHOTOS.team1, cls: "avi-team1" },
    // 영업1팀 응모 담당 신규 뮤즈(v1.4.56) — contest (황사원). v62: 프로필 사진 반영(avi-photo · 실패 시 📮 폴백).
    contest: { key: "contest", label: CONTEST_LABEL, avatar: "📮", photo: PHOTOS.contest, cls: "avi-team1" },
    // 듀주임은 화면에서 빠졌지만, 예전 기록이 남아 있으면 이름·아바타는 그대로 보여 준다.
    duet: { key: "duet", label: "듀주임", avatar: "🎼", cls: "avi-duet" },
  };
  /* 영업1팀(v46) — 1팀 루틴 5회차. 2026-12-18 부로 탐색·발표체크·보류표 앞단이
     박과장(team1) 담당으로 이관됐고, 백부장은 영업부 총괄만 맡는다. */
  var TEAM1_ROUTINE = ["07:30", "09:00", "13:00", "14:00", "19:00"];
  var TEAM1_ROUTINE_TASK = "탐색·발표체크·보류표";
  var TEAM1_ROUTINE_TEXT = TEAM1_ROUTINE.join("·") + " " + TEAM1_ROUTINE_TASK;
  // 이 배열 순서가 곧 영업부 발화 순서다(기본값: 백부장 → 김대리 → 현대리 → 차주임).
  // v48 — 직원 목록(카드·1:1 방 목록) 순서는 백부장 → 박과장 → 현대리 → 김대리 → 이과장 → 차주임으로 바뀌었지만,
  // 회의 발화 순서는 종전 그대로 둔다(발화 순서는 목록 표시 순서와 다른 값이라 지시 범위 밖).
  // 마케팅팀 이과장은 회의 참여자로 직접 고를 때만 발화한다(기본 참여 4인은 그대로).
  var MEMBERS = [
    { source: "pickle", label: "백부장", avatar: "🥒", photo: PHOTOS.pickle },
    { source: "agent-room", label: "김대리", avatar: "🎵", photo: PHOTOS.muse },
    { source: "gemini", label: "현대리", avatar: "🔎", photo: PHOTOS.gemini },
    { source: "manus", label: "차주임", avatar: "🤖", photo: PHOTOS.manus },
    { source: "marketing", label: "이과장", avatar: "📣", photo: PHOTOS.marketing },
    // 영업1팀(v47) — 박과장(박대철 과장) 영업1팀 담당. 영업부 회의에 참여자로 고를 때만 발화한다(기본 4인은 그대로).
    { source: "team1", label: "박과장", avatar: "💼", photo: PHOTOS.team1 },
    // 시스템팀(v1.4.16) — 전사 시스템 접근으로 영업부 회의에도 고를 수 있다(기본 4인에는 넣지 않는다).
    { source: "system", label: "최계장", avatar: "🛠", photo: PHOTOS.choi },
  ];
  // v60: 황사원(contest)은 영업부 방 소속의 1회 지시·1:1 방 대상이지만, 릴레이 v1.4.56 은 contest 를
  //   MEETING_SOURCES(회의 참여)·ALL_STAFF_SOURCES(전직원 방)에 넣지 않아(최소 범위) 이 회의 발화 순서(MEMBERS)에는 넣지 않는다.
  // 경영지원부(조계장 → 지사원) — 운영규칙 제9조로 영업부 회의와 섞지 않는다.
  var MGMT_MEMBERS = [
    { source: "finance", label: "조계장", avatar: "🧾", photo: PHOTOS.finance },
    { source: "hr", label: "지사원", avatar: "🗂️", photo: PHOTOS.hr },
    { source: "system", label: "최계장", avatar: "🛠", photo: PHOTOS.choi },
  ];
  // 크리에이티브팀(v1.4.24 · v1.4.31 · v1.4.58) — 별도 부서 방. 심계장(원화·AI 컷 + 단일 창구) →
  // 손사원(creative3, 심계장 아래 · 이미지·그래픽 제작, 마사원 협조) →
  // 마사원(creative2, 심계장 팀장 직속 · 편집·후가공 전담) → 전사 접근 최계장 4인 순.
  var CREATIVE_MEMBERS = [
    { source: "creative", label: "심계장", avatar: "🎨", photo: PHOTOS.system },
    { source: "creative3", label: CREATIVE3_LABEL, avatar: "🖌", photo: PHOTOS.creative3 },
    { source: "creative2", label: CREATIVE2_LABEL, avatar: "🎬", photo: PHOTOS.creative2 },
    { source: "system", label: "최계장", avatar: "🛠", photo: PHOTOS.choi },
  ];
  // 전직원 방(v53 · room: "all") — 전 직원 13인(creative3 합류 · v60). 이 순서가 전직원 회의 발화 순서다.
  // 영업부 6인(백부장 → 박과장 → 현대리 → 김대리 → 이과장 → 차주임) → 경영지원부 6인(조계장 → 지사원 →
  // 최계장 → 심계장 → 손사원 → 마사원) → 사장님 직속 1인(강이사).
  // 황사원(contest)은 릴레이 ALL_STAFF_SOURCES 에 없어 전직원 방에는 서지 않는다(영업부 방 전용).
  var ALL_MEMBERS = [
    { source: "pickle", label: "백부장", avatar: "🥒", photo: PHOTOS.pickle },
    { source: "team1", label: "박과장", avatar: "💼", photo: PHOTOS.team1 },
    { source: "gemini", label: "현대리", avatar: "🔎", photo: PHOTOS.gemini },
    { source: "agent-room", label: "김대리", avatar: "🎵", photo: PHOTOS.muse },
    { source: "marketing", label: "이과장", avatar: "📣", photo: PHOTOS.marketing },
    { source: "manus", label: "차주임", avatar: "🤖", photo: PHOTOS.manus },
    { source: "finance", label: "조계장", avatar: "🧾", photo: PHOTOS.finance },
    { source: "hr", label: "지사원", avatar: "🗂️", photo: PHOTOS.hr },
    { source: "system", label: "최계장", avatar: "🛠", photo: PHOTOS.choi },
    { source: "creative", label: "심계장", avatar: "🎨", photo: PHOTOS.system },
    { source: "creative3", label: CREATIVE3_LABEL, avatar: "🖌", photo: PHOTOS.creative3 },
    { source: "creative2", label: CREATIVE2_LABEL, avatar: "🎬", photo: PHOTOS.creative2 },
    { source: "asset", label: "강이사", avatar: "💹", photo: PHOTOS.asset },
  ];
  var DEFAULT_MEMBERS = ["pickle", "agent-room", "gemini", "manus"];
  var DEFAULT_MGMT_MEMBERS = ["finance", "hr"];
  var DEFAULT_CREATIVE_MEMBERS = ["creative", "creative3", "creative2", "system"];
  // 전직원 방 자동 회의 기본 참여자는 전 직원 13인 전원이다.
  var DEFAULT_ALL_MEMBERS = ALL_MEMBERS.map(function (member) {
    return member.source;
  });
  var MIN_MEMBERS = 2;
  // 턴 수는 ‘비서 1인당 발화 횟수(회차)’로 고른다. 실제 meeting_turns = 회차 × 참여 인원.
  // 마지막 값 0 은 ‘무제한(결론 시 종료)’ — AI들이 합의하면 그 턴에서 끝나고, 아니면 서버 안전 상한(36턴)까지 이어진다.
  var ROUND_CHOICES = [1, 2, 3, 4, 0];
  var DEFAULT_ROUNDS = 2;
  var UNLIMITED_ROUNDS = 0;
  // `[자동 회의 3/12] 주제: …` 와 `[자동 회의 3턴 · 무제한] 주제: …` 둘 다 읽는다.
  var HEADER_RE = /^\[자동 회의 (\d+)(?:\/(\d+)|\s*턴\s*·\s*무제한)\]\s*주제:\s*([^\n]*)(?:\n+([\s\S]*))?$/;

  /* --------------------------------------------------------------- 방 정의 */
  var DIVISION_RULES = [
    {
      // 매일의 기회 노트(공모전·이벤트 큐레이션 블로그) — 영업3팀. '공모전' 키워드보다 먼저 봐야 1팀 방으로 새지 않는다.
      key: "div3",
      re: /매일의\s*기회|기회\s*노트|큐레이션|younova/,
    },
    {
      key: "div1",
      re: /공모전|이벤트|퀴즈|응모|경품|추첨|당첨|설문|서베이|리워드|참여/,
    },
    {
      key: "div2",
      re: /로얄캐닌|royal\s*canin|아웃소싱|영업|마케팅|프로모션|premia|pdp|idp|샘플|매장|sr\s*콜|방문/,
    },
    {
      key: "div3",
      re: /블로그|애드포스트|체험단|꼬롱또롱|포스팅|포스트|리뷰|seo|이웃|홈피드/,
    },
  ];

  var ROOMS = [
    {
      // 전직원 채팅방(v53 · room: "all") — 사장님 + 전 직원 13인 전원이 참여·열람하는 전사 공통 방(v60: creative3 합류).
      // 릴레이가 `room: "all"` 로 보내는 항목(전사 공통 지시·회의, 타 부서 협조, 예전 전사 공지)이 모인다.
      // 부서 방(sales·mgmt·creative)의 협조 노출 범위(PR #4)는 matchesRoom 에서 그대로 유지한다.
      // 황사원(contest)은 릴레이 ALL_STAFF_SOURCES 에 없어 이 방에는 서지 않는다.
      key: "all",
      kind: "group",
      dept: "all",
      name: "전직원 방",
      members: 14,
      avatar: "grid",
      emoji: "👥",
      cls: "avi-all",
      pinned: true,
      desc: "사장님 + 전 직원 13인(백부장·박과장·이과장·김대리·현대리·차주임·조계장·지사원·최계장·심계장·손사원·마사원·강이사)이 모두 참여하는 전사 공통 방이에요. 1회 지시는 고른 직원 한 명에게, 자동 회의는 고른 참여자(기본 13인 전원)에게 순서대로 보내요. 응모 담당 황사원(contest)은 영업부 방 전용이라 이 방에는 서지 않아요.",
      empty: "아직 전직원 방 대화가 없어요.\n전사 공지·공통 지시를 여기서 보내 보세요.",
    },
    {
      key: "sales",
      kind: "group",
      dept: "sales",
      name: "영업부 방",
      members: 8,
      avatar: "grid",
      emoji: "🏢",
      pinned: true,
      desc: "사장님 + 영업부 7인(백부장·박과장·황사원·현대리·김대리·이과장·차주임)의 방이에요. 영업부 자동 회의는 여기서 열려요. 영업부 총괄은 백부장이고, 영업1팀은 박과장이 담당해요 — 1팀 루틴 " + TEAM1_ROUTINE.join("·") + " " + TEAM1_ROUTINE_TASK + " 앞단도 박과장이 맡아요. 영업1팀 응모 담당 황사원(contest)은 1회 지시·1:1 방으로 지시해요.",
      empty: "아직 영업부 대화가 없어요.\n공모전·로얄캐닌·블로그 지시를 여기서 보내 보세요.",
    },
    {
      key: "mgmt",
      kind: "group",
      dept: "mgmt",
      name: "경영지원부 방",
      members: 4,
      avatar: "grid",
      emoji: "🧾",
      cls: "avi-mgmt",
      desc: "사장님 + 경영지원부 3인(조계장·지사원·최계장)의 방이에요. 정산·규칙·시스템 이야기를 여기서 해요. 크리에이티브팀 심계장(@parkmiog28)은 별도 크리에이티브팀 방(`creative`)에서 원화·AI 영상 컷 제작을 맡고, 시스템팀 최계장(@choigyeonghui99)은 정식 연결돼 시스템 개발·유지보수를 맡아요.",
      empty: "아직 경영지원부 대화가 없어요.\n정산·장부·운영규칙 지시를 여기서 보내 보세요.",
    },
    {
      // 크리에이티브팀(v1.4.24 · v1.4.31 · v1.4.58) — 심계장(`@parkmiog28` 피클 · source creative)과
      // 신규 피클 creative3(손사원) · 편집·후가공 전담 creative2(마사원)의 별도 부서 방.
      // 릴레이 `rooms.creative` = [creative, creative3, creative2, system] — 최계장은 전사 접근 예외로 이 방에도 함께 선다.
      // 업무 접수 창구는 심계장 하나(단일 창구 · 심계장 하달형): 심계장이 원화·AI 컷을 뽑고 creative2 / creative3 에게 하달한다.
      key: "creative",
      kind: "group",
      dept: "creative",
      name: "크리에이티브팀 방",
      members: 4,
      avatar: "grid",
      emoji: "🎨",
      cls: "avi-choi",
      desc: "사장님 + 크리에이티브팀 심계장(@parkmiog28)·손사원(creative3)·마사원(creative2)의 방이에요. 팀 업무 접수 창구는 심계장 하나(단일 창구)이며, 심계장이 원화·AI 영상 컷을 맡고 편집·후가공(TTS·자막·ffmpeg 렌더링·썸네일 텍스트/레이아웃 합성·재수정)은 마사원에게, 이미지·그래픽(LINE 이모티콘·OGQ 마켓 이미지·살림한끗 v2 썸네일·배너)은 손사원에게 하달해요(심계장 하달형 · 손사원은 마사원 협조). 시스템팀 최계장은 회의 참여자로 함께할 수 있고, 영업부·경영지원부와의 공동 업무는 협조 사유를 붙여 요청해요(규칙 제9조).",
      empty: "아직 크리에이티브팀 대화가 없어요.\n썸네일·배너·이미지 제작 지시를 심계장에게 보내 보세요.",
    },
    {
      key: "div1",
      kind: "division",
      dept: "sales",
      name: "영업1팀 · 공모전·이벤트",
      emoji: "🎁",
      cls: "avi-d1",
      members: 3,
      prefix: "[1사업부]",
      desc: "공모전·이벤트·퀴즈 대화만 모아 봐요. 보내면 [1사업부] 말머리가 자동으로 붙어요.",
      empty: "아직 영업1팀 대화가 없어요.\n공모전·이벤트 지시를 여기서 보내 보세요.",
    },
    {
      key: "div2",
      kind: "division",
      dept: "sales",
      name: "영업2팀 · 로얄캐닌",
      emoji: "🐾",
      cls: "avi-d2",
      members: 3,
      prefix: "[2사업부]",
      desc: "로얄캐닌 영업·마케팅 대화만 모아 봐요. 보내면 [2사업부] 말머리가 붙어요.",
      empty: "아직 영업2팀 대화가 없어요.\n로얄캐닌·영업 지시를 여기서 보내 보세요.",
    },
    {
      key: "div3",
      kind: "division",
      dept: "sales",
      name: "영업3팀 · 꼬롱또롱·기회노트",
      emoji: "✍️",
      cls: "avi-d3",
      members: 3,
      prefix: "[3사업부]",
      desc: "꼬롱또롱 블로그와 매일의 기회 노트(공모전 큐레이션)·체험단 대화만 모아 봐요. 보내면 [3사업부] 말머리가 붙어요.",
      empty: "아직 영업3팀 대화가 없어요.\n블로그·매일의 기회 노트 지시를 여기서 보내 보세요.",
    },
    {
      // v48 — 영업부 1:1 방 목록 순서도 직원 목록 확정 순서(백부장 → 박과장 → 현대리 → 김대리 → 이과장 → 차주임)를 따른다.
      key: "pickle",
      kind: "dm",
      dept: "sales",
      name: "백부장",
      emoji: "🥒",
      photo: PHOTOS.pickle,
      cls: "avi-mint",
      source: "pickle",
      role: "피클 AI · 실행/총괄 · 2026-12-15 23:00부 진급 · 영업부 총괄(영업1팀은 박과장 담당)",
      desc: "백부장에게 1회 지시를 보내는 1:1 방이에요. 5분 안에 확인해요.",

      empty: "백부장과의 1:1 대화가 아직 없어요.\n아래에 1회 지시를 적어 보세요.",
    },
    {
      // 영업1팀(v47) — 박과장(박대철 과장) 영업1팀 담당 · 전용 뮤즈 계정(team1) · 60초 폴링 · 2026-12-18 연결 완료.
      key: "team1",
      kind: "dm",
      dept: "sales",
      name: "박과장",
      emoji: "💼",
      photo: PHOTOS.team1,
      cls: "avi-team1",
      source: "team1",
      role: "메타 뮤즈 · 영업1팀 담당 · 1팀 루틴 " + TEAM1_ROUTINE_TEXT + " · 60초 폴링 · 연결 완료",
      desc: "박과장에게 1회 지시를 보내는 1:1 방이에요. 영업1팀 담당으로 공모전·이벤트·경품 응모와 현황판·대시보드를 맡고, 1팀 루틴(" + TEAM1_ROUTINE.join("·") + ")의 " + TEAM1_ROUTINE_TASK + " 앞단도 직접 챙겨요. 2026-12-18 릴레이 연결이 완료됐어요.",
      empty: "박과장과의 1:1 대화가 아직 없어요.\n아래에 영업1팀 지시를 적어 보세요.",
    },
    {
      // 영업1팀 응모 담당 신규 뮤즈(v1.4.56 · 호칭 확정 2026-12-28) — contest, 공식 호칭 '황사원'(박과장 아래).
      // 영업부 방(dept: sales) 소속이라 1회 지시·1:1 방으로 답한다.
      // 릴레이 v1.4.56 은 contest 를 SALES_SOURCES 에만 넣고 MEETING_SOURCES·ALL_STAFF_SOURCES 에서는 빼 두었다(최소 범위).
      // 그래서 회의 참여자 옵션(#member-row)과 전직원 방 대상 옵션에는 넣지 않는다 — 릴레이가 포함하면 그때 추가한다.
      key: "contest",
      kind: "dm",
      dept: "sales",
      name: CONTEST_LABEL,
      emoji: "📮",
      photo: PHOTOS.contest,
      cls: "avi-team1",
      source: "contest",
      role: "뮤즈 · 영업1팀 응모 담당 · 박과장 아래 · 피클 폴링",
      desc: "황사원에게 1회 지시를 보내는 1:1 방이에요. 영업1팀 박과장 아래에서 공모전·이벤트 응모(1사업부)를 전담해요 — 탐색·발표 체크·0토큰·D-1/D-2 마감을 맡고, 제출은 백부장, 초안 검토는 차주임, 마감 추천은 김대리에게 직접 보내요.",
      empty: "황사원과의 1:1 대화가 아직 없어요.\n아래에 응모·이벤트 관련 지시를 적어 보세요.",
    },
    {
      key: "gemini",
      kind: "dm",
      dept: "sales",
      name: "현대리",
      emoji: "🔎",
      photo: PHOTOS.gemini,
      cls: "avi-gemini",
      source: "gemini",
      role: "Gemini AI · 유료 · 웹검색 ON",
      desc: "현대리에게 1회 지시를 보내는 1:1 방이에요. 보내면 바로 Gemini가 실시간 검색으로 답해요.",
      empty: "현대리와의 1:1 대화가 아직 없어요.\n아래에 1회 지시를 적어 보세요.",
    },
    {
      key: "muse",
      kind: "dm",
      dept: "sales",
      name: "김대리",
      emoji: "🎵",
      photo: PHOTOS.muse,
      cls: "avi-lilac",
      source: "agent-room",
      role: "메타 뮤즈 · 전략/기획 · 매일의 기회 노트",
      desc: "김대리에게 1회 지시를 보내는 1:1 방이에요. 60초 안에 답해요.",
      empty: "김대리와의 1:1 대화가 아직 없어요.\n아래에 1회 지시를 적어 보세요.",
    },
    {
      // 영업부 마케팅팀(v1.4.13) — 전용 뮤즈 계정(marketing)·60초 폴링 연결 완료. 호칭은 이과장.
      key: "marketing",
      kind: "dm",
      dept: "sales",
      name: "이과장",
      emoji: "📣",
      photo: PHOTOS.marketing,
      cls: "avi-marketing",
      source: "marketing",
      role: "메타 뮤즈 · 영업부 마케팅팀 · 분석/리포팅 · 60초 폴링",
      desc: "이과장에게 1회 지시를 보내는 1:1 방이에요. 블로그·공모전 분석, 프로모션 기획, 신사업 제안을 맡아요.",
      empty: "이과장과의 1:1 대화가 아직 없어요.\n아래에 분석·기획 지시를 적어 보세요.",
    },
    {
      key: "manus",
      kind: "dm",
      dept: "sales",
      name: "차주임",
      emoji: "🤖",
      photo: PHOTOS.manus,
      cls: "avi-sky",
      source: "manus",
      role: "Manus AI · 조사·분석·보고서",
      desc: "차주임에게 1회 지시를 보내는 1:1 방이에요. 보내면 바로 Manus에서 처리해요.",
      empty: "차주임과의 1:1 대화가 아직 없어요.\n아래에 1회 지시를 적어 보세요.",
    },
    {
      // 사장님 직속 자산운용실(v1.4.13) — 강이사 전용 뮤즈 계정(asset)·10분 폴링 연결 완료. 영업부·경영지원부 어느 방에도 속하지 않는다.
      key: "asset",
      kind: "dm",
      dept: "direct",
      room: "direct",
      name: "강이사",
      emoji: "💹",
      photo: PHOTOS.asset,
      cls: "avi-asset",
      source: "asset",
      role: "메타 뮤즈 · 자산운용실 · 주식 분석 · 10분 폴링",
      desc: "강이사에게 1회 지시를 보내는 1:1 방이에요. 종목·수급 분석과 포트폴리오·매수 트리거 정리를 맡아요(매매 집행은 사장님).",
      empty: "강이사와의 1:1 대화가 아직 없어요.\n아래에 종목·포트폴리오 지시를 적어 보세요.",
    },
    {
      key: "finance",
      kind: "dm",
      dept: "mgmt",
      room: "mgmt",
      name: "조계장",
      emoji: "🧾",
      photo: PHOTOS.finance,
      cls: "avi-finance",
      source: "finance",
      role: "Gemini AI · 무료 · 웹검색 OFF",
      desc: "조계장에게 1회 지시를 보내는 1:1 방이에요. 수익 정산·장부를 맡아요.",
      empty: "조계장과의 1:1 대화가 아직 없어요.\n아래에 정산·장부 지시를 적어 보세요.",
    },
    {
      key: "hr",
      kind: "dm",
      dept: "mgmt",
      room: "mgmt",
      name: "지사원",
      emoji: "🗂️",
      photo: PHOTOS.hr,
      cls: "avi-hr",
      source: "hr",
      role: "Gemini AI · 무료 · 웹검색 OFF",
      desc: "지사원에게 1회 지시를 보내는 1:1 방이에요. 운영규칙·복지·공유지식을 맡아요.",
      empty: "지사원과의 1:1 대화가 아직 없어요.\n아래에 규칙·점검 지시를 적어 보세요.",
    },
    {
      // 시스템팀 — 최계장(`@choigyeonghui99`), 2026-12-27 역할 맞교대 후 pending?source=system 폴링으로 답한다. 전사 시스템 접근.
      key: "system",
      kind: "dm",
      dept: "mgmt",
      room: "mgmt",
      name: "최계장",
      emoji: "🛠",
      photo: PHOTOS.choi,
      cls: "avi-system",
      source: "system",
      role: "Pickle AI · 시스템팀 · 전사 시스템 · 피클 폴링",
      desc: "최계장에게 1회 지시를 보내는 1:1 방이에요. 릴레이·회사 어플·미니앱·수집 파이프라인 개발·유지보수와 장애 대응을 맡아요.",
      empty: "최계장과의 1:1 대화가 아직 없어요.\n아래에 시스템 개발·점검 지시를 적어 보세요.",
    },
    {
      // 크리에이티브팀 신규 피클(v1.4.58) — creative3, 공식 호칭 '손사원'(심계장 아래 · 마사원 협조).
      // 팀 업무 접수 창구는 종전대로 심계장 하나(단일 창구 · 심계장 하달형). 간단 제작은 요청 담당자 직송, 핵심 사업(LINE·OGQ)은 심계장 경유.
      key: "creative3",
      kind: "dm",
      dept: "creative",
      name: CREATIVE3_LABEL,
      emoji: "🖌",
      photo: PHOTOS.creative3,
      cls: "avi-choi",
      source: "creative3",
      role: "Pickle AI · 크리에이티브팀 · 이미지·그래픽 제작 · 심계장 아래 · 마사원 협조 · 피클 폴링",
      desc: "손사원에게 1회 지시를 보내는 1:1 방이에요. 크리에이티브팀에서 이미지·그래픽 제작 전반(LINE 이모티콘·OGQ 마켓 이미지·살림한끗 v2 썸네일·배너·수시 이미지 카드)을 맡고, 간단 제작은 요청 담당자에게 직송·핵심 사업(LINE·OGQ)은 심계장을 통해 지시받아요. 편집·후가공은 마사원(creative2)이 협조해요.",
      empty: "손사원과의 1:1 대화가 아직 없어요.\n아래에 이미지·그래픽 관련 지시를 적어 보세요.",
    },
    {
      // 크리에이티브팀 편집·후가공 전담(v1.4.31) — creative2, 공식 호칭 '마사원'(심계장 팀장 직속).
      // 심계장 하달형 단일 창구: 제작 요청은 크리에이티브팀 방(심계장)이 접수해 마사원에게 편집·후가공을 하달한다.
      key: "creative2",
      kind: "dm",
      dept: "creative",
      name: CREATIVE2_LABEL,
      emoji: "🎬",
      photo: PHOTOS.creative2,
      cls: "avi-choi",
      source: "creative2",
      role: "메타 뮤즈 · 크리에이티브팀 편집·후가공 전담 · 심계장 팀장 직속 · 심계장 하달 · 60초 폴링",
      desc: "마사원에게 1회 지시를 보내는 1:1 방이에요. 팀 업무 접수 창구는 심계장 하나(단일 창구)이며, 심계장이 원화·AI 영상 컷을 뽑아 심계장 팀장 직속 마사원에게 편집·후가공(TTS·자막·ffmpeg 렌더링·썸네일 텍스트/레이아웃 합성·배경제거·리사이즈·재수정 v2·v3)을 하달해요.",
      empty: "마사원과의 1:1 대화가 아직 없어요.\n아래에 편집·후가공 관련 지시를 적어 보세요.",
    },
  ];
  var ROOM_MAP = {};
  ROOMS.forEach(function (room) {
    ROOM_MAP[room.key] = room;
  });
  var DM_ROOMS = { pickle: 1, muse: 1, manus: 1, gemini: 1, marketing: 1, team1: 1, contest: 1, finance: 1, hr: 1, asset: 1, system: 1, creative3: 1, creative2: 1 };

  /* ------------------------------------------------------------------ 상태 */
  var state = {
    session: null,
    view: "chat",
    filter: "all",
    search: "",
    roomKey: null,
    mode: "once",
    target: "web",
    mgmtTarget: "finance",
    members: DEFAULT_MEMBERS.slice(),
    mgmtMembers: DEFAULT_MGMT_MEMBERS.slice(),
    creativeMembers: DEFAULT_CREATIVE_MEMBERS.slice(),
    creativeTarget: "creative",
    // v53: 전직원 방(all) 참여자·1회 대상.
    allMembers: DEFAULT_ALL_MEMBERS.slice(),
    allTarget: "pickle",
    rounds: DEFAULT_ROUNDS,
    items: [],
    hidden: new Set(),
    closedNotices: new Set(),
    // 아직 보내지 않은 첨부(파일·사진)와 보낸 뒤 말풍선 썸네일 캐시.
    attachments: [],
    thumbs: {},
    signature: "",
    chatNeedsBottom: true,
    polling: null,
    // v58: 중복 동기화·중복 전송 방지(요청 지연 시 요청이 겹쳐 쌓이지 않게).
    syncingChat: null,
    syncQueued: false,
    sending: false,
    // 서버 /healthz 기준 직원 활성 여부(null = 아직 확인 전).
    geminiActive: null,
    staffActive: { finance: null, hr: null },
    // v1.4.17: 폴링 직원별 마지막 확인 시각(source → ISO)과 화면 기준(ms).
    sourceLastSeen: {},
    presenceFreshMs: 10 * 60 * 1000,
    presenceStaleMs: 30 * 60 * 1000,
    // v1.4.24: /healthz 의 크리에이티브팀 상태(creative_pending·creative_via·rooms.creative).
    creativePending: null,
    creativeVia: "",
    creativeRoomSources: [],
    // v1.4.31: 크리에이티브팀 편집·후가공 전담(creative2_pending·creative2_via).
    creative2Pending: null,
    creative2Via: "",
    // v60: 크리에이티브팀 신규 피클 creative3(손사원) 상태(creative3_pending·creative3_via).
    creative3Pending: null,
    creative3Via: "",
    // v60: 영업1팀 응모 담당 contest(황사원) 상태(contest_pending·contest_via).
    contestPending: null,
    contestVia: "",
    // v1.4.26: /healthz 의 영업1팀 박과장 상태(team1_pending·team1_via·rooms.sales).
    team1Pending: null,
    team1Via: "",
    salesRoomSources: [],
    // v57: 장기 미접속·대기 적체 가시화 — /healthz source_health(신규)와 나머지 소스의 *_pending.
    sourceHealth: {},
    marketingPending: null,
    assetPending: null,
    systemPending: null,
  };

  /* ------------------------------------------------------------- 유틸리티 */
  function el(id) {
    return document.getElementById(id);
  }

  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
    });
  }

  function speakerOf(source) {
    return SPEAKERS[source] || SPEAKERS["agent-room"];
  }

  /* 방의 부서 — 영업부(`sales`) · 경영지원부(`mgmt`) · 크리에이티브팀(`creative`, v1.4.24) · 전직원(`all`, v53). */
  function deptOf(room) {
    if (!room) return "sales";
    return room.dept === "mgmt" || room.dept === "creative" || room.dept === "all" ? room.dept : "sales";
  }

  function deptLabelOf(dept) {
    if (dept === "mgmt") return "경영지원부";
    if (dept === "creative") return "크리에이티브팀";
    if (dept === "all") return "전직원";
    return "영업부";
  }

  /* 옵션의 `data-dept` — 한 직원이 여러 부서 방에 설 수 있다(최계장: `mgmt creative`). */
  function deptsOf(node) {
    return String(node.getAttribute("data-dept") || "sales").split(/\s+/);
  }

  function currentDept() {
    return deptOf(ROOM_MAP[state.roomKey]);
  }

  function deptMembers(dept) {
    if (dept === "mgmt") return MGMT_MEMBERS;
    if (dept === "creative") return CREATIVE_MEMBERS;
    if (dept === "all") return ALL_MEMBERS;
    return MEMBERS;
  }

  function deptSelection(dept) {
    if (dept === "mgmt") return state.mgmtMembers;
    if (dept === "creative") return state.creativeMembers;
    if (dept === "all") return state.allMembers;
    return state.members;
  }

  function selectedMembers(dept) {
    dept = dept || currentDept();
    var chosen = deptSelection(dept);
    return deptMembers(dept)
      .filter(function (member) {
        return chosen.indexOf(member.source) !== -1;
      })
      .map(function (member) {
        return member.source;
      });
  }

  /* 회차(1~4) → 실제로 보내는 전체 턴 수(참여 인원 × 회차). 예: 3명 × 2회 = 6턴 / 0 = 무제한 */
  function meetingTurns(rounds) {
    var number = Number(rounds);
    var value = turnChoices().indexOf(number) !== -1 ? number : state.rounds;
    if (value === UNLIMITED_ROUNDS) return 0;
    var count = selectedMembers().length || MIN_MEMBERS;
    return value * count;
  }

  function isUnlimited(rounds) {
    return Number(rounds) === UNLIMITED_ROUNDS;
  }

  function turnChoices() {
    return ROUND_CHOICES;
  }

  function turnLabel(rounds) {
    if (isUnlimited(rounds)) return "무제한 (결론 시 종료)";
    var count = selectedMembers().length || MIN_MEMBERS;
    return rounds + "회씩 (" + rounds * count + "턴)";
  }

  /* 회의 말풍선 배지: 무제한은 `회의 5/0` 처럼 보이지 않게 `회의 5턴 · 무제한` */
  function meetingChip(item) {
    if (!item || !item.meeting_id) return "";
    var turn = Number(item.turn_index || 1);
    if (item.unlimited) return "회의 " + turn + "턴 · 무제한";
    return "회의 " + turn + "/" + Number(item.max_turns || 1);
  }

  function firstLine(text) {
    var lines = String(text || "").split("\n");
    for (var i = 0; i < lines.length; i += 1) {
      var line = lines[i].trim();
      if (line) return line.slice(0, 120);
    }
    return "";
  }

  function readJSON(key) {
    try {
      var raw = sessionStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (error) {
      return null;
    }
  }

  function writeJSON(key, value) {
    try {
      sessionStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
      /* 저장 공간이 없어도 화면은 계속 동작한다 */
    }
  }

  function removeKey(key) {
    try {
      sessionStorage.removeItem(key);
    } catch (error) {
      /* ignore */
    }
  }

  function pad2(value) {
    return String(value).padStart(2, "0");
  }

  function asDate(value) {
    if (!value) return null;
    var date = new Date(value);
    return isNaN(date.getTime()) ? null : date;
  }

  /* 카톡식 시각: 오전 8:54 */
  function kakaoTime(value) {
    var date = asDate(value);
    if (!date) return "";
    var hours = date.getHours();
    var half = hours < 12 ? "오전" : "오후";
    var hour12 = hours % 12 === 0 ? 12 : hours % 12;
    return half + " " + hour12 + ":" + pad2(date.getMinutes());
  }

  function dayKey(value) {
    var date = asDate(value);
    if (!date) return "";
    return date.getFullYear() + "-" + pad2(date.getMonth() + 1) + "-" + pad2(date.getDate());
  }

  var WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

  function datePillLabel(value) {
    var date = asDate(value);
    if (!date) return "";
    return (
      date.getFullYear() + "년 " + (date.getMonth() + 1) + "월 " + date.getDate() + "일 " +
      WEEKDAYS[date.getDay()] + "요일"
    );
  }

  /* 목록용: 오전 8:37 / 어제 / 12월 7일 / 2025. 12. 7. */
  function listTime(value) {
    var date = asDate(value);
    if (!date) return "";
    var now = new Date();
    var today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    var target = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    var diff = Math.round((today - target) / 86400000);
    if (diff === 0) return kakaoTime(value);
    if (diff === 1) return "어제";
    if (date.getFullYear() === now.getFullYear()) return date.getMonth() + 1 + "월 " + date.getDate() + "일";
    return date.getFullYear() + ". " + (date.getMonth() + 1) + ". " + date.getDate() + ".";
  }

  function parseMessage(message) {
    var text = String(message || "").trim();
    var match = HEADER_RE.exec(text);
    if (!match) return { text: text, topic: text, body: "" };
    return {
      turn: Number(match[1]),
      max: match[2] ? Number(match[2]) : 0,
      unlimited: !match[2],
      topic: match[3].trim(),
      body: String(match[4] || "").trim(),
      text: match[3].trim(),
    };
  }

  function stripPrefix(text) {
    return String(text == null ? "" : text).replace(/^\s*\[\d\s*사업부\]\s*/, "");
  }

  function withPrefix(room, text) {
    if (!room || !room.prefix) return text;
    if (/^\s*\[\d\s*사업부\]/.test(text)) return text;
    return room.prefix + " " + text;
  }

  /* 서버는 회의 메시지 본문에 회의 안내·릴레이 문구를 덧붙인다.
     말풍선에는 사장님이 입력한 원문 전체만 보이도록 그 꼬리표 앞에서 자른다. */
  var BODY_TAILS = [
    "회의 답변 형식:",
    "최종 결론에 모두 합의해",
    "직전 답변 (",
    "직전 답변을 이어받아",
    "[앞선 회의 기록",
    "[회의 원자료",
    "[첨부 자료 계속]",
  ];

  /* 회의 본문에서 시스템 꼬리표 앞까지 = 사용자 입력 원문(없으면 빈 문자열) */
  function bodyText(parsed) {
    var body = String((parsed && parsed.body) || "");
    var cut = body.length;
    BODY_TAILS.forEach(function (tail) {
      var at = body.indexOf(tail);
      if (at >= 0 && at < cut) cut = at;
    });
    return body.slice(0, cut).replace(/\s+$/, "");
  }

  function displayText(item) {
    var parsed = parseMessage(item.message);
    var text = stripPrefix(bodyText(parsed)) || stripPrefix(parsed.topic) || stripPrefix(parsed.text);
    return text;
  }

  /* ------------------------------------------------------------- 첨부 도우미 */
  function humanSize(bytes) {
    var value = Number(bytes) || 0;
    if (value < 1024) return value + "B";
    if (value < 1024 * 1024) return Math.round(value / 1024) + "KB";
    return (value / (1024 * 1024)).toFixed(1) + "MB";
  }

  /* 화면·프롬프트가 같은 이름을 쓰도록 형식을 네 가지로 나눈다. */
  function fileKind(name, type) {
    var mime = String(type || "").toLowerCase();
    var lower = String(name || "").toLowerCase();
    if (mime.indexOf("image/") === 0) return "image";
    if (mime === "application/pdf" || /\.pdf$/.test(lower)) return "pdf";
    if (/spreadsheet|ms-excel|sheet/.test(mime) || /\.(xlsx|xls)$/.test(lower)) return "sheet";
    if (mime.indexOf("text/") === 0 || /\.(txt|md|csv|tsv|json|log|ya?ml|xml)$/.test(lower)) return "text";
    return "other";
  }

  function fileMime(name, type) {
    var mime = String(type || "").toLowerCase();
    if (mime && mime.indexOf("application/octet-stream") !== 0) return mime;
    var ext = (/[.]([a-z0-9]+)$/i.exec(String(name || "")) || [])[1] || "";
    var map = {
      jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp",
      heic: "image/heic", heif: "image/heif", gif: "image/gif", pdf: "application/pdf",
      txt: "text/plain", md: "text/markdown", csv: "text/csv", tsv: "text/tab-separated-values",
      json: "application/json", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      xls: "application/vnd.ms-excel",
    };
    return map[String(ext).toLowerCase()] || mime || "application/octet-stream";
  }

  function readAsDataURL(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () {
        resolve(String(reader.result || ""));
      };
      reader.onerror = function () {
        reject(new Error("read"));
      };
      reader.readAsDataURL(file);
    });
  }

  function splitDataUrl(dataUrl) {
    var match = /^data:([^;]+);base64,([\s\S]*)$/i.exec(String(dataUrl || ""));
    return match ? { mime: match[1].toLowerCase(), base64: match[2] } : null;
  }

  /* 아이폰 사진(HEIC 포함)을 브라우저가 읽는 비트맵으로 만든다.
     createImageBitmap 은 EXIF 방향까지 반영해서 세로 사진이 돌아가지 않는다. */
  function loadBitmap(file) {
    return new Promise(function (resolve, reject) {
      var fallback = function () {
        var url = URL.createObjectURL(file);
        var image = new Image();
        image.onload = function () {
          URL.revokeObjectURL(url);
          resolve(image);
        };
        image.onerror = function () {
          URL.revokeObjectURL(url);
          reject(new Error("image"));
        };
        image.src = url;
      };
      if (window.createImageBitmap) {
        try {
          window.createImageBitmap(file, { imageOrientation: "from-image" }).then(resolve, fallback);
          return;
        } catch (error) {
          /* 구형 Safari — 아래 fallback 으로 */
        }
      }
      fallback();
    });
  }

  function drawScaled(bitmap, maxEdge) {
    var width = bitmap.width || bitmap.naturalWidth || 0;
    var height = bitmap.height || bitmap.naturalHeight || 0;
    if (!width || !height) return null;
    var scale = Math.min(1, maxEdge / Math.max(width, height));
    var canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    var ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  function jpegName(name) {
    return String(name || "사진").replace(/\.[a-z0-9]+$/i, "") + ".jpg";
  }

  /* 사진은 최대 1280px JPEG 로 줄여서 보낸다(모바일 데이터·전송 실패 줄이기). */
  function prepareImage(file) {
    return loadBitmap(file)
      .then(function (bitmap) {
        var canvas = drawScaled(bitmap, ATTACH_MAX_EDGE);
        var thumbCanvas = drawScaled(bitmap, ATTACH_THUMB_EDGE);
        if (bitmap.close) {
          try {
            bitmap.close();
          } catch (error) {
            /* ignore */
          }
        }
        if (!canvas) return null;
        var dataUrl = canvas.toDataURL("image/jpeg", ATTACH_QUALITY);
        var thumb = thumbCanvas ? thumbCanvas.toDataURL("image/jpeg", 0.62) : dataUrl;
        var split = splitDataUrl(dataUrl);
        if (!split) return null;
        return {
          name: jpegName(file.name),
          mime_type: "image/jpeg",
          kind: "image",
          data_b64: split.base64,
          size: Math.round((split.base64.length * 3) / 4),
          thumb: thumb,
        };
      })
      .catch(function () {
        return null;
      });
  }

  function prepareFile(file) {
    var kind = fileKind(file.name, file.type);
    var mime = fileMime(file.name, file.type);
    if (file.size > ATTACH_MAX_BYTES) {
      return Promise.reject(new Error("size"));
    }
    var raw = function () {
      return readAsDataURL(file).then(function (dataUrl) {
        var split = splitDataUrl(dataUrl);
        if (!split) throw new Error("read");
        return {
          name: file.name,
          mime_type: mime,
          kind: kind,
          data_b64: split.base64,
          size: file.size,
          thumb: null,
        };
      });
    };
    if (kind !== "image") return raw();
    // 브라우저가 HEIC 등을 못 읽으면 원본 그대로 보낸다(Gemini 가 직접 읽는다).
    return prepareImage(file).then(function (ready) {
      return ready || raw();
    });
  }

  function attachChipHTML(attachment, index) {
    var media = attachment.thumb
      ? '<img class="att-thumb" src="' + esc(attachment.thumb) + '" alt="">'
      : '<span class="att-ico" aria-hidden="true">' + (ATTACH_ICONS[attachment.kind] || "📎") + "</span>";
    return (
      '<div class="attach-chip">' + media +
      '<span class="att-main"><span class="att-name">' + esc(attachment.name) + "</span>" +
      '<span class="att-size">' + esc(humanSize(attachment.size)) + "</span></span>" +
      '<button type="button" class="att-del" data-att-del="' + index + '" aria-label="' +
      esc(attachment.name) + ' 첨부 삭제">✕</button></div>'
    );
  }

  function renderAttachChips() {
    var list = state.attachments;
    var box = el("attach-chips");
    if (box) {
      box.hidden = !list.length;
      box.innerHTML = list.map(attachChipHTML).join("");
    }
    var send = el("chat-send");
    if (send) send.setAttribute("aria-label", list.length ? "첨부 " + list.length + "개와 함께 보내기" : "보내기");
  }

  function addFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    var roomLeft = ATTACH_MAX - state.attachments.length;
    if (roomLeft <= 0) {
      showRoomError("첨부는 한 번에 " + ATTACH_MAX + "개까지 보낼 수 있어요.");
      el("attach-input").value = "";
      return;
    }
    if (files.length > roomLeft) {
      showRoomError("첨부는 한 번에 " + ATTACH_MAX + "개까지라 앞의 " + roomLeft + "개만 붙였어요.");
      files = files.slice(0, roomLeft);
    }
    var button = el("attach-btn");
    button.classList.add("is-busy");
    var chain = Promise.resolve();
    files.forEach(function (file) {
      chain = chain.then(function () {
        return prepareFile(file)
          .then(function (ready) {
            if (state.attachments.length < ATTACH_MAX) {
              state.attachments.push(ready);
              renderAttachChips();
            }
          })
          .catch(function (error) {
            showRoomError(
              error && error.message === "size"
                ? "'" + file.name + "' 파일이 너무 커요(파일당 4MB까지)."
                : "'" + file.name + "' 파일을 읽지 못했어요."
            );
          });
      });
    });
    chain.then(function () {
      button.classList.remove("is-busy");
      el("attach-input").value = "";
      scrollRoomBottom();
    });
  }

  /* 말풍선 아래 첨부 배지 — 이 세션에서 보낸 사진은 썸네일까지 보여 준다. */
  function attachmentsHTML(item) {
    var list = (item && item.attachments) || [];
    if (!list.length) return "";
    var rows = list.map(function (attachment) {
      var thumb = state.thumbs[attachment.id];
      var icon = ATTACH_ICONS[attachment.kind] || "📎";
      return (
        '<span class="att-badge' + (thumb ? " has-thumb" : "") + '">' +
        (thumb ? '<img src="' + esc(thumb) + '" alt="" loading="lazy">' : "") +
        '<span class="att-badge-main"><span aria-hidden="true">' + icon + "</span>" +
        '<span class="att-badge-name">' + esc(attachment.name) + "</span>" +
        '<span class="att-badge-size">' + esc(humanSize(attachment.size)) + "</span></span></span>"
      );
    });
    return '<div class="bubble-atts">' + rows.join("") + "</div>";
  }

  function rememberThumbs(response, sent) {
    var metas = (response && response.item && response.item.attachments) || [];
    metas.forEach(function (meta, index) {
      var local = sent[index];
      if (meta && meta.id && local && local.thumb) state.thumbs[meta.id] = local.thumb;
    });
  }

  /* -------------------------------------------------------------- API/세션 */
  function ApiError(status, message, data) {
    this.status = status;
    this.message = message;
    this.data = data;
  }
  ApiError.prototype = Object.create(Error.prototype);

  function api(path, options) {
    options = options || {};
    var headers = { Accept: "application/json" };
    if (options.body !== undefined) headers["Content-Type"] = "application/json";
    if (options.auth !== false && state.session) headers.Authorization = "Bearer " + state.session.token;

    if (!RELAY || RELAY.indexOf("PUT-") !== -1) {
      return Promise.reject(new ApiError(0, "config.js에 RELAY_URL을 먼저 넣어 주세요."));
    }

    // v58: AbortController 타임아웃 — 응답이 오지 않아도 무한 대기하지 않는다.
    var timeoutMs = typeof options.timeoutMs === "number" ? options.timeoutMs : API_TIMEOUT_MS;
    var controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    var timer = null;
    function stopTimer() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    }
    var request = {
      method: options.method || "GET",
      headers: headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    };
    if (controller) {
      request.signal = controller.signal;
      timer = setTimeout(function () {
        controller.abort();
      }, timeoutMs);
    }

    return fetch(RELAY + path, request)
      .catch(function (error) {
        stopTimer();
        if (error && error.name === "AbortError") {
          throw new ApiError(0, "서버 응답이 없어요. 잠시 뒤 다시 시도해 주세요.");
        }
        throw new ApiError(0, "서버에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.");
      })
      .then(function (response) {
        stopTimer();
        if (response.status === 401 && options.auth !== false) {
          signOut("세션이 만료됐어요. 다시 로그인해 주세요.");
          throw new ApiError(401, "세션이 만료됐어요.");
        }
        return response
          .json()
          .catch(function () {
            return null;
          })
          .then(function (data) {
            if (!response.ok) {
              var message = "요청을 처리하지 못했어요.";
              if (data && data.detail) {
                if (typeof data.detail === "string") message = data.detail;
                else if (data.detail.code === "email_not_allowed") message = "허용되지 않은 계정이에요.";
                else if (data.detail.code === "rate_limited") message = "요청이 너무 많아요. 잠시 뒤 다시 시도해 주세요.";
                else if (data.detail.code === "meeting_turn_pending") message = "이미 진행 중인 회의 턴이 있어요.";
                else if (data.detail.message && /attachment|too_large/.test(String(data.detail.code || ""))) {
                  message = data.detail.message;
                }
              }
              throw new ApiError(response.status, message, data);
            }
            return data || {};
          });
      });
  }

  function loadSession() {
    var saved = readJSON(STORE_KEYS.session);
    if (!saved || !saved.token) return null;
    if (saved.expires_at && saved.expires_at * 1000 <= Date.now()) {
      removeKey(STORE_KEYS.session);
      return null;
    }
    return saved;
  }

  function signOut(message) {
    state.session = null;
    removeKey(STORE_KEYS.session);
    removeKey(STORE_KEYS.hidden);
    removeKey(STORE_KEYS.notice);
    state.items = [];
    state.hidden = new Set();
    state.closedNotices = new Set();
    state.attachments = [];
    state.thumbs = {};
    state.roomKey = null;
    state.signature = "";
    stopPolling();
    closeRoom(true);
    el("app-screen").hidden = true;
    el("login-screen").hidden = false;
    if (message) {
      try {
        sessionStorage.setItem("aiOffice.loginNotice", message);
      } catch (error) {
        /* ignore */
      }
    }
    showLoginError(message || "");
    // Google 로그인 버튼은 새로 뜰 때 가장 확실히 그려지므로,
    // 로그인 화면으로 돌아갈 때는 한 번 새로고침한다(세션 키는 이미 지웠다).
    setTimeout(function () {
      location.reload();
    }, 80);
  }

  function showLoginError(message) {
    var node = el("login-error");
    if (!message) {
      node.hidden = true;
      node.textContent = "";
      return;
    }
    node.hidden = false;
    node.textContent = message;
  }

  var loginPollTimer = null;

  function initLogin() {
    if (!CLIENT_ID || CLIENT_ID.indexOf("PUT_") === 0) {
      showLoginError("config.js에 GOOGLE_CLIENT_ID를 먼저 넣어 주세요.");
      return;
    }
    if (!RELAY || RELAY.indexOf("PUT-") !== -1) {
      showLoginError("config.js에 RELAY_URL을 먼저 넣어 주세요.");
      return;
    }
    if (loginPollTimer) clearInterval(loginPollTimer);
    el("gsi-button").innerHTML = "";
    var tries = 0;
    var timer = setInterval(function () {
      tries += 1;
      if (window.google && window.google.accounts && window.google.accounts.id) {
        clearInterval(timer);
        loginPollTimer = null;
        window.google.accounts.id.initialize({
          client_id: CLIENT_ID,
          callback: onGoogleCredential,
          auto_select: false,
          cancel_on_tap_outside: true,
          ux_mode: "popup",
        });
        window.google.accounts.id.renderButton(el("gsi-button"), {
          type: "standard",
          theme: "filled_black",
          size: "large",
          shape: "pill",
          text: "signin_with",
          locale: "ko",
        });
      } else if (tries > 50) {
        clearInterval(timer);
        loginPollTimer = null;
        showLoginError("Google 로그인 스크립트를 불러오지 못했어요. 네트워크를 확인해 주세요.");
      }
    }, 200);
    loginPollTimer = timer;
  }

  function onGoogleCredential(response) {
    if (!response || !response.credential) return;
    showLoginError("");
    api("/api/auth/google", { method: "POST", body: { credential: response.credential }, auth: false })
      .then(function (data) {
        state.session = { token: data.session_token, email: data.email, expires_at: data.expires_at };
        writeJSON(STORE_KEYS.session, state.session);
        enterApp();
      })
      .catch(function (error) {
        showLoginError(
          error.status === 403 ? "허용된 계정이 아니에요." : "로그인하지 못했어요. (" + (error.status || "연결 오류") + ")"
        );
      });
  }

  /* --------------------------------------------------------------- 방 분류 */
  function divisionOf(item) {
    var parsed = parseMessage(item.message);
    var head = /^\[(\d)\s*사업부\]/.exec(parsed.topic);
    if (head) return "div" + head[1];
    var hay = (parsed.topic + " " + parsed.body + " " + (item.reply || "")).toLowerCase();
    for (var i = 0; i < DIVISION_RULES.length; i += 1) {
      if (DIVISION_RULES[i].re.test(hay)) return DIVISION_RULES[i].key;
    }
    return null;
  }

  function isOnceItem(item) {
    return !item.meeting_id;
  }

  /* 항목의 방(부서) — room 이 없는 예전 기록은 발신자로 판단한다. */
  function itemDept(item) {
    if (item.room === "mgmt") return "mgmt";
    if (item.room === "all") return "all";
    if (item.room === "sales") return "sales";
    if (item.room === "direct") return "direct";
    if (item.room === "creative") return "creative";
    if (item.source === "asset") return "direct";
    if (item.source === "finance" || item.source === "hr") return "mgmt";
    return item.source === "creative" || item.source === "creative2" || item.source === "creative3" ? "creative" : "sales";
  }

  /* 소스가 속한 부서 방 — 협조(room=all) 항목의 노출 범위를 정하는 데 쓴다.
     최계장(system)은 전사 접근이라 영업부·경영지원부·크리에이티브팀 모두에 속하고,
     강이사(asset)는 사장님 직속이라 부서 방이 없습니다. */
  var SOURCE_DEPTS = {
    pickle: ["sales"],
    "agent-room": ["sales"],
    web: ["sales"],
    gemini: ["sales"],
    manus: ["sales"],
    marketing: ["sales"],
    team1: ["sales"],
    duet: ["sales"],
    finance: ["mgmt"],
    hr: ["mgmt"],
    system: ["sales", "mgmt", "creative"],
    creative: ["creative"],
    creative2: ["creative"],
    creative3: ["creative"],
    contest: ["sales"],
  };

  /* 협조 항목(room=all)이 보여야 할 부서 — 발신자(from_source)와 수신자(to_sources)의 소속만.
     둘 다 없는 예전 항목은 null 을 돌려 예전처럼 모든 부서 방에 보이게 합니다(하위 호환). */
  function cooperationDepts(item) {
    var from = item && item.from_source ? String(item.from_source) : "";
    var to = (item && item.to_sources) || [];
    if (!from && !to.length) return null;
    var scope = [];
    function add(source) {
      var depts = SOURCE_DEPTS[source] || [];
      depts.forEach(function (dept) {
        if (scope.indexOf(dept) === -1) scope.push(dept);
      });
    }
    if (from) add(from);
    to.forEach(function (source) {
      add(String(source));
    });
    // 아는 소스가 하나도 없으면 감추지 않는다 — 예전처럼 모든 부서 방에 보여 준다.
    return scope.length ? scope : null;
  }

  function matchesRoom(item, key) {
    var room = ROOM_MAP[key];
    if (!room) return false;
    if (room.kind === "division") return divisionOf(item) === key;
    if (room.kind === "dm") {
      if (!isOnceItem(item)) return false;
      // v58: 김대리 방(muse)은 현재 source(agent-room)와 예전 기록(source web) 둘 다 보여 준다.
      if (room.key === "muse") return item.source === "agent-room" || item.source === "web";
      return item.source === room.source;
    }
    // 전직원 방(all · v53): room === "all" 항목(전사 공통 지시·회의, 타 부서 협조, 예전 전사 공지)이 모인다.
    if (room.dept === "all") return itemDept(item) === "all";
    // 영업부 방·경영지원부 방·크리에이티브팀 방: 소속 부서로 나누고, 두 부서가 함께한 회의(room=all)는 양쪽에 보인다.
    var dept = itemDept(item);
    if (dept === "all") {
      // 협조 항목은 발신자·수신자가 속한 부서 방에만 보이게 좁혀, 무관한 부서 방 목록 미리보기에 새지 않게 한다(PR #4).
      var scope = cooperationDepts(item);
      return scope ? scope.indexOf(room.dept) !== -1 : true;
    }
    return dept === room.dept;
  }

  function itemTime(item) {
    var reply = asDate(item.replied_at);
    var made = asDate(item.created_at);
    if (reply && made) return reply > made ? item.replied_at : item.created_at;
    return item.replied_at || item.created_at;
  }

  function roomItems(key) {
    return state.items.filter(function (item) {
      return !state.hidden.has(item.id) && matchesRoom(item, key);
    });
  }

  /* 발신 전용(reply_required === false) 항목은 status 가 pending 이어도 답을 기다리지 않는다. */
  function isPendingReply(item) {
    return Boolean(item) && item.status === "pending" && item.reply_required !== false;
  }

  function pendingCount(key) {
    return roomItems(key).filter(function (item) {
      return isPendingReply(item);
    }).length;
  }

  /* 전체 안읽음(모든 방) — 탭 배지·필터 칩에 쓴다. */
  function pendingCountAll() {
    return state.items.filter(function (item) {
      return isPendingReply(item) && !state.hidden.has(item.id);
    }).length;
  }

  /* -------------------------------------------------------------- 화면 전환 */
  function setView(view) {
    state.view = view;
    el("view-chat").hidden = view !== "chat";
    el("view-org").hidden = view !== "org";
    el("view-settings").hidden = view !== "settings";
    Array.prototype.forEach.call(document.querySelectorAll(".tab"), function (button) {
      var active = button.getAttribute("data-tab") === view;
      button.classList.toggle("is-on", active);
      button.setAttribute("aria-selected", active ? "true" : "false");
    });
    if (view === "settings") {
      el("hidden-count").textContent = state.hidden.size + "건";
      el("relay-host").textContent = RELAY.replace(/^https?:\/\//, "") || "—";
    }
    // v1.4.17: 직원 화면을 열 때마다 연결 점을 최신 값으로 다시 그립니다.
    if (view === "org") renderPresence();
  }

  /* ------------------------------------------------------------- 목록 그리기 */
  // 사진을 못 불러오면(오프라인·파일 누락) 원본(1024×1024)을 한 번 시도한 뒤
  // 그래도 실패하면 예전 이모지 아바타로 되돌린다.
  function avatarFallback(img) {
    var box = img && img.parentNode;
    if (!box) return;
    var full = img.getAttribute && img.getAttribute("data-full");
    if (full && img.getAttribute("data-full-tried") !== "1") {
      img.setAttribute("data-full-tried", "1");
      img.src = full;
      return;
    }
    var emoji = box.getAttribute("data-fallback") || "💬";
    box.classList.remove("avi-photo");
    box.textContent = emoji;
  }
  window.aiOfficeAvatarFallback = avatarFallback;

  function photoAviHTML(photo, cls, sizeCls, emoji) {
    var full = avatarFullURL(photo);
    return (
      '<span class="avi ' + sizeCls + ' avi-photo ' + esc(cls || "") + '" aria-hidden="true" data-fallback="' +
      esc(emoji || "💬") + '"><img src="' + esc(photo) + '" data-full="' + esc(full) + '" alt="" width="256" height="256"' +
      ' onerror="window.aiOfficeAvatarFallback(this)"></span>'
    );
  }

  function speakerAviHTML(speaker) {
    if (speaker.photo) return photoAviHTML(speaker.photo, speaker.cls, "avi-sm", speaker.avatar);
    return '<span class="avi avi-sm ' + esc(speaker.cls) + '" aria-hidden="true">' + speaker.avatar + "</span>";
  }

  function avatarHTML(room) {
    if (room.avatar === "grid") {
      return (
        '<span class="avi avi-lg avi-team ' + esc(room.cls || "") + '" aria-hidden="true">' +
        (room.emoji || "🏢") + "</span>"
      );
    }
    if (room.photo) {
      return photoAviHTML(room.photo, room.cls, "avi-lg", room.emoji);
    }
    return (
      '<span class="avi avi-lg ' + esc(room.cls || "") + (room.kind === "division" ? " avi-div" : "") +
      '" aria-hidden="true">' + (room.emoji || "💬") + "</span>"
    );
  }

  /* ------------------------------- 협조(--coop)·직원 직접 발신 표시(v1.4.24)
     릴레이는 타 부서 협조 항목을 `cooperation: true`·`cooperation_reason` 메타와
     본문·토픽의 `[타 부서 협조: 사유]` 로 남긴다. 화면은 같은 말로 알약을 띄우고,
     직원이 붙인 머리말(`[직원 직접 발신] …`)은 말풍선에서 걷어 낸다. */
  var COOP_RE = /\[타 부서 협조:\s*([^\]\n]*)\]/;

  function cooperationReasonOf(item) {
    if (!item) return "";
    var reason = item.cooperation === true ? String(item.cooperation_reason || "").trim() : "";
    if (reason) return reason;
    var match = COOP_RE.exec(String(item.topic || "") + "\n" + String(item.message || ""));
    return match ? match[1].trim() : "";
  }

  function senderLabelOf(item) {
    if (!item || item.direct_send !== true) return "";
    if (item.from_label) return String(item.from_label);
    return item.from_source ? speakerOf(item.from_source).label : "";
  }

  function recipientLabelsOf(item) {
    var list = (item && item.to_sources) || [];
    return list
      .map(function (source) {
        return speakerOf(source).label;
      })
      .join(", ");
  }

  /* 직원이 보낸 항목은 머리말([직원 직접 발신]·[타 부서 협조])을 빼고 원문만 그린다. */
  function ownerText(item) {
    var text = displayText(item);
    if (!item || (item.direct_send !== true && item.cooperation !== true)) return text;
    var lines = text.split("\n");
    while (lines.length) {
      var head = lines[0].trim();
      if (!head || /^\[직원 직접 발신\]/.test(head) || /^\[타 부서 협조:/.test(head)) {
        lines.shift();
        continue;
      }
      break;
    }
    return lines.join("\n").trim() || text;
  }

  function previewHTML(item, room) {
    if (!item) {
      return room.kind === "division"
        ? "아직 대화가 없어요 · 보내면 말머리가 붙어요"
        : "아직 대화가 없어요";
    }
    if (isPendingReply(item) && !item.reply) return "답변 작성 중…";
    if (item.canceled === true && item.canceled_stop !== true) {
      return "🚫 회의 취소 — " + (item.canceled_reason || "사장님 지시");
    }
    var cooperation = cooperationReasonOf(item);
    var who = room.kind === "dm" ? "" : '<span class="who">' + esc(speakerOf(item.source).label) + "</span> ";
    if (cooperation) who = '<span class="who">🤝 협조</span> · ' + who;
    if (item.reply) {
      var line = firstLine(item.reply).slice(0, 90);
      return who + esc(line);
    }
    return who + esc(ownerText(item).slice(0, 90));
  }

  function roomRowHTML(room) {
    var items = roomItems(room.key);
    var latest = items.length ? items[items.length - 1] : null;
    var pending = pendingCount(room.key);
    var countHTML =
      room.kind === "group" ? '<span class="row-members">' + room.members + "</span>" : "";
    var pinHTML = room.pinned ? '<span class="row-pin" aria-hidden="true">📌</span>' : "";
    return (
      '<button type="button" class="room-row" data-room="' + esc(room.key) + '">' +
      avatarHTML(room) +
      '<span class="row-main">' +
      '<span class="row-line1"><span class="row-name">' + esc(room.name) + "</span>" + countHTML + pinHTML +
      '<span class="row-time">' + esc(latest ? listTime(itemTime(latest)) : "") + "</span></span>" +
      '<span class="row-line2"><span class="row-preview">' + previewHTML(latest, room) + "</span>" +
      (pending ? '<span class="badge">' + pending + "</span>" : "") +
      "</span></span></button>"
    );
  }

  function filterRooms() {
    var query = state.search.trim().toLowerCase();
    return ROOMS.filter(function (room) {
      if (state.filter === "unread" && !pendingCount(room.key)) return false;
      if (state.filter === "division" && room.kind !== "division") return false;
      if (state.filter === "dm" && room.kind !== "dm") return false;
      if (query) {
        var hay = (room.name + " " + (room.role || "") + " " + (room.desc || "")).toLowerCase();
        if (hay.indexOf(query) === -1) return false;
      }
      return true;
    });
  }

  function renderRooms() {
    var list = el("room-list");
    var rooms = filterRooms();
    if (!rooms.length) {
      list.innerHTML = '<p class="empty-row">조건에 맞는 채팅방이 없어요.<br>필터를 ‘전체’로 바꿔 보세요.</p>';
      return;
    }
    list.innerHTML = rooms.map(roomRowHTML).join("");
  }

  function renderGlobalCounts() {
    var pending = pendingCountAll();
    var badge = el("tab-badge");
    badge.hidden = pending === 0;
    badge.textContent = pending > 99 ? "99+" : String(pending);
    var chip = el("chip-unread");
    chip.hidden = pending === 0;
    chip.textContent = pending > 99 ? "99+" : String(pending);
    Array.prototype.forEach.call(document.querySelectorAll("[data-count]"), function (node) {
      var key = node.getAttribute("data-count");
      var count = pendingCount(key);
      node.hidden = count === 0;
      node.textContent = String(count);
    });
  }

  function renderAll() {
    renderRooms();
    renderGlobalCounts();
    if (state.roomKey) {
      syncRoomHeader();
      renderRoom(state.chatNeedsBottom);
      renderComposerChips();
      renderNotice();
    }
  }

  /* ------------------------------------------------------------- 방 열고 닫기 */
  function openRoom(key) {
    var room = ROOM_MAP[key];
    if (!room) return;
    closeSheets();
    state.roomKey = key;
    state.chatNeedsBottom = true;
    // 방을 옮기면 붙여 둔 첨부는 그대로 두지 않는다(엉뚱한 방으로 나가는 일 방지).
    state.attachments = [];
    renderAttachChips();
    el("view-room").classList.add("is-open");
    el("view-room").setAttribute("aria-hidden", "false");
    el("room-error").hidden = true;
    syncRoomHeader();
    renderComposerChips();
    renderNotice();
    renderRoom(true);
    setMode(state.mode, true);
    if (!state.items.length) syncChat();
  }

  function closeRoom(instant) {
    var node = el("view-room");
    node.classList.remove("is-open");
    node.setAttribute("aria-hidden", "true");
    state.roomKey = null;
    if (instant) node.style.transition = "none";
    if (instant) {
      requestAnimationFrame(function () {
        node.style.transition = "";
      });
    }
    closeSheets();
    state.attachments = [];
    renderAttachChips();
    renderRooms();
  }

  function syncRoomHeader() {
    var room = ROOM_MAP[state.roomKey];
    if (!room) return;
    el("room-title").textContent = room.name;
    var count = pendingCount(room.key);
    var backCount = el("room-back-count");
    el("room-members").hidden = room.kind === "dm";
    el("room-members").textContent = room.members ? String(room.members) : "";
    backCount.hidden = count === 0;
    backCount.textContent = String(count);
  }

  /* --------------------------------------------------------------- 공지 배너 */
  function noticeText(room) {
    var items = roomItems(room.key).filter(function (item) {
      return isPendingReply(item);
    });
    if (items.length) {
      var latest = items[items.length - 1];
      var speaker = speakerOf(latest.source);
      if (latest.meeting_id) {
        if (latest.unlimited) {
          return "🤝 회의 " + latest.turn_index + "턴 진행 중 (무제한) · " + speaker.label + " 차례";
        }
        return "🤝 회의 " + latest.turn_index + "/" + latest.max_turns + " 진행 중 · " + speaker.label + " 차례";
      }
      return "⏳ " + speaker.label + " 답변을 기다리는 중" + (items.length > 1 ? " · " + items.length + "건" : "");
    }
    return room.desc;
  }

  function renderNotice() {
    var room = ROOM_MAP[state.roomKey];
    if (!room) return;
    var node = el("room-notice");
    node.hidden = state.closedNotices.has(room.key);
    el("room-notice-text").textContent = noticeText(room);
  }

  /* ------------------------------------------------------------- 대화 그리기 */
  function myBubble(text, chip, at, item) {
    var node = document.createElement("div");
    node.className = "msg me";
    var nameRow = chip
      ? '<div class="msg-name">사장님<span class="name-chip">' + esc(chip) + "</span></div>"
      : "";
    node.innerHTML =
      '<div class="msg-body">' + nameRow +
      '<div class="msg-line">' +
      '<span class="msg-time">' + esc(kakaoTime(at)) + "</span>" +
      '<div class="bubble">' + esc(text).replace(/\n/g, "<br>") + "</div>" +
      "</div>" + attachmentsHTML(item) + "</div>";
    return node;
  }

  function themBubble(speaker, text, chip, at) {
    var node = document.createElement("div");
    node.className = "msg them";
    node.innerHTML =
      speakerAviHTML(speaker) +
      '<div class="msg-body">' +
      '<div class="msg-name">' + esc(speaker.label) +
      (chip ? '<span class="name-chip chip-' + esc(speaker.key) + '">' + esc(chip) + "</span>" : "") + "</div>" +
      '<div class="msg-line"><div class="bubble">' + esc(text).replace(/\n/g, "<br>") + "</div>" +
      '<span class="msg-time">' + esc(kakaoTime(at)) + "</span></div>" +
      "</div>";
    return node;
  }

  function relayPill(turn, max, label, unlimited) {
    var node = document.createElement("div");
    node.className = "relay-pill";
    node.textContent = unlimited
      ? "🤝 회의 " + turn + "턴 · 무제한 · " + label + "에게 전달"
      : "🤝 회의 " + turn + "/" + max + " · " + label + "에게 전달";
    return node;
  }

  /* 타 부서 협조(--coop) 알약 — 릴레이 표기(`[타 부서 협조: 사유]`)와 같은 말로 알린다. */
  function coopPillNode(reason) {
    var node = document.createElement("div");
    node.className = "relay-pill coop-pill";
    node.textContent = "🤝 타 부서 협조: " + reason;
    return node;
  }

  /* 직원 직접 발신(agent-chat/send) 알약 — 누가 누구에게 보냈는지. */
  function directPillNode(item) {
    var node = document.createElement("div");
    node.className = "relay-pill direct-pill";
    var to = recipientLabelsOf(item);
    node.textContent = "📨 " + (senderLabelOf(item) || "직원") + (to ? " → " + to : "");
    return node;
  }

  /* 회의별 마무리 문구: 합의로 끝난 회의는 `✅ 회의 n턴 결론 완료`, 안전 상한에서 끝난 무제한 회의는 `✅ 회의 n턴 종료 (안전 상한)`.
     대기 중인 턴이 있는 회의는 아직 끝나지 않았으므로 넣지 않는다. 취소된 회의는 ‘취소’ 표시가 따로 나간다. */
  function meetingEnds(items) {
    var entries = {};
    items.forEach(function (item) {
      if (!item.meeting_id) return;
      var entry = entries[item.meeting_id] || (entries[item.meeting_id] = { last: null, concluded: null, waiting: false, canceled: false });
      entry.last = item;
      if (item.concluded === true) entry.concluded = item;
      if (item.canceled === true) entry.canceled = true;
      if (isPendingReply(item) && !item.reply) entry.waiting = true;
    });
    var texts = {};
    Object.keys(entries).forEach(function (meetingId) {
      var entry = entries[meetingId];
      if (entry.waiting) return;
      if (entry.canceled) return; // 취소된 회의는 각 항목의 ‘취소됨’ 표시로 알린다.
      if (entry.concluded) {
        texts[meetingId] = "✅ 회의 " + Number(entry.concluded.turn_index || 1) + "턴 결론 완료";
      } else if (entry.last.unlimited && entry.last.status === "done" && Number(entry.last.turns_left) === 0) {
        texts[meetingId] = "✅ 회의 " + Number(entry.last.turn_index || 1) + "턴 종료 (안전 상한)";
      }
    });
    return texts;
  }

  function endPillNode(text) {
    var node = document.createElement("div");
    node.className = "relay-pill meeting-end-pill";
    node.textContent = text;
    return node;
  }

  /* --------------------------------------------------------- 회의 취소(v1.4.8) */
  /* 취소된 회의는 “취소됨”으로 흐리게 보이고, 대기 중인 회의에는 취소 버튼을 단다.
     서버는 취소된 턴을 status="done"·canceled=true 로 닫아 자동 워커가 다시 집지 않는다. */
  function canceledPillNode(item) {
    var node = document.createElement("div");
    node.className = "relay-pill meeting-cancel-pill";
    var reason = (item && item.canceled_reason) || "사장님 지시";
    node.textContent = item && item.canceled_stop === true
      ? "🚫 이후 턴 취소 — " + reason
      : "🚫 회의 취소 — " + reason;
    return node;
  }

  /* 그 회의가 아직 진행 중인가(대기 턴이 있거나 남은 턴이 있는가) — 취소 버튼을 달 기준. */
  function meetingRunning(items, meetingId) {
    if (!meetingId) return false;
    var list = items.filter(function (item) {
      return item.meeting_id === meetingId;
    });
    if (!list.length) return false;
    var canceled = list.some(function (item) {
      return item.canceled === true;
    });
    if (canceled) return false; // 이미 취소된 회의
    var last = list[list.length - 1];
    if (last.concluded === true) return false; // 합의로 끝난 회의
    if (isPendingReply(last)) return true;
    return Number(last.turns_left || 0) > 0;
  }

  function cancelButtonNode(meetingId) {
    var wrap = document.createElement("div");
    wrap.className = "meeting-cancel-row";
    var button = document.createElement("button");
    button.type = "button";
    button.className = "meeting-cancel-btn";
    button.setAttribute("data-cancel-meeting", meetingId);
    button.textContent = "🚫 회의 취소";
    wrap.appendChild(button);
    return wrap;
  }

  function cancelMeeting(button) {
    var meetingId = button.getAttribute("data-cancel-meeting");
    if (!meetingId || button.disabled) return;
    var ok = window.confirm(
      "이 회의를 취소할까요?\n대기 중인 턴이 취소되고, 남은 턴은 다시 진행되지 않아요."
    );
    if (!ok) return;
    button.disabled = true;
    button.textContent = "취소 중…";
    api("/api/meeting/close", {
      method: "POST",
      body: { meeting_id: meetingId, reason: "사장님 지시" },
    })
      .then(function () {
        state.chatNeedsBottom = true;
        return syncChat();
      })
      .catch(function (error) {
        if (error.status === 401) return;
        showRoomError(error.message || "회의를 취소하지 못했어요.");
        button.disabled = false;
        button.textContent = "🚫 회의 취소";
      });
  }

  /* 무제한 회의 결론 턴의 답변에서는 `[회의 종료]` 표시를 빼고 알약으로 보여 준다. */
  function replyText(item) {
    var text = String((item && item.reply) || "");
    if (item && item.concluded === true) {
      text = text.replace(/\[\s*(?:회의\s*종료|결론\s*완료)\s*\]\s*$/g, "").trim();
    }
    return text;
  }

  function datePill(at) {
    var node = document.createElement("div");
    node.className = "date-pill";
    node.innerHTML = esc(datePillLabel(at)) + '<span class="chev" aria-hidden="true">›</span>';
    return node;
  }

  function typingBubble(item) {
    var speaker = speakerOf(item.source);
    var chip = meetingChip(item);
    var node = document.createElement("div");
    node.className = "msg them";
    node.innerHTML =
      speakerAviHTML(speaker) +
      '<div class="msg-body">' +
      '<div class="msg-name">' + esc(speaker.label) +
      (chip ? '<span class="name-chip chip-' + esc(speaker.key) + '">' + esc(chip) + "</span>" : "") + "</div>" +
      '<div class="bubble typing" aria-label="답변 작성 중"><i></i><i></i><i></i></div>' +
      "</div>";
    return node;
  }

  function renderRoom(forceBottom) {
    var room = ROOM_MAP[state.roomKey];
    if (!room) return;
    var log = el("chat-log");
    var items = roomItems(room.key);
    var nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 90;
    var previousTop = log.scrollTop;

    log.innerHTML = "";
    if (!items.length) {
      var total = state.items.filter(function (item) {
        return matchesRoom(item, room.key);
      }).length;
      var empty = document.createElement("div");
      empty.className = "room-empty";
      var emptyIcon = room.photo
        ? photoAviHTML(room.photo, "avi-empty", "avi-xl", room.emoji)
        : '<span class="big" aria-hidden="true">' + (room.emoji || (room.kind === "group" ? "🏢" : "💬")) + "</span>";
      empty.innerHTML = total
        ? '<span class="big" aria-hidden="true">🧹</span>이 방의 대화 ' + total + "개를 화면에서 숨겼어요.<br>메뉴에서 되돌릴 수 있어요."
        : emptyIcon +
          esc(room.empty || "아직 대화가 없어요.").replace(/\n/g, "<br>");
      log.appendChild(empty);
    } else {
      var lastDay = "";
      var ends = meetingEnds(items);
      items.forEach(function (item, index) {
        var day = dayKey(item.created_at);
        if (day && day !== lastDay) {
          log.appendChild(datePill(item.created_at));
          lastDay = day;
        }
        /* 타 부서 협조(--coop)·직원 직접 발신은 첫 턴에 서버 표기 그대로 알약으로 알린다. */
        if (Number(item.turn_index || 1) <= 1) {
          if (item.direct_send === true) log.appendChild(directPillNode(item));
          var cooperation = cooperationReasonOf(item);
          if (cooperation) log.appendChild(coopPillNode(cooperation));
        }
        var meeting = Boolean(item.meeting_id);
        var turn = Number(item.turn_index || 1);
        var max = Number(item.max_turns || 1);
        var unlimited = item.unlimited === true;
        var chip = meetingChip(item);
        var canceled = item.canceled === true;
        if (meeting && turn >= 2) {
          var pill = relayPill(turn, max, speakerOf(item.source).label, unlimited);
          if (canceled) pill.classList.add("is-canceled");
          log.appendChild(pill);
        } else if (item.direct_send === true && item.from_source) {
          /* 직원이 직접 보낸 첫 턴은 사장님 말풍선이 아니라 그 직원 말풍선으로 보여 준다. */
          var senderBubble = themBubble(speakerOf(item.from_source), ownerText(item), chip, item.created_at);
          if (canceled) senderBubble.classList.add("is-canceled");
          log.appendChild(senderBubble);
        } else if (canceled) {
          var canceledBubble = myBubble(ownerText(item), chip, item.created_at, item);
          canceledBubble.classList.add("is-canceled");
          log.appendChild(canceledBubble);
        } else {
          log.appendChild(myBubble(ownerText(item), chip, item.created_at, item));
        }
        /* 취소된 턴은 답변 대신 ‘취소됨’으로 보여 준다(이미 받은 답변이 있으면 그 답변은 그대로 남긴다). */
        var hidesReply = canceled && item.canceled_stop !== true;
        if (item.reply && !hidesReply) {
          var replyNode = themBubble(speakerOf(item.source), replyText(item), chip, item.replied_at || item.created_at);
          if (canceled) replyNode.classList.add("is-canceled");
          log.appendChild(replyNode);
        }
        if (canceled) log.appendChild(canceledPillNode(item));
        var next = items[index + 1];
        var lastOfMeeting = !next || next.meeting_id !== item.meeting_id;
        if (lastOfMeeting && item.meeting_id && ends[item.meeting_id]) {
          log.appendChild(endPillNode(ends[item.meeting_id]));
        }
        if (lastOfMeeting && meetingRunning(items, item.meeting_id)) {
          log.appendChild(cancelButtonNode(item.meeting_id));
        }
      });
      var pending = items.filter(function (item) {
        return isPendingReply(item) && !item.reply;
      });
      pending.slice(-2).forEach(function (item) {
        log.appendChild(typingBubble(item));
      });
    }

    if (forceBottom || nearBottom) {
      state.chatNeedsBottom = false;
      requestAnimationFrame(function () {
        requestAnimationFrame(function () {
          log.scrollTop = log.scrollHeight;
          updateScrollButton();
        });
      });
    } else {
      log.scrollTop = previousTop;
      updateScrollButton();
    }
  }

  function updateScrollButton() {
    var log = el("chat-log");
    var away = log.scrollHeight - log.scrollTop - log.clientHeight;
    el("scroll-bottom").hidden = away < 220;
  }

  function scrollRoomBottom() {
    var log = el("chat-log");
    log.scrollTop = log.scrollHeight;
    state.chatNeedsBottom = false;
    updateScrollButton();
  }

  /* ------------------------------------------------------------- 입력 칩/시트 */
  function currentTargetKey() {
    var dept = currentDept();
    var key =
      dept === "mgmt" ? state.mgmtTarget : dept === "creative" ? state.creativeTarget : dept === "all" ? state.allTarget : state.target;
    if (TARGETS[key]) return key;
    if (dept === "mgmt") return "finance";
    if (dept === "creative") return "creative";
    if (dept === "all") return "pickle";
    return "web";
  }

  function currentTargetLabel() {
    return (TARGETS[currentTargetKey()] || TARGETS.muse).label;
  }

  function renderComposerChips() {
    var room = ROOM_MAP[state.roomKey];
    var box = el("composer-chips");
    if (!room) {
      box.innerHTML = "";
      return;
    }
    var chips = [];
    var dept = deptOf(room);
    if (room.kind === "dm") {
      chips.push("💬 1회 지시 · " + room.name);
    } else if (state.mode === "meeting") {
      chips.push(
        "🤝 " + deptLabelOf(dept) + " 회의 · " + turnLabel(state.rounds) + " · " + selectedMembers(dept).length + "명"
      );
    } else {
      chips.push("💬 1회 지시 · " + currentTargetLabel());
    }
    if (room.prefix) chips.push("🏷 " + room.prefix + " 자동");
    box.innerHTML = chips
      .map(function (text, index) {
        return (
          '<button type="button" class="mode-chip" data-chip="' + index + '">' +
          esc(text) + "</button>"
        );
      })
      .join("");
  }

  function setMode(mode, silent) {
    state.mode = mode === "meeting" ? "meeting" : "once";
    if (!silent) writeJSON(STORE_KEYS.mode, state.mode);
    el("mode-once").classList.toggle("is-on", state.mode === "once");
    el("mode-meeting").classList.toggle("is-on", state.mode === "meeting");
    renderComposerChips();
    syncSheet();
  }

  function setTarget(value) {
    var dept = currentDept();
    if (dept === "mgmt") {
      state.mgmtTarget = TARGETS[value] ? value : "finance";
      writeJSON(STORE_KEYS.mgmtTarget, state.mgmtTarget);
    } else if (dept === "creative") {
      state.creativeTarget = TARGETS[value] ? value : "creative";
      writeJSON(STORE_KEYS.creativeTarget, state.creativeTarget);
    } else if (dept === "all") {
      state.allTarget = TARGETS[value] ? value : "pickle";
      writeJSON(STORE_KEYS.allTarget, state.allTarget);
    } else {
      state.target = TARGETS[value] ? value : "web";
      writeJSON(STORE_KEYS.target, state.target);
    }
    syncSheet();
    renderComposerChips();
  }

  function renderTurnRow() {
    el("turn-row").innerHTML = turnChoices()
      .map(function (value) {
        return (
          '<button type="button" class="opt turn-opt' +
          (isUnlimited(value) ? " turn-opt-wide" : "") +
          (value === state.rounds ? " is-on" : "") +
          '" data-rounds="' + value + '">' + esc(turnLabel(value)) + "</button>"
        );
      })
      .join("");
  }

  function syncSheet() {
    var room = ROOM_MAP[state.roomKey];
    if (!room) return;
    var isDm = room.kind === "dm";
    var dept = deptOf(room);
    var isMgmt = dept === "mgmt";
    el("mode-once").classList.toggle("is-on", state.mode === "once");
    el("mode-meeting").classList.toggle("is-on", state.mode === "meeting");
    el("mode-meeting").disabled = isDm;
    el("mode-once").disabled = isDm;
    el("mode-note").textContent = isDm
      ? room.name + " 1:1 방은 1회 지시로만 보내요."
      : state.mode === "meeting"
      ? "여러 AI가 순서대로 답하는 회의를 열어요."
      : "한 번만 물어보고 답을 받아요.";

    el("group-target").hidden = isDm || state.mode === "meeting";
    el("group-members").hidden = isDm || state.mode !== "meeting";
    el("group-turns").hidden = isDm || state.mode !== "meeting";

    // 방(부서)에 맞는 직원만 보여 준다 — 운영규칙 제9조. 최계장은 `mgmt creative` 처럼 여러 방에 설 수 있다.
    // v53: 전직원 방(all)은 전 직원 13인 옵션을 모두 보여 준다(강이사 옵션은 data-dept="all" 로 이 방에서만 보인다).
    //   v60: contest(황사원)는 ALL_STAFF_SOURCES 에 없어 data-all="hide" 로 이 방에서만 숨긴다.
    var showAllStaff = dept === "all";
    Array.prototype.forEach.call(document.querySelectorAll("#target-row .opt"), function (opt) {
      // v60: contest(황사원)는 릴레이 ALL_STAFF_SOURCES 에 없어 전직원 방(all)에서는 숨긴다(data-all="hide").
      var hideInAll = opt.getAttribute("data-all") === "hide";
      opt.hidden = showAllStaff ? hideInAll : deptsOf(opt).indexOf(dept) === -1;
      opt.classList.toggle("is-on", opt.getAttribute("data-target") === currentTargetKey());
    });
    Array.prototype.forEach.call(document.querySelectorAll("#member-row .opt"), function (opt) {
      opt.hidden = showAllStaff ? false : deptsOf(opt).indexOf(dept) === -1;
      opt.classList.toggle(
        "is-on",
        deptSelection(dept).indexOf(opt.getAttribute("data-member")) !== -1
      );
    });
    renderTurnRow();

    var note = "";
    if (isDm) {
      note = "이 방에서 보내면 " + room.name + "에게 1회 지시로 바로 가요.";
    } else if (room.prefix) {
      note = "보낼 때 말머리 " + room.prefix + " 가 자동으로 붙어요.";
    } else if (isMgmt) {
      note = "경영지원부 방은 기본 조계장·지사원과 회의해요. 시스템팀 최계장은 참여자로 고를 수 있고(전사 접근), 크리에이티브팀(심계장·손사원·마사원)은 별도 방(`creative`)에서 답해요. 영업부 직원은 들어오지 않아요(규칙 제9조).";
    } else if (dept === "creative") {
      note = "크리에이티브팀 방은 팀 업무 단일 창구인 심계장에게 1회 지시로 바로 가요(심계장 하달형 — 편집·후가공은 마사원, 이미지·그래픽은 손사원에게 하달). 회의는 심계장·손사원·마사원·최계장 4인으로 열고, 영업부·경영지원부와의 공동 업무는 협조 사유를 붙여(--coop) 요청해요(규칙 제9조).";
    } else if (dept === "all") {
      note = "전직원 방은 사장님과 전 직원 13인(백부장·박과장·현대리·김대리·이과장·차주임·조계장·지사원·최계장·심계장·손사원·마사원·강이사)이 함께하는 전사 공통 방이에요. 1회 지시는 고른 직원 한 명에게, 자동 회의는 13인 중 고른 참여자(기본 13인 전원)가 순서대로 답해요.";
    } else {
      note = "영업부 방은 기본 4인(백부장·현대리·김대리·차주임)과 회의해요. 마케팅팀 이과장·영업1팀 박과장·시스템팀 최계장은 참여자로 고를 때만 들어와요. 영업1팀 응모 담당 황사원은 1회 지시·1:1 방으로 지시해요.";
    }
    el("sheet-room-note").textContent = note;
    var picked = deptMembers(dept).filter(function (member) {
      return deptSelection(dept).indexOf(member.source) !== -1;
    });
    var order = picked
      .map(function (member) {
        return member.label;
      })
      .join(" → ");
    el("member-note").textContent =
      (picked.length >= 3
        ? order + " 순서로 돌아가며 답해요."
        : order + (picked.length === 2 ? " 두 명이 번갈아 답해요." : "")) +
      staffHint(picked);
  }

  /* 서버에 키가 아직 없는 직원(현대리·조계장·지사원)은 대기하거나 안내 답변을 남긴다. */
  function staffHint(picked) {
    var hints = [];
    (picked || []).forEach(function (member) {
      if (member.source === "gemini" && state.geminiActive === false) {
        hints.push("현대리는 서버에 Gemini 키를 넣기 전까지 대기로 남아요");
      }
      if (member.source === "finance" && state.staffActive.finance === false) {
        hints.push("조계장은 GEMINI_FINANCE_API_KEY 등록 전까지 안내 답변만 해요");
      }
      if (member.source === "hr" && state.staffActive.hr === false) {
        hints.push("지사원은 GEMINI_HR_API_KEY 등록 전까지 안내 답변만 해요");
      }
    });
    return hints.length ? " (" + hints.join(" · ") + ")" : "";
  }

  function loadStaffStatus() {
    if (!RELAY) return;
    // v58: api() 경유로 타임아웃 적용 — healthz 가 멈춰도 무한 대기하지 않는다.
    api("/healthz", { auth: false })
      .then(function (body) {
        if (!body) return;
        var changed = false;
        if (typeof body.gemini_active === "boolean" && state.geminiActive !== body.gemini_active) {
          state.geminiActive = body.gemini_active;
          changed = true;
        }
        ["finance", "hr"].forEach(function (key) {
          var flag = body[key + "_active"];
          if (typeof flag === "boolean" && state.staffActive[key] !== flag) {
            state.staffActive[key] = flag;
            changed = true;
          }
        });
        // v1.4.17: 폴링 직원별 마지막 확인 시각 — 직원 카드 연결 점의 근거.
        if (body.source_last_seen && typeof body.source_last_seen === "object") {
          state.sourceLastSeen = body.source_last_seen;
        }
        // v57: /healthz source_health(신규) — 소스별 status·last_seen_at·pending.
        // last_seen_at 이 source_last_seen 에 없을 때만 보완한다(기존 값을 우선).
        state.sourceHealth = {};
        if (body.source_health && typeof body.source_health === "object") {
          state.sourceHealth = body.source_health;
          Object.keys(body.source_health).forEach(function (source) {
            var entry = body.source_health[source];
            if (entry && typeof entry.last_seen_at === "string" && entry.last_seen_at && !state.sourceLastSeen[source]) {
              state.sourceLastSeen[source] = entry.last_seen_at;
            }
          });
        }
        if (typeof body.presence_fresh_seconds === "number" && body.presence_fresh_seconds > 0) {
          state.presenceFreshMs = body.presence_fresh_seconds * 1000;
        }
        if (typeof body.presence_recent_seconds === "number" && body.presence_recent_seconds > 0) {
          state.presenceStaleMs = body.presence_recent_seconds * 1000;
        }
        // v1.4.24: 크리에이티브팀 방 상태 — 대기 건수·폴링 방식·방 구성(rooms.creative).
        if (typeof body.creative_pending === "number") state.creativePending = body.creative_pending;
        if (typeof body.creative_via === "string" && body.creative_via) state.creativeVia = body.creative_via;
        if (body.rooms && Array.isArray(body.rooms.creative)) state.creativeRoomSources = body.rooms.creative.slice();
        // v1.4.31: 크리에이티브팀 편집·후가공 전담(creative2) 상태 — creative 와 동형.
        if (typeof body.creative2_pending === "number") state.creative2Pending = body.creative2_pending;
        if (typeof body.creative2_via === "string" && body.creative2_via) state.creative2Via = body.creative2_via;
        // v60: 크리에이티브팀 신규 피클(creative3 · 손사원) 상태 — creative2 와 동형.
        if (typeof body.creative3_pending === "number") state.creative3Pending = body.creative3_pending;
        if (typeof body.creative3_via === "string" && body.creative3_via) state.creative3Via = body.creative3_via;
        // v1.4.26: 영업1팀 박과장 상태 — 대기 건수·폴링 방식·영업부 방 구성(rooms.sales).
        if (typeof body.team1_pending === "number") state.team1Pending = body.team1_pending;
        if (typeof body.team1_via === "string" && body.team1_via) state.team1Via = body.team1_via;
        // v60: 영업1팀 응모 담당(contest · 황사원) 상태 — team1 과 동형.
        if (typeof body.contest_pending === "number") state.contestPending = body.contest_pending;
        if (typeof body.contest_via === "string" && body.contest_via) state.contestVia = body.contest_via;
        if (body.rooms && Array.isArray(body.rooms.sales)) state.salesRoomSources = body.rooms.sales.slice();
        // v57: 마케팅팀 이과장·자산운용실 강이사·시스템팀 최계장의 대기 건수.
        if (typeof body.marketing_pending === "number") state.marketingPending = body.marketing_pending;
        if (typeof body.asset_pending === "number") state.assetPending = body.asset_pending;
        if (typeof body.system_pending === "number") state.systemPending = body.system_pending;
        renderStaffStatus();
        renderPresence();
        if (changed && state.roomKey) syncSheet();
      })
      .catch(function () {
        /* 상태를 모르면 안내 문구를 넣지 않는다 */
      });
  }

  /* v1.4.24 — 폴링 직원 카드 상태(대기 건수·폴링 방식)와 그 직원이 속한 방 인원을 서버 값에 맞춘다.
     크리에이티브팀 심계장(creative · rooms.creative)과 영업1팀 박과장(team1 · rooms.sales)이 이 표를 따른다. */
  var VIA_LABELS = { "pickle-polling": "피클 폴링", "muse-polling": "뮤즈 폴링", auto: "자동 응답" };

  /* v1.4.27 — 방 인원을 세는 규칙(사장님 포함).
     릴레이 `rooms.sales` 에는 화면에서 은퇴한 듀주임(duet)과, 영업부 구성원이 아니라 전사 접근 예외로
     회의에만 서는 최계장(system)이 함께 내려옵니다(8건). 그대로 세면 8명이 되므로 두 소스를 빼고
     사장님 1명을 더해 사장님 + 영업부 7인(백부장·박과장·황사원·현대리·김대리·이과장·차주임) = 8명으로 셉니다(v60: 응모 담당 황사원 contest 합류). */
  var ROOM_SIZE_RULES = {
    sales: { owner: 1, skip: { duet: 1, system: 1 } },
  };

  /* 방 인원 — 규칙이 있는 방은 사장님 + 구성원으로 세고, 규칙이 없는 방은 서버 목록 길이를 그대로 쓴다. */
  function roomSizeOf(roomKey, sources) {
    var list = sources || [];
    var rule = ROOM_SIZE_RULES[roomKey];
    if (!rule) return list.length;
    if (!list.length) return 0; // 서버 값이 없으면 기존 인원을 건드리지 않는다
    var seen = {};
    var size = rule.owner || 0;
    list.forEach(function (source) {
      if (!source || seen[source] || rule.skip[source]) return;
      seen[source] = 1;
      size += 1;
    });
    return size;
  }

  var STAFF_STATUS = [
    { id: "creative", pending: "creativePending", via: "creativeVia", fallbackVia: "피클 폴링", roomKey: "creative", sources: "creativeRoomSources" },
    { id: "creative3", pending: "creative3Pending", via: "creative3Via", fallbackVia: "피클 폴링", roomKey: "creative", sources: "creativeRoomSources" },
    { id: "creative2", pending: "creative2Pending", via: "creative2Via", fallbackVia: "뮤즈 폴링", roomKey: "creative", sources: "creativeRoomSources" },
    { id: "team1", pending: "team1Pending", via: "team1Via", fallbackVia: "뮤즈 폴링", roomKey: "sales", sources: "salesRoomSources" },
    { id: "contest", pending: "contestPending", via: "contestVia", fallbackVia: "피클 폴링", roomKey: "sales", sources: "salesRoomSources" },
  ];

  function renderStaffStatus() {
    STAFF_STATUS.forEach(function (staff) {
      var via = el(staff.id + "-via");
      if (via) via.textContent = VIA_LABELS[state[staff.via]] || staff.fallbackVia;
      var pending = el(staff.id + "-pending");
      if (pending) {
        var count = typeof state[staff.pending] === "number" ? state[staff.pending] : 0;
        pending.hidden = count <= 0;
        pending.textContent = count > 0 ? "대기 " + count + "건" : "";
      }
      var room = ROOM_MAP[staff.roomKey];
      var size = roomSizeOf(staff.roomKey, state[staff.sources]);
      if (room && size && room.members !== size) {
        room.members = size;
        renderRooms();
        if (state.roomKey === staff.roomKey) syncRoomHeader();
      }
    });
  }

  /* ------------------------------------------ 연결 상태 점(실시간, v1.4.17)
     릴레이는 `pending?source=…`·`reply` 때마다 그 소스의 마지막 확인 시각을 남기고
     /healthz 의 source_last_seen 으로 내보냅니다. 화면은 그 값으로 점 색을 그립니다.
     초록 10분 이내 · 노랑 30분 이내 · 회색 그 밖(또는 기록 없음). */
  // 폴링으로 답하는 직원의 방. 김대리(muse)는 서버에서 `web`·`agent-room` 둘 다 씁니다.
  var PRESENCE_ROOMS = ["pickle", "muse", "marketing", "team1", "contest", "asset", "system", "creative", "creative2", "creative3"];
  var PRESENCE_SOURCE_ALIASES = { muse: ["web", "agent-room"] };

  function presenceSourcesOf(roomKey) {
    if (PRESENCE_SOURCE_ALIASES[roomKey]) return PRESENCE_SOURCE_ALIASES[roomKey];
    var room = ROOM_MAP[roomKey];
    return [room && room.source ? room.source : roomKey];
  }

  /* 그 방 직원이 마지막으로 확인한 시각(ISO). 기록이 없으면 빈 문자열. */
  function lastSeenOf(roomKey) {
    var newest = "";
    presenceSourcesOf(roomKey).forEach(function (source) {
      var value = state.sourceLastSeen[source];
      if (typeof value === "string" && value > newest) newest = value;
    });
    return newest;
  }

  function clockLabel(iso) {
    var at = new Date(iso);
    if (isNaN(at.getTime())) return "";
    return (at.getHours() < 10 ? "0" : "") + at.getHours() + ":" + (at.getMinutes() < 10 ? "0" : "") + at.getMinutes();
  }

  /* v57 — 경과 분(minutes)을 읽기 쉬운 단위로: 1분 미만 "방금", 60분 미만 "N분 전",
     24시간 미만 "H시간 전" 또는 "H시간 M분 전", 24시간 이상 "D일 전". */
  function formatAgo(minutes) {
    var total = Math.floor(Number(minutes));
    if (!isFinite(total) || total < 1) return "방금";
    if (total < 60) return total + "분 전";
    if (total < 1440) {
      var hours = Math.floor(total / 60);
      var rest = total % 60;
      return rest ? hours + "시간 " + rest + "분 전" : hours + "시간 전";
    }
    return Math.floor(total / 1440) + "일 전";
  }
  window.aiOfficeFormatAgo = formatAgo;

  function presenceOf(roomKey) {
    var iso = lastSeenOf(roomKey);
    var at = iso ? Date.parse(iso) : NaN;
    if (isNaN(at)) {
      return {
        level: "none",
        chip: "확인 기록 없음",
        title: "릴레이가 아직 이 직원의 확인을 받지 못했어요",
        ago: "확인 기록 없음",
        minutes: null,
      };
    }
    var gap = Math.max(0, Date.now() - at);
    var minutes = Math.floor(gap / 60000);
    var ago = formatAgo(minutes);
    var stamp = clockLabel(iso);
    var detail = "마지막 확인 " + (stamp ? stamp + " · " : "") + ago;
    if (gap <= state.presenceFreshMs) return { level: "live", chip: "확인 " + ago, title: detail + " (연결 정상)", ago: ago, minutes: minutes };
    if (gap <= state.presenceStaleMs) return { level: "recent", chip: "확인 " + ago, title: detail + " (조금 지연)", ago: ago, minutes: minutes };
    return { level: "stale", chip: "끊김 · " + ago, title: detail + " (폴링이 멈춘 것 같아요)", ago: ago, minutes: minutes };
  }

  /* v57 — 소스별 대기 건수: /healthz source_health(신규)의 pending 과 기존 *_pending 중 큰 값. */
  var PENDING_FIELDS = {
    creative: "creativePending",
    creative2: "creative2Pending",
    creative3: "creative3Pending",
    team1: "team1Pending",
    contest: "contestPending",
    marketing: "marketingPending",
    asset: "assetPending",
    system: "systemPending",
  };

  function pendingOf(roomKey) {
    var count = null;
    var field = PENDING_FIELDS[roomKey];
    if (field && typeof state[field] === "number") count = state[field];
    presenceSourcesOf(roomKey).forEach(function (source) {
      var entry = state.sourceHealth && state.sourceHealth[source];
      if (entry && typeof entry.pending === "number") {
        count = count == null ? entry.pending : Math.max(count, entry.pending);
      }
    });
    return count == null ? 0 : count;
  }

  /* v57 — 경고·알림에 쓰는 직원 이름(방 이름이 아니라 말풍선 라벨: 크리에이티브팀 방 → 심계장). */
  function presenceNameOf(roomKey) {
    var sources = presenceSourcesOf(roomKey);
    var speaker = SPEAKERS[sources[0]] || SPEAKERS[roomKey];
    if (speaker && speaker.label) return speaker.label;
    var room = ROOM_MAP[roomKey];
    return room ? room.name : roomKey;
  }

  /* v57 — 장기 끊김(stale) 또는 대기 적체(pending > 0 && stale/none)일 때의 카드 태그 문구. */
  function presenceTagText(status, pending) {
    if (pending > 0 && status.level === "stale") return "대기 " + pending + "건 · 끊김";
    if (pending > 0 && status.level === "none") return "대기 " + pending + "건 · 확인 기록 없음";
    return status.chip;
  }

  /* v57 — 상세 알림 패널의 한 줄 문구. */
  function presenceAlertLabel(item) {
    var status = item.status;
    if (item.pending > 0 && status.level === "stale") return "대기 " + item.pending + "건 · 끊김 · " + status.ago;
    if (item.pending > 0 && status.level === "none") return "대기 " + item.pending + "건 · 확인 기록 없음";
    return status.chip;
  }

  function presenceDotOf(card) {
    var dot = card.querySelector(".presence-dot");
    if (dot) return dot;
    var avi = card.querySelector(".avi");
    if (!avi) return null;
    dot = document.createElement("span");
    dot.className = "presence-dot";
    dot.setAttribute("aria-hidden", "true");
    avi.appendChild(dot);
    return dot;
  }

  function presenceTagOf(card) {
    var tags = card.querySelector(".person-tags");
    if (!tags) return null;
    var tag = tags.querySelector(".tag-presence");
    if (tag) return tag;
    tag = document.createElement("span");
    tag.className = "tag tag-presence";
    tags.appendChild(tag);
    return tag;
  }

  /* 직원 카드의 연결 점·‘확인 n분 전’ 태그와 ‘실시간 연결 n/n’ 배지,
     장기 끊김·대기 적체 경고(요약 배지·상세 패널)를 함께 그립니다. */
  function renderPresence() {
    var live = 0;
    var known = 0;
    var staleCount = 0;
    var alertRows = [];
    var stuckNames = [];
    PRESENCE_ROOMS.forEach(function (roomKey) {
      var card = document.querySelector('.person[data-room="' + roomKey + '"]');
      if (!card) return;
      var status = presenceOf(roomKey);
      var pending = pendingOf(roomKey);
      var offline = status.level === "stale" || status.level === "none";
      var isStuck = pending > 0 && offline;
      var room = ROOM_MAP[roomKey];
      var name = presenceNameOf(roomKey);
      if (status.level === "live") live += 1;
      if (status.level !== "none") known += 1;
      if (status.level === "stale") staleCount += 1;
      if (isStuck) stuckNames.push(name + " " + pending + "건");
      if (status.level === "stale" || isStuck) {
        alertRows.push({ roomKey: roomKey, name: name, status: status, pending: pending, stuck: isStuck });
      }
      var dot = presenceDotOf(card);
      if (dot) {
        dot.setAttribute("data-presence", status.level);
        dot.title = status.title;
      }
      var tag = presenceTagOf(card);
      if (tag) {
        tag.setAttribute("data-presence", status.level);
        tag.setAttribute("data-stuck", isStuck ? "true" : "false");
        tag.textContent = presenceTagText(status, pending);
      }
      card.classList.toggle("is-stuck", isStuck);
      card.title = (room ? room.name + " · " : "") + status.title + (pending > 0 ? " · 대기 " + pending + "건" : "");
    });

    renderPresenceAlert(staleCount, alertRows, stuckNames);

    var pill = el("presence-pill");
    if (!pill) return;
    var total = PRESENCE_ROOMS.length;
    pill.setAttribute("data-presence", live ? "live" : known ? "recent" : "none");
    var text = el("presence-pill-text");
    if (text) text.textContent = "실시간 연결 " + live + "/" + total;
    pill.title = known
      ? "폴링 직원 " + total + "명 중 " + live + "명이 10분 이내에 확인했어요. 초록 10분 이내 · 노랑 30분 이내 · 회색 그 밖."
      : "폴링 직원의 확인 기록을 아직 받지 못했어요.";
  }

  /* v57 — 요약 경고 배지(⚠️ 끊김 N명 · 대기 적체: 심계장 1건)와 클릭 시 상세 알림 패널. */
  function renderPresenceAlert(staleCount, rows, stuckNames) {
    var badge = el("presence-alert");
    var panel = el("presence-alert-panel");
    var hasIssue = staleCount > 0 || rows.length > 0;
    if (badge) {
      var parts = [];
      if (staleCount > 0) parts.push("⚠️ 끊김 " + staleCount + "명");
      if (stuckNames.length) parts.push((parts.length ? " · " : "⚠️ ") + "대기 적체: " + stuckNames.join(", "));
      badge.hidden = !hasIssue;
      badge.setAttribute("data-level", hasIssue ? "warn" : "ok");
      badge.textContent = hasIssue ? parts.join("") : "";
      badge.title = hasIssue
        ? "장기 미접속 " + staleCount + "명 · 대기 적체 " + stuckNames.length + "명 — 누르면 해당 직원을 보여 줘요"
        : "끊김이나 대기 적체가 없어요";
      badge.setAttribute("aria-expanded", panel && !panel.hidden && hasIssue ? "true" : "false");
    }
    if (!panel) return;
    if (!hasIssue) {
      panel.hidden = true;
      panel.innerHTML = "";
      return;
    }
    panel.innerHTML =
      '<p class="presence-alert-head">접속·대기 적체 알림</p>' +
      '<div class="presence-alert-list">' +
      rows.map(function (item) {
        return (
          '<button type="button" class="presence-alert-item" data-alert-room="' + esc(item.roomKey) + '">' +
          "<b>" + esc(item.name) + "</b><span>" + esc(presenceAlertLabel(item)) + "</span></button>"
        );
      }).join("") +
      "</div>";
  }

  /* v57 — 알림 항목을 누르면 해당 직원 카드로 이동해 잠깐 강조한다. */
  function focusPersonCard(roomKey) {
    var card = document.querySelector('.person[data-room="' + roomKey + '"]');
    if (!card) return false;
    if (typeof card.scrollIntoView === "function") card.scrollIntoView({ block: "center", behavior: "smooth" });
    if (typeof card.focus === "function") card.focus();
    card.classList.add("is-alert-focus");
    window.setTimeout(function () {
      card.classList.remove("is-alert-focus");
    }, 1600);
    return true;
  }

  /* v55 — 직원 탭 운영규칙 '전체 펼치기 / 전체 접기' 토글(제1조~제10조 details.rule-fold 일괄 여닫기).
     모두 펼쳐져 있으면 라벨 '전체 접기' · aria-pressed="true", 하나라도 접혀 있으면 '전체 펼치기' · aria-pressed="false".
     개별 조항을 열고 닫아도 toggle 이벤트(또는 summary 클릭)로 버튼 라벨·상태를 맞춘다. */
  function initRuleToggle() {
    var button = el("org-rules-toggle");
    var box = el("org-rules");
    if (!button || !box) return;
    var folds = Array.prototype.slice.call(box.querySelectorAll("details.rule-fold"));
    function allOpen() {
      return folds.length > 0 && folds.every(function (detail) { return detail.open; });
    }
    function sync() {
      var open = allOpen();
      button.textContent = open ? "전체 접기" : "전체 펼치기";
      button.setAttribute("aria-pressed", open ? "true" : "false");
      button.setAttribute("data-state", open ? "expanded" : "collapsed");
      button.setAttribute("aria-label", open ? "운영규칙 제1조~제10조 전체 접기" : "운영규칙 제1조~제10조 전체 펼치기");
    }
    button.addEventListener("click", function () {
      var open = !allOpen();
      folds.forEach(function (detail) { detail.open = open; });
      sync();
    });
    folds.forEach(function (detail) {
      detail.addEventListener("toggle", sync);
    });
    // jsdom 처럼 summary 클릭에 toggle 이벤트를 보내지 않는 환경도 클릭 직후 상태를 맞춘다.
    box.addEventListener("click", function (event) {
      if (event.target && event.target.closest && event.target.closest("summary.rule-head")) {
        window.setTimeout(sync, 0);
      }
    });
    sync();
  }

  function setMembers(list, dept) {
    dept = dept || currentDept();
    var wanted = Array.isArray(list) ? list : [];
    var picked = deptMembers(dept)
      .filter(function (member) {
        return wanted.indexOf(member.source) !== -1;
      })
      .map(function (member) {
        return member.source;
      });
    if (picked.length < MIN_MEMBERS) return false;
    if (dept === "mgmt") {
      state.mgmtMembers = picked;
      writeJSON(STORE_KEYS.mgmtMembers, picked);
    } else if (dept === "creative") {
      state.creativeMembers = picked;
      writeJSON(STORE_KEYS.creativeMembers, picked);
    } else if (dept === "all") {
      state.allMembers = picked;
      writeJSON(STORE_KEYS.allMembers, picked);
    } else {
      state.members = picked;
      writeJSON(STORE_KEYS.members, picked);
    }
    if (turnChoices().indexOf(state.rounds) === -1) state.rounds = DEFAULT_ROUNDS;
    syncSheet();
    renderComposerChips();
    return true;
  }

  function toggleMember(source) {
    // 참여 AI는 그 부서 인원 중 2명 이상 고를 수 있다(영업부 6명·경영지원부 2명).
    var dept = currentDept();
    var next = deptSelection(dept).slice();
    var index = next.indexOf(source);
    if (index === -1) next.push(source);
    else next.splice(index, 1);
    if (!setMembers(next, dept)) {
      el("member-note").textContent = "회의는 두 명 이상 참여해야 해요.";
    }
  }

  function setRounds(value) {
    var number = Number(value);
    state.rounds = turnChoices().indexOf(number) !== -1 ? number : DEFAULT_ROUNDS;
    try {
      sessionStorage.setItem(STORE_KEYS.rounds, String(state.rounds));
    } catch (error) {
      /* ignore */
    }
    syncSheet();
    renderComposerChips();
  }

  /* ------------------------------------------------------------------- 시트 */
  function showSheet(id) {
    el("sheet-backdrop").hidden = false;
    el(id).hidden = false;
  }

  function closeSheets() {
    el("sheet-backdrop").hidden = true;
    ["mode-sheet", "menu-sheet", "picker-sheet"].forEach(function (id) {
      el(id).hidden = true;
    });
  }

  function openRoomMenu() {
    var room = ROOM_MAP[state.roomKey];
    if (!room) return;
    var bits = [];
    if (room.members) bits.push(room.members + "명");
    if (room.role) bits.push(room.role);
    bits.push(roomItems(room.key).length + "개 대화");
    el("menu-room-info").textContent = room.name + " · " + bits.join(" · ");
    showSheet("menu-sheet");
  }

  function renderPicker() {
    el("picker-list").innerHTML = ROOMS.map(function (room) {
      var now = room.key === state.roomKey ? '<span class="room-now">지금</span>' : "";
      return (
        '<button type="button" class="menu-item" data-pick="' + esc(room.key) + '">' +
        (room.emoji || "🏢") + " " + esc(room.name) + now + "</button>"
      );
    }).join("");
  }

  /* ------------------------------------------------------------------- 전송 */
  function showRoomError(message) {
    var node = el("room-error");
    node.hidden = false;
    node.textContent = message;
  }

  function autoGrow(textarea) {
    textarea.style.height = "auto";
    textarea.style.height = Math.min(textarea.scrollHeight, 108) + "px";
  }

  function sendChat() {
    var room = ROOM_MAP[state.roomKey];
    if (!room) return;
    var input = el("chat-input");
    var text = input.value.trim();
    var attachments = state.attachments.slice();
    if (!text && !attachments.length) {
      input.focus();
      return;
    }
    // v58: 전송 중 Enter 연타·중복 클릭으로 같은 메시지가 두 번 나가지 않게 막는다.
    if (state.sending) return;
    // 사진만 보낼 때는 무엇을 해 달라는지 한 줄로 붙여 보낸다(서버는 빈 메시지를 받지 않는다).
    var outgoingText = text || ATTACH_ONLY_TEXT;
    var button = el("chat-send");
    state.sending = true;
    button.disabled = true;
    el("attach-btn").disabled = true;
    el("room-error").hidden = true;

    var body;
    var dept = deptOf(room);
    if (room.kind === "dm") {
      body = { message: outgoingText, meeting_turns: 1, source: room.source, room: room.room || dept };
    } else {
      var outgoing = withPrefix(room, outgoingText);
      if (state.mode === "meeting") {
        body = {
          message: outgoing,
          meeting_turns: meetingTurns(state.rounds),
          topic: firstLine(outgoing),
          participants: selectedMembers(dept),
          room: dept,
        };
        if (isUnlimited(state.rounds)) body.unlimited = true;
      } else {
        // v58: 옵션 키(data-target="web")가 아니라 실제 소스(TARGETS[key].source)를 보낸다 — 김대리는 agent-room.
        var target = TARGETS[currentTargetKey()] || TARGETS.web;
        body = { message: outgoing, meeting_turns: 1, source: target.source, room: dept };
      }
    }
    if (attachments.length) {
      body.attachments = attachments.map(function (attachment) {
        return {
          name: attachment.name,
          mime_type: attachment.mime_type,
          data_b64: attachment.data_b64,
        };
      });
    }

    api("/api/muse-chat/send", { method: "POST", body: body, timeoutMs: SEND_TIMEOUT_MS })
      .then(function (response) {
        rememberThumbs(response, attachments);
        input.value = "";
        autoGrow(input);
        state.attachments = [];
        renderAttachChips();
        state.chatNeedsBottom = true;
        return syncChat();
      })
      .then(function () {
        scrollRoomBottom();
      })
      .catch(function (error) {
        if (error.status === 401) return;
        showRoomError(error.message);
      })
      .then(function () {
        state.sending = false;
        button.disabled = false;
        el("attach-btn").disabled = false;
      });
  }

  /* ------------------------------------------------------------- 피드 동기화 */
  function feedSignature(items) {
    return items
      .map(function (item) {
        return item.id + ":" + item.status + ":" + (item.reply ? 1 : 0) + ":" + (item.reply_required === false ? 0 : 1);
      })
      .join("|");
  }

  function syncChat() {
    if (!state.session) return Promise.resolve();
    // v58: 요청이 겹치지 않게 한다 — 진행 중이면 완료 후 한 번 더 동기화한다.
    if (state.syncingChat) {
      state.syncQueued = true;
      return state.syncingChat;
    }
    state.syncingChat = api("/api/agent-chat/feed?limit=100")
      .then(function (data) {
        var items = (data.items || []).slice().sort(function (a, b) {
          return new Date(a.created_at) - new Date(b.created_at);
        });
        state.items = items;
        el("room-error").hidden = true;
        var signature = feedSignature(items);
        if (signature !== state.signature) {
          state.signature = signature;
          renderRooms();
          renderGlobalCounts();
          if (state.roomKey) {
            syncRoomHeader();
            renderNotice();
            renderRoom(state.chatNeedsBottom);
          }
        }
        var toAck = items
          .filter(function (item) {
            return item.status === "done" && item.reply && item.acked !== true;
          })
          .map(function (item) {
            return item.id;
          });
        if (toAck.length) {
          api("/api/muse-chat/ack", { method: "POST", body: { ids: toAck } }).catch(function () {
            /* 확인 처리 실패는 화면을 막지 않는다 */
          });
        }
      })
      .catch(function (error) {
        if (error.status === 401) return;
        if (state.roomKey) showRoomError(error.message);
      })
      .then(function () {
        state.syncingChat = null;
        if (state.syncQueued) {
          state.syncQueued = false;
          return syncChat();
        }
      });
    return state.syncingChat;
  }

  function startPolling() {
    stopPolling();
    state.polling = setInterval(function () {
      if (document.hidden) return;
      syncChat();
      // v1.4.17: 연결 상태 점도 같은 주기로 새로 고칩니다(묵은 점이 남지 않게).
      loadStaffStatus();
    }, CHAT_POLL_MS);
  }

  function stopPolling() {
    if (state.polling) clearInterval(state.polling);
    state.polling = null;
  }

  /* -------------------------------------------------------------- 대화 숨기기 */
  function tidyRoom() {
    var room = ROOM_MAP[state.roomKey];
    if (!room) return;
    roomItems(room.key).forEach(function (item) {
      state.hidden.add(item.id);
    });
    writeJSON(STORE_KEYS.hidden, Array.from(state.hidden));
    state.signature = "";
    closeSheets();
    renderRoom(false);
    renderRooms();
    renderGlobalCounts();
    el("hidden-count").textContent = state.hidden.size + "건";
  }

  function restoreHidden() {
    state.hidden.clear();
    removeKey(STORE_KEYS.hidden);
    state.signature = "";
    closeSheets();
    renderRoom(state.chatNeedsBottom);
    renderRooms();
    renderGlobalCounts();
    el("hidden-count").textContent = "0건";
  }

  /* ------------------------------------------------------------------- 시작 */
  function enterApp() {
    el("login-screen").hidden = true;
    el("app-screen").hidden = false;
    var email = (state.session && state.session.email) || "";
    el("who-email").textContent = email;
    el("me-email").textContent = email || "내 프로필";
    el("relay-host").textContent = RELAY.replace(/^https?:\/\//, "") || "—";

    var savedHidden = readJSON(STORE_KEYS.hidden);
    state.hidden = new Set(Array.isArray(savedHidden) ? savedHidden : []);
    var savedNotices = readJSON(STORE_KEYS.notice);
    state.closedNotices = new Set(Array.isArray(savedNotices) ? savedNotices : []);
    var savedMembers = readJSON(STORE_KEYS.members);
    // 현대리 합류 전(3인 전원) 저장값은 4인 기본값으로 올린다. 직접 고른 값은 그대로 둔다.
    if (Array.isArray(savedMembers) && savedMembers.length === 3 && savedMembers.indexOf("gemini") === -1) {
      var oldDefault = ["pickle", "agent-room", "manus"];
      var isOldDefault = savedMembers.every(function (source) {
        return oldDefault.indexOf(source) !== -1;
      });
      if (isOldDefault) savedMembers = DEFAULT_MEMBERS.slice();
    }
    state.members = Array.isArray(savedMembers) && savedMembers.length >= 2
      ? MEMBERS.filter(function (member) {
          return savedMembers.indexOf(member.source) !== -1;
        }).map(function (member) {
          return member.source;
        })
      : DEFAULT_MEMBERS.slice();
    if (state.members.length < 2) state.members = DEFAULT_MEMBERS.slice();
    var savedMgmt = readJSON(STORE_KEYS.mgmtMembers);
    state.mgmtMembers = Array.isArray(savedMgmt) && savedMgmt.length >= 2
      ? MGMT_MEMBERS.filter(function (member) {
          return savedMgmt.indexOf(member.source) !== -1;
        }).map(function (member) {
          return member.source;
        })
      : DEFAULT_MGMT_MEMBERS.slice();
    if (state.mgmtMembers.length < 2) state.mgmtMembers = DEFAULT_MGMT_MEMBERS.slice();
    var savedCreative = readJSON(STORE_KEYS.creativeMembers);
    // creative2 합류 전(심계장·최계장 2인 기본) 저장값은 3인 기본값으로 올린다. 직접 고른 값은 그대로 둔다.
    if (Array.isArray(savedCreative) && savedCreative.length === 2 && savedCreative.indexOf("creative2") === -1) {
      var oldCreativeDefault = ["creative", "system"];
      var isOldCreativeDefault = savedCreative.every(function (source) {
        return oldCreativeDefault.indexOf(source) !== -1;
      });
      if (isOldCreativeDefault) savedCreative = DEFAULT_CREATIVE_MEMBERS.slice();
    }
    // v60: creative3 합류 전(심계장·마사원·최계장 3인 기본) 저장값은 4인 기본값으로 올린다. 직접 고른 값은 그대로 둔다.
    if (Array.isArray(savedCreative) && savedCreative.length === 3 && savedCreative.indexOf("creative3") === -1) {
      var oldCreativeDefault3 = ["creative", "creative2", "system"];
      var isOldCreativeDefault3 = savedCreative.every(function (source) {
        return oldCreativeDefault3.indexOf(source) !== -1;
      });
      if (isOldCreativeDefault3) savedCreative = DEFAULT_CREATIVE_MEMBERS.slice();
    }
    state.creativeMembers = Array.isArray(savedCreative) && savedCreative.length >= 2
      ? CREATIVE_MEMBERS.filter(function (member) {
          return savedCreative.indexOf(member.source) !== -1;
        }).map(function (member) {
          return member.source;
        })
      : DEFAULT_CREATIVE_MEMBERS.slice();
    if (state.creativeMembers.length < 2) state.creativeMembers = DEFAULT_CREATIVE_MEMBERS.slice();
    // v53: 전직원 방(all) 참여자 — 저장값이 있으면 전 직원 13인 안에서 복원한다.
    var savedAll = readJSON(STORE_KEYS.allMembers);
    state.allMembers = Array.isArray(savedAll) && savedAll.length >= 2
      ? ALL_MEMBERS.filter(function (member) {
          return savedAll.indexOf(member.source) !== -1;
        }).map(function (member) {
          return member.source;
        })
      : DEFAULT_ALL_MEMBERS.slice();
    if (state.allMembers.length < 2) state.allMembers = DEFAULT_ALL_MEMBERS.slice();
    var savedRoundsRaw = sessionStorage.getItem(STORE_KEYS.rounds);
    var savedRounds = savedRoundsRaw === null || savedRoundsRaw === "" ? NaN : Number(savedRoundsRaw);
    state.rounds = turnChoices().indexOf(savedRounds) !== -1 ? savedRounds : DEFAULT_ROUNDS;
    var savedMode = sessionStorage.getItem(STORE_KEYS.mode);
    state.mode = savedMode === "meeting" ? "meeting" : "once";
    var savedTarget = sessionStorage.getItem(STORE_KEYS.target);
    state.target = TARGETS[savedTarget] ? savedTarget : "web";
    var savedMgmtTarget = sessionStorage.getItem(STORE_KEYS.mgmtTarget);
    state.mgmtTarget = TARGETS[savedMgmtTarget] ? savedMgmtTarget : "finance";
    var savedCreativeTarget = sessionStorage.getItem(STORE_KEYS.creativeTarget);
    state.creativeTarget = TARGETS[savedCreativeTarget] ? savedCreativeTarget : "creative";
    var savedAllTarget = sessionStorage.getItem(STORE_KEYS.allTarget);
    state.allTarget = TARGETS[savedAllTarget] ? savedAllTarget : "pickle";

    loadStaffStatus();
    setView("chat");
    renderAll();
    el("hidden-count").textContent = state.hidden.size + "건";
    syncSheet();
    startPolling();
    syncChat();
  }

  function bindEvents() {
    /* 탭 바 */
    Array.prototype.forEach.call(document.querySelectorAll(".tab"), function (button) {
      button.addEventListener("click", function () {
        setView(button.getAttribute("data-tab"));
      });
    });

    /* 목록 */
    el("room-list").addEventListener("click", function (event) {
      var row = event.target.closest(".room-row");
      if (row) openRoom(row.getAttribute("data-room"));
    });

    el("search-btn").addEventListener("click", function () {
      var row = el("search-row");
      row.hidden = !row.hidden;
      if (!row.hidden) el("search-input").focus();
      else {
        el("search-input").value = "";
        state.search = "";
        renderRooms();
      }
    });
    el("search-input").addEventListener("input", function (event) {
      state.search = event.target.value;
      renderRooms();
    });
    el("new-chat-btn").addEventListener("click", function () {
      setView("org");
    });
    el("settings-btn").addEventListener("click", function () {
      setView("settings");
    });
    el("org-chat-btn").addEventListener("click", function () {
      setView("chat");
    });
    initRuleToggle();

    Array.prototype.forEach.call(document.querySelectorAll("#list-chips .chip[data-filter]"), function (chip) {
      chip.addEventListener("click", function () {
        state.filter = chip.getAttribute("data-filter");
        Array.prototype.forEach.call(document.querySelectorAll("#list-chips .chip[data-filter]"), function (other) {
          other.classList.toggle("is-on", other === chip);
        });
        renderRooms();
      });
    });
    el("chip-plus").addEventListener("click", function () {
      renderPicker();
      showSheet("picker-sheet");
    });

    /* v57: 장기 미접속·대기 적체 요약 경고 배지 ↔ 상세 알림 패널 */
    var presenceAlert = el("presence-alert");
    if (presenceAlert) {
      presenceAlert.addEventListener("click", function () {
        var panel = el("presence-alert-panel");
        if (!panel) return;
        var open = panel.hidden;
        panel.hidden = !open;
        presenceAlert.setAttribute("aria-expanded", open ? "true" : "false");
        if (open && typeof panel.scrollIntoView === "function") panel.scrollIntoView({ block: "nearest" });
      });
    }
    var presenceAlertPanel = el("presence-alert-panel");
    if (presenceAlertPanel) {
      presenceAlertPanel.addEventListener("click", function (event) {
        var row = event.target && event.target.closest ? event.target.closest("[data-alert-room]") : null;
        if (!row) return;
        focusPersonCard(row.getAttribute("data-alert-room"));
      });
    }

    /* 직원/사업부 */
    document.querySelectorAll("[data-room]").forEach(function (node) {
      if (node.classList.contains("room-row")) return;
      node.addEventListener("click", function () {
        openRoom(node.getAttribute("data-room"));
      });
    });
    el("me-card").addEventListener("click", function () {
      setView("settings");
    });

    /* 채팅방 */
    el("room-back").addEventListener("click", function () {
      closeRoom(false);
    });
    el("room-refresh").addEventListener("click", function () {
      var button = el("room-refresh");
      button.classList.add("is-spinning");
      syncChat().then(function () {
        setTimeout(function () {
          button.classList.remove("is-spinning");
        }, 350);
      });
    });
    el("room-menu").addEventListener("click", openRoomMenu);
    el("notice-close").addEventListener("click", function () {
      if (!state.roomKey) return;
      state.closedNotices.add(state.roomKey);
      writeJSON(STORE_KEYS.notice, Array.from(state.closedNotices));
      el("room-notice").hidden = true;
    });
    el("chat-log").addEventListener("scroll", function () {
      updateScrollButton();
    });
    el("scroll-bottom").addEventListener("click", scrollRoomBottom);

    el("chat-send").addEventListener("click", sendChat);
    /* 첨부(v2.1): 📎 버튼 → 파일 선택, 선택한 파일은 입력창 위 칩으로 보인다. */
    el("attach-btn").addEventListener("click", function () {
      el("attach-input").click();
    });
    el("attach-input").addEventListener("change", function (event) {
      addFiles(event.target.files);
    });
    el("attach-chips").addEventListener("click", function (event) {
      var remove = event.target.closest("[data-att-del]");
      if (!remove) return;
      var index = Number(remove.getAttribute("data-att-del"));
      if (isNaN(index)) return;
      state.attachments.splice(index, 1);
      renderAttachChips();
    });
    el("plus-btn").addEventListener("click", function () {
      syncSheet();
      showSheet("mode-sheet");
    });
    el("composer-chips").addEventListener("click", function (event) {
      if (!event.target.closest(".mode-chip")) return;
      syncSheet();
      showSheet("mode-sheet");
    });
    el("chat-input").addEventListener("input", function (event) {
      autoGrow(event.target);
    });
    /* 회의 취소(v1.4.8): 회의 스레드 끝의 ‘🚫 회의 취소’ 버튼 */
    el("chat-log").addEventListener("click", function (event) {
      var button = event.target.closest("[data-cancel-meeting]");
      if (!button) return;
      cancelMeeting(button);
    });
    el("chat-input").addEventListener("keydown", function (event) {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        sendChat();
      }
    });

    /* 시트 */
    el("sheet-backdrop").addEventListener("click", closeSheets);
    document.querySelectorAll("[data-close-sheet]").forEach(function (node) {
      node.addEventListener("click", closeSheets);
    });

    el("mode-once").addEventListener("click", function () {
      if (this.disabled) return;
      setMode("once");
    });
    el("mode-meeting").addEventListener("click", function () {
      if (this.disabled) return;
      setMode("meeting");
    });
    el("target-row").addEventListener("click", function (event) {
      var opt = event.target.closest(".opt");
      if (!opt) return;
      setTarget(opt.getAttribute("data-target"));
    });
    el("member-row").addEventListener("click", function (event) {
      var opt = event.target.closest(".opt");
      if (!opt) return;
      toggleMember(opt.getAttribute("data-member"));
    });
    el("turn-row").addEventListener("click", function (event) {
      var opt = event.target.closest(".opt");
      if (!opt) return;
      setRounds(opt.getAttribute("data-rounds"));
    });

    el("menu-refresh").addEventListener("click", function () {
      closeSheets();
      syncChat();
    });
    el("menu-tidy").addEventListener("click", tidyRoom);
    el("menu-restore").addEventListener("click", restoreHidden);
    el("menu-settings").addEventListener("click", function () {
      closeSheets();
      closeRoom(false);
      setView("settings");
    });
    el("menu-close-room").addEventListener("click", function () {
      closeRoom(false);
    });
    el("picker-list").addEventListener("click", function (event) {
      var item = event.target.closest("[data-pick]");
      if (!item) return;
      openRoom(item.getAttribute("data-pick"));
    });

    /* 설정 */
    el("logout-btn").addEventListener("click", function () {
      signOut("");
    });
    el("restore-all-btn").addEventListener("click", restoreHidden);

    document.addEventListener("visibilitychange", function () {
      if (document.hidden) return;
      syncChat();
      loadStaffStatus();
    });
    document.addEventListener("keydown", function (event) {
      if (event.key !== "Escape") return;
      if (!el("mode-sheet").hidden || !el("menu-sheet").hidden || !el("picker-sheet").hidden) {
        closeSheets();
        return;
      }
      if (state.roomKey) closeRoom(false);
    });
  }

  document.addEventListener("DOMContentLoaded", function () {
    bindEvents();
    state.session = loadSession();
    if (state.session) enterApp();
    else {
      var notice = null;
      try {
        notice = sessionStorage.getItem("aiOffice.loginNotice");
        if (notice) sessionStorage.removeItem("aiOffice.loginNotice");
      } catch (error) {
        /* ignore */
      }
      el("login-screen").hidden = false;
      if (notice) showLoginError(notice);
      initLogin();
    }
  });
})();
