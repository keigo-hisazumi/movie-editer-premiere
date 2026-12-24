/*
 * Premiere Pro の中で動く ExtendScript（ES3）。パネル（panel.js）が evalScript で呼ぶ。
 *
 * meMakeProject：書き出した XML（カット）と srt（字幕）から、新しいプロジェクトを作って保存する。
 *   0. 前の版のプロジェクト（serve が消したもの。依頼の close）が開いたままなら、保存せずに閉じる
 *      （開いたままだと、保存・自動保存でまたファイルができるため）
 *   1. app.newProject で .prproj を作る（既にあれば作らずに開くだけ。人が仕上げたものを上書きしない。
 *      ただしシーケンスの無い空のプロジェクトは、前の失敗の残りなので作り直す）
 *   2. XML を読み込む（FCP7 XML はシーケンスとして読み込まれる。映像は元動画、音声は処理済みの声）。読み込んだらすぐ保存する
 *   3. srt を読み込み、シーケンスに字幕トラック（サブタイトル）を作る（Premiere の中で編集できる。srt が空なら作らない）
 *   4. （ショートだけ）画面の文字の型（人が一度作った overlay.prproj。1080x1920 のシーケンスに見出し・名前などの
 *      グラフィックのテキストを置いたもの）を読み込み、そのシーケンスをいちばん上の映像トラックに重ねる。
 *      文字の書き換えはしない（Premiere 27 でスクリプトからテンプレートの文字を書き換えると落ちる）。見出し1行目は人が直す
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

/*
 * 画面の文字の型（overlay.prproj）を読み込み、その中のシーケンスを seq のいちばん上の新しいトラックに、頭から終わりまで重ねる。
 * 型（「ベースフレーム」など）はショートより長く作ってあるので、重ねたらショートの終わりで切る。
 * テンプレート（.mogrt）の文字をスクリプトで書き換えると Premiere 27 では落ちる・壊れるので、型は人が作り、
 * 毎回変わる見出し1行目だけ人が直す。戻り値はメッセージに足す文
 */
function meAddOverlay(proj, seq, overlayPath) {
    var before = {};
    for (var i = 0; i < proj.sequences.numSequences; i++) {
        before[proj.sequences[i].sequenceID] = true;
    }
    proj.importFiles([meFsName(overlayPath)], true, proj.rootItem, false);
    var tpl = null;
    for (var j = 0; j < proj.sequences.numSequences; j++) {
        var s = proj.sequences[j];
        if (!before[s.sequenceID]) {
            tpl = s;
            break;
        }
    }
    if (!tpl) {
        return "（画面の文字の型 overlay.prproj にシーケンスが見つかりません）";
    }
    proj.openSequence(seq.sequenceID);
    // ショートの終わりは型を重ねる前に読む（重ねた後の seq.end は型の終わりになり、切れなくなる）
    var shortEnd = String(seq.end);
    var n = seq.videoTracks.numTracks;
    var track = n;
    if (!meEnsureVideoTracks(seq, n + 1)) {
        track = n - 1; // トラックを足せない版は、いちばん上のトラックに重ねる
    }
    var locked = meLockAudio(seq, true); // 型の（空の）音声で声・BGM を上書きしないよう、音声トラックを止めておく
    try {
        seq.videoTracks[track].overwriteClip(tpl.projectItem, 0);
    } finally {
        meLockAudio(seq, false, locked);
    }
    var trimmed = meTrimOverlay(seq.videoTracks[track], tpl.projectItem, shortEnd);
    meRemoveAudioOf(seq, tpl.projectItem);
    return "（画面の文字の型「" + tpl.name + "」を重ねました）" +
        (trimmed ? "" : "（型をショートの終わりで切れませんでした。型の終わりを手で詰めてください）");
}

/*
 * 重ねた型のクリップ（track の中で item を使うもの）を、ショートの終わり（ticks の文字列）で切る。
 * 型がショートより短いときはそのまま。切れた（切る必要が無かった）ら true
 */
function meTrimOverlay(track, item, endTicks) {
    var clips = track.clips;
    var ok = true;
    for (var i = 0; i < clips.numItems; i++) {
        var c = clips[i];
        if (!c.projectItem || c.projectItem.nodeId !== item.nodeId) {
            continue;
        }
        if (Number(c.end.ticks) <= Number(endTicks)) {
            continue;
        }
        try {
            var end = new Time();
            end.ticks = endTicks;
            c.end = end;
        } catch (e) {
            // 長さを変えられない版
        }
        if (Number(c.end.ticks) > Number(endTicks)) {
            ok = false;
        }
    }
    return ok;
}

