# Campagne de performances — nuit du 1er au 2 décembre 2026

## État de la mission

En cours. Lancement lu via l’horloge effective : **2026-12-01 21:57:03 UTC**, soit **22:57:03 Europe/Zurich**. Livraison avant **2026-12-02 06:00:00 UTC / 07:00 Europe/Zurich**. Réserve finale : dès **05:15 UTC / 06:15 locale**, aucun nouveau chantier.

Le checkout principal `/Users/bocquetnic/dev/lessive` reste sur `agent/plan-performances-nuit`. Ses dossiers non suivis `.claude/`, `.github/agents/` et `.github/skills/` sont laissés intacts. Le contrôle Git distant a réussi après autorisation d’accès aux métadonnées Git.

## Référence figée

- Code initial : `1a2118357f02a357a3a7fc38059f6828b00e8407` (trois régressions PR #49 corrigées).
- Base commune des worktrees : `fb4defc29b28ab968196a6a783a76d54d65d3d22`, dont le seul écart à ce code est le commit de préparation limité aux quatre fichiers documentaires.
- `origin/main` au lancement : `9e2faa3c699d9fddc1f31229f7742f8449fad2cb`, ne contient pas `1a21183`. Pas de changement de référence durant la campagne.
- Le rapport historique `docs/benchmarks/2026-12-01-m5-before.json` n’a pas de SHA producteur : aucun gain ne sera établi contre ce seul fichier.

## Environnement et isolement

Mac arm64 Apple M5 (identification matérielle à compléter), Darwin 27.0.0, Node **v26.13.1**, npm **11.20.0**, RTK **1.2.1**. Rust natif : cargo **1.100.0**, rustc **1.100.0** ; seule cible installée : `aarch64-apple-darwin`. Registre Cargo local présent ; aucune installation ni modèle téléchargé. Les dépendances npm existantes ont été copiées localement dans chaque worktree ; aucun script d’installation exécuté. Chaque worktree possède ses propres sorties de build.

| Lot | Branche | Worktree | Attribution exclusive |
| --- | --- | --- | --- |
| Coordination | `agent/perf-nuit-2026-12-01` | `/tmp/lessive-perf-nuit-integration` | Ce rapport, CHANGELOG, documentation et configurations communes |
| A | `agent/perf-nuit-mesures-2026-12-01` | `/tmp/lessive-perf-nuit-a` | `scripts/perf/bench-cli.ts`, helpers/tests dédiés |
| B | `agent/perf-nuit-session-2026-12-01` | `/tmp/lessive-perf-nuit-b` | `src/cli/session.ts`, nouveaux tests dédiés |
| C | `agent/perf-nuit-moteur-2026-12-01` | `/tmp/lessive-perf-nuit-c` | Internes détecteurs/normalisation/orchestration core, tests, hors contrats |
| Référence | `agent/perf-nuit-reference-2026-12-01` | `/tmp/lessive-perf-nuit-ref` | Code initial + banc corrigé à venir |

## Protocole décidé

Un seul benchmark, build ou test de charge de l’équipe à la fois. Le coordinateur attribue les créneaux ; lecture et préparation de code continuent librement. Comptages exacts dans une passe distincte, hors chronométrage et processus RSS du CLI. Données exclusivement synthétiques dans des dossiers privés ; seuls agrégats, empreintes et générateurs sont conservés dans Git.

Après revue de A, même banc corrigé pour référence, B seul, C préfiltres seul, C normalisation seule et combinaison retenue. Objectif de campagne : avant/après alternés, trois passages 10 et 100 Mo, une vérification d’échelle 300 Mo wash/clean par version. Rapporter le nombre réel de passages et la dispersion ; réduire explicitement le périmètre si nécessaire. Aucun gain cumulé par addition de pourcentages.

## Journal des jalons

- 21:57 UTC : heure, état initial et lectures de mission.
- 22:00 UTC environ : références distantes vérifiées, référence figée, cinq worktrees créés ; A/B/C démarrés en parallèle, sans autorisation de charge tant qu’un créneau n’est pas attribué.

## Résultats, vérifications et livrables

À compléter après exécution. Aucun gain encore établi. Rust non démarré ; WASM non disponible dans la toolchain installée.

## Travail non fait et questions ouvertes

En cours : cardinalités, revue/parité des lots, mesures contrôlées, validation intégrée, prototype Rust natif et PR en brouillon. Aucune modification de contrat public, couverture, NER, workflow, CSP, ruleset ou format d’export prévue.
