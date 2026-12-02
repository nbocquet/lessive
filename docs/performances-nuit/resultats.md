# Performances — point de reprise du 2 décembre 2026

## État du point de reprise

**Mission interrompue pour permettre au mainteneur d’emporter le portable, puis reprise à sa demande à 10:16 UTC.** Les lots A (métrologie) et B (session compacte) sont intégrés. C reste expérimental ; Rust est livré en sources sans compilation ni mesure. Aucune fusion, version ou poussée sur main.

Lancement effectif : **2026-12-01 21:57:03 UTC / 22:57:03 Europe/Zurich**. Échéance initiale : 2 décembre 06:00 UTC / 07:00 locale, réserve prévue dès 05:15 UTC. Le mainteneur l’a levée à 05:22 UTC environ, puis demandé une clôture rapide pour prendre le portable. Redémarrage du serveur et interruption de crédits ont été consignés dans la chronologie archivée.

## Références et branches

- Code initial figé : `1a2118357f02a357a3a7fc38059f6828b00e8407`. Base documentaire : `fb4defc29b28ab968196a6a783a76d54d65d3d22`. Au lancement, origin/main `9e2faa3` ne contenait pas 1a21183.
- Intégration : `agent/perf-nuit-2026-12-01`, worktree `/tmp/lessive-perf-nuit-integration`. Moteur initial conservé ; session B intégrée `70979b1`, outil de parité `e956e4c`.
- Banc de vitesse : fichiers de `9ef7180`, intégrés `0face34`, figés dans le worktree de référence `e6ed4c4`. Métrologie finale : `b87d9e9` ajoute l’instrumentation URL, testée sans modifier aucun octet généré. Synthèse : `c9c5c23` ; orchestration : `e4d3343`.
- A : `agent/perf-nuit-mesures-2026-12-01`, commits `b9eaa4c`, `9ef7180`, `d439b29`, `eea6987`.
- B : `agent/perf-nuit-session-2026-12-01`, commits `8196ac5`, `c5f58af`.
- C : `agent/perf-nuit-moteur-2026-12-01`, `c66e42c` (préfiltres), `eb74c89` (normalisation), `10ff64f` (parité), outil `3fbbea6`. Variantes isolées : branches `agent/perf-nuit-prefiltres-2026-12-01` (`6ed03fb`) et `agent/perf-nuit-normalisation-2026-12-01` (`dddcfc8`).
- Combinaison expérimentale B+C : `agent/perf-nuit-combinaison-2026-12-01`, `108b741` puis `b9f00e8` (formatage d’outil uniquement).
- Rust : `agent/perf-nuit-rust-2026-12-01`, `abe9958`, `0a338a3`, `cf9919c`, uniquement `tools/perf-rust/`. Aucun résultat exécutable revendiqué.

Les worktrees de chaque agent ont leurs propres dépendances copiées/clonées et sorties de build. Les dossiers étrangers non suivis `.claude/`, `.github/agents/`, `.github/skills/` du checkout principal sont intacts. Coordinateur seul : ce rapport, CHANGELOG et documentation commune.

## Environnement et protocole

Apple M5, dix cœurs, 24 Gio (25 769 803 776 octets), macOS/Darwin 27.0.0 arm64, Node 26.13.1, npm 11.20.0, RTK 1.2.1. Aucun modèle NER ni dépendance téléchargé. Rust/cargo 1.100 présents ; seule cible installée `aarch64-apple-darwin`, donc WASM non mesuré.

Un seul créneau de benchmark de l’équipe à la fois. Une VM et WindowServer avaient une activité extérieure modérée : instantané 05:35:55 UTC, respectivement 30 % et 33 % d’un cœur ; ce n’est pas une surveillance continue. Les petits écarts ne sont pas surinterprétés.

Données synthétiques : graine 20261201, ratio 0,5, 20 000 indices possibles, variation both, tous packs habituels et dates, sans NER. Mo décimaux ; RSS en Kio (1024 octets). Chaque passage lance un nouveau CLI, entrée fichier et `-o`, démarrage inclus. Échauffements de 1 Mo séparés, puis trois paires valides sur 10/100 Mo, ordre BA/AB/BA, et un passage à 300 Mo par version/commande. Les passages 0, de calibration, sont exclus après une copie APFS de dépendances de 2,6 s pendant compact-0 ; sources 1/2/3 retenues. Quarante processus CLI, tous code zéro : 24 décisifs, huit de calibration, quatre échauffements et quatre d’échelle.

Le comptage exact est réalisé ensuite dans un autre processus ; son temps et ses tables ne gonflent pas les mesures CLI. La source de normalisation est celle du produit, IPv6 comprises. Formes normalisées et entités résolues des noms sont distinguées. Aucun échantillonnage des cardinalités.

