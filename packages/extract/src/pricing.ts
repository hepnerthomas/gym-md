/** USD per million tokens, for the cost recorded with each run. Unknown models record 0. */
const PRICES: Record<string, { input: number; output: number }> = {
  'claude-opus-5-5': { input: 4, output: 20 },
  'claude-sonnet-5-5': { input: 2, output: 10 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
};

export function costUsd(model: string, tokensIn: number, tokensOut: number): number {
  const price = PRICES[model];
  if (!price) return 0;
  return Number(((tokensIn * price.input + tokensOut * price.output) / 1_000_000).toFixed(4));
}
