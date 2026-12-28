# Textes d'exemple

Onze textes pour essayer Lessive sans utiliser vos propres documents : sept courts (01 à 07), puis quatre plus longs et plus réalistes (08 à 11). Ouvrez-en un, copiez-le dans l'application ou importez le fichier avec « Ou importer un fichier texte (.txt, .md) », puis suivez le parcours : vérification, résultat, réponse du LLM. Le journal `.log` se colle dans l'application ou se traite avec le CLI (`lessive docs/exemples/07-acces-nginx.log`) ; les exemples 08 à 11 se prêtent aussi au CLI (`lessive wash`, `lessive clean`).

**Toutes les données sont inventées** ([R10](../../CONTRIBUTING.md#données-synthétiques-r10)) : noms fabriqués, courriels en `example.org` ou `example.com`, adresses IP réservées à la documentation (`192.0.2.0/24`, `198.51.100.0/24`, `2001:db8::/32`), numéros français des plages réservées à la fiction, IBAN et carte bancaire d'essai publiés, clés de contrôle (AVS, NIR, SIREN, SIRET) calculées. Toute ressemblance avec une personne réelle serait fortuite.

| Fichier | Situation | Ce qu'il montre |
|---|---|---|
| [01-courriel-rh.txt](01-courriel-rh.txt) | Courriel RH, Suisse romande | Téléphones suisses, AVS, adresse et case postale, dates. Sans modèle, les noms rares accompagnés d'un prénom connu (`Gaspard Oulevay`, `Inès Varlemont`) sont repérés par les majuscules ; le modèle repère aussi les autres. |
| [02-compte-rendu-reunion.md](02-compte-rendu-reunion.md) | Compte rendu de réunion en Markdown | Plusieurs personnes et organisations, titre « Dr », plage de dates (`du 7 au 11 décembre`). Le modèle est indispensable pour les organisations et les lieux. Idéal pour la Pseudonymisation : la même personne garde le même repère tout au long du texte. |
| [03-demande-remboursement.txt](03-demande-remboursement.txt) | Lettre à un service client | Carte bancaire et IBAN (clés vérifiées), téléphone, adresse. Les règles suffisent presque entièrement. |
| [04-dossier-administratif-fr.txt](04-dossier-administratif-fr.txt) | Dossier administratif, France | NIR, SIREN, SIRET, IBAN français, téléphones fixe et portable français, date de naissance. |
| [05-ticket-support-en.txt](05-ticket-support-en.txt) | Ticket de support en anglais | Adresses IPv4 et IPv6, URL, courriel, dates en anglais. Choisir « Anglais » ou « Automatique » comme langue du texte. |
| [06-limites.txt](06-limites.txt) | Note interne sans aucun nom | Ce que Lessive **ne remplace pas** : la personne reste reconnaissable par sa fonction, son parcours et sa situation (« seule femme de l'équipe », « arrêt maladie »). Voir [les limites](../limites.md). |
| [07-acces-nginx.log](07-acces-nginx.log) | Journal d'accès nginx (format « combined ») | Adresses IPv4, IPv6 et privées, courriels en utilisateur authentifié et dans les paramètres d'URL, URL de provenance, IBAN et nom dans une requête. Idéal pour le CLI, qui traite le fichier ligne par ligne. |
| [08-fil-courriels-incident.txt](08-fil-courriels-incident.txt) | Fil de 22 courriels entre 10 personnes (Suisse romande et France voisine) : réponses citées, transferts, signatures, copies multiples | Une même personne sous plusieurs formes (`Claire Martin`, `Madame Martin`, `C. Martin`, `CMARTIN`, adresse, initiales `CM`), un homonyme partiel (`Camille Martin`), un nom en ordre inversé (`DUPONT Jean`). Idéal pour la Pseudonymisation et le rattachement des variantes. |
| [09-dossier-sinistre.md](09-dossier-sinistre.md) | Dossier de sinistre en Markdown : fiche d'identité, chronologie, courriers, notes internes, tableaux | AVS, NIR, IDE, SIREN, SIRET, IBAN suisses et français, cartes de test, adresses CH et FR, plaques, dates de naissance, adresses IP, liens internes. Un dossier frontalier, pour les identifiants de deux pays dans un même texte. |
| [10-ticket-incident-technique.md](10-ticket-incident-technique.md) | Ticket d'incident pour un assistant IA : journaux, configuration, variables d'environnement, échanges entre ingénieurs | Logins, mots de passe, jetons, noms d'hôtes, adresses IP, chemins personnels, données clients dans des journaux. Montre aussi ce que les règles ne couvrent pas (jetons sans forme connue, noms d'hôtes). |
| [11-proces-verbal-conseil.md](11-proces-verbal-conseil.md) | Procès-verbal de séance d'un conseil intercommunal | Listes `NOM Prénom`, noms à particule, communes peu connues, organisations, numéros de chapitre écrits comme des adresses IP (faux positifs). |

## Ce que donne le moteur sur les exemples 01 à 07

Résultats observés en novembre 2026 avec le CLI (`lessive --mask-dates`), avec et sans `--ner ./models/Xenova/camembert-ner`. Ils permettent de repérer ce qu'il faut corriger à l'étape « Vérification » :

- **Sans modèle**, les noms des listes intégrées (prénoms et noms fréquents), ceux précédés de « Mme », « M. » ou « Dr », et depuis décembre 2026 les suites de mots à majuscule qui contiennent un prénom ou un nom des listes sont repérés : `Gaspard Oulevay` et `Inès Varlemont` (01), `Lucie Fontanaz` (02), `Oliver Brantwood` et `Daniel Okafor` en entier (05). `Priya Lindqvist` (05) n'est que proposée, parmi les passages écartés ; `Atelier Numérique Léman` (02), une organisation, est pris pour une personne ([#37](https://github.com/nbocquet/lessive/issues/37)).
- **Avec le modèle**, les formules d’appel « Madame, Monsieur », le libellé « Numéro AVS : » et « IT support » dans une signature sont désormais filtrés ; les numéros et les véritables raisons sociales restent détectables. Il reste des erreurs à corriger à la vérification, notamment les noms de salle ou de bâtiment pris pour des lieux et « Banque Cantonale fictive » classée comme lieu ([#32](https://github.com/nbocquet/lessive/issues/32), [mesure et périmètre](../evaluation-ner.md#vérification-des-faux-positifs-ner-15-32--25-novembre-2026)).
- Dans « Case postale 312, 1211 Genève 3 » (01), le numéro d'office postal final « 3 » reste en clair ([#33](https://github.com/nbocquet/lessive/issues/33)).
- Dans le journal nginx (07), `--mask-dates` remplace désormais les horodatages entiers : `[21/Nov/2026:08:14:02 +0100]` devient `[[DATE]]`, les crochets d'origine étant conservés. Les formes Apache error (`Sat Nov 21 08:14:02.123456 2026`), ISO 8601 (`2026-11-21T08:14:02+01:00`) et syslog (`Nov 21 08:14:02`) sont aussi couvertes, en français comme en anglais. Sans `--mask-dates`, le CLI garde les horodatages intacts ([formats et limites](../../packs/dates/README.md)).
- Dans ce même journal, les valeurs des paramètres d'URL sont désormais décodées pour la reconnaissance : le téléphone `phone=+41+79+412+58+03`, le nom `Romain%20Vuilleumier` et le courriel `romain.vuilleumier%40example.org` sont remplacés en entier par les règles, sans modifier le reste de la ligne ([#30](https://github.com/nbocquet/lessive/issues/30), [#31](https://github.com/nbocquet/lessive/issues/31)). L'URL de provenance de la ligne 7 reste remplacée en entier.
- L'exemple 06 n'a presque rien de remplaçable : seuls les lieux et la date le sont, alors que la personne reste identifiable pour ses collègues.

## Les exemples costauds (08 à 11)

Ces quatre textes sont plus longs (de 4 à 24 Ko) et ressemblent à ce qu'on colle vraiment dans un assistant. Ils servent à essayer la Pseudonymisation sur un texte entier, à mesurer ce que les règles seules retirent, et à voir où le modèle aide ou se trompe.

### Comment ils ont été construits

- **Numéros à clé valide, mais inventés.** Les clés sont calculées avec les validateurs du dépôt (EAN-13 pour l'AVS, modulo 97 pour le NIR et les IBAN, Luhn pour SIREN et SIRET, modulo 11 pour l'IDE) : sans clé valide, Lessive ne les reconnaîtrait pas. Pour qu'ils ne désignent rien de réel, la règle est : un numéro officiel de test quand il existe, sinon un numéro que l'on a vérifié absent du registre public, sinon un numéro construit pour ne pas pouvoir exister.
  - **IBAN** : exemples publiés (`CH93 0076 2011 6238 5295 7`, `CH56 0483 5012 3456 7800 9`, `FR14 2004 1010 0505 0001 3M02 606`), ou code banque `00000`, qui n'existe pas (`CH76 0000 …`, `CH86 0000 …`, `CH52 0000 …`, `FR93 0000 …`, `FR96 0000 …`).
  - **Cartes** : numéros d'essai des prestataires de paiement (`4012 8888 8888 1881`, `5105 1051 0510 5100`).
  - **AVS** : les deux numéros d'exemple publiés dans la documentation eCH, `756.1234.5678.97` et `756.9217.0769.85` (ce dernier est aussi celui de l'exemple 01). Les numéros AVS ne se vérifient dans aucun registre public : on n'en a pas fabriqué d'autres.
  - **NIR** : code de commune `999`, qui n'existe dans aucun département (74 dans le dossier 09, 69 dans l'exemple 04) ; aucun registre à interroger.
  - **SIREN et SIRET** : numéros commençant par `00`. Le 3 décembre 2026, ni les SIREN ni les SIRET de ces quatre exemples (08 à 11) ne figuraient dans l'annuaire public des entreprises (interrogé par numéro, jamais par nom). L'exemple 04 et les tests du pack français utilisent `002 345 676` et `009 876 541` (SIRET dérivés `002 345 676 00015` et `009 876 541 00427`), eux aussi absents de l'annuaire.
  - **IDE** : `CHE-000.…`, `CHE-001.…`, `CHE-003.…`, tous absents du registre IDE (service public `GetByUID`, interrogé par numéro, avec un numéro réel en témoin positif).
  - **Plaques** : la plaque suisse `GE 000 000` (les numéros commencent à 1) et la plaque française `SS-482-KV` (le système d'immatriculation français n'attribue ni la combinaison `SS`, ni les lettres I, O et U).
- **Téléphones.** Les numéros français sont tous dans les plages que l'ARCEP réserve aux œuvres audiovisuelles (`04 65 71`, `06 39 98`, selon le plan national de numérotation en vigueur au 1er janvier 2026). La Suisse ne publie pas de plage de fiction, d'après ce que nous avons pu consulter. Les numéros suisses des exemples 08, 10 et 11 sont donc construits sur des **indicatifs auxquels le plan de numérotation E.164 n'attribue aucun service** : `023` et `025` (réseau fixe) et `070` (mobile), par exemple `+41 23 555 01 20`, `025 555 01 86`, `+41 70 555 01 21`. Ce choix repose sur le tableau de répartition des plages de numéros (prescriptions de l'OFCOM, RS 784.101.113/2.2, 8e édition, en vigueur au 1er mars 2024, [texte sur Fedlex](https://www.fedlex.admin.ch/filestore/fedlex.data.admin.ch/eli/oce/2024/18/fr/pdf-a/fedlex-data-admin-ch-eli-oce-2024-18-fr-pdf-a-3.pdf)), où ces trois indicatifs n'ont ni type de service ni attribution : aucun bloc n'y est attribué à ce jour. Ce n'est **pas** le résultat de la recherche de blocs E.164 de l'OFCOM ([service en ligne](https://www.egov.swiss/fr/blocsdenumeros/rechercher-bloc-de-numeros-e164-description)), que nous n'avons pas pu interroger (formulaire interactif, navigateur automatisé indisponible ; nous n'avons pas cherché à contourner le formulaire). Le plan peut changer : l'OFCOM peut ouvrir ces indicatifs un jour, il faudrait alors revérifier. Les anciens numéros en `022`, `021` et `079` ne sont plus utilisés : le bloc `021 555 01`, en particulier, est publié comme contact d'un tiers sur un site public (relevé en relecture). La queue `555 01 xx` ne prouve rien ; seul l'indicatif compte. Le moteur ne vérifie pas l'indicatif : ces numéros restent reconnus comme des téléphones suisses. Hors de l'exemple 08, les textes du dossier `tools/token-bench/` gardent leurs numéros en `555 01` d'origine ; ils ne font pas partie de ces quatre exemples.
- **Adresses IP, domaines.** Plages de documentation (`192.0.2.0/24`, `198.51.100.0/24`, `203.0.113.0/24`, `2001:db8::/32`), adresses privées `10.x`, domaines `example.org` et `example.com` et leurs sous-domaines, seuls domaines réservés par la RFC 2606. `example.fr` et `example.ch`, eux, sont enregistrés par des tiers : aucun exemple ne les utilise.
- **Sociétés et personnes.** Toutes sont inventées ; des noms de communes réelles servent de décor (Gingins, Vulbens, Prévessin-Moëns…), car ce sont justement des pièges pour le modèle.
- **Pas de jeton ou de clé à la forme connue.** Les formes reconnues par Lessive (AWS, GitHub, Slack, Stripe, JWT, clé PEM…) sont refusées en clair par le garde-fou du dépôt ([`packs/_tools/no-secrets.test.ts`](../../packs/_tools/no-secrets.test.ts)) et par GitHub. L'exemple 10 contient donc des mots de passe (reconnus par leur contexte) et des jetons **sans forme connue** (que Lessive ne reconnaît pas, voir plus bas). Les formes connues sont couvertes par les tests des règles, avec le premier caractère en `\uXXXX`.
- **Un test les garde.** [`tests/regression/exemples-costauds.test.ts`](../../tests/regression/exemples-costauds.test.ts) vérifie, sans modèle, que chaque valeur listée (courriels, téléphones, numéros à clé dont AVS, NIR, IDE, SIREN, SIRET, IBAN et cartes, adresses IP, URL) est détectée avec son type et son intervalle exacts dans le texte d'origine, qu'elle disparaît de la sortie en masquage comme en pseudonymisation, que chaque numéro à clé a une clé valide, que les domaines et adresses IP restent réservés à la documentation, que les numéros français sont dans les plages de fiction de l'ARCEP, que les numéros suisses sont d'indicatifs sans service (`023`, `025`, `070`) et détectés comme téléphones, et que les variantes de l'exemple 08 se rattachent comme décrit ci-dessous.

### Comment les relire

Résultats observés le 3 décembre 2026 (moteur 0.2.0), avec le CLI :

```bash
lessive wash  docs/exemples/09-dossier-sinistre.md                       # masque tout, dates comprises
lessive clean docs/exemples/09-dossier-sinistre.md                       # repères stables par fichier
lessive wash  docs/exemples/09-dossier-sinistre.md --ner ./models/Xenova/camembert-ner
```

Le CLI traite **ligne par ligne**, sans contexte entre lignes : un nom sur une ligne ne peut pas aider à en reconnaître un autre sur la ligne suivante, et un nom coupé par un saut de ligne est traité en deux morceaux (`Aïcha` / `Tounkara` reçoivent deux repères en `clean`). L'application, elle, analyse le texte entier : c'est elle qui rattache les variantes. Les mentions « texte entier » ci-dessous viennent de l'analyse du texte complet par le moteur (règles seules, ou avec le même modèle), en Pseudonymisation, comme dans l'application ; un repère « à vérifier » demande une relecture à l'étape « Vérification ».

### 08 — Fil de courriels (22 messages, 10 personnes)

**Ce qu'il exerce.** Des en-têtes `De :`, `À :`, `Cc :` en cascade, des citations (`Le … a écrit :`, `On … wrote:`, lignes `>`), des transferts, des signatures complètes avec fonction, téléphone et adresse, des messages en français et en anglais, des identifiants d'organisation (IDE, SIRET) dans les signatures.

**Pièges volontaires.**

- Mêmes personnes, plusieurs formes : `Claire Martin`, `Madame Martin`, `C. Martin`, `CMARTIN`, `claire.martin@…`, `CM` ; `Jean Dupont`, `M. Dupont`, `DUPONT Jean`, `JD`.
- Homonyme partiel : `Camille Martin` (prestataire) et `Claire Martin` (cliente) partagent `Martin` et l'identifiant `cmartin` / `CMARTIN` ; `M. Martin` désigne Camille, `Mme Martin` Claire.
- Prénom en minuscules (`Salut claire,`, `aïcha`), prénom seul en début de phrase (`Claire,`, `Sandrine,`).
- Nom coupé par un saut de ligne (`Aïcha` / `Tounkara`, message 11).
- Organisation qui contient un prénom (`Camille Voyages Sàrl`, `Fondation Sainte-Claire`).
- Communes peu connues : Gingins, Duillier, Arzier-Le Muids, Prévessin-Moëns, Ferney-Voltaire, Saint-Cergue.
- `Objet : Re: [urgent] …` : voir plus bas.

**Règles seules (texte entier).** Courriels, téléphones suisses et français, IDE, SIRET, IBAN, adresses IPv4 et IPv6, URL et dates sont remplacés. Les dix personnes sont repérées par leur nom complet. `DUPONT Jean` se rattache à `Jean Dupont` (repère « à vérifier »), `Camille Martin` et `Claire Martin` restent deux personnes, et `CMARTIN` ne se rattache ni à l'une ni à l'autre (repère à part, à vérifier). `Madame Martin` et `M. Martin` reçoivent deux repères distincts (civilités incompatibles), séparés des deux personnes (le moteur ne devine pas laquelle) et à rattacher à la main ; `C. Martin` laisse l'initiale en clair. Aucun lieu ni organisation : `Nyon`, `Genève`, `Gingins`, `Transcôtière SA`, `Datalpe Sàrl` restent lisibles. `Camille Voyages` et `Arzier-Le Muids` sont pris pour des personnes.

**Avec le modèle.** Les sociétés et les communes sont remplacées (`Camille Voyages`, `Fondation Sainte-Claire` comme organisations, `Arzier-Le Muids` comme lieu). Il reste en clair : les prénoms seuls (`Claire,`, `Ismaël,`, `Sandrine,`, `Aïcha en a compté…`, `Camille, can you…`), les prénoms en minuscules (`claire`, `aïcha`) et `CMARTIN` dans une phrase. Le nom coupé par un saut de ligne est masqué en deux morceaux par le CLI (deux repères en `clean`) ; en texte entier, les deux morceaux se rattachent à `Aïcha Tounkara`. En texte entier, les initiales (`C. Martin`, `K. Benhalima`) deviennent des repères à part (`C`, `K`) au lieu de se rattacher, et des fonctions (`Cheffe`, `Senior`, `Juriste`, `Mobile`) sont prises pour des organisations.

**Faux positifs connus.**

- Sur une ligne `Objet : Re: [urgent] …`, `Re:` est pris pour un identifiant de connexion (`[LOGIN]`) : la forme ressemble à la ligne d'un journal d'accès (`hôte utilisateur [date]`), la règle de journal d'accès s'applique ([#73](https://github.com/nbocquet/lessive/issues/73)).
- Avec le modèle, `TR:` et `INC-2026-1121-07` sont parfois pris pour des lieux ou des organisations dans les objets.
- En `clean` ligne par ligne, `Fondation Sainte-Claire` devient `Fondation Sainte-PERSONNE_nnn` dans les objets : `Claire` est lu comme le prénom de la cheffe de projet.

### 09 — Dossier de sinistre (frontalier)

**Ce qu'il exerce.** Un dossier assemblé de plusieurs pièces dans un fichier Markdown : tableau d'identité, chronologie en tableau, courriers cités, notes internes, décompte, traces d'accès. Identifiants de deux pays dans le même texte : AVS, NIR, IDE, SIREN, SIRET, quatre IBAN (deux suisses, deux français, dont un avec une lettre dans le numéro de compte), deux cartes de test, adresses postales suisses et françaises (dont une case postale), numéros de téléphone, dates de naissance sous trois formes (`12 mars 1987`, `12.03.1987`, `03.09.1984`), adresses IP (IPv4, IPv6, privée), URL internes et une adresse privée avec port.

**Pièges volontaires.**

- `MARCHISET-DUBOSSON Solène`, `Solène Marchiset-Dubosson`, `S. Marchiset-Dubosson`, `Mme Marchiset`, `Mme M.` : une même personne, une famille avec `M. Marchiset` (le conjoint, qui porte le même nom de famille).
- Plaques d'immatriculation suisse (`GE 000 000`) et française (`SS-482-KV`).
- Organisations contenant un prénom ou un nom propre : `Carrosserie Sainte-Anne SARL`, `Atelier Marchiset Menuiserie SARL`, `Maison Corbaz & Cie SA`.
- Communes rares : Vulbens, Neydens, Chevrier, Thônex, Carouge.
- Un numéro AVS communiqué par erreur par la partie adverse, deux cartes bancaires dans une note interne.
- `Case postale 4417, 1211 Genève 3`.

**Règles seules.** Tous les numéros à clé (AVS, NIR, IDE, SIREN, SIRET, IBAN CH et FR, cartes), les courriels, téléphones, dates (toutes les formes présentes, y compris `1er décembre 2026`), adresses IP, URL (dont `http://10.4.2.15:8080/…`) et adresses postales sont remplacés, y compris dans les cellules de tableau. Les personnes ayant un prénom connu sont repérées. Il reste en clair : les lieux (`Annemasse`, `Vulbens`, `Chevrier`, `Carouge`), les organisations (`Assurances du Bout du Lac`, `Carrosserie Sainte-Anne`, `Mutuelle du Salève`), les plaques, le login `solene.marchiset`, le nom d'hôte `pc-sinistres-12.interne.example.org`, `A. Rambaldi` et `W. Sauthier` (initiale et nom), `Marchiset-` dans `MARCHISET-DUBOSSON Solène` (seul `DUBOSSON Solène` est repéré, comme une personne distincte de `Solène Marchiset-Dubosson`). `Maison Corbaz` est pris pour une personne. `Mme Marchiset` reçoit son propre repère, à vérifier, distinct de celui de `M. Bastien Marchiset` : les civilités sont incompatibles ([#75](https://github.com/nbocquet/lessive/issues/75)). Le moteur ne la rattache pas pour autant à `Solène Marchiset-Dubosson`. Le « 3 » de `1211 Genève 3` reste ([#33](https://github.com/nbocquet/lessive/issues/33)).

**Avec le modèle.** `MARCHISET-DUBOSSON Solène` se rattache à `Solène Marchiset-Dubosson` ; les lieux et les organisations sont remplacés. `S. Marchiset-Dubosson` et `Mme M.` restent des repères séparés. Restent en clair : les plaques, `solene.marchiset`, le nom d'hôte. Faux positifs : `S-2026` dans le numéro de dossier est pris pour un lieu, `Numéro AVS`, `Poste`, `Caisse`, `Visa`, `Mastercard` pour des organisations, `Française` et `permis G` pour des lieux.

### 10 — Ticket d'incident technique

**Ce qu'il exerce.** Un dossier d'incident destiné à un assistant IA : consigne, journaux applicatifs, trace Python, configuration YAML, variables d'environnement, en-tête HTTP, journal SSH et nginx, échanges entre ingénieurs avec pseudonymes de messagerie (`@rvaltier`).

**Pièges volontaires.**

- Mots de passe sous cinq formes : `password:`, `DB_PASSWORD=`, `SMTP_PASSWORD=`, `mot de passe :`, et le mot de passe dans une URL de connexion (`postgres://svc_orders:…@db-primary…`).
- Jetons sans forme connue : `PAYMENT_API_TOKEN=…`, `INTERNAL_API_KEY: …`, `Authorization: Bearer …` (chaînes hexadécimales).
- Logins par contexte (`user=fdiagne`, `Accepted publickey for rvaltier`, `Invalid user oracle`), logins sans contexte (`orders-worker`, `svc_orders`, chemin `/home/pengelmann/…`).
- Noms d'hôtes internes (`db-primary.internal.example.org`, `web-02.prod.example.org`), adresses privées, plage `198.51.100.0/24`.
- Données de clients dans un journal : nom, téléphone, IBAN, courriel.
- `PWD=/home/pengelmann` dans une ligne `sudo`.

**Règles seules.** Courriels, IBAN, téléphones, adresses IP (dont la plage), URL avec schéma, dates ISO et syslog, les quatre mots de passe de forme `mot-clé : valeur` et les logins par contexte (`user=`, SSH, nginx) sont remplacés. Les personnes à nom complet sont repérées. **Restent en clair :** les trois jetons hexadécimaux, les noms d'hôtes sans schéma (`db-primary.internal.example.org`, `web-02…`, `cache-01…`, `smtp…`), `svc_orders`, `pengelmann` hors contexte, `rvaltier` dans la ligne d'en-tête et `deploy` dans `New session 4412 of user deploy`, `Fatou`, `Dylan` et `Priscille` seuls. **Le mot de passe de l'URL de connexion est mal traité ([#72](https://github.com/nbocquet/lessive/issues/72))** : le motif de courriel prend `dLw29xZ@db-primary.internal.example.org` pour une adresse, il reste donc `svc_orders:Hq7!` en clair devant le repère `[EMAIL]`. `PWD=/home/pengelmann` est lu comme un mot de passe (`[SECRET]`), faux positif utile à connaître ([#74](https://github.com/nbocquet/lessive/issues/74)). `Facturation Commandes` est pris pour une personne.

**Avec le modèle.** Les prénoms seuls, `@rvaltier` et `pengelmann` (dans la ligne `sudo`) sont remplacés. Faux positifs : `Bearer`, la clé YAML `redis:`, `yaml` après les ``` d'un bloc de code et `Cause` pris pour des personnes, `SRE` et le dossier `/home/pengelmann` (le nom d'utilisateur dans un chemin) pour des organisations, `Lausanne` et le titre « État » pour des lieux. Les jetons hexadécimaux, les noms d'hôtes, `svc_orders` et `deploy` restent en clair.

### 11 — Procès-verbal de séance

**Ce qu'il exerce.** Un document administratif : liste de présence, indemnités avec IBAN et AVS, décisions, notes manuscrites recopiées, signatures. Le texte désigne les personnes par leurs fonctions (« la présidente », « le syndic »), ce que Lessive ne remplace pas.

**Pièges volontaires.**

- Noms à particule (`de Valtrey`, `de VALTREY Laurent`), nom composé (`Dutoit-Bonnard`), formes `NOM Prénom`, `Prénom NOM`, `Pittet, Célia`, `Bulliard Maëlle`.
- Prénoms et noms en minuscules dans les notes de la secrétaire (`m. ansermet`, `gaétan`, `Mme dutoit-bonnard`).
- Communes peu connues : Gingins, Chéserex, Duillier, Arzier-Le Muids, Saint-Cergue, Trélex, Vich, Coinsins, Genolier.
- `Régie des eaux du Pied-du-Jura`, `Bassin & Fils SA`, `Arnaud Pasche SA` : organisations dont le nom contient un prénom ou un nom.
- `chiffre 4.12.3.1` et `art. 3.2.1.4` : des numéros de chapitre qui ressemblent à une adresse IP.
- Une mention de congé maternité : information sensible en mots ordinaires, que Lessive ne repère pas.

**Règles seules.** L'IDE, l'AVS, les IBAN (dont un français), les courriels, téléphones, dates, plages (`du 14 au 18 juin 2027`) et les noms précédés de `M.`, `Mme` ou en liste (`RAVESSOUD Odile`) sont remplacés. Les noms en minuscules sont en partie repérés (`ansermet` est rattaché à `Théo Ansermet`) ; `Mme dutoit-bonnard` est coupée en deux repères (`dutoit`, `bonnard`) et `gaétan` seul reste en clair, comme `Ravessoud` dans `Mme la Présidente Ravessoud`. **Forme `Nom, Prénom` :** dans la liste de présence, `Pittet, Célia` n'est repéré qu'à moitié. En texte entier, `Pittet` est remplacé (il se rattache au `Mme Pittet` du point 5) et le prénom `Célia` reste en clair ; le CLI, qui traite la ligne seule, laisse toute la ligne intacte. Aucune commune ni organisation : Gingins, Chéserex, Duillier, Trélex, Vich, Régie des eaux du Pied-du-Jura et Bassin & Fils restent lisibles ; `Arzier-Le Muids` est parfois pris pour une personne. **Faux positif :** `chiffre 4.12.3.1` est remplacé comme une adresse IP ; `art. 3.2.1.4` ne l'est pas, car le mot « art. » précède.

**Avec le modèle** (observé à la main avec `camembert-ner` ; le test, lui, ne tourne pas avec le modèle et ne couvre pas ces résultats). La ligne `Pittet, Célia` est remplacée en entier, ainsi que `gaétan`, `ansermet`, `Bassin & Fils SA` et la plupart des communes. Il reste des erreurs : en texte entier, `Duillier` reste en clair et `Saint-Cergue` est coupé en `PERSONNE_nnn-Cergue` dans le tableau ; avec le CLI, la `Régie des eaux du Pied-du-Jura` est mal découpée (`[ORGANISATION] [LIEU] Pied-[LIEU]`), et dans la ligne de `Pittet, Célia` la fonction `Membre` et la commune `Trélex` sont prises pour des personnes. Faux positifs : `France`, `réservoir des Combes` pris pour des lieux, `AVS` pour une organisation, `Mme la Présidente`, `La présidente` et `Présidente` pour des personnes (un titre devient un repère). Les fonctions (« la secrétaire ») ne sont pas des données détectées : le syndic et la présidente restent identifiables par leur rôle ([les limites](../limites.md#1-un-texte-sans-les-noms-peut-rester-reconnaissable)).

Ces observations peuvent changer avec les versions du moteur et du modèle.
