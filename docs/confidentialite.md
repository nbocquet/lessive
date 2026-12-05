# Confidentialité : ce qui est vérifié, comment, et jusqu'où

Lessive promet que le texte saisi et la table de correspondance ne quittent pas le navigateur (R1) et ne sont écrits dans aucun stockage persistant (R5). Ce document dit ce que les tests automatiques vérifient réellement, et ce qu'ils ne peuvent pas vérifier.

## Comment vérifier vous-même

Vous n'avez pas à nous croire sur parole. Cette section explique, sans connaissance technique, comment constater par vous-même que ce que vous collez dans Lessive ne part nulle part. La question est légitime : si l'outil censé protéger vos données les envoyait ailleurs, on aurait seulement déplacé le risque de l'assistant IA vers Lessive.

### 1. Le test du mode avion

C'est le test le plus simple, et le plus parlant. Il faut distinguer trois choses : les **fichiers de l'application**, le **modèle de reconnaissance des noms** (facultatif, téléchargé seulement si vous cliquez) et **votre texte**. Seules les deux premières ont besoin du réseau, et seulement au début.

1. Ouvrez l'application dans votre navigateur, connecté. Attendez que l'indicateur **« Prêt hors ligne »** apparaisse. Il signifie que l'application et ses fichiers de calcul sont gardés sur votre appareil (c'est le rôle de son service worker, un petit programme du navigateur qui conserve les fichiers du site). Il **ne dit rien du modèle** : le modèle est facultatif et n'est pas concerné par cet indicateur. Le mode hors ligne demande un site servi en HTTPS ou depuis `localhost`.
2. Si vous voulez essayer avec la reconnaissance des noms, cliquez sur **« Installer le modèle fourni »** (environ 114 Mo) et attendez la fin de l'installation. Effectuez aussi une première analyse d'un texte inventé avec NER activé, avant de couper la connexion : le worker, le runtime NER et ses ressources techniques peuvent être chargés depuis le site au premier usage. L'indicateur « Prêt hors ligne » ne garantit pas à lui seul que le modèle et son moteur ont déjà été utilisés. C'est une consigne de test, pas une obligation de l'application, qui permet d'installer le modèle plus tard. Si le navigateur ne peut pas stocker le modèle (navigation privée, par exemple), l'application le garde en mémoire le temps de la session : il faut alors le réinstaller à la prochaine visite.
3. Coupez la connexion : mode avion, Wi-Fi désactivé, câble réseau débranché.
4. Collez un texte d'essai (inventé), analysez-le, vérifiez, copiez le résultat, puis collez une réponse et réidentifiez-la.

Tout fonctionne sans réseau. Votre texte n'a donc besoin d'aucune connexion pour être traité.

Ce que le dépôt vérifie : le test `tests/e2e/offline.test.ts` coupe le réseau après un premier chargement, recharge la page, puis réussit une analyse **par règles seules** et une réidentification. Le fonctionnement hors ligne **avec le modèle** n'est pas couvert par ce test : c'est une raison de plus de le constater vous-même. Si l'indicateur « Prêt hors ligne » n'apparaît pas (navigateur ou stockage bloqué), le test ne vaut pas.

### 2. L'onglet « Réseau » des outils de développement

Tous les navigateurs courants ont un outil qui liste chaque communication d'une page.

1. Ouvrez Lessive, connecté. Attendez **« Prêt hors ligne »** et, si vous installez le modèle, la fin de l'installation : au premier démarrage, l'application peut encore charger en arrière-plan ou à la première utilisation des fichiers venant de son propre site, ce qui fausserait la lecture.
2. Appuyez sur **F12** (ou clic droit, « Inspecter » ; sur Mac : Cmd + Option + I) et choisissez l'onglet **Réseau** (« Network »).
3. Dans Chrome, affichez la colonne **« Domaine »** : clic droit sur l'en-tête du tableau, puis cochez « Domain » ([explication](https://developer.chrome.com/docs/devtools/network/reference#add-or-remove-columns)). Elle indique d'où vient chaque fichier.
4. Cliquez sur l'icône « Effacer » pour vider la liste.
5. Cas simple : collez un texte inventé (par exemple « Écrivez à Hélène Sträuli, helene@example.org »), puis déroulez le parcours : analyse, vérification, résultat, réidentification.
6. Regardez la liste. Elle devrait rester vide ou presque ; si des lignes apparaissent, la colonne « Domaine » doit montrer le site de l'application elle-même, jamais un autre domaine.

