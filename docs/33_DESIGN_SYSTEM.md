# Simple native design system

## Direction

The app should feel focused, direct, and easy to learn. Use current creator-tool patterns as reference for restraint and workflow clarity. Do not copy another product's branding, wording, assets, or exact composition.

## Themes (ADR 0024)

Light Canvas is the default; Studio Dark, Cinematic (a different layout: the video fills the window, controls float over it), Paper and Custom are chosen in Settings. Colours come from CSS variables on the document element (`data-theme`, `data-layout`); components use only variables, so every theme and every custom palette applies everywhere. Each step shows its main action and puts the rest under a disclosure.

## Light Canvas layout (ADR 0024)

Application bar 72 px, no rule; stepper row with 40 px circles and 1.5 px connectors; one `.stage-card` holding a `.stage-media` (white, 24 px radius, soft shadow, 20 px padding: picture 16 px radius, player bar, timeline) and the step's `.stage-panel` below it; a `.source-row` (file chip, duration chip, Add footage) only on Import; the primary action is a pill. `#viewer[data-stage]` carries the current step for stage-specific rules. Components use only theme variables, so every theme and any custom palette applies.

## Window structure

The normal project window has four areas:

1. Compact top bar with project name, compact current step, undo, redo, and the relevant next action.
2. Main canvas or task content.
3. A compact timeline strip in Review and the full editor (ADR 0031 removed Review).
4. Clips is a step of its own (selectable vertical clip cards with a Skip action); the Done screen follows Export.
5. One context panel or a collapsed Codex drawer.

Do not show a permanent multi-section sidebar. The Home screen and Settings may use a compact navigation list. Project screens use a step header and Back action.

## Progressive disclosure

- Show one primary action.
- Show no more than one inspector.
- Hide empty tracks.
- Collapse advanced settings.
- Replace raw logs with plain status.
- Put diagnostics behind Help > Diagnostics.
- Keep the Codex drawer collapsed until the user opens it or Codex needs a decision.

## Core components

- primary and secondary buttons
- segmented choices
- source cards
- simple device picker
- preview canvas
- compact timeline ruler and tracks
- selection inspector
- Magic Wand menu
- progress sheet
- toast and blocking alert
- review finding row
- model picker
- searchable local asset picker

## Visual tokens

The included current individual screenshots establish the dark palette and accent direction. Apply their mandatory correction notes. Start with:

- neutral dark and light themes
- one accent colour
- high contrast text
- 8 px spacing grid
- 8 to 12 px radii
- 40 px minimum primary control height
- 44 px minimum pointer target where space allows
- restrained shadows and borders
- motion between 120 and 240 ms for ordinary UI transitions

Implemented tokens (2026-10-07, `apps/desktop/renderer/style.css`): background #0b0d13 with three surface steps, borders #252a39/#363d54, text #eceef4/#a4aabb/#767d92, one violet accent #6d4aff (white text 5.15:1; hover darkens to #5c3bef), red only for recording and destructive marks, green only for positive results. 8 px radii for controls, 10 to 14 px for panels, 36 px compact controls in toolbars and 40 px or more for primary actions. Icons are inline 24 px stroke SVGs injected from `data-icon` and hidden from assistive technology; every control keeps its text or aria-label. A system font stack (Inter or Segoe UI when installed) is used; no font is bundled.

Decision (2026-10-07): item 3 of the window structure is revised. A compact read-only timeline strip is shown in every project step, not only Review, because trim, split, range marks, Magic Edit and assistant edits all change the draft and users need to see the result where they act. It stays one track high and carries no tools of its own.

## Typography

Use a bundled licensed UI font or a system stack. Normal body text should remain readable at 100 percent scaling. Avoid long explanatory paragraphs in the product UI.

## Empty, loading, and error states

Every screen needs an intentional empty state, cancellable loading state, recoverable warning state, and plain blocked state. Keep the user's completed work visible when possible.

## Native behavior

Support native menus, file dialogs, keyboard shortcuts, drag and drop, window resizing, display scaling, and standard focus behavior. Never open the main product inside a browser tab.

## No redundant chrome

Do not add hero headings, instructional subtitles, permanent Ready or Saved indicators, debug footers, repeated selected-tool names, or marketing language. Use one concise progress label when work is running. Default to a restrained dark theme with a single violet accent. Provider choice belongs in the compact AI settings/drawer only when more than one implemented provider is available, not on every editor screen. Model choice is scoped to the selected provider and its validated catalog.

## Icons and copy (2026-11-01)

One icon set in `apps/desktop/renderer/icons.ts`: a 24 px grid with a 3 px margin, a 1.75 stroke, round caps and joins, 1.5 corner radii and outline circles of radius 9; play, pause, stop and record are filled shapes of the same footprint. The Magic Edit step's wand has a sparkle at its tip. Copy is as short as it can be and still useful: a label or one short sentence, never a paragraph of explanation, except where a privacy disclosure must be complete. Step names are Import, Magic Edit, Review, Review and Export (ADR 0003).

In the Cinematic layout the step's primary action (Continue to Magic Edit, Edit my video, Continue to Export, Export) must always be visible and clickable, with the assistant drawer closed, with a long file name, and with a message banner showing; messages that normally sit in the page flow float over the full-window viewer. `tests/native/layout.test.ts` checks this in every theme and size.

## One scale for every screen and theme (ADR 0031, 2026-11-02)

Themes change only colour tokens; sizes are shared (tokens in `apps/desktop/renderer/style.css`).

- Spacing: 4, 8, 12, 16, 24, 32 px (`--space-1` to `--space-6`).
- Radius: 12 px for controls (`--radius-control`, also `--radius-sm`), 20 px for cards, panels, dialogs and tiles (`--radius-card`, also `--radius`). One card style: surface colour, the shared shadow, no border. The picture inside a card has a 16 px radius.
- Type: three sizes, small 13 px, body 15 px and title 24 px (`--text-small`, `--text-body`, `--text-title`), two weights (regular, 600). Two display sizes exist on purpose: the Home headline and the Done title. No all-caps labels and no hero titles elsewhere.
- Buttons: one primary pill per screen, in the action bar at the bottom right of the step; one quiet secondary (outline pill, at the bottom left of the bar); ghost buttons for the rest; icon buttons 36 px. Icons sit on the 24 px grid with one stroke weight.
- Layout: each step is one centred column (the picture card, then the step's panel) under the same header and step bar, with the same action bar. Review is the one two-column step (the picture card and "What Magic Edit did"). The assistant is docked beside the page and becomes a slide-over below 1100 px.
- The header mark is an inline vector (`brand-mark.ts`, outline from `docs/brand/urushi/urushi-icon.svg`) coloured by `--mark-tile` and `--mark-ink`: gold on a dark tile in Studio Dark and Cinematic, black on an ivory tile in Light Canvas and Paper, the accent colour in a custom theme. The taskbar and installer icons are unchanged. A custom title bar is not part of this change.
- Copy: short sentences, no jargon. Every assistant connection says the same thing about privacy ("… sees your project details, the transcript and a few preview frames. Your video and audio stay on this device."), plus "Billed to your API account" where that is true.
