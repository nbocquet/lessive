# Règles personnalisées

Dans **Réglages → Règles personnalisées**, créez des règles pour les références internes
dont vous connaissez le format. Exemple entièrement fictif : préfixe `CLT-`, six chiffres,
catégorie « Identifiant de connexion [LOGIN] », nom « Référence client ».
Pour suivre cet essai, gardez les réglages par défaut, dont la catégorie Identité à nettoyer,
et laissez la reconnaissance des noms (NER) décochée.

1. Remplissez le formulaire et choisissez **Ajouter à la liste**. Une règle de la liste peut
   ensuite être modifiée ou retirée. Le nom est un libellé ; le repère dépend de la catégorie
   existante (`LOGIN_001`, par exemple). Pour suivre cet exemple fictif, gardez le nom
   « Référence client », la catégorie « Identifiant de connexion [LOGIN] », le préfixe
   `CLT-`, six chiffres et aucun contexte.
2. Saisissez un texte d'exemple et choisissez **Tester la liste**. L'aperçu affiche les valeurs
   retenues, leurs occurrences et leurs repères en pseudonymisation. Il utilise le vrai worker,
   les packs actifs, la langue, le seuil, le modèle et les catégories à nettoyer actuels.
   L'arbitrage est celui du moteur : une URL englobante peut gagner contre une référence.
   Les repères proviennent d'une session d'exemple indépendante ; leur numéro peut différer
   dans votre session de travail. Les corrections manuelles du texte traité ne concernent pas
   cet exemple. Testez `CLT-004271, puis CLT-004271.` : les deux occurrences de la même
   valeur donnent `LOGIN_001, puis LOGIN_001.` dans cette session d'exemple.
3. Choisissez **Activer cette liste pour la page**. La liste remplace les règles personnalisées
   actives. Une nouvelle analyse suit le parcours habituel ; les passages apparaissent dans
   **Vérifier**, avec les mêmes corrections et opérateurs que les règles intégrées, dans les
   deux modes. Une liste vide désactive les règles personnalisées. Rétablir les réglages par
   défaut les désactive également. Collez le même texte dans la zone de travail : en
   pseudonymisation, les deux occurrences reçoivent le même repère dans Vérifier ; en
   masquage, elles suivent l'opérateur choisi (des astérisques par défaut).
4. **Télécharger le JSON** conserve les seules règles de la liste. **Ouvrir un fichier de règles
   JSON** remplace la liste à tester après validation, sans modifier la liste active. Testez puis
   activez-la. Un import invalide laisse les anciennes règles utilisables. Par exemple,
   téléchargez `lessive-regles.json`, rechargez la page, rouvrez **Règles personnalisées**,
   choisissez ce fichier, retestez le même exemple puis activez la liste pour cette page :
   vous retrouvez les mêmes détections avec les mêmes réglages.

Ce JSON de règles est distinct de la sauvegarde chiffrée de la session de pseudonymisation,
qui contient les correspondances et demande une phrase de passe. Partager des règles ne
partage ni les textes ni les correspondances. Voir [les limites de la session](limites.md).

`CLT-004271` est reconnu devant une ponctuation ; `CLT-00427`, `CLT-0042719` et
`XCLT-004271` sont ignorés. Les lettres, chiffres et soulignements adjacents empêchent une
correspondance partielle. Préfixes et libellés de contexte sont littéraux, sensibles à la casse
et aux accents : les signes spéciaux ne deviennent jamais du code.

Un contexte facultatif se saisit à raison d'un libellé par ligne. Avec `réf. client`, seule la
référence de `réf. client CLT-004271` est remplacée. Le libellé doit précéder immédiatement
la référence, avec un à trois séparateurs explicites : espace, tabulation, espace insécable
U+00A0, `:`, `=` ou `-`. La même référence isolée n'est alors pas reconnue. Ce contexte
est une assertion du motif, pas le contexte de proximité des autres règles de packs.

Limites : fichier de 64 Kio, 25 règles, nom et identifiant de 80 unités UTF-16, préfixe de
40 unités, 1 à 18 chiffres, cinq libellés de contexte de 40 unités chacun, exemple de
10 000 unités. Une liste dont l'export dépasserait 64 Kio est refusée elle aussi.

Le JSON est un fichier de règles de pack existant : `{ "rules": [...] }`, sans manifeste ni
texte d'exemple. Il est utilisable dans un pack avec le moteur actuel. L'éditeur ne prend en
charge que sa forme guidée canonique ; un fichier de pack compatible avec le moteur mais
contenant un autre motif ou des options avancées est signalé comme non pris en charge.
Réexporter puis réimporter conserve les mêmes règles et le même comportement à réglages égaux.

La génération, l'import et l'export des règles sont locaux. Le worker d'analyse est initialisé
au premier aperçu ou à la première analyse : son fichier JavaScript peut alors être récupéré
depuis l'origine de l'application. Si le NER est activé, son runtime et ses ressources WebAssembly
peuvent aussi être récupérés depuis cette origine au premier usage. L'installation du modèle
fourni, lorsqu'il est proposé, télécharge ses fichiers depuis la même origine sur demande ;
un modèle choisi sur le disque est lu localement. Ces chargements de ressources statiques et
la préparation du cache hors ligne se distinguent du traitement des données.

Une fois l'application et les ressources nécessaires préparées, génération, aperçu, import,
export et application des règles fonctionnent hors ligne sans nouvelle requête. Pour vérifier
le chemin NER hors ligne, effectuez aussi une première analyse avec le modèle choisi avant
de couper le réseau : l'indicateur « Prêt hors ligne » ne garantit pas à lui seul que ce modèle
et son moteur ont déjà été utilisés.

Les règles, le texte d'exemple et le texte traité ne sont envoyés dans aucune requête, y compris
pendant ces chargements. Ils restent en mémoire, ne sont pas enregistrés dans le navigateur,
et disparaissent au rechargement. Seul l'export JSON demandé enregistre les règles dans un
fichier ; il ne contient aucun des deux textes. Réimportez votre JSON à la prochaine visite.
L'édition libre de motifs, les repères personnalisés et le CLI restent hors de cette première
version.

## Validation des motifs

Le formulaire, l'import, l'activation, l'export et le worker utilisent la même validation.
Avant la compilation de `RuleSchema`, le garde-fou structurel partagé
`src/core/registry/guided-pattern.ts` reconnaît uniquement la forme canonique produite par
le formulaire : littéraux échappés en `\uXXXX`, assertions de limites Unicode, nombre fixe
de chiffres, alternatives littérales et séparateurs bornés. Aucun motif arbitraire reçu
n'est exécuté pour décider s'il est sûr. Les erreurs ne recopient pas les valeurs reçues.

`packs/_tools/check-pattern.ts` réutilise ce contrôle pour les formes guidées et garde
`redos-detector` pour les autres motifs. Le contrôle structurel borne le coût d'une tentative
(cinq contextes de 40 unités au plus, trois séparateurs, 18 chiffres), sans quantificateur
imbriqué ni référence arrière. Les tests parcourent aussi des entrées adverses de 20 000
caractères avec le budget des packs (150 ms). Le navigateur n'embarque pas l'outil Node
`redos-detector` et aucune dépendance d'exécution n'est ajoutée.
