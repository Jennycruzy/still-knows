import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import { config } from '../config.ts';

// The door that is open to the outside: a knock that says mail has come, and the page for as long as it is switched on.
// What the knock says is never read.
// It only makes us look in our own inbox, and only when it is signed with the secret we were given.

export function isSigned(secret: string, headers: IncomingHttpHeaders, body: Buffer, now = Date.now()): boolean {
  const [id, at, given] = ['svix-id', 'svix-timestamp', 'svix-signature'].map((k) => String(headers[k] ?? ''));
  if (!id || !/^\d+$/.test(at) || Math.abs(now / 1000 - Number(at)) > config.knock_minutes_old * 60) return false;
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  if (!key.length) return false;
  const right = createHmac('sha256', key).update(`${id}.${at}.`).update(body).digest();
  return given.split(' ').some((one) => {
    const [version, code] = one.split(',');
    const sent = Buffer.from(code ?? '', 'base64');
    return version === 'v1' && sent.length === right.length && timingSafeEqual(sent, right);
  });
}

export function mailDoor(secret: () => string | null, knocked: () => void, page: () => Server | null = () => null): Server {
  return createServer(async (req, res) => {
    const say = (status: number) => void res.writeHead(status, { connection: status < 300 ? 'keep-alive' : 'close' }).end();
    const path = req.url?.split('?')[0]; // the gateway adds a marker of its own after the question mark
    if (req.method !== 'POST' || path !== '/webhook/agentmail') {
      const open = page();
      if (open) return void open.emit('request', req, res);
      console.log('someone knocked at the wrong place', req.method, JSON.stringify(path?.slice(0, 80)));
      return say(404);
    }
    const parts: Buffer[] = [];
    let size = 0;
    try {
      for await (const part of req) {
        if ((size += part.length) > config.knock_mb * 1024 * 1024) return say(413);
        parts.push(part);
      }
    } catch {
      return;
    }
    const known = secret();
    if (!known || !isSigned(known, req.headers, Buffer.concat(parts))) {
      console.log('a knock without the right signature was turned away');
      return say(401);
    }
    console.log('mail knocked');
    say(204);
    knocked();
  });
}
