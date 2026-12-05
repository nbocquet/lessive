//! Coquille desktop de Lessive : une fenêtre qui affiche `dist/`, rien d'autre.
//! Aucune commande, aucun plugin, aucune permission réseau : le traitement reste dans la page web.

pub fn run() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("erreur au lancement de Lessive");
}
