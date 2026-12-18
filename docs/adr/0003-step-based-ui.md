# ADR 0003: Step-based quiet interface

- Status: Accepted starting decision
- Date: 2026-09-04

## Decision

Use five project stages: Import, Magic Edit, Review, Review, and Export. Show only the current stage and one selected tool inspector.

## Consequences

- No permanent feature sidebar with every section open.
- AI activity is concise and collapsible.
- Logs and process details live under Diagnostics.
- Advanced settings are hidden by default.
- Feature discovery uses contextual actions, tooltips, and the Magic Wand menu.

## Revision, 2026-09-05

The current user instruction supersedes the historical four-stage starting decision. Edit owns manual timeline refinement; Review owns watch-through, revision comparison and quality findings. QA remains an internal screen identifier within Review, not an additional project stage. Home, onboarding and settings remain outside the five project stages. Revisit stages without discarding the active draft. This contract correction is not evidence of implemented navigation.

## Update (2026-11-01): visible step names

The stage ids (`record_import`, `auto_edit`, `edit`, `review`, `export`) and their order are unchanged. The visible names are now Import, Magic Edit, Review, Review and Export, because "Auto Edit" and "Edit" read as the same thing. Magic Edit is the AI step: its main action is Edit my video (cuts, zooms, transitions, graphics, captions and sound), with the rough cut alone offered as Rough cut only under More options. Review holds the manual tools. The forward actions read Continue to Magic Edit and Continue to Export.

## Update (2026-11-02): ADR 0031

Review is removed. The stages are now `record_import`, `auto_edit`, `edit`, `clips`, `export` and `done` (a screen shown after a finished export); a project saved in `review` opens in `edit`. The step bar shows Import, Magic Edit, Review, Clips and Export. The forward actions read Continue, Skip (Clips) and Export. See ADR 0031.
