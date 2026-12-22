import { useCallback, useRef, useState, type PointerEvent } from 'react'
import { soundManager } from '../audio/soundManager'

export interface SpringPlungerProps {
  active: boolean
  onPowerChange?: (power: number | null) => void
  onLaunch: (power: number) => void
}

const MAX_DRAG_PX = 76
const NUM_LEDS = 8
const RATCHET_STEPS = 8

export default function SpringPlunger({ active, onPowerChange, onLaunch }: SpringPlungerProps) {
  const [pullDist, setPullDist] = useState(0)
  const [isPulling, setIsPulling] = useState(false)
  const [isSnapping, setIsSnapping] = useState(false)
  const startYRef = useRef(0)
  const lastRatchetRef = useRef(0)
  const pullDistRef = useRef(0)

  const power = Math.min(1, pullDist / MAX_DRAG_PX)

  const handlePointerDown = useCallback(
    (e: PointerEvent<HTMLDivElement>) => {
      if (!active) return
      e.stopPropagation()
      e.currentTarget.setPointerCapture(e.pointerId)
      startYRef.current = e.clientY
      lastRatchetRef.current = 0
      pullDistRef.current = 0
      setIsPulling(true)
      setIsSnapping(false)
      onPowerChange?.(0.05)
    },
    [active, onPowerChange]
  )

  const handlePointerMove = useCallback(
    (e: PointerEvent<HTMLDivElement>) => {
      if (!active || !isPulling) return
      e.stopPropagation()
      const dy = Math.max(0, Math.min(MAX_DRAG_PX, e.clientY - startYRef.current))
      pullDistRef.current = dy
      setPullDist(dy)

      const currentPower = dy / MAX_DRAG_PX
      onPowerChange?.(currentPower)
      const step = Math.floor(currentPower * RATCHET_STEPS)
      if (step > lastRatchetRef.current) {
        lastRatchetRef.current = step
        soundManager.playRatchetClick(currentPower)
      }
    },
    [active, isPulling, onPowerChange]
  )

  const finishPull = useCallback(
    (e: PointerEvent<HTMLDivElement>) => {
      if (!active || !isPulling) return
      e.stopPropagation()
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId)
      }
      setIsPulling(false)
      onPowerChange?.(null)

      const dist = pullDistRef.current
      const finalPower = Math.min(1, dist / MAX_DRAG_PX)
      if (finalPower >= 0.14) {
        onLaunch(finalPower)
      } else if (dist < 10) {
        // 轻点快捷发射
        onLaunch(0.7)
      }

      setIsSnapping(true)
      pullDistRef.current = 0
      setPullDist(0)
      window.setTimeout(() => setIsSnapping(false), 260)
    },
    [active, isPulling, onLaunch, onPowerChange]
  )

  const springHeight = Math.max(20, 74 - pullDist * 0.7)

  return (
    <div
      id="spring-plunger"
      role="slider"
      aria-label="机械弹簧拉杆"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(power * 100)}
      aria-disabled={!active}
      className={`plunger-dock ${active ? '' : 'locked'} ${isPulling ? 'pulling' : ''} ${
        isSnapping ? 'snapping' : ''
      }`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishPull}
      onPointerCancel={finishPull}
    >
      <div className="plunger-body">
        <div className="plunger-leds" aria-hidden="true">
          {Array.from({ length: NUM_LEDS }).map((_, idx) => {
            const fromBottom = NUM_LEDS - 1 - idx
            const threshold = fromBottom / NUM_LEDS
            const isLit = active && power > threshold
            const zone = idx < 2 ? 'high' : idx < 5 ? 'mid' : 'low'
            return <span key={idx} className={`plunger-led ${isLit ? 'lit' : ''} ${zone}`} />
          })}
        </div>

        <div className="plunger-track">
          <div
            className="plunger-spring"
            style={{ height: `${springHeight}px` }}
            aria-hidden="true"
          >
            {Array.from({ length: 6 }).map((_, idx) => (
              <span key={idx} className="plunger-coil" />
            ))}
          </div>

          <div
            className="plunger-shaft"
            style={{ transform: `translateY(${pullDist * 0.45}px)` }}
            aria-hidden="true"
          />

          <div
            className="plunger-knob"
            style={{ transform: `translateY(${pullDist * 0.48}px)` }}
          >
            {active ? (power > 0.05 ? `${Math.round(power * 100)}` : 'PULL') : 'LOCK'}
          </div>
        </div>
      </div>

      <span className="plunger-caption">
        {active ? (power > 0.05 ? '松手发射' : '下拉拉杆') : '待命'}
      </span>
    </div>
  )
}
