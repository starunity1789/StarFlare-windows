"""界面的视觉语言：颜色、字号、间距、控件样式。

只有一个动态部分——强调色跟着当前工作区走。进了「游戏」整个软件是蓝的，
进了「房地产」整个软件是绿的。这不只是好看：它让"我现在在哪个工作区、
接下来会用哪个账号"这件事在任何一屏上都躲不掉。
"""

from __future__ import annotations

from pathlib import Path

from PySide6.QtCore import QPointF, Qt
from PySide6.QtGui import QBrush, QColor, QIcon, QPainter, QPainterPath, QPixmap

# ---- 颜色 ----
BG = "#f4f6f8"  # 窗口底色，比纯白暖一点，卡片浮得起来
SURFACE = "#ffffff"
SURFACE_SUNK = "#f8fafb"  # 只读文本框
BORDER = "#e4e8ed"
BORDER_STRONG = "#cfd6de"
TEXT = "#1a1d21"
TEXT_2 = "#5b6573"
TEXT_3 = "#909aa7"
DANGER = "#c0453f"
DANGER_SOFT = "#fdf2f1"
OK = "#2f8f5b"
OK_SOFT = "#eef7f2"

# ---- 间距，8 的倍数 ----
S1, S2, S3, S4, S5, S6 = 4, 8, 12, 16, 24, 32

# ---- 字号阶梯 ----
FONT_STACK = '"Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI", sans-serif'
T_DISPLAY = 21
T_TITLE = 16
T_SUBTITLE = 14
T_BODY = 13
T_CAPTION = 12

DEFAULT_ACCENT = "#2f6fd0"

# 一代闪星者传下来的那张图，跟着包一起走
ASSETS = Path(__file__).resolve().parent / "assets"


def mix(color: str, other: str, ratio: float) -> str:
    """把两个颜色按比例混合，用来从强调色推出浅色底和深色按下态。"""
    a, b = QColor(color), QColor(other)
    return QColor(
        round(a.red() * (1 - ratio) + b.red() * ratio),
        round(a.green() * (1 - ratio) + b.green() * ratio),
        round(a.blue() * (1 - ratio) + b.blue() * ratio),
    ).name()


