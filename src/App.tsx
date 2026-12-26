import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import {
  CONFIG,
  getMachineDef,
  type GadgetId,
  type MachineId,
  type ModifierDef,
  type ModifierId
} from './config/config'
import { GameEngine } from './game/GameEngine'
import { soundManager } from './audio/soundManager'
import { GameStore, useGameStore } from './store/gameStore'
import CabinetMarquee from './components/CabinetMarquee'
import ControlDeck from './components/ControlDeck'
import ToastHost, { type ToastItem } from './components/ToastHost'
import CardShopModal from './components/modals/CardShopModal'
import MissionsModal from './components/modals/MissionsModal'
import SupplyModal from './components/modals/SupplyModal'
import SettingsModal from './components/modals/SettingsModal'
import CardRevealModal from './components/modals/CardRevealModal'
import MysteryBonusModal from './components/modals/MysteryBonusModal'
import DoubleChallengeModal from './components/modals/DoubleChallengeModal'
import MachineSelectModal from './components/modals/MachineSelectModal'
import ArcadeRunModal from './components/modals/ArcadeRunModal'
import ModifierDraftModal from './components/modals/ModifierDraftModal'
import { FlameIcon, SparkleIcon } from './components/Icons'

type ActiveModal = 'machines' | 'run' | 'cards' | 'missions' | 'supply' | 'settings' | null

