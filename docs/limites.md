# Les limites de Lessive

Lessive est un outil d'aide, pas une garantie. Il **réduit le risque** de transmettre des données personnelles à un assistant IA ; il ne le supprime pas, et il **ne rend pas un texte anonyme**. Ce document dit, simplement, ce qu'il peut manquer, ce qu'il ne fait pas du tout, et ce que vous pouvez faire pour compenser.

La règle de base : **relisez toujours le texte transformé avant de l'envoyer**. L'étape « Vérification » de l'application sert à cela.

## 1. Un texte sans les noms peut rester reconnaissable

Remplacer les noms ne suffit pas toujours. Une fonction rare, un lieu et une date, pris ensemble, désignent parfois une seule personne : « la directrice de l'école de Meyrin, absente depuis le 3 mars » reste reconnaissable sans aucun nom. Lessive ne traite pas ce cas, qu'on appelle l'identification indirecte. C'est à vous de juger si ce que vous envoyez peut encore désigner quelqu'un, et de retirer ou de reformuler ces éléments.

Le mode Pseudonymisation conserve la structure du texte : les mêmes repères reviennent (`PERSONNE_001` partout où il y avait la même personne), ce qui permet à l'assistant de suivre l'histoire, et à vous de retrouver les noms ensuite. Le texte garde donc ses liens et son contexte. Ces liens aident l'assistant, mais peuvent aussi aider à identifier quelqu'un.

Le mode Masquage remplace chaque donnée par des astérisques de même longueur (ou par la catégorie, ou la supprime, si vous le choisissez) : la longueur d'un nom masqué reste visible. Il ne garde aucune correspondance : on ne peut pas remettre les vrais noms dans la réponse de l'assistant.

### Choisir les catégories à nettoyer

L’interface propose douze choix, tous cochés par défaut : identité (personnes et identifiants dérivés), dates, adresses postales, lieux, courriels, téléphones, organisations, adresses web, adresses IP, données bancaires (IBAN et cartes), identifiants administratifs (AVS, IDE, NIR, SIREN, SIRET) et secrets techniques.

Les catégories décochées restent lisibles. Le choix s’applique en Masquage et en Pseudonymisation, avant l’analyse ou dans le résultat. Modifier la sélection actualise l’aperçu sans relancer l’analyse et retire la validation : relisez le nouveau résultat avant de copier ou télécharger. Sans catégorie sélectionnée, aucun remplacement automatique n’est effectué ; les ajouts et corrections manuels par passage restent prioritaires. Une suppression manuelle (« laisser en clair ») reste également respectée.

Les packs, règles, seuils et le modèle des réglages avancés déterminent ce qui est détecté ; cocher une catégorie n’active pas une règle désactivée. Choisir un opérateur global pour un type ne réactive pas sa catégorie décochée. La sélection ne change ni les détections du moteur ni les correspondances déjà établies : les pseudonymes restent stables quand vous réactivez une catégorie. La sélection des catégories et les réglages avancés sont conservés lors d’un nouveau document. Au rechargement, les réglages de détection et les règles personnalisées sont remis par défaut ; le choix des catégories peut être conservé sur demande avec « Mémoriser ce choix sur cet appareil », et les fichiers du modèle restent dans leur cache local s'ils ont pu y être enregistrés. Les règles personnalisées se réimportent depuis [leur fichier JSON](regles-personnalisees.md).

**Mémoriser le choix.** Sur demande seulement, la case « Mémoriser ce choix sur cet appareil » enregistre dans ce navigateur la liste des catégories décochées, et rien d’autre : ni texte, ni détection, ni correspondance. Le choix revient alors à chaque visite ; le résumé des catégories affiche « choix enregistré » et le panneau rappelle combien de catégories restent lisibles. Sur un appareil partagé, la personne suivante hérite de ce choix : décochez la case pour l’effacer. Une catégorie ajoutée dans une version ultérieure est cochée d’office. Les réglages avancés ne sont jamais enregistrés ([ADR 0005](adr/0005-preferences-categories.md)).

