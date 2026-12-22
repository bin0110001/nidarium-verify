import * as api from "../shared/scripts/impact/report.js";
import { test } from "node:test";
import assert from "node:assert/strict";

test("benchmarkSelection measures latency, reduction, misses and fallbacks", () => {
  assert.equal(typeof api.benchmarkSelection, "function");

  let now = 0;
  const clock = () => now;

  const cases = [
    {
      input: { id: "a" },
      failed: ["test/missed.js", "test/selected.js"],
    },
    {
      input: { id: "b" },
      failed: ["test/other.js"],
    },
  ];

  const select = (input) => {
    if (input.id === "a") {
      now += 5;
      return {
        tests: [{ path: "test/selected.js" }],
        total_count: 4,
        fallbacks: [{ rule: "r1", detail: "d1", tests: 1 }],
      };
    }
    now += 2;
    return {
      tests: [],
      total_count: 0,
      fallbacks: [],
    };
  };

  const rows = api.benchmarkSelection(cases, select, clock);

  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], { latencyMs: 5, reduction: 0.75, misses: ["test/missed.js"], fallbacks: 1 });
  assert.deepEqual(rows[1], { latencyMs: 2, reduction: 0, misses: ["test/other.js"], fallbacks: 0 });
});
