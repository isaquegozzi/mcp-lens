export interface SseEvent {
  event: string;
  data: string;
  id?: string;
}

export class SseParser {
  private buffer = '';
  private eventName = 'message';
  private dataLines: string[] = [];
  private lastEventId: string | undefined;

  push(chunk: string | Uint8Array): SseEvent[] {
    const text = typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
    this.buffer += text;

    const events: SseEvent[] = [];
    let lineStart = 0;

    for (let i = 0; i < this.buffer.length; i += 1) {
      const ch = this.buffer[i];
      if (ch === '\n' || ch === '\r') {
        const line = this.buffer.slice(lineStart, i);
        if (ch === '\r' && this.buffer[i + 1] === '\n') {
          i += 1;
        }
        lineStart = i + 1;
        const dispatched = this.processLine(line);
        if (dispatched) events.push(dispatched);
      }
    }

    this.buffer = this.buffer.slice(lineStart);
    return events;
  }

  flush(): SseEvent[] {
    const events: SseEvent[] = [];
    if (this.buffer.length > 0) {
      const dispatched = this.processLine(this.buffer);
      if (dispatched) events.push(dispatched);
      this.buffer = '';
    }
    const tail = this.dispatchEvent();
    if (tail) events.push(tail);
    return events;
  }

  private processLine(line: string): SseEvent | null {
    if (line === '') {
      return this.dispatchEvent();
    }
    if (line.startsWith(':')) {
      return null;
    }

    const colonIndex = line.indexOf(':');
    let field: string;
    let value: string;
    if (colonIndex === -1) {
      field = line;
      value = '';
    } else {
      field = line.slice(0, colonIndex);
      value = line.slice(colonIndex + 1);
      if (value.startsWith(' ')) {
        value = value.slice(1);
      }
    }

    if (field === 'event') {
      this.eventName = value || 'message';
    } else if (field === 'data') {
      this.dataLines.push(value);
    } else if (field === 'id' && !value.includes('\0')) {
      this.lastEventId = value;
    }
    return null;
  }

  private dispatchEvent(): SseEvent | null {
    if (this.dataLines.length === 0) {
      this.eventName = 'message';
      return null;
    }
    const ev: SseEvent = {
      event: this.eventName,
      data: this.dataLines.join('\n'),
      ...(this.lastEventId !== undefined ? { id: this.lastEventId } : {}),
    };
    this.eventName = 'message';
    this.dataLines = [];
    return ev;
  }
}

export function rewriteLegacyEndpointChunk(
  text: string,
  upstreamOrigin: string,
  proxyOrigin: string,
): string {
  if (!text.includes('event: endpoint') && !text.includes(upstreamOrigin)) {
    return text;
  }
  return text.replaceAll(upstreamOrigin, proxyOrigin);
}
