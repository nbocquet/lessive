# Évaluation du NER et des packs

**Portée du rapport :** vérifications ciblées des correctifs #15, #20, #30–32, puis mesures historiques avec DistilBERT et les packs de l'évaluation initiale. Les nouvelles mesures #15/#32 couvrent CamemBERT-NER fourni dans la version en ligne (ADR 0004) et DistilBERT, sur CPU local ; elles ne mesurent pas le chemin WASM du navigateur.

Rapport reproductible : les comptes viennent de `scripts/eval/evaluate.ts`, sur les corpus synthétiques `corpus/ner-fr.jsonl` et `corpus/ner-en.jsonl`. Les sections historiques portent sur 150 phrases par langue ; la vérification #15/#32 ajoute 10 phrases françaises et 3 anglaises (313 au total) ; la mesure #37 ajoute 24 phrases par langue (catégorie `caps`, 361 au total), mesurées sans modèle seulement.

## Noms par les majuscules sans NER (#37) — 3 décembre 2026

Nouvelle règle `lang-fr-en/noms-majuscules` (`kind: "capitalized"`, [ADR 0006](adr/0006-noms-par-les-majuscules.md)), qui ne s'exécute que sans réponse du NER : suites d'au moins deux mots à majuscule, retenues si elles contiennent un prénom ou un nom déjà reconnu, sinon proposées sous le seuil. Mesure de qualité seulement, configuration « Packs seuls » : aucun modèle chargé, Node 26.14.0, Apple M4 (10 cœurs). Avant = même code, règle désactivée.

```bash
node scripts/eval/evaluate.ts --sans-ner --disable lang-fr-en/noms-majuscules --json /tmp/avant.json
node scripts/eval/evaluate.ts --sans-ner --json /tmp/apres.json
```

Le corpus reçoit 24 phrases par langue (catégorie `caps`), écrites pour suivre le bruit attendu : « Excel », « Microsoft Teams », « Conseil d'État », « Suisse », titres en casse de titre (« Conditions Générales », « Budget Review »), sigles et titres en capitales, noms de produits, et 7 personnes par langue aux noms d'origines peu couvertes par les listes. Les configurations avec NER n'ont pas été remesurées sur ces phrases : les sections plus bas restent celles de leur date.

PERSON, packs seuls, corpus complet (361 phrases) :

| Correspondance | Langue | Support | Précision avant | Précision après | Rappel avant | Rappel après |
|---|---|---:|---:|---:|---:|---:|
| Recouvrement | fr | 132 | 0,975 | 0,978 | 0,598 | 0,659 |
| Recouvrement | en | 133 | 0,987 | 0,989 | 0,564 | 0,692 |
| Recouvrement | fr+en | 265 | 0,981 | 0,984 | 0,581 | 0,675 |
| Exacte | fr | 132 | 0,975 | 0,978 | 0,598 | 0,659 |
| Exacte | en | 133 | 0,934 | 0,968 | 0,534 | 0,677 |
| Exacte | fr+en | 265 | 0,955 | 0,973 | 0,566 | 0,668 |

Par sous-ensemble (recouvrement, vrais positifs / faux positifs / faux négatifs) :

| Phrases | Langue | Avant | Après | Rappel avant → après | Précision avant → après |
|---|---|---|---|---|---|
| 313 historiques | fr | 74 / 1 / 51 | 80 / 1 / 45 | 0,592 → 0,640 | 0,987 → 0,988 |
| 313 historiques | en | 69 / 0 / 57 | 85 / 0 / 41 | 0,548 → 0,675 | 1,000 → 1,000 |
| 48 `caps` | fr | 5 / 1 / 2 | 7 / 1 / 0 | 0,714 → 1,000 | 0,833 → 0,875 |
| 48 `caps` | en | 6 / 1 / 1 | 7 / 1 / 0 | 0,857 → 1,000 | 0,857 → 0,875 |

Aucune personne trouvée avant ne l'est plus après. Gagnées : surtout des noms dont un seul mot figure dans les listes (`Daniel Hughes`, `Hannah Wright`, `Natalie Foster`, `Hélène Sträuli`, `Mehmet Yılmaz`, `Beat Zbinden`, `Sophie Corvelet` en signature, `Oumou Diakhaté`, `Leïla Benmansour`). Rappel par catégorie de phrase qui change : `std` en 0,400 → 1,000, `swiss` 0,818 → 0,909, `foreign` 0,692 → 0,769, `accent` 0,800 → 1,000, `caps` 0,714 → 1,000 (fr) et 0,857 → 1,000 (en), `context` fr 0,000 → 1,000, `email` fr 0,391 → 0,435, `trap` en 0,000 → 0,071. Les faux positifs restants sont antérieurs : `France` (prénom du dictionnaire) et `Basel` ; « Maurice » dans « Saint-Maurice » devient « Saint-Maurice ». Les catégories `first` (prénom seul), `lower` (minuscules) et `trap` ne bougent presque pas : la règle n'exige ni ne voit ces cas.

