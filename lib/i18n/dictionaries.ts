// Single source of truth for every user-facing string on the public
// listings site. Components accept a `locale: Locale` prop and look up
// strings here via getDictionary(locale).
//
// MAINTENANCE: When you add or change a string in any public listings
// component (components/public/*, app/listings/*, app/es/listings/*),
// add the matching key to BOTH the `en` and `es` sections below. See
// CLAUDE.md "UI Conventions" for the full rule.

import type { Locale } from './index';

interface Dictionary {
  nav: {
    brand: string;
    tenantPortal: string;
    admin: string;
    toggleMenu: string;
    call: (phone: string) => string;
  };
  hero: {
    tagline: string;
    headingPre: string;
    headingHome: string;
    headingPost: string;
    ctaSeeListings: string;
    ctaPortal: string;
    ctaCall: (phone: string) => string;
  };
  filters: {
    bedrooms: string;
    any: string;
    bed1plus: string;
    bed2plus: string;
    bed3plus: string;
    bed4plus: string;
    maxRent: string;
    petsOk: string;
    sort: string;
    sortAvailableSoonest: string;
    sortRentLowHigh: string;
    sortRentHighLow: string;
    sortMostBedrooms: string;
  };
  empty: {
    noneTitle: string;
    noneBody: string;
    filteredTitle: string;
    filteredBody: string;
  };
  map: {
    loading: string;
    overlineLocations: string;
    sectionHeading: string;
    geoHint: string;
    popupViewProperty: string;
    popupUnit: (n: number) => string; // e.g. "1 unit available" / "3 units available"
    perMonth: string; // "/mo"
  };
  card: {
    unitsAvailable: (n: number) => string;
    /** A property spanning several buildings: "2602 Delavan Avenue +3 more". */
    addressCount: (first: string, more: number) => string;
    perMonth: string; // "/mo"
  };
  detail: {
    backAll: string;
    specsLine: (bed: number, bath: number, sqft: string, availability: string) => string;
    perMonthLong: string; // "/ month"
    deposit: string;
    appFee: string;
    petPolicy: string;
    applyNow: string;
    callAbout: string;
    portalTenant: string;
    otherUnitsAt: (addr: string) => string;
    unitSpec: (bd: number, ba: number, sqft: string) => string;
    location: string;
    openMaps: string;
    openGallery: string;
    openPhoto: (n: number) => string;
    extraCount: (n: number) => string;
    showAllPhotos: (n: number) => string;
  };
  property: {
    unitsHeading: string;
    unitsSummary: (n: number, rent: string) => string;
    viewUnit: string;
    noUnitsTitle: string;
    noUnitsBody: string;
    seeAllRentals: string;
    callAbout: string;
  };
  footer: {
    brand: string;
    tagline: string;
    callLeasing: string;
    colProspective: string;
    availableRentals: string;
    applyOnline: string;
    colCurrent: string;
    tenantPortal: string;
    payRent: string;
    maintenance: string;
    copyright: (year: number) => string;
    locations: string;
  };
  phone: {
    callUs: (phone: string) => string;
    clickToCopy: string;
    copied: string;
    pressToCopy: (combo: string) => string;
  };
  promo: {
    /** "Ask about our {special}" — the special's name comes from leasing_specials. */
    askAbout: (special: string) => string;
    callCta: string;
    dismiss: string;
  };
  lightbox: {
    closeGallery: string;
    galleryLabel: string;
    prev: string;
    next: string;
    goToPhoto: (n: number) => string;
  };
  availability: {
    callForAvailability: string;
    availableNow: string;
    availablePrefix: string; // e.g. "Available " / "Disponible el "
  };
  languageSwitcher: {
    /** Label shown on this locale's pages, pointing at the OTHER locale. */
    switchTo: string;
    /** aria-label for the switcher link. */
    ariaLabel: string;
  };
  prequal: {
    title: string;
    subtitle: string;
    emailLabel: string;
    emailPlaceholder: string;
    incomeLabel: string;
    incomeHelp: (minIncome: string) => string;
    incomePlaceholder: string;
    creditLabel: string;
    creditBands: {
      below_580: string;
      '580_619': string;
      '620_679': string;
      '680_plus': string;
      unsure: string;
    };
    moveInLabel: string;
    moveInHelp: string;
    submit: string;
    submitting: string;
    cancel: string;
    /** Error shown when the user submits with missing required fields. */
    errorRequired: string;
    errorSubmit: string;
    passedTitle: string;
    passedBody: string;
    continueToApp: string;
    failedTitle: string;
    failedBody: (minIncome: string) => string;
    failedRequirementIncome: (minIncome: string) => string;
    failedRequirementCredit: string;
    close: string;
  };
  inquiry: {
    scheduleTour: string;
    askQuestion: string;
    title: string;
    subtitle: string;
    questionTitle: string;
    questionSubtitle: string;
    firstName: string;
    lastName: string;
    phone: string;
    email: string;
    moveIn: string;
    message: string;
    messagePlaceholder: string;
    smsConsent: string;
    marketingConsent: string;
    submit: string;
    submitting: string;
    cancel: string;
    errorRequired: string;
    errorSubmit: string;
    successTitle: string;
    successBody: (phone: string) => string;
    successBodyNoPhone: string;
    close: string;
    talkToUs: string;
    pickTime: string;
    pickTimeSub: string;
    loadingTimes: string;
    laterDates: string;
    earlierDates: string;
    noTimes: string;
    noTimesCta: string;
    timesError: string;
    slotTaken: string;
    yourTour: string;
    changeTime: string;
    back: string;
    next: string;
    bookTour: string;
    booking: string;
    phoneRequired: string;
    bookedTitle: string;
    bookedBody: (when: string) => string;
    bookedText: (phone: string) => string;
    bookingAs: string;
    editDetails: string;
    confirmTour: string;
    viewListing: string;
  };
}

