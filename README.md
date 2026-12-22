# 弹珠堂 · PINBALL HALL

复古机械立式弹珠礼品机的纯 Web 数字复刻，在线访问：**https://abc12354a.github.io/pinball/**

> **核心设计：概率主导、物理表现** —— 落点在发射瞬间由概率表（W1/W2/W3）抽出，120Hz 钉板物理负责真实弹跳手感并在末段渐进引导至目标轨道，与实体机体验一致。

## 技术架构（V3 Web-First 重构）

- **框架**：Vite 6 + React 19 + TypeScript 5 + Vanilla CSS（零 Taro / 小程序适配层负担）
- **渲染与物理**：原生 HTML5 Canvas 2D（昭和摩登黄铜与翠黑漆面机台审美）+ 120Hz 固定步长 `PlinkoWorld` + 对象池粒子/震屏/喷珠瀑布
- **音频**：纯 Web Audio API 实时机械合成音效 + 移动端 `navigator.vibrate` 触感反馈
- **交互**：支持鼠标/触摸拖拽机械弹簧拉杆、长按画布蓄力，以及桌面快捷键（`1`–`4` 投珠、`Enter` 开始、`Space` 蓄力发射）
- **测试与发布**：Vitest 单元测试 + 10 万局蒙特卡洛 RTP 验证 + GitHub Actions 自动部署至 GitHub Pages

## 玩法规则

- **一局流程**：投珠（5 颗起投，单局上限 50 颗）→ 点击【开始摇倍】摇出 2×/4×/6×/8×/10× 并点亮对应红灯轨道 → 6 秒加注窗口（可追投或直接拉杆）→ 拉杆蓄力发射 → 落道结算
- **双模式**：
  - **弹珠模式**：落入亮灯轨道返还 `投注 × 倍数` 颗弹珠，单次退珠每满 30 颗可计出卡
  - **卡片模式**：命中率提升至 3 倍，命中后直接抽取 1～3 张图鉴卡片（含可兑换 20 珠的续航卡与 SSR 御守锦鲤卡）
- **黄金蘑菇钉与 FEVER**：盘面中段设有 2 颗黄金弹跳钉（撞击即送 +1 珠）；连续中奖触发 COMBO 收益加成，3 连胜激活 FEVER 狂热状态并额外多亮 1 盏灯

## 本地开发与验证

```bash
npm install        # 安装依赖
npm run dev        # 启动 Vite 本地开发服务器
npm test           # 运行 Vitest 单元测试（状态机 / 概率 / 物理）
npm run sim        # 10 万局蒙特卡洛 RTP 与分布一致性验证
npm run dist       # 无引导自然落道分布测量
npm run build      # TypeScript 校验 + 生产构建（输出至 dist/）
```

## 目录结构

```
src/
  config/config.ts         # 全部数值单一来源（W1/W2/W3、投注、卡池、商城、任务）
  game/
    core/                  # 纯逻辑状态机 / 概率核心(lottery) / 可控 RNG
    physics/world.ts       # PlinkoWorld 120Hz 钉板物理 + 末段引导
    render/                # 盘面布局 / 黄铜漆面 Canvas 渲染器 / 对象池特效
    GameEngine.ts          # 原生 Canvas 粘合层（ResizeObserver + 主循环）
  audio/soundManager.ts    # 纯 Web Audio 机械音效合成器
  store/                   # 钱包纯逻辑 / localStorage 持久化 / React Store
  components/              # 顶部标牌、机械弹簧拉杆、操作台与弹窗体系
  styles/                  # 设计系统 tokens + 响应式桌面/移动端样式
scripts/
  simulate.ts              # 蒙特卡洛 RTP 验证
  natural-dist.ts          # 自然落道分布测量
```
