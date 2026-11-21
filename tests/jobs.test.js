// 依頼の扱い（extension/lib/jobs.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const jobs = require('../extension/lib/jobs.js');

const job = {
  video: '20261017',
  topic: 3,
  revision: 4,
  project: '/Volumes/RAID/output/20261017/topic_03/20261017_topic_03_r0004.prproj',
  xml: '/Volumes/RAID/output/20261017/topic_03/20261017_topic_03_studio.xml',
  srt: '/Volumes/RAID/output/20261017/topic_03/studio.srt',
  sequence: '20261017_topic_03_studio',
};

test('buildCall は ExtendScript の呼び出しを作る（日本語・引用符・改行も壊さない）', () => {
  const odd = { ...job, project: '/Volumes/映像/"a"\\b\u2028.prproj' };
  const call = jobs.buildCall(odd);
  let got;
  vm.runInNewContext(call, { meMakeProject: (...a) => { got = a; } });
  assert.deepEqual(got.slice(0, 4), [odd.project, odd.xml, odd.srt, odd.sequence]);
  assert.equal(JSON.stringify(got[4]), "[]");
  assert.ok(!call.includes('\u2028'));
});

test('buildCall はショートの字幕・画面の文字（texts）を配列で渡す（おかしな項目は除く）', () => {
  const texts = [
    { kind: 'caption', template: '/t/caption.mogrt', text: '焼きそば！"\u2028', start: 0, end: 1.2, extra: 1 },
    { kind: 'heading', template: '', text: '見出し', start: 0, end: 41.27 },
    { kind: 'bad', text: 3, start: 0, end: 1 },
    null,
  ];
  const call = jobs.buildCall({ ...job, texts });
  let got;
  vm.runInNewContext(call, { meMakeProject: (...a) => { got = a; } });
  assert.deepEqual(JSON.parse(JSON.stringify(got[4])), [
    { kind: 'caption', template: '/t/caption.mogrt', text: '焼きそば！"\u2028', start: 0, end: 1.2 },
    { kind: 'heading', template: '', text: '見出し', start: 0, end: 41.27 },
  ]);
  assert.ok(!call.includes('\u2028'));
});

test('buildCall は欠けた依頼を断る（srt は空でもよい）', () => {
  assert.throws(() => jobs.buildCall({ ...job, xml: '' }), /xml/);
  assert.match(jobs.buildCall({ ...job, srt: '' }), /^meMakeProject\(/);
});

test('parseResult', () => {
  assert.deepEqual(jobs.parseResult('OK\tできました'), { status: 'done', message: 'できました' });
  assert.deepEqual(jobs.parseResult('ERR\tだめ\tです'), { status: 'error', message: 'だめ\tです' });
  assert.equal(jobs.parseResult('EvalScript error.').status, 'error');
  assert.equal(jobs.parseResult(undefined).status, 'error');
});

test('pick は作り終えたばかりの依頼を飛ばす', () => {
  const other = { ...job, topic: 5 };
  assert.equal(jobs.pick([job, other], {}), job);
  assert.equal(jobs.pick([job, other], { [jobs.key(job)]: 1 }), other);
  assert.equal(jobs.pick([], {}), null);
  assert.equal(jobs.pick(null, {}), null);
});

test('normalizeServe と resultPath', () => {
  assert.equal(jobs.normalizeServe(''), 'http://127.0.0.1:8765');
  assert.equal(jobs.normalizeServe(' mac.local:8765/ '), 'http://mac.local:8765');
  assert.equal(jobs.resultPath({ video: '2026 10/17', topic: 3 }), '/api/premiere/jobs/2026%2010%2F17/3');
});