Si le service worker est actif, certains fichiers sont servis depuis la mémoire du navigateur plutôt que depuis le réseau : c'est normal, ils viennent de l'application.

Ce que le dépôt vérifie : le test automatique contrôle qu'**aucune requête ne part hors de l'origine** de l'application (page, worker d'analyse et service worker) ; il ne vérifie pas que la liste reste vide en permanence.

### 3. La politique de sécurité du contenu (CSP)

Une page web peut déclarer au navigateur à quels sites elle a le droit de se connecter. Le navigateur fait alors respecter cette règle lui-même, même si le code de la page essayait de la contourner. Lessive en déclare une très stricte, dans le code source de la page :

1. Dans le navigateur, ouvrez la page de Lessive, puis faites **Ctrl + U** (sur Mac avec Chrome : Cmd + Option + U) pour afficher le code source.
2. Cherchez `Content-Security-Policy` (Ctrl + F). Vous trouvez une ligne qui contient `default-src 'self'; connect-src 'self'; …`.
3. `'self'` veut dire « uniquement le site de l'application elle-même ». `connect-src 'self'` limite à leur propre site les connexions lancées par le code de la page : il ne peut pas en ouvrir vers un autre site (envoi de données, balises de suivi). Elle autorise en revanche les requêtes vers le site qui héberge l'application, et ne prouve pas à elle seule ce qu'elles contiennent : c'est le rôle des autres vérifications, dont la lecture du code ; `img-src 'self' data:` interdit même de charger une image extérieure, ce qui est une manière classique d'exfiltrer une information ; `form-action 'none'` interdit l'envoi de formulaire.

Ce que le dépôt garantit : un test de conventions (`src/web/conventions.test.ts`) échoue si `connect-src 'self'` disparaît de `src/web/index.html`, et les tests de bout en bout (`tests/e2e/privacy.test.ts`) vérifient dans Chrome, à chaque modification, que cette règle est bien appliquée : une requête vers un site extérieur est refusée par le navigateur et rien ne part. La liste complète de ces vérifications est dans le tableau de la section « Ce qui est vérifié automatiquement », plus bas.

### 4. Le code est public