const en: Dictionary = {
  nav: {
    brand: 'Appreciate Property Management',
    tenantPortal: 'Tenant Portal',
    admin: 'Admin',
    toggleMenu: 'Toggle menu',
    call: (phone) => `Call us at ${phone}`,
  },
  hero: {
    tagline: 'Kansas City · Columbia · Independence',
    headingPre: 'Find your next',
    headingHome: 'home',
    headingPost: '.',
    ctaSeeListings: 'See listings ↓',
    ctaPortal: 'Tenant Portal ↗',
    ctaCall: (phone) => `Call ${phone}`,
  },
  filters: {
    bedrooms: 'Bedrooms',
    any: 'Any',
    bed1plus: '1+',
    bed2plus: '2+',
    bed3plus: '3+',
    bed4plus: '4+',
    maxRent: 'Max rent',
    petsOk: 'Pets OK',
    sort: 'Sort',
    sortAvailableSoonest: 'Available soonest',
    sortRentLowHigh: 'Rent: low to high',
    sortRentHighLow: 'Rent: high to low',
    sortMostBedrooms: 'Most bedrooms',
  },
  empty: {
    noneTitle: 'No rentals available right now.',
    noneBody: 'Check back soon — our portfolio updates hourly.',
    filteredTitle: 'Nothing matches those filters.',
    filteredBody: 'Try widening your criteria.',
  },
  map: {
    loading: 'Loading map…',
    overlineLocations: 'Where we have rentals',
    sectionHeading: 'Our properties on the map',
    geoHint: 'If you allow location access, the map zooms to properties near you.',
    popupViewProperty: 'View property →',
    popupUnit: (n) => `${n} unit${n === 1 ? '' : 's'} available`,
    perMonth: '/mo',
  },
  card: {
    unitsAvailable: (n) => `${n} units available`, // only called for n > 1
    addressCount: (first, more) => `${first} +${more} more`,
    perMonth: '/mo',
  },
  detail: {
    backAll: '← All listings',
    specsLine: (bed, bath, sqft, availability) =>
      `${bed} bed · ${bath} bath · ${sqft} sqft · ${availability}`,
    perMonthLong: '/ month',
    deposit: 'Deposit',
    appFee: 'Application fee',
    petPolicy: 'Pet policy',
    applyNow: 'Apply now ↗',
    callAbout: 'Call about this unit',
    portalTenant: 'Already a tenant? Portal ↗',
    otherUnitsAt: (addr) => `Other units at ${addr}`,
    unitSpec: (bd, ba, sqft) => `${bd} bd · ${ba} ba · ${sqft} sqft`,
    location: 'Location',
    openMaps: 'Open in Google Maps ↗',
    openGallery: 'Open photo gallery',
    openPhoto: (n) => `Open photo ${n}`,
    extraCount: (n) => `+${n} more`,
    showAllPhotos: (n) => `Show all ${n} photos`,
  },
  property: {
    unitsHeading: 'Available units',
    unitsSummary: (n, rent) => `${n} ${n === 1 ? 'unit' : 'units'} available · ${rent}/mo`,
    viewUnit: 'View unit',
    noUnitsTitle: 'No units available here right now.',
    noUnitsBody: 'This property is fully leased at the moment. See our other rentals or call us to get on the list.',
    seeAllRentals: 'See all rentals',
    callAbout: 'Call about this property',
  },
  footer: {
    brand: 'Appreciate Property Management',
    tagline:
      'Property management serving the Kansas City and mid-Missouri rental markets. Thoughtful homes, straightforward leases.',
    callLeasing: 'Leasing Office',
    colProspective: 'Prospective Tenants',
    availableRentals: 'Available Rentals',
    applyOnline: 'Apply Online ↗',
    colCurrent: 'Current Tenants',
    tenantPortal: 'Tenant Portal ↗',
    payRent: 'Pay Rent ↗',
    maintenance: 'Maintenance Request ↗',
    copyright: (year) => `© ${year} Appreciate, Inc. All rights reserved.`,
    locations: 'Kansas City · Columbia · Independence',
  },
  phone: {
    callUs: (phone) => `Call us at ${phone}`,
    clickToCopy: 'Click to copy · tap to call on mobile',
    copied: 'Copied!',
    pressToCopy: (combo) => `Press ${combo} to copy`,
  },
  promo: {
    askAbout: (special) => `Ask about our ${special}`,
    callCta: 'Call',
    dismiss: 'Dismiss',
  },
  lightbox: {
    closeGallery: 'Close gallery',
    galleryLabel: 'Photo gallery',
    prev: 'Previous photo',
    next: 'Next photo',
    goToPhoto: (n) => `Go to photo ${n}`,
  },
  availability: {
    callForAvailability: 'Call for availability',
    availableNow: 'Available now',
    availablePrefix: 'Available ',
  },
  languageSwitcher: {
    switchTo: 'Español',
    ariaLabel: 'Switch to Spanish',
  },
  prequal: {
    title: 'Quick pre-qualification',
    subtitle:
      'Two questions so we can confirm this unit fits your situation before you start the full application.',
    emailLabel: 'Email',
    emailPlaceholder: 'you@example.com',
    incomeLabel: 'Monthly household income',
    incomeHelp: (minIncome) => `We typically look for income at or above ${minIncome}/month for this unit.`,
    incomePlaceholder: '3,500',
    creditLabel: 'Approximate credit score',
    creditBands: {
      below_580: 'Below 580',
      '580_619': '580 – 619',
      '620_679': '620 – 679',
      '680_plus': '680+',
      unsure: 'I\'m not sure',
    },
    moveInLabel: 'Desired move-in date (optional)',
    moveInHelp: 'Helps us match you with the right unit if this one isn\'t ready in time.',
    submit: 'Continue to application',
    submitting: 'Checking…',
    cancel: 'Cancel',
    errorRequired: 'Please fill in your email, income, and credit range.',
    errorSubmit: 'Something went wrong. Please try again or contact us directly.',
    passedTitle: 'You\'re a good fit — let\'s get you started.',
    passedBody:
      'You meet our basic criteria for this unit. Click below to complete the full application in AppFolio.',
    continueToApp: 'Open application ↗',
    failedTitle: 'Thanks for your interest.',
    failedBody: (minIncome) =>
      `Based on what you\'ve shared, this unit may not be the right fit. We typically look for income of at least ${minIncome}/month and a credit score of 620 or higher. We\'ve saved your contact information and will reach out if a unit matching your situation becomes available.`,
    failedRequirementIncome: (minIncome) => `Monthly income of at least ${minIncome}`,
    failedRequirementCredit: 'Credit score of 620 or higher',
    close: 'Close',
  },
  inquiry: {
    scheduleTour: 'Schedule a tour',
    askQuestion: 'Ask a question',
    title: 'Schedule a tour',
    subtitle: 'Tell us how to reach you and we\'ll text you right away to set a time.',
    questionTitle: 'Ask a question',
    questionSubtitle: 'We\'ll text you back right away.',
    firstName: 'First name',
    lastName: 'Last name',
    phone: 'Mobile phone',
    email: 'Email',
    moveIn: 'Desired move-in',
    message: 'Message (optional)',
    messagePlaceholder: 'Best days or times for a tour, questions about the unit…',
    smsConsent: 'Text me about this inquiry. Msg & data rates may apply; reply STOP to opt out.',
    marketingConsent: 'Also text me about specials and new availability.',
    submit: 'Send',
    submitting: 'Sending…',
    cancel: 'Cancel',
    errorRequired: 'Please add your first name and a mobile phone or email.',
    errorSubmit: 'Something went wrong. Please call us or try again.',
    successTitle: 'Got it — we\'re on it',
    successBody: (phone) => `We'll text ${phone} in just a moment. Reply there with a day and time that works, and we'll get you on the schedule.`,
    successBodyNoPhone: 'Our leasing team will reach out shortly to set a time.',
    close: 'Close',
    talkToUs: 'Talk to our leasing team',
    pickTime: 'Pick a tour time',
    pickTimeSub: 'Live openings from our leasing calendar.',
    loadingTimes: 'Loading open times…',
    laterDates: 'Later dates →',
    earlierDates: '← Earlier',
    noTimes: 'No open tour times in the next few weeks.',
    noTimesCta: 'Request a time instead',
    timesError: 'We couldn\'t load tour times. Request a time instead and we\'ll text you.',
    slotTaken: 'Someone just grabbed that time — please pick another.',
    yourTour: 'Your tour',
    changeTime: 'Change',
    back: 'Back',
    next: 'Continue',
    bookTour: 'Book my tour',
    booking: 'Booking…',
    phoneRequired: 'Please add your first name and a mobile phone number.',
    bookedTitle: 'You\'re booked!',
    bookedBody: (when) => `Your tour is set for ${when}.`,
    bookedText: (phone) => `We'll text a confirmation to ${phone}. Reply there anytime with questions.`,
    bookingAs: 'Booking as',
    editDetails: 'Edit',
    confirmTour: 'Confirm tour',
    viewListing: 'See the listing',
  },
};

