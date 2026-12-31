# Application desktop (Tauri)

**En préparation : aucun installeur n'est publié ; les versions 0.3.0 et 0.4.0 n'en comportent pas.** Utilisez le [site](https://nbocquet.github.io/lessive/) ou la ligne de commande.

L'application de bureau prévue est une simple fenêtre (Tauri 2) qui affiche le site statique `dist/`. Le moteur, l'interface, la politique de sécurité (CSP) et le traitement local sont ceux de la version web ; l'application n'ajoute ni plugin, ni commande native, ni permission réseau (`src-tauri/capabilities/default.json` est vide).

Le modèle de reconnaissance des noms n'est **pas** dans le paquet : l'utilisateur le charge lui-même depuis l'interface, à partir de fichiers de son disque.

## État constaté (essai du 29 décembre 2026, macOS sur puce Apple)

Essai à la main d'un paquet construit par la CI. Ces défauts ne sont pas corrigés :

- **Paquet déclaré endommagé.** Avec la marque de quarantaine d'un téléchargement (posée à la main pendant l'essai), macOS annonce que « Lessive » est endommagé et propose de le placer dans la corbeille. Réglages Système ne propose pas « Ouvrir quand même » : la [procédure d'Apple](https://support.apple.com/en-us/102445) pour les applications non vérifiées ne s'applique pas. La signature du paquet est incomplète (`codesign --verify` échoue).
- **Modèle de noms à recharger à chaque lancement** : pendant l'essai, contrairement au site, l'application n'a pas réussi à le conserver d'un lancement à l'autre.
- **Modèle parfois perdu après une analyse** : pendant l'essai, le texte suivant a été traité sans lui et des noms sont restés en clair (un avertissement le signalait). Une protection ajoutée depuis arrête la sortie quand la perte est signalée, tant que la page reste ouverte ; elle n'a pas été essayée dans l'application. La cause de la perte reste inconnue ([diagnostic](diagnostic-perte-modele.md)).
- **Liens externes sans effet** (« Code source », « Confidentialité ») : rien ne s'ouvre et aucun message n'apparaît.
- **Accès au dossier Téléchargements** : au premier « Télécharger », macOS demande l'autorisation, et l'application ne répond plus tant qu'on n'a pas répondu. Le refus n'a pas été essayé.
- Une fois sur une dizaine de lancements, la fenêtre est restée vide ; relancer a suffi.

Windows et Linux n'ont pas été essayés.

## Limites

- **Paquets non signés** (les artefacts de construction ne sont pas destinés à être distribués). La politique d'un poste géré peut bloquer leur ouverture. Pas de mise à jour automatique.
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

La publication des installeurs est **suspendue**. `.github/workflows/desktop.yml` construit toujours, sans signature, les paquets Windows (nsis, msi), macOS ARM (dmg) et Linux (AppImage, deb), à titre de contrôle :

- sur une demande de fusion qui touche la coquille ou `package.json`, et en lancement manuel sans étiquette : artefacts du job seulement ;
- `release.yml` ne lance plus ce workflow (étape « Paquets desktop » désactivée) et une étiquette poussée à la main ne le déclenche plus ;
- un lancement manuel **avec** une étiquette joint encore les installeurs à la page de version correspondante : ne le faites pas tant que les défauts ci-dessus ne sont pas réglés.

Pour rétablir la publication : rendre à l'étape « Paquets desktop » de `release.yml` sa condition `steps.meta.outputs.exists == 'false'` et réactiver le déclencheur `push: tags` de `desktop.yml`.

- Reprise d'une publication partielle du site ou de la page de version : [deploiement.md](deploiement.md#reprendre-une-publication-partielle).
- La version affichée vient de `package.json` (`tauri.conf.json` y renvoie) ; `src-tauri/Cargo.toml` porte aussi un numéro, à garder aligné lors d'une publication.
