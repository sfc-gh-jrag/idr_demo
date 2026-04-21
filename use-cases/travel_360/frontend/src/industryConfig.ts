type Flavor = 'TRAVEL' | 'ME';

interface DemoPersonaConfig {
  id: string;
  travelerId: string;
  name: string;
  iconKey: string;
  highlight: string;
  title: string;
  subtitle: string;
  scenario: string;
  challenge: string;
  idrSolution: string;
  businessValue: string[];
}

interface TableMetaConfig {
  friendlyName: string;
  description: string;
  exampleQuestions: string[];
}

interface IndustryConfig {
  appTitle: string;
  appEmoji: string;
  entityName: string;
  entityNamePlural: string;

  source1Label: string;
  source1Icon: string;
  source1Prefix: string;
  source2Label: string;
  source2Icon: string;
  source2Prefix: string;

  searchPlaceholder: string;
  nonMemberLabel: string;

  fields: {
    pnr: string;
    route: string;
    departure: string;
    arrival: string;
    cabinClass: string;
    bookingStatus: string;
    loyaltyId: string;
    tier: string;
    lifetimeMiles: string;
    preferredAirport: string;
    flightInfo: string;
    passengerInfo: string;
    baggage: string;
    ancillaryPurchases: string;
    flight: string;
    seat: string;
    checkin: string;
    channel: string;
  };

  preferencesIcon: string;
  preferencesLabel: string;

  segmentSubtitle: string;
  segmentPlaceholder: string;
  segmentExamples: string[];

  demoPersonas: Record<string, DemoPersonaConfig>;

  tableMetadata: Record<string, TableMetaConfig>;
  relationshipDescriptions: Record<string, string>;
}

