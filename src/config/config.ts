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

export type MachineId =
  | 'classic'
  | 'highroller'
  | 'collector'
  | 'chaos'
  | 'breaker'
  | 'portal'
  | 'flipper'

export type SignatureFeature =
  | 'golden_rush'
  | 'jackpot'
  | 'bounty_slots'
  | 'modifiers'
  | 'core_breaker'
  | 'quantum_portal'
  | 'active_pulse'

export type ModifierCategory = 'risk' | 'physics' | 'skill'

export type ModifierId =
  | 'glass_cannon'
  | 'edge_ambush'
  | 'all_in'
  | 'twin_split'
  | 'low_gravity'
  | 'super_bounce'
  | 'crosswind'
  | 'bounty_storm'
  | 'sweet_spot'
  | 'dual_gate'

export interface ModifierDef {
  id: ModifierId
  category: ModifierCategory
  name: string
  badge: string
  upside: string
  tradeoff: string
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

  /** 4 台风格迥异的可切换实体机台（Material You 动态色彩体系） */
  machines: [
    {
      id: 'classic',
      code: 'NO.04',
      name: '经典均衡机',
      tagline: '鎏金重球 · 十连珠狂潮',
      desc: '招牌玩法【鎏金重球 + FEVER十连珠狂潮】：累计投满 150 珠激活炽金重球（命中 1.5× 暴击 + 保底出卡）；达成 3 连胜自动引爆 10 颗纯物理自由钢珠满屏乱舞！',
      unlockPoints: 0,
      signatureFeature: 'golden_rush',
      stencil: 'MATERIAL PINBALL · NO.04',
      enamelStops: ['#f6f9ff', '#eaf1fb', '#dce6f7'],
      accentHex: '#0b57d0',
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
      stencil: 'HIGH ROLLER · NO.07',
      enamelStops: ['#fff7f6', '#fcebe8', '#f6dad5'],
      accentHex: '#c5221f',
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
      stencil: 'COLLECTOR · NO.09',
      enamelStops: ['#f2fbf7', '#e3f5ed', '#cfece0'],
      accentHex: '#006a60',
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
      tagline: '3 选 1 肉鸽构筑 · 物理变异',
      desc: '招牌玩法【3 局肉鸽改装契约】：每轮 3 选 1 抽牌，最多同时搭载 2 张词条联动（高危双刃剑 / 物理规则变异 / 精准蓄力甜蜜点），收益与代价平衡守恒！',
      unlockPoints: 60,
      signatureFeature: 'modifiers',
      stencil: 'CHAOS MOD · NO.13',
      enamelStops: ['#f8f5ff', '#ede7fb', '#dfd6f7'],
      accentHex: '#6750a4',
      multLevels: [2, 4, 6, 8, 10],
      multWeights: [40, 28, 18, 9, 5],
      litPatternByMult: {
        2: [2, 3, 6, 8],
        4: [2, 4, 7],
        6: [3, 7],
        8: [3],
        10: [8]
      },
      bumperIndices: [24, 28, 40, 42],
      overdriveRewardBalls: 25,
      cardSlotLanes: [],
      cardRarityBoost: 1.15,
      cardBonusDraw: 0
    },
    {
      id: 'breaker',
      code: 'NO.18',
      name: '破核打砖块机',
      tagline: '跨局 Boss 晶核 · 破核爆仓',
      desc: '招牌玩法【跨局持久能量核】：盘面中上部悬浮带血条的 M3 能量晶核（Lv.1→Lv.3 血量跨局保留）！每次撞击扣血并掉 +1 珠碎片，击碎最后 1 血引爆 +20/+35/+55 珠爆仓奖励（Lv.3 保底出卡）！',
      unlockPoints: 90,
      signatureFeature: 'core_breaker',
      stencil: 'CORE BREAKER · NO.18',
      enamelStops: ['#fffbf2', '#fef1d8', '#fae2b8'],
      accentHex: '#b25e09',
      multLevels: [2, 4, 6, 8, 10],
      multWeights: [44, 28, 16, 8, 4],
      litPatternByMult: {
        2: [2, 4, 7],
        4: [2, 4, 7],
        6: [3, 7],
        8: [3],
        10: [8]
      },
      bumperIndices: [40, 42],
      overdriveRewardBalls: 20,
      cardSlotLanes: [],
      cardRarityBoost: 1.1,
      cardBonusDraw: 0
    },
    {
      id: 'portal',
      code: 'NO.21',
      name: '量子传送门机',
      tagline: '蓝橙空间跃迁 · 穿越 +2×',
      desc: '招牌玩法【量子空间传送门】：下层左右蓝门直通顶部橙门！钢珠钻入蓝门将保留动能从顶部再次弹出（单局最多 2 次跃迁），每次穿越即时 +2× 倍数并可二次穿奖励门！',
      unlockPoints: 120,
      signatureFeature: 'quantum_portal',
      stencil: 'QUANTUM PORTAL · NO.21',
      enamelStops: ['#f2fbff', '#dff3fe', '#c8e9fc'],
      accentHex: '#00639b',
      multLevels: [2, 4, 6, 8, 10],
      multWeights: [36, 30, 19, 10, 5],
      litPatternByMult: {
        2: [2, 3, 6, 8],
        4: [2, 4, 7],
        6: [3, 7],
        8: [3],
        10: [8]
      },
      bumperIndices: [24, 28, 40, 42],
      overdriveRewardBalls: 25,
      cardSlotLanes: [],
      cardRarityBoost: 1.15,
      cardBonusDraw: 0
    },
    {
      id: 'flipper',
      code: 'NO.24',
      name: '脉冲微操机',
      tagline: '100%自由物理 · 空中电磁救球',
      desc: '招牌玩法【纯自由物理 + 空中电磁上挑】：无预设落点，全凭真实物理弹跳！球在空中时每局可按 1 次【⚡ 电磁上挑】逆天改命；在底部极限压哨区救球成功再加 +1×！',
      unlockPoints: 150,
      signatureFeature: 'active_pulse',
      stencil: 'PULSE FLIPPER · NO.24',
      enamelStops: ['#fff5f9', '#fce7f1', '#f7d5e6'],
      accentHex: '#a90057',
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
      cardRarityBoost: 1.2,
      cardBonusDraw: 0
    }
  ] as readonly MachineDef[],

