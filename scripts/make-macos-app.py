"""在 macOS 上生成可双击的 闪星者.app。

和 Windows 的 PyInstaller 打包不是一回事：这里不打包解释器、不收集依赖，
只生成一个薄壳应用包，执行时直接调用项目里的 .venv。所以项目文件夹
不能删、不能改名，否则双击会弹框提示重新安装。

这样做的理由和 v2 重写的理由一致——把能力压到最小。要一个能双击的图标，
不值得为此引入一整套打包链路。

用法（必须用项目的虚拟环境跑，因为要用 PySide6 缩放图标）：

    uv run python scripts/make-macos-app.py
"""

from __future__ import annotations

import os
import plistlib
import shutil
import struct
import sys
from pathlib import Path

# 必须在 import QtGui 之前设好：这个脚本不开窗口，没有显示器也要能跑（比如 CI）。
os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")

from PySide6.QtCore import QBuffer, QByteArray, QIODevice, Qt  # noqa: E402
from PySide6.QtGui import QGuiApplication, QImage  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
APP_NAME = "闪星者"
BUNDLE_ID = "com.starunity.starflare"

# ICNS 里这几个类型码接受直接嵌 PNG，省掉 sips/iconutil 两个外部命令。
ICNS_SLOTS = [
    (b"ic11", 32),   # 16pt @2x
    (b"ic12", 64),   # 32pt @2x
    (b"ic07", 128),
    (b"ic13", 256),  # 128pt @2x
    (b"ic08", 256),
    (b"ic14", 512),  # 256pt @2x
    (b"ic09", 512),
]

LAUNCHER = """#!/bin/sh
# 闪星者启动器：直接用项目里的虚拟环境跑，不开终端窗口。
ROOT="{root}"
PY="$ROOT/.venv/bin/python"

if [ ! -x "$PY" ]; then
    osascript -e 'display alert "闪星者打不开" message "运行环境找不到了。\\n\\n可能是项目文件夹被移动或删除了，需要重新安装一次。" as critical'
    exit 1
fi

cd "$ROOT" || exit 1
exec "$PY" launcher.py
"""


def build_icns(png: Path) -> bytes:
    src = QImage(str(png))
    if src.isNull():
        raise SystemExit(f"读不出图标：{png}")

    chunks = []
    for code, size in ICNS_SLOTS:
        img = src.scaled(size, size, Qt.KeepAspectRatio, Qt.SmoothTransformation)
        data = QByteArray()
        buf = QBuffer(data)  # data 必须留着引用，否则 QBuffer 指向已释放的对象
        buf.open(QIODevice.WriteOnly)
        if not img.save(buf, "PNG"):
            raise SystemExit(f"{code.decode()} 这一档写不出来")
        buf.close()
        raw = bytes(data)
        chunks.append(code + struct.pack(">I", len(raw) + 8) + raw)

    body = b"".join(chunks)
    return b"icns" + struct.pack(">I", len(body) + 8) + body


def main() -> int:
    if sys.platform != "darwin":
        raise SystemExit("这个脚本只在 macOS 上有意义。")

    QGuiApplication(sys.argv)

    app_dir = ROOT / f"{APP_NAME}.app"
    contents = app_dir / "Contents"
    if app_dir.exists():
        shutil.rmtree(app_dir)
    (contents / "MacOS").mkdir(parents=True)
    (contents / "Resources").mkdir(parents=True)

    version = "0.0.0"
    for line in (ROOT / "pyproject.toml").read_text(encoding="utf-8").splitlines():
        if line.startswith("version"):
            version = line.split("=", 1)[1].strip().strip('"')
            break

    (contents / "Resources" / "logo.icns").write_bytes(
        build_icns(ROOT / "src" / "starflare" / "assets" / "logo.png")
    )

    (contents / "Info.plist").write_bytes(
        plistlib.dumps(
            {
                "CFBundleName": APP_NAME,
                "CFBundleDisplayName": APP_NAME,
                "CFBundleExecutable": "starflare",
                "CFBundleIdentifier": BUNDLE_ID,
                "CFBundleIconFile": "logo",
                "CFBundlePackageType": "APPL",
                "CFBundleInfoDictionaryVersion": "6.0",
                "CFBundleShortVersionString": version,
                "CFBundleVersion": version,
                "LSMinimumSystemVersion": "11.0",
                "NSHighResolutionCapable": True,
            }
        )
    )
    (contents / "PkgInfo").write_text("APPL????", encoding="ascii")

    launcher = contents / "MacOS" / "starflare"
    launcher.write_text(LAUNCHER.format(root=ROOT), encoding="utf-8")
    launcher.chmod(0o755)

    print(f"生成了 {app_dir}")
    print(f"它调用 {ROOT / '.venv' / 'bin' / 'python'}，所以项目文件夹不能删、不能改名。")
    print("拖进「应用程序」文件夹就能从启动台双击打开。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
