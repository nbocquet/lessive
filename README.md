<p align="center"><img src="src/web/public/lessive-mark.svg" alt="" width="72" height="72"></p>

<h1 align="center">Lessive</h1>

<p align="center">
  <strong>Pseudonymiser un texte dans le navigateur avant de le confier à un assistant IA, puis remettre les vrais noms dans la réponse.</strong><br>
  <em>Pseudonymise text in your browser before pasting it into an AI assistant, then restore the real names in the answer.</em>
</p>

<p align="center">
  <a href="https://nbocquet.github.io/lessive/"><strong>Essayer / Try it</strong></a> ·
  <a href="#français">Français</a> ·
  <a href="#english">English</a>
</p>

<p align="center">
  <a href="https://nbocquet.github.io/lessive/"><img src="docs/demo/lessive-demo.gif" alt="Démonstration animée en quatre étapes (26 s) : deux courriels fictifs sont collés dans Lessive, les données détectées apparaissent dans la colonne Vérifiez (19 remplacements), un même nom garde le même repère (PERSONNE_001, EMAIL_001…) dans le texte à copier pour l'IA, puis la réponse de l'assistant est collée et les noms et adresses d'origine sont retrouvés. Animated four-step demo (26 s): two fictitious e-mails are pasted into Lessive, the detected data appears in the Vérifiez (check) column (19 replacements), the same name keeps the same token (PERSONNE_001, EMAIL_001…) in the text to copy for the AI, then the assistant's answer is pasted back and the original names and addresses are restored." width="800"></a><br>
  <sub>Démonstration sur l'exemple 08, données fictives · Demo on example 08, fictitious data · <a href="https://nbocquet.github.io/lessive/">Application en ligne / Live app</a></sub>
</p>

<p align="center">
  <a href="https://github.com/nbocquet/lessive/actions/workflows/ci.yml"><img src="https://github.com/nbocquet/lessive/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/nbocquet/lessive/actions/workflows/pages.yml"><img src="https://github.com/nbocquet/lessive/actions/workflows/pages.yml/badge.svg" alt="GitHub Pages"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-Apache%202.0-blue" alt="Licence Apache 2.0"></a>
</p>

---

## Le parcours en un schéma

```mermaid
flowchart TD
  SOURCE["Texte ou e-mail contenant des données personnelles"]
  subgraph LOCAL["Sur votre ordinateur · Lessive dans le navigateur"]
    PSEUDO["1. Pseudonymiser puis vérifier les détections"]
    MAPPING[("Correspondances conservées en mémoire")]
    REID["4. Réidentifier la réponse avec Lessive"]
    RESULT["Réponse avec les données personnelles rétablies"]
  end
  LLM["Assistant IA externe · LLM"]
  SOURCE -->|"Coller le texte"| PSEUDO
  PSEUDO -.-> MAPPING
  PSEUDO -->|"2. Copier-coller le texte vérifié avec ses repères : PERSONNE_001, EMAIL_001…"| LLM
  LLM -->|"3. Copier-coller la réponse contenant les repères"| REID
  MAPPING -.-> REID
  REID --> RESULT
```

Les échanges avec l'assistant se font par copier-coller : Lessive n'appelle aucun LLM. La table de correspondance reste sur votre ordinateur. Relisez le texte pseudonymisé avant de le transmettre ; des informations non détectées peuvent encore identifier une personne.

## CLI : masquer des fichiers locaux

Avec Node.js 26 ou plus récent, depuis le dépôt :

```bash
ONNXRUNTIME_NODE_INSTALL=skip npm ci
npm run build:cli
npm link
lessive --help
lessive app.log -o app.masque.log
cat app.log | lessive --mask-dates > app.masque.log
lessive app.log --ner ./models/Xenova/camembert-ner
lessive tidy app.log -o app.tidy.log
lessive clean app.log -o app.clean.log
```

