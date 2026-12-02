# Performances de Lessive — campagne du 2 décembre 2026

## État livré

Métrologie, session compacte et deux optimisations TypeScript retenues. Rust a été mesuré sur un motif isolé et reste sur sa branche expérimentale. Le lancement effectif était le **1er décembre à 21:57:03 UTC, 22:57:03 Europe/Zurich**. L’échéance initiale du 2 décembre à 06:00 UTC a été levée par le mainteneur. Après une interruption pour emporter le portable, la campagne a repris à 10:16 UTC sur secteur et la matrice a terminé à 11:21:33 UTC. Le rapport du point de reprise est archivé.

## Références et branches

- Code initial figé : `1a2118357f02a357a3a7fc38059f6828b00e8407`. Base documentaire : `fb4defc29b28ab968196a6a783a76d54d65d3d22`. Au lancement, origin/main `9e2faa3` ne contenait pas 1a21183.
- Intégration : `agent/perf-nuit-2026-12-01`, worktree `/tmp/lessive-perf-nuit-integration`. Session B intégrée `70979b1`, outil de parité `e956e4c`.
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

Tous les horodatages générés de ces corpus sont détectés. Les 20 000 indices ne bornent ni les dates ni l’ensemble des IP. Les JSON contiennent aussi occurrences et valeurs générées distinctes par type. Les URL constantes ont été instrumentées après la campagne de vitesse. Une nouvelle passe de génération reproduit exactement les trois empreintes et compte une valeur URL distincte par taille, avec respectivement 7 366, 73 408 et 220 345 occurrences. Les comptages détectés d’origine restent dans les JSON et le complément figure dans `generation-url.json`.

Δ RSS / entrée est un ratio descriptif entre deux pics de processus, pas la taille exacte d’une table. Les scénarios dates fixes, identités fixes et deux dimensions variables ont chacun leur contrôle mémoire et leur comptage exact dans les artefacts complémentaires. Les téléphones FR/CH couverts, les +44 hors périmètre et la limite des noms sans NER sont distingués sans changer les règles.

## Comparaison des dimensions de cardinalité

Chaque profil compte 100 000 lignes, avec trois paires alternées et un échauffement séparé. Le comptage exact est exécuté après les mesures sur un processus distinct et vérifie l’empreinte du corpus. Les 36 mesures et les 12 échauffements ont réussi. Toutes les empreintes des sorties wash et clean concordent entre versions et répétitions.

| Dimension variable | Clés DATE | Entrées totales | `clean` RSS référence / compact, Kio | Temps médian référence / compact, s |
| --- | ---: | ---: | ---: | ---: |
| Identités | 3 | 70 293 | 179 328 / 176 736 | 12,996 / 13,213 |
| Dates | 88 075 | 88 080 | 180 272 / 122 032 | 14,432 / 14,307 |
| Dates et identités | 88 075 | 158 365 | 184 784 / 155 008 | 13,253 / 13,106 |

Le profil à dates variables confirme une baisse de 32,3 % du RSS médian. Le faible écart du profil à dates fixes reste dans la dispersion. Le JSON donne le détail par type, les bornes, le MAD et les ratios descriptifs Δ RSS / entrée. Outil `f0f51ed`, quatre tests ciblés réussis après correction de deux erreurs ESLint.

## Décision moteur et Rust

Analyse seule sur 30 000 logs et trois tours alternés. La référence prend 2 817 ms, les préfiltres 2 357 ms (−16,3 %), la normalisation 2 721 ms (−3,4 %) et les deux 2 143 ms (−23,9 %). Parité complète sur 30 004 textes et deux transformations par cas. Les tests de parité supplémentaires couvrent 953 cas, Unicode, URL et variante EMAIL, corrections manuelles, concurrence et annulation.

