"""打包用的入口。

必须用绝对导入：PyInstaller 把入口脚本当顶层脚本分析，
`from .app import main` 这种相对导入它追不进去，结果是 PySide6
一个字节都不会被收进安装包，打出来的 exe 双击没反应。
"""

from starflare.app import main

raise SystemExit(main())
