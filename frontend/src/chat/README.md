# Chat command interface (stage 1)

Deterministic, bilingual (en/es), browser-side structured chat over the existing REST
endpoints. No LLM, no network parsing. OpenSpec: `openspec/changes/chat-command-interface`
in the docs repo; tracking issue #257.

## Scope boundary — the intent catalogue IS the spec

| Intent | Required slots | Optional slots | Endpoint |
|---|---|---|---|
| search_beds | — | population, county, features (pets, wheelchair, felonies), shelterTypes | `POST /api/v1/queries/beds` |
| place_hold | shelter (card button, or last results; never a DV or unknown shelter) | population, notes | `POST /api/v1/reservations` |
| release_hold | reservation (from my holds) | — | `PATCH /api/v1/reservations/{id}/cancel` |
| my_holds | — | — | `GET /api/v1/reservations` |
| my_referrals | — | — | `GET /api/v1/dv-referrals/mine` (dvAccess only) |
| update_counts | shelter (coordinator's), counts by unit | — | `PATCH /api/v1/shelters/{id}/availability` |
| unmet_demand | — | period (default last 7 nights) | `GET /api/v1/analytics/demand` |
| bed_maintenance | — | — | opens `/bed-maintenance` (CoC admin) |
| help, cancel, open_form | — | — | local |

Anything outside this table is not a chat feature: the reply offers "Open in form".
No template, slot or reply may yield a shelter address (DV guardrail, design D8).

## Layout

- `parser/` — template compiler (`[a|b]` alternatives, `[optional]`, `{slot}`), en/es
  template catalogue, both-grammars-per-turn resolution, number/date recogniser.
- `lexicon/` — slot vocabularies derived from `src/i18n/{en,es}.json` plus synonyms;
  counties from `GET /api/v1/active-counties`.
- `dialogue/` — pure reducer: idle → intentChosen → fillingSlot → confirming → executing → result.
- `ui/` — ChatSheet (bottom sheet < 768 px, right panel above), chips, recap card, result cards.
- `voice/` — `useSpeechRecognition` (browser API only; disabled in DV context).

Build flag: `VITE_CHAT_ENABLED` (default on). Utterances are never logged, stored or sent
anywhere but the endpoint the intent requires.
