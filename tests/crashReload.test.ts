/**
 * v2.0 (lot L4, constat I10) — décision de recharger une fenêtre dont le renderer a planté
 * (src/main/crashReload.ts). Le câblage dans windows.ts est couvert par
 * tests/windowsMain.test.ts.
 */
import { describe, expect, it } from 'vitest'
import {
  CRASH_RELOAD_MIN_INTERVAL_MS,
  crashReloadDecision,
  RENDER_GONE_REASONS,
  safeGoneReason
} from '../src/main/crashReload'

const base = { quitting: false, destroyed: false, now: 1_000_000 }

describe('crashReloadDecision', () => {
  it('sortie normale du renderer : pas de rechargement', () => {
    expect(crashReloadDecision({ ...base, reason: 'clean-exit' })).toBe('clean-exit')
  })

  it('application en train de quitter : pas de rechargement', () => {
    expect(crashReloadDecision({ ...base, reason: 'crashed', quitting: true })).toBe('quitting')
  })

  it('fenêtre détruite : pas de rechargement', () => {
    expect(crashReloadDecision({ ...base, reason: 'crashed', destroyed: true })).toBe('destroyed')
  })

  it('premier plantage : rechargement', () => {
    expect(crashReloadDecision({ ...base, reason: 'crashed', lastReloadAt: null })).toBe('reload')
    expect(crashReloadDecision({ ...base, reason: 'crashed' })).toBe('reload')
  })

  it('second plantage à 59 999 ms : refus ; à 60 000 ms : rechargement', () => {
    const lastReloadAt = base.now
    expect(CRASH_RELOAD_MIN_INTERVAL_MS).toBe(60_000)
    expect(crashReloadDecision({ ...base, reason: 'crashed', lastReloadAt, now: lastReloadAt + 59_999 })).toBe(
      'too-soon'
    )
    expect(crashReloadDecision({ ...base, reason: 'crashed', lastReloadAt, now: lastReloadAt + 60_000 })).toBe(
      'reload'
    )
  })

  it('intervalle minimal injecté', () => {
    expect(crashReloadDecision({ ...base, reason: 'oom', lastReloadAt: base.now - 10, minIntervalMs: 10 })).toBe(
      'reload'
    )
    expect(crashReloadDecision({ ...base, reason: 'oom', lastReloadAt: base.now - 9, minIntervalMs: 10 })).toBe(
      'too-soon'
    )
  })

  it('raison absente ou inconnue : vaut un plantage (rechargement)', () => {
    expect(crashReloadDecision({ ...base })).toBe('reload')
    expect(crashReloadDecision({ ...base, reason: undefined })).toBe('reload')
    expect(crashReloadDecision({ ...base, reason: 'nouvelle-raison' })).toBe('reload')
    expect(crashReloadDecision({ ...base, reason: 42 })).toBe('reload')
  })

  it('chacune des sept autres raisons d’Electron : rechargement', () => {
    const others = RENDER_GONE_REASONS.filter((reason) => reason !== 'clean-exit')
    expect(others).toEqual([
      'abnormal-exit',
      'killed',
      'crashed',
      'oom',
      'launch-failed',
      'integrity-failure',
      'memory-eviction'
    ])
    for (const reason of others) expect(crashReloadDecision({ ...base, reason })).toBe('reload')
  })

  it('horloge revenue en arrière : le rechargement n’est pas bloqué', () => {
    expect(crashReloadDecision({ ...base, reason: 'crashed', lastReloadAt: base.now + 3_600_000 })).toBe('reload')
  })

  it('l’ordre des refus : sortie normale, puis fermeture, puis fenêtre détruite', () => {
    expect(crashReloadDecision({ ...base, reason: 'clean-exit', quitting: true, destroyed: true })).toBe('clean-exit')
    expect(crashReloadDecision({ ...base, reason: 'crashed', quitting: true, destroyed: true })).toBe('quitting')
    expect(
      crashReloadDecision({ ...base, reason: 'crashed', destroyed: true, lastReloadAt: base.now - 1 })
    ).toBe('destroyed')
  })
})

describe('safeGoneReason', () => {
  it('garde les raisons d’Electron, remplace tout texte libre par « unknown »', () => {
    for (const reason of RENDER_GONE_REASONS) expect(safeGoneReason(reason)).toBe(reason)
    expect(safeGoneReason(undefined)).toBe('unknown')
    expect(safeGoneReason('')).toBe('unknown')
    expect(safeGoneReason('Crashed')).toBe('unknown')
    expect(safeGoneReason('crashed\n{"t":"x"}')).toBe('unknown')
    expect(safeGoneReason('a'.repeat(33))).toBe('unknown')
    expect(safeGoneReason({ reason: 'crashed' })).toBe('unknown')
  })
})