**Bruit suivi.** Une première version, qui retenait toute suite de deux mots hors début de phrase (score 0,55, sans corroboration), donnait sur les phrases `caps` 6 faux positifs en français et 5 en anglais (« Conditions Générales », « Budget Prévisionnel », « Visual Studio Code », « GitHub Actions », « General Data Protection Regulation »), pour un rappel historique moindre (0,616 et 0,635). La corroboration par les listes a été ajoutée après ce constat : les phrases `caps` ne sont donc plus une mesure à l'aveugle. Contrôle sur les sept textes de `docs/exemples/`, non utilisés pour le réglage : 6 noms complets gagnés (`Gaspard Oulevay`, `Inès Varlemont`, `Lucie Fontanaz`, `Oliver Brantwood`, `Daniel Okafor` au lieu de `Daniel`, `Amandine+Corvelet` dans une URL), 1 faux positif (`Atelier Numérique Léman`, une organisation) ; proposés sous le seuil sans être retenus : `Priya Lindqvist` (une vraie personne de l'exemple), `Atelier Batailler`, `Numéro AVS`, `Mac OS`, `Mobile Safari`.

### Organisations et produits contenant un prénom (évaluation indépendante du réglage)

Demandée à la relecture de la PR #69 : un jeu écrit **après** le réglage et mesuré une seule fois, sans retouche du détecteur ni de ses listes ensuite. `corpus/orgs-prenoms-{fr,en}.jsonl`, 26 phrases par langue, toutes fictives : 13 organisations et 5 produits dont le nom contient un prénom des listes (« Camille Édition », « Alice Analytics », « Sophie Bijoux », « Lucas Planner », « Clara Agenda »…), et 8 phrases témoins avec 9 personnes (prénom des listes et nom absent des listes, 3 en début de phrase). Ce jeu est volontairement défavorable : chaque organisation y contient un prénom.

```bash
node scripts/eval/evaluate.ts --sans-ner --corpus orgs-prenoms --disable lang-fr-en/noms-majuscules
node scripts/eval/evaluate.ts --sans-ner --corpus orgs-prenoms
```

| Langue | Personnes témoins trouvées, avant → après | Organisations prises pour une personne | Produits pris pour une personne | Précision PERSON avant → après |
|---|---|---|---|---|
| fr | 1 / 9 → 9 / 9 | 9 / 13 | 5 / 5 | 1,000 → 0,391 |
| en | 2 / 9 → 9 / 9 | 10 / 13 | 1 / 5 | 1,000 → 0,450 |
| fr+en | 3 / 18 → 18 / 18 | 19 / 26 | 6 / 10 | 1,000 → 0,419 |

Avant, aucune organisation ni aucun produit n'était pris pour une personne. Après, 25 noms sur 36 le sont (69 %), pour 15 personnes de plus trouvées : environ 1,7 faux positif par personne gagnée sur ce jeu. Les 11 cas épargnés le sont par la tournure plus que par le nom : un mot bloquant juste avant (« le cabinet Thomas Partners », « le garage Maxime Auto », « l'association Amis de Jeanne », « The Hugo Ledger software ») ou un premier mot qui n'est pas un prénom (« Little Louis », « Friends of Jeanne »). Le détecteur ne distingue pas « Camille Édition » de « Camille Ravenel » : le prénom des listes est justement ce qui le fait retenir.

Nature de l'erreur : une organisation ou un produit est remplacé comme une personne (`[PERSONNE]` ou `PERSONNE_002`). Rien ne fuit (sans modèle, ces noms seraient restés en clair), mais la catégorie est fausse, l'assistant perd une information utile et l'utilisateur doit corriger à la vérification.

**Compromis mesuré.** Sur le corpus général (361 phrases), +25 personnes sans faux positif supplémentaire ; sur ce jeu défavorable, +15 personnes pour 25 organisations ou produits pris pour des personnes. Le solde réel dépend de la fréquence des marques « prénom + mot » dans les textes des utilisateurs, que ces corpus ne mesurent pas.

**Activation par défaut : décision du mainteneur, en attente.** La règle est livrée active (`"enabled": true`) : sur le corpus général, le gain de rappel (+4,8 points en français, +12,7 en anglais sur les phrases historiques) ne coûte aucun faux positif mesuré, mais le jeu ci-dessus montre le prix sur des textes riches en noms de marques contenant un prénom. Pour la livrer désactivée, passer `"enabled"` à `false` dans `packs/lang-fr-en/rules/noms-majuscules.json` : rien d'autre à changer (les tests suivent cette valeur), et l'utilisateur peut toujours l'activer dans les réglages avancés de l'application. `scripts/eval/evaluate.ts` active toutes les règles quelle que soit leur valeur par défaut : `--disable` et `--enable` servent à comparer.

Les tests (`capitalized-recognizer.test.ts`, `corroborate-capitalized.test.ts`, `analyzer.test.ts`, cas du pack `lang-fr-en`, `run.test.ts` pour le CLI) couvrent l'exemple du ticket, les particules, les élisions, les espaces insécables, les emoji, l'exécution seulement sans NER ou en cas d'échec du NER, et l'absence de propagation depuis ces détections.

