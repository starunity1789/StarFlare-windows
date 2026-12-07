"""闪星者的界面。

一个本地记事本 + 浏览器书签夹：整理文案、一键复制、用指定的
Chrome 个人资料打开各平台官网。发布动作全部由你本人在官网手动完成。
"""

from __future__ import annotations

import sys
from typing import Any

from PySide6.QtCore import QPoint, Qt, QTimer
from PySide6.QtWidgets import (
    QApplication,
    QComboBox,
    QDialog,
    QDialogButtonBox,
    QFormLayout,
    QFrame,
    QGridLayout,
    QHBoxLayout,
    QInputDialog,
    QLineEdit,
    QMainWindow,
    QMenu,
    QMessageBox,
    QPlainTextEdit,
    QPushButton,
    QScrollArea,
    QVBoxLayout,
    QWidget,
)

from . import chrome, store, theme, ui

PAGE_WIDTH = 940  # 内容列最大宽度：一行文字太长就不好读了


class WorkspaceDialog(QDialog):
    """新建 / 编辑工作区，核心是把工作区和一份 Chrome 个人资料绑定起来。"""

    def __init__(self, parent: QWidget, ws: dict[str, Any] | None = None):
        super().__init__(parent)
        self.setWindowTitle("工作区设置" if ws else "新建工作区")
        self.setMinimumWidth(560)
        self.ws = ws

        self.name_edit = QLineEdit(ws["name"] if ws else "")
        self.name_edit.setPlaceholderText("例如：游戏 / 房地产")

        self.color_box = QComboBox()
        for cname, chex in store.WORKSPACE_COLORS:
            self.color_box.addItem(cname, chex)
        if ws:
            idx = self.color_box.findData(ws.get("color"))
            if idx >= 0:
                self.color_box.setCurrentIndex(idx)

        self.profile_box = QComboBox()
        self.profile_box.setMinimumWidth(320)
        self._fill_profiles()
        if ws:
            idx = self.profile_box.findData(ws.get("chrome_profile_dir"))
            if idx >= 0:
                self.profile_box.setCurrentIndex(idx)

        read_btn = ui.button("读取资料名称")
        read_btn.setToolTip(
            "只读取 Local State 里的资料显示名和登录邮箱，方便你辨认。\n"
            "不读取密码、Cookie 或任何登录凭据。"
        )
        read_btn.clicked.connect(self._read_names)

        form = QFormLayout()
        form.setSpacing(theme.S3)
        form.setContentsMargins(0, 0, 0, theme.S2)
        form.addRow(ui.field_label("工作区名称"), self.name_edit)
        form.addRow(ui.field_label("标识颜色"), self.color_box)
        form.addRow(
            ui.field_label("Chrome 个人资料"),
            ui.hbox(self.profile_box, read_btn),
        )

        tip = ui.card()
        tip.layout().addWidget(
            ui.text(
                "Chrome 个人资料在磁盘上叫 Default、Profile 1 这样的目录名，和你在 "
                "Chrome 里看到的显示名不是一回事。点「读取资料名称」可以把显示名和"
                "邮箱读出来对照，也可以在 Chrome 地址栏输入 chrome://version，看"
                "「个人资料路径」末尾那一段。",
                "muted",
                wrap=True,
            )
        )

        buttons = QDialogButtonBox()
        cancel = ui.button("取消", "ghost")
        save = ui.button("保存", "primary")
        buttons.addButton(cancel, QDialogButtonBox.ButtonRole.RejectRole)
        buttons.addButton(save, QDialogButtonBox.ButtonRole.AcceptRole)
        save.clicked.connect(self._accept)
        cancel.clicked.connect(self.reject)

        root = QVBoxLayout(self)
        root.setContentsMargins(theme.S5, theme.S5, theme.S5, theme.S4)
        root.setSpacing(theme.S3)
        root.addLayout(form)
        root.addWidget(tip)
        root.addWidget(buttons)

    def _fill_profiles(self, names: dict[str, str] | None = None) -> None:
        current = self.profile_box.currentData()
        self.profile_box.clear()
        dirs = chrome.list_profile_dirs()
        if not dirs:
            self.profile_box.addItem("未找到 Chrome 个人资料", None)
            return
        for d in dirs:
            shown = names[d] + "　[" + d + "]" if names and names.get(d) else d
            self.profile_box.addItem(shown, d)
        if current:
            idx = self.profile_box.findData(current)
            if idx >= 0:
                self.profile_box.setCurrentIndex(idx)

    def _read_names(self) -> None:
        names = chrome.read_profile_names()
        if not names:
            QMessageBox.information(self, "读取失败", "没能读到资料名称，请手动选择目录名。")
            return
        self._fill_profiles(names)

    def _accept(self) -> None:
        if not self.name_edit.text().strip():
            QMessageBox.warning(self, "还差一点", "请填写工作区名称。")
            return
        if not self.profile_box.currentData():
            QMessageBox.warning(self, "还差一点", "请选择一份 Chrome 个人资料。")
            return
        self.accept()

    def result_values(self) -> tuple[str, str, str, str]:
        return (
            self.name_edit.text().strip(),
            self.color_box.currentData(),
            self.profile_box.currentData(),
            self.profile_box.currentText(),
        )


