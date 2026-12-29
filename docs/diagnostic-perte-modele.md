# Perte du modèle de noms : portée de la protection

La cause de la perte intermittente constatée dans l'application macOS 0.3.0 reste **inconnue**.
Cette correction protège la copie après une perte signalée ; elle ne corrige ni le déclencheur macOS,
ni le refus de stockage de WKWebView.

## Défaut reproduit

Le défaut de repli existe dès v0.2.0 : après une première analyse avec le modèle, un statut `missing`
ou `error` pouvait fournir une sortie des seules règles, copiable après la case habituelle.
Les avertissements figuraient dans la page, mais leur lecture n'était pas imposée : dans Chrome sans
interface, la copie d'un nom synthétique laissé en clair a réussi avec tous les avertissements hors
de la zone visible.
Une erreur du worker pendant une relance du même texte pouvait aussi laisser l'ancien résultat
disponible ; l'effacement du résultat et de sa validation est désormais commun aux erreurs d'analyse.

Chaîne reproduite avec un modèle réellement installé :

1. Le modèle est conservé dans Cache Storage et une analyse réussit.
2. Le cache est supprimé hors de l'application, puis le worker est arrêté.
3. Le client recrée le worker et lui retransmet la source `kind: "cache"`.
4. `cacheFileSource` lève `LocalModelMissingError` ; `analysis-engine.ts` produit un résultat dégradé
   avec `nerStatus: "missing"`, puis `state.svelte.ts` l'acceptait comme terminé.

Le refus de Cache Storage ne suffit pas à reproduire le cas macOS dans Chrome : avec le repli mémoire,
les analyses successives et les redémarrages du worker conservent le modèle, également en v0.2.0.
`AnalysisClient` conserve déjà la source et la retransmet avant l'analyse au worker recréé.
Le message « Le navigateur refuse de conserver le modèle (navigation privée ?) » est générique et ne
prouve pas la nature de l'erreur native. Un comportement propre à WKWebView reste une hypothèse.

## Comportement protégé

Après sélection ou détection d'un modèle, un statut `missing` ou `error` arrête la sortie tant que le NER
reste demandé. L'ancien résultat transformé et sa validation sont retirés ; le texte original et la
session de correspondances restent en mémoire, et les anciens repères restent réidentifiables.

À la place du résultat, un message explique l'arrêt et propose deux actions : recharger le modèle
dans les réglages, ou continuer explicitement avec les règles seules. Les réglages relancent aussi
une analyse précédemment en erreur. Oublier le modèle conserve cette protection tant que le NER
reste demandé. Pendant une relance, copie et téléchargement sont indisponibles ; l'ancien aperçu
peut rester affiché avec l'indication de mise à jour, sans démontage des commandes.

La protection conserve le mode sans modèle depuis le début de la session. Elle couvre les statuts
signalés par le worker, y compris les exceptions d'inférence captées directement sur `recognize()`
avant le repli de l'analyseur. Un seul segment en échec suffit à signaler `error`. Aucun contrat public du moteur,
stockage de texte, accès réseau, dépendance ou règle CSP n'est ajouté.

L'attente d'un modèle précédemment utilisé vit uniquement dans la page : elle disparaît à sa
fermeture ou à son rechargement. Rouvrir une table de correspondance ne la restaure pas. Un parcours
commencé sans modèle reste disponible. Le CLI avec `--ner` refuse déjà la ligne entière si une
inférence échoue, même sur un seul segment ; aucune fuite équivalente n'a été constatée dans ce chemin.

## Vérification

Les tests utilisent uniquement des textes synthétiques. Le test unitaire couvre `missing`, `error`,
une erreur du worker, une relance sur un résultat déjà validé, la conservation du texte et des correspondances, puis la
reprise explicite sans NER. Les cas `missing` et `error` échouaient avant protection sur
`expected 'done' to be 'error'` ; le cas d'erreur du worker conservait à tort un résultat non nul.

Le test Chrome utilise le vrai modèle local `Xenova/camembert-ner` : API de stockage absente, ouverture
refusée, cache disponible et éviction du cache. Les redémarrages sont provoqués par le gestionnaire
d'erreur et par expiration du délai d'annulation ; aucun manque de mémoire système n'est simulé.
Le test vérifie aussi le message dans la colonne du résultat, le rechargement du modèle, la reprise
par les règles seules et la réidentification des anciens repères.

```bash
npm run build
LESSIVE_TEST_MODEL=/chemin/vers/camembert-ner node --test tests/e2e/model-recovery.test.ts
```

Sans modèle local, ces scénarios d'inférence sont sautés ; ils ne prouvent pas le comportement natif
de WKWebView ni celui d'une navigation privée réelle. Le diagnostic macOS nécessite encore une trace
de cycle de vie et d'erreurs sans contenu des textes.
