/**
 * v2.0 (résultats soignés) — photos de profil d'une liste de résultats lues dans le
 * magasin de fichiers du tableau (Y.Map `files`, adressée par hash), en UN abonnement.
 *
 * Pourquoi pas `useFile` par ligne : chaque `useFile` pose son propre `files.observe`, et
 * chaque chunk écrit relit alors TOUS les fichiers observés — 500 lignes × ~100
 * transactions de chunks figeraient la fenêtre. Ici, un seul observateur ; à chaque
 * transaction, seuls les hashes nommés par `event.keysChanged` (`m:<hash>`,
 * `c:<hash>:<i>`) et demandés sont relus.
 *
 * Seules les images AFFICHABLES sont rendues (`isDisplayableImage`) : un pair qui pose
 * le hash d'un PDF n'obtient qu'un avatar à initiales. Rien ne vient jamais d'une adresse
 * distante : la photo a été téléchargée et stockée par le processus principal (P4).
 */
import { useEffect, useRef, useState } from 'react'
import type * as Y from 'yjs'
import type { BoardHandle } from '@/sync/BoardDoc'
import { getFilesMap } from '@/sync/model'
import { isFileHash, readFileStatus } from '@/sync/files'
import { isDisplayableImage } from '@/lib/entityImages'

const META_PREFIX = 'm:'
const CHUNK_PREFIX = 'c:'
const EMPTY: ReadonlyMap<string, string> = new Map()

/**
 * Hashes nommés par des clés de la Y.Map `files` : `m:<hash>` (métadonnées) et
 * `c:<hash>:<i>` (chunk). Distincts, dans l'ordre ; toute autre clé est ignorée.
 */
export function hashesFromFileKeys(keys: Iterable<string>): string[] {
  const out = new Set<string>()
  for (const key of keys) {
    let hash = ''
    if (key.startsWith(META_PREFIX)) hash = key.slice(META_PREFIX.length)
    else if (key.startsWith(CHUNK_PREFIX)) {
      const end = key.lastIndexOf(':')
      if (end > CHUNK_PREFIX.length) hash = key.slice(CHUNK_PREFIX.length, end)
    }
    if (hash !== '' && isFileHash(hash)) out.add(hash)
  }
  return [...out]
}

/** Data-URL d'une image COMPLÈTE et affichable du magasin, sinon null (absente, en cours, illisible). */
export function readFileDataUrl(doc: Y.Doc, hash: string): string | null {
  const file = readFileStatus(doc, hash)
  return file.status === 'complete' && isDisplayableImage(file.dataUrl) ? file.dataUrl : null
}

/** Data-URLs des images complètes et affichables parmi `hashes`. */
export function readFileDataUrls(doc: Y.Doc, hashes: Iterable<string>): Map<string, string> {
  const out = new Map<string, string>()
  for (const hash of hashes) {
    if (out.has(hash) || !isFileHash(hash)) continue
    const url = readFileDataUrl(doc, hash)
    if (url !== null) out.set(hash, url)
  }
  return out
}

/**
 * Abonnement UNIQUE aux fichiers `hashes` : à chaque transaction de la Y.Map `files`,
 * relit seulement les hashes demandés que la transaction a touchés, et appelle
 * `onChange` avec leur nouvelle valeur (null = plus affichable). Rend le désabonnement.
 */
export function observeFileDataUrls(
  doc: Y.Doc,
  hashes: Iterable<string>,
  onChange: (changed: ReadonlyMap<string, string | null>) => void
): () => void {
  const wanted = new Set(hashes)
  const files = getFilesMap(doc)
  const handler = (event: Y.YMapEvent<unknown>): void => {
    const changed = new Map<string, string | null>()
    for (const hash of hashesFromFileKeys(event.keysChanged)) {
      if (wanted.has(hash)) changed.set(hash, readFileDataUrl(doc, hash))
    }
    if (changed.size > 0) onChange(changed)
  }
  files.observe(handler)
  return () => files.unobserve(handler)
}

/** Applique des changements à une table ; rend la MÊME table si rien ne change (pas de re-rendu). */
export function applyFileDataUrlChanges(
  current: ReadonlyMap<string, string>,
  changed: ReadonlyMap<string, string | null>
): ReadonlyMap<string, string> {
  let next: Map<string, string> | null = null
  for (const [hash, url] of changed) {
    if ((current.get(hash) ?? null) === url) continue
    next ??= new Map(current)
    if (url === null) next.delete(hash)
    else next.set(hash, url)
  }
  return next ?? current
}

/**
 * Complète une table avec les hashes demandés qu'elle n'a pas encore. Un fichier complet
 * ne change plus (adressage par contenu) : seuls les hashes ABSENTS sont relus. Rend la
 * même table si rien n'apparaît.
 */
export function completeFileDataUrls(doc: Y.Doc, current: ReadonlyMap<string, string>, hashes: readonly string[]): ReadonlyMap<string, string> {
  const read = readFileDataUrls(doc, hashes.filter((hash) => !current.has(hash)))
  if (read.size === 0) return current
  const next = new Map(current)
  for (const [hash, url] of read) next.set(hash, url)
  return next
}

/**
 * Photos (data-URLs) des `hashes` présents et complets dans le magasin du tableau, en
 * direct (un chunk qui arrive d'un pair fait apparaître la photo). La table rendue ne
 * change d'identité que si une photo apparaît, change ou disparaît. Sans tableau
 * (`handle` absent) : table vide.
 */
export function useFileDataUrls(handle: BoardHandle | null | undefined, hashes: readonly string[]): ReadonlyMap<string, string> {
  const doc = handle?.doc ?? null
  // Clé stable des hashes demandés : l'appelant peut passer un tableau neuf à chaque rendu.
  const key = hashes.join('\n')
  // Document de la table courante : un autre tableau repart d'une table vide.
  const tableDoc = useRef<Y.Doc | null>(doc)
  const [urls, setUrls] = useState<ReadonlyMap<string, string>>(() =>
    doc && key !== '' ? readFileDataUrls(doc, hashes) : EMPTY
  )

  useEffect(() => {
    if (!doc || key === '') {
      setUrls((current) => (current.size === 0 ? current : EMPTY))
      return
    }
    const list = key.split('\n')
    const sameDoc = tableDoc.current === doc
    tableDoc.current = doc
    // Relit les hashes encore absents : nouveaux hashes demandés, ou fichier terminé entre
    // le rendu et la pose de l'abonnement (sinon sa dernière écriture serait manquée).
    setUrls((current) => completeFileDataUrls(doc, sameDoc ? current : EMPTY, list))
    return observeFileDataUrls(doc, list, (changed) => setUrls((current) => applyFileDataUrlChanges(current, changed)))
  }, [doc, key])

  return urls
}