Trois sous-commandes préparent des logs : `wash` masque toutes les données détectées, dates comprises ; `tidy` conserve les IP et les dates et masque le reste ; `clean` remplace chaque valeur par un repère stable dans le fichier (`IP_001`, `EMAIL_001`, `DATE_001`…) pour garder les corrélations, sauf les secrets, toujours masqués. Les repères ne sont pas exportés et changent d’une exécution à l’autre : `clean` n’est pas réversible. Avec une sous-commande, `--mask-dates` est refusé. Un fichier nommé `wash`, `tidy` ou `clean` s’écrit `./wash`. Les logins sont reconnus par leur contexte (`user=`, `login:`, journaux SSH et d’accès) : `[LOGIN]` ou `LOGIN_001`. Un login dérivé d’un nom complet présent dans la même ligne (`cmartin`, `claire.martin`, `martin.c`…) est rattaché à la personne.

Le CLI remplace les données détectées par leurs catégories (`[PERSONNE]`, `[EMAIL]`, `[IP]`…), sans correspondances ni réidentification. Il lit un seul fichier UTF-8 ou stdin, ligne par ligne ; les dates restent intactes sauf avec `--mask-dates`. `--language fr|en|all` filtre les règles par langue, avec `all` par défaut. `--language fr` ou `en` est un compromis entre durée et couverture : sur un fichier écrit dans une seule langue, il réduit la durée d'environ 12 %, mais des détections peuvent aussi disparaître dans ce cas (les détections changent pour 1 cas de test sur 432 avec `fr`, 1 sur 152 avec `en`). Sur un texte de l'autre langue ou qui mêle les deux, les dates écrites en toutes lettres et les mots de contexte de l'autre langue ne sont plus reconnus : les détections changent pour 39 cas sur 164 (24 %) avec `fr` et 69 sur 444 (16 %) avec `en` (voir [docs/performances-cli.md](docs/performances-cli.md)). Gardez `all` quand la couverture prime. Sans `--ner`, seules les règles sont utilisées, y compris les noms par les majuscules (suites de mots à majuscule qui contiennent un prénom ou un nom connu), et des noms peuvent rester en clair. Le modèle facultatif est lu exclusivement sur le disque, sur CPU avec des poids q8 ; si les fichiers ou le runtime CPU manquent, le CLI échoue sans téléchargement ni installation automatique. Aucune publication npm n'est prévue.

Chaque ligne est indépendante : aucune détection ne traverse les sauts de ligne. La limite est de 200 000 unités UTF-16 par ligne ; LF, CRLF, le BOM initial et l'absence de saut final sont conservés. JSON/JSONL est traité comme du texte, sans garantie de conserver un JSON valide. Relisez le résultat : le masquage ne garantit pas l'anonymat.

Préférez `--output` : la destination doit être nouvelle, et n'est publiée qu'après succès, sans écrasement possible. Le temporaire contient seulement le résultat transformé et a les permissions `0600` ; il est supprimé après les erreurs et interruptions gérées. Une coupure brutale peut le laisser sur disque. Sur stdout, une erreur tardive laisse un préfixe déjà émis : contrôlez toujours le code de sortie (`0` succès, `1` traitement, `2` arguments, `130` SIGINT). N'utilisez jamais une redirection shell vers le fichier d'entrée : le shell le tronquerait avant le démarrage de Lessive.

Le plan et les critères de recette sont dans [docs/implementation-cli.md](docs/implementation-cli.md).

## English

Lessive finds personal data in a text (names, e-mail addresses, phone numbers, IBANs, Swiss AVS and French NIR numbers, postal addresses…) and replaces it with neutral tokens such as `PERSONNE_001`, **entirely in your browser**. You paste the result into ChatGPT, Claude, Gemini or any other assistant; when the assistant answers, Lessive puts the original values back, still on your computer.

