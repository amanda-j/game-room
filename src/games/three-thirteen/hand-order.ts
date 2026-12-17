export function moveCardId(ids: string[], cardId: string, targetIndex: number): string[] {
  const sourceIndex = ids.indexOf(cardId);
  if (sourceIndex < 0 || ids.length < 2) return ids;

  const next = [...ids];
  const [moved] = next.splice(sourceIndex, 1);
  const destination = Math.max(0, Math.min(targetIndex, next.length));
  next.splice(destination, 0, moved);
  return next;
}

export function distributeIntoRows<T>(items: readonly T[], maxItemsPerRow: number): T[][] {
  if (items.length === 0) return [];

  const capacity = Math.max(1, Math.floor(maxItemsPerRow));
  const rowCount = Math.ceil(items.length / capacity);
  const baseRowSize = Math.floor(items.length / rowCount);
  const extraCards = items.length % rowCount;
  let offset = 0;

  return Array.from({ length: rowCount }, (_, index) => {
    const rowSize = baseRowSize + (index < extraCards ? 1 : 0);
    const row = items.slice(offset, offset + rowSize);
    offset += rowSize;
    return row;
  });
}
