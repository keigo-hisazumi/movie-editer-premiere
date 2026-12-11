/*
 * パネルの依頼の扱い（Premiere に依存しない部分。node --test で確かめる）。
 * CEP のパネルからは <script> で読み込み（window.meJobs）、テストからは require で読む。
 */
(function (root) {
  'use strict';

  var DEFAULT_SERVE = 'http://127.0.0.1:8765';

  /* ExtendScript の文字列リテラル（JSON の文字列は ES3 でも読める。U+2028・U+2029 だけ逃がす） */
  function literal(s) {
    return JSON.stringify(String(s)).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  }

  /* 依頼から meMakeProject(...) の呼び出しを作る */
  function buildCall(job) {
    var keys = ['project', 'xml', 'srt', 'sequence'];
    for (var i = 0; i < keys.length; i++) {
      if (typeof job[keys[i]] !== 'string' || (keys[i] !== 'srt' && !job[keys[i]])) {
        throw new Error('依頼に ' + keys[i] + ' がありません');
      }
    }
    // ショートだけ：画面の文字の型と見出し、前の版のプロジェクト（開いていれば閉じる。改行で区切る）
    var close = Array.isArray(job.close) ? job.close.filter(function (x) { return typeof x === 'string' && x; }) : [];
    // 字幕のスタイルを書き込む依頼（close_after）なら、作り終えたら閉じる
    var extra = [job.overlay || '', job.heading || '', close.join('\n'), job.close_after === true ? '1' : ''];
    return 'meMakeProject(' + keys.map(function (k) { return literal(job[k]); }).concat(extra.map(literal)).join(', ') + ')';
  }

  /* host.jsx の戻り値（「OK<TAB>…」「ERR<TAB>…」）を {status, message} に */
  function parseResult(text) {
    var s = text == null ? '' : String(text);
    var tab = s.indexOf('\t');
    var head = tab < 0 ? s : s.slice(0, tab);
    var message = tab < 0 ? '' : s.slice(tab + 1);
    if (head === 'OK') return { status: 'done', message: message };
    if (head === 'OKC') return { status: 'done', message: message, closed: true }; // 作って閉じた
    if (head === 'ERR') return { status: 'error', message: message };
    // EvalScript error. など：ExtendScript が読み込めていない・例外
    return { status: 'error', message: s || 'Premiere から返事がありません（host.jsx が読み込めていない）' };
  }

  function key(job) {
    return job.video + '/' + job.topic + '/r' + job.revision;
  }

  /* 待っている依頼から、次に作るもの（いま作っている・作り終えたばかりのものは飛ばす） */
  function pick(jobs, skip) {
    if (!Array.isArray(jobs)) return null;
    for (var i = 0; i < jobs.length; i++) {
      var j = jobs[i];
      if (j && j.video && j.topic != null && !(skip && skip[key(j)])) return j;
    }
    return null;
  }

  /* serve の URL（末尾の / を取る。空なら既定） */
  function normalizeServe(url) {
    var s = String(url || '').trim().replace(/\/+$/, '');
    if (!s) return DEFAULT_SERVE;
    if (!/^https?:\/\//.test(s)) s = 'http://' + s;
    return s;
  }

  /* 開き直す呼び出し */
  function openCall(job) {
    return 'meOpenProject(' + literal(job.project) + ')';
  }

  function resultPath(job) {
    return '/api/premiere/jobs/' + encodeURIComponent(job.video) + '/' + encodeURIComponent(String(job.topic));
  }

  var api = {
    DEFAULT_SERVE: DEFAULT_SERVE,
    literal: literal,
    buildCall: buildCall,
    parseResult: parseResult,
    key: key,
    pick: pick,
    normalizeServe: normalizeServe,
    resultPath: resultPath,
    openCall: openCall,
  };
  // CEP の mixed context では window にも module があるので、両方に置く
  if (root) root.meJobs = api;
  if (typeof module === 'object' && module && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : this);
