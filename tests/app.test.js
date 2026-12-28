/* ai-office-web DOM 테스트 — 실제 index.html + js/app.js 를 jsdom 에서 실행하고 fetch 만 스텁한다.
 *
 * 실행:  cd tests && npm install && npm test
 * (Node 18+ / jsdom 24. 브라우저·서버 없이 화면 동작을 그대로 검증한다.)
 */
"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");

const ROOT = path.resolve(__dirname, "..");
const INDEX = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const CONFIG = fs.readFileSync(path.join(ROOT, "js", "config.js"), "utf8");
const APP = fs.readFileSync(path.join(ROOT, "js", "app.js"), "utf8");
const CSS = fs.readFileSync(path.join(ROOT, "css", "style.css"), "utf8");
const README = fs.readFileSync(path.join(ROOT, "README.md"), "utf8");

const BASE = "https://ai-office-relay-mu.vercel.app";
// 상대 시각 기준은 실행 시각(Date.now)이다 — 연결 점(live/stale) 검사가 실행 날짜와 무관하게 맞도록.
const AT = Date.now();

function ago(seconds) {
  return new Date(AT - seconds * 1000).toISOString();
}

function healthz(over) {
  return Object.assign(
    {
      ok: true,
      version: "1.4.24",
      gemini_active: true,
      finance_active: true,
      hr_active: true,
      marketing_pending: 0,
      asset_pending: 0,
      system_pending: 0,
      creative_pending: 0,
      creative_auto: false,
      creative_via: "pickle-polling",
      creative2_pending: 0,
      creative2_auto: false,
      creative2_via: "muse-polling",
      creative3_pending: 0,
      creative3_auto: false,
      creative3_via: "pickle-polling",
      team1_pending: 0,
      team1_auto: false,
      team1_via: "muse-polling",
      contest_pending: 0,
      contest_auto: false,
      contest_via: "pickle-polling",
      source_last_seen: {},
      presence_fresh_seconds: 600,
      presence_recent_seconds: 1800,
      rooms: {
        sales: ["pickle", "agent-room", "gemini", "manus", "marketing", "system", "team1", "contest"],
        mgmt: ["finance", "hr", "system"],
        all: ["pickle", "agent-room", "gemini", "manus", "marketing", "system", "finance", "hr", "creative", "creative3", "creative2", "team1"],
        direct: ["asset"],
        creative: ["creative", "creative3", "creative2", "system"],
      },
    },
    over || {}
  );
}

function item(over) {
  return Object.assign(
    {
      id: "msg_test_" + Math.random().toString(36).slice(2),
      message: "",
      source: "creative",
      status: "done",
      reply: null,
      created_at: ago(120),
      replied_at: ago(60),
      acked: false,
      meeting_id: null,
      topic: "",
      turn_index: 1,
      max_turns: 1,
      turns_left: 0,
      unlimited: false,
      concluded: false,
      attachments: [],
      room: "creative",
    },
    over || {}
  );
}

function jsonResponse(payload, status) {
  const code = status || 200;
  return Promise.resolve({
    ok: code >= 200 && code < 300,
    status: code,
    json: () => Promise.resolve(payload),
  });
}

