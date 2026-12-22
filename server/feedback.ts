import { createHmac, randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Database } from './database';

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const maxBody = 16384;
type Request = IncomingMessage & { body?: unknown };
class InputError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

async function readBody(req: Request) {
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json')
    throw new InputError(415, 'Send JSON.');
  let body = req.body;
  if (body === undefined) {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      const bytes = Buffer.from(chunk);
      size += bytes.length;
      if (size > maxBody) throw new InputError(413, 'Report is too large.');
      chunks.push(bytes);
    }
    body = Buffer.concat(chunks).toString('utf8');
  }
  if (typeof body === 'string') {
    if (Buffer.byteLength(body) > maxBody) throw new InputError(413, 'Report is too large.');
    try { body = JSON.parse(body); } catch { throw new InputError(400, 'Invalid JSON.'); }
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new InputError(400, 'Expected a report.');
  const { kind, summary, details, originalDate } = body as Record<string, unknown>;
  if (kind !== 'improvement' && kind !== 'bug') throw new InputError(400, 'Choose Improvement or Bug.');
  function field(value: unknown, limit: number, name: string) {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > limit || value.includes('\0'))
      throw new InputError(400, `Enter a ${name} of 1–${limit} characters.`);
    return value.trim();
  }
  if (originalDate !== undefined && (typeof originalDate !== 'string' ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(originalDate) ||
      !Number.isFinite(Date.parse(originalDate)) || new Date(originalDate).toISOString() !== originalDate))
    throw new InputError(400, 'Invalid original report date.');
  return [kind, field(summary, 120, 'summary'), field(details, 2000, 'description'), originalDate ?? null];
}

function send(res: ServerResponse, status: number, value: unknown) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store',
    'x-content-type-options': 'nosniff' });
  res.end(JSON.stringify(value));
}

function clientAddress(req: IncomingMessage, trustProxy: boolean): string {
  if (trustProxy) {
    const forwarded = req.headers['x-forwarded-for'];
    const raw = Array.isArray(forwarded) ? forwarded[forwarded.length - 1] : forwarded;
    const parts = raw ? raw.split(',').map((s) => s.trim()).filter(Boolean) : [];
    if (parts.length) return parts[parts.length - 1];
  }
  return req.socket.remoteAddress || 'unknown';
}

export function feedbackHandler(connection: () => Database, secret: () => string | undefined, trustProxy = false) {
  return async function feedback(req: Request, res: ServerResponse) {
    try {
      if (req.method === 'GET') {
        const params = new URL(req.url ?? '/', 'http://localhost').searchParams;
        const archive = params.get('all') === '1';
        const before = params.get('before');
        if (before !== null && (!archive || !/^[1-9]\d{0,18}$/.test(before) || BigInt(before) > 9223372036854775807n))
          throw new InputError(400, 'Invalid archive cursor.');
        const limit = archive ? 100 : 50;
        const { rows } = await connection().query(`
          SELECT id::text AS id, kind, summary, details, reported_at AS "createdAt"
          FROM defterdar.public_feedback f WHERE ($1::bigint IS NULL OR f.id < $1)
          ORDER BY f.id DESC LIMIT $2`, [before, limit + 1]);
        const entries = rows.slice(0, limit);
        const complete = rows.length <= limit;
        return send(res, 200, { entries, complete, nextBefore: archive && !complete ? entries.at(-1)!.id : null });
      }
      if (req.method !== 'POST') {
        res.setHeader('allow', 'GET, POST');
        throw new InputError(405, 'Method not supported.');
      }
      const key = req.headers['idempotency-key'] ?? randomUUID();
      if (typeof key !== 'string' || !uuid.test(key)) throw new InputError(400, 'Invalid submission key.');
      const values = await readBody(req);
      const salt = secret();
      if (!salt) throw new Error('Feedback rate secret is missing');
      const address = clientAddress(req, trustProxy);
      const rateKey = createHmac('sha256', salt).update(address).digest('hex');
      const { rows: [row] } = await connection().query(
        'SELECT report_id::text AS id, outcome FROM defterdar.submit_feedback($1,$2,$3,$4,$5,$6)',
        [key, ...values, rateKey]);
      if (row.outcome === 'conflict') throw new InputError(409, 'This submission key belongs to another report.');
      if (row.outcome === 'limited') {
        res.setHeader('retry-after', '600');
        throw new InputError(429, 'Too many reports. Try again in ten minutes.');
      }
      send(res, row.outcome === 'created' ? 201 : 200, { id: row.id });
    } catch (error) {
      if (error instanceof InputError) return send(res, error.status, { error: error.message });
      console.error('Feedback storage unavailable', error instanceof Error ? error.name : 'UnknownError');
      send(res, 503, { error: 'Shared feedback is temporarily unavailable.' });
    }
  };
}