  /** NO.13 命运改装机 Roguelike 词条池（3 大流派共 10 张，经 10 万局模拟校准 EV 守恒） */
  modifiers: [
    // ── 高危双刃剑（Risk-Reward） ──
    {
      id: 'glass_cannon',
      category: 'risk',
      name: '玻璃大炮',
      badge: '1.5×倍 · 少1灯',
      upside: '本局基础倍数 ×1.5（向上取整）',
      tradeoff: '亮 ≥2 灯时熄灭 1 盏（单灯档门速 ×1.6）',
      desc: '用命中率换爆发：基础倍数 ×1.5，若亮 ≥2 灯则熄灭 1 盏红灯，单灯档则加速滑动奖励门'
    },
    {
      id: 'edge_ambush',
      category: 'risk',
      name: '边缘奇袭',
      badge: '1/12边缘轨 · +2×',
      upside: '基础倍数即时 +2×',
      tradeoff: '亮灯缩减并转移至外侧 1 / 12 号边缘轨',
      desc: '把所有目标灯压向最刺激的 1 / 12 号边缘通道（高倍单灯保留 1 盏），基础倍数 +2×'
    },
    {
      id: 'all_in',
      category: 'risk',
      name: '孤注一掷',
      badge: '退珠 ×1.18 · 禁保险',
      upside: '命中亮灯结算退珠额外 ×1.18',
      tradeoff: '禁用本局止损返还与弹跳钉掉珠',
      desc: '放弃所有保底与零碎掉珠，换取命中亮灯时 1.18× 纯粹高额退珠'
    },
    {
      id: 'twin_split',
      category: 'risk',
      name: '双珠折半',
      badge: '免费双球 · 0.55×/1.4×',
      upside: '免费齐发 2 颗真实物理钢珠，双中暴击 1.4×',
      tradeoff: '单颗命中时按 0.55× 折算退珠',
      desc: '每局自带双球齐发！单中稳健回血 0.55×，两球同时落入亮灯直接引爆 1.4× 暴击'
    },

    // ── 物理规则变异（Physics Mutations） ──
    {
      id: 'low_gravity',
      category: 'physics',
      name: '低重力月球',
      badge: '0.62×重力 · 双倍充能',
      upside: '弹跳钉双倍充能 + 奖励门移速减缓 25%',
      tradeoff: '重力降至 0.62×，滞空弹道更飘逸难测',
      desc: '重力降至 0.62×！钢珠在月球引力下轻盈滞空，极易连撞弹跳钉触发喷泉'
    },
    {
      id: 'super_bounce',
      category: 'physics',
      name: '超级橡胶钉',
      badge: '高弹性 · 连撞+8珠',
      upside: '单局撞钉 ≥16 次额外爆出 +8 珠彩蛋',
      tradeoff: '普通钉弹性飙升至 0.76，落点更随机',
      desc: '全盘钢钉换装高弹橡胶！弹珠满屏飞溅，撞钉满 16 次即刻解锁连撞赏金'
    },
    {
      id: 'crosswind',
      category: 'physics',
      name: '侧风磁暴',
      badge: '盘面侧风 · 高倍+1灯',
      upside: '亮灯 ≤2 盏的高倍局额外点亮 +1 盏红灯',
      tradeoff: '中段开启随机左右横风，钢珠自然漂移',
      desc: '盘面中段刮起可视化磁暴横风！高倍窄灯局自动补偿 +1 盏目标红灯'
    },
    {
      id: 'bounty_storm',
      category: 'physics',
      name: '电弧风暴',
      badge: '4颗电弧钉 · 三连炸',
      upside: '4 颗通电钉每撞 +2 珠，三连撞炸 +10 珠',
      tradeoff: '本局不触发高倍电路过载加灯',
      desc: '盘面随机通电 4 颗赏金电弧钉，擦撞即得珠，连撞 3 颗直接引爆过载奖励'
    },

    // ── 操作技巧与机关（Skill & Timing） ──
    {
      id: 'sweet_spot',
      category: 'skill',
      name: '蓄力甜蜜点',
      badge: '15%黄金区 · +2×',
      upside: '松手命中蓄力条黄金区间即时 +2× 倍数',
      tradeoff: '需长按精准松手，未命中无额外加成',
      desc: '蓄力条点亮一段 15% 宽度黄金甜蜜区！精准松手发射直接追加 +2× 倍数'
    },
    {
      id: 'dual_gate',
      category: 'skill',
      name: '双门巡航',
      badge: '双门 +4× · 窄门',
      upside: '顶部巡航 2 扇 +2× 奖励门，连穿直飙 +4×',
      tradeoff: '奖励门宽度收窄至 82%，考验发球时机',
      desc: '双层交叉滑动奖励门齐开！门宽收窄增加精准穿门挑战，连穿收益直接翻倍'
    }
  ] as readonly ModifierDef[],

