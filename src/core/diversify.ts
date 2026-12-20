// diversify picks count items, best first, trading score against likeness to
// what's already picked (maximal marginal relevance). items come sorted, and
// so do the picks.
export function diversify<T>(
  items: T[],
  count: number,
  lambda: number,
  score: (item: T) => number,
  alike: (a: T, b: T) => number,
): T[] {
  const left = [...items], picked: T[] = [];
  while (picked.length < count && left.length > 0) {
    let best = 0, bestValue = -Infinity;
    left.forEach((item, i) => {
      const nearest = picked.reduce((max, p) => Math.max(max, alike(item, p)), 0);
      const value = lambda * score(item) - (1 - lambda) * nearest;
      if (value > bestValue) [best, bestValue] = [i, value];
    });
    picked.push(...left.splice(best, 1));
  }
  return picked.sort((a, b) => score(b) - score(a));
}
