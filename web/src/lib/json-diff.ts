export type DiffLineType = 'context' | 'added' | 'removed';

export interface DiffLine {
  type: DiffLineType;
  lineA?: number;
  lineB?: number;
  text: string;
}

export interface JsonDiffSummary {
  lines: DiffLine[];
  addedCount: number;
  removedCount: number;
  truncated: boolean;
}

const MAX_LCS_LINES = 600;

export function computeJsonDiff(left: unknown, right: unknown): JsonDiffSummary {
  const textA = JSON.stringify(left ?? null, null, 2).split('\n');
  const textB = JSON.stringify(right ?? null, null, 2).split('\n');

  let truncated = false;
  const a = textA.length > MAX_LCS_LINES ? ((truncated = true), textA.slice(0, MAX_LCS_LINES)) : textA;
  const b = textB.length > MAX_LCS_LINES ? ((truncated = true), textB.slice(0, MAX_LCS_LINES)) : textB;

  const m = a.length;
  const n = b.length;

  // Classic LCS DP table
  const dp: Uint16Array[] = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i -= 1) {
    const row = dp[i]!;
    const nextRow = dp[i + 1]!;
    for (let j = n - 1; j >= 0; j -= 1) {
      if (a[i] === b[j]) {
        row[j] = (nextRow[j + 1] ?? 0) + 1;
      } else {
        row[j] = Math.max(nextRow[j] ?? 0, row[j + 1] ?? 0);
      }
    }
  }

  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  let addedCount = 0;
  let removedCount = 0;

  while (i < m && j < n) {
    if (a[i] === b[j]) {
      lines.push({ type: 'context', lineA: i + 1, lineB: j + 1, text: a[i]! });
      i += 1;
      j += 1;
    } else if ((dp[i + 1]?.[j] ?? 0) >= (dp[i]?.[j + 1] ?? 0)) {
      lines.push({ type: 'removed', lineA: i + 1, text: a[i]! });
      removedCount += 1;
      i += 1;
    } else {
      lines.push({ type: 'added', lineB: j + 1, text: b[j]! });
      addedCount += 1;
      j += 1;
    }
  }

  while (i < m) {
    lines.push({ type: 'removed', lineA: i + 1, text: a[i]! });
    removedCount += 1;
    i += 1;
  }

  while (j < n) {
    lines.push({ type: 'added', lineB: j + 1, text: b[j]! });
    addedCount += 1;
    j += 1;
  }

  return { lines, addedCount, removedCount, truncated };
}