  /** NO.13 命运改装机周期与数值参数（10 万局蒙特卡洛校准） */
  roguelike: {
    cycleRounds: 3,
    maxActiveModifiers: 2,
    glassCannonMultScale: 1.5,
    glassCannonGateSpeedScale: 1.6,
    edgeAmbushMultBonus: 2,
    edgeLanesPriority: [0, 11] as readonly number[],
    allInWinScale: 1.18,
    twinSplitSingleScale: 0.55,
    twinSplitDoubleScale: 1.4,
    lowGravityScale: 0.62,
    lowGravityGateSpeedScale: 0.75,
    superBounceRestitution: 0.76,
    superBounceComboHits: 16,
    superBounceComboBalls: 8,
    crosswindAccel: 155,
    bountyStormHitBalls: 2,
    bountyStormComboBalls: 10,
    sweetSpotWidth: 0.15,
    sweetSpotMultBonus: 2,
    dualGateWidthScale: 0.82
  },

  /** NO.18 破核打砖块机参数（3 阶 Boss 晶核循环，血量跨局持久，经模拟校准 RTP） */
  coreBreaker: {
    hitShardBalls: 1,
    radius: 17,
    tiers: [
      { level: 1, name: '琥珀晶核', maxHp: 10, shatterBalls: 20, guaranteedCard: false },
      { level: 2, name: '炽焰晶核', maxHp: 14, shatterBalls: 35, guaranteedCard: false },
      { level: 3, name: '霓虹主核 BOSS', maxHp: 18, shatterBalls: 55, guaranteedCard: true }
    ] as readonly {
      level: number
      name: string
      maxHp: number
      shatterBalls: number
      guaranteedCard: boolean
    }[]
  },

  /** NO.21 量子传送门机参数 */
  quantumPortal: {
    maxWarpsPerBall: 2,
    warpMultBonus: 2,
    triggerRadius: 14,
    cooldownSec: 0.48
  },

  /** NO.24 脉冲微操机参数 */
  activePulse: {
    clutchZoneHeight: 52,
    clutchMultBonus: 1,
    upwardVelocity: 500
  },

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
      { id: 'default', name: '镜面精钢', price: 0, color: '#64748b', glow: '#1e293b' },
      { id: 'gold', name: '皇家鎏金', price: 60, color: '#f59e0b', glow: '#92400e' },
      { id: 'neon', name: '赤焰琉璃', price: 120, color: '#ef4444', glow: '#991b1b' },
      { id: 'void', name: '翡冷翠玉', price: 180, color: '#10b981', glow: '#065f46' }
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
