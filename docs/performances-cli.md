# Performances du CLI

Mesures initiales de la V1 du CLI le 19 novembre 2026, complétées le 20 novembre après relecture, sans NER puis avec CamemBERT local sur CPU q8. Le binaire compilé est exécuté dans un nouveau processus pour chaque taille, avec lecture d'un fichier UTF-8 synthétique et écriture par `--output`. Le temps comprend l'initialisation des packs, le chargement du modèle lorsqu'il est demandé, le traitement, les écritures et la publication du fichier final. Une taille de `0` mesure une exécution complète sur entrée vide : initialisation et libération, sans inférence.

## Reproduire

```bash
npm run build:cli
node scripts/perf/measure-cli.ts
node scripts/perf/measure-cli.ts --sizes 10,100,200
node scripts/perf/measure-cli.ts --sizes 7 --line-bytes 35
node scripts/perf/measure-cli.ts --sizes 0,1,10 --ner models/Xenova/camembert-ner
```

Le script ne lit aucune donnée utilisateur : il génère des lignes ASCII de 1 000 octets par défaut (`--line-bytes` permet de varier leur longueur, LF inclus), contenant chacune un courriel synthétique `@example.org` et du remplissage sans entité. Les tailles demandées, en Mo décimaux, sont arrondies à la ligne complète supérieure. Entrée synthétique, sortie transformée et module de mesure sont créés dans un dossier temporaire puis supprimés à la fin. Aucun texte traité n'est imprimé dans les résultats.

La durée est mesurée par le processus parent. Un module temporaire chargé avec `node --import` relève `process.resourceUsage().maxRSS` à la sortie du processus enfant : il s'agit du pic de mémoire résidente du CLI en Kio, et non d'un échantillonnage du seul tas JavaScript. La génération du fichier d'entrée et le processus parent sont exclus des mesures.

## Résultats initiaux sans NER — avant correction

Environnement : Apple M5, macOS/Darwin 27.0.0, Node v26.13.1. Un passage par taille ; cache du système de fichiers et charge de la machine non contrôlés.

| Entrée | Lignes | Durée | Débit | Lignes/s | Pic RSS du CLI |
|---|---:|---:|---:|---:|---:|
| 10 000 000 octets (10 Mo) | 10 000 | 2,76 s | 3,63 Mo/s | 3 623 | 118 240 Kio |
| 100 000 000 octets (100 Mo) | 100 000 | 24,90 s | 4,02 Mo/s | 4 016 | 146 800 Kio |

La taille d'entrée est multipliée par dix et le pic RSS observé par environ 1,24. Ces deux mesures sont compatibles avec le traitement progressif ; elles ne constituent pas une garantie de plafond RSS. Le ramasse-miettes, l'allocation des objets de détection, les packs et le runtime Node contribuent aussi à la mémoire résidente. Le débit dépend du contenu et de la densité d'entités : ce remplissage synthétique ne représente pas tous les logs.

## Lignes courtes et correction — 20 novembre 2026

Les 3,63–4,02 Mo/s ci-dessus concernent uniquement des lignes de 1 000 octets et ne représentent pas un débit général pour des logs. La relecture a relevé environ 39 s pour 200 000 lignes courtes d’environ 35 octets avant correction (environ 5 128 lignes/s). Ce relevé utilise un autre contenu ; il ne permet pas une comparaison exacte avec les nouvelles mesures.

`propagatePersonNames` ne reconstruit désormais plus les ensembles de noms ambigus lorsqu’il n’y a aucune détection de personne ni personne connue à propager. Le script rapporte aussi le nombre de lignes et les lignes/s. Nouvelles mesures sans NER, même environnement Apple M5 et Node v26.13.1, un passage retenu par longueur :

| Octets/ligne (LF inclus) | Entrée | Lignes | Durée | Débit | Lignes/s | Pic RSS |
|---:|---:|---:|---:|---:|---:|---:|
| 35 | 7 Mo | 200 000 | 9,67 s | 0,72 Mo/s | 20 672 | 124 544 Kio |
| 1 000 | 10 Mo | 10 000 | 1,34 s | 7,45 Mo/s | 7 454 | 130 016 Kio |

Les deux corpus contiennent un courriel synthétique par ligne et du remplissage en `x`, sans personne à propager. Le coût par ligne et celui par caractère contribuent au débit : même après correction, les Mo/s des lignes longues ne prédisent pas ceux des lignes courtes. Ces relevés ponctuels, avec caches et charge de la machine non contrôlés, ne constituent ni une garantie de débit ni une mesure exhaustive de logs réels. Les mesures NER ci-dessous restent les relevés initiaux et n’ont pas été répétées après cette correction.

## Lignes contenant une personne — suivi du 20 novembre 2026

L’analyseur réutilise désormais les ensembles de noms ambigus déjà repliés lors de sa création. La normalisation ne se répète plus pour chaque ligne contenant une personne. Les prénoms ambigus supplémentaires fournis par l’appelant sont toujours relus à chaque analyse ; aucun nom issu du texte n’est mémorisé entre deux analyses.

Comparaison locale sur macOS arm64, Node v26.13.1 : 50 000 répétitions de la ligne synthétique `connexion de Jean Dupont depuis 192.0.2.1`, LF inclus. Même fichier en entrée, CLI compilé avant chaque version, sans NER ; stdout ignorée par le parent. La durée comprend le lancement du processus et l’initialisation des packs.

| Version | Durée | Lignes/s |
|---|---:|---:|
| Avant cette optimisation (`7337526`) | 10,44 s | 4 788 |
| Après réutilisation des dictionnaires | 4,55 s | 10 995 |

Soit environ 2,3 fois plus vite sur ce passage. Un seul relevé par version, sans contrôle des caches ni de la charge ; ces résultats ne garantissent pas un débit général. Ils ne sont pas directement comparables aux tableaux utilisant `--output`, dont la publication du fichier est incluse.

Pour reproduire ce passage après `npm run build:cli` :

```bash
node --input-type=module -e '
import { writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
writeFileSync("/tmp/lessive-person-perf.txt", "connexion de Jean Dupont depuis 192.0.2.1\n".repeat(50000));
const start = performance.now();
const result = spawnSync(process.execPath, ["dist-cli/src/cli/main.js", "/tmp/lessive-person-perf.txt"], { stdio: ["ignore", "ignore", "pipe"] });
console.log(JSON.stringify({ lines: 50000, seconds: (performance.now() - start) / 1000, status: result.status }));
'
```

## Ce qui borne le travail en attente

La lecture d'un fichier utilise des blocs de 64 Kio. `readLines` conserve le bloc courant et la ligne en construction ; la limite de ligne est de 200 000 unités UTF-16, avec un CR terminal éventuellement retenu en attente de LF. L'analyse est attendue ligne par ligne ; les lignes masquées sont regroupées dans un tampon de 1 Kio, vidé et attendu à chaque dépassement, à la fin de chaque bloc lu, avant toute erreur et à l'interruption (voir l'étape 7.2.2). Aucune file cumulative de lignes ou de détections n'est créée ; les noms ne sont pas retenus d'une ligne à l'autre. Les packs et l'analyseur sont initialisés une seule fois.

La sortie fichier attend chaque écriture du tampon. La sortie standard attend également le callback de chaque écriture du tampon : un consommateur lent ralentit donc le traitement en amont, après au plus 1 Kio de lignes déjà masquées. Les tests de flux vérifient cette absence d'anticipation ; le benchmark mesure le cas fichier, sans consommateur artificiellement ralenti.

## Mesure avec NER CPU q8

Modèle : `models/Xenova/camembert-ner`, présent localement, et runtime natif `onnxruntime-node` 1.30.0. Le même corpus de lignes de 1 000 octets est utilisé. Aucun téléchargement ni changement du moteur n'est effectué.

La référence sur entrée vide sans NER atteint 81 648 Kio de pic RSS en 0,23 s. Avec NER, l'entrée vide permet d'isoler le coût d'initialisation et de libération ; son pic RSS inclut aussi les allocations transitoires du chargement. Ce pic ne représente pas à lui seul la mémoire résidente stabilisée du modèle.

| Entrée | Lignes | Durée | Débit | Pic RSS du CLI |
|---|---:|---:|---:|---:|
| Vide (initialisation seule) | 0 | 0,43 s | — | 1 119 424 Kio |
| 1 000 000 octets (1 Mo) | 1 000 | 69,20 s | 0,01445 Mo/s | 1 176 640 Kio |
| 10 000 000 octets (10 Mo) | 10 000 | 693,19 s (11 min 33 s) | 0,01443 Mo/s | 1 179 376 Kio |

Les trois exécutions ont réussi (code 0). Le coût par ligne reste proche de 69 ms sur 1 et 10 Mo. À 10 Mo, ce passage est environ 251 fois plus lent que le relevé sans NER de 2,76 s sur le même corpus ; ces passages ne sont pas simultanés ni répétés et la charge de la machine n'est pas contrôlée.

Le pic RSS de 10 Mo est d'environ 1,12 Gio et reste proche de celui de 1 Mo (+0,23 %). Deux relevés ponctuels avec `ps` pendant le passage de 10 Mo donnent 482 736 Kio à 2 min 22 s et 371 728 Kio à 5 min 53 s. Ils montrent que le pic de chargement ne correspond pas à la résidence courante durant tout le traitement ; ils ne constituent pas une mesure continue ni une garantie de plafond mémoire.

Le passage de 100 Mo avec NER n'a pas été exécuté. Le passage de 100 Mo sans NER est documenté plus haut. L'essai WebGPU, reporté le 19 novembre, a été réalisé le 20 novembre ; voir la comparaison courte ci-dessous.

## Limites des mesures

Les longues suites de `x` du remplissage ne représentent pas la distribution de jetons d'un log habituel. Les mesures portent sur ce corpus et ne prédisent pas le débit sur d'autres données. Deux longueurs sont comparées ci-dessus ; il reste à varier les contenus et la densité de détections. Aucun seuil minimal de débit n'est fixé à partir de ce premier relevé.

