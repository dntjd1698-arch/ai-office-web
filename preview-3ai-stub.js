/* 검증용 미리보기 스텁 — 실제 서버에 아무 것도 보내지 않는다(모든 fetch 를 가로챈다).
 * 390px 화면 확인 뒤 삭제한다. */
(function () {
  "use strict";

  sessionStorage.setItem(
    "aiOffice.session",
    JSON.stringify({
      token: "preview-token",
      email: "dntjd1698@gmail.com",
      expires_at: Math.floor(Date.now() / 1000) + 3600,
    })
  );

  function iso(minutesAgo) {
    return new Date(Date.now() - minutesAgo * 60000).toISOString();
  }

  var ITEMS = [
    {
      id: "msg_p1",
      message: "이번 주 1사업부 공모전 응모 현황 정리해 줘",
      source: "web",
      status: "done",
      reply: "이번 주 응모 4건 중 3건 완료, 1건은 본인인증 대기예요. 남은 건은 내일 오전에 마무리할게요.",
      created_at: iso(190),
      replied_at: iso(188),
      acked: true,
      meeting_id: null,
      topic: "",
      turn_index: 1,
      max_turns: 1,
      turns_left: 0,
    },
    {
      id: "msg_p2",
      message: "[1사업부] 한국지식재산보호원 12월 퀴즈 응모",
      source: "pickle",
      status: "done",
      reply: "퀴즈 정답 3번으로 제출 완료했어요. 결과는 12월 20일 발표예요.",
      created_at: iso(150),
      replied_at: iso(146),
      acked: true,
      meeting_id: null,
      topic: "",
      turn_index: 1,
      max_turns: 1,
      turns_left: 0,
    },
    {
      id: "msg_p3",
      message: "[자동 회의 1/6] 주제: 12월 3사업부 블로그 체험단 운영\n\n이번 달 체험단 2건을 어떻게 나눌지 정리해 줘",
      source: "agent-room",
      status: "done",
      reply: "체험단 2건은 제품군이 달라서 1건은 꼬롱또롱 블로그 본편, 1건은 애드포스트로 나누는 게 좋아요.",
      created_at: iso(95),
      replied_at: iso(93),
      acked: true,
      meeting_id: "mtg_preview",
      topic: "12월 3사업부 블로그 체험단 운영",
      turn_index: 1,
      max_turns: 6,
      turns_left: 5,
      participants: ["agent-room", "pickle", "manus"],
    },
    {
      id: "msg_p4",
      message:
        "[자동 회의 2/6] 주제: 12월 3사업부 블로그 체험단 운영\n\n직전 답변 (뮤대리):\n> 체험단 2건은 제품군이 달라서 1건은 꼬롱또롱 블로그 본편, 1건은 애드포스트로 나누는 게 좋아요.\n\n직전 답변을 이어받아 답해 주세요.",
      source: "pickle",
      status: "done",
      reply: "블로그 본편은 사진 8장 기준으로 쓰고, 애드포스트는 1,000자 수다체로 맞출게요.",
      created_at: iso(90),
      replied_at: iso(88),
      acked: true,
      meeting_id: "mtg_preview",
      topic: "12월 3사업부 블로그 체험단 운영",
      turn_index: 2,
      max_turns: 6,
      turns_left: 4,
      participants: ["agent-room", "pickle", "manus"],
    },
    {
      id: "msg_p5",
      message: "경쟁사 스마트스토어 3곳 가격대 리서치해서 비교표로 정리해 줘",
      source: "manus",
      status: "done",
      reply:
        "3곳 모두 12월 할인을 걸었고, A사가 3.9만원으로 가장 낮았어요. 배송비 포함 실구매가는 B사가 가장 쌌습니다.\n\n비교표는 3열로 정리했고, 우리 가격은 B사보다 2,000원 높게 잡으면 마진이 18% 남습니다.",
      created_at: iso(40),
      replied_at: iso(37),
      acked: true,
      meeting_id: null,
      topic: "",
      turn_index: 1,
      max_turns: 1,
      turns_left: 0,
      manus_status: "answered",
      manus_task_id: "task_preview",
      manus_task_url: "https://manus.im/app/task_preview",
    },
    {
      id: "msg_p6",
      message: "이번 주말 지호 이유식 재료 소분 계획 짜 줘",
      source: "manus",
      status: "pending",
      reply: null,
      created_at: iso(1),
      replied_at: null,
      acked: false,
      meeting_id: null,
      topic: "",
      turn_index: 1,
      max_turns: 1,
      turns_left: 0,
      manus_status: "running",
    },
  ];

  function respond(payload) {
    return Promise.resolve(
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );
  }

  window.fetch = function (url, options) {
    var path = String(url).replace(/^https?:\/\/[^/]+/, "");
    if (path.indexOf("/api/agent-chat/feed") === 0) {
      return respond({ ok: true, count: ITEMS.length, items: ITEMS });
    }
    if (path.indexOf("/api/muse-chat/ack") === 0) {
      return respond({ ok: true, acked: [], missing: [] });
    }
    if (path.indexOf("/api/muse-chat/send") === 0) {
      return respond({ ok: true, item: { id: "msg_preview" } });
    }
    return respond({ ok: true });
  };
})();
