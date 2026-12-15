# Données ARCEP embarquées — phone_parse

## Français

Source : ARCEP, fichier du 2026-11-06, Licence Ouverte.

- **Producteur** : Autorité de régulation des communications électroniques, des postes et de la distribution de la presse (ARCEP).
- **Jeux de données** (data.gouv.fr) :
  - « Ressources en numérotation téléphonique », fichier `MAJNUM.csv` mis à jour le 2026-11-06 :
    <https://www.data.gouv.fr/datasets/ressources-en-numerotation-telephonique>
  - « Identifiants de communications électroniques », fichier `identifiants_CE.csv` mis à jour le 2026-11-13 :
    <https://www.data.gouv.fr/datasets/identifiants-de-communications-electroniques>
- **Fichiers récupérés le** 2026-11-17 (téléchargement manuel).
- **Licence** : « Licence Ouverte / Open Licence » (identifiant `fr-lo` sur data.gouv.fr,
  première version de la licence, dite 1.0 ; lue le 2026-11-22) :
  <https://www.etalab.gouv.fr/wp-content/uploads/2014/05/Licence_Ouverte.pdf>

Modifications apportées par COSINT : `fr_blocks.csv` ne garde que le préfixe,
le code de l'attributaire, le territoire et la date d'attribution (date au
format AAAA-MM-JJ) ; `fr_operators.csv` ne garde que le code et le nom des
attributaires cités par un bloc (ni SIRET, ni adresse, ni ville du registre),
et le caractère arobase d'un nom est écrit « (at) ». Le nom d'un attributaire
qui est une personne physique n'est pas repris : seul son code reste dans
`fr_blocks.csv` (codes concernés : DOTC).

`fr_usage_categories.csv` n'est pas un fichier de l'ARCEP : c'est un résumé,
rédigé par COSINT, des catégories d'usage par préfixe présentées sur le site
de l'ARCEP à la date indiquée dans la colonne `read_on`. Les libellés sont une
reformulation, à l'exception de l'expression « numéros polyvalents vérifiés ».

Ces données décrivent des TRANCHES de numéros, jamais une personne. L'opérateur
indiqué est l'attributaire d'origine de la tranche : la portabilité n'y figure pas.

## English

Source: ARCEP, file dated 2026-11-06, Licence Ouverte (Open Licence).

- **Producer**: ARCEP, the French electronic communications regulator.
- **Datasets** (data.gouv.fr): "Ressources en numérotation téléphonique" (`MAJNUM.csv`, updated
  2026-11-06) and "Identifiants de communications électroniques" (`identifiants_CE.csv`, updated 2026-11-13).
- **Retrieved on** 2026-11-17 (manual download).
- **Licence**: "Licence Ouverte / Open Licence" (identifier `fr-lo` on data.gouv.fr, the
  first version of the licence, known as 1.0; read on 2026-11-22).

Changes made by COSINT: `fr_blocks.csv` keeps the prefix, holder code, territory
and allocation date only (ISO dates); `fr_operators.csv` keeps the code and name
of the holders named by a block only (no company number, no address), and an at
sign in a name is written "(at)". The name of a holder who is a natural person
is left out: only the code stays in `fr_blocks.csv` (codes: DOTC). `fr_usage_categories.csv` is not an ARCEP
file: it is COSINT's summary of the usage categories shown on ARCEP's website
on the date given in its `read_on` column; labels are paraphrased.

These data describe number RANGES, never a person. The operator named is the
original holder of the range: number porting is not visible in them.