Le CLI V1 impose le CPU. Aucun résultat GPU n'est inclus dans les chiffres du CLI CPU ci-dessus. Le fournisseur CoreML a été essayé le 3 décembre 2026 (étape 7.4, plus bas) : plus lent que le CPU avec les poids q8.

## Comparaison courte CPU et WebGPU — 20 novembre 2026

Même Mac Apple M5, Node v26.13.1, `onnxruntime-node` 1.30.0 et modèle CamemBERT local q8. Essai reproductible :

```bash
node scripts/perf/compare-ner-devices.ts cpu
node scripts/perf/compare-ner-devices.ts webgpu
```

Le script appelle directement l'adaptateur NER existant, sans les packs ni les entrées/sorties du CLI. Il bloque `fetch`, désactive les caches persistants de Transformers.js et lit les fichiers locaux par la même source confinée que le CLI. Une phrase synthétique contenant une personne doit produire une détection `PERSON` ; cette vérification réussit sur CPU et WebGPU. Ce contrôle ne remplace pas une évaluation de qualité sur corpus.

Chaque processus charge une seule fois le modèle, effectue une inférence sur la phrase puis un échauffement sur la ligne de benchmark. Trois séries de 20 lignes sont ensuite chronométrées, séquentiellement. Chaque ligne contient les mêmes 999 caractères que dans le benchmark CLI (1 000 octets avec LF), notamment le remplissage en `x`. Les durées ci-dessous excluent le chargement et l'échauffement.

| Appareil demandé | Série 1, ms/ligne | Série 2 | Série 3 | Médiane | Pic RSS du processus |
|---|---:|---:|---:|---:|---:|
| CPU | 56,35 | 56,94 | 56,85 | 56,85 | 1 128 848 Kio |
| WebGPU | 145,97 | 144,55 | 151,72 | 145,97 | 1 251 984 Kio |

Le chemin WebGPU charge le modèle q8 et exécute les inférences, mais sa médiane est environ **2,57 fois plus lente** que celle du CPU dans cet essai. Les deux essais comparés ont été exécutés hors du bac à sable avec les mêmes permissions. Le premier essai WebGPU dans le bac à sable échouait à obtenir un adaptateur (`No supported adapters`) ; la relance avec accès au GPU fonctionne.

Il ne s'agit ni d'un benchmark GPU sur 10 Mo, ni d'une preuve que tous les opérateurs ont été placés sur le GPU : le placement et les éventuels replis sur CPU n'ont pas été profilés. Le coût des transferts, l'effet des petites inférences séquentielles et la compatibilité des opérateurs q8 restent à analyser avant de conclure sur la cause du ralentissement. Les résultats ne prédisent pas les performances avec un autre modèle, une autre précision, un traitement par lots ou des logs plus représentatifs. Aucun gain GPU ni réduction de mémoire n'est démontré ici. Le CLI reste configuré sur CPU.

## Banc reproductible : `scripts/perf/bench-cli.ts`

Script sans dépendance, sans réseau, sur données synthétiques fabriquées à l'exécution (graine fixe, noms inventés, `example.org`, plages IP de documentation ou de test, IBAN à clés calculées). Il complète `measure-cli.ts` : fils de 10 courriels, logs réalistes (nginx/Apache, sshd, application), et mesures annexes. Les diagnostics et le rapport ne contiennent que des durées, tailles et compteurs, jamais une valeur générée.

```bash
npm run build:cli
node scripts/perf/bench-cli.ts --quick                  # validation, logs de 1 Mo
node scripts/perf/bench-cli.ts --sizes 10 --json bench.json
node scripts/perf/bench-cli.ts --full                   # logs de 10, 100 et 300 Mo (long)
node scripts/perf/bench-cli.ts --scenarios logs,memory --ratio 0.2 --distinct 100000
node scripts/perf/bench-cli.ts --ner models/Xenova/camembert-ner --ner-max-mb 1
```

`--help` liste les options. Par défaut : scénarios `threads`, `logs` (10 Mo) et `extras`. Les 100 et 300 Mo ne sont lancés que par `--full` ou `--sizes`. Les données vont dans un sous-dossier privé et imprévisible créé pour chaque exécution, sous `--dir` ou dans le répertoire temporaire par défaut. Un `--dir` fourni doit appartenir à l'utilisateur et ne pas être modifiable par le groupe ni les autres. Le sous-dossier reçoit un `.gitignore` contenant `*` pour que les données ne soient jamais versionnées ; lui seul est supprimé en fin d'exécution, sauf avec `--keep`, qui affiche son chemin. Les fichiers préexistants du dossier parent restent intacts. Le module qui relève le pic RSS est passé en ligne à `node --import` (URL `data:`) : aucun fichier exécutable n'est écrit sur disque. Les logs sont générés en flux. Sortie : tableaux Markdown sur stdout, JSON optionnel (`--json`) avec version du moteur, Node, OS, CPU, date, graine et paramètres.

Mesure du pic RSS : un module chargé par `node --import` relève `process.resourceUsage().maxRSS` à la sortie du CLI enfant (Kio, identique sur macOS et Linux), plutôt que `/usr/bin/time` dont l'option (`-l` ou `-v`) et le format diffèrent. Les durées sont celles du parent, démarrage du processus inclus.

Scénarios : `threads` (fils de 10 courriels fr/en avec citations imbriquées, signatures, IBAN, téléphones, logins ; CLI en un fichier par fil, moteur en processus analyse + pseudonymisation + réidentification, fuite de wash) ; `logs` (wash, tidy, clean) ; annexes `memory` (RSS de clean selon les valeurs distinctes), `rules` (coût par pack, coût par règle, détections par type), `latency` (p50/p95/p99 par ligne), `coldstart`, `longlines` (≈ 200 000 unités UTF-16), `language`, `io` (fichier ou stdin), `leak` (valeurs fabriquées restant dans wash), `consistency` (une valeur, un repère pour clean). Le NER n'est mesuré que si `--ner` désigne un dossier lisible (sinon un message l'indique) et, pour les logs, jusqu'à `--ner-max-mb`.

### Relevés du 1er décembre 2026

Apple M4, macOS/Darwin 27.2.0, Node v26.13.1, sans NER (aucun modèle présent), un passage, caches et charge non contrôlés. Données par défaut : graine 20261201, 50 % de lignes avec données.

| Logs | Commande | Durée | Mo/s | Lignes/s | Pic RSS (Kio) |
|---|---|---:|---:|---:|---:|
| 10 Mo (103 040 lignes, 19 992 indices distincts) | wash | 13,34 s | 0,75 | 7 726 | 116 112 |
| idem | tidy | 15,15 s | 0,66 | 6 799 | 140 032 |
| idem | clean | 14,36 s | 0,70 | 7 174 | 175 808 |

Croissance de clean (`--scenarios memory`, 200 000 lignes de 23,4 Mo, toutes avec données) : pic RSS de wash de 114 528 à 118 064 Kio quelle que soit la diversité ; pic RSS de clean de 191 616 Kio (100 valeurs distinctes) à 267 216 Kio (99 724 indices distincts). Le pic RSS n'est pas la taille exacte de la table.

Fils de 10 courriels (6 fils d'environ 17,8 Ko et 540 lignes), moteur en processus, règles seules : analyse p50 8 ms, parcours complet (analyse, pseudonymisation, réidentification) p50 9,5 ms ; CLI, un processus par fil : p50 environ 285 ms, dominé par le démarrage (voir `--scenarios coldstart`).

Les passages de 100 et 300 Mo, ainsi que toutes les mesures NER, n'ont pas été exécutés avec ce script. Le mode `--quick` ne sert qu'à valider le script : ses chiffres sont trop petits pour être interprétés, notamment pour la mémoire.


## Campagne contrôlée du 2 décembre 2026 — règles seules

Référence de code `1a21183`, Node 26.13.1, Apple M5, graine 20261201 ; banc corrigé, données synthétiques, sans NER. La session compacte de `clean` réduit le RSS médian sur 100 Mo de 503 568 à 326 112 Kio (−35,24 %, trois paires alternées), avec temps médian de 114,5138 contre 114,3452 s, pratiquement identique. Sur 10 Mo, aucun gain mémoire établi. Sur 300 Mo, un passage donne 1 620 976 contre 573 264 Kio (−64,63 %) ; ce passage ne prouve pas un gain de vitesse.

Le comptage exact à 300 Mo établit 2 765 990 clés DATE et 2 845 992 entrées au total ; le dénominateur indices × 3 était incomplet. Δ RSS / entrée n’est pas la taille exacte de la table. Les corrections login/personne/dossier privé sont préservées. Les préfiltres et la normalisation partagée sont retenus. Avec la session compacte, la combinaison réduit le temps médian à 100 Mo de 23,26 % pour `wash` et de 23,49 % pour `clean`. Les lots de courriels et les trois cas longs mesurés sont aussi plus rapides. Le prototype Rust est documenté sur sa branche expérimentale. [Protocole, mesures brutes, tests et limites](performances-nuit/resultats.md).

## Référence de la campagne suivante : v0.2.0 — 3 décembre 2026

Référence figée avant toute optimisation de la section 7 de [pistes-performances.md](pistes-performances.md) (étape 7.1). Elle remplace, pour la suite de la campagne, les chiffres du 1er décembre, qui datent d'avant la #50.

**Code mesuré** : commit `e0306e8`, dont le code (`src`, `packs`, `scripts`) est identique à l'étiquette `v0.2.0` (seuls la documentation et `package-lock.json` diffèrent). CLI construit par `npm run build:cli`, SHA-256 du binaire `7c4f2308b1cb8321e7ef1dedab59e23e8871302a145e17daa0f638141fedf97e` (point d'entrée `dist-cli/src/cli/main.js`).

