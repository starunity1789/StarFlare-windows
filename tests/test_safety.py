"""把"这个软件不联网、不会打开错误的账号"这两条守住。

这些不是普通的功能测试，是给自己立的规矩。任何一条挂了都说明
软件越过了它该待的边界。
"""

from __future__ import annotations

import ast
import json
import os
from pathlib import Path

import pytest

from starflare import chrome, store, theme

SRC = Path(__file__).resolve().parents[1] / "src" / "starflare"

# 任何能发起网络请求的模块都不允许出现在源码里。
FORBIDDEN_IMPORTS = {
    "socket",
    "ssl",
    "http",
    "urllib",
    "urllib3",
    "requests",
    "httpx",
    "aiohttp",
    "ftplib",
    "smtplib",
    "telnetlib",
    "xmlrpc",
    "webbrowser",  # 会交给默认浏览器，可能是错误的个人资料
}


def _imported_modules(path: Path) -> set[str]:
    tree = ast.parse(path.read_text(encoding="utf-8"))
    names: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                names.add(alias.name.split(".")[0])
        elif isinstance(node, ast.ImportFrom) and node.module and node.level == 0:
            names.add(node.module.split(".")[0])
    return names


@pytest.mark.parametrize("path", sorted(SRC.glob("*.py")), ids=lambda p: p.name)
def test_没有任何联网能力(path: Path) -> None:
    used = _imported_modules(path) & FORBIDDEN_IMPORTS
    assert not used, f"{path.name} 引入了可能联网的模块：{sorted(used)}"


def _code_without_docs(path: Path) -> str:
    """只看会真正执行的代码，注释和文档字符串里提到这些名字是允许的。"""
    tree = ast.parse(path.read_text(encoding="utf-8"))
    for node in ast.walk(tree):
        if isinstance(
            node, (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)
        ):
            body = node.body
            if (
                body
                and isinstance(body[0], ast.Expr)
                and isinstance(body[0].value, ast.Constant)
                and isinstance(body[0].value.value, str)
            ):
                node.body = body[1:] or [ast.Pass()]
    return ast.unparse(ast.fix_missing_locations(tree))


@pytest.mark.parametrize("path", sorted(SRC.glob("*.py")), ids=lambda p: p.name)
def test_不碰浏览器凭据文件(path: Path) -> None:
    code = _code_without_docs(path)
    for forbidden in ("Login Data", "Cookies", "Web Data", "remote-debugging"):
        assert forbidden not in code, f"{path.name} 的代码里出现了 {forbidden}"


def test_个人资料目录不存在时拒绝启动() -> None:
    """Chrome 遇到不存在的资料名会静默新建一份空白资料，必须在启动前拦住。"""
    with pytest.raises(chrome.ChromeError) as exc:
        chrome.open_url("Profile 不存在的资料", "https://example.com/")
    assert "不存在" in str(exc.value)


def test_拒绝非网页地址() -> None:
    for bad in ("file:///C:/Windows", "javascript:alert(1)", ""):
        with pytest.raises(chrome.ChromeError):
            chrome.open_url("Default", bad)


def test_命令行参数必须是列表形式() -> None:
    """含空格的 "Profile 6" 一旦拼成字符串，会被 Chrome 截断成 "Profile"，
    结果是打开一个空白的新资料——这正是账号混用的来源。"""
    source = (SRC / "chrome.py").read_text(encoding="utf-8")
    assert "subprocess.Popen(\n        [str(chrome)" in source, "必须用列表传参"
    assert "shell=True" not in source


def test_分平台文案留空时回退到通用版() -> None:
    draft = store.new_draft()
    draft["title"] = "通用标题"
    draft["overrides"] = {"bilibili": {"title": "B站标题", "summary": "", "tags": ""}}

    assert store.draft_text(draft, None, "title") == "通用标题"
    assert store.draft_text(draft, "douyin", "title") == "通用标题"
    assert store.draft_text(draft, "bilibili", "title") == "B站标题"
    assert store.draft_text(draft, "bilibili", "summary") == ""


