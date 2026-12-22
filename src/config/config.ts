/**
 * 弹珠堂 · 全部数值的单一来源（Single Source of Truth）
 *
 * 概率/结算/模拟脚本（scripts/simulate.ts）共用本文件。
 * 调难度只改这里，不改逻辑代码。
 *
 * 三张核心概率表：
 * - W1 mult.weights            倍数加权随机
 * - W2 lanes.weights           每条轨道独立落球权重
 * - W3 lanes.litPatternByMult  每档倍数亮灯轨道分布
 */

export interface CardDef {
  id: string
  name: string
  /** base=积分卡(分值) sustain=续航卡(兑弹珠) lucky/epic/legend=高价值积分卡 */
  type: 'base' | 'sustain' | 'lucky' | 'epic' | 'legend'
  points: number
  /** 续航卡可直接兑换的弹珠数 */
  redeemBalls: number
  rarity: 'N' | 'R' | 'SR' | 'SSR'
  weight: number
}

export const CONFIG = {
  /** 设计基准：钉板逻辑坐标宽 375（Canvas 用逻辑坐标，dpr 由渲染层处理） */
  board: {
    width: 375,
    height: 560,
    laneCount: 12
  },

  /** 投注：下限 5 颗起投，加注步长/上限 */
  bet: {
    min: 5,
    step: 5,
    max: 50,
    default: 5,
    /** 亮灯后的加注窗口（ms） */
    windowMs: 6000
  },

  /** 倍数抽取：五档 + W1 权重表 */
  mult: {
    levels: [2, 4, 6, 8, 10] as const,
    /** W1：2×:40 4×:28 6×:18 8×:9 10×:5 */
    weights: [40, 28, 18, 9, 5],
    /** ROLL_MULT 相位动画时长（ms） */
    rollAnimMs: 1450
  },

  /** 落道与亮灯 */
  lanes: {
    /** W2：每条轨道独立落球权重（无引导自然分布回填） */
    weights: [7, 10, 8, 7, 6, 8, 8, 8, 7, 11, 16, 12],
    /** W3：各档倍数亮灯位（lane 索引 0..11） */
    litPatternByMult: {
      2: [2, 4, 7, 10],
      4: [3, 6, 9],
      6: [4, 9],
      8: [1],
      10: [8]
    } as Record<number, number[]>,
    /** 蓄力对落点的最大偏移幅度（对称、小幅） */
    powerBiasMax: 0.12
  },

  /** 出卡（弹珠模式）：每满 30 颗出 1 张，单局封顶 5 张 */
  card: {
    perCard: 30,
    maxCardsPerRound: 5,
    /** 卡片模式命中倍率 */
    cardModeRateBoost: 3,
    /** 卡片模式命中后抽 1..maxDraw 张 */
    cardModeMaxDraw: 3
  },

  /** 卡池（卡片模式抽卡 + 集卡线） */
  cardPool: [
    { id: 'base', name: '铜章积分卡', type: 'base', points: 1, redeemBalls: 0, rarity: 'N', weight: 70 },
    { id: 'sustain', name: '续航补给卡', type: 'sustain', points: 0, redeemBalls: 20, rarity: 'N', weight: 12 },
    { id: 'lucky', name: '四叶幸运卡', type: 'lucky', points: 3, redeemBalls: 0, rarity: 'R', weight: 10 },
    { id: 'epic', name: '鎏金稀有卡', type: 'epic', points: 10, redeemBalls: 0, rarity: 'SR', weight: 6 },
    { id: 'legend', name: '御守锦鲤卡', type: 'legend', points: 50, redeemBalls: 0, rarity: 'SSR', weight: 2 }
  ] as CardDef[],

  /** 新玩家初始弹珠 */
  wallet: {
    initialBalls: 100
  },

  /** 物理（表现层，不影响落点概率） */
  physics: {
    fixedDt: 1 / 120,
    maxSubSteps: 4,
    gravity: 900,
    pegRestitution: 0.52,
    wallRestitution: 0.35,
    jitter: 0.04,
    guideK: 26,
    guideDamp: 5.5
  },

  /** 特殊机关：黄金弹性蘑菇钉 */
  bumpers: {
    restitution: 0.75,
    rewardBalls: 1,
    radius: 6
  },

  /** 连击与狂热 (Fever) */
  combo: {
    feverThreshold: 3,
    bonusPerCombo: 0.05
  },

  /** 每日任务与成就定义 */
  missions: [
    { id: 'daily_login', name: '每日报到', desc: '进入弹珠堂签到打卡', target: 1, rewardBalls: 30, rewardPoints: 5 },
    { id: 'daily_bet', name: '小试身手', desc: '今日累计投珠 20 颗', target: 20, rewardBalls: 25, rewardPoints: 5 },
    { id: 'daily_win', name: '百步穿杨', desc: '今日累计中奖 3 次', target: 3, rewardBalls: 40, rewardPoints: 10 }
  ],

  achievements: [
    { id: 'first_win', name: '首开得胜', desc: '赢得任意一局弹珠奖励', target: 1, rewardBalls: 50, rewardPoints: 10 },
    { id: 'high_roller', name: '豪掷千金', desc: '单局加注达到 50 颗封顶', target: 50, rewardBalls: 60, rewardPoints: 15 },
    { id: 'big_jackpot', name: '超级大奖', desc: '单局中奖获得超过 100 颗弹珠', target: 100, rewardBalls: 100, rewardPoints: 30 },
    { id: 'fever_master', name: '连胜狂徒', desc: '达成 3 连胜进入 FEVER 狂热状态', target: 3, rewardBalls: 80, rewardPoints: 25 },
    { id: 'koi_blessing', name: '锦鲤降世', desc: '抽中最高稀有度 SSR 御守锦鲤卡', target: 1, rewardBalls: 200, rewardPoints: 100 }
  ],

  /** 救济金机制 */
  rescue: {
    minBallsTrigger: 5,
    ballsGiven: 100,
    dailyLimit: 3
  },

  /** 积分商城（保留原有皮肤 ID 兼容旧存档） */
  shop: {
    skins: [
      { id: 'default', name: '镜面精钢', price: 0, color: '#e2e9f0', glow: '#7b8fa3' },
      { id: 'gold', name: '皇家鎏金', price: 60, color: '#f8d97c', glow: '#c88a1e' },
      { id: 'neon', name: '赤焰琉璃', price: 120, color: '#ff8a7a', glow: '#d93829' },
      { id: 'void', name: '翡冷翠玉', price: 180, color: '#7ef2cb', glow: '#1a8f6c' }
    ],
    packs: [
      { id: 'pack_100', name: '百珠补给箱', balls: 100, costPoints: 20 },
      { id: 'pack_300', name: '豪华弹珠包', balls: 300, costPoints: 50 }
    ]
  },

  /** 目标基础 RTP */
  targetRTP: 0.83
} as const

export type GameConfig = typeof CONFIG