const es: Dictionary = {
  nav: {
    brand: 'Appreciate Property Management',
    tenantPortal: 'Portal del inquilino',
    admin: 'Administrador',
    toggleMenu: 'Abrir menú',
    call: (phone) => `Llámanos al ${phone}`,
  },
  hero: {
    tagline: 'Kansas City · Columbia · Independence',
    headingPre: 'Encuentra tu próximo',
    headingHome: 'hogar',
    headingPost: '.',
    ctaSeeListings: 'Ver propiedades ↓',
    ctaPortal: 'Portal del inquilino ↗',
    ctaCall: (phone) => `Llama al ${phone}`,
  },
  filters: {
    bedrooms: 'Habitaciones',
    any: 'Cualquiera',
    bed1plus: '1+',
    bed2plus: '2+',
    bed3plus: '3+',
    bed4plus: '4+',
    maxRent: 'Renta máxima',
    petsOk: 'Mascotas permitidas',
    sort: 'Ordenar',
    sortAvailableSoonest: 'Disponibilidad más próxima',
    sortRentLowHigh: 'Renta: menor a mayor',
    sortRentHighLow: 'Renta: mayor a menor',
    sortMostBedrooms: 'Más habitaciones',
  },
  empty: {
    noneTitle: 'No hay propiedades disponibles en este momento.',
    noneBody: 'Vuelve pronto — nuestro inventario se actualiza cada hora.',
    filteredTitle: 'Ninguna propiedad coincide con esos filtros.',
    filteredBody: 'Prueba a ampliar tus criterios.',
  },
  map: {
    loading: 'Cargando mapa…',
    overlineLocations: 'Dónde tenemos propiedades',
    sectionHeading: 'Nuestras propiedades en el mapa',
    geoHint: 'Si permites acceso a tu ubicación, el mapa se enfoca en las propiedades cerca de ti.',
    popupViewProperty: 'Ver propiedad →',
    popupUnit: (n) => `${n} ${n === 1 ? 'unidad disponible' : 'unidades disponibles'}`,
    perMonth: '/mes',
  },
  card: {
    unitsAvailable: (n) => `${n} unidades disponibles`, // n > 1
    addressCount: (first, more) => `${first} +${more} más`,
    perMonth: '/mes',
  },
  detail: {
    backAll: '← Todas las propiedades',
    specsLine: (bed, bath, sqft, availability) =>
      `${bed} ${bed === 1 ? 'habitación' : 'habitaciones'} · ${bath} ${bath === 1 ? 'baño' : 'baños'} · ${sqft} sqft · ${availability}`,
    perMonthLong: '/ mes',
    deposit: 'Depósito',
    appFee: 'Costo de aplicación',
    petPolicy: 'Política de mascotas',
    applyNow: 'Aplicar ahora ↗',
    callAbout: 'Llama sobre esta unidad',
    portalTenant: '¿Ya eres inquilino? Portal ↗',
    otherUnitsAt: (addr) => `Otras unidades en ${addr}`,
    unitSpec: (bd, ba, sqft) =>
      `${bd} ${bd === 1 ? 'hab' : 'hab'} · ${ba} ${ba === 1 ? 'baño' : 'baños'} · ${sqft} sqft`,
    location: 'Ubicación',
    openMaps: 'Abrir en Google Maps ↗',
    openGallery: 'Abrir galería de fotos',
    openPhoto: (n) => `Abrir foto ${n}`,
    extraCount: (n) => `+${n} más`,
    showAllPhotos: (n) => `Ver las ${n} fotos`,
  },
  property: {
    unitsHeading: 'Unidades disponibles',
    unitsSummary: (n, rent) => `${n} ${n === 1 ? 'unidad disponible' : 'unidades disponibles'} · ${rent}/mes`,
    viewUnit: 'Ver unidad',
    noUnitsTitle: 'No hay unidades disponibles aquí por ahora.',
    noUnitsBody: 'Esta propiedad está rentada por completo en este momento. Mira nuestras otras rentas o llámanos para estar en la lista.',
    seeAllRentals: 'Ver todas las rentas',
    callAbout: 'Llama sobre esta propiedad',
  },
  footer: {
    brand: 'Appreciate Property Management',
    tagline:
      'Administración de propiedades en Kansas City y el centro de Missouri. Hogares bien cuidados, contratos sencillos.',
    callLeasing: 'Oficina de arrendamiento',
    colProspective: 'Futuros inquilinos',
    availableRentals: 'Propiedades disponibles',
    applyOnline: 'Aplicar en línea ↗',
    colCurrent: 'Inquilinos actuales',
    tenantPortal: 'Portal del inquilino ↗',
    payRent: 'Pagar renta ↗',
    maintenance: 'Solicitud de mantenimiento ↗',
    copyright: (year) => `© ${year} Appreciate, Inc. Todos los derechos reservados.`,
    locations: 'Kansas City · Columbia · Independence',
  },
  phone: {
    callUs: (phone) => `Llámanos al ${phone}`,
    clickToCopy: 'Haz clic para copiar · toca para llamar en el móvil',
    copied: '¡Copiado!',
    pressToCopy: (combo) => `Pulsa ${combo} para copiar`,
  },
  promo: {
    askAbout: (special) => `Pregunta por nuestra ${special}`,
    callCta: 'Llama',
    dismiss: 'Cerrar',
  },
  lightbox: {
    closeGallery: 'Cerrar galería',
    galleryLabel: 'Galería de fotos',
    prev: 'Foto anterior',
    next: 'Siguiente foto',
    goToPhoto: (n) => `Ir a la foto ${n}`,
  },
  availability: {
    callForAvailability: 'Llama para conocer disponibilidad',
    availableNow: 'Disponible ahora',
    availablePrefix: 'Disponible el ',
  },
  languageSwitcher: {
    switchTo: 'English',
    ariaLabel: 'Cambiar a inglés',
  },
  prequal: {
    title: 'Pre-calificación rápida',
    subtitle:
      'Dos preguntas para confirmar que esta unidad encaja con tu situación antes de comenzar la aplicación completa.',
    emailLabel: 'Correo electrónico',
    emailPlaceholder: 'tu@ejemplo.com',
    incomeLabel: 'Ingreso mensual del hogar',
    incomeHelp: (minIncome) => `Para esta unidad normalmente buscamos un ingreso de al menos ${minIncome}/mes.`,
    incomePlaceholder: '3,500',
    creditLabel: 'Puntaje de crédito aproximado',
    creditBands: {
      below_580: 'Menos de 580',
      '580_619': '580 – 619',
      '620_679': '620 – 679',
      '680_plus': '680+',
      unsure: 'No estoy seguro',
    },
    moveInLabel: 'Fecha deseada de mudanza (opcional)',
    moveInHelp: 'Nos ayuda a recomendarte la unidad correcta si esta no está lista a tiempo.',
    submit: 'Continuar con la aplicación',
    submitting: 'Verificando…',
    cancel: 'Cancelar',
    errorRequired: 'Por favor completa tu correo, ingreso y rango de crédito.',
    errorSubmit: 'Algo salió mal. Intenta de nuevo o contáctanos directamente.',
    passedTitle: 'Eres un buen candidato — vamos a comenzar.',
    passedBody:
      'Cumples con nuestros criterios básicos para esta unidad. Haz clic abajo para completar la aplicación en AppFolio.',
    continueToApp: 'Abrir aplicación ↗',
    failedTitle: 'Gracias por tu interés.',
    failedBody: (minIncome) =>
      `Con base en lo que compartiste, esta unidad podría no ser la mejor opción. Normalmente buscamos un ingreso de al menos ${minIncome}/mes y un puntaje de crédito de 620 o más. Guardamos tu información de contacto y te avisaremos si surge una unidad que coincida con tu situación.`,
    failedRequirementIncome: (minIncome) => `Ingreso mensual de al menos ${minIncome}`,
    failedRequirementCredit: 'Puntaje de crédito de 620 o más',
    close: 'Cerrar',
  },
  inquiry: {
    scheduleTour: 'Agendar una visita',
    askQuestion: 'Hacer una pregunta',
    title: 'Agendar una visita',
    subtitle: 'Dinos cómo contactarte y te enviaremos un mensaje de texto enseguida para fijar la hora.',
    questionTitle: 'Hacer una pregunta',
    questionSubtitle: 'Te responderemos por mensaje de texto enseguida.',
    firstName: 'Nombre',
    lastName: 'Apellido',
    phone: 'Celular',
    email: 'Correo electrónico',
    moveIn: 'Fecha de mudanza deseada',
    message: 'Mensaje (opcional)',
    messagePlaceholder: 'Mejores días u horas para la visita, preguntas sobre la unidad…',
    smsConsent: 'Envíenme mensajes de texto sobre esta consulta. Pueden aplicar tarifas; responde STOP para cancelar.',
    marketingConsent: 'También envíenme mensajes sobre promociones y nuevas unidades disponibles.',
    submit: 'Enviar',
    submitting: 'Enviando…',
    cancel: 'Cancelar',
    errorRequired: 'Agrega tu nombre y un celular o correo electrónico.',
    errorSubmit: 'Algo salió mal. Llámanos o inténtalo de nuevo.',
    successTitle: 'Recibido — ya estamos en ello',
    successBody: (phone) => `En un momento te enviaremos un mensaje al ${phone}. Responde con un día y hora que te funcione y te agendamos.`,
    successBodyNoPhone: 'Nuestro equipo de arrendamiento te contactará pronto para fijar la hora.',
    close: 'Cerrar',
    talkToUs: 'Habla con nuestro equipo',
    pickTime: 'Elige una hora para la visita',
    pickTimeSub: 'Horarios disponibles en nuestro calendario.',
    loadingTimes: 'Cargando horarios…',
    laterDates: 'Fechas posteriores →',
    earlierDates: '← Anteriores',
    noTimes: 'No hay horarios disponibles en las próximas semanas.',
    noTimesCta: 'Solicitar una hora',
    timesError: 'No pudimos cargar los horarios. Solicita una hora y te enviaremos un mensaje.',
    slotTaken: 'Alguien acaba de tomar ese horario — elige otro.',
    yourTour: 'Tu visita',
    changeTime: 'Cambiar',
    back: 'Atrás',
    next: 'Continuar',
    bookTour: 'Agendar mi visita',
    booking: 'Agendando…',
    phoneRequired: 'Agrega tu nombre y un número de celular.',
    bookedTitle: '¡Visita agendada!',
    bookedBody: (when) => `Tu visita es el ${when}.`,
    bookedText: (phone) => `Te enviaremos una confirmación al ${phone}. Responde ahí con cualquier pregunta.`,
    bookingAs: 'Agendando a nombre de',
    editDetails: 'Editar',
    confirmTour: 'Confirmar visita',
    viewListing: 'Ver la propiedad',
  },
};