const TRAVEL_CONFIG: IndustryConfig = {
  appTitle: 'Traveler 360',
  appEmoji: '✈️',
  entityName: 'Traveler',
  entityNamePlural: 'Travelers',

  source1Label: 'Booking',
  source1Icon: '✈️',
  source1Prefix: 'BK',
  source2Label: 'Loyalty',
  source2Icon: '🎖️',
  source2Prefix: 'LYL',

  searchPlaceholder: 'Search by name, email, or loyalty ID...',
  nonMemberLabel: 'Non-member',

  fields: {
    pnr: 'PNR',
    route: 'Route',
    departure: 'Departure',
    arrival: 'Arrival',
    cabinClass: 'Class',
    bookingStatus: 'Status',
    loyaltyId: 'Loyalty ID',
    tier: 'Tier',
    lifetimeMiles: 'Lifetime Miles',
    preferredAirport: 'Home Airport',
    flightInfo: 'Flight Info',
    passengerInfo: 'Passenger Info',
    baggage: 'Baggage',
    ancillaryPurchases: 'Ancillary Purchases',
    flight: 'Flight',
    seat: 'Seat',
    checkin: 'Check-in',
    channel: 'Channel',
  },

  preferencesIcon: '✈️',
  preferencesLabel: 'Preferences',

  segmentSubtitle: 'Ask questions in natural language to find and analyze traveler segments',
  segmentPlaceholder: 'Ask a question about your travelers...',
  segmentExamples: [
    'How many travelers do we have?',
    'Show me Gold members from California',
    'What is the total revenue by cabin class?',
    'Find travelers with more than 100,000 lifetime miles',
    'How many bookings were made through mobile?',
    'Show average booking value by loyalty tier',
  ],

  demoPersonas: {
    'fragmented-nonmember': {
      id: 'fragmented-nonmember',
      travelerId: '90b16052-1f46-4014-a0a5-8fd75ea7f97f',
      name: 'Christopher Johnson',
      iconKey: 'Layers',
      highlight: 'fragmented',
      title: 'The Fragmented Non-Member',
      subtitle: '7 bookings • No loyalty • Multiple channels',
      scenario: 'Christopher has booked 7 flights across different channels (Travel Agent, Web, Mobile App) but never joined the loyalty program.',
      challenge: 'Without a loyalty ID as an anchor, how do you recognize this is the same person across bookings?',
      idrSolution: 'IDR matches his records using Email + Name + DOB deterministic rules, creating a unified profile despite no loyalty membership.',
      businessValue: [
        'Recognize repeat customers without loyalty accounts',
        'Build complete booking history for personalization',
        'Target high-value non-members for loyalty enrollment',
      ],
    },
    'duplicate-membership': {
      id: 'duplicate-membership',
      travelerId: '64baebde-9247-4ddf-90fe-906531b5d0ea',
      name: 'Larry Baker',
      iconKey: 'Users',
      highlight: 'duplicate',
      title: 'The Duplicate Member',
      subtitle: 'Bronze • 12 source records • Merged identity',
      scenario: 'Larry has 12 source records merged into a single profile - 11 booking records plus his loyalty membership. He booked as a guest with different emails and phone numbers before joining the loyalty program.',
      challenge: 'When travelers book as guests with varying contact info and later sign up for loyalty, you get fragmented customer data that needs consolidation.',
      idrSolution: 'IDR identifies matches via Loyalty ID deterministic match AND Email+Name+DOB and Phone+Name+DOB fuzzy matching, merging all records into one golden profile.',
      businessValue: [
        'Eliminate duplicate customer records',
        'Consolidate loyalty points and miles accurately',
        'Single source of truth for customer engagement',
      ],
    },
    'data-entry-errors': {
      id: 'data-entry-errors',
      travelerId: 'ab5493f5-43f0-48fa-9830-a06fe777fc5b',
      name: 'Eric Lee',
      iconKey: 'FileWarning',
      highlight: 'typo',
      title: 'The Data Quality Challenge',
      subtitle: 'Silver • 8 bookings • 5 channels',
      scenario: 'Eric has 8 bookings across Travel Agent, Call Center, Mobile App, Airport Kiosk, and Web channels. Each channel captures data differently - some with full details, others incomplete.',
      challenge: 'Data entry variations, typos, and incomplete records make it hard to know if "Eric Lee" and "Ericson Lee" are the same person.',
      idrSolution: 'IDR uses fuzzy matching with configurable thresholds, Soundex phonetic matching, and multiple identifier correlation to link records despite data quality issues.',
      businessValue: [
        'Overcome data entry inconsistencies',
        'Link records across data quality levels',
        'Improve match rates without false positives',
      ],
    },
    'guest-to-member': {
      id: 'guest-to-member',
      travelerId: '22b7364c-1367-44f6-9214-54e4419cca77',
      name: 'James Carter',
      iconKey: 'UserPlus',
      highlight: 'conversion',
      title: 'The Guest-to-Member Journey',
      subtitle: 'Platinum • 7 bookings • Converted member',
      scenario: 'James booked multiple flights as a guest before eventually signing up for the loyalty program. Some early bookings had no loyalty ID - he was a guest then.',
      challenge: 'How do you link historical guest bookings to a new member profile to give them credit for past activity?',
      idrSolution: 'IDR matched his guest bookings to his loyalty account via Email+Name+DOB, retroactively connecting his complete travel history.',
      businessValue: [
        'Credit new members for historical bookings',
        'Accurate lifetime value calculation',
        'Better welcome experience with known preferences',
      ],
    },
  },

  tableMetadata: {
    'BOOKING_ENRICHED': {
      friendlyName: 'Flight Bookings',
      description: 'All flight booking records including dates, fares, cabin class, payment methods, and booking status.',
      exampleQuestions: ['How many bookings this month?', 'Show revenue by cabin class', 'What bookings came from mobile?'],
    },
    'TRAVELER_PROFILE': {
      friendlyName: 'Traveler Profiles',
      description: 'Unified customer profiles with contact details, preferences, and travel history summary.',
      exampleQuestions: ['How many travelers do we have?', 'Find travelers in California', 'Show travelers with high confidence scores'],
    },
    'LOYALTY_MEMBER': {
      friendlyName: 'Loyalty Program',
      description: 'Frequent flyer membership information including tier status, lifetime miles, and join dates.',
      exampleQuestions: ['How many Gold members?', 'Find travelers with 100k+ miles', 'Show loyalty tier distribution'],
    },
    'FLIGHT': {
      friendlyName: 'Flight Details',
      description: 'Flight schedule information including routes, departure/arrival times, and flight status.',
      exampleQuestions: ['Flights from SFO to JFK', 'Show delayed flights', 'What routes have the most bookings?'],
    },
    'TRAVELER_BOOKING_BRIDGE': {
      friendlyName: 'Traveler Bookings Link',
      description: 'Connects travelers to their flight bookings, enabling queries across both datasets.',
      exampleQuestions: ['Show all bookings for a traveler', 'Find travelers with multiple bookings'],
    },
  },

  relationshipDescriptions: {
    'BOOKING_ENRICHED->FLIGHT': 'Flight booking records are linked to flight schedule details.',
    'TRAVELER_BOOKING_BRIDGE->BOOKING_ENRICHED': 'Connects each traveler to their flight bookings.',
    'TRAVELER_BOOKING_BRIDGE->TRAVELER_PROFILE': 'Links booking history to traveler profiles.',
    'TRAVELER_PROFILE->LOYALTY_MEMBER': 'Traveler profiles are connected to their loyalty program membership.',
  },
};

