/*
 * movie-editer パネル：serve（movie-editer）に Premiere への依頼を取りに行き、host.jsx でプロジェクトを作る。
 *
 * - 3 秒ごとに GET /api/premiere/jobs（studio の「書き出し」で依頼ができる）
 * - 依頼があれば POST /api/premiere/jobs/<動画名>/<ID> に running を書き、meMakeProject を呼び、done / error を書き戻す
 * - serve には Node の http で繋ぐ（パネルは file:// で動くので、fetch だと serve が CORS に答えず止められる）
 */
(function () {
  'use strict';

  var jobs = window.meJobs;
  var http = require('http');
  var https = require('https');
  var Buffer = require('buffer').Buffer;
  var POLL_MS = 3000;
  var STORE = 'movie-editer.serve';

  var el = {
    serve: document.getElementById('serve'),
    state: document.getElementById('state'),
    log: document.getElementById('log'),
  };
  var busy = false;
  var recent = {}; // 作り終えた依頼（serve に書き戻せなかったときに、同じものを繰り返し作らない）

  function serveUrl() {
    var saved = null;
    try {
      saved = localStorage.getItem(STORE);
    } catch (e) {
      saved = null;
    }
    return jobs.normalizeServe(saved);
  }

  function log(text, kind) {
    var li = document.createElement('li');
    var time = new Date().toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    li.textContent = time + '  ' + text;
    if (kind) li.className = kind;
    el.log.insertBefore(li, el.log.firstChild);
    while (el.log.children.length > 50) el.log.removeChild(el.log.lastChild);
  }

  function setState(text, kind) {
    el.state.textContent = text;
    el.state.className = kind || '';
  }

  function request(method, path, body) {
    return new Promise(function (resolve, reject) {
      var url = new URL(serveUrl() + path);
      var data = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8');
      var mod = url.protocol === 'https:' ? https : http;
      // Premiere の中の Node は古く、request(url, options, cb) の形を受けないので、options だけで渡す
      var req = mod.request({
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || (url.protocol === 'https:' ? 443 : 80),
        path: url.pathname + url.search,
        method: method,
        headers: data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {},
      }, function (res) {
        var chunks = [];
        res.on('data', function (c) { chunks.push(c); });
        res.on('end', function () {
          var text = Buffer.concat(chunks).toString('utf8');
          var json = null;
          try {
            json = JSON.parse(text);
          } catch (e) {
            json = null;
          }
          if (res.statusCode >= 400) {
            reject(new Error((json && json.error) || ('HTTP ' + res.statusCode)));
          } else {
            resolve(json);
          }
        });
      });
      req.setTimeout(10000, function () {
        req.abort();
        reject(new Error('時間切れ'));
      });
      req.on('error', reject);
      if (data) req.write(data);
      req.end();
    });
  }

  function evalScript(script) {
    return new Promise(function (resolve) {
      window.__adobe_cep__.evalScript(script, resolve);
    });
  }

  var appVersion = ''; // Premiere の版（mePing で読む）。serve が .prproj の形を確かめた版か見るのに使う

  function report(job, result) {
    var body = { status: result.status, message: result.message, revision: job.revision };
    if (appVersion) body.app_version = appVersion;
    if (result.closed) body.closed = true; // 閉じたので serve が字幕のスタイルを書き込める
    return request('POST', jobs.resultPath(job), body);
  }

  function make(job) {
    var name = job.video + ' トピック ' + job.topic + '（版 ' + job.revision + '）';
    busy = true;
    setState('作っています：' + name, 'busy');
    return report(job, { status: 'running', message: '' })
      .then(function () {
        return evalScript(jobs.buildCall(job));
      })
      .then(function (text) {
        var result = jobs.parseResult(text);
        recent[jobs.key(job)] = Date.now();
        log(name + '：' + result.message, result.status === 'done' ? 'ok' : 'err');
        return report(job, result).then(function (saved) {
          if (!result.closed) return null;
          // serve が字幕のスタイルを書き込んだ（書き込めなくても）ので開き直す
          if (saved && saved.message) log(name + '：' + saved.message, 'ok');
          return evalScript(jobs.openCall(job)).then(function (text) {
            var r = jobs.parseResult(text);
            if (r.status !== 'done') log(name + '：開き直せませんでした：' + r.message, 'err');
          });
        }, function (e) {
          if (result.closed) evalScript(jobs.openCall(job)); // 書き戻せなくても開いておく
          throw e;
        });
      })
      .catch(function (e) {
        log(name + '：' + e.message, 'err');
        recent[jobs.key(job)] = Date.now();
        return report(job, { status: 'error', message: e.message }).catch(function () {});
      })
      .then(function () {
        busy = false;
      });
  }

  function poll() {
    if (busy) return;
    var now = Date.now();
    Object.keys(recent).forEach(function (k) {
      if (now - recent[k] > 60000) delete recent[k];
    });
    request('GET', '/api/premiere/jobs')
      .then(function (list) {
        var job = jobs.pick(list, recent);
        if (job) return make(job);
        setState('待っています（' + serveUrl() + '）', 'ok');
        return null;
      })
      .catch(function (e) {
        setState('serve に繋がりません（' + serveUrl() + '）：' + e.message, 'err');
      });
  }

  el.serve.value = serveUrl();
  el.serve.addEventListener('change', function () {
    try {
      localStorage.setItem(STORE, jobs.normalizeServe(el.serve.value));
    } catch (e) {
      // 保存できなくても既定の URL で動く
    }
    el.serve.value = serveUrl();
    poll();
  });

  evalScript('mePing()').then(function (text) {
    var r = jobs.parseResult(text);
    if (r.status === 'done') {
      appVersion = r.message;
      log('Premiere ' + r.message + ' で動いています');
    }
    else log('host.jsx を読み込めません：' + r.message, 'err');
  });
  poll();
  setInterval(poll, POLL_MS);
})();
