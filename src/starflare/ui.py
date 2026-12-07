"""一组小控件，把 theme.py 里的样式包成好用的积木。

写在这里是为了让 app.py 只关心流程，不关心像素。
"""

from __future__ import annotations

from PySide6.QtCore import QPoint, QRect, QSize, Qt, QTimer
from PySide6.QtWidgets import (
    QFrame,
    QHBoxLayout,
    QLabel,
    QLayout,
    QPushButton,
    QSizePolicy,
    QVBoxLayout,
    QWidget,
)

from . import theme


def text(content: str, role: str = "body", *, wrap: bool = False) -> QLabel:
    w = QLabel(content)
    w.setProperty("role", role)
    if wrap:
        w.setWordWrap(True)
    return w


def chip(content: str, kind: str = "plain") -> QLabel:
    w = QLabel(content)
    w.setProperty("chip", kind)
    w.setSizePolicy(QSizePolicy.Policy.Maximum, QSizePolicy.Policy.Fixed)
    return w


def button(content: str, kind: str = "") -> QPushButton:
    w = QPushButton(content)
    if kind:
        w.setProperty("kind", kind)
    w.setCursor(Qt.CursorShape.PointingHandCursor)
    return w


def toggle(content: str, kind: str, checked: bool = False) -> QPushButton:
    w = button(content, kind)
    w.setCheckable(True)
    w.setChecked(checked)
    return w


class PlatformChip(QPushButton):
    """草稿页上的平台按钮：单击选中/取消，双击改名，右键出菜单。

    双击时 Qt 先送来一次普通单击（按钮已经翻了一次状态），再送双击。
    这里把那一下翻回去，所以双击只改名，不会顺手把选中状态也改了。
    """

    def __init__(self, content: str, checked: bool, on_rename, on_menu):
        super().__init__(content)
        self.setProperty("kind", "toggle")
        self.setCursor(Qt.CursorShape.PointingHandCursor)
        self.setCheckable(True)
        self.setChecked(checked)
        self.setToolTip("单击选中或取消　·　双击改名　·　右键更多")
        self._on_rename = on_rename
        self.setContextMenuPolicy(Qt.ContextMenuPolicy.CustomContextMenu)
        self.customContextMenuRequested.connect(
            lambda pos: on_menu(self, self.mapToGlobal(pos))
        )

    def mouseDoubleClickEvent(self, event) -> None:  # noqa: N802 - Qt 的命名
        if event.button() != Qt.MouseButton.LeftButton:
            super().mouseDoubleClickEvent(event)
            return
        event.accept()
        self.setChecked(not self.isChecked())
        # 等这次鼠标事件走完再弹对话框，免得按钮卡在按下的样子。
        QTimer.singleShot(0, lambda: self._on_rename(self))


def card(*, accent: str = "", hoverable: bool = False, empty: bool = False) -> QFrame:
    """一张卡片。accent 会画成左边一条竖色条。"""
    f = QFrame()
    f.setProperty("card", "empty" if empty else "true")
    if hoverable:
        f.setProperty("hoverable", "true")
    if accent:
        # QLabel 也是 QFrame 的子类，选择器不加 ID 的话，卡片里的小标签会
        # 一起长出一条左边框。
        f.setObjectName("accentCard")
        f.setStyleSheet(
            "QFrame#accentCard { border-left: 4px solid " + accent + "; }"
        )
    layout = QVBoxLayout(f)
    layout.setContentsMargins(theme.S4, theme.S3, theme.S4, theme.S3)
    layout.setSpacing(theme.S2)
    return f


def rows(layout: QLayout) -> QWidget:
    """把一个 layout 装进 widget，方便丢进别的 layout。"""
    w = QWidget()
    w.setLayout(layout)
    return w


def hbox(*items, spacing: int = theme.S2, stretch_at: int | None = None) -> QWidget:
    layout = QHBoxLayout()
    layout.setContentsMargins(0, 0, 0, 0)
    layout.setSpacing(spacing)
    for i, item in enumerate(items):
        if stretch_at == i:
            layout.addStretch(1)
        if isinstance(item, QLayout):
            layout.addLayout(item)
        elif item is not None:
            layout.addWidget(item)
    if stretch_at == len(items):
        layout.addStretch(1)
    return rows(layout)


def chip_row(*chips, spacing: int = theme.S2) -> QWidget:
    layout = QHBoxLayout()
    layout.setContentsMargins(0, 0, 0, 0)
    layout.setSpacing(spacing)
    for c in chips:
        if c is not None:
            layout.addWidget(c)
    layout.addStretch(1)
    return rows(layout)


