import { describe, expect, it } from "vitest";
import { distributeIntoRows, moveCardId } from "./hand-order";

describe("hand ordering", () => {
  it("moves a card to either end without changing the others", () => {
    expect(moveCardId(["a", "b", "c"], "c", 0)).toEqual(["c", "a", "b"]);
    expect(moveCardId(["a", "b", "c"], "a", 2)).toEqual(["b", "c", "a"]);
  });

  it("leaves the order unchanged for an unknown card", () => {
    const cards = ["a", "b"];
    expect(moveCardId(cards, "missing", 0)).toEqual(cards);
  });

  it("balances the last row instead of leaving a single card", () => {
    expect(distributeIntoRows([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], 10))
      .toEqual([[1, 2, 3, 4, 5, 6], [7, 8, 9, 10, 11]]);
  });
});