```bash
node scripts/perf/night-compare.ts NOUVEAU_DOSSIER REF_CLI B_CLI BANC_FIGE exact
node scripts/perf/summarize-night.ts --input DOSSIER --exclude compact-0 --exclude reference-0 --json synthese.json
node scripts/perf/compare-clean-output.ts --reference REF_CLI --candidate B_CLI --json nouvelle-parite.json
```

Le rejeu spécifique de la paire 3 et toutes les commandes effectives figurent dans les manifestes archivés. Ne pas relancer dans les dossiers existants : l’orchestrateur peut remplacer ses rapports. Les données vont dans des sous-dossiers privés ; les fichiers préexistants de --dir sont préservés par les tests.

## Résultats établis : session de clean

**B retenu : −35,24 % de RSS médian à 100 Mo, sans ralentissement démontré ; sorties octet pour octet identiques.** À 10 Mo, aucun gain mémoire établi. À 300 Mo, −64,63 % sur un passage d’échelle ; aucun gain de vitesse affirmé sur une exécution unique. Les gains ne sont pas comparés au rapport historique sans SHA producteur.

| Cas | Commande | Variante | n | Médiane s | MAD s | Min–max s | RSS médian Kio | RSS min–max Kio |
| --- | --- | --- | ---: | ---: | ---: | --- | ---: | --- |
| logs-10 | clean | compact | 3 | 11.655170 | 0.143019 | 11.512151–11.848757 | 190,480 | 149,056–220,944 |
| logs-10 | clean | reference | 3 | 11.620044 | 0.086080 | 11.532033–11.706124 | 183,264 | 177,136–220,720 |
| logs-10 | wash | compact | 3 | 11.573968 | 0.039201 | 11.118817–11.613169 | 135,920 | 135,776–135,952 |
| logs-10 | wash | reference | 3 | 11.595569 | 0.015093 | 11.537373–11.610663 | 135,536 | 116,560–137,584 |
| logs-100 | clean | compact | 3 | 114.345172 | 0.082050 | 114.263122–114.842320 | 326,112 | 323,440–357,040 |
| logs-100 | clean | reference | 3 | 114.513814 | 1.286796 | 112.548863–115.800610 | 503,568 | 495,344–811,920 |
| logs-100 | wash | compact | 3 | 113.332376 | 0.532292 | 110.872436–113.864668 | 142,112 | 141,568–142,480 |
| logs-100 | wash | reference | 3 | 112.604294 | 1.026434 | 111.577860–114.119941 | 160,816 | 144,960–162,496 |

À 300 Mo : wash référence 338,018458 s / 164 928 Kio, B 338,713853 s / 142 208 Kio ; clean référence 355,541433 s / 1 620 976 Kio, B 350,171385 s / 573 264 Kio. Codes zéro, n=1.

Les tables exactes de B retiennent une clé normalisée et un numéro, les objets sont construits à la demande. Résolution des noms inchangée, aucun oubli de clé ni réemploi de numéro. Repères, compteurs par type, casse des logins, courriels/IBAN, IPv6, dates et masquage des secrets sont préservés.

## Cardinalités exactes

| Taille | Lignes / détections DATE | Clés DATE | EMAIL | IP_ADDRESS | USERNAME | URL | Total entrées |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 10 Mo | 103 040 | 92 256 | 10 375 | 26 873 | 17 800 | 1 | 147 305 |
| 100 Mo | 1 031 078 | 922 363 | 19 985 | 40 001 | 20 000 | 1 | 1 002 350 |
| 300 Mo | 3 092 506 | 2 765 990 | 20 000 | 40 001 | 20 000 | 1 | 2 845 992 |

Tous les horodatages générés de ces corpus sont détectés. Les 20 000 indices ne bornent ni les dates ni l’ensemble des IP. Les JSON contiennent aussi occurrences et valeurs générées distinctes par type. **Réserve de version : les URL constantes n’étaient pas instrumentées comme valeurs générées dans le banc de vitesse figé ; leurs zéros générés ne signifient pas absence d’URL.** Le comptage détecté et l’entrée de session URL sont exacts ; la source livrée corrige l’instrumentation, avec empreinte du corpus de 1 Mo inchangée, mais les grandes passes de comptage n’ont pas été refaites après ce correctif.

Δ RSS / entrée est un ratio descriptif entre deux pics de processus, pas la taille exacte d’une table. Les scénarios dates fixes / identités fixes / deux variables sont implémentés et testés ; leur campagne mémoire dédiée reste à exécuter. Les téléphones FR/CH couverts, les +44 hors périmètre et la limite des noms sans NER sont distingués sans changer les règles.

## Moteur et Rust : expérimentaux

Analyse seule sur 30 000 logs, trois tours alternés : référence 2817,034458 ms, préfiltres 2356,787583 ms, normalisation 2721,299041 ms, ensemble 2143,069125 ms. Observations exploratoires respectives −16,3 %, −3,4 %, −23,9 %. Parité complète réussie sur 30 004 textes, deux transformations par cas. Tests supplémentaires : 953 cas complets, Unicode/ligatures/marques combinantes/écritures non latines/emojis/UTF-16/URL/EMAIL/manuels, concurrence et annulation.

