# Plan pour améliorer les performances de Lessive

Préparer des améliorations mesurées du CLI et du moteur partagé pendant une nuit de travail autonome : corriger les mesures de cardinalité, réduire la mémoire de `clean`, accélérer les règles et les dictionnaires, puis comparer un prototype Rust au TypeScript optimisé. Les sorties et les détections doivent rester identiques. Les changements proposés seront livrés pour revue, sans fusion ni publication automatique.

**Statut :** mission exécutée les 1er et 2 décembre 2026 et livrée par la PR #50 ; ce plan est conservé pour mémoire. Les [résultats](performances-nuit/resultats.md) donnent ce qui a été retenu (session compacte, préfiltres, normalisation partagée) et écarté (prototype Rust, resté sur sa branche expérimentale).

Le [prompt d’exécution](prompt-agents-performances.md) contient les instructions transmises à l’agent coordinateur. Ce plan définit les étapes et leurs critères de décision.

## Référence et périmètre

Le [rapport historique complet](benchmarks/2026-12-01-m5-before.json) vient de `/tmp/lessive-bench-complet.json`, daté du 1er décembre 2026 à 21 h 32 UTC : Apple M5, 24 Gio de RAM, Node 26.13.1, règles seules, graine 20261201. Son empreinte SHA-256 est `37696d2d8daccaa59545a0db3bab93f2fbdce5b49c17fae8a1d3d2fee971aad1`. Il ne contient pas le SHA du code mesuré : il sert à orienter le travail, pas à prouver un gain avant/après.

Le point de départ du code discuté est `1a21183`, qui corrige les trois problèmes relevés dans la PR #49. Choisir au lancement une référence contenant ce commit, de préférence `main` si les changements y sont intégrés, puis figer son SHA. Toutes les comparaisons contrôlées repartent de cette même référence. La branche locale `agent/plan-performances-nuit` contient les consignes et le rapport historique.

| Observation historique | Conséquence pour le travail |
|---|---|
| `wash` : 11,36 / 110,09 / 336,85 s sur 10 / 100 / 300 Mo | Le coût croît presque proportionnellement à la taille. |
| `clean` : 11,40 / 115,59 / 340,28 s ; pics RSS 174 / 888 / 1 071 Mio | Réduire les allocations retenues dans la session avant d’ajouter des workers. |
| Le générateur produit environ 92 256 / 922 363 / 2 765 990 horodatages distincts sur ces trois tailles | Les 20 000 indices de comptes/IP ne bornent pas la cardinalité des dates. Ce comptage du générateur reste à confronter aux détections effectives. |
| Retirer le pack dates réduit le temps d’analyse de 28,4 %, les dictionnaires de 20,5 % | Localiser les règles inutiles et les normalisations répétées ; les pourcentages ne s’additionnent pas. |
| Sortie fichier : 3,48 s ; stdout : 3,11 s sur 30 000 lignes | Le tampon d’écriture est une piste secondaire, hors des quatre lots prioritaires. |
| `clean` conserve un repère stable sur les tests LOGIN, EMAIL, IPv4 et IPv6 | En faire une exigence de non-régression, avec les dates en supplément. |

Le NER, CoreML, WebGPU, MLX, la nouvelle prise en charge de numéros britanniques, le changement de réidentification et le parallélisme du CLI restent hors de cette nuit. Un gain observé sans NER ne doit pas être présenté comme un gain du NER ou du navigateur.

## Organisation des agents

Au plus quatre agents travaillent simultanément, coordinateur inclus. Chaque agent de réalisation utilise un worktree et une branche propres. Les modifications communes sont intégrées par le coordinateur, après revue.

| Responsable | Périmètre principal | Livrable |
|---|---|---|
| Coordinateur | Référence Git, protocole, intégration, revue et vérifications finales | Branche d’intégration, PR en brouillon si GitHub est disponible, synthèse du matin |
| Agent A — mesures | `scripts/perf/bench-cli.ts`, éventuels helpers de mesure et tests dédiés | Cardinalités exactes, métriques numériques, références reproductibles |
| Agent B — session | `src/cli/session.ts` et nouveaux tests dédiés à la session CLI | Table compacte et comparaison mémoire à sorties identiques |
| Agent C — moteur | Détecteurs, normalisation et orchestration interne de `src/core`, hors `src/core/types` | Préfiltres sûrs et partage de la normalisation, en commits séparés |
| Agent D — Rust | `tools/perf-rust/` exclusivement | Prototype isolé, tests de parité et comparaison équitable |

A, B et C peuvent explorer et coder en parallèle. Leurs mesures de performances sont sérialisées. D commence lorsqu’un créneau se libère et que la référence TypeScript optimisée a passé les contrôles de correction. Il ne retarde pas une livraison valide des gains TypeScript.