## Prénom en clair avec le modèle (#98) — 31 décembre 2026

`Xenova/camembert-ner` q8, toutes les règles des packs, `corpus/ner-{fr,en}.jsonl` et `corpus/orgs-prenoms-{fr,en}.jsonl`.
Le navigateur (ONNX Runtime Web, WASM) et Node (ONNX Runtime natif, processeur Apple) ne donnent pas les mêmes
scores avec les mêmes poids : « Claire Martin » vaut 0,72 dans le premier cas, 0,98 dans le second. Les deux sont
donc mesurés. Correspondance exacte, vrais positifs / faux positifs / manqués :

| Jeu | Type | WASM avant | WASM après | Natif avant | Natif après |
|---|---|---|---|---|---|
| ner-fr | PERSON | 109 / 1 / 23 | 111 / 1 / 21 | 117 / 1 / 15 | 119 / 1 / 13 |
| ner-en | PERSON | 107 / 4 / 26 | 110 / 3 / 23 | 111 / 3 / 22 | 113 / 3 / 20 |
| ner-fr | LOCATION | 36 / 6 / 4 | 37 / 6 / 3 | 38 / 7 / 2 | 39 / 7 / 1 |
| ner-en | LOCATION | 31 / 4 / 9 | 32 / 4 / 8 | 32 / 7 / 8 | 33 / 7 / 7 |

Les organisations, les deux jeux `orgs-prenoms` et la configuration sans modèle ne changent pas. Sur 512 phrases
construites pour l'occasion (deux personnes du même nom, 16 prénoms, 8 noms, 4 tournures), un prénom restait en
clair dans 37 phrases en WASM et 23 en natif ; aucune après la correction. Ces phrases ont servi à trouver la
seconde cause (lettres inconnues du modèle) : ce n'est pas une mesure à l'aveugle.

Ces scores agrégés ne voient pas tout : une première version recomposait « Ådelval » et laissait alors en clair
« Delval », masqué avant elle, dans « Le code Ådelval est valide. Delval signe. ». La version retenue a donc été
comparée à l'ancienne texte par texte, sur les mêmes sorties du modèle, en cherchant chaque lettre ou chiffre
masqué avant et laissé en clair après :

| Textes | Nombre | WASM | Natif | Sans modèle |
|---|---|---|---|---|
| Corpus d'évaluation | 413 | 0 | 0 | 0 |
| `docs/exemples/` et courriels de régression | 13 | 0 | 0 | 0 |
| Phrases nouvelles (noms, sociétés et lieux absents des essais précédents) | 700 | 0 | 0 | 0 |
| Mot entier et mot voisin plus long d'une lettre accentuée, deux ordres, répétitions | 720 | 0 | 0 | 0 |

Sur ces textes, la première version perdait 87 passages en WASM et 33 en natif. L'absence de faux positif
supplémentaire n'est établie que pour les corpus annotés du premier tableau : les phrases nouvelles ne sont pas
annotées. Un code voisin d'un nom (« Ådelval ») peut être masqué en plus quand la position du jeton n'est pas sûre.

## Vérification des faux positifs NER (#15, #32) — 25 novembre 2026

Le filtre intervient après localisation, segmentation et dédoublonnage du NER. Il retire les titres seuls pris pour des personnes dans les formules d'appel, les sigles AVS/NIR/IBAN/IDE employés comme libellés de numéro, « IT » dans une ligne « IT support, … » et « Ingénieur/Ingénieure systèmes » sur une ligne de fonction. Il conserve les raisons sociales plus longues et les titres suivis d'un nom. Un sigle suivi de deux-points n'est pas exclu à lui seul : il faut un contexte « numéro » ou un début de ligne suivi d'une valeur d'identifiant plausible.

Mesure avec `scripts/eval/evaluate.ts`, Node 26.13.1, Apple M5 (10 cœurs), modèles q8 locaux `Xenova/camembert-ner` et `Xenova/distilbert-base-multilingual-cased-ner-hrl`, backend CPU. Aucun fichier de modèle ni paquet téléchargé. Les 313 phrases sont **identiques avant/après**, y compris les nouveaux cas négatifs et les contre-exemples d'organisations. La mesure avant utilise un hook Node temporaire `registerHooks` qui remplace uniquement `return filterContextualFalsePositives(text, dedupeSpans(all));` par `return dedupeSpans(all);` dans le chargement de `src/ner/postprocess.ts` ; ni le corpus, ni les autres sources ne changent.

CamemBERT, toutes catégories, correspondance par recouvrement (TP/FP/FN) :

| Configuration | Langue | Avant | Après |
|---|---|---:|---:|
| NER seul | fr | 162 / 18 / 23 | 162 / 11 / 23 |
| Packs + NER | fr | 166 / 16 / 19 | 166 / 9 / 19 |
| NER seul | en | 148 / 18 / 34 | 148 / 17 / 34 |
| Packs + NER | en | 156 / 15 / 26 | 156 / 14 / 26 |

