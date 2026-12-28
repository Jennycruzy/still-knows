import { config } from '../config.ts';
import { MailAway, type Came, type Mailer } from '../connectors/agentmail.ts';
import { FAMILY, inOneGo, logLine, type Db } from './db.ts';
import { keepFile } from './intake.ts';
import { addressIn, isAutomatic } from './mail.ts';
import type { PaperRow } from './search.ts';

// Letters the family sends on by mail: a photo or a file, or a mail that asks for money. Only from the addresses named at
// the start. Mail from anyone else is left alone, and what a company answers goes to its case and never comes here.

export type ForwardedOptions = { db: Db; dataDir: string; mailer: Mailer; from: string[] };
export type Forwarded = ReturnType<typeof startForwarded>;

const A_LETTER = /\.(?:jpe?g|png|webp|heic|heif|tiff?|pdf|docx?|rtf|odt|txt)$/i;
const WORDS = 'the words';

// What was sent on, without what she wrote above it and without her own address. Null when nothing was sent on.
export function sentOn(body: string): string | null {
  const text = body.replace(/\r\n?/g, '\n').replace(/^>[ \t]?/gm, '');
  const at = /^[ \t]*(?:-{2,} ?(?:forwarded message|original message) ?-{2,}|begin forwarded message:|(?:fwd?|forwarded): .*)[ \t]*\n+|^(?=\*?From:\*? .+\n\*?(?:Sent|Date):)/im.exec(text);
  if (!at) return null;
  const [top, ...rest] = text.slice(at.index + at[0].length).split(/\n[ \t]*\n/);
  return [top.replace(/^\*?(?:To|Cc|Bcc|Reply-To):.*\n?/gim, '').trimEnd(), ...rest].join('\n\n').trim() || null;
}

export function startForwarded({ db, dataDir, mailer, from }: ForwardedOptions) {
  const known = new Set(from.map((a) => a.trim().toLowerCase()).filter(Boolean));
  const seen = db.prepare('SELECT 1 FROM came_by_mail WHERE mail_id = ? AND part = ?');
  const ours = db.prepare("SELECT 1 FROM messages WHERE direction = 'out' AND remote_id = ?");
  const cases = mailer.inbox.toLowerCase().split('@')[0] + '+';
  // An answer goes to the case it is about, whoever it is from. That holds for a case that is gone too.
  const isAnswer = (m: Came) => m.to.some((to) => addressIn(to).startsWith(cases)) || !!m.answers?.some((id) => ours.get(id));

  function keep(mail: Came, part: string, name: string, bytes: Buffer | null) {
    inOneGo(db, () => {
      const kept = bytes?.length ? keepFile(db, dataDir, { archive_id: FAMILY, visit_id: FAMILY, folder: 'by mail', name, bytes, role: 'demand' }) : null;
      db.prepare('INSERT OR IGNORE INTO came_by_mail(mail_id, part, paper_id) VALUES (?,?,?)').run(mail.id, part, kept?.id ?? null);
      if (!kept) logLine(db, { kind: 'mail', text: 'left a letter in the inbox: it is empty or too big', public: true });
      else if (kept.fresh) logLine(db, { kind: 'mail', text: 'a letter was sent on by mail', public: true });
    });
  }

  return {
    async takeIn(now = Date.now()): Promise<{ letters: PaperRow[] }> {
      const most = config.file_mb.family * 1024 * 1024;
      for (const mail of known.size ? await mailer.came(now - config.mail_looks_back_days * 86_400_000) : []) {
        if (!known.has(addressIn(mail.from)) || isAnswer(mail) || isAutomatic(mail)) continue;
        // A small picture is the logo under someone's name.
        const files = (mail.files ?? []).filter((f) => A_LETTER.test(f.name) && !(f.size < config.mail_logo_kb * 1024 && /\.(?:png|jpe?g)$/i.test(f.name))).slice(0, config.mail_letters_each);
        for (const f of files) {
          if (seen.get(mail.id, f.id)) continue;
          keep(mail, f.id, f.name, f.size <= most ? await mailer.file(mail.id, f.id, most) : null);
        }
        const words = files.length || seen.get(mail.id, WORDS) ? null : sentOn(mail.body);
        if (words) keep(mail, WORDS, 'a mail that was sent on.txt', Buffer.from(words.slice(0, config.message_max_chars)));
      }
      // Every letter that came this way and has no case yet, so one that was missed is handed over the next time.
      return { letters: db.prepare("SELECT p.* FROM papers p WHERE p.role = 'demand' AND p.id IN (SELECT paper_id FROM came_by_mail) AND NOT EXISTS (SELECT 1 FROM letters l WHERE l.paper_id = p.id) ORDER BY p.id").all() as PaperRow[] };
    },
    isAway: (e: unknown) => e instanceof MailAway,
  };
}