async function flush(rounds) {
  const n = rounds || 6;
  for (let i = 0; i < n; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

async function makeApp(options) {
  const opts = options || {};
  const calls = { send: [], feed: [], healthz: [], sendUrls: [], signals: [] };
  const errors = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on("jsdomError", (error) => errors.push(String((error && error.message) || error)));
  virtualConsole.on("error", (...args) => errors.push(args.map(String).join(" ")));

  const dom = new JSDOM(INDEX, {
    url: "https://dntjd1698-arch.github.io/ai-office-web/",
    runScripts: "outside-only",
    pretendToBeVisual: true,
    virtualConsole,
  });
  const { window } = dom;
  const feed = opts.feed || [];

  window.fetch = (url, init) => {
    const target = String(url);
    const req = init || {};
    if (req.signal) calls.signals.push(req.signal);
    let body = null;
    if (req.body) {
      try {
        body = JSON.parse(req.body);
      } catch (error) {
        body = req.body;
      }
    }
    if (target === BASE + "/healthz") {
      calls.healthz.push(1);
      return jsonResponse(opts.healthz || healthz());
    }
    const route = target.indexOf(BASE) === 0 ? target.slice(BASE.length) : target;
    if (route.indexOf("/api/agent-chat/feed") === 0) {
      calls.feed.push(1);
      return jsonResponse({ ok: true, items: typeof feed === "function" ? feed() : feed, count: feed.length });
    }
    if (route.indexOf("/api/muse-chat/send") === 0) {
      calls.send.push(body);
      calls.sendUrls.push(target);
      return jsonResponse({ ok: true, item: item({ message: body && body.message }), room: body && body.room });
    }
    if (route.indexOf("/api/muse-chat/ack") === 0) {
      return jsonResponse({ ok: true, acked: (body && body.ids) || [] });
    }
    return jsonResponse({ ok: true });
  };

  window.sessionStorage.setItem(
    "aiOffice.session",
    JSON.stringify({ token: "test-token", email: "ceo@younova.test" })
  );
  if (opts.session) {
    Object.keys(opts.session).forEach((key) => window.sessionStorage.setItem(key, opts.session[key]));
  }
  window.eval(CONFIG);
  window.eval(APP);
  // jsdom 은 현재 태스크가 끝나면 DOMContentLoaded 를 스스로 보낸다. 먼저 기다려 보고,
  // 아직 초기화되지 않았을 때만 직접 보낸다(이벤트 리스너가 두 번 묶이지 않게).
  await new Promise((resolve) => setTimeout(resolve, 0));
  if (!window.document.querySelector("#room-list .room-row")) {
    window.document.dispatchEvent(new window.Event("DOMContentLoaded"));
  }
  await flush();

  return { dom, window, doc: window.document, calls, errors };
}

function close(app) {
  try {
    app.window.close();
  } catch (error) {
    /* ignore */
  }
}

const results = [];
function test(name, fn) {
  results.push({ name, fn });
}
function assert(condition, message) {
  if (!condition) throw new Error(message);
}
function assertEqual(actual, expected, message) {
  if (actual !== expected) {
    throw new Error(message + " (기대: " + JSON.stringify(expected) + " / 실제: " + JSON.stringify(actual) + ")");
  }
}
function assertIncludes(haystack, needle, message) {
  if (String(haystack || "").indexOf(needle) === -1) {
    throw new Error(message + " (찾는 값: " + JSON.stringify(needle) + " / 실제: " + JSON.stringify(String(haystack).slice(0, 300)) + ")");
  }
}
function assertNotIncludes(haystack, needle, message) {
  if (String(haystack || "").indexOf(needle) !== -1) {
    throw new Error(message + " (없어야 할 값: " + JSON.stringify(needle) + ")");
  }
}

/* ------------------------------------------------------------------ 구조 테스트 */
/* v48 — 영업부 직원 목록 순서(백부장 → 박과장 → 현대리 → 김대리 → 이과장 → 차주임)와 박과장 배지 '영업1팀' */
/* v53 — 전직원 채팅방(all · 전직원 방) UI 추가 — app.js·style.css 캐시 버전 +1 */
/* v54 — 직원 탭 긴 설명 축약(ORGANIZATION 카드·부서 안내·직원 카드 소개) — app.js 캐시 버전 +1 */
/* v55 — 직원 탭 운영규칙 제1조~제10조 복원·신설 — style.css 캐시 버전 +1 (v39 → v40) */
/* v56 — 운영규칙 상단 '전체 펼치기 / 전체 접기' 토글 — app.js v55 · style.css v41 */
/* v57 — 장기 미접속·대기 적체 가시화(요약 경고 배지·상세 알림·formatAgo) — app.js v56 · style.css v42 */
/* v58 — 김대리 전송 소스(agent-room)·요청 타임아웃·중복 동기화 방지 — app.js v57 · style.css v42 */
/* v59 — 아바타 256×256 경량 썸네일 우선 사용(직원 탭 목록·카드·말풍선) — app.js v58 · style.css v42 */
/* v60 — 2026-12-27 역할 맞교대(심계장=크리에이티브 creative ↔ 최계장=시스템 system) — app.js v59 · style.css v43 */
/* v61 — 2026-12-28 신규 2인 반영(creative3 손사원 · contest 황사원) — app.js v60 · style.css v43 */
/* v62 — 2026-12-28 손사원(creative3)·황사원(contest) 확정 프로필 사진 반영 — app.js v61 · style.css v43 */
/* v63 — 2026-12-28 로그인 화면 로고 잘림 수정(.logo 가로 확장)·Google 버튼 흰 사각 배경(color-scheme: light) — app.js v61 · style.css v44 */
test("index.html 캐시 버전이 올라간다 (app.js v61 · style.css v44)", () => {
  assertIncludes(INDEX, 'js/app.js?v=61"', "app.js 캐시 버전이 v61 이 아닙니다");
  assertNotIncludes(INDEX, "js/app.js?v=60", "옛 app.js v60 캐시 버전이 남아 있습니다");
  assertIncludes(INDEX, 'css/style.css?v=44"', "style.css 캐시 버전이 v44 이 아닙니다");
  assertNotIncludes(INDEX, 'css/style.css?v=43"', "옛 style.css v43 캐시 버전이 남아 있습니다");
});

test("v57 — 직원 탭에 접속·적체 경고 배지·상세 패널과 CSS 스타일이 있다", () => {
  const view = orgViewHtml();
  assertIncludes(view, 'id="presence-alert"', "직원 탭에 요약 경고 배지(#presence-alert)가 없습니다");
  assertIncludes(view, 'id="presence-alert-panel"', "직원 탭에 상세 알림 패널(#presence-alert-panel)이 없습니다");
  assertIncludes(view, 'aria-controls="presence-alert-panel"', "경고 배지에 aria-controls 가 없습니다");
  assertIncludes(CSS, ".presence-alert", "style.css 에 .presence-alert 스타일이 없습니다");
  assertIncludes(CSS, ".presence-alert-panel", "style.css 에 .presence-alert-panel 스타일이 없습니다");
  assertIncludes(CSS, ".person.is-stuck", "style.css 에 .person.is-stuck 스타일이 없습니다");
  assertIncludes(APP, "function formatAgo", "js/app.js 에 formatAgo 헬퍼가 없습니다");
});

/* v54 — 직원 탭 긴 설명 축약: ORGANIZATION 카드 본문·부서별 안내·직원 카드 소개를 한 줄 소개로 정리 */
function orgViewHtml() {
  const start = INDEX.indexOf('id="view-org"');
  const end = INDEX.indexOf('id="view-settings"');
  assert(start !== -1 && end !== -1 && end > start, "직원 탭(view-org) 블록을 찾지 못했습니다");
  return INDEX.slice(start, end);
}

function plainText(html) {
  return String(html || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

test("직원 탭 ORGANIZATION 카드 본문이 한 줄 소개로 축약돼 있다", () => {
  const view = orgViewHtml();
  const hit = /<p class="org-desc">([\s\S]*?)<\/p>/.exec(view);
  assert(hit, "ORGANIZATION 카드 본문(org-desc)을 찾지 못했습니다");
  const text = plainText(hit[1]);
  assertEqual(
    text,
    "영업부 7인 · 경영지원부 6인 · 자산운용실 1인 체제로 운영되는 유노바 AI 조직입니다.",
    "ORGANIZATION 카드 본문이 한 줄 소개로 축약되지 않았습니다"
  );
  assert(text.length <= 60, "ORGANIZATION 카드 본문이 한 줄 소개로 보기엔 깁니다(" + text.length + "자)");
  ["07:30", "@choigyeonghui99", "하달형", "최종 의사결정은"].forEach((old) => {
    assertNotIncludes(text, old, "ORGANIZATION 카드 본문에 옛 장문이 남아 있습니다: " + old);
  });
});

test("부서별 섹션 안내(dept-note)가 역할 중심 한 줄로 축약돼 있다", () => {
  const view = orgViewHtml();
  const notes = [];
  const re = /<p class="dept-note">([\s\S]*?)<\/p>/g;
  let hit = re.exec(view);
  while (hit) {
    notes.push(plainText(hit[1]));
    hit = re.exec(view);
  }
  assertEqual(notes.length, 3, "부서 안내문이 3개(영업부·사장님 직속·경영지원부)가 아닙니다");
  assertEqual(
    notes[0],
    "백부장 총괄 아래 공모전·마케팅·영업·서포트를 담당하는 실행 본부",
    "영업부 안내문이 역할 중심 한 줄이 아닙니다"
  );
  assertIncludes(notes[1], "자산운용실", "사장님 직속 안내문에 자산운용실이 없습니다");
  assertIncludes(notes[1], "주식 투자 전담", "사장님 직속 안내문에 주식 투자 전담이 없습니다");
  assertEqual(
    notes[2],
    "재무·인사·시스템·크리에이티브팀을 담당하는 관리 지원 본부",
    "경영지원부 안내문이 역할 중심 한 줄이 아닙니다"
  );
  notes.forEach((note) => {
    assert(note.length <= 45, "부서 안내문이 한 줄 소개로 보기엔 깁니다(" + note.length + "자): " + note);
    assert(note.indexOf("\n") === -1, "부서 안내문에 줄바꿈이 있습니다");
  });
  ["총괄 백부장(2026-12-15 23:00부 진급)", "릴레이 `source: creative`", "규칙 제9조). 크리에이티브팀 심계장은"].forEach((old) => {
    assertNotIncludes(view, old, "부서 안내문에 옛 장문이 남아 있습니다: " + old);
  });
});

test("직원 카드 14인 소개(person-sub)가 모두 한 줄 이내로 축약돼 있다", () => {
  const view = orgViewHtml();
  const subs = [];
  const re = /<span class="person-sub">([\s\S]*?)<\/span>/g;
  let hit = re.exec(view);
  while (hit) {
    subs.push(plainText(hit[1]));
    hit = re.exec(view);
  }
  assertEqual(subs.length, 14, "직원 카드 소개(person-sub)가 14명이 아닙니다");
  subs.forEach((sub) => {
    assert(sub.length > 0, "빈 직원 카드 소개가 있습니다");
    assert(sub.length <= 28, "직원 카드 소개가 한 줄 이내로 축약되지 않았습니다(" + sub.length + "자): " + sub);
  });
  assertIncludes(view, '<span class="person-sub">영업부 총괄 · 실행·배포·승인</span>', "백부장 카드 소개가 축약본이 아닙니다");
  assertIncludes(view, '<span class="person-sub">영업1팀 담당 · 공모전·이벤트·경품</span>', "박과장 카드 소개가 축약본이 아닙니다");
  assertIncludes(view, '<span class="person-sub">시스템 개발·유지보수 · 장애 대응</span>', "최계장 카드 소개가 축약본이 아닙니다");
  assertIncludes(view, '<span class="person-sub">원화·AI 영상 컷 전담 · 단일 창구(하달형)</span>', "심계장 카드 소개가 축약본이 아닙니다");
  assertIncludes(view, '<span class="person-sub">심계장 팀장 직속 · 편집·후가공·TTS</span>', "마사원 카드 소개가 축약본이 아닙니다");
  assertIncludes(view, '<span class="person-sub">응모 담당 · 공모전·이벤트 응모 전담</span>', "황사원 카드 소개가 축약본이 아닙니다");
  assertIncludes(view, '<span class="person-sub">이미지·그래픽 제작 · LINE·OGQ·썸네일</span>', "손사원 카드 소개가 축약본이 아닙니다");
  const joined = subs.join(" | ");
  ["1팀 루틴 탐색", "ffmpeg", "전사 시스템 접근", "기프티콘", "신사업 제안", "6항목 교차검증", "매수 트리거"].forEach((old) => {
    assertNotIncludes(joined, old, "직원 카드 소개에 옛 장문이 남아 있습니다: " + old);
  });
});

/* v1.4.27 — 박과장 프로필 확정본(1024×1024 JPEG) 교체와 캐시 무효화 */
test("박과장 프로필 사진 캐시 버스터가 올라간다 (team1.jpg?v=5)", () => {
  const cards = INDEX.split("assets/avatars/team1.jpg");
  assert(cards.length > 1, "index.html 에 team1.jpg 참조가 없습니다");
  for (let i = 1; i < cards.length; i += 1) {
    assert(
      cards[i].indexOf('?v=5"') === 0,
      "index.html 의 team1.jpg 캐시 버스터가 ?v=5 가 아닙니다: " + JSON.stringify(cards[i].slice(0, 20))
    );
  }
  assertIncludes(APP, 'var TEAM1_AVATAR_VER = "?v=5"', "app.js 의 team1.jpg 캐시 버스터(TEAM1_AVATAR_VER)가 ?v=5 가 아닙니다");
  assertIncludes(APP, '"team1.jpg" + TEAM1_AVATAR_VER', "app.js 가 team1.jpg 에 TEAM1_AVATAR_VER 를 붙이지 않습니다");
});

function jpegSize(buf) {
  if (buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let i = 2;
  while (i + 8 < buf.length) {
    if (buf[i] !== 0xff) return null;
    const marker = buf[i + 1];
    const length = buf.readUInt16BE(i + 2);
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    i += 2 + length;
  }
  return null;
}

test("박과장 프로필 사진(assets/avatars/team1.jpg)이 1024×1024 JPEG 다", () => {
  const buf = fs.readFileSync(path.join(ROOT, "assets", "avatars", "team1.jpg"));
  assert(buf[0] === 0xff && buf[1] === 0xd8, "team1.jpg 가 JPEG(SOI FFD8) 가 아닙니다");
  const size = jpegSize(buf);
  assert(size, "team1.jpg 에서 SOF(해상도) 를 읽지 못했습니다");
  assertEqual(size.width + "x" + size.height, "1024x1024", "team1.jpg 해상도가 1024×1024 가 아닙니다");
});

function personCard(roomKey) {
  const at = INDEX.indexOf('data-room="' + roomKey + '"');
  assert(at !== -1, '직원 카드가 data-room="' + roomKey + '" 버튼이 아닙니다');
  return INDEX.slice(INDEX.lastIndexOf("<button", at), INDEX.indexOf("</button>", at) + 9);
}

test("직원 화면 — 박과장 카드가 영업1팀 배지, 백부장 카드가 영업부 총괄이다", () => {
  const card = personCard("team1");
  assertIncludes(card, "박과장", "카드 이름이 박과장이 아닙니다");
  assertIncludes(card, 'team-chip t1">영업1팀<', "박과장 카드 배지가 '영업1팀'이 아닙니다");
  assertNotIncludes(card, 'team-chip t1">영업1팀 담당<', "박과장 카드 배지에 '담당' 표기가 남아 있습니다");
  assertIncludes(card, "영업1팀 담당 · 공모전·이벤트·경품", "박과장 카드 부제가 한 줄 소개(영업1팀 담당 · 공모전·이벤트·경품)가 아닙니다");
  assertIncludes(card, 'aria-label="박과장 · 영업1팀 담당 ·', "박과장 카드 aria-label 에 영업1팀 담당이 없습니다");
  assertNotIncludes(card, "영업1팀 전담", "박과장 카드에 옛 영업1팀 전담 표기가 남아 있습니다");
  assertNotIncludes(card, "영업1팀 팀원", "박과장 카드에 옛 영업1팀 팀원 표기가 남아 있습니다");
  assertIncludes(card, "박대철", "박과장 카드에 본명(박대철 과장)이 없습니다");
  assertIncludes(card, "연결 완료", "박과장 카드에 릴레이 연결 완료 표시가 없습니다");
  assertIncludes(INDEX, 'id="team1-via"', "박과장 카드에 폴링 방식 태그(#team1-via)가 없습니다");
  assertIncludes(INDEX, 'id="team1-pending"', "박과장 카드에 대기 건수 태그(#team1-pending)가 없습니다");
  const pickleCard = personCard("pickle");
  assertIncludes(pickleCard, "영업부 총괄", "백부장 카드에 영업부 총괄 표시가 없습니다");
  assertNotIncludes(pickleCard, "겸직", "백부장 카드에 겸직 표시가 남아 있습니다");
  assertIncludes(INDEX, "2본부 9팀 14인", "신규 2인 반영 인원(2본부 9팀 14인)이 아닙니다");
});

/* v48 — 영업부 직원 목록 확정 순서: 백부장 → 박과장 → 현대리 → 김대리 → 이과장 → 차주임 */
const SALES_STAFF_ORDER = ["pickle", "team1", "gemini", "muse", "marketing", "manus"];

function htmlBlock(text, startNeedle) {
  const start = text.indexOf(startNeedle);
  assert(start !== -1, "화면에서 " + startNeedle + " 를 찾지 못했습니다");
  const end = text.indexOf("</div>", start);
  assert(end !== -1, startNeedle + " 블록의 끝을 찾지 못했습니다");
  return text.slice(start, end);
}

function attrsInOrder(block, attr, allowed) {
  const re = new RegExp(attr + '="([^"]+)"', "g");
  const found = [];
  let hit = re.exec(block);
  while (hit) {
    if (allowed.indexOf(hit[1]) !== -1) found.push(hit[1]);
    hit = re.exec(block);
  }
  return found;
}

test("직원 목록 카드 순서가 백부장 → 박과장 → 현대리 → 김대리 → 이과장 → 차주임 이다", () => {
  const block = htmlBlock(INDEX, 'id="people-list"');
  assertEqual(
    attrsInOrder(block, "data-room", SALES_STAFF_ORDER).join(","),
    SALES_STAFF_ORDER.join(","),
    "직원 목록 카드 순서가 확정 순서가 아닙니다"
  );
});

test("대상 AI 옵션도 직원 확정 순서를 따른다 (백부장 → 박과장 → 현대리 → 김대리 → 이과장 → 차주임)", () => {
  const block = htmlBlock(INDEX, 'id="target-row"');
  const expected = ["pickle", "team1", "gemini", "web", "marketing", "manus"];
  assertEqual(
    attrsInOrder(block, "data-target", expected).join(","),
    expected.join(","),
    "대상 AI 옵션 순서가 확정 순서가 아닙니다"
  );
  assertIncludes(block, 'class="opt is-on" data-target="web"', "김대리 대상 옵션이 기본 선택이 아닙니다");
});

test("박과장 배지 칩은 형제 카드와 같은 형식으로 '영업1팀'만 적는다", () => {
  const card = personCard("team1");
  assertIncludes(card, 'team-chip t1">영업1팀<', "박과장 배지 칩이 '영업1팀'이 아닙니다");
  assertNotIncludes(card, 'team-chip t1">영업1팀 담당<', "박과장 배지에 '담당'이 남아 있습니다");
  assertIncludes(INDEX, 'team-chip t2">영업2팀<', "현대리 배지 형식이 달라졌습니다");
  assertIncludes(INDEX, 'team-chip t3">영업3팀<', "김대리 배지 형식이 달라졌습니다");
});

test("방 목록의 영업부 1:1 방도 직원 확정 순서로 보인다", async () => {
  const app = await makeApp();
  try {
    const rows = Array.from(app.doc.querySelectorAll("#room-list .room-row")).map((row) =>
      row.getAttribute("data-room")
    );
    const salesDm = rows.filter((key) => SALES_STAFF_ORDER.indexOf(key) !== -1);
    assertEqual(salesDm.join(","), SALES_STAFF_ORDER.join(","), "방 목록 1:1 방 순서가 확정 순서가 아닙니다: " + rows.join(","));
  } finally {
    close(app);
  }
});

/* v48 범위 고정 — 직원 목록 표시 순서만 바꾸고, 회의 발화 순서(기본 4인)는 그대로 둔다. */
test("회의 발화 순서는 그대로다 — 기본 4인 백부장 → 김대리 → 현대리 → 차주임", () => {
  assertIncludes(
    INDEX,
    "백부장 → 김대리 → 현대리 → 차주임 순서로 답해요",
    "회의 참여자 안내문의 발화 순서가 바뀌었습니다"
  );
  const membersBlock = APP.slice(APP.indexOf("var MEMBERS = ["), APP.indexOf("];", APP.indexOf("var MEMBERS = [")));
  assert(membersBlock.length > 0, "app.js MEMBERS 배열을 찾지 못했습니다");
  const order = [
    'source: "pickle", label: "백부장"',
    'source: "agent-room", label: "김대리"',
    'source: "gemini", label: "현대리"',
    'source: "manus", label: "차주임"',
  ];
  let prev = -1;
  order.forEach((needle) => {
    const at = membersBlock.indexOf(needle);
    assert(at !== -1, "app.js MEMBERS 배열에서 " + needle + " 를 찾지 못했습니다");
    assert(at > prev, "app.js MEMBERS 배열의 발화 순서가 바뀌었습니다: " + needle);
    prev = at;
  });
});

/* v46 — 겸직 표기는 화면(index.html)·스크립트(app.js)에서 모두 해제한다.
   README 는 인사 기록으로 '겸직 해제' 사실만 남기고 역할 표기는 영업부 총괄·영업1팀 담당(v47)으로 쓴다. */
test("겸직 표기가 화면·스크립트에서 모두 해제됐다", () => {
  assertNotIncludes(INDEX, "겸직", "index.html 에 '겸직' 표기가 남아 있습니다");
  assertNotIncludes(APP, "겸직", "app.js 에 '겸직' 표기가 남아 있습니다");
  assertIncludes(README, "겸직 해제", "README 인사 기록에 백부장 영업1팀 겸직 해제가 없습니다");
  assertNotIncludes(README, "영업1팀장 겸직", "README 에 옛 '영업1팀장 겸직' 표기가 남아 있습니다");
  assertNotIncludes(README, "백부장(겸직)", "README 에 옛 '백부장(겸직)' 표기가 남아 있습니다");
});

test("백부장은 영업부 총괄, 박과장은 영업1팀 담당으로 방·안내문에 적힌다", () => {
  assertIncludes(INDEX, "영업부 총괄", "index.html 에 백부장 영업부 총괄 표기가 없습니다");
  assertIncludes(INDEX, "영업1팀 담당", "index.html 에 박과장 영업1팀 담당 표기가 없습니다");
  assertIncludes(APP, "영업부 총괄", "app.js 에 백부장 영업부 총괄 표기가 없습니다");
  assertIncludes(APP, "영업1팀 담당", "app.js 에 박과장 영업1팀 담당 표기가 없습니다");
  assertIncludes(README, "영업부 총괄", "README 에 백부장 영업부 총괄 표기가 없습니다");
  assertIncludes(README, "영업1팀 담당", "README 에 박과장 영업1팀 담당 표기가 없습니다");
  assertIncludes(README, "담당 박과장", "README 조직도 설명에 담당 박과장 표기가 없습니다");
  assertIncludes(APP, "영업1팀은 박과장 담당", "app.js 백부장 역할에 영업1팀은 박과장 담당 표기가 없습니다");
});

/* v47 — 박과장(team1) 역할 표기는 '영업1팀 담당' 하나로 통일한다. 옛 '영업1팀 전담'/'영업1팀 팀원'은 금지. */
test("옛 역할 표기 '영업1팀 전담'·'영업1팀 팀원'이 화면·스크립트·README 에 남아 있지 않다", () => {
  [INDEX, APP, README].forEach((text) => {
    assertNotIncludes(text, "영업1팀 전담", "옛 '영업1팀 전담' 표기가 남아 있습니다");
    assertNotIncludes(text, "영업1팀 팀원", "옛 '영업1팀 팀원' 표기가 남아 있습니다");
  });
  assertNotIncludes(INDEX, "영업1팀은 박과장 전담", "index.html 에 '영업1팀은 박과장 전담' 표기가 남아 있습니다");
  assertNotIncludes(INDEX, "영업1팀은 박과장(박대철 과장 · source team1)이 전담", "index.html 히어로 문장에 '전담' 표기가 남아 있습니다");
  assertIncludes(INDEX, "영업1팀 담당 · 공모전·이벤트·경품", "index.html 박과장 카드 부제가 '영업1팀 담당'이 아닙니다");
  assertIncludes(INDEX, "백부장 총괄 아래 공모전·마케팅·영업·서포트를 담당하는 실행 본부", "index.html 영업부 안내문이 한 줄 소개로 축약되지 않았습니다");
  assertIncludes(APP, "영업1팀은 박과장이 담당해요", "app.js 영업부 방 설명이 '담당'으로 바뀌지 않았습니다");
  assertIncludes(APP, "영업1팀 담당으로 공모전", "app.js 박과장 1:1 방 설명이 '담당'으로 바뀌지 않았습니다");
});

/* v46 — 영업1팀 루틴(07:30·09:00·13:00·14:00·19:00)의 탐색·발표체크·보류표 앞단이 박과장 전담으로 이관됐다. */
test("영업1팀 루틴 5회차가 박과장 앞단 전담으로 표기된다", () => {
  const routine = ["07:30", "09:00", "13:00", "14:00", "19:00"];
  routine.forEach((at) => {
    assertIncludes(INDEX, at, "index.html 에 영업1팀 루틴 시각(" + at + ")이 없습니다");
    assertIncludes(APP, at, "app.js 에 영업1팀 루틴 시각(" + at + ")이 없습니다");
  });
  assertIncludes(APP, 'var TEAM1_ROUTINE = ["07:30", "09:00", "13:00", "14:00", "19:00"]', "app.js 의 영업1팀 루틴 상수(TEAM1_ROUTINE)가 5회차가 아닙니다");
  assertIncludes(APP, "탐색·발표체크·보류표", "app.js 에 1팀 루틴 업무(탐색·발표체크·보류표) 표기가 없습니다");
  assertIncludes(INDEX, "탐색·발표체크·보류표", "index.html 에 1팀 루틴 업무(탐색·발표체크·보류표) 표기가 없습니다");
  assertIncludes(README, "07:30·09:00·13:00·14:00·19:00", "README 에 영업1팀 루틴 시각 표기가 없습니다");
});

test("조직도 영업1팀이 담당(박과장 · source team1) 1줄로 보인다", () => {
  const start = INDEX.indexOf('class="org-chart"');
  const org = INDEX.slice(start, INDEX.indexOf('id="view-settings"'));
  assertIncludes(org, "총괄 백부장", "조직도 영업부 총괄이 백부장이 아닙니다");
  assertIncludes(org, "영업1팀", "조직도에 영업1팀이 없습니다");
  assertIncludes(org, 'team-post">담당', "조직도 영업1팀에 담당 배지가 없습니다");
  assertNotIncludes(org, 'team-post">전담', "조직도 영업1팀에 옛 전담 배지가 남아 있습니다");
  assertIncludes(org, "박과장", "조직도 영업1팀에 박과장이 없습니다");
  assertIncludes(org, "박대철 과장", "조직도에 박대철 과장 표기가 없습니다");
  assertIncludes(org, "team1", "조직도에 source team1 표기가 없습니다");
  assertNotIncludes(org, "겸직", "조직도 영업1팀에 겸직 표기가 남아 있습니다");
});

test("보내기 설정에 박과장(team1) 대상·참여자 옵션이 영업부 자격으로 있다", () => {
  assertIncludes(INDEX, 'data-target="team1" data-dept="sales"', "대상 AI 에 박과장(team1) 옵션이 없습니다");
  assertIncludes(INDEX, 'data-member="team1" data-dept="sales"', "회의 참여자에 박과장(team1) 옵션이 없습니다");
});

test("CSS 에 박과장 아바타·조직도 직책 배지 규칙이 있다", () => {
  assertIncludes(CSS, ".avi-team1", "박과장 아바타 CSS(.avi-team1)가 없습니다");
  assertIncludes(CSS, ".team-post", "조직도 팀장·팀원 배지 CSS(.team-post)가 없습니다");
});

test("직원 화면 심계장 카드가 크리에이티브팀 방을 여는 버튼이다", () => {
  const app_html = INDEX;
  const card = /<button[^>]*class="person[^"]*"[^>]*data-room="creative"/.exec(app_html);
  assert(card, '심계장 카드가 data-room="creative" 버튼이 아닙니다');
  assertIncludes(app_html, 'id="creative-via"', "심계장 카드에 폴링 방식 태그(#creative-via)가 없습니다");
  assertIncludes(app_html, 'id="creative-pending"', "심계장 카드에 대기 건수 태그(#creative-pending)가 없습니다");
});

test("보내기 설정에 심계장 대상·참여자와 최계장의 크리에이티브팀 자격이 있다", () => {
  assertIncludes(INDEX, 'data-target="creative" data-dept="creative"', "대상 AI 에 심계장(creative) 옵션이 없습니다");
  assertIncludes(INDEX, 'data-member="creative" data-dept="creative"', "회의 참여자에 심계장(creative) 옵션이 없습니다");
  assertIncludes(
    INDEX,
    'data-member="system" data-dept="sales mgmt creative"',
    "최계장 참여자 옵션에 영업부·경영지원부·크리에이티브팀 자격(data-dept)이 없습니다"
  );
});

test("크리에이티브팀 전용 방 안내가 직원 카드·README에 남아 있다", () => {
  assertNotIncludes(INDEX, "백부장 경유", "옛 '백부장 경유' 문구가 남아 있습니다");
  assertIncludes(INDEX, "크리에이티브팀 방", "심계장 카드에 '크리에이티브팀 방' 안내가 없습니다");
  assertIncludes(README, "source: creative", "README 에 릴레이 소스(creative) 표기가 없습니다");
});

test("CSS 에 협조·직접 발신 알약과 방 아바타 규칙이 있다", () => {
  assertIncludes(CSS, ".relay-pill.coop-pill", "협조 알약 CSS(.coop-pill)가 없습니다");
  assertIncludes(CSS, ".relay-pill.direct-pill", "직접 발신 알약 CSS(.direct-pill)가 없습니다");
  assertIncludes(CSS, ".avi-team.avi-choi", "크리에이티브팀 방 아바타 CSS(.avi-team.avi-choi)가 없습니다");
});

/* ------------------------------------------------------------------ 동작 테스트 */
test("방 목록에 '크리에이티브팀 방'이 경영지원부 방 뒤에 보인다", async () => {
  const app = await makeApp();
  try {
    const rows = Array.from(app.doc.querySelectorAll("#room-list .room-row")).map((row) =>
      row.getAttribute("data-room")
    );
    assert(rows.indexOf("creative") !== -1, "방 목록에 creative 방이 없습니다: " + rows.join(","));
    assert(rows.indexOf("creative") > rows.indexOf("mgmt"), "creative 방이 경영지원부 방보다 위에 있습니다");
    const row = app.doc.querySelector('#room-list [data-room="creative"]');
    assertIncludes(row.textContent, "크리에이티브팀 방", "방 이름이 '크리에이티브팀 방'이 아닙니다");
    row.click();
    await flush();
    assertIncludes(
      app.doc.getElementById("room-notice-text").textContent,
      "심계장",
      "방 안내(공지)에 심계장이 없습니다"
    );
  } finally {
    close(app);
  }
});

test("크리에이티브팀 방을 열면 제목·인원(4)·1회 지시 칩이 심계장으로 보인다", async () => {
  const app = await makeApp();
  try {
    app.doc.querySelector('#room-list [data-room="creative"]').click();
    await flush();
    assertEqual(app.doc.getElementById("room-title").textContent, "크리에이티브팀 방", "방 제목이 다릅니다");
    assertEqual(app.doc.getElementById("room-members").textContent, "4", "방 인원이 4명(심계장·손사원·마사원·최계장)이 아닙니다");
    assertIncludes(
      app.doc.getElementById("composer-chips").textContent,
      "심계장",
      "1회 지시 칩이 심계장을 가리키지 않습니다"
    );
    const notice = app.doc.getElementById("room-notice-text").textContent;
    assertIncludes(notice, "마사원", "방 안내에 creative2(마사원)가 없습니다");
    assertIncludes(notice, "손사원", "방 안내에 creative3(손사원)이 없습니다");
    assertIncludes(notice, "단일 창구", "방 안내에 단일 창구(심계장 하달형) 표시가 없습니다");
  } finally {
    close(app);
  }
});

test("크리에이티브팀 방에서 1회 지시를 보내면 source·room 이 creative 다", async () => {
  const app = await makeApp();
  try {
    app.doc.querySelector('#room-list [data-room="creative"]').click();
    await flush();
    app.doc.getElementById("chat-input").value = "블로그 썸네일 부탁드립니다";
    app.doc.getElementById("chat-send").click();
    await flush();
    const sent = app.calls.send[0];
    assert(sent, "전송 요청이 나가지 않았습니다");
    assertEqual(sent.source, "creative", "source 가 creative 가 아닙니다");
    assertEqual(sent.room, "creative", "room 이 creative 가 아닙니다");
    assertEqual(sent.meeting_turns, 1, "1회 지시인데 meeting_turns 가 1이 아닙니다");
    assertEqual(sent.participants, undefined, "1회 지시에 participants 가 붙었습니다");
  } finally {
    close(app);
  }
});

test("크리에이티브팀 방 회의는 심계장·손사원·마사원·최계장 4인으로 room creative 에 간다", async () => {
  const app = await makeApp();
  try {
    app.doc.querySelector('#room-list [data-room="creative"]').click();
    await flush();
    app.doc.getElementById("mode-meeting").click();
    await flush();
    const memberOpt = app.doc.querySelector('#member-row .opt[data-member="creative2"]');
    assert(memberOpt, "크리에이티브팀 방 회의 참여자에 creative2 옵션이 없습니다");
    assertEqual(memberOpt.classList.contains("is-on"), true, "creative2 가 크리에이티브팀 기본 참여자가 아닙니다");
    const newOpt = app.doc.querySelector('#member-row .opt[data-member="creative3"]');
    assert(newOpt, "크리에이티브팀 방 회의 참여자에 creative3 옵션이 없습니다");
    assertEqual(newOpt.classList.contains("is-on"), true, "creative3 이 크리에이티브팀 기본 참여자가 아닙니다");
    assertIncludes(app.doc.getElementById("sheet-room-note").textContent, "단일 창구", "시트 안내문에 단일 창구 표시가 없습니다");
    app.doc.getElementById("chat-input").value = "썸네일 시안 회의";
    app.doc.getElementById("chat-send").click();
    await flush();
    const sent = app.calls.send[0];
    assert(sent, "회의 요청이 나가지 않았습니다");
    assertEqual(
      JSON.stringify(sent.participants),
      JSON.stringify(["creative", "creative3", "creative2", "system"]),
      "참여자가 심계장·손사원·마사원·최계장이 아닙니다"
    );
    assertEqual(sent.room, "creative", "회의 room 이 creative 가 아닙니다");
    assertEqual(sent.meeting_turns, 8, "기본 2회씩 × 4명 = 8턴이 아닙니다");
  } finally {
    close(app);
  }
});

test("릴레이 항목의 room 으로 방을 가른다 — creative 항목은 크리에이티브팀 방에만", async () => {
  const creativeItem = item({
    id: "msg_creative_1",
    message: "블로그 썸네일 부탁드립니다",
    reply: "썸네일 시안 3종을 만들었습니다",
    source: "creative",
    room: "creative",
  });
  const salesItem = item({
    id: "msg_sales_1",
    message: "로얄캐닌 매장 프로모션 정리",
    reply: "로얄캐닌 매장 프로모션 표로 정리했습니다",
    source: "gemini",
    room: "sales",
  });
  const app = await makeApp({ feed: [salesItem, creativeItem] });
  try {
    const creativeRow = app.doc.querySelector('#room-list [data-room="creative"]');
    const salesRow = app.doc.querySelector('#room-list [data-room="sales"]');
    const mgmtRow = app.doc.querySelector('#room-list [data-room="mgmt"]');
    assertIncludes(creativeRow.textContent, "썸네일 시안", "크리에이티브팀 방 미리보기에 creative 답변이 없습니다");
    assertNotIncludes(creativeRow.textContent, "로얄캐닌 매장", "크리에이티브팀 방에 영업부 항목이 섞였습니다");
    assertIncludes(salesRow.textContent, "로얄캐닌 매장", "영업부 방에 영업부 항목이 없습니다");
    assertNotIncludes(salesRow.textContent, "썸네일 시안", "영업부 방에 크리에이티브팀 항목이 섞였습니다");
    assertNotIncludes(mgmtRow.textContent, "썸네일 시안", "경영지원부 방에 크리에이티브팀 항목이 섞였습니다");

    app.doc.querySelector('#room-list [data-room="creative"]').click();
    await flush();
    const log = app.doc.getElementById("chat-log").textContent;
    assertIncludes(log, "블로그 썸네일 부탁드립니다", "크리에이티브팀 방에 사장님 지시가 없습니다");
    assertIncludes(log, "썸네일 시안 3종", "크리에이티브팀 방에 심계장 답변이 없습니다");
    assertNotIncludes(log, "로얄캐닌 매장", "크리에이티브팀 방에 영업부 항목이 보입니다");
  } finally {
    close(app);
  }
});

test("--coop 협조 항목은 🤝 알약과 발신자 알약으로 보이고 직원 머리말은 걷어 낸다", async () => {
  const coop = item({
    id: "msg_coop_1",
    message:
      "[직원 직접 발신] 이과장(marketing) → 심계장(creative)\n[타 부서 협조: 썸네일 제작]\n블로그 썸네일 부탁드립니다",
    topic: "[타 부서 협조: 썸네일 제작] 블로그 썸네일",
    source: "creative",
    room: "all",
    reply: "협조 접수했습니다. 오늘 안에 시안을 올리겠습니다.",
    direct_send: true,
    from_source: "marketing",
    from_label: "이과장",
    to_sources: ["creative"],
    cooperation: true,
    cooperation_reason: "썸네일 제작",
  });
  const app = await makeApp({ feed: [coop] });
  try {
    app.doc.querySelector('#room-list [data-room="creative"]').click();
    await flush();
    const log = app.doc.getElementById("chat-log").textContent;
    assertIncludes(log, "🤝 타 부서 협조: 썸네일 제작", "협조 알약이 없습니다");
    assertIncludes(log, "이과장 → 심계장", "직접 발신 알약(이과장 → 심계장)이 없습니다");
    assertIncludes(log, "블로그 썸네일 부탁드립니다", "협조 요청 본문이 없습니다");
    assertNotIncludes(log, "[직원 직접 발신]", "직원 머리말이 말풍선에 그대로 보입니다");
    assertNotIncludes(log, "[타 부서 협조:", "협조 표시가 본문에 그대로 보입니다");

    const preview = app.doc.querySelector('#room-list [data-room="creative"]').textContent;
    assertIncludes(preview, "협조", "목록 미리보기에 협조 표시가 없습니다");
    assertEqual(app.doc.querySelectorAll("#chat-log .msg.me").length, 0, "직원이 보낸 요청이 사장님 말풍선으로 보입니다");
    assertEqual(app.doc.querySelectorAll("#chat-log .msg.them").length, 2, "발신자·수신자 말풍선 2개가 아닙니다");
  } finally {
    close(app);
  }
});

test("협조(room=all) 항목은 발신자·수신자 부서 방에만 보인다 — 무관한 경영지원부 방에서는 빠진다", async () => {
  const coop = item({
    id: "msg_coop_scope_1",
    message:
      "[직원 직접 발신] 이과장(marketing) → 심계장(creative)\n[타 부서 협조: 썸네일 제작]\n블로그 썸네일 부탁드립니다",
    topic: "[타 부서 협조: 썸네일 제작] 블로그 썸네일",
    source: "creative",
    room: "all",
    reply: "협조 접수 — 썸네일 시안 두 컷 올렸습니다",
    direct_send: true,
    from_source: "marketing",
    from_label: "이과장",
    to_sources: ["creative"],
    cooperation: true,
    cooperation_reason: "썸네일 제작",
  });
  const app = await makeApp({ feed: [coop] });
  try {
    const rowText = (key) => app.doc.querySelector('#room-list [data-room="' + key + '"]').textContent;
    assertIncludes(rowText("sales"), "시안 두 컷", "발신자(이과장)의 영업부 방 미리보기에 협조 항목이 없습니다");
    assertIncludes(rowText("creative"), "시안 두 컷", "수신자(심계장)의 크리에이티브팀 방 미리보기에 협조 항목이 없습니다");
    assertNotIncludes(rowText("mgmt"), "시안 두 컷", "무관한 경영지원부 방 미리보기에 협조 항목이 보입니다");

    app.doc.querySelector('#room-list [data-room="mgmt"]').click();
    await flush();
    assertNotIncludes(
      app.doc.getElementById("chat-log").textContent,
      "블로그 썸네일 부탁드립니다",
      "경영지원부 방 안에 협조 항목이 보입니다"
    );
  } finally {
    close(app);
  }
});

test("협조(room=all) 항목이 영업부·경영지원부 사이면 크리에이티브팀 방에는 보이지 않는다", async () => {
  const coop = item({
    id: "msg_coop_scope_2",
    message:
      "[직원 직접 발신] 이과장(marketing) → 조계장(finance)\n[타 부서 협조: 정산 자료]\n11월 정산 자료 부탁드립니다",
    topic: "[타 부서 협조: 정산 자료] 11월 정산",
    source: "finance",
    room: "all",
    reply: "정산 자료 정리해서 올렸습니다",
    direct_send: true,
    from_source: "marketing",
    from_label: "이과장",
    to_sources: ["finance"],
    cooperation: true,
    cooperation_reason: "정산 자료",
  });
  const app = await makeApp({ feed: [coop] });
  try {
    const rowText = (key) => app.doc.querySelector('#room-list [data-room="' + key + '"]').textContent;
    assertIncludes(rowText("sales"), "정산 자료 정리", "발신자(이과장)의 영업부 방 미리보기에 협조 항목이 없습니다");
    assertIncludes(rowText("mgmt"), "정산 자료 정리", "수신자(조계장)의 경영지원부 방 미리보기에 협조 항목이 없습니다");
    assertNotIncludes(rowText("creative"), "정산 자료 정리", "무관한 크리에이티브팀 방 미리보기에 협조 항목이 보입니다");

    app.doc.querySelector('#room-list [data-room="creative"]').click();
    await flush();
    assertNotIncludes(
      app.doc.getElementById("chat-log").textContent,
      "11월 정산 자료 부탁드립니다",
      "크리에이티브팀 방 안에 협조 항목이 보입니다"
    );
  } finally {
    close(app);
  }
});

test("최계장(system)이 낀 협조(room=all) 항목은 전사 접근으로 모든 부서 방에 보인다", async () => {
  const coop = item({
    id: "msg_coop_scope_system",
    message:
      "[직원 직접 발신] 최계장(system) → 심계장(creative)\n[타 부서 협조: 배너 점검]\n배너 파일 점검 부탁드립니다",
    topic: "[타 부서 협조: 배너 점검] 배너 파일",
    source: "creative",
    room: "all",
    reply: "배너 파일 점검 결과 올렸습니다",
    direct_send: true,
    from_source: "system",
    from_label: "최계장",
    to_sources: ["creative"],
    cooperation: true,
    cooperation_reason: "배너 점검",
  });
  const app = await makeApp({ feed: [coop] });
  try {
    const rowText = (key) => app.doc.querySelector('#room-list [data-room="' + key + '"]').textContent;
    assertIncludes(rowText("sales"), "점검 결과", "전사 접근 최계장이 낀 협조 항목이 영업부 방 미리보기에 없습니다");
    assertIncludes(rowText("mgmt"), "점검 결과", "전사 접근 최계장이 낀 협조 항목이 경영지원부 방 미리보기에 없습니다");
    assertIncludes(rowText("creative"), "점검 결과", "전사 접근 최계장이 낀 협조 항목이 크리에이티브팀 방 미리보기에 없습니다");
  } finally {
    close(app);
  }
});

test("from_source·to_sources 없는 예전 room=all 항목은 모든 부서 방에 그대로 보인다 (하위 호환)", async () => {
  const legacy = item({
    id: "msg_legacy_all",
    message: "전사 공지 — 12월 마감 일정 확인",
    topic: "전사 공지",
    source: "pickle",
    room: "all",
    reply: "전사 공지 확인했습니다",
  });
  const app = await makeApp({ feed: [legacy] });
  try {
    const rowText = (key) => app.doc.querySelector('#room-list [data-room="' + key + '"]').textContent;
    assertIncludes(rowText("sales"), "전사 공지 확인", "레거시 room=all 항목이 영업부 방에서 빠졌습니다");
    assertIncludes(rowText("mgmt"), "전사 공지 확인", "레거시 room=all 항목이 경영지원부 방에서 빠졌습니다");
    assertIncludes(rowText("creative"), "전사 공지 확인", "레거시 room=all 항목이 크리에이티브팀 방에서 빠졌습니다");
  } finally {
    close(app);
  }
});

test("/healthz 의 creative_pending·creative_via·rooms.creative 를 화면에 반영한다", async () => {
  const app = await makeApp({
    healthz: healthz({
      creative_pending: 2,
      creative_via: "pickle-polling",
      rooms: {
        sales: ["pickle", "agent-room", "system"],
        mgmt: ["finance", "hr", "system"],
        all: ["pickle", "system", "finance", "hr", "creative", "creative2"],
        direct: ["asset"],
        creative: ["creative", "creative2", "system"],
      },
    }),
  });
  try {
    const via = app.doc.getElementById("creative-via");
    assert(via, "#creative-via 가 없습니다");
    assertEqual(via.textContent, "피클 폴링", "creative_via 가 '피클 폴링' 으로 표시되지 않습니다");
    const pending = app.doc.getElementById("creative-pending");
    assert(pending, "#creative-pending 이 없습니다");
    assertEqual(pending.hidden, false, "대기 2건인데 대기 태그가 숨겨져 있습니다");
    assertIncludes(pending.textContent, "2", "대기 건수가 표시되지 않습니다");
    app.doc.querySelector('#room-list [data-room="creative"]').click();
    await flush();
    assertEqual(app.doc.getElementById("room-members").textContent, "3", "rooms.creative 인원이 반영되지 않았습니다");
  } finally {
    close(app);
  }
});

test("rooms.creative 가 1명이면 방 인원도 1명으로 따라간다", async () => {
  const app = await makeApp({
    healthz: healthz({
      rooms: {
        sales: ["pickle", "system"],
        mgmt: ["finance", "hr", "system"],
        all: ["pickle", "system", "finance", "hr", "creative"],
        direct: ["asset"],
        creative: ["creative"],
      },
    }),
  });
  try {
    app.doc.querySelector('#room-list [data-room="creative"]').click();
    await flush();
    assertEqual(app.doc.getElementById("room-members").textContent, "1", "rooms.creative 인원(1)이 반영되지 않았습니다");
  } finally {
    close(app);
  }
});

test("심계장도 연결 점·실시간 연결 배지에 들어간다 (n/10)", async () => {
  const app = await makeApp({
    healthz: healthz({ source_last_seen: { creative: ago(45), pickle: ago(3600) } }),
  });
  try {
    const card = app.doc.querySelector('.person[data-room="creative"]');
    assert(card, "심계장 카드(.person[data-room=creative])가 없습니다");
    const dot = card.querySelector(".presence-dot");
    assert(dot, "심계장 카드에 연결 점이 없습니다");
    assertEqual(dot.getAttribute("data-presence"), "live", "45초 전 확인인데 초록(live)이 아닙니다");
    const tag = card.querySelector(".tag-presence");
    assert(tag, "심계장 카드에 확인 시각 태그가 없습니다");
    assertIncludes(tag.textContent, "확인", "확인 시각 태그 문구가 다릅니다");
    assertEqual(app.doc.getElementById("presence-pill-text").textContent, "실시간 연결 1/10", "실시간 연결 배지가 n/10 이 아닙니다");
  } finally {
    close(app);
  }
});

test("박과장(team1) 1:1 방 메뉴에 영업1팀 담당 역할과 1팀 루틴이 보인다", async () => {
  const app = await makeApp();
  try {
    app.doc.querySelector('#room-list [data-room="team1"]').click();
    await flush();
    app.doc.getElementById("room-menu").click();
    await flush();
    const info = app.doc.getElementById("menu-room-info").textContent;
    assertIncludes(info, "영업1팀 담당", "방 메뉴에 박과장 영업1팀 담당 역할이 없습니다");
    assertNotIncludes(info, "영업1팀 전담", "방 메뉴에 옛 영업1팀 전담 역할이 남아 있습니다");
    assertIncludes(info, "07:30·09:00·13:00·14:00·19:00", "방 메뉴에 영업1팀 루틴 시각이 없습니다");
    assertIncludes(info, "연결 완료", "방 메뉴에 릴레이 연결 완료 표시가 없습니다");
  } finally {
    close(app);
  }
});

test("백부장 1:1 방 메뉴 역할이 영업부 총괄(겸직 없음)이다", async () => {
  const app = await makeApp();
  try {
    app.doc.querySelector('#room-list [data-room="pickle"]').click();
    await flush();
    app.doc.getElementById("room-menu").click();
    await flush();
    const info = app.doc.getElementById("menu-room-info").textContent;
    assertIncludes(info, "영업부 총괄", "방 메뉴에 백부장 영업부 총괄 역할이 없습니다");
    assertIncludes(info, "영업1팀은 박과장 담당", "방 메뉴에 박과장 영업1팀 담당 표기가 없습니다");
    assertNotIncludes(info, "겸직", "백부장 방 메뉴에 겸직 표기가 남아 있습니다");
  } finally {
    close(app);
  }
});

test("박과장(team1) 1:1 방을 열면 제목·1회 지시 칩이 박과장이고 source team1 · room sales 로 간다", async () => {
  const app = await makeApp();
  try {
    const row = app.doc.querySelector('#room-list [data-room="team1"]');
    assert(row, "방 목록에 박과장(team1) 1:1 방이 없습니다");
    assertIncludes(row.textContent, "박과장", "1:1 방 이름이 박과장이 아닙니다");
    row.click();
    await flush();
    assertEqual(app.doc.getElementById("room-title").textContent, "박과장", "방 제목이 박과장이 아닙니다");
    assertIncludes(app.doc.getElementById("composer-chips").textContent, "박과장", "1회 지시 칩이 박과장을 가리키지 않습니다");
    app.doc.getElementById("chat-input").value = "영업1팀 공모전 정리 부탁드립니다";
    app.doc.getElementById("chat-send").click();
    await flush();
    const sent = app.calls.send[0];
    assert(sent, "전송 요청이 나가지 않았습니다");
    assertEqual(sent.source, "team1", "source 가 team1 이 아닙니다");
    assertEqual(sent.room, "sales", "room 이 sales 가 아닙니다");
    assertEqual(sent.meeting_turns, 1, "1회 지시인데 meeting_turns 가 1이 아닙니다");
    assertEqual(sent.participants, undefined, "1회 지시에 participants 가 붙었습니다");
  } finally {
    close(app);
  }
});

test("영업부 방에서 박과장을 참여자로 고르면 회의 participants 에 team1 이 들어간다", async () => {
  const app = await makeApp();
  try {
    app.doc.querySelector('#room-list [data-room="sales"]').click();
    await flush();
    const opt = app.doc.querySelector('#member-row .opt[data-member="team1"]');
    assert(opt, "영업부 회의 참여자에 박과장 옵션이 없습니다");
    assertEqual(opt.hidden, false, "영업부 방에서 박과장 참여자가 숨겨졌습니다");
    assertEqual(opt.classList.contains("is-on"), false, "박과장이 기본 참여자에 들어 있습니다");
    opt.click();
    await flush();
    app.doc.getElementById("mode-meeting").click();
    await flush();
    app.doc.getElementById("chat-input").value = "영업1팀 공모전 회의";
    app.doc.getElementById("chat-send").click();
    await flush();
    const sent = app.calls.send[0];
    assert(sent, "회의 요청이 나가지 않았습니다");
    assertEqual(
      JSON.stringify(sent.participants),
      JSON.stringify(["pickle", "agent-room", "gemini", "manus", "team1"]),
      "회의 참여자에 team1 이 없습니다"
    );
    assertEqual(sent.room, "sales", "회의 room 이 sales 가 아닙니다");
  } finally {
    close(app);
  }
});

test("영업부 1회 지시 대상으로 박과장(team1)을 고르면 source team1 로 간다", async () => {
  const app = await makeApp();
  try {
    app.doc.querySelector('#room-list [data-room="sales"]').click();
    await flush();
    const opt = app.doc.querySelector('#target-row .opt[data-target="team1"]');
    assert(opt, "영업부 1회 지시 대상에 박과장 옵션이 없습니다");
    assertEqual(opt.hidden, false, "영업부 방에서 박과장 대상이 숨겨졌습니다");
    opt.click();
    await flush();
    app.doc.getElementById("chat-input").value = "현황판 정리 부탁";
    app.doc.getElementById("chat-send").click();
    await flush();
    const sent = app.calls.send[0];
    assert(sent, "전송 요청이 나가지 않았습니다");
    assertEqual(sent.source, "team1", "source 가 team1 이 아닙니다");
    assertEqual(sent.room, "sales", "room 이 sales 가 아닙니다");
  } finally {
    close(app);
  }
});

test("team1 답변은 박과장 말풍선·아바타로 보인다", async () => {
  const teamItem = item({
    id: "msg_team1_1",
    message: "영업1팀 공모전 정리 부탁",
    reply: "공모전 3건을 정리해 두었습니다",
    source: "team1",
    room: "sales",
  });
  const app = await makeApp({ feed: [teamItem] });
  try {
    app.doc.querySelector('#room-list [data-room="team1"]').click();
    await flush();
    const log = app.doc.getElementById("chat-log").textContent;
    assertIncludes(log, "공모전 3건", "박과장 답변이 1:1 방에 없습니다");
    assertIncludes(log, "박과장", "박과장 이름이 말풍선에 없습니다");
    assert(app.doc.querySelector('#chat-log .msg.them .avi-team1'), "박과장 아바타(.avi-team1)가 없습니다");
    const salesRow = app.doc.querySelector('#room-list [data-room="sales"]').textContent;
    assertIncludes(salesRow, "공모전 3건", "영업부 방 미리보기에 박과장 답변이 없습니다");
  } finally {
    close(app);
  }
});

test("박과장(team1)이 심계장(creative)에게 보낸 협조는 영업부·크리에이티브팀 방에만 보인다", async () => {
  const coop = item({
    id: "msg_coop_team1",
    message:
      "[직원 직접 발신] 박과장(team1) → 심계장(creative)\n[타 부서 협조: 영업1팀 이벤트 배너]\n공모전 배너 부탁드립니다",
    topic: "[타 부서 협조: 영업1팀 이벤트 배너] 공모전 배너",
    source: "creative",
    room: "all",
    reply: "배너 시안 올렸습니다",
    direct_send: true,
    from_source: "team1",
    from_label: "박과장",
    to_sources: ["creative"],
    cooperation: true,
    cooperation_reason: "영업1팀 이벤트 배너",
  });
  const app = await makeApp({ feed: [coop] });
  try {
    const rowText = (key) => app.doc.querySelector('#room-list [data-room="' + key + '"]').textContent;
    assertIncludes(rowText("sales"), "배너 시안", "영업부 방 미리보기에 박과장 협조 항목이 없습니다");
    assertIncludes(rowText("creative"), "배너 시안", "크리에이티브팀 방 미리보기에 박과장 협조 항목이 없습니다");
    assertNotIncludes(rowText("mgmt"), "배너 시안", "무관한 경영지원부 방 미리보기에 박과장 협조 항목이 보입니다");
    app.doc.querySelector('#room-list [data-room="creative"]').click();
    await flush();
    const log = app.doc.getElementById("chat-log").textContent;
    assertIncludes(log, "박과장 → 심계장", "박과장 → 심계장 직접 발신 알약이 없습니다");
    assertIncludes(log, "🤝 타 부서 협조: 영업1팀 이벤트 배너", "협조 알약이 없습니다");
  } finally {
    close(app);
  }
});

test("/healthz 의 team1_pending·team1_via·rooms.sales 를 화면에 반영한다", async () => {
  const app = await makeApp({
    healthz: healthz({
      team1_pending: 2,
      team1_via: "muse-polling",
      rooms: {
        sales: ["pickle", "agent-room", "gemini", "manus", "marketing", "system"],
        mgmt: ["finance", "hr", "system"],
        all: ["pickle", "system", "finance", "hr", "creative"],
        direct: ["asset"],
        creative: ["creative", "system"],
      },
    }),
  });
  try {
    const via = app.doc.getElementById("team1-via");
    assert(via, "#team1-via 가 없습니다");
    assertEqual(via.textContent, "뮤즈 폴링", "team1_via 가 '뮤즈 폴링' 으로 표시되지 않습니다");
    const pending = app.doc.getElementById("team1-pending");
    assert(pending, "#team1-pending 이 없습니다");
    assertEqual(pending.hidden, false, "대기 2건인데 대기 태그가 숨겨져 있습니다");
    assertIncludes(pending.textContent, "2", "대기 건수가 표시되지 않습니다");
    app.doc.querySelector('#room-list [data-room="sales"]').click();
    await flush();
    assertEqual(app.doc.getElementById("room-members").textContent, "6", "rooms.sales 인원이 반영되지 않았습니다");
  } finally {
    close(app);
  }
});

test("rooms.sales 에 은퇴 duet·전사 예외 system 이 섞여 내려와도 영업부 방 인원은 7명이다", async () => {
  // 2026-12-18 실서버(/healthz) 응답 그대로 — rooms.sales 가 8건(duet·system 포함)으로 내려온다.
  const app = await makeApp({
    healthz: healthz({
      rooms: {
        sales: ["pickle", "agent-room", "gemini", "manus", "duet", "marketing", "system", "team1"],
        mgmt: ["finance", "hr", "system"],
        all: ["pickle", "agent-room", "gemini", "manus", "duet", "marketing", "system", "team1", "finance", "hr", "creative"],
        direct: ["asset"],
        creative: ["creative", "system"],
      },
    }),
  });
  try {
    app.doc.querySelector('#room-list [data-room="sales"]').click();
    await flush();
    assertEqual(
      app.doc.getElementById("room-members").textContent,
      "7",
      "영업부 방 인원이 사장님 + 영업부 6인 = 7명이 아닙니다"
    );
  } finally {
    close(app);
  }
});

test("rooms.sales 가 5건(박과장 제외)이면 사장님 포함 6명으로 센다", async () => {
  const app = await makeApp({
    healthz: healthz({
      team1_pending: 2,
      rooms: {
        sales: ["pickle", "agent-room", "gemini", "manus", "marketing"],
        mgmt: ["finance", "hr", "system"],
        all: ["pickle", "agent-room", "gemini", "manus", "marketing", "finance", "hr", "creative"],
        direct: ["asset"],
        creative: ["creative", "system"],
      },
    }),
  });
  try {
    app.doc.querySelector('#room-list [data-room="sales"]').click();
    await flush();
    assertEqual(
      app.doc.getElementById("room-members").textContent,
      "6",
      "박과장이 빠진 rooms.sales 5건이 사장님 포함 6명으로 세어지지 않았습니다"
    );
  } finally {
    close(app);
  }
});

test("박과장(team1)도 연결 점·실시간 연결 배지(n/10)에 들어간다", async () => {
  const app = await makeApp({
    healthz: healthz({ source_last_seen: { team1: ago(30), pickle: ago(3600) } }),
  });
  try {
    const card = app.doc.querySelector('.person[data-room="team1"]');
    assert(card, "박과장 카드(.person[data-room=team1])가 없습니다");
    const dot = card.querySelector(".presence-dot");
    assert(dot, "박과장 카드에 연결 점이 없습니다");
    assertEqual(dot.getAttribute("data-presence"), "live", "30초 전 확인인데 초록(live)이 아닙니다");
    const tag = card.querySelector(".tag-presence");
    assert(tag, "박과장 카드에 확인 시각 태그가 없습니다");
    assertIncludes(tag.textContent, "확인", "확인 시각 태그 문구가 다릅니다");
    assertEqual(app.doc.getElementById("presence-pill-text").textContent, "실시간 연결 1/10", "실시간 연결 배지가 n/10 이 아닙니다");
  } finally {
    close(app);
  }
});

test("제9조 — 박과장(team1)은 영업부 방에서만 고를 수 있다", async () => {
  const app = await makeApp();
  try {
    app.doc.querySelector('#room-list [data-room="sales"]').click();
    await flush();
    assertEqual(app.doc.querySelector('#target-row .opt[data-target="team1"]').hidden, false, "영업부 1회 지시 대상에 박과장이 숨겨졌습니다");
    assertEqual(app.doc.querySelector('#member-row .opt[data-member="team1"]').hidden, false, "영업부 회의 참여자에 박과장이 숨겨졌습니다");

    app.doc.querySelector('#room-list [data-room="mgmt"]').click();
    await flush();
    assertEqual(app.doc.querySelector('#target-row .opt[data-target="team1"]').hidden, true, "경영지원부 1회 지시 대상에 박과장이 보입니다");
    assertEqual(app.doc.querySelector('#member-row .opt[data-member="team1"]').hidden, true, "경영지원부 회의 참여자에 박과장이 보입니다");

    app.doc.querySelector('#room-list [data-room="creative"]').click();
    await flush();
    assertEqual(app.doc.querySelector('#target-row .opt[data-target="team1"]').hidden, true, "크리에이티브팀 방 1회 지시 대상에 박과장이 보입니다");
    assertEqual(app.doc.querySelector('#member-row .opt[data-member="team1"]').hidden, true, "크리에이티브팀 방 회의 참여자에 박과장이 보입니다");
  } finally {
    close(app);
  }
});

test("제9조 — 영업부·경영지원부 방에서는 심계장을 고를 수 없다", async () => {
  const app = await makeApp();
  try {
    app.doc.querySelector('#room-list [data-room="sales"]').click();
    await flush();
    assertEqual(app.doc.querySelector('#target-row .opt[data-target="creative"]').hidden, true, "영업부 1회 지시 대상에 심계장이 보입니다");
    assertEqual(app.doc.querySelector('#member-row .opt[data-member="creative"]').hidden, true, "영업부 회의 참여자에 심계장이 보입니다");
    assertEqual(app.doc.querySelector('#target-row .opt[data-target="system"]').hidden, false, "영업부에서 최계장(전사 접근)이 숨겨졌습니다");

    app.doc.querySelector('#room-list [data-room="mgmt"]').click();
    await flush();
    assertEqual(app.doc.querySelector('#target-row .opt[data-target="creative"]').hidden, true, "경영지원부 1회 지시 대상에 심계장이 보입니다");
    assertEqual(app.doc.querySelector('#member-row .opt[data-member="creative"]').hidden, true, "경영지원부 회의 참여자에 심계장이 보입니다");
    assertEqual(app.doc.querySelector('#target-row .opt[data-target="finance"]').hidden, false, "경영지원부에서 조계장이 숨겨졌습니다");

    app.doc.querySelector('#room-list [data-room="creative"]').click();
    await flush();
    assertEqual(app.doc.querySelector('#target-row .opt[data-target="creative"]').hidden, false, "크리에이티브팀 방에서 심계장이 숨겨졌습니다");
    assertEqual(app.doc.querySelector('#member-row .opt[data-member="creative"]').hidden, false, "크리에이티브팀 방에서 심계장 참여자가 숨겨졌습니다");
    assertEqual(app.doc.querySelector('#member-row .opt[data-member="system"]').hidden, false, "크리에이티브팀 방에서 최계장이 숨겨졌습니다");
    assertEqual(app.doc.querySelector('#member-row .opt[data-member="pickle"]').hidden, true, "크리에이티브팀 방에 영업부 백부장이 보입니다");
  } finally {
    close(app);
  }
});

test("화면 초기화·방 이동 중 콘솔 오류가 없다", async () => {
  const app = await makeApp();
  try {
    app.doc.querySelector('#room-list [data-room="creative"]').click();
    await flush();
    app.doc.getElementById("room-back").click();
    await flush();
    assertEqual(app.errors.length, 0, "콘솔 오류: " + app.errors.join(" | "));
  } finally {
    close(app);
  }
});

test("기존 방 동작 회귀 — 영업부·경영지원부·1:1 보내기가 그대로다", async () => {
  const app = await makeApp();
  try {
    app.doc.querySelector('#room-list [data-room="sales"]').click();
    await flush();
    app.doc.getElementById("chat-input").value = "공모전 정리 부탁";
    app.doc.getElementById("chat-send").click();
    await flush();
    assertEqual(app.calls.send[0].source, "agent-room", "영업부 기본 대상(김대리)의 source 가 agent-room 이 아닙니다");
    assertEqual(app.calls.send[0].room, "sales", "영업부 1회 지시 room 이 sales 가 아닙니다");

    app.doc.getElementById("mode-meeting").click();
    await flush();
    app.doc.getElementById("chat-input").value = "영업부 회의";
    app.doc.getElementById("chat-send").click();
    await flush();
    assertEqual(
      JSON.stringify(app.calls.send[1].participants),
      JSON.stringify(["pickle", "agent-room", "gemini", "manus"]),
      "영업부 기본 회의 참여자가 달라졌습니다"
    );
    assertEqual(app.calls.send[1].room, "sales", "영업부 회의 room 이 sales 가 아닙니다");

    app.doc.getElementById("room-back").click();
    await flush();
    app.doc.querySelector('#room-list [data-room="mgmt"]').click();
    await flush();
    app.doc.getElementById("mode-once").click();
    await flush();
    app.doc.getElementById("chat-input").value = "12월 정산 부탁";
    app.doc.getElementById("chat-send").click();
    await flush();
    assertEqual(app.calls.send[2].source, "finance", "경영지원부 기본 대상(조계장)의 source 가 finance 가 아닙니다");
    assertEqual(app.calls.send[2].room, "mgmt", "경영지원부 1회 지시 room 이 mgmt 가 아닙니다");

    app.doc.getElementById("room-back").click();
    await flush();
    app.doc.querySelector('#room-list [data-room="pickle"]').click();
    await flush();
    app.doc.getElementById("chat-input").value = "보고서 부탁";
    app.doc.getElementById("chat-send").click();
    await flush();
    assertEqual(app.calls.send[3].source, "pickle", "백부장 1:1 source 가 pickle 이 아닙니다");
    assertEqual(app.calls.send[3].room, "sales", "백부장 1:1 room 이 sales 가 아닙니다");
  } finally {
    close(app);
  }
});

/* ------------------------------------------- creative2(편집·후가공 전담 · 심계장 하달형) */
test("직원 화면 마사원(creative2) 카드가 1:1 방을 여는 버튼이다", () => {
  const card = personCard("creative2");
  assertIncludes(card, "마사원", "creative2 카드 이름이 '마사원'이 아닙니다");
  assertNotIncludes(card, "가칭", "creative2 카드에 옛 가칭 표기가 남아 있습니다");
  assertNotIncludes(card, "크리에이티브 편집담당", "creative2 카드에 옛 가칭이 남아 있습니다");
  assertIncludes(card, "팀장 직속", "creative2 카드에 심계장 팀장 직속 표기가 없습니다");
  assertIncludes(card, "편집·후가공", "creative2 카드에 편집·후가공 전담 표기가 없습니다");
  assertIncludes(card, "심계장", "creative2 카드에 심계장 하달(단일 창구) 표기가 없습니다");
  assertIncludes(card, "TTS", "creative2 카드에 TTS·자막 등 담당 업무가 없습니다");
  assertIncludes(INDEX, 'id="creative2-via"', "creative2 카드에 폴링 방식 태그(#creative2-via)가 없습니다");
  assertIncludes(INDEX, 'id="creative2-pending"', "creative2 카드에 대기 건수 태그(#creative2-pending)가 없습니다");
});

test("조직도에 크리에이티브팀(심계장 단일 창구) 산하 편집·후가공 전담(creative2) 자리가 보인다", () => {
  const start = INDEX.indexOf('class="org-chart"');
  const org = INDEX.slice(start, INDEX.indexOf('id="view-settings"'));
  assertIncludes(org, "크리에이티브팀", "조직도에 크리에이티브팀이 없습니다");
  assertIncludes(org, "심계장", "조직도에 심계장이 없습니다");
  assertIncludes(org, "원화", "조직도 크리에이티브팀 설명에 원화 전담이 없습니다");
  assertIncludes(org, "AI 영상 컷", "조직도 크리에이티브팀 설명에 AI 영상 컷 전담이 없습니다");
  assertIncludes(org, "단일 창구", "조직도 크리에이티브팀에 단일 창구(심계장 하달형) 표시가 없습니다");
  assertIncludes(org, "team-subrow", "조직도에 크리에이티브팀 산하 전담 자리(team-subrow)가 없습니다");
  assertIncludes(org, "편집·후가공", "조직도 creative2 자리에 편집·후가공 전담이 없습니다");
  assertIncludes(org, "creative2", "조직도에 source creative2 표기가 없습니다");
  assertIncludes(org, "TTS", "조직도 creative2 자리에 담당 업무(TTS·자막·렌더링)가 없습니다");
  assertIncludes(org, "재수정", "조직도 creative2 자리에 재수정(v2·v3) 담당이 없습니다");
  assert(org.indexOf("↳ 편집·후가공") > org.indexOf("크리에이티브팀"), "creative2 전담 자리가 크리에이티브팀 줄보다 위에 있습니다");
});

test("안내문이 creative2 공식 호칭 마사원·편집·후가공 전담과 심계장 단일 창구(하달형)를 설명한다", () => {
  assertIncludes(INDEX, "단일 창구", "index.html 에 단일 창구 표시가 없습니다");
  assertIncludes(INDEX, "심계장 하달", "index.html 에 심계장 하달형 표시가 없습니다");
  assertIncludes(INDEX, "마사원", "index.html 에 creative2 공식 호칭(마사원)이 없습니다");
  assertIncludes(APP, "단일 창구", "app.js 에 단일 창구 표시가 없습니다");
  assertIncludes(APP, "심계장 하달", "app.js 에 심계장 하달형 표시가 없습니다");
  assertIncludes(APP, "마사원", "app.js 에 creative2 공식 호칭(마사원)이 없습니다");
  assertIncludes(README, "마사원", "README 에 creative2 공식 호칭(마사원)이 없습니다");
  assertIncludes(README, "단일 창구", "README 에 단일 창구 표시가 없습니다");
  assertIncludes(INDEX, "심계장 팀장 직속", "index.html 에 심계장 팀장 직속 표기가 없습니다");
  assertIncludes(README, "심계장 팀장 직속", "README 에 심계장 팀장 직속 표기가 없습니다");
  [INDEX, APP, README].forEach((text) => {
    assertNotIncludes(text, "가칭", "옛 가칭 표기가 남아 있습니다");
    assertNotIncludes(text, "크리에이티브 편집담당", "옛 가칭(크리에이티브 편집담당)이 남아 있습니다");
  });
  [INDEX, README].forEach((text) => {
    assertNotIncludes(text, "2본부 9팀 11인", "옛 인원(2본부 9팀 11인)이 남아 있습니다");
  });
  assertIncludes(INDEX, "2본부 9팀 14인", "index.html 인원이 2본부 9팀 14인이 아닙니다");
  assertIncludes(README, "2본부 9팀 14인", "README 인원이 2본부 9팀 14인이 아닙니다");
});

test("보내기 설정에 creative2 대상·참여자 옵션이 크리에이티브팀 자격으로 있고 기본 참여자다", () => {
  assertIncludes(INDEX, 'data-target="creative2" data-dept="creative"', "대상 AI 에 creative2 옵션이 없습니다");
  assertIncludes(INDEX, 'data-member="creative2" data-dept="creative"', "회의 참여자에 creative2 옵션이 없습니다");
  assertIncludes(INDEX, 'class="opt is-on" data-member="creative2" data-dept="creative"', "creative2 가 크리에이티브팀 기본 참여자가 아닙니다");
});

test("마사원(creative2) 프로필 사진이 기존 아바타 규칙(1024×1024 JPEG)으로 저장돼 있다", () => {
  const buf = fs.readFileSync(path.join(ROOT, "assets", "avatars", "creative2.jpg"));
  assert(buf[0] === 0xff && buf[1] === 0xd8, "creative2.jpg 가 JPEG(SOI FFD8) 가 아닙니다");
  const size = jpegSize(buf);
  assert(size, "creative2.jpg 에서 SOF(해상도) 를 읽지 못했습니다");
  assertEqual(size.width + "x" + size.height, "1024x1024", "creative2.jpg 해상도가 1024×1024 가 아닙니다");
});

/* 마사원 프로필 사진 v3(흰 배경 정장 증명사진 스타일) 교체 */
test("마사원 프로필 사진이 새 확정본 v3(1024×1024 JPEG · 502,488 bytes · sha256 bb309fd5…)와 동일하다", () => {
  const buf = fs.readFileSync(path.join(ROOT, "assets", "avatars", "creative2.jpg"));
  const hash = crypto.createHash("sha256").update(buf).digest("hex");
  assertEqual(buf.length, 502488, "creative2.jpg 바이트 크기가 새 확정본과 다릅니다");
  assertEqual(
    hash,
    "bb309fd543e1a1574a3162bdbcc9e3513b97ae704a43ecf31c019e783876bff4",
    "creative2.jpg 가 새 확정본(ma_sawon_profile_studio.jpg)과 바이트 단위로 다릅니다"
  );
  assertEqual(buf[0].toString(16) + buf[1].toString(16), "ffd8", "creative2.jpg 가 JPEG 이 아닙니다");
  const size = jpegSize(buf);
  assert(size, "creative2.jpg 에서 SOF(해상도) 를 읽지 못했습니다");
  assertEqual(size.width + "x" + size.height, "1024x1024", "creative2.jpg 해상도가 1024×1024 가 아닙니다");
});

test("마사원 프로필 사진 캐시 버스터가 올라간다 (creative2.jpg?v=3 — ?v=2 잔존 0)", () => {
  const parts = INDEX.split("assets/avatars/creative2.jpg");
  assert(parts.length > 1, "index.html 에 creative2.jpg 참조가 없습니다");
  for (let i = 1; i < parts.length; i += 1) {
    assert(
      parts[i].indexOf('?v=3"') === 0,
      "index.html 의 creative2.jpg 캐시 버스터가 ?v=3 이 아닙니다: " + JSON.stringify(parts[i].slice(0, 20))
    );
  }
  assertNotIncludes(INDEX, "creative2.jpg?v=2", "index.html 에 옛 creative2.jpg?v=2 가 남아 있습니다");
  assertIncludes(APP, 'var CREATIVE2_AVATAR_VER = "?v=3"', "app.js 의 creative2.jpg 캐시 버스터(CREATIVE2_AVATAR_VER)가 ?v=3 이 아닙니다");
  assertNotIncludes(APP, 'CREATIVE2_AVATAR_VER = "?v=2"', "app.js 에 옛 creative2.jpg 캐시 버스터가 남아 있습니다");
  assertIncludes(APP, '"creative2.jpg" + CREATIVE2_AVATAR_VER', "app.js 가 creative2.jpg 에 CREATIVE2_AVATAR_VER 를 붙이지 않습니다");
  // 교체하지 않은 다른 직원 캐시 버스터는 그대로 유지한다.
  assertIncludes(APP, 'var AVATAR_VER = "?v=4"', "다른 직원 공용 AVATAR_VER 가 바뀌었습니다");
  assertIncludes(APP, 'var TEAM1_AVATAR_VER = "?v=5"', "박과장 TEAM1_AVATAR_VER 가 바뀌었습니다");
});

test("마사원 아바타가 기존 직원 사진 아바타와 같은 방식(avi-photo · avi-choi)으로 렌더되고 별도 스타일을 만들지 않는다", () => {
  const card = personCard("creative2");
  assertIncludes(card, 'class="avi avi-lg avi-photo avi-choi"', "마사원 카드 아바타 클래스가 기존 사진 아바타 방식이 아닙니다");
  assertIncludes(card, '<img src="assets/avatars/thumb/creative2.jpg?v=3" data-full="assets/avatars/creative2.jpg?v=3" alt="" width="256" height="256" loading="lazy" onerror="window.aiOfficeAvatarFallback&amp;&amp;window.aiOfficeAvatarFallback(this)">', "마사원 카드 사진 아바타 마크업이 썸네일 우선·원본 폴백 방식이 아닙니다");
  assertIncludes(APP, 'var CREATIVE2_AVATAR_VER = "?v=3"', "app.js 의 creative2.jpg 캐시 버스터가 ?v=3 이 아닙니다");
  assertIncludes(APP, '"creative2.jpg" + CREATIVE2_AVATAR_VER', "app.js 가 creative2.jpg 를 PHOTOS 규칙으로 붙이지 않습니다");
  assertIncludes(APP, 'photo: PHOTOS.creative2, cls: "avi-choi"', "app.js creative2 발화자 아바타가 기존 사진 아바타 방식이 아닙니다");
  assertNotIncludes(CSS, ".avi-creative2", "별도 아바타 스타일(.avi-creative2)이 새로 생겼습니다");
  assertNotIncludes(CSS, ".chip-creative2", "별도 이름칩 스타일(.chip-creative2)이 새로 생겼습니다");
  assertNotIncludes(APP, "avi-creative2", "app.js 에 별도 아바타 클래스(avi-creative2)가 남아 있습니다");
  assertNotIncludes(INDEX, "avi-creative2", "index.html 에 별도 아바타 클래스(avi-creative2)가 남아 있습니다");
});

test("방 목록에 마사원(creative2) 1:1 방이 있고 열면 제목·1회 지시 칩·source creative2 로 간다", async () => {
  const app = await makeApp();
  try {
    const row = app.doc.querySelector('#room-list [data-room="creative2"]');
    assert(row, "방 목록에 creative2 1:1 방이 없습니다");
    assertIncludes(row.textContent, "마사원", "1:1 방 이름이 '마사원'이 아닙니다");
    const rows = Array.from(app.doc.querySelectorAll("#room-list .room-row")).map((node) => node.getAttribute("data-room"));
    assert(rows.indexOf("creative2") > rows.indexOf("creative"), "creative2 1:1 방이 크리에이티브팀 방보다 위에 있습니다");
    row.click();
    await flush();
    assertEqual(app.doc.getElementById("room-title").textContent, "마사원", "방 제목이 '마사원'이 아닙니다");
    assertIncludes(app.doc.getElementById("composer-chips").textContent, "마사원", "1회 지시 칩이 creative2 를 가리키지 않습니다");
    app.doc.getElementById("room-menu").click();
    await flush();
    const info = app.doc.getElementById("menu-room-info").textContent;
    assertIncludes(info, "편집·후가공", "방 메뉴 역할에 편집·후가공 전담이 없습니다");
    assertIncludes(info, "심계장", "방 메뉴 역할에 심계장 하달이 없습니다");
    app.doc.querySelector("#menu-sheet [data-close-sheet]").click();
    await flush();
    app.doc.getElementById("chat-input").value = "자막 합성본 확인 부탁드립니다";
    app.doc.getElementById("chat-send").click();
    await flush();
    const sent = app.calls.send[0];
    assert(sent, "전송 요청이 나가지 않았습니다");
    assertEqual(sent.source, "creative2", "source 가 creative2 가 아닙니다");
    assertEqual(sent.room, "creative", "room 이 creative 가 아닙니다");
    assertEqual(sent.meeting_turns, 1, "1회 지시인데 meeting_turns 가 1 이 아닙니다");
    assertEqual(sent.participants, undefined, "1회 지시에 participants 가 붙었습니다");
  } finally {
    close(app);
  }
});

test("creative2 답변은 마사원 말풍선·사진 아바타로 보이고 크리에이티브팀 방·1:1 방에만 보인다", async () => {
  const editItem = item({
    id: "msg_creative2_1",
    message: "자막 합성본 확인 부탁드립니다",
    reply: "자막·제휴 고지 합성 후 ffmpeg 렌더링까지 마쳤습니다 (v2)",
    source: "creative2",
    room: "creative",
  });
  const app = await makeApp({ feed: [editItem] });
  try {
    const rowText = (key) => app.doc.querySelector('#room-list [data-room="' + key + '"]').textContent;
    assertIncludes(rowText("creative"), "ffmpeg 렌더링", "크리에이티브팀 방 미리보기에 creative2 답변이 없습니다");
    assertIncludes(rowText("creative2"), "ffmpeg 렌더링", "creative2 1:1 방 미리보기에 creative2 답변이 없습니다");
    assertNotIncludes(rowText("sales"), "ffmpeg 렌더링", "영업부 방에 creative2 항목이 섞였습니다");
    assertNotIncludes(rowText("mgmt"), "ffmpeg 렌더링", "경영지원부 방에 creative2 항목이 섞였습니다");

    app.doc.querySelector('#room-list [data-room="creative"]').click();
    await flush();
    const log = app.doc.getElementById("chat-log").textContent;
    assertIncludes(log, "마사원", "크리에이티브팀 방에 마사원 이름이 없습니다");
    const aviImg = app.doc.querySelector("#chat-log .msg.them .avi.avi-photo.avi-choi img");
    assert(aviImg, "마사원 사진 아바타가 없습니다");
    assertIncludes(aviImg.getAttribute("src"), "assets/avatars/thumb/creative2.jpg", "마사원 말풍선 아바타가 creative2.jpg 썸네일이 아닙니다");
    assertIncludes(aviImg.getAttribute("data-full") || "", "assets/avatars/creative2.jpg", "마사원 말풍선 아바타 data-full 이 creative2.jpg 원본이 아닙니다");

    app.doc.getElementById("room-back").click();
    await flush();
    app.doc.querySelector('#room-list [data-room="creative2"]').click();
    await flush();
    assertIncludes(app.doc.getElementById("chat-log").textContent, "ffmpeg 렌더링", "creative2 1:1 방에 creative2 답변이 없습니다");
  } finally {
    close(app);
  }
});

test("크리에이티브/마케팅 협업 — 이과장(marketing) → creative2 협조는 영업부·크리에이티브팀 방에만 보인다", async () => {
  const coop = item({
    id: "msg_coop_creative2",
    message:
      "[직원 직접 발신] 이과장(marketing) → 마사원(creative2)\n[타 부서 협조: 블로그 썸네일 텍스트 합성]\n썸네일 문구 합성 부탁드립니다",
    topic: "[타 부서 협조: 블로그 썸네일 텍스트 합성] 썸네일 문구",
    source: "creative2",
    room: "all",
    reply: "썸네일 문구 레이아웃에 합성해 두었습니다",
    direct_send: true,
    from_source: "marketing",
    from_label: "이과장",
    to_sources: ["creative2"],
    cooperation: true,
    cooperation_reason: "블로그 썸네일 텍스트 합성",
  });
  const app = await makeApp({ feed: [coop] });
  try {
    const rowText = (key) => app.doc.querySelector('#room-list [data-room="' + key + '"]').textContent;
    assertIncludes(rowText("sales"), "레이아웃에 합성", "발신자(마케팅)의 영업부 방 미리보기에 협조 항목이 없습니다");
    assertIncludes(rowText("creative"), "레이아웃에 합성", "수신자(creative2)의 크리에이티브팀 방 미리보기에 협조 항목이 없습니다");
    assertNotIncludes(rowText("mgmt"), "레이아웃에 합성", "무관한 경영지원부 방 미리보기에 협조 항목이 보입니다");

    app.doc.querySelector('#room-list [data-room="creative"]').click();
    await flush();
    const log = app.doc.getElementById("chat-log").textContent;
    assertIncludes(log, "🤝 타 부서 협조: 블로그 썸네일 텍스트 합성", "협조 알약이 없습니다");
    assertIncludes(log, "이과장 → 마사원", "직접 발신 알약(이과장 → creative2)이 없습니다");
  } finally {
    close(app);
  }
});

test("/healthz 의 creative2_pending·creative2_via 를 creative2 카드에 반영한다", async () => {
  const app = await makeApp({
    healthz: healthz({
      creative2_pending: 2,
      creative2_via: "muse-polling",
      rooms: {
        sales: ["pickle", "agent-room", "system"],
        mgmt: ["finance", "hr", "system"],
        all: ["pickle", "system", "finance", "hr", "creative", "creative2"],
        direct: ["asset"],
        creative: ["creative", "creative2", "system"],
      },
    }),
  });
  try {
    const via = app.doc.getElementById("creative2-via");
    assert(via, "#creative2-via 가 없습니다");
    assertEqual(via.textContent, "뮤즈 폴링", "creative2_via 가 '뮤즈 폴링' 으로 표시되지 않습니다");
    const pending = app.doc.getElementById("creative2-pending");
    assert(pending, "#creative2-pending 이 없습니다");
    assertEqual(pending.hidden, false, "대기 2건인데 대기 태그가 숨겨져 있습니다");
    assertIncludes(pending.textContent, "2", "대기 건수가 표시되지 않습니다");
  } finally {
    close(app);
  }
});

test("creative2 도 연결 점·실시간 연결 배지(n/10)에 들어간다", async () => {
  const app = await makeApp({
    healthz: healthz({ source_last_seen: { creative2: ago(30), pickle: ago(3600) } }),
  });
  try {
    const card = app.doc.querySelector('.person[data-room="creative2"]');
    assert(card, "creative2 카드(.person[data-room=creative2])가 없습니다");
    const dot = card.querySelector(".presence-dot");
    assert(dot, "creative2 카드에 연결 점이 없습니다");
    assertEqual(dot.getAttribute("data-presence"), "live", "30초 전 확인인데 초록(live)이 아닙니다");
    const tag = card.querySelector(".tag-presence");
    assert(tag, "creative2 카드에 확인 시각 태그가 없습니다");
    assertIncludes(tag.textContent, "확인", "확인 시각 태그 문구가 다릅니다");
    assertEqual(app.doc.getElementById("presence-pill-text").textContent, "실시간 연결 1/10", "실시간 연결 배지가 n/10 이 아닙니다");
  } finally {
    close(app);
  }
});

test("creative2 합류 전 저장된 크리에이티브팀 참여자(심계장·최계장)는 4인 기본값으로 올린다", async () => {
  const app = await makeApp({
    session: { "aiOffice.meetingMembersCreative": JSON.stringify(["creative", "system"]) },
  });
  try {
    app.doc.querySelector('#room-list [data-room="creative"]').click();
    await flush();
    app.doc.getElementById("mode-meeting").click();
    await flush();
    app.doc.getElementById("chat-input").value = "썸네일·영상 회의";
    app.doc.getElementById("chat-send").click();
    await flush();
    const sent = app.calls.send[0];
    assert(sent, "회의 요청이 나가지 않았습니다");
    assertEqual(
      JSON.stringify(sent.participants),
      JSON.stringify(["creative", "creative3", "creative2", "system"]),
      "옛 2인 기본값이 4인 기본값으로 올라가지 않았습니다"
    );
  } finally {
    close(app);
  }
});

test("creative3 합류 전 저장된 크리에이티브팀 참여자(심계장·마사원·최계장)도 4인 기본값으로 올린다 (v61)", async () => {
  const app = await makeApp({
    session: { "aiOffice.meetingMembersCreative": JSON.stringify(["creative", "creative2", "system"]) },
  });
  try {
    app.doc.querySelector('#room-list [data-room="creative"]').click();
    await flush();
    app.doc.getElementById("mode-meeting").click();
    await flush();
    app.doc.getElementById("chat-input").value = "썸네일·영상 회의";
    app.doc.getElementById("chat-send").click();
    await flush();
    const sent = app.calls.send[0];
    assert(sent, "회의 요청이 나가지 않았습니다");
    assertEqual(
      JSON.stringify(sent.participants),
      JSON.stringify(["creative", "creative3", "creative2", "system"]),
      "옛 3인 기본값이 4인 기본값으로 올라가지 않았습니다"
    );
  } finally {
    close(app);
  }
});

test("제9조 — creative2 는 크리에이티브팀 방에서만 고를 수 있다", async () => {
  const app = await makeApp();
  try {
    app.doc.querySelector('#room-list [data-room="sales"]').click();
    await flush();
    assertEqual(app.doc.querySelector('#target-row .opt[data-target="creative2"]').hidden, true, "영업부 1회 지시 대상에 creative2 가 보입니다");
    assertEqual(app.doc.querySelector('#member-row .opt[data-member="creative2"]').hidden, true, "영업부 회의 참여자에 creative2 가 보입니다");

    app.doc.querySelector('#room-list [data-room="mgmt"]').click();
    await flush();
    assertEqual(app.doc.querySelector('#target-row .opt[data-target="creative2"]').hidden, true, "경영지원부 1회 지시 대상에 creative2 가 보입니다");
    assertEqual(app.doc.querySelector('#member-row .opt[data-member="creative2"]').hidden, true, "경영지원부 회의 참여자에 creative2 가 보입니다");

    app.doc.querySelector('#room-list [data-room="creative"]').click();
    await flush();
    assertEqual(app.doc.querySelector('#target-row .opt[data-target="creative2"]').hidden, false, "크리에이티브팀 방에서 creative2 대상이 숨겨졌습니다");
    assertEqual(app.doc.querySelector('#member-row .opt[data-member="creative2"]').hidden, false, "크리에이티브팀 방에서 creative2 참여자가 숨겨졌습니다");
    assertEqual(app.doc.querySelector('#target-row .opt[data-target="creative"]').classList.contains("is-on"), true, "크리에이티브팀 방 기본 1회 지시 대상이 심계장이 아닙니다");
  } finally {
    close(app);
  }
});

/* v52 — 발신 전용(reply_required:false)이 status:pending 으로 내려와도 대기 UI 를 띄우지 않는다 */
test("reply_required:false 인 pending 항목은 대기 배지·배너·••• 말풍선·미리보기를 띄우지 않는다", async () => {
  const noReply = item({
    id: "msg_noreply_1",
    message: "발신 전용 공지입니다",
    source: "creative",
    status: "pending",
    reply: null,
    reply_required: false,
    room: "creative",
    created_at: ago(30),
    replied_at: null,
  });
  const app = await makeApp({ feed: [noReply] });
  try {
    assertEqual(app.doc.getElementById("tab-badge").hidden, true, "전체 탭 배지가 숨겨지지 않았습니다");
    assertEqual(app.doc.getElementById("chip-unread").hidden, true, "안읽음 칩 배지가 숨겨지지 않았습니다");
    const row = app.doc.querySelector('#room-list [data-room="creative"]');
    assert(row, "크리에이티브팀 방 행이 없습니다");
    assertEqual(row.querySelector(".badge"), null, "방 목록에 대기 배지가 붙었습니다");
    const preview = row.querySelector(".row-preview").textContent;
    assertNotIncludes(preview, "답변 작성 중", "방 미리보기에 '답변 작성 중…'이 보입니다");
    assertIncludes(preview, "발신 전용 공지입니다", "방 미리보기에 보낸 메시지가 보이지 않습니다");

    row.click();
    await flush();
    assertEqual(app.doc.getElementById("room-back-count").hidden, true, "뒤로 버튼 대기 건수가 숨겨지지 않았습니다");
    assertNotIncludes(app.doc.getElementById("room-notice-text").textContent, "기다리는 중", "공지 배너에 '답변을 기다리는 중'이 보입니다");
    assertEqual(app.doc.querySelectorAll("#chat-log .bubble.typing").length, 0, "응답중(•••) 말풍선이 그려졌습니다");
  } finally {
    close(app);
  }
});

test("발신 전용 pending 이 섞여도 실제 답변 대기만 배지·배너·••• 1건으로 센다", async () => {
  const noReply = item({
    id: "msg_noreply_2",
    message: "발신 전용 메시지",
    source: "creative",
    status: "pending",
    reply: null,
    reply_required: false,
    room: "creative",
    created_at: ago(90),
    replied_at: null,
  });
  const waiting = item({
    id: "msg_waiting_1",
    message: "썸네일 부탁드립니다",
    source: "creative",
    status: "pending",
    reply: null,
    reply_required: true,
    room: "creative",
    created_at: ago(30),
    replied_at: null,
  });
  const app = await makeApp({ feed: [noReply, waiting] });
  try {
    assertEqual(app.doc.getElementById("tab-badge").hidden, false, "전체 탭 배지가 숨겨졌습니다");
    assertEqual(app.doc.getElementById("tab-badge").textContent, "1", "전체 대기 건수가 1이 아닙니다");
    const row = app.doc.querySelector('#room-list [data-room="creative"]');
    assertEqual(row.querySelector(".badge").textContent, "1", "방 배지 대기 건수가 1이 아닙니다");
    assertIncludes(row.querySelector(".row-preview").textContent, "답변 작성 중", "방 미리보기에 '답변 작성 중…'이 없습니다");

    row.click();
    await flush();
    assertEqual(app.doc.getElementById("room-back-count").textContent, "1", "뒤로 버튼 대기 건수가 1이 아닙니다");
    const notice = app.doc.getElementById("room-notice-text").textContent;
    assertEqual(notice, "⏳ 심계장 답변을 기다리는 중", "공지 배너가 실제 대기 1건만 세지 않았습니다");
    assertNotIncludes(notice, "2건", "발신 전용 항목까지 대기 건수에 세었습니다");
    assertEqual(app.doc.querySelectorAll("#chat-log .bubble.typing").length, 1, "응답중(•••) 말풍선이 1개가 아닙니다");
  } finally {
    close(app);
  }
});

test("회의 턴 pending(reply_required 없음/true)은 발신 전용 pending 이 섞여도 그대로 진행 중으로 보인다", async () => {
  const noReply = item({
    id: "msg_noreply_3",
    message: "발신 전용 메시지",
    source: "creative",
    status: "pending",
    reply: null,
    reply_required: false,
    room: "creative",
    created_at: ago(90),
    replied_at: null,
  });
  const turn = item({
    id: "msg_meeting_1",
    message: "[회의 1/2] 썸네일 시안",
    source: "creative",
    status: "pending",
    reply: null,
    meeting_id: "meet_v52",
    turn_index: 1,
    max_turns: 2,
    turns_left: 1,
    room: "creative",
    created_at: ago(30),
    replied_at: null,
  });
  const app = await makeApp({ feed: [noReply, turn] });
  try {
    assertEqual(app.doc.getElementById("tab-badge").textContent, "1", "회의 턴 대기 건수가 1이 아닙니다");
    app.doc.querySelector('#room-list [data-room="creative"]').click();
    await flush();
    assertIncludes(app.doc.getElementById("room-notice-text").textContent, "🤝 회의 1/2 진행 중", "회의 진행 배너가 사라졌습니다");
    assertEqual(app.doc.querySelectorAll("#chat-log .bubble.typing").length, 1, "회의 턴 응답중(•••) 말풍선이 없습니다");
    assert(app.doc.querySelector("#chat-log .meeting-cancel-btn"), "진행 중 회의 취소 버튼이 없습니다");
  } finally {
    close(app);
  }
});

/* ---------------------------------------- 전직원 채팅방(all · 전직원 방 14인) v53 · v61(creative3 합류) */
const ALL_STAFF_SOURCES = [
  "pickle", "team1", "gemini", "agent-room", "marketing", "manus",
  "finance", "hr", "system", "creative", "creative3", "creative2", "asset",
];

test("보내기 설정 — 전직원 방에 전 직원 13인 대상·참여자 옵션이 있다 (자산운용실 강이사 포함)", () => {
  const targetBlock = htmlBlock(INDEX, 'id="target-row"');
  const memberBlock = htmlBlock(INDEX, 'id="member-row"');
  ALL_STAFF_SOURCES.forEach((source) => {
    const targetKey = source === "agent-room" ? "web" : source;
    assertIncludes(targetBlock, 'data-target="' + targetKey + '"', "대상 AI 에 " + source + " 옵션이 없습니다");
    assertIncludes(memberBlock, 'data-member="' + source + '"', "회의 참여자에 " + source + " 옵션이 없습니다");
  });
  assertIncludes(targetBlock, 'data-target="asset" data-dept="all"', "대상 AI 에 강이사(asset) 전직원 방 옵션이 없습니다");
  assertIncludes(memberBlock, 'data-member="asset" data-dept="all"', "회의 참여자에 강이사(asset) 전직원 방 옵션이 없습니다");
  assertIncludes(targetBlock, 'data-target="creative3" data-dept="creative"', "대상 AI 에 손사원(creative3) 옵션이 없습니다");
  assertIncludes(memberBlock, 'data-member="creative3" data-dept="creative"', "회의 참여자에 손사원(creative3) 옵션이 없습니다");
  // contest(황사원)는 릴레이 ALL_STAFF_SOURCES·MEETING_SOURCES 에 없어 전직원 방·회의 참여자 옵션에서 빠진다.
  assertIncludes(targetBlock, 'data-target="contest" data-dept="sales" data-all="hide"', "대상 AI 에 황사원(contest) 영업부 전용 옵션(data-all=hide)이 없습니다");
  assertNotIncludes(memberBlock, 'data-member="contest"', "회의 참여자 옵션에 contest 가 들어 있으면 안 됩니다(릴레이 MEETING_SOURCES 미포함)");
  assertIncludes(CSS, ".avi-team.avi-all", "전직원 방 아바타 CSS(.avi-team.avi-all)가 없습니다");
});

test("방 목록 맨 위에 전직원 방(all · 14명 · 고정)이 보인다", async () => {
  const app = await makeApp();
  try {
    const rows = Array.from(app.doc.querySelectorAll("#room-list .room-row")).map((row) =>
      row.getAttribute("data-room")
    );
    assertEqual(rows[0], "all", "전직원 방이 채팅방 목록 맨 위가 아닙니다: " + rows.join(","));
    const row = app.doc.querySelector('#room-list [data-room="all"]');
    assert(row, "방 목록에 전직원 방(all)이 없습니다");
    assertIncludes(row.textContent, "전직원 방", "방 이름이 '전직원 방'이 아닙니다");
    assertEqual(
      row.querySelector(".row-members").textContent,
      "14",
      "전직원 방 인원이 14명(사장님 + 전 직원 13인)이 아닙니다"
    );
    assert(row.querySelector(".row-pin"), "전직원 방에 고정 표시가 없습니다");
    assert(row.querySelector(".avi-team.avi-all"), "전직원 방 아바타가 없습니다");
  } finally {
    close(app);
  }
});

test("전직원 방을 열면 제목·인원(14)·1회 지시 기본 대상(백부장)·전 직원 13인 안내가 보인다", async () => {
  const app = await makeApp();
  try {
    app.doc.querySelector('#room-list [data-room="all"]').click();
    await flush();
    assertEqual(app.doc.getElementById("room-title").textContent, "전직원 방", "방 제목이 '전직원 방'이 아닙니다");
    assertEqual(app.doc.getElementById("room-members").textContent, "14", "방 인원이 14명이 아닙니다");
    const chips = app.doc.getElementById("composer-chips").textContent;
    assertIncludes(chips, "1회 지시", "1회 지시 칩이 없습니다");
    assertIncludes(chips, "백부장", "전직원 방 1회 지시 기본 대상이 백부장이 아닙니다");
    const notice = app.doc.getElementById("room-notice-text").textContent;
    assertIncludes(notice, "전 직원 13인", "방 안내에 '전 직원 13인'이 없습니다");
    [
      "백부장", "박과장", "이과장", "김대리", "현대리", "차주임",
      "조계장", "지사원", "최계장", "심계장", "손사원", "마사원", "강이사",
    ].forEach((name) => {
      assertIncludes(notice, name, "전직원 방 안내에 " + name + " 이 없습니다");
    });
  } finally {
    close(app);
  }
});

test("전직원 방 1회 지시 — 기본 대상은 백부장이고 room all 로 가며 전 직원을 대상으로 고를 수 있다", async () => {
  const app = await makeApp();
  try {
    app.doc.querySelector('#room-list [data-room="all"]').click();
    await flush();
    const targetOpts = Array.from(app.doc.querySelectorAll("#target-row .opt"));
    assertEqual(targetOpts.length, 14, "대상 AI 옵션이 14명이 아닙니다");
    targetOpts.forEach((opt) => {
      if (opt.getAttribute("data-target") === "contest") {
        assertEqual(opt.hidden, true, "전직원 방에서 황사원(contest) 대상 옵션은 숨겨져야 합니다(릴레이 ALL_STAFF_SOURCES 미포함)");
        return;
      }
      assertEqual(opt.hidden, false, "전직원 방에서 대상 옵션 " + opt.getAttribute("data-target") + " 이 숨겨져 있습니다");
    });
    const memberOpts = Array.from(app.doc.querySelectorAll("#member-row .opt"));
    assertEqual(memberOpts.length, 13, "회의 참여자 옵션이 13명이 아닙니다");
    memberOpts.forEach((opt) => {
      assertEqual(opt.hidden, false, "전직원 방에서 참여자 옵션 " + opt.getAttribute("data-member") + " 이 숨겨져 있습니다");
    });

    app.doc.getElementById("chat-input").value = "전사 공지 부탁드립니다";
    app.doc.getElementById("chat-send").click();
    await flush();
    const sent = app.calls.send[0];
    assert(sent, "전직원 방 1회 지시 전송이 나가지 않았습니다");
    assertEqual(sent.source, "pickle", "전직원 방 기본 대상 source 가 pickle 이 아닙니다");
    assertEqual(sent.room, "all", "전직원 방 1회 지시 room 이 all 이 아닙니다");
    assertEqual(sent.meeting_turns, 1, "1회 지시인데 meeting_turns 가 1이 아닙니다");
    assertEqual(sent.participants, undefined, "1회 지시에 participants 가 붙었습니다");

    app.doc.querySelector('#target-row .opt[data-target="asset"]').click();
    await flush();
    assertIncludes(app.doc.getElementById("composer-chips").textContent, "강이사", "대상 변경 칩이 강이사로 바뀌지 않았습니다");
    app.doc.getElementById("chat-input").value = "자산운용실 전사 공유 부탁드립니다";
    app.doc.getElementById("chat-send").click();
    await flush();
    const second = app.calls.send[1];
    assert(second, "강이사 대상 전송이 나가지 않았습니다");
    assertEqual(second.source, "asset", "강이사 대상 source 가 asset 이 아닙니다");
    assertEqual(second.room, "all", "전직원 방 1회 지시 room 이 all 이 아닙니다");
  } finally {
    close(app);
  }
});

test("전직원 방 회의는 전 직원 13인 기본 참여(room all)이고 참여자를 고를 수 있다", async () => {
  const app = await makeApp();
  try {
    app.doc.querySelector('#room-list [data-room="all"]').click();
    await flush();
    app.doc.getElementById("mode-meeting").click();
    await flush();
    const opts = Array.from(app.doc.querySelectorAll("#member-row .opt"));
    assertEqual(opts.filter((opt) => !opt.hidden).length, 13, "전직원 방 회의 참여자 옵션이 13명이 아닙니다");
    opts.forEach((opt) => {
      assertEqual(
        opt.classList.contains("is-on"),
        true,
        "전직원 방 기본 참여자가 아닙니다: " + opt.getAttribute("data-member")
      );
    });
    const chips = app.doc.getElementById("composer-chips").textContent;
    assertIncludes(chips, "전직원 회의", "회의 칩이 전직원 회의가 아닙니다");
    assertIncludes(chips, "2회씩 (26턴)", "13명 × 2회 = 26턴이 아닙니다");
    assertIncludes(app.doc.getElementById("sheet-room-note").textContent, "13인", "시트 안내에 13인이 없습니다");

    app.doc.querySelector('#member-row .opt[data-member="marketing"]').click();
    await flush();
    assertEqual(
      app.doc.querySelector('#member-row .opt[data-member="marketing"]').classList.contains("is-on"),
      false,
      "이과장 참여자 선택 해제가 안 됐습니다"
    );
    app.doc.getElementById("chat-input").value = "전사 회의 안건";
    app.doc.getElementById("chat-send").click();
    await flush();
    const sent = app.calls.send[0];
    assert(sent, "전직원 방 회의 전송이 나가지 않았습니다");
    const expected = ALL_STAFF_SOURCES.filter((source) => source !== "marketing");
    assertEqual(JSON.stringify(sent.participants), JSON.stringify(expected), "전직원 방 회의 참여자 순서·구성이 다릅니다");
    assertEqual(sent.room, "all", "전직원 방 회의 room 이 all 이 아닙니다");
    assertEqual(sent.meeting_turns, 24, "2회씩 × 12명 = 24턴이 아닙니다");
  } finally {
    close(app);
  }
});

test("전직원 방(all) 항목은 전직원 방 미리보기·대화에 보이고 부서 방 전용 항목은 섞이지 않는다", async () => {
  const allItem = item({
    id: "msg_all_1",
    message: "전사 공지 — 금요일 오후 3시 조기 마감",
    reply: "전사 공지 확인했습니다. 전 직원에게 전달할게요",
    source: "pickle",
    topic: "전사 공지",
    room: "all",
  });
  const salesItem = item({
    id: "msg_all_sales_only",
    message: "로얄캐닌 매장 프로모션 정리",
    reply: "로얄캐닌 매장 프로모션 표로 정리했습니다",
    source: "gemini",
    room: "sales",
  });
  const mgmtItem = item({
    id: "msg_all_mgmt_only",
    message: "12월 정산 부탁",
    reply: "12월 정산 장부에 반영했습니다",
    source: "finance",
    room: "mgmt",
  });
  const creativeItem = item({
    id: "msg_all_creative_only",
    message: "썸네일 시안 부탁",
    reply: "썸네일 시안 세 컷 올렸습니다",
    source: "creative",
    room: "creative",
  });
  const app = await makeApp({ feed: [allItem, salesItem, mgmtItem, creativeItem] });
  try {
    const row = app.doc.querySelector('#room-list [data-room="all"]');
    assertIncludes(row.textContent, "전사 공지 확인", "전직원 방 미리보기에 전직원 방 항목이 없습니다");
    assertIncludes(row.textContent, "백부장", "전직원 방 미리보기에 발신자(백부장)가 없습니다");
    assertNotIncludes(row.textContent, "로얄캐닌 매장", "전직원 방 미리보기에 영업부 방 항목이 섞였습니다");
    assertNotIncludes(row.textContent, "12월 정산 장부", "전직원 방 미리보기에 경영지원부 방 항목이 섞였습니다");
    assertNotIncludes(row.textContent, "썸네일 시안 세 컷", "전직원 방 미리보기에 크리에이티브팀 방 항목이 섞였습니다");

    row.click();
    await flush();
    const log = app.doc.getElementById("chat-log").textContent;
    assertIncludes(log, "금요일 오후 3시 조기 마감", "전직원 방에 사장님 지시가 없습니다");
    assertIncludes(log, "전사 공지 확인했습니다", "전직원 방에 백부장 답변이 없습니다");
    assertNotIncludes(log, "로얄캐닌 매장", "전직원 방에 영업부 항목이 보입니다");
    assertNotIncludes(log, "12월 정산 부탁", "전직원 방에 경영지원부 항목이 보입니다");
    assertNotIncludes(log, "썸네일 시안 부탁", "전직원 방에 크리에이티브팀 항목이 보입니다");
  } finally {
    close(app);
  }
});

test("협조(room=all) 항목은 전직원 방에도 모이고, 부서 방 노출 범위(PR #4)는 그대로다", async () => {
  const coop = item({
    id: "msg_all_coop",
    message:
      "[직원 직접 발신] 이과장(marketing) → 심계장(creative)\n[타 부서 협조: 썸네일 제작]\n블로그 썸네일 부탁드립니다",
    topic: "[타 부서 협조: 썸네일 제작] 블로그 썸네일",
    source: "creative",
    room: "all",
    reply: "협조 접수 — 썸네일 시안 두 컷 올렸습니다",
    direct_send: true,
    from_source: "marketing",
    from_label: "이과장",
    to_sources: ["creative"],
    cooperation: true,
    cooperation_reason: "썸네일 제작",
  });
  const app = await makeApp({ feed: [coop] });
  try {
    const rowText = (key) => app.doc.querySelector('#room-list [data-room="' + key + '"]').textContent;
    assertIncludes(rowText("all"), "시안 두 컷", "전직원 방 미리보기에 room=all 협조 항목이 없습니다");
    assertIncludes(rowText("sales"), "시안 두 컷", "발신자(이과장)의 영업부 방 미리보기에 협조 항목이 없습니다");
    assertIncludes(rowText("creative"), "시안 두 컷", "수신자(심계장)의 크리에이티브팀 방 미리보기에 협조 항목이 없습니다");
    assertNotIncludes(rowText("mgmt"), "시안 두 컷", "무관한 경영지원부 방 미리보기에 협조 항목이 보입니다");

    app.doc.querySelector('#room-list [data-room="all"]').click();
    await flush();
    const log = app.doc.getElementById("chat-log").textContent;
    assertIncludes(log, "🤝 타 부서 협조: 썸네일 제작", "전직원 방에 협조 알약이 없습니다");
    assertIncludes(log, "이과장 → 심계장", "전직원 방에 직접 발신 알약이 없습니다");
    assertIncludes(log, "블로그 썸네일 부탁드립니다", "전직원 방에 협조 요청 본문이 없습니다");
  } finally {
    close(app);
  }
});

test("전직원 방 대기 배지·배너·••• 는 실제 답변 대기만 세고 reply_required:false 는 띄우지 않는다 (v52 방어 유지)", async () => {
  const noReply = item({
    id: "msg_all_noreply",
    message: "발신 전용 전사 공지",
    source: "pickle",
    status: "pending",
    reply: null,
    reply_required: false,
    room: "all",
    created_at: ago(90),
    replied_at: null,
  });
  const waiting = item({
    id: "msg_all_waiting",
    message: "전사 지시",
    source: "team1",
    status: "pending",
    reply: null,
    reply_required: true,
    room: "all",
    topic: "전사 지시",
    created_at: ago(30),
    replied_at: null,
  });
  const app = await makeApp({ feed: [noReply, waiting] });
  try {
    assertEqual(app.doc.getElementById("tab-badge").textContent, "1", "전체 대기 건수가 1이 아닙니다");
    const row = app.doc.querySelector('#room-list [data-room="all"]');
    assertEqual(row.querySelector(".badge").textContent, "1", "전직원 방 배지 대기 건수가 1이 아닙니다");
    assertIncludes(row.querySelector(".row-preview").textContent, "답변 작성 중", "전직원 방 미리보기에 '답변 작성 중…'이 없습니다");
    row.click();
    await flush();
    assertEqual(app.doc.getElementById("room-back-count").textContent, "1", "뒤로 버튼 대기 건수가 1이 아닙니다");
    assertEqual(
      app.doc.getElementById("room-notice-text").textContent,
      "⏳ 박과장 답변을 기다리는 중",
      "전직원 방 공지 배너가 실제 대기 1건만 세지 않았습니다"
    );
    assertEqual(app.doc.querySelectorAll("#chat-log .bubble.typing").length, 1, "응답중(•••) 말풍선이 1개가 아닙니다");
  } finally {
    close(app);
  }
});

test("제9조 확장 — 강이사(asset) 옵션은 전직원 방에서만 보인다", async () => {
  const app = await makeApp();
  try {
    app.doc.querySelector('#room-list [data-room="sales"]').click();
    await flush();
    assertEqual(app.doc.querySelector('#target-row .opt[data-target="asset"]').hidden, true, "영업부 방에서 강이사 대상 옵션이 보입니다");
    app.doc.getElementById("room-back").click();
    await flush();
    app.doc.querySelector('#room-list [data-room="creative"]').click();
    await flush();
    assertEqual(app.doc.querySelector('#target-row .opt[data-target="asset"]').hidden, true, "크리에이티브팀 방에서 강이사 대상 옵션이 보입니다");
    app.doc.getElementById("room-back").click();
    await flush();
    app.doc.querySelector('#room-list [data-room="all"]').click();
    await flush();
    assertEqual(app.doc.querySelector('#target-row .opt[data-target="asset"]').hidden, false, "전직원 방에서 강이사 대상 옵션이 숨겨져 있습니다");
  } finally {
    close(app);
  }
});

/* ------------------------------------------------------------------ v55 운영규칙 제10조 */
/* v55 — 직원 탭 하단에 운영규칙 섹션(제1조~제10조) 복원·신설. 제1~9조는 업무현황판 RULES 원문을 접이식(details)으로,
 * 제10조(업무용 서비스·계정 아이디 기준)는 기본 펼침(open)으로 4개 카테고리 표·리스트를 바로 보여 준다. */
function rulesHtml() {
  const view = orgViewHtml();
  const start = view.indexOf('id="org-rules"');
  assert(start !== -1, "직원 탭(view-org)에 운영규칙 섹션(#org-rules)이 없습니다");
  return view.slice(start);
}

test("v55 — 직원 탭 하단(조직도 아래)에 운영규칙 섹션(제1조~제10조)이 있다", () => {
  const view = orgViewHtml();
  const rulesAt = view.indexOf('id="org-rules"');
  const chartAt = view.indexOf('class="org-chart"');
  assert(chartAt !== -1, "조직도(org-chart)를 찾지 못했습니다");
  assert(rulesAt > chartAt, "운영규칙 섹션이 조직도 아래에 있지 않습니다");
  assertIncludes(view, '<h2 class="section-title" id="org-rules-title">운영규칙', "운영규칙 섹션 제목이 없습니다");
  assertIncludes(view, "제1조~제10조", "운영규칙 섹션에 제1조~제10조 표기가 없습니다");
  const html = rulesHtml();
  const nos = [];
  const re = /<details class="rule-card[^"]*" data-rule="(제\d+조)"/g;
  let hit = re.exec(html);
  while (hit) {
    nos.push(hit[1]);
    hit = re.exec(html);
  }
  const expected = [];
  for (let n = 1; n <= 10; n += 1) expected.push("제" + n + "조");
  assertEqual(nos.join(","), expected.join(","), "운영규칙 접이식 카드가 제1조~제10조 순서가 아닙니다");
  expected.forEach((no) => {
    assertIncludes(html, '<span class="rule-no">' + no + "</span>", no + " 번호 배지가 없습니다");
  });
});

test("v55 — 제1조~제9조는 접이식(details)으로 접혀 있고 제10조만 기본 펼침(open)이다", () => {
  const html = rulesHtml();
  const re = /<details class="rule-card([^"]*)" data-rule="(제\d+조)"([^>]*)>/g;
  const folds = [];
  let hit = re.exec(html);
  while (hit) {
    folds.push({ cls: hit[1], no: hit[2], attrs: hit[3] });
    hit = re.exec(html);
  }
  assertEqual(folds.length, 10, "운영규칙 details 카드가 10개가 아닙니다");
  folds.forEach((f, i) => {
    const isOpen = /\sopen(?:\s|=|$)/.test(f.attrs);
    if (f.no === "제10조") {
      assert(isOpen, "제10조가 기본 펼침(open)이 아닙니다");
      assertIncludes(f.cls, "rule-account", "제10조 카드에 rule-account 클래스가 없습니다");
    } else {
      assert(!isOpen, f.no + " 가 기본 펼침 상태입니다(접이식이어야 함)");
    }
    if (i === 9) assertEqual(f.no, "제10조", "마지막 조항이 제10조가 아닙니다");
  });
  const summaries = html.match(/<summary class="rule-head">/g) || [];
  assertEqual(summaries.length, 10, "접이식 머리말(summary.rule-head)이 10개가 아닙니다");
  const briefs = html.match(/<span class="rule-brief">/g) || [];
  assertEqual(briefs.length, 10, "조항별 핵심 요약 1줄(rule-brief)이 10개가 아닙니다");
});

test("v55 — 제1조~제9조는 업무현황판 RULES 최신 원문을 그대로 수록한다", () => {
  const html = rulesHtml();
  const titles = [
    ["제1조", "조사·승인 후 실행"],
    ["제2조", "대리 설문·자동 가입 금지"],
    ["제3조", "내부·개인정보 비공개"],
    ["제4조", "정기 루틴 준수"],
    ["제5조", "단일 주제·간결 보고"],
    ["제6조", "검증·정산 기준"],
    ["제7조", "브랜드·톤 통일"],
    ["제8조", "최종 결정·시스템 이관"],
    ["제9조", "부서 회의 분리 원칙"],
  ];
  titles.forEach(([no, title]) => {
    const re = new RegExp('<span class="rule-no">' + no + '</span>\\s*<b>' + title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "</b>");
    assert(re.test(html), no + " 제목이 업무현황판 원문과 다릅니다: " + title);
  });
  [
    "사전 조사 후 사장님 승인",
    "원고·썸네일만 전달",
    "본인인증·캡차 통과·임의 계정 가입·설문 패널 대리 응답",
    "조회 전용",
    "비밀키",
    "06:50 버드 브리핑 메일",
    "07:00 아침 통합 브리핑",
    "09:00·13:00·19:00",
    "23:00 일일 업무 회고",
    "23:50 일일 결론 정리 및 요약 이미지화",
    "판정 | 근거 | 다음 액션",
    "교차검증 6항목",
    "재무 정산 6필드",
    "매일의 기회를 당신의 궤도로",
    "#0B192C",
    "#2EC4B6",
    "백부장",
    "최계장",
    "전사 시스템 접근",
    "@choigyeonghui99",
    "2본부 9팀 12인",
  ].forEach((phrase) => assertIncludes(html, phrase, "제1조~제9조 원문 문구가 빠졌습니다: " + phrase));
});

test("v55 — 제10조는 4개 카테고리와 계정 아이디·로그인 방식을 빠짐없이 수록한다", () => {
  const html = rulesHtml();
  [
    "① 핵심 메일·클라우드·개발/인프라",
    "② 수익·콘텐츠·SNS·간편인증",
    "③ 설문 패널 (조회 전용 · 8곳)",
    "④ 공모전·이벤트·공공기관",
  ].forEach((cat) => assertIncludes(html, cat, "제10조 카테고리 제목이 없습니다: " + cat));
  [
    "업무용 서비스·계정 아이디 기준",
    "dnt***@gmail.com",
    "dnt***@naver.com",
    "dntjd1698",
    "younova1111",
    "dntjd1698-arch",
    "yws***@hanmail.net",
    "010-****-1698",
    "전체 이메일·연락처 원문은 비공개 'YOUNOVA 업무현황판' 미니앱 제10조에서 확인할 수 있습니다.",
    "ttorong216",
    "younova-co",
    "younova-relay-files",
    "살림한끗",
    "Google / Gmail / Drive / AI Studio",
    "네이버",
    "GitHub",
    "Cloudflare",
    "Vercel",
    "iCloud",
    "카카오",
    "LINE 크리에이터스 마켓",
    "유튜브 쇼츠",
    "PayPal",
    "나우앤서베이",
    "패널파워",
    "라임",
    "티패널",
    "입소스아이세이",
    "키위서베이",
    "패널나우",
    "한국리서치",
    "커리어넷",
    "그린대로",
    "아산시",
    "꿈마루",
    "EBS",
    "코레일",
    "엘포인트",
    "국민신문고",
    "모두의소통",
    "국민생각함",
    "입법예고",
    "부산시",
    "하남시",
    "AI 조회 중단",
  ].forEach((token) => assertIncludes(html, token, "제10조 수록 내용이 빠졌습니다: " + token));
  [
    "nownsurvey.com",
    "panel.co.kr",
    "lime-in.co.kr",
    "tpanel.kr",
    "ipsosisay.com",
    "kiwisurvey.kr",
    "panelnow.co.kr",
    "hrc-ms.com",
    "career.go.kr",
    "greendaero.go.kr",
    "asan.go.kr",
    "dreammaru.or.kr",
    "ebs.co.kr",
    "ebsai.co.kr",
    "korail.com",
    "lpoint.com",
    "epeople.go.kr",
    "modu.go.kr",
    "withpeople.go.kr",
    "ips.go.kr",
    "kakao.com",
    "line.me",
  ].forEach((domain) => assertIncludes(html, domain, "제10조 서비스 주소가 빠졌습니다: " + domain));
  assertIncludes(README, "제10조", "README 에 운영규칙 제10조 반영 설명이 없습니다");
});

test("v55 — 운영규칙 섹션에 비밀번호·API 키·토큰 등 민감값이 포함되지 않는다", () => {
  const html = rulesHtml();
  assertIncludes(html, "비밀번호·API 키·토큰 등 민감값은 포함하지 않고", "제10조에 민감값 미수록 원칙 문구가 없습니다");
  assertNotIncludes(html, 'type="password"', "운영규칙 섹션에 비밀번호 입력란이 있습니다");
  const forbidden = [
    [/(?:password|passwd|pwd|pw)\s*[:=]/i, "비밀번호 할당 형식"],
    [/(?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|secret[_-]?key)\s*[:=]/i, "키·토큰 할당 형식"],
    [/ghp_[A-Za-z0-9]{10,}/, "GitHub 토큰 패턴"],
    [/github_pat_[A-Za-z0-9_]{10,}/, "GitHub PAT 패턴"],
    [/sk-[A-Za-z0-9]{10,}/, "API 시크릿 키 패턴"],
    [/AIza[0-9A-Za-z_\-]{10,}/, "Google API 키 패턴"],
    [/Bearer\s+[A-Za-z0-9._-]{8,}/, "Bearer 토큰 패턴"],
    [/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, "JWT 패턴"],
    [/[A-Za-z0-9+\/]{40,}={0,2}/, "긴 토큰·해시 형태 문자열"],
  ];
  forbidden.forEach(([re, label]) => {
    const hit = re.exec(html);
    assert(!hit, "운영규칙 섹션에 " + label + " 로 보이는 값이 있습니다: " + (hit && hit[0].slice(0, 24)));
  });
});

test("v55 — 직원 탭을 열면 운영규칙 10개 조항이 렌더링되고 콘솔 오류가 없다", async () => {
  const app = await makeApp();
  try {
    app.doc.querySelector('#tabbar [data-tab="org"]').click();
    await flush();
    assertEqual(app.doc.getElementById("view-org").hidden, false, "직원 탭이 열리지 않았습니다");
    const box = app.doc.getElementById("org-rules");
    assert(box, "직원 탭에 운영규칙 섹션(#org-rules)이 렌더링되지 않았습니다");
    const folds = box.querySelectorAll("details.rule-card");
    assertEqual(folds.length, 10, "직원 탭 운영규칙 조항이 10개가 아닙니다");
    assertEqual(folds[0].getAttribute("data-rule"), "제1조", "첫 조항이 제1조가 아닙니다");
    assertEqual(folds[9].getAttribute("data-rule"), "제10조", "마지막 조항이 제10조가 아닙니다");
    assertEqual(folds[9].hasAttribute("open"), true, "제10조가 기본 펼침이 아닙니다");
    for (let i = 0; i < 9; i += 1) {
      assertEqual(folds[i].hasAttribute("open"), false, folds[i].getAttribute("data-rule") + " 가 기본 펼침입니다");
    }
    assert(folds[9].textContent.indexOf("dnt***@gmail.com") !== -1, "제10조 본문에 마스킹된 계정 아이디가 렌더링되지 않았습니다");
    assert(folds[9].textContent.indexOf("전체 이메일·연락처 원문은 비공개 'YOUNOVA 업무현황판' 미니앱 제10조에서 확인할 수 있습니다.") !== -1, "제10조 안내 문구에 비공개 미니앱 안내 1줄이 렌더링되지 않았습니다");
    const cats = folds[9].querySelectorAll(".rule-cat-title");
    assertEqual(cats.length, 4, "제10조 카테고리 제목이 4개가 아닙니다");
    assertEqual(app.errors.length, 0, "콘솔 오류: " + app.errors.join(" | "));
  } finally {
    close(app);
  }
});

test("v55 — 공개 앱 코드에 원본 휴대폰 번호·이메일 주소가 노출되지 않는다(마스킹 패치)", () => {
  const skipDirs = new Set([".git", "node_modules", "tests", "assets", "browser"]);
  const textExt = /\.(html|js|css|md|json|webmanifest|txt)$/i;
  const files = [];
  (function walk(dir) {
    fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
      if (entry.isDirectory()) {
        if (!skipDirs.has(entry.name)) walk(path.join(dir, entry.name));
      } else if (textExt.test(entry.name) || entry.name === ".nojekyll") {
        files.push(path.join(dir, entry.name));
      }
    });
  })(ROOT);
  assert(files.indexOf(path.join(ROOT, "index.html")) !== -1, "검사 대상에 index.html 이 없습니다");
  // 원본 값은 공개 저장소 테스트 파일에도 문자열로 남기지 않는다(스캔 대상 패턴은 base64 로만 둔다).
  const decode = (b64) => Buffer.from(b64, "base64").toString("utf8");
  const rawPhone = decode("MDEwLTUzNzgtMTY5OA==");
  const rawEmails = [decode("ZG50amQxNjk4QGdtYWlsLmNvbQ=="), decode("ZG50amQxNjk4QG5hdmVyLmNvbQ=="), decode("eXdzLTRAaGFubWFpbC5uZXQ=")];
  const phoneTail = rawPhone.split("-").slice(1).join("-");
  const forbidden = [
    [rawPhone, "원본 휴대폰 번호"],
    [phoneTail, "원본 휴대폰 번호 뒷자리"],
    [rawEmails[0], "원본 이메일 주소(gmail)"],
    [rawEmails[1], "원본 이메일 주소(naver)"],
    [rawEmails[2], "원본 이메일 주소(hanmail)"],
  ];
  files.forEach((file) => {
    const text = fs.readFileSync(file, "utf8");
    forbidden.forEach(([needle, label]) => {
      assertNotIncludes(text, needle, path.relative(ROOT, file) + " 에 " + label + " 가 노출되어 있습니다");
    });
  });
  const html = rulesHtml();
  const masked = ["010-****-1698", "dnt***@gmail.com", "dnt***@naver.com", "yws***@hanmail.net"];
  masked.forEach((token) => assertIncludes(html, token, "제10조에 마스킹 값이 없습니다: " + token));
  // 일반 아이디는 마스킹하지 않고 그대로 둔다.
  ["dntjd1698", "younova1111", "dntjd1698-arch"].forEach((token) => assertIncludes(html, token, "일반 아이디가 누락됐습니다: " + token));
});