Le filtre retire 8 faux positifs dans chacune des configurations avec NER (7 en français, 1 en anglais). Aucun compte TP ou FN ne change, pour aucune catégorie, en exact ou par recouvrement. Les comptes des packs seuls sont identiques. Avec DistilBERT, tous les comptes avant/après sont identiques dans les trois configurations. Ces petits corpus ne garantissent pas l'absence de régression sur d'autres textes.

Les tests unitaires couvrent les sorties NER fragmentées ou entières, les espaces insécables, CRLF, emoji et la segmentation. Un test facultatif charge le CamemBERT local et vérifie le fil synthétique `courriels-migration.md` en entier : la fonction « Ingénieure systèmes » reste lisible et « HexaTech Conseil SAS » reste une organisation. Il vérifie aussi les formules d'appel, le libellé AVS, la signature Riverside et une société fictive contenant « Ingénieur ».

**Reste de #32 (28 décembre 2026) :** un lieu d'un seul mot qui suit immédiatement « salle » ou « room » sur la même ligne est écarté (« la salle Rhône ») ; un lieu qui commence par un nom d'établissement suivi d'une majuscule (« Banque Cantonale fictive », « Caisse », « Fondation »…) est reclassé en organisation ; « numéro AVS » est un libellé aussi en en-tête de tableau ou au milieu d'une phrase. Aucun filtre global de lieux ou de sigles n'est ajouté : « à Rhône », « salle de Rhône-Alpes » ou « la Banque » seule restent des lieux. Sur le corpus `ner`, CamemBERT, recouvrement, VP/FP/FN toutes catégories en français : NER seul 179/14/25 → 180/12/24, packs + NER 183/12/21 → 184/10/20 ; anglais, packs seuls et personnes inchangés (`fr-159-ner-context` et `fr-160-ner-context` passent). Les repères de bâtiment (« B ») et les unités RH restent proposés par le modèle quand il les signale.

Pour reproduire la mesure après :

```bash
node scripts/eval/evaluate.ts --model Xenova/camembert-ner --models models --json /tmp/camembert-apres.json
node scripts/eval/evaluate.ts --model Xenova/distilbert-base-multilingual-cased-ner-hrl --models models --json /tmp/distilbert-apres.json
```

## Vérification du correctif #20 — 19 novembre 2026

L'ajout des sauts de page (`\f`) et tabulations verticales (`\v`) aux séparateurs de groupes NER a été
mesuré avant/après sur les 300 phrases synthétiques, avec `scripts/eval/evaluate.ts`, le modèle local
`Xenova/distilbert-base-multilingual-cased-ner-hrl` q8, onnxruntime-node sur CPU, Node 26.13.1 et Apple M5
(10 cœurs). Aucun modèle ni paquet n'a été téléchargé.

Node 26 n'accepte plus `--experimental-transform-types` et son mode de suppression des types refuse les
propriétés de constructeur du moteur. Le script a donc été exécuté avec `node --import` et un hook local
temporaire `registerHooks` : pour les fichiers `.ts`, `typescript.transpileModule` (TypeScript déjà installé,
cible ES2022, modules ESNext) fournit le source JavaScript au chargeur Node. Pour la mesure avant, le même
hook retire uniquement les séquences littérales `\f\v` des deux expressions régulières de
`src/ner/postprocess.ts`, en mémoire ; la mesure après utilise les sources inchangées. Les autres sources et
le corpus sont identiques entre les deux mesures. Ce contournement n'est plus nécessaire : le moteur n'utilise
plus que de la syntaxe effaçable, et `node scripts/eval/evaluate.ts` fonctionne tel quel sous Node 26.

Les comptes bruts, les rappels par catégorie de phrase et les exemples d'erreurs sont **strictement
identiques** avant/après, dans les trois configurations et pour les correspondances exacte et par
recouvrement. Rappel PERSON par recouvrement :

| Configuration | Français | Anglais |
|---|---:|---:|
| NER seul | 0,862 | 0,857 |
| Packs + NER | 0,927 | 0,905 |

Le corpus général n'exerce pas les nouveaux séparateurs : les tests unitaires de `postprocess.test.ts`
vérifient spécifiquement les noms distincts séparés par `\f` ou `\v`, la conservation d'un nom à trait
d'union coupé par un seul saut et la coupure en présence de plusieurs sauts. Ces tests échouaient avant le
correctif ; les 54 tests du fichier passent après. Cette mesure ne valide pas le comportement de
CamemBERT dans le navigateur.

## Vérification des paramètres d'URL encodés (#30, #31) — 24 novembre 2026

