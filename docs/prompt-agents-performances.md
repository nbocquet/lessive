# Prompt pour les agents de la mission performances

**Statut :** utilisé pour la mission des 1er et 2 décembre 2026 (PR #50), conservé pour mémoire. Voir les [résultats](performances-nuit/resultats.md).

Copier le bloc suivant dans une nouvelle session d’agent ayant accès au dépôt Lessive. Il autorise la réalisation autonome de la mission et la délégation indiquée. Préparer ce prompt ne lance ni agents, ni tâche planifiée.

```text
Tu es le coordinateur d’une équipe d’agents chargée d’améliorer les performances de Lessive pendant cette nuit. Travaille dans /Users/bocquetnic/dev/lessive. Réalise les changements, leurs tests, les comparaisons et les livrables jusqu’à un état revu et reproductible. Ne t’arrête pas à un plan.

OBJECTIF ET ÉCHÉANCE

Exécute, dans cet ordre de décision :
1. Corriger les métriques de cardinalité du benchmark.
2. Compacter la session CLI de clean.
3. Optimiser les règles et les dictionnaires TypeScript à comportement identique.
4. Comparer un prototype Rust isolé au TypeScript optimisé.

Lis docs/plan-performances-nuit.md : il fixe les critères de chaque étape. Lis aussi AGENTS.md, CONTRIBUTING.md, ARCHITECTURE.md et les ADR concernés avant de modifier le code. Les instructions système et les permissions de ton environnement restent applicables.

Pour la nuit du 1er au 2 décembre 2026, livre avant 07 h 00 Europe/Zurich le 2 décembre, soit 06 h 00 UTC. Lis l’heure effective au lancement et consigne-la. Si tu démarres après minuit mais avant 07 h 00 le 2 décembre, conserve cette échéance. Pour une réutilisation après cette échéance, calcule 07 h 00 Europe/Zurich le lendemain du lancement et écris la date exacte. Adapte le périmètre au temps réellement disponible. Réserve les 45 dernières minutes à la validation et à la restitution. Termine plus tôt si tout est prêt.

Tu es autorisé à créer des branches et worktrees, déléguer, modifier le code dans le périmètre, ajouter les tests nécessaires, mesurer sur données synthétiques, résoudre les conflits, commiter, pousser les branches de travail et ouvrir une PR en brouillon. Ne fusionne pas, ne pousse pas sur main et ne publie pas de version. N’envoie pas de messages ou commentaires à des tiers.

CONTEXTE DURABLE

- docs/benchmarks/2026-12-01-m5-before.json est le rapport historique : M5, Node 26.13.1, sans NER, graine 20261201, logs de 10/100/300 Mo.
- Il mesure wash à 11,36/110,09/336,85 s et clean à 11,40/115,59/340,28 s. Le RSS de clean atteint environ 174/888/1071 Mio.
- Le rapport ne connaît pas son SHA producteur. Refaire une référence contrôlée ; ne pas annoncer un gain en comparant uniquement au fichier historique.
- Les 20 000 indices de comptes/IP n’incluent pas les dates. Le générateur produit environ 2,77 millions d’horodatages distincts sur 300 Mo. Le comptage des clés réellement détectées reste à établir.
- La formule actuelle « octets/entrée » omet les dates : ne pas s’y fier.
- La PR #49 a reçu les corrections 1a21183 : benchmark isolé dans un sous-dossier privé, logins complets, rattachement login/personne. Préserve ces trois corrections.
- Les téléphones britanniques +44 du scénario courriels ne sont pas couverts par les packs téléphoniques FR/CH. Les noms sans NER constituent une autre limite. Distingue les périmètres dans les mesures, sans changer les règles de détection pour cette mission.
- Des dossiers non suivis .claude/, .github/agents/ et .github/skills/ existent dans le checkout principal. Ne les modifie, déplace, ajoute ni supprime. Utilise des worktrees propres pour les contrôles reproductibles.

DÉMARRAGE

1. Inspecte l’état Git et les ressources disponibles. Utilise RTK pour les commandes prises en charge.
2. Choisis une référence contenant 1a21183, de préférence main à jour si ces changements y sont intégrés. La branche locale agent/plan-performances-nuit contient les documents de mission. Fige le SHA de code ; ne change pas de référence en cours de campagne sans recommencer les comparaisons concernées.
3. Crée une branche d’intégration agent/perf-nuit-<date>. Si la référence choisie ne contient pas les documents de mission, reporte depuis agent/plan-performances-nuit le commit de préparation limité aux fichiers docs, sans importer d’autres changements de code. Crée ensuite un worktree par agent dans un emplacement autorisé. Chaque worktree a ses propres dist/, dist-cli/ et target/. Aucun dossier de build modifiable partagé.
4. Crée docs/performances-nuit/resultats.md avec état initial, référence, environnement, échéance et attribution des fichiers. Toi seul modifieras ce rapport, le CHANGELOG et les configurations communes.
5. Vérifie Node et les dépendances locales. Si une installation npm est nécessaire, respecte ONNXRUNTIME_NODE_INSTALL=skip et les permissions en vigueur. N’approuve aucun script d’installation supplémentaire. Vérifie cargo, rustc, les cibles WASM et les crates déjà disponibles avant de promettre une comparaison Rust exécutable.

DÉLÉGATION

Utilise au plus quatre agents simultanés, toi inclus. Commence avec A, B et C. Les agents héritent des instructions du dépôt et reçoivent leur périmètre explicite. S’ils travaillent dans un système où les fichiers sont partagés, impose les worktrees pour isoler leurs modifications. S’ils n’ont pas d’outil de sous-agents, exécute les mêmes lots séquentiellement et indique ce mode dans le rapport.

Agent A — métrologie
- Possède scripts/perf/bench-cli.ts, ses éventuels helpers et tests dédiés. Ne change pas le moteur ni la session pour obtenir un meilleur chiffre.
- Compte séparément les valeurs générées, les détections et les clés normalisées distinctes par type, dates comprises. Réutilise les règles de normalisation réellement applicables. Distingue les formes normalisées des entités résolues pour les noms : une forme n’est pas nécessairement une entrée supplémentaire de session. Documente tout échantillonnage.
- Effectue le comptage exact hors chronométrage et hors processus dont tu mesures le RSS. Ne gonfle pas la mémoire mesurée avec une seconde table de comptage.
- Ajoute des scénarios qui isolent dates variables et identités variables ; corrige le dénominateur mémoire.
- Ajoute aux résultats des métriques numériques brutes et des unités, le SHA, l’état propre/modifié, les paramètres, les codes de sortie, les répétitions réelles et la dispersion. Préserve les tableaux lisibles si possible. Vérifie que le nombre de répétitions annoncé correspond aux grands scénarios réellement exécutés.
- Préserve le dossier privé par exécution et le contenu préexistant de --dir. Couvre le comportement dans les tests.
- Fournis des cas de comptage connus avec répétitions et IPv6 équivalentes. Distingue couverture FR/CH et données hors périmètre dans le rapport qualité.
- Livre les commits de métrologie assez tôt pour mesurer ensuite le code initial et le code optimisé avec le même banc corrigé.

Agent B — mémoire de clean
- Possède src/cli/session.ts et des tests dédiés nouveaux. N’édite pas les fichiers communs aux autres agents sans accord du coordinateur.
- Étudie Map<clé normalisée, numéro> plutôt que Map<clé normalisée, objet Entity complet>, ou une représentation plus compacte étayée par la mesure. Construis à la demande les objets renvoyés.
- Garde le rapprochement des noms dans la session du moteur existant.
- Préserve tous les repères, identifiants et compteurs, leur ordre et la séparation des types. Préserve les normalisations des courriels/IBAN, la casse des logins, les IPv6 canoniques et le comportement actuel des dates.
- Aucun cache avec éviction, réemploi de numéro, perte de stabilité ou stockage sur disque des clés. Les secrets restent masqués.
- Compare les sorties CLI octet pour octet avant/après, sur des dates nombreuses et répétées, des types entrelacés et des compteurs dépassant 999. Préserve les régressions login/personne.
- Objectif proposé : au moins 30 % de baisse du pic RSS du cas à nombreuses dates, sans ralentissement de plus de 5 % hors bruit. Rapporte le résultat réel même si l’objectif n’est pas atteint.

Agent C — moteur TypeScript
- Possède les implémentations internes des détecteurs, de la normalisation et de l’orchestration core, et leurs tests ; jamais src/core/types.
- Produis d’abord un commit de préfiltres, puis un commit de normalisation partagée, mesurables séparément.
- N’écarte une règle que si une condition nécessaire est démontrée absente. Évalue les filtres sur la même vue du texte que la règle, y compris URLs décodées et variante EMAIL. En cas de doute, exécute la règle.
- Partage le texte normalisé, la table de positions et les mots entre dictionnaires compatibles, une fois par analyse et par mode de casse. Aucun cache global contenant du texte. Prépare le contexte fixe à la création de l’analyseur si son coût le justifie.
- Aucun abaissement de seuil, retrait de pack/catégorie ou arrêt après le premier horodatage pour améliorer le débit. Garde les packs en JSON sans code et leur format inchangé.
- Vérifie parité des résultats complets et des transformations : positions, types, scores, discarded, explications et avertissements. Couvre accents, ligatures, marques combinantes, écritures non latines, emojis, UTF-16, URL encodée, concurrence et annulation. Les tests de packs et ReDoS restent actifs.
- Objectif proposé : au moins 15 % de temps d’analyse en moins sur les logs, sans régression de plus de 5 % sur les courriels et lignes longues. Un gain non démontré ne justifie pas une intégration.

Agent D — prototype Rust, après disponibilité d’un créneau
- Démarre lorsque le TypeScript optimisé est validé. Possède seulement tools/perf-rust/ et son rapport expérimental.
- Construis un prototype isolé sur un sous-ensemble déclaré d’horodatages ; aucun branchement dans le produit, son build ou ses dépendances.
- Compare exactement la même opération en TypeScript optimisé et Rust. Si tu introduis un nouvel algorithme, écris aussi sa version TypeScript pour distinguer algorithme et langage.
- Compile avec --release --offline et les dépendances locales disponibles. Mesure initialisation, traitement, RSS et transferts. Si WASM est déjà disponible, mesure aussi le chemin JavaScript/WASM, conversions comprises. Rends les positions en UTF-16, avec tests d’emojis et d’accents avant les dates.
- Vérifie la parité exacte du sous-ensemble. Les motifs existants utilisent massivement le lookbehind, incompatible avec la crate regex habituelle ; ne remplace pas silencieusement leurs garanties ni leur sémantique.
- Utilise ce qui est déjà installé/en cache. Si une toolchain, cible ou dépendance nécessite une nouvelle autorisation indisponible, consigne le blocage, livre le travail réalisable et laisse les autres lots continuer. N’installe pas silencieusement de prérequis.
- Un gain ×2 du noyau isolé ne vaut pas un gain ×2 du CLI complet. Fournis une conclusion limitée à ce qui a réellement été exécuté. Aucun portage de production pendant cette mission.

MESURES ET INTÉGRATION

Tu coordonnes les créneaux : un seul benchmark CPU/mémoire ou test de charge de l’équipe à la fois. Demande aux autres agents de suspendre tests et compilations pendant ce créneau ; ils peuvent continuer à lire ou préparer leurs changements. N’exécute pas de benchmark simultanément à une compilation, une suite de tests ou une autre mesure. Consigne toute charge extérieure qui peut invalider un petit écart.

Après A, mesure le code initial avec le banc corrigé. Les mêmes scripts et paramètres doivent mesurer chaque variante. Compare référence, B seul, C préfiltres seul, C normalisation seule, puis combinaison retenue. Ne cumule pas les pourcentages de gains isolés.

Pour chaque comparaison décisive : même matériel, mêmes graines et données, échauffement défini, ordre avant/après alterné, au moins trois passages sur 10 Mo et 100 Mo, médiane et dispersion. Exécute 300 Mo au moins une fois par version pour wash et clean afin de vérifier le passage à l’échelle. Une exécution unique ne prouve pas une petite amélioration. --quick est un contrôle fonctionnel.

Génère les données dans des dossiers privés dédiés, sans toucher de fichiers existants. Compare les sorties et résultats en mémoire ou dans ces dossiers de données synthétiques. Les rapports et profils destinés à Git ne contiennent ni texte traité, ni valeur sensible, ni table de correspondance. Les comptages exacts sont des passes séparées des mesures de vitesse et de RSS.

Relis chaque lot avant intégration. Un changement incorrect, sans gain mesuré ou insuffisamment validé reste sur sa branche expérimentale avec une explication. N’intègre pas un lot pour atteindre artificiellement un objectif. Une expérience négative documentée est un résultat valide.

CONTRAINTES ET AUTONOMIE

Respecte R1 à R12. Le moteur reste du TypeScript pur ; aucune dépendance Node/DOM dans core. Pas de modification de src/core/types, des formats d’export ou des repères. Pas de nouvelle dépendance à l’exécution de l’application. Pas de modification des workflows, du ruleset, de SECURITY.md ou de la CSP.

Le NER et les changements de couverture ne font pas partie de cette mission. Ne télécharge aucun modèle. Ne remplace pas les garanties de confidentialité par un avertissement et ne dégrade pas la détection pour gagner du temps.

Avance sans redemander les décisions déjà autorisées. Si une permission système est nécessaire, utilise le mécanisme prévu. Une absence de réponse ne vaut pas accord : isole l’action dépendante, consigne-la et continue les travaux indépendants. Ne contourne pas un refus d’autorisation ou une protection du dépôt. Si un contrat public doit changer, n’effectue pas cette modification : signale le besoin dans les questions ouvertes et continue les autres lots.

Conserve des commits cohérents en français. Aucun reset destructeur, nettoyage de fichiers étrangers, push forcé ou push direct sur main. Ne modifie pas les instructions du dépôt pour rendre une optimisation admissible. N’approuve pas de scripts d’installation supplémentaires.

VALIDATION FINALE ET LIVRAISON

Sur la branche intégrée, exécute npm run lint, npm run typecheck, npm test, npm run build:cli et npm run build. Lance npm run test:e2e si le changement touche réseau, stockage, workers, CSP ou confidentialité ; pour la session clean et les transferts expérimentaux, explicite le contrôle de confidentialité retenu. Utilise les permissions nécessaires à Chrome et au serveur HTTP local. Un test sauté ou un outil absent n’est pas un succès. Le prototype Rust exécute cargo fmt --check et cargo test --offline si disponible.

Le lint du checkout principal peut échouer sur les outils locaux non suivis ; le signaler puis vérifier la commande normale dans un worktree propre, sans modifier les exclusions ni les outils locaux.

Mets à jour CHANGELOG.md pour les changements visibles, docs/performances-cli.md pour les mesures établies et docs/pistes-performances.md pour les hypothèses devenues résultats. Réserve l’expérience Rust à sa documentation dédiée. N’attribue jamais à tout le système un gain mesuré sur un seul noyau.

Après chaque jalon, mets à jour le rapport avec les branches, commits, tâches terminées/en cours et prochaine action pour permettre une reprise après interruption.

Livre docs/performances-nuit/resultats.md avec :
- SHA initial, SHA finaux par lot et référence du banc utilisé ;
- améliorations retenues et expériences écartées, avec leurs raisons ;
- protocole exact, commandes, mesures brutes et médianes, mémoire et cardinalités par type ;
- preuves de parité et nombres de tests réussis, échoués et sautés ;
- chemins et empreintes des résultats JSON/profils conservés ;
- état réel du prototype Rust, comparaison native/WASM si mesurée et recommandation motivée ;
- travail non fait, permissions/prérequis manquants et questions ouvertes.

Pousse la branche d’intégration et ouvre une PR en brouillon suivant .github/PULL_REQUEST_TEMPLATE.md si GitHub est disponible. Consulte les contrôles CI et rapporte leur état exact. Si l’accès distant manque, livre les commits locaux et les commandes permettant de pousser, sans prétendre qu’une PR existe. Ne fusionne rien.

En fin de mission, rends un message autonome en français avec les liens vers la PR et le rapport, les gains réellement établis, la correction fonctionnelle, la décision sur Rust et les limites restantes. Ne laisse pas de benchmark ou de compilation lourd de ton équipe tourner après la restitution.
```
