# Prototype isolé de reconnaissance d’horodatages

Cette expérience compare une opération précise, **extraire tous les intervalles UTF-16 du motif `timestamp-iso-utc-fraction`**, puis calculer une somme de contrôle des positions. Elle n’est importée ni par le produit ni par ses builds. Le crate n’a aucune dépendance ; aucune bibliothèque de regex Rust n’est utilisée.

## Sous-ensemble et garanties reproduites

Le motif est lu depuis `packs/dates/rules/timestamps.json` dans le checkout TypeScript optimisé passé au harness. Son texte et ses drapeaux doivent être strictement égaux à la constante déclarée dans `scanner.ts` : un changement du pack fait échouer l’expérience, au lieu de changer silencieusement le périmètre.

- Années 1900 à 2099, mois 01 à 12, jours 01 à 31 ; aucune validation calendaire ajoutée. Le 31 février reste accepté comme dans le motif.
- Heures 00 à 23, minutes et secondes 00 à 59, fraction de 1 à 9 chiffres, suffixe UTC Z ; T et Z acceptés en minuscules aussi.
- Bornes exactes de la règle : avant, absence d’un caractère ASCII de `\w./:-` ; après, absence d’un caractère ASCII de `\w:+-` et absence de point suivi d’un chiffre.
- Le drapeau de la règle est `i`, **sans `u`**. Les frontières `\w` sont donc ASCII : `é`, `ſ`, `K` et les écritures non latines ne deviennent pas des lettres ASCII par une nouvelle normalisation.
- Les positions sont en unités UTF-16 sur le texte original. Le scanner Rust parcourt UTF-8 et compte les unités UTF-16 au fil de l’eau ; les correspondances elles-mêmes sont ASCII. Emojis et accents avant les dates font partie des tests.

Les autres formats de dates, le décodage des URL, le contexte, les scores, les conflits, les objets `Detection`, les dictionnaires, le NER et les transformations CLI restent hors de l’opération mesurée. Les garanties des 149 motifs ne sont pas remplacées par ce scanner.

## Quatre chemins comparés

| Chemin | Opération |
| --- | --- |
| `ts-regex` | Motif inchangé du pack, moteur RegExp de V8, instance réutilisée avec remise à zéro de `lastIndex`. |
| `ts-optimized` | Préfiltre importé depuis le checkout optimisé, puis nouvelle RegExp comme dans `PatternRecognizer`, extraction des seuls intervalles. Aucun objet `Detection` construit. |
| `ts-scanner` | Parcours manuel en TypeScript avec les mêmes tests de champs et de bornes que le scanner Rust. |
| `rust-scanner` | Même méthode de parcours, implémentée avec la bibliothèque standard Rust, compilation release. |

Le scanner TypeScript permet de distinguer l’effet de la méthode de celui de l’implémentation native. Les représentations UTF-16/UTF-8, les allocations et le ramasse-miettes JavaScript restent inclus : ce n’est pas une mesure du langage seul. Le moteur RegExp de V8 est lui aussi natif. Le chemin `ts-optimized` rejoue seulement l’étape motif de l’implémentation optimisée ; il ne mesure pas un appel complet au moteur. Les gains des préfiltres/dictionnaires TypeScript sur le CLI sont mesurés séparément par le coordinateur.

## Reproduction

Aucun téléchargement n’est nécessaire. Depuis `tools/perf-rust/`, dans un créneau de charge exclusif :

```bash
cargo fmt --check
cargo test --offline
cargo build --release --offline --verbose
```

Conserver le journal du build `--verbose` pour les invocations effectives de rustc et leurs options. Le JSON mesure les empreintes du binaire, des sources et de Cargo.lock, les versions complètes des outils et les variables de flags ; la commande de build qui y figure est la commande attendue, pas une attestation rétroactive de son exécution.

Depuis la racine du dépôt, après avoir validé le checkout TypeScript choisi :

```bash
node tools/perf-rust/compare.ts \
  --ts-root /chemin/checkout-typescript-optimise \
  --sizes 0.001,1,10 --processes 3 --rounds 5 \
  --json /chemin/nouveau-resultat.json
```

`--parity-only` exécute seulement la comparaison exacte. Le rapport est créé avec le mode privé 0600 et ne remplace aucun fichier existant. Le binaire peut aussi lire un texte synthétique sur stdin avec `--spans` (intervalles uniquement) ou `--bench 5` (agrégats temporels uniquement). Le protocole est UTF-8 ; aucune table de correspondance n’est transmise ou stockée.

La parité combine les 200 années avec les 12 mois et 31 jours syntaxiques, tous les horaires valides, les années 0000 à 9999, les valeurs 00 à 99 de chaque autre champ, les fractions de longueur 0 à 12, les variantes T/Z, toutes les paires de bornes ASCII, les préfixes/suffixes Unicode et chaque remplacement ASCII à chaque position d’un exemple. **Ce sont des domaines examinés séparément, pas le produit cartésien de tous les champs.** Les quatre chemins sont comparés exactement ; les données et intervalles eux-mêmes ne sont pas écrits dans le rapport.

## Mesure et limites

Chaque taille est générée en mémoire avec la graine 20261201. Avant les mesures, une passe distincte compare exactement les tableaux d’intervalles des quatre chemins sur le corpus complet de cette taille. Le rapport conserve seulement le nombre, les indicateurs d’égalité et l’empreinte des intervalles ; ces tableaux du parent ne font pas partie des processus mesurés. L’ordre des quatre implémentations est inversé un tour sur deux. Chaque processus effectue un échauffement, puis cinq passages chronométrés par défaut ; trois processus indépendants par chemin et par taille. La synthèse retient la médiane des médianes par processus et conserve tous les passages bruts. Pour un effectif pair, la médiane est la moyenne des deux valeurs centrales ; les travailleurs TS/Rust renvoient uniquement les passages bruts et ne calculent pas de médiane interne. Le test autonome de statistique se lance par `node --test tools/perf-rust/statistics.test.ts`. Les mesures sont sérialisées et ne doivent pas coïncider avec une autre compilation, suite de tests ou mesure.

`processingMs` comprend l’extraction, la matérialisation des intervalles et leur somme de contrôle. Les structures de résultats sont idiomatiques : tableaux de paires en JavaScript, vecteur de paires en Rust. Le checksum ne remplace pas la preuve de parité complète du corpus préalable.

`initializationMs` est mesuré **à partir de l’entrée du programme**, et exclut le démarrage du runtime et les imports statiques. `inputReadDecodeMs` inclut la lecture du tube et le décodage UTF-8. `wallMs` mesuré par le parent inclut le démarrage, les transferts stdin/stdout, l’échauffement et tous les passages. `inputEnqueueMs` est la fin d’écriture du parent dans le tube : ce n’est pas un coût de copie pur. L’encodage UTF-8 initial, fait une fois par taille, est mesuré séparément. Les processus TypeScript sont lancés par Node avec son support natif du TypeScript ; ce coût apparaît dans la durée murale.

Le RSS est celui du processus entier via `/usr/bin/time -l` sur macOS (octets convertis en Kio), ou `-v` sur Linux. Il inclut runtime, texte et résultats ; il n’est pas la taille exacte du noyau ou d’une table.

Aucune cible WASM n’était installée au lancement. Le chemin JavaScript/WASM n’est pas mesuré et aucune cible n’est téléchargée. Un avantage du scanner Rust sur ce noyau ne prouve aucun avantage sur le CLI complet, et encore moins sur le navigateur. Les résultats exécutés et leur conclusion figurent dans [resultats.md](resultats.md).
