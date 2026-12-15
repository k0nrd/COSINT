/**
 * v2.0 — une application, plusieurs fenêtres : logique pure du processus principal
 * (src/main/windowsCore.ts). Registre des fenêtres et acheminement (action de menu →
 * la bonne fenêtre, événement → la fenêtre qui l'attend, état commun → toutes), second
 * lancement, verrou d'instance et dossier de données du développement, test de démarrage
 * (profil de remplacement, aucune recherche de mise à jour), garde « un tableau = une
 * fenêtre », politique réseau à échec fermé, opérations en vol partagées, placement en
 * cascade.
 */
import { describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import {
  BoardClaims,
  CASCADE_OFFSET,
  InFlight,
  NetworkPolicy,
  WindowRegistry,
  boardBusyText,
  boardIntent,
  cascadeBounds,
  devUserDataOverride,
  handleSecondInstance,
  isValidBoardId,
  shouldCheckForUpdates,
  startupRole,
  wantsSingleInstanceLock,
  windowLang,
  type WindowPort
} from '../src/main/windowsCore'

interface FakeWindow extends WindowPort {
  sent: Array<[string, unknown]>
  destroyed: boolean
  failSend: boolean
}

function fakeWindow(id: number): FakeWindow {
  const win: FakeWindow = {
    id,
    sent: [],
    destroyed: false,
    failSend: false,
    isDestroyed: () => win.destroyed,
    send: (channel, payload) => {
      if (win.failSend) throw new Error('Object has been destroyed')
      win.sent.push([channel, payload])
    }
  }
  return win
}

describe('WindowRegistry — à quelle fenêtre va quoi', () => {
  it('une action de menu va à la fenêtre du clic, pas aux autres', () => {
    const registry = new WindowRegistry<FakeWindow>()
    const a = fakeWindow(1)
    const b = fakeWindow(2)
    registry.add(a)
    registry.add(b)
    const target = registry.actionTarget(2, 1)
    expect(target).toBe(b)
    registry.sendTo(target!.id, 'menu:action', 'export-png')
    expect(b.sent).toEqual([['menu:action', 'export-png']])
    expect(a.sent).toEqual([])
  })

  it('sans fenêtre de clic : celle qui a le focus, puis la dernière à l’avoir eu', () => {
    const registry = new WindowRegistry<FakeWindow>()
    const a = fakeWindow(1)
    const b = fakeWindow(2)
    registry.add(a)
    registry.add(b)
    expect(registry.actionTarget(null, 2)).toBe(b)
    // Focus parti hors de l'application (outils de développement détachés, dialogue).
    registry.markFocused(2)
    registry.markFocused(1)
    expect(registry.actionTarget(null, null)).toBe(a)
    registry.markFocused(2)
    expect(registry.actionTarget(null, null)).toBe(b)
  })

  it('ne vise jamais une fenêtre fermée ou détruite', () => {
    const registry = new WindowRegistry<FakeWindow>()
    const a = fakeWindow(1)
    const b = fakeWindow(2)
    registry.add(a)
    registry.add(b)
    registry.markFocused(2)
    b.destroyed = true
    expect(registry.actionTarget(2, 2)).toBe(a)
    registry.remove(2)
    expect(registry.actionTarget(null, null)).toBe(a)
    expect(registry.count()).toBe(1)
    registry.remove(1)
    expect(registry.actionTarget(1, 1)).toBeNull()
    expect(registry.count()).toBe(0)
  })

  it('fermer la fenêtre active redonne la main à une fenêtre restante', () => {
    const registry = new WindowRegistry<FakeWindow>()
    const a = fakeWindow(1)
    const b = fakeWindow(2)
    const c = fakeWindow(3)
    for (const win of [a, b, c]) registry.add(win)
    registry.markFocused(3)
    registry.remove(3)
    expect(registry.actionTarget(null, null)).toBe(b)
  })

  it('un événement de recherche ne va qu’à la fenêtre qui l’a lancée', () => {
    const registry = new WindowRegistry<FakeWindow>()
    const a = fakeWindow(1)
    const b = fakeWindow(2)
    registry.add(a)
    registry.add(b)
    expect(registry.sendTo(1, 'modules:event', { runId: 'r1', type: 'done' })).toBe(true)
    expect(a.sent).toHaveLength(1)
    expect(b.sent).toHaveLength(0)
    // Fenêtre fermée entre-temps : aucun envoi, aucune exception.
    a.destroyed = true
    expect(registry.sendTo(1, 'modules:event', {})).toBe(false)
    expect(registry.sendTo(99, 'modules:event', {})).toBe(false)
  })

  it('un état commun est diffusé à toutes les fenêtres vivantes, sauf l’origine', () => {
    const registry = new WindowRegistry<FakeWindow>()
    const a = fakeWindow(1)
    const b = fakeWindow(2)
    const c = fakeWindow(3)
    const d = fakeWindow(4)
    for (const win of [a, b, c, d]) registry.add(win)
    c.destroyed = true
    d.failSend = true
    expect(registry.broadcast('shared:changed', 'addons', 1)).toBe(1)
    expect(a.sent).toEqual([])
    expect(b.sent).toEqual([['shared:changed', 'addons']])
    expect(c.sent).toEqual([])
    // Sans exclusion : tout le monde (mise à jour disponible).
    expect(registry.broadcast('update:status', { state: 'available', version: '2.0.1' })).toBe(2)
    expect(a.sent).toHaveLength(1)
    expect(b.sent).toHaveLength(2)
  })
})

describe('démarrage — instance unique', () => {
  it('le verrou est demandé, sauf en smoke-test', () => {
    expect(wantsSingleInstanceLock({})).toBe(true)
    expect(wantsSingleInstanceLock({ COSINT_SMOKE: '0' })).toBe(true)
    expect(wantsSingleInstanceLock({ COSINT_SMOKE: '1' })).toBe(false)
  })

  it('sans le verrou, le processus passe la main à l’instance en cours', () => {
    expect(startupRole(true, true)).toBe('primary')
    expect(startupRole(true, false)).toBe('handoff')
    // Smoke-test : pas de verrou demandé, toujours autonome.
    expect(startupRole(false, false)).toBe('primary')
  })

  it('COSINT_USER_DATA ne vaut qu’en développement et pour un chemin absolu', () => {
    const abs = process.platform === 'win32' ? 'C:\\tmp\\cosint-dev' : '/tmp/cosint-dev'
    expect(devUserDataOverride({ COSINT_USER_DATA: abs }, false, isAbsolute)).toBe(abs)
    expect(devUserDataOverride({ COSINT_USER_DATA: `  ${abs} ` }, false, isAbsolute)).toBe(abs)
    expect(devUserDataOverride({ COSINT_USER_DATA: abs }, true, isAbsolute)).toBeNull()
    expect(devUserDataOverride({ COSINT_USER_DATA: 'relatif/dossier' }, false, isAbsolute)).toBeNull()
    expect(devUserDataOverride({ COSINT_USER_DATA: '   ' }, false, isAbsolute)).toBeNull()
    expect(devUserDataOverride({}, false, isAbsolute)).toBeNull()
  })

  it('dans l’application empaquetée, COSINT_USER_DATA ne vaut que pendant un test de démarrage', () => {
    const abs = process.platform === 'win32' ? 'C:\\tmp\\cosint-dev' : '/tmp/cosint-dev'
    const packaged = (env: Record<string, string | undefined>) => devUserDataOverride(env, true, isAbsolute)
    expect(packaged({ COSINT_SMOKE: '1', COSINT_USER_DATA: abs })).toBe(abs)
    // Valeur exacte « 1 » exigée, comme pour le verrou d'instance unique.
    expect(packaged({ COSINT_USER_DATA: abs })).toBeNull()
    for (const smoke of ['0', 'true', '']) {
      expect(packaged({ COSINT_SMOKE: smoke, COSINT_USER_DATA: abs })).toBeNull()
    }
    // Même pendant un test de démarrage : jamais un chemin relatif, vide ou absent.
    expect(packaged({ COSINT_SMOKE: '1', COSINT_USER_DATA: 'relatif/dossier' })).toBeNull()
    expect(packaged({ COSINT_SMOKE: '1', COSINT_USER_DATA: '' })).toBeNull()
    expect(packaged({ COSINT_SMOKE: '1', COSINT_USER_DATA: '   ' })).toBeNull()
    expect(packaged({ COSINT_SMOKE: '1' })).toBeNull()
    // En développement, rien ne change.
    expect(devUserDataOverride({ COSINT_SMOKE: '1', COSINT_USER_DATA: abs }, false, isAbsolute)).toBe(abs)
  })

  it('la vérification de mise à jour ne part jamais pendant un test de démarrage', () => {
    const user = { env: {}, isPackaged: true, enabled: true, alreadyStarted: false }
    expect(shouldCheckForUpdates(user)).toBe(true)
    expect(shouldCheckForUpdates({ ...user, env: { COSINT_SMOKE: '1' } })).toBe(false)
    // Les conditions d'avant tiennent toujours.
    expect(shouldCheckForUpdates({ ...user, isPackaged: false })).toBe(false)
    expect(shouldCheckForUpdates({ ...user, enabled: false })).toBe(false)
    expect(shouldCheckForUpdates({ ...user, enabled: 'true' })).toBe(false)
    expect(shouldCheckForUpdates({ ...user, alreadyStarted: true })).toBe(false)
  })

  it('updater.ts passe par cette règle avant toute recherche de mise à jour', () => {
    // Garde-fou de câblage : updater.ts importe Electron, il ne se charge pas sous Node.
    const source = readFileSync(join(__dirname, '..', 'src', 'main', 'updater.ts'), 'utf8')
    const rule = source.indexOf('if (!shouldCheckForUpdates(')
    expect(rule).toBeGreaterThan(-1)
    // Un seul appel à la recherche, et il vient après la règle.
    expect(source.match(/\.checkForUpdates\(/g)).toHaveLength(1)
    expect(source.indexOf('.checkForUpdates(')).toBeGreaterThan(rule)
  })

  it('un second lancement ouvre UNE fenêtre de plus et la met au premier plan', () => {
    const opened: string[] = []
    const focused: string[] = []
    const win = handleSecondInstance({
      isQuitting: () => false,
      openWindow: () => {
        opened.push('w2')
        return 'w2'
      },
      focus: (w) => focused.push(w)
    })
    expect(win).toBe('w2')
    expect(opened).toEqual(['w2'])
    expect(focused).toEqual(['w2'])
  })

  it('un second lancement pendant la fermeture n’ouvre rien', () => {
    const openWindow = vi.fn(() => 'w')
    const focus = vi.fn()
    expect(handleSecondInstance({ isQuitting: () => true, openWindow, focus })).toBeNull()
    expect(openWindow).not.toHaveBeenCalled()
    expect(focus).not.toHaveBeenCalled()
  })

  it('un second lancement pendant la fermeture demande un redémarrage après l’arrêt', () => {
    const openWindow = vi.fn(() => 'w')
    const relaunchAfterQuit = vi.fn()
    expect(handleSecondInstance({ isQuitting: () => true, openWindow, focus: vi.fn(), relaunchAfterQuit })).toBeNull()
    expect(relaunchAfterQuit).toHaveBeenCalledTimes(1)
    expect(openWindow).not.toHaveBeenCalled()
    // Hors fermeture : une fenêtre, jamais de redémarrage.
    expect(handleSecondInstance({ isQuitting: () => false, openWindow, focus: vi.fn(), relaunchAfterQuit })).toBe('w')
    expect(relaunchAfterQuit).toHaveBeenCalledTimes(1)
  })
})

describe('BoardClaims — un tableau, une fenêtre', () => {
  it('la seconde fenêtre est refusée et apprend qui tient le tableau', () => {
    const claims = new BoardClaims()
    expect(claims.claim('local-abc', 1)).toEqual({ ok: true })
    expect(claims.claim('local-abc', 2)).toEqual({ ok: false, holder: 1 })
    expect(claims.holderOf('local-abc')).toBe(1)
    // Un autre tableau reste libre : plusieurs tableaux côte à côte.
    expect(claims.claim('local-xyz', 2)).toEqual({ ok: true })
  })

  it('réserver deux fois son propre tableau est sans effet (reconfiguration du partage)', () => {
    const claims = new BoardClaims()
    expect(claims.claim('b', 1)).toEqual({ ok: true })
    expect(claims.claim('b', 1)).toEqual({ ok: true })
    expect(claims.boardsOf(1)).toEqual(['b'])
  })

  it('rendre le tableau le rouvre aux autres ; seul le détenteur peut le rendre', () => {
    const claims = new BoardClaims()
    claims.claim('b', 1)
    expect(claims.release('b', 2)).toBe(false)
    expect(claims.claim('b', 2)).toEqual({ ok: false, holder: 1 })
    expect(claims.release('b', 1)).toBe(true)
    expect(claims.claim('b', 2)).toEqual({ ok: true })
  })

  it('fenêtre fermée ou rechargée : tous ses tableaux sont rendus', () => {
    const claims = new BoardClaims()
    claims.claim('a', 1)
    claims.claim('b', 1)
    claims.claim('c', 2)
    expect(claims.releaseAll(1).sort()).toEqual(['a', 'b'])
    expect(claims.holderOf('a')).toBeNull()
    expect(claims.holderOf('c')).toBe(2)
    expect(claims.claim('a', 2)).toEqual({ ok: true })
  })

  it('une fenêtre disparue sans rendre son tableau ne le bloque jamais', () => {
    const alive = new Set([1, 2])
    const claims = new BoardClaims((owner) => alive.has(owner))
    claims.claim('b', 1)
    alive.delete(1)
    expect(claims.holderOf('b')).toBeNull()
    expect(claims.claim('b', 2)).toEqual({ ok: true })
  })

  it('contrôle avant suppression : ouvert ailleurs ou non, sans rien réserver', () => {
    const claims = new BoardClaims()
    claims.claim('b', 1)
    expect(claims.heldElsewhere('b', 2)).toBe(1)
    expect(claims.heldElsewhere('b', 1)).toBeNull()
    expect(claims.heldElsewhere('libre', 2)).toBeNull()
    expect(claims.boardsOf(2)).toEqual([])
  })

  it('n’accepte que des identifiants de tableau plausibles', () => {
    expect(isValidBoardId('local-3f2a')).toBe(true)
    expect(isValidBoardId('a'.repeat(256))).toBe(true)
    expect(isValidBoardId('')).toBe(false)
    expect(isValidBoardId('a'.repeat(257))).toBe(false)
    expect(isValidBoardId('a\nb')).toBe(false)
    expect(isValidBoardId(42)).toBe(false)
    expect(isValidBoardId(null)).toBe(false)
  })

  it('dialogue natif : trois langues, deux intentions, bouton pour aller à la fenêtre', () => {
    expect(windowLang('pl')).toBe('pl')
    expect(windowLang('de')).toBe('fr')
    expect(windowLang(undefined)).toBe('fr')
    expect(boardIntent('delete')).toBe('delete')
    expect(boardIntent('n’importe quoi')).toBe('open')
    const seen = new Set<string>()
    for (const lang of ['fr', 'en', 'pl'] as const) {
      for (const intent of ['open', 'delete'] as const) {
        const text = boardBusyText(lang, intent)
        for (const value of Object.values(text)) expect(value.trim()).not.toBe('')
        seen.add(text.message)
        // Texte d'interface : jamais d'apostrophe droite.
        expect(Object.values(text).join(' ')).not.toContain("'")
      }
    }
    expect(seen.size).toBe(6)
    expect(boardBusyText('fr', 'open').showLabel).toBe('Afficher cette fenêtre')
  })
})

describe('NetworkPolicy — une fenêtre en « 100 % local » l’emporte', () => {
  it('refus tant qu’aucune fenêtre ne s’est prononcée', () => {
    expect(new NetworkPolicy().allowed).toBe(false)
  })

  it('autorisé seulement si toutes les fenêtres prononcées l’accordent', () => {
    const policy = new NetworkPolicy()
    expect(policy.set(1, true)).toEqual({ allowed: true, changed: true })
    // Nouvelle fenêtre, mêmes réglages : rien ne change (aucune recherche interrompue).
    expect(policy.set(2, true)).toEqual({ allowed: true, changed: false })
    // Passage en 100 % local dans UNE fenêtre : retrait immédiat.
    expect(policy.set(1, false)).toEqual({ allowed: false, changed: true })
    // L'autre fenêtre, encore sur l'ancien réglage, ne peut pas le rétablir.
    expect(policy.set(2, true)).toEqual({ allowed: false, changed: false })
    expect(policy.set(2, false)).toEqual({ allowed: false, changed: false })
    // Retour au mode standard : il faut l'accord des deux.
    expect(policy.set(1, true)).toEqual({ allowed: false, changed: false })
    expect(policy.set(2, true)).toEqual({ allowed: true, changed: true })
  })

  it('la politique d’une fenêtre fermée ne compte plus', () => {
    const policy = new NetworkPolicy()
    policy.set(1, true)
    policy.set(2, false)
    expect(policy.forget(2)).toEqual({ allowed: true, changed: true })
    expect(policy.forget(1)).toEqual({ allowed: false, changed: true })
    expect(policy.forget(7)).toEqual({ allowed: false, changed: false })
  })
})

describe('InFlight — un seul balayage pour N fenêtres', () => {
  it('les demandes identiques en cours partagent la même opération', async () => {
    const flights = new InFlight<string>()
    let release: (value: string) => void = () => undefined
    const start = vi.fn(() => new Promise<string>((resolve) => (release = resolve)))
    const first = flights.run('9000|id', start)
    const second = flights.run('9000|id', start)
    const other = flights.run('9001|id', async () => 'autre')
    expect(start).toHaveBeenCalledTimes(1)
    release('trouvé')
    expect(await first).toBe('trouvé')
    expect(await second).toBe('trouvé')
    expect(await other).toBe('autre')
    expect(flights.size).toBe(0)
    // Terminée : la demande suivante relance une vraie opération.
    void flights.run('9000|id', start)
    expect(start).toHaveBeenCalledTimes(2)
  })

  it('un échec est rendu à tous puis oublié', async () => {
    const flights = new InFlight<number>()
    const failing = vi.fn(async () => {
      throw new Error('réseau')
    })
    const a = flights.run('k', failing)
    const b = flights.run('k', failing)
    await expect(a).rejects.toThrow('réseau')
    await expect(b).rejects.toThrow('réseau')
    expect(failing).toHaveBeenCalledTimes(1)
    expect(flights.size).toBe(0)
    await expect(flights.run('k', () => { throw new Error('synchrone') })).rejects.toThrow('synchrone')
  })
})

describe('cascadeBounds — placement d’une nouvelle fenêtre', () => {
  const area = { x: 0, y: 0, width: 1920, height: 1040 }

  it('décale la nouvelle fenêtre de celle d’où vient la demande', () => {
    expect(cascadeBounds({ x: 100, y: 80, width: 1440, height: 900 }, area, { width: 1440, height: 900 })).toEqual({
      x: 100 + CASCADE_OFFSET,
      y: 80 + CASCADE_OFFSET,
      width: 1440,
      height: 900
    })
  })

  it('reste dans la zone de travail de l’écran', () => {
    const placed = cascadeBounds({ x: 470, y: 130, width: 1440, height: 900 }, area, { width: 1440, height: 900 })
    expect(placed).toEqual({ x: 0, y: 0, width: 1440, height: 900 })
    // Second écran à gauche (coordonnées négatives), fenêtre plus grande que la zone.
    const left = { x: -1280, y: 0, width: 1280, height: 984 }
    const clamped = cascadeBounds({ x: -1300, y: -10, width: 1440, height: 900 }, left, { width: 1440, height: 900 })
    expect(clamped).toEqual({ x: -1280, y: 22, width: 1280, height: 900 })
  })

  it('sans référence : placement par défaut du système', () => {
    expect(cascadeBounds(null, area, { width: 1440, height: 900 })).toBeNull()
  })
})
