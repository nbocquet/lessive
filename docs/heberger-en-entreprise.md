# Héberger Lessive en entreprise

Ce mode d'emploi s'adresse à une équipe informatique (DSI, administrateur système) qui veut proposer Lessive en interne : un site statique, sur un serveur de l'entreprise, accessible depuis le réseau interne ou un VPN. Il se suit pas à pas et ne répète pas [deploiement.md](deploiement.md), à qui il renvoie pour le détail de la construction, du modèle de reconnaissance des noms et de l'hébergement dans un sous-dossier.

Lessive remplace les données personnelles d'un texte dans le navigateur de l'utilisateur, avant qu'il ne le colle dans un assistant IA. L'hébergement ne change pas cela : le serveur ne reçoit jamais le texte. Il sert seulement les fichiers de l'application.

## 1. Pourquoi l'héberger soi-même

- **Pas de dépendance à GitHub Pages.** La version publique est servie par GitHub ; la vôtre l'est par votre infrastructure, avec vos propres disponibilités, quotas et règles de conservation des journaux.
- **La confiance repose sur votre infrastructure.** Vous construisez le site depuis les sources d'une version précise, vous en gardez les empreintes, vous maîtrisez la politique de sécurité envoyée avec les pages. C'est la parade que recommandent [SECURITY.md](../SECURITY.md) et [confidentialite.md](confidentialite.md) contre un hébergeur compromis : celui-ci devient le vôtre.
- **Pas de journaux chez un tiers.** Les adresses IP et les fichiers demandés restent dans vos journaux (section 5).
- **Vos propres règles.** Un pack de règles sert à reconnaître vos formats internes (numéros de dossier, références clients). Les packs sont des données JSON compilées dans le site : voir [creer-un-pack.md](creer-un-pack.md). Aujourd'hui, un utilisateur ne peut pas en importer ; la déclaration de règles dans l'interface est à l'étude dans le ticket [#77](https://github.com/nbocquet/lessive/issues/77). Ajouter un pack revient donc à tenir un fork du dépôt et à reconstruire le site (section 6).

## 2. Prérequis