def test_存档读写往返(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("APPDATA", str(tmp_path))

    data = store.empty_data()
    ws = store.new_workspace("游戏", "#2f6fd0", "Profile 6", "琉璃")
    draft = store.new_draft()
    draft["title"] = "第一条"
    draft["selected"] = ["douyin"]
    draft["published"] = {"douyin": True}
    ws["drafts"].append(draft)
    data["workspaces"].append(ws)
    store.save(data)

    again = store.load()
    assert again["workspaces"][0]["name"] == "游戏"
    assert again["workspaces"][0]["chrome_profile_dir"] == "Profile 6"
    assert again["workspaces"][0]["drafts"][0]["published"] == {"douyin": True}
    assert again["workspaces"][0]["platforms"] == []


def test_简介取第一句() -> None:
    assert store.first_sentence("今天去看了房。位置很好。") == "今天去看了房。"
    assert store.first_sentence("这游戏真好玩！后面还有") == "这游戏真好玩！"
    assert store.first_sentence("第一行\n第二行") == "第一行"
    assert store.first_sentence("没有标点的一句话") == "没有标点的一句话"
    assert store.first_sentence("") == ""
    assert len(store.first_sentence("啊" * 200)) == 60


def test_发布记录只存该存的东西() -> None:
    record = store.new_record("我的标题", "第一句。第二句。", ["抖音", "哔哩哔哩"])
    assert record["title"] == "我的标题"
    assert record["summary"] == "第一句。"
    assert record["platforms"] == ["抖音", "哔哩哔哩"]
    assert set(record) == {"id", "time", "title", "summary", "platforms"}


def test_旧存档没有记录字段也能读(tmp_path, monkeypatch) -> None:
    """加发布记录之前存的数据不能因为少一个字段就打不开。"""
    monkeypatch.setenv("APPDATA", str(tmp_path))
    ws = store.new_workspace("游戏", "#2f6fd0", "Profile 6", "琉璃")
    del ws["records"]
    store.save({"version": 1, "workspaces": [ws]})

    again = store.load()
    loaded = again["workspaces"][0]
    assert "records" not in loaded
    assert loaded.setdefault("records", []) == []


def test_存档损坏时不吞掉旧数据(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("APPDATA", str(tmp_path))
    path = store.data_file()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("{ 这不是合法的 JSON", encoding="utf-8")

    assert store.load() == store.empty_data()
    assert list(path.parent.glob("data.broken-*.json")), "损坏的文件应被保留下来"

def test_图标用的是闪星者那张() -> None:
    """一代闪星者传下来的图，必须跟着包一起走，不能只在开发机上有。"""
    assert (theme.ASSETS / "logo.ico").is_file()
    assert (theme.ASSETS / "logo.png").is_file()


def test_聚星器时期的旧存档会自动搬过来(tmp_path, monkeypatch) -> None:
    """改名不能让你之前建的工作区凭空消失。"""
    monkeypatch.setenv("APPDATA", str(tmp_path))
    old = store.legacy_data_file()
    old.parent.mkdir(parents=True, exist_ok=True)
    ws = store.new_workspace("游戏", "#2f6fd0", "Profile 6", "琉璃")
    old.write_text(
        json.dumps({"version": 1, "workspaces": [ws]}, ensure_ascii=False),
        encoding="utf-8",
    )

    data = store.load()
    assert data["workspaces"][0]["name"] == "游戏"
    assert data["workspaces"][0]["chrome_profile_dir"] == "Profile 6"
    assert old.is_file(), "旧文件要留在原地当备份，不能搬走"


def test_新存档存在时不再看旧的(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("APPDATA", str(tmp_path))
    old = store.legacy_data_file()
    old.parent.mkdir(parents=True, exist_ok=True)
    old.write_text('{"version": 1, "workspaces": []}', encoding="utf-8")

    ws = store.new_workspace("房地产", "#2f8f5b", "Profile 1", "久遠")
    store.save({"version": 1, "workspaces": [ws]})

    assert store.load()["workspaces"][0]["name"] == "房地产"

def test_网址自动补协议头() -> None:
    assert store.normalize_url("studio.youtube.com") == "https://studio.youtube.com"
    assert store.normalize_url("https://a.com/x") == "https://a.com/x"
    assert store.normalize_url("http://a.com") == "http://a.com"
    assert store.normalize_url("  b.com  ") == "https://b.com"
    assert store.normalize_url("") == ""


def test_新工作区一个平台都不预置() -> None:
    ws = store.new_workspace("游戏", "#2f6fd0", "Profile 6", "琉璃")
    assert ws["platforms"] == []


def test_自定义平台() -> None:
    ws = store.new_workspace("游戏", "#2f6fd0", "Profile 6", "琉璃")
    custom = store.add_custom_platform(ws, "西瓜视频", "studio.ixigua.com")
    assert custom["kind"] == "custom"
    assert custom["name"] == "西瓜视频"
    assert custom["url"] == "https://studio.ixigua.com"
    assert ws["platforms"] == [custom]


def test_从目录新建平台且可以重复() -> None:
    ws = store.new_workspace("房地产", "#2f8f5b", "Profile 1", "久遠")
    first = store.add_platform(ws, "youtube")
    second = store.add_platform(ws, "youtube")

    assert first["id"] != second["id"], "同一个平台建两次必须是两个独立的按钮"
    assert first["kind"] == second["kind"] == "youtube"
    assert first["url"] == second["url"] == "https://studio.youtube.com/"
    assert [p["name"] for p in ws["platforms"]] == ["YouTube", "YouTube 2"]
    assert store.add_platform(ws, "youtube")["name"] == "YouTube 3"


def test_平台改名() -> None:
    ws = store.new_workspace("房地产", "#2f8f5b", "Profile 1", "久遠")
    yt = store.add_platform(ws, "youtube")
    assert store.rename_platform(ws, yt["id"], "  YouTube 中文 ")
    assert yt["name"] == "YouTube 中文"
    assert not store.rename_platform(ws, yt["id"], "   "), "空名字不收"
    assert yt["name"] == "YouTube 中文"
    # 改名后再建一个，默认名不会撞上
    assert store.add_platform(ws, "youtube")["name"] == "YouTube"


def test_目录里包含常用的十个平台() -> None:
    names = {p["name"] for p in store.CATALOG}
    for must in (
        "抖音", "小红书", "微信视频号", "哔哩哔哩", "YouTube",
        "Instagram", "TikTok", "X", "Facebook", "Threads",
    ):
        assert must in names, must


def test_删平台会把草稿里的引用一起清掉() -> None:
    """留着悬空引用，草稿上会写着"选了 3 个平台"，进工作台却只有 2 个。"""
    ws = store.new_workspace("游戏", "#2f6fd0", "Profile 6", "琉璃")
    douyin = store.add_platform(ws, "douyin")
    custom = store.add_custom_platform(ws, "西瓜视频", "studio.ixigua.com")

    draft = store.new_draft()
    draft["selected"] = [douyin["id"], custom["id"]]
    draft["overrides"] = {custom["id"]: {"title": "西瓜专用", "summary": "", "tags": ""}}
    draft["published"] = {douyin["id"]: True, custom["id"]: True}
    ws["drafts"].append(draft)
    ws["records"].append(store.new_record("旧作品", "摘要。", ["西瓜视频"]))

    store.remove_platform(ws, custom["id"])

    assert ws["platforms"] == [douyin]
    assert draft["selected"] == [douyin["id"]]
    assert custom["id"] not in draft["overrides"]
    assert custom["id"] not in draft["published"]
    assert draft["published"][douyin["id"]] is True
    # 发布记录存的是平台名字，历史不该被改写
    assert ws["records"][0]["platforms"] == ["西瓜视频"]


def test_平台能存能读(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("APPDATA", str(tmp_path))
    ws = store.new_workspace("游戏", "#2f6fd0", "Profile 6", "琉璃")
    store.add_platform(ws, "bilibili")
    store.add_custom_platform(ws, "Twitch", "dashboard.twitch.tv")
    store.save({"version": 1, "workspaces": [ws]})

    again = store.load()["workspaces"][0]
    assert [p["name"] for p in again["platforms"]] == ["哔哩哔哩", "Twitch"]
    assert again["platforms"][-1]["kind"] == "custom"

def test_同时只能开一个(tmp_path) -> None:
    """两个实例各存一份数据在内存里，谁后保存谁覆盖对方。

    锁必须跨进程有效，所以这里真的起一个子进程来抢。
    """
    import subprocess
    import sys
    import time

    env = dict(os.environ, APPDATA=str(tmp_path), PYTHONIOENCODING="utf-8")
    hold = (
        "import time;from starflare import store;"
        "print(store.acquire_single_instance(), flush=True);time.sleep(8)"
    )
    grab = "from starflare import store;print(store.acquire_single_instance())"

    holder = subprocess.Popen(
        [sys.executable, "-c", hold], env=env, stdout=subprocess.PIPE, text=True
    )
    try:
        assert holder.stdout.readline().strip() == "True", "第一个进程应该拿得到锁"
        time.sleep(0.5)

        second = subprocess.run(
            [sys.executable, "-c", grab], env=env, capture_output=True, text=True
        )
        assert second.stdout.strip() == "False", "锁被占着时第二个进程不该拿到"
    finally:
        holder.kill()
        holder.wait(timeout=10)

    # 锁是操作系统级的，持有者没了就自动释放，不会留下要手动清理的死锁
    time.sleep(0.5)
    after = subprocess.run(
        [sys.executable, "-c", grab], env=env, capture_output=True, text=True
    )
    assert after.stdout.strip() == "True", "持有者退出后锁应该自动释放"


def test_锁文件放在数据目录里(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("APPDATA", str(tmp_path))
    assert store.lock_file().parent == store.data_dir()
    assert store.lock_file().name != store.data_file().name


def test_老工作区存下的平台原样保留(tmp_path, monkeypatch) -> None:
    """以前预置进去的平台已经存在存档里，不删也不再往里补。"""
    monkeypatch.setenv("APPDATA", str(tmp_path))
    ws = store.new_workspace("游戏", "#2f6fd0", "Profile 6", "琉璃")
    ws["platforms"] = [
        {"id": "douyin", "name": "抖音", "url": "https://creator.douyin.com/改过的"},
        {"id": "bilibili", "name": "哔哩哔哩", "url": "https://member.bilibili.com/"},
    ]
    draft = store.new_draft()
    draft["selected"] = ["douyin"]
    ws["drafts"].append(draft)
    store.save({"version": 1, "workspaces": [ws]})

    again = store.load()["workspaces"][0]
    assert [p["id"] for p in again["platforms"]] == ["douyin", "bilibili"]
    assert again["platforms"][0]["url"].endswith("改过的")
    assert again["drafts"][0]["selected"] == ["douyin"]
    # 老平台还能照常新建同款，不会撞 id
    assert store.add_platform(again, "douyin")["id"] != "douyin"


def test_平台目录网址都是网页且不重复() -> None:
    ids = [p["id"] for p in store.CATALOG]
    assert len(ids) == len(set(ids))
    for p in store.CATALOG:
        assert p["url"].startswith("https://"), p["name"]
        assert p["region"] in {r for r, _ in store.REGIONS}
    groups = store.catalog_grouped()
    assert [label for _, label, _ in groups] == ["国内", "海外"]
    assert sum(len(m) for _, _, m in groups) == len(store.CATALOG)
