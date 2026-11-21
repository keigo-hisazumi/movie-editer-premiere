/*
 * Premiere Pro の中で動く ExtendScript（ES3）。パネル（panel.js）が evalScript で呼ぶ。
 *
 * meMakeProject：書き出した XML（カット）と srt（字幕）から、新しいプロジェクトを作って保存する。
 *   1. app.newProject で .prproj を作る（既にあれば作らずに開くだけ。人が仕上げたものを上書きしない）
 *   2. XML を読み込む（FCP7 XML はシーケンスとして読み込まれる。映像は元動画、音声は処理済みの声）
 *   3. texts（ショートの字幕・画面の文字）があれば、人が作ったテンプレート（.mogrt）をシーケンスに置き、文字を書き換える
 *      （Premiere の中で編集できるテキストになる。テンプレートが無い・書き換えられないときは、字幕は 4 の字幕トラックにする）
 *   4. srt を読み込み、シーケンスに字幕トラック（サブタイトル）を作る（srt が空・字幕をテンプレートで入れたときは作らない）
 *   5. シーケンスを開いて保存する
 *
 * 戻り値は「OK<TAB>メッセージ」か「ERR<TAB>メッセージ」の文字列（ExtendScript には JSON が無いため）。
 * UXP には字幕トラックを作る API（createCaptionTrack）がまだ無いので、ExtendScript を使っている。
 */

function meFsName(path) {
    return new File(path).fsName;
}

function meFindProject(path) {
    var want = meFsName(path);
    for (var i = 0; i < app.projects.numProjects; i++) {
        var p = app.projects[i];
        if (p && p.path && meFsName(p.path) === want) {
            return p;
        }
    }
    return null;
}

/* プロジェクトの中のクリップを、メディアのパスで探す（ビンの中も） */
function meFindItemByMedia(item, fsName) {
    if (!item) {
        return null;
    }
    if (item.children && item.children.numItems) { // ルート・ビン
        for (var i = item.children.numItems - 1; i >= 0; i--) {
            var found = meFindItemByMedia(item.children[i], fsName);
            if (found) {
                return found;
            }
        }
    }
    if (item.type === ProjectItemType.CLIP || item.type === ProjectItemType.FILE) {
        try {
            var media = item.getMediaPath();
            if (media && meFsName(media) === fsName) {
                return item;
            }
        } catch (e) {
            // メディアの無いもの（シーケンスなど）は飛ばす
        }
    }
    return null;
}

function meFindSequence(proj, name) {
    var last = null;
    for (var i = 0; i < proj.sequences.numSequences; i++) {
        var s = proj.sequences[i];
        if (s.name === name) {
            return s;
        }
        last = s;
    }
    return last; // 名前が違っても、新しいプロジェクトにはこの XML のシーケンスしか無い
}

var ME_TICKS = 254016000000; // 1 秒の ticks
/*
 * テンプレート（.mogrt）を importMGT で置くか。Premiere 27.0 では、Premiere で書き出した .mogrt を importMGT で
 * 置くと、テンプレートの中のテキストを読み込むところ（TextDocument::Create）で Premiere ごと落ちたので、いまは使わない
 * （字幕は字幕トラックにする）。
 */
var ME_USE_MOGRT = false;
var ME_TEXT_RE = /"textEditValue"\s*:\s*"(?:[^"\\]|\\.)*"/;
var ME_TEXT_NAMES = { "Source Text": 1, "ソーステキスト": 1, "Text": 1, "テキスト": 1 };

/* JSON の文字列リテラル（ExtendScript には JSON が無い） */
function meQuote(s) {
    var out = '"';
    for (var i = 0; i < s.length; i++) {
        var c = s.charAt(i);
        var n = s.charCodeAt(i);
        if (c === '"' || c === "\\") {
            out += "\\" + c;
        } else if (c === "\n") {
            out += "\\n";
        } else if (c === "\r") {
            out += "\\r";
        } else if (c === "\t") {
            out += "\\t";
        } else if (n < 32) {
            out += "\\u" + ("000" + n.toString(16)).slice(-4);
        } else {
            out += c;
        }
    }
    return out + '"';
}

