import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';

interface JsonTreeViewProps {
  data: unknown;
  searchQuery?: string;
  defaultExpandDepth?: number;
}

function highlightMatch(text: string, query: string): React.ReactNode {
  if (!query) return text;
  const lower = text.toLowerCase();
  const q = query.toLowerCase();
  const idx = lower.indexOf(q);
  if (idx === -1) return text;

  const parts: React.ReactNode[] = [];
  let cursor = 0;
  let pos = idx;
  let k = 0;
  while (pos !== -1) {
    if (pos > cursor) parts.push(text.slice(cursor, pos));
    parts.push(
      <mark
        key={k++}
        className="rounded px-0.5"
        style={{ backgroundColor: 'var(--warn-soft)', color: 'var(--text-primary)' }}
      >
        {text.slice(pos, pos + q.length)}
      </mark>,
    );
    cursor = pos + q.length;
    pos = lower.indexOf(q, cursor);
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts;
}

interface NodeProps {
  label?: string;
  value: unknown;
  depth: number;
  defaultExpandDepth: number;
  searchQuery: string;
}

function JsonNode({ label, value, depth, defaultExpandDepth, searchQuery }: NodeProps) {
  const isArr = Array.isArray(value);
  const isObj = typeof value === 'object' && value !== null && !isArr;
  const isExpandable = isArr || isObj;

  const entries = useMemo(() => {
    if (isArr) return (value as unknown[]).map((v, i) => [String(i), v] as const);
    if (isObj) return Object.entries(value as Record<string, unknown>);
    return [];
  }, [isArr, isObj, value]);

  const forceExpandForSearch = useMemo(() => {
    if (!searchQuery || !isExpandable) return false;
    try {
      return JSON.stringify(value).toLowerCase().includes(searchQuery.toLowerCase());
    } catch {
      return false;
    }
  }, [isExpandable, searchQuery, value]);

  const [expanded, setExpanded] = useState(() => depth < defaultExpandDepth);
  const [showAllItems, setShowAllItems] = useState(false);

  const isOpen = expanded || forceExpandForSearch;

  if (!isExpandable) {
    let rendered: React.ReactNode;
    let color: string;

    if (typeof value === 'string') {
      color = 'var(--json-string)';
      const displayStr =
        value.length > 600 && !searchQuery
          ? `${value.slice(0, 600)}… (${value.length.toLocaleString()} chars)`
          : value;
      rendered = <>"{highlightMatch(displayStr, searchQuery)}"</>;
    } else if (typeof value === 'number') {
      color = 'var(--json-number)';
      rendered = highlightMatch(String(value), searchQuery);
    } else if (typeof value === 'boolean') {
      color = 'var(--json-bool)';
      rendered = highlightMatch(String(value), searchQuery);
    } else {
      color = 'var(--json-null)';
      rendered = String(value);
    }

    return (
      <div className="leading-5 break-all pl-4">
        {label !== undefined ? (
          <span style={{ color: 'var(--json-key)' }}>
            {highlightMatch(label, searchQuery)}
            <span style={{ color: 'var(--text-muted)' }}>: </span>
          </span>
        ) : null}
        <span style={{ color }}>{rendered}</span>
      </div>
    );
  }

  const openBracket = isArr ? '[' : '{';
  const closeBracket = isArr ? ']' : '}';
  const visibleEntries = showAllItems ? entries : entries.slice(0, 80);
  const hiddenCount = entries.length - visibleEntries.length;

  return (
    <div className="leading-5">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="inline-flex items-center gap-0.5 text-left cursor-pointer hover:opacity-80"
      >
        {isOpen ? (
          <ChevronDown className="w-3 h-3 shrink-0" style={{ color: 'var(--text-muted)' }} />
        ) : (
          <ChevronRight className="w-3 h-3 shrink-0" style={{ color: 'var(--text-muted)' }} />
        )}
        {label !== undefined ? (
          <span style={{ color: 'var(--json-key)' }}>
            {highlightMatch(label, searchQuery)}
            <span style={{ color: 'var(--text-muted)' }}>: </span>
          </span>
        ) : null}
        <span style={{ color: 'var(--text-secondary)' }}>
          {openBracket}
          {!isOpen ? (
            <span className="mx-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
              {entries.length} {isArr ? (entries.length === 1 ? 'item' : 'items') : entries.length === 1 ? 'key' : 'keys'}
            </span>
          ) : null}
          {!isOpen ? closeBracket : null}
        </span>
      </button>

      {isOpen ? (
        <div
          className="pl-3 ml-1.5 border-l"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          {visibleEntries.map(([k, v]) => (
            <JsonNode
              key={k}
              label={k}
              value={v}
              depth={depth + 1}
              defaultExpandDepth={defaultExpandDepth}
              searchQuery={searchQuery}
            />
          ))}
          {hiddenCount > 0 ? (
            <button
              type="button"
              onClick={() => setShowAllItems(true)}
              className="text-[11px] pl-4 py-0.5 underline cursor-pointer"
              style={{ color: 'var(--accent)' }}
            >
              Show {hiddenCount} more {isArr ? 'items' : 'keys'}…
            </button>
          ) : null}
          <div style={{ color: 'var(--text-secondary)' }}>{closeBracket}</div>
        </div>
      ) : null}
    </div>
  );
}

export function JsonTreeView({ data, searchQuery = '', defaultExpandDepth = 3 }: JsonTreeViewProps) {
  return (
    <div className="font-mono-code text-xs select-text">
      <JsonNode
        value={data}
        depth={0}
        defaultExpandDepth={defaultExpandDepth}
        searchQuery={searchQuery}
      />
    </div>
  );
}
