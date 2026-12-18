# ADR 0034: Adopt existing open-source projects first

- Status: Accepted (2026-12-18), standing rule from the owner
- Date: 2026-12-18
- Scope: Every part of the app: recording, editing, effects, transitions, audio processing, AI-assisted editing, motion graphics, rendering and export

## Decision

Urushi adopts and integrates mature open-source repositories, frameworks, libraries and components wherever they exist. Each of these areas already has mature implementations, so nothing in it is written from scratch unless a compelling reason is written down first, in an ADR or in the parts table.

Our own effort goes to integration, interoperability between the adopted projects, usability and the gaps nobody else fills. The measure is the lowest development and maintenance cost.

## Consequences

- `docs/research/OPEN_SOURCE_ARCHITECTURE.md` becomes the plan. It names, for each part, what Urushi wrote itself, the mature project that does the same, that project's licence, and whether to replace, wrap or keep, with one line of reason.
- Where our own code duplicates a mature project, the default is to replace it. The part that costs most to maintain goes first.
- A new feature first names the existing project that provides it. Building it ourselves needs a written reason.
- Licences are checked before adoption, and the notices ship with the app.
- ADR 0032 (more engines written by us in Rust) stays on hold under this rule.
- Replacement work happens on a branch. It merges only after it passes the same native user pass as the release the owner records with, so that build never breaks.
