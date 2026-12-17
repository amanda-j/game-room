export const ROUND_COUNT = 11;
export const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"] as const;
export const SUITS = ["clubs", "diamonds", "hearts", "spades"] as const;

export type Rank = (typeof RANKS)[number];
export type Suit = (typeof SUITS)[number];

export interface Card {
  id: string;
  rank: Rank;
  suit: Suit;
}

export function wildRankForRound(round: number): Rank {
  if (!Number.isInteger(round) || round < 1 || round > ROUND_COUNT) {
    throw new RangeError("Round must be between 1 and 11.");
  }
  return RANKS[round + 1];
}

export function cardValue(card: Card, round: number): number {
  if (card.rank === wildRankForRound(round)) return 0;
  if (card.rank === "A") return 1;
  if (card.rank === "J") return 11;
  if (card.rank === "Q") return 12;
  if (card.rank === "K") return 13;
  return Number(card.rank);
}

function isSet(cards: Card[], wild: Rank): boolean {
  if (cards.length < 3) return false;
  const naturals = cards.filter((card) => card.rank !== wild);
  if (!naturals.length) return true;
  const rank = naturals[0].rank;
  return naturals.every((card) => card.rank === rank);
}

function isStraight(cards: Card[], wild: Rank): boolean {
  if (cards.length < 3) return false;
  const naturals = cards.filter((card) => card.rank !== wild);
  if (!naturals.length) return true;
  const suit = naturals[0].suit;
  if (!naturals.every((card) => card.suit === suit)) return false;

  const values = naturals.map(({ rank }) => RANKS.indexOf(rank) + 1);
  if (new Set(values).size !== values.length) return false;
  return Math.max(...values) - Math.min(...values) + 1 <= cards.length;
}

export function isValidMeld(cards: Card[], wild: Rank): boolean {
  return isSet(cards, wild) || isStraight(cards, wild);
}

function subsets(cards: Card[]): Card[][] {
  const result: Card[][] = [];
  for (let mask = 1; mask < 1 << cards.length; mask += 1) {
    const subset = cards.filter((_, index) => (mask & (1 << index)) !== 0);
    if (subset.length >= 3) result.push(subset);
  }
  return result;
}

function meldMasks(cards: Card[], wild: Rank): number[] {
  return subsets(cards)
    .filter((subset) => isValidMeld(subset, wild))
    .map((meld) => cards.reduce((mask, card, index) => mask | (meld.includes(card) ? 1 << index : 0), 0));
}

export function canGoOut(cards: Card[], round: number): boolean {
  if (cards.length === 0) return true;
  if (cards.length < 3) return false;
  const candidates = meldMasks(cards, wildRankForRound(round));
  const memo = new Set<number>();
  const partition = (remaining: number): boolean => {
    if (remaining === 0) return true;
    if (memo.has(remaining)) return false;
    const first = Math.log2(remaining & -remaining);
    for (const mask of candidates) {
      if ((mask & (1 << first)) !== 0 && (mask & remaining) === mask && partition(remaining ^ mask)) return true;
    }
    memo.add(remaining);
    return false;
  };
  return partition((1 << cards.length) - 1);
}

export function minimumDeadwood(cards: Card[], round: number): number {
  if (cards.length === 0) return 0;
  const masks = meldMasks(cards, wildRankForRound(round));
  const values = cards.map((card) => cardValue(card, round));
  const memo = new Map<number, number>();
  const score = (remaining: number): number => {
    if (remaining === 0) return 0;
    const cached = memo.get(remaining);
    if (cached !== undefined) return cached;
    const first = Math.log2(remaining & -remaining);
    let best = values[first] + score(remaining ^ (1 << first));
    for (const mask of masks) {
      if ((mask & (1 << first)) !== 0 && (mask & remaining) === mask) {
        best = Math.min(best, score(remaining ^ mask));
      }
    }
    memo.set(remaining, best);
    return best;
  };
  return score((1 << cards.length) - 1);
}
