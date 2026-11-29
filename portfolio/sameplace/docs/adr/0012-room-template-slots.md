# ADR 0012: Room templates as media slot compositions

Status: accepted for SP05.6.

The window house, memory wall, art gallery, bar counter and matrix are first-class creatable room interiors. The previous apartment, garage, beach and boat remain readable and editable for existing rooms, but are not offered for new rooms. Card club remains available. No migration or deletion of stored rooms, templates, or furniture is performed.

A themed layout uses one shared TemplateStage for previews and live rendering. Each slot contains its own frame and participant media, rather than positioning a video over separately drawn window openings. Slot count follows capacity, order is deterministic by public participant ID for the current membership; the order may shift after a participant leaves. Media streams and microphone controls remain owned by the existing meeting controller. Empty slots are decoration, not live feeds. No camera data is exposed to the room catalogue. Matrix decoration uses CSS and respects reduced motion. Optional scene objects can be removed, and the surface and music device can be hidden without disabling music playback. Structural background artwork is still part of a template.

Connection requests are bounded by a 15-second ticket deadline and a 20-second snapshot deadline. Existing errors, including OTHER_MEETING and TAB_LIMIT, are shown explicitly. Do not bypass membership, media consent, or connection capacity. The actual cause of the Owner's asymmetric connection failure requires runtime evidence.

The chat subscriber remains mounted across drawers. It uses the existing chat revision and HTTP page, never periodic polling. Initial history is not shown as new toasts; new messages are queued with at most four visible for three seconds each. The toast is not a substitute for the persisted room chat. The diagnostics control toggles a local HUD; detailed moderation remains available through the audio panel where applicable. A deliberate EXIT goes directly to the room catalogue; top-level navigation prompts before leaving.