/* ------------------------------------------------------------------ v56 운영규칙 전체 펼치기/접기 */
/* v56 — 직원 탭 운영규칙 상단에 '전체 펼치기 / 전체 접기' 토글 버튼을 두고,
 * 제1조~제10조 details.rule-fold 를 일괄 여닫는다. 모두 펼쳐져 있으면 '전체 접기'(aria-pressed="true"),
 * 하나라도 접혀 있으면 '전체 펼치기'(aria-pressed="false")로 라벨과 상태를 맞춘다. */
test("v56 — 운영규칙 헤더에 '전체 펼치기 / 전체 접기' 토글 버튼이 있다", () => {
  const view = orgViewHtml();
  const headAt = view.indexOf('class="rule-head-row"');
  const rulesAt = view.indexOf('id="org-rules"');
  assert(headAt !== -1, "운영규칙 헤더 행(rule-head-row)이 없습니다");
  assert(rulesAt > headAt, "운영규칙 헤더 행이 운영규칙 목록(#org-rules) 위에 있지 않습니다");
  const head = view.slice(headAt, rulesAt);
  assertIncludes(head, 'id="org-rules-title"', "운영규칙 제목이 헤더 행에 없습니다");
  assertIncludes(head, "운영규칙", "운영규칙 제목 문구가 헤더 행에 없습니다");
  const hit = /<button[^>]*id="org-rules-toggle"[^>]*>([^<]*)<\/button>/.exec(head);
  assert(hit, "전체 펼치기/접기 토글 버튼(#org-rules-toggle)이 운영규칙 헤더에 없습니다");
  const btn = hit[0];
  assertIncludes(btn, 'type="button"', "토글 버튼에 type=\"button\" 이 없습니다");
  assertIncludes(btn, 'class="rule-toggle"', "토글 버튼에 rule-toggle 클래스가 없습니다");
  assertIncludes(btn, 'aria-controls="org-rules"', "토글 버튼에 aria-controls=\"org-rules\" 가 없습니다");
  assertIncludes(btn, 'aria-pressed="false"', "토글 버튼 초기 aria-pressed 가 false 가 아닙니다");
  assertEqual(hit[1].trim(), "전체 펼치기", "토글 버튼 초기 라벨이 '전체 펼치기'가 아닙니다");
  assertIncludes(CSS, ".rule-head-row", "style.css 에 .rule-head-row 스타일이 없습니다");
  assertIncludes(CSS, ".rule-toggle", "style.css 에 .rule-toggle 스타일이 없습니다");
  assertIncludes(APP, "initRuleToggle", "js/app.js 에 토글 초기화(initRuleToggle)가 없습니다");
  assertIncludes(README, "전체 펼치기", "README 에 운영규칙 전체 펼치기/접기 설명이 없습니다");
});

