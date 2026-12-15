/**
 * v2.0 — « Analyser un fichier… » (ExifTool sur le fichier ORIGINAL) : copie bornée
 * du fichier choisi dans le dialogue natif du main vers le dossier de travail.
 *
 * Pourquoi une COPIE plutôt que le chemin d'origine passé à l'outil :
 *  - le fichier est ouvert UNE fois par le main ; type (fichier ordinaire) et taille
 *    sont contrôlés sur ce descripteur, et le plafond est réappliqué pendant la
 *    lecture : un fichier remplacé ou grossi entre le dialogue et l'analyse ne passe
 *    pas (pas de course vérification/usage) ;
 *  - l'outil ne voit qu'un chemin court, ASCII et fixe (`<work>/in/input.<ext>`) :
 *    aucun nom commençant par « - », aucun chemin long (> 260) ni non ASCII mal géré
 *    par le Perl embarqué sous Windows, aucun dossier de l'utilisateur dans la sortie ;
 *  - l'original n'est jamais ouvert en écriture ni touché par l'outil.
 * Coût : une copie temporaire (≤ 200 Mo), supprimée dès la fin du processus (et
 * balayée au démarrage suivant en cas de plantage, comme la copie d'une image).
 */
import { open, rm, stat } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'

/**
 * Contrôle préalable du fichier choisi (réponse immédiate à l'utilisateur, avant le
 * lancement) : chemin absolu, fichier ordinaire, non vide, ≤ maxBytes. La copie
 * revérifie tout sur le descripteur ouvert.
 */
export async function checkInputFile(
  source: string,
  maxBytes: number
): Promise<{ ok: true; size: number } | { ok: false; error: 'file-too-large' | 'file-unreadable' }> {
  if (typeof source !== 'string' || source === '' || !isAbsolute(source) || source.includes('\0')) {
    return { ok: false, error: 'file-unreadable' }
  }
  try {
    const s = await stat(source)
    if (!s.isFile() || s.size === 0) return { ok: false, error: 'file-unreadable' }
    if (s.size > maxBytes) return { ok: false, error: 'file-too-large' }
    return { ok: true, size: s.size }
  } catch {
    return { ok: false, error: 'file-unreadable' }
  }
}

export type CopyInputResult =
  | { ok: true; file: string; size: number }
  | { ok: false; error: 'file-too-large' | 'file-unreadable' }

const CHUNK = 1024 * 1024

/**
 * Copie `source` vers `<dir>/input.<ext>` (création exclusive), au plus `maxBytes`
 * octets. `ext` doit déjà avoir été validé (fileRunExtension).
 */
export async function copyInputFile(source: string, dir: string, ext: string, maxBytes: number): Promise<CopyInputResult> {
  if (!/^[a-z0-9]{1,5}$/.test(ext)) return { ok: false, error: 'file-unreadable' }
  const target = join(dir, `input.${ext}`)
  let input: Awaited<ReturnType<typeof open>> | null = null
  let output: Awaited<ReturnType<typeof open>> | null = null
  let written = false
  try {
    try {
      input = await open(source, 'r')
    } catch {
      return { ok: false, error: 'file-unreadable' }
    }
    const stat = await input.stat()
    if (!stat.isFile()) return { ok: false, error: 'file-unreadable' }
    if (stat.size > maxBytes) return { ok: false, error: 'file-too-large' }
    if (stat.size === 0) return { ok: false, error: 'file-unreadable' }
    output = await open(target, 'wx')
    written = true
    const buffer = Buffer.allocUnsafe(CHUNK)
    let total = 0
    for (;;) {
      const { bytesRead } = await input.read(buffer, 0, CHUNK, null)
      if (bytesRead === 0) break
      total += bytesRead
      // Fichier grossi depuis le contrôle : refusé (jamais au-delà du plafond).
      if (total > maxBytes) return { ok: false, error: 'file-too-large' }
      await output.write(buffer, 0, bytesRead)
    }
    if (total === 0) return { ok: false, error: 'file-unreadable' }
    await output.close()
    output = null
    written = false
    return { ok: true, file: target, size: total }
  } catch {
    return { ok: false, error: 'file-unreadable' }
  } finally {
    await input?.close().catch(() => undefined)
    await output?.close().catch(() => undefined)
    if (written) await rm(target, { force: true }).catch(() => undefined)
  }
}
