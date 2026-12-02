# Pistes d'amélioration des performances

**Statut :** plan de travail du 1er décembre 2026, mis à jour après la campagne du 2 décembre (#50). Les pistes 4.2 (préfiltre) et 4.7 (mémoire de `clean`) sont réalisées, ainsi que le partage du texte normalisé entre dictionnaires ; le reste n'est pas implémenté. Les chiffres cités sont ceux de [performances-cli.md](performances-cli.md) ou mesurés pour ce document ; tout le reste est une **hypothèse à vérifier** par mesure avant de modifier le code. Le script de benchmark `scripts/perf/bench-cli.ts` doit servir de référence unique.

Le [plan pour la mission de nuit](plan-performances-nuit.md) précise l’ordre de réalisation après analyse du benchmark complet : cardinalités, session de `clean`, moteur TypeScript, puis prototype Rust. Le [prompt des agents](prompt-agents-performances.md) permet de lancer cette mission dans une nouvelle session.

## 1. Où part le temps

| Situation | Mesure disponible | Source |
|---|---|---|
| Règles seules, lignes de 1 000 octets | 7,45 Mo/s, 7 454 lignes/s | performances-cli.md |
| Règles seules, lignes de 35 octets | 0,72 Mo/s, 20 672 lignes/s | performances-cli.md |
| Règles seules, ligne avec une personne | 10 995 lignes/s | performances-cli.md |
| `wash` / `clean`, 200 000 lignes (7,7 Mo), 400 000 valeurs distinctes pour `clean` | 17,7 s / 18,0 s ; pic RSS 118 Mo / 260 Mo | mesuré le 1er décembre 2026, un passage, Apple M5 |
| NER CPU q8, ligne de 999 caractères | 56,85 ms/ligne | performances-cli.md |
| NER CPU q8, 10 Mo | 693 s (environ 14 Ko/s), pic RSS 1,18 Go | performances-cli.md |
| NER WebGPU q8, ligne de 999 caractères | 145,97 ms/ligne, soit 2,57 fois plus lent que le CPU | performances-cli.md |

Conclusion : le **NER domine très largement** dès qu'il est activé (plusieurs centaines de fois plus lent que les règles sur des lignes de 1 000 caractères : 56,85 ms contre environ 0,13 ms par ligne). Les règles seules sont déjà rapides ; leurs gains possibles sont d'un autre ordre et concernent surtout les lignes courtes.

## 2. NER : leviers par ordre de rapport gain / effort

Le moteur appelle le modèle **une ligne à la fois**, segment par segment (`src/ner/transformers-engine.ts`, `recognize`, 1 000 unités UTF-16 avec 100 de recouvrement), sans lot. C'est le point de départ des pistes suivantes.

1. **Regrouper les segments en lots** (hypothèse : le plus gros gain). Transformers.js accepte un tableau d'entrées ; un lot amortit le coût fixe d'une inférence, indispensable pour qu'un GPU soit rentable. À mesurer : lots de 1, 8, 32 et 128 segments, avec remplissage dynamique et tri par longueur. L'ordre des lignes et la contre-pression du CLI restent à préserver : le lot doit être borné et vidé en fin de fichier.
2. **Ne pas appeler le NER quand c'est inutile** (hypothèse, à évaluer contre le rappel). Exemples : ligne vide, ligne sans mot à majuscule, ligne entièrement couverte par des règles. Le risque est de perdre des noms en minuscules ou en majuscules intégrales ; à mesurer avec [evaluation-ner.md](evaluation-ner.md) avant toute activation, et à rendre optionnel.
3. **Éviter de refaire le même calcul** sur des logs très répétitifs (hypothèse). Un cache en mémoire par ligne identique ou par gabarit évite des inférences, mais il retient du texte original : il doit rester en mémoire du processus, borné, jamais écrit ni journalisé (R5), et n'être activé qu'après décision explicite.
4. **Parallélisme CPU** (hypothèse). Plusieurs sessions dans des `worker_threads`, ou réglage des fils d'ONNX Runtime. Coût : environ 1,1 Go par modèle chargé, donc la mémoire croît avec le nombre de sessions. À comparer au gain d'un lot unique avant de choisir.
5. **Modèle plus léger** (hypothèse). Un modèle distillé ou plus petit peut accélérer fortement mais change la qualité : à n'adopter qu'avec une évaluation de rappel sur le même corpus. Les modèles ne sont pas versionnés (voir `models/README.md`).
6. **Précision** : q8 reste la référence actuelle ; fp16 ou fp32 ne sont utiles que si un accélérateur les exige (voir la section 3), au prix de poids plus gros.

## 3. NER sur GPU

### Ce qui est établi

- L'essai WebGPU du 20 novembre, avec le modèle q8 local et **une inférence par ligne**, est 2,57 fois plus lent que le CPU. Le placement des opérateurs et d'éventuels replis sur CPU n'ont pas été profilés : la cause du ralentissement reste inconnue.
- `onnxruntime-node` 1.30, installé ici sur macOS arm64, contient le fournisseur d'exécution **CoreML** (présence vérifiée dans la bibliothèque), et Transformers.js connaît le périphérique `coreml`. Le type `NerDevice` (`src/ner/options.ts`) n'accepte aujourd'hui que `wasm`, `webgpu` et `cpu`.

### Voie A : CoreML via onnxruntime (recommandée en premier)

- Garde le CLI en Node, sans nouvelle dépendance (R9) ni requête réseau (R1).
- Changement minimal : ajouter `coreml` à `NerDevice`, puis une option du CLI (par exemple `--ner-device cpu|coreml`) avec repli explicite sur le CPU et message clair, jamais silencieux.
- **Incertitudes** : CoreML peut refuser ou répartir mal les opérateurs des poids q8 (il faudrait alors essayer fp16 ou fp32) ; Transformers.js 4.3 peut ne pas transmettre le périphérique à onnxruntime-node comme attendu ; certains opérateurs peuvent retomber sur le CPU.

### Voie B : portage MLX, dans l'esprit de `opinel_mac`

Le projet `opinel_mac` (dépôt voisin, hors de celui-ci) charge un modèle dans MLX/Metal, en Python, sur le GPU d'un Mac Apple Silicon. Transposé à Lessive, cela suppose Python, MLX et un portage de CamemBERT en dehors du périmètre « Node, sans dépendance à l'exécution » (R9). À n'étudier que si la voie A échoue **et** avec l'accord du mainteneur, comme outil séparé et facultatif, hors du bundle web.

### Critères d'acceptation avant d'ajouter une option GPU

1. **Débit** : au moins 2 fois plus rapide que le CPU q8 à lot équivalent, sur un corpus de 1 Mo et de 10 Mo, démarrage et chargement exclus puis inclus.
2. **Parité** : mêmes détections que le CPU sur le corpus d'évaluation (accord de 99 % ou plus sur les intervalles et types, écarts relus à la main).
3. **Mémoire** : pic RSS documenté, pas supérieur au CPU de plus de 30 %, sans fuite sur 10 Mo.
4. **Robustesse** : si l'accélérateur est absent ou échoue, le CLI échoue ou retombe sur le CPU avec un message explicite, jamais en mode dégradé silencieux (comme le garde-fou `guardNer` actuel).
5. Sans amélioration démontrée, l'option n'est pas ajoutée et la mesure est consignée dans performances-cli.md.

### Protocole de mesure

Déposer le modèle à la main dans `models/Xenova/camembert-ner` (jamais téléchargé par un agent). Étendre `scripts/perf/compare-ner-devices.ts` avec `coreml` et des lots de 1, 8, 32 et 128 segments, sur plusieurs séries, en notant puce, version de Node et d'onnxruntime, charge de la machine et refroidissement (un MacBook Air sans ventilateur ralentit sous charge prolongée, comme l'a observé `opinel_mac`).