test("v56 — 토글 버튼을 누르면 제1조~제10조가 일괄 펼쳐지고 일괄 접힌다", async () => {
  const app = await makeApp();
  try {
    app.doc.querySelector('#tabbar [data-tab="org"]').click();
    await flush();
    const btn = app.doc.getElementById("org-rules-toggle");
    assert(btn, "토글 버튼이 렌더링되지 않았습니다");
    const folds = Array.from(app.doc.querySelectorAll("#org-rules details.rule-fold"));
    assertEqual(folds.length, 10, "운영규칙 details 카드가 10개가 아닙니다");
    assertEqual(btn.textContent.trim(), "전체 펼치기", "초기 버튼 라벨이 '전체 펼치기'가 아닙니다");
    assertEqual(btn.getAttribute("aria-pressed"), "false", "초기 aria-pressed 가 false 가 아닙니다");
    assertEqual(btn.getAttribute("data-state"), "collapsed", "초기 data-state 가 collapsed 가 아닙니다");

    btn.click();
    await flush();
    assert(folds.every((d) => d.open), "토글 클릭 후 펼쳐지지 않은 조항이 있습니다");
    assertEqual(btn.textContent.trim(), "전체 접기", "모두 펼친 뒤 버튼 라벨이 '전체 접기'가 아닙니다");
    assertEqual(btn.getAttribute("aria-pressed"), "true", "모두 펼친 뒤 aria-pressed 가 true 가 아닙니다");
    assertEqual(btn.getAttribute("data-state"), "expanded", "모두 펼친 뒤 data-state 가 expanded 가 아닙니다");
    assertEqual(btn.getAttribute("aria-label"), "운영규칙 제1조~제10조 전체 접기", "모두 펼친 뒤 aria-label 이 다릅니다");

    btn.click();
    await flush();
    assert(folds.every((d) => !d.open), "토글 클릭 후 접히지 않은 조항이 있습니다");
    assertEqual(btn.textContent.trim(), "전체 펼치기", "모두 접은 뒤 버튼 라벨이 '전체 펼치기'가 아닙니다");
    assertEqual(btn.getAttribute("aria-pressed"), "false", "모두 접은 뒤 aria-pressed 가 false 가 아닙니다");
    assertEqual(btn.getAttribute("data-state"), "collapsed", "모두 접은 뒤 data-state 가 collapsed 가 아닙니다");

    btn.click();
    await flush();
    assert(folds.every((d) => d.open), "다시 토글 클릭 후 펼쳐지지 않은 조항이 있습니다");
    assertEqual(btn.textContent.trim(), "전체 접기", "다시 모두 펼친 뒤 버튼 라벨이 '전체 접기'가 아닙니다");
    assertEqual(btn.getAttribute("aria-pressed"), "true", "다시 모두 펼친 뒤 aria-pressed 가 true 가 아닙니다");
    assertEqual(app.errors.length, 0, "콘솔 오류: " + app.errors.join(" | "));
  } finally {
    close(app);
  }
});

