# État expérimental Rust

Sources préparées, **aucune compilation ni mesure encore exécutée**. L’expérience reste hors du produit et de ses dépendances.

Référence de travail TypeScript prévue : checkout optimisé du coordinateur, passé explicitement à `--ts-root`. Rust/cargo 1.100 disponibles au lancement ; cible installée native `aarch64-apple-darwin` seulement. Le crate utilise exclusivement `std`.

Prochaine étape : créneau exclusif pour `cargo fmt --check`, `cargo test --offline`, `cargo build --release --offline`, parité exacte, puis comparaison native / TypeScript selon [README.md](README.md). Toute impossibilité sera consignée sans assimiler un test non exécuté à un succès. Aucun portage de production recommandé à ce stade.
