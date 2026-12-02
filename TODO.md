# Travaux prévus

Le CLI V1 (#25), puis ses sous-commandes `wash`, `tidy` et `clean` avec le type `USERNAME` (#49), sont dans `main`. La campagne de performances des 1er et 2 décembre 2026 a livré la session compacte de `clean`, les préfiltres de motifs et la normalisation partagée des dictionnaires ([résultats](docs/performances-nuit/resultats.md)).

## CLI

- [ ] Trancher les questions encore ouvertes des sous-commandes : catégories exactes (URL, noms d'hôtes, identifiants de transaction) et rôles client/serveur d'une même IP. Voir [evolution-cli.md](docs/evolution-cli.md#questions-encore-ouvertes).

## Performances

Suite des [pistes d'amélioration](docs/pistes-performances.md), par ordre de priorité ; le détail et les critères sont dans [sa section 7](docs/pistes-performances.md#7-suite--prochaine-campagne). Chaque gain se mesure avec `scripts/perf/bench-cli.ts` avant d'être retenu.

- [ ] NER : regrouper les segments en lots (1, 8, 32 et 128) et mesurer le débit. C'est le principal levier : le NER est plusieurs centaines de fois plus lent que les règles.
- [ ] NER : essayer CoreML via onnxruntime (`--ner-device coreml`), selon les critères d'acceptation de la section 3 des pistes.
- [ ] Règles : écriture par lots et recouvrement lecture/analyse dans le CLI, puis mesure du démarrage à froid pour les nombreux petits fichiers.
- [ ] Refaire les mesures du navigateur avec CamemBERT : celles de [performances.md](docs/performances.md) datent de DistilBERT.

## Intégration continue

- [ ] Si le job `e2e` échoue de nouveau au lancement de Chrome, lire dans son journal la sortie d'erreur de Chrome, désormais affichée, pour en trouver la cause. Les blocages de six heures des PR #49 et #50 venaient d'un Chrome qui n'ouvrait pas son port DevTools, et la cause n'a pas été établie.
