/**
 * v2.0 — rappel OPSEC : le paragraphe sur les photos de profil (téléchargées ensuite depuis
 * l'adresse donnée par chaque page de profil, depuis l'adresse IP de l'utilisateur, et le réglage qui
 * l'évite) est affiché juste après le premier paragraphe, dans les trois langues. Le
 * paragraphe « User-Agent » (modules et photos) n'est affiché que si au moins un module est
 * lancé : jamais pour un add-on seul, qui n'a que la phrase limitée aux photos (si elles sont
 * activées). Rendu statique (react-dom/server) ; la demande en cours
 * est fournie par un magasin factice.
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { OpsecContext } from '@shared/opsecNotice'

const h = vi.hoisted(() => {
  // Contexte par défaut : une recherche de modules seuls.
  const modulesOnly: OpsecContext = {
    names: 'Recherche de pseudo multi-sites',
    count: 151,
    addonName: null,
    contacts: null
  }
  return {
    modulesOnly,
    pending: {
      context: modulesOnly,
      promise: Promise.resolve(true),
      resolve: () => undefined
    },
    settings: { profilePhotos: true }
  }
})

/** Ce que contacte l'add-on (texte d'un catalogue fictif). */
const ADDON_CONTACTS = {
  fr: 'des centaines de sites publics.',
  en: 'hundreds of public sites.',
  pl: 'setki publicznych witryn.'
}

// Réglages factices : le rendu statique (serveur) de zustand lirait l'état INITIAL.
vi.mock('@/store/settings', () => ({
  useSettings: (selector: (s: typeof h.settings) => unknown) => selector(h.settings)
}))

vi.mock('@/store/opsecNotice', () => {
  const state = { pending: h.pending, answer: () => undefined, request: () => h.pending.promise }
  const useOpsecNotice = Object.assign((selector: (s: typeof state) => unknown) => selector(state), {
    getState: () => state
  })
  return { useOpsecNotice }
})

import { OpsecNoticeDialog } from '@/components/modules/OpsecNoticeDialog'
import { setLocale, t } from '@/i18n'
import { fr } from '@/i18n/fr'
import { en } from '@/i18n/en'
import { pl } from '@/i18n/pl'

afterEach(() => {
  setLocale('fr')
  h.settings.profilePhotos = true
  h.pending.context = h.modulesOnly
})

const decode = (html: string): string =>
  html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')

describe('OpsecNoticeDialog — paragraphe « photos de profil »', () => {
  it.each([
    ['fr', fr],
    ['en', en],
    ['pl', pl]
  ] as const)('%s : présent, juste après le premier paragraphe, avant le deuxième', (locale, dict) => {
    setLocale(locale)
    const html = decode(renderToStaticMarkup(createElement(OpsecNoticeDialog)))
    const body1 = html.indexOf(dict['modules.opsec.body1'])
    const photos = html.indexOf(dict['modules.opsec.photos'])
    const body2 = html.indexOf(dict['modules.opsec.body2'])
    expect(body1).toBeGreaterThanOrEqual(0)
    expect(photos).toBeGreaterThan(body1)
    expect(body2).toBeGreaterThan(photos)
    expect(html).toContain('data-opsec="photos"')
    expect(t('modules.opsec.photos')).toBe(dict['modules.opsec.photos'])
  })

  it('réglage décoché : aucune photo ne part, le paragraphe n’est pas affiché (le reste l’est)', () => {
    h.settings.profilePhotos = false
    const html = decode(renderToStaticMarkup(createElement(OpsecNoticeDialog)))
    expect(html).not.toContain('data-opsec="photos"')
    expect(html).not.toContain(fr['modules.opsec.photos'])
    expect(html).toContain(fr['modules.opsec.body1'])
    expect(html).toContain(fr['modules.opsec.body2'])
  })

  it('le texte nomme le réglage qui évite le téléchargement (même libellé que les Paramètres)', () => {
    expect(fr['modules.opsec.photos']).toContain(fr['settings.profilePhotos'])
    expect(en['modules.opsec.photos']).toContain(en['settings.profilePhotos'])
    expect(pl['modules.opsec.photos']).toContain(pl['settings.profilePhotos'])
  })
})