/* 音声トラックをロックする（lock=false のときは、ロックしたトラック was だけ戻す）。ロックしたトラックの番号を返す */
function meLockAudio(seq, lock, was) {
    var done = [];
    try {
        if (lock) {
            for (var t = 0; t < seq.audioTracks.numTracks; t++) {
                if (!seq.audioTracks[t].isLocked()) {
                    seq.audioTracks[t].setLocked(1);
                    done.push(t);
                }
            }
        } else if (was) {
            for (var i = 0; i < was.length; i++) {
                seq.audioTracks[was[i]].setLocked(0);
            }
        }
    } catch (e) {
        // ロックできない版は後で消す（meRemoveAudioOf）
    }
    return done;
}

/* 型のシーケンスを重ねたときに一緒に置かれる音声（空）を消す（声・BGM・効果音のクリップを上書きしたままにしない） */
function meRemoveAudioOf(seq, item) {
    try {
        for (var t = 0; t < seq.audioTracks.numTracks; t++) {
            var clips = seq.audioTracks[t].clips;
            for (var c = clips.numItems - 1; c >= 0; c--) {
                var pi = clips[c].projectItem;
                if (pi && pi.nodeId === item.nodeId) {
                    clips[c].remove(false, false);
                }
            }
        }
    } catch (e) {
        // 消せない版はそのまま（人が消す）
    }
}

/* 前の版のプロジェクト（改行で区切ったパス）が開いていれば、保存せずに閉じる。閉じた数を返す */
function meCloseProjects(paths) {
    var n = 0;
    var list = paths ? String(paths).split("\n") : [];
    for (var i = 0; i < list.length; i++) {
        if (!list[i]) {
            continue;
        }
        var p = meFindProject(list[i]);
        if (p) {
            try {
                p.closeDocument(0, 0); // 保存しない・確かめない
                n++;
            } catch (e) {
                // 閉じられなければそのまま（人が閉じる）
            }
        }
    }
    return n;
}

/*
 * closeAfter が "1" なら、作り終えて保存したプロジェクトを閉じ、「OKC」で返す（serve が .prproj に字幕のスタイルを書き込み、
 * パネルが meOpenProject で開き直す。開いたままだと、書き込んだものを Premiere の保存が上書きするため）
 */
function meMakeProject(projectPath, xmlPath, srtPath, sequenceName, overlayPath, heading, closePaths, closeAfter) {
    try {
        var closed = meCloseProjects(closePaths);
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
        if (srtPath && new File(srtPath).exists) {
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
        }

        if (overlayPath) {
            if (new File(overlayPath).exists) {
                proj.save(); // 型の読み込みで失敗しても、字幕まで入ったプロジェクトは残す
                try {
                    note += meAddOverlay(proj, seq, overlayPath);
                } catch (oe) {
                    note += "（画面の文字の型を重ねられませんでした: " + oe.toString() + "）";
                }
            } else {
                note += "（画面の文字の型が見つかりません: " + overlayPath + "）";
            }
            if (heading) {
                note += "（見出し1行目は「" + heading + "」に直してください）";
            }
        }

        proj.openSequence(seq.sequenceID);
        proj.save();
        if (closed) {
            note += "（開いていた前の版のプロジェクトを " + closed + " 個閉じました）";
        }
        if (closeAfter === "1") {
            try {
                proj.closeDocument(0, 0); // 保存は済んでいる。確かめない
                return "OKC\tプロジェクトを作りました: " + projFile.name + note;
            } catch (ce) {
                note += "（字幕のスタイルを書き込むためにプロジェクトを閉じられませんでした）";
            }
        }
        return "OK\tプロジェクトを作りました: " + projFile.name + note;
    } catch (e) {
        return "ERR\t" + e.toString() + (e.line ? "（host.jsx " + e.line + " 行目）" : "");
    }
}

/* プロジェクトを開く（字幕のスタイルを書き込んだ後に開き直す） */
function meOpenProject(projectPath) {
    try {
        var f = new File(projectPath);
        if (!f.exists) {
            return "ERR\tプロジェクトが見つかりません: " + projectPath;
        }
        if (!meFindProject(projectPath)) {
            app.openDocument(f.fsName, true, true, true);
        }
        return "OK\t" + f.name;
    } catch (e) {
        return "ERR\t" + e.toString();
    }
}

/* パネルが読み込めているかの確認用 */
function mePing() {
    return "OK\t" + app.version;
}
