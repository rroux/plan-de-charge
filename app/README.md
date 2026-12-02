# Plan de charge local

Application web qui consolide les **fichiers Excel « PDC squad »** (un fichier par squad) déposés sur des partages de fichiers SMB : collaborateurs, squads, DP, clients, contrats RUN, projets BUILD, activités internes, besoins, affectations et absences. Elle affiche le cockpit, le plan de charge, la capacité et les besoins non couverts. **Lecture seule** : pour corriger une donnée, on modifie le PDC squad de la squad, puis on relance un scan.

## Lancer l'application sur un PC Windows

1. Double-cliquer sur **`start.bat`**, à la racine du projet (à côté du dossier `app`). Rien d'autre n'est à installer.
   - **Node.js** est recherché dans cet ordre : Node.js 20 ou plus déjà installé sur le PC, Node.js portable déjà téléchargé dans `app\runtime\node`, Portail d'entreprise (s'il est configuré dans `node-portail.cfg`), sinon téléchargement de Node.js 22 portable (sans droits administrateur, empreinte SHA-256 vérifiée, proxy de Windows utilisé).
   - Le script vérifie ensuite s'il existe une nouvelle version (voir **Mises à jour automatiques**), installe les dépendances (`npm install`) et compile l'interface.
   - Au premier lancement, il faut un accès à Internet ou au proxy de l'entreprise, une seule fois.
   - Le navigateur s'ouvre sur <http://localhost:3100>.
2. Laisser la fenêtre ouverte : la fermer arrête l'application et les scans planifiés.

L'application peut tourner en même temps que la Tour de contrôle CEP (port 3000) : elle utilise le port 3100. Pour en changer : `set PORT=3110` puis `start.bat`.

### Mises à jour automatiques