Lessive est un logiciel libre (licence Apache 2.0) : tout le code est sur [github.com/nbocquet/lessive](https://github.com/nbocquet/lessive). Vous, ou quelqu'un de confiance, pouvez :

- **relire le code**, et chercher n'importe quel appel réseau ;
- **reconstruire l'application depuis les sources** (`npm ci` puis `npm run build`) et comparer avec ce que sert le site en ligne ;
- **l'héberger vous-même** : `dist/` est un site statique, que n'importe quel serveur de fichiers peut servir, y compris sur votre réseau interne, ou sur votre propre poste (`npm run preview`). Le guide est [deploiement.md](deploiement.md). L'auto-hébergement réduit la confiance à accorder à GitHub Pages, puisque c'est vous qui servez les fichiers. Pour le mode hors ligne, le site doit être servi en HTTPS ou depuis `localhost`.

Une précision honnête : le dépôt ne publie pas d'empreintes (sommes de contrôle) des fichiers de `dist/` à comparer avec ceux du site en ligne. Il vérifie seulement par une somme SHA-256 le modèle de noms téléchargé au moment de la publication. Le build n'est pas non plus déclaré reproductible à l'octet près : reconstruire vous permet de relire et de tester ce que vous avez construit, pas de prouver que le site en ligne est identique.

### 5. La différence avec un service comme ChatGPT

Avec un assistant IA en ligne, envoyer votre texte à un serveur est le principe même du service : sans cela, il ne peut pas répondre. Vous ne pouvez pas le vérifier du dehors, et vous devez faire confiance à la politique du fournisseur.

Avec Lessive, le texte **n'a pas besoin de sortir** : la détection et le remplacement se font par du code qui tourne dans votre navigateur, et la réponse est réidentifiée au même endroit. Et surtout, **on peut le constater** par les trois vérifications ci-dessus : une fois l'application (et le modèle, si vous le voulez) chargés, le traitement fonctionne sans réseau, la liste des requêtes ne montre que le site de l'application, et le navigateur empêche le code de la page d'ouvrir une connexion vers un autre site. Lessive ne contient aucun modèle d'IA générative et n'appelle aucune API distante.

Ce que Lessive produit, en revanche, est le texte transformé que *vous* copiez ensuite dans l'assistant : ce texte-là sort volontairement. Lessive ne détecte pas tout : relisez toujours à l'étape « Vérification » (voir [limites.md](limites.md)). Et un texte pseudonymisé peut quand même identifier quelqu'un indirectement (une fonction rare, un lieu, une date) : Lessive ne promet pas l'anonymat, comme le dit [SECURITY.md](../SECURITY.md).

### 6. Les limites, dites franchement

Ces tests ont des limites, détaillées dans la section « Limites » plus bas et dans [SECURITY.md](../SECURITY.md). Les principales :

- **Extensions du navigateur et poste compromis.** Une extension, un logiciel espion ou un enregistreur de frappe peut lire ce que vous tapez et collez, sans que la CSP puisse l'en empêcher, et sans qu'il apparaisse dans l'onglet Réseau de la page. Utilisez une fenêtre de navigation privée sans extension, ou un profil dédié.
- **L'hébergeur.** La version en ligne est hébergée par GitHub (GitHub Pages). GitHub voit, comme pour tout site, votre adresse IP, votre navigateur et les fichiers demandés ; il ne voit jamais votre texte, qui ne quitte pas le navigateur. Mais un hébergeur qui modifierait le code servi pourrait en théorie le changer, et le service worker déjà installé fait confiance au site à chaque mise à jour de la page d'accueil. Pour réduire la confiance à accorder à GitHub Pages, hébergez vous-même Lessive (voir plus haut) et refaites les vérifications 1 à 3 sur votre installation.
- **Aucun audit de sécurité indépendant.** À ce jour, aucune relecture de sécurité indépendante n'a été faite. Les vérifications ci-dessus sont celles des auteurs et de leurs tests automatiques, d'où l'intérêt de pouvoir les refaire soi-même. Pour des données réellement sensibles, suivez les règles de votre organisation.
- **Navigateurs.** Les tests automatiques ne portent que sur Chrome ; Firefox et Safari appliquent la même CSP, mais n'ont pas été testés.

## Ce qui est vérifié automatiquement

Commande : `npm run test:e2e` (construit l'application, puis exécute `tests/e2e/*.test.ts` avec le lanceur de tests de Node). Chrome ou Chromium headless est piloté directement par le protocole DevTools (WebSocket natif de Node), sans bibliothèque. L'application est servie par un petit serveur statique Node (404 pour les fichiers absents) depuis `dist/`.

| Garantie | Comment c'est vérifié | Fichier |
|---|---|---|
| Aucune requête vers une autre origine (AC-01) | Toutes les requêtes de la page, du worker d'analyse et du service worker sont interceptées (domaine `Fetch`, rattachement automatique aux workers). Une requête hors de l'origine locale est bloquée et fait échouer le test. Le test vérifie aussi que le worker et le service worker ont bien été observés. | `privacy.test.ts` |
| Parcours complet par l'interface | Texte synthétique (nom inventé, courriel, IBAN, numéro AVS) saisi, analysé, vérifié, validé ; les valeurs ont disparu du texte transformé et des pseudonymes sont présents ; une réponse simulée de LLM est collée ; la réidentification restitue les valeurs. L'interface est pilotée par ses rôles ARIA, libellés et textes, sans attribut de test. | `privacy.test.ts` |
| Parcours avec reconnaissance des noms | Le dossier du modèle est donné au sélecteur de dossier (`DOM.setFileInputFiles`), puis le même parcours est déroulé. Sauté, avec la raison affichée, si aucun modèle n'est sur disque. | `privacy.test.ts` |
| Rien d'écrit dans les stockages (AC-11, R5) | Après le parcours, `localStorage`, `sessionStorage`, les bases IndexedDB et le contenu de tous les caches (y compris `lessive-models-*`, URL et corps des réponses) sont parcourus : aucun fragment du texte d'entrée ne doit s'y trouver ; `localStorage`, `sessionStorage` et IndexedDB doivent être vides. Les caches ne contiennent que des fichiers de `dist/`. | `privacy.test.ts` |
| Préférence enregistrée sur demande seulement (ADR 0005) | Sans demande, changer les catégories n'écrit rien. Après « Mémoriser ce choix sur cet appareil », `localStorage` ne contient que la clé `lessive-preferences-v1`, avec les seules catégories décochées et aucun fragment du texte ; après rechargement, le texte est vide et le choix rétabli ; décocher la case efface la clé. | `preferences.test.ts` |
| Rechargement = session vide | Après rechargement, le champ de saisie est vide, aucun fragment n'est affiché, les étapes « Vérification » et « Résultat » sont inaccessibles. | `privacy.test.ts` |
| CSP réellement appliquée | Un `fetch` vers `https://example.com` depuis la page est refusé, la violation `connect-src` est signalée par le navigateur lui-même, et aucune requête n'est partie (l'interception ne voit rien). Idem pour une image (`img-src`). | `privacy.test.ts` |
| Modèle fourni (version en ligne) | Le modèle est ajouté à `dist/` comme au build de publication. Avant le clic sur « Installer le modèle fourni », seule la fiche `models/bundled/bundle.json` est demandée ; après, le modèle vient de l'origine locale, le parcours NER pseudonymise le nom, et aucun fragment du texte n'est trouvé dans les stockages. Sauté sans `Xenova/camembert-ner` sur disque ; exécuté par le workflow de publication. | `bundled-model.test.ts` |
| Fonctionnement hors ligne | Après un premier chargement, le réseau est coupé (émulation DevTools, serveur arrêté), la page est rechargée et une nouvelle analyse par règles puis une réidentification réussissent. | `offline.test.ts` |
| Règles personnalisées : données locales et ressources techniques | Le parcours par règles seules est testé en ligne (uniquement des GET vers les ressources statiques connues de l'origine, sans données utilisateur dans URL, en-têtes ou corps), puis hors ligne après préparation (aucune nouvelle requête). Trois sentinelles distinctes pour le texte d'exemple, le texte traité et le libellé de règle sont absentes des stockages et du réseau ; l'export demandé contient la règle seule. Une régression à réponses de worker contrôlées vérifie l'invalidation lors des changements de modèle avec NER toujours coché. Un parcours séparé effectue une inférence NER réelle en ligne puis hors ligne, avec les mêmes contrôles réseau et de stockage : sauté sans CamemBERT local, dont le dossier peut être indiqué par `LESSIVE_TEST_NER_DIR`. Voir [le guide utilisateur](regles-personnalisees.md). | `custom-rules.test.ts` |
| Le service worker reste dans son périmètre | Il ne met en cache que les fichiers de l'application (liste générée au build) ; il supprime ses anciens caches (`lessive-app-*`, `lessive-data-*`) mais jamais `lessive-models-*` ni un cache étranger. | `offline.test.ts` |

Contrôles complémentaires hors e2e : la CSP de `index.html` est vérifiée par les tests unitaires de conventions ; les frontières d'import (`src/core` sans DOM ni Node) par ESLint.

### Choix de conception du test

- Les valeurs recherchées sont synthétiques. Le nom est inventé et absent des dictionnaires : un patronyme courant (par exemple « Dupont ») figure légitimement dans le bundle de l'application, ce qui fausserait la recherche dans le cache.
- La recherche porte sur le texte brut des corps de réponse (décodage octet par octet) : elle voit une valeur écrite en clair dans un cache, pas une valeur chiffrée ou encodée autrement.
- Sans Chrome, les tests sont sautés avec un message explicite (ce n'est pas un succès : la garantie n'est alors pas vérifiée). Variable `CHROME_PATH` pour désigner un navigateur ; sur macOS : `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`.

## Limites : ce que ces tests ne garantissent pas

- **Extensions du navigateur.** Une extension peut lire la page, le presse-papiers et les champs de saisie, et envoyer leur contenu où elle veut. La CSP ne s'applique pas à elle. Les tests tournent avec les extensions désactivées. Recommandation : fenêtre de navigation privée sans extension, ou profil dédié.
- **Poste compromis.** Logiciel malveillant, enregistreur de frappe, capture d'écran, administrateur du poste, historique du presse-papiers du système : hors de portée. Le texte transformé que l'utilisateur copie quitte de toute façon Lessive, et le presse-papiers peut être lu par d'autres applications.
- **Hébergeur malveillant ou compromis.** La CSP et les tests prouvent que *le code livré par le build vérifié* ne fait pas de requête. Un hébergeur qui servirait un autre code (ou modifierait `index.html`, donc la CSP, ou le service worker) n'est pas arrêté par ces tests. Parades : auto-hébergement, vérification de l'empreinte des fichiers de `dist/`, build reproductible depuis les sources. Un service worker déjà installé sert d'abord le code en cache : il est mis à jour par le réseau seulement pour `index.html`, ce qui oblige à faire confiance à l'origine à chaque mise à jour.
- **Réseau hors de la page.** Les tests observent ce que le navigateur envoie pour l'application ; ils ne voient pas le trafic de fond du navigateur lui-même (synchronisation, mise à jour, « Safe Browsing »), désactivé dans le profil de test.
- **Fichiers que l'utilisateur choisit d'enregistrer.** Le texte exporté ou la table chiffrée exportés à la demande de l'utilisateur sont hors périmètre de R5 (export chiffré demandé).
- **Mémoire du navigateur.** Pendant la session, le texte est en mémoire vive. Il disparaît au rechargement ou à la fermeture de l'onglet, mais Lessive ne peut pas effacer la mémoire libérée, ni empêcher un fichier d'échange ou une mise en veille prolongée de la conserver côté système.
- **Version testée seulement.** Les tests portent sur un parcours (règles, avec ou sans NER) et sur Chrome. Firefox et Safari ne sont pas pilotés ; ils appliquent la même CSP mais n'ont pas été vérifiés.
- **Version en ligne (GitHub Pages).** L'hébergeur voit, comme pour tout site, l'adresse IP du visiteur, son navigateur et les fichiers demandés (dont le modèle, s'il l'installe), et les journalise selon sa propre politique de confidentialité. Il ne voit jamais le texte saisi, qui ne quitte pas le navigateur. Lessive n'ajoute ni cookie, ni mesure d'audience. Pour éviter même ces journaux : auto-hébergement ou installation locale.
- **Préférence des catégories.** Quand l'utilisateur demande de mémoriser son choix, la liste des catégories décochées reste dans le navigateur. Elle ne contient aucune donnée du texte, mais révèle à qui accède à l'appareil quelles catégories cet utilisateur laisse lisibles.
- **Modèle NER.** Le modèle est installé depuis le site (version en ligne) ou chargé par l'utilisateur depuis son disque, et conservé dans le cache `lessive-models-v1`, écrit par l'application : il ne contient que les poids du modèle, jamais de texte. Le test le vérifie sur le parcours NER, pas sur d'autres modèles que l'utilisateur pourrait charger.

## Adaptateur CLI

Les tests `src/cli/*.test.ts`, exécutés par `npm test` après compilation du binaire, vérifient le traitement UTF-8 borné, les erreurs contrôlées, les permissions privées et la publication sans remplacement, ainsi que le nettoyage lors des erreurs et SIGINT. Les textes sont synthétiques. Les tests NER vérifient les traversées de chemins et les liens sortant du dossier ; le test de modèle réel interdit `fetch` et est explicitement sauté si le modèle n'est pas disponible. L'adaptateur désactive le réseau de Transformers.js et ses caches persistants. Les fichiers d'entrée restent sur disque et seul le résultat transformé est écrit par le CLI.

Ces tests ne garantissent pas que toutes les données personnelles sont détectées, ni le nettoyage après une interruption brutale. Les tests Chrome ci-dessus couvrent l'application web ; ils ne constituent pas une sandbox réseau du processus Node.
