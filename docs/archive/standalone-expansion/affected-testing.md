<!-- Part of [Standalone expansion](index.md): Affected testing MVP. Original text, unchanged. -->

## 5. Complete and adopt affected testing MVP (P0)

- [ ] Complete the existing test selection implementation using the generalized impact foundation.
- [ ] Prioritize Node.js/JavaScript/TypeScript dependency analysis, native Node tests, Python AST dependency analysis, pytest and explicit command-based/browser test groups.
- [ ] Select files or groups first; individual test case selection is not required.
- [ ] Distinguish no tests required, no tests discovered, failed, incomplete and passed results.
- [ ] Preserve fixture setup, teardown, required smoke tests, runner output integrity and conservative fallbacks.
- [ ] Exercise direct/transitive dependencies, deleted/renamed files, shared fixtures, staged/unstaged changes, unknown impact and multi-component repositories using deterministic synthetic fixtures.
- [ ] Compare representative selected runs against full regressions, including intentionally failing affected cases. Record misses as selector defects.
- [ ] Make an independently installable alpha usable in Nidarium and Tomefoundry/BookGenerator without waiting for all static providers or public release preparation.

The original plan's suggested performance targets (typical selection under five seconds, at least 70% fewer tests for representative isolated edits, zero known missed affected tests in the regression corpus) remain goals to measure, not permission to exclude tests unsafely.