La vue de reconnaissance de l'analyseur décode maintenant une fois les valeurs de paramètres query,
avant les règles et le NER, puis reporte leurs positions sur le texte original. Le modèle et son
post-traitement restent inchangés. `scripts/eval/evaluate.ts --models <modèles locaux> --json <sortie>`
a été exécuté avant et après ce changement sur les 300 phrases synthétiques, avec
`Xenova/distilbert-base-multilingual-cased-ner-hrl` q8, CPU Apple M5, Node 26.13.1, sans téléchargement.
Les objets `counts`, `byCategory` et `examples` des rapports JSON sont strictement identiques dans
les trois configurations (packs, NER, combinaison), en exact et par recouvrement. Ce corpus général
ne contient pas les nouveaux formats query : les tests `url-query-view.test.ts`,
`url-query.packs.test.ts` et le test CLI ciblé couvrent séparément `%20`, `%40`, `%2B`, les séparateurs
`+`, les accents et emoji, les séquences UTF-8 malformées, les ajouts manuels et la projection des
sorties d'un faux NER. Cette vérification ne mesure pas le chemin WASM du navigateur.

Une vérification ciblée avec le CLI compilé et `Xenova/camembert-ner` q8 local sur CPU remplace aussi
en entier `Romain%20Vuilleumier`, `romain.vuilleumier%40example.org` et
`%2B41%2079%20412%2058%2003` dans une même requête, tout en conservant `ids=12+34+56`.

## Reproduire

```bash
ONNXRUNTIME_NODE_INSTALL=skip npm ci
# modèle : models/Xenova/distilbert-base-multilingual-cased-ner-hrl/ (non versionné, voir models/README.md)
node scripts/eval/evaluate.ts --errors 40 --json /tmp/eval.json
```

Options : `--model <identifiant>` (défaut : DistilBERT multilingue), `--models <dossier>` (défaut : `models/`, puis `/mnt/user-data/uploads/lessive/models/`), `--json <fichier>`
(comptes bruts, minutes de chargement, exemples d'erreurs), `--errors <n>` (liste d'exemples d'erreurs), `--sans-ner` (aucun modèle chargé,
configuration « Packs seuls » uniquement), `--enable <pack/règle>` et `--disable <pack/règle>` (répétables : activer ou désactiver une règle
pour comparer avant/après), `--corpus <nom>` (lit `corpus/<nom>-{fr,en}.jsonl`, par exemple `orgs-prenoms`). Sans surcharge, toutes les règles
des packs livrés sont actives, y compris celles désactivées par défaut.
Node 26 exécute le TypeScript directement : aucune option ni dépendance n'est nécessaire (`erasableSyntaxOnly`
dans `tsconfig.json` garantit que le moteur n'utilise que de la syntaxe effaçable). La sortie est déterministe
(deux exécutions identiques).

## Conditions de mesure

- Modèle : `Xenova/distilbert-base-multilingual-cased-ner-hrl`, poids q8 (ADR 0001, candidat n° 1), `minScore` du NER 0,5.
- Exécution : Node 22.23, `onnxruntime-node` (device `cpu`), 2 cœurs Xeon à 2,1 GHz. Ce n'est pas le chemin du
  navigateur (WASM) : les scores devraient être identiques (mêmes poids, même tokenizer), mais pas les temps.
  Voir [performances.md](performances.md) pour le navigateur. Pour mémoire : chargement du modèle ≈ 0,6 s, ≈ 5 ms par phrase
  sous Node ; ces chiffres ne valent pas pour le navigateur.
- Configurations :
  1. **Packs seuls** : `createAnalyzer` avec toutes les règles des cinq packs livrés (`country-ch`, `country-fr`,
     `dates`, `global`, `lang-fr-en`), sans NER.
  2. **NER seul** : `TransformersNerEngine.recognize` direct (brut : pas de fusion de personnes adjacentes,
     pas de résolution de conflits, pas de contexte).
  3. **Packs + NER** : `createAnalyzer(...).analyze(texte, { ner })`, comme dans l'interface (seuil 0,5, fusion des
     personnes adjacentes, résolution des conflits).
- Langue passée à l'analyseur : celle du corpus (`fr` ou `en`), comme si l'utilisateur la choisissait.
- Seuls PERSON, ORGANIZATION et LOCATION sont annotés dans le corpus : les autres types détectés par les packs
  (courriel, date, téléphone…) sont ignorés, ni vrais ni faux positifs. Cependant, ils participent à la
  résolution des conflits en configuration 3.
