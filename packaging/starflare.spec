# -*- mode: python ; coding: utf-8 -*-
"""闪星者的打包配置。

两条原则：
1. 发出去的程序里不应该存在任何网络库。源码不引入是一回事，安装包里躺着
   一个 Qt6Network.dll 是另一回事——虽然它从不被加载，但既然能删就删干净。
   下面的 DENY 列表负责这件事，build-windows.ps1 会在打包后复查一遍。
2. 只收项目和虚拟环境里的动态库。打包机器 PATH 上别的软件留下的 DLL
   混进来，会让程序在别人的电脑上起不来。
"""

from pathlib import Path

PROJECT_ROOT = Path(SPECPATH).resolve().parent
PKG = PROJECT_ROOT / "src" / "starflare"

datas = [(str(PKG / "assets"), "starflare/assets")]

# Python 层面用不到的 Qt 模块，连 import 都不要。
excludes = [
    "PySide6.QtNetwork",
    "PySide6.QtWebSockets",
    "PySide6.QtWebChannel",
    "PySide6.QtWebEngineCore",
    "PySide6.QtWebEngineWidgets",
    "PySide6.QtQml",
    "PySide6.QtQuick",
    "PySide6.QtQuickWidgets",
    "PySide6.QtMultimedia",
    "PySide6.QtMultimediaWidgets",
    "PySide6.QtSql",
    "PySide6.QtTest",
    "PySide6.QtDBus",
    "PySide6.QtPdf",
    "PySide6.QtPdfWidgets",
    "PySide6.QtCharts",
    "PySide6.QtDataVisualization",
    "PySide6.QtBluetooth",
    "PySide6.QtNfc",
    "PySide6.QtSerialPort",
    "PySide6.QtPositioning",
    "PySide6.QtLocation",
    "PySide6.QtRemoteObjects",
    "PySide6.QtHelp",
    "PySide6.QtDesigner",
    "PySide6.QtUiTools",
    "PySide6.Qt3DCore",
    "PySide6.QtTextToSpeech",
    # 连 Python 标准库的网络模块也排掉。不是因为代码会用到它们，
    # 而是"安装包里根本没有"比"有但不用"更容易验证。
    "_hashlib",
    "socket",
    "ssl",
    "http",
    "urllib.request",
    "email",
    "ftplib",
    "smtplib",
    "xmlrpc",
    "webbrowser",
    "tkinter",
    "unittest",
    "pydoc",
    "numpy",
    "pytest",
]

a = Analysis(
    [str(PROJECT_ROOT / "launcher.py")],
    pathex=[str(PROJECT_ROOT), str(PROJECT_ROOT / "src")],
    binaries=[],
    datas=datas,
    hiddenimports=[],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=excludes,
    noarchive=False,
    optimize=0,
)

# 任何能联网的 Qt 库和插件，一个都不打进去。
DENY_DLL = (
    "qt6network",
    "qt6websockets",
    "qt6webchannel",
    "qt6webengine",
    "qt6bluetooth",
    "qt6nfc",
    "qt6serialport",
    "qt6positioning",
    "qt6location",
    "qt6remoteobjects",
    "qt6sql",
    "qt6multimedia",
    "qt6quick",
    "qt6qml",
    "qt6pdf",
    "qt6charts",
    "qt6test",
    "qt6designer",
    "qt63d",
    "qt6texttospeech",
    # OpenSSL：只做哈希不联网，但既然用不到就不留在包里
    "libcrypto",
    "libssl",
    "_hashlib",
    "_ssl",
    "_socket",
)
# TLS 后端、网络状态探测、数据库驱动：这些插件目录整个不要。
DENY_PLUGIN_DIR = (
    "/tls/",
    "/networkinformation/",
    "/sqldrivers/",
    "/multimedia/",
    "/position/",
    "/webview/",
)

# 路径分隔符统一成正斜杠再比对，省得在字符串里跟反斜杠转义较劲。
BACKSLASH = chr(92)


def _drop(dest: str) -> bool:
    lowered = dest.lower().replace(BACKSLASH, "/")
    name = Path(dest).name.lower()
    if any(name.startswith(prefix) for prefix in DENY_DLL):
        return True
    return any(part in lowered for part in DENY_PLUGIN_DIR)


dropped = [entry for entry in a.binaries if _drop(entry[0])]
for entry in dropped:
    print("[starflare] 已排除：" + entry[0])
a.binaries = [entry for entry in a.binaries if entry not in dropped]

pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="StarFlare",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=False,
    icon=str(PKG / "assets" / "logo.ico"),
    version=str(PROJECT_ROOT / "packaging" / "version_info.txt"),
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)

coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=False,
    upx_exclude=[],
    name="StarFlare",
)