**Machine** : Apple M4 (10 cœurs, 24 Gio), macOS/Darwin 27.2.0, Node v26.14.0, sur secteur. Ce n'est pas la machine des relevés « Apple M5 » ci-dessus : ne pas comparer ces chiffres à ceux-là. Machine de bureau en usage normal (navigateur, IDE) pendant les mesures, aucune autre mesure ni test lancés en parallèle. Charge moyenne sur une minute (`uptime`) relevée au début et à la fin de chaque passage : 2,73 → 2,45 (passage 1), 2,45 → 1,81 (passage 2), 1,81 → 2,23 (passage 3). Pendant les mesures NER, la charge relevée (2,3 à 2,5 avant, 4,7 après le passage long) inclut les fils d'ONNX Runtime du processus mesuré. Le passage 1, plus rapide, a eu la charge extérieure la plus basse ; l'écart entre passages (jusqu'à 10 % sur `tidy`) est le bruit à retenir.

### Commandes exactes

```bash
npm run build:cli
# trois passages, l'un après l'autre
node scripts/perf/bench-cli.ts --scenarios logs,rules,coldstart,language,latency --sizes 10 --repeat 5 --json bench-N.json
# NER, lignes de 999 caractères : cinq processus
node scripts/perf/compare-ner-devices.ts cpu
# NER, logs courts (environ 97 octets par ligne) : trois répétitions
node scripts/perf/bench-cli.ts --scenarios logs --sizes 1 --repeat 3 --commands wash --cardinality skip --ner models/Xenova/camembert-ner --ner-max-mb 1
```

Rapport joint : [docs/benchmarks/2026-12-03-m4-v0.2.0.json](benchmarks/2026-12-03-m4-v0.2.0.json) (agrégat des trois passages et des cinq processus NER, sans valeur générée). Pour chaque cas : médiane, écart absolu médian (MAD) et bornes sur l'ensemble des répétitions (3 passages × 5 répétitions, soit 15 mesures), plus la médiane de chaque passage.

### Logs de 10 Mo, règles seules (`logs`)

103 040 lignes, graine 20261201, 50 % de lignes avec données, un processus CLI par mesure (fichier en entrée et `-o`, démarrage inclus), 15 mesures par commande.

| Commande | Durée médiane (s) | MAD (s) | Min–max (s) | Médianes par passage (s) | Lignes/s | Mo/s | Pic RSS médian (Kio) |
|---|---:|---:|---|---|---:|---:|---:|
| wash | 9,80 | 0,17 | 9,53–11,22 | 9,60 / 10,15 / 9,80 | 10 518 | 1,02 | 118 800 |
| tidy | 10,38 | 0,75 | 9,58–11,40 | 9,59 / 11,15 / 10,69 | 9 929 | 0,96 | 116 512 |
| clean | 10,14 | 0,21 | 9,89–11,48 | 9,98 / 10,71 / 10,21 | 10 160 | 0,99 | 130 432 |

