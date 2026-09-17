r"""本地数据存取。

全部数据是一个 JSON 文件，存在 %APPDATA%\StarFlare\data.json。
不上传、不同步、不联网。
"""

from __future__ import annotations

import json
import os
import sys
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any

SCHEMA_VERSION = 1

DEFAULT_PLATFORMS: list[dict[str, str]] = [
    {"id": "douyin", "name": "抖音", "url": "https://creator.douyin.com/"},
    {"id": "xiaohongshu", "name": "小红书", "url": "https://creator.xiaohongshu.com/"},
    {"id": "kuaishou", "name": "快手", "url": "https://cp.kuaishou.com/"},
    {"id": "bilibili", "name": "哔哩哔哩", "url": "https://member.bilibili.com/"},
    {"id": "weixin", "name": "微信视频号", "url": "https://channels.weixin.qq.com/"},
]

WORKSPACE_COLORS = [
    ("蓝", "#2f6fd0"),
    ("绿", "#2f8f5b"),
    ("橙", "#c9762a"),
    ("紫", "#7a52c0"),
    ("红", "#c0453f"),
    ("青", "#2a8f92"),
]


def data_dir() -> Path:
    base = os.environ.get("APPDATA") or str(Path.home())
    return Path(base) / "StarFlare"


def legacy_data_file() -> Path:
    """改名之前（聚星器）的存档位置。

    第一次以新名字启动时把它抄过来，原文件留在那儿不动，当备份。
    """
    base = os.environ.get("APPDATA") or str(Path.home())
    return Path(base) / "juxingqi" / "data.json"


def data_file() -> Path:
    return data_dir() / "data.json"


def new_id() -> str:
    return uuid.uuid4().hex[:12]


def now() -> str:
    return datetime.now().isoformat(timespec="seconds")


def lock_file() -> Path:
    return data_dir() / "running.lock"


_lock_handle: int | None = None


def acquire_single_instance() -> bool:
    """锁住数据目录，确保同一时间只有一个闪星者在写这份数据。

    用的是操作系统级的文件锁：进程没了锁自动释放，不会像"写个 PID 文件"
    那样在崩溃后留下一把需要手动清理的死锁。

    锁不上（比如目录只读）就放行——宁可冒重复打开的险，也不能让人打不开
    自己的软件。
    """
    global _lock_handle
    if _lock_handle is not None:
        return True

    path = lock_file()
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        handle = os.open(str(path), os.O_RDWR | os.O_CREAT)
    except OSError:
        return True

    try:
        if sys.platform == "win32":
            import msvcrt

            msvcrt.locking(handle, msvcrt.LK_NBLCK, 1)
        else:
            import fcntl

            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except ImportError:
        pass
    except OSError:
        os.close(handle)
        return False

    _lock_handle = handle
    return True


def empty_data() -> dict[str, Any]:
    return {"version": SCHEMA_VERSION, "workspaces": []}


def new_workspace(name: str, color: str, profile_dir: str, profile_label: str) -> dict[str, Any]:
    return {
        "id": new_id(),
        "name": name,
        "color": color,
        "chrome_profile_dir": profile_dir,
        "chrome_profile_label": profile_label,
        "platforms": [dict(p) for p in DEFAULT_PLATFORMS],
        "drafts": [],
        "records": [],
    }


def first_sentence(text: str, limit: int = 60) -> str:
    """取简介的第一句，用来做发布记录里的一行摘要。"""
    lines = text.strip().splitlines()
    if not lines:
        return ""
    first = lines[0].strip()
    for i, ch in enumerate(first):
        if ch in "。！？!?":
            return first[: i + 1][:limit]
    return first[:limit]


def new_record(title: str, summary: str, platform_names: list[str]) -> dict[str, Any]:
    """一次发布的记录。只存时间、平台、标题和简介第一句，不多存别的。"""
    return {
        "id": new_id(),
        "time": now(),
        "title": title.strip(),
        "summary": first_sentence(summary),
        "platforms": list(platform_names),
    }


def normalize_url(url: str) -> str:
    """粘进来多半只有个域名，自动补上 https://。"""
    url = url.strip()
    if not url:
        return ""
    if url.startswith(("http://", "https://")):
        return url
    return "https://" + url


def new_platform(name: str, url: str) -> dict[str, Any]:
    """自定义平台。id 带 custom- 前缀，好和预置的那五个区分开。"""
    return {
        "id": "custom-" + new_id(),
        "name": name.strip(),
        "url": normalize_url(url),
        "custom": True,
    }


def is_custom(platform: dict[str, Any]) -> bool:
    """预置平台不让删，自定义的才让删。"""
    return bool(platform.get("custom")) or str(platform.get("id", "")).startswith(
        "custom-"
    )


def remove_platform(ws: dict[str, Any], platform_id: str) -> None:
    """删掉一个平台，同时把每条草稿里对它的引用清干净。

    留着悬空引用的后果是：草稿上写着"选了 3 个平台"，进发布工作台却只有 2 个。
    发布记录里存的是平台名字不是 id，所以历史记录不受影响。
    """
    ws["platforms"] = [p for p in ws.get("platforms", []) if p.get("id") != platform_id]
    for draft in ws.get("drafts", []):
        selected = draft.get("selected", [])
        if platform_id in selected:
            selected.remove(platform_id)
        draft.get("overrides", {}).pop(platform_id, None)
        draft.get("published", {}).pop(platform_id, None)

def new_draft() -> dict[str, Any]:
    return {
        "id": new_id(),
        "title": "",
        "summary": "",
        "tags": "",
        "created": now(),
        "updated": now(),
        "selected": [],
        "overrides": {},
        "published": {},
    }


def load() -> dict[str, Any]:
    path = data_file()
    if not path.is_file():
        old = legacy_data_file()
        if old.is_file():
            path = old
        else:
            return empty_data()
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        # 文件损坏时保留现场，不要静默覆盖掉你的数据
        broken = path.with_suffix(f".broken-{datetime.now():%Y%m%d%H%M%S}.json")
        try:
            path.replace(broken)
        except OSError:
            pass
        return empty_data()
    if not isinstance(data, dict) or "workspaces" not in data:
        return empty_data()
    return data


def save(data: dict[str, Any]) -> None:
    """原子写入：先写临时文件再替换，中途断电不会毁掉已有数据。"""
    path = data_file()
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(path)


def draft_text(draft: dict[str, Any], platform_id: str | None, field: str) -> str:
    """取某平台的文案：该平台有单独版本就用它，否则用通用版。"""
    if platform_id:
        override = draft.get("overrides", {}).get(platform_id) or {}
        value = override.get(field)
        if value:
            return value
    return draft.get(field, "")
