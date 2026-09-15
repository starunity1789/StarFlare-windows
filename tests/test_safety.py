"""把"这个软件不联网、不会打开错误的账号"这两条守住。

这些不是普通的功能测试，是给自己立的规矩。任何一条挂了都说明
软件越过了它该待的边界。
"""

from __future__ import annotations

import ast
import json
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
    assert len(again["workspaces"][0]["platforms"]) == 5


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
