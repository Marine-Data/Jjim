# Jjim 찜

Listes d'achats sur téléphone : colle le lien d'un article vu en ligne, Jjim récupère le nom, le prix, la photo et le vendeur, et l'ajoute à la catégorie de ton choix. Coche ce que tu comptes acheter : le total et le reste du budget se calculent en bas.

## Utilisation

- **Profils** : chacun crée son profil avec son prénom (ou un pseudo) et un code d'au moins 6 caractères qu'il choisit. Avec le même prénom et le même code, on retrouve ses articles sur n'importe quel téléphone. Chaque profil ne voit que ses propres listes.

- **Ajouter** : colle un lien (ou appuie sur « Coller ») puis « Ajouter ». Vérifie la fiche et choisis la catégorie.
- **Depuis le navigateur (Android)** : installe l'app (voir ci-dessous). Ensuite, sur une page d'article, Partager → Jjim.
- **Catégories** : « + Catégorie » dans la barre, ou « + Nouvelle catégorie… » dans la fiche. « Modifier » sur une catégorie pour la renommer ou la supprimer.
- **Liste** : une ligne par article. Le rond à gauche compte l'article dans le budget ; un appui sur l'article ouvre sa fiche (Voir le site, Partager, Acheté, modifier, supprimer).
- **Partager** : un article depuis sa fiche ; une catégorie avec « ⋯ » → « Partager cette liste » ; tout le profil depuis le menu du prénom en haut. Le lien montre la liste en lecture seule (sans notes ni budget), et chacun peut ajouter un article à son propre Jjim avec « ＋ ». « Arrêter le partage » coupe le lien.
- **Acheté** : l'article passe dans l'onglet « Achetés » et sort du total.
- **Glisser** : une ligne glissée vers la droite = Acheté, vers la gauche = Supprimer. « Annuler » reste 5 secondes en bas de l'écran.
- **Chercher et trier** : par nom, boutique ou note ; tri par date, prix, boutique, priorité ou plus grosse baisse.
- **Priorités** : Coup de cœur ♥, Besoin !, Plus tard ⏳ (dans la fiche).
- **Budget par catégorie** : « ⋯ » sur une catégorie → Budget. Une barre montre ce qui reste ou le dépassement.
- **Comparer** : « ⋯ » → « Comparer deux articles » (prix, écart, remise, boutique, priorité, notes côte à côte).
- **Historique des prix** : chaque changement de prix est noté ; la fiche montre le prix le plus bas et une courbe, la liste affiche « ↓ » quand le prix a baissé.
- **Vérification des prix** : à chaque ouverture, Jjim relit les prix des articles qui ont un lien (au plus toutes les 6 h, 15 articles à la fois) et signale les baisses. Menu → « Actualiser les prix » pour tout relire. Pas de tâche planifiée : c'est la fonction `achats-price-check` qui lit les sites, pas le téléphone. Elle ajoute aussi la photo des articles qui n'en ont pas.
- **Hors ligne** : la liste reste lisible ; les changements faits sans réseau sont envoyés automatiquement au retour de la connexion.

Certains sites (Decathlon, Leroy Merlin, parfois Amazon) bloquent la lecture automatique : Jjim devine alors le nom depuis l'adresse et il suffit d'ajouter le prix.

## Installer sur Android avec Chrome

1. Ouvre https://marine-data.github.io/Jjim/ dans **Chrome** et connecte-toi.
2. Appuie sur le menu **⋮** en haut à droite.
3. Choisis **« Ajouter à l'écran d'accueil »**, puis **« Installer »** (selon la version de Chrome : « Installer l'application »). Quand Chrome le propose, le bouton **« Installer l'app »** dans Jjim fait la même chose en un geste.
4. Confirme avec **« Installer »** : l'icône Jjim apparaît sur l'écran d'accueil et dans la liste des applis.
5. Pour ajouter un article : sur sa page, **⋮ → Partager** (ou l'icône de partage), puis **Jjim**. La fiche se remplit toute seule.

Si Jjim n'apparaît pas dans le menu Partager, ouvre une fois l'appli depuis son icône puis réessaie. À défaut, copie le lien et appuie sur « Coller » dans Jjim.

## Technique

- Site statique (HTML, CSS, JS sans build), publié par GitHub Pages depuis `main`.
- Supabase (projet `saraillon`) : tables `achats_categories`, `achats_items`, `achats_settings`, protégées par RLS (chaque compte ne voit que ses données). Schéma : `supabase/migrations/001_achats.sql`.
- Fonction Edge `achats-profile` : crée un profil (compte Supabase Auth `prénom@jjim.invalid`, aucun e-mail envoyé, adresse non distribuable). La connexion se fait ensuite avec `signInWithPassword`.
- Fonction Edge `achats-recover` : « Pseudo ou code oublié ? ». Un lien Supabase arrive par e-mail ; la fonction vérifie que la session vient bien de ce lien (moins de 30 min), puis change le code du profil relié à l'adresse dans `achats_recovery`. Cette table n'est accessible qu'au serveur ; l'adresse s'y ajoute à la main pour l'instant.
- Fonction Edge `achats-extract` (`supabase/functions/achats-extract`) : lit la page du produit (JSON-LD, Open Graph) et renvoie nom, prix, photo, vendeur. Réservée aux utilisateurs connectés.
- `sw.js` garde l'appli en cache pour qu'elle s'ouvre vite avec un partage de connexion.
- `data/import-black-friday.json` : la sélection Black Friday 2026, importable depuis l'écran vide.
