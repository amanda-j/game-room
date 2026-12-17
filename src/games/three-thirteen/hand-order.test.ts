import { describe, expect, it } from "vitest";
import { moveCardId } from "./hand-order";

describe("hand ordering", () => {
  it("moves a card to either end without changing the others", () => {
    expect(moveCardId(["a", "b", "c"], "c", 0)).toEqual(["c", "a", "b"]);
    expect(moveCardId(["a", "b", "c"], "a", 2)).toEqual(["b", "c", "a"]);
  });

  it("leaves the order unchanged for an unknown card", () => {
    const cards = ["a", "b"];
    expect(moveCardId(cards, "missing", 0)).toEqual(cards);
  });
});
