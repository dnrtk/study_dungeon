// tools/pack-lint — validates content packs (6.3). Exit code 1 on errors.
// Usage: node tools/pack-lint/src/main.ts [pack-id ...] [--verbose]
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { lintPack, type KanjiMeta, type Pack } from './lint.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const args = process.argv.slice(2);
const verbose = args.includes('--verbose');
const packsDir = join(ROOT, 'content/packs');
const ids = args.filter((a) => !a.startsWith('--'));
const packs = ids.length ? ids : readdirSync(packsDir).filter((d) => existsSync(join(packsDir, d, 'pack.yaml')));
const kanji = new Map<string, KanjiMeta>(
  (JSON.parse(readFileSync(join(ROOT, 'content/kanji/education-kanji.json'), 'utf8')).kanji as KanjiMeta[]).map((k) => [k.char, k]),
);
let errors = 0;
for (const id of packs) {
  const pack = YAML.parse(readFileSync(join(packsDir, id, 'pack.yaml'), 'utf8')) as Pack;
  const findings = lintPack(pack, kanji);
  const errs = findings.filter((f) => f.level === 'error');
  const warns = findings.filter((f) => f.level === 'warning');
  errors += errs.length;
  console.log(`${id}: ${pack.skills.length} skills, ${pack.items.length} items — ${errs.length} errors, ${warns.length} warnings`);
  for (const f of errs) console.log(`  ERROR ${f.where}: ${f.message}`);
  if (verbose) for (const f of warns) console.log(`  warn  ${f.where}: ${f.message}`);
  else if (warns.length) console.log(`  (warnings hidden; use --verbose)`);
}
process.exit(errors ? 1 : 0);
