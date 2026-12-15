# btc_address — Adresse Bitcoin

Module optionnel du Market COSINT (`kind: meta`, cible `meta`). Proposé sur les
entités `wallet`.

## Ce qu'il fait

Il résume l'activité publique d'une adresse Bitcoin à partir de l'explorateur
de blocs mempool.space, en **une seule requête** par cible
(`GET https://mempool.space/api/address/<adresse>`).

## Résultats

Le module ne crée **aucune nouvelle entité** sur le tableau : tous ses champs
sont des champs « détail », rangés sur la fiche du portefeuille de départ.

| champ | contenu | quand |
|---|---|---|
| `balance_btc` | solde confirmé, en BTC (8 décimales) | toujours |
| `received_btc` | total reçu confirmé, en BTC | toujours |
| `spent_btc` | total dépensé confirmé, en BTC | toujours |
| `tx_count` | nombre de transactions confirmées | toujours |
| `unconfirmed_tx_count` | transactions en attente de confirmation | seulement s'il y en a |

Quatre lignes, cinq au plus. Le lien vers la page de l'explorateur
(`https://mempool.space/address/<adresse>`) est porté par l'attribut `url` de
chaque résultat : il sert de source, pas de nœud supplémentaire.

Les montants sont convertis de satoshis en BTC en arithmétique entière (aucun
arrondi flottant). Confiance : 0,95.

## Écart par rapport à l'étude préalable

L'étude prévoyait un champ `url` (lien explorateur) transformé en entité. Il
n'est pas émis : une recherche sur un portefeuille ne doit pas ajouter un nœud
qui ne dit rien de plus que la fiche elle-même. Le champ `spent_btc`, cité dans
la description de l'étude mais absent de son tableau de correspondance, est
émis.

## Cible

L'adresse est validée avant toute requête, forme **et** somme de contrôle :

- adresses historiques en base58check du réseau principal (préfixe `1` ou `3`) ;
- adresses segwit du réseau principal (`bc1…`), bech32 pour la version 0 et
  bech32m pour les versions suivantes (BIP 173 et BIP 350), longueur du
  programme vérifiée.

Tolérances : espaces autour, préfixe d'URI `bitcoin:` et ses paramètres,
adresse segwit tout en majuscules. Tout le reste est refusé sans aucune requête
(résultat vide) : texte libre, casse mélangée, somme de contrôle fausse, adresse
du réseau de test, adresse d'une autre chaîne.

Une adresse valide mais jamais utilisée (réponse 200, compteurs à zéro) donne
un résultat vide.

## Limites

- Bitcoin, réseau principal uniquement.
- Compteurs agrégés seulement : pas de liste de transactions, pas de
  contreparties, pas de valeur en monnaie légale.
- Débit 0,5 requête/s. Statuts : 429 → `TransientError` (Retry-After ou 60 s) ;
  page de challenge ou 403 → `Blocked` ; 400 et 404 → aucun résultat ;
  5xx → `TransientError` ; réponse non JSON, incomplète, incohérente ou portant
  une autre adresse que celle demandée → `Degraded`.
- La valeur `cosint_probe` (sonde hors ligne du moteur) est transmise telle
  quelle ; le service réel la refuse (400), donc aucun résultat.
- Le second hôte possible cité par l'étude (`blockstream.info`, même format)
  n'est pas utilisé : un seul hôte dans le périmètre.

## Tests

Depuis la racine du dépôt :

```sh
python -m pytest cosint/market/btc_address -q
```

Depuis `cosint/` :

```sh
python -m cli.cosint module lint market/btc_address --format json
python -m cli.cosint module probe market/btc_address
```

Hors ligne (httpx.MockTransport). Les fixtures reprennent la forme des
échantillons réels relevés le 2026-11-09 ; l'adresse et les compteurs y sont
remplacés par des valeurs synthétiques. Les cas « bloqué », « 429 » et « adresse
jamais utilisée » sont synthétiques (aucun échantillon réel).

## Contact / retrait

Voir `LEGAL.md`.
