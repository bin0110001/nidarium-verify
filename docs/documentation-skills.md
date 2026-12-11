# Documentation skills (external reference)

The documentation skills live in the sibling `nidarium-documentation` checkout: `D:\Projects\nidarium-documentation\skills`, or `../../nidarium-documentation/skills` from this file. This project references them; it does not copy them.

| Skill | Path | Use when |
| --- | --- | --- |
| `documentation-maintenance` | [SKILL.md](../../nidarium-documentation/skills/documentation-maintenance/SKILL.md) | A change affects documentation, requirements, lifecycle or evidence. Routine upkeep while developing. |
| `documentation-reconciliation` | [SKILL.md](../../nidarium-documentation/skills/documentation-reconciliation/SKILL.md) | An explicit or scheduled deep review: split oversized documents, find conflicting claims, stale references and orphans, or triage incoming proposals. |
| `readme-maintenance` | [SKILL.md](../../nidarium-documentation/skills/readme-maintenance/SKILL.md) | README authoring, README status drift, or managed-section setup. |

## Keep the suite intact

Each skill resolves `../../standards/documentation.md` and `../../scripts/status.mjs` relative to itself. Those files belong to the documentation repository, not to this checkout. Run the tools from that checkout; they need Node 22 or newer and run offline.

## Boundaries

- These skills guide documentation work only. They do not change requirement wording, acceptance, release policy or the instructions in `AGENTS.md`.
- Do not copy the external skills into this checkout, and do not edit them from here. Changes belong to the documentation repository.
- The Verify-specific skill stays canonical in this project at [skills/affected-verification/SKILL.md](../skills/affected-verification/SKILL.md).
- A reference here does not claim that the skills are installed, verified or required for a release.
