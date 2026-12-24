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

export type MachineId = 'classic' | 'highroller' | 'collector' | 'chaos'

export type SignatureFeature = 'golden_rush' | 'jackpot' | 'bounty_slots' | 'modifiers'

export type ModifierId =
  | 'dual_gate'
  | 'overclock_mult'
  | 'wide_lamps'
  | 'bounty_storm'
  | 'bumper_frenzy'

export interface ModifierDef {
  id: ModifierId
  name: string
  badge: string
  desc: string
}

export interface MachineDef {
  id: MachineId
  code: string
  name: string
  tagline: string
  desc: string
  unlockPoints: number
  /** 该机台招牌专属玩法 */
  signatureFeature: SignatureFeature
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
  /** 稀有卡掉率微幅倍率（仍保持高难度） */
  cardRarityBoost: number
  /** 中奖出卡时额外抽卡数 */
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

  /** 4 台风格迥异的可切换实体机台 */
  machines: [
    {
      id: 'classic',
      code: 'NO.04',
      name: '经典均衡机',
      tagline: '鎏金重球 · 十连珠狂潮',
      desc: '招牌玩法【鎏金重球 + FEVER十连珠狂潮】：累计投满 150 珠激活炽金重球（命中 1.5× 暴击 + 保底出卡）；达成 3 连胜自动引爆 10 颗纯物理自由钢珠满屏乱舞！',
      unlockPoints: 0,
      signatureFeature: 'golden_rush',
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
      tagline: '4×–20× · 累计大奖池',
      desc: '招牌玩法【机械翻牌 JACKPOT 大奖池】：每局投注 8% 注入全局奖池（300 珠起滚）；在单灯高倍档（12×/16×/20×）穿过滑动奖励门并命中亮灯，整座奖池一次倾泻！',
      unlockPoints: 45,
      signatureFeature: 'jackpot',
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
      cardRarityBoost: 1.1,
      cardBonusDraw: 0
    },
    {
      id: 'collector',
      code: 'NO.09',
      name: '集卡专机',
      tagline: '双翡翠槽 · 赏金电弧钉',
      desc: '招牌玩法【赏金电弧钉 + 双翡翠抽卡槽】：每局随机通电 3 颗电弧钉，擦撞即掉 +2 珠，三连撞炸 +15 珠并送 1 卡；1/12 号轨未中红灯也保底抽 1 张图鉴卡！',
      unlockPoints: 35,
      signatureFeature: 'bounty_slots',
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
      cardRarityBoost: 1.25,
      cardBonusDraw: 1
    },
    {
      id: 'chaos',
      code: 'NO.13',
      name: '命运改装机',
      tagline: '每局随机 Roguelike 词条',
      desc: '招牌玩法【台主暗改随机词条】：每局开球自动翻出 1 张机械改装牌（双门齐开 / 倍增 ×1.5 / 宽灯 +2 / 电弧风暴 / 弹跳狂潮），局局都有全新惊喜！',
      unlockPoints: 60,
      signatureFeature: 'modifiers',
      stencil: 'CHAOS MODIFIED · SERIES 13',
      enamelStops: ['#2b243f', '#181427', '#0b0913'],
      accentHex: '#f5a623',
      multLevels: [2, 4, 6, 9, 12],
      multWeights: [38, 28, 18, 10, 6],
      litPatternByMult: {
        2: [2, 4, 7, 10],
        4: [3, 6, 9],
        6: [4, 9],
        9: [1],
        12: [8]
      },
      bumperIndices: [24, 28, 40, 42],
      overdriveRewardBalls: 30,
      cardSlotLanes: [],
      cardRarityBoost: 1.15,
      cardBonusDraw: 0
    }
  ] as readonly MachineDef[],

  /** NO.13 命运改装机随机词条池 */
  modifiers: [
    {
      id: 'dual_gate',
      name: '双门齐开',
      badge: '双奖励门',
      desc: '顶部同时巡航 2 扇 +2× 奖励门，连穿直飙 +4×'
    },
    {
      id: 'overclock_mult',
      name: '倍增超频',
      badge: '倍数 ×1.5',
      desc: '本局摇出倍数自动 ×1.5（向上取整，最高直冲 18×）'
    },
    {
      id: 'wide_lamps',
      name: '宽灯福利',
      badge: '额外 +2 灯',
      desc: '在原有亮灯轨道外额外点亮 2 盏红灯，命中率飙升'
    },
    {
      id: 'bounty_storm',
      name: '电弧风暴',
      badge: '4 颗赏金钉',
      desc: '随机通电 4 颗电弧钉，每撞 +3 珠，三连撞炸 +15 珠'
    },
    {
      id: 'bumper_frenzy',
      name: '弹跳狂潮',
      badge: '弹跳钉 ×3',
      desc: '盘面 4 颗黄金弹跳钉每撞掉 +3 珠且双倍充能'
    }
  ] as readonly ModifierDef[],

