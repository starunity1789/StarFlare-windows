"""Chrome 个人资料的识别与启动。

本模块是整个软件唯一与外部程序交互的地方，做且只做一件事：
用指定的 Chrome 个人资料打开一个网址。

它不读取 Cookie、密码、令牌，不使用远程调试端口，不注入脚本，
不发起任何网络请求。

Windows 和 macOS 的差别只有两处：Chrome 可执行文件在哪，
以及个人资料根目录在哪。其余逻辑（三道防线、列表传参）两边共用。
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

_IS_MACOS = sys.platform == "darwin"

_MACOS_APP = Path("Google Chrome.app") / "Contents" / "MacOS" / "Google Chrome"

if _IS_MACOS:
    CHROME_CANDIDATES = [
        Path("/Applications") / _MACOS_APP,
        Path.home() / "Applications" / _MACOS_APP,
    ]
    CHROME_NAME = "Google Chrome.app"
else:
    CHROME_CANDIDATES = [
        Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe"),
        Path(r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"),
        Path(os.environ.get("LOCALAPPDATA", "")) / r"Google\Chrome\Application\chrome.exe",
    ]
    CHROME_NAME = "chrome.exe"


class ChromeError(Exception):
    """任何阻止我们安全打开指定个人资料的情况。"""


@dataclass(frozen=True)
class Profile:
    """Chrome 的一份个人资料。

    dir_name 是磁盘上的目录名（如 "Profile 6"），这是命令行真正需要的值，
    也是我们持久化保存的值——它稳定，不随你改显示名而变。
    label 只是给你核对用的显示文字。
    """

    dir_name: str
    label: str

    @property
    def display(self) -> str:
        return f"{self.label}（{self.dir_name}）" if self.label else self.dir_name


def find_chrome() -> Path | None:
    for path in CHROME_CANDIDATES:
        if path.is_file():
            return path
    return None


def user_data_dir() -> Path:
    if _IS_MACOS:
        return Path.home() / "Library" / "Application Support" / "Google" / "Chrome"
    return Path(os.environ.get("LOCALAPPDATA", "")) / r"Google\Chrome\User Data"


def list_profile_dirs() -> list[str]:
    """只看目录，不读 Chrome 的任何配置文件。"""
    root = user_data_dir()
    if not root.is_dir():
        return []
    names = [
        p.name
        for p in root.iterdir()
        if p.is_dir() and (p.name == "Default" or p.name.startswith("Profile "))
    ]
    return sorted(names, key=lambda n: (n != "Default", n))


def read_profile_names() -> dict[str, str]:
    """可选功能：从 Local State 读取每份资料的显示名和登录邮箱。

    Local State 是一个明文 JSON，存的是界面信息（显示名、头像编号、排序）。
    密码存在 Login Data、Cookie 存在 Cookies，是另外的文件，本软件不读取它们。
    本函数只在你按下界面上那个按钮时才会被调用。
    """
    path = user_data_dir() / "Local State"
    if not path.is_file():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    out: dict[str, str] = {}
    for dir_name, info in data.get("profile", {}).get("info_cache", {}).items():
        name = (info.get("name") or "").strip()
        email = (info.get("user_name") or "").strip()
        out[dir_name] = f"{name} · {email}" if name and email else (name or email)
    return out


def profile_exists(dir_name: str) -> bool:
    return bool(dir_name) and (user_data_dir() / dir_name).is_dir()


def open_url(profile_dir: str, url: str) -> None:
    """用指定个人资料打开网址。

    三道防线，任何一道不过就抛错，绝不退而求其次用别的资料：
      1. 找得到 Chrome 本体；
      2. 目标资料目录真实存在（否则 Chrome 会静默新建一份空白资料）；
      3. 只接受 http/https 网址。
    传参一律用列表形式，由 subprocess 负责加引号——含空格的
    "Profile 6" 如果拼成字符串会被 Chrome 截断成 "Profile"。
    """
    chrome = find_chrome()
    if chrome is None:
        raise ChromeError(f"没有找到 {CHROME_NAME}，请确认已安装 Google Chrome。")

    if not profile_exists(profile_dir):
        raise ChromeError(
            f"Chrome 个人资料目录「{profile_dir}」不存在。\n\n"
            "为避免打开错误的账号，已中止。请在工作区设置里重新指定个人资料。"
        )

    if not url.startswith(("http://", "https://")):
        raise ChromeError(f"网址必须以 http:// 或 https:// 开头：{url}")

    subprocess.Popen(
        [str(chrome), f"--profile-directory={profile_dir}", url],
        close_fds=True,
    )