La matrice CLI figée a mesuré les deux optimisations seules et la combinaison avec B. Tours 0, 1 et 3 retenus après remplacement du tour interrompu, en ordre direct, inverse, puis direct. `reference-2` est conservé à part. Toutes les empreintes des corpus concordent et tous les codes de sortie retenus valent zéro. À 300 Mo il s’agit d’un passage par version et commande. Les colonnes donnent **temps médian en secondes / MAD en secondes / RSS médian en Kio**. Les données brutes et bornes sont dans les JSON.

| Mo | Commande | n | Référence | Préfiltres | Normalisation | Combinaison B+C |
| ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 10 | wash | 3 | 11.424 / 0.097 / 135776 | 9.641 / 0.082 / 138016 | 10.637 / 0.100 / 142768 | 8.802 / 0.092 / 119520 |
| 10 | clean | 3 | 11.555 / 0.041 / 183296 | 9.796 / 0.028 / 183296 | 10.816 / 0.052 / 184432 | 9.030 / 0.007 / 130320 |
| 100 | wash | 3 | 112.425 / 0.166 / 142352 | 93.690 / 0.073 / 142528 | 103.208 / 0.060 / 142608 | 86.277 / 0.541 / 164128 |
| 100 | clean | 3 | 115.693 / 0.561 / 782496 | 94.567 / 0.674 / 504704 | 106.143 / 0.939 / 841632 | 88.516 / 0.181 / 398896 |
| 300 | wash | 1 | 333.216 / 0.000 / 166224 | 281.858 / 0.000 / 168640 | 329.812 / 0.000 / 153376 | 278.136 / 0.000 / 144048 |
| 300 | clean | 1 | 338.388 / 0.000 / 1114992 | 300.709 / 0.000 / 1098560 | 336.829 / 0.000 / 1117296 | 292.539 / 0.000 / 622336 |

À 100 Mo, la combinaison réduit le temps médian de **23,26 % pour wash et de 23,49 % pour clean**. Les résultats CLI isolés et la mesure d’analyse justifient les deux optimisations, dont la normalisation apporte aussi un gain en combinaison. Les trois tours du banc courriels donnent −9,46 % pour wash et −9,76 % pour clean sur les lots de 20 fils. Les trois cas de lignes longues donnent −7,31 % à −12,53 %. Ces mesures incluent le démarrage du CLI. Les données sont régénérées avec le banc et la graine figés. Le banc ne publie pas d’empreinte des entrées pour ces deux scénarios. La couverture connue des téléphones et des noms reste celle de la référence.

Intégration C : `d77a120`, `8f49266`, `7f32b96`. Le lot ne modifie aucun contrat public, pack ou seuil. La comparaison de sortie a été reproduite pour la combinaison sur les trois commandes, avec égalité des sorties et diagnostics.

