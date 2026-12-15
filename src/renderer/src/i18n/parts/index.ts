/**
 * Traductions par lot (v2.0). Chaque lot de travail écrit ses clés NEUVES dans son propre
 * fichier `parts/<lot>.ts` (exports `fr`, `en`, `pl`) : plusieurs sessions peuvent ainsi
 * ajouter des textes sans modifier en même temps `fr.ts`, `en.ts` et `pl.ts`.
 *
 * Ce fichier réunit les lots. `fr.ts`, `en.ts` et `pl.ts` étalent `partsFr`, `partsEn` et
 * `partsPl` en DERNIÈRE entrée de leur dictionnaire : `MessageKey` (dérivé de `fr`) contient
 * donc les clés des lots, et `t()` les sert comme les autres.
 *
 * Garde-fous (au typecheck, et dans `tests/i18nParts.test.ts`) :
 *  - une clé de lot absente de `en` ou de `pl` : TS2741 (TS2739 ou TS2740 s'il en manque
 *    plusieurs), dans le fichier du lot ;
 *  - une clé de lot qui existe déjà dans `fr.ts` : TS2783, dans `fr.ts`, `en.ts` et `pl.ts` ;
 *  - une même clé dans deux lots : TS2344, sur `PartKeyCollisions` ci-dessous.
 *
 * Changer un texte existant : une clé neuve dans le lot et le code branché dessus ; l'ancienne
 * clé reste en place jusqu'au nettoyage final. Exception : une clé `modules.results.*` que le
 * code n'utilise plus doit être retirée de `fr.ts`, `en.ts` et `pl.ts`, sinon le test de
 * nettoyage de `tests/integrationFixes.test.ts` échoue.
 *
 * Un lot, une session : seule la session qui tient un lot modifie son fichier.
 *
 * Ajouter un lot : créer `parts/<lot>.ts` sur le modèle des autres, puis l'ajouter ici à
 * l'import, à `PARTS` et aux trois étalements. Rien à changer dans `fr.ts`, `en.ts`, `pl.ts`.
 */
import * as arrange from './arrange'
import * as essais from './essais'
import * as install from './install'
import * as journal from './journal'
import * as onboarding from './onboarding'
import * as packs from './packs'
import * as safety from './safety'
import * as texts from './texts'

/** Tous les lots, par nom de fichier. */
export const PARTS = { arrange, essais, install, journal, onboarding, packs, safety, texts } as const

export const partsFr = {
  ...arrange.fr,
  ...essais.fr,
  ...install.fr,
  ...journal.fr,
  ...onboarding.fr,
  ...packs.fr,
  ...safety.fr,
  ...texts.fr
} as const

export const partsEn = {
  ...arrange.en,
  ...essais.en,
  ...install.en,
  ...journal.en,
  ...onboarding.en,
  ...packs.en,
  ...safety.en,
  ...texts.en
}

export const partsPl = {
  ...arrange.pl,
  ...essais.pl,
  ...install.pl,
  ...journal.pl,
  ...onboarding.pl,
  ...packs.pl,
  ...safety.pl,
  ...texts.pl
}

/** Clés présentes dans plus d'un des dictionnaires de `P` (`never` s'il n'y en a aucune). */
export type DuplicateKeys<P> = {
  [A in keyof P]: { [B in Exclude<keyof P, A>]: keyof P[A] & keyof P[B] }[Exclude<keyof P, A>]
}[keyof P]

type MustBeNever<T extends never> = T

/**
 * Deux étalements ne se signalent pas l'un l'autre (TS2783 ne vaut que pour une clé écrite
 * AVANT un étalement) : ce type refuse donc à la compilation une clé déclarée dans deux lots.
 */
export type PartKeyCollisions = MustBeNever<
  DuplicateKeys<{ [Lot in keyof typeof PARTS]: (typeof PARTS)[Lot]['fr'] }>
>
