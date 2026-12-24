/**
 * 弹珠堂 · 全部数值的单一来源（Single Source of Truth）
 *
 * 概率/结算/模拟脚本（scripts/simulate.ts）共用本文件。
 * 调难度只改这里，不改逻辑代码。
 */

export interface CardDef {
  id: string
  name: string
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
  timing: string
  usablePhases: readonly ('READY' | 'BET_WINDOW' | 'FIRE')[]
}

export type MachineId = 'classic' | 'highroller' | 'collector'

export interface MachineDef {
  id: MachineId
  code: string
  name: string
  tagline: string
  desc: string
  unlockPoints: number
  /** 盘面顶部铭文 */
  stencil: string
  /** 盘面珐琅渐变配色 [topCenter, mid, edge] */
  enamelStops: readonly [string, string, string]
  /** 盘面外框主强调色 */
  accentHex: string
  /** 倍数档位与 W1 权重 */
  multLevels: readonly number[]
  multWeights: readonly number[]
  /** 各倍数对应亮灯轨道 */
  litPatternByMult: Record<number, number[]>
  /** 黄金弹跳钉索引 */
  bumperIndices: readonly number[]
  /** 充能满格喷泉奖励弹珠数 */
  overdriveRewardBalls: number
  /** 特殊保底抽卡轨道（集卡专机 NO.09 独有） */
  cardSlotLanes: readonly number[]
  /** 卡片模式稀有度额外倍率 */
  cardRarityBoost: number
  /** 卡片模式额外抽卡加成 */
  cardBonusDraw: number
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

  /** 默认（NO.04 经典机）倍数抽取：五档 + W1 权重表 */
  mult: {
    levels: [2, 4, 6, 8, 10] as const,
    weights: [40, 28, 18, 9, 5],
    rollAnimMs: 1450
  },

  /** 落道与亮灯（NO.04 默认） */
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

  /** 3 台可切换的实体机台配置 */
  machines: [
    {
      id: 'classic',
      code: 'NO.04',
      name: '经典均衡机',
      tagline: '2×–10× 标准节奏 · 均衡耐玩',
      desc: '最经典的立式弹珠礼品机配比：五档倍数平滑过渡、2 颗红白金弹跳钉，适合日常稳扎稳打。',
      unlockPoints: 0,
      stencil: 'TOKYO MECHANICAL · SERIES 04',
      enamelStops: ['#1f3a66', '#132544', '#0a1428'],
      accentHex: '#e8492a',
      multLevels: [2, 4, 6, 8, 10],
      multWeights: [40, 28, 18, 9, 5],
      litPatternByMult: {
        2: [2, 4, 7, 10],
        4: [3, 6, 9],
        6: [4, 9],
        8: [1],
        10: [8]
      },
      bumperIndices: [40, 42],
      overdriveRewardBalls: 25,
      cardSlotLanes: [],
      cardRarityBoost: 1,
      cardBonusDraw: 0
    },
    {
      id: 'highroller',
      code: 'NO.07',
      name: '狂暴高倍机',
      tagline: '4×–20× 高波冲刺 · 四星弹跳钉',
      desc: '专攻心跳高倍！起步 4× 最高 20×，盘面升级为 4 颗菱形黄金弹跳钉，高频送珠且充能喷泉直飙 +35 珠！',
      unlockPoints: 45,
      stencil: 'HIGH ROLLER · SERIES 07',
      enamelStops: ['#591d2e', '#36111c', '#1c080f'],
      accentHex: '#ff9524',
      multLevels: [4, 8, 12, 16, 20],
      multWeights: [38, 28, 18, 10, 6],
      litPatternByMult: {
        4: [2, 5, 9],
        8: [3, 8],
        12: [5],
        16: [1],
        20: [8]
      },
      bumperIndices: [24, 28, 40, 42],
      overdriveRewardBalls: 35,
      cardSlotLanes: [],
      cardRarityBoost: 1.15,
      cardBonusDraw: 0
    },
    {
      id: 'collector',
      code: 'NO.09',
      name: '集卡专机',
      tagline: '双翡翠抽卡槽 · 稀有卡 ×1.35',
      desc: '刷卡赚积分神器！1 号与 12 号轨道内置翡翠抽卡槽，弹珠模式落入未中灯也保底送 1 卡 +3 分；卡片模式每次多抽 1 张且稀有概率提升！',
      unlockPoints: 35,
      stencil: 'COLLECTOR EDITION · SERIES 09',
      enamelStops: ['#164a3e', '#0d2e27', '#061915'],
      accentHex: '#24b88a',
      multLevels: [2, 4, 6, 8, 10],
      multWeights: [42, 28, 16, 9, 5],
      litPatternByMult: {
        2: [2, 4, 7, 10],
        4: [3, 6, 9],
        6: [4, 9],
        8: [1],
        10: [8]
      },
      bumperIndices: [40, 42],
      overdriveRewardBalls: 25,
      cardSlotLanes: [0, 11],
      cardRarityBoost: 1.35,
      cardBonusDraw: 1
    }
  ] as readonly MachineDef[],