Seul le coordinateur modifie les documents communs, le CHANGELOG et les configurations partagées. Les agents remettent leurs résultats séparément ; ils ne changent pas le même fichier de tests ou le même rapport en parallèle.

## Étape 0 Figer le protocole

Le coordinateur vérifie l’état Git, les instructions du dépôt, les versions de Node, les outils Rust présents, les cibles WASM déjà installées et les dépendances disponibles localement. Il consigne le SHA de référence, l’environnement et les commandes dans `docs/performances-nuit/resultats.md`.

Créer les worktrees hors du checkout de travail principal, sous un emplacement autorisé. Chaque worktree possède ses propres sorties `dist-cli/`, `dist/` et `target/`. Ne pas partager les dossiers de build modifiables entre agents. Ne pas déplacer ni effacer les dossiers locaux non suivis `.claude/`, `.github/agents/` et `.github/skills/`.

Utiliser un dossier temporaire privé par campagne de mesure. Le nettoyage reste limité aux fichiers de cette campagne. Les textes synthétiques et les tables de correspondance ne vont pas dans les rapports ou les journaux ; ne conserver dans Git que les générateurs, les tests synthétiques autorisés et les résultats agrégés.

Les mesures réelles de référence sont exécutées après correction du banc, avec le code moteur inchangé. Le même banc corrigé doit pouvoir mesurer les deux versions sans changer la génération, le chronométrage ou les options entre elles.

## Étape 1 Corriger les mesures de cardinalité

L’agent A remplace le dénominateur supposé `indices × 3` par des mesures définies explicitement : valeurs générées, valeurs détectées et clés normalisées réellement distinctes par type. Compter notamment DATE, USERNAME, EMAIL, IP_ADDRESS, PERSON, ORGANIZATION et LOCATION lorsqu’ils apparaissent. La clé doit suivre la même normalisation que la session de la version mesurée, y compris les IPv6 canoniques. Pour les noms, distinguer formes normalisées et entités résolues : plusieurs formes peuvent rejoindre une seule entité, et leur nombre ne représente pas le nombre d’entrées retenues par la session.

Le comptage exact est réalisé dans un passage distinct, hors chronométrage et hors mesure mémoire du processus CLI. Des ensembles supplémentaires créés pour compter les clés fausseraient la mémoire de la session s’ils étaient ajoutés au processus mesuré. Indiquer clairement quelles cardinalités sont mesurées et lesquelles sont seulement celles du générateur. Si un comptage exact est trop coûteux, ne pas afficher une valeur estimée comme exacte.

Ajouter au rapport les données numériques non formatées, les unités, la version de format du rapport, le SHA Git et l’état propre/modifié du checkout, les paramètres, les codes de sortie et les durées brutes de chaque répétition. Conserver les tableaux lisibles existants si possible. `--repeat` ne répète actuellement pas toutes les grandes mesures : documenter ou corriger cette distinction, sans compter une seule exécution comme trois passages.

Séparer les cas mémoire suivants : dates fixes avec identité variable ; dates variables avec identité fixe ; les deux variables. Mesurer l’empreinte par cardinalité et par type, à charge contrôlée. Les pics RSS de deux processus différents ne sont pas une mesure exacte des octets occupés par leurs tables.

Le rapport qualité distingue les téléphones FR/CH couverts des numéros britanniques hors périmètre, sans masquer les valeurs non remplacées. Il conserve séparément la limite des noms sans NER. Une recherche de chaîne entière ne suffit pas à exclure une fuite partielle : les tests de régression doivent couvrir les fragments et les remplacements tronqués.

**Acceptation :** cas synthétiques aux cardinalités connues, avec répétitions, horodatages variables et deux écritures d’une IPv6 ; test de non-contamination des mesures ; tests du nettoyage du dossier parent toujours verts ; résultats numériques exploitables sans analyser des chaînes françaises formatées.

## Étape 2 Compacter la session de clean

L’agent B commence par les types à correspondance exacte : conserver une clé normalisée et un numéro, puis reconstruire l’objet renvoyé quand c’est nécessaire. Une autre représentation est acceptable si la mesure montre un meilleur résultat. Le rapprochement des personnes, organisations et lieux reste confié au moteur existant.

Préserver les compteurs par type, le format des repères, leur ordre d’attribution et la stabilité des identifiants. Préserver la casse des logins, la normalisation des courriels et des IBAN, les IPv6 canoniques et les dates selon leur normalisation actuelle. Deux dates écrites différemment ne sont pas fusionnées par une nouvelle interprétation temporelle. Les secrets restent masqués et ne reçoivent pas de repère.

Les dates doivent conserver des repères stables : ne pas borner la mémoire en oubliant des correspondances ni en recyclant des numéros. Les clés et objets de session restent uniquement en mémoire. Aucun changement de `src/core/types`, du format des exports ou de la session du navigateur.

