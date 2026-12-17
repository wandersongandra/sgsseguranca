/** Valid check-digit identifiers reserved for synthetic test fixtures. */
export function syntheticCpf(seed: number): string {
  const base = String(100_000_000 + (seed % 899_999_999))
    .slice(-9)
    .split('')
    .map(Number);
  if (new Set(base).size === 1) {
    base[8] = (base[8] + 1) % 10;
  }
  const digit = (numbers: number[]) => {
    const factorStart = numbers.length + 1;
    const sum = numbers.reduce(
      (total, value, index) => total + value * (factorStart - index),
      0,
    );
    const rest = (sum * 10) % 11;
    return rest === 10 ? 0 : rest;
  };
  const first = digit(base);
  const second = digit([...base, first]);
  return [...base, first, second].join('');
}

export function syntheticCnpj(seed: number): string {
  const root = String(10_000_000 + (seed % 89_999_999)).slice(-8);
  const base = `${root}0001`.split('').map(Number);
  const digit = (numbers: number[]) => {
    const weights =
      numbers.length === 12
        ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
        : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const sum = numbers.reduce(
      (total, value, index) => total + value * weights[index],
      0,
    );
    const rest = sum % 11;
    return rest < 2 ? 0 : 11 - rest;
  };
  const first = digit(base);
  const second = digit([...base, first]);
  return [...base, first, second].join('');
}