// T-0009 (version 2 du rappel) : un VPN masque l'adresse IP, pas le nom de l'outil.
describe('OpsecNoticeDialog — paragraphe « User-Agent »', () => {
  it.each([
    ['fr', fr],
    ['en', en],
    ['pl', pl]
  ] as const)('%s : présent, après le deuxième paragraphe et avant le troisième', (locale, dict) => {
    setLocale(locale)
    const html = decode(renderToStaticMarkup(createElement(OpsecNoticeDialog)))
    const body2 = html.indexOf(dict['modules.opsec.body2'])
    const userAgent = html.indexOf(dict['modules.opsec.userAgent'])
    const body3 = html.indexOf(dict['modules.opsec.body3'])
    expect(body2).toBeGreaterThanOrEqual(0)
    expect(userAgent).toBeGreaterThan(body2)
    expect(body3).toBeGreaterThan(userAgent)
    expect(html).toContain('data-opsec="user-agent"')
    // Le paragraphe des photos reste collé au premier : avant le deuxième, donc avant celui-ci.
    expect(html.indexOf(dict['modules.opsec.photos'])).toBeLessThan(body2)
  })

  it('réglage des photos décoché : le paragraphe « User-Agent » est toujours affiché', () => {
    h.settings.profilePhotos = false
    for (const [locale, dict] of [
      ['fr', fr],
      ['en', en],
      ['pl', pl]
    ] as const) {
      setLocale(locale)
      const html = decode(renderToStaticMarkup(createElement(OpsecNoticeDialog)))
      expect(html).not.toContain('data-opsec="photos"')
      expect(html).toContain('data-opsec="user-agent"')
      const userAgent = html.indexOf(dict['modules.opsec.userAgent'])
      expect(userAgent).toBeGreaterThan(html.indexOf(dict['modules.opsec.body2']))
      expect(html.indexOf(dict['modules.opsec.body3'])).toBeGreaterThan(userAgent)
    }
  })

  it('add-on lancé seul : pas de paragraphe « User-Agent » (il envoie celui de son propre outil)', () => {
    h.pending.context = { names: '', count: 0, addonName: 'Maigret', contacts: ADDON_CONTACTS }
    for (const [locale, dict] of [
      ['fr', fr],
      ['en', en],
      ['pl', pl]
    ] as const) {
      setLocale(locale)
      const html = decode(renderToStaticMarkup(createElement(OpsecNoticeDialog)))
      expect(html, locale).not.toContain('data-opsec="user-agent"')
      expect(html, locale).not.toContain(dict['modules.opsec.userAgent'])
      // Le reste du rappel est bien là : contexte de l'add-on, body2, body3.
      expect(html, locale).toContain('data-opsec="context-addon"')
      expect(html, locale).not.toContain('data-opsec="context"')
      expect(html, locale).toContain(dict['modules.opsec.body2'])
      expect(html, locale).toContain(dict['modules.opsec.body3'])
    }
  })

  it('modules et add-on : le paragraphe « User-Agent » est affiché, entre body2 et body3', () => {
    h.pending.context = { ...h.modulesOnly, addonName: 'Maigret', contacts: ADDON_CONTACTS }
    for (const [locale, dict] of [
      ['fr', fr],
      ['en', en],
      ['pl', pl]
    ] as const) {
      setLocale(locale)
      const html = decode(renderToStaticMarkup(createElement(OpsecNoticeDialog)))
      expect(html, locale).toContain('data-opsec="context"')
      expect(html, locale).toContain('data-opsec="context-addon"')
      expect(html, locale).toContain('data-opsec="user-agent"')
      const userAgent = html.indexOf(dict['modules.opsec.userAgent'])
      expect(userAgent, locale).toBeGreaterThan(html.indexOf(dict['modules.opsec.body2']))
      expect(html.indexOf(dict['modules.opsec.body3']), locale).toBeGreaterThan(userAgent)
      // La phrase limitée aux photos ne double pas celle des modules.
      expect(html, locale).not.toContain('data-opsec="user-agent-photos"')
    }
  })
})

// Add-on lancé seul : COSINT télécharge ensuite lui-même les photos trouvées (Maigret,
// src/main/addons.ts rememberRunPhotos), avec sa signature (photoUserAgent).
describe('OpsecNoticeDialog — signature des photos, add-on lancé seul', () => {
  const ADDON_ONLY = { names: '', count: 0, addonName: 'Maigret', contacts: ADDON_CONTACTS }

  it.each([
    ['fr', fr],
    ['en', en],
    ['pl', pl]
  ] as const)('%s : photos activées → phrase des photos entre body2 et body3', (locale, dict) => {
    h.pending.context = ADDON_ONLY
    setLocale(locale)
    const html = decode(renderToStaticMarkup(createElement(OpsecNoticeDialog)))
    expect(html).toContain('data-opsec="user-agent-photos"')
    const photosUa = html.indexOf(dict['modules.opsec.userAgentPhotos'])
    expect(photosUa).toBeGreaterThan(html.indexOf(dict['modules.opsec.body2']))
    expect(html.indexOf(dict['modules.opsec.body3'])).toBeGreaterThan(photosUa)
    expect(html).not.toContain(dict['modules.opsec.userAgent'])
  })

  it('photos désactivées : aucune phrase de signature (rien ne part au nom de COSINT)', () => {
    h.pending.context = ADDON_ONLY
    h.settings.profilePhotos = false
    for (const locale of ['fr', 'en', 'pl'] as const) {
      setLocale(locale)
      const html = decode(renderToStaticMarkup(createElement(OpsecNoticeDialog)))
      expect(html, locale).not.toContain('data-opsec="user-agent-photos"')
      expect(html, locale).not.toContain('data-opsec="user-agent"')
    }
  })

  it('la phrase des photos nomme l’en-tête User-Agent et la signature « cosint », dans les 3 langues', () => {
    for (const dict of [fr, en, pl]) {
      expect(dict['modules.opsec.userAgentPhotos']).toContain('User-Agent')
      expect(dict['modules.opsec.userAgentPhotos']).toContain('cosint')
    }
  })
})
