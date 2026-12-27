import crypto from 'node:crypto';
import net from 'node:net';
import { resolveRuntimeEnv } from '../../scripts/env.mjs';

interface PgConnectionConfig {
  readonly host: string;
  readonly port: number;
  readonly database: string;
  readonly user: string;
  readonly password: string;
}

export type PgRow = Record<string, string | null>;

function parseConnectionConfig(): PgConnectionConfig {
  const runtime = resolveRuntimeEnv();
  const match = /^jdbc:postgresql:\/\/([^/:]+)(?::(\d+))?\/([^?]+)/.exec(runtime.datasourceUrl);
  if (!match) {
    throw new Error(`Unsupported PostgreSQL datasource URL: ${runtime.datasourceUrl}`);
  }
  return {
    host: match[1],
    port: Number(match[2] ?? runtime.postgresPort ?? '5432'),
    database: match[3],
    user: runtime.datasourceUsername,
    password: runtime.datasourcePassword,
  };
}

function buildStartupMessage(user: string, database: string): Buffer {
  const params = Buffer.from(`user\0${user}\0database\0${database}\0\0`, 'utf8');
  const buf = Buffer.alloc(8 + params.length);
  buf.writeInt32BE(buf.length, 0);
  buf.writeInt32BE(196608, 4); // Protocol version 3.0
  params.copy(buf, 8);
  return buf;
}

function buildMessage(type: string, payload: Buffer): Buffer {
  const buf = Buffer.alloc(5 + payload.length);
  buf.writeUInt8(type.charCodeAt(0), 0);
  buf.writeInt32BE(4 + payload.length, 1);
  payload.copy(buf, 5);
  return buf;
}

function hmacSha256(key: Buffer, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function sha256(data: Buffer): Buffer {
  return crypto.createHash('sha256').update(data).digest();
}

function xorBuffers(a: Buffer, b: Buffer): Buffer {
  const out = Buffer.alloc(a.length);
  for (let i = 0; i < a.length; i++) {
    out[i] = a[i] ^ b[i];
  }
  return out;
}

function parseErrorMessage(payload: Buffer): string {
  const fields: string[] = [];
  let offset = 0;
  while (offset < payload.length && payload[offset] !== 0) {
    const fieldType = String.fromCharCode(payload[offset]);
    const end = payload.indexOf(0, offset + 1);
    const value = payload.subarray(offset + 1, end === -1 ? payload.length : end).toString('utf8');
    if (fieldType === 'S' || fieldType === 'C' || fieldType === 'M') {
      fields.push(`${fieldType}=${value}`);
    }
    offset = end === -1 ? payload.length : end + 1;
  }
  return fields.join(' ');
}

function parseRowDescription(payload: Buffer): string[] {
  const count = payload.readInt16BE(0);
  const columns: string[] = [];
  let offset = 2;
  for (let i = 0; i < count; i++) {
    const end = payload.indexOf(0, offset);
    columns.push(payload.subarray(offset, end).toString('utf8'));
    offset = end + 1 + 18; // Skip table OID, attr num, type OID, size, modifier, format
  }
  return columns;
}

function parseDataRow(payload: Buffer, columns: readonly string[]): PgRow {
  const count = payload.readInt16BE(0);
  const row: PgRow = {};
  let offset = 2;
  for (let i = 0; i < count; i++) {
    const length = payload.readInt32BE(offset);
    offset += 4;
    const key = columns[i] ?? `col_${i}`;
    if (length === -1) {
      row[key] = null;
    } else {
      row[key] = payload.subarray(offset, offset + length).toString('utf8');
      offset += length;
    }
  }
  return row;
}

function parseScramAttributes(text: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const part of text.split(',')) {
    const eq = part.indexOf('=');
    if (eq > 0) {
      attrs[part.slice(0, eq)] = part.slice(eq + 1);
    }
  }
  return attrs;
}

/** Escapes a single-quoted SQL string literal for test queries. */
export function sqlLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

/**
 * Minimal zero-dependency PostgreSQL v3 simple-query client for E2E tests.
 * Supports SCRAM-SHA-256 (PostgreSQL 18 default), MD5, and cleartext authentication.
 */