**Acceptation :** sorties CLI identiques octet pour octet à la référence pour `wash`, `tidy` et `clean` ; tests des répétitions et de l’entrelacement des types, des variantes d’IPv6 et des compteurs au-delà de 999 ; régressions login/personne toujours vertes. Objectif de mesure proposé : au moins 30 % de réduction du pic RSS sur le cas à nombreuses dates distinctes, sans régression de durée supérieure à 5 % hors bruit. Ces chiffres sont des objectifs de décision, pas des gains promis.

## Étape 3 Réduire le travail du moteur TypeScript

L’agent C produit deux changements indépendants, pour mesurer leurs effets séparément.

### Préfiltres des règles

Calculer des propriétés simples du texte une fois, puis écarter un détecteur seulement lorsqu’une condition nécessaire est absente. Exemples à démontrer : `@` pour un courriel, `:` pour une IPv6, préfixes des familles de secrets. Appliquer le filtre à la même vue du texte que le détecteur, notamment pour les paramètres d’URL décodés et la variante des courriels.

Ne pas désactiver les packs pays, abaisser les seuils, limiter les catégories ou ignorer le reste d’une ligne après un horodatage reconnu pour obtenir un meilleur débit. Ne pas changer le format JSON des packs ou les contrats publics pour transporter les filtres. En cas de doute sur la validité d’un filtre, exécuter le détecteur.

### Normalisation et dictionnaires

Préparer une fois par analyse et par mode compatible le texte normalisé, sa table de positions et ses mots, plutôt que les recalculer pour chaque dictionnaire. Le contenu dérivé du texte reste limité à cette analyse, sans cache global. Préparer également les informations fixes de contexte à la création de l’analyseur si le profil confirme leur coût.

Préserver les variantes de casse, accents, ligatures, marques combinantes, écritures non latines, emojis, paires de substitution et intervalles UTF-16. Préserver la concurrence entre analyses, l’annulation et les frontières du moteur pur TypeScript. Les primitives internes peuvent évoluer ; les types publics et l’API du moteur restent inchangés.

**Acceptation :** parité différentielle des résultats complets (`detections`, `discarded`, scores, explications, avertissements) et des textes transformés sur les packs, corpus et générateurs synthétiques. Couvrir les URLs encodées et les corrections manuelles. Les contrôles ReDoS restent actifs. Objectif : réduction reproductible d’au moins 15 % du temps d’analyse sur les logs, sans régression supérieure à 5 % sur les courriels et les lignes longues. Un changement sans gain démontré reste expérimental.

## Étape 4 Comparer un prototype Rust

L’agent D crée une expérience sous `tools/perf-rust/`, sans l’importer depuis l’application, le moteur ou le CLI de production. Commencer par une opération coûteuse et bornée, par exemple la reconnaissance d’un sous-ensemble déclaré d’horodatages. Les 149 motifs du dépôt, dont 146 avec lookbehind dans le comptage initial, ne sont pas directement transposables avec la bibliothèque Rust `regex` standard de l’écosystème. Ne pas engager la réécriture complète des packs pendant cette nuit.

Comparer trois références distinctes : le produit TypeScript initial et optimisé de bout en bout ; l’opération TypeScript isolée et son équivalent Rust sur exactement le même périmètre ; si la chaîne WASM est disponible, cette même opération via la frontière JavaScript/WASM, conversions et transferts compris. Un prototype sur quelques formats ne représente pas les performances d’un moteur complet à 149 règles.

Prévoir une implémentation TypeScript du même algorithme lorsque Rust introduit un nouvel algorithme : cela distingue le gain du langage de celui de la méthode. Compiler Rust en mode `--release --offline`, avec les dépendances disponibles localement. Noter versions, options, dépendances et limites de parité. Les intervalles exposés restent en UTF-16, avec tests d’emojis et d’accents précédant une date. Mesurer les petits et grands lots, le démarrage et le RSS. Les repères du produit ne changent pas.

Utiliser les outils et bibliothèques déjà disponibles. Ne pas installer silencieusement une toolchain, une cible WASM, un moteur de regex ou des paquets manquants. Si un prérequis nécessite une autorisation indisponible pendant la nuit, livrer le prototype source réalisable et décrire précisément ce qui n’a pas pu être mesuré ; les autres lots continuent.

**Acceptation expérimentale :** parité exacte sur le sous-ensemble déclaré, comparaison au TypeScript optimisé et coûts de frontière inclus quand ils existent. Un gain de ×2 sur un parcours complet représentatif serait un motif pour envisager un portage ; un gain de ×2 sur un noyau isolé reste une observation locale. Aucun résultat n’autorise automatiquement une migration de production.

## Campagne de mesure

