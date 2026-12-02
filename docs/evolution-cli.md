# Évolution du CLI : wash, tidy et clean

**Statut :** `wash`, `tidy` et `clean` sont implémentées (1er décembre 2026) avec les décisions de la section suivante ; les logins et le reste de la liste « À préciser » restent ouverts. Le périmètre V1 reste décrit dans [implementation-cli.md](implementation-cli.md).

## Décisions retenues

- Les secrets sont toujours masqués (`[SECRET]`), y compris dans `clean`.
- `clean` remplace chaque date par un repère simple (`DATE_001`) : l'ordre et les intervalles ne sont pas conservés.
- `clean` n'est pas réversible et n'exporte aucune table ; les repères sont propres à l'exécution.
- Les IPv6 équivalentes partagent un repère. Les courriels se comparent sans tenir compte de la casse.
- `tidy` conserve les types `IP_ADDRESS` et `DATE` détectés ; le reste est masqué par catégories.
- La mémoire de `clean` croît avec le nombre de valeurs distinctes : environ 140 Mo de plus pour 400 000 valeurs distinctes sur un log synthétique de 7,7 Mo (200 000 lignes), débit comparable à `wash`.
- Les logins ont un type d'entité propre, `USERNAME` (`[LOGIN]`, `LOGIN_001`), ajouté avec l'accord explicite du mainteneur (R11). Ils sont reconnus par le contexte (`user=`, `login:`, `uid=`, SSH, journaux d'accès), jamais comme mot isolé ; les valeurs numériques et les courriels sont exclus.
- Un login dérivé d'un nom complet (`first.last`, `last.first`, `flast`, `lastf`, `firstlast`, `firstl`, `f.last`, `last.f`) est rattaché à la personne quand le nom complet est détecté dans la même ligne. Le CLI analyse ligne par ligne : sans nom complet sur la ligne, seul le contexte reconnaît le login.

## Objectif

Préparer des fichiers texte, notamment des logs techniques, pour leur partage en choisissant quelles informations conserver pour l'analyse. Les IP, les logins et les identifiants techniques sont au centre de ce besoin ; la reconnaissance des noms par NER n'est pas nécessaire par défaut pour cet usage.

## Trois sous-commandes envisagées

| Sous-commande | Comportement attendu | IP | Dates | Logins et autres identifiants détectés |
|---|---|---|---|---|
| `wash` | Masquer toutes les données sensibles détectées | Masquées | Masquées | Masqués |
| `tidy` | Conserver IP et dates, masquer les identifiants | Conservées | Conservées | Masqués |
| `clean` | Pseudonymiser toutes les données sensibles détectées | Repères stables | Repères stables | Repères stables |

`wash` correspond à l'intention de retirer toute information identifiante détectée. Le terme retenu dans le produit reste **masquage** : aucune commande ne garantit l'anonymat, et des données non détectées ou le contexte peuvent encore permettre une identification.

`tidy` permet d'étudier les sources, la chronologie et les volumes de requêtes tout en retirant les identifiants de comptes. Les IP et dates restent volontairement visibles.

`clean` conserve les corrélations sans exposer les valeurs détectées : une même IP ou un même login retrouve toujours son repère au fil du fichier. Les repères sont **stables par fichier**, pas entre fichiers ; leurs correspondances ne sont pas réutilisées implicitement lors d'une autre exécution.

Les libellés exacts des repères et les options restent à définir. Exemples d'interface future :

```bash
lessive wash app.log -o app.wash.log
lessive tidy app.log -o app.tidy.log
lessive clean app.log -o app.clean.log
```

## Contraintes à conserver

- Traitement local, sans envoi réseau du texte et sans journalisation de son contenu.
- Fichier source intact, sortie sans écrasement et diagnostics contrôlés.
- Lecture progressive adaptée aux gros fichiers ; mesurer le débit sur des logs synthétiques représentatifs, avec des critères de couverture des détections et de conservation des corrélations.
- Règles adaptées aux champs des logs : un login après `user=` ou `login:` peut être identifié par son contexte ; un mot isolé ne doit pas être considéré automatiquement comme un compte.
- Ne pas reprendre de données du journal réel examiné dans les tests, exemples ou fichiers versionnés : construire des cas synthétiques équivalents.

## Décisions à préciser avant implémentation

- Liste exacte des catégories couvertes par chaque commande, notamment courriels, URL, noms d'hôtes et identifiants de transaction.
- Politique des secrets : mots de passe, clés, jetons et cookies de session. Déterminer si `clean` doit aussi leur attribuer un repère ou déroger au « tout pseudonymiser » en les masquant systématiquement.
- Format des dates pseudonymisées par `clean` et informations temporelles à préserver, notamment l'ordre et les intervalles. `tidy` conserve les dates originales.
- Normalisation des valeurs équivalentes, notamment les écritures IPv6, et distinction entre les rôles client et serveur sans perdre l'identité commune d'une IP.
- Réversibilité de `clean` et éventuel export chiffré demandé explicitement ; aucun stockage implicite de correspondances en clair.
- Stratégie de stabilité des repères et mémoire : une table cumulative grandit avec le nombre de valeurs distinctes. Ne pas promettre la même borne mémoire que pour le masquage V1 sans avoir choisi et mesuré une solution.
- Compatibilité avec la syntaxe actuelle du CLI et adaptation des règles ou contrats publics nécessaires, dans un changement dédié.

Ces intentions ne modifient pas à elles seules le périmètre validé de la #24 ni le comportement du CLI existant.