À chaque lancement, `start.bat` cherche une nouvelle version sur GitHub (étape [2/6]) :
- **Dossier installé depuis un ZIP** : le dernier commit de la branche `main` du dépôt public [rroux/plan-de-charge](https://github.com/rroux/plan-de-charge) est comparé à la version installée (`app\.version`). S'il est différent, l'archive est téléchargée via le proxy de Windows et les fichiers de l'application sont remplacés, puis `start.bat` se relance avec la nouvelle version.
- **Dossier installé avec `git clone`** : `git pull --ff-only`, sauf si des fichiers suivis ont été modifiés sur le PC.

**Jamais modifiés par une mise à jour** : `app\data` (sources, codes, PDC squad lus, historique, clé de chiffrement), `app\logs`, `app\runtime`, `app\node_modules`, `app\dist` et les fichiers `.cfg` déjà présents. Sans accès à GitHub, la version actuelle est lancée normalement. Pour désactiver la vérification : `UPDATE_ENABLED=0` dans `app\update.cfg`.

Après une mise à jour du code, `start.bat` réinstalle les dépendances et recompile l'interface seulement si nécessaire (`start.bat rebuild` pour forcer). En cas d'échec, un diagnostic du poste est lancé automatiquement (`start.bat diagnostic` pour le lancer seul) ; journaux dans `app\logs\start.log`, `app\logs\server.log` et `app\logs\diagnostic.txt`.

## Paramétrer le scan

**Référentiels & sources › Sources PDC squad** :

1. **Où chercher** : chemin UNC (`\\serveur\partage\dossier`), lecteur réseau ou dossier local, sous-dossiers inclus ou non. Lecture avec la **session Windows** (par défaut) ou un **compte de service** (`net use` le temps du scan, mot de passe chiffré en AES-256-GCM avec une clé propre au poste, `data\secret.key`). Le bouton **Tester** donne le nombre de fichiers Excel visibles, ceux qui portent un code et le compte utilisé.
2. **Quels fichiers** : un fichier n'est lu que si **son nom contient l'un des codes** (par défaut `PDC_SQUAD`, majuscules et minuscules confondues). Seuls les `.xlsx` et `.xlsm` sont pris en compte ; les fichiers temporaires `~$…` sont exclus.
3. **Quand** : jours ouvrés (par défaut, 7 h), tous les jours, toutes les heures ou manuellement. Par défaut, seuls les fichiers modifiés depuis le dernier scan sont relus.

Le bouton **Scanner maintenant** lance un scan immédiat ; les écrans se mettent à jour tout seuls à la fin. Le tableau **Fichiers PDC squad** montre chaque fichier lu, son état et ses alertes ; l'**historique des scans** résume les changements (collaborateurs ajoutés ou retirés, cellules du plan modifiées). Le bouton **Modèle de PDC squad** télécharge un fichier vierge au format attendu.

## Format du PDC squad (provisoire)

Les onglets et les colonnes sont repérés **par leur titre** (accents et majuscules ignorés, ordre libre, colonnes supplémentaires ignorées). Les titres reconnus sont listés en tête de `server/pdcParser.js` (`SHEETS`, `COLS`) : c'est là qu'on adapte la lecture au format définitif.

| Onglet | Contenu |
|---|---|
| **Squad** (facultatif) | « Squad » : nom de la squad (sinon déduit du nom de fichier : `PDC_SQUAD_Cloud-Infra_2027.xlsx` → Cloud-Infra) ; « Mis à jour le » : date de mise à jour |
| **Équipe** (obligatoire) | une ligne par collaborateur : Matricule et Nom obligatoires ; Prénom, Profil, Compétences, DP, Volant (Oui / Non), Quotité (100 %, 80 % ou 0,8), Arrivée, Départ |
| **Plan** | Client, Type (RUN, BUILD ou INTERNE), Activité, DP, Ligne (Besoin, Affectation ou Absence), Matricule, puis une colonne par mois (`2027-01`, `01/2027`, `janv. 27` ou une date). Les cellules Client / Type / Activité / DP laissées vides reprennent celles de la ligne au-dessus. Les autres lignes (Non couvert, totaux) sont ignorées. |
| **Absences** (facultatif) | Matricule puis une colonne par mois : jours d'indisponibilité |

## Règles de consolidation

- **Un fichier = une squad**. Deux fichiers pour la même squad (copie, ancienne version) : le plus récemment modifié est utilisé, l'autre est affiché « doublon ».
- **Collaborateur** : identifié par son matricule. Listé dans deux équipes : il est rattaché à la squad du fichier le plus récent, et c'est signalé dans l'autre fichier.
- **Activité** : identifiée par Client + Type + Activité (accents et majuscules ignorés). La même activité citée par plusieurs squads est une seule activité ; ses affectations s'additionnent.
- **Même cellule dans plusieurs fichiers** (besoin d'une activité pour un mois, affectation d'un collaborateur, absence) : le fichier le plus récent l'emporte, et c'est signalé. Dans un même fichier, les lignes en double s'additionnent.
- **Affectation ou absence d'un matricule absent de toutes les équipes** : ignorée et signalée.
- **Fichier illisible** (onglet Équipe introuvable, en-têtes manquants) : signalé en erreur ; si ce fichier avait déjà été lu, ses données précédentes sont conservées.
- **DP** : colonne DP des onglets Équipe et Plan ; un volant n'a pas de DP. Dernière actualisation d'un DP = date de mise à jour du PDC squad le plus récent qui le cite.
- **Capacité brute** = jours ouvrés (fériés de France métropolitaine déduits) entre arrivée et départ × quotité ; **nette** = brute − absences. **Non couvert** = besoin − affecté, calculé par activité et par mois avant consolidation.

## Où sont stockées les données

Tout est dans `app\data`, créé au premier lancement : `config.json` (sources, codes, planification, horizon), `squads.json` (contenu lu des PDC squad), `scans.json` (50 derniers scans), `secret.key` (clé de chiffrement des mots de passe). Pour repartir de zéro : arrêter l'application et supprimer `app\data`.

## Sécurité

- L'application n'écoute que sur **ce PC** (`127.0.0.1`) et n'a **pas d'authentification**. Pour l'ouvrir au réseau : `set HOST=0.0.0.0` avant `start.bat`, à réserver à un réseau de confiance.
- Les mots de passe des comptes de service ne sont jamais renvoyés au navigateur. Pendant un scan avec compte de service, le mot de passe est passé à `net use` en ligne de commande (brièvement visible dans la liste des processus du poste) : préférez la session Windows.

## Développement

```
npm install
npm run dev          # API sur http://127.0.0.1:3100 (rechargement automatique)
npm run dev:client   # interface sur http://localhost:5174 (proxy vers l'API)
npm run build        # compile l'interface dans dist/
```

- `server/` : Express ; `pdcParser.js` (lecture d'un PDC squad), `scanner.js` (scan des sources), `model.js` (consolidation et jeu de données), `exports.js` (exports Excel et modèle), `cal.js` (jours ouvrés, fériés, capacité), `files.js` (accès SMB), `scheduler.js`.
- `client/` : React et Vite (TypeScript) ; écrans dans `client/src/pages/`, calculs du plan dans `client/src/store.tsx`.
- `vendor/xlsx-0.20.3.tgz` : SheetJS, bibliothèque de lecture Excel, embarquée car cette version n'est pas publiée sur npm.
- `PDC_DATA_DIR`, `PDC_LOG_DIR`, `PORT`, `HOST` : variables d'environnement facultatives.