| Où | Quoi |
|---|---|
| Machine de construction | [Node.js](https://nodejs.org/) **26 ou plus récent** (champ `engines` de `package.json`, fichier `.nvmrc`), `npm`, `git`. Un accès à Internet pendant la construction (dépôt GitHub, registre npm, et Hugging Face si vous fournissez le modèle). |
| Serveur | Un serveur web **statique** quelconque : nginx, Apache, IIS, un stockage objet derrière un répartiteur… Aucun Node, aucune base de données, aucun traitement côté serveur. Les exemples de ce guide sont pour nginx et Apache. |
| Réseau | **HTTPS**, avec un certificat que les postes reconnaissent (autorité de certification de l'entreprise comprise). Le service worker, qui permet le mode hors ligne, et WebCrypto (export chiffré) n'existent que dans un contexte sécurisé : HTTPS ou `localhost`. Avec un certificat non reconnu, l'application s'ouvre peut-être, mais le mode hors ligne ne s'installe pas. |
| Nom de domaine | Un nom dédié (`lessive.example.com` dans ce guide) est le plus simple. Un sous-dossier fonctionne aussi (voir [deploiement.md](deploiement.md), section 2). |

La construction et le service sont deux étapes séparées : on peut construire sur un poste ou dans une chaîne d'intégration, puis copier `dist/` sur le serveur.

## 3. Récupérer une version, construire, vérifier

Travaillez toujours depuis une **version publiée** (étiquette `vX.Y.Z`, listée dans les versions du dépôt et dans le [CHANGELOG](../CHANGELOG.md)), jamais depuis `main`, qui peut contenir des changements non publiés.

```bash
git clone --branch v0.2.0 --depth 1 https://github.com/nbocquet/lessive.git   # remplacez par la dernière version
cd lessive
git log -1 --format='%H %d'          # notez l'empreinte du commit, à comparer avec la page de la version
ONNXRUNTIME_NODE_INSTALL=skip npm ci
```

Le préfixe `ONNXRUNTIME_NODE_INSTALL=skip` évite le téléchargement de binaires inutiles au navigateur ; les scripts d'installation des dépendances sont refusés par `package.json` (`allowScripts`), n'en approuvez aucun sans lire ce qu'il fait.

**Vérifier avant de construire :**

```bash
npm run lint
npm run typecheck
npm test
npm run test:e2e        # facultatif : confidentialité de bout en bout dans Chrome (CHROME_PATH si Chrome n'est pas trouvé)
```

Les tests qui ont besoin d'un modèle de reconnaissance des noms sont sautés avec un message quand il est absent : ce n'est pas un échec. `npm run test:e2e` reconstruit et **vide `dist/`** : lancez-le avant la construction finale, jamais après. Sans Chrome, les tests e2e sont sautés, et la garantie qu'ils portent n'est alors pas vérifiée ([confidentialite.md](confidentialite.md)).

### Construction, avec ou sans modèle

**Option B : sans modèle fourni (construction par défaut).** Les règles (courriels, IBAN, AVS, téléphones, dates, adresses, noms courants…) fonctionnent seules. Chaque utilisateur peut charger un modèle depuis son disque.

```bash
npm run build           # produit dist/, environ 28 Mo
```

**Option A : avec le modèle fourni.** `Xenova/camembert-ner` (français ; MIT) est téléchargé, vérifié par ses sommes SHA-256 (`scripts/bundled-model/camembert-ner.json`) puis copié dans `dist/models/bundled/` avec sa licence. Seule la machine de construction contacte Hugging Face ; l'application, elle, ne lit le modèle que sur votre serveur.

```bash
node scripts/fetch-bundled-model.ts models/Xenova/camembert-ner
LESSIVE_BUNDLED_MODEL=models/Xenova/camembert-ner npm run build
```

Si la machine de construction n'a pas accès à Hugging Face, déposez à la main, à l'emplacement `models/Xenova/camembert-ner/`, les cinq fichiers listés dans `scripts/bundled-model/camembert-ner.json` : la construction recalcule leurs sommes et s'arrête si l'une diffère (voir [models/README.md](../models/README.md)). Les détails des deux options sont dans [deploiement.md](deploiement.md), section 3.

**Taille.** `dist/` pèse environ 28 Mo sans modèle (dont 27 Mo de WebAssembly d'ONNX Runtime, qui se compressent à environ 7 Mo). Avec le modèle fourni, comptez environ 114 Mo de plus : `dist/` fait alors environ 142 Mo. Le modèle n'est téléchargé que lorsqu'un utilisateur clique sur « Installer le modèle fourni », une seule fois, puis il reste dans le cache de son navigateur. Pour 1 000 utilisateurs, cela représente environ 114 Go de trafic interne au total, étalés dans le temps. DistilBERT multilingue (environ 138 Mo, AFL-3.0) n'est pas fourni par le build : c'est l'option B, que chaque utilisateur charge lui-même.

La licence du modèle fourni (MIT) impose de conserver sa mention de copyright et son texte, que le build copie à côté du modèle (`models/bundled/LICENSE.txt`). Le corpus d'entraînement du modèle est dérivé de Wikipédia et l'effet de ses conditions sur les poids n'est pas tranché : l'[ADR 0004](adr/0004-modele-fourni-pages.md) recommande de le faire confirmer par un juriste avant un usage institutionnel.

### Garder les empreintes

Pour détecter une modification de `dist/` sur le serveur, enregistrez ses empreintes à la construction, puis comparez-les plus tard :

```bash
(cd dist && find . -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum) > dist.sha256
# copiez dist.sha256 sur le serveur ; dans le dossier de la version : sha256sum --check ../dist.sha256
```

Deux constructions consécutives de la même version, sur la même machine, ont donné les mêmes empreintes. Nous n'avons pas vérifié que deux machines différentes (autre version de Node ou de npm) donnent le même résultat : ne concluez pas à une altération sur une seule différence entre deux constructions, comparez toujours au fichier fabriqué pour le déploiement.

### Déployer par dossier de version

Copiez chaque version dans son dossier et faites pointer un lien symbolique dessus :

```bash
rsync -a dist/ serveur:/srv/lessive/releases/v0.2.0/
ssh serveur 'ln -sfn /srv/lessive/releases/v0.2.0 /srv/lessive/current'
```

Les exemples ci-dessous servent `/srv/lessive/current`. Le dossier de la **version précédente sert au retour arrière** : il tient en un `ln -sfn` vers l'ancien dossier. Il ne sert pas, en revanche, à ses anciens fichiers : une fois le lien basculé, plus rien de l'ancienne version n'est joignable sous son adresse publique.

Conséquence : un onglet resté ouvert sur l'ancienne version, qui réclame encore un fichier dont le nom (avec empreinte) a changé, reçoit une 404 ; il faut alors recharger la page, ce qui **vide la session** en cours (le texte n'est jamais conservé). Planifiez donc les bascules hors des heures d'usage, ou, pour **promettre la continuité des onglets ouverts**, il faut en plus : (1) garder les anciennes ressources adressables, par exemple en copiant `assets/` de la nouvelle version par-dessus un dossier qui conserve les fichiers des précédentes pendant quelques jours ; (2) faire la bascule de façon atomique : `ln -sfn` seul n'est pas atomique (il supprime puis recrée le lien) ; créez un lien temporaire puis remplacez-le d'un seul coup, `ln -sfn … current.tmp && mv -T current.tmp current` (GNU `mv`). Ce schéma de continuité n'a pas été essayé ici.

## 4. Configuration du serveur

### Ce que le serveur doit faire

1. **Servir `dist/` tel quel**, avec le type MIME `application/wasm` pour `.wasm` et un type JavaScript (`text/javascript`) pour `.mjs` : ONNX Runtime est chargé comme module depuis `ort/` et le navigateur refuse un module d'un autre type. `.onnx` et `.json` ont leurs types habituels.
2. **Répondre 404 aux fichiers absents, jamais `index.html`** : l'application lit `models/bundled/bundle.json` pour savoir si un modèle est fourni, et attend un 404 quand il ne l'est pas. Pas de réécriture « application monopage ».
3. **Répéter en en-tête HTTP la politique de sécurité (CSP) de la balise `<meta>` de `src/web/index.html`**, mot pour mot, avec `frame-ancestors 'none'` en plus : la balise ne couvre pas `frame-ancestors`, qui empêche d'afficher Lessive dans le cadre d'une autre page ([SECURITY.md](../SECURITY.md)). Un en-tête s'ajoute à la balise, il ne la remplace pas : les deux s'appliquent. Ne l'élargissez jamais.
4. **Cache.** `assets/` : les noms contiennent une empreinte du contenu, cache d'un an **pour une réponse valide seulement** (200, 206, 304) ; une erreur (404, 403…) est revalidée, sinon une 404 gardée un an dans un cache continuerait à masquer le fichier une fois publié. `index.html`, `sw.js`, `ort/` et `models/` : mêmes noms d'une version à l'autre, le navigateur doit **revalider** à chaque fois (`no-cache`, qui n'interdit pas le cache : il oblige à demander « a-t-il changé ? » et à recevoir un 304 sans corps).
5. **Compresser** les fichiers texte et le `.wasm` (27 Mo, environ 7 Mo une fois compressé). Le modèle `.onnx` n'est pas compressé dans ces exemples : le gain n'a pas été mesuré.
6. **Ne jamais journaliser autre chose que les fichiers demandés.** Le texte traité ne passe pas par le serveur, mais autant que les journaux ne gardent ni paramètres d'adresse, ni référent.

Le texte de la CSP ci-dessous est recopié depuis `src/web/index.html` ; **vérifiez-la à chaque mise à jour** (section 6).

### nginx

Deux fichiers : la configuration du site et un fichier d'en-têtes inclus dans chaque `location`. C'est nécessaire : en nginx, un `add_header` écrit dans un bloc `location` **remplace** tous ceux du bloc parent. Si vous déclarez les en-têtes de sécurité au niveau de `server` et un `Cache-Control` dans une `location`, la CSP disparaît des réponses de cette `location`, sans erreur.

`/etc/nginx/conf.d/lessive.conf` (inclus dans le bloc `http` de `nginx.conf`) :

```nginx
# /etc/nginx/conf.d/lessive.conf : inclus dans le bloc http de nginx.conf

# Cache des fichiers de assets/ : un an pour une réponse valide, revalidation pour une erreur
# (une 404 mise en cache un an resterait en place après la publication du fichier).
map $status $lessive_assets_cache {
    200     "public, max-age=31536000, immutable";
    206     "public, max-age=31536000, immutable";
    304     "public, max-age=31536000, immutable";
    default "no-cache";
}

# Types MIME que mime.types ne couvre pas toujours : le .mjs d'ONNX Runtime doit être servi comme du
# JavaScript (le navigateur refuse un module d'un autre type), le .wasm comme application/wasm.
types {
    application/wasm          wasm;
    text/javascript           mjs;
    application/octet-stream  onnx;
}

# Journal minimal : adresse, date, méthode, chemin sans paramètres, code, taille. Ni référent ni agent.
log_format lessive '$remote_addr [$time_local] $request_method $uri $status $body_bytes_sent';

server {
    listen 80;
    listen [::]:80;
    server_name lessive.example.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl;
    listen [::]:443 ssl;
    http2 on;
    server_name lessive.example.com;

    ssl_certificate     /etc/ssl/lessive/fullchain.pem;
    ssl_certificate_key /etc/ssl/lessive/privkey.pem;
    ssl_protocols       TLSv1.2 TLSv1.3;

    root  /srv/lessive/current;   # lien symbolique vers la version construite (dist/)
    index index.html;

    access_log /var/log/nginx/lessive.access.log lessive;
    error_log  /var/log/nginx/lessive.error.log warn;

    # Compression : le .wasm d'ONNX Runtime passe de 27 Mo à environ 7 Mo.
    gzip            on;
    gzip_vary       on;
    gzip_min_length 1024;
    gzip_comp_level 5;
    gzip_types      application/wasm application/javascript text/javascript text/css
                    application/json image/svg+xml application/xml;

    # Les fichiers absents répondent 404, jamais index.html : l'application s'en sert pour savoir
    # si le modèle fourni existe (models/bundled/bundle.json).
    location / {
        try_files $uri $uri/ =404;
        include /etc/nginx/snippets/lessive-headers.conf;
        add_header Cache-Control "no-cache" always;
    }

    # Fichiers dont le nom contient une empreinte du contenu : jamais modifiés, cache d'un an.
    location /assets/ {
        try_files $uri =404;
        include /etc/nginx/snippets/lessive-headers.conf;
        add_header Cache-Control $lessive_assets_cache always;
    }

    # Mêmes noms d'une version à l'autre (ort/, models/bundled/, sw.js, index.html) : le navigateur
    # revalide à chaque fois (réponse 304 sans corps si rien n'a changé).
    location ~ ^/(ort/|models/|sw\.js$|index\.html$) {
        try_files $uri =404;
        include /etc/nginx/snippets/lessive-headers.conf;
        add_header Cache-Control "no-cache" always;
    }
}
```

`/etc/nginx/snippets/lessive-headers.conf` :

```nginx
# /etc/nginx/snippets/lessive-headers.conf
# add_header d'un bloc location REMPLACE ceux du bloc parent : ce fichier est donc inclus dans chaque
# location (voir lessive.conf). Ne les déclarez pas au niveau de server.

# Exactement la CSP de la balise <meta> de src/web/index.html, plus frame-ancestors (que la balise ignore).
add_header Content-Security-Policy "default-src 'self'; connect-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" always;
add_header X-Content-Type-Options "nosniff" always;
add_header Referrer-Policy "no-referrer" always;
add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
# HSTS : le navigateur refusera HTTP pendant un an. Retirez cette ligne si le site doit rester joignable en HTTP.
add_header Strict-Transport-Security "max-age=31536000" always;
```

Mettez en service :

```bash
sudo nginx -t && sudo systemctl reload nginx
```

`nginx -t` peut afficher `duplicate extension "wasm"` : c'est un avertissement sans conséquence quand le `mime.types` de votre distribution connaît déjà `wasm` ; il est là parce que les versions plus anciennes ne le connaissent pas.

### Apache

Un seul fichier suffit : `Header always set` s'applique à toutes les réponses, y compris les 404.

`/etc/apache2/sites-available/lessive.conf` :

```apache
# /etc/apache2/sites-available/lessive.conf   (a2ensite lessive)
# Modules : ssl, headers, deflate (mime, dir, alias et log_config sont chargés par défaut)
#   a2enmod ssl headers deflate

# Journal minimal : adresse, date, méthode, chemin sans paramètres, code, taille. Ni référent ni agent.
LogFormat "%h %t %m %U %>s %B" lessive

<VirtualHost *:80>
    ServerName lessive.example.com
    Redirect permanent / https://lessive.example.com/
</VirtualHost>

<VirtualHost *:443>
    ServerName lessive.example.com

    SSLEngine on
    SSLCertificateFile    /etc/ssl/lessive/fullchain.pem
    SSLCertificateKeyFile /etc/ssl/lessive/privkey.pem
    SSLProtocol           all -SSLv3 -TLSv1 -TLSv1.1

    # Lien symbolique vers la version construite (dist/)
    DocumentRoot /srv/lessive/current
    <Directory /srv/lessive/current>
        Options -Indexes -MultiViews +FollowSymLinks
        AllowOverride None
        Require all granted
        DirectoryIndex index.html
    </Directory>

    CustomLog /var/log/apache2/lessive.access.log lessive
    ErrorLog  /var/log/apache2/lessive.error.log

    # Types MIME : le .mjs d'ONNX Runtime doit être servi comme du JavaScript (le navigateur refuse
    # un module d'un autre type), le .wasm comme application/wasm.
    AddType application/wasm         .wasm
    AddType text/javascript          .js .mjs
    AddType application/octet-stream .onnx

    # Compression : le .wasm d'ONNX Runtime passe de 27 Mo à environ 7 Mo.
    DeflateCompressionLevel 5
    # Apache 2.4.58 ou plus : décommentez pour que la revalidation des fichiers compressés réponde
    # 304 (sans cette ligne, elle renvoie le fichier entier). Testé avec Apache 2.4.67.
    #DeflateAlterETag NoChange
    AddOutputFilterByType DEFLATE text/html text/css text/javascript application/javascript \
        application/json application/wasm image/svg+xml application/xml text/xml

    # Exactement la CSP de la balise <meta> de src/web/index.html, plus frame-ancestors (que la balise ignore).
    Header always set Content-Security-Policy "default-src 'self'; connect-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
    Header always set X-Content-Type-Options "nosniff"
    Header always set Referrer-Policy "no-referrer"
    Header always set Permissions-Policy "camera=(), microphone=(), geolocation=()"
    # HSTS : le navigateur refusera HTTP pendant un an. Retirez cette ligne si le site doit rester joignable en HTTP.
    Header always set Strict-Transport-Security "max-age=31536000"

    # Cache. Par défaut le navigateur revalide à chaque fois (réponse 304 sans corps si rien n'a
    # changé) : index.html, sw.js, ort/ et models/bundled/ gardent le même nom d'une version à l'autre.
    Header always set Cache-Control "no-cache"
    # Fichiers dont le nom contient une empreinte du contenu : jamais modifiés, cache d'un an, mais
    # seulement pour une réponse valide : une erreur (404, 403…) garde le « no-cache » ci-dessus.
    <Location "/assets/">
        Header always set Cache-Control "public, max-age=31536000, immutable" "expr=%{REQUEST_STATUS} == 200 || %{REQUEST_STATUS} == 206 || %{REQUEST_STATUS} == 304"
    </Location>
</VirtualHost>
```

Mettez en service :

```bash
sudo a2enmod ssl headers deflate
sudo a2ensite lessive
sudo apachectl configtest && sudo systemctl reload apache2
```

Un fichier `.htaccess` n'est pas utile ici (`AllowOverride None`) : mettre la configuration dans le fichier du site est plus sûr et plus rapide.

### Autres serveurs

Reprenez la liste « Ce que le serveur doit faire ». Deux pièges sont communs à tous : un serveur ou un répartiteur qui ajoute sa propre CSP (le navigateur applique alors **toutes** les politiques, la plus restrictive gagne, et un écart avec celle de Lessive peut casser l'application sans message clair) et un cache intermédiaire qui ignorerait `no-cache` sur `sw.js`.

### Ce qui a été testé, et ce qui ne l'a pas été

Les deux configurations ci-dessus ont été essayées sur un `dist/` construit à partir de ce dépôt (version 0.2.0, sans modèle fourni), avec un certificat auto-signé, des ports et des chemins adaptés à un essai local (8443 pour nginx 1.31.10, 9443 pour Apache 2.4.67 sous macOS).

| Vérification | nginx | Apache |
|---|---|---|
| Syntaxe de la configuration (`nginx -t`, `httpd -t`) | testé | testé |
| Redirection HTTP vers HTTPS | testé | testé |
| Types MIME de chaque fichier de `dist/` (`.wasm`, `.mjs`, `.js`, `.css`, `.svg`, `.png`…) et d'un faux `.onnx` | testé | testé |
| En-tête CSP égal, caractère pour caractère, à la balise `<meta>` de `index.html` plus `frame-ancestors 'none'`, sur **chaque** fichier de `dist/` | testé | testé |
| Autres en-têtes (`X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, `Strict-Transport-Security`) | testé | testé |
| `Cache-Control` : `immutable` pour `assets/` (200, 206 et 304), `no-cache` ailleurs et sur toute erreur (404 sur `/assets/absent.js`, 403 par restriction d'adresse) | testé | testé |
| 404 pour un fichier absent (pas de repli sur `index.html`) ; pas de liste de fichiers pour un dossier (404 ici ; Apache répond souvent 403) | testé | testé |
| Compression du `.wasm` (27 Mo vers 6,8 Mo) et réponse 304 sur un fichier compressé | testé | testé (avec `DeflateAlterETag NoChange`, Apache 2.4.58 ou plus) |
| Journal sans paramètres d'adresse (`?q=…` absent) | testé | testé |
| Restriction par adresse (section 5) : 403 hors liste, 200 dans la liste | testé | testé |
| Chrome ouvre le site servi en HTTPS et affiche l'application | testé | testé |
| Analyse complète d'un texte, installation du service worker et mode hors ligne derrière ce serveur | testé **par un relecteur** (voir ci-dessous) ; non testé dans l'essai de l'auteur (le certificat auto-signé empêche le service worker) | testé **par un relecteur** |
| Envoi du modèle fourni (114 Mo) et son installation | testé **par un relecteur** avec le vrai modèle ; la compression du `.onnx` n'est pas mesurée | testé **par un relecteur** |
| Configuration avec le certificat, les chemins et les ports de production | **non testé** | **non testé** |
| Autres versions de nginx et d'Apache, autres systèmes (IIS, Caddy, répartiteurs) | **non testé** | **non testé** |
| `SSLProtocol` TLS 1.3 sur Apache (le `httpd` de macOS n'est pas compilé avec) | — | **non testé** : la ligne `SSLProtocol all -SSLv3 -TLSv1 -TLSv1.1` du guide est valide partout, TLS 1.3 s'active avec une version récente d'OpenSSL |

Un relecteur a ensuite rejoué les deux configurations avec le vrai modèle fourni et le mode hors ligne : tout fonctionne. Cet essai n'avait **aucun proxy d'authentification** ni certificat client (section 5).

Dans tous les cas, **faites votre propre vérification** avec la section 7.

## 5. Accès interne

**Réseau.** Le plus simple et le plus robuste : n'exposer le site que sur le réseau interne ou derrière le VPN de l'entreprise, par le pare-feu ou le répartiteur. Une restriction par adresse au niveau du serveur est un filet de plus (essayée avec nginx et Apache : 403 hors liste, 200 dans la liste) :

```nginx
# nginx : dans le bloc server, avant root
allow 10.0.0.0/8;
allow 192.168.0.0/16;
deny  all;
```

```apache
# Apache : dans <Directory>, à la place de « Require all granted »
Require ip 10.0.0.0/8 192.168.0.0/16
```

**Authentification facultative.** Lessive n'a ni compte ni mot de passe, et n'en a pas besoin : le texte ne passe pas par le serveur. Si l'entreprise veut malgré tout réserver le site à ses agents, placez le contrôle **devant** : un reverse proxy d'entreprise (SSO, OIDC, Kerberos) ou un certificat client (TLS mutuel).

> **Limite à tester : l'authentification et le mode hors ligne.** À l'installation, le service worker télécharge lui-même les fichiers de l'application et les range dans son cache (`fetch` avec `credentials: "omit"` dans `src/web/public/sw.js`), et il ne retient que des réponses 200 non redirigées. Si un contrôle exige un cookie, une redirection vers une page de connexion ou une authentification HTTP (Basic, jeton) sur ces fichiers, la mise en cache peut échouer : l'application fonctionne alors en ligne, mais l'indicateur peut rester sur « Préparation… » ou ne pas apparaître, et le mode hors ligne n'est pas disponible. Ce comportement est déduit de la lecture du code ; **il n'a été essayé derrière aucun proxy d'authentification**.
>
> Le **TLS mutuel** est une configuration à **valider avec les navigateurs de l'entreprise**, pas une parade garantie : la [norme Fetch](https://fetch.spec.whatwg.org/#credentials) compte les certificats client parmi les identifiants, donc `credentials: "omit"` ne permet pas de conclure qu'ils seront envoyés (ou non) pour les requêtes du service worker. Quelle que soit la méthode, vérifiez avec la procédure « Mode avion » de la section 7, sur les navigateurs et les postes réellement utilisés. Si la mise en cache échoue, laissez les fichiers statiques sans contrôle d'authentification et protégez l'accès au niveau du réseau.

**Journaux.** Un serveur web journalise l'adresse IP du poste, la date, la méthode, l'adresse demandée, le code de réponse et la taille. Pour Lessive, cela se limite à des lignes comme :

```text
10.1.2.3 [04/Dec/2026:09:12:41 +0100] GET /assets/index-Daj4ewD7.js 200 156680
```

Ces lignes disent qu'un poste a ouvert l'application ou installé le modèle, pas ce qu'il en a fait : **le texte traité, les valeurs détectées et la table de correspondance ne transitent jamais par le serveur** (règles R1 et R5, vérifiées par les tests de bout en bout de [confidentialite.md](confidentialite.md)). Les formats de journal des exemples ci-dessus excluent déjà le référent et l'agent utilisateur, et l'adresse demandée est écrite sans ses paramètres. Pour le reste, appliquez la politique de conservation habituelle de l'entreprise aux journaux d'accès : ce sont des données personnelles (adresses IP, date d'usage d'un outil), à traiter comme telles, par exemple avec une rotation courte.

Un répartiteur ou un reverse proxy placé devant le serveur a ses propres journaux : appliquez-leur la même règle (adresses demandées sans paramètres, pas de corps de requête). Même un proxy qui déchiffre le trafic TLS ne verrait que des demandes de fichiers statiques : le texte ne quitte pas le navigateur.

## 6. Mises à jour

1. **Suivre les versions.** Abonnez-vous aux versions du dépôt (« Watch », puis « Releases » sur GitHub) et lisez le [CHANGELOG](../CHANGELOG.md) : en 0.x, il signale tout changement du format des exports chiffrés ou des repères (`PERSONNE_001`), qui pourrait empêcher de rouvrir un export fait avec une autre version.
2. **Reconstruire** la nouvelle étiquette (section 3), vérifier, copier dans un nouveau dossier `releases/vX.Y.Z/`, puis basculer le lien `current`. Si vous avez des packs maison, rebasez votre fork sur la nouvelle étiquette et relancez leurs tests (`npm test`).
3. **Contrôler la CSP.** Comparez la CSP de la balise `<meta>` de la nouvelle version avec celle de votre configuration :

   ```bash
   grep -o "default-src[^\"]*" dist/index.html
   ```

   Si elle a changé, mettez à jour `lessive-headers.conf` (nginx) ou `lessive.conf` (Apache) **avant** de basculer ; ne gardez pas une CSP plus large que celle de la balise. Le dépôt s'interdit d'élargir la CSP (R1), un changement est donc rare et décrit dans le CHANGELOG.
4. **Ce que voient les utilisateurs.** La page `index.html` est demandée au réseau à chaque ouverture (le service worker la sert depuis son cache seulement hors ligne) : au **rechargement suivant**, un utilisateur en ligne reçoit la nouvelle version. Le service worker, lui, est réinstallé en arrière-plan ; il remplace l'ancien cache d'application quand les onglets ouverts sur l'ancienne version sont fermés. Il ne supprime jamais le cache du modèle (`lessive-models-v1`) : un utilisateur qui avait installé le modèle n'a rien à refaire. Pour qu'une mise à jour soit vue sans attendre, demandez simplement de recharger la page.
5. **Contrôler après chaque mise à jour** : section 7.

## 7. Vérifier son installation

Faites ces vérifications après la première installation, puis après chaque mise à jour.

**1. En-têtes.** Depuis un poste du réseau interne :

```bash
curl -sI https://lessive.example.com/ | grep -iE 'content-security-policy|x-content-type|cache-control'
curl -sI https://lessive.example.com/ort/ort-wasm-simd-threaded.asyncify.wasm | grep -iE 'content-type|content-encoding'
curl -sI https://lessive.example.com/assets/ | head -1          # 403 ou 404 selon le serveur : jamais une liste de fichiers
curl -sI https://lessive.example.com/inexistant.txt | head -1   # 404 attendu, pas index.html
curl -sI https://lessive.example.com/assets/absent.js | grep -iE '^HTTP|cache-control'   # 404 et no-cache, pas immutable
```

La CSP doit être celle de `index.html` suivie de `; frame-ancestors 'none'`. Comparez à l'œil, ou avec :

```bash
META=$(grep -o 'content="default-src[^"]*"' dist/index.html | sed 's/^content="//; s/"$//')
curl -sI https://lessive.example.com/ | tr -d '\r' | grep -i '^content-security-policy' | sed 's/^[^:]*: //' \
  | grep -Fx "$META; frame-ancestors 'none'" && echo "CSP conforme"
```

**2. Onglet Réseau.** Ouvrez Lessive, ouvrez les outils de développement du navigateur (F12), onglet « Réseau », cochez « Conserver le journal », puis collez un texte d'essai **inventé**, validez, copiez et réidentifiez une réponse. Toutes les requêtes doivent aller vers `lessive.example.com` (fichiers de l'application, éventuellement le modèle) et aucune vers un autre domaine. Aucune requête ne doit contenir le texte. C'est la vérification que décrit aussi [deploiement.md](deploiement.md), section 2, et dont les [tests de bout en bout](confidentialite.md) font l'équivalent automatique.

**3. Mode avion.** Attendez que l'indicateur affiche « Prêt hors ligne » (quelques secondes, le temps de mettre en cache environ 27 Mo). Coupez ensuite le réseau du poste (mode avion) ou choisissez « Hors connexion » dans l'onglet Réseau des outils de développement, rechargez la page, collez un texte d'essai et lancez l'analyse : elle doit fonctionner, ainsi que la réidentification. Si l'indicateur reste sur « Préparation… » ou « incomplet », cherchez : un certificat non reconnu, une authentification qui pourrait empêcher le service worker de mettre ses fichiers en cache (section 5), un fichier de `ort/` ou de `assets/` qui répond autre chose que 200 (par exemple une redirection, qui est refusée).

**4. Console.** Aucune erreur de politique de sécurité (« Refused to… ») ne doit apparaître : un `connect-src`, un `script-src` ou un type MIME refusé se voit là.

**5. Empreintes** (section 3) : `sha256sum --check dist.sha256` depuis le dossier de la version servie.

## 8. Ce que l'hébergement interne ne règle pas

- **L'identification indirecte.** Un texte dont les noms et numéros ont été remplacés peut rester reconnaissable (fonction rare, lieu précis, date, enchaînement de faits). Lessive ne promet pas l'anonymat et ne signale pas ces quasi-identifiants pour l'instant : voir le ticket [#78](https://github.com/nbocquet/lessive/issues/78) et [limites.md](limites.md).
- **Les détections manquées.** Un nom que ni les règles ni le modèle ne reconnaissent part en clair. Les mesures sont dans [evaluation-ner.md](evaluation-ner.md) ; l'utilisateur doit relire.
- **Un poste ou une extension compromis.** Un logiciel espion, un enregistreur de frappe, une extension de navigateur ou l'historique du presse-papiers lisent le texte avant ou après Lessive. La CSP ne s'applique pas aux extensions. Les mesures sont celles de votre parc : postes gérés, extensions contrôlées, profil de navigateur dédié.
- **Le texte transformé, une fois copié.** Ce que l'utilisateur colle dans un assistant IA quitte Lessive et obéit à la politique de cet assistant.
- **Les navigateurs autres que Chrome.** Même CSP, mais le parcours n'y est pas testé automatiquement.
- **L'administrateur du serveur.** Quelqu'un qui peut modifier `dist/` peut servir un autre code (autre CSP, autre service worker). D'où les empreintes (section 3), les droits en écriture limités sur `/srv/lessive`, et la journalisation des déploiements. Un service worker déjà installé sert d'abord le code en cache.
- **Aucun audit indépendant à ce jour.** Aucune relecture de sécurité indépendante de Lessive n'a été faite ([SECURITY.md](../SECURITY.md)). Les garanties décrites ici sont celles que vérifient les tests du dépôt, dans Chrome. Pour des données réellement sensibles, suivez les règles de votre organisation et faites relire l'installation par votre équipe sécurité.

## Pour aller plus loin

- [deploiement.md](deploiement.md) : construction, hébergement dans un sous-dossier, modèles de reconnaissance des noms, GitHub Pages.
- [confidentialite.md](confidentialite.md) : ce que les tests vérifient et leurs limites.
- [SECURITY.md](../SECURITY.md) : modèle de menace, CSP, signalement d'une vulnérabilité.
- [creer-un-pack.md](creer-un-pack.md) : ajouter vos règles.
- [limites.md](limites.md) : ce que Lessive ne détecte pas.
