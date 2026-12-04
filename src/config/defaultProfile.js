// Profil métier embarqué par défaut (fallback instantané hors-ligne avant synchro /api/config)
export const defaultBusinessProfile = {
  profileId: 'medical-standard',
  appName: 'Contrôle Matériel Médical',
  organizationName: 'Hopicile',
  defaultReportEmail: 'contact@hopicile.fr',
  themeColor: '#0ea5e9',
  categories: [
    { id: 'Location', label: 'Matériel Location', icon: '📦', badgeClass: 'location' },
    { id: 'Démo', label: 'Matériel Démo / Expo', icon: '✨', badgeClass: 'demo' },
    { id: 'Atelier', label: 'Atelier / Stock', icon: '🔧', badgeClass: 'atelier' }
  ],
  chargeIntervals: [
    { days: 14, label: '2 semaines (14j)' },
    { days: 30, label: '1 mois (30j - Recommandé)', default: true },
    { days: 60, label: '2 mois (60j)' }
  ],
  equipmentTypes: [
    {
      id: 'lit',
      label: 'Lit médicalisé électrique',
      icon: '🛏️',
      hasBattery: true,
      defaultIntervalDays: 30,
      elements: ['Barrières', 'Potence', 'Tête et pied de lit', 'Châssis', 'Moteur et câblage']
    },
    {
      id: 'fauteuil_manuel',
      label: 'Fauteuil roulant manuel',
      icon: '🦽',
      hasBattery: false,
      defaultIntervalDays: 60,
      elements: ['Roues', 'Accoudoirs', 'Freins', 'Repose-pieds', 'Toiles (assise et dossier)', 'Châssis']
    },
    {
      id: 'fauteuil_electrique',
      label: 'Fauteuil roulant électrique (FRE)',
      icon: '🧑‍🦽',
      hasBattery: true,
      defaultIntervalDays: 30,
      elements: ['Roues', 'Accoudoirs', 'Repose-pieds', 'Assise et dossier', 'Châssis', 'Batteries', 'Moteur et câblage']
    },
    {
      id: 'leve_personne',
      label: 'Lève-personne',
      icon: '🏋️',
      hasBattery: true,
      defaultIntervalDays: 30,
      elements: ['Structure', 'Moteur et câblage', 'Batteries', 'Commande', 'Roues']
    },
    {
      id: 'verticalisateur',
      label: 'Verticalisateur',
      icon: '🧍',
      hasBattery: true,
      defaultIntervalDays: 30,
      elements: ['Structure', 'Moteur et câblage', 'Batteries', 'Commande', 'Roues', 'Appui-tibias / Sangle']
    },
    {
      id: 'scooter',
      label: 'Scooter électrique',
      icon: '🛵',
      hasBattery: true,
      defaultIntervalDays: 30,
      elements: ['Roues et pneus', 'Direction / Guidon', 'Assise', 'Batteries', 'Moteur et éclairage', 'Frein électromagnétique']
    },
    {
      id: 'pompe_nutrition',
      label: 'Pompe de nutrition / Perfusion',
      icon: '💉',
      hasBattery: true,
      defaultIntervalDays: 30,
      elements: ['Boîtier et écran', 'Porte / Rotor', 'Batterie interne', 'Câble secteur', 'Fixation pied à sérum']
    },
    {
      id: 'dehambulateur',
      label: 'Déambulateur / Rollator',
      icon: '🦯',
      hasBattery: false,
      defaultIntervalDays: 60,
      elements: ['Roues', 'Freins', 'Structure', 'Poignées']
    },
    {
      id: 'autre',
      label: 'Autre équipement',
      icon: '🔋',
      hasBattery: true,
      defaultIntervalDays: 30,
      elements: ['État général des éléments']
    }
  ],
  elementChoices: [
    { value: 'Bon (RAS)', style: 'validate' },
    { value: 'Moyen (Entretien)', style: 'warning' },
    { value: 'Mauvais (HS)', style: 'error' }
  ],
  inspectionModes: [
    {
      id: 'standard',
      label: 'Standard',
      requireSignature: false,
      requireDetailPhoto: false,
      clientFields: []
    },
    {
      id: 'home',
      label: 'Domicile',
      requireSignature: true,
      requireDetailPhoto: false,
      clientFields: [
        { key: 'clientName', label: 'Nom du patient', type: 'text' },
        { key: 'clientAddress', label: 'Adresse', type: 'text' },
        { key: 'latestPositioningAcquisition', label: "Date d'acquisition matelas ou coussin", type: 'month' }
      ]
    },
    {
      id: 'sav',
      label: 'SAV',
      requireSignature: true,
      requireDetailPhoto: true,
      clientFields: [
        { key: 'clientNameSav', label: "Nom de l'usager", type: 'text' }
      ]
    }
  ],
  questionSets: {
    savReception: {
      title: 'Questions à la réception du produit',
      appliesToModes: ['sav'],
      choices: [
        { value: 'Oui', style: 'validate' },
        { value: 'Non', style: 'error' }
      ],
      questions: [
        'Le produit est-il complet (produit et accessoires) ?',
        "Le produit présente-t-il des détériorations ou des faiblesses de n'importe quel type ?",
        "Le produit est-il complètement fonctionnel conformément au manuel d'utilisation (y compris sous charge nominale) ?",
        'Tous les boulons/vis sont-ils fixés correctement et le produit est-il monté correctement ?',
        'Le produit est-il techniquement et fonctionnellement sûr ?'
      ]
    },
    general: {
      title: 'Questions générales',
      titleByMode: {
        sav: 'Questions générales post entretien'
      },
      appliesToModes: ['standard', 'home', 'sav'],
      choices: [
        { value: 'Oui', style: 'validate' },
        { value: 'Non', style: 'error' }
      ],
      questions: [
        'Le produit est-il complet (produit et accessoires) ?',
        "Le produit présente-t-il des détériorations ou des faiblesses de n'importe quel type ?",
        "Le produit est-il complètement fonctionnel conformément au manuel d'utilisation (y compris sous charge nominale) ?",
        'Tous les boulons/vis sont-ils fixés correctement et le produit est-il monté correctement ?',
        'Le produit est-il techniquement et fonctionnellement sûr ?',
        "L'autocollant d'identification est-il facilement lisible et est-il fermement apposé sur le produit ?",
        'Le produit a-t-il été nettoyé et désinfecté ?',
        'Tous les défauts trouvés ont-ils été éliminés et tous les composants défectueux ont-ils été remplacés ?'
      ]
    }
  }
}