class FlowLayout(QLayout):
    """一行排不下就换行的布局。

    Qt 没有自带这个。平台标签的数量不固定——预置五个，自定义的想加多少加多少，
    塞在 QHBoxLayout 里超出宽度就会被挤出可视区，而且不会有任何提示。
    """

    def __init__(self, parent: QWidget | None = None, spacing: int = theme.S2):
        super().__init__(parent)
        self.setContentsMargins(0, 0, 0, 0)
        self.setSpacing(spacing)
        self._items: list = []

    # ---- QLayout 要求实现的几个方法 ----

    def addItem(self, item) -> None:  # noqa: N802 - Qt 的命名
        self._items.append(item)

    def count(self) -> int:
        return len(self._items)

    def itemAt(self, index: int):  # noqa: N802
        return self._items[index] if 0 <= index < len(self._items) else None

    def takeAt(self, index: int):  # noqa: N802
        return self._items.pop(index) if 0 <= index < len(self._items) else None

    def expandingDirections(self):  # noqa: N802
        return Qt.Orientation(0)

    def hasHeightForWidth(self) -> bool:  # noqa: N802
        return True

    def heightForWidth(self, width: int) -> int:  # noqa: N802
        return self._arrange(QRect(0, 0, width, 0), measure_only=True)

    def setGeometry(self, rect: QRect) -> None:  # noqa: N802
        super().setGeometry(rect)
        self._arrange(rect, measure_only=False)

    def sizeHint(self) -> QSize:  # noqa: N802
        return self.minimumSize()

    def minimumSize(self) -> QSize:  # noqa: N802
        size = QSize()
        for item in self._items:
            size = size.expandedTo(item.minimumSize())
        return size

    # ---- 实际排版 ----

    def _arrange(self, rect: QRect, measure_only: bool) -> int:
        x = rect.x()
        y = rect.y()
        line_height = 0
        space = self.spacing()

        for item in self._items:
            hint = item.sizeHint()
            next_x = x + hint.width() + space
            if next_x - space > rect.right() and line_height > 0:
                x = rect.x()
                y = y + line_height + space
                next_x = x + hint.width() + space
                line_height = 0
            if not measure_only:
                item.setGeometry(QRect(QPoint(x, y), hint))
            x = next_x
            line_height = max(line_height, hint.height())

        return y + line_height - rect.y()


def flow(*widgets, spacing: int = theme.S2) -> QWidget:
    """把若干控件装进一个会自动换行的容器。"""
    holder = QWidget()
    layout = FlowLayout(holder, spacing=spacing)
    for w in widgets:
        if w is not None:
            layout.addWidget(w)
    return holder


def separator() -> QFrame:
    f = QFrame()
    f.setProperty("sep", "true")
    f.setFixedHeight(1)
    return f


def header(
    workspace_name: str,
    profile_label: str,
    accent: str,
    on_back=None,
    back_text: str = "返回",
) -> QWidget:
    """顶部的工作区横幅。

    整个软件最重要的一块像素：它回答"我现在在哪个工作区、等下会用哪个
    Chrome 账号"。所以它用满色、占满宽度、每一屏都在。
    """
    bar = QFrame()
    bar.setStyleSheet("QFrame { background: " + accent + "; border: none; }")
    layout = QHBoxLayout(bar)
    layout.setContentsMargins(theme.S4, theme.S3, theme.S4, theme.S3)
    layout.setSpacing(theme.S3)

    if on_back:
        back = QPushButton("←  " + back_text)
        back.setCursor(Qt.CursorShape.PointingHandCursor)
        back.setStyleSheet(
            "QPushButton { background: rgba(255,255,255,0.16); border: none;"
            " border-radius: 7px; padding: 6px 12px; color: #ffffff; font-size: 12px; }"
            "QPushButton:hover { background: rgba(255,255,255,0.28); }"
        )
        back.clicked.connect(on_back)
        layout.addWidget(back)

    name = QLabel(workspace_name)
    name.setStyleSheet(
        "color: #ffffff; font-size: 16px; font-weight: 600; background: transparent;"
    )
    layout.addWidget(name)

    tag = QLabel("Chrome　" + profile_label)
    tag.setStyleSheet(
        "background: rgba(255,255,255,0.18); color: #ffffff; border-radius: 11px;"
        " padding: 4px 11px; font-size: 12px;"
    )
    layout.addWidget(tag)
    layout.addStretch(1)
    return bar


def field_label(content: str) -> QLabel:
    return text(content, "field")
