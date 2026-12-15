# Périmètre légal — npm_maintainer / Legal scope — npm_maintainer

## FR

Ce module interroge l'API de recherche publique et documentée du registre npm
(`GET https://registry.npmjs.org/-/v1/search?text=maintainer:<identifiant>&size=20`)
sans authentification, sans clé et sans compte. Il ne lit que ce que les
mainteneurs publient avec leurs paquets.

- **Source** : registre npm (npm, Inc., filiale de GitHub). Documentation de
  l'API : <https://github.com/npm/registry/blob/main/docs/REGISTRY-API.md>.
- **Conditions d'utilisation** : <https://docs.npmjs.com/policies/open-source-terms>.
  **Conditions non relues** : la page n'a pas été relue lors de l'écriture du
  module (2026-11-10). L'évaluation retenue (API de recherche publique et
  documentée, risque faible à une requête par cible) vient du rapport de
  sélection du Market, qui cite lui aussi ces conditions de mémoire. Une
  relecture humaine reste à faire avant publication.
- **Base légale RGPD** : intérêt légitime (art. 6.1.f) sur des données publiées
  volontairement par leur titulaire.
- **robots.txt** : `https://registry.npmjs.org/robots.txt` répond 200 avec un
  document JSON (un paquet nommé « robots.txt »), sans aucune règle : accès
  autorisé. Constat fait le 2026-11-09 lors de la sélection des modules, non
  refait à l'écriture du module. Politique `strict`, aucune exception,
  `robots_override: false`.
- **Débit** : 0,5 requête/s, rafale 2 ; une seule requête par cible, 20
  résultats au plus. En cas de 429 le module s'arrête et signale le délai
  indiqué par `Retry-After` ; il ne réessaie jamais lui-même.
- **Données lues** : identifiant npm, adresse e-mail publique du mainteneur
  (au plus 3), nombre de paquets, noms de paquets (au plus 5), liens de dépôt
  GitHub de ces paquets (au plus 3). Les co-mainteneurs et les autres
  publieurs présents dans la réponse ne sont jamais renvoyés. Aucun mot de
  passe, jeton ou donnée privée n'est lu.
- **Garde-fou** : la recherche npm est textuelle. Rien n'est renvoyé tant que
  l'identifiant exact (sans tenir compte de la casse) ne figure pas dans une
  entrée `maintainers` ou `publisher` d'un paquet de la réponse.
- **Limite connue** : un lien de dépôt désigne le dépôt du paquet, qui peut
  appartenir à une organisation ou à un tiers et non à la personne recherchée.
- **Conservation** : le module ne stocke rien ; indication de rétention côté
  moteur : 30 jours.

### Procédure de retrait

Sur demande de npm ou d'une personne concernée : retirer le module du
catalogue (`market/npm_maintainer/`) ou l'hôte de `scope.domains`,
incrémenter la version, régénérer `market/index.json` et le mentionner dans
`CHANGELOG.md`.

## EN

This module queries the public, documented search API of the npm registry
(`GET https://registry.npmjs.org/-/v1/search?text=maintainer:<username>&size=20`)
without authentication, key or account. It only reads what maintainers
publish with their packages.

- **Source**: npm registry (npm, Inc., a GitHub subsidiary). API documentation:
  <https://github.com/npm/registry/blob/main/docs/REGISTRY-API.md>.
- **Terms**: <https://docs.npmjs.com/policies/open-source-terms>.
  **Terms not re-read**: the page was not re-read when the module was written
  (2026-11-10). The assessment used (public documented search API, low risk at
  one request per target) comes from the Market selection report, which also
  quotes these terms from memory. A human read is still needed before release.
- **GDPR legal basis**: legitimate interest (art. 6.1.f) on data voluntarily
  published by its owner.
- **robots.txt**: `https://registry.npmjs.org/robots.txt` answers 200 with a
  JSON document (a package named "robots.txt") holding no rule: access
  allowed. Observed on 2026-11-09 during module selection, not repeated when
  the module was written. `strict` policy, no exceptions,
  `robots_override: false`.
- **Rate**: 0.5 request/s, burst 2; one request per target, 20 results at
  most. On a 429 the module stops and reports the `Retry-After` delay; it
  never retries by itself.
- **Data read**: npm username, the maintainer's public e-mail address (3 at
  most), package count, package names (5 at most), GitHub repository links of
  those packages (3 at most). Co-maintainers and other publishers present in
  the response are never returned. No password, token or private data is read.
- **Safeguard**: npm search is a text search. Nothing is returned unless the
  exact username (case-insensitive) appears in a `maintainers` or `publisher`
  entry of a returned package.
- **Known limit**: a repository link is the repository of the package, which
  may belong to an organisation or a third party rather than to the person
  looked up.
- **Retention**: the module stores nothing; engine retention hint: 30 days.

### Takedown

On request from npm or a data subject: remove the module from the catalog
(`market/npm_maintainer/`) or the host from `scope.domains`, bump the
version, regenerate `market/index.json` and note it in `CHANGELOG.md`.