test("v56 — 개별 조항을 열고 닫으면 토글 버튼 라벨·aria-pressed 가 동기화된다", async () => {
  const app = await makeApp();
  try {
    app.doc.querySelector('#tabbar [data-tab="org"]').click();
    await flush();
    const btn = app.doc.getElementById("org-rules-toggle");
    const folds = Array.from(app.doc.querySelectorAll("#org-rules details.rule-fold"));
    // 제1조를 직접 펼쳐도 제2~9조는 접혀 있으므로 '전체 펼치기' · aria-pressed=false 유지.
    folds[0].querySelector("summary.rule-head").click();
    await flush();
    assertEqual(folds[0].open, true, "제1조가 클릭으로 펼쳐지지 않았습니다");
    assertEqual(btn.textContent.trim(), "전체 펼치기", "개별 펼침 뒤 버튼 라벨이 '전체 펼치기'가 아닙니다");
    assertEqual(btn.getAttribute("aria-pressed"), "false", "개별 펼침 뒤 aria-pressed 가 false 가 아닙니다");

    // 전체 펼치기 → 10개 모두 펼쳐짐 → '전체 접기'.
    btn.click();
    await flush();
    assert(folds.every((d) => d.open), "전체 펼치기 후 펼쳐지지 않은 조항이 있습니다");
    assertEqual(btn.textContent.trim(), "전체 접기", "모두 펼친 뒤 버튼 라벨이 '전체 접기'가 아닙니다");
    assertEqual(btn.getAttribute("aria-pressed"), "true", "모두 펼친 뒤 aria-pressed 가 true 가 아닙니다");

    // 제3조를 직접 접으면 하나라도 접혀 있으므로 '전체 펼치기' · aria-pressed=false.
    folds[2].querySelector("summary.rule-head").click();
    await flush();
    assertEqual(folds[2].open, false, "제3조가 클릭으로 접히지 않았습니다");
    assertEqual(btn.textContent.trim(), "전체 펼치기", "개별 접기 뒤 버튼 라벨이 '전체 펼치기'가 아닙니다");
    assertEqual(btn.getAttribute("aria-pressed"), "false", "개별 접기 뒤 aria-pressed 가 false 가 아닙니다");

    // 다시 제3조를 펼치면 모두 펼쳐진 상태 → '전체 접기'.
    folds[2].querySelector("summary.rule-head").click();
    await flush();
    assertEqual(folds[2].open, true, "제3조가 다시 펼쳐지지 않았습니다");
    assertEqual(btn.textContent.trim(), "전체 접기", "다시 모두 펼친 뒤 버튼 라벨이 '전체 접기'가 아닙니다");
    assertEqual(btn.getAttribute("aria-pressed"), "true", "다시 모두 펼친 뒤 aria-pressed 가 true 가 아닙니다");

    // 브라우저의 toggle 이벤트(제10조를 직접 접음)로도 상태가 동기화된다.
    folds[9].open = false;
    folds[9].dispatchEvent(new app.window.Event("toggle"));
    await flush();
    assertEqual(btn.textContent.trim(), "전체 펼치기", "toggle 이벤트 뒤 버튼 라벨이 '전체 펼치기'가 아닙니다");
    assertEqual(btn.getAttribute("aria-pressed"), "false", "toggle 이벤트 뒤 aria-pressed 가 false 가 아닙니다");
    assertEqual(app.errors.length, 0, "콘솔 오류: " + app.errors.join(" | "));
  } finally {
    close(app);
  }
});

