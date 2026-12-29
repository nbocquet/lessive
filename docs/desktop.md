# Application desktop (Tauri)

Lessive existe aussi sous forme d'application de bureau : une simple fenêtre (Tauri 2) qui affiche le site statique `dist/`. Le moteur, l'interface, la politique de sécurité (CSP) et le traitement local sont ceux de la version web ; l'application n'ajoute ni plugin, ni commande native, ni permission réseau (`src-tauri/capabilities/default.json` est vide).

Le modèle de reconnaissance des noms n'est **pas** dans le paquet : comme sur le web, l'utilisateur l'installe lui-même depuis l'interface, à partir de fichiers de son disque.

## Limites

- **Pas encore essayée à la main.** Les paquets se construisent sur les trois systèmes, mais personne n'a encore installé ni ouvert l'application pour vérifier qu'elle fonctionne.
- **Paquets non signés.** Comparez l'empreinte du fichier téléchargé avec celle de la page de version avant de l'ouvrir, et n'ouvrez que si vous êtes sûr de son origine. La politique du poste (ordinateur géré par une organisation) peut bloquer l'ouverture. Pas de mise à jour automatique : on télécharge la version suivante.
  - **macOS** ([procédure d'Apple](https://support.apple.com/en-us/102445)) : essayez d'ouvrir l'application, puis allez dans Réglages Système → Confidentialité et sécurité, faites défiler, cliquez sur « Ouvrir quand même » et confirmez par « Ouvrir ». Cette procédure n'a pas été essayée avec Lessive : le paquet n'a qu'une signature partielle (`codesign --verify` échoue sur l'application), et macOS peut le déclarer endommagé sans proposer « Ouvrir quand même ».
  - **Windows** (SmartScreen) : « Informations complémentaires » puis « Exécuter quand même », si la politique du poste le permet.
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
- Publication partielle (page sans installeurs, étiquette sans page, site non publié) : voir [deploiement.md](deploiement.md#reprendre-une-publication-partielle).
- Lancé sans étiquette, il ne produit que des artefacts du job, pour essayer.
- La version affichée vient de `package.json` (`tauri.conf.json` y renvoie) ; `src-tauri/Cargo.toml` porte aussi un numéro, à garder aligné lors d'une publication.
