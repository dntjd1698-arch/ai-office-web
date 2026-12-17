# 화면 동작 테스트 (jsdom)

`index.html` · `js/app.js` · `css/style.css` 를 실제로 읽어 jsdom 에서 실행하고,
릴레이(`fetch`)만 스텁해 화면 동작을 검사합니다. 서버·브라우저 없이 돌아갑니다.

```sh
cd tests
npm install     # jsdom 24 (devDependency)
npm test        # node app.test.js
```

## 검사 항목 (17건)

- 구조: 캐시 버전(`app.js?v=42`·`style.css?v=36`), 최계장 카드가 `data-room="creative"` 버튼인지,
  보내기 설정의 최계장·심사원 옵션(`data-dept`), 부서 안내문(릴레이 `source: creative`), 협조 알약 CSS.
- 방 목록·방 열기: `크리에이티브팀 방`이 경영지원부 방 뒤에 2인 방으로 보이고, 열면 제목·인원·1회 지시 칩이 최계장.
- 보내기: 1회 지시 `{source: "creative", room: "creative"}`, 회의 `{participants: ["creative","system"], room: "creative"}`.
- 방 분류: `room: "creative"` 항목은 크리에이티브팀 방에만, `room: "all"`(협조) 항목은 여러 방에.
- 협조 표시: `🤝 타 부서 협조: 사유` 알약 + `📨 이과장 → 최계장` 발신자 알약, 직원 머리말은 본문에서 제거.
- 대시보드 상태: `/healthz` 의 `creative_pending`(대기 n건)·`creative_via`(피클 폴링)·`rooms.creative`(방 인원).
- 연결 점: `source_last_seen.creative` 로 초록 점, 머리 배지 `실시간 연결 n/6`.
- 제9조: 영업부·경영지원부 방에서는 최계장이 숨고, 크리에이티브팀 방에서는 영업부 직원이 숨는다.
- 회귀: 영업부·경영지원부·1:1 보내기 본문이 그대로인지, 콘솔 오류 0건.

`node_modules` 는 저장소에 넣지 않습니다.
