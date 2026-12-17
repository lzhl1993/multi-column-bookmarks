# GitHub 仓库信息（发布用）

## 仓库名
- 主推：`multi-column-bookmarks`
- 备选：`bookmark-columns`

## About 简介（英文，适合 GitHub 简介栏）
Multi-column bookmark panel for Chrome/Edge. Full-height columns that expand horizontally, folder tree sidebar, breadcrumb navigation, live sync with native bookmarks, import/export. 多列书签管理扩展。

## 简短描述（中文）
把浏览器书签以多列并排展示的 Chrome/Edge 扩展，支持文件夹树、面包屑、实时同步和导入导出，可当作网址导航首页。

## Topics
`chrome-extension` `edge-extension` `bookmarks` `bookmark-manager` `browser-extension` `productivity` `manifest-v3` `javascript` `startpage` `navigation`

## 仓库设置建议
- Visibility: Public
- License: MIT（已包含 LICENSE 文件，GitHub 会自动识别）
- Releases: 创建 `v1.0.0` Release，上传 `bookmark-columns-1.0.0.zip`
- 关闭 Wiki / Projects 等不需要的功能即可

## 发布后更新 README 的仓库地址
把下面一段加到 README 顶部（替换 `<your-github-username>`）：

```markdown
> 仓库地址：https://github.com/<your-github-username>/multi-column-bookmarks
> 下载最新版本：[Releases](https://github.com/<your-github-username>/multi-column-bookmarks/releases)
```

## 推送命令（先在 GitHub 网页创建空仓库，不要勾选 README/.gitignore/LICENSE）

```bash
cd /home/lzhl/bookmark-columns
git remote add origin https://github.com/<your-github-username>/multi-column-bookmarks.git
git branch -M main
git push -u origin main
git push origin v1.0.0
```

推送 tag 后，GitHub Actions 会自动打包 zip 并创建 Release。
