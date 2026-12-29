# Déployer Lessive et gérer le modèle NER

Lessive est un site statique : une fois construit, `dist/` se sert avec n'importe quel serveur de fichiers, sans serveur de traitement. Ce guide couvre l'auto-hébergement, le modèle de reconnaissance des noms et la publication sur GitHub Pages.

> **Équipe informatique d'une entreprise ?** Le mode d'emploi pas à pas pour proposer Lessive en interne (configurations nginx et Apache testées, en-têtes de sécurité, accès interne, mises à jour, vérification) est dans [heberger-en-entreprise.md](heberger-en-entreprise.md). Le présent document en donne les bases.

## 1. Construire le site

Prérequis : [Node.js](https://nodejs.org/) 26 ou plus récent (champ `engines` de `package.json`).

```bash
ONNXRUNTIME_NODE_INSTALL=skip npm ci
npm run build          # produit dist/
npm run preview        # sert dist/ en local pour vérifier
```

Le build par défaut ne contient **aucun modèle** : les règles fonctionnent seules, et l'utilisateur peut charger un modèle depuis son disque (section 3).

## 2. Héberger `dist/`

Conditions côté serveur :

- servir les fichiers `.wasm` avec le type `application/wasm` (ONNX Runtime Web) ;
- servir le site en HTTPS (ou sur `localhost`) : le service worker et WebCrypto l'exigent ;
- ne pas réécrire `index.html` : il porte la politique de sécurité (CSP) en balise `<meta>`. Un serveur peut la doubler par un en-tête `Content-Security-Policy` identique, jamais l'élargir ;
- le site fonctionne dans un sous-dossier (chemins relatifs), comme `https://exemple.org/lessive/`.

Exemple minimal avec nginx :

```nginx
location /lessive/ {
    alias /srv/lessive/dist/;
    types { application/wasm wasm; }
    add_header X-Content-Type-Options nosniff;
}
```

Pour vérifier une installation : ouvrez les outils de développement du navigateur, onglet Réseau, faites une analyse et une réidentification ; aucune requête ne doit partir vers un autre domaine.

### Référencement et partage

Les métadonnées de recherche, de partage et les données structurées sont dans `src/web/index.html` ; la page contient une courte présentation lisible sans exécuter l'application. L'aperçu de partage est `src/web/public/social-preview.png` (1200 × 630), sa source vectorielle `scripts/assets/social-preview.svg`. L'URL de référence est `https://nbocquet.github.io/lessive/` : pour une autre installation publique, adaptez ensemble les URL de `index.html` et de `src/web/public/sitemap.xml` avant le build.

## 3. Le modèle de reconnaissance des noms (NER)

Les règles (courriels, IBAN, AVS, téléphones, dates, adresses, prénoms courants…) fonctionnent sans modèle. Le modèle améliore nettement la détection des noms de personnes, de lieux et d'organisations (voir [evaluation-ner.md](evaluation-ner.md)). Il s'exécute localement, en WebAssembly, et n'est jamais versionné dans le dépôt.

Le moteur NER et ses ressources techniques se chargent au premier usage depuis l'origine de l'application. Avant de vérifier le fonctionnement hors ligne avec un modèle, attendez « Prêt hors ligne » et effectuez une première analyse avec NER activé, même si les fichiers du modèle ont déjà été installés ou choisis sur le disque. Ces chargements n'envoient ni texte ni règles ; voir [le test du mode avion](confidentialite.md#1-le-test-du-mode-avion).

| Modèle | Langues | Taille | Licence |
|---|---|---|---|
| `Xenova/camembert-ner` | français (anglais plus faible) | environ 114 Mo | MIT : **fourni par la version en ligne** |
| `Xenova/distilbert-base-multilingual-cased-ner-hrl` | français, anglais et autres | environ 138 Mo | AFL-3.0 : à charger soi-même |

Le choix est expliqué dans les [ADR 0001](adr/0001-modele-ner.md) et [0004](adr/0004-modele-fourni-pages.md).

### Option A : fournir le modèle avec le site

C'est ce que fait la version en ligne. Le modèle est téléchargé au build, vérifié par ses sommes SHA-256 (`scripts/bundled-model/camembert-ner.json`), puis copié dans `dist/models/bundled/` avec sa licence :

```bash
node scripts/fetch-bundled-model.ts models/Xenova/camembert-ner
LESSIVE_BUNDLED_MODEL=models/Xenova/camembert-ner npm run build
```

L'application propose alors « Installer le modèle fourni ». Rien n'est téléchargé avant ce clic, hormis une fiche de moins d'un kilo-octet ; le modèle est ensuite conservé dans le cache du navigateur et fonctionne hors ligne. En redistribuant le modèle, vous acceptez ses conditions (MIT : conserver la mention de copyright et le texte de la licence, servis avec lui).

### Option B : l'utilisateur charge son modèle

Téléchargez les fichiers `config.json`, `tokenizer.json`, `tokenizer_config.json`, `special_tokens_map.json` et `onnx/model_quantized.onnx`, par exemple avec l'outil `hf` (`pip install -U "huggingface_hub[cli]"`) :

```bash
hf download Xenova/distilbert-base-multilingual-cased-ner-hrl \
  --local-dir models/Xenova/distilbert-base-multilingual-cased-ner-hrl \
  --include "config.json" --include "tokenizer.json" --include "tokenizer_config.json" \
  --include "special_tokens_map.json" --include "onnx/model_quantized.onnx"
```

Puis, dans l'application : Réglages, « Charger le modèle depuis mon ordinateur », et sélectionnez le dossier. Le modèle est validé, puis gardé dans le cache du navigateur : une seule sélection suffit tant que ce cache n'est pas vidé. Le modèle reste soumis à sa propre licence, que l'utilisateur accepte en le téléchargeant.

En développement, un modèle placé dans `models/` est servi par Vite et proposé par le bouton « Utiliser le modèle de développement » (voir [models/README.md](../models/README.md)).

## 4. Publication sur GitHub Pages

Le workflow `.github/workflows/pages.yml` publie la branche `main` à chaque poussée : lint, vérification des types, tests unitaires, téléchargement et vérification du modèle, tests de bout en bout dans Chrome (dont l'installation du modèle fourni), build avec le modèle, puis déploiement. Une somme SHA-256 différente fait échouer la publication.

Pour un fork : dans Settings → Pages, choisissez la source **GitHub Actions**, puis adaptez les URL de référence (section 2).

Quotas indicatifs de GitHub Pages : site de 1 Go au plus, environ 100 Go de bande passante par mois, soit de l'ordre de 800 premières installations du modèle par mois ; le cache du navigateur évite les retéléchargements.

### Reprendre une publication partielle

À la fusion dans `main` d'une nouvelle version, `release.yml` crée l'étiquette et la page de version puis lance `desktop.yml`, qui y joint les installeurs ; `pages.yml` publie le site, indépendamment. Une étape peut échouer sans les autres. Ne déplacez pas et ne recréez pas une étiquette publiée. Relancer `release.yml` ne répare rien une fois l'étiquette créée : il ne fait alors plus rien.

Dans tous les cas, commencez par vérifier ce qui est publié (adaptez `TAG`) :

```bash
TAG=v0.3.0
git fetch origin --tags
git rev-parse "$TAG^{commit}"                 # doit être le commit de fusion de la version
git show "$TAG:package.json" | grep '"version"'
gh release view "$TAG" --json url,assets --jq '.url, .assets[].name'
```

**Page de version créée, installeurs absents ou incomplets.** Si `desktop.yml` n'a pas démarré, lancez-le sur l'étiquette vérifiée :

```bash
gh workflow run desktop.yml --ref main -f tag="$TAG"
```

S'il a démarré et que des jobs ont échoué, lisez l'erreur puis relancez seulement ceux-là :

```bash
gh run list --workflow desktop.yml --limit 5
gh run view <run-id> --log-failed
gh run rerun <run-id> --failed
```

Contrôlez ensuite la liste des fichiers de la page : nsis et msi (Windows), dmg (macOS), AppImage et deb (Linux).

**Étiquette présente, page de version absente** (`gh release view` répond « release not found »). Recréez la page avec les notes du commit étiqueté (même extraction que `release.yml`), puis lancez `desktop.yml` :

```bash
git show "$TAG:CHANGELOG.md" | awk -v v="${TAG#v}" '
  $0 ~ "^## \\[" v "\\]" { on = 1; next }
  on && /^## \[/ { exit }
  on && /^\[[^]]+\]: / { exit }
  on { print }
' > /tmp/notes.md
test -s /tmp/notes.md &&
  gh release create "$TAG" --verify-tag --title "Lessive $TAG" --notes-file /tmp/notes.md
gh workflow run desktop.yml --ref main -f tag="$TAG"
```

Une étiquette poussée à la main déclenche `desktop.yml`, qui peut créer la page sans les notes : dans ce cas, remplacez `gh release create …` par `gh release edit "$TAG" --notes-file /tmp/notes.md`.

**Échec de la publication du site (Pages).** Diagnostiquez d'abord, sur le commit publié :

```bash
SHA=$(git rev-parse "$TAG^{commit}")
gh run list --workflow pages.yml --commit "$SHA"
gh run view <run-id> --log-failed
git ls-remote origin refs/heads/main          # main a-t-il avancé depuis ?
```

Si `main` est toujours sur `$SHA`, corrigez la cause extérieure (panne, téléchargement du modèle) puis relancez cette exécution, qui reconstruit le même commit :

```bash
gh run rerun <run-id> --failed
gh run watch <run-id> --exit-status
```

Si seul le déploiement a échoué et que l'artefact du build a expiré (conservé un jour par défaut), relancez tout : `gh run rerun <run-id>`. Si `main` a avancé, ne relancez pas l'ancienne exécution, qui remettrait en ligne un état plus ancien : traitez l'exécution de la dernière poussée. Si la cause est dans le code, corrigez-la par une demande de fusion.

Contrôlez enfin la version réellement servie (le site affiche aussi « Lessive X.Y.Z » en bas de page ; rechargez-le deux fois, à cause du service worker) :

```bash
URL=https://nbocquet.github.io/lessive/
JS=$(curl -fsS "$URL?v=$(date +%s)" | grep -o 'assets/index-[^"]*\.js')
curl -fsS "$URL$JS" | grep -o 'Lessive [0-9]*\.[0-9]*\.[0-9]*' | head -1
```

## 5. Confidentialité d'une installation publique

L'hébergeur voit, comme pour tout site, l'adresse IP des visiteurs, leur navigateur et les fichiers demandés (dont le modèle, s'il est installé). Il ne voit jamais le texte. Lessive n'ajoute ni cookie ni mesure d'audience. Pour une organisation, un hébergement interne évite même ces journaux. Voir [confidentialite.md](confidentialite.md).
