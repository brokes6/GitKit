---
target: GitKit 分支泳道工作区
total_score: 25
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 3
target_identity: "file:/Users/apple/Project/GitKit/src/lanes/LanesWorkspace.tsx"
target_fingerprint: "sha256:f94edaa41c5dfa3c8d9980f13cd9be2e9faacc6dc42c73b755677ad36ab6c0a7"
target_path: /Users/apple/Project/GitKit/src/lanes/LanesWorkspace.tsx
timestamp: 2026-11-30T18-09-15Z
slug: src-lanes-lanesworkspace-tsx
---
# GitKit 分支泳道工作区 · 设计评审

## 设计健康分（Nielsen 10 项）

| # | 启发式 | 分 | 关键问题 |
|---|---|---|---|
| 1 | 系统状态可见 | 3 | ahead/behind、改动数、推送徽标都在；但"当前分支"只靠 10.5px 的「当前」小标签 |
| 2 | 贴近真实世界 | 3 | 分出/落后语言贴 Git；点提交弹窗先展示分支、后展示提交，主次颠倒 |
| 3 | 用户控制 | 2 | Esc/关闭可用；切换、建分支无撤销 |
| 4 | 一致性 | 2 | 17 种字号、8 种字重（含 520/550/650/680）、17 种圆角；头部相对时间 vs 行内绝对日期 |
| 5 | 防错 | 3 | 新建分支预告"不会切换当前分支"、拖拽目标有落点说明 |
| 6 | 识别优于回忆 | 2 | 泳道操作是无文字图标；提交行单击/双击行为不同，只靠 title 说明 |
| 7 | 灵活高效 | 1 | 只有 ⌘F；无 ⌘K、无菜单快捷键提示、无 j/k、⌘1-9 |
| 8 | 美学与极简 | 3 | 干净克制，但卡片头部三行元信息 + 胶囊与卡片重复分支名 |
| 9 | 错误恢复 | 3 | 原样输出错误文本 + 重试，可用但不友好 |
| 10 | 帮助 | 3 | tooltip 充分；泳道心智模型和拖拽建 MR 没有引导 |
| **合计** | | **25/40** | **Acceptable** |

## 设计特异性结论
概念是原创的（分支即泳道、分出点、落后提示、拖分支建 MR、dock 当主干），渲染却是通用暗色仪表盘：四张同样的灰卡（lanes.css:127-131 边框 7%、表面 3%），分支身份只落在一个 7px 圆点上；branchColors.ts:38 饱和度 0.34-0.52、亮度钉死 0.22，导致所有分支看起来都是同一种青灰；轨道线 1px × 40% 透明度。最有表现力的像素动效背景被不透明卡片盖住，只在 13px 缝隙里露出。另有三套颜色体系并存（theme.css 的 shadcn 残留、App 六套主题 inline style、--lk-*）。

检测器：CLI 2 条 layout-transition（lanes.css:337、App.tsx:2931）；页面内 36 条：undersized-ui-text 29（10.5px .lk-tag、8px 头像缩写）、layout-transition 4、ai-color-palette 3（demo 默认青色 accent，正式版是暖陶土色）、low-contrast 1（.lk-round-badge 白字on #35b8a7 = 2.5:1，lanes.css:301）、dark-glow 1（检测器自身高亮色，误报）。

## 优点
1. Dock（lanes.css:263-317）：分段 label/value、反白主按钮「新建分支 →」，有 Arc/Raycast 气质。
2. Git 语义 UI 化：分出 footer（mono hash + 落后徽标）、合并流程点、琥珀虚线工作区卡片。
3. 动效克制且统一：--lk-ease、泳道进出场、reduced-motion 全局处理、像素场 20fps 节流。

## 优先问题
- [P1] 泳道没有身份：分支色饱和度过低且亮度统一，当前泳道无框（lanes.css:135）。修：OKLCH 固定 L（暗 0.72 / 亮 0.55）、C 0.12-0.16、色相拉开；卡片头部 9% 分支色渐变；轨道 1.5px 实色 0.8；当前泳道 2px 分支色内描边或抬升阴影。
- [P1] 层级扁平：卡片头部三行元信息、胶囊与卡片头重复分支名、短列表下 40% 空白、每行相同日期。修：去掉一处重复名；元信息合并为一行；行内加 7 位 mono 短 hash，同日期折叠为分组标题。
- [P2] 字号/字重/圆角无体系：建立 11/12/13/15 四级字号、450/550/650 三级字重、6/10/14/22/pill 五级圆角；计数用 tabular-nums；头像缩写至少 9px。
- [P2] 浅色模式与对比度：浅色卡片 vs 背景 1.06:1；muted #93939a on #efeeeb 2.63:1；暗色 muted 3.75:1。修：浅色卡片用 #fff + 阴影；浅 muted #74747b、暗 muted #85858c；round badge 改深色字或加深底。
- [P1·待确认] 焦点环全局移除（lanes.css:47-55，注释表明是有意为之）：:focus-visible 本就不会对鼠标用户显示，建议恢复 2px accent 描边，列表行用 inset 环。

## 用户画像红旗
- Alex（重度用户）：无 ⌘K/快捷键；泳道右键菜单只有 2-3 项，无复制 hash、rebase、cherry-pick、删除；看 diff 要双击进抽屉；行内无 hash。
- Sam（无障碍）：焦点环被移除；10-11px 低对比文字；提交行 Enter 只开预览；状态部分仅靠颜色。

## 次要观察
- 44px 标题栏只显示居中仓库名，可放面包屑/同步状态或并入 dock。
- 泳道间虚线连线很淡且穿过提交文字：要么用分支色加粗，要么只在 hover 时出现。
- .lk-input:focus 边框与常态相同（lanes.css:258）。
- 创建弹窗打开时 dock 主按钮变暗，像禁用。
- 工作区溢出行"+1"含义不明，改为"还有 1 个文件"。
- App.tsx 中 62 处 0.5px 边框在 1x 屏渲染不一致。

## 值得思考的问题
1. 把文字全部去掉，用户还能分辨哪条是 main、哪条是当前、哪条落后吗？
2. 六套配色 vs 一个 7px 分支色圆点：品牌到底是主题，还是分支？
3. 背景动效是全应用最"有设计"的东西，却被盖住 95%：这份能量是否该进入泳道本身（轨道、合并瞬间、推送成功）？
4. 一天里最该"爽"的那一秒（合并完成、MR 创建）现在只有一个 toast。
