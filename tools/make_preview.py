#!/usr/bin/env python3
"""검증용 미리보기(_preview.html) 생성기.

실제 index.html 을 그대로 읽어, config.js 앞에 '서버로 아무것도 보내지 않는'
가짜 fetch + 미리 채운 세션 스크립트만 끼워 넣는다. 그래서 마크업·CSS·app.js 는
배포본과 같은 것을 본다. 확인이 끝나면 _preview.html 은 지운다(커밋하지 않는다).
"""
from __future__ import annotations

import pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / "index.html"
OUT = ROOT / "_preview.html"
MARK = '<script src="js/config.js?v=11"></script>'

BOOTSTRAP = """<script>
  /* 검증용 — 서버로 아무것도 보내지 않는다(fetch 가로채기). 확인 뒤 이 파일은 지운다. */
  (function () {
    var now = Date.parse("2026-12-12T09:10:00+09:00");
    function at(minutesAgo) {
      return new Date(now - minutesAgo * 60000).toISOString();
    }
    var FEED = [
      { id: "pv-1", message: "이번 주 1사업부 공모전 응모 목록 정리해줘", source: "web", status: "done",
        created_at: at(96), replied_at: at(94), acked: true,
        reply: "이번 주 응모 4건 정리했어요.\\n1) 한국지식재산보호원 12월 퀴즈 — 제출 완료\\n2) 나우앤서베이 설문 2건 — 대기\\n3) 서울시 겨울축제 이벤트 — 12/14 마감" },
      { id: "pv-2", message: "[자동 회의 1/4] 주제: 12월 4주 콘텐츠 캘린더\\n1사업부 공모전·2사업부 프로모션·3사업부 체험단 일정을 한 장으로 묶어 주세요.",
        source: "web", status: "done", created_at: at(72), replied_at: at(70), acked: true,
        meeting_id: "pv-meet-1", turn_index: 1, max_turns: 4,
        reply: "12월 4주는 화·목에 공모전 마감이 몰려 있어요. 월요일에 2사업부 프로모션 샘플 배분을 먼저 끝내고, 수요일에 블로그 후기 초안을 잡는 순서를 제안해요." },
      { id: "pv-3", message: "[자동 회의 2/4] 주제: 12월 4주 콘텐츠 캘린더\\n앞선 정리를 바탕으로 실행 순서를 잡아 주세요.",
        source: "pickle", status: "done", created_at: at(66), replied_at: at(64), acked: true,
        meeting_id: "pv-meet-1", turn_index: 2, max_turns: 4,
        reply: "실행 순서는 이렇게 가요.\\n1) 월 09:00 샘플 배분표 확정\\n2) 화 10:00 공모전 응모 제출\\n3) 수 14:00 체험단 후기 초안\\n4) 목 11:00 블로그 발행 예약" },
      { id: "pv-4", message: "로얄캐닌 Premia 프로모션 샘플 배분표 확인해줘", source: "pickle", status: "done",
        created_at: at(48), replied_at: at(45), acked: true,
        reply: "배분표 확인했어요. 대전·충청 12개 매장 중 3곳이 아직 미확인이에요. 오늘 오후에 다시 확인해서 알려드릴게요." },
      { id: "pv-5", message: "[2사업부] 이번 주 SR 콜 방문 일정 정리해줘", source: "web", status: "done",
        created_at: at(34), replied_at: at(32), acked: true,
        reply: "이번 주 방문은 화·수·금 3일, 총 7곳이에요. 금요일 오후는 도안동 근처 2곳으로 묶어 동선을 줄였어요." },
      { id: "pv-6", message: "[3사업부] 꼬롱또롱 블로그 체험단 후기 초안 잡아줘", source: "duet", status: "done",
        created_at: at(26), replied_at: at(24), acked: true,
        reply: "옛 기록 확인용 항목이에요. 듀주임 이름과 아바타가 그대로 보이면 정상이에요." },
      { id: "pv-7", message: "겨울 시즌 3사업부 체험단 후보 5곳만 추려줘", source: "pickle", status: "pending",
        created_at: at(2), replied_at: null, reply: null, acked: false }
    ];

    function reply(data, status) {
      return Promise.resolve({
        ok: (status || 200) < 400,
        status: status || 200,
        json: function () { return Promise.resolve(data); }
      });
    }

    var seq = 100;
    window.fetch = function (url, options) {
      var target = String(url);
      if (target.indexOf("/api/agent-chat/feed") !== -1) return reply({ items: FEED, next_cursor: null });
      if (target.indexOf("/api/muse-chat/send") !== -1) {
        var body = options && options.body ? JSON.parse(options.body) : {};
        seq += 1;
        var item = {
          id: "pv-" + seq,
          message: body.message || "",
          source: (body.participants && body.participants[0]) || body.source || "web",
          status: "pending",
          created_at: new Date().toISOString(),
          reply: null,
          acked: false
        };
        if (body.meeting_turns && body.meeting_turns > 1) {
          item.meeting_id = "pv-meet-2";
          item.turn_index = 1;
          item.max_turns = body.meeting_turns;
        }
        FEED.push(item);
        return reply({ item: item }, 201);
      }
      if (target.indexOf("/api/muse-chat/ack") !== -1) return reply({ ok: true });
      return reply({ detail: "preview" }, 404);
    };

    try {
      sessionStorage.setItem("aiOffice.session", JSON.stringify({
        token: "preview-local-only",
        email: "dntjd1698@gmail.com",
        expires_at: Math.floor(Date.now() / 1000) + 3600
      }));
      sessionStorage.removeItem("aiOffice.meetingMembers");
      sessionStorage.removeItem("aiOffice.meetingTurns");
      sessionStorage.setItem("aiOffice.sendMode", location.search.indexOf("meeting") !== -1 ? "meeting" : "once");
      sessionStorage.removeItem("aiOffice.hiddenIds");
    } catch (error) {
      /* ignore */
    }
  })();
</script>
"""


def main() -> None:
    html = SRC.read_text(encoding="utf-8")
    if MARK not in html:
        raise SystemExit("config.js 스크립트 줄을 찾지 못했습니다. index.html을 확인하세요.")
    html = html.replace(MARK, BOOTSTRAP + MARK)
    html = html.replace("<title>AI 비서실</title>", "<title>AI 비서실 미리보기(검증용)</title>")
    OUT.write_text(html, encoding="utf-8")
    print("wrote", OUT)


if __name__ == "__main__":
    main()
