# Access management language preference

The protected `/settings/access` workspace defaults to Russian. RU/EN switches
presentation in place and retains the current form/filter state. A path-scoped,
non-sensitive `access_management_lang` browser cookie stores the preference for
reloads. The server accepts only `en` or defaults to `ru`. No profile, Firestore,
API or authorization changes are introduced; no extra reads on language switch.
Other Settings pages and shared editors outside the access locale provider stay
English, as do the outer navigation shell, project names and technical IDs.

`frontend/lib/portfolio-lab/access-messages.ru.json` is the centralized Russian
catalogue. English keys are the default text. The file name follows the root
AGENTS rule and is the only place where raw Cyrillic is allowed. Roles, states,
provider IDs, sort/filter values, DOM data attributes and API payloads remain
canonical English values. Native selects have explicit option values where their
labels are localized. The dictionary must not translate user-supplied strings.

Existing English browser assertions explicitly opt into EN. The added emulator
browser test checks default RU, switching, persisted preference, retained
selection and canonical select values on both viewport projects. The unit tests
check catalogue placeholders and input validation. Run full repository CI and
isolated emulator acceptance; visual acceptance still needs a real browser.