Le prototype Rust reproduit les positions UTF-16 du motif ISO UTC avec fraction sur **190 942 cas** et sur les trois tailles mesurées. À 10 Mo le traitement prend 4,76 ms en Rust, 19,41 ms pour le scanner TS équivalent et 4,33 ms pour la RegExp du chemin TypeScript optimisé. Le temps mural inclut démarrage, transferts, échauffement et répétitions. La cible WASM était absente. La recommandation est de **garder le moteur TypeScript**. Rapport et résultats natifs dans la branche expérimentale `agent/perf-nuit-rust-2026-12-01` au commit `a92f7ce` ([rapport dédié](https://github.com/nbocquet/lessive/blob/a92f7ce/tools/perf-rust/resultats.md)). `cargo fmt --check`, 4 tests Rust hors ligne, 3 tests Node et build release hors ligne réussis.

## Parité, validation et confidentialité

B : 37 tests ciblés réussis ; comparaison avant/après wash/tidy/clean sur 1 211 lignes / 108 582 octets, plus de 999 compteurs, dates répétées, types entrelacés, IPv6 équivalentes, logins longs/de domaine, rattachement personne et secrets. Sorties et diagnostics identiques, reproduits avec l’outil versionné. Combinaison expérimentale : mêmes trois parités réussies ; suite complète 2 213 réussis, huit sautés, typecheck réussi. Son premier lint a échoué sur le formatage du seul outil compare-clean-output.ts, corrigé puis lint normal réussi.

A final : 13 tests ciblés réussis, lint/typecheck réussis. C ciblé : préfiltres 187, normalisation 186, combiné/outils 194 réussis, sans échec ni saut. Une commande TypeScript ciblée a d’abord échoué TS5112, corrigée avec le drapeau requis --ignoreConfig ; les commandes normales de typecheck sont passées sans changer de configuration.

Validation finale sur l’intégration A+B+C, SHA de code `f0f51ed` : **2 229 tests réussis, zéro échec, huit sautés** (modèles NER absents, pas un succès NER).

| Commande | Code |
| --- | ---: |
| `rtk npm run lint` | 0 |
| `rtk npm run typecheck` | 0 |
| `rtk npm test` | 0 |
| `rtk npm run build:cli` | 0 |
| `rtk npm run build` | 0 |
| `rtk npm run test:e2e` | 0 |

Chrome local a exécuté 24 tests avec succès et en a sauté un faute de modèle NER sur disque. Le contrôle couvre le parcours de confidentialité, le hors ligne et le service worker. La session CLI a aussi été vérifiée par comparaison des secrets masqués et des diagnostics sans valeurs. Les transferts de l’expérience Rust utilisent seulement des entrées synthétiques en mémoire et des tubes locaux. Les rapports du prototype contiennent des agrégats et des empreintes. Aucun changement de contrat public, de couverture, de pack, de NER, de CSP ou de workflow.

## Artefacts et reprise

Archive durable : [artefacts-2026-12-02.tar.gz](artefacts-2026-12-02.tar.gz), SHA-256 **`79865433921b6c248db86fe7514792415836d409c2c375a07525d030843f50e5`**. Elle contient les JSON bruts complets, inventaires de build, commandes de rejeu, journaux de validation et un manifeste d’empreintes de chaque fichier ; aucun corpus ni table de correspondance. Les originaux restent sous `/tmp/lessive-perf-nuit-artifacts/`.

[Archive complémentaire](mesures-complementaires-2026-12-02.tar.gz), SHA-256 `9274ee3b669b10c8f8ade3090d10d9806d55013fee018ac53658258ebcc031e6`. Elle contient les 51 fichiers de la matrice reprise, des contrôles courriels et lignes longues, du profil mémoire, de la parité et de la validation, avec un manifeste d’empreintes individuelles. Le JSON natif Rust a pour SHA-256 `213b1ac761af68874b30d1c2c19c39c367ba8ad6bda46fe69f7ea717bf68a4cc`.

Inventaire complet de référence : 97 fichiers, graphe `41b08563cbfb332bc6b5f6f07c0cad6d265801fad7f50c52c2548e5690ec2e63`, identique à la reconstruction dédiée. B : seul session.js diffère, graphe `6707c6e1140adda43db4f35850f77924086d30cc13fcd14a805b3a42b9973030`. Cela complète le hash main.js seul du banc, insuffisant pour identifier tout le build.

## Commandes de reproduction complémentaires

```bash
node scripts/perf/compare-engine.ts --generator BANC_FIGE/scripts/perf/synthetic-logs.ts --variants reference=REF,prefiltres=PREF,normalisation=NORM,combinaison=COMBI --json analyse.json
node scripts/perf/quality-regressions.ts --benchmark BANC_FIGE/scripts/perf/bench-cli.ts --variants reference=REF_CLI,prefiltres=PREF_CLI,normalisation=NORM_CLI,combinaison=COMBI_CLI --out DOSSIER_RAPPORTS
node scripts/perf/memory-dimensions.ts --reference REF_CLI --compact B_CLI --json dimensions.json
```

Les chemins des builds, dates, rapports bruts et empreintes de toute la matrice figurent dans les manifestes. Le SHA du graphe complet lève l’ambiguïté d’une empreinte du seul point d’entrée CLI.

La PR est livrée en brouillon sur la branche de #49. GitHub déclenche `check` et `e2e` à son ouverture. Le statut courant est affiché sur la PR.
