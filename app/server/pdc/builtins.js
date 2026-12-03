// Modèles intégrés, décrits comme les modèles importés : pour chaque contenu, les titres d'onglet et de
// colonnes acceptés (accents, casse et espaces ignorés). Modifiables depuis l'application (la version
// modifiée est enregistrée dans data/modeles.json ; « Rétablir l'original » revient à celle-ci).
//
// Contenus possibles (roles) et leurs colonnes :
//   squad        : onglet de paires « Squad » / « Mis à jour le » (facultatif)
//   contrats     : id, client, label, type, start, end, dp
//   collabs      : id, name (nom complet) ou nom + prenom, profil, skills, dp, volant, quotite, arrive, depart
//   besoins      : contrat (réf. à contrats) ou client/type/label/dp en ligne, profil ; colonnes de mois
//   capacites    : collab ; colonnes de mois (capacité effective)
//   affectations : collab, contrat ou client/type/label/dp ; colonnes de mois
//   plan         : ligne (Besoin / Affectation / Absence), collab, client, type, label, dp ; colonnes de mois
//   absences     : collab ; colonnes de mois
// identity : "id" (le collaborateur est reconnu d'un fichier à l'autre par son identifiant) ou "name".

export const BUILTINS = [
  {
    id: "cloud",
    name: "PDC Squad Cloud",
    description: "Contrats, besoins par profil, capacités, affectations",
    identity: "name",
    detect: ["CONTRATS", "COLLABORATEURS", "AFFECTATIONS"],
    roles: {
      contrats: {
        sheet: ["CONTRATS"],
        cols: { id: ["ID contrat"], client: ["Client"], label: ["Contrat / Projet", "Contrat", "Projet", "Libellé"], type: ["Type"], start: ["Début", "Date de début"], end: ["Fin", "Date de fin"] },
      },
      collabs: {
        sheet: ["COLLABORATEURS"],
        cols: { id: ["ID collaborateur"], name: ["Collaborateur"], profil: ["Profil"], quotite: ["Quotité"] },
      },
      besoins: { sheet: ["BESOINS"], cols: { contrat: ["ID contrat", "Choisir le contrat"], profil: ["Profil"] } },
      capacites: { sheet: ["CAPACITES"], cols: { collab: ["ID collaborateur"] } },
      affectations: { sheet: ["AFFECTATIONS"], cols: { collab: ["ID collaborateur"], contrat: ["ID contrat", "Choisir le contrat"] } },
    },
  },
  {
    id: "simple",
    name: "Format simple",
    description: "Format provisoire d'origine (Squad · Équipe · Plan · Absences)",
    identity: "id",
    detect: ["Équipe", "Plan"],
    roles: {
      squad: { sheet: ["Squad", "Synthèse", "Infos", "Informations"] },
      collabs: {
        sheet: ["Équipe", "Collaborateurs", "Effectif", "Ressources"],
        cols: {
          id: ["Matricule", "ID collaborateur", "Identifiant", "Trigramme"], nom: ["Nom"], prenom: ["Prénom"],
          name: ["Collaborateur", "Nom prénom", "Prénom nom", "Nom complet", "Ressource"], profil: ["Profil", "Rôle", "Poste", "Fonction"],
          skills: ["Compétences", "Compétence", "Skills"], dp: ["DP", "Directeur de projet", "Rattachement"], volant: ["Volant", "Type collaborateur", "Statut"],
          quotite: ["Quotité", "Temps de travail", "Temps partiel"], arrive: ["Arrivée", "Date d'arrivée", "Entrée"], depart: ["Départ", "Date de départ", "Sortie"],
        },
      },
      plan: {
        sheet: ["Plan", "Plan de charge", "PDC"],
        cols: {
          ligne: ["Ligne", "Type de ligne"], collab: ["Matricule", "ID collaborateur", "Identifiant", "Trigramme"], client: ["Client"],
          type: ["Type", "Type d'activité", "Nature"], label: ["Activité", "Libellé", "Contrat", "Projet", "Contrat / Projet"], dp: ["DP", "Directeur de projet"],
        },
      },
      absences: { sheet: ["Absences", "Indisponibilités", "Congés"], cols: { collab: ["Matricule", "ID collaborateur", "Identifiant", "Trigramme"] } },
    },
  },
];

/** Contenus, dans l'ordre d'affichage, avec leurs colonnes et celles qui sont indispensables. */
export const ROLES = [
  { key: "contrats", label: "Contrats & projets", months: false, cols: ["id", "client", "label", "type", "start", "end", "dp"] },
  { key: "collabs", label: "Collaborateurs", months: false, cols: ["id", "name", "nom", "prenom", "profil", "skills", "dp", "volant", "quotite", "arrive", "depart"] },
  { key: "besoins", label: "Besoins", months: true, cols: ["contrat", "client", "type", "label", "dp", "profil"] },
  { key: "capacites", label: "Capacités", months: true, cols: ["collab"] },
  { key: "affectations", label: "Affectations", months: true, cols: ["collab", "contrat", "client", "type", "label", "dp"] },
  { key: "plan", label: "Plan mixte (lignes Besoin / Affectation / Absence)", months: true, cols: ["ligne", "collab", "client", "type", "label", "dp"] },
  { key: "absences", label: "Absences", months: true, cols: ["collab"] },
  { key: "squad", label: "Infos de la squad (Squad, Mis à jour le)", months: false, cols: [] },
];
