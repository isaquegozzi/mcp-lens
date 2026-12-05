const SENSITIVE_HEADER_PATTERNS = [
  /^authorization$/i,
  /^proxy-authorization$/i,
  /^cookie$/i,
  /^set-cookie$/i,
  /^x-api-key$/i,
  /^api-key$/i,
  /^x-auth-token$/i,
  /^x-access-token$/i,
  /secret/i,
  /token/i,
  /password/i,
];

const SENSITIVE_KEY_PATTERNS = [
  /^(api[-_]?key|access[-_]?token|refresh[-_]?token|id[-_]?token|auth[-_]?token|bearer|secret|password|passwd|private[-_]?key|client[-_]?secret)$/i,
];

export const REDACTED_VALUE = '[REDACTED]';

export function isSensitiveHeader(name: string): boolean {
  return SENSITIVE_HEADER_PATTERNS.some((re) => re.test(name.trim()));
}

export function redactHeaders(
  headers: Record<string, string | string[] | undefined>,
  enabled = true,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, rawVal] of Object.entries(headers)) {
    if (rawVal === undefined) continue;
    const value = Array.isArray(rawVal) ? rawVal.join(', ') : rawVal;
    if (enabled && isSensitiveHeader(key)) {
      if (/^bearer\s+/i.test(value)) {
        out[key] = `Bearer ${REDACTED_VALUE}`;
      } else {
        out[key] = REDACTED_VALUE;
      }
    } else {
      out[key] = value;
    }
  }
  return out;
}

export function redactSecretsDeep<T>(value: T, enabled = true, depth = 0): T {
  if (!enabled || value === null || value === undefined || depth > 12) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSecretsDeep(item, enabled, depth + 1)) as unknown as T;
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERNS.some((re) => re.test(k)) && typeof v === 'string' && v.length > 0) {
        out[k] = REDACTED_VALUE;
      } else {
        out[k] = redactSecretsDeep(v, enabled, depth + 1);
      }
    }
    return out as T;
  }
  return value;
}