export function queryPg(sql: string): Promise<PgRow[]> {
  const config = parseConnectionConfig();

  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: config.host, port: config.port });
    let buffer = Buffer.alloc(0);
    let querySent = false;
    let settled = false;
    let columns: string[] = [];
    const rows: PgRow[] = [];

    let scramClientNonce = '';
    let scramClientFirstBare = '';
    let scramExpectedServerSig = '';

    const finish = (err?: Error): void => {
      if (settled) {
        return;
      }
      settled = true;
      try {
        socket.end(buildMessage('X', Buffer.alloc(0)));
      } catch {
        socket.destroy();
      }
      if (err) {
        reject(err);
      } else {
        resolve(rows);
      }
    };

    socket.setTimeout(10_000, () => {
      finish(new Error('PostgreSQL query timed out'));
    });

    socket.on('error', (err) => finish(err));

    socket.on('connect', () => {
      socket.write(buildStartupMessage(config.user, config.database));
    });

    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length >= 5) {
        const type = String.fromCharCode(buffer[0]);
        const length = buffer.readInt32BE(1);
        if (buffer.length < 1 + length) {
          break;
        }
        const payload = buffer.subarray(5, 1 + length);
        buffer = buffer.subarray(1 + length);

        if (type === 'E') {
          finish(new Error(`PostgreSQL error: ${parseErrorMessage(payload)}`));
          return;
        }

        if (type === 'R') {
          const authType = payload.readInt32BE(0);
          if (authType === 0) {
            continue;
          }
          if (authType === 3) {
            socket.write(buildMessage('p', Buffer.from(`${config.password}\0`, 'utf8')));
            continue;
          }
          if (authType === 5) {
            const salt = payload.subarray(4, 8);
            const inner = crypto
              .createHash('md5')
              .update(config.password + config.user)
              .digest('hex');
            const outer = crypto
              .createHash('md5')
              .update(Buffer.concat([Buffer.from(inner, 'utf8'), salt]))
              .digest('hex');
            socket.write(buildMessage('p', Buffer.from(`md5${outer}\0`, 'utf8')));
            continue;
          }
          if (authType === 10) {
            const mechanisms = payload.subarray(4).toString('utf8').split('\0').filter(Boolean);
            if (!mechanisms.includes('SCRAM-SHA-256')) {
              finish(new Error(`Unsupported SASL mechanisms: ${mechanisms.join(', ')}`));
              return;
            }
            scramClientNonce = crypto.randomBytes(18).toString('base64');
            scramClientFirstBare = `n=,r=${scramClientNonce}`;
            const clientFirst = Buffer.from(`n,,${scramClientFirstBare}`, 'utf8');
            const mech = Buffer.from('SCRAM-SHA-256\0', 'utf8');
            const initialPayload = Buffer.alloc(mech.length + 4 + clientFirst.length);
            mech.copy(initialPayload, 0);
            initialPayload.writeInt32BE(clientFirst.length, mech.length);
            clientFirst.copy(initialPayload, mech.length + 4);
            socket.write(buildMessage('p', initialPayload));
            continue;
          }
          if (authType === 11) {
            const serverFirst = payload.subarray(4).toString('utf8');
            const attrs = parseScramAttributes(serverFirst);
            const serverNonce = attrs.r ?? '';
            if (!serverNonce.startsWith(scramClientNonce)) {
              finish(new Error('PostgreSQL SCRAM-SHA-256 server nonce mismatch'));
              return;
            }
            const salt = Buffer.from(attrs.s ?? '', 'base64');
            const iterations = Number(attrs.i ?? '4096');
            const saltedPassword = crypto.pbkdf2Sync(config.password, salt, iterations, 32, 'sha256');
            const clientKey = hmacSha256(saltedPassword, 'Client Key');
            const storedKey = sha256(clientKey);
            const clientFinalNoProof = `c=biws,r=${serverNonce}`;
            const authMessage = `${scramClientFirstBare},${serverFirst},${clientFinalNoProof}`;
            const clientSig = hmacSha256(storedKey, authMessage);
            const proof = xorBuffers(clientKey, clientSig).toString('base64');
            const serverKey = hmacSha256(saltedPassword, 'Server Key');
            scramExpectedServerSig = hmacSha256(serverKey, authMessage).toString('base64');
            socket.write(buildMessage('p', Buffer.from(`${clientFinalNoProof},p=${proof}`, 'utf8')));
            continue;
          }
          if (authType === 12) {
            const serverFinal = payload.subarray(4).toString('utf8');
            const attrs = parseScramAttributes(serverFinal);
            if (attrs.v !== scramExpectedServerSig) {
              finish(new Error('PostgreSQL SCRAM-SHA-256 server signature mismatch'));
              return;
            }
            continue;
          }
          finish(new Error(`Unsupported PostgreSQL authentication type: ${authType}`));
          return;
        }

        if (type === 'T') {
          columns = parseRowDescription(payload);
        } else if (type === 'D') {
          rows.push(parseDataRow(payload, columns));
        } else if (type === 'Z') {
          if (!querySent) {
            querySent = true;
            socket.write(buildMessage('Q', Buffer.from(`${sql}\0`, 'utf8')));
          } else {
            finish();
            return;
          }
        }
      }
    });
  });
}
