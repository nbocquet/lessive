# Comparaison native du 2 décembre 2026

Le scanner Rust a reproduit exactement les positions UTF-16 du motif `timestamp-iso-utc-fraction` sur **190 942 cas** et sur les trois corpus mesurés, dont 72 816 intervalles à 10 Mo. `cargo fmt --check`, `cargo test --offline` (4 tests), le build release hors ligne et les trois tests Node de statistiques ont réussi.

| Chemin à 10 Mo | Traitement médian | Temps mural médian | Pic RSS maximal |
| --- | ---: | ---: | ---: |
| RegExp V8 réutilisée | 4,028 ms | 130,956 ms | 149 872 Kio |
| Préfiltre et RegExp du chemin TS optimisé | 4,333 ms | 133,788 ms | 154 672 Kio |
| Scanner TypeScript | 19,408 ms | 283,563 ms | 166 384 Kio |
| Scanner Rust natif | 4,764 ms | 35,812 ms | 13 920 Kio |

Le scanner Rust traite ce corpus environ 4,1 fois plus vite que le scanner TypeScript du même algorithme. Le chemin avec préfiltre et RegExp V8 traite le corpus plus vite que Rust, avec un temps mural supérieur quand chaque processus traite un seul lot. Le temps mural inclut le démarrage, les transferts, l’échauffement et les cinq passages. Le JSON donne aussi les durées d’initialisation et de lecture/décodage, les coûts d’encodage et les mesures brutes de 0,001, 1 et 10 Mo.

**Décision : garder le moteur TypeScript en production.** Ce résultat porte sur un seul motif et le chemin natif de cette expérience. La cible WASM était absente. Le [protocole de reproduction](README.md) et les [mesures brutes et empreintes](mesures-natives.json) détaillent le périmètre, le binaire et les sources mesurés.