class PlatformPicker(QFrame):
    """点「新建发布平台」弹出来的大菜单。

    最上面是「自定义平台」，下面按国内、海外列出平台目录。点一个就新建
    一个对应的发布按钮，菜单收起。同一个平台可以反复点，建出好几个。
    """

    COLUMNS = 5

    def __init__(self, parent: QWidget, on_pick, on_custom):
        super().__init__(parent, Qt.WindowType.Popup)
        self.setObjectName("platformPicker")
        self.setStyleSheet(
            "QFrame#platformPicker { background: " + theme.SURFACE + ";"
            " border: 1px solid " + theme.BORDER_STRONG + "; border-radius: 10px; }"
        )
        self.setFixedWidth(680)

        root = QVBoxLayout(self)
        root.setContentsMargins(theme.S4, theme.S4, theme.S4, theme.S4)
        root.setSpacing(theme.S2)

        custom = ui.button("✎　自定义平台…　　填名字和入口网址，目录里没有的都能加", "ghost")
        custom.setStyleSheet("text-align: left;")
        custom.clicked.connect(lambda: (self.close(), on_custom()))
        root.addWidget(custom)
        root.addWidget(ui.separator())

        for _, label, entries in store.catalog_grouped():
            root.addWidget(ui.field_label(label))
            grid = QGridLayout()
            grid.setHorizontalSpacing(theme.S2)
            grid.setVerticalSpacing(theme.S2)
            for i, entry in enumerate(entries):
                btn = ui.button(entry["name"], "toggle")
                btn.setToolTip(entry["url"])
                btn.clicked.connect(
                    lambda _=False, kind=entry["id"]: (self.close(), on_pick(kind))
                )
                grid.addWidget(btn, i // self.COLUMNS, i % self.COLUMNS)
            for c in range(self.COLUMNS):
                grid.setColumnStretch(c, 1)
            root.addLayout(grid)

        root.addWidget(
            ui.text("同一个平台可以建好几个。建好后双击按钮能改名，比如「YouTube 中文」。", "faint")
        )

    def popup_below(self, anchor: QWidget) -> None:
        """贴在按钮下面弹出，放不下就往上翻，总之别跑出屏幕。"""
        self.adjustSize()
        pos = anchor.mapToGlobal(QPoint(0, anchor.height() + 4))
        screen = anchor.screen().availableGeometry()
        x = max(screen.left(), min(pos.x(), screen.right() - self.width()))
        y = pos.y()
        if y + self.height() > screen.bottom():
            y = max(screen.top(), anchor.mapToGlobal(QPoint(0, 0)).y() - self.height() - 4)
        self.move(x, y)
        self.show()


class CustomPlatformDialog(QDialog):
    """新建一个自定义平台，或者改某个平台的名字和网址。"""

    def __init__(self, parent: QWidget, name: str = "", url: str = ""):
        super().__init__(parent)
        self.setWindowTitle("编辑平台" if name else "新建自定义平台")
        self.setMinimumWidth(540)

        self.name_edit = QLineEdit(name)
        self.name_edit.setPlaceholderText("例如：YouTube、西瓜视频、某个论坛")
        self.url_edit = QLineEdit(url)
        self.url_edit.setPlaceholderText("例如：studio.youtube.com")

        form = QFormLayout()
        form.setSpacing(theme.S3)
        form.addRow(ui.field_label("平台名称"), self.name_edit)
        form.addRow(ui.field_label("入口网址"), self.url_edit)

        tip = ui.card()
        tip.layout().addWidget(
            ui.text(
                "填这个平台的创作中心首页就够了，不用填到具体的上传页——深层地址"
                "各家都经常改，改完之后打开就是 404。不写 https:// 会自动补上。",
                "muted",
                wrap=True,
            )
        )

        buttons = QDialogButtonBox()
        cancel = ui.button("取消", "ghost")
        save = ui.button("保存", "primary")
        buttons.addButton(cancel, QDialogButtonBox.ButtonRole.RejectRole)
        buttons.addButton(save, QDialogButtonBox.ButtonRole.AcceptRole)
        save.clicked.connect(self._accept)
        cancel.clicked.connect(self.reject)

        root = QVBoxLayout(self)
        root.setContentsMargins(theme.S5, theme.S5, theme.S5, theme.S4)
        root.setSpacing(theme.S3)
        root.addLayout(form)
        root.addWidget(tip)
        root.addWidget(buttons)

    def _accept(self) -> None:
        if not self.name_edit.text().strip():
            QMessageBox.warning(self, "还差一点", "请给这个平台起个名字。")
            return
        if not store.normalize_url(self.url_edit.text()):
            QMessageBox.warning(self, "还差一点", "请填入口网址。")
            return
        self.accept()

    def values(self) -> tuple[str, str]:
        return self.name_edit.text().strip(), store.normalize_url(self.url_edit.text())


class PlatformDialog(QDialog):
    """改平台网址、加自定义平台、删自定义平台。

    所有改动先落在一份副本上，点保存才写回工作区。中途点取消，刚才加的、
    删的都不算数。
    """

    def __init__(self, parent: QWidget, ws: dict[str, Any]):
        super().__init__(parent)
        self.setWindowTitle("平台入口设置")
        self.setMinimumWidth(720)
        self.working: list[dict[str, Any]] = [dict(p) for p in ws.get("platforms", [])]
        self.removed: list[str] = []
        self.editors: list[tuple[dict[str, Any], QLineEdit, QLineEdit]] = []

        self.rows_holder = QWidget()
        self.rows_layout = QVBoxLayout(self.rows_holder)
        self.rows_layout.setContentsMargins(0, 0, theme.S2, 0)
        self.rows_layout.setSpacing(theme.S2)

        scroll = QScrollArea()
        scroll.setWidgetResizable(True)
        scroll.setFrameShape(QFrame.Shape.NoFrame)
        scroll.setHorizontalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        scroll.setMinimumHeight(420)
        scroll.setWidget(self.rows_holder)

        add_btn = ui.button("＋　新建自定义平台", "ghost")
        add_btn.clicked.connect(self._add_custom)

        tip = ui.card()
        tip.layout().addWidget(
            ui.text(
                "这里列的是这个工作区建过的所有发布平台，名字、网址都能改，也都能删。"
                "网址填到创作中心首页就够了，上传页的深层地址各家经常改。"
                "从平台目录里新建，在草稿页点「＋ 新建发布平台」。",
                "muted",
                wrap=True,
            )
        )

        buttons = QDialogButtonBox()
        cancel = ui.button("取消", "ghost")
        save = ui.button("保存", "primary")
        buttons.addButton(cancel, QDialogButtonBox.ButtonRole.RejectRole)
        buttons.addButton(save, QDialogButtonBox.ButtonRole.AcceptRole)
        save.clicked.connect(self.accept)
        cancel.clicked.connect(self.reject)

        root = QVBoxLayout(self)
        root.setContentsMargins(theme.S5, theme.S5, theme.S5, theme.S4)
        root.setSpacing(theme.S3)
        root.addWidget(scroll, 1)
        root.addWidget(ui.hbox(add_btn, stretch_at=1))
        root.addWidget(tip)
        root.addWidget(buttons)

        self._rebuild()

    def _rebuild(self) -> None:
        while self.rows_layout.count():
            item = self.rows_layout.takeAt(0)
            w = item.widget()
            if w:
                w.setParent(None)
                w.deleteLater()
        self.editors = []

        if not self.working:
            self.rows_layout.addWidget(
                ui.text("还没有建任何发布平台。", "muted")
            )
        for platform in self.working:
            self._add_row(platform)

        self.rows_layout.addStretch(1)

    def _add_row(self, platform: dict[str, Any]) -> None:
        url_edit = QLineEdit(platform.get("url", ""))
        url_edit.setPlaceholderText("入口网址")

        name_edit = QLineEdit(platform.get("name", ""))
        name_edit.setPlaceholderText("平台名称")
        name_edit.setFixedWidth(170)
        delete = ui.button("删除", "danger")
        delete.clicked.connect(lambda _=False, target=platform: self._remove(target))

        self.editors.append((platform, name_edit, url_edit))
        self.rows_layout.addWidget(ui.hbox(name_edit, url_edit, delete))

    def _add_custom(self) -> None:
        dialog = CustomPlatformDialog(self)
        if dialog.exec() != QDialog.DialogCode.Accepted:
            return
        self._collect()
        name, url = dialog.values()
        self.working.append(store.new_platform(name, url))
        self._rebuild()

    def _remove(self, platform: dict[str, Any]) -> None:
        answer = QMessageBox.question(
            self,
            "删除平台",
            "删除「"
            + platform.get("name", "")
            + "」？草稿里对它的勾选和单独写的文案会一起去掉，发布记录不受影响。",
        )
        if answer != QMessageBox.StandardButton.Yes:
            return
        self._collect()
        self.working = [p for p in self.working if p["id"] != platform["id"]]
        self.removed.append(platform["id"])
        self._rebuild()

    def _collect(self) -> None:
        """重建行之前先把输入框里的内容收回副本，免得改了一半被刷掉。"""
        for platform, name_widget, url_edit in self.editors:
            if name_widget.text().strip():
                platform["name"] = name_widget.text().strip()
            platform["url"] = store.normalize_url(url_edit.text())

    def apply(self, ws: dict[str, Any]) -> None:
        self._collect()
        ws["platforms"] = self.working
        for platform_id in self.removed:
            store.remove_platform(ws, platform_id)


class MainWindow(QMainWindow):
    def __init__(self) -> None:
        super().__init__()
        self.setWindowTitle("闪星者")
        # 默认开大一点：加了自定义平台之后，八个平台在发布工作台上也不出滚动条。
        self.resize(1280, 900)
        # 最小尺寸卡在这里，是为了发布工作台上五个平台全选时右边那列也不出
        # 滚动条。窗口再小就只能滚了，所以不允许更小。
        self.setMinimumSize(1040, 700)

        self.data = store.load()
        self.ws_id: str | None = None
        self.draft_id: str | None = None
        self.launch_platform: str | None = None
        self._accent = theme.DEFAULT_ACCENT

        self._save_timer = QTimer(self)
        self._save_timer.setSingleShot(True)
        self._save_timer.setInterval(600)
        self._save_timer.timeout.connect(self._flush)

        self.header_slot = QWidget()
        self.header_layout = QVBoxLayout(self.header_slot)
        self.header_layout.setContentsMargins(0, 0, 0, 0)

        self.body = QWidget()
        self.body_layout = QVBoxLayout(self.body)
        self.body_layout.setContentsMargins(0, 0, 0, 0)
        self.body_layout.setSpacing(0)

        central = QWidget()
        root = QVBoxLayout(central)
        root.setContentsMargins(0, 0, 0, 0)
        root.setSpacing(0)
        root.addWidget(self.header_slot)
        root.addWidget(self.body, 1)
        self.setCentralWidget(central)

        self._apply_accent(theme.DEFAULT_ACCENT)
        self.show_home()

    # ---------- 数据 ----------

    def autosave(self) -> None:
        self._save_timer.start()

    def _flush(self) -> None:
        store.save(self.data)

    def closeEvent(self, event) -> None:  # noqa: N802 - Qt 的命名
        self._flush()
        super().closeEvent(event)

    @property
    def ws(self) -> dict[str, Any] | None:
        for w in self.data["workspaces"]:
            if w["id"] == self.ws_id:
                return w
        return None

    @property
    def draft(self) -> dict[str, Any] | None:
        ws = self.ws
        if not ws:
            return None
        for d in ws["drafts"]:
            if d["id"] == self.draft_id:
                return d
        return None

    def touch_draft(self) -> None:
        d = self.draft
        if d:
            d["updated"] = store.now()
        self.autosave()

    # ---------- 外壳 ----------

    def _apply_accent(self, color: str) -> None:
        """整个软件换色。进哪个工作区就是哪个颜色，走错一眼看得出。"""
        if color == self._accent and self.styleSheet():
            return
        self._accent = color
        app = QApplication.instance()
        if app is not None:
            app.setStyleSheet(theme.qss(color))
            app.setWindowIcon(theme.app_icon(color))

    def _clear(self) -> None:
        for layout in (self.header_layout, self.body_layout):
            while layout.count():
                item = layout.takeAt(0)
                w = item.widget()
                if w:
                    # 先摘出视图树再排队销毁，换页时不会有旧控件残影
                    w.setParent(None)
                    w.deleteLater()

    def _page(self, width: int = PAGE_WIDTH) -> QVBoxLayout:
        """一块可滚动的内容区，内容居中、限宽，两边留白。"""
        scroll = QScrollArea()
        scroll.setWidgetResizable(True)
        scroll.setFrameShape(QFrame.Shape.NoFrame)
        scroll.setHorizontalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)

        holder = QWidget()
        outer = QHBoxLayout(holder)
        outer.setContentsMargins(theme.S5, theme.S5, theme.S5, theme.S5)

        column = QWidget()
        if width:
            column.setMaximumWidth(width)
        inner = QVBoxLayout(column)
        inner.setContentsMargins(0, 0, 0, 0)
        inner.setSpacing(theme.S3)

        outer.addStretch(1)
        outer.addWidget(column, 10)
        outer.addStretch(1)

        scroll.setWidget(holder)
        self.body_layout.addWidget(scroll, 1)
        return inner

    def _footer(self, *widgets) -> None:
        """贴在窗口底部的一条操作栏，主按钮永远在这里。"""
        bar = QFrame()
        bar.setStyleSheet(
            "QFrame { background: " + theme.SURFACE + "; border: none;"
            " border-top: 1px solid " + theme.BORDER + "; }"
        )
        layout = QHBoxLayout(bar)
        layout.setContentsMargins(theme.S5, theme.S3, theme.S5, theme.S3)
        layout.setSpacing(theme.S2)
        layout.addStretch(1)
        for w in widgets:
            layout.addWidget(w)
        self.body_layout.addWidget(bar)

    def _copy_button(self, getter, name: str) -> QPushButton:
        btn = ui.button("复制")

        def do_copy() -> None:
            QApplication.clipboard().setText(getter())
            btn.setText("已复制 ✓")
            QTimer.singleShot(1300, lambda: btn.setText("复制"))

        btn.clicked.connect(do_copy)
        btn.setToolTip("把" + name + "放进剪贴板，到官网自己粘贴")
        return btn

    def _profile_label(self, ws: dict[str, Any]) -> str:
        return ws.get("chrome_profile_label") or ws.get("chrome_profile_dir", "")

    # ---------- 第一页：工作区 ----------

    def show_home(self) -> None:
        self.ws_id = None
        self.draft_id = None
        self._apply_accent(theme.DEFAULT_ACCENT)
        self._clear()
        col = self._page()

        new_btn = ui.button("＋　新建工作区", "primary")
        new_btn.clicked.connect(self.create_workspace)

        title_col = QVBoxLayout()
        title_col.setSpacing(2)
        title_col.addWidget(ui.text("闪星者", "display"))
        title_col.addWidget(
            ui.text("整理文案 · 一键复制 · 用对应的 Chrome 个人资料打开平台官网", "muted")
        )
        col.addWidget(ui.hbox(ui.rows(title_col), new_btn, stretch_at=1))
        col.addSpacing(theme.S2)

        if not self.data["workspaces"]:
            col.addWidget(self._empty_workspaces())
        for ws in self.data["workspaces"]:
            col.addWidget(self._workspace_card(ws))

        col.addStretch(1)

    def _empty_workspaces(self) -> QWidget:
        box = ui.card(empty=True)
        layout = box.layout()
        layout.setContentsMargins(theme.S5, theme.S6, theme.S5, theme.S6)
        layout.setSpacing(theme.S2)
        layout.addWidget(ui.text("还没有工作区", "subtitle"))
        layout.addWidget(
            ui.text(
                "一个工作区 = 一个领域 + 一份 Chrome 个人资料。比如建一个「游戏」"
                "绑你的游戏号那份资料，再建一个「房地产」绑另一份。之后在哪个工作区里"
                "点开平台，就一定进对应的那个 Chrome 账号。",
                "muted",
                wrap=True,
            )
        )
        return box

    def _workspace_card(self, ws: dict[str, Any]) -> QWidget:
        color = ws.get("color", theme.DEFAULT_ACCENT)
        box = ui.card(accent=color, hoverable=True)
        layout = box.layout()

        enter = ui.button("进入", "primary")
        enter.clicked.connect(lambda: self.show_workspace(ws["id"]))
        edit = ui.button("设置", "ghost")
        edit.clicked.connect(lambda: self.edit_workspace(ws))
        delete = ui.button("删除", "danger")
        delete.clicked.connect(lambda: self.delete_workspace(ws))

        layout.addWidget(
            ui.hbox(
                ui.text(ws["name"], "title"),
                enter,
                edit,
                delete,
                stretch_at=1,
            )
        )

        ok = chrome.profile_exists(ws.get("chrome_profile_dir", ""))
        profile_chip = ui.chip(
            "Chrome　" + self._profile_label(ws) if ok else "⚠ 个人资料目录不存在",
            "plain" if ok else "danger",
        )
        layout.addWidget(
            ui.chip_row(
                profile_chip,
                ui.chip(str(len(ws["drafts"])) + " 条草稿"),
            )
        )
        if not ok:
            layout.addWidget(
                ui.text("点「设置」重新指定一份资料，在这之前不会打开任何网页。", "danger")
            )
        return box

    def create_workspace(self) -> None:
        dialog = WorkspaceDialog(self)
        if dialog.exec() != QDialog.DialogCode.Accepted:
            return
        name, color, profile_dir, profile_label = dialog.result_values()
        self.data["workspaces"].append(
            store.new_workspace(name, color, profile_dir, profile_label)
        )
        self._flush()
        self.show_home()

    def edit_workspace(self, ws: dict[str, Any]) -> None:
        dialog = WorkspaceDialog(self, ws)
        if dialog.exec() != QDialog.DialogCode.Accepted:
            return
        name, color, profile_dir, profile_label = dialog.result_values()
        ws.update(
            name=name,
            color=color,
            chrome_profile_dir=profile_dir,
            chrome_profile_label=profile_label,
        )
        self._flush()
        self.show_home()

    def delete_workspace(self, ws: dict[str, Any]) -> None:
        answer = QMessageBox.question(
            self,
            "删除工作区",
            "确定删除工作区「"
            + ws["name"]
            + "」吗？它下面的 "
            + str(len(ws["drafts"]))
            + " 条草稿和发布记录会一起删除，无法恢复。",
        )
        if answer != QMessageBox.StandardButton.Yes:
            return
        self.data["workspaces"] = [
            w for w in self.data["workspaces"] if w["id"] != ws["id"]
        ]
        self._flush()
        self.show_home()

    # ---------- 第二页：草稿与记录 ----------

    def show_workspace(self, ws_id: str) -> None:
        self.ws_id = ws_id
        self.draft_id = None
        ws = self.ws
        if ws is None:
            self.show_home()
            return
        self._apply_accent(ws.get("color", theme.DEFAULT_ACCENT))
        self._clear()

        self.header_layout.addWidget(
            ui.header(
                ws["name"],
                self._profile_label(ws),
                self._accent,
                on_back=self.show_home,
                back_text="工作区",
            )
        )
        col = self._page()

        new_btn = ui.button("＋　新建作品草稿", "primary")
        new_btn.clicked.connect(self.create_draft)
        platforms_btn = ui.button("平台入口设置", "ghost")
        platforms_btn.clicked.connect(self.edit_platforms)

        col.addWidget(
            ui.hbox(
                ui.text("作品草稿", "title"),
                platforms_btn,
                new_btn,
                stretch_at=1,
            )
        )

        if not ws["drafts"]:
            col.addWidget(self._empty_drafts())
        for draft in sorted(
            ws["drafts"], key=lambda d: d.get("updated", ""), reverse=True
        ):
            col.addWidget(self._draft_card(ws, draft))

        records = ws.setdefault("records", [])
        if records:
            col.addSpacing(theme.S3)
            col.addWidget(
                ui.hbox(
                    ui.text("发布记录", "title"),
                    ui.text("你手动记下的，软件不去平台核对", "faint"),
                    stretch_at=2,
                )
            )
            for record in sorted(
                records, key=lambda r: r.get("time", ""), reverse=True
            ):
                col.addWidget(self._record_card(record))

        col.addStretch(1)

    def _empty_drafts(self) -> QWidget:
        box = ui.card(empty=True)
        layout = box.layout()
        layout.setContentsMargins(theme.S5, theme.S6, theme.S5, theme.S6)
        layout.addWidget(ui.text("还没有草稿", "subtitle"))
        layout.addWidget(
            ui.text(
                "新建一条，把标题、简介、标签写进去，再勾选这次要发的平台。",
                "muted",
                wrap=True,
            )
        )
        return box

    def _draft_card(self, ws: dict[str, Any], draft: dict[str, Any]) -> QWidget:
        box = ui.card(hoverable=True)
        layout = box.layout()

        launch = ui.button("发布工作台", "primary")
        launch.clicked.connect(lambda: self.show_launchpad(draft["id"]))
        edit = ui.button("编辑", "ghost")
        edit.clicked.connect(lambda: self.show_draft(draft["id"]))
        delete = ui.button("删除", "danger")
        delete.clicked.connect(lambda: self.delete_draft(draft))

        layout.addWidget(
            ui.hbox(
                ui.text(draft.get("title") or "未命名草稿", "subtitle"),
                launch,
                edit,
                delete,
                stretch_at=1,
            )
        )

        total = len(draft.get("selected", []))
        done = sum(1 for v in draft.get("published", {}).values() if v)
        chips = [
            ui.chip("选了 " + str(total) + " 个平台" if total else "还没选平台"),
        ]
        if done:
            chips.append(ui.chip("已标记发布 " + str(done) + " 个", "ok"))
        chips.append(ui.chip("更新于 " + draft.get("updated", "").replace("T", " ")))
        layout.addWidget(ui.chip_row(*chips))
        return box

    def _record_card(self, record: dict[str, Any]) -> QWidget:
        box = ui.card()
        layout = box.layout()
        layout.setContentsMargins(theme.S4, theme.S3, theme.S3, theme.S3)

        delete = ui.button("删除记录", "danger")
        delete.clicked.connect(lambda: self.delete_record(record))

        layout.addWidget(
            ui.hbox(
                ui.text(record.get("title") or "无标题", "body"),
                delete,
                stretch_at=1,
            )
        )
        chips = [ui.chip(record.get("time", "").replace("T", " "))]
        chips += [ui.chip(name, "ok") for name in record.get("platforms", [])]
        layout.addWidget(ui.chip_row(*chips))
        if record.get("summary"):
            layout.addWidget(ui.text(record["summary"], "muted", wrap=True))
        return box

    def create_draft(self) -> None:
        ws = self.ws
        if ws is None:
            return
        draft = store.new_draft()
        ws["drafts"].append(draft)
        self._flush()
        self.show_draft(draft["id"])

    def delete_draft(self, draft: dict[str, Any]) -> None:
        ws = self.ws
        if ws is None:
            return
        answer = QMessageBox.question(
            self,
            "删除草稿",
            "确定删除「" + (draft.get("title") or "未命名草稿") + "」吗？无法恢复。",
        )
        if answer != QMessageBox.StandardButton.Yes:
            return
        ws["drafts"] = [d for d in ws["drafts"] if d["id"] != draft["id"]]
        self._flush()
        self.show_workspace(ws["id"])

    def delete_record(self, record: dict[str, Any]) -> None:
        ws = self.ws
        if ws is None:
            return
        answer = QMessageBox.question(
            self, "删除记录", "删除这条发布记录？作品草稿本身不受影响。"
        )
        if answer != QMessageBox.StandardButton.Yes:
            return
        ws["records"] = [r for r in ws.get("records", []) if r["id"] != record["id"]]
        self._flush()
        self.show_workspace(ws["id"])

    def edit_platforms(self) -> None:
        ws = self.ws
        if ws is None:
            return
        dialog = PlatformDialog(self, ws)
        if dialog.exec() == QDialog.DialogCode.Accepted:
            dialog.apply(ws)
            self._flush()
            # 平台可能被删掉了，草稿上"选了几个平台"的计数要跟着变。
            self.show_workspace(ws["id"])

    # ---------- 第三页：草稿编辑 ----------

    def show_draft(self, draft_id: str) -> None:
        self.draft_id = draft_id
        ws = self.ws
        draft = self.draft
        if ws is None or draft is None:
            self.show_home()
            return
        self._apply_accent(ws.get("color", theme.DEFAULT_ACCENT))
        self._clear()

        self.header_layout.addWidget(
            ui.header(
                ws["name"],
                self._profile_label(ws),
                self._accent,
                on_back=lambda: self.show_workspace(ws["id"]),
                back_text="草稿",
            )
        )
        col = self._page(820)

        col.addWidget(
            ui.hbox(
                ui.text("编辑作品", "title"),
                ui.text("改动自动保存", "faint"),
                stretch_at=2,
            )
        )

        col.addWidget(self._general_card(draft))
        col.addWidget(self._platform_card(ws, draft))
        col.addWidget(self._override_card())
        col.addStretch(1)

        go = ui.button("进入发布工作台　→", "primary")
        go.clicked.connect(lambda: self.show_launchpad(draft_id))
        self._footer(go)

        self._refresh_override_box()

    def _general_card(self, draft: dict[str, Any]) -> QWidget:
        box = ui.card()
        layout = box.layout()
        layout.setSpacing(theme.S2)
        layout.addWidget(ui.text("通用文案", "subtitle"))
        layout.addWidget(ui.text("各平台共用的版本", "faint"))

        title_edit = QLineEdit(draft.get("title", ""))
        title_edit.setPlaceholderText("给这条作品起个标题")
        title_edit.textChanged.connect(
            lambda t: (draft.__setitem__("title", t), self.touch_draft())
        )
        layout.addWidget(ui.field_label("标题"))
        layout.addWidget(title_edit)

        summary_edit = QPlainTextEdit(draft.get("summary", ""))
        summary_edit.setPlaceholderText("简介")
        summary_edit.setMinimumHeight(140)
        summary_edit.textChanged.connect(
            lambda: (
                draft.__setitem__("summary", summary_edit.toPlainText()),
                self.touch_draft(),
            )
        )
        layout.addWidget(ui.field_label("简介"))
        layout.addWidget(summary_edit)

        tags_edit = QLineEdit(draft.get("tags", ""))
        tags_edit.setPlaceholderText("#游戏 #实况")
        tags_edit.textChanged.connect(
            lambda t: (draft.__setitem__("tags", t), self.touch_draft())
        )
        layout.addWidget(ui.field_label("标签"))
        layout.addWidget(tags_edit)
        return box

    def _platform_card(self, ws: dict[str, Any], draft: dict[str, Any]) -> QWidget:
        box = ui.card()
        layout = box.layout()
        layout.addWidget(ui.text("这次发布到", "subtitle"))
        platforms = ws.setdefault("platforms", [])
        layout.addWidget(
            ui.text(
                "单击选中，再点取消　·　双击改名　·　右键可改网址或删除"
                if platforms
                else "还没有发布平台。点下面的按钮，从列表里挑一个建出来。",
                "faint",
            )
        )

        selected: list[str] = draft.setdefault("selected", [])

        def flip(checked: bool, pid: str) -> None:
            if checked and pid not in selected:
                selected.append(pid)
            elif not checked and pid in selected:
                selected.remove(pid)
            self.touch_draft()
            self._refresh_override_box()

        add_btn = ui.button("＋　新建发布平台", "ghost")
        add_btn.setToolTip("从常见平台里挑一个，或者自定义一个")
        add_btn.clicked.connect(lambda: self._open_picker(add_btn, draft))

        # 按建的先后排。平台数量不固定，一行排不下要能换行，否则多出来的
        # 会被挤出可视区。
        chips: list[QWidget] = []
        for p in platforms:
            btn = ui.PlatformChip(
                p["name"],
                p["id"] in selected,
                on_rename=lambda b, pid=p["id"]: self.rename_platform(b, pid),
                on_menu=lambda b, pos, pid=p["id"]: self._platform_menu(b, pos, pid),
            )
            btn.toggled.connect(lambda checked, pid=p["id"]: flip(checked, pid))
            chips.append(btn)
        chips.append(add_btn)
        layout.addWidget(ui.flow(*chips))
        return box

    def _platform_by_id(self, pid: str) -> dict[str, Any] | None:
        ws = self.ws
        for p in (ws or {}).get("platforms", []):
            if p["id"] == pid:
                return p
        return None

    def _open_picker(self, anchor: QWidget, draft: dict[str, Any]) -> None:
        picker = PlatformPicker(
            self,
            on_pick=lambda kind: self.add_platform(draft, kind),
            on_custom=lambda: self.add_custom_platform(draft),
        )
        picker.popup_below(anchor)

    def _adopt_new_platform(self, draft: dict[str, Any], platform: dict[str, Any]) -> None:
        """新建的平台直接勾上——会去建它，多半就是这次要用。"""
        draft.setdefault("selected", []).append(platform["id"])
        self.touch_draft()
        self._flush()
        self.show_draft(draft["id"])

    def add_platform(self, draft: dict[str, Any], kind: str) -> None:
        ws = self.ws
        if ws is None:
            return
        self._adopt_new_platform(draft, store.add_platform(ws, kind))

    def add_custom_platform(self, draft: dict[str, Any]) -> None:
        ws = self.ws
        if ws is None:
            return
        dialog = CustomPlatformDialog(self)
        if dialog.exec() != QDialog.DialogCode.Accepted:
            return
        name, url = dialog.values()
        self._adopt_new_platform(draft, store.add_custom_platform(ws, name, url))

    def rename_platform(self, chip: QWidget, pid: str) -> None:
        """双击平台按钮改名，比如把 YouTube 改成「YouTube 中文」。"""
        ws = self.ws
        platform = self._platform_by_id(pid)
        if ws is None or platform is None:
            return
        name, ok = QInputDialog.getText(
            self, "平台改名", "按钮上显示的名字：", text=platform.get("name", "")
        )
        if not ok or not store.rename_platform(ws, pid, name):
            return
        chip.setText(platform["name"])
        self._flush()
        self._refresh_override_box()

    def _platform_menu(self, chip: QWidget, pos: QPoint, pid: str) -> None:
        ws = self.ws
        draft = self.draft
        platform = self._platform_by_id(pid)
        if ws is None or draft is None or platform is None:
            return
        menu = QMenu(self)
        rename = menu.addAction("改名…")
        edit = menu.addAction("修改名称和入口网址…")
        menu.addSeparator()
        delete = menu.addAction("删除这个平台")
        chosen = menu.exec(pos)

        if chosen is rename:
            self.rename_platform(chip, pid)
        elif chosen is edit:
            dialog = CustomPlatformDialog(self, platform.get("name", ""), platform.get("url", ""))
            if dialog.exec() == QDialog.DialogCode.Accepted:
                name, url = dialog.values()
                store.rename_platform(ws, pid, name)
                platform["url"] = url
                self._flush()
                self.show_draft(draft["id"])
        elif chosen is delete:
            answer = QMessageBox.question(
                self,
                "删除平台",
                "删除「" + platform.get("name", "") + "」？所有草稿里对它的勾选和"
                "单独写的文案会一起去掉，发布记录不受影响。",
            )
            if answer == QMessageBox.StandardButton.Yes:
                store.remove_platform(ws, pid)
                self._flush()
                self.show_draft(draft["id"])

    def _override_card(self) -> QWidget:
        box = ui.card()
        layout = box.layout()
        layout.addWidget(ui.text("分平台文案", "subtitle"))
        layout.addWidget(
            ui.text("留空就用上面的通用版。只有要写得不一样的平台才填。", "faint")
        )

        self.override_box = QComboBox()
        self.override_box.currentIndexChanged.connect(self._load_override)
        layout.addWidget(self.override_box)

        self.ov_title = QLineEdit()
        self.ov_title.setPlaceholderText("这个平台专用的标题")
        self.ov_summary = QPlainTextEdit()
        self.ov_summary.setPlaceholderText("这个平台专用的简介")
        self.ov_summary.setMinimumHeight(110)
        self.ov_tags = QLineEdit()
        self.ov_tags.setPlaceholderText("这个平台专用的标签")
        for w in (self.ov_title, self.ov_summary, self.ov_tags):
            layout.addWidget(w)
        self.ov_title.textChanged.connect(self._save_override)
        self.ov_summary.textChanged.connect(self._save_override)
        self.ov_tags.textChanged.connect(self._save_override)

        self.override_hint = ui.text("", "faint")
        layout.addWidget(self.override_hint)
        return box

    def _refresh_override_box(self) -> None:
        ws = self.ws
        draft = self.draft
        if ws is None or draft is None or not hasattr(self, "override_box"):
            return
        current = self.override_box.currentData()
        self.override_box.blockSignals(True)
        self.override_box.clear()
        for p in ws["platforms"]:
            if p["id"] in draft.get("selected", []):
                self.override_box.addItem(p["name"], p["id"])
        if current:
            idx = self.override_box.findData(current)
            if idx >= 0:
                self.override_box.setCurrentIndex(idx)
        self.override_box.blockSignals(False)

        enabled = self.override_box.count() > 0
        for w in (self.override_box, self.ov_title, self.ov_summary, self.ov_tags):
            w.setEnabled(enabled)
        self.override_hint.setText(
            "" if enabled else "先在上面选中至少一个平台，这里才能填。"
        )
        self._load_override()

    def _load_override(self) -> None:
        draft = self.draft
        if draft is None or not hasattr(self, "ov_title"):
            return
        pid = self.override_box.currentData()
        data = (draft.get("overrides", {}).get(pid) or {}) if pid else {}
        for widget, key in ((self.ov_title, "title"), (self.ov_tags, "tags")):
            widget.blockSignals(True)
            widget.setText(data.get(key, ""))
            widget.blockSignals(False)
        self.ov_summary.blockSignals(True)
        self.ov_summary.setPlainText(data.get("summary", ""))
        self.ov_summary.blockSignals(False)

    def _save_override(self) -> None:
        draft = self.draft
        if draft is None or not hasattr(self, "ov_title"):
            return
        pid = self.override_box.currentData()
        if not pid:
            return
        entry = {
            "title": self.ov_title.text(),
            "summary": self.ov_summary.toPlainText(),
            "tags": self.ov_tags.text(),
        }
        overrides = draft.setdefault("overrides", {})
        if any(entry.values()):
            overrides[pid] = entry
        else:
            overrides.pop(pid, None)
        self.touch_draft()

    # ---------- 第四页：发布工作台 ----------

    def show_launchpad(self, draft_id: str) -> None:
        self.draft_id = draft_id
        ws = self.ws
        draft = self.draft
        if ws is None or draft is None:
            self.show_home()
            return
        selected = [
            p for p in ws["platforms"] if p["id"] in draft.get("selected", [])
        ]
        if not selected:
            QMessageBox.information(
                self, "还没选平台", "请先在草稿里选中这次要发布的平台。"
            )
            self.show_draft(draft_id)
            return
        if self.launch_platform not in {p["id"] for p in selected}:
            self.launch_platform = selected[0]["id"]

        self._apply_accent(ws.get("color", theme.DEFAULT_ACCENT))
        self._clear()

        self.header_layout.addWidget(
            ui.header(
                ws["name"],
                self._profile_label(ws),
                self._accent,
                on_back=lambda: self.show_draft(draft_id),
                back_text="编辑",
            )
        )

        columns = QHBoxLayout()
        columns.setContentsMargins(theme.S5, theme.S5, theme.S5, theme.S3)
        columns.setSpacing(theme.S4)
        columns.addWidget(self._launch_left(draft, selected), 5)
        columns.addWidget(self._launch_right(ws, draft, selected), 4)
        self.body_layout.addWidget(ui.rows(columns), 1)

        done = ui.button("✓　本次发布完成，记录并返回", "primary")
        done.clicked.connect(lambda: self.finish_publishing(draft, selected))
        self._footer(done)

    def _launch_left(self, draft, selected) -> QWidget:
        panel = QWidget()
        col = QVBoxLayout(panel)
        col.setContentsMargins(0, 0, 0, 0)
        col.setSpacing(theme.S3)

        has_override = bool(draft.get("overrides", {}).get(self.launch_platform))
        col.addWidget(
            ui.hbox(
                ui.text("文案", "title"),
                ui.chip(
                    "这个平台有专用文案" if has_override else "用的是通用文案",
                    "accent" if has_override else "plain",
                ),
                stretch_at=2,
            )
        )

        # 看哪个平台的文案，在这里切。右边那列只管"打开"和"标记"，
        # 两件事分开，免得同一张卡片上有两个都想让你点的按钮。
        chips = []
        for p in selected:
            chip_btn = ui.toggle(p["name"], "toggle", p["id"] == self.launch_platform)
            chip_btn.clicked.connect(
                lambda _=False, pid=p["id"]: self._pick_platform(pid)
            )
            chips.append(chip_btn)
        col.addWidget(ui.flow(*chips))

        def text_of(field: str) -> str:
            return store.draft_text(draft, self.launch_platform, field)

        for label_text, field, tall in (
            ("标题", "title", False),
            ("简介", "summary", True),
            ("标签", "tags", False),
        ):
            box = ui.card()
            layout = box.layout()
            layout.addWidget(
                ui.hbox(
                    ui.field_label(label_text),
                    self._copy_button(lambda f=field: text_of(f), label_text),
                    stretch_at=1,
                )
            )
            view = QPlainTextEdit(text_of(field))
            view.setReadOnly(True)
            if tall:
                view.setMinimumHeight(170)
                view.setMaximumHeight(300)
            else:
                view.setFixedHeight(46)
                view.setVerticalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
            if not text_of(field):
                view.setPlaceholderText("（这一项是空的）")
            layout.addWidget(view)
            col.addWidget(box)

        col.addStretch(1)
        return panel

    def _launch_right(self, ws, draft, selected) -> QWidget:
        panel = QWidget()
        col = QVBoxLayout(panel)
        col.setContentsMargins(0, 0, 0, 0)
        col.setSpacing(theme.S2)

        col.addWidget(ui.text("平台入口", "title"))
        col.addWidget(
            ui.text(
                "都会在　" + self._profile_label(ws) + "　这份 Chrome 个人资料里打开",
                "muted",
                wrap=True,
            )
        )

        published = draft.setdefault("published", {})
        for p in selected:
            col.addWidget(self._platform_entry(ws, draft, p, published))

        note = ui.card()
        note.layout().addWidget(
            ui.text(
                "打开网页后先核对右上角的头像和账号名，确认是这个工作区对应的账号。"
                "「已发布」是你自己的标记，软件不去平台检测，也不判断发布是否成功。",
                "muted",
                wrap=True,
            )
        )
        col.addWidget(note)
        col.addStretch(1)

        wrapper = QScrollArea()
        wrapper.setWidgetResizable(True)
        wrapper.setFrameShape(QFrame.Shape.NoFrame)
        wrapper.setHorizontalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        wrapper.setWidget(panel)
        return wrapper

    def _platform_entry(self, ws, draft, platform, published) -> QWidget:
        active = platform["id"] == self.launch_platform
        box = ui.card(accent=self._accent if active else "", hoverable=True)
        layout = box.layout()

        domain = platform.get("url", "").split("//")[-1].strip("/")
        name_col = QVBoxLayout()
        name_col.setSpacing(1)
        name_col.addWidget(ui.text(platform["name"], "subtitle"))
        name_col.addWidget(ui.text(domain or "还没设置网址", "faint"))

        open_btn = ui.button("在 Chrome 中打开", "primary")
        open_btn.clicked.connect(lambda: self._open_platform(ws, platform))

        mark = ui.toggle(
            "✓ 已发布" if published.get(platform["id"]) else "标记已发布",
            "mark",
            bool(published.get(platform["id"])),
        )

        def flip(checked: bool, pid: str = platform["id"], btn=mark) -> None:
            published[pid] = checked
            btn.setText("✓ 已发布" if checked else "标记已发布")
            self.touch_draft()

        mark.toggled.connect(flip)

        # 挤成一行。五个平台各占两行的话，右边这列就要出滚动条了。
        layout.setContentsMargins(theme.S4, theme.S2, theme.S3, theme.S2)
        layout.addWidget(ui.hbox(ui.rows(name_col), mark, open_btn, stretch_at=1))
        return box

    def _pick_platform(self, pid: str) -> None:
        self.launch_platform = pid
        if self.draft_id:
            self.show_launchpad(self.draft_id)

    def _open_platform(self, ws, platform) -> None:
        self.launch_platform = platform["id"]
        url = platform.get("url", "").strip()
        if not url:
            QMessageBox.warning(
                self, "没有网址", "「" + platform["name"] + "」还没有设置入口网址。"
            )
            return
        try:
            chrome.open_url(ws.get("chrome_profile_dir", ""), url)
        except chrome.ChromeError as exc:
            QMessageBox.critical(self, "无法打开", str(exc))
            return
        if self.draft_id:
            self.show_launchpad(self.draft_id)

    def finish_publishing(self, draft, selected) -> None:
        """把本次发布记下来，然后回到草稿列表。

        记录只存时间、平台、标题和简介第一句——这些都是你自己填的内容，
        软件不会去平台核对任何东西。
        """
        ws = self.ws
        if ws is None:
            return
        published = draft.get("published", {})
        names = [p["name"] for p in selected if published.get(p["id"])]
        if not names:
            answer = QMessageBox.question(
                self,
                "还没标记",
                "还没有标记任何平台为「已发布」。仍然要记下这次发布吗？",
            )
            if answer != QMessageBox.StandardButton.Yes:
                return
        ws.setdefault("records", []).append(
            store.new_record(draft.get("title", ""), draft.get("summary", ""), names)
        )
        self._flush()
        self.show_workspace(ws["id"])