- Appariement un-à-un glouton (une détection ne valide qu'une entité attendue). **Exacte** : mêmes bornes et même
  type. **Recouvrement** : même type et intervalles qui se chevauchent. La cible de l'ADR 0001 (C3) est lue
  en recouvrement (localiser le nom suffit pour le masquer) ; la correspondance exacte est donnée à titre indicatif.
- Une confusion de type (une personne détectée comme LOCATION) compte une fois en faux négatif pour PERSON et
  une fois en faux positif pour LOCATION.
- Limites : 150 phrases par langue, soit 123 PERSON en français et 126 en anglais : une entité pèse environ
  0,8 point de rappel. Les deux corpus sont parallèles (mêmes scénarios), donc les deux langues ne sont pas des
  mesures indépendantes. Le corpus a été écrit pour mettre le modèle en difficulté (minuscules, prénoms seuls,
  pièges) : il n'est pas représentatif de la distribution réelle des textes.

## Résultats

### Correspondance par recouvrement

| Configuration | Langue | Catégorie | Support | Précision | Rappel | F1 |
|---|---|---|---:|---:|---:|---:|
| Packs seuls | fr | PERSON | 123 | 0,987 | 0,602 | 0,747 |
| Packs seuls | fr | ORGANIZATION | 18 | n/a | 0,000 | n/a |
| Packs seuls | fr | LOCATION | 35 | n/a | 0,000 | n/a |
| Packs seuls | fr | Toutes | 176 | 0,987 | 0,420 | 0,590 |
| Packs seuls | en | PERSON | 126 | 1,000 | 0,548 | 0,708 |
| Packs seuls | en | ORGANIZATION | 18 | n/a | 0,000 | n/a |
| Packs seuls | en | LOCATION | 36 | n/a | 0,000 | n/a |
| Packs seuls | en | Toutes | 180 | 1,000 | 0,383 | 0,554 |
| Packs seuls | fr+en | PERSON | 249 | 0,993 | 0,574 | 0,728 |
| Packs seuls | fr+en | ORGANIZATION | 36 | n/a | 0,000 | n/a |
| Packs seuls | fr+en | LOCATION | 71 | n/a | 0,000 | n/a |
| Packs seuls | fr+en | Toutes | 356 | 0,993 | 0,402 | 0,572 |
| NER seul | fr | PERSON | 123 | 0,963 | 0,854 | 0,905 |
| NER seul | fr | ORGANIZATION | 18 | 0,750 | 1,000 | 0,857 |
| NER seul | fr | LOCATION | 35 | 0,906 | 0,829 | 0,866 |
| NER seul | fr | Toutes | 176 | 0,921 | 0,864 | 0,891 |
| NER seul | en | PERSON | 126 | 0,956 | 0,865 | 0,908 |
| NER seul | en | ORGANIZATION | 18 | 0,783 | 1,000 | 0,878 |
| NER seul | en | LOCATION | 36 | 0,912 | 0,861 | 0,886 |
| NER seul | en | Toutes | 180 | 0,924 | 0,878 | 0,900 |
| NER seul | fr+en | PERSON | 249 | 0,960 | 0,859 | 0,907 |
| NER seul | fr+en | ORGANIZATION | 36 | 0,766 | 1,000 | 0,867 |
| NER seul | fr+en | LOCATION | 71 | 0,909 | 0,845 | 0,876 |
| NER seul | fr+en | Toutes | 356 | 0,923 | 0,871 | 0,896 |
| Packs + NER | fr | PERSON | 123 | 0,974 | 0,902 | 0,937 |
| Packs + NER | fr | ORGANIZATION | 18 | 0,818 | 1,000 | 0,900 |
| Packs + NER | fr | LOCATION | 35 | 0,906 | 0,829 | 0,866 |
| Packs + NER | fr | Toutes | 176 | 0,940 | 0,898 | 0,919 |
| Packs + NER | en | PERSON | 126 | 0,959 | 0,921 | 0,939 |
| Packs + NER | en | ORGANIZATION | 18 | 0,810 | 0,944 | 0,872 |
| Packs + NER | en | LOCATION | 36 | 0,912 | 0,861 | 0,886 |
| Packs + NER | en | Toutes | 180 | 0,932 | 0,911 | 0,921 |
| Packs + NER | fr+en | PERSON | 249 | 0,966 | 0,912 | 0,938 |
| Packs + NER | fr+en | ORGANIZATION | 36 | 0,814 | 0,972 | 0,886 |
| Packs + NER | fr+en | LOCATION | 71 | 0,909 | 0,845 | 0,876 |
| Packs + NER | fr+en | Toutes | 356 | 0,936 | 0,904 | 0,920 |

### Correspondance exacte

| Configuration | Langue | Catégorie | Support | Précision | Rappel | F1 |
|---|---|---|---:|---:|---:|---:|
| Packs seuls | fr | PERSON | 123 | 0,987 | 0,602 | 0,747 |
| Packs seuls | fr | ORGANIZATION | 18 | n/a | 0,000 | n/a |
| Packs seuls | fr | LOCATION | 35 | n/a | 0,000 | n/a |
| Packs seuls | fr | Toutes | 176 | 0,987 | 0,420 | 0,590 |
| Packs seuls | en | PERSON | 126 | 0,957 | 0,524 | 0,677 |
| Packs seuls | en | ORGANIZATION | 18 | n/a | 0,000 | n/a |
| Packs seuls | en | LOCATION | 36 | n/a | 0,000 | n/a |
| Packs seuls | en | Toutes | 180 | 0,957 | 0,367 | 0,530 |
| Packs seuls | fr+en | PERSON | 249 | 0,972 | 0,562 | 0,712 |
| Packs seuls | fr+en | ORGANIZATION | 36 | n/a | 0,000 | n/a |
| Packs seuls | fr+en | LOCATION | 71 | n/a | 0,000 | n/a |
| Packs seuls | fr+en | Toutes | 356 | 0,972 | 0,393 | 0,560 |
| NER seul | fr | PERSON | 123 | 0,890 | 0,789 | 0,836 |
| NER seul | fr | ORGANIZATION | 18 | 0,458 | 0,611 | 0,524 |
| NER seul | fr | LOCATION | 35 | 0,906 | 0,829 | 0,866 |
| NER seul | fr | Toutes | 176 | 0,830 | 0,778 | 0,804 |
| NER seul | en | PERSON | 126 | 0,956 | 0,865 | 0,908 |
| NER seul | en | ORGANIZATION | 18 | 0,652 | 0,833 | 0,732 |
| NER seul | en | LOCATION | 36 | 0,912 | 0,861 | 0,886 |
| NER seul | en | Toutes | 180 | 0,906 | 0,861 | 0,883 |
| NER seul | fr+en | PERSON | 249 | 0,924 | 0,827 | 0,873 |
| NER seul | fr+en | ORGANIZATION | 36 | 0,553 | 0,722 | 0,627 |
| NER seul | fr+en | LOCATION | 71 | 0,909 | 0,845 | 0,876 |
| NER seul | fr+en | Toutes | 356 | 0,869 | 0,820 | 0,844 |
| Packs + NER | fr | PERSON | 123 | 0,947 | 0,878 | 0,911 |
| Packs + NER | fr | ORGANIZATION | 18 | 0,500 | 0,611 | 0,550 |
| Packs + NER | fr | LOCATION | 35 | 0,906 | 0,829 | 0,866 |
| Packs + NER | fr | Toutes | 176 | 0,881 | 0,841 | 0,860 |
| Packs + NER | en | PERSON | 126 | 0,950 | 0,913 | 0,931 |
| Packs + NER | en | ORGANIZATION | 18 | 0,714 | 0,833 | 0,769 |
| Packs + NER | en | LOCATION | 36 | 0,912 | 0,861 | 0,886 |
| Packs + NER | en | Toutes | 180 | 0,915 | 0,894 | 0,904 |
| Packs + NER | fr+en | PERSON | 249 | 0,949 | 0,896 | 0,921 |
| Packs + NER | fr+en | ORGANIZATION | 36 | 0,605 | 0,722 | 0,658 |
| Packs + NER | fr+en | LOCATION | 71 | 0,909 | 0,845 | 0,876 |
| Packs + NER | fr+en | Toutes | 356 | 0,898 | 0,868 | 0,883 |

### Rappel PERSON par catégorie de phrase (recouvrement)

Catégories : `std` phrase standard, `swiss` noms suisses, `foreign` noms d'origine étrangère, `accent`, `title`
(Mme, Dr…), `first` prénom seul, `email` style courriel, `emoji`, `lower` minuscules, `trap` noms communs ou
lieux homonymes de prénoms, `org`, `commune`, `none` sans entité.

| Catégorie | Langue | NER seul | Packs + NER | Support |
|---|---|---:|---:|---:|
| accent | fr | 1,000 | 1,000 | 5 |
| accent | en | 1,000 | 1,000 | 5 |
| email | fr | 0,870 | 0,870 | 23 |
| email | en | 0,913 | 1,000 | 23 |
| emoji | fr | 0,875 | 1,000 | 8 |
| emoji | en | 0,875 | 1,000 | 8 |
| first | fr | 0,909 | 0,909 | 11 |
| first | en | 1,000 | 1,000 | 11 |
| foreign | fr | 1,000 | 1,000 | 13 |
| foreign | en | 0,923 | 0,923 | 13 |
| lower | fr | 0,000 | 0,444 | 9 |
| lower | en | 0,000 | 0,444 | 9 |
| std | fr | 1,000 | 1,000 | 20 |
| std | en | 1,000 | 1,000 | 20 |
| swiss | fr | 1,000 | 1,000 | 11 |
| swiss | en | 1,000 | 1,000 | 11 |
| title | fr | 0,917 | 1,000 | 12 |
| title | en | 1,000 | 1,000 | 12 |
| trap | fr | 0,727 | 0,727 | 11 |
| trap | en | 0,714 | 0,714 | 14 |

## Comparaison à la cible

Objectif : rappel PERSON de la configuration combinée ≥ 0,90 en français et en anglais.

| Langue | Recouvrement | Exacte | Cible (recouvrement) |
|---|---:|---:|---|
| Français | 0,902 (111/123) | 0,878 | atteinte, de justesse : une seule entité de moins la ferait manquer |
| Anglais | 0,921 (116/126) | 0,913 | atteinte |

Le NER seul est à 0,854 (fr) et 0,865 (en) : la cible n'est atteinte que grâce aux packs (+4,8 points en
français, +5,6 en anglais). Avec la correspondance exacte, le français (0,878) n'atteint pas 0,90. La marge en
français est trop faible pour conclure que la cible est robuste : elle dépend d'un corpus de 123 entités. Les
pistes ci-dessous sont à mener même si la cible est formellement atteinte.