def qss(accent: str = DEFAULT_ACCENT) -> str:
    """整个软件的样式表。强调色由当前工作区决定。"""
    accent_hover = mix(accent, "#000000", 0.12)
    accent_press = mix(accent, "#000000", 0.24)
    accent_soft = mix(accent, "#ffffff", 0.90)
    accent_edge = mix(accent, "#ffffff", 0.62)

    return f"""
    QWidget {{
        font-family: {FONT_STACK};
        font-size: {T_BODY}px;
        color: {TEXT};
    }}
    QMainWindow, QDialog {{ background: {BG}; }}
    QScrollArea, QScrollArea > QWidget > QWidget {{ background: transparent; }}

    /* ---- 卡片 ---- */
    QFrame[card="true"] {{
        background: {SURFACE};
        border: 1px solid {BORDER};
        border-radius: 12px;
    }}
    QFrame[card="true"][hoverable="true"]:hover {{ border-color: {accent_edge}; }}
    QFrame[card="empty"] {{
        background: transparent;
        border: 1px dashed {BORDER_STRONG};
        border-radius: 12px;
    }}

    /* ---- 文字角色 ---- */
    QLabel[role="display"]  {{ font-size: {T_DISPLAY}px; font-weight: 600; }}
    QLabel[role="title"]    {{ font-size: {T_TITLE}px;   font-weight: 600; }}
    QLabel[role="subtitle"] {{ font-size: {T_SUBTITLE}px; font-weight: 600; }}
    QLabel[role="body"]     {{ font-size: {T_BODY}px; }}
    QLabel[role="muted"]    {{ font-size: {T_CAPTION}px; color: {TEXT_2}; }}
    QLabel[role="faint"]    {{ font-size: {T_CAPTION}px; color: {TEXT_3}; }}
    QLabel[role="danger"]   {{ font-size: {T_CAPTION}px; color: {DANGER}; }}
    QLabel[role="field"]    {{ font-size: {T_CAPTION}px; color: {TEXT_2}; font-weight: 600; }}

    /* ---- 小标签 ---- */
    QLabel[chip="plain"] {{
        background: {SURFACE_SUNK}; border: 1px solid {BORDER};
        border-radius: 11px; padding: 3px 10px;
        font-size: {T_CAPTION}px; color: {TEXT_2};
    }}
    QLabel[chip="accent"] {{
        background: {accent_soft}; border: 1px solid {accent_edge};
        border-radius: 11px; padding: 3px 10px;
        font-size: {T_CAPTION}px; color: {accent_press}; font-weight: 600;
    }}
    QLabel[chip="danger"] {{
        background: {DANGER_SOFT}; border: 1px solid #f0cdcb;
        border-radius: 11px; padding: 3px 10px;
        font-size: {T_CAPTION}px; color: {DANGER}; font-weight: 600;
    }}
    QLabel[chip="ok"] {{
        background: {OK_SOFT}; border: 1px solid #c8e5d6;
        border-radius: 11px; padding: 3px 10px;
        font-size: {T_CAPTION}px; color: {OK}; font-weight: 600;
    }}

    /* ---- 按钮：三个层级，一眼看出该点哪个 ---- */
    QPushButton {{
        background: {SURFACE};
        border: 1px solid {BORDER_STRONG};
        border-radius: 8px;
        padding: 7px 14px;
        color: {TEXT};
    }}
    QPushButton:hover {{ background: {SURFACE_SUNK}; border-color: {TEXT_3}; }}
    QPushButton:pressed {{ background: #eef1f4; }}
    QPushButton:disabled {{ color: {TEXT_3}; background: {SURFACE_SUNK}; border-color: {BORDER}; }}

    QPushButton[kind="primary"] {{
        background: {accent}; border: 1px solid {accent};
        color: #ffffff; font-weight: 600; padding: 9px 18px;
    }}
    QPushButton[kind="primary"]:hover {{ background: {accent_hover}; border-color: {accent_hover}; }}
    QPushButton[kind="primary"]:pressed {{ background: {accent_press}; border-color: {accent_press}; }}
    QPushButton[kind="primary"]:disabled {{ background: {BORDER_STRONG}; border-color: {BORDER_STRONG}; color: #ffffff; }}

    QPushButton[kind="ghost"] {{
        background: transparent; border: 1px solid transparent; color: {TEXT_2};
    }}
    QPushButton[kind="ghost"]:hover {{ background: #eaeef2; color: {TEXT}; }}

    /* 删除这类操作要够得着，但不能显眼到像在鼓励你点 */
    QPushButton[kind="danger"] {{
        background: transparent; border: 1px solid transparent; color: {TEXT_3};
    }}
    QPushButton[kind="danger"]:hover {{ background: {DANGER_SOFT}; color: {DANGER}; }}

    QPushButton[kind="back"] {{
        background: transparent; border: none; color: {TEXT_2};
        padding: 4px 6px; text-align: left;
    }}
    QPushButton[kind="back"]:hover {{ color: {TEXT}; }}

    /* ---- 可勾选的平台标签 ---- */
    QPushButton[kind="toggle"] {{
        background: {SURFACE}; border: 1px solid {BORDER_STRONG};
        border-radius: 16px; padding: 7px 16px; color: {TEXT_2};
    }}
    QPushButton[kind="toggle"]:hover {{ border-color: {accent_edge}; color: {TEXT}; }}
    QPushButton[kind="toggle"]:checked {{
        background: {accent_soft}; border: 1px solid {accent};
        color: {accent_press}; font-weight: 600;
    }}

    /* ---- 已发布开关 ---- */
    QPushButton[kind="mark"] {{
        background: {SURFACE}; border: 1px solid {BORDER_STRONG};
        border-radius: 8px; padding: 6px 12px; color: {TEXT_3}; font-size: {T_CAPTION}px;
    }}
    QPushButton[kind="mark"]:hover {{ border-color: {OK}; color: {OK}; }}
    QPushButton[kind="mark"]:checked {{
        background: {OK_SOFT}; border: 1px solid #a9d8bf; color: {OK}; font-weight: 600;
    }}

    /* ---- 输入 ---- */
    QLineEdit, QPlainTextEdit {{
        background: {SURFACE};
        border: 1px solid {BORDER_STRONG};
        border-radius: 8px;
        padding: 8px 10px;
        selection-background-color: {accent_edge};
        selection-color: {TEXT};
    }}
    QLineEdit:focus, QPlainTextEdit:focus {{ border: 1px solid {accent}; }}
    QLineEdit:disabled, QPlainTextEdit:disabled {{ background: {SURFACE_SUNK}; color: {TEXT_3}; }}
    QPlainTextEdit[readOnly="true"] {{ background: {SURFACE_SUNK}; border-color: {BORDER}; }}

    QComboBox {{
        background: {SURFACE}; border: 1px solid {BORDER_STRONG};
        border-radius: 8px; padding: 7px 10px;
    }}
    QComboBox:focus {{ border: 1px solid {accent}; }}
    QComboBox QAbstractItemView {{
        background: {SURFACE}; border: 1px solid {BORDER_STRONG};
        selection-background-color: {accent_soft}; selection-color: {TEXT};
        outline: none; padding: 4px;
    }}

    /* ---- 滚动条：需要时才明显 ---- */
    QScrollBar:vertical {{ background: transparent; width: 10px; margin: 0; }}
    QScrollBar::handle:vertical {{
        background: {BORDER_STRONG}; border-radius: 5px; min-height: 36px;
    }}
    QScrollBar::handle:vertical:hover {{ background: {TEXT_3}; }}
    QScrollBar::add-line, QScrollBar::sub-line {{ height: 0; width: 0; }}
    QScrollBar::add-page, QScrollBar::sub-page {{ background: transparent; }}

    QFrame[sep="true"] {{ border: none; border-top: 1px solid {BORDER}; }}
    QToolTip {{
        background: {TEXT}; color: #ffffff; border: none;
        border-radius: 6px; padding: 6px 9px;
    }}

    /* 右键菜单：和提示框一样黑底白字。上面 QWidget 统一给了深色字，
       不单独写的话菜单会变成黑底黑字。 */
    QMenu {{
        background: {TEXT}; color: #ffffff;
        border: 1px solid #000000; border-radius: 8px; padding: 6px;
    }}
    QMenu::item {{
        background: transparent; color: #ffffff;
        padding: 7px 22px 7px 14px; border-radius: 5px;
    }}
    QMenu::item:selected {{ background: rgba(255,255,255,0.16); }}
    QMenu::item:disabled {{ color: rgba(255,255,255,0.4); }}
    QMenu::separator {{ height: 1px; background: rgba(255,255,255,0.18); margin: 5px 8px; }}
    """


