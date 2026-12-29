# ADR 0006 — Noms par les majuscules quand le NER est absent

- **Statut** : Accepté le 2026-12-03 (accord du mainteneur pour le changement de contrat, R11)
- **Complète** : #37 (issu de #35)

## Contexte

Sans modèle, Lessive ne trouvait qu'environ 57 % des personnes du corpus d'évaluation, par ses listes de
prénoms et de noms et par les formules comme « M. Dupont ». Un prénom et un nom ne sont réunis que si
**les deux** figurent dans les listes : « Hélène Sträuli » ou « Daniel Hughes » restaient en clair parce
que le nom manque, alors que la majuscule les signale. Les listes couvrent mal les noms d'origine arabe,
balkanique, africaine ou asiatique.

Un motif de pack ne suffit pas : il faut une liste de mots à exclure, des particules, la position en
début de phrase, et ne s'exécuter que sans NER. Un dictionnaire non plus. C'est une nouvelle forme de
règle, donc un changement de contrat de `src/core/types` (R11).

## Décision

1. **Nouvelle variante de `Rule` : `CapitalizedRule`** (`kind: "capitalized"`, `src/core/types/rules.ts`),
   avec quatre listes de mots, en données JSON (R8) : `stopwords` (mots outils, jours, mois, formules,
   titres), `particles` (« de », « van », « von der »), `notAfter` (déterminants et têtes de noms
   d'institutions : « la Banque Cantonale », « Office Fédéral ») et `notBefore` (formes juridiques :
   « Alpimex SA »). `entityType` y est restreint à `PERSON`, dans le type comme dans le schéma : un
   autre type ferait entrer la règle dans des passes propres à ce type (la seconde passe URL de
   l'analyseur la rappelait même quand le NER avait répondu), et l'analyseur l'exclut aussi de cette
   passe par précaution. Les champs communs (`score`, `languages`, `context`, `enabled`) gardent leur sens.
   L'interface `Recognizer`, `Detection` et `DetectionSource` ne changent pas : les détections ont
   `source: "pattern"` et l'identifiant de leur règle. Aucun autre contrat n'est modifié.
2. **Détecteur `CapitalizedRecognizer`** (`src/core/recognizers/`) : suites d'au moins deux mots à
   majuscule sur une même ligne, séparés par des espaces (deux au plus, insécables compris), particules
   admises seulement après un premier mot (« Charles de Gaulle », mais pas « Joaquim Ferreira de
   Lausanne »). Score de base `s` de la règle ; `s − 0,1` en début de phrase ou de ligne ; `s − 0,25` pour
   une suite entièrement en capitales. Un mot seul n'est jamais proposé. Comparaison sans casse, accents
   gardés (« à » n'est pas l'article anglais « a »).
3. **Seulement sans réponse du NER.** L'analyseur n'exécute ces règles que si aucun `NerEngine` n'est
   fourni, ou si celui-ci échoue pendant l'analyse. Elles suppléent le modèle, elles ne s'y ajoutent
   jamais. Ce repli est celui de l'analyseur ; chaque adaptateur décide de ce qu'il fait d'un échec :
   - **application web** : un modèle absent ou en échec donne une analyse par les règles seules, avec
     un avertissement ; les noms par les majuscules en font partie. Après un premier succès du modèle,
     sa perte signalée par le worker arrête toutefois la sortie, jusqu'au rechargement du modèle ou au
     choix explicite des règles seules (ADR 0003) ;
   - **CLI sans `--ner`** : règles seules, noms par les majuscules compris, avec l'avertissement
     habituel sur la sortie d'erreur ;
   - **CLI avec `--ner`** : le modèle a été demandé explicitement, donc il n'y a **pas de repli**. Un
     échec de chargement arrête le CLI avant toute lecture de l'entrée ; un échec de reconnaissance
     sur une ligne l'arrête avant d'écrire cette ligne (`NER_FAILED`, code de sortie 1), même si
     l'analyseur a déjà calculé les noms par les majuscules pour elle. Une sortie qui ne serait
     passée que par les règles, sans que l'utilisateur le sache, n'est jamais produite.
4. **Corroboration** (`analyzer/corroborate-capitalized.ts`) : une suite d'au moins deux mots qui
   contient une détection de personne plus courte venue d'une autre règle (prénom, nom, titre) gagne
   +0,15. Avec `s` = 0,45 et le seuil par défaut de 0,5, une suite est retenue si elle contient un prénom
   ou un nom connu (0,6 ; 0,5 en début de phrase). Sinon elle reste **proposée sous le seuil**, visible
   parmi les détections écartées. Le contexte habituel (+0,35, « Bonjour », « M. ») s'applique aussi.
5. **Pas de fusion ni de propagation.** Ces détections n'entrent pas dans la fusion des noms adjacents
   (plus longues, elles y masqueraient la réunion prénom + nom des dictionnaires, mieux notée) et ne
   servent pas de source à la propagation des noms : une suite trop longue (« Romain Vuilleumier HTTP »
   dans un journal) ferait sinon rechercher « HTTP » partout.
6. **Règle `lang-fr-en/noms-majuscules`, livrée active** (`"enabled": true`). L'activation par défaut se
   bascule par ce seul champ, sans autre changement (les tests suivent sa valeur) ; elle reste à
   confirmer par le mainteneur au vu des deux mesures ci-dessous. Désactivée, la règle reste
   proposée dans les réglages avancés de l'application.

## Mesures

`scripts/eval/evaluate.ts --sans-ner`, avec et sans `--disable lang-fr-en/noms-majuscules`
([evaluation-ner.md](../evaluation-ner.md#noms-par-les-majuscules-sans-ner-37--3-décembre-2026)). Sur les
313 phrases historiques, rappel PERSON (recouvrement) de 0,592 à 0,640 en français et de 0,548 à 0,675
en anglais, sans faux positif supplémentaire (le seul faux positif français, « Maurice » dans
« Saint-Maurice », devient « Saint-Maurice »). Sur 48 phrases nouvelles (catégorie `caps` : Excel, Teams,
Conseil, Suisse, titres en casse de titre, sigles, noms d'origines peu couvertes), aucun faux positif
nouveau et 3 noms de plus trouvés. La corroboration a été ajoutée **après** avoir vu, sur ces phrases, le
bruit d'une première version sans elle (titres comme « Conditions Générales », « Visual Studio Code ») :
elles ne sont donc plus une mesure à l'aveugle. Contrôle sur les sept textes de `docs/exemples/`, non
utilisés pour le réglage : 6 noms complets gagnés, 1 organisation prise pour une personne (« Atelier
Numérique Léman »).

**Évaluation indépendante du réglage** (demandée à la relecture) : 26 phrases par langue écrites après
le réglage (`corpus/orgs-prenoms-*.jsonl`), avec 13 organisations et 5 produits dont le nom contient un
prénom des listes, et 9 personnes témoins. Les témoins trouvés passent de 3 sur 18 à 18 sur 18, mais
25 organisations ou produits sur 36 sont pris pour des personnes (aucun avant) ; précision PERSON de
1,000 à 0,42 sur ce jeu volontairement défavorable. Le détecteur ne distingue pas « Camille Édition »
de « Camille Ravenel ».

## Conséquences

- Le schéma des packs accepte `kind: "capitalized"` ; un moteur antérieur refuse un pack qui l'utilise.
  Le manifeste de `lang-fr-en` passe en 0.3.0. Son `engineVersion` reste 0.1.0 : packs et moteur sont
  livrés ensemble ; à relever lors de la prochaine version si des packs sont distribués séparément.
- Sans modèle, des noms rares sont retenus ou proposés sous le seuil, avec une explication (« suite de
  2 mots à majuscule, heuristique sans NER », « contient un prénom ou un nom déjà reconnu »).
- Le bruit reste possible : une organisation ou un produit en plusieurs mots contenant un prénom ou un
  nom des listes (« Atelier Numérique Léman »), et des suites sans nom connu parmi les écartées. La règle
  se désactive dans les réglages avancés (pack `lang-fr-en`).
- Les noms en minuscules, les prénoms seuls et les noms rares sans aucun mot des listes ne sont pas
  retenus : l'avertissement « sans modèle » reste nécessaire.

## Options écartées

- **Motif dans un pack** : ni position dans la phrase, ni liste de mots exclus lisible, ni condition sur
  le NER ; et l'expression serait difficile à garder sûre (contrôle ReDoS).
- **Retenir toute suite de deux mots hors début de phrase (score 0,55, sans corroboration)** : gain
  moindre sur le corpus historique (rappel 0,616 en français, 0,635 en anglais) et 5 faux positifs de plus
  en français, 4 en anglais, sur les 24 phrases `caps` de chaque langue (titres et noms de produits).
- **Proposer les mots seuls** (sous le seuil, ou au-dessus avec un mot de contexte) : lieux et marques
  très nombreux parmi les écartées (une trentaine dans le journal nginx d'exemple), et « Arrivée » retenu
  près de « Mme ».
- **Liste de mots courants** pour écarter les titres en casse de titre : donnée tierce volumineuse
  (licence, NOTICE) pour un gain que la corroboration apporte déjà.
- **Nouvelle valeur de `DetectionSource`** (`heuristic`) : élargirait un contrat de plus, visible dans
  l'interface et les exports, sans besoin ; l'identifiant de règle et l'explication suffisent.