def selftest() -> int:
    """打包后用来确认 exe 真的能起来，而不是双击了没反应。

    只建窗口、渲染一帧、检查图标和几个关键部件，不写任何数据文件。
    """
    # 打包后是无控制台程序，输出被重定向到文件，默认按系统 ANSI 编码写，
    # 中文会直接抛 UnicodeEncodeError，自检就"失败"在一句 print 上。
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")

    app = QApplication(sys.argv)
    app.setApplicationName("闪星者")

    icon = theme.app_icon()
    if icon.isNull():
        print("自检失败：图标没打进来")
        return 1

    window = MainWindow()
    window.resize(1200, 800)
    window.show()
    app.processEvents()

    if window.windowTitle() != "闪星者":
        print("自检失败：窗口标题是", window.windowTitle())
        return 1
    if chrome.find_chrome() is None:
        print("提醒：这台机器上没找到 chrome.exe，程序能开但打不开平台网页")

    print("自检通过：窗口能建、图标在、数据能读（工作区 %d 个）"
          % len(window.data["workspaces"]))
    return 0


def main() -> int:
    if "--selftest" in sys.argv[1:]:
        return selftest()

    app = QApplication(sys.argv)
    app.setApplicationName("闪星者")
    app.setWindowIcon(theme.app_icon())

    # 必须在建窗口之前拦住。两个实例各存一份数据在内存里，谁后保存谁覆盖
    # 对方——删掉的草稿会自己回来，刚加的平台会凭空消失，还没有任何提示。
    if not store.acquire_single_instance():
        QMessageBox.information(
            None,
            "闪星者已经在运行",
            "已经有一个闪星者开着了，去任务栏找一下。\n\n"
            "同时开两个的话，两边的改动会互相覆盖，所以这里挡住了。",
        )
        return 0

    window = MainWindow()
    window.show()
    return app.exec()


if __name__ == "__main__":
    raise SystemExit(main())
