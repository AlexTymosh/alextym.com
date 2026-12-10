type ProjectOverview = {
  focus: string;
  challenge: string;
  approach: string;
  highlights: readonly (string | { label: string; description: string })[];
  preview: { src: string; alt: string; caption: string; width?: number; height?: number; kind?: "concept" };
  footer?: string;
};

export const projectOverviews: Readonly<Partial<Record<string, ProjectOverview>>> = {
  sameplace: {
    focus: "The meeting place never changes.",
    challenge: "Distance separates friends, but video calls cannot recreate the atmosphere of spending time together. SamePlace brings conversation, games, music and personalised virtual spaces into one place.",
    approach: "A modular room-first architecture separates persistent rooms from game sessions. Server-authoritative game engines, WebSocket, WebRTC and transactional Firestore storage support real-time interaction, scoped access and recovery of unfinished games.",
    highlights: [
      { label: "Virtual spaces", description: "Persistent private rooms with interactive interiors, video calls and scoped access." },
      { label: "Modular games", description: "A custom Activity SDK, independent Domino and Preferans engines, configurable rules and saved progress." },
      { label: "Context-aware AI", description: "A personal assistant that understands room context and game rules." },
      { label: "Shared music", description: "Photorealistic retro stereos, personal music libraries and shared playback controls, designed for independent WebRTC audio without server-side file storage." },
      { label: "Social features", description: "Friends, invitations, a meeting calendar, chat and game statistics." },
    ],
    preview: {
      src: "/images/portfolio/sameplace-concept.png",
      alt: "Concept illustration of SamePlace with a gazebo meeting room, fictional participant portraits, Domino, Preferans and retro music equipment; not a live screenshot.",
      caption: "Concept artwork · Shared rooms, games and music",
      width: 1671,
      height: 941,
      kind: "concept",
    },
    footer: "Private beta · Modular social platform · Access by permission.",
  },
  preferans: {
    focus: "Private beta: a familiar card table, shared house rules, and three friends — wherever they are.",
    challenge: "Recreate a personal three-player Preferans variant with its own bidding hierarchy, misere, whist, settlement rules and traditions, while keeping player hands private and access invitation-only.",
    approach: "The project separates a deterministic Python game engine and auditable scoring from authenticated online rooms. The React interface uses server-projected game state; optional peer-to-peer media and consent-based local recording remain feature-gated pending acceptance testing.",
    highlights: [
      "Private three-player rooms with authenticated access and seat-based visibility.",
      "House-rule contracts covering bids, misere, whist, pass-outs and pool, hill and vist accounting.",
      "Immutable completed-game history, statistics and rankings.",
      "Optional audio/video and local recording, disabled until privacy and device testing are complete.",
    ],
    preview: {
      src: "/images/portfolio/preferans-concept.png",
      alt: "Illustrated nostalgic apartment room with a green three-player card table; conceptual artwork, not a live game screenshot.",
      caption: "Concept artwork · Private three-player card game",
    },
  },
  fleet_hub: {
    focus: "One vehicle. Every issue. A shared conversation.",
    challenge: "A rapid concept for aligning a parent company and its subsidiary when their operational units differ: one tracks breakdown tickets, while the other manages vehicles and the events in each vehicle's lifecycle.",
    approach: "The prototype models a shared hub linking KEY2 ERP vehicle records with HoTH tickets and repair events. It gives internal departments and external partners one place to coordinate work, with conversations, decisions and next actions tied to the vehicle and its issues.",
    highlights: [
      "Connect vehicle records, defect tickets and repair events in one operational view.",
      "Keep partner communication and internal updates in a shared issue history.",
      "Explore repair workflows, operational controls and record reconciliation.",
      "Import your own vehicle records, process them through operational workflows and export fleet data to Excel.",
    ],
    preview: {
      src: "/images/portfolio/fleet-vor-hub-demo.png",
      alt: "Fleet Issue Hub with a synthetic vehicle, linked ticket, shared communication history and repair workflow.",
      caption: "Issue Hub · Example vehicle and repair workflow",
    },
  },
  workforce_intelligence: {
    focus: "From staff feedback to reviewed, measurable action.",
    challenge: "Staff feedback contains useful signals, but recurring themes, uneven participation and small samples make it difficult to decide what deserves attention. This concept connects text analysis with workforce and recruitment data.",
    approach: "AI groups written feedback into themes and proposes findings linked to supporting excerpts. Deterministic analytics calculate representation weights, effective sample sizes and review priorities. A human analyst reviews the evidence before findings are published and translated into management actions.",
    highlights: [
      "Compare weighted and unweighted feedback, with small-sample suppression.",
      "Review AI findings and evidence, then record decisions, recommended actions and outcomes.",
      "Explore an ERP-style workforce simulation: staffing records, recruitment funnels, conversion rates, forecasts and what-if scenarios.",
      "Import your own workforce dataset, validate and analyse it, then export Excel reports.",
    ],
    preview: {
      src: "/images/portfolio/workforce-intelligence-light.png",
      alt: "People Voice in light theme showing a reviewed synthetic staff-feedback finding, theme frequency and supporting evidence.",
      caption: "People Voice · Light theme · Seeded demonstration findings",
    },
  },
};