- **Local processing.** The text never leaves the browser. A Content Security Policy forbids any connection other than the app's own origin; no analytics, no remote API, no LLM. You can check this yourself (airplane-mode test, browser Network tab, the CSP in the page source): see [how to verify it yourself](docs/confidentialite.md#comment-vérifier-vous-même) (in French).
- **Rules plus a local NER model.** Validated identifiers (checksums for IBAN, AVS, NIR, SIRET…), Swiss and French formats, first-name and surname lists, capitalised multi-word names containing a listed name when no model is loaded, and an optional named-entity recognition model (CamemBERT-NER, ~114 MB, run with ONNX Runtime Web).
- **Choose what to replace.** Select categories such as identity, dates or postal addresses; unchecked categories remain readable. The choice applies to both modes and can be changed in the result preview.
- **Review before sending.** Every detection is highlighted; you can add what was missed or remove false positives.
- **Round trip.** Tokens are stable, so the assistant's answer can be re-identified; the mapping table lives only in memory, with an optional passphrase-encrypted export.
- **Works offline** once application resources are cached. Run an initial analysis with NER enabled before disconnecting if you use a model ([preparation guide, in French](docs/confidentialite.md#1-le-test-du-mode-avion)).
- **Try it with sample texts.** Eleven synthetic examples are in [docs/exemples/](docs/exemples/): seven short ones (HR e-mail, meeting notes, refund request, French administrative file, English support ticket, nginx access log, and a text that shows the limits) and four longer ones (a 22-message e-mail thread between ten people, an insurance claim file for a cross-border household, a technical incident ticket with logs and credentials, and meeting minutes).

The animated demo at the top of this page shows the four steps on a fictitious e-mail thread ([example 08](docs/exemples/08-fil-courriels-incident.txt)); you can [try it online](https://nbocquet.github.io/lessive/).

> **Lessive reduces risk; it does not anonymise.** A text without names can still identify someone (a rare job title, a place and a date). Always read the result before sending it.

The interface and most documentation are in French; detection targets French and English texts and Swiss and French identifiers. Quick start for developers: `ONNXRUNTIME_NODE_INSTALL=skip npm ci && npm run dev` (Node.js 26+). Licence: Apache 2.0. Security reports: see [SECURITY.md](SECURITY.md).

---

## Français

Lessive repère les données personnelles d'un texte (noms, courriels, téléphones, IBAN, numéros AVS et NIR, adresses postales…) et les remplace par des repères neutres comme `PERSONNE_001`, **directement dans votre navigateur**, avant que vous ne colliez le texte dans un assistant IA. Quand l'assistant répond, Lessive remet les vraies valeurs dans sa réponse, toujours sur votre ordinateur. Votre texte n'est envoyé à aucun serveur, Lessive n'appelle aucun assistant IA et ne mesure rien de votre usage.

La démonstration animée en haut de cette page montre les quatre étapes sur un fil de courriels fictif ([exemple 08](docs/exemples/08-fil-courriels-incident.txt)) ; vous pouvez [l'essayer en ligne](https://nbocquet.github.io/lessive/).

> **Lessive réduit le risque, il ne garantit pas l'anonymat.** Un texte dont on a remplacé les noms peut rester reconnaissable (une fonction, un lieu et une date suffisent parfois). Relisez toujours le résultat avant de l'envoyer. Voir [les limites](docs/limites.md).

### Utiliser Lessive

**En ligne : https://nbocquet.github.io/lessive/**. Rien à installer ; attendez « Prêt hors ligne » pour utiliser ensuite la page sans connexion. Pour mieux repérer les noms de personnes, de lieux et d'organisations, cliquez sur « Installer le modèle fourni » (environ 114 Mo, téléchargé une seule fois depuis le site, puis conservé dans le navigateur). Avant un premier usage hors ligne avec ce modèle, effectuez aussi une analyse avec NER activé pour charger son moteur et ses ressources techniques ; voir [le test du mode avion](docs/confidentialite.md#1-le-test-du-mode-avion).

Le parcours :

1. **Coller** le texte (ou importer un fichier `.txt` ou `.md`), choisir le mode et les catégories à nettoyer ; l’analyse se lance toute seule.
   - **Pseudonymisation** : chaque donnée devient un repère stable (`PERSONNE_001`, `EMAIL_001`…), ce qui permet de retrouver les valeurs dans la réponse de l'assistant.
   - **Masquage** : chaque donnée est remplacée par des astérisques, sa catégorie (`[PERSONNE]`) ou rien. Aucune correspondance n'est gardée.
   - **Catégories** : toutes sont cochées par défaut. Vous pouvez, par exemple, remplacer l’identité et les adresses postales tout en conservant les dates. Le choix reste modifiable dans le résultat, avec aperçu actualisé et nouvelle validation avant copie.
2. **Vérifier** les détections surlignées : ajouter ce qui manque (toutes les occurrences sont traitées), retirer ce qui est détecté à tort. Les noms qui pourraient désigner la même personne sont signalés « à vérifier ».
3. **Copier le texte pour l'IA** : la consigne incluse par défaut demande à l'assistant de recopier les repères tels quels.
4. **Coller la réponse** de l'assistant dans Lessive.
5. **Remettre les noms** : les repères sont remplacés par les valeurs d'origine ; un repère inconnu ou déformé est signalé, jamais remplacé sans votre action.

La table des correspondances (qui est `PERSONNE_001` ?) ne vit qu'en mémoire : recharger la page l'efface. Un export chiffré par phrase de passe permet de la conserver ; sans la phrase, le fichier est inutilisable.

**Pour essayer sans vos propres documents**, onze textes d'exemple entièrement inventés sont dans **[docs/exemples/](docs/exemples/)** :

| Exemple | Pour voir |
|---|---|
| [Courriel RH](docs/exemples/01-courriel-rh.txt) | Téléphones suisses, AVS, adresse, et l'apport du modèle sur les noms rares |
| [Compte rendu de réunion](docs/exemples/02-compte-rendu-reunion.md) | Personnes, organisations et lieux ; repères stables en Pseudonymisation |
| [Demande de remboursement](docs/exemples/03-demande-remboursement.txt) | Carte bancaire et IBAN |
| [Dossier administratif (France)](docs/exemples/04-dossier-administratif-fr.txt) | NIR, SIREN, SIRET, téléphones français |
| [Ticket de support (anglais)](docs/exemples/05-ticket-support-en.txt) | Adresses IP, URL, texte en anglais |
| [Note sans nom](docs/exemples/06-limites.txt) | Ce que Lessive ne remplace pas : une personne reconnaissable par sa situation |
| [Journal d'accès nginx](docs/exemples/07-acces-nginx.log) | Adresses IP, courriels et IBAN dans des logs ; à essayer avec le CLI |
| [Fil de courriels](docs/exemples/08-fil-courriels-incident.txt) | 22 messages, 10 personnes : une même personne sous plusieurs formes, homonymes, ordre inversé ; Pseudonymisation |
| [Dossier de sinistre](docs/exemples/09-dossier-sinistre.md) | Dossier de plusieurs pièces : AVS, NIR, IDE, SIREN, SIRET, IBAN CH et FR, cartes, plaques, adresses |
| [Ticket d'incident technique](docs/exemples/10-ticket-incident-technique.md) | Journaux, configuration, mots de passe, logins, adresses IP ; ce que les règles couvrent et ratent |
| [Procès-verbal de séance](docs/exemples/11-proces-verbal-conseil.md) | Listes de noms, communes peu connues, organisations, faux positifs sur des numéros de chapitre |

Importez-les avec « Ou importer un fichier texte », ou copiez-les dans la zone de texte. Ce que le moteur repère et manque sur chacun : [docs/exemples/README.md](docs/exemples/README.md).

### Ce que Lessive détecte

| Par des règles | Avec le modèle de reconnaissance des noms |
|---|---|
| Courriels, URL, adresses IP, téléphones suisses et français | Noms de personnes, y compris rares ou étrangers |
| IBAN, cartes bancaires, AVS, IDE, NIR, SIREN, SIRET (clés de contrôle vérifiées) | Lieux |
| Dates, adresses postales (rue, code postal et localité, case postale) | Organisations |
| Prénoms et noms de famille courants (listes Insee et OFS), titres (« M. », « Dr ») | |
| Sans le modèle : noms de deux mots ou plus à majuscule qui contiennent un prénom ou un nom des listes (« Hélène Sträuli ») | |
| Secrets techniques de forme connue (clés d'API, jetons), mots de passe annoncés | |

Sans le modèle, les règles retrouvent environ deux personnes sur trois dans les textes d'évaluation (rappel de 0,66, contre 0,57 sans les noms par les majuscules), et aucun lieu ni organisation ; avec le modèle, environ neuf sur dix ([mesures](docs/evaluation-ner.md)).

Il ne lit ni PDF, ni document Word, ni tableur, et ne comprend pas le sens du texte : une information sensible écrite en mots ordinaires (« en arrêt maladie ») reste en clair. La liste complète, en langage simple : **[docs/limites.md](docs/limites.md)**.

### Confidentialité

Le traitement a lieu dans votre navigateur : l'application ne se connecte qu'à son propre site pour charger ses fichiers, et la politique de sécurité du navigateur (CSP) interdit toute autre connexion. Le texte et la table des correspondances ne sont écrits ni dans le stockage du navigateur, ni dans des journaux. Des tests automatiques le vérifient dans Chrome à chaque changement, et vous pouvez le constater vous-même (mode avion, onglet Réseau, politique de sécurité) : [comment vérifier vous-même](docs/confidentialite.md#comment-vérifier-vous-même). GitHub, qui héberge la version en ligne, voit l'adresse IP des visiteurs et les fichiers demandés, jamais le texte. Détails : [docs/confidentialite.md](docs/confidentialite.md) ; signaler une vulnérabilité : [SECURITY.md](SECURITY.md).

### Installer en local

Prérequis : [Node.js](https://nodejs.org/) 26 ou plus récent.

```bash
ONNXRUNTIME_NODE_INSTALL=skip npm ci   # le préfixe évite des binaires inutiles au navigateur
npm run dev                            # application en développement
npm run build                          # site statique dans dist/
npm run preview                        # le site tel qu'il sera servi
```

`dist/` est un site statique : tout serveur de fichiers convient. Pour l'héberger vous-même, avec ou sans modèle fourni, ou charger un autre modèle (par exemple DistilBERT multilingue pour l'anglais) : **[docs/deploiement.md](docs/deploiement.md)**. Pour le proposer en interne dans une entreprise (nginx ou Apache, en-têtes de sécurité, accès interne, mises à jour) : **[docs/heberger-en-entreprise.md](docs/heberger-en-entreprise.md)**. Une application de bureau (Tauri) est jointe à partir de la 0.3.0 à la [page de version](https://github.com/nbocquet/lessive/releases/latest), en paquets non signés, et se construit avec `npm run tauri:build` : **[docs/desktop.md](docs/desktop.md)**.

### Documentation

| Pour… | Lire |
|---|---|
| Essayer avec des textes d'exemple | [docs/exemples/](docs/exemples/) |
| Créer, tester et partager des règles pour ses références internes | [docs/regles-personnalisees.md](docs/regles-personnalisees.md) |
| Savoir ce que Lessive peut manquer | [docs/limites.md](docs/limites.md) |
| Comprendre les garanties de confidentialité et leurs tests | [docs/confidentialite.md](docs/confidentialite.md) |
| Héberger Lessive, gérer le modèle NER | [docs/deploiement.md](docs/deploiement.md) |
| Proposer Lessive en interne dans une entreprise | [docs/heberger-en-entreprise.md](docs/heberger-en-entreprise.md) |
| Ajouter un pays ou une règle | [docs/creer-un-pack.md](docs/creer-un-pack.md) |
| Comprendre le moteur | [ARCHITECTURE.md](ARCHITECTURE.md), [docs/contrats.md](docs/contrats.md) |
| Contribuer | [CONTRIBUTING.md](CONTRIBUTING.md) |
| Mesures de qualité et de performance | [docs/evaluation-ner.md](docs/evaluation-ner.md), [docs/performances.md](docs/performances.md) |
| Décisions d'architecture | [docs/adr/](docs/adr/) |
| Historique des versions | [CHANGELOG.md](CHANGELOG.md) |
| Travaux prévus | [TODO.md](TODO.md) |

### État du projet

Version **0.3.0**. Le parcours complet, les packs Suisse et France, le modèle fourni, l'export chiffré, le fonctionnement hors ligne et le CLI (`wash`, `tidy`, `clean`) sont en place et testés. Les retours de tests sont les bienvenus : [signaler un bogue ou une détection manquée](https://github.com/nbocquet/lessive/issues/new/choose), avec des exemples inventés uniquement. Aucune relecture de sécurité indépendante n'a encore été faite : pour des données réellement sensibles, suivez les règles de votre organisation.

### Licence et attributions

Apache 2.0, voir [LICENSE](LICENSE). Les listes de prénoms et de noms viennent de l'Insee et de l'Office fédéral de la statistique ; le modèle fourni, `camembert-ner`, est sous licence MIT ; l'architecture s'inspire de [Presidio](https://github.com/data-privacy-stack/presidio) (MIT), sans en reprendre de fichier. Sources et conditions : [NOTICE](NOTICE).
