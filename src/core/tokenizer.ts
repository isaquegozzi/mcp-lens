import { encode } from 'gpt-tokenizer/encoding/o200k_base';

const LARGE_PAYLOAD_CHAR_LIMIT = 200_000;
const MAX_CACHE_ENTRIES = 512;

export function estimateHeuristicTokens(text: string): number {
  if (!text) return 0;

  // Detect base64-heavy blobs (which tokenize densely at ~1.35 chars/token)
  if (text.length >= 2048) {
    const sample = text.slice(0, 1024);
    const whitespaceCount = (sample.match(/\s/g) ?? []).length;
    const base64Chars = (sample.match(/[A-Za-z0-9+/=]/g) ?? []).length;
    if (whitespaceCount < 4 && base64Chars / sample.length > 0.94) {
      return Math.ceil(text.length / 1.4);
    }
  }

  // Calibrated heuristic for JSON + natural language schemas (~3.6 chars/token)
  const punctuation = (text.match(/[{}[\]":,]/g) ?? []).length;
  const effectiveChars = text.length + punctuation * 0.35;
  return Math.max(1, Math.ceil(effectiveChars / 3.8));
}

function cacheKey(text: string): string {
  // Fast FNV-1a 32-bit hash combined with length and edge chars
  let hash = 0x811c9dc5;
  const step = text.length > 2048 ? Math.floor(text.length / 512) : 1;
  for (let i = 0; i < text.length; i += step) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${text.length}:${hash >>> 0}:${text.slice(0, 16)}:${text.slice(-16)}`;
}

export class TokenEstimator {
  readonly mode: 'o200k_base' | 'heuristic';
  private readonly cache = new Map<string, number>();

  constructor(mode: 'o200k_base' | 'heuristic' = 'o200k_base') {
    this.mode = mode;
  }

  countText(text: string): number {
    if (!text) return 0;
    if (this.mode === 'heuristic' || text.length > LARGE_PAYLOAD_CHAR_LIMIT) {
      return estimateHeuristicTokens(text);
    }

    const key = cacheKey(text);
    const cached = this.cache.get(key);
    if (cached !== undefined) {
      return cached;
    }

    let tokens: number;
    try {
      tokens = encode(text).length;
    } catch {
      tokens = estimateHeuristicTokens(text);
    }

    if (this.cache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) {
        this.cache.delete(oldestKey);
      }
    }
    this.cache.set(key, tokens);
    return tokens;
  }

  countJson(value: unknown): { tokens: number; bytes: number } {
    if (value === undefined || value === null) {
      return { tokens: 0, bytes: 0 };
    }
    const serialized = typeof value === 'string' ? value : JSON.stringify(value);
    if (!serialized) {
      return { tokens: 0, bytes: 0 };
    }
    const bytes = Buffer.byteLength(serialized, 'utf8');
    const tokens = this.countText(serialized);
    return { tokens, bytes };
  }
}
