import { connect } from 'node:tls';

// Some cPanel/WHM endpoints leak log lines into the HTTP header section, e.g.:
//   "Apache PHP-FPM 74(php-fpm: master process (...)) is running as root..."
// These are not valid `Name: value` headers, so Node's llhttp parser refuses to
// parse the response (HPE_INVALID_HEADER_TOKEN), even with --insecure-http-parser.
// curl works because it silently drops malformed lines.
//
// This helper opens a raw TLS socket, sends a minimal HTTP/1.1 request with
// `Connection: close`, and parses the response by hand: status line, then any
// number of arbitrary lines (skipping anything that isn't `Name: value`), then
// CRLF CRLF, then body. It honours Content-Length when present and otherwise
// reads until socket close.
//
// Limitations: no chunked transfer-encoding decoding (cPanel sends
// Content-Length on the endpoints we hit). Add chunked support if ever needed.

export interface LenientHttpsOptions {
  hostname: string;
  port: number;
  path: string;
  headers: Record<string, string>;
  timeoutMs: number;
  insecureTLS: boolean;
}

export interface LenientHttpsResponse {
  status: number;
  body: string;
  contentType: string | null;
}

export async function lenientHttpsGet(opts: LenientHttpsOptions): Promise<LenientHttpsResponse> {
  return new Promise((resolve, reject) => {
    let resolved = false;
    let buf = Buffer.alloc(0);

    const socket = connect({
      host: opts.hostname,
      port: opts.port,
      servername: opts.hostname,
      rejectUnauthorized: !opts.insecureTLS,
    });
    socket.setTimeout(opts.timeoutMs);

    const fail = (err: Error) => {
      if (resolved) return;
      resolved = true;
      socket.destroy();
      reject(err);
    };
    const succeed = (r: LenientHttpsResponse) => {
      if (resolved) return;
      resolved = true;
      socket.destroy();
      resolve(r);
    };

    socket.on('secureConnect', () => {
      const lines = [
        `GET ${opts.path} HTTP/1.1`,
        `Host: ${opts.hostname}:${opts.port}`,
        ...Object.entries(opts.headers).map(([k, v]) => `${k}: ${v}`),
        'Connection: close',
        '',
        '',
      ];
      socket.write(lines.join('\r\n'));
    });

    socket.on('data', (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
    });

    socket.on('end', () => {
      try {
        const parsed = parseResponse(buf);
        succeed(parsed);
      } catch (err) {
        fail(err instanceof Error ? err : new Error(String(err)));
      }
    });
    socket.on('error', (err) => fail(err));
    socket.on('timeout', () => fail(new Error('timeout')));
  });
}

function parseResponse(raw: Buffer): LenientHttpsResponse {
  const sep = raw.indexOf('\r\n\r\n');
  if (sep === -1) throw new Error('resposta sem separador headers/body');
  const headerStr = raw.subarray(0, sep).toString('utf8');
  const bodyStart = sep + 4;

  const lines = headerStr.split('\r\n');
  const statusLine = lines[0] ?? '';
  const m = /^HTTP\/\d\.\d (\d{3})/.exec(statusLine);
  if (!m) throw new Error(`status line inválida: ${statusLine.slice(0, 80)}`);
  const status = Number.parseInt(m[1]!, 10);

  let contentLength: number | null = null;
  let contentType: string | null = null;
  for (const line of lines.slice(1)) {
    const hm = /^([A-Za-z][A-Za-z0-9-]*):\s*(.*)$/.exec(line);
    if (!hm) continue; // skip garbage / malformed leak lines
    const name = hm[1]!.toLowerCase();
    const value = hm[2]!;
    if (name === 'content-length') {
      const n = Number.parseInt(value, 10);
      if (Number.isFinite(n)) contentLength = n;
    } else if (name === 'content-type') {
      contentType = value;
    }
  }

  let bodyBuf: Buffer;
  if (contentLength != null) {
    bodyBuf = raw.subarray(bodyStart, bodyStart + contentLength);
  } else {
    bodyBuf = raw.subarray(bodyStart);
  }
  return { status, body: bodyBuf.toString('utf8'), contentType };
}