## Analyse des erreurs

Exemples tirés du corpus synthétique (`--errors 40` pour la liste complète).

**Faux négatifs PERSON, packs + NER (22 sur 249).**

1. **Noms écrits en minuscules (10)**, c'est le principal trou. Le NER seul ne trouve aucun nom en minuscules
   (rappel 0,00 sur la catégorie `lower`, en fr et en en : le modèle est sensible à la casse). Les packs en
   rattrapent 4 sur 9 par langue (rappel combiné 0,44). Manqués : `jean dupont`,
   `marie lefevre`, `julie roux`, `olivier chevalier`, `john smith`, `emily clarke`, `david walsh`.
2. **Homonymes de noms communs ou de lieux (8, catégorie `trap`)** : `Victoire est arrivée en retard.`, `Blanche
   porte une chemise blanche.`, `Fleur aime les fleurs.`, `Faith kept her faith.`, `Jordan flew to Jordan last
   week.`, `Victoria met Georgia at the station.`. Le rappel `trap` est de 0,73 (fr) et 0,71 (en), identique
   avec et sans packs : c'est le NER qui décide.
3. **Prénoms seuls en contexte court (4)** : `Dis bonjour à Théo de ma part.` (le NER propose LOCATION, d'où
   un faux positif LOCATION associé), `Hello Julie, petit rappel…`, `Bonjour Claire, ci-joint le devis.`,
   `Pascal` en signature. Les formules de salutation et de signature ne sont pas exploitées.
