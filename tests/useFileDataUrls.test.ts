/**
 * v2.0 (résultats soignés) — photos de profil lues dans le magasin de fichiers du tableau
 * en UN abonnement : clés `m:<hash>` / `c:<hash>:<i>` → hashes, un seul `files.observe`
 * pour N photos, relecture des seuls hashes touchés et demandés, images affichables
 * seulement, table inchangée (même objet) quand rien ne change.
 */
import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import * as Y from 'yjs'
import type { BoardHandle } from '@/sync/BoardDoc'
import { getFilesMap } from '@/sync/model'
import {
  applyFileDataUrlChanges,
  completeFileDataUrls,
  hashesFromFileKeys,
  observeFileDataUrls,
  readFileDataUrl,
  readFileDataUrls,
  useFileDataUrls
} from '@/components/modules/results/useFileDataUrls'

const A = 'abcdefghijklmnop01'
const B = 'abcdefghijklmnop02'
const C = 'abcdefghijklmnop03'

/** Écrit un fichier en deux chunks, chaque écriture dans SA transaction (comme registerFile). */
function writeFile(doc: Y.Doc, hash: string, chunks = ['iVBORw0K', 'Ggo='], mime = 'image/png'): void {
  const files = getFilesMap(doc)
  doc.transact(() => files.set(`m:${hash}`, { mime, chunkCount: chunks.length, size: chunks.join('').length }))
  chunks.forEach((chunk, i) => doc.transact(() => files.set(`c:${hash}:${i}`, chunk)))
}

describe('useFileDataUrls — clés du magasin', () => {
  it('m:<hash> et c:<hash>:<i> donnent le hash, une fois ; les autres clés sont ignorées', () => {
    expect(hashesFromFileKeys([`m:${A}`, `c:${A}:3`, 'x'])).toEqual([A])
    expect(hashesFromFileKeys([`c:${B}:0`, `c:${A}:12`, `m:${B}`])).toEqual([B, A])
    // Hash invalide (trop court, caractères interdits), clé de chunk sans index : ignorés.
    expect(hashesFromFileKeys(['m:abc', 'c:abc:1', `c:${A}`, 'm:../../etc', 'meta', ''])).toEqual([])
  })
})

describe('useFileDataUrls — lecture', () => {
  it('fichier complet et image → data-URL ; incomplet, absent ou non image → rien', () => {
    const doc = new Y.Doc()
    writeFile(doc, A)
    writeFile(doc, B, ['JVBERi0x'], 'application/pdf')
    const files = getFilesMap(doc)
    files.set(`m:${C}`, { mime: 'image/png', chunkCount: 2, size: 12 })
    files.set(`c:${C}:0`, 'iVBORw0K')
    expect(readFileDataUrl(doc, A)).toBe('data:image/png;base64,iVBORw0KGgo=')
    expect(readFileDataUrl(doc, B)).toBeNull()
    expect(readFileDataUrl(doc, C)).toBeNull()
    expect([...readFileDataUrls(doc, [A, B, C, A, 'not a hash']).keys()]).toEqual([A])
  })

  it('table initiale du crochet (rendu) : photos présentes seulement, table vide sans tableau', () => {
    const doc = new Y.Doc()
    writeFile(doc, A)
    const Probe = ({ handle }: { handle: BoardHandle | null }): JSX.Element => {
      const urls = useFileDataUrls(handle, [A, B])
      return createElement('span', null, [...urls.keys()].join(','))
    }
    expect(renderToStaticMarkup(createElement(Probe, { handle: { doc } as unknown as BoardHandle }))).toBe(`<span>${A}</span>`)
    expect(renderToStaticMarkup(createElement(Probe, { handle: null }))).toBe('<span></span>')
  })
})

describe('useFileDataUrls — abonnement unique', () => {
  it('UN seul observateur pour N photos ; désabonnement propre', () => {
    const doc = new Y.Doc()
    const files = getFilesMap(doc)
    const observe = vi.spyOn(files, 'observe')
    const unobserve = vi.spyOn(files, 'unobserve')
    const hashes = Array.from({ length: 500 }, (_, i) => `photo-hash-${String(i).padStart(6, '0')}`)
    const stop = observeFileDataUrls(doc, hashes, () => undefined)
    expect(observe).toHaveBeenCalledTimes(1)
    stop()
    expect(unobserve).toHaveBeenCalledTimes(1)
    expect(unobserve.mock.calls[0][0]).toBe(observe.mock.calls[0][0])
  })

  it('seuls les hashes demandés ET touchés par la transaction sont relus et annoncés', () => {
    const doc = new Y.Doc()
    const seen: Array<Record<string, string | null>> = []
    const stop = observeFileDataUrls(doc, [A, B], (changed) => seen.push(Object.fromEntries(changed)))
    // Un fichier non demandé (galerie, nœud image) : aucun appel.
    writeFile(doc, C)
    expect(seen).toEqual([])
    // A arrive chunk par chunk : null tant qu'il est incomplet, puis sa data-URL ; B n'est jamais relu.
    writeFile(doc, A)
    expect(seen).toEqual([{ [A]: null }, { [A]: null }, { [A]: 'data:image/png;base64,iVBORw0KGgo=' }])
    stop()
    writeFile(doc, B)
    expect(seen).toHaveLength(3)
  })

  it('une seule transaction qui écrit plusieurs photos : un seul appel avec chacune', () => {
    const doc = new Y.Doc()
    const files = getFilesMap(doc)
    const seen: Array<string[]> = []
    const stop = observeFileDataUrls(doc, [A, B], (changed) => seen.push([...changed.keys()].sort()))
    doc.transact(() => {
      for (const hash of [A, B, C]) {
        files.set(`m:${hash}`, { mime: 'image/png', chunkCount: 1, size: 4 })
        files.set(`c:${hash}:0`, 'AAAA')
      }
    })
    expect(seen).toEqual([[A, B]])
    stop()
  })
})

describe('useFileDataUrls — table stable', () => {
  it('appliquer des changements sans effet rend la MÊME table (aucun re-rendu)', () => {
    const current: ReadonlyMap<string, string> = new Map([[A, 'data:image/png;base64,AA']])
    expect(applyFileDataUrlChanges(current, new Map([[A, 'data:image/png;base64,AA']]))).toBe(current)
    expect(applyFileDataUrlChanges(current, new Map([[B, null]]))).toBe(current)
    const added = applyFileDataUrlChanges(current, new Map([[B, 'data:image/png;base64,BB']]))
    expect(added).not.toBe(current)
    expect([...added.keys()]).toEqual([A, B])
    const removed = applyFileDataUrlChanges(added, new Map([[A, null]]))
    expect([...removed.keys()]).toEqual([B])
  })

  it('compléter ne relit que les hashes absents (un fichier complet ne change plus)', () => {
    const doc = new Y.Doc()
    writeFile(doc, A)
    const current: ReadonlyMap<string, string> = new Map([[A, 'déjà lue']])
    expect(completeFileDataUrls(doc, current, [A])).toBe(current)
    writeFile(doc, B)
    const next = completeFileDataUrls(doc, current, [A, B])
    expect(next.get(A)).toBe('déjà lue')
    expect(next.get(B)).toBe('data:image/png;base64,iVBORw0KGgo=')
  })
})
