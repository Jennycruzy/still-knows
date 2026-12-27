import { existsSync } from 'node:fs';
import { request } from 'node:http';
import { config } from '../config.ts';

// This machine goes to sleep when nobody has the page open. While a job is going it asks to stay up, and lets go after.

const SOCKET = '/.sprite/api.sock';

function tellMachine(socketPath: string, method: 'POST' | 'DELETE', body?: object): Promise<void> {
  return new Promise((ok, no) => {
    const req = request({ socketPath, method, path: '/v1/self/keep-awake', headers: { host: 'sprite', 'content-type': 'application/json' }, timeout: 5000 }, (res) => {
      res.resume();
      res.on('end', () => (res.statusCode === 200 ? ok() : no(new Error(`staying awake was refused, ${res.statusCode}`))));
    });
    req.on('timeout', () => req.destroy(new Error('staying awake was not answered')));
    req.on('error', no);
    req.end(body && JSON.stringify(body));
  });
}

export type Awake = ReturnType<typeof startAwake>;

export function startAwake(socket = SOCKET) {
  let jobs = 0;
  let renew: NodeJS.Timeout | undefined;
  let last: Promise<unknown> = Promise.resolve();
  const most = config.awake_minutes * 60_000;
  // One after the other, so letting go never overtakes asking. A job goes on even when the machine will not listen.
  const say = (method: 'POST' | 'DELETE', body?: object) => (last = last.then(() => tellMachine(socket, method, body)).catch((e) => console.error((e as Error).message)));

  return async function during<T>(job: () => Promise<T>): Promise<T> {
    if (!existsSync(socket)) return job();
    if (++jobs === 1) {
      const hold = () => say('POST', { duration_ms: most });
      renew = setInterval(hold, most / 3).unref();
      await hold();
    }
    try {
      return await job();
    } finally {
      if (--jobs === 0) {
        clearInterval(renew);
        void say('DELETE');
      }
    }
  };
}
