import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { CONFIG, getMachineDef, type GadgetId, type MachineId } from './config/config'
import type { GameMode } from './game/core/types'
import { GameEngine } from './game/GameEngine'
import { soundManager } from './audio/soundManager'
import { GameStore, useGameStore } from './store/gameStore'
import CabinetMarquee from './components/CabinetMarquee'
import ControlDeck from './components/ControlDeck'
import SpringPlunger from './components/SpringPlunger'
import ToastHost, { type ToastItem } from './components/ToastHost'
import CardShopModal from './components/modals/CardShopModal'
import MissionsModal from './components/modals/MissionsModal'
import SupplyModal from './components/modals/SupplyModal'
import SettingsModal from './components/modals/SettingsModal'
import CardRevealModal from './components/modals/CardRevealModal'
import MysteryBonusModal from './components/modals/MysteryBonusModal'
import DoubleChallengeModal from './components/modals/DoubleChallengeModal'
import MachineSelectModal from './components/modals/MachineSelectModal'
import { FlameIcon, SparkleIcon } from './components/Icons'

type ActiveModal = 'machines' | 'cards' | 'missions' | 'supply' | 'settings' | null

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
      onSettle: (result, roundCtx) => {
        store.handleSettle(result, roundCtx)
        if (result.cardIds && result.cardIds.length > 0) {
          window.setTimeout(() => {
            setRevealingCards(result.cardIds)
          }, 750)
        }
      },
      onBumperReward: store.handleBumperReward,
      onBumperOverdrive: (bonusBalls) => {
        store.handleBumperReward(bonusBalls)
        notify(`黄金钉充能满格！弹珠喷泉 +${bonusBalls} 珠`, 'success')
      },
      onOverload: (mult) => {
        notify(`电路过载！${mult}× 高倍额外点亮 1 盏红灯`, 'success')
      },
      onGateHit: (mode) => {
        notify(
          mode === 'card'
            ? `穿过滑动奖励门！本局额外 +${CONFIG.bonusGate.cardBonus} 张赠卡`
            : `穿过滑动奖励门！本局倍数即时 +${CONFIG.bonusGate.multBonus}×`,
          'success'
        )
      },
      onRoundComplete: (lastSettle, roundCtx) => {
        if (
          lastSettle &&
          lastSettle.isWin &&
          !roundCtx.isDoubleRound &&
          roundCtx.mode === 'ball' &&
          lastSettle.winBalls >= CONFIG.doubleChallenge.minWinBalls
        ) {
          setDoubleOffer(lastSettle.winBalls)
          return
        }
        if (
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
      },
      getMode: () => store.player.mode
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

  const handleQuickPlay = useCallback(() => {
    const eng = engineRef.current
    if (!eng || eng.sm.phase !== 'IDLE') return
    soundManager.playCoin()
    if (insertBalls(CONFIG.bet.min)) {
      if (eng.sm.canStart) {
        eng.sm.dispatch({ t: 'CONFIRM_BET' })
      }
    }
  }, [insertBalls])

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

  const handleToggleMode = useCallback(
    (target: GameMode) => {
      if (store.player.mode === target) return
      if (!store.toggleMode()) {
        notify('本局开局后无法切换模式', 'warn')
      } else {
        soundManager.vibrate('light')
        notify(target === 'card' ? '已切换至卡片模式（命中率 ×3）' : '已切换至弹珠模式（高额退珠）')
      }
    },
    [store, notify]
  )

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
      doubleOffer !== null
    if (anyModalOpen) return

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      const eng = engineRef.current
      if (!eng) return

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
          eng.sm.dispatch({ t: 'CONFIRM_BET' })
        } else if (eng.sm.phase === 'FIRE' || eng.sm.phase === 'BET_WINDOW') {
          eng.launchWithPower(0.68)
        }
      } else if (e.code === 'Space') {
        e.preventDefault()
        eng.handleChargeStart()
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
  }, [activeModal, revealingCards, mysteryOffer, doubleOffer, insertBalls, handleQuickPlay])

  const sm = engineRef.current?.sm
  const ctx = sm?.ctx
  const phase = sm?.phase ?? 'IDLE'
  const plungerActive = phase === 'FIRE' || phase === 'BET_WINDOW'
  const player = snap.player
  const machine = getMachineDef(player.activeMachine)

  return (
    <div className="arcade-shell">
      <div className="device-chassis">
        <CabinetMarquee
          player={player}
          soundOn={soundOn}
          onToggleSound={handleToggleSound}
          onOpenMachines={() => setActiveModal('machines')}
          onOpenCards={() => {
            setCardShopTab('album')
            setActiveModal('cards')
          }}
          onOpenMissions={() => setActiveModal('missions')}
          onOpenSupply={() => setActiveModal('supply')}
          onOpenSettings={() => setActiveModal('settings')}
        />

        <main className="cabinet-stage">
          <section className="playfield-assembly" aria-label="立式弹珠盘面与拉杆">
            <div className="cabinet-viewport" ref={viewportRef}>
              <canvas
                id="playfield-canvas"
                ref={canvasRef}
                className="playfield-canvas"
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId)
                  engineRef.current?.handleChargeStart()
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
                <span className="live-chip" style={{ borderColor: `${machine.accentHex}99` }}>
                  {machine.code}
                </span>
                <span className={`live-chip ${player.mode === 'card' ? 'card' : ''}`}>
                  {player.mode === 'card' ? 'CARD ×3' : 'BALL'}
                </span>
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
            </div>

            <SpringPlunger
              active={plungerActive}
              onPowerChange={(p) => engineRef.current?.setExternalPower(p)}
              onLaunch={(power) => engineRef.current?.launchWithPower(power)}
            />
          </section>

          <ControlDeck
            phase={phase}
            mult={ctx?.mult ?? 0}
            betTotal={ctx?.betTotal ?? 0}
            litCount={ctx?.litLanes.length ?? 0}
            windowEndTs={ctx?.windowEndTs ?? 0}
            mode={player.mode}
            canStart={sm?.canStart ?? false}
            feverActive={ctx?.feverActive ?? false}
            comboCount={ctx?.comboCount ?? 0}
            isFreeRound={ctx?.isFreeRound ?? false}
            isDoubleRound={ctx?.isDoubleRound ?? false}
            gadgetsOwned={player.gadgets}
            activeGadgets={ctx?.activeGadgets ?? []}
            lastSettle={ctx?.lastSettle ?? null}
            onInsert={insertBalls}
            onQuickPlay={handleQuickPlay}
            onConfirmBet={() => sm?.dispatch({ t: 'CONFIRM_BET' })}
            onToggleMode={handleToggleMode}
            onUseGadget={handleUseGadget}
            onOpenGadgetShop={openGadgetShop}
            onChargeStart={() => engineRef.current?.handleChargeStart()}
            onChargeEnd={() => engineRef.current?.handleChargeEnd()}
            onFire={(power) => engineRef.current?.launchWithPower(power ?? 0.68)}
          />
        </main>
      </div>

      <ToastHost toasts={toasts} />

      {activeModal === 'machines' && (
        <MachineSelectModal
          store={store}
          onClose={() => setActiveModal(null)}
          onMachineApplied={handleMachineApplied}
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

      {doubleOffer !== null && !revealingCards && (
        <DoubleChallengeModal
          wonBalls={doubleOffer}
          onAccept={handleAcceptDouble}
          onDecline={() => setDoubleOffer(null)}
        />
      )}
    </div>
  )
}
