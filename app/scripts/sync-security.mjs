import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSecurityTxt } from '../packages/shared-security/dist/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const targetPath = resolve(here, '../apps/web/public/.well-known/security.txt');

async function main() {
  const content = buildSecurityTxt();
  await mkdir(dirname(targetPath), { recursive: true });
  await writeFile(targetPath, content, 'utf8');
  process.stdout.write(`Synced RFC 9116 security.txt -> ${targetPath}\n`);
}

await main();