**Adresses et lieux.** Les rues, cases postales, codes postaux et localités associés reconnus par les règles d’adresse sont regroupés dans « Adresses postales ». Une ville citée seule relève de « Lieux » ; les IPv4 et IPv6 de « Adresses IP ». Une adresse regroupée reste une unité entière : décocher « Lieux » ne laisse pas sa localité en clair si « Adresses postales » est coché. Inversement, décocher l’adresse la conserve entière, même si un fragment aurait pu être classé comme lieu ou personne. Un lieu reconnu seulement par le modèle, sans indice d’adresse reconnu par les règles, reste classé dans « Lieux » : relisez les adresses inhabituelles.

Ce choix concerne l’interface web ; les options du CLI restent celles décrites dans son aide.

## 2. Ce que Lessive peut manquer

Lessive cherche les données de deux façons : par des **règles** (la forme d'un courriel, d'un IBAN, d'un numéro AVS…) et par un **modèle de reconnaissance des noms**, à installer en un clic dans la version en ligne ou à charger depuis votre disque (voir [deploiement.md](deploiement.md)). Ni l'un ni l'autre ne trouve tout.

### Les noms de personnes, de lieux et d'organisations

Les chiffres ci-dessous viennent de [docs/evaluation-ner.md](evaluation-ner.md), mesurés avec le modèle multilingue DistilBERT ; le modèle fourni par la version en ligne (CamemBERT-NER) donne des résultats proches en français et un peu moins bons en anglais. Ils sont mesurés sur des textes **inventés**, écrits pour mettre le modèle en difficulté, en français et en anglais. Ils donnent un ordre de grandeur et ne prédisent pas ce qui se passera sur vos textes : sur un corpus de cette taille, quelques points d'écart ne sont pas significatifs.

- **Avec le modèle chargé**, environ **9 personnes sur 10** sont trouvées dans ces textes (rappel de 0,91 en français et en anglais ensemble). Environ 1 de ces détections sur 30 ne désigne pas une personne.
- **Sans le modèle**, Lessive retrouve environ **deux personnes sur trois** (rappel de 0,66 sur les mêmes textes, contre 0,57 avant l'ajout des noms par les majuscules ; 0,64 en français, 0,68 en anglais), par ses listes de prénoms et de noms, ses formules comme « M. Dupont » et les suites de mots à majuscule qui contiennent un prénom ou un nom des listes (« Hélène Sträuli », « Daniel Hughes »). Il ne trouve **aucun nom de lieu ni d'organisation**, et peut prendre pour une personne une organisation ou un produit de plusieurs mots qui contient un prénom ou un nom (« Atelier Numérique Léman », « Camille Édition ») : sur un jeu de test fait de tels noms, 25 sur 36 l'ont été. Ils sont alors remplacés comme des personnes : retirez-les ou corrigez leur catégorie à l'étape « Vérification ». Il le dit : un avertissement s'affiche quand le modèle n'est pas actif.
- **Les lieux** : environ 85 % trouvés avec le modèle. Les communes peu connues (Carouge, Meyrin, Annemasse, Ferney-Voltaire…) sont parfois manquées, ou prises pour des personnes. Un lieu écrit en minuscules ou collé à un emoji échappe souvent.
- **Les organisations** : presque toutes sont repérées, mais souvent **coupées** : « Brasserie » est trouvé sans « du Léman Sàrl ». La suite du nom reste alors dans le texte. Des prénoms sont aussi pris pour des organisations.

Ce qui échappe le plus souvent :

- **Les noms écrits en minuscules** (« jean dupont », « marie lefevre ») : le modèle n'en trouve aucun, les listes de prénoms moins de la moitié. C'est le trou le plus important pour les textes écrits vite.
- **Les noms qui sont aussi des mots courants** : Victoire, Blanche, Fleur, Rose, Faith, Jordan, Victoria… (« Blanche porte une chemise blanche »). Ces prénoms ne sont détectés que s'il y a un indice, comme « Bonjour Rose ».
- **Les prénoms isolés dans une phrase courte**, sans titre ni salutation.
- **Les noms rares ou d'origine peu fréquente**. La liste de prénoms privilégie les prénoms français, suisses romands et anglo-saxons. Les prénoms d'origine arabe, balkanique, portugaise, italienne, africaine ou asiatique, pourtant très présents en Suisse romande et en France, y sont peu représentés. Sans le modèle, un nom de deux mots à majuscule n'est retenu que si l'un des deux est dans les listes ; sinon (« Chinwe Adeyemi »), il est seulement proposé parmi les passages écartés de l'étape « Vérification », et reste en clair si vous ne l'ajoutez pas. Un mot seul à majuscule n'est jamais proposé. **Un prénom que Lessive ne souligne pas n'est pas pour autant un prénom sûr.**
- **Les titres écrits en minuscules** (« le docteur dupont »).

À l'inverse, Lessive **signale parfois à tort** : un nom de commune lu comme une personne (Meyrin, Vernier), un mot courant qui ressemble à un prénom, une formule de salutation. Vous pouvez retirer ces détections à l'étape « Vérification ».

**Filtres ciblés du modèle.** Les formules d’appel « Madame, Monsieur » et « Mesdames, Messieurs », les libellés de numéro AVS/NIR/IBAN/IDE, « IT support » en signature et la fonction « Ingénieur/Ingénieure systèmes » sur une ligne sont filtrés dans des contextes précis. Cela ne constitue pas un filtre général des métiers ou des services. Les noms de salle, de bâtiment et les unités RH peuvent encore être proposés ; une organisation peut aussi être classée comme lieu. Voir [la mesure et ses limites](evaluation-ner.md).

**Que faire.** À l'étape « Vérification », parcourez le texte surligné et **ajoutez à la main** ce qui manque : la sélection d'un mot suffit, et toutes ses occurrences sont alors traitées. Pour un texte sensible, relisez aussi le texte transformé en entier.

### Les identifiants (courriel, IBAN, téléphone, AVS…)

Ces données ont une forme précise, donc Lessive les trouve mieux, mais avec des règles de prudence qui laissent passer certains cas.

- **Les contrôles de clé peuvent laisser passer des numéros mal recopiés.** Pour les numéros AVS, IDE, SIREN et SIRET, Lessive vérifie la clé de contrôle : un numéro mal recopié (une faute de frappe) est pris pour un nombre quelconque. C'est un choix qui évite des fausses alertes ; il laisse passer les numéros erronés. Exception pour le NIR français : avec un contexte explicite (« sécurité sociale », « NIR », « NSS », etc.), Lessive signale aussi un numéro possible sans clé, à clé fausse ou avec certains groupes irréguliers, sans le déclarer valide.
- **Un numéro AVS écrit sans séparateur** (13 chiffres collés) n'est détecté que si un mot comme « AVS » est proche. Un SIREN seul (9 chiffres) n'est détecté qu'avec un mot comme « SIREN », « société » ou « RCS » à proximité, et un SIREN à l'intérieur d'un numéro de TVA européen ne l'est pas. Les NIR français complets à clé correcte sont reconnus avec espaces, points ou tirets ; les formes incertaines exigent un contexte explicite.
- **Séparateurs et sauts de ligne** : un IBAN, un numéro AVS, IDE, NIR, SIREN, SIRET, une carte ou un téléphone est reconnu même avec des tirets ou des espaces typographiques (`756‑1234‑5678‑97`, espace fine), un trait d'union conditionnel ou une espace sans chasse, ou coupé par **un** saut de ligne entre deux groupes de chiffres (copie depuis un PDF, courriel replié). Une ligne vide entre deux morceaux, un numéro coupé au milieu d'un groupe de chiffres ou un tiret ordinaire là où le format n'en prévoit pas (`CH93-0076-…`) empêchent encore la détection.
- **Les numéros de téléphone** : Lessive reconnaît les formes habituelles suisses et françaises (`079 123 45 67`, `+41 79 …`, `06 12 34 56 78`, `+33 …`). Il ne vérifie pas l'existence de l'indicatif : un numéro étranger de la même forme peut être pris pour un numéro suisse, et un numéro inexistant sera signalé. Les numéros collés (`0791234567`) ne sont retenus qu'avec un mot comme « tél » ou « mobile » à proximité. Les numéros courts (112, 1818), les numéros français en 08, les extensions (« int. 123 »), les formes avec `(01)` entre parenthèses et les numéros d'autres pays ne sont pas détectés.
- **Les dates** : Lessive repère les dates complètes (`12.03.1985`, `12 mars 1985`, `March 12, 1990`) et les dates sans année (`3 janvier`). Il ne repère pas une année seule (« en 2020 »), un mois avec son année (« mars 1985 »), les heures, ni les dates américaines dont le jour dépasse 12 (`03/25/2020`). Une date abrégée (`12.03.85`) n'est retenue qu'avec un mot comme « né le » à proximité. Des dates impossibles (`31.02.2020`) sont détectées quand même. Les plages de deux jours avec mois partagé (`du 3 au 5 mars`, `les 23 et 24 novembre`, `October 7–11`) sont remplacées en entier, avec leur année si elle est présente. Les listes plus longues, les plages changeant de mois et les ordinaux anglais dans les plages ne sont pas couverts comme une expression complète. « may » en anglais est lu comme le mois.
- **Les codes postaux** ne sont détectés que suivis de leur localité et accompagnés d'un mot comme « adresse », « NPA » ou « code postal » (sauf la forme `CH-1003 Lausanne`) ; en France, la commune doit être écrite en majuscules (`74160 SAINT-JULIEN-EN-GENEVOIS`). Les adresses postales sont reconnues sous leurs formes courantes (« 12 rue des Lilas », « 3, chemin de… », case postale), et la rue, le code postal et la localité qui se suivent sont regroupés ; une adresse écrite autrement (sans numéro, abréviation inhabituelle, lieu-dit) peut échapper.
- **Les cartes bancaires** : seuls les émetteurs courants sont reconnus (Visa, Mastercard, American Express, Discover, Diners Club, JCB, UnionPay, Maestro). Un numéro de SIRET dont la clé est juste et qui commence par 36, 38 ou 300 à 305 peut être pris pour une carte Diners.
- **Les secrets techniques** (clés d'accès, jetons) : seules les formes connues de quelques services (AWS, GitHub, Slack, Stripe, Google, Anthropic, OpenAI, jetons JWT, clés privées PEM) sont reconnues. Un mot de passe n'est détecté que précédé d'un mot comme « mot de passe » ou « password ».
- **Les URL et adresses IP** sont détectées. Un numéro à quatre nombres séparés par des points est lu comme une adresse IP, sauf s'il suit un mot comme « version », « article » ou « v » : un numéro de version écrit autrement peut donc être signalé à tort.

**Paramètres d'URL encodés.** Dans les valeurs de paramètres introduits par `?nom=` ou `&nom=`, y compris les clés de tableau comme `email[]`, Lessive reconnaît les données sur une copie décodée en UTF-8 (`%20`, `%40`, `%2B`…), puis remplace leur intervalle dans le texte original. Les `+` servent d'espaces pour les noms et téléphones, sauf le `+` initial d'un téléphone international saisi directement ; les règles de courriel les conservent pour reconnaître les adresses avec alias (`prenom+alias@example.org`). Les triplets `%XX` ne sont pas coupés, même en cas d'UTF-8 invalide ; le reste du texte n'est pas réécrit. Un seul niveau est décodé : les doubles encodages (`%2520`), les chemins encodés sans paramètres, les noms de paramètres et les fragments après `#` ne sont pas décodés. Cette lecture réutilise les règles et le modèle actifs : elle ne reconnaît pas de nouveaux noms absents des listes lorsque le modèle est désactivé. En pseudonymisation, la table conserve la forme originale encodée ; son rattachement automatique à une forme non encodée n'est pas garanti.

### Les autres pays et les autres langues

- Les identifiants et les formats couverts sont **suisses et français**. Les identifiants d'un autre pays ne sont pas reconnus (sauf les IBAN, les cartes, les courriels, les adresses IP et les URL, qui n'ont pas de pays).
- Lessive est conçu et mesuré pour le **français et l'anglais**. Les règles de contexte (« tél », « né le »…) existent dans ces deux langues. Le modèle DistilBERT multilingue connaît d'autres langues, mais Lessive n'a pas été évalué dessus ; le modèle fourni (CamemBERT-NER) est surtout entraîné sur du français : sur un texte allemand ou italien, comptez sur moins de détections.

## 3. Ce que Lessive ne traite pas

- **Les fichiers** : Lessive traite du **texte** collé, ou un fichier `.txt` ou `.md`. Pas de PDF, de document Word, de tableur, d'image, ni de photo de document. Le texte caché dans un fichier (propriétés, métadonnées, commentaires) n'est pas lu non plus.
- **Les textes très longs** : le texte est limité à 200 000 caractères. Un texte de 5 000 caractères s'analyse en quelques secondes avec le modèle ; au-delà de quelques pages, comptez davantage (voir [docs/performances.md](performances.md)).
- **Le sens du texte** : Lessive ne comprend pas ce qu'il lit. Il ne détecte pas une information sensible exprimée en mots ordinaires (« elle est en arrêt maladie », « il a été licencié »), ni un secret professionnel. Les **données sensibles** au sens de la loi (santé, religion, opinions politiques ou syndicales, vie sexuelle, procédures pénales, aide sociale) ne sont pas repérées : « absente pour raisons médicales » reste en clair, à vous de le reformuler. Il n'est **pas validé pour des données de santé** ni pour des informations couvertes par un secret professionnel. Il ne remplace pas l'avis de votre responsable de la protection des données, ni les règles de votre organisation.

## 4. L'aller-retour avec l'assistant

En mode Pseudonymisation, vous collez la réponse de l'assistant dans Lessive, qui remet les vrais noms. Cela repose sur l'assistant, que Lessive ne contrôle pas.

- **L'assistant peut déformer ou perdre les repères.** Il peut les traduire (`PERSON_001`), changer la casse, ajouter un possessif, couper un repère par un saut de ligne : Lessive reconnaît ces variantes courantes. Mais s'il **oublie** un repère, le remplace par un pronom (« elle »), ou en **invente** un (`PERSONNE_009`), Lessive ne peut pas le réparer : un repère absent de la réponse ne peut pas y être remis, un repère inventé est laissé tel quel et signalé.
- **Le bilan des repères** porte sur le **dernier texte copié ou téléchargé** : il compare ses repères avec ceux de la réponse, et liste ceux **à vérifier**, avec la valeur qu'ils avaient au moment de l'envoi : les personnes sont visibles, les autres types repliés avec leur nombre. Ces repères n'apparaissent pas dans la réponse ; l'assistant a pu les omettre, ou écrire « elle » ou « la cliente » à la place. Modifier ou réinitialiser le document ne change pas ce texte tant que rien d'autre n'est copié ; si la réponse concerne un envoi plus ancien, le bilan ne le sait pas.
- **Peut-être la même personne** : une personne peut recevoir deux repères (un nom vu seul dans un document précédent, un nom composé écrit en partie). Si l'un est absent de la réponse et partage son nom de famille avec un repère de personne retrouvé, il sort de la liste et une ligne nomme les deux. Ce n'est qu'une hypothèse : rien n'est fusionné, et deux membres d'une famille peuvent porter ce nom. Deux prénoms connus et différents, ou des civilités contraires, le laissent « à vérifier ». Un mot seul n'est lu comme un nom de famille que s'il a été vu avec une civilité : « Martin » sans « Mme » ni « M. » reste « à vérifier », car il peut s'agir d'un prénom. Une entrée qui porte les deux civilités n'est jamais rapprochée.
- **Ce qui compte comme envoyé** : le bouton « Copier le texte pour l'IA », « Télécharger », et une copie à la main (Ctrl+C, menu) depuis l'aperçu ou le champ de repli. Une copie à la main ne compte que les repères entiers de la sélection, et une partie seulement du texte peut donc être retenue. La règle est de ne pas signaler un repère à tort :
  - la dernière copie remplace la précédente ; une copie de tout le texte, ou de tous ses repères, fait toujours foi ;
  - les repères et leurs valeurs sont ceux du moment où la sortie est lancée ; si une copie aboutit après une sortie lancée plus tard et différente, le bilan est indisponible ;
  - après deux copies partielles du même document dont la seconde ne reprend pas tous les repères de la première, on ne sait pas si les deux ont été envoyées : le bilan est indisponible jusqu'à la copie du texte entier ;
  - une sélection sans repère ne change rien si elle vient du même document ou si c'est un mot isolé ; un passage d'un autre document rend le bilan indisponible.
  Le glisser-déposer, le collage par sélection du bouton central (Linux) et une capture d'écran ne sont pas vus : le bilan porte alors sur la copie précédente.
- **Ce que le bilan ne voit pas** :
  - il compte des repères, pas des mentions : une personne citée une seule fois sur cinq passages compte comme retrouvée, et un pronom ou une périphrase (« la directrice ») ne sont pas reconnus ;
  - deux repères échangés, ou un nom inventé par l'assistant à la place d'un repère ;
  - la fusion de deux repères n'est pas détectée en tant que telle, seul le repère absent ressort, « à vérifier » ;
  - un repère déformé au point de ne plus être rapproché (`P. 001`) ressort « à vérifier » ; un repère collé à un autre mot (`HYPERPERSONNE_001`) est signalé à part, à vérifier.
  Rien de tout cela n'est enregistré ni ajouté à la table exportée : après un rechargement ou la réouverture d'une table, le bilan est indisponible jusqu'au prochain envoi.
- **Un repère déformé autrement** (`PERSONNES_001`, `PERSONNE_001e`, `Person 1`) n'est pas remplacé : il est signalé comme « repère possible non reconnu », à corriger à la main.
- **Repères déjà écrits dans le texte que vous collez.** Si un numéro n'a pas encore été attribué dans la session (par exemple `PERSONNE_007` dans un gabarit), Lessive ne l'attribue jamais et laisse ce repère tel quel au retour. Si le numéro a déjà été attribué par la session, parce que vous recollez une réponse de l'assistant ou un texte déjà passé dans Lessive, c'est très probablement le même repère : il garde sa personne et reste remplacé au retour, avec l'avis « déjà présent dans un texte collé, à vérifier ». C'est aussi le cas après une sauvegarde puis une restauration de la session. Seule la forme à tiret bas compte pour cela : `URL 2` ou `PERSONNE 1`, qui peuvent être du texte ordinaire, restent ensuite tels quels pour ce numéro, même si l'assistant les écrit ainsi, et sont toujours signalés au retour (« repère du texte d'origine laissé tel quel ») : remplacez-les à la main s'ils désignent bien la personne. La forme à tiret bas (`PERSONNE_001`) reste remplacée.
- **Joignez la consigne** : La case « Inclure la consigne pour l'IA », cochée par défaut, demande à l'assistant de recopier les repères à l'identique. Cela aide, sans garantir.
- Le format des repères a été choisi après un essai sur deux assistants (ChatGPT et Claude, 10 essais chacun) : tous les repères ont été recopiés. C'est un petit échantillon, qui ne garantit rien pour un autre assistant ou un texte plus long (voir [docs/adr/0002-format-jetons.md](adr/0002-format-jetons.md)).
- **Homonymes** : si plusieurs personnes partagent un nom, le rattachement automatique reste à vérifier. Dans la liste de vérification, choisissez une personne connue pour chaque passage ambigu : deux mentions identiques peuvent ainsi recevoir des repères distincts, sans fusionner les personnes. Ces choix restent en mémoire pour le document courant ; ils ne sont pas enregistrés dans la sauvegarde de session. Les repères produits restent réidentifiables avec cette session.
- **Relisez la réponse** une fois les noms remis : un repère ambigu ou inconnu est signalé, jamais remplacé sans votre action.

## 5. Les variantes d'un même nom

Lessive rattache entre elles les variantes d'une même personne (« Claire Martin », « Mme Martin », « C. Martin ») pour leur donner le même repère. Les identifiants dérivés (`CMARTIN`, `EMOREL`, `JPLAMBERT`, `claire.martin`…) rejoignent aussi une personne connue si leur forme correspond à un seul nom complet, même lorsqu’ils sont détectés séparément par le modèle de reconnaissance des noms. Les noms complets du document sont résolus avant les formes partielles : le login peut donc précéder le nom dans ce document. Les cas incertains sont marqués « à vérifier ». Si deux personnes partagent la même forme dérivée (par exemple Claire Martin et Camille Martin pour `CMARTIN`), le login reste une entité distincte à vérifier. Une initiale seule ne suffit pas à établir ce lien.

Les noms écrits dans un ordre différent (« Jean Dupont », « DUPONT Jean ») se rattachent aussi, avec la mention « à vérifier », si au moins deux mots complets correspondent après retrait des titres et particules. Accents et casse sont normalisés, les mots répétés restent comptés. Si plusieurs personnes connues correspondent, la nouvelle forme garde un repère distinct à vérifier. Une séparation manuelle reste prioritaire pour les formes déjà connues. Ce rapprochement suppose que chaque nom a été détecté en entier : il ne corrige pas une détection absente ou découpée en amont.

Il se trompe ou rate encore ceci :

- Si une forme partielle ou un login a reçu son propre repère dans un document précédent, un nom complet découvert dans un nouveau document ne fusionne pas automatiquement les deux entités : elles restent à fusionner à la main.
- La civilité ne se lit que dans les titres (« M. », « Mme », « Madame », « Mr », « Mrs »…, en toute casse, même sur la ligne précédente ou collés : « M.Dupont »), pas dans le prénom. « M. Dupont » et « Mme Dupont » reçoivent deux repères distincts, à vérifier. Si un même nom apparaît avec les deux civilités dans le texte, un nom complet sans titre (« Claire Dupont ») reste aussi une entité à part, à vérifier, quel que soit l'ordre des mentions. Si le filtre de civilité écarte une candidate et ne laisse qu’une personne sans civilité connue, le rattachement reste incertain : la mention titrée reçoit son propre repère à vérifier. Sans autre candidate, « Claire Dupont » puis « Mme Dupont » se rattachent ; « Claire Dupont » puis « M. Dupont » aussi (à vérifier), car Lessive ne sait pas que Claire est un prénom féminin. Au retour, un repère précédé d'une civilité contraire à celle de la personne (« M. » devant une personne vue avec « Mme »), y compris à travers le gras, l'italique, les guillemets ou les crochets, est laissé tel quel et signalé. Si la civilité de la personne n'est pas connue, seul son nom de famille suit le titre, et seulement s'il est certain : pour « Claire García López » ou « Anne de La Tour », le repère reste, signalé.
- Un nom composé détecté en entier (« Marchiset-Dubosson ») et sa partie seule (« Dubosson ») ne sont pas rapprochés. Les prénoms composés (« Jean-Pierre » et « Jean »), les noms composés sans trait d'union lorsqu'un mot manque, les surnoms et les fautes de frappe ne sont pas rapprochés. L'ordre inversé avec une initiale (« Martin C. ») ne suffit pas non plus.

Vous pouvez fusionner et séparer les entités dans le panneau des correspondances.

## 6. Vos données et votre ordinateur

Lessive traite votre texte dans votre navigateur, sans l'envoyer à un serveur de traitement. Cela ne protège pas contre ce qui se passe **autour** de la page. Voir [docs/confidentialite.md](confidentialite.md) pour le détail.

- **Les extensions du navigateur** peuvent lire la page et ce que vous collez. Utilisez une fenêtre de navigation privée sans extension, ou un profil dédié.
- **Un ordinateur infecté ou surveillé** (logiciel malveillant, enregistreur de frappe) échappe à Lessive.
- **Le presse-papiers** : ce que vous copiez, y compris le texte transformé, peut être lu par d'autres applications et conservé par l'historique du presse-papiers du système.
- **La table de correspondance** (qui est `PERSONNE_001`) n'existe qu'en mémoire : **recharger la page ou fermer l'onglet l'efface**. Pour la conserver, l'export chiffré demande une phrase de passe d'au moins 12 caractères ; **sans cette phrase, le fichier est inutilisable et personne ne peut la retrouver**. La solidité de la protection dépend de la phrase choisie.
- **Le texte transformé que vous copiez** quitte Lessive : ce que vous en faites ensuite n'est plus sous son contrôle.

## 7. Le modèle de reconnaissance des noms

- La version en ligne fournit `camembert-ner` (licence MIT, environ 114 Mo), téléchargé seulement quand vous cliquez sur « Installer le modèle fourni », puis conservé dans votre navigateur. Vous pouvez aussi charger un autre modèle depuis votre disque, par exemple DistilBERT multilingue, meilleur en anglais (voir [deploiement.md](deploiement.md)).
- Un modèle chargé par vous reste soumis à **sa propre licence** (AFL-3.0 pour DistilBERT), que vous acceptez en le téléchargeant. Les réserves sur les données d'entraînement sont consignées dans [docs/adr/0001-modele-ner.md](adr/0001-modele-ner.md).
- Ces modèles ont été entraînés sur des textes de presse et d'encyclopédie, pas sur des courriels : ils se comportent moins bien sur un style très informel (minuscules, prénoms seuls, abréviations).
- Le modèle lit au plus 512 jetons à la fois. Lessive découpe le texte en morceaux d'environ 1 000 caractères et redécoupe ceux qui dépassent cette limite (journaux, identifiants, empreintes, emojis) : aucune fin de morceau n'est ignorée. Un modèle dont le tokeniseur ne déclare pas sa limite est lu sans ce contrôle.

## 8. L'état du projet

Lessive en est à sa version 0.4.0, la quatrième version publique. Ses tests automatiques couvrent le moteur et la confidentialité dans Chrome, mais aucune relecture de sécurité indépendante n'a été faite, et il n'est pas validé pour des données de santé ou couvertes par un secret professionnel. N'envoyez pas de données réellement sensibles à un assistant sur la seule foi de Lessive.

## En résumé : avant d'envoyer un texte

1. Lisez le texte transformé en entier.
2. Ajoutez à la main les noms que Lessive n'a pas soulignés, surtout ceux en minuscules, les noms rares et les noms qui ressemblent à des mots.
3. Cherchez ce qui permettrait de reconnaître la personne **sans son nom** (fonction rare, lieu, date, situation) et retirez-le ou reformulez-le.
4. Installez ou chargez le modèle de reconnaissance des noms ; sans lui, une grande partie des noms ne sont pas détectés.
5. En cas de doute sur la sensibilité du texte, ne l'envoyez pas.

## CLI et fichiers de logs

Le CLI traite chaque ligne UTF-8 indépendamment, sans contexte entre lignes : une adresse ou un secret multiligne peut rester partiellement en clair. Il refuse les lignes de plus de 200 000 unités UTF-16 et les encodages invalides. Sans NER explicitement chargé, les règles seules peuvent manquer des noms. Les dates restent visibles par défaut. Le remplacement par catégorie peut rendre un JSON/JSONL invalide.

Une erreur tardive laisse les lignes déjà écrites sur stdout ; contrôlez le code de sortie. Avec `--output`, le fichier final est publié seulement après succès et sans écrasement. Une coupure brutale peut laisser le temporaire transformé. Aucun export de correspondances ni réidentification n'est disponible dans le CLI.

La publication par `--output` exige des liens physiques dans le dossier de destination. FAT/exFAT et certains montages SMB ou Docker ne les prennent pas en charge : la publication échoue alors après le traitement et le temporaire est supprimé. Choisissez un système de fichiers compatible pour la sortie. Un premier Ctrl+C demande un arrêt avec nettoyage ; un second force la sortie (code 130) et peut laisser un temporaire transformé.

### Horaires et repères temporels optionnels

Les dates absolues et horodatages sont repérés par défaut ; les heures (`14 h`, `14:30`), intervalles (`entre 14 h et 16 h`), repères français (`demain matin`, `mardi prochain`) et mois–année en contexte (`depuis septembre 2022`) demandent l’activation des règles avancées du pack Dates. Voir [le périmètre exact et les limites de cette option](../packs/dates/README.md#horaires-et-repères-relatifs-option-avancée). La catégorie Dates doit aussi être sélectionnée. Les expressions libres ou anglaises ne sont pas couvertes ; une vérification humaine reste nécessaire.