/* クリップの文字のパラメーター（モーショングラフィックステンプレートの「ソーステキスト」）。無ければ null */
function meTextParam(item) {
    var comps = [];
    try {
        var m = item.getMGTComponent();
        if (m) {
            comps.push(m);
        }
    } catch (e) {
        // getMGTComponent が無い版
    }
    try {
        for (var i = 0; i < item.components.numItems; i++) {
            comps.push(item.components[i]);
        }
    } catch (e2) {
        // components が読めない
    }
    var named = null;
    for (var c = 0; c < comps.length; c++) {
        var props = comps[c] && comps[c].properties;
        if (!props) {
            continue;
        }
        for (var p = 0; p < props.numItems; p++) {
            var prop = props[p];
            var v = null;
            try {
                v = prop.getValue();
            } catch (e3) {
                v = null;
            }
            if (typeof v === "string" && ME_TEXT_RE.test(v)) {
                return { prop: prop, json: true, value: v };
            }
            if (!named && typeof v === "string" && ME_TEXT_NAMES[prop.displayName]) {
                named = { prop: prop, json: false, value: v };
            }
        }
    }
    return named;
}

/* クリップの文字を text にする（フォント・大きさ・色などはテンプレートのまま）。書き換えられれば true */
function meSetText(item, text) {
    var t = meTextParam(item);
    if (!t) {
        return false;
    }
    if (!t.json) {
        t.prop.setValue(text, true);
        return true;
    }
    var want = '"textEditValue":' + meQuote(text);
    var cur = t.value.match(ME_TEXT_RE)[0];
    if (cur.replace(/^"textEditValue"\s*:\s*/, "") === meQuote(text)) {
        return true; // 同じ文字（テンプレートで付けた一部の色などを消さないよう、書き換えない）
    }
    t.prop.setValue(t.value.replace(ME_TEXT_RE, function () { return want; }), true);
    var after = t.prop.getValue();
    return typeof after === "string" && after !== t.value;
}

function meEnsureVideoTracks(seq, n) {
    if (seq.videoTracks.numTracks >= n) {
        return true;
    }
    try {
        app.enableQE();
        qe.project.getActiveSequence().addTracks(n - seq.videoTracks.numTracks, seq.videoTracks.numTracks, 0);
    } catch (e) {
        // QE が使えない版
    }
    return seq.videoTracks.numTracks >= n;
}

/* テンプレートを track（0 から）の start〜end 秒に置く。置けなければ null */
function meInsertTemplate(seq, template, start, end, track) {
    if (!meEnsureVideoTracks(seq, track + 1)) {
        return null;
    }
    var item = seq.importMGT(new File(template).fsName, String(Math.round(start * ME_TICKS)), track, 0);
    if (!item) {
        return null;
    }
    try {
        var t = new Time();
        t.seconds = end;
        item.end = t;
    } catch (e) {
        // 長さを変えられない版はテンプレートの長さのまま
    }
    return item;
}

/*
 * texts（{kind, template, text, start, end} の配列）をシーケンスに置く。
 * 字幕（kind "caption"）は1つのトラックに、画面の文字は1つずつ別のトラックに（いまあるトラックの上に足す）。
 * 戻り値 {captions: 字幕をテンプレートで入れたか, placed: 置いた数, notes: [...]}
 */
function meAddTexts(seq, texts) {
    var r = { captions: false, placed: 0, notes: [] };
    var caps = [];
    var others = [];
    for (var i = 0; i < texts.length; i++) {
        (texts[i].kind === "caption" ? caps : others).push(texts[i]);
    }
    var track = seq.videoTracks.numTracks;
    var missing = [];
    if (caps.length && caps[0].template && new File(caps[0].template).exists) {
        var first = meInsertTemplate(seq, caps[0].template, caps[0].start, caps[0].end, track);
        if (first && meSetText(first, caps[0].text)) {
            r.captions = true;
            r.placed++;
            var bad = 0;
            for (var c = 1; c < caps.length; c++) {
                var item = meInsertTemplate(seq, caps[c].template, caps[c].start, caps[c].end, track);
                if (item && meSetText(item, caps[c].text)) {
                    r.placed++;
                } else {
                    bad++;
                }
            }
            if (bad) {
                r.notes.push("字幕 " + bad + " 個を入れられませんでした");
            }
            track++;
        } else {
            if (first) {
                try {
                    first.remove(false, false);
                } catch (e) {
                    // 消せなければ残す
                }
            }
            r.notes.push("字幕のテンプレート（caption.mogrt）の文字を書き換えられないので、字幕トラックにしました");
        }
    } else if (caps.length) {
        missing.push("caption");
    }
    for (var o = 0; o < others.length; o++) {
        var t = others[o];
        if (!t.template || !new File(t.template).exists) {
            missing.push(t.kind);
            continue;
        }
        var it = meInsertTemplate(seq, t.template, t.start, t.end, track);
        if (!it) {
            r.notes.push(t.kind + " を置けませんでした");
            continue;
        }
        track++;
        r.placed++;
        if (!meSetText(it, t.text)) {
            r.notes.push(t.kind + " の文字を書き換えられませんでした（テンプレートの文字のまま）");
        }
    }
    if (missing.length) {
        r.notes.push("テンプレートが無いもの: " + missing.join("・"));
    }
    return r;
}

