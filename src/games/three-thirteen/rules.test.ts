import { describe, expect, it } from "vitest";
import { canGoOut, isValidMeld, minimumDeadwood, wildRankForRound, type Card } from "./rules";

const card = (id: string, rank: Card["rank"], suit: Card["suit"] = "hearts"): Card => ({ id, rank, suit });

describe("Three Thirteen rules", () => {
  it("uses 3 through King as wild for 11 rounds", () => {
    expect(Array.from({ length: 11 }, (_, i) => wildRankForRound(i + 1))).toEqual([
      "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K",
    ]);
  });

  it("recognizes sets and wild substitutions", () => {
    expect(isValidMeld([card("1", "7"), card("2", "7", "spades"), card("3", "3")], "3")).toBe(true);
    expect(isValidMeld([card("1", "7"), card("2", "8"), card("3", "10")], "3")).toBe(false);
  });

  it("recognizes same-suit runs with wild gaps, but rejects mixed suits", () => {
    expect(isValidMeld([card("1", "4"), card("2", "3", "spades"), card("3", "6")], "3")).toBe(true);
    expect(isValidMeld([card("1", "4"), card("2", "5", "spades"), card("3", "6")], "3")).toBe(false);
    expect(isValidMeld([card("1", "A"), card("2", "2"), card("3", "3")], "K")).toBe(true);
    expect(isValidMeld([card("1", "Q"), card("2", "K"), card("3", "A")], "3")).toBe(false);
  });

  it("requires the whole hand to partition into melds to go out", () => {
    expect(canGoOut([card("1", "4"), card("2", "4"), card("3", "4"), card("4", "8"), card("5", "8"), card("6", "8")], 1)).toBe(true);
    expect(canGoOut([card("1", "4"), card("2", "4"), card("3", "4"), card("4", "8"), card("5", "8"), card("6", "9")], 1)).toBe(false);
    expect(canGoOut([
      card("1", "4"), card("2", "4"), card("3", "4"), card("7", "4", "spades"),
      card("4", "8"), card("5", "8"), card("6", "9"),
    ], 5)).toBe(false);
  });

  it("checks a go-out hand after discarding, not with the extra drawn card", () => {
    const drawnHand = [
      card("1", "10", "diamonds"), card("2", "10", "spades"), card("3", "10", "hearts"),
      card("4", "8", "hearts"),
      card("5", "2", "spades"), card("6", "2", "diamonds"), card("7", "2", "hearts"),
      card("8", "3", "spades"), card("9", "3", "clubs"),
    ];
    expect(canGoOut(drawnHand, 6)).toBe(true);
    expect(drawnHand.every((_, index) =>
      !canGoOut(drawnHand.filter((__, cardIndex) => cardIndex !== index), 6),
    )).toBe(true);
  });

  it("scores unmatched wilds at face value but excludes wilds used in melds", () => {
    const hand = [
      card("1", "4"), card("2", "4"), card("3", "4"), card("7", "4", "spades"),
      card("4", "8"), card("5", "8"), card("6", "9"),
    ];
    expect(minimumDeadwood(hand, 5)).toBe(25);
    expect(minimumDeadwood([card("1", "A"), card("2", "A"), card("3", "A"), card("4", "4")], 1)).toBe(4);
    expect(minimumDeadwood([card("1", "5"), card("2", "A")], 3)).toBe(6);
    expect(minimumDeadwood([
      card("1", "3", "hearts"), card("2", "4", "spades"), card("3", "5", "clubs"),
    ], 1)).toBe(12);
    expect(minimumDeadwood([
      card("1", "3", "hearts"), card("2", "4", "hearts"), card("3", "5", "hearts"),
    ], 1)).toBe(0);
  });

  it("does not allow undersized melds", () => {
    expect(isValidMeld([card("1", "3"), card("2", "3")], "3")).toBe(false);
  });
});