La matrice CLI a commencé à 07:04:40 UTC et a été arrêtée pour le départ du mainteneur pendant prefiltres-2. Deux tours complets des candidats et trois de référence sont conservés ; le passage interrompu n’est pas compté. Les 300 Mo C, courriels et lignes longues restent à mesurer. **C n’est donc pas intégré et aucun gain CLI C n’est annoncé.** Aucun pourcentage isolé n’est additionné pour prédire la combinaison.

Rust est un prototype std isolé d’un seul motif ISO, avec scanner TS du même algorithme, bornes ASCII exactes et positions UTF-16. Revue indépendante sans divergence repérée ; médiane paire et parité exacte de chaque corpus préparées. **Cargo fmt/test/build et mesures n’ont pas été exécutés.** WASM absent. Aucune décision de portage de production ; aucun gain Rust annoncé. Sources et commandes : branche Rust, `tools/perf-rust/README.md`.

## Parité, validation et confidentialité

B : 37 tests ciblés réussis ; comparaison avant/après wash/tidy/clean sur 1 211 lignes / 108 582 octets, plus de 999 compteurs, dates répétées, types entrelacés, IPv6 équivalentes, logins longs/de domaine, rattachement personne et secrets. Sorties et diagnostics identiques, reproduits avec l’outil versionné. Combinaison expérimentale : mêmes trois parités réussies ; suite complète 2 213 réussis, huit sautés, typecheck réussi. Son premier lint a échoué sur le formatage du seul outil compare-clean-output.ts, corrigé puis lint normal réussi.

A final : 13 tests ciblés réussis, lint/typecheck réussis. C ciblé : préfiltres 187, normalisation 186, combiné/outils 194 réussis, sans échec ni saut. Une commande TypeScript ciblée a d’abord échoué TS5112, corrigée avec le drapeau requis --ignoreConfig ; les commandes normales de typecheck sont passées sans changer de configuration.

Validation finale sur l’intégration A+B : **2 203 tests réussis, zéro échec, huit sautés** (modèles NER absents, pas un succès NER).

| Commande | Code |
| --- | ---: |
| `rtk npm run lint` | 0 |
| `rtk npm run typecheck` | 0 |
| `rtk npm test` | 0 |
| `rtk npm run build:cli` | 0 |
| `rtk npm run build` | 0 |

Contrôle de confidentialité retenu : régressions CLI avec secrets et diagnostics sans valeurs, revue du diff (clés uniquement en mémoire ; aucun réseau, stockage, worker, CSP ou export ajouté), tests de parité. Les e2e Chrome n’ont pas été exécutés localement pendant cette livraison partielle. Les transferts expérimentaux Rust n’ont pas été exécutés non plus. Les contrats publics, packs, couverture, NER, CSP, workflows, ruleset et versions sont inchangés.

## Artefacts et reprise

Archive durable : [artefacts-2026-12-02.tar.gz](artefacts-2026-12-02.tar.gz), SHA-256 **`605e7bbd2fb15f90983909f8cad5498f15cdf13c6ce6255712f83bbedbedf5d0`**. Elle contient les JSON bruts complets, inventaires de build, commandes de rejeu, journaux de validation et un manifeste d’empreintes de chaque fichier ; aucun corpus ni table de correspondance. Les originaux restent sous `/tmp/lessive-perf-nuit-artifacts/`.

Inventaire complet de référence : 97 fichiers, graphe `41b08563cbfb332bc6b5f6f07c0cad6d265801fad7f50c52c2548e5690ec2e63`, identique à la reconstruction dédiée. B : seul session.js diffère, graphe `6707c6e1140adda43db4f35850f77924086d30cc13fcd14a805b3a42b9973030`. Cela complète le hash main.js seul du banc, insuffisant pour identifier tout le build.

À reprendre : finir/recommencer proprement la matrice C sur alimentation stable, vérifier courriels/lignes longues et parité, décider les lots, puis exécuter Rust offline et ses tests. Refaire les grandes cardinalités avec l’instrumentation URL finale ; exécuter les scénarios mémoire isolés et e2e Chrome. Ne pas traiter les sources ou contrôles non exécutés comme des succès. Aucun benchmark de l’équipe ne doit rester actif après cette livraison.

PR en brouillon et état CI : à compléter après la sauvegarde Git ; aucune fusion autorisée.

## Reprise complète — 10:16 UTC

Le mainteneur a confirmé « le tout ». Alimentation secteur vérifiée, batterie100%. Nouveau tour avec référence et échauffements, sans compter les mesures interrompues ; les références du code, du banc et des builds restent figées. La campagne et Rust restent à terminer avant la livraison définitive.
