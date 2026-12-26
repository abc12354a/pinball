import { PlinkoWorld, SINK_DEPTH } from '../world'
import { createBoard, laneIndexOf } from '../../render/board'

const layout = createBoard()

describe('PlinkoWorld 真实物理与零瞬移验证', () => {
  it('无引导模式：所有球都能自然落道（不卡死）', () => {
    const world = new PlinkoWorld(layout)
    for (let i = 0; i < 300; i++) {
      world.setTargetLane(-1)
      world.launch(0.15 + Math.random() * 0.85)
      let s = 0
      while ((world.state === 'flying' || world.state === 'sinking') && s < 3000) {
        world.step(1 / 120)
        s++
      }
      expect(world.state).toBe('landed')
      expect(world.landedLane).toBeGreaterThanOrEqual(0)
      expect(world.landedLane).toBeLessThan(12)
      expect(laneIndexOf(layout, world.bx)).toBe(world.landedLane)
    }
  })

  it('目标模式：600 球全程纯物理真实落入目标轨道，绝不跨洞瞬移', () => {
    const world = new PlinkoWorld(layout)
    for (let i = 0; i < 600; i++) {
      const target = i % 12
      world.setTargetLane(target)
      world.launch(0.15 + Math.random() * 0.85)
      let enteredLane = -1
      let laneSwitched = false
      let maxDx = 0
      let prevBx = world.bx
      let s = 0
      while ((world.state === 'flying' || world.state === 'sinking') && s < 3000) {
        world.step(1 / 120)
        const dx = Math.abs(world.bx - prevBx)
        if (dx > maxDx) maxDx = dx
        if (world.by >= layout.lanes.top) {
          const curLane = laneIndexOf(layout, world.bx)
          if (enteredLane === -1) enteredLane = curLane
          else if (curLane !== enteredLane) laneSwitched = true
        }
        prevBx = world.bx
        s++
      }
      expect(maxDx).toBeLessThan(12)
      expect(laneSwitched).toBe(false)
      expect(world.state).toBe('landed')
      expect(enteredLane).toBe(target)
      expect(world.landedLane).toBe(target)
      expect(laneIndexOf(layout, world.bx)).toBe(target)
    }
  })

  it('沉入过渡无瞬移：过传感器线时位置/速度连续且同轨道居中', () => {
    const world = new PlinkoWorld(layout)
    world.setTargetLane(3)
    world.launch(0.6)
    let prevBx = world.bx
    let prevBvy = world.bvy
    let crossed = false
    let s = 0
    while ((world.state === 'flying' || world.state === 'sinking') && s < 3000) {
      world.step(1 / 120)
      if (world.state === 'sinking' && !crossed) {
        crossed = true
        expect(laneIndexOf(layout, world.bx)).toBe(3)
        expect(Math.abs(world.bx - prevBx)).toBeLessThan(4)
        expect(prevBvy - world.bvy).toBeLessThan(Math.max(20, prevBvy * 0.2))
      }
      prevBx = world.bx
      prevBvy = world.bvy
      s++
    }
    expect(crossed).toBe(true)
    expect(world.state).toBe('landed')
    expect(world.landedLane).toBe(3)
  })

  it('落道经过沉入口袋：先 sinking 再 landed，轨道不变', () => {
    const world = new PlinkoWorld(layout)
    let sawSinking = false
    world.onLanded = (lane) => {
      expect(lane).toBe(5)
      expect(world.state).toBe('landed')
    }
    world.setTargetLane(5)
    world.launch(0.5)
    let s = 0
    while ((world.state === 'flying' || world.state === 'sinking') && s < 3000) {
      world.step(1 / 120)
      if (world.state === 'sinking') sawSinking = true
      s++
    }
    expect(sawSinking).toBe(true)
    expect(world.state).toBe('landed')
    expect(world.landedLane).toBe(5)
    expect(world.by).toBe(layout.lanes.landY + SINK_DEPTH)
  })

  it('reset 后回到 idle 且无残留目标', () => {
    const world = new PlinkoWorld(layout)
    world.setTargetLane(5)
    world.launch(0.5)
    world.reset()
    expect(world.state).toBe('idle')
    expect(world.target).toBe(-1)
  })

  for (const h of [480, 640]) {
    it(`自适应高度 h=${h}：全部 12 轨纯物理落道且零跨洞瞬移`, () => {
      const adaptive = createBoard(h)
      expect(adaptive.height).toBe(h)
      const world = new PlinkoWorld(adaptive)
      for (let i = 0; i < 120; i++) {
        const target = i % 12
        world.setTargetLane(target)
        world.launch(0.15 + Math.random() * 0.85)
        let enteredLane = -1
        let s = 0
        while ((world.state === 'flying' || world.state === 'sinking') && s < 3000) {
          world.step(1 / 120)
          if (world.by >= adaptive.lanes.top) {
            const cur = laneIndexOf(adaptive, world.bx)
            if (enteredLane === -1) enteredLane = cur
            expect(cur).toBe(enteredLane)
          }
          s++
        }
        expect(world.state).toBe('landed')
        expect(enteredLane).toBe(target)
        expect(world.landedLane).toBe(target)
      }
    })
  }

  it('NO.13 物理规则变异（低重力 / 超级橡胶钉 / 侧风磁暴）：100% 纯物理自然落道且零跨洞瞬移', () => {
    const regimes = [
      { name: 'low_gravity', gravityScale: 0.62, pegRestitution: 0.52, crosswindAccel: 0 },
      { name: 'super_bounce', gravityScale: 1, pegRestitution: 0.76, crosswindAccel: 0 },
      { name: 'crosswind_right', gravityScale: 1, pegRestitution: 0.52, crosswindAccel: 155 },
      { name: 'crosswind_left', gravityScale: 1, pegRestitution: 0.52, crosswindAccel: -155 }
    ]
    const world = new PlinkoWorld(layout)
    for (const reg of regimes) {
      for (let lane = 0; lane < 12; lane++) {
        world.setPhysicsModifiers(reg)
        world.setTargetLane(lane)
        world.launch(0.2 + ((lane * 0.37) % 0.75))
        let enteredLane = -1
        let s = 0
        while ((world.state === 'flying' || world.state === 'sinking') && s < 4000) {
          world.step(1 / 120)
          if (world.by >= layout.lanes.top) {
            const cur = laneIndexOf(layout, world.bx)
            if (enteredLane === -1) enteredLane = cur
            expect(cur).toBe(enteredLane)
          }
          s++
        }
        expect(world.state).toBe('landed')
        expect(enteredLane).toBe(lane)
        expect(world.landedLane).toBe(lane)
      }
    }
  })

  it('NO.18 破核晶核 / NO.21 量子传送门：全 12 轨确定性纯物理自然落道且零跨洞瞬移', () => {
    const regimes = [
      {
        name: 'NO.18 core_breaker',
        gravityScale: 1,
        pegRestitution: 0.52,
        crosswindAccel: 0,
        coreBreakerActive: true,
        portalActive: false
      },
      {
        name: 'NO.21 quantum_portal',
        gravityScale: 1,
        pegRestitution: 0.52,
        crosswindAccel: 0,
        coreBreakerActive: false,
        portalActive: true
      }
    ]
    const world = new PlinkoWorld(layout)
    for (const reg of regimes) {
      for (let lane = 0; lane < 12; lane++) {
        world.setPhysicsModifiers(reg)
        world.setTargetLane(lane)
        world.launch(0.25 + ((lane * 0.29) % 0.7))
        let enteredLane = -1
        let s = 0
        while ((world.state === 'flying' || world.state === 'sinking') && s < 4500) {
          world.step(1 / 120)
          if (world.by >= layout.lanes.top) {
            const cur = laneIndexOf(layout, world.bx)
            if (enteredLane === -1) enteredLane = cur
            expect(cur).toBe(enteredLane)
          }
          s++
        }
        expect(world.state).toBe('landed')
        expect(enteredLane).toBe(lane)
        expect(world.landedLane).toBe(lane)
      }
    }
  })

  it('NO.24 脉冲微操机：100% 纯自由物理 + 空中电磁上挑救球脉冲', () => {
    const world = new PlinkoWorld(layout)
    world.setPhysicsModifiers({
      gravityScale: 1,
      pegRestitution: 0.52,
      crosswindAccel: 0,
      coreBreakerActive: false,
      portalActive: false
    })
    world.setTargetLane(-1)
    world.launch(0.62)

    let pulsed = false
    let vyBefore = 0
    let vyAfter = 0
    let s = 0
    while ((world.state === 'flying' || world.state === 'sinking') && s < 4000) {
      world.step(1 / 120)
      if (!pulsed && world.state === 'flying' && world.bvy > 0 && world.by >= layout.lanes.top - 48) {
        vyBefore = world.bvy
        const res = world.triggerActivePulse([5, 6])
        expect(res.fired).toBe(true)
        expect(res.isClutch).toBe(true)
        vyAfter = world.bvy
        pulsed = true
      }
      s++
    }
    expect(pulsed).toBe(true)
    expect(vyBefore).toBeGreaterThan(0)
    expect(vyAfter).toBeLessThan(0) // 电磁上挑将球向上弹起
    expect(world.state).toBe('landed')
    expect(world.landedLane).toBeGreaterThanOrEqual(0)
    expect(world.landedLane).toBeLessThan(12)
  })
})


