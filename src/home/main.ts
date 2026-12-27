import { join } from 'node:path';
import { config } from '../config.ts';
import { moveCase } from './cases.ts';
import { openDb, type Db } from './db.ts';
import { serve } from './routes.ts';
import { clearOldVisits } from './visits.ts';

// Whatever was half done when the machine went to sleep goes back to where it can start again.
export function tidyAfterSleep(db: Db, now = Date.now()) {
  db.prepare("UPDATE papers SET state = 'waiting' WHERE state = 'reading'").run();
  for (const { id, visit_id } of db.prepare("SELECT id, visit_id FROM cases WHERE state = 'digging'").all() as { id: number; visit_id: string }[]) moveCase(db, id, visit_id, 'cut_short', 'code');
  db.prepare("UPDATE jobs SET ended = ?, state = 'cut_short' WHERE ended IS NULL").run(now);
}

if (import.meta.main) {
  const dataDir = process.env.DATA_DIR ?? join(import.meta.dirname, '../../data');
  const db = openDb(dataDir);
  tidyAfterSleep(db);
  const clear = () => clearOldVisits(db, dataDir);
  clear();
  setInterval(clear, config.clear_out_minutes * 60_000).unref();
  serve({ db, dataDir, pageDir: join(import.meta.dirname, '../../page') }).listen(Number(process.env.PORT ?? 8080));
}