## 4. Règles et moteur (sans NER)

Hypothèses à vérifier par profil (`node --cpu-prof`) avant de coder :

1. **Coût par catégorie de règle** : mesurer chaque pack et chaque règle (désactivation une à une). Les lignes courtes à 20 000 lignes/s laissent supposer un coût fixe par ligne (allocations, passes d'expressions régulières) plus qu'un coût par caractère.
2. **Préfiltre par littéraux** — *réalisé (#50)* : `src/core/recognizers/pattern-prefilter.ts` déduit de chaque motif des fragments littéraux nécessaires et saute la règle quand aucun n'est présent. Avec le partage du texte normalisé entre dictionnaires, l'analyse seule est 23,9 % plus rapide sur 30 000 lignes de logs synthétiques, avec une parité complète des détections.
3. **`--language fr|en`** déjà disponible : mesurer son effet réel ; en faire le défaut conseillé pour de gros fichiers si le gain est net.
4. **Écriture par lots** : le CLI attend chaque écriture ligne par ligne ; regrouper plusieurs lignes par écriture réduit les attentes, à condition de garder la contre-pression et la mémoire bornée.
5. **Lecture et analyse en parallèle** : séparer lecture/écriture et analyse (un worker) pour recouvrir les entrées-sorties et le calcul.
6. **Découpage d'un gros fichier en tronçons traités en parallèle** : sans conséquence pour `wash` et `tidy`, **incompatible tel quel avec `clean`** (la table de repères est partagée et l'ordre d'apparition fixe les numéros). Pour `clean`, il faudrait deux passes ou une table partagée ; ne pas l'envisager avant les gains simples.
7. **Mémoire de `clean`** — *réalisé (#50)* : la session ne retient qu'une clé et un numéro par valeur (−35,24 % de pic mémoire médian sur 100 Mo). La mémoire reste proportionnelle aux valeurs distinctes : aucun plafond ni avertissement n'est ajouté, et la borne mémoire du masquage V1 n'est pas promise.
8. **Démarrage à froid** (chargement des packs, import dynamique du NER) : mesurer `--help`, fichier vide et petit fichier ; utile pour les nombreux petits fichiers.

## 5. Méthode

- Une mesure sans protocole n'est pas une mesure : même machine, charge notée, plusieurs passages, médiane et écart, un seul paramètre qui change à la fois.
- Chaque optimisation s'accompagne de son avant/après dans [performances-cli.md](performances-cli.md), avec la commande exacte, et ne dégrade ni les détections ni la confidentialité (R5, R7).
- Ordre proposé : (1) mesurer avec le script de benchmark, (2) profil des règles et gains simples de la section 4 (préfiltre et mémoire de `clean` faits), (3) lots NER, (4) CoreML, (5) parallélisme, (6) le reste selon les chiffres.
- Données de test : uniquement synthétiques, générées à l'exécution et jamais versionnées (R10).

## 6. Questions ouvertes

- Le gain d'un lot NER est-il suffisant pour que le NER devienne praticable sur des logs de 100 Mo ?
- CoreML accepte-t-il le modèle q8, ou faut-il fp16 ?
- Le préfiltre du NER (2) préserve-t-il le rappel sur les logs réels ? Les entrées réelles ne doivent pas servir de tests versionnés.
- Faut-il documenter une recommandation de matériel (Apple Silicon, nombre de cœurs) selon la taille du fichier ?


## Résultats du 2 décembre 2026

La session compacte de `clean` réduit le RSS médian de 35,24 % sur 100 Mo. La durée médiane est pratiquement identique et les repères sont inchangés. Le comptage exact confirme que les dates dominent la cardinalité des logs de cette campagne.

Les préfiltres réduisent le temps d’analyse de 16,3 % et la normalisation partagée de 3,4 % sur les 30 000 lignes testées. Ensemble, ils le réduisent de 23,9 %. La comparaison CLI avec session compacte donne environ 23 % de temps en moins à 100 Mo. Les mesures de courriels et de lignes longues confirment l’intérêt de la combinaison sur ces cas. Le moteur de production reste en TypeScript. Voir [le rapport contrôlé](performances-nuit/resultats.md) pour les cas, la parité et les résultats bruts.
