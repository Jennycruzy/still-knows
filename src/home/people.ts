import { FAMILY } from './db.ts';

// Who a reply is about and who writes it. Walter and Carol are only ever in the made-up family's own letters.

export type Who = { name: string; first: string; sign: string; again: string };

const WALTER: Who = {
  name: 'Walter Pruett', first: 'Walter', sign: 'Carol, helping her father Walter with his post.',
  again: 'If he joined again, please send the date and a copy of what he signed.',
};
const NOBODY = 'the account holder';

// A family's own copy is told both names when it is started. For a visitor there is only the name on the letter.
export function whoFor(archive_id: string, printed: string | null, env: NodeJS.ProcessEnv = process.env): Who {
  const theirs = archive_id !== FAMILY || env.FAMILY_MODE !== undefined;
  if (!theirs) return printed ? { ...WALTER, name: printed, first: printed.split(/\s+/)[0] } : WALTER;
  const known = archive_id === FAMILY ? env.FAMILY_NAME?.trim() || null : null;
  const name = printed ?? known ?? NOBODY;
  const signed = archive_id === FAMILY ? env.FAMILY_SIGN_OFF?.trim() : undefined;
  return {
    name, first: name === NOBODY ? name : name.split(/\s+/)[0],
    sign: signed || (name === NOBODY ? 'The family, helping with the post.' : `The family, helping ${name} with the post.`),
    again: 'If it was started again, please send the date and a copy of what was signed.',
  };
}