  /** 盘面动态机关：顶部滑动奖励门（Bonus Gate） */
  bonusGate: {
    /** 门宽（逻辑像素） */
    width: 56,
    /** 巡航角速度（rad/s） */
    speedRad: 1.45,
    /** 弹珠模式穿过奖励门追加倍数 */
    multBonus: 2,
    /** 卡片模式穿过奖励门追加赠卡数 */
    cardBonus: 1
  },

  /** 出卡与积分算法参数 */
  card: {
    perCard: 30,
    maxCardsPerRound: 5,
    cardModeRateBoost: 3,
    cardModeMaxDraw: 4,
    ballWinPointsDivisor: 15,
    cardWinPointsDivisor: 20,
    missLoyaltyDivisor: 10,
    /** NO.09 集卡专机落入翡翠抽卡槽的保底积分 */
    collectorSlotBonusPoints: 3
  },

  /** 卡池（单张期望 ≈ 5.05 积分） */
  cardPool: [
    { id: 'base', name: '铜章积分卡', type: 'base', points: 2, redeemBalls: 0, rarity: 'N', weight: 64 },
    { id: 'sustain', name: '续航补给卡', type: 'sustain', points: 1, redeemBalls: 20, rarity: 'N', weight: 12 },
    { id: 'lucky', name: '四叶幸运卡', type: 'lucky', points: 5, redeemBalls: 0, rarity: 'R', weight: 13 },
    { id: 'epic', name: '鎏金稀有卡', type: 'epic', points: 15, redeemBalls: 0, rarity: 'SR', weight: 8 },
    { id: 'legend', name: '御守锦鲤卡', type: 'legend', points: 60, redeemBalls: 0, rarity: 'SSR', weight: 3 }
  ] as CardDef[],

  /** 突发奇遇：连黑免费盲盒局 + 高倍过载加灯 */
  mystery: {
    triggerChanceByLoss: [0, 0, 0, 0.35, 0.65, 1.0] as readonly number[],
    stakePool: [5, 10, 15, 20, 30, 40, 50] as readonly number[],
    highMultOverloadChance: 0.25
  },

  /** 积分黑科技作弊道具 */
  gadgets: [
    {
      id: 'extra_lamp',
      name: '邻灯扩充器',
      shortName: '+1灯',
      costPoints: 15,
      desc: '在当前亮灯轨旁额外点亮 1 盏目标红灯，冲高倍神器',
      timing: '亮灯后使用',
      usablePhases: ['BET_WINDOW', 'FIRE']
    },
    {
      id: 'reroll_mult',
      name: '倍数重摇器',
      shortName: '重摇',
      costPoints: 10,
      desc: '立即重摇本局倍数，自动剔除最低档（保底中高倍）',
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

  gadgetParams: {
    luckyBiasBoost: 1.8,
    shieldRefundRate: 0.6,
    twinDoubleHitMult: 1.5
  },

  doubleChallenge: {
    minWinBalls: 25,
    litLanes: [1, 3, 5, 6, 8, 10] as readonly number[],
    winChance: 0.5
  },

  wallet: {
    initialBalls: 100,
    initialPoints: 15,
    initialGadgets: {
      extra_lamp: 1,
      twin_ball: 1,
      shield: 1
    } as Partial<Record<GadgetId, number>>
  },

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

  bumpers: {
    restitution: 0.75,
    rewardBalls: 1,
    radius: 6,
    chargeTarget: 5,
    overdriveRewardBalls: 25
  },

  combo: {
    feverThreshold: 3,
    bonusPerCombo: 0.05
  },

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

  rescue: {
    minBallsTrigger: 5,
    ballsGiven: 100,
    dailyLimit: 3
  },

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

  targetRTP: 0.83
} as const

export function getMachineDef(id: MachineId): MachineDef {
  return CONFIG.machines.find((m) => m.id === id) ?? CONFIG.machines[0]
}

export type GameConfig = typeof CONFIG
