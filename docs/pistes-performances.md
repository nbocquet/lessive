# Pistes d'amélioration des performances

**Statut :** plan de travail du 1er décembre 2026, mis à jour après la campagne du 2 décembre (#50). Les pistes 4.2 (préfiltre) et 4.7 (mémoire de `clean`) sont réalisées, ainsi que le partage du texte normalisé entre dictionnaires ; le reste n'est pas implémenté. La [section 7](#7-suite--prochaine-campagne) prépare la campagne suivante. Les chiffres cités sont ceux de [performances-cli.md](performances-cli.md) ou mesurés pour ce document ; tout le reste est une **hypothèse à vérifier** par mesure avant de modifier le code. Le script de benchmark `scripts/perf/bench-cli.ts` doit servir de référence unique.

La mission de nuit des 1er et 2 décembre 2026 a suivi son [plan](plan-performances-nuit.md), conservé pour mémoire : cardinalités, session de `clean`, moteur TypeScript, puis prototype Rust. Le prototype Rust n'a pas été retenu, et le moteur reste en TypeScript ([résultats](performances-nuit/resultats.md)).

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

Ces mesures datent du 1er décembre 2026, **avant** les optimisations de la #50 : elles décrivent l'ordre de grandeur, pas l'état actuel des règles ni de `clean`.

Conclusion : le **NER domine très largement** dès qu'il est activé (plusieurs centaines de fois plus lent que les règles sur des lignes de 1 000 caractères : 56,85 ms contre environ 0,13 ms par ligne). Les règles seules sont déjà rapides ; leurs gains possibles sont d'un autre ordre et concernent surtout les lignes courtes.

### Après la campagne du 2 décembre 2026

La session compacte de `clean` réduit le RSS médian de 35,24 % sur 100 Mo. La durée médiane est pratiquement identique et les repères sont inchangés. Le comptage exact confirme que les dates dominent la cardinalité des logs de cette campagne.

Les préfiltres réduisent le temps d’analyse de 16,3 % et la normalisation partagée de 3,4 % sur les 30 000 lignes testées. Ensemble, ils le réduisent de 23,9 %. La comparaison CLI avec session compacte donne environ 23 % de temps en moins à 100 Mo. Les mesures de courriels et de lignes longues confirment l’intérêt de la combinaison sur ces cas. Le moteur de production reste en TypeScript. Voir [le rapport contrôlé](performances-nuit/resultats.md) pour les cas, la parité et les résultats bruts.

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
- CoreML accepte-t-il le modèle q8, ou faut-il fp16 ? *Réponse partielle (7.4) : il l'accepte mais n'en exécute qu'une partie, plus lentement que le CPU et avec d'autres détections ; fp16 ou fp32 restent à essayer, avec des poids déposés à la main.*
- Ne pas appeler le NER sur certaines lignes (section 2, piste 2) préserve-t-il le rappel sur les logs réels ? Les entrées réelles ne doivent pas servir de tests versionnés.
- Faut-il documenter une recommandation de matériel (Apple Silicon, nombre de cœurs) selon la taille du fichier ?

## 7. Suite : prochaine campagne

Plan préparé le 2 décembre 2026, après la version 0.2.0. **Avancement** : 7.1 réalisée le 3 décembre (référence dans [performances-cli.md](performances-cli.md#référence-de-la-campagne-suivante--v020--3-décembre-2026)) ; 7.2.1 réalisée par réutilisation de l'expression régulière dans le moteur (−27,6 % sur `wash`, sans réécriture des motifs Dates) ; 7.2.2 réalisée (écriture groupée, tampon de 1 Kio : −34,7 % sur `wash` de lignes de 35 octets vers un fichier) ; 7.2.3 abandonnée (critère de 20 % non atteint par les variantes testées : Node seul pèse 78 ms sur 138, le meilleur essai simple donne −5 %) ; 7.2.4 réalisée (`--language` : −10 à −13 %, présenté dans le README comme un compromis durée/couverture) ; la campagne 7.2 est close ; 7.3 abandonnée (lots NER : ×1,73 au mieux sur des logs courts, aucun gain sur des lignes longues, détections dépendantes de la composition du lot avec les poids q8) ; 7.4 abandonnée (CoreML avec les poids q8 : 2,8 à 4,6 fois plus lent que le CPU, 79 % d'accord, mémoire jusqu'à ×8,8 ; aucune option ajoutée) ; 7.5 réalisée le 3 décembre (`setImmediate` entre segments et `intraOpNumThreads` pour le CLI : −20 % sur `wash` avec NER de 1 Mo de logs courts, détections identiques ; mesures dans [performances-cli.md](performances-cli.md#étape-75--ner-sous-node--setimmediate-et-fils-donnx-runtime-3-décembre-2026)). Chaque étape est livrée par sa propre PR, avec son avant/après dans [performances-cli.md](performances-cli.md), une ligne au CHANGELOG si le gain est visible, et l'abandon consigné quand le critère n'est pas atteint.

### 7.1 Référence — *réalisée le 3 décembre 2026*

Référence sur Apple M4, Node v26.14.0 : `wash` 9,80 s sur 10 Mo de logs (103 040 lignes, 10 518 lignes/s), démarrage 112 ms (`--version`) et 140 ms (fichier vide), `--language fr` −12,9 % sur `wash`, pack Dates et `lang-fr-en` environ 24 % de l'analyse chacun, NER CPU q8 59,72 ms par ligne de 999 caractères et 11,79 ms par ligne de logs courts (pic RSS 1,13 à 1,28 Go). Détail, commandes et rapport JSON dans performances-cli.md.

- Figer la référence sur l'étiquette `v0.2.0`, et refaire sur la même machine les scénarios `logs`, `rules`, `coldstart`, `language` et `latency` de `scripts/perf/bench-cli.ts`. Les chiffres du 1er décembre cités ci-dessous datent d'avant la #50 : ils orientent le choix des étapes, ils ne servent pas de référence.
- Pour le NER, déposer le modèle à la main dans `models/Xenova/camembert-ner` (jamais téléchargé par un agent) et mesurer `scripts/perf/compare-ner-devices.ts` sur la référence : débit par ligne, lignes courtes et longues, pic RSS.

### 7.2 Règles seules : gains simples (risque faible)

Ordre de grandeur mesuré le 1er décembre (rapport [2026-12-01-m5-before.json](benchmarks/2026-12-01-m5-before.json)) : le pack Dates représente 762 ms sur 2 684 ms d'analyse (28 %), `lang-fr-en` 549 ms ; `--language fr` réduit la durée de `wash` de 16 % à sortie identique ; le CLI démarre en 99 ms (`--version`) et en 127 ms avec les packs chargés (fichier vide), pic RSS de 60 à 108 Mo.

1. *(Réalisé, 3 décembre 2026 — [mesures](performances-cli.md#étape-721--coût-par-règle-et-expression-régulière-réutilisée-3-décembre-2026) : le coût venait de la construction d'une `RegExp` par ligne et par règle dans le moteur, pas des motifs Dates ; aucun motif réécrit, −27,6 % sur `wash` de 10 Mo.)* **Coût par règle** : étendre le scénario `rules` du pack au niveau de la règle, puis réécrire les motifs les plus coûteux du pack Dates. Les packs restent des données (R8) ; critère : tests de packs et parité inchangés.
2. *(Réalisé, 3 décembre 2026 — [mesures](performances-cli.md#étape-722--écriture-groupée-dans-srcclirunts-3-décembre-2026) : tampon de 1 Kio plutôt que 64 Kio, à vitesse égale avec 60 Mio de pic RSS en moins ; à 1 Kio, −34,7 % fichier et −20,3 % stdout sur lignes de 35 octets.)* **Écriture groupée** : la boucle de `src/cli/run.ts` attend chaque écriture ligne par ligne (`output.write`). Regrouper les sorties dans un tampon borné (par exemple 64 Kio), vidé à la fin et avant toute erreur. Critère : sorties octet pour octet identiques, contre-pression et codes de sortie conservés, gain d'au moins 10 % sur les lignes courtes, sinon abandon.
3. *(Abandonné, 3 décembre 2026 — [mesures](performances-cli.md#étape-723--démarrage-à-froid--abandonnée-critère-non-atteint-3-décembre-2026) : plancher de Node 78 ms sur 138, lectures de packs en parallèle −5 %.)* **Démarrage à froid** : décomposer les 127 ms (import du moteur, chargement et validation des packs, compilation des motifs et des préfiltres). Ne charger que les packs utiles à la langue demandée est une piste ; critère : au moins 20 % de moins sur un fichier vide, détections identiques.
4. *(Réalisé, 3 décembre 2026 — [mesures](performances-cli.md#étape-724--language-remesuré-après-les-étapes-précédentes-3-décembre-2026) : −10 à −13 %, avec des détections perdues sur un texte de l'autre langue et parfois même sur un fichier monolingue.)* **`--language`** : remesurer après la #50 et, si le gain reste net, recommander `--language fr` ou `en` pour les gros fichiers dans le README.

### 7.3 NER par lots — *abandonnée le 3 décembre 2026*

*([Mesures](performances-cli.md#étape-73--ner-par-lots--abandonnée-critères-non-atteints-3-décembre-2026).) Le pipeline accepte bien un tableau et rend les jetons bruts avec leur `index`. Mais le CPU est déjà saturé par le calcul : des lots de 8 donnent ×1,73 de bout en bout sur 1 Mo de logs courts et rien sur des lignes de 999 caractères. Surtout, le modèle q8 quantifie ses activations sur tout le lot, si bien que les détections d'une ligne dépendent de ses voisines : 79 % d'accord sur les logs, 98 % sur le corpus d'évaluation, 4,2 % de lignes de `wash` modifiées. Le CLI reste ligne par ligne ; le prototype est sur la branche `agent/perf-7-3-prototype-cli`.*

Le contrat `NerEngine.recognize(text, ctx)` (`src/core/types/recognizer.ts`) traite un texte à la fois, et le CLI analyse une ligne puis attend son écriture avant de lire la suivante. Deux façons d'obtenir des lots :

- **Sans changer de contrat (à privilégier)** : un moteur NER qui regroupe les appels `recognize` reçus dans un court intervalle et les envoie en un seul appel au pipeline Transformers.js, puis rend à chacun ses détections. Le CLI analyse alors une fenêtre bornée de lignes en parallèle. La pseudonymisation et l'écriture restent séquentielles, dans l'ordre des lignes : la numérotation des repères de `clean` dépend de l'ordre d'apparition. L'application web n'est pas concernée.
- **Avec un nouveau contrat** (`recognizeBatch`) : plus simple à raisonner, mais il modifie `src/core/types` et demande l'accord explicite du mainteneur (R11).

À vérifier d'abord : que le pipeline `token-classification` de Transformers.js 4.3 accepte un tableau d'entrées sans agrégation et rend, pour chaque entrée, les jetons bruts avec leur `index`, dont dépend `src/ner/postprocess.ts`. Mesurer des lots de 1, 8, 32 et 128 segments, triés par longueur.

Critères : débit au moins doublé sur 1 Mo et 10 Mo ; détections identiques au traitement ligne par ligne sur le corpus d'évaluation, ou écarts relus et inférieurs à 1 % ; pic RSS documenté, fenêtre de lignes bornée.

### 7.4 CoreML, après les lots — *abandonnée le 3 décembre 2026*

*([Mesures](performances-cli.md#étape-74--coreml--abandonnée-aucun-critère-atteint-3-décembre-2026).) Avec les poids q8, CoreML ne prend que 546 nœuds sur 910, en 75 partitions : les produits matriciels entiers restent sur le CPU. Résultat : 33,83 ms par ligne de log contre 7,33 sur CPU avec des lots de 8, 79 % d'accord sur le corpus d'évaluation, jusqu'à 11 Go de pic RSS. Aucune option `--ner-device` n'est ajoutée. Un nouvel essai demanderait des poids fp16 ou fp32 déposés à la main par le mainteneur (question de la section 6).*

Le GPU n'est rentable qu'avec des lots. La voie A de la section 3 (CoreML via onnxruntime) se mesure donc sur le meilleur lot de l'étape 7.3, avec les mêmes critères d'acceptation.

### 7.5 NER sous Node : `setImmediate` et fils d'ONNX Runtime — *réalisée le 3 décembre 2026*

*([Mesures](performances-cli.md#étape-75--ner-sous-node--setimmediate-et-fils-donnx-runtime-3-décembre-2026).) `setImmediate` seul : −14 % par ligne de log ; 4 fils seuls : −19 % ; les deux : −30 % au moteur, −20 % de bout en bout (Apple M4, 117,9 s → 94,1 s sur 1 Mo). Sur des lignes de 999 caractères, aucun gain et environ +7 % avec 3 ou 4 fils. Règle du CLI : la moitié des processeurs logiques, entre 1 et 4, vérifiée sur cette seule puce.*

### 7.6 Plus tard, selon les chiffres

- Parallélisme par `worker_threads` pour `wash` et `tidy` (pas `clean`, voir la piste 4.6), seulement si les étapes précédentes laissent un écart significatif.
- Pistes 2 à 6 de la section 2 (éviter des appels au NER, cache, modèle plus léger), chacune évaluée contre le rappel.
- Le prototype Rust n'est pas repris : sur le motif mesuré, la RegExp du chemin TypeScript optimisé était déjà aussi rapide ([résultats](performances-nuit/resultats.md)).