export default function App() {
  const storeRef = useRef<GameStore | null>(null)
  if (!storeRef.current) storeRef.current = new GameStore()
  const store = storeRef.current
  const snap = useGameStore(store)
  const [, forceUpdate] = useReducer((x: number) => x + 1, 0)

  const viewportRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const engineRef = useRef<GameEngine | null>(null)

  const [activeModal, setActiveModal] = useState<ActiveModal>(null)
  const [cardShopTab, setCardShopTab] = useState<'gadgets' | 'album' | 'shop'>('gadgets')
  const [revealingCards, setRevealingCards] = useState<string[] | null>(null)
  const [mysteryOffer, setMysteryOffer] = useState<number[] | null>(null)
  const [doubleOffer, setDoubleOffer] = useState<number | null>(null)
  const [draftChoices, setDraftChoices] = useState<ModifierDef[] | null>(null)
  const pendingDraftActionRef = useRef<'quick' | 'confirm' | null>(null)
  const [soundOn, setSoundOn] = useState(() => soundManager.isSoundEnabled())
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const toastIdRef = useRef(1)

  const notify = useCallback((text: string, tone: ToastItem['tone'] = 'info') => {
    const id = toastIdRef.current++
    setToasts((prev) => [...prev.slice(-2), { id, text, tone }])
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id))
    }, 2400)
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    const container = viewportRef.current
    if (!canvas || !container) return

    const rect = container.getBoundingClientRect()
    const engine = new GameEngine(canvas, rect.width || 375, rect.height || 560, {
      initialMachine: store.player.activeMachine,
      getRelics: () => store.relics,
      isGoldenBallReady: () => store.isGoldenBallReady,
      getGoldenCharge: () => store.player.goldenBallCharge,
      getJackpotPool: () => store.player.jackpotPool,
      getCoreState: () => store.effectiveCoreState,
      onSettle: (result, roundCtx) => {
        store.handleSettle(result, roundCtx)
        if (!store.activeRun && result.cardIds && result.cardIds.length > 0) {
          window.setTimeout(() => {
            setRevealingCards(result.cardIds)
          }, 750)
        }
      },
      onBumperReward: store.handleBumperReward,
      onBumperOverdrive: (bonusBalls) => {
        const pts = store.handleBumperOverdrive(bonusBalls)
        notify(
          `黄金钉充能满格！弹珠喷泉 +${bonusBalls} 珠${pts > 0 ? ` · +${pts} 积分` : ''}`,
          'success'
        )
      },
      onBountyPegReward: (balls, totalHits) => {
        store.handleBumperReward(balls)
        if (totalHits >= CONFIG.bountyPegs.comboTarget) {
          const comboBalls =
            engine.sm.machineDef.signatureFeature === 'modifiers'
              ? CONFIG.roguelike.bountyStormComboBalls
              : CONFIG.bountyPegs.comboBonusBalls
          notify(`电弧三连撞引爆！结算额外 +${comboBalls} 珠！`, 'success')
        }
      },
      onCoreHit: () => {
        const outcome = store.handleCoreHit()
        if (outcome.shattered) {
          notify(
            `💥 ${outcome.shatteredTierName}击碎爆仓！+${outcome.shatterBalls} 珠${
              outcome.shatterPoints > 0 ? ` · +${outcome.shatterPoints} 积分` : ''
            }${outcome.guaranteedCardId ? ' · 保底图鉴卡!' : ''}`,
            'success'
          )
          if (outcome.guaranteedCardId && !store.activeRun) {
            const cid = outcome.guaranteedCardId
            window.setTimeout(() => {
              setRevealingCards([cid])
            }, 850)
          }
        }
        return {
          shardBalls: outcome.shardBalls,
          shattered: outcome.shattered,
          shatterBalls: outcome.shatterBalls,
          shatteredTierName: outcome.shatteredTierName
        }
      },
      onPortalWarp: (warpsUsed) => {
        notify(
          `🌀 量子传送门第 ${warpsUsed} 次跃迁！本局倍数即时 +${CONFIG.quantumPortal.warpMultBonus}×`,
          'success'
        )
      },
      onActivePulse: (isClutch) => {
        notify(
          isClutch
            ? `⚡ 极限压哨救球命中！本局倍数即时 +${CONFIG.activePulse.clutchMultBonus}×`
            : '⚡ 电磁上挑脉冲已触发！',
          isClutch ? 'success' : 'info'
        )
      },
      onOverload: (mult) => {
        notify(`电路过载！${mult}× 高倍额外点亮 1 盏红灯`, 'success')
      },
      onSweetSpotHit: (bonusMult) => {
        notify(`★ 精准命中蓄力甜蜜点！本局倍数即时 +${bonusMult}×`, 'success')
      },
      onPinCombo: (bonusBalls) => {
        notify(`超级橡胶钉连撞 ≥${CONFIG.roguelike.superBounceComboHits} 次！彩蛋 +${bonusBalls} 珠！`, 'success')
      },
      onGateHit: () => {
        notify(`穿过滑动奖励门！本局倍数即时 +${CONFIG.bonusGate.multBonus}×`, 'success')
      },
      onJackpotWon: (poolBalls) => {
        notify(`🔥 NO.07 机械 JACKPOT 爆池！独享 +${poolBalls} 珠！`, 'success')
      },
      onRushStart: () => {
        notify('⚡ 3 连胜达成！启动 10 球纯物理 FEVER RUSH 狂潮！', 'success')
        forceUpdate()
      },
      onRushComplete: (totalBalls, hitCount) => {
        const pts = totalBalls > 0 ? store.handleBumperOverdrive(totalBalls) : 0
        notify(
          totalBalls > 0
            ? `FEVER RUSH 结束！命中 ${hitCount} 球共赢 +${totalBalls} 珠${pts > 0 ? ` · +${pts} 积分` : ''}`
            : 'FEVER RUSH 狂潮结束！继续下一局！',
          totalBalls > 0 ? 'success' : 'info'
        )
        forceUpdate()
      },
      onRoundComplete: (lastSettle, roundCtx) => {
        // 冲榜赛结束时直接弹出段位战绩卡，不弹出常规翻倍/免费局
        if (store.activeRun?.finished) {
          setActiveModal('run')
          return
        }
        if (
          lastSettle &&
          lastSettle.isWin &&
          !roundCtx.isDoubleRound &&
          !lastSettle.feverRushTriggered &&
          lastSettle.winBalls >= CONFIG.doubleChallenge.minWinBalls
        ) {
          setDoubleOffer(lastSettle.winBalls)
          return
        }
        if (
          !store.activeRun &&
          lastSettle &&
          !lastSettle.isWin &&
          !roundCtx.isFreeRound &&
          !roundCtx.isDoubleRound &&
          !lastSettle.collectorSlotHit
        ) {
          const offer = engine.sm.rollMysteryOffer()
          if (offer && offer.length === 3) {
            soundManager.playFever()
            setMysteryOffer(offer)
          }
        }
      }
    })
    engineRef.current = engine

    const activeSkin = CONFIG.shop.skins.find((s) => s.id === store.player.activeSkin)
    if (activeSkin) {
      engine.setBallSkin(activeSkin.color, activeSkin.glow)
    }

    const offStore = store.attach(engine.sm)
    const offSm = engine.sm.subscribe(forceUpdate)
    engine.start()
    forceUpdate()

    const ro = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (!entry) return
      const { width, height } = entry.contentRect
      if (width > 0 && height > 0) {
        engine.resize(width, height)
      }
    })
    ro.observe(container)

    const onVisibility = () => {
      if (document.hidden) engine.pause()
      else engine.resume()
    }
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      ro.disconnect()
      offSm()
      offStore()
      engine.destroy()
      engineRef.current = null
    }
  }, [store, notify])

  const insertBalls = useCallback(
    (n: number) => {
      if (engineRef.current?.isRushActive) return false
      const r = store.insert(n)
      if (!r.ok) {
        notify(r.reason ?? '无法投珠', 'warn')
        return false
      }
      engineRef.current?.triggerFeeder(n)
      return true
    },
    [store, notify]
  )

  const openModifierDraft = useCallback((action: 'quick' | 'confirm' | null) => {
    const eng = engineRef.current
    if (!eng || !eng.sm.needsModifierDraft) return false
    pendingDraftActionRef.current = action
    setDraftChoices(eng.sm.rollModifierDraftChoices())
    return true
  }, [])

  const runQuickPlayNow = useCallback(() => {
    const eng = engineRef.current
    if (!eng || eng.isRushActive || eng.sm.phase !== 'IDLE') return
    soundManager.playCoin()
    if (insertBalls(CONFIG.bet.min)) {
      if (eng.sm.canStart) {
        eng.sm.dispatch({ t: 'CONFIRM_BET' })
      }
    }
  }, [insertBalls])

  const handleQuickPlay = useCallback(() => {
    const eng = engineRef.current
    if (!eng || eng.isRushActive || eng.sm.phase !== 'IDLE') return
    if (openModifierDraft('quick')) return
    runQuickPlayNow()
  }, [openModifierDraft, runQuickPlayNow])

  const handleConfirmBet = useCallback(() => {
    const eng = engineRef.current
    if (!eng || eng.isRushActive) return
    if (eng.sm.phase === 'READY' && openModifierDraft('confirm')) return
    eng.sm.dispatch({ t: 'CONFIRM_BET' })
  }, [openModifierDraft])

  const finishDraftAndProceed = useCallback(() => {
    const pending = pendingDraftActionRef.current
    pendingDraftActionRef.current = null
    setDraftChoices(null)
    if (pending === 'quick') {
      runQuickPlayNow()
    } else if (pending === 'confirm') {
      const eng = engineRef.current
      if (eng && eng.sm.canStart) {
        soundManager.playCoin()
        eng.sm.dispatch({ t: 'CONFIRM_BET' })
      }
    }
  }, [runQuickPlayNow])

  const handleSelectModifier = useCallback(
    (id: ModifierId) => {
      const eng = engineRef.current
      if (!eng) return
      eng.sm.dispatch({ t: 'SELECT_MODIFIER', modifierId: id })
      const mod = CONFIG.modifiers.find((m) => m.id === id)
      soundManager.playBumper()
      if (mod) notify(`已搭载改装词条【${mod.name}】`, 'success')
      finishDraftAndProceed()
    },
    [notify, finishDraftAndProceed]
  )

  const handleSkipSecondModifier = useCallback(() => {
    const eng = engineRef.current
    if (!eng) return
    eng.sm.dispatch({ t: 'SKIP_SECOND_MODIFIER' })
    finishDraftAndProceed()
  }, [finishDraftAndProceed])

  const handleUseGadget = useCallback(
    (id: GadgetId) => {
      const def = CONFIG.gadgets.find((g) => g.id === id)
      const r = store.useGadget(id)
      if (!r.ok) {
        notify(r.reason ?? '当前无法使用该道具', 'warn')
        return
      }
      soundManager.playBumper()
      notify(`已激活「${def?.name ?? id}」`, 'success')
    },
    [store, notify]
  )

  const handleStartFreeRound = useCallback(
    (stake: number) => {
      setMysteryOffer(null)
      if (store.startFreeRound(stake)) {
        engineRef.current?.triggerFeeder(Math.min(10, stake))
        notify(`老板请客免费局（${stake} 珠）已启动！`, 'success')
      }
    },
    [store, notify]
  )

  const handleAcceptDouble = useCallback(() => {
    if (doubleOffer === null) return
    const stake = doubleOffer
    setDoubleOffer(null)
    const r = store.startDoubleChallenge(stake)
    if (!r.ok) {
      notify(r.reason ?? '无法开启翻倍挑战', 'warn')
      return
    }
    soundManager.playFever()
    notify(`翻倍决胜局！亮 6 灯一球冲 +${stake * 2} 珠`, 'success')
  }, [doubleOffer, store, notify])

  const handleToggleSound = useCallback(() => {
    const next = !soundManager.isSoundEnabled()
    soundManager.setSoundEnabled(next)
    setSoundOn(next)
    if (next) soundManager.playCoin()
    notify(next ? '音效已开启' : '音效已静音')
  }, [notify])

  const handleEquipSkin = useCallback((color: string, glow: string) => {
    engineRef.current?.setBallSkin(color, glow)
  }, [])

  const handleMachineApplied = useCallback((machineId: MachineId) => {
    engineRef.current?.applyMachineLayout(machineId)
  }, [])

  const openGadgetShop = useCallback(() => {
    setCardShopTab('gadgets')
    setActiveModal('cards')
  }, [])

  useEffect(() => {
    const anyModalOpen =
      activeModal !== null ||
      (revealingCards !== null && revealingCards.length > 0) ||
      mysteryOffer !== null ||
      doubleOffer !== null ||
      draftChoices !== null
    if (anyModalOpen) return

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      const eng = engineRef.current
      if (!eng || eng.isRushActive) return

      if (e.key === '1') {
        soundManager.playCoin()
        insertBalls(5)
      } else if (e.key === '2') {
        soundManager.playCoin()
        insertBalls(10)
      } else if (e.key === '3') {
        soundManager.playCoin()
        insertBalls(20)
      } else if (e.key === '4') {
        const remain = Math.max(0, CONFIG.bet.max - eng.sm.ctx.betTotal)
        if (remain > 0) {
          soundManager.playCoin()
          insertBalls(remain)
        }
      } else if (e.key === 'Enter') {
        if (eng.sm.phase === 'IDLE' && eng.sm.ctx.betTotal === 0) {
          handleQuickPlay()
        } else if (eng.sm.canStart) {
          soundManager.playCoin()
          handleConfirmBet()
        } else if (eng.sm.phase === 'FIRE' || eng.sm.phase === 'BET_WINDOW') {
          eng.launchWithPower(0.68)
        }
      } else if (e.code === 'Space') {
        e.preventDefault()
        if (
          eng.sm.phase === 'PHYSICS' &&
          eng.sm.machineDef.signatureFeature === 'active_pulse' &&
          !eng.sm.ctx.activePulseUsed
        ) {
          eng.triggerActivePulse()
        } else {
          eng.handleChargeStart()
        }
      }
    }

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        e.preventDefault()
        engineRef.current?.handleChargeEnd()
      }
    }

    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
    }
  }, [
    activeModal,
    revealingCards,
    mysteryOffer,
    doubleOffer,
    draftChoices,
    insertBalls,
    handleQuickPlay,
    handleConfirmBet
  ])

  const sm = engineRef.current?.sm
  const ctx = sm?.ctx
  const phase = sm?.phase ?? 'IDLE'
  const isRushActive = engineRef.current?.isRushActive ?? false
  const player = snap.player
  const activeRun = snap.activeRun
  const machine = getMachineDef(player.activeMachine)
  const inRun = Boolean(activeRun && !activeRun.finished)
  const coreState = store.effectiveCoreState
  const isPulseMachine = machine.signatureFeature === 'active_pulse'
  const canActivePulse =
    !isRushActive &&
    isPulseMachine &&
    phase === 'PHYSICS' &&
    !ctx?.activePulseUsed &&
    !ctx?.isDoubleRound

  return (
    <div className="arcade-shell">
      <div className="device-chassis">
        <CabinetMarquee
          player={player}
          activeRun={activeRun}
          soundOn={soundOn}
          onToggleSound={handleToggleSound}
          onOpenMachines={() => setActiveModal('machines')}
          onOpenArcadeRun={() => setActiveModal('run')}
          onOpenCards={() => {
            setCardShopTab('album')
            setActiveModal('cards')
          }}
          onOpenMissions={() => setActiveModal('missions')}
          onOpenSupply={() => setActiveModal('supply')}
          onOpenSettings={() => setActiveModal('settings')}
        />

        <main className="cabinet-stage">
          <section className="playfield-assembly" aria-label="立式弹珠盘面">
            <div className="cabinet-viewport" ref={viewportRef}>
              <canvas
                id="playfield-canvas"
                ref={canvasRef}
                className="playfield-canvas"
                onPointerDown={(e) => {
                  const eng = engineRef.current
                  if (
                    eng &&
                    eng.sm.phase === 'PHYSICS' &&
                    eng.sm.machineDef.signatureFeature === 'active_pulse' &&
                    !eng.sm.ctx.activePulseUsed
                  ) {
                    eng.triggerActivePulse()
                    return
                  }
                  e.currentTarget.setPointerCapture(e.pointerId)
                  eng?.handleChargeStart()
                }}
                onPointerUp={(e) => {
                  if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                    e.currentTarget.releasePointerCapture(e.pointerId)
                  }
                  engineRef.current?.handleChargeEnd()
                }}
                onPointerCancel={() => engineRef.current?.handleChargeEnd()}
              />

              <div className="cabinet-badge-overlay">
                <div className="badge-group">
                  <span className="live-chip" style={{ borderColor: `${machine.accentHex}88` }}>
                    {machine.code}
                  </span>
                  {inRun && activeRun && (
                    <span className="live-chip fever">
                      RUN {activeRun.roundsPlayed}/{activeRun.maxRounds}
                    </span>
                  )}
                  {ctx?.isFreeRound && (
                    <span className="live-chip card">
                      <SparkleIcon size={11} /> FREE
                    </span>
                  )}
                  {ctx?.isDoubleRound && (
                    <span className="live-chip fever">
                      <FlameIcon size={11} /> 2× DOUBLE
                    </span>
                  )}
                  {ctx?.feverActive && !ctx?.isDoubleRound && (
                    <span className="live-chip fever">
                      <FlameIcon size={11} /> FEVER
                    </span>
                  )}
                </div>

                <div className="badge-group">
                  {machine.signatureFeature === 'golden_rush' && (
                    <span
                      className={`live-chip gold tabular ${
                        ctx?.isGoldenBall || player.goldenBallCharge >= CONFIG.goldenBall.chargeTarget
                          ? 'ready'
                          : ''
                      }`}
                    >
                      {ctx?.isGoldenBall || player.goldenBallCharge >= CONFIG.goldenBall.chargeTarget
                        ? '★ 鎏金 1.5×'
                        : `金球 ${player.goldenBallCharge}/${CONFIG.goldenBall.chargeTarget}`}
                    </span>
                  )}
                  {machine.signatureFeature === 'jackpot' && (
                    <span className="live-chip gold ready tabular">
                      JP {String(player.jackpotPool).padStart(4, '0')}
                    </span>
                  )}
                  {machine.signatureFeature === 'bounty_slots' && (
                    <span className="live-chip card tabular">
                      ⚡ 电弧 {ctx?.bountyPegHits.length ?? 0}/{CONFIG.bountyPegs.comboTarget}
                    </span>
                  )}
                  {machine.signatureFeature === 'modifiers' && (
                    <button
                      id="btn-modifier-draft"
                      type="button"
                      className={`live-chip gold ${ctx?.activeModifiers.length ? 'ready' : ''}`}
                      style={{ pointerEvents: 'auto', cursor: sm?.needsModifierDraft ? 'pointer' : 'default' }}
                      onClick={() => openModifierDraft(null)}
                      title="NO.13 命运改装 3 局契约"
                    >
                      {ctx?.activeModifiers && ctx.activeModifiers.length > 0
                        ? `⚡ ${ctx.activeModifiers
                            .map((id) => CONFIG.modifiers.find((x) => x.id === id)?.name ?? '改装')
                            .join('+')} · ${Math.min(CONFIG.roguelike.cycleRounds, ctx.modifierCycleRound + 1)}/${CONFIG.roguelike.cycleRounds}`
                        : '⚡ 3 选 1 改装'}
                    </button>
                  )}
                  {machine.signatureFeature === 'core_breaker' && (
                    <span className="live-chip gold ready tabular" title={coreState.name}>
                      晶核 Lv.{coreState.level} · {coreState.hp}/{coreState.maxHp}
                    </span>
                  )}
                  {machine.signatureFeature === 'quantum_portal' && (
                    <span className="live-chip card tabular">
                      🌀 跃迁 {ctx?.portalWarps ?? 0}/{CONFIG.quantumPortal.maxWarpsPerBall}
                    </span>
                  )}
                  {machine.signatureFeature === 'active_pulse' && (
                    <span className={`live-chip tabular ${canActivePulse ? 'fever' : 'gold ready'}`}>
                      ⚡ 脉冲 {ctx?.activePulseUsed ? '0/1' : '1/1'}
                    </span>
                  )}
                </div>
              </div>
            </div>
          </section>

          <ControlDeck
            phase={phase}
            mult={ctx?.mult ?? 0}
            betTotal={ctx?.betTotal ?? 0}
            litCount={ctx?.litLanes.length ?? 0}
            windowEndTs={ctx?.windowEndTs ?? 0}
            canStart={sm?.canStart ?? false}
            charging={ctx?.charging ?? false}
            chargeStartTs={ctx?.chargeStartTs ?? 0}
            feverActive={ctx?.feverActive ?? false}
            comboCount={ctx?.comboCount ?? 0}
            isFreeRound={ctx?.isFreeRound ?? false}
            isDoubleRound={ctx?.isDoubleRound ?? false}
            isGoldenBall={ctx?.isGoldenBall ?? false}
            activeModifier={ctx?.activeModifier ?? null}
            activeModifiers={ctx?.activeModifiers ?? []}
            modifierCycleRound={ctx?.modifierCycleRound ?? 0}
            sweetSpotRange={ctx?.sweetSpotRange ?? null}
            isRushActive={isRushActive}
            isPulseMachine={isPulseMachine}
            canActivePulse={canActivePulse}
            activePulseUsed={ctx?.activePulseUsed ?? false}
            portalWarps={ctx?.portalWarps ?? 0}
            gadgetsOwned={store.effectiveGadgets}
            activeGadgets={ctx?.activeGadgets ?? []}
            lastSettle={ctx?.lastSettle ?? null}
            onInsert={insertBalls}
            onQuickPlay={handleQuickPlay}
            onConfirmBet={handleConfirmBet}
            onUseGadget={handleUseGadget}
            onOpenGadgetShop={openGadgetShop}
            onChargeStart={() => engineRef.current?.handleChargeStart()}
            onChargeEnd={() => engineRef.current?.handleChargeEnd()}
            onFire={(power) => engineRef.current?.launchWithPower(power ?? 0.68)}
            onActivePulse={() => engineRef.current?.triggerActivePulse()}
          />
        </main>
      </div>

      <ToastHost toasts={toasts} />

      {draftChoices && draftChoices.length > 0 && (
        <ModifierDraftModal
          choices={draftChoices}
          existingModifiers={ctx?.activeModifiers ?? []}
          cycleRound={ctx?.modifierCycleRound ?? 0}
          canSkip={(ctx?.activeModifiers.length ?? 0) > 0}
          onSelect={handleSelectModifier}
          onSkip={handleSkipSecondModifier}
          onClose={() => {
            pendingDraftActionRef.current = null
            setDraftChoices(null)
          }}
        />
      )}

      {activeModal === 'machines' && (
        <MachineSelectModal
          store={store}
          onClose={() => setActiveModal(null)}
          onMachineApplied={handleMachineApplied}
          onOpenArcadeRun={() => setActiveModal('run')}
          onNotify={notify}
        />
      )}

      {(activeModal === 'run' || activeRun?.finished) && (
        <ArcadeRunModal
          store={store}
          activeRun={activeRun}
          onClose={() => setActiveModal(null)}
          onNotify={notify}
        />
      )}

      {activeModal === 'cards' && (
        <CardShopModal
          store={store}
          initialTab={cardShopTab}
          onClose={() => setActiveModal(null)}
          onEquipSkin={handleEquipSkin}
          onNotify={notify}
        />
      )}

      {activeModal === 'missions' && (
        <MissionsModal
          store={store}
          onClose={() => setActiveModal(null)}
          onNotify={notify}
        />
      )}

      {activeModal === 'supply' && (
        <SupplyModal
          store={store}
          onClose={() => setActiveModal(null)}
          onNotify={notify}
        />
      )}

      {activeModal === 'settings' && (
        <SettingsModal
          store={store}
          soundOn={soundOn}
          onToggleSound={handleToggleSound}
          onClose={() => setActiveModal(null)}
          onNotify={notify}
        />
      )}

      {revealingCards && revealingCards.length > 0 && (
        <CardRevealModal
          cardIds={revealingCards}
          onClose={() => setRevealingCards(null)}
        />
      )}

      {mysteryOffer && mysteryOffer.length > 0 && (
        <MysteryBonusModal
          options={mysteryOffer}
          onStartFreeRound={handleStartFreeRound}
          onSkip={() => setMysteryOffer(null)}
        />
      )}

      {doubleOffer !== null && !revealingCards && !activeRun?.finished && (
        <DoubleChallengeModal
          wonBalls={doubleOffer}
          onAccept={handleAcceptDouble}
          onDecline={() => setDoubleOffer(null)}
        />
      )}
    </div>
  )
}
