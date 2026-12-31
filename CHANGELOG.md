# Journal des modifications

Les changements notables de Lessive sont consignés ici. Le format suit [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/) et le projet adopte le [versionnage sémantique](https://semver.org/lang/fr/). Tant que la version est en 0.x, une version mineure peut changer le format des exports chiffrés ; elle le signalera ici.

## [Non publié]

## [0.4.0] — 2026-12-31

Cette version ajoute un bilan des repères au retour de la réponse et corrige deux défauts du modèle de noms qui pouvaient laisser en clair un prénom ou une partie d'un nom.

### Compatibilité avec la 0.3.0

- Le format des tables de correspondance exportées ne change pas.
- **Avec le modèle de noms, un même texte peut donner un résultat différent de la 0.3.0**, puisque certains noms auparavant laissés en clair, en tout ou en partie, sont maintenant remplacés, et que des personnes du même nom peuvent recevoir des repères distincts. Si vous rouvrez une table de la 0.3.0, relisez la liste des correspondances avant de copier.

### Ajouté

- **Bilan des repères au retour** : au-dessus de la réponse restituée, les repères envoyés, retrouvés, déformés, à vérifier et inconnus. Ceux à vérifier n'apparaissent pas dans la réponse : les personnes sont listées avec leur valeur d'origine, les autres types repliés, et une personne qui partage son nom de famille avec une personne retrouvée est signalée à part, sans rien fusionner ; un prénom connu différent ou une civilité incompatible écarte ce rapprochement. Il porte sur le dernier texte copié ou téléchargé, y compris à la main depuis l'aperçu, gardé en mémoire seulement (#96).

### Corrigé

- **Avec le modèle de noms, un prénom pouvait rester en clair et deux personnes du même nom partager un repère** : dans une session vierge, « Claire Martin et Paul Martin arrivent. Mme Martin signe. » donnait « Claire PERSONNE_001 et PERSONNE_001 arrivent. Mme PERSONNE_001 signe. » et donne maintenant « PERSONNE_001 et PERSONNE_002 arrivent. Mme PERSONNE_003 signe. » (#98).
- **Noms coupés par une lettre que le modèle ne connaît pas** : certains, restés en clair ou remplacés en partie, sont maintenant remplacés, par exemple « Müller », « Sträuli » ou « Zürich » (#98).

### Sécurité

- Mise à jour de `minimatch` (11.0.8 → 11.0.25) pour corriger des failles signalées. C'est un outil de développement, utilisé par ESLint : il ne fait partie ni du site publié ni de la ligne de commande (#95).

### Limites qui restent

- **Lessive réduit le risque, il ne garantit pas l'anonymat.** Relisez toujours le texte avant de l'envoyer.
- Le bilan porte sur le dernier texte copié ou téléchargé. Après un rechargement de la page ou la réouverture d'une table, il est indisponible jusqu'au prochain envoi. Le glisser-déposer et la capture d'écran ne sont pas vus.
- Le bilan compte des repères, pas des mentions : un pronom ou « la cliente » ne sont pas reconnus, et deux repères échangés ne sont pas détectés.
- « Peut-être la même personne » n'est qu'une hypothèse : rien n'est fusionné, et deux membres d'une famille peuvent porter le même nom.
- Avec le modèle, un nom qu'il manque peut rester en clair, et un code voisin d'un nom peut être masqué en plus.
- Sans le modèle, des noms rares, en minuscules ou isolés restent en clair.
- L'application de bureau est toujours en préparation : aucun installeur n'est publié.

Liste complète : `docs/limites.md`.

## [0.3.0] — 2026-12-29

Cette version masque mieux les noms et les identifiants, rend le retour des vraies valeurs plus prudent et ajoute des règles personnalisées dans le navigateur.

### Compatibilité avec la 0.2.0

- **Une table de correspondance exportée par la 0.3.0 ne s'ouvre pas dans la 0.2.0** (message « Le fichier déchiffré ne contient pas une session valide. »). Mettez à jour tous les postes qui s'échangent ces fichiers.
- **Les tables exportées par la 0.2.0 et la 0.1.0 s'ouvrent toujours** dans la 0.3.0.
- **Une ancienne réponse de l'assistant n'est pas toujours restituée comme avant. C'est voulu.** Quand la réponse écrit « M. » ou « Mme » devant un repère : si la table associe ce repère à une personne vue avec la civilité contraire (avec une personne vue avec « Mme », la 0.2.0 remplaçait « M. PERSONNE_001 »), ou si son nom de famille n'est pas certain, le repère reste en place avec un avis. Si la table ne connaît pas sa civilité, seul le nom de famille est écrit (« M. Marchiset » au lieu de « M. Claire Marchiset »).
- **Si vous rouvrez une table de la 0.2.0 puis traitez de nouveau un texte, certaines personnes peuvent recevoir un nouveau repère** : nom composé désormais reconnu en entier, « Mme » et « M. » du même nom désormais séparés, nom que la 0.2.0 ne voyait pas. Les anciens repères restent attachés aux mêmes valeurs. Relisez la liste des correspondances avant de copier.
- En ligne de commande, les sorties peuvent différer de la 0.2.0, puisque davantage de données sont remplacées. Si vous comparez des sorties d'une version à l'autre, attendez-vous à des écarts.

### Mieux masqué

- **Noms sans le modèle de reconnaissance des noms** : deux mots ou plus à majuscule dont l'un est un prénom ou un nom connu sont remplacés (« Hélène Sträuli »). D'autres suites de ce genre sont proposées dans les passages écartés. Vous pouvez désactiver la règle « noms-majuscules » dans les réglages avancés (#37).
- **Noms composés** : certains sont mieux couverts (« MARCHISET-DUBOSSON Solène » est remplacé en entier), mais pas tous, et le rattachement d'une même personne à un seul repère reste à vérifier (#32).
- « Numéro AVS » et « salle Rhône » restent lisibles. Avec le modèle, dans « Banque : Banque Cantonale fictive, Neuchâtel », la banque est classée comme organisation (#32).
- **Textes denses avec le modèle** (journaux, identifiants, emojis) : un morceau qui dépasse la fenêtre déclarée par le modèle est redécoupé, au lieu de perdre sa fin sans avertissement. Un modèle qui ne déclare pas de fenêtre est lu sans ce contrôle.
- **IBAN, AVS, IDE, NIR, SIREN, SIRET, cartes et téléphones coupés par un saut de ligne** entre deux groupes de chiffres : reconnus quand le texte est analysé en entier (application web), pas par la ligne de commande, qui lit ligne par ligne. Les tirets et espaces typographiques, comme dans un PDF copié, sont aussi reconnus.
- **Mot de passe dans une adresse de connexion** (`postgres://u:p@hôte`) remplacé en entier, même avec `@`, `:` ou `/` (#72).
- **Noms d'utilisateur** dans un chemin (`/home/…`, `/Users/…`, `C:\Users\…`) ou une ligne `sudo` (#74).
- **Courriels avec accents** ou nom de domaine international, et **IBAN en minuscules**.

### Si le modèle de noms est perdu

- **Si le modèle de reconnaissance des noms cesse de répondre, Lessive arrête la sortie** au lieu de vous laisser copier un texte traité avec les seules règles. Vous pouvez recharger le modèle ou continuer avec les règles seules ; votre texte et les correspondances sont conservés. La copie et le téléchargement sont aussi bloqués pendant une nouvelle analyse. Cette protection ne vaut que pour la page ouverte : après un rechargement ou une fermeture, elle ne s'applique plus, même en rouvrant une table.

### Moins remplacé à tort

- `Re:` dans l'objet d'un courriel et un `[1]` quelconque ne sont plus pris pour un login (#73).
- `PWD=/Alpha9/Beta7` et `OLDPWD=/Alpha9/Beta7` ne sont plus pris pour des mots de passe. Il faut le nom en capitales, « = » collé, sans guillemets, suivi d'un chemin d'au moins deux niveaux (`/a/b` ou `~/a`) fait de lettres sans accent, chiffres, `_`, `.` ou `-`. Sinon la valeur peut encore être remplacée : `PWD=/dossier` donne `PWD=[SECRET]`.
- Les comptes système `root`, `www-data` et `nobody` (`USER=root`) restent lisibles (#74).

### Au retour du texte

- **Un repère déjà écrit dans votre texte d'origine** (`PERSONNE_007` dans un modèle de lettre) n'est plus remplacé par une vraie valeur, et Lessive n'attribue pas ce numéro. Si le numéro était déjà attribué (réponse recollée), `PERSONNE_001` garde sa personne et reste remplacé, avec un avis à vérifier ; `PERSONNE 1` (sans tiret bas) recollé reste en place, avec un avis.
- **« Mme Marchiset » et « M. Marchiset » ne reçoivent plus le même repère** (#75).
- **Lessive n'écrit plus « M. » devant une personne vue avec « Mme »**, ni l'inverse, et ne devine pas le nom de famille quand il est incertain : le repère reste en place et vous est signalé (#75).
- **Un repère déformé** par l'assistant (`PERSONNES_001`, `Person 1`) est signalé au lieu de passer inaperçu.

### Nouveau

- **Règles personnalisées** dans les réglages : décrivez vos références internes (numéro de client, login externe) avec un formulaire, testez-les, puis activez-les. Elles disparaissent au rechargement de la page ; téléchargez-les pour les réimporter (#77). Guide : `docs/regles-personnalisees.md`.
- **Documentation** : comment vérifier vous-même que rien n'est envoyé (`docs/confidentialite.md`), comment héberger Lessive dans une organisation (`docs/heberger-en-entreprise.md`), quatre longs textes d'exemple inventés (`docs/exemples/`, 08 à 11) et une démonstration animée dans le README.
- **Application de bureau : en préparation.** Elle ne fait pas partie de la 0.3.0 : aucun installeur n'est publié.

### Ligne de commande

- Plus rapide : environ 27 % sur de gros journaux avec les règles seules, environ 20 % avec le modèle sur des lignes courtes (mesures sur une seule machine, `docs/performances-cli.md`).
- Pour un fichier écrit dans une seule langue, `--language fr` ou `--language en` réduit la durée d'environ 10 à 13 %, mais des détections peuvent disparaître. Gardez la valeur par défaut (`all`) si le texte mêle les deux langues ou si la couverture prime (#65).
- Après Ctrl+C, les lignes déjà traitées sont bien écrites sur la sortie standard.

### Limites qui restent

- **Lessive réduit le risque, il ne garantit pas l'anonymat.** Relisez toujours le texte avant de l'envoyer.
- Sans le modèle, des noms rares, en minuscules ou isolés restent en clair ; à l'inverse, une organisation ou un produit qui contient un prénom (« Camille Édition ») peut être pris pour une personne.
- Avec le modèle, la règle des noms à majuscules ne s'applique pas : un nom qu'il manque reste en clair.
- Sans le modèle, un nom comme « Camille Van der Berg » n'est remplacé qu'en partie : « der Berg » reste lisible.
- Le numéro d'office postal reste lisible dans une cellule de tableau (`| Case postale 4417, 1211 Genève 3 |`).
- Les jetons sans forme connue et les noms de machines sans adresse complète ne sont pas reconnus.
- La ligne de commande traite chaque ligne seule : un nom coupé entre deux lignes peut rester en clair.

Liste complète : `docs/limites.md`.

## [0.2.0] — 2026-12-02

### Ajouté

- CLI : sous-commandes `wash` (masque tout, dates comprises), `tidy` (conserve IP et dates, masque le reste) et `clean` (repères stables par fichier : `IP_001`, `EMAIL_001`, `DATE_001`…). Les secrets restent masqués (`[SECRET]`) dans `clean`, deux écritures d’une même IPv6 partagent un repère, et les repères ne sont ni exportés ni réutilisés d’une exécution à l’autre. Sans sous-commande, le comportement précédent est inchangé. Les logins sont traités (voir ci-dessous).
- Nouveau type d’entité `USERNAME` (libellé `[LOGIN]`, repère `LOGIN_001`, rangé avec « Identité » dans les catégories de l’interface). Il est reconnu par le contexte : `user=`, `login:`, `uid=`, `utilisateur :`, lignes d’authentification SSH (`Accepted … for X from`, `Invalid user X from`, `session opened for user X`) et utilisateur authentifié des journaux d’accès nginx/Apache. Un mot isolé n’est jamais pris pour un compte ; les valeurs numériques (`uid=0`) et les courriels sont exclus. Navigateur et CLI.
- Les logins dérivés d’un nom complet détecté dans le texte couvrent désormais `prenomn` (prénom + initiale du nom : `clairem`) et `nom.p` (`martin.c`), en plus de `prenom.nom`, `nom.prenom`, `pnom`, `nomp`, `prenomnom` et `p.nom`. Ils sont rattachés à la personne, à vérifier.
- Le choix des catégories à nettoyer peut être mémorisé sur l’appareil, sur demande : la case « Mémoriser ce choix sur cet appareil » enregistre dans le navigateur les seules catégories décochées, jamais le texte. Le choix enregistré est signalé à chaque visite ; décocher la case l’efface (ADR 0005).
- Dans les règles avancées du pack Dates, les horaires, intervalles, repères relatifs français et mois–année en contexte peuvent être activés séparément. Ils restent lisibles par défaut ; les expressions comme `mardi prochain entre 14 h et 16 h` sont remplacées en entier avec les règles correspondantes (#16).
- Textes d'exemple entièrement inventés dans `docs/exemples/` (courriel RH, compte rendu, demande de remboursement, dossier administratif français, ticket de support en anglais, journal d'accès nginx, note qui illustre les limites), avec ce que le moteur repère et manque sur chacun ; référencés dans le README.
- Choix des catégories à nettoyer dans l’interface : identité, dates, adresses postales, lieux, coordonnées et identifiants. Les catégories décochées restent lisibles dans les deux modes ; l’aperçu s’actualise sans nouvelle analyse et exige une nouvelle validation avant copie. Les corrections manuelles par passage restent prioritaires (#26).
- CLI local `lessive` pour masquer un fichier UTF-8 ou stdin par catégories, ligne par ligne : dates optionnelles, NER CPU local facultatif, sortie fichier publiée sans écrasement après succès (#24). Compilation et installation depuis le dépôt, sans publication npm. Les chemins d'entrée et de modèle doivent désigner des fichiers ordinaires ; les tubes nommés sont refusés sans attendre de producteur.

### Modifié

- **Compatibilité des exports chiffrés** : le format ne change pas, mais un export qui contient un login (type `USERNAME`) est refusé par Lessive 0.1.0, qui ne connaît pas ce type. Les repères existants (`PERSONNE_001`…) sont inchangés ; `LOGIN_001` s'y ajoute.
- Parcours sur une seule page (#38) : texte original, données à vérifier et texte à copier côte à côte, puis la réponse de l'assistant en dessous ; zones empilées avec liens d'accès directs sur téléphone. Plus de navigation par étapes ni de bouton « Analyser » : l'analyse se lance au collage ou à l'import, et après une courte pause de la saisie ; un changement de réglage la relance en gardant les corrections. La colonne « À vérifier » regroupe les formes par entité : une case par entité (état partiel quand seules certaines formes restent en clair), une case par forme quand l'entité en a plusieurs, changement de type, « Séparer » et « Rattacher à… » en pseudonymisation. Le texte est figé dès la première correction ; « Modifier le texte » les abandonne après confirmation. La réponse de l'assistant est réidentifiée en direct, et suit les corrections de la table ; elle n'est plus déclenchée par un bouton. Interface allégée : thème clair par défaut (thème sombre au choix en pied de page, pour la visite), état du modèle sur une ligne dans la barre d'outils, rappel sur les noms non détectés au moment de valider, vocabulaire unifié (« repère », « assistant »), titres d'étape de même taille, mode de traitement en liste déroulante, langue du texte déplacée dans les réglages, limites permanentes repliées, un seul bouton « Copier le texte pour l'IA » (la consigne pour l'IA est incluse par défaut en pseudonymisation, une case permet de l'exclure), en-tête réduit au minimum, avertissement permanent intégré à l'en-tête, et étapes numérotées de 1 à 4 (coller, vérifier, copier, retrouver les données).
- Écran « Résultat » : la validation et la copie suivent directement l'aperçu « après » ; les catégories, la consigne pour l'IA et la sauvegarde chiffrée de la session sont repliées avec un résumé. Au-delà de 20 entités, la table des pseudonymes est écourtée (les entités à vérifier restent affichées). Sur téléphone, les étapes tiennent sur une ligne.
- Après une analyse à jour, « Passer à la vérification » devient l'action principale de l'écran « Texte ».
- Les jetons de remplacement (`PERSONNE_001`, `[PERSONNE]`, `*****`) apparaissent en capsule turquoise, reprise du logo, dans l'aperçu « après », la table des pseudonymes, l'écran « Réponse du LLM » et la description des modes ; la marque Lessive est agrandie au-dessus des titres d'étape.
- Avertissements moins répétitifs : l'absence de modèle de reconnaissance des noms, déjà annoncée en tête de l'écran « Texte », n'y est plus répétée sous les boutons et ne bloque plus le passage direct à la vérification. Dans le résultat, seuls les avis propres à l'analyse restent dans l'encadré d'alerte ; les limites permanentes passent en texte d'aide, et les passages remplacés sont repérés en bleu plutôt qu'en jaune.
- Développement : Node.js 26 ou plus récent est requis (CI et publication comprises, version fixée par `.nvmrc`). Les scripts de mesure se lancent directement avec `node`, sans option expérimentale. Aucun changement pour les personnes qui utilisent l'application.

### Corrigé

- Le banc CLI compte les dates et les clés normalisées par type dans une passe séparée, expose les métriques brutes et les répétitions réelles, et préserve le contenu du dossier parent.
- Le CLI `clean` retient moins de mémoire pour les fichiers contenant de nombreuses dates distinctes, sans modifier les repères ni les normalisations ; les gains mesurés et leurs limites sont documentés dans `docs/performances-cli.md`.
- Le moteur accélère l’analyse des règles et des dictionnaires en écartant les motifs dont un fragment nécessaire est absent et en partageant le texte normalisé entre dictionnaires compatibles.
- Les logins contextualisés couvrent entièrement les comptes `DOMAINE\compte` et les valeurs longues, sans laisser de suffixe lisible. Les logins dérivés d’un nom complet détecté retrouvent le repère de la personne, y compris après `user=` ou `for user`.
- Le benchmark CLI crée un sous-dossier privé à chaque exécution : `--dir` désigne son parent, dont les fichiers préexistants sont préservés pendant la génération et le nettoyage.
- Un échec d’enregistrement des catégories efface l’ancien choix pour éviter qu’une catégorie réactivée redevienne décochée au rechargement. Si l’effacement est aussi refusé, un message prévient que l’ancien choix peut revenir.
- Les adresses suisses incluent le numéro d’office postal final (`Case postale 312, 1211 Genève 3`), sans absorber une quantité suivie de texte (#33).
- Le modèle ne remplace plus les formules d’appel « Madame, Monsieur » et « Mesdames, Messieurs », les libellés de numéro AVS/NIR/IBAN/IDE, « IT support » en signature et la fonction « Ingénieur/Ingénieure systèmes » sur sa propre ligne. Les titres suivis de noms et les raisons sociales restent proposés ; les noms de salle et de bâtiment restent à vérifier (#15, #32 partiellement).
- Les noms de personnes écrits dans l’ordre inversé (« Jean Dupont », « DUPONT Jean ») partagent le même repère lorsque leurs mots complets correspondent hors titres et particules. Le rattachement reste à vérifier ; plusieurs candidats gardent une entité distincte et les séparations manuelles sont respectées (#36).
- Les valeurs des paramètres d'URL sont reconnues après un décodage UTF-8 unique : les noms (`Romain%20Vuilleumier`), courriels (`%40`) et téléphones (`%2B`, séparateurs `+`) sont remplacés en entier dans le navigateur et le CLI. Les positions restent celles du texte original, les triplets `%XX` ne sont pas coupés et le texte hors des remplacements reste intact (#30, #31).
- Les mentions homonymes ambiguës peuvent être rattachées séparément dans la vérification : chaque passage affiche son contexte et permet de choisir une personne connue, sans fusionner les autres occurrences ni leurs correspondances (#12). Ce choix vaut pour le document courant, en mémoire seulement.
- Les horodatages nginx/Apache, Apache error, ISO 8601 et syslog sont remplacés en entier (date, heure et fuseau fourni), quelle que soit la langue choisie. Dans le CLI, ils restent intacts sans `--mask-dates` (#29).
- Les corrections par passage restent attachées à la bonne détection lorsqu'un réglage relance l'analyse : un identifiant réattribué ne peut plus laisser un autre passage en clair. Les corrections sans correspondance certaine sont abandonnées et le résultat doit être relu et validé.
- La description du mode Masquage annonce ce qu'il produit réellement : des astérisques de même longueur, la catégorie (`[PERSONNE]`) restant au choix à l'étape « Vérification ».
- L'écran « Réponse du LLM » n'est plus une impasse : en Masquage, il explique pourquoi rien ne peut être réidentifié et propose de passer en Pseudonymisation ; après un rechargement, la table chiffrée s'importe directement sur cet écran, sans nouvelle analyse.
- Les plages et dates coordonnées à deux jours avec mois partagé sont entièrement remplacées (`du 7 au 11 octobre`, `les 23 et 24 novembre`), avec leur année éventuelle ; formes anglaises courantes également couvertes (#14).
- Les identifiants dérivés (`CMARTIN`, `EMOREL`, `JPLAMBERT`…) détectés comme personnes rejoignent le pseudonyme du nom complet correspondant, même s’ils le précèdent dans le document. Un identifiant partagé par plusieurs personnes reste distinct et à vérifier (#13).
- Les analyses répétées contenant des personnes réutilisent les dictionnaires de noms ambigus préparés à la création de l’analyseur, sans conserver les noms des textes précédents.
- Accessibilité : les confirmations « Nouvelle session » et « Remplacer la session » prennent le focus à leur apparition, se ferment avec Échap et rendent le focus au bouton d’origine ; les aperçus « Avant / Après » ne sont plus annoncés comme des champs de saisie.
- Lisibilité : les textes d’aide et les descriptions passent de 12 à 14 px, les titres d’écran et de section se distinguent nettement du texte courant, et la liste de langue n’est plus en petit corps (zoom automatique évité sur iPhone). Les encadrés d’état du modèle, d’erreur et la consigne pour l’IA adoptent le même cadre que les autres avis ; l’indicateur « Prêt hors ligne » reste lisible en thème sombre.
- CLI : second Ctrl+C pour forcer l’arrêt, statut de succès conservé après publication, diagnostics sans accumulation d’écouteurs et ordre des packs indépendant de la locale. Analyse accélérée en l’absence de personnes à propager ; mesures du débit complétées pour les lignes courtes.
- Le rognage près d'une unité protégée conserve la ponctuation du bord intact ; une détection validée (motif, IBAN…) rognée perd sa validation, qui portait sur la valeur entière, mais sa partie extérieure reste remplacée (#18).
- Les détections écartées au profit d'une unité protégée désignent la détection finalement retenue, même si cette unité perd ensuite un conflit (#19).
- Le NER sépare aussi les noms situés de part et d'autre d'un saut de page ou d'une tabulation verticale (#20).
- Corriger manuellement un morceau d'adresse ne supprime plus les détections voisines du code postal et de la ville ; les noms rognés près d'une adresse conservent leurs accents décomposés dans le remplacement et la table de correspondance.
- Le NER n'applique plus une entité trouvée à l'intérieur d'un mot (« Objet » devenait `LIEU_001jet`, `JPLAMBERT` devenait `JPLAMPERSONNE_013`), et ne réunit plus deux personnes séparées par un saut de ligne ou de paragraphe (`Claire Martin` puis `Sophie`) en une seule entité ; un nom à trait d'union renvoyé à la ligne (`Jean-` puis `Pierre`) reste une seule personne (#10, #11).
- Une adresse e-mail entière et une adresse postale réunie par les règles (rue, code postal, ville) sont des unités protégées : un fragment du modèle de reconnaissance des noms (nom dans un e-mail, lieu dans une adresse), même très confiant, ne les découpe plus, en Masquage comme en Pseudonymisation.
- Les noms affichés devant une adresse dans les listes de destinataires sont protégés même avec un patronyme absent des dictionnaires, dans l’ordre prénom/nom ou nom/prénom, avec un service entre parenthèses et une adresse sur la ligne suivante.

## [0.1.0] — 2026-11-18

Première version publique, en ligne sur https://nbocquet.github.io/lessive/.

### Ajouté

- Parcours complet dans le navigateur : saisie ou import (`.txt`, `.md`), analyse, vérification et correction des détections, transformation, copie avec consigne pour l'assistant, réidentification de la réponse.
- Deux modes : **Pseudonymisation** (repères stables `PERSONNE_001`, table de correspondance en mémoire) et **Masquage** (astérisques, catégorie ou suppression).
- Moteur de détection en TypeScript pur, à base de packs JSON : `global` (courriels, URL, IP, IBAN, cartes, secrets techniques), `country-ch` (AVS, IDE, téléphones, adresses), `country-fr` (NIR, SIREN, SIRET, téléphones, adresses), `dates`, `lang-fr-en` (prénoms et noms Insee et OFS, titres, mots de contexte).
- Validateurs de clés de contrôle (modulo 97, Luhn, EAN-13…), résolution des conflits déterministe, fusion des noms et des adresses, propagation des noms et des identifiants dérivés.
- Reconnaissance des noms par modèle local (Transformers.js, ONNX Runtime Web en WebAssembly) : modèle `Xenova/camembert-ner` fourni par la version en ligne et installé à la demande, ou modèle chargé depuis le disque.
- Résolution d'entités (variantes d'un même nom), fusion et scission manuelles, réidentification tolérante aux déformations courantes des repères.
- Export chiffré de la table de correspondance (PBKDF2-SHA-256, 600 000 itérations, AES-256-GCM).
- Fonctionnement hors ligne par un service worker écrit à la main.
- Tests de confidentialité de bout en bout dans Chrome : aucune requête hors origine, aucune donnée dans les stockages, CSP appliquée, hors ligne.
- Publication automatique sur GitHub Pages, modèle vérifié par sommes SHA-256.

[Non publié]: https://github.com/nbocquet/lessive/compare/v0.4.0...HEAD
[0.4.0]: https://github.com/nbocquet/lessive/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/nbocquet/lessive/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/nbocquet/lessive/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/nbocquet/lessive/releases/tag/v0.1.0
