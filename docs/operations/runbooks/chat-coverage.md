# Runbook: chat coverage (`FabtChatMissRateHigh`)

**Alert:** `FabtChatMissRateHigh` (warning, routes to email only per the severity-based routing introduced in v0.49.0).
**Source:** `deploy/prometheus/chat.rules.yml`, metric `fabt_chat_turns_total{intent,outcome}` from `POST /api/v1/metrics/chat-turn`.
**Owner surface:** the chat command interface in the PWA (`frontend/src/chat/`), OpenSpec change `chat-command-interface`, issue #257.

## What the alert means

More than 30 percent of chat turns over the trailing 24 hours ended in a **miss** (the grammar understood nothing) or a **fallback** (two misses in a row; since v0.64.3 the chat stays open and offers the form), with at least 50 turns in that window, sustained for an hour.

Nothing is down. Every miss still offers "Open in form", so users complete their task on the regular page. The alert exists because the chat has **no language model**: it understands a closed set of templates plus a small English and Spanish table of number and period words (design D4). If people phrase things the table does not cover, the only way anyone learns is this counter.

## What is and is not recorded

The browser reports exactly two enumerated strings per turn: the matched intent (or `none`) and the outcome. Utterance text, slot values, shelter names and identifiers never leave the device and cannot be retrieved from the server by anyone. Do not look for them.

## Triage, in order

1. **Open the Grafana dashboard** `FABT Chat Coverage` (`grafana/dashboards/fabt-chat-coverage.json`). Check the **Turns (24 h)** stat: if it is close to 50 the signal is thin and a single confused session can trip it. Wait for the next evaluation before acting.
2. **Look at "Turns by outcome"**. A spike of `fallback` with few `miss` rows means people hit two misses quickly, which points at one unsupported phrasing repeated. A broad `miss` rise across hours points at a vocabulary gap or a new user group (for example a tenant that has just onboarded Spanish-speaking outreach staff).
3. **Look at "Matched turns by intent"** for the same window. The intents that are matching tell you what people are trying to do; the gap is usually a neighbouring phrasing of the top intent.
4. **Ask the tenant admin**, not the counter. The CoC admin's Chat coverage card in the admin panel shows the same numbers. Ask what their staff were trying to say. That conversation is the only source of the missing phrasing.

### The `partial` outcome

A turn is `partial` when a question search ran and some typed words were not used (the person sees those words named in the reply). It counts as a turn but not as a miss (the ratio is `miss` plus `fallback` over all turns), so a `partial` turn lowers the ratio and never raises this alert. Read it beside the miss ratio: if misses fall while `partial` rises, the chat is searching more and understanding less of each sentence. The fix is the same as for a miss, in the word tables named below. A rise in `partial` alone, with a flat miss ratio, usually means people are adding detail the search has no field for (a street, a landmark, a time); that is expected and needs no change.

## Fix

Extend the grammar, never the alert threshold.

- New phrasing for an existing intent: add an alternative to the matching template in `frontend/src/chat/parser/catalogue.ts`. The seeded corpus test (`corpus.test.ts`) generates sentences from every template, so the new form is exercised automatically.
- A word in a plain question that the chat names back as unused: add it to the right list in `frontend/src/chat/understand/question.ts` (who the bed is for, a need, a place word) and add the sentence to `frontend/src/chat/questions/questions.corpus.ts` with the outcome the design gives it. The corpus test has four gates; the first two (safety and location replies, and sentences that must never search) allow no failure.
- A danger or location phrase that was not recognised: `frontend/src/chat/understand/safety.ts`. These lists are reviewed by a person with DV advocacy experience before release; do not ship an addition without that review.
- New number or period word: add it to the table in `frontend/src/chat/parser/recognizers.ts` and its test.
- A whole new intent is a scope change: open a follow-up OpenSpec change rather than growing the catalogue ad hoc. The intent catalogue is the scope boundary (see `frontend/src/chat/README.md`).

Spanish additions go through the native-speaker review step before release (task 8.3 of the change), not straight to main.

## Verify

After the release that carries the fix, the ratio on the dashboard should fall within a day of normal use. The alert resolves on its own once the 24-hour window drops below 30 percent.

## When to silence

Only during a planned demo or training session where a facilitator is deliberately typing unsupported sentences to show the fallback. Silence for the duration of the session with a comment naming it, not longer.

## Related

- `deploy/prometheus/tests/chat.test.yml`: promtool cases for fire, healthy, low volume and fresh backend.
- `backend/src/main/java/org/fabt/chat/ChatMetrics.java`: every intent-and-outcome pair is registered at zero on start so the ratio evaluates on a fresh backend.
- Issue #245: CI guard that every metric named in a rule is exported by the backend.
