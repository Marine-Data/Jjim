# Jjim 찜

Listes d'achats sur téléphone : colle le lien d'un article vu en ligne, Jjim récupère le nom, le prix, la photo et le vendeur, et l'ajoute à la catégorie de ton choix. Coche ce que tu comptes acheter : le total et le reste du budget se calculent en bas.

## Utilisation

- **Ajouter** : colle un lien (ou appuie sur « Coller ») puis « Ajouter ». Vérifie la fiche et choisis la catégorie.
- **Depuis le navigateur (Android)** : installe l'app (menu ⋮ de Chrome → « Installer l'application »). Ensuite, sur une page d'article, Partager → Jjim.
- **Catégories** : « + Catégorie » dans la barre, ou « + Nouvelle catégorie… » dans la fiche. « Modifier » sur une catégorie pour la renommer ou la supprimer.
- **Acheté** : l'article passe dans l'onglet « Achetés » et sort du total.

Certains sites (Decathlon, Leroy Merlin, parfois Amazon) bloquent la lecture automatique : Jjim devine alors le nom depuis l'adresse et il suffit d'ajouter le prix.

## Technique

- Site statique (HTML, CSS, JS sans build), publié par GitHub Pages depuis `main`.
- Supabase (projet `saraillon`) : tables `achats_categories`, `achats_items`, `achats_settings`, protégées par RLS (chaque compte ne voit que ses données). Schéma : `supabase/migrations/001_achats.sql`.
- Fonction Edge `achats-extract` (`supabase/functions/achats-extract`) : lit la page du produit (JSON-LD, Open Graph) et renvoie nom, prix, photo, vendeur. Réservée aux utilisateurs connectés.
- `sw.js` garde l'appli en cache pour qu'elle s'ouvre vite avec un partage de connexion.
- `data/import-black-friday.json` : la sélection Black Friday 2026, importable depuis l'écran vide.
