import assert from "node:assert/strict";
import test from "node:test";
import { collapse, inRange, ordered, sample } from "../src/core/model.ts";

test("boundaries and stable visual order", () => {
  assert.deepEqual(
    ordered([
      { x: 1, y: 10 },
      { x: 2, y: 5 },
      { x: 0, y: 10 },
    ]).map((v) => v.x),
    [2, 0, 1],
  );
  assert.equal(inRange(4, 4, 5), true);
  assert.equal(inRange(5, undefined, 4), false);
});
test("collapse only exact assets and never mutate source rows", () => {
  const items = Array.from({ length: 10 }, (_, i) => ({
    asset: "same",
    kind: "Image",
    url: "/a",
    i,
  }));
  assert.equal(collapse(items).length, 1);
  assert.equal(collapse([...items, {}, {}, { asset: "other" }]).length, 4);
  assert.equal(items.length, 10);
  assert.deepEqual(
    sample(items, 5)
      .map((v) => v.i)
      .slice(-1),
    [9],
  );
});