function meMakeProject(projectPath, xmlPath, srtPath, sequenceName, texts) {
    try {
        if (!new File(xmlPath).exists) {
            return "ERR\tXML が見つかりません: " + xmlPath + "（Premiere と serve が別のパソコンでは使えません）";
        }
        var projFile = new File(projectPath);
        var proj = null;
        if (projFile.exists) {
            proj = meFindProject(projectPath);
            if (!proj) {
                app.openDocument(projFile.fsName, true, true, true);
                proj = meFindProject(projectPath);
            }
            if (!proj || proj.sequences.numSequences > 0) {
                return "OK\t同じ版のプロジェクトが既にあるので、開きました: " + projFile.name;
            }
            // シーケンスの無いプロジェクト（前に途中で失敗したもの）は、そのまま作り直す
        } else {
            app.newProject(projFile.fsName); // 戻り値は版によって違うので、できたプロジェクトを探して確かめる
            proj = meFindProject(projFile.fsName);
        }
        if (!proj) {
            return "ERR\tプロジェクトを作れませんでした: " + projFile.fsName;
        }

        proj.importFiles([meFsName(xmlPath)], true, proj.rootItem, false);
        if (proj.sequences.numSequences === 0) {
            return "ERR\tXML を読み込めませんでした（シーケンスができていません）: " + xmlPath;
        }
        var seq = meFindSequence(proj, sequenceName);
        proj.save(); // この後で失敗しても、シーケンスの入ったプロジェクトは残す

        var note = "";
        var capsDone = false;
        if (ME_USE_MOGRT && texts && texts.length) {
            proj.openSequence(seq.sequenceID);
            try {
                var added = meAddTexts(seq, texts);
                capsDone = added.captions;
                note += "（テキスト " + added.placed + " 個をテンプレートから入れました" +
                    (added.notes.length ? "。" + added.notes.join("。") : "") + "）";
            } catch (te) {
                note += "（テンプレートのテキストを入れる途中で失敗しました: " + te.toString() +
                    (te.line ? "（host.jsx " + te.line + " 行目）" : "") + "）";
            }
        }
        if (capsDone) {
            // 字幕はテンプレートで入れたので、字幕トラックは作らない
        } else if (srtPath && new File(srtPath).exists) {
            var srtName = meFsName(srtPath);
            proj.importFiles([srtName], true, proj.rootItem, false);
            var cap = meFindItemByMedia(proj.rootItem, srtName);
            if (!cap) {
                note += "（字幕の srt を読み込めませんでした）";
            } else {
                proj.openSequence(seq.sequenceID);
                var ok = (typeof Sequence !== "undefined" && Sequence.CAPTION_FORMAT_SUBTITLE !== undefined)
                    ? seq.createCaptionTrack(cap, 0, Sequence.CAPTION_FORMAT_SUBTITLE)
                    : seq.createCaptionTrack(cap, 0);
                if (ok === false) {
                    note += "（字幕トラックを作れませんでした。srt はプロジェクトに入っています）";
                }
            }
        } else if (srtPath) {
            note += "（字幕の srt がありません）";
        } // srt を渡さない依頼（ショート。字幕は画像として XML に入っている）は字幕トラックを作らない

        proj.openSequence(seq.sequenceID);
        proj.save();
        return "OK\tプロジェクトを作りました: " + projFile.name + note;
    } catch (e) {
        return "ERR\t" + e.toString() + (e.line ? "（host.jsx " + e.line + " 行目）" : "");
    }
}

/* パネルが読み込めているかの確認用 */
function mePing() {
    return "OK\t" + app.version;
}