/* v57 — 장기 미접속 시간 표기(formatAgo) · 대기 적체/장기 끊김 경고 배지·상세 패널 */
test("v57 — formatAgo 헬퍼가 분·시간·일 단위로 읽기 쉽게 표시한다", async () => {
  const app = await makeApp();
  try {
    const formatAgo = app.window.aiOfficeFormatAgo;
    assert(typeof formatAgo === "function", "formatAgo 헬퍼(window.aiOfficeFormatAgo)가 노출되지 않았습니다");
    assertEqual(formatAgo(0), "방금", "0분은 '방금'이 아닙니다");
    assertEqual(formatAgo(1), "1분 전", "1분 표기가 다릅니다");
    assertEqual(formatAgo(59), "59분 전", "59분 표기가 다릅니다");
    assertEqual(formatAgo(60), "1시간 전", "60분은 '1시간 전'이어야 합니다");
    assertEqual(formatAgo(90), "1시간 30분 전", "90분 표기가 다릅니다");
    assertEqual(formatAgo(420), "7시간 전", "420분은 '7시간 전'이어야 합니다");
    assertEqual(formatAgo(1439), "23시간 59분 전", "1439분 표기가 다릅니다");
    assertEqual(formatAgo(1440), "1일 전", "24시간은 '1일 전'이어야 합니다");
    assertEqual(formatAgo(2880), "2일 전", "48시간은 '2일 전'이어야 합니다");
  } finally {
    close(app);
  }
});

test("v57 — 7시간 미접속 직원의 연결 태그·타이틀이 '7시간 전'으로 표시된다", async () => {
  const app = await makeApp({
    healthz: healthz({ source_last_seen: { creative: ago(7 * 3600) } }),
  });
  try {
    const card = app.doc.querySelector('.person[data-room="creative"]');
    assert(card, "심계장 카드(.person[data-room=creative])가 없습니다");
    const dot = card.querySelector(".presence-dot");
    assertEqual(dot.getAttribute("data-presence"), "stale", "7시간 전 확인인데 끊김(stale)이 아닙니다");
    const tag = card.querySelector(".tag-presence");
    assert(tag, "심계장 카드에 확인 시각 태그가 없습니다");
    assertIncludes(tag.textContent, "끊김", "끊김 표시가 없습니다");
    assertIncludes(tag.textContent, "7시간 전", "태그가 '7시간 전'으로 표시되지 않습니다: " + tag.textContent);
    assertNotIncludes(tag.textContent, "420분", "태그에 분 단위(420분)가 남아 있습니다");
    assertIncludes(card.title, "7시간 전", "카드 타이틀에 '7시간 전'이 없습니다: " + card.title);
    assertNotIncludes(card.title, "420분", "카드 타이틀에 분 단위(420분)가 남아 있습니다");
  } finally {
    close(app);
  }
});

test("v57 — 장기 끊김·대기 적체 요약 배지가 뜨고 클릭하면 상세 알림이 열린다", async () => {
  const app = await makeApp({
    healthz: healthz({
      creative_pending: 1,
      source_last_seen: { creative: ago(7 * 3600), pickle: ago(30) },
    }),
  });
  try {
    const badge = app.doc.getElementById("presence-alert");
    assert(badge, "요약 경고 배지(#presence-alert)가 없습니다");
    assertEqual(badge.hidden, false, "장기 끊김·대기 적체가 있는데 경고 배지가 숨겨져 있습니다");
    assertIncludes(badge.textContent, "⚠️", "경고 배지에 경고 아이콘이 없습니다");
    assertIncludes(badge.textContent, "끊김 1명", "경고 배지의 끊김 인원이 '1명'이 아닙니다: " + badge.textContent);
    assertIncludes(badge.textContent, "대기 적체: 심계장 1건", "경고 배지의 대기 적체 요약이 다릅니다: " + badge.textContent);

    const card = app.doc.querySelector('.person[data-room="creative"]');
    const tag = card.querySelector(".tag-presence");
    assertEqual(tag.textContent, "대기 1건 · 끊김", "개별 카드 태그가 '대기 1건 · 끊김'이 아닙니다: " + tag.textContent);
    assertEqual(tag.getAttribute("data-stuck"), "true", "개별 카드 태그에 data-stuck=true 가 없습니다");
    assert(card.classList.contains("is-stuck"), "적체 카드에 is-stuck 클래스가 없습니다");
    assertIncludes(card.title, "대기 1건", "적체 카드 타이틀에 대기 건수가 없습니다: " + card.title);

    const panel = app.doc.getElementById("presence-alert-panel");
    assert(panel, "상세 알림 패널(#presence-alert-panel)이 없습니다");
    assertEqual(panel.hidden, true, "상세 알림 패널이 처음부터 열려 있습니다");
    badge.click();
    await flush();
    assertEqual(panel.hidden, false, "경고 배지를 눌렀는데 상세 알림 패널이 열리지 않습니다");
    assertEqual(badge.getAttribute("aria-expanded"), "true", "패널을 연 뒤 aria-expanded 가 true 가 아닙니다");
    assertIncludes(panel.textContent, "심계장", "상세 알림에 심계장이 없습니다");
    const row = panel.querySelector('[data-alert-room="creative"]');
    assert(row, "상세 알림에 심계장 항목([data-alert-room=creative])이 없습니다");
    row.click();
    await flush();
    assert(card.classList.contains("is-alert-focus"), "알림 항목을 눌렀는데 해당 직원 카드가 강조되지 않습니다");
    badge.click();
    await flush();
    assertEqual(panel.hidden, true, "배지를 다시 눌렀는데 상세 알림 패널이 닫히지 않습니다");
    assertEqual(badge.getAttribute("aria-expanded"), "false", "패널을 닫은 뒤 aria-expanded 가 false 가 아닙니다");
  } finally {
    close(app);
  }
});

test("v57 — /healthz source_health(신규)의 last_seen_at·pending 으로 끊김·적체를 표시한다", async () => {
  const app = await makeApp({
    healthz: healthz({
      source_last_seen: {},
      source_health: {
        creative: { status: "stale", last_seen_at: ago(2 * 3600), stale_seconds: 7200, pending: 2, oldest_pending_seconds: 3600 },
        team1: { status: "live", last_seen_at: ago(30), stale_seconds: 0, pending: 0, oldest_pending_seconds: null },
      },
    }),
  });
  try {
    const card = app.doc.querySelector('.person[data-room="creative"]');
    assertEqual(card.querySelector(".presence-dot").getAttribute("data-presence"), "stale", "source_health 2시간 전 확인인데 끊김(stale)이 아닙니다");
    const tag = card.querySelector(".tag-presence");
    assertEqual(tag.textContent, "대기 2건 · 끊김", "source_health pending 2건 카드 태그가 다릅니다: " + tag.textContent);
    assertIncludes(card.title, "2시간 전", "카드 타이틀에 '2시간 전'이 없습니다: " + card.title);

    const badge = app.doc.getElementById("presence-alert");
    assertEqual(badge.hidden, false, "source_health 기반 장기 끊김인데 경고 배지가 숨겨져 있습니다");
    assertIncludes(badge.textContent, "끊김 1명", "끊김 인원이 '1명'이 아닙니다: " + badge.textContent);
    assertIncludes(badge.textContent, "심계장 2건", "대기 적체에 심계장 2건이 없습니다: " + badge.textContent);
    assertNotIncludes(badge.textContent, "박과장", "live 직원(박과장)이 경고 배지에 들어갔습니다");

    const team1Card = app.doc.querySelector('.person[data-room="team1"]');
    assertEqual(team1Card.querySelector(".presence-dot").getAttribute("data-presence"), "live", "source_health live 직원이 초록 점이 아닙니다");
    assertEqual(team1Card.querySelector(".tag-presence").getAttribute("data-stuck"), "false", "live 직원에게 data-stuck=true 가 붙었습니다");
  } finally {
    close(app);
  }
});