Le pic RSS maximal observé est plus haut (jusqu'à 211 328 Kio pour `clean`) sur la première répétition de chaque passage ; la médiane est la valeur à retenir.

### Démarrage à froid (`coldstart`)

Médiane de 15 lancements (3 passages × 5). Fichier vide : initialisation des packs et de l'analyseur, aucune ligne traitée.

| Cas | Durée médiane (ms) | Min–max (ms) | Pic RSS médian (Kio) |
|---|---:|---|---:|
| `--version` | 112 | 110–115 | 60 976 |
| `--help` | 112 | 110–129 | 60 944 |
| `wash`, fichier vide | 140 | 135–157 | 80 256 |
| `clean`, fichier vide | 139 | 136–150 | 80 416 |

Le démarrage du moteur sans packs (`--version`) représente environ 112 ms ; le chargement des packs et de l'analyseur ajoute environ 28 ms. (Le 1er décembre, avant la #50 : 99 ms et 127 ms.)

### `--language` (`language`)

`wash` sur un échantillon synthétique de 30 000 lignes (logs en anglais technique), 15 mesures par valeur. Sortie identique en octets pour les trois valeurs (2 104 070 octets).

| `--language` | Durée médiane (s) | MAD (s) | Lignes/s | Gain sur `all` |
|---|---:|---:|---:|---:|
| `all` | 3,02 | 0,04 | 9 934 | — |
| `fr` | 2,63 | 0,02 | 11 407 | −12,9 % |
| `en` | 2,77 | 0,03 | 10 830 | −8,3 % |

### Latence par ligne (`latency`)

Moteur en processus, règles seules, tous packs, analyse et masquage, sans E/S ni démarrage ; 30 000 lignes, après échauffement. Médiane des trois passages de chaque percentile.

| Lignes | Nombre | p50 (µs) | p95 (µs) | p99 (µs) | max (µs) |
|---|---:|---:|---:|---:|---:|
| toutes | 30 000 | 71 | 127 | 144 | 1 777 |
| avec données | 14 970 | 96 | 132 | 166 | 642 |
| sans autre donnée | 15 030 | 64 | 73 | 82 | 1 777 |

### Coût par pack (`rules`)

Analyse seule sur 30 000 lignes, meilleure de trois passes par configuration, médiane des trois passages du banc. « Sans X » désactive le pack X ; granularité du banc : le pack, pas la règle (le coût par règle est l'objet de l'étape 7.2.1).

| Configuration | Durée médiane (ms) | MAD (ms) | Min–max (ms) | Gain (ms) | Part de la durée (%) |
|---|---:|---:|---|---:|---:|
| tous les packs | 2 349 | 3 | 2 296–2 352 | — | — |
| sans country-ch | 2 002 | 22 | 1 973–2 024 | 347 | 14,8 |
| sans country-fr | 1 960 | 14 | 1 923–1 974 | 389 | 16,6 |
| sans dates | 1 785 | 3 | 1 758–1 788 | 564 | 24,0 |
| sans global | 1 937 | 11 | 1 908–1 948 | 412 | 17,5 |
| sans lang-fr-en | 1 780 | 2 | 1 762–1 782 | 569 | 24,2 |

Les gains ne s'additionnent pas (la somme dépasse la durée totale) : les packs partagent les préfiltres et la normalisation du texte. Détections sur l'échantillon, tous packs : 65 934 (DATE 30 000, IP_ADDRESS 16 661, USERNAME 12 837, EMAIL 4 226, URL 2 210).

### NER CPU q8 (modèle local, jamais téléchargé)

Modèle déposé à la main dans `models/Xenova/camembert-ner` (non versionné), `onnxruntime-node` 1.30.0 (fournisseurs présents : cpu, webgpu, coreml). Aucun autre essai que le CPU q8, appareil `cpu`.

**Lignes longues** — `compare-ner-devices.ts cpu`, cinq processus de trois séries de 20 lignes de 999 caractères (15 séries) : médiane **59,72 ms/ligne** (MAD 0,51 ; min–max 58,89–66,13), soit environ 16,7 lignes/s ou 16,7 Ko/s. Médianes par processus : 59,03 / 59,70 / 59,70 / 59,84 / 59,87. Chargement du modèle : 262–311 ms ; première inférence : 7,7–9,9 ms. Pic RSS : 1 134 720 Kio médian (1 133 040–1 135 456). Les séries de 64–66 ms sont des pics isolés (une série par processus au plus, souvent la première).

**Logs courts** — `bench-cli.ts … --ner`, 10 297 lignes d'environ 97 octets (1 Mo), `wash`, trois répétitions :

| Configuration | Durée médiane (s) | MAD (s) | Min–max (s) | ms/ligne | Lignes/s | Pic RSS médian (Kio) |
|---|---:|---:|---|---:|---:|---:|
| `wash` sans NER | 1,23 | 0,03 | 1,17–1,25 | 0,12 | 8 388 | 125 856 |
| `wash` avec NER CPU q8 | 121,44 | 0,55 | 120,89–123,00 | 11,79 | 85 | 1 275 216 |

Le NER est donc environ 99 fois plus lent que les règles seules sur ces logs courts (le CLI ne regroupe pas les lignes : une inférence par ligne). À ce rythme, 100 Mo de logs courts prendraient environ 3 h 20 min ; ce passage n'a pas été exécuté (extrapolation linéaire du coût par ligne, non mesurée). Le coût par ligne croît avec sa longueur (11,79 ms pour environ 97 octets, 59,72 ms pour 999 caractères), mais pas proportionnellement, ce qui suggère un coût fixe par inférence (hypothèse, deux longueurs seulement) que l'étape 7.3 (lots) cherche à amortir.

Écart avec les relevés du 20 novembre (56,85 ms/ligne, pic RSS 1 128 848 Kio, Apple M5, Node v26.13.1) : +5 % de durée sur une autre puce et une autre version de Node ; ne pas en conclure une régression.

**Limites** : trois à cinq passages sur une machine de bureau non isolée ; un seul modèle, une seule précision (q8), pas de lots ; données synthétiques uniquement (R10) ; le passage NER sur 10 Mo n'est pas refait (693 s relevés le 20 novembre, extrapolable à 59,72 ms × 10 000 lignes ≈ 597 s).

## Étape 7.2.1 — coût par règle et expression régulière réutilisée (3 décembre 2026)

**Constat.** Le scénario `rules` du banc mesure désormais chaque règle (section « Coût par règle » du rapport ; entrées `rules-detail` du JSON) : chaque détecteur est chronométré dans l'analyseur complet, préfiltre compris. Sur le code de la référence, le pack Dates pèse 494 ms sur 1 741 ms passés dans les détecteurs (28 %), répartis sur 64 règles de 1,3 à 27 ms chacune : aucune règle ne domine. Un microbanc des seuls motifs (30 000 lignes, expression partagée) donne 138 ms pour **toutes** les règles Dates préfiltrées, et au plus 4 ms pour la plus coûteuse (`fr-time`). Le reste du coût venait de `PatternRecognizer.analyze`, qui construisait une `RegExp` à chaque ligne et pour chaque règle dépassant son préfiltre : sur un motif de mois en anglais, 9,5 ms pour 30 000 lignes avec construction contre 3,0 ms avec une instance réutilisée.

**Décision.** Aucun motif du pack Dates n'est réécrit : des variantes équivalentes (assertion de première lettre, ordre des assertions, sans le drapeau `i`, lookahead sur le séparateur) ont été essayées sur `en-mdy-d1` et `timestamp-common` sans gain mesurable (9,2 à 10,3 ms contre 9,3 ms ; 1,66 à 1,75 ms contre 1,70 ms), et le coût de recherche de l'ensemble du pack ne dépasse pas 138 ms sur 1 489. Le gain vient de `src/core/recognizers/pattern-recognizer.ts` : une instance par règle, remise à zéro (`lastIndex`) à chaque analyse. La boucle de correspondance ne contient aucun `await` : deux analyses concurrentes ne s'entrelacent pas ; un appel réentrant (depuis `nextId` ou un validateur) prend une copie propre ; une exception en cours de boucle (annulation, validateur) n'affecte pas l'appel suivant. Les packs restent des données (R8), aucun contrat de `src/core/types` ne change (R11).

**Environnement.** Apple M4, Node v26.14.0, macOS/Darwin 27.2.0, sur secteur, machine de bureau en usage normal ; charge sur une minute au début de chaque mesure : 2,0 / 2,1 (paire 1), 1,8 / 3,7 (paire 2, la charge extérieure monte pendant la mesure « après »), 2,3 / 2,5 (paire 3). Trois paires avant/après alternées (avant d'abord), mêmes entrées synthétiques (graine 20261201). « Avant » : copie locale du binaire de la référence v0.2.0 (SHA-256 `7c4f2308…fedf97e`) et `pattern-recognizer.ts` de `e0306e8` pour les mesures en processus ; « après » : cette branche.

```bash
npm run build:cli                     # après ; l'avant est une copie du build de la référence
# pour chaque paire, avant puis après (BIN = binaire correspondant, src échangé pour les mesures en processus)
node scripts/perf/bench-cli.ts --scenarios rules,latency,coldstart,language --repeat 5 --sizes 10 --binary BIN --json rapport.json
node scripts/perf/bench-cli.ts --scenarios logs --sizes 10 --repeat 3 --commands wash,clean --cardinality skip --binary BIN --json rapport.json
node scripts/perf/compare-clean-output.ts --reference REF/src/cli/main.js --candidate dist-cli/src/cli/main.js --json parite.json
```

| Mesure (règles seules) | Avant | Après | Écart |
|---|---:|---:|---:|
| `wash`, logs de 10 Mo (9 mesures) | 9,72 s (min–max 9,60–9,79) | 7,03 s (6,92–7,30) | **−27,6 %** (paires : −28,0 / −26,5 / −27,6) |
| `clean`, logs de 10 Mo (9 mesures) | 9,90 s (9,80–10,16) | 7,20 s (7,15–7,27) | **−27,2 %** |
| `--language all` / `fr` / `en`, `wash` 30 000 lignes (15 mesures) | 3,01 / 2,61 / 2,75 s | 2,20 / 1,98 / 2,00 s | −27,0 / −24,0 / −27,3 % |
| Analyse seule, tous packs, 30 000 lignes (meilleure de 3 passes) | 2 281 ms | 1 489 ms | −34,7 % |
| Idem sans le pack Dates | 1 762 ms | 1 170 ms | −33,6 % |
| Latence par ligne p50 / p95 / p99, toutes lignes | 69 / 125 / 139 µs | 41 / 94 / 108 µs | −41 / −25 / −22 % |
| Démarrage `--version` / `wash` fichier vide | 111 / 136 ms | 112 / 140 ms | +1 / +3 % (dans le bruit) |
| Pic RSS `wash` / `clean` 10 Mo | 118 688 / 129 040 Kio | 118 912 / 129 840 Kio | +0,2 / +0,6 % |

La part du pack Dates dans le temps des détecteurs reste d'environ un quart (237 ms sur 960 ms après le correctif, contre 494 ms sur 1 741 ms). Les règles les plus coûteuses sont maintenant les dictionnaires de prénoms, qui ne sont pas des règles par motif (`lang-fr-en/prenoms` 107 ms et `prenoms-ambigus` 76 ms sur 960 ms) : piste pour une étape ultérieure, non traitée ici.

**Parité.** `compare-clean-output.ts` (corpus déterministe de 1 211 lignes) : `wash`, `tidy` et `clean` identiques octet pour octet (`equal: true`). Contrôle supplémentaire sur 63 000 lignes synthétiques (60 000 lignes de logs, graine 777, et 3 000 lignes de formes de dates littérales, numériques, plages et horodatages) : empreintes SHA-256 de `wash`, `tidy` et `clean` identiques avant et après. Tests : `npm test` vert ; deux tests ajoutés à `pattern-recognizer.test.ts` (reprise après exception, appel réentrant), vérifiés en cassant volontairement chacun des deux gardes.

## Étape 7.2.2 — écriture groupée dans `src/cli/run.ts` (3 décembre 2026)

**Changement.** La boucle de `run.ts` n'attend plus une écriture par ligne : les lignes masquées s'accumulent dans un tampon vidé et attendu (a) dès qu'il atteint 1 Kio (unités UTF-16, vérifié après chaque ligne), (b) à la fin de chaque bloc lu — `readLines` accepte un rappel `afterChunk`, attendu avant d'attendre le bloc suivant : un producteur lent comme `tail -f` ne voit donc jamais sa sortie retenue —, (c) à la fin de l'entrée et (d) avant toute erreur (les lignes traitées avant une ligne en échec ou trop longue restent émises, comme avant) et (e) à l'interruption : un rappel de `run.ts` confie le tampon au flux de sortie standard, et `output.ts` n'en détruit le flux qu'après la livraison de la dernière écriture confiée (son callback), si bien que le préfixe déjà masqué est émis comme avec une écriture par ligne, y compris vers un consommateur asynchrone comme un tube (pour un fichier, rien n'est publié après une interruption). Cette attente est bornée à 500 ms (`INTERRUPT_GRACE_MS`) : un consommateur bloqué (lecteur suspendu, tube plein) ne retient pas le processus ; à l'expiration, le flux est détruit et le traitement se termine avec le code 130 (pour un flux que la destruction ferme, la fin non livrée est perdue et la sortie peut s'arrêter au milieu d'une ligne). Vérifié avec le binaire : vers un tube lu, SIGINT termine en 43 ms avec le code 130 et un préfixe fait de lignes entières ; vers un tube que le consommateur ne lit plus, `process.stdout` ne fermant pas son descripteur, Node garde le processus en vie jusqu'à la lecture des écritures en attente, exactement comme `main` avant cette étape ; un second SIGINT quitte alors en une dizaine de millisecondes avec le code 130. Borne réelle : entre deux lignes, moins de 1 024 unités UTF-16 (au plus 3 072 octets UTF-8) ; le seuil est vérifié après l'ajout d'une ligne transformée, séparateur compris, qui peut donc le dépasser de cette ligne entière avant d'être écrite. La limite de 200 000 unités vaut pour la ligne lue : les repères peuvent allonger la ligne transformée (une ligne lue de 199 997 unités a donné 228 568 unités en sortie). La contre-pression est conservée : le tampon est attendu à chaque vidage et la sortie standard attend toujours son callback.

**Taille du tampon.** L'étape proposait 64 Kio ; la première version livrée en utilisait 4. La vitesse est la même de 1 à 64 Kio (3,46–3,51 s pour 63 000 lignes de logs, machine au calme), mais le pic RSS croît avec le tampon : le V8 laisse grossir le tas quand la boucle alloue en longues rafales (5 ramasse-miettes mineurs au lieu de 3 786 sur 35 Mo avec 64 Kio). Mesure de `wash` (cinq passages alternés, machine au calme) : 1 Kio 123 712 Kio, 2 Kio 123 856, 4 Kio 127 200, 8 Kio 159 952, 16 Kio 173 552, 64 Kio 191 344, contre 117 840 Kio avant. Le plateau est atteint (237 Mio à 106 Mo d'entrée avec 64 Kio) : pas de croissance avec la taille du fichier.

Relecture de #63 : à 4 Kio, `clean` montait de 31 % de RSS médian. Mesure des seuils sur `clean -o` **et** `wash -o`, 63 000 lignes de logs (graine 777, soit 60 000 lignes de `LogGen` plus 3 000 lignes de formes de dates), sept passages alternés, les quatre binaires dans un ordre inversé une passe sur deux, après un échauffement de chaque. Autre charge sur la machine pendant ces mesures (un autre agent mesurait le NER) : charge sur une minute 5,0 puis 6,3 au début de chaque série, 3,5 à la fin ; les durées en pâtissent (maxima jusqu'à 14 s), les pics RSS beaucoup moins.

| Binaire | `clean` pic RSS médian (min–max) | `clean` durée médiane | `wash` pic RSS médian (min–max) | `wash` durée médiane |
|---|---:|---:|---:|---:|
| avant 7.2.2 (une écriture par ligne) | 122 048 Kio (119 680–155 632) | 4,485 s | 118 000 Kio (117 728–118 944) | 4,340 s |
| tampon 1 Kio | **127 872 Kio** (126 288–158 784), +4,8 % | 3,773 s | **126 480 Kio** (122 624–141 584), +7,2 % | 3,539 s |
| tampon 2 Kio | 148 928 Kio (129 376–159 664), +22,0 % | 3,945 s | 124 432 Kio (124 064–142 560), +5,4 % | 3,509 s |
| tampon 4 Kio | 160 128 Kio (145 360–162 912), +31,2 % | 3,612 s | 126 960 Kio (125 216–154 480), +7,6 % | 3,544 s |

Pour `wash`, les trois seuils sont équivalents (+5 à +8 %, dans la dispersion) ; pour `clean`, le pic croît nettement avec le seuil (+5 % à 1 Kio, +22 % à 2 Kio, +31 % à 4 Kio) et les durées ne se distinguent pas sous cette charge. **Seuil retenu : 1 Kio.**

**Vitesse au seuil livré (1 Kio).** Remesure des lignes courtes après le passage à 1 Kio et la correction de l'interruption, le 3 décembre 2026. « Avant » : build de `main` (65d56c1, étape 7.2.1, une écriture par ligne) ; « après » : cette branche. Sept paires alternées (l'ordre s'inverse à chaque paire), un échauffement de chaque binaire et de chaque cas exclu, durée mesurée par le parent (démarrage inclus), sortie standard lue par le parent par un tube. Corpus `courtes` (200 000 lignes de 35 octets, ci-dessous). Charge sur une minute au début de chaque paire : 3,80, 2,80, 2,06, 1,71, 1,41, 1,33, 1,50 (2,20 à la fin) ; Apple M4, Node v26.14.0. Empreintes SHA-256 des sorties identiques avant et après dans les quatre cas.

| Cas (7 paires, médianes) | Avant | Après (1 Kio) | Écart | Paires |
|---|---:|---:|---:|---|
| `wash` courtes, fichier `-o` | 6,803 s | 4,440 s | **−34,7 %** | −35,1 / −34,7 / −33,7 / −34,7 / −34,7 / −33,5 / −35,7 |
| `wash` courtes, stdout | 5,475 s | 4,362 s | **−20,3 %** | −20,2 / −21,8 / −21,0 / −20,1 / −17,7 / −18,9 / −19,8 |
| `clean` courtes, fichier `-o` | 6,778 s | 4,471 s | −34,0 % | −33,8 / −34,3 / −33,4 / −33,8 / −34,4 / −33,6 / −33,6 |
| `clean` courtes, stdout | 5,477 s | 4,457 s | −18,6 % | −17,2 / −18,8 / −18,9 / −18,5 / −20,3 / −18,7 / −20,0 |

**Historique (tampon de 4 Kio).** Les tableaux de vitesse qui suivent ont été mesurés avec la première version, à 4 Kio, avant le passage à 1 Kio ; ils sont conservés tels quels. Au calme, 1 Kio était alors au plus 2 % plus lent que 4 Kio (lignes de 35 octets : 4,391 s contre 4,301 s ; logs : 3,490 s contre 3,460 s) ; la remesure ci-dessus le confirme sur les lignes courtes (−34,7 % au lieu de −36,6 % vers un fichier, −20,3 % au lieu de −21,6 % vers stdout). Les cas de logs n'ont pas été remesurés à 1 Kio.

**Environnement (mesures à 4 Kio).** Apple M4, Node v26.14.0, macOS/Darwin 27.2.0, sur secteur, machine de bureau en usage normal ; charge sur une minute au début de chaque mesure entre 1,97 et 2,73. « Avant » : build de la branche 7.2.1 (`wash` sans écriture groupée), « après » : cette branche. Cinq paires alternées (l'ordre s'inverse à chaque paire), un échauffement de chaque binaire exclu, durée mesurée par le parent (démarrage inclus), sortie standard ou stdin lus par le parent quand ils sont des tubes. Corpus synthétiques générés à l'exécution : `courtes` = 200 000 lignes de 35 octets (7 Mo, un courriel `@example.org` par ligne, comme `measure-cli.ts --line-bytes 35`) ; `logs` = 63 000 lignes de logs du banc (environ 97 octets, 5,9 Mo).

```bash
npm run build:cli                      # après ; l'avant est une copie du build de la branche 7.2.1
# par paire : AVANT puis APRÈS (ordre inversé une paire sur deux)
node BIN wash courtes.log -o sortie.log        # mode « fichier »
node BIN wash courtes.log                      # mode « stdout » (tube lu par le parent)
cat courtes.log | node BIN wash -              # mode « stdin »
node --import memhook.mjs BIN wash logs.log -o sortie.log   # pic RSS à la sortie
```

| Cas (5 paires, tampon de 4 Kio) | Avant | Après | Écart | Paires |
|---|---:|---:|---:|---|
| `wash` courtes, fichier `-o` | 6,841 s | 4,339 s | **−36,6 %** | −35,5 / −37,9 / −35,2 / −35,8 / −36,2 |
| `wash` courtes, stdout | 5,556 s | 4,357 s | **−21,6 %** | −23,3 / −20,7 / −20,3 / −21,9 / −23,5 |
| `wash` courtes, stdin → stdout | 5,511 s | 4,338 s | −21,3 % | −20,3 / −21,9 / −21,7 / −23,3 / −20,0 |
| `clean` courtes, fichier `-o` | 6,939 s | 4,363 s | −37,1 % | −36,8 / −37,7 / −36,6 / −37,0 / −37,1 |
| `wash` logs, fichier `-o` | 4,302 s | 3,475 s | −19,2 % | −19,9 / −18,7 / −16,9 / −19,0 / −19,2 |
| `wash` logs, stdout | 3,859 s | 3,487 s | −9,6 % | −8,2 / −8,9 / −8,6 / −9,9 / −8,8 |
| `clean` logs, fichier `-o` | 4,371 s | 3,569 s | −18,4 % | −17,5 / −18,6 / −19,2 / −19,0 / −17,3 |

Le critère (au moins 10 % sur les lignes courtes) est atteint partout sauf pour `wash` des logs vers stdout (−9,6 %, lignes d'environ 97 octets, déjà peu pénalisées par une écriture de tube). Pic RSS médian (5 passages, avant → après) : `wash` courtes 109 792 → 115 728 Kio (+5,4 %), `wash` logs 122 544 → 125 120 (+2,1 %), `clean` courtes 110 048 → 115 456 (+4,9 %), `clean` logs 122 224 → 160 304 Kio (+31 %) à 4 Kio, ramené à +4,8 % avec 1 Kio (tableau ci-dessus).

**Parité.** `wash`, `tidy` et `clean` sur les 63 000 lignes de logs et les 3 000 lignes de dates variées de l'étape 7.2.1 : empreintes SHA-256 identiques à celles d'avant. Tests de `run.test.ts` : deux mis à jour (un bloc par ligne quand le test suppose une écriture par ligne : échec d'écriture EPIPE, interruption d'une écriture bloquée, désormais libérée après l'attente bornée) ; trois ajoutés (une écriture par bloc, plafond du tampon et lignes en attente bornées pendant qu'une écriture est bloquée, lignes émises avant une ligne trop longue) ; quatre pour l'interruption (tampon partiellement rempli ; ligne multioctet de 3 001 octets sous le seuil d'unités ; les mêmes 3 001 octets et une écriture en cours livrés à un consommateur qui ne reçoit ses octets qu'au tour de boucle suivant, perdus sans l'attente) et deux dans `output.test.ts` (destruction dès la livraison ; destruction à l'expiration du délai pour un consommateur bloqué). Les tests à consommateur asynchrone échouent sur la version précédente de la branche (0 octet émis) et lorsqu'on retire l'attente. Codes de sortie, diagnostics et nettoyage du temporaire inchangés (`cli.test.ts`, `output.test.ts`, `main.test.ts` verts).

## Étape 7.2.3 — démarrage à froid : abandonnée, critère non atteint (3 décembre 2026)

**Critère de l'étape** : au moins 20 % de moins sur un fichier vide, détections identiques. **Résultat : non atteint, aucun code livré.** Le seul gain mesuré avec un changement simple est d'environ 5 %.

**Environnement.** Apple M4, Node v26.14.0, macOS/Darwin 27.2.0, sur secteur, machine de bureau en usage normal (charge sur une minute entre 2 et 3 pendant ces mesures). Build de la branche 7.2.2 (`dist-cli`). Les lancements sont chronométrés par un parent (`spawnSync`, stdout, stderr et stdin ignorés), 40 lancements alternés après 5 échauffements, entrée sur stdout (le scénario `coldstart` du banc, qui passe par `-o`, donnait 140 ms pour `wash` sur fichier vide).

**Décomposition.** Médianes des lancements :

| Cas | Médiane (ms) | Min–max (ms) |
|---|---:|---|
| `node -e 0` (plancher de Node, 30 lancements) | 78,4 | 75,3–83,7 |
| `--version` (tous les modules importés, aucun pack) | 106,6 | 103,8–110,7 |
| `wash`, fichier vide | 138,5 | 126,9–149,6 |
| `wash`, fichier de 10 lignes | 161,4 | 150,8–175,4 |

Dans le processus (trois relevés concordants à ±0,5 ms, `performance.now()` depuis le début de `main`) : import des modules du moteur 27 ms (dont 21 ms pour l'analyseur, qui compile la centaine de fichiers ESM et Zod), `loadRules` 10 ms (lecture et validation des packs), `createAnalyzer` 12,5 ms (expressions régulières, préfiltres, dictionnaires), première analyse 6 ms (compilation paresseuse des motifs). Profil `node --cpu-prof` d'un `wash` sur fichier vide (71 ms échantillonnés) : `compileSourceTextModule` 10,2 ms, attente d'entrées-sorties 11 ms (lectures séquentielles de la centaine de fichiers de packs), ramasse-miettes 4 ms, constructeurs de `PatternRecognizer` 2,7 ms, préfiltres 3,9 ms, dictionnaires (`foldText`, `addTerm`, `tokenizeWords`) 6,1 ms, schémas Zod 7 ms au total.

**Pourquoi 20 % n'est pas atteint par les variantes testées.** Le plancher de Node pèse 78 ms sur 138. `--version`, qui n'ouvre aucun pack, se lance en 106,6 ms : même un chargement des packs et de l'analyseur **gratuit** ne ferait gagner que 23 %, et les imports (27 ms) ne diminuent pas en changeant le chargement des packs. Atteindre 20 % reviendrait à supprimer presque tout le travail de packs, donc à n'optimiser que le cas du fichier vide (par exemple en différant l'analyseur jusqu'à la première ligne), ce qui ne sert pas les nombreux petits fichiers visés : un fichier de 10 lignes paie tout. Le gain d'un fichier vide ne serait pas représentatif et n'est pas retenu. Seules des variantes qui réduisent les imports eux-mêmes (voir les pistes non essayées) pourraient s'en approcher ; elles n'ont pas été testées.

**Ce qui a été essayé.**
- Lectures de packs en parallèle (`Promise.all` sur les fichiers de chaque pack et sur les packs, enregistrement dans l'ordre trié) : fichier vide 138,5 → 130,8 ms (−5,6 %), fichier de 10 lignes 161,4 → 154,2 ms (−4,5 %), `--version` inchangé (107,1 → 106,9). Les minimums sont identiques (126,9 et 126,8 ms) : l'écart est dans la dispersion. Sous le critère, donc abandonné.
- Ne charger que les règles de la langue demandée (`--language fr` ou `en`) : mesuré en processus sur `createAnalyzer`, 5,6 ms avec les 147 règles, 4,9 ms avec les 118 règles `fr` ou `any`, 5,2 ms avec les 134 règles `en` ou `any` (instances chaudes) : moins d'une milliseconde, uniquement quand la langue est précisée.

**Pistes non essayées, hors de ces « gains simples »** : regrouper le CLI en un seul fichier à la compilation (supprime la résolution et le chargement de 99 fichiers, mais ajoute un outil de compilation et change la structure de `dist-cli/`), cache de code V8 sur disque (`module.enableCompileCache()`, qui écrit dans un dossier partagé et charge du code depuis lui : écarté pour la confidentialité et la sûreté du chargement), instantané V8 (exige un drapeau de ligne de commande que le binaire `lessive` ne peut pas imposer). Chacune se discuterait avec le mainteneur ; sans elles, le démarrage reste dominé par Node (78 ms) et la compilation des modules.

## Étape 7.2.4 — `--language` remesuré après les étapes précédentes (3 décembre 2026)

**Critère.** Recommander `--language fr` ou `en` dans le README si le gain reste net. **Résultat : le gain reste net (−10 à −13 %)**, mais il se paie en détections perdues, surtout sur un texte de l'autre langue ou mixte, et parfois même sur un fichier monolingue : le README le présente comme un compromis, avec `all` quand la couverture prime.

**Environnement.** Apple M4, Node v26.14.0, macOS/Darwin 27.2.0, sur secteur, machine de bureau en usage normal ; charge sur une minute au début de chaque série : 1,63, 1,58 et 1,73. Build de la branche 7.2.2 (donc avec les gains de 7.2.1 et 7.2.2). Sept séries alternées par corpus, `all`, `fr`, `en` dans un ordre inversé une série sur deux, un échauffement de chaque valeur exclu, `wash` avec `-o`, durée mesurée par le parent (démarrage inclus).

```bash
npm run build:cli
node LANGAB 7 CORPUS dist-cli/src/cli/main.js      # LANGAB : boucle alternant wash CORPUS --language all|fr|en -o sortie
node scripts/perf/language-loss.ts                 # détections perdues sur les cas des packs
```

Corpus synthétiques : `logs` = 63 000 lignes de logs du banc plus 3 000 lignes de formes de dates variées (5,9 Mo, graine 777) ; `prose-fr` = les exemples inventés 01 à 04 de `docs/exemples/` répétés jusqu'à 5 Mo ; `prose-en` = l'exemple 05 répété jusqu'à 5 Mo.

| Corpus | `all` (s) | `fr` | `en` |
|---|---:|---:|---:|
| logs | 3,390 (3,336–3,440) | 2,952 (**−12,9 %**) | 3,033 (−10,5 %) |
| prose française | 4,879 (4,837–4,948) | 4,236 (**−13,2 %**) | 4,328 (−11,3 %) |
| prose anglaise | 3,906 (3,876–4,058) | 3,435 (−12,1 %) | 3,488 (**−10,7 %**) |

Les valeurs en gras sont celles où la langue du filtre est celle du texte. Pour mémoire, la référence v0.2.0 donnait −12,9 % (`fr`) et −8,3 % (`en`) sur 30 000 lignes de logs ; les étapes 7.2.1 et 7.2.2 ont accéléré l'ensemble, et l'écart relatif reste du même ordre. Le gain ne dépend pas de la taille du fichier : il vient des 13 règles de dates `fr` et des 29 règles de dates `en` (seules règles propres à une langue ; 105 règles valent pour les deux) qu'on n'évalue pas, plus le filtrage des mots de contexte par langue (`apply-context.ts`).

**Ce que le filtre fait perdre.** `scripts/perf/language-loss.ts` rejoue les 608 cas de `tests/cases.json` des packs (textes synthétiques versionnés) avec et sans filtre et compte ceux dont les détections changent :

| Filtre | Cas de la même langue | Cas d'une autre langue | Cas sans langue |
|---|---:|---:|---:|
| `fr` | 1 sur 432 | **39 sur 164 (24 %)** | 0 sur 12 |
| `en` | 1 sur 152 | **69 sur 444 (16 %)** | 0 sur 12 |

Sur les cas de l'autre langue, les types perdus sont surtout des dates (31 avec `fr`, 38 avec `en`), puis des personnes (6 avec `fr`, 20 avec `en`), des lieux et quelques identifiants (`FR_NIR`, `FR_SIREN`, téléphones, secrets) : le filtre retire aussi les mots de contexte de l'autre langue, qui relèvent ou confirment ces détections. Le seul écart sur un cas de la même langue est une date au format de l'autre langue dans un cas de test. Sur le corpus de logs, la sortie diffère aussi (4 279 648 octets avec `all`, 4 283 318 avec `fr`, 4 288 977 avec `en`) à cause des 3 000 lignes de dates en toutes lettres : le filtre n'est « sans effet » que sur des logs aux horodatages numériques, comme ceux du scénario `language` du banc (sortie identique de 2 104 070 octets). D'où la formulation du README : `--language` est un compromis entre durée (environ 12 % en moins) et couverture ; des détections peuvent disparaître même sur un fichier d'une seule langue (1 cas sur 432 avec `fr`, 1 sur 152 avec `en`), et bien plus sur un texte de l'autre langue ou mixte (39 cas sur 164, soit 24 %, avec `fr` ; 69 sur 444, soit 16 %, avec `en`) ; `all` reste le choix quand la couverture prime. Les taux sont ceux des cas de test dont les détections changent, pas des détections perdues : un cas peut en perdre plusieurs.

## Étape 7.3 — NER par lots : abandonnée, critères non atteints (3 décembre 2026)

**Critères de l'étape** : débit au moins doublé sur 1 Mo et 10 Mo ; détections identiques au traitement ligne par ligne, ou écarts relus inférieurs à 1 % ; pic RSS documenté ; fenêtre de lignes bornée. **Résultat : aucun des deux premiers n'est atteint, aucun changement du CLI n'est livré.** Meilleur cas : ×1,73 sur des logs courts, aucun gain sur des lignes de 999 caractères, et les détections changent avec la composition du lot (79 % d'accord sur les logs, 98 % sur le corpus d'évaluation).

**Vérification préalable.** Le pipeline `token-classification` de Transformers.js 4.3.2 accepte un tableau de textes : il les tokenise ensemble (`padding: true, truncation: true`), complète à droite et rend, pour chaque texte, les jetons bruts avec leur `index` dans la séquence, sans agrégation (`node_modules/@huggingface/transformers/src/pipelines/token-classification.js`). Les jetons de remplissage, décodés en chaîne vide, sont écartés. Les `index` d'un texte sont les mêmes que lors d'un appel isolé : `src/ner/postprocess.ts` s'applique sans changement. Le contrat `NerEngine` n'a pas été modifié (R11).

**Ce qui a été essayé (voie « sans changer de contrat »).**
- Classifieur par lots (`scripts/perf/ner-batch.ts`) : les segments demandés pendant un même tour de boucle sont triés par longueur, découpés en lots d'au plus N segments (et, en option, d'une taille complétée maximale), puis envoyés l'un après l'autre au modèle ; chaque appelant reçoit ses jetons. Tous les segments d'un texte sont demandés sans attendre chaque réponse ; positions, dédoublonnage et filtrage sont ceux de `src/ner/postprocess.ts`.
- Moteur de mesure par lots, propre à `compare-ner-devices.ts --batch` : même chargement local que `TransformersNerEngine` (aucune requête), qui n'est pas modifié.
- Prototype du CLI (branche `agent/perf-7-3-prototype-cli`, non fusionnée) : fenêtre de 256 lignes ou 256 Ki unités UTF-16 analysées en parallèle, puis pseudonymisation et écriture dans l'ordre des lignes ; fenêtre vidée en fin d'entrée, avant une erreur de lecture, et à la fin de chaque bloc quand l'entrée n'est pas un fichier ordinaire (pour ne pas retenir la sortie de `tail -f`, en accord avec l'étape 7.2.2) ; échec NER attribué à sa propre ligne.

**Environnement.** Apple M4 (10 cœurs, 24 Gio), macOS/Darwin 27.2.0, Node v26.14.0, `onnxruntime-node` 1.30.0, modèle local `models/Xenova/camembert-ner` q8 (déposé à la main, jamais téléchargé), appareil `cpu`. Machine de bureau partagée avec d'autres travaux : charge sur une minute entre 4,7 et 9,4 pendant ces mesures (relevée avant chaque mesure), plus haute que lors de la référence (2 à 3). Une configuration par processus, mesures l'une après l'autre.

```bash
# moteur seul, fenêtres de 256 appels concurrents ; sans --batch : une ligne après l'autre (CLI actuel)
node scripts/perf/compare-ner-devices.ts cpu --corpus logs --lines 2048 [--batch N]
node scripts/perf/compare-ner-devices.ts cpu --corpus long --lines 64 [--batch N]
# parité : moteur par lots contre la référence CPU sans lot (corpus d'évaluation, 2 048 lignes de logs, lignes longues)
node scripts/perf/compare-ner-devices.ts parity --batch N --logs 2048
# bout en bout : BIN = build de 116ef62, sommet de la pile 7.2 au moment de la mesure, tampon de sortie de 4 Kio (avant), ou du prototype avec des lots de 8 (après)
node scripts/perf/bench-cli.ts --scenarios logs --sizes 1 --repeat 1 --commands wash --cardinality skip --ner models/Xenova/camembert-ner --ner-max-mb 1 --binary BIN
```

**Moteur seul** (trois séries ; médiane, séries entre crochets ; `logs` = lignes du banc, environ 97 octets, graine 20261201 ; `long` = la ligne de 999 caractères de `measure-cli.ts`) :

| Corpus | Lot | ms/ligne | Séries | Écart à « sans lot » | Pic RSS (Kio) |
|---|---|---:|---|---:|---:|
| logs, 2 048 lignes | sans lot | 12,60 | 12,55 / 12,61 / 12,60 | — | 1 120 544 |
| | 1 | 11,34 | 11,29 / 11,35 / 11,34 | −10,0 % | 1 172 080 |
| | 8 | **7,33** | 7,33 / 7,46 / 7,33 | **−41,8 % (×1,72)** | 1 196 336 |
| | 32 | 7,75 | 7,75 / 7,72 / 7,79 | −38,5 % | 1 297 808 |
| | 128 | 8,98 | 8,98 / 9,00 / 8,96 | −28,7 % | 1 628 944 |
| long, 64 lignes | sans lot | 60,16 | 60,36 / 59,98 / 60,16 | — | 1 136 064 |
| | 1 | 58,57 | 58,75 / 58,57 / 58,53 | −2,6 % | 1 145 520 |
| | 8 | 59,29 | 59,29 / 59,80 / 58,75 | −1,4 % | 1 260 848 |
| | 32 | 58,67 | 58,57 / 58,67 / 58,72 | −2,5 % | 1 939 296 |

Un premier passage moins chargé (charge 1,8 à 3,6, deux séries de 1 024 lignes) donnait 10,81 ms sans lot et 7,91 ms avec des lots de 8, soit seulement ×1,37 : le gain du lot croît avec la charge de la machine. Le lot « 1 » gagne 10 % sans changer aucune détection alors qu'il ne regroupe rien. Deux causes probables, non séparées : il évite le `setTimeout(0)` (au moins 1 ms sous Node) que `recognizeSegments` intercale entre deux segments pour laisser passer une annulation, et le post-traitement d'une ligne se déroule pendant l'inférence de la suivante.

**Bout en bout**, `wash` sur 1 Mo de logs (10 297 lignes), deux paires alternées : avant 133,14 et 131,68 s, après (prototype, lots de 8) 76,18 et 76,47 s, soit **−42,4 % (×1,73)** ; pic RSS 1 165 344 → 1 333 920 Kio (+14,5 %). Le 10 Mo n'a pas été lancé : la mesure par ligne ne dépend pas de la taille du fichier, et le corpus de lignes de 1 000 octets ne gagne rien.

**Parité** (détections début, fin, type ; accord = communes / union) :

| Lot | Corpus d'évaluation (313 phrases) | Logs (2 048 lignes) | Lignes longues |
|---|---|---|---|
| 1 | identique (338 / 338) | identique (667 / 667) | identique (0) |
| 8 | 97,95 % : 6 phrases, 3 + 4 entités | 79,0 % : 135 lignes, 667 → 715 entités | identique (0) |
| 32 | 98,82 % : 2 phrases (point final inclus dans une organisation) | 79,7 % : 135 lignes, 667 → 715 entités | identique (0) |

Sur la sortie du CLI (2 048 lignes de logs, prototype à lots de 8), `wash` diffère sur 87 lignes (4,2 %) et `clean` sur 603, parce qu'un repère ajouté ou retiré décale la numérotation de tous les suivants. Les écarts relus sont des détections à la limite du seuil : mots d'un log pris pour des personnes (`scheduler`, logins en minuscules), prénoms seuls ajoutés ou perdus dans le corpus d'évaluation (« Marc », « Estelle », « Victoire »), une frontière (« Chinedu Okafor » → « Okafor »).

**Pourquoi.** (1) Le CPU est déjà occupé par le calcul : une ligne de 999 caractères ne gagne rien à être groupée, seules les lignes courtes amortissent un coût fixe par appel, et un lot plus grand ajoute du remplissage (128 est plus lent que 8). (2) Les écarts ne viennent ni du remplissage ni de l'ordre : huit copies d'une même ligne dans un lot donnent exactement le résultat d'un appel isolé (40 lignes sur 40), alors que des lignes différentes **de même longueur**, sans aucun remplissage, changent déjà (51 sur 144 identiques au dix-millième près). Le modèle q8 quantifie ses activations à la volée avec une échelle calculée sur tout le tenseur, donc sur tout le lot : le résultat d'une ligne dépend de ses voisines. Trier ou grouper par longueur n'y change rien, et le résultat dépendrait en outre du découpage des blocs de lecture sur une entrée standard.

**Ce qui est livré** : uniquement des outils de mesure. `scripts/perf/compare-ner-devices.ts` est étendu (corpus `long`, `logs`, `eval`, `--batch`, `--batch-chars`, `--window`, mode `parity` ; corpus et modèle par défaut lus depuis la racine du dépôt), avec son module `scripts/perf/ner-batch.ts` (classifieur par lots). Le moteur `src/ner`, le CLI et l'application web sont inchangés. Tests : `tests/regression/ner-batch.test.ts` (lots, tri, erreurs, mêmes détections que `recognizeSegments`) et `tests/regression/compare-ner-devices.test.ts` (dont l'identité exacte du lot de 1 avec le modèle réel, lancé hors du dépôt, sauté en l'absence du modèle).

## Étape 7.4 — CoreML : abandonnée, aucun critère atteint (3 décembre 2026)

**Critères** (section 3 de [pistes-performances.md](pistes-performances.md#critères-dacceptation-avant-dajouter-une-option-gpu)) : débit au moins double de celui du CPU q8 à lot équivalent ; accord d'au moins 99 % sur les détections ; pic RSS au plus 30 % au-dessus du CPU ; repli explicite. **Résultat : CoreML est 2,8 à 4,6 fois plus lent que le CPU, perd environ un cinquième des détections du corpus d'évaluation et multiplie le pic de mémoire par 1,4 à 8,8. Aucune option n'est ajoutée au CLI** et `NerDevice` reste inchangé. Le critère de robustesse est donc sans objet.

**Environnement.** Celui de l'étape 7.3 (Apple M4, Node v26.14.0, `onnxruntime-node` 1.30.0 avec le fournisseur `coreml` intégré, modèle local q8, aucun téléchargement ni dépendance ajoutée). Charge sur une minute entre 3,9 et 16 (machine partagée). Transformers.js transmet bien `device: "coreml"` à onnxruntime-node : `coreml` est accepté par `compare-ner-devices.ts`, sans être un appareil du produit.

```bash
node scripts/perf/compare-ner-devices.ts coreml --corpus logs --lines 2048 [--batch 8]
node scripts/perf/compare-ner-devices.ts coreml --corpus long --lines 64 [--batch 8]
node scripts/perf/compare-ner-devices.ts parity --device coreml [--batch 8] --logs 512
```

| Corpus (3 séries) | CPU sans lot | CPU lot de 8 | CoreML sans lot | CoreML lot de 8 | CoreML / CPU, lot de 8 |
|---|---:|---:|---:|---:|---:|
| logs, 2 048 lignes (ms/ligne) | 12,60 | 7,33 | 45,05 (43,25 / 45,05 / 51,26) | 33,83 (37,56 / 33,58 / 33,83) | **4,6 fois plus lent** |
| lignes de 999 caractères, 64 lignes (ms/ligne) | 60,16 | 59,29 | 216,46 | 167,95 | **2,8 fois plus lent** |
| pic RSS, logs (Kio) | 1 120 544 | 1 196 336 | 1 580 352 | 4 020 464 | +236 % |
| pic RSS, lignes longues (Kio) | 1 136 064 | 1 260 848 | 2 576 720 | 11 033 040 | +775 % |
| chargement / première inférence (ms) | 254–261 / 6–9 | | 935–951 / 104–119 | 916–974 / 108–195 | |

Lors d'un premier balayage (1 024 lignes de logs, deux séries), les lots de 32 atteignaient 9,3 Gio de pic RSS pour 38,57 ms/ligne, et le processus à lots de 128 a été tué par le système faute de mémoire. La mémoire croît avec chaque nouvelle forme d'entrée (nombre de segments × longueur) : le fournisseur CoreML compile un modèle par forme rencontrée.

**Parité** contre la référence CPU sans lot : corpus d'évaluation 79,0 % sans lot (282 entités communes, 56 perdues, 19 ajoutées sur 338) et 79,3 % avec des lots de 8 ; logs 9,2 % sans lot (164 entités CPU, 26 CoreML) et 6,5 % avec des lots de 8. Les pertes relues sont surtout des prénoms et des noms de personnes (« Camille », « Karine », « Romain »), c'est-à-dire du rappel perdu, et non des différences de frontière.

**Pourquoi.** Le journal d'onnxruntime (`logSeverityLevel: 0`, sonde non versionnée) montre que CoreML ne prend en charge que 546 nœuds sur 910, découpés en **75 partitions** : les produits matriciels entiers du modèle q8 (`MatMulInteger`, `DynamicQuantizeLinear`) n'existent pas dans CoreML et restent sur le CPU. Chaque couche fait donc plusieurs allers-retours entre CPU et CoreML, avec des conversions, et les petits opérateurs exécutés par CoreML (en précision réduite) suffisent à faire basculer de nombreuses détections. Variantes essayées une fois chacune avec la même sonde (256 lignes de logs, sans lot, charge 16 à 23, donc indicatives) :

| Drapeaux du fournisseur | ms/ligne | Jetons bruts rendus (CPU : 852) |
|---|---:|---:|
| CPU seul | 11,35 | 852 |
| CoreML par défaut (NeuralNetwork, toutes unités) | 49,72 | 308 |
| `COREML_FLAG_CREATE_MLPROGRAM` (714 nœuds sur 910, 76 partitions) | 235,42 | 309 |
| `COREML_FLAG_USE_CPU_AND_GPU` | 39,73 | 308 |
| `COREML_FLAG_ONLY_ALLOW_STATIC_INPUT_SHAPES` | 14,77 | 294 |

Aucune variante n'approche le CPU, et toutes changent fortement les sorties.

**Ce qui reste possible.** Avec des poids fp16 ou fp32 (`model_fp16.onnx`, `model.onnx`), les produits matriciels deviendraient des `MatMul` que CoreML sait placer sur le GPU ou le moteur neuronal. Ces fichiers ne sont pas présents et ne doivent pas être téléchargés par un agent : l'essai demande que le mainteneur les dépose à la main, et `loadNer` n'accepte aujourd'hui que `onnx/model_quantized.onnx`. Il faudrait alors refaire la parité contre le CPU q8 et une évaluation du rappel (`scripts/eval/evaluate.ts`). La voie B (MLX) reste hors périmètre (R9).

## Étape 7.5 — NER sous Node : `setImmediate` et fils d'ONNX Runtime (3 décembre 2026)

**Critères de l'étape** ([#68](https://github.com/nbocquet/lessive/issues/68)) : détections identiques au chemin précédent, avant/après avec commandes exactes, ligne de CHANGELOG si le gain est visible. **Résultat : livré.** Sous Node, `yieldToEventLoop` (`src/ner/postprocess.ts`) utilise `setImmediate` au lieu de `setTimeout(0)` ; le CLI fixe `intraOpNumThreads` d'ONNX Runtime. Sur 1 Mo de logs courts, `wash` avec NER passe de **117,88 s à 94,09 s (−20,2 %)**, sorties identiques octet pour octet. Le chemin navigateur (WASM, WebGPU) n'est pas modifié : `setImmediate` n'y existe pas, et l'option des fils n'est transmise qu'avec `device: "cpu"`.

**Ce qui change.**
- `yieldToEventLoop` appelle `setImmediate` quand la fonction existe (testée à chaque appel), sinon `setTimeout(0)`. Sous Node, `setTimeout(0)` attend au moins 1 ms à chaque segment ; `setImmediate` laisse passer les entrées/sorties et les messages d'annulation sans cette attente.
- `TransformersNerEngine` accepte `intraOpNumThreads` (`src/ner/options.ts`) et le transmet à ONNX Runtime (`session_options`) avec `device: "cpu"` seulement. Le CLI le renseigne avec `nerThreads()` (`src/cli/ner.ts`) : **la moitié des processeurs logiques, entre 1 et 4**. Sans l'option, le réglage par défaut d'ONNX Runtime reste en vigueur (application web, autres appelants).

**Environnement.** Apple M4 (10 cœurs logiques : 4 performants et 6 d'efficacité), macOS/Darwin 27.2.0, Node v26.14.0, `onnxruntime-node` 1.30.0, modèle local `models/Xenova/camembert-ner` q8 (déposé à la main, jamais téléchargé), appareil `cpu`. Machine de bureau partagée avec d'autres travaux : charge sur une minute (`uptime`, relevée au début et à la fin de chaque processus) entre 2,9 et 11,8 pendant la grille des logs courts, entre 5,1 et 8,8 pendant celle des lignes longues, entre 4,7 et 8,0 pour le bout en bout. C'est plus que lors de la référence (2 à 3) : le bruit est plus élevé, d'où la répétition et l'alternance des configurations.

**Code mesuré.** Base : `eb79ed0` (`origin/main` au moment des mesures, fusion de #67). « Après » = `eb79ed0` plus les changements de cette étape, tels que livrés par la première version de la PR (`3e11d58` avant le rebasage, `153478c` après) pour le code (`src`, `scripts`), sauf le refus de `--threads` hors du CPU sans lot dans `compare-ner-devices.ts`, ajouté ensuite sans nouveau chronométrage (il ne touche aucun chemin mesuré, qui n'utilise `--threads` qu'avec `cpu` sans lot). La branche a été rebasée depuis sur `origin/main` plus récent ; les chiffres ci-dessous ne sont pas refaits.

**Méthode.** Un paramètre à la fois, puis les deux. « Avant » (comparaison `setTimeout`/`setImmediate`) = même commit avec `yieldToEventLoop` restauré à `setTimeout(0)` (copie de travail `git worktree` dont seul `src/ner/postprocess.ts` revient à celui de `eb79ed0`) ; « avant » du bout en bout = build:cli de `eb79ed0`. Chaque mesure est un processus (`compare-ner-devices.ts cpu`, trois séries chronométrées après échauffement) ; les dix configurations sont lancées l'une après l'autre, dans un ordre qui tourne d'un passage à l'autre, sur cinq passages (15 séries par configuration). Médiane et écart absolu médian (MAD) portent sur ces 15 séries.

```bash
# moteur seul, logs courts : 1 024 lignes (graine 20261201), --threads absent = réglage par défaut d'ONNX Runtime
node scripts/perf/compare-ner-devices.ts cpu --corpus logs --lines 1024 [--threads N]
# moteur seul, lignes de 999 caractères
node scripts/perf/compare-ner-devices.ts cpu --corpus long --lines 40 [--threads N]
# parité : référence = réglage par défaut, candidat = --threads N, corpus d'évaluation, 2 048 lignes de logs, lignes longues
node scripts/perf/compare-ner-devices.ts parity --threads 4 --logs 2048
# bout en bout : BIN = build:cli de `eb79ed0` (avant) ou de cette branche (après), alternés, trois paires
npm run build:cli
node scripts/perf/bench-cli.ts --scenarios logs --sizes 1 --repeat 1 --commands wash --cardinality skip --ner models/Xenova/camembert-ner --ner-max-mb 1 --binary BIN
```

**Logs courts** (1 024 lignes d'environ 95 caractères ; ms/ligne ; l'écart est relatif à « `setTimeout` + défaut » ; 331 détections dans chaque cas) :

| Fils | `setTimeout(0)` : médiane (MAD) | écart | `setImmediate` : médiane (MAD) | écart |
|---|---:|---:|---:|---:|
| défaut | 11,82 (0,34) | — | 10,17 (0,14) | **−13,9 %** |
| 2 | 11,56 (0,04) | −2,2 % | 10,33 (0,03) | −12,6 % |
| 3 | 10,11 (0,05) | −14,5 % | 8,88 (0,09) | −24,9 % |
| 4 | 9,52 (0,08) | −19,4 % | **8,23 (0,08)** | **−30,4 %** |
| 6 | 12,08 (0,50) | +2,2 % | 10,54 (0,31) | −10,8 % |

Avec `setImmediate`, 4 fils est la configuration la plus rapide et 3 fils la deuxième à chacun des cinq passages ; les valeurs absolues suivent la charge de la machine (de 8,09 à 9,20 ms pour 4 fils). `setImmediate` seul gagne 14 %, les fils seuls 19 % à 4, et les deux ensemble 30 %. Les gains se cumulent à peu près (0,86 × 0,81 ≈ 0,70). Le pic RSS ne change pas : médiane entre 1 119 744 et 1 124 512 Kio dans les dix configurations.

**Lignes de 999 caractères.** Une première grille de dix configurations (40 lignes) était trop bruitée pour conclure (MAD jusqu'à 11,6 ms, séries isolées à 250 ms ; 2 fils : +33 à +39 %). Elle a été refaite sur quatre configurations, huit passages (24 séries par configuration, 60 lignes) :

| Configuration | ms/ligne : médiane (MAD) | écart |
|---|---:|---:|
| `setTimeout(0)`, défaut | 66,01 (2,53) | — |
| `setImmediate`, défaut | 65,19 (1,05) | −1,2 % |
| `setImmediate`, 3 fils | 70,28 (1,68) | +6,5 % |
| `setImmediate`, 4 fils | 71,07 (4,11) | +7,7 % |

`setImmediate` n'apporte rien sur des lignes longues, où l'attente de 1 ms est négligeable devant 60 ms d'inférence, et fixer 3 ou 4 fils **ralentit d'environ 7 %** : une séquence longue profite de davantage de fils que le réglage de 4. Ce coût est le prix de la règle ; il est jugé acceptable parce que les logs sont courts (l'objectif de l'étape), mais il est réel pour un fichier de lignes de 1 000 caractères.

**Règle des fils.** L'optimum dépend de la machine et du contenu ; la règle retenue est volontairement simple : `min(4, max(1, ⌊cœurs logiques / 2⌋))`. Sur le M4 mesuré, 4 fils (un par cœur performant) battent 3 (le réglage trouvé sur la référence 7.1) de 6 à 7 % supplémentaires sur les logs, et 6 fils ne gagnent rien. **Cette règle n'est vérifiée que sur cette puce** ; pour un autre processeur (moins de cœurs, SMT, architecture homogène), rien n'est promis : le réglage par défaut d'ONNX Runtime reste disponible en n'appelant pas l'option (moteur seul), mais le CLI n'offre pas de variable d'environnement pour le choisir.

**Détections identiques.** Parité du moteur avec 4 fils contre le moteur au réglage par défaut (`parity --threads 4 --logs 2048`) : corpus d'évaluation (313 phrases) 338 entités sur 338 communes, 0 ligne différente ; 2 048 lignes de logs, 667 sur 667 ; lignes longues, accord total. Accord de 100 % sur les trois corpus. Sur la sortie du CLI (fichier synthétique de 2 377 lignes : 2 048 lignes de logs, le corpus d'évaluation et 16 lignes de 999 caractères), `wash` et `clean` avec NER sont identiques octet pour octet avant et après (`cmp`). Passer à `setImmediate` ne change que le moment où la boucle d'événements est rendue : aucune détection n'en dépend.

**Bout en bout**, `wash` avec NER sur 1 Mo de logs (10 297 lignes), trois paires alternées, avant puis après :

| Passage | Avant (s) | Après (s) | Lignes/s avant → après |
|---|---:|---:|---:|
| 1 | 116,01 | 94,09 | 89 → 109 |
| 2 | 118,77 | 94,52 | 87 → 109 |
| 3 | 117,88 | 88,76 | 87 → 116 |
| **Médiane** | **117,88** | **94,09** | **87 → 109** |

Soit **−20,2 %** de durée (×1,25 de débit) ; pic RSS médian 1 275 968 → 1 277 904 Kio (inchangé). Le gain de bout en bout est inférieur à celui du moteur seul (−30 %) parce que la durée du CLI inclut le chargement du modèle, les règles et les écritures. Le passage de 10 Mo n'a pas été relancé : le coût par ligne ne dépend pas de la taille du fichier.

**Limites.** Une seule machine, une seule puce, un seul modèle et une seule précision ; machine de bureau chargée, pas isolée ; corpus synthétiques (R10). Aucune garantie de gain sur une autre puce, un autre système ou des logs de longueur différente. Les fils de l'application web (WASM) ne sont pas concernés.