def app_icon(accent: str = DEFAULT_ACCENT) -> QIcon:
    """程序图标。用闪星者一脉相承的那张；文件缺失时退回画一个四角星。"""
    for name in ("logo.ico", "logo.png", "icon.png"):
        candidate = ASSETS / name
        if candidate.is_file():
            icon = QIcon(str(candidate))
            if not icon.isNull():
                return icon

    size = 128
    pix = QPixmap(size, size)
    pix.fill(Qt.GlobalColor.transparent)

    painter = QPainter(pix)
    painter.setRenderHint(QPainter.RenderHint.Antialiasing)
    painter.setPen(Qt.PenStyle.NoPen)
    painter.setBrush(QBrush(QColor(accent)))
    painter.drawRoundedRect(0, 0, size, size, 28, 28)

    c, r, w = size / 2, size * 0.33, 0.26
    path = QPainterPath()
    path.moveTo(QPointF(c, c - r))
    for dx, dy in (
        (r * w, -r * w),
        (r, 0),
        (r * w, r * w),
        (0, r),
        (-r * w, r * w),
        (-r, 0),
        (-r * w, -r * w),
    ):
        path.lineTo(QPointF(c + dx, c + dy))
    path.closeSubpath()
    painter.setBrush(QBrush(QColor("#ffffff")))
    painter.drawPath(path)
    painter.end()

    return QIcon(pix)