Les agents peuvent lire, coder et relire simultanément. Le coordinateur réserve un créneau exclusif pour chaque benchmark CPU, test de charge ou mesure mémoire. Ne pas mesurer pendant un build, une compilation Rust, une suite de tests ou un autre benchmark exécuté par l’équipe. Si une charge extérieure persiste, la consigner et éviter les conclusions sur de petits écarts.

| Campagne | Protocole minimal |
|---|---|
| Itération locale | Tests ciblés, puis cas synthétique court ; `--quick` vérifie le fonctionnement, pas le gain final. |
| Comparaison par changement | Même machine et données, avant/après alternés, au moins trois passages sur 10 Mo et 100 Mo ; médiane et dispersion. |
| Validation finale | 300 Mo au moins une fois par version pour `wash` et `clean`, avec RSS et code de sortie ; ce passage unique vérifie l’échelle, pas une petite différence de vitesse. |
| Courriels et lignes longues | Vérifier latence, mémoire et sortie sur les mêmes données, avec et sans accents et emojis. |
| Cardinalités | Comptages exacts dans un passage séparé ; temps et mémoire du comptage exclus du résultat CLI. |
| Rust | Même périmètre et même sortie, release, initialisation distinguée du traitement et coût des transferts mesuré. |

Les gains de plusieurs optimisations ne s’additionnent pas. Mesurer référence, chaque changement séparé, puis combinaison intégrée. Réduire les grandes répétitions si le temps manque, en déclarant le protocole réellement exécuté plutôt qu’en inventant une médiane.

## Calendrier et restitution

Pour une exécution la nuit du 1er au 2 décembre 2026, viser une restitution avant **07 h 00 Europe/Zurich le 2 décembre**, soit **06 h 00 UTC**. Cette échéance reste valable si le lancement a lieu après minuit mais avant 07 h 00 le 2 décembre. Le coordinateur lit l’heure au démarrage et ajuste l’ambition au temps restant. Si cette consigne est réutilisée après cette échéance, fixer 07 h 00 Europe/Zurich le lendemain du lancement et inscrire l’échéance calculée dans le journal de mission.

| Moment indicatif depuis le lancement | Travail |
|---|---|
| 0 à 20 minutes | Référence, worktrees, protocole, attribution des fichiers et vérification des prérequis. |
| 20 minutes à 2 h 30 | A, B et C réalisent leurs lots ; mesures dans des créneaux réservés. |
| 2 h 30 à 4 h 30 | Revue et intégration des gains TypeScript, contrôle de parité ; D démarre sur une référence validée. |
| Jusqu’à 45 minutes avant l’échéance | Comparaisons finales et expérience Rust, selon le temps disponible. |
| Dernières 45 minutes | Aucun nouveau chantier ; contrôles finaux, commits, PR en brouillon et synthèse. |

Terminer plus tôt si tous les livrables sont prêts. Un prérequis manquant pour Rust ne bloque pas la livraison des améliorations TypeScript. Une optimisation qui échoue à la parité est isolée et décrite, sans être intégrée à la proposition de production.

Mettre à jour le rapport à chaque jalon avec branches, commits, tâches terminées ou en cours et prochaine action, pour permettre une reprise après interruption. La restitution dans `docs/performances-nuit/resultats.md` contient : SHA initial et final, changements retenus et écartés, commandes, nombres de tests réussis/échoués/sautés, résultats bruts et agrégés, limites de mesure, état de la CI et recommandation motivée sur Rust. Les résultats JSON et profils volumineux restent dans un dossier de résultats identifié ; le rapport inclut leurs chemins et empreintes. Les rapports Git ne contiennent aucun texte traité ni correspondance.

## Contrôles de livraison

Lire et respecter `AGENTS.md`, `CONTRIBUTING.md`, `ARCHITECTURE.md` et les ADR applicables. Exécuter `npm run lint`, `npm run typecheck`, `npm test`, `npm run build:cli` et `npm run build` sur la branche intégrée. Exécuter les e2e si réseau, stockage, workers, CSP ou chemin de confidentialité sont concernés ; consigner les tests sautés ou impossibles. Un prototype Rust passe aussi `cargo fmt --check` et `cargo test --offline` lorsque sa toolchain est disponible.

Si le lint du checkout principal rencontre les outils locaux non suivis, le signaler et effectuer le contrôle normal dans le worktree propre ; ne pas changer les exclusions pour obtenir artificiellement un succès. Ne pas modifier les workflows, le ruleset ou `SECURITY.md`. Ne pas ajouter de dépendance à l’exécution du produit ni toucher `src/core/types` : isoler le lot concerné si cela devient nécessaire, et continuer les autres.

Commits en français, branches dédiées, pas de push sur `main`, pas de force push, pas de fusion, d’étiquette ou de publication de version. Les changements visibles ont une entrée dans « Non publié » du CHANGELOG. La PR en brouillon suit le modèle du dépôt et décrit ce qui est fait, non fait, décidé et encore ouvert.
