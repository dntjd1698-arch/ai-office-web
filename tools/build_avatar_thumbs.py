#!/usr/bin/env python3
"""직원 아바타 256×256 경량 썸네일 생성기 (v59).

`assets/avatars/*.jpg`(1024×1024 원본, 용량 2.4MB+)는 그대로 두고,
목록·카드·말풍선에서 먼저 쓰는 `assets/avatars/thumb/*.jpg`(256×256, 품질 82)를
만든다. 아바타 원본을 바꾸면 이 스크립트를 다시 실행하고,
`index.html` 의 `?v=` 와 `js/app.js` 의 버전 상수를 함께 올린다.

사용:
    python3 tools/build_avatar_thumbs.py
"""

from __future__ import annotations

import os
import sys

from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC_DIR = os.path.join(ROOT, "assets", "avatars")
THUMB_DIR = os.path.join(SRC_DIR, "thumb")
SIZE = 256
QUALITY = 82


def main() -> int:
    os.makedirs(THUMB_DIR, exist_ok=True)
    names = sorted(f for f in os.listdir(SRC_DIR) if f.lower().endswith(".jpg"))
    if not names:
        print("원본 아바타(.jpg)가 없습니다: " + SRC_DIR, file=sys.stderr)
        return 1
    total_src = total_thumb = 0
    for name in names:
        src = os.path.join(SRC_DIR, name)
        dst = os.path.join(THUMB_DIR, name)
        with Image.open(src) as im:
            im = im.convert("RGB")
            if im.width != im.height:
                side = min(im.width, im.height)
                left = (im.width - side) // 2
                top = (im.height - side) // 2
                im = im.crop((left, top, left + side, top + side))
            thumb = im.resize((SIZE, SIZE), Image.LANCZOS)
            thumb.save(dst, "JPEG", quality=QUALITY, optimize=True, progressive=True)
        s_src = os.path.getsize(src)
        s_thumb = os.path.getsize(dst)
        total_src += s_src
        total_thumb += s_thumb
        print(f"{name:16s} {s_src:7d} -> {s_thumb:6d} bytes")
    print(f"total: {total_src} -> {total_thumb} bytes ({len(names)} files)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
