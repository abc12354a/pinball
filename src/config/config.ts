/**
 * 弹珠堂 · 全部数值的单一来源（Single Source of Truth）
 *
 * 概率/结算/模拟脚本（scripts/simulate.ts）共用本文件。
 * 调难度只改这里，不改逻辑代码。
 */

export interface CardDef {
  id: string
  name: string
  /** base=积分卡(分值) sustain=续航卡(兑弹珠) lucky/epic/legend=高价值积分卡 */
  type: 'base' | 'sustain' | 'lucky' | 'epic' | 'legend'
  points: number
  redeemBalls: number
  rarity: 'N' | 'R' | 'SR' | 'SSR'
  weight: number
}

export type GadgetId = 'extra_lamp' | 'reroll_mult' | 'twin_ball' | 'lucky_bias' | 'shield'

export interface GadgetDef {
  id: GadgetId
  name: string
  shortName: string
  costPoints: number
  desc: string
  /** 使用时机说明 */
  timing: string
  /** 允许激活的阶段 */
  usablePhases: readonly ('READY' | 'BET_WINDOW' | 'FIRE')[]
}

export const CONFIG = {
  /** 设计基准：钉板逻辑坐标宽 375 */
  board: {
    width: 375,
    height: 560,
    laneCount: 12
  },

  /** 投注：下限 5 颗起投，上限 50 颗 */
  bet: {
    min: 5,
    step: 5,
    max: 50,
    default: 5,
    windowMs: 6000
  },

  /** 倍数抽取：五档 + W1 权重表 */
  mult: {
    levels: [2, 4, 6, 8, 10] as const,
    weights: [40, 28, 18, 9, 5],
    rollAnimMs: 1450
  },

  /** 落道与亮灯 */
  lanes: {
    weights: [7, 10, 8, 7, 6, 8, 8, 8, 7, 11, 16, 12],
    litPatternByMult: {
      2: [2, 4, 7, 10],
      4: [3, 6, 9],
      6: [4, 9],
      8: [1],
      10: [8]
    } as Record<number, number[]>,
    powerBiasMax: 0.12
  },

  /** 出卡与积分算法参数 */
  card: {
    perCard: 30,
    maxCardsPerRound: 5,
    cardModeRateBoost: 3,
    cardModeMaxDraw: 4,
    /** 弹珠模式命中基础积分：floor(winBalls / ballWinDivisor)，至少 1 分 */
    ballWinPointsDivisor: 15,
    /** 卡片模式命中基础积分：floor((bet * mult) / cardWinDivisor)，至少 1 分 */
    cardWinPointsDivisor: 20,
    /** 付费局未中奖参与保底积分：max(1, floor(bet / missDivisor)) */
    missLoyaltyDivisor: 10
  },

  /** 卡池（提升常规卡面值，单张期望 ≈ 5.05 积分） */
  cardPool: [
    { id: 'base', name: '铜章积分卡', type: 'base', points: 2, redeemBalls: 0, rarity: 'N', weight: 64 },
    { id: 'sustain', name: '续航补给卡', type: 'sustain', points: 1, redeemBalls: 20, rarity: 'N', weight: 12 },
    { id: 'lucky', name: '四叶幸运卡', type: 'lucky', points: 5, redeemBalls: 0, rarity: 'R', weight: 13 },
    { id: 'epic', name: '鎏金稀有卡', type: 'epic', points: 15, redeemBalls: 0, rarity: 'SR', weight: 8 },
    { id: 'legend', name: '御守锦鲤卡', type: 'legend', points: 60, redeemBalls: 0, rarity: 'SSR', weight: 3 }
  ] as CardDef[],

  /** 突发奇遇：连黑免费盲盒局（3选1，免费5-50珠）+ 高倍过载加灯 */
  mystery: {
    /** 连黑触发概率表：索引=连黑局数，第3局35%、第4局65%、第5局起100% */
    triggerChanceByLoss: [0, 0, 0, 0.35, 0.65, 1.0] as readonly number[],
    /** 盲盒候选免费投珠档位 */
    stakePool: [5, 10, 15, 20, 30, 40, 50] as readonly number[],
    /** 摇出 8×/10× 时小概率触发“电路过载”额外点亮 1 盏灯 */
    highMultOverloadChance: 0.25
  },

  /** 积分黑科技作弊道具 */
  gadgets: [
    {
      id: 'extra_lamp',
      name: '邻灯扩充器',
      shortName: '+1灯',
      costPoints: 15,
      desc: '在当前亮灯轨旁额外点亮 1 盏目标红灯，冲 8×/10× 神器',
      timing: '亮灯后使用',
      usablePhases: ['BET_WINDOW', 'FIRE']
    },
    {
      id: 'reroll_mult',
      name: '倍数重摇器',
      shortName: '重摇',
      costPoints: 10,
      desc: '立即重摇本局倍数，保底不低于 4×（从 4×/6×/8×/10× 抽取）',
      timing: '加注窗使用',
      usablePhases: ['BET_WINDOW']
    },
    {
      id: 'twin_ball',
      name: '双球弹射器',
      shortName: '双球',
      costPoints: 22,
      desc: '本局齐发 2 颗真实物理弹珠！任一命中即中奖，双命中 1.5× 暴击',
      timing: '发射前使用',
      usablePhases: ['READY', 'BET_WINDOW', 'FIRE']
    },
    {
      id: 'lucky_bias',
      name: '幸运偏磁贴',
      shortName: '偏磁',
      costPoints: 18,
      desc: '本局亮灯轨道命中率提升 ×1.8（仍走 100% 真实自然弹道）',
      timing: '亮灯后使用',
      usablePhases: ['BET_WINDOW', 'FIRE']
    },
    {
      id: 'shield',
      name: '止损保险丝',
      shortName: '止损',
      costPoints: 12,
      desc: '本局若未中奖，自动返还 60% 投注弹珠，满注冲刺必备',
      timing: '发射前使用',
      usablePhases: ['READY', 'BET_WINDOW', 'FIRE']
    }
  ] as readonly GadgetDef[],

  /** 道具数值参数 */
  gadgetParams: {
    luckyBiasBoost: 1.8,
    shieldRefundRate: 0.6,
    twinDoubleHitMult: 1.5
  },

  /** 中奖后「翻倍博弈（Double or Nothing）」 */
  doubleChallenge: {
    /** 单局赢得 >= 25 珠可触发翻倍挑战 */
    minWinBalls: 25,
    /** 闪电决胜局亮 6 盏灯（间隔交替） */
    litLanes: [1, 3, 5, 6, 8, 10] as readonly number[],
    /** 固定 50% 胜率 */
    winChance: 0.5
  },

  /** 新玩家初始资产（附赠 2 个体验道具，开箱即玩） */
  wallet: {
    initialBalls: 100,
    initialPoints: 15,
    initialGadgets: {
      extra_lamp: 1,
      twin_ball: 1,
      shield: 1
    } as Partial<Record<GadgetId, number>>
  },

  /** 物理参数 */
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

  /** 特殊机关：黄金弹性蘑菇钉 + 5 格充能弹珠喷泉 */
  bumpers: {
    restitution: 0.75,
    rewardBalls: 1,
    radius: 6,
    chargeTarget: 5,
    overdriveRewardBalls: 25
  },

  /** 连击与狂热 (Fever) */
  combo: {
    feverThreshold: 3,
    bonusPerCombo: 0.05
  },

  /** 每日任务与成就 */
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

  /** 救济金 */
  rescue: {
    minBallsTrigger: 5,
    ballsGiven: 100,
    dailyLimit: 3
  },

  /** 积分商城 */
  shop: {
    skins: [
      { id: 'default', name: '镜面精钢', price: 0, color: '#e2e9f0', glow: '#7b8fa3' },
      { id: 'gold', name: '皇家鎏金', price: 60, color: '#f8d97c', glow: '#c88a1e' },
      { id: 'neon', name: '赤焰琉璃', price: 120, color: '#ff8a7a', glow: '#d93829' },
      { id: 'void', name: '翡冷翠玉', price: 180, color: '#7ef2cb', glow: '#1a8f6c' }
    ],
    packs: [
      { id: 'pack_100', name: '百珠补给箱', balls: 100, costPoints: 120 },
      { id: 'pack_300', name: '豪华弹珠包', balls: 300, costPoints: 320 }
    ]
  },

  /** 目标基础 RTP */
  targetRTP: 0.83
} as const

export type GameConfig = typeof CONFIG
