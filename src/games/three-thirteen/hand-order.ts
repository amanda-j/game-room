export function moveCardId(ids: string[], cardId: string, targetIndex: number): string[] {
  const sourceIndex = ids.indexOf(cardId);
  if (sourceIndex < 0 || ids.length < 2) return ids;

  const next = [...ids];
  const [moved] = next.splice(sourceIndex, 1);
  const destination = Math.max(0, Math.min(targetIndex, next.length));
  next.splice(destination, 0, moved);
  return next;
}
