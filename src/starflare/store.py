r"""本地数据存取。

全部数据是一个 JSON 文件，存在 %APPDATA%\StarFlare\data.json。
不上传、不同步、不联网。
"""

from __future__ import annotations

import json
import os
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any

SCHEMA_VERSION = 1

# 平台目录：点「新建发布平台」时弹出来让你挑的那张表。工作区里一个平台都
# 不预置，挑哪个才建哪个，同一个平台可以建好几个（比如 YouTube 中文号、英文号）。
#
# 网址只填到创作中心首页（或站点首页），上传页的深层地址各家经常改，
# 没验证过的不写死在软件里。排在前面的是最常用的那几个。
CATALOG: list[dict[str, str]] = [
    {"id": "douyin", "name": "抖音", "url": "https://creator.douyin.com/", "region": "cn"},
    {"id": "xiaohongshu", "name": "小红书", "url": "https://creator.xiaohongshu.com/", "region": "cn"},
    {"id": "weixin", "name": "微信视频号", "url": "https://channels.weixin.qq.com/", "region": "cn"},
    {"id": "bilibili", "name": "哔哩哔哩", "url": "https://member.bilibili.com/", "region": "cn"},
    {"id": "kuaishou", "name": "快手", "url": "https://cp.kuaishou.com/", "region": "cn"},
    {"id": "weibo", "name": "微博", "url": "https://weibo.com/", "region": "cn"},
    {"id": "zhihu", "name": "知乎", "url": "https://www.zhihu.com/creator", "region": "cn"},
    {"id": "wechat_mp", "name": "微信公众号", "url": "https://mp.weixin.qq.com/", "region": "cn"},
    {"id": "toutiao", "name": "头条号", "url": "https://mp.toutiao.com/", "region": "cn"},
    {"id": "baijiahao", "name": "百家号", "url": "https://baijiahao.baidu.com/", "region": "cn"},
    {"id": "youtube", "name": "YouTube", "url": "https://studio.youtube.com/", "region": "intl"},
    {"id": "instagram", "name": "Instagram", "url": "https://www.instagram.com/", "region": "intl"},
    {"id": "tiktok", "name": "TikTok", "url": "https://www.tiktok.com/tiktokstudio", "region": "intl"},
    {"id": "x", "name": "X", "url": "https://x.com/", "region": "intl"},
    {"id": "facebook", "name": "Facebook", "url": "https://www.facebook.com/", "region": "intl"},
    {"id": "threads", "name": "Threads", "url": "https://www.threads.com/", "region": "intl"},
    {"id": "linkedin", "name": "LinkedIn", "url": "https://www.linkedin.com/", "region": "intl"},
    {"id": "pinterest", "name": "Pinterest", "url": "https://www.pinterest.com/", "region": "intl"},
    {"id": "reddit", "name": "Reddit", "url": "https://www.reddit.com/", "region": "intl"},
    {"id": "bluesky", "name": "Bluesky", "url": "https://bsky.app/", "region": "intl"},
    {"id": "twitch", "name": "Twitch", "url": "https://dashboard.twitch.tv/", "region": "intl"},
    {"id": "line_voom", "name": "LINE VOOM", "url": "https://linevoom.line.me/", "region": "intl"},
    {"id": "note", "name": "note", "url": "https://note.com/", "region": "intl"},
    {"id": "niconico", "name": "niconico", "url": "https://www.nicovideo.jp/", "region": "intl"},
]

# 目录分区，弹出菜单里按这个顺序分组排列。
REGIONS: list[tuple[str, str]] = [
    ("cn", "国内"),
    ("intl", "海外"),
]

_CATALOG_BY_ID = {p["id"]: p for p in CATALOG}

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
        import msvcrt

        msvcrt.locking(handle, msvcrt.LK_NBLCK, 1)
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
        # 一个平台都不预置：用哪个建哪个。
        "platforms": [],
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


def catalog_grouped() -> list[tuple[str, str, list[dict[str, str]]]]:
    """平台目录按分区分组，返回 (分区 id, 分区名, 目录项列表)。"""
    return [
        (region, label, [p for p in CATALOG if p["region"] == region])
        for region, label in REGIONS
    ]


def unique_name(ws: dict[str, Any], name: str) -> str:
    """同一个平台建第二个时自动叫「YouTube 2」，免得两个按钮长得一模一样。

    想叫什么之后双击改名就行，这里只是给个分得清的默认值。
    """
    taken = {str(p.get("name", "")).strip() for p in ws.get("platforms", [])}
    name = name.strip()
    if name not in taken:
        return name
    n = 2
    while f"{name} {n}" in taken:
        n += 1
    return f"{name} {n}"


def new_platform(name: str, url: str, kind: str = "custom") -> dict[str, Any]:
    """工作区里的一个发布平台。

    id 每次都新生成，所以同一个平台可以建好几个，互不干扰。kind 记着它是从
    目录里哪一项建出来的（自定义的就是 custom），名字和网址之后都能随便改。
    """
    return {
        "id": new_id(),
        "kind": kind,
        "name": name.strip(),
        "url": normalize_url(url),
    }


def add_platform(ws: dict[str, Any], kind: str) -> dict[str, Any]:
    """按目录里的一项给工作区新建一个平台，返回新建的那个。"""
    entry = _CATALOG_BY_ID[kind]
    platform = new_platform(unique_name(ws, entry["name"]), entry["url"], kind)
    ws.setdefault("platforms", []).append(platform)
    return platform


def add_custom_platform(ws: dict[str, Any], name: str, url: str) -> dict[str, Any]:
    platform = new_platform(unique_name(ws, name), url, "custom")
    ws.setdefault("platforms", []).append(platform)
    return platform


def rename_platform(ws: dict[str, Any], platform_id: str, name: str) -> bool:
    """改按钮上显示的名字。空名字不收，返回有没有改成。

    发布记录里存的是当时的名字，改名不会回头改写历史。
    """
    name = name.strip()
    if not name:
        return False
    for p in ws.get("platforms", []):
        if p.get("id") == platform_id:
            p["name"] = name
            return True
    return False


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
    # 老工作区里已经存下的平台原样保留，不再自动往里补任何平台。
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
