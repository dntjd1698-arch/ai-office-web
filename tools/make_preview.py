#!/usr/bin/env python3
"""검증용 미리보기 생성기 (임시).

실제 index.html 을 그대로 읽어, js/config.js 앞에 검증용 부트스트랩 스크립트 한 줄만 끼워 넣는다.
부트스트랩(_check_boot.js)은 fetch 를 가로채 서버로 아무것도 보내지 않고, 세션을 미리 채운다.
그래서 이 미리보기는 배포본과 같은 마크업·CSS·app.js 를 그대로 렌더한다.

사용:  python3 tools/make_preview.py <출력이름> [부트스트랩파일]
확인이 끝나면 생성된 html 과 부트스트랩은 지운다(커밋하지 않는다).
"""
from __future__ import annotations

import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent


def main(name: str, boot: str = "_check_boot.js") -> None:
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    marker = '<script src="js/config.js'
    if marker not in html:
        # 버전이 바뀌어도 찾을 수 있게 한 번 더 넓게 찾는다
        marker = "<script src=\"js/config.js"
    if marker not in html:
        raise SystemExit("index.html 에서 config.js 스크립트 줄을 찾지 못했습니다.")
    tag = '<script src="%s"></script>\n  ' % boot
    html = html.replace(marker, tag + marker, 1)
    html = html.replace("<title>AI 비서실</title>", "<title>AI 비서실 검증용 미리보기</title>")
    out = ROOT / name
    out.write_text(html, encoding="utf-8")
    print("wrote", out)


if __name__ == "__main__":
    if len(sys.argv) < 2:
        raise SystemExit("출력 파일 이름이 필요합니다. 예: python3 tools/make_preview.py _check_a1.html")
    main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else "_check_boot.js")
