// 拡張パネルの検査（Premiere が無くてもできること）：JS・ExtendScript が構文として読めるか、manifest の中身
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';

const root = new URL('../extension/', import.meta.url).pathname;
const errors = [];

function walk(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

const files = walk(root);
for (const f of files.filter((p) => /\.(js|jsx)$/.test(p))) {
  try {
    new vm.Script(readFileSync(f, 'utf8'), { filename: f });
  } catch (e) {
    errors.push(`${f}: ${e.message}`);
  }
}

const manifest = readFileSync(join(root, 'CSXS/manifest.xml'), 'utf8');
for (const [what, re] of [
  ['Host PPRO', /<Host Name="PPRO"/],
  ['MainPath', /<MainPath>\.\/index\.html<\/MainPath>/],
  ['ScriptPath', /<ScriptPath>\.\/host\/host\.jsx<\/ScriptPath>/],
  ['--enable-nodejs', /--enable-nodejs/],
]) {
  if (!re.test(manifest)) errors.push(`manifest.xml に ${what} がありません`);
}
for (const ref of ['index.html', 'panel.js', 'lib/jobs.js', 'host/host.jsx']) {
  if (!files.includes(join(root, ref))) errors.push(`${ref} がありません`);
}

if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
console.log(`OK（${files.length} 個のファイル）`);
