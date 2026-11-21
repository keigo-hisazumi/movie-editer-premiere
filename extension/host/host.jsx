/*
 * Premiere Pro の中で動く ExtendScript（ES3）。パネル（panel.js）が evalScript で呼ぶ。
 *
 * meMakeProject：書き出した XML（カット）と srt（字幕）から、新しいプロジェクトを作って保存する。
 *   1. app.newProject で .prproj を作る（既にあれば作らずに開くだけ。人が仕上げたものを上書きしない）
 *   2. XML を読み込む（FCP7 XML はシーケンスとして読み込まれる。映像は元動画、音声は処理済みの声）
 *   3. srt を読み込み、シーケンスに字幕トラック（サブタイトル）を作る（srt が空なら作らない。ショートは字幕を画像で XML に入れる）
 *   4. シーケンスを開いて保存する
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

function meMakeProject(projectPath, xmlPath, srtPath, sequenceName) {
    try {
        if (!new File(xmlPath).exists) {
            return "ERR\tXML が見つかりません: " + xmlPath + "（Premiere と serve が別のパソコンでは使えません）";
        }
        var projFile = new File(projectPath);
        if (projFile.exists) {
            var opened = meFindProject(projectPath);
            if (!opened) {
                app.openDocument(projFile.fsName, true, true, true);
            }
            return "OK\t同じ版のプロジェクトが既にあるので、開きました: " + projFile.name;
        }
        app.newProject(projFile.fsName); // 戻り値は版によって違うので、できたプロジェクトを探して確かめる
        var proj = meFindProject(projFile.fsName);
        if (!proj) {
            return "ERR\tプロジェクトを作れませんでした: " + projFile.fsName;
        }

        proj.importFiles([meFsName(xmlPath)], true, proj.rootItem, false);
        if (proj.sequences.numSequences === 0) {
            return "ERR\tXML を読み込めませんでした（シーケンスができていません）: " + xmlPath;
        }
        var seq = meFindSequence(proj, sequenceName);

        var note = "";
        if (srtPath && new File(srtPath).exists) {
            var srtName = meFsName(srtPath);
            proj.importFiles([srtName], true, proj.rootItem, false);
            var cap = meFindItemByMedia(proj.rootItem, srtName);
            if (!cap) {
                note = "（字幕の srt を読み込めませんでした）";
            } else {
                proj.openSequence(seq.sequenceID);
                var ok = (typeof Sequence !== "undefined" && Sequence.CAPTION_FORMAT_SUBTITLE !== undefined)
                    ? seq.createCaptionTrack(cap, 0, Sequence.CAPTION_FORMAT_SUBTITLE)
                    : seq.createCaptionTrack(cap, 0);
                if (ok === false) {
                    note = "（字幕トラックを作れませんでした。srt はプロジェクトに入っています）";
                }
            }
        } else if (srtPath) {
            note = "（字幕の srt がありません）";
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
