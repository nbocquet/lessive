# Application desktop (Tauri)

Lessive existe aussi sous forme d'application de bureau : une simple fenêtre (Tauri 2) qui affiche le site statique `dist/`. Le moteur, l'interface, la politique de sécurité (CSP) et le traitement local sont ceux de la version web ; l'application n'ajoute ni plugin, ni commande native, ni permission réseau (`src-tauri/capabilities/default.json` est vide).

Le modèle de reconnaissance des noms n'est **pas** dans le paquet : comme sur le web, l'utilisateur l'installe lui-même depuis l'interface, à partir de fichiers de son disque.

## Limites

- **Paquets non signés.** Windows (SmartScreen) et macOS (Gatekeeper) affichent un avertissement au premier lancement : clic droit puis « Ouvrir » sur macOS, « Informations complémentaires » puis « Exécuter quand même » sous Windows. Comparez l'empreinte du fichier téléchargé avec celle de la page de version avant de l'ouvrir. Pas de mise à jour automatique : on télécharge la version suivante.
- Pas de version macOS Intel ni de ligne de commande dans ces paquets (voir `lessive` en CLI dans le README).
- Le service worker (mode hors ligne du site) n'est pas enregistré dans l'application : les fichiers sont déjà embarqués.
- Le comportement de WebAssembly mono-fil, du worker d'analyse (module) et de Cache Storage sous WebView2 (Windows) et WKWebView (macOS), qui servent les fichiers sous un schéma propre à Tauri, n'est pas couvert par les tests automatiques (`npm run test:e2e` pilote Chrome) : à vérifier à la main avant d'annoncer la prise en charge.

## Construire en local

Prérequis : Node.js 26, [Rust](https://rustup.rs/) stable et les dépendances système de Tauri (sous Linux, `libwebkit2gtk-4.1-dev`, `librsvg2-dev`, `patchelf` ; voir la [documentation de Tauri](https://tauri.app/start/prerequisites/)).

```bash
ONNXRUNTIME_NODE_INSTALL=skip npm ci
npm run tauri:dev      # fenêtre avec le serveur de développement (npm run dev)
npm run tauri:build    # npm run build puis paquets dans src-tauri/target/release/bundle/
```

Les icônes de `src-tauri/icons/` viennent de `src/web/public/lessive-mark.svg` (`npx tauri icon <png carré>`).

## Publication

`.github/workflows/desktop.yml` construit, sans signature, les paquets Windows (nsis, msi), macOS ARM (dmg) et Linux (AppImage, deb), et les joint à la page de version.

- `release.yml`, qui crée l'étiquette et la page de version, lance ensuite `Desktop` avec cette étiquette (`gh workflow run`, permission `actions: write`) : une étiquette créée avec `GITHUB_TOKEN` ne déclenche pas d'autre workflow. Une étiquette `vX.Y.Z` poussée à la main le déclenche aussi, et on peut le relancer depuis l'onglet Actions (« Run workflow ») en saisissant l'étiquette.
- Lancé sans étiquette, il ne produit que des artefacts du job, pour essayer.
- La version affichée vient de `package.json` (`tauri.conf.json` y renvoie) ; `src-tauri/Cargo.toml` porte aussi un numéro, à garder aligné lors d'une publication.