const dictionaries: Record<Locale, Dictionary> = { en, es };

export function getDictionary(locale: Locale): Dictionary {
  return dictionaries[locale] ?? dictionaries.en;
}

export type { Dictionary };

// ─── Amenity translation map ─────────────────────────────────────────
//
// AppFolio-sourced amenity labels come in English. When rendering on the
// Spanish site we look them up here; unknown labels pass through untouched
// so a new amenity from AppFolio never breaks rendering — it just shows in
// English until this map is extended.

const amenityEs: Record<string, string> = {
  'Pool': 'Piscina',
  'Pets OK': 'Mascotas permitidas',
  'Pets Allowed': 'Mascotas permitidas',
  'Cats OK': 'Gatos permitidos',
  'Dogs OK': 'Perros permitidos',
  'No Pets': 'No se permiten mascotas',
  'Gym': 'Gimnasio',
  'Fitness Center': 'Centro de ejercicio',
  'Parking': 'Estacionamiento',
  'Garage': 'Cochera',
  'Off-Street Parking': 'Estacionamiento privado',
  'Laundry': 'Lavandería',
  'In-Unit Laundry': 'Lavadora/secadora en la unidad',
  'Washer/Dryer': 'Lavadora y secadora',
  'Washer & Dryer': 'Lavadora y secadora',
  'Dishwasher': 'Lavaplatos',
  'Air Conditioning': 'Aire acondicionado',
  'Central Air': 'Aire acondicionado central',
  'Heating': 'Calefacción',
  'Central Heat': 'Calefacción central',
  'Balcony': 'Balcón',
  'Patio': 'Patio',
  'Yard': 'Jardín',
  'Fenced Yard': 'Jardín cercado',
  'Hardwood Floors': 'Pisos de madera',
  'Carpet': 'Alfombra',
  'Tile': 'Baldosa',
  'Stainless Steel Appliances': 'Electrodomésticos de acero inoxidable',
  'Granite Countertops': 'Encimeras de granito',
  'Walk-in Closet': 'Clóset tipo vestidor',
  'Elevator': 'Elevador',
  'Storage': 'Almacenamiento',
  'Storage Unit': 'Bodega',
  'Utilities Included': 'Servicios incluidos',
  'Water Included': 'Agua incluida',
  'Trash Included': 'Recolección de basura incluida',
  'Internet Included': 'Internet incluido',
  'Furnished': 'Amueblado',
  'Unfurnished': 'Sin amueblar',
  'Smoking Allowed': 'Se permite fumar',
  'Non-Smoking': 'No se permite fumar',
  'Handicap Accessible': 'Acceso para discapacitados',
  'On-Site Maintenance': 'Mantenimiento en sitio',
  'On-Site Management': 'Administración en sitio',
};

/** Translate an AppFolio amenity label. Unknown labels pass through. */
export function translateAmenity(label: string, locale: Locale): string {
  if (locale === 'en') return label;
  return amenityEs[label] ?? label;
}