4. **Nom étranger rare (1)** : `Chinedu Okafor will present the results tomorrow.` : le NER l'étiquette
   ORGANIZATION (faux positif ORGANIZATION associé).

**Faux positifs PERSON (8, précision 0,966 fr+en)** : principalement des noms de communes lus comme des
personnes (`Meyrin et Vernier ont voté le même budget.`, `Ferney-Voltaire`), un fragment d'organisation
(`Léman Sàrl` dans `Brasserie du Léman Sàrl`), un prénom composé coupé (`Anne` pour `Anne-Sophie`).

**ORGANIZATION (précision 0,81, rappel 0,97 fr+en en recouvrement ; 0,60 et 0,72 en exacte).** Le modèle trouve
presque toutes les organisations mais coupe mal : `Brasserie` seul au lieu de `Brasserie du Léman Sàrl`, ce qui
explique l'écart entre exacte et recouvrement. Des prénoms ou formules (`Claire`, `Best`) sont aussi étiquetés
ORGANIZATION. Seulement 36 organisations dans le corpus : à prendre avec prudence.

**LOCATION (précision 0,91, rappel 0,85 fr+en).** Les communes suisses et haut-savoyardes peu connues sont
manquées ou lues comme des personnes : `Carouge`, `Meyrin`, `Vernier`, `Annemasse`, `Ferney-Voltaire`, les
lieux en minuscules (`annecy`, `manchester`) et `📍Lausanne` après un emoji. Les packs n'apportent rien en
LOCATION (aucun dictionnaire de lieux livré : rappel 0,00 en configuration 1).

**Packs seuls.** Précision très haute sur PERSON (0,993) mais rappel de 0,574 : ils ne couvrent que les prénoms
du dictionnaire. ORGANIZATION et LOCATION : aucune détection, par construction.

## Pistes (la cible est atteinte de justesse en français ; ordre de rentabilité attendue, non mesuré)

1. **Passage en casse de titre sur une copie du texte** avant le NER (majuscule initiale à chaque mot, en
   conservant la longueur et donc les positions, R7 ; ne pas le faire quand la longueur change, par exemple `ß`).
   Vise directement les 10 faux négatifs en minuscules et les `annecy`/`manchester`. Risque : faux positifs sur
   les mots communs ; à mesurer sur `none` et `trap`.
2. **Dictionnaires de prénoms et règles contextuelles dans les packs** : prénom après `Bonjour`, `Hello`, `Dis
   bonjour à`, `Cc :`, signature après `Bien à toi`, `Best`, `A+`. Aide sur les prénoms seuls et le style
   courriel. Les homonymes (`Victoire`, `Fleur`, `Faith`) resteront ambigus.
3. **Dictionnaire de lieux** (communes de Genève, Vaud, Haute-Savoie) pour LOCATION, avec liste de
   désambiguïsation contre les noms de personnes (`Meyrin`, `Vernier`).
4. **Regroupement des organisations** par motif (forme juridique `Sàrl`, `SA`, `GmbH` : étendre la détection à
   gauche jusqu'au début du groupe nominal) pour corriger les coupures.
5. **Autre modèle** si 1 à 3 ne suffisent pas : `Xenova/bert-base-multilingual-cased-ner-hrl` ou le
   XLM-RoBERTa (ADR 0001, candidats 3 et 4, hors cible de poids) ; `Xenova/camembert-ner` pour le français seul
   (déjà dans `models/`, non mesuré ici). À comparer avec ce même script en changeant `DEFAULT_NER_MODEL`.
6. **Étendre le corpus** (plus de phrases, un second auteur, textes plus longs et plus bruités) avant tout
   arbitrage fin : l'intervalle de confiance sur 123 entités est d'environ ± 5 points.
7. **Correction manuelle dans l'interface** : l'avertissement permanent et l'ajout manuel propagé restent indispensables, quel que soit le score.