test("v57 — marketing·asset·system 의 *_pending 도 대기 적체 경고에 반영한다", async () => {
  const app = await makeApp({
    healthz: healthz({
      marketing_pending: 2,
      asset_pending: 1,
      system_pending: 1,
      source_last_seen: { marketing: ago(3 * 3600), system: ago(90 * 60) },
    }),
  });
  try {
    const badge = app.doc.getElementById("presence-alert");
    assertEqual(badge.hidden, false, "대기 적체가 있는데 경고 배지가 숨겨져 있습니다");
    assertIncludes(badge.textContent, "끊김 2명", "끊김 인원이 '2명'이 아닙니다: " + badge.textContent);
    assertIncludes(badge.textContent, "이과장 2건", "대기 적체에 이과장 2건이 없습니다: " + badge.textContent);
    assertIncludes(badge.textContent, "강이사 1건", "대기 적체에 강이사 1건이 없습니다: " + badge.textContent);
    assertIncludes(badge.textContent, "최계장 1건", "대기 적체에 최계장 1건이 없습니다: " + badge.textContent);
    assertEqual(
      badge.textContent,
      "⚠️ 끊김 2명 · 대기 적체: 이과장 2건, 강이사 1건, 최계장 1건",
      "요약 경고 배지 문구가 다릅니다"
    );

    const mTag = app.doc.querySelector('.person[data-room="marketing"] .tag-presence');
    assertEqual(mTag.textContent, "대기 2건 · 끊김", "이과장 카드 태그가 다릅니다: " + mTag.textContent);
    const aTag = app.doc.querySelector('.person[data-room="asset"] .tag-presence');
    assertEqual(aTag.textContent, "대기 1건 · 확인 기록 없음", "강이사 카드 태그가 다릅니다: " + aTag.textContent);
    const sTag = app.doc.querySelector('.person[data-room="system"] .tag-presence');
    assertEqual(sTag.textContent, "대기 1건 · 끊김", "최계장 카드 태그가 다릅니다: " + sTag.textContent);
  } finally {
    close(app);
  }
});

test("v57 — 대기가 있어도 최근 확인(live/recent) 직원은 적체 경고로 몰지 않는다", async () => {
  const app = await makeApp({
    healthz: healthz({
      creative_pending: 2,
      team1_pending: 1,
      source_last_seen: { creative: ago(30), team1: ago(12 * 60) },
    }),
  });
  try {
    const badge = app.doc.getElementById("presence-alert");
    assertEqual(badge.hidden, true, "살아 있는 직원의 대기만 있는데 경고 배지가 떴습니다: " + badge.textContent);
    const cTag = app.doc.querySelector('.person[data-room="creative"] .tag-presence');
    assertIncludes(cTag.textContent, "확인", "live 직원 태그가 확인 표시가 아닙니다: " + cTag.textContent);
    assertEqual(cTag.getAttribute("data-stuck"), "false", "live 직원 태그에 data-stuck=true 가 붙었습니다");
    const tTag = app.doc.querySelector('.person[data-room="team1"] .tag-presence');
    assertIncludes(tTag.textContent, "확인", "recent 직원 태그가 확인 표시가 아닙니다: " + tTag.textContent);
    assertNotIncludes(tTag.textContent, "끊김", "recent 직원 태그에 끊김이 붙었습니다");
  } finally {
    close(app);
  }
});

test("v57 — 끊김이나 대기 적체가 없으면 요약 경고 배지가 숨겨진다", async () => {
  const app = await makeApp({
    healthz: healthz({
      source_last_seen: { pickle: ago(30), creative: ago(60), team1: ago(90) },
    }),
  });
  try {
    const badge = app.doc.getElementById("presence-alert");
    assertEqual(badge.hidden, true, "이상이 없는데 경고 배지가 떠 있습니다: " + badge.textContent);
    const panel = app.doc.getElementById("presence-alert-panel");
    assertEqual(panel.hidden, true, "이상이 없는데 상세 알림 패널이 열려 있습니다");
    const tag = app.doc.querySelector('.person[data-room="creative"] .tag-presence');
    assertEqual(tag.getAttribute("data-stuck"), "false", "정상 직원에게 data-stuck=true 가 붙었습니다");
  } finally {
    close(app);
  }
});

/* ------------------------------------ v58 김대리 소스(agent-room) · 요청 타임아웃 */
test("v58 — 김대리 1:1 방(muse) 전송은 레거시 web 이 아니라 agent-room 으로 가고, 예전 web 기록도 보인다", async () => {
  const legacy = item({
    id: "msg_legacy_web",
    message: "예전 김대리 보고",
    source: "web",
    status: "done",
    reply: "예전 김대리 답변",
    room: "sales",
  });
  const app = await makeApp({ feed: [legacy] });
  try {
    app.doc.querySelector('#room-list [data-room="muse"]').click();
    await flush();
    assertIncludes(
      app.doc.getElementById("chat-log").textContent,
      "예전 김대리 보고",
      "예전 source web 기록이 김대리 방에 보이지 않습니다"
    );
    app.doc.getElementById("chat-input").value = "김대리님 확인 부탁드립니다";
    app.doc.getElementById("chat-send").click();
    await flush();
    const sent = app.calls.send[0];
    assert(sent, "김대리 1:1 전송 요청이 나가지 않았습니다");
    assertEqual(sent.source, "agent-room", "김대리 1:1 source 가 agent-room 이 아닙니다");
    assertEqual(sent.room, "sales", "김대리 1:1 room 이 sales 가 아닙니다");
  } finally {
    close(app);
  }
});

test("v58 — 영업부 방 1회 지시 기본 대상(김대리)은 agent-room 으로 보낸다", () => {
  const block = APP.slice(APP.indexOf("var TARGETS = {"), APP.indexOf("/* 직원 프로필 사진"));
  assertIncludes(block, 'web: { source: "agent-room", label: "김대리" }', "TARGETS.web.source 가 agent-room 이 아닙니다");
  assertIncludes(block, 'muse: { source: "agent-room", label: "김대리" }', "TARGETS.muse.source 가 agent-room 이 아닙니다");
});

test("v58 — API 요청(feed·healthz)에 AbortSignal 타임아웃이 걸린다", async () => {
  const app = await makeApp();
  try {
    assert(app.calls.signals.length > 0, "요청에 AbortSignal 이 하나도 없습니다");
    assert(
      app.calls.signals.every((signal) => signal && typeof signal.aborted === "boolean"),
      "AbortSignal 이 붙지 않은 요청이 있습니다"
    );
  } finally {
    close(app);
  }
});

/* ------------------------------------------------------------------ v59 아바타 256×256 경량 썸네일 */
const AVATAR_NAMES = ["ceo", "choi", "claude", "contest", "creative2", "creative3", "finance", "gemini", "hr", "manus", "marketing", "muse", "pickle", "system", "team1"];
/* v62 — contest(황사원)·creative3(손사원) 확정 프로필 사진은 수령 원본 그대로 512×512 JPEG 로 넣었다(나머지 13명은 1024×1024). */
const AVATAR_NEW_512 = ["contest", "creative3"];

test("v59 — 15명 아바타의 256×256 썸네일이 모두 있고 원본(1024×1024 · 신규 2인 512×512)은 그대로 보존된다", () => {
  let origTotal = 0;
  let thumbTotal = 0;
  AVATAR_NAMES.forEach((name) => {
    const origPath = path.join(ROOT, "assets", "avatars", name + ".jpg");
    const thumbPath = path.join(ROOT, "assets", "avatars", "thumb", name + ".jpg");
    assert(fs.existsSync(origPath), "원본 아바타가 없습니다: " + name + ".jpg");
    assert(fs.existsSync(thumbPath), "썸네일이 없습니다: thumb/" + name + ".jpg");
    const origBuf = fs.readFileSync(origPath);
    const thumbBuf = fs.readFileSync(thumbPath);
    assert(origBuf[0] === 0xff && origBuf[1] === 0xd8, name + ".jpg 원본이 JPEG 이 아닙니다");
    assert(thumbBuf[0] === 0xff && thumbBuf[1] === 0xd8, "thumb/" + name + ".jpg 가 JPEG 이 아닙니다");
    const origSize = jpegSize(origBuf);
    const thumbSize = jpegSize(thumbBuf);
    const origEdge = AVATAR_NEW_512.indexOf(name) >= 0 ? 512 : 1024;
    assert(origSize && origSize.width === origEdge && origSize.height === origEdge, name + ".jpg 원본이 " + origEdge + "×" + origEdge + " 가 아닙니다");
    assert(thumbSize && thumbSize.width === 256 && thumbSize.height === 256, "thumb/" + name + ".jpg 가 256×256 이 아닙니다");
    assert(thumbBuf.length < 30 * 1024, "thumb/" + name + ".jpg 가 30KB 를 넘습니다: " + thumbBuf.length);
    origTotal += origBuf.length;
    thumbTotal += thumbBuf.length;
  });
  assert(origTotal >= 2400000, "원본 아바타 총 용량이 예상(2.4MB+)보다 작아졌습니다: " + origTotal);
  assert(thumbTotal <= 150000, "썸네일 총 용량이 150KB 를 넘습니다: " + thumbTotal);
  assert(thumbTotal * 10 <= origTotal, "썸네일 총 용량이 원본의 10% 를 넘습니다: " + thumbTotal + " / " + origTotal);
  const thumbFiles = fs.readdirSync(path.join(ROOT, "assets", "avatars", "thumb")).sort();
  assertEqual(
    thumbFiles.join(","),
    AVATAR_NAMES.map((n) => n + ".jpg").sort().join(","),
    "thumb/ 폴더 파일 목록이 원본 15개와 다릅니다"
  );
  assertIncludes(README, "v59", "README 에 v59 썸네일 최적화 설명이 없습니다");
});

test("v59 — index.html 의 모든 사진 아바타는 썸네일(src)을 먼저 쓰고 원본은 data-full 로 둔다", () => {
  const imgTags = INDEX.match(/<img[^>]*assets\/avatars[^>]*>/g) || [];
  assert(imgTags.length >= 15, "index.html 에 아바타 img 가 15개 미만입니다: " + imgTags.length);
  imgTags.forEach((tag) => {
    const thumbMatch = tag.match(/src="(assets\/avatars\/thumb\/([a-z0-9]+)\.jpg)\?v=(\d+)"/);
    assert(thumbMatch, "아바타 img src 가 썸네일이 아닙니다: " + tag.slice(0, 140));
    const fullMatch = tag.match(/data-full="(assets\/avatars\/([a-z0-9]+)\.jpg)\?v=(\d+)"/);
    assert(fullMatch, "아바타 img 에 data-full 원본이 없습니다: " + tag.slice(0, 140));
    assertEqual(fullMatch[2], thumbMatch[2], "썸네일과 원본 파일명이 다릅니다: " + tag.slice(0, 140));
    assertEqual(fullMatch[3], thumbMatch[3], "썸네일과 원본 캐시 버전이 다릅니다: " + tag.slice(0, 140));
    assertIncludes(tag, 'width="256" height="256"', "아바타 img 크기 표시가 256×256 이 아닙니다");
    assertIncludes(tag, "window.aiOfficeAvatarFallback", "아바타 img 에 폴백 onerror 가 없습니다");
  });
  assert(
    !/<img[^>]*src="assets\/avatars\/(?!thumb\/)[a-z0-9]+\.jpg/.test(INDEX),
    "index.html 에 1024×1024 원본을 바로 받는 아바타 img 가 남아 있습니다"
  );
});

test("v59 — js/app.js 의 PHOTOS 도 썸네일 경로를 쓰고 avatarFullURL 로 원본을 찾는다", () => {
  assertIncludes(APP, 'var AVATAR_THUMB_DIR = AVATAR_DIR + "thumb/"', "app.js 에 AVATAR_THUMB_DIR 가 정의되지 않았습니다");
  const start = APP.indexOf("var PHOTOS = {");
  const end = APP.indexOf("};", start);
  assert(start !== -1 && end > start, "app.js 에서 PHOTOS 정의를 찾지 못했습니다");
  const block = APP.slice(start, end);
  const keys = ["ceo", "pickle", "muse", "manus", "gemini", "finance", "marketing", "asset", "system", "hr", "choi", "creative2", "claude", "team1", "creative3", "contest"];
  keys.forEach((key) => {
    const line = block.split("\n").find((l) => l.trim().indexOf(key + ":") === 0);
    assert(line, "PHOTOS." + key + " 항목이 없습니다");
    assertIncludes(line, "AVATAR_THUMB_DIR", "PHOTOS." + key + " 가 썸네일 경로가 아닙니다");
  });
  assertNotIncludes(block, 'AVATAR_DIR + "', "PHOTOS 에 원본(1024) 경로가 남아 있습니다");
  assertIncludes(APP, "function avatarFullURL(photo)", "app.js 에 avatarFullURL 헬퍼가 없습니다");
  assertIncludes(APP, "replace(AVATAR_THUMB_DIR, AVATAR_DIR)", "avatarFullURL 이 썸네일→원본 경로를 치환하지 않습니다");
});

test("v59 — 채팅 말풍선 아바타도 썸네일을 먼저 쓰고 data-full 원본을 붙인다", async () => {
  const app = await makeApp({
    feed: [item({ id: "msg_v59_pickle", message: "회의 공지", reply: "확인했습니다", source: "pickle", room: "sales" })],
  });
  try {
    app.doc.querySelector('#room-list [data-room="sales"]').click();
    await flush();
    const imgs = Array.from(app.doc.querySelectorAll("#chat-log .msg.them .avi.avi-photo img"));
    assert(imgs.length > 0, "채팅 말풍선 사진 아바타가 없습니다");
    imgs.forEach((img) => {
      assertIncludes(img.getAttribute("src"), "assets/avatars/thumb/pickle.jpg", "말풍선 아바타 src 가 썸네일이 아닙니다");
      assertIncludes(img.getAttribute("data-full") || "", "assets/avatars/pickle.jpg", "말풍선 아바타 data-full 이 원본이 아닙니다");
      assertEqual(img.getAttribute("width"), "256", "말풍선 아바타 width 가 256 이 아닙니다");
      assertEqual(img.getAttribute("height"), "256", "말풍선 아바타 height 가 256 이 아닙니다");
    });
  } finally {
    close(app);
  }
});

test("v59 — 썸네일 로드 실패 시 원본을 한 번 시도하고, 그것도 실패하면 이모지로 되돌아간다", async () => {
  const app = await makeApp();
  try {
    const box = app.doc.createElement("span");
    box.className = "avi avi-photo avi-choi";
    box.setAttribute("data-fallback", "🎬");
    const img = app.doc.createElement("img");
    img.setAttribute("src", "assets/avatars/thumb/creative2.jpg?v=3");
    img.setAttribute("data-full", "assets/avatars/creative2.jpg?v=3");
    box.appendChild(img);
    app.doc.body.appendChild(box);
    app.window.aiOfficeAvatarFallback(img);
    assertEqual(img.getAttribute("src"), "assets/avatars/creative2.jpg?v=3", "첫 실패에서 원본으로 되돌아가지 않습니다");
    assert(box.classList.contains("avi-photo"), "원본 재시도 때 사진 아바타 클래스가 사라졌습니다");
    app.window.aiOfficeAvatarFallback(img);
    assert(!box.classList.contains("avi-photo"), "원본도 실패했을 때 avi-photo 가 남아 있습니다");
    assertEqual(box.textContent, "🎬", "원본도 실패했을 때 이모지 폴백이 아닙니다");
  } finally {
    close(app);
  }
});

function photoBlock() {
  const start = APP.indexOf("var PHOTOS = {");
  const end = APP.indexOf("};", start);
  assert(start !== -1 && end > start, "app.js 에서 PHOTOS 정의를 찾지 못했습니다");
  return APP.slice(start, end);
}

/* ------------------------------------------- v61 — 2026-12-28 신규 2인: creative3(손사원) · contest(황사원) */
test("v62 — 직원 화면에 손사원(creative3) 카드가 크리에이티브팀 사진 아바타로 있다", () => {
  const card = personCard("creative3");
  assertIncludes(card, "손사원", "creative3 카드 이름이 '손사원'이 아닙니다");
  assertIncludes(card, 'team-chip t8">크리에이티브팀<', "손사원 카드 배지가 '크리에이티브팀'이 아닙니다");
  assertIncludes(card, "이미지·그래픽 제작", "손사원 카드에 담당 업무가 없습니다");
  assertIncludes(card, "심계장 아래", "손사원 카드에 '심계장 아래' 표기가 없습니다");
  assertIncludes(card, "마사원 협조", "손사원 카드에 '마사원 협조' 표기가 없습니다");
  assertIncludes(card, 'id="creative3-via"', "손사원 카드에 폴링 방식 태그(#creative3-via)가 없습니다");
  assertIncludes(card, 'id="creative3-pending"', "손사원 카드에 대기 건수 태그(#creative3-pending)가 없습니다");
  assertIncludes(card, 'class="avi avi-lg avi-photo avi-choi" aria-hidden="true" data-fallback="🖌"', "손사원 아바타가 크리에이티브팀 사진 아바타(avi-photo · 폴백 🖌)가 아닙니다");
  assertIncludes(
    card,
    '<img src="assets/avatars/thumb/creative3.jpg?v=1" data-full="assets/avatars/creative3.jpg?v=1" alt="" width="256" height="256" loading="lazy" onerror="window.aiOfficeAvatarFallback&amp;&amp;window.aiOfficeAvatarFallback(this)">',
    "손사원 카드 사진 아바타 마크업이 썸네일 우선·원본 폴백 방식이 아닙니다"
  );
  assertIncludes(INDEX, "assets/avatars/thumb/creative3.jpg?v=1", "index.html 이 creative3.jpg 썸네일을 참조하지 않습니다");
  assertIncludes(photoBlock(), '"creative3.jpg" + CREATIVE3_AVATAR_VER', "PHOTOS.creative3 이 creative3.jpg 경로가 아닙니다");
  assertIncludes(APP, 'var CREATIVE3_AVATAR_VER = "?v=1"', "app.js 의 creative3.jpg 캐시 버스터가 ?v=1 이 아닙니다");
  assertIncludes(APP, 'creative3: { key: "creative3", label: CREATIVE3_LABEL, avatar: "🖌", photo: PHOTOS.creative3, cls: "avi-choi" }', "app.js SPEAKERS creative3 이 사진 아바타(photo: PHOTOS.creative3)가 아닙니다");
  assertIncludes(APP, '{ source: "creative3", label: CREATIVE3_LABEL, avatar: "🖌", photo: PHOTOS.creative3 },', "app.js CREATIVE_MEMBERS/ALL_MEMBERS creative3 에 photo 가 없습니다");
  assertIncludes(APP, 'name: CREATIVE3_LABEL,\n      emoji: "🖌",\n      photo: PHOTOS.creative3,', "app.js ROOMS creative3(1:1 방)에 photo 가 없습니다");
});

test("v62 — 직원 화면에 황사원(contest) 카드가 영업1팀 사진 아바타로 있다", () => {
  const card = personCard("contest");
  assertIncludes(card, "황사원", "contest 카드 이름이 '황사원'이 아닙니다");
  assertIncludes(card, 'team-chip t1">영업1팀<', "황사원 카드 배지가 '영업1팀'이 아닙니다");
  assertIncludes(card, "응모 담당", "황사원 카드에 응모 담당 표기가 없습니다");
  assertIncludes(card, "박과장 아래", "황사원 카드에 '박과장 아래' 표기가 없습니다");
  assertIncludes(card, 'id="contest-via"', "황사원 카드에 폴링 방식 태그(#contest-via)가 없습니다");
  assertIncludes(card, 'id="contest-pending"', "황사원 카드에 대기 건수 태그(#contest-pending)가 없습니다");
  assertIncludes(card, 'class="avi avi-lg avi-photo avi-team1" aria-hidden="true" data-fallback="📮"', "황사원 아바타가 영업1팀 사진 아바타(avi-photo · 폴백 📮)가 아닙니다");
  assertIncludes(
    card,
    '<img src="assets/avatars/thumb/contest.jpg?v=1" data-full="assets/avatars/contest.jpg?v=1" alt="" width="256" height="256" loading="lazy" onerror="window.aiOfficeAvatarFallback&amp;&amp;window.aiOfficeAvatarFallback(this)">',
    "황사원 카드 사진 아바타 마크업이 썸네일 우선·원본 폴백 방식이 아닙니다"
  );
  assertIncludes(INDEX, "assets/avatars/thumb/contest.jpg?v=1", "index.html 이 contest.jpg 썸네일을 참조하지 않습니다");
  assertIncludes(photoBlock(), '"contest.jpg" + CONTEST_AVATAR_VER', "PHOTOS.contest 가 contest.jpg 경로가 아닙니다");
  assertIncludes(APP, 'var CONTEST_AVATAR_VER = "?v=1"', "app.js 의 contest.jpg 캐시 버스터가 ?v=1 이 아닙니다");
  assertIncludes(APP, 'contest: { key: "contest", label: CONTEST_LABEL, avatar: "📮", photo: PHOTOS.contest, cls: "avi-team1" }', "app.js SPEAKERS contest 가 사진 아바타(photo: PHOTOS.contest)가 아닙니다");
  assertIncludes(APP, 'name: CONTEST_LABEL,\n      emoji: "📮",\n      photo: PHOTOS.contest,', "app.js ROOMS contest(1:1 방)에 photo 가 없습니다");
});

test("v62 — 손사원(creative3)·황사원(contest) 확정 아바타(원본 512×512 · 썸네일 256×256)가 수령 원본과 바이트 동일하다", () => {
  const expected = {
    contest: {
      bytes: 37050,
      sha256: "d72438935849d35f9676c11652e59a23718492cae71c9b6da4715c9f2b91c4e2",
      thumbBytes: 8574,
      thumbSha256: "8b9b477d98c26ce2d865a5e8885070d14ced5ad4e2999b493e3634e359bce7c0",
    },
    creative3: {
      bytes: 35309,
      sha256: "b448ca060672fcefacc3d4989921ee9882428ad5973903a06911184001c1e516",
      thumbBytes: 8425,
      thumbSha256: "f52847a876aaef5731dd37157858029e7099c2e9588263049dece8b595352da7",
    },
  };
  Object.keys(expected).forEach((name) => {
    const exp = expected[name];
    const origPath = path.join(ROOT, "assets", "avatars", name + ".jpg");
    const thumbPath = path.join(ROOT, "assets", "avatars", "thumb", name + ".jpg");
    assert(fs.existsSync(origPath), name + ".jpg 원본이 없습니다");
    assert(fs.existsSync(thumbPath), "thumb/" + name + ".jpg 썸네일이 없습니다");
    const buf = fs.readFileSync(origPath);
    assertEqual(buf.length, exp.bytes, name + ".jpg 바이트 크기가 수령 원본과 다릅니다");
    assertEqual(crypto.createHash("sha256").update(buf).digest("hex"), exp.sha256, name + ".jpg 가 수령 원본과 바이트 단위로 다릅니다");
    assertEqual(buf[0].toString(16) + buf[1].toString(16), "ffd8", name + ".jpg 가 JPEG 이 아닙니다");
    const size = jpegSize(buf);
    assertEqual(size.width + "x" + size.height, "512x512", name + ".jpg 해상도가 512×512 가 아닙니다");
    const tbuf = fs.readFileSync(thumbPath);
    assertEqual(tbuf.length, exp.thumbBytes, "thumb/" + name + ".jpg 바이트 크기가 다릅니다");
    assertEqual(crypto.createHash("sha256").update(tbuf).digest("hex"), exp.thumbSha256, "thumb/" + name + ".jpg 가 build_avatar_thumbs.py 결과와 다릅니다");
    const tsize = jpegSize(tbuf);
    assertEqual(tsize.width + "x" + tsize.height, "256x256", "thumb/" + name + ".jpg 해상도가 256×256 이 아닙니다");
  });
  assertNotIncludes(INDEX, 'avi-lg avi-team1" aria-hidden="true">📮', "index.html 에 황사원 이모지 아바타가 남아 있습니다");
  assertNotIncludes(INDEX, 'avi-lg avi-choi" aria-hidden="true">🖌', "index.html 에 손사원 이모지 아바타가 남아 있습니다");
  assertNotIncludes(APP, 'avatar: "📮", cls: "avi-team1" }', "app.js SPEAKERS contest 가 아직 사진 없는 이모지 아바타입니다");
  assertNotIncludes(APP, 'avatar: "🖌", cls: "avi-choi" }', "app.js SPEAKERS creative3 이 아직 사진 없는 이모지 아바타입니다");
});