const ME_CONFIG: IndustryConfig = {
  appTitle: 'Subscriber 360',
  appEmoji: '🎬',
  entityName: 'Subscriber',
  entityNamePlural: 'Subscribers',

  source1Label: 'Engagement',
  source1Icon: '🎬',
  source1Prefix: 'ENG',
  source2Label: 'Account',
  source2Icon: '👤',
  source2Prefix: 'ACT',

  searchPlaceholder: 'Search by name, email, or account ID...',
  nonMemberLabel: 'Non-subscriber',

  fields: {
    pnr: 'Content ID',
    route: 'Genre',
    departure: 'Started',
    arrival: 'Ended',
    cabinClass: 'Content Tier',
    bookingStatus: 'Status',
    loyaltyId: 'Account ID',
    tier: 'Plan',
    lifetimeMiles: 'Watch Hours',
    preferredAirport: 'Preferred Genre',
    flightInfo: 'Content Info',
    passengerInfo: 'Viewer Info',
    baggage: 'Devices',
    ancillaryPurchases: 'Add-on Purchases',
    flight: 'Title',
    seat: 'Profile',
    checkin: 'Last Active',
    channel: 'Platform',
  },

  preferencesIcon: '🎬',
  preferencesLabel: 'Preferences',

  segmentSubtitle: 'Ask questions in natural language to find and analyze subscriber segments',
  segmentPlaceholder: 'Ask a question about your subscribers...',
  segmentExamples: [
    'How many subscribers do we have?',
    'Show me Premium subscribers from California',
    'What is the total revenue by content tier?',
    'Find subscribers with more than 1,000 watch hours',
    'How many sessions were started on mobile?',
    'Show average session value by plan tier',
  ],

  demoPersonas: {
    'ai-name-resolution': {
      id: 'ai-name-resolution',
      travelerId: '4b4dea61-b199-44a6-996e-1d516e7e5b6b',
      name: 'Gregory Mitchell',
      iconKey: 'Sparkles',
      highlight: 'ai-match',
      title: 'The AI-Resolved Name Reversal',
      subtitle: 'Bronze • 10 records • AI Review approved',
      scenario: 'Gregory Mitchell has 9 engagement records across the platform plus an account subscription. Most records match cleanly via Account ID. But two older engagement records were entered with his name reversed as "Mitchell Greg" — a common data entry issue when first name and last name fields are swapped.',
      challenge: 'Traditional deterministic matching on name + email would fail because "Gregory Mitchell" ≠ "Mitchell Greg". These orphaned records would create a phantom viewer, splitting watch history and undermining personalization.',
      idrSolution: 'The pipeline first links 8 engagement records to the account via Account ID (100% confidence). Phone+Name+DOB matching catches one swapped-name record at 98%. For the remaining stubborn record, AI Review analyzes the full identifier overlap — identical email, phone, DOB — and approves the merge at 95% confidence despite the name reversal.',
      businessValue: [
        'Complete subscriber profile for accurate recommendations',
        'No phantom viewers inflating subscriber counts',
        'AI-powered resolution catches what rules miss',
      ],
    },
  },

  tableMetadata: {
    'BOOKING_ENRICHED': {
      friendlyName: 'Content Engagements',
      description: 'All content viewing records including dates, revenue, content tier, payment methods, and engagement status.',
      exampleQuestions: ['How many sessions this month?', 'Show revenue by content tier', 'What sessions came from mobile?'],
    },
    'TRAVELER_PROFILE': {
      friendlyName: 'Subscriber Profiles',
      description: 'Unified subscriber profiles with contact details, preferences, and viewing history summary.',
      exampleQuestions: ['How many subscribers do we have?', 'Find subscribers in California', 'Show subscribers with high confidence scores'],
    },
    'LOYALTY_MEMBER': {
      friendlyName: 'Subscription Plans',
      description: 'Subscription membership information including plan tier, watch hours, and join dates.',
      exampleQuestions: ['How many Premium subscribers?', 'Find subscribers with 1000+ watch hours', 'Show plan tier distribution'],
    },
    'FLIGHT': {
      friendlyName: 'Content Catalog',
      description: 'Content information including genres, availability windows, and content status.',
      exampleQuestions: ['Content in Drama genre', 'Show trending content', 'What genres have the most views?'],
    },
    'TRAVELER_BOOKING_BRIDGE': {
      friendlyName: 'Subscriber Engagement Link',
      description: 'Connects subscribers to their content engagements, enabling queries across both datasets.',
      exampleQuestions: ['Show all sessions for a subscriber', 'Find subscribers with multiple sessions'],
    },
  },

  relationshipDescriptions: {
    'BOOKING_ENRICHED->FLIGHT': 'Content engagement records are linked to content catalog details.',
    'TRAVELER_BOOKING_BRIDGE->BOOKING_ENRICHED': 'Connects each subscriber to their content engagements.',
    'TRAVELER_BOOKING_BRIDGE->TRAVELER_PROFILE': 'Links engagement history to subscriber profiles.',
    'TRAVELER_PROFILE->LOYALTY_MEMBER': 'Subscriber profiles are connected to their subscription plan.',
  },
};

const CONFIGS: Record<Flavor, IndustryConfig> = {
  TRAVEL: TRAVEL_CONFIG,
  ME: ME_CONFIG,
};

const ACTIVE_FLAVOR: Flavor = (import.meta.env.VITE_INDUSTRY || 'TRAVEL') as Flavor;
export const config = CONFIGS[ACTIVE_FLAVOR] || CONFIGS.TRAVEL;
export type { IndustryConfig, DemoPersonaConfig, TableMetaConfig, Flavor };
