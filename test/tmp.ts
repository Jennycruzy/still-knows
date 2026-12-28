import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Every folder a test makes sits in one of its own, and that one goes when the test file is done.
let own: string | null = null;

export function tempDir(name: string): string {
  if (!own) {
    own = mkdtempSync(join(tmpdir(), 'sk-test-'));
    process.on('exit', () => rmSync(own!, { recursive: true, force: true }));
  }
  return mkdtempSync(join(own, name));
}