test("v61 — 조직도에 영업1팀 산하 황사원(응모 담당) · 크리에이티브팀 산하 손사원(신규 피클) 자리가 보인다", () => {
  const start = INDEX.indexOf('class="org-chart"');
  const org = INDEX.slice(start, INDEX.indexOf('id="view-settings"'));
  assertIncludes(org, "↳ 응모 담당", "조직도에 영업1팀 산하 응모 담당 자리가 없습니다");
  assertIncludes(org, "황사원", "조직도에 황사원이 없습니다");
  assertIncludes(org, "source contest", "조직도에 source contest 표기가 없습니다");
  assertIncludes(org, "↳ 신규 피클", "조직도에 크리에이티브팀 산하 신규 피클 자리가 없습니다");
  assertIncludes(org, "손사원", "조직도에 손사원이 없습니다");
  assertIncludes(org, "source creative3", "조직도에 source creative3 표기가 없습니다");
  assertIncludes(org, "마사원 협조", "조직도 손사원 자리에 '마사원 협조'가 없습니다");
  const parkRow = org.indexOf("영업1팀 <em");
  const hwangRow = org.indexOf("↳ 응모 담당");
  const team2Row = org.indexOf("영업2팀</span>");
  assert(parkRow !== -1 && hwangRow > parkRow && hwangRow < team2Row, "응모 담당(황사원) 자리가 영업1팀(박과장) 바로 아래가 아닙니다");
  const creativeRow = org.indexOf("크리에이티브팀</span>");
  const sonRow = org.indexOf("↳ 신규 피클");
  const maRow = org.indexOf("↳ 편집·후가공");
  assert(creativeRow !== -1 && sonRow > creativeRow && sonRow < maRow, "손사원 자리가 크리에이티브팀(심계장) 아래·마사원 위가 아닙니다");
});

test("v61 — 신규 2인 호칭·인원(2본부 9팀 14인)이 화면·설정·README에 반영된다", () => {
  assertIncludes(INDEX, 'class="brand-slogan">2본부 9팀 14인<', "상단 인원 표기가 2본부 9팀 14인이 아닙니다");
  assertIncludes(INDEX, '<span class="setting-value">2본부 9팀 14인</span>', "설정 화면 조직 표기가 2본부 9팀 14인이 아닙니다");
  assertIncludes(INDEX, '<h2 class="section-title">영업부 <b>7</b></h2>', "영업부 인원이 7로 바뀌지 않았습니다");
  assertIncludes(INDEX, '<h2 class="section-title">경영지원부 <b>6</b></h2>', "경영지원부 인원이 6으로 바뀌지 않았습니다");
  ["손사원", "황사원"].forEach((name) => {
    assertIncludes(README, name, "README 에 " + name + " 설명이 없습니다");
  });
  assertIncludes(README, "assets/avatars/creative3.jpg", "README 에 프로필 사진 교체 위치(creative3.jpg)가 없습니다");
  assertIncludes(README, "contest.jpg", "README 에 프로필 사진 교체 위치(contest.jpg)가 없습니다");
});

test("v61 — 보내기 설정에 creative3 대상·참여자(기본)와 contest 영업부 전용 대상(data-all=hide)이 있다", () => {
  const targetBlock = htmlBlock(INDEX, 'id="target-row"');
  const memberBlock = htmlBlock(INDEX, 'id="member-row"');
  assertIncludes(targetBlock, 'data-target="creative3" data-dept="creative"', "대상 AI 에 creative3 옵션이 없습니다");
  assertIncludes(memberBlock, 'data-member="creative3" data-dept="creative"', "회의 참여자에 creative3 옵션이 없습니다");
  assertIncludes(memberBlock, 'class="opt is-on" data-member="creative3" data-dept="creative"', "creative3 이 크리에이티브팀 기본 참여자가 아닙니다");
  assertIncludes(targetBlock, 'data-target="contest" data-dept="sales" data-all="hide"', "대상 AI 에 contest(영업부 전용 · 전직원 방 숨김) 옵션이 없습니다");
  assertNotIncludes(memberBlock, 'data-member="contest"', "회의 참여자에 contest 가 들어 있으면 안 됩니다(릴레이 MEETING_SOURCES 미포함)");
  assertIncludes(APP, 'creative3: { source: "creative3", label: CREATIVE3_LABEL }', "app.js TARGETS 에 creative3 이 없습니다");
  assertIncludes(APP, 'contest: { source: "contest", label: CONTEST_LABEL }', "app.js TARGETS 에 contest 가 없습니다");
  assertIncludes(APP, 'var CREATIVE3_LABEL = "손사원";', "app.js 에 손사원 라벨 상수가 없습니다");
  assertIncludes(APP, 'var CONTEST_LABEL = "황사원";', "app.js 에 황사원 라벨 상수가 없습니다");
});

test("v61 — 손사원(creative3) 1:1 방이 있고 열면 제목·1회 지시 칩·source creative3(room creative)로 간다", async () => {
  const app = await makeApp();
  try {
    const row = app.doc.querySelector('#room-list [data-room="creative3"]');
    assert(row, "방 목록에 creative3 1:1 방이 없습니다");
    assertIncludes(row.textContent, "손사원", "1:1 방 이름이 '손사원'이 아닙니다");
    const rows = Array.from(app.doc.querySelectorAll("#room-list .room-row")).map((n) => n.getAttribute("data-room"));
    assert(rows.indexOf("creative3") > rows.indexOf("creative"), "creative3 1:1 방이 크리에이티브팀 방보다 위에 있습니다");
    assert(rows.indexOf("creative3") < rows.indexOf("creative2"), "creative3 1:1 방이 creative2(마사원) 방보다 아래에 있습니다");
    row.click();
    await flush();
    assertEqual(app.doc.getElementById("room-title").textContent, "손사원", "방 제목이 '손사원'이 아닙니다");
    assertIncludes(app.doc.getElementById("composer-chips").textContent, "손사원", "1회 지시 칩이 손사원을 가리키지 않습니다");
    app.doc.getElementById("room-menu").click();
    await flush();
    const info = app.doc.getElementById("menu-room-info").textContent;
    assertIncludes(info, "이미지·그래픽", "방 메뉴 역할에 이미지·그래픽이 없습니다");
    assertIncludes(info, "심계장 아래", "방 메뉴 역할에 심계장 아래가 없습니다");
    app.doc.querySelector("#menu-sheet [data-close-sheet]").click();
    await flush();
    app.doc.getElementById("chat-input").value = "LINE 스탬프 시안 부탁드립니다";
    app.doc.getElementById("chat-send").click();
    await flush();
    const sent = app.calls.send[0];
    assert(sent, "전송 요청이 나가지 않았습니다");
    assertEqual(sent.source, "creative3", "source 가 creative3 이 아닙니다");
    assertEqual(sent.room, "creative", "room 이 creative 가 아닙니다");
    assertEqual(sent.meeting_turns, 1, "1회 지시인데 meeting_turns 가 1 이 아닙니다");
    assertEqual(sent.participants, undefined, "1회 지시에 participants 가 붙었습니다");
  } finally {
    close(app);
  }
});

test("v61 — 황사원(contest) 1:1 방이 박과장 방 다음에 있고 열면 제목·1회 지시 칩·source contest(room sales)로 간다", async () => {
  const app = await makeApp();
  try {
    const row = app.doc.querySelector('#room-list [data-room="contest"]');
    assert(row, "방 목록에 contest 1:1 방이 없습니다");
    assertIncludes(row.textContent, "황사원", "1:1 방 이름이 '황사원'이 아닙니다");
    const rows = Array.from(app.doc.querySelectorAll("#room-list .room-row")).map((n) => n.getAttribute("data-room"));
    assert(rows.indexOf("contest") > rows.indexOf("team1"), "contest 1:1 방이 박과장(team1) 방보다 위에 있습니다");
    assert(rows.indexOf("contest") < rows.indexOf("gemini"), "contest 1:1 방이 현대리 방보다 아래에 있습니다");
    row.click();
    await flush();
    assertEqual(app.doc.getElementById("room-title").textContent, "황사원", "방 제목이 '황사원'이 아닙니다");
    assertIncludes(app.doc.getElementById("composer-chips").textContent, "황사원", "1회 지시 칩이 황사원을 가리키지 않습니다");
    app.doc.getElementById("room-menu").click();
    await flush();
    const info = app.doc.getElementById("menu-room-info").textContent;
    assertIncludes(info, "응모 담당", "방 메뉴 역할에 응모 담당이 없습니다");
    assertIncludes(info, "박과장 아래", "방 메뉴 역할에 박과장 아래가 없습니다");
    app.doc.querySelector("#menu-sheet [data-close-sheet]").click();
    await flush();
    app.doc.getElementById("chat-input").value = "오늘 마감 응모 3건 확인해 주세요";
    app.doc.getElementById("chat-send").click();
    await flush();
    const sent = app.calls.send[0];
    assert(sent, "전송 요청이 나가지 않았습니다");
    assertEqual(sent.source, "contest", "source 가 contest 가 아닙니다");
    assertEqual(sent.room, "sales", "room 이 sales 가 아닙니다");
    assertEqual(sent.meeting_turns, 1, "1회 지시인데 meeting_turns 가 1 이 아닙니다");
    assertEqual(sent.participants, undefined, "1회 지시에 participants 가 붙었습니다");
  } finally {
    close(app);
  }
});

test("v62 — creative3·contest 답변은 각자 말풍선·사진 아바타로 보이고 해당 방에만 보인다", async () => {
  const sonItem = item({
    id: "msg_v61_son",
    message: "LINE 스탬프 시안 부탁드립니다",
    reply: "A1 스탬프 초안 24컷을 올렸어요",
    source: "creative3",
    room: "creative",
  });
  const hwangItem = item({
    id: "msg_v61_hwang",
    message: "오늘 마감 응모 확인해 주세요",
    reply: "D-1 마감 3건을 백부장님께 제출 요청했어요",
    source: "contest",
    room: "sales",
  });
  const app = await makeApp({ feed: [sonItem, hwangItem] });
  try {
    const rowText = (key) => app.doc.querySelector('#room-list [data-room="' + key + '"]').textContent;
    assertIncludes(rowText("creative"), "스탬프 초안 24컷", "크리에이티브팀 방 미리보기에 creative3 답변이 없습니다");
    assertIncludes(rowText("creative3"), "스탬프 초안 24컷", "creative3 1:1 방 미리보기에 creative3 답변이 없습니다");
    assertNotIncludes(rowText("sales"), "스탬프 초안 24컷", "영업부 방에 creative3 항목이 섞였습니다");
    assertNotIncludes(rowText("mgmt"), "스탬프 초안 24컷", "경영지원부 방에 creative3 항목이 섞였습니다");
    assertIncludes(rowText("sales"), "D-1 마감 3건", "영업부 방 미리보기에 contest 답변이 없습니다");
    assertIncludes(rowText("contest"), "D-1 마감 3건", "contest 1:1 방 미리보기에 contest 답변이 없습니다");
    assertNotIncludes(rowText("creative"), "D-1 마감 3건", "크리에이티브팀 방에 contest 항목이 섞였습니다");
    assertNotIncludes(rowText("mgmt"), "D-1 마감 3건", "경영지원부 방에 contest 항목이 섞였습니다");

    app.doc.querySelector('#room-list [data-room="creative"]').click();
    await flush();
    const creativeLog = app.doc.getElementById("chat-log");
    assertIncludes(creativeLog.textContent, "손사원", "크리에이티브팀 방에 손사원 이름이 없습니다");
    const sonAvi = creativeLog.querySelector(".msg.them .avi.avi-photo.avi-choi");
    assert(sonAvi, "손사원 사진 아바타(avi-photo · avi-choi)가 없습니다");
    const sonImg = sonAvi.querySelector("img");
    assert(sonImg, "손사원 말풍선 사진 아바타 img 가 없습니다");
    assertIncludes(sonImg.getAttribute("src"), "assets/avatars/thumb/creative3.jpg", "손사원 말풍선 아바타가 creative3.jpg 썸네일이 아닙니다");
    assertIncludes(sonImg.getAttribute("data-full") || "", "assets/avatars/creative3.jpg", "손사원 말풍선 아바타 data-full 이 creative3.jpg 원본이 아닙니다");

    app.doc.getElementById("room-back").click();
    await flush();
    app.doc.querySelector('#room-list [data-room="sales"]').click();
    await flush();
    const salesLog = app.doc.getElementById("chat-log");
    assertIncludes(salesLog.textContent, "황사원", "영업부 방에 황사원 이름이 없습니다");
    const hwangAvi = salesLog.querySelector(".msg.them .avi.avi-photo.avi-team1");
    assert(hwangAvi, "황사원 사진 아바타(avi-photo · avi-team1)가 없습니다");
    const hwangImg = hwangAvi.querySelector("img");
    assert(hwangImg, "황사원 말풍선 사진 아바타 img 가 없습니다");
    assertIncludes(hwangImg.getAttribute("src"), "assets/avatars/thumb/contest.jpg", "황사원 말풍선 아바타가 contest.jpg 썸네일이 아닙니다");
    assertIncludes(hwangImg.getAttribute("data-full") || "", "assets/avatars/contest.jpg", "황사원 말풍선 아바타 data-full 이 contest.jpg 원본이 아닙니다");
  } finally {
    close(app);
  }
});

test("v61 — 제9조 — creative3 는 크리에이티브팀·전직원 방에서만, contest 는 영업부 방에서만 고를 수 있다", async () => {
  const app = await makeApp();
  try {
    app.doc.querySelector('#room-list [data-room="sales"]').click();
    await flush();
    assertEqual(app.doc.querySelector('#target-row .opt[data-target="contest"]').hidden, false, "영업부 1회 지시 대상에서 황사원(contest)이 숨겨졌습니다");
    assertEqual(app.doc.querySelector('#target-row .opt[data-target="creative3"]').hidden, true, "영업부 1회 지시 대상에 손사원(creative3)이 보입니다");
    assertEqual(app.doc.querySelector('#member-row .opt[data-member="creative3"]').hidden, true, "영업부 회의 참여자에 손사원(creative3)이 보입니다");
    assertEqual(app.doc.querySelector('#member-row .opt[data-member="contest"]'), null, "회의 참여자 옵션에 contest 가 있으면 안 됩니다");

    app.doc.querySelector('#room-list [data-room="mgmt"]').click();
    await flush();
    assertEqual(app.doc.querySelector('#target-row .opt[data-target="contest"]').hidden, true, "경영지원부 1회 지시 대상에 황사원(contest)이 보입니다");
    assertEqual(app.doc.querySelector('#target-row .opt[data-target="creative3"]').hidden, true, "경영지원부 1회 지시 대상에 손사원(creative3)이 보입니다");

    app.doc.querySelector('#room-list [data-room="creative"]').click();
    await flush();
    assertEqual(app.doc.querySelector('#target-row .opt[data-target="creative3"]').hidden, false, "크리에이티브팀 방에서 손사원(creative3) 대상이 숨겨졌습니다");
    assertEqual(app.doc.querySelector('#member-row .opt[data-member="creative3"]').hidden, false, "크리에이티브팀 방에서 손사원(creative3) 참여자가 숨겨졌습니다");
    assertEqual(app.doc.querySelector('#target-row .opt[data-target="contest"]').hidden, true, "크리에이티브팀 방에 황사원(contest)이 보입니다");

    app.doc.querySelector('#room-list [data-room="all"]').click();
    await flush();
    assertEqual(app.doc.querySelector('#target-row .opt[data-target="creative3"]').hidden, false, "전직원 방에서 손사원(creative3) 대상이 숨겨졌습니다");
    assertEqual(app.doc.querySelector('#member-row .opt[data-member="creative3"]').hidden, false, "전직원 방에서 손사원(creative3) 참여자가 숨겨졌습니다");
    assertEqual(app.doc.querySelector('#target-row .opt[data-target="contest"]').hidden, true, "전직원 방에서 황사원(contest)은 숨겨져야 합니다(릴레이 ALL_STAFF_SOURCES 미포함)");
  } finally {
    close(app);
  }
});

test("v61 — /healthz 의 creative3·contest 상태와 rooms 인원(creative 4 · sales 8)을 카드에 반영한다", async () => {
  const app = await makeApp({
    healthz: healthz({
      creative3_pending: 3,
      creative3_via: "pickle-polling",
      contest_pending: 2,
      contest_via: "pickle-polling",
    }),
  });
  try {
    const sonVia = app.doc.getElementById("creative3-via");
    assert(sonVia, "#creative3-via 가 없습니다");
    assertEqual(sonVia.textContent, "피클 폴링", "creative3_via 가 '피클 폴링'으로 표시되지 않습니다");
    const sonPending = app.doc.getElementById("creative3-pending");
    assertEqual(sonPending.hidden, false, "대기 3건인데 creative3 대기 태그가 숨겨져 있습니다");
    assertIncludes(sonPending.textContent, "3", "creative3 대기 건수가 표시되지 않습니다");
    const hwangVia = app.doc.getElementById("contest-via");
    assert(hwangVia, "#contest-via 가 없습니다");
    assertEqual(hwangVia.textContent, "피클 폴링", "contest_via 가 '피클 폴링'으로 표시되지 않습니다");
    const hwangPending = app.doc.getElementById("contest-pending");
    assertEqual(hwangPending.hidden, false, "대기 2건인데 contest 대기 태그가 숨겨져 있습니다");
    assertIncludes(hwangPending.textContent, "2", "contest 대기 건수가 표시되지 않습니다");
    app.doc.querySelector('#room-list [data-room="creative"]').click();
    await flush();
    assertEqual(app.doc.getElementById("room-members").textContent, "4", "rooms.creative 인원(4)이 반영되지 않았습니다");
    app.doc.getElementById("room-back").click();
    await flush();
    app.doc.querySelector('#room-list [data-room="sales"]').click();
    await flush();
    assertEqual(app.doc.getElementById("room-members").textContent, "8", "rooms.sales 인원(8)이 반영되지 않았습니다");
  } finally {
    close(app);
  }
});

test("v61 — 새 2인도 연결 점·실시간 연결 배지(n/10)에 들어간다", async () => {
  const app = await makeApp({
    healthz: healthz({ source_last_seen: { creative3: ago(20), contest: ago(40), pickle: ago(3600) } }),
  });
  try {
    const sonCard = app.doc.querySelector('.person[data-room="creative3"]');
    const hwangCard = app.doc.querySelector('.person[data-room="contest"]');
    assert(sonCard && hwangCard, "손사원/황사원 카드가 없습니다");
    const sonDot = sonCard.querySelector(".presence-dot");
    const hwangDot = hwangCard.querySelector(".presence-dot");
    assert(sonDot && hwangDot, "새 직원 카드에 연결 점이 없습니다");
    assertEqual(sonDot.getAttribute("data-presence"), "live", "손사원 연결 점이 초록(live)이 아닙니다");
    assertEqual(hwangDot.getAttribute("data-presence"), "live", "황사원 연결 점이 초록(live)이 아닙니다");
    assertEqual(app.doc.getElementById("presence-pill-text").textContent, "실시간 연결 2/10", "실시간 연결 배지가 n/10 이 아닙니다");
  } finally {
    close(app);
  }
});

/* ---------------------------------------- v63 — 로그인 화면 로고 잘림 수정 · Google 버튼 흰 사각 배경 보완 */
test("v63 — 로그인 로고(.logo)는 68×68 정사각 고정·overflow:hidden 없이 가로 비율(200×86)로 잘리지 않는다", () => {
  const loginBlock = INDEX.slice(INDEX.indexOf('id="login-screen"'), INDEX.indexOf('id="app-screen"'));
  assertIncludes(loginBlock, '<div class="logo" aria-hidden="true">', "로그인 로고 컨테이너가 인라인 스타일 없는 .logo 가 아닙니다");
  assertIncludes(loginBlock, '<img src="assets/younova-logo.svg" alt="YOUNOVA" width="200" height="86">', "로그인 로고 img 가 200×86 비율 속성 그대로가 아닙니다");
  assertNotIncludes(loginBlock, "width: 200px", "로고 img 에 인라인 width: 200px 스타일이 남아 있습니다");

  const logoStart = CSS.indexOf(".logo {");
  const logoEnd = CSS.indexOf("}", logoStart);
  assert(logoStart !== -1 && logoEnd !== -1, "style.css 에 .logo 규칙이 없습니다");
  const logoRule = CSS.slice(logoStart, logoEnd + 1);
  assertNotIncludes(logoRule, "68px", ".logo 에 68px 정사각 고정 크기가 남아 있습니다");
  assertNotIncludes(logoRule, "overflow: hidden", ".logo 에 overflow: hidden 이 남아 있습니다");
  assertNotIncludes(logoRule, "height: 68px", ".logo 에 height: 68px 이 남아 있습니다");
  assertIncludes(logoRule, "width: 100%;", ".logo 가 가로로 확장되지 않습니다(100%)");
  assertIncludes(logoRule, "max-width: 200px;", ".logo 최대 너비가 로고 원본 너비(200px)가 아닙니다");
  assertIncludes(logoRule, "overflow: visible;", ".logo 가 내용을 자르지 않도록 overflow: visible 이 아닙니다");
  assertIncludes(CSS, ".logo img { width: 100%; height: auto; display: block; object-fit: contain; }", ".logo img 가 width 100% · height auto · object-fit: contain 이 아닙니다");

  assertIncludes(INDEX, '<img class="brand-wordmark" src="assets/younova-logo.svg" alt="YOUNOVA" width="139" height="34">', "채팅 헤더 브랜드 워드마크가 바뀌었습니다");
  assertIncludes(CSS, ".brand-wordmark { display: block; width: 118px; height: auto; flex: 0 0 auto; }", "헤더 .brand-wordmark 스타일이 바뀌었습니다");
  assertEqual((INDEX.match(/class="logo"/g) || []).length, 1, ".logo 클래스가 로그인 화면 밖에서도 쓰입니다");
  assertNotIncludes(INDEX, "class=\"logo ", ".logo 를 쓰는 다른 화면 요소가 생겼습니다");
});

test("v63 — 로그인 화면 하단 문구가 14인 기준(영업부 7인 · 경영지원부 6인 · 자산운용실 1인)이다", () => {
  const loginBlock = INDEX.slice(INDEX.indexOf('id="login-screen"'), INDEX.indexOf('id="app-screen"'));
  assertIncludes(loginBlock, '<p class="sub">영업부 7인(마케팅팀 포함) · 경영지원부 6인 · 사장님 직속 자산운용실 1인이 함께하는 AI 비서실</p>', "로그인 하단 문구가 14인 기준이 아닙니다");
  ["영업부 6인", "영업부 5인", "영업부 4인", "경영지원부 5인", "경영지원부 4인", "경영지원부 3인"].forEach((old) => {
    assertNotIncludes(loginBlock, old, "로그인 화면에 구버전 인원 문구가 남아 있습니다");
  });
});

test("v63 — Google 로그인 버튼(.gsi)은 color-scheme: light 로 iframe 흰 사각 배경을 막는다", () => {
  const gsiStart = CSS.indexOf(".gsi {");
  const gsiEnd = CSS.indexOf("}", gsiStart);
  assert(gsiStart !== -1 && gsiEnd !== -1, "style.css 에 .gsi 규칙이 없습니다");
  const gsiRule = CSS.slice(gsiStart, gsiEnd + 1);
  assertIncludes(gsiRule, "color-scheme: light;", ".gsi 에 color-scheme: light 가 없습니다");
  assertIncludes(gsiRule, "display: flex;", ".gsi 가 flex 정렬을 유지하지 않습니다");
  assertIncludes(gsiRule, "justify-content: center;", ".gsi 가 가운데 정렬을 유지하지 않습니다");
  assertNotIncludes(gsiRule, "overflow: hidden", ".gsi 에 overflow: hidden 이 새로 들어가 44px 래퍼 안 40px 버튼을 자를 수 있습니다");
  assertIncludes(INDEX, '<div id="gsi-button" class="gsi"></div>', "Google 로그인 버튼 컨테이너(#gsi-button.gsi)가 바뀌었습니다");
});

/* ------------------------------------------------------------------ 실행기 */
(async () => {
  let passed = 0;
  const failed = [];
  for (const entry of results) {
    try {
      await entry.fn();
      passed += 1;
      console.log("  ✓ " + entry.name);
    } catch (error) {
      failed.push({ name: entry.name, message: (error && error.message) || String(error) });
      console.log("  ✗ " + entry.name + "\n      " + ((error && error.message) || error));
    }
  }
  console.log("\n" + passed + " passed, " + failed.length + " failed (총 " + results.length + "건)");
  if (failed.length) process.exitCode = 1;
})();