  /** NO.04 鎏金重球参数 */
  goldenBall: {
    chargeTarget: 150,
    winMult: 1.5,
    guaranteedCards: 1
  },

  /** NO.04 FEVER 十连珠狂潮参数 */
  feverRush: {
    ballCount: 10,
    rewardPerHit: 5,
    litLanes: [1, 3, 5, 6, 8, 10] as readonly number[]
  },

  /** NO.07 机械翻牌累计大奖池（Progressive JACKPOT） */
  jackpot: {
    initialBalls: 300,
    maxBalls: 2500,
    contributionRate: 0.08,
    minSingleLampMult: 12
  },

  /** NO.09 & NO.13 赏金电弧钉 */
  bountyPegs: {
    count: 3,
    stormCount: 4,
    hitRewardBalls: 2,
    stormHitRewardBalls: 3,
    comboTarget: 3,
    comboBonusBalls: 15
  },

  /** 稀有图鉴永久被动光环（点亮图鉴即可跨机台生效） */
  relics: {
    luckyGateWidthBoost: 1.15,
    epicBumperChargeReduction: 1,
    legendWinBallsBonus: 0.05
  },

  /** 20 局百珠冲榜挑战赛（Arcade Run） */
  arcadeRun: {
    startBalls: 100,
    maxRounds: 20,
    starterGadgets: {
      extra_lamp: 1,
      reroll_mult: 1,
      twin_ball: 1,
      shield: 1
    } as Partial<Record<GadgetId, number>>,
    grades: [
      { grade: 'S+', minBalls: 400, title: '传说弹珠之神' },
      { grade: 'S', minBalls: 260, title: '街机厅传奇大师' },
      { grade: 'A', minBalls: 160, title: '金牌弹珠机师' },
      { grade: 'B', minBalls: 100, title: '稳健街机好手' },
      { grade: 'C', minBalls: 0, title: '见习挑战者' }
    ] as readonly { grade: 'S+' | 'S' | 'A' | 'B' | 'C'; minBalls: number; title: string }[]
  },

  /** 盘面动态机关：顶部滑动奖励门（Bonus Gate） */
  bonusGate: {
    /** 门宽（逻辑像素） */
    width: 56,
    /** 巡航角速度（rad/s） */
    speedRad: 1.45,
    /** 穿过奖励门即时追加倍数 */
    multBonus: 2
  },

  /** 积分与图鉴出卡参数（积分严格只由获得弹珠数换算；稀有卡保持极低掉率） */
  card: {
    /** 每次退珠每满 40 颗触发 1 张图鉴卡 */
    perCard: 40,
    /** 单局最多出卡张数 */
    maxCardsPerRound: 4,
    /** 每获得 10 颗弹珠换算 1 积分（中奖至少 +1 分） */
    ballWinPointsDivisor: 10
  },

  /** 图鉴卡池（总权重 1000：N 92% / R 5.5% / SR 2.0% / SSR 0.5%，不额外加积分） */
  cardPool: [
    { id: 'base', name: '铜章纪念卡', type: 'base', points: 0, redeemBalls: 0, rarity: 'N', weight: 780 },
    { id: 'sustain', name: '续航补给卡', type: 'sustain', points: 0, redeemBalls: 20, rarity: 'N', weight: 140 },
    { id: 'lucky', name: '四叶幸运卡', type: 'lucky', points: 0, redeemBalls: 0, rarity: 'R', weight: 55 },
    { id: 'epic', name: '鎏金稀有卡', type: 'epic', points: 0, redeemBalls: 0, rarity: 'SR', weight: 20 },
    { id: 'legend', name: '御守锦鲤卡', type: 'legend', points: 0, redeemBalls: 0, rarity: 'SSR', weight: 5 }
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
