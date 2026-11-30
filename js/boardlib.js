/* ===== 発車標ライブラリ (board-config / board-led / シミュレータ共通) =====
 * 単位: 横16ドット=1桁 / 縦16ドット=1段
 * 画像は {w,h,d:Uint8ClampedArray(RGB)} 形式。黒(0,0,0)=消灯。
 */
(function (root) {
    "use strict";
    const BL = {};
    const T = 16;
    BL.UNIT = T;

    /* ---------- ビットマップ基本 ---------- */
    BL.createBitmap = (w, h) => ({ w, h, d: new Uint8ClampedArray(w * h * 3) });

    BL.blit = function (dst, src, x0, y0) {
        if (!src) return;
        for (let y = 0; y < src.h; y++) {
            const ty = y + y0;
            if (ty < 0 || ty >= dst.h) continue;
            for (let x = 0; x < src.w; x++) {
                const tx = x + x0;
                if (tx < 0 || tx >= dst.w) continue;
                const i = (y * src.w + x) * 3;
                if (src.d[i] | src.d[i + 1] | src.d[i + 2]) {
                    const o = (ty * dst.w + tx) * 3;
                    dst.d[o] = src.d[i]; dst.d[o + 1] = src.d[i + 1]; dst.d[o + 2] = src.d[i + 2];
                }
            }
        }
    };

    BL.hexToRgb = function (hex, fallback) {
        const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || "").trim());
        if (!m) return fallback || [255, 255, 255];
        const v = parseInt(m[1], 16);
        return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
    };

    function bitsToBitmap(bits, w, h, rgb) {
        const bm = BL.createBitmap(w, h);
        for (let i = 0; i < w * h; i++) {
            if (bits[i]) { bm.d[i * 3] = rgb[0]; bm.d[i * 3 + 1] = rgb[1]; bm.d[i * 3 + 2] = rgb[2]; }
        }
        return bm;
    }

    /* ---------- 文字 ---------- */
    // fonts = { kanji: font_E233.json, ascii: ascii8x16.json }
    // E233フォントに無い濁点・半濁点つきのかな(デ・ギ など)は、元のかなを少し縮めて右上に点を足して作る
    const MARKS = { "\u3099": [".#.#", ".#.#", "#.#."], "\u309a": [".##.", "#..#", "#..#", ".##."] };
    function composeKana(ch, fonts) {
        const d = ch.normalize("NFD");
        if (d.length !== 2 || !MARKS[d[1]]) return null;
        const base = fonts.kanji && fonts.kanji[d[0]];
        if (!base || base.length !== 256) return null;
        const bits = new Array(256).fill(0), W = 13, H = 14;
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
            const sx0 = Math.floor(x * 16 / W), sx1 = Math.max(sx0 + 1, Math.ceil((x + 1) * 16 / W)), sy0 = Math.floor(y * 16 / H), sy1 = Math.max(sy0 + 1, Math.ceil((y + 1) * 16 / H));
            let on = 0;
            for (let sy = sy0; sy < sy1 && sy < 16 && !on; sy++) for (let sx = sx0; sx < sx1 && sx < 16; sx++) if (base[sy * 16 + sx]) { on = 1; break; }
            bits[(y + 2) * 16 + x] = on;
        }
        MARKS[d[1]].forEach((row, y) => { for (let x = 0; x < row.length; x++) if (row[x] === "#") bits[y * 16 + 12 + x] = 1; });
        return bits;
    }

    // strict=true のときは代用の字形を使わない(「フォントに無い文字」の判定用)
    BL.glyphFor = function (ch, fonts, strict) {
        const code = ch.codePointAt(0);
        if (code < 0x80) {
            const a = fonts.ascii && fonts.ascii.glyphs && fonts.ascii.glyphs[ch];
            if (a) return { w: 8, bits: a };
        }
        const k = fonts.kanji && fonts.kanji[ch];
        if (k && k.length === 256) return { w: 16, bits: k };
        if (code >= 0xff01 && code <= 0xff5e) { // 全角英数 → 半角グリフ
            const half = String.fromCharCode(code - 0xfee0);
            const a = fonts.ascii && fonts.ascii.glyphs && fonts.ascii.glyphs[half];
            if (a) return { w: 8, bits: a };
        }
        if (ch === "\u3000") return { w: 16, bits: new Array(256).fill(0), blank: true };
        const comp = composeKana(ch, fonts);
        if (comp) return { w: 16, bits: comp, composed: true };
        // E233に無い漢字などは、この端末のゴシック体で16ドットに描いて代用する(ブラウザのみ)
        if (!strict && code >= 0x80 && typeof document !== "undefined" && BL.gothicFonts && fonts.ascii) {
            const g = BL.gothicFonts(fonts.ascii), bits = g && g.kanji[ch];
            if (bits && bits.length === 256) return { w: 16, bits, fallback: true };
        }
        return null;
    };

    function glyphColumns(g, tw) { // グリフを横tw列へ縮小(50%以上で点灯)
        const out = new Uint8Array(tw * T);
        for (let y = 0; y < T; y++) {
            for (let tx = 0; tx < tw; tx++) {
                const a = tx * g.w / tw, b = (tx + 1) * g.w / tw;
                let sum = 0, cnt = 0;
                for (let sx = Math.floor(a); sx < Math.ceil(b) && sx < g.w; sx++) {
                    const cover = Math.min(sx + 1, b) - Math.max(sx, a);
                    sum += g.bits[y * g.w + sx] * cover; cnt += cover;
                }
                out[y * tw + tx] = cnt > 0 && sum / cnt >= 0.5 ? 1 : 0;
            }
        }
        return out;
    }

    /* text を描く。widthDots 指定時は収まるよう横圧縮、null なら自然幅 */
    BL.textBitmap = function (text, widthDots, fonts, rgb, opts) {
        opts = opts || {};
        const glyphs = [];
        let natural = 0;
        for (const ch of String(text == null ? "" : text)) {
            const g = BL.glyphFor(ch, fonts) || { w: ch.codePointAt(0) < 0x80 ? 8 : 16, bits: new Array(256).fill(0), blank: true, missing: true };
            glyphs.push({ g, ch }); natural += g.w;
        }
        const outW = widthDots == null ? Math.max(1, natural) : widthDots;
        const bm = BL.createBitmap(outW, T);
        if (!glyphs.length) return bm;
        const scale = natural > outW ? outW / natural : 1;
        const drawW = Math.round(natural * scale);
        let startX = 0;
        if (opts.align === "center") startX = Math.floor((outW - drawW) / 2);
        else if (opts.align === "right") startX = outW - drawW;
        let cum = 0;
        for (const { g } of glyphs) {
            const x0 = Math.round(cum * scale), x1 = Math.round((cum + g.w) * scale);
            const tw = Math.max(1, x1 - x0);
            const cols = scale === 1 ? null : glyphColumns(g, tw);
            for (let y = 0; y < T; y++) {
                for (let tx = 0; tx < (scale === 1 ? g.w : tw); tx++) {
                    const on = scale === 1 ? g.bits[y * g.w + tx] : cols[y * tw + tx];
                    const px = startX + x0 + tx;
                    if (on && px >= 0 && px < outW) {
                        const o = (y * outW + px) * 3;
                        bm.d[o] = rgb[0]; bm.d[o + 1] = rgb[1]; bm.d[o + 2] = rgb[2];
                    }
                }
            }
            cum += g.w;
        }
        return bm;
    };

    // フォントに無い文字(表示されず空白になる)を返す
    BL.missingChars = function (text, fonts) {
        const out = [];
        for (const ch of String(text || "")) if (!BL.glyphFor(ch, fonts, true) && !out.includes(ch)) out.push(ch);
        return out;
    };

    /* ---------- 時刻用の数字(ストローク方式。幅11/14/15などに合わせて生成) ---------- */
    const STROKES = {
        "0": [[[.15, 0], [.85, 0], [1, .15], [1, .85], [.85, 1], [.15, 1], [0, .85], [0, .15], [.15, 0]]],
        "1": [[[.15, .22], [.55, 0], [.55, 1]]],
        "2": [[[0, .15], [.15, 0], [.85, 0], [1, .15], [1, .38], [0, 1], [1, 1]]],
        "3": [[[0, .1], [.15, 0], [.85, 0], [1, .15], [1, .38], [.85, .5], [.3, .5]],
              [[.85, .5], [1, .62], [1, .85], [.85, 1], [.15, 1], [0, .9]]],
        "4": [[[.75, 1], [.75, 0], [0, .7], [1, .7]]],
        "5": [[[1, 0], [0, 0], [0, .45], [.8, .45], [1, .6], [1, .85], [.85, 1], [.15, 1], [0, .9]]],
        "6": [[[.9, .05], [.7, 0], [.25, 0], [0, .2], [0, .85], [.15, 1], [.85, 1], [1, .85], [1, .6], [.85, .45], [.15, .45], [0, .6]]],
        "7": [[[0, 0], [1, 0], [.35, 1]]],
        "8": [[[.15, 0], [.85, 0], [1, .12], [1, .38], [.85, .5], [.15, .5], [0, .38], [0, .12], [.15, 0]],
              [[.15, .5], [.85, .5], [1, .62], [1, .88], [.85, 1], [.15, 1], [0, .88], [0, .62], [.15, .5]]],
        "9": [[[1, .4], [.85, .55], [.15, .55], [0, .4], [0, .15], [.15, 0], [.85, 0], [1, .15], [1, .8], [.75, 1], [.3, 1], [.1, .95]]]
    };

    BL.digitBits = function (ch, w, h) {
        const bits = new Uint8Array(w * h);
        const strokes = STROKES[ch];
        if (!strokes) return bits;
        const th = 2;
        const put = (x, y) => {
            for (let dy = 0; dy < th; dy++) for (let dx = 0; dx < th; dx++) {
                const px = x + dx, py = y + dy;
                if (px >= 0 && px < w && py >= 0 && py < h) bits[py * w + px] = 1;
            }
        };
        for (const line of strokes) {
            for (let i = 0; i + 1 < line.length; i++) {
                let x0 = Math.round(line[i][0] * (w - th)), y0 = Math.round(line[i][1] * (h - th));
                const x1 = Math.round(line[i + 1][0] * (w - th)), y1 = Math.round(line[i + 1][1] * (h - th));
                const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
                const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
                let err = dx + dy;
                for (;;) {
                    put(x0, y0);
                    if (x0 === x1 && y0 === y1) break;
                    const e2 = 2 * err;
                    if (e2 >= dy) { err += dy; x0 += sx; }
                    if (e2 <= dx) { err += dx; y0 += sy; }
                }
            }
        }
        return bits;
    };

    BL.colonBits = function (w, h) {
        const bits = new Uint8Array(w * h);
        const s = w >= 5 ? 3 : 2, x0 = Math.floor((w - s) / 2);
        for (const y0 of [4, 10]) for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) bits[(y0 + y) * w + x0 + x] = 1;
        return bits;
    };

    // style "3": 22+4+22 / style "4": 30+5+29
    BL.TIME_STYLES = {
        "2": { hh: [7, 7], colon: 4, mm: [7, 7] },
        "3": { hh: [11, 11], colon: 4, mm: [11, 11] },
        "4": { hh: [15, 15], colon: 5, mm: [15, 14] }
    };
    BL.timeWidth = style => style === "4" ? 64 : style === "2" ? 32 : 48;
    BL.timeDigits = style => style === "4" ? 4 : style === "2" ? 2 : 3;
    const normStyle = v => (String(v) === "4" ? "4" : String(v) === "2" ? "2" : "3");

    BL.timeBitmap = function (h, m, style, rgb, leadingZero) {
        const st = BL.TIME_STYLES[style === "4" ? "4" : "3"];
        const width = st.hh[0] + st.hh[1] + st.colon + st.mm[0] + st.mm[1];
        const bm = BL.createBitmap(width, T);
        const hs = String(Math.max(0, Math.min(99, h | 0))).padStart(2, "0");
        const ms = String(Math.max(0, Math.min(59, m | 0))).padStart(2, "0");
        const parts = [
            [hs[0] === "0" && !leadingZero ? " " : hs[0], st.hh[0]], [hs[1], st.hh[1]], [":", st.colon],
            [ms[0], st.mm[0]], [ms[1], st.mm[1]]
        ];
        let x = 0;
        for (const [ch, w] of parts) {
            if (ch !== " ") BL.blit(bm, bitsToBitmap(ch === ":" ? BL.colonBits(w, T) : BL.digitBits(ch, w, T), w, T, rgb), x, 0);
            x += w;
        }
        return bm;
    };

    // 2桁(32ドット): fonts/clock16.json の字形を、字の部分だけ切り出して 7+7+4+7+7 ドットへ横圧縮して並べる
    // 細い線(1ドット幅)が消えないよう、元の複数列のどれかが点灯なら点灯にして横圧縮する
    function squeezeOr(g, tw) {
        const out = new Uint8Array(tw * T);
        for (let y = 0; y < T; y++) for (let tx = 0; tx < tw; tx++) {
            const a = Math.floor(tx * g.w / tw), b = Math.max(a + 1, Math.ceil((tx + 1) * g.w / tw));
            for (let sx = a; sx < b && sx < g.w; sx++) if (g.bits[y * g.w + sx]) { out[y * tw + tx] = 1; break; }
        }
        return out;
    }
    const clockCache = new Map();
    function clockGlyph(font, ch) {
        const key = ch + "|" + (font && font.width);
        if (clockCache.has(key)) return clockCache.get(key);
        let out = null;
        const rows = font && font.glyphs && font.glyphs[ch];
        if (rows) {
            const W = font.width, H = font.height, bits = new Uint8Array(W * H);
            for (let y = 0; y < H; y++) { const v = parseInt(String(rows[y]).padStart(W / 4, "0"), 16); for (let x = 0; x < W; x++) bits[y * W + x] = Math.floor(v / Math.pow(2, W - 1 - x)) % 2; }
            let x0 = W, x1 = -1;
            for (let x = 0; x < W; x++) for (let y = 0; y < H; y++) if (bits[y * W + x]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); }
            if (x1 >= x0) {
                const w = x1 - x0 + 1, g = { w, bits: new Uint8Array(w * T) };
                for (let y = 0; y < Math.min(H, T); y++) for (let x = 0; x < w; x++) g.bits[y * w + x] = bits[y * W + x0 + x];
                out = g;
            }
        }
        clockCache.set(key, out);
        return out;
    }
    BL.clockBitmap = function (h, m, rgb, fonts, leadingZero) {
        const st = BL.TIME_STYLES["2"], font = fonts && fonts.clock16;
        const hs = String(Math.max(0, Math.min(99, h | 0))).padStart(2, "0"), ms = String(Math.max(0, Math.min(59, m | 0))).padStart(2, "0");
        const parts = [[hs[0] === "0" && !leadingZero ? " " : hs[0], st.hh[0]], [hs[1], st.hh[1]], [":", st.colon], [ms[0], st.mm[0]], [ms[1], st.mm[1]]];
        const bm = BL.createBitmap(32, T);
        let x = 0;
        for (const [ch, w] of parts) {
            if (ch !== " ") {
                const g = clockGlyph(font, ch);
                if (g) {
                    const tw = ch === ":" ? Math.min(w, g.w) : w, cols = tw === g.w ? g.bits : squeezeOr(g, tw);
                    const ox = ch === ":" ? Math.floor((w - tw) / 2) : 0;
                    BL.blit(bm, bitsToBitmap(cols, tw, T, rgb), x + ox, 0);
                } else BL.blit(bm, bitsToBitmap(ch === ":" ? BL.colonBits(w, T) : BL.digitBits(ch, w, T), w, T, rgb), x, 0);
            }
            x += w;
        }
        return bm;
    };

    // 時刻: led.json の「時刻」(左2桁=時 / コロン / 右2桁=分 のPNG)があればそれを使い、無い部分は標準の数字で補う
    function genDigits(text, widths, rgb, blankFirst) {
        const bm = BL.createBitmap(widths.reduce((a, b) => a + b, 0), T);
        let x = 0;
        [...text].forEach((ch, i) => {
            if (!(blankFirst && i === 0)) BL.blit(bm, bitsToBitmap(BL.digitBits(ch, widths[i], T), widths[i], T, rgb), x, 0);
            x += widths[i];
        });
        return bm;
    }

    BL.timeBitmapFor = function (cfg, assets, h, m, rgb) {
        const style = normStyle(cfg.layout.timeStyle);
        if (style === "2") return BL.clockBitmap(h, m, rgb, assets && assets.fonts, cfg.layout.leadingZero);
        const st = BL.TIME_STYLES[style];
        const cat = assets && assets.led && assets.led.categories && assets.led.categories.find(c => c.id === "time");
        // timeStyle が付いた素材は同じ桁形式のときだけ使う(付いていない古い素材はどちらでも使う)
        const items = (cat && cat.items ? cat.items : []).filter(i => !i.timeStyle || String(i.timeStyle) === style);
        if (!items.length) return BL.timeBitmap(h, m, style, rgb, cfg.layout.leadingZero);
        const byRole = (role, name) => items.find(i => i.timeRole === role && i.view && i.view.normal && i.view.normal.ja && i.view.normal.ja.name === name);
        const hs = String(h).padStart(2, "0"), ms = String(m).padStart(2, "0"), noZero = !cfg.layout.leadingZero && h < 10;
        // ゼロ埋めしない設定のときは「9」のような名前の画像を優先し、無ければ「09」を使う
        const hi = (noZero && byRole("hour", String(h))) || byRole("hour", hs) || byRole("hour", String(h));
        const co = items.find(i => i.timeRole === "colon"), mi = byRole("minute", ms) || byRole("minute", String(m));
        const parts = [
            (hi && BL.itemBitmap(hi, "ja")) || genDigits(hs, st.hh, rgb, noZero),
            (co && BL.itemBitmap(co, "ja")) || bitsToBitmap(BL.colonBits(st.colon, T), st.colon, T, rgb),
            (mi && BL.itemBitmap(mi, "ja")) || genDigits(ms, st.mm, rgb, false)
        ];
        const out = BL.createBitmap(parts.reduce((a, p) => a + p.w, 0), T);
        let x = 0;
        for (const p of parts) { BL.blit(out, p, x, Math.floor((T - p.h) / 2)); x += p.w; }
        return out;
    };

    /* ---------- led.json 素材 ---------- */
    BL.findItem = function (led, category, key) {
        if (!led || !led.categories || key == null || key === "") return null;
        const cat = led.categories.find(c => c.id === category);
        if (!cat) return null;
        const items = cat.items || (cat.groups || []).flatMap(g => g.items);
        const k = String(key);
        return items.find(it => it.id === k || it.view?.normal?.ja?.name === k || it.view?.normal?.en?.name === k) || null;
    };

    // 指定言語の画像で、その言語側の名前が key と一致するものを探す
    // (日本語の画像は日本語名=ダイヤの「種別」「行先」など、英語の画像は英語名=「種別(英)」「行先(英)」と照合)
    BL.findItemLang = function (led, category, key, lang) {
        if (!led || !led.categories || key == null || key === "") return null;
        const cat = led.categories.find(c => c.id === category);
        if (!cat) return null;
        const items = cat.items || (cat.groups || []).flatMap(g => g.items);
        const k = String(key);
        return items.find(it => it.view?.normal?.[lang]?.name === k) || null;
    };

    BL.itemBitmap = function (item, lang) {
        if (!item) return null;
        item._bm = item._bm || {};
        if (item._bm[lang] !== undefined) return item._bm[lang];
        const v = item.view?.normal?.[lang];
        let bm = null;
        if (v && v.data && v.width > 0 && v.data.length >= v.width * v.height * 3) {
            bm = { w: v.width, h: v.height, d: Uint8ClampedArray.from(v.data) };
        }
        item._bm[lang] = bm;
        return bm;
    };

    function fitWidth(bm, widthDots, align) { // 素材を指定幅の枠へ(はみ出しは切る)
        const out = BL.createBitmap(widthDots, T);
        if (!bm) return out;
        let x0 = 0;
        if (align === "center") x0 = Math.floor((widthDots - bm.w) / 2);
        else if (align === "right") x0 = widthDots - bm.w;
        BL.blit(out, bm, x0, Math.floor((T - bm.h) / 2));
        return out;
    }

    /* ---------- 設定の既定値 ---------- */
    BL.defaultConfig = function () {
        return {
            format: "atos-board-config", version: 2, name: "発車標",
            layout: {
                cols: 12, rows: 2, timeStyle: "3", leadingZero: false,
                columns: [
                    { field: "type", digits: 2, align: "left" },
                    { field: "time", digits: 3, align: "left" },
                    { field: "dest", digits: 4, align: "left" },
                    { field: "cars", digits: 2, align: "left" },
                    { field: "platform", digits: 1, align: "center" }
                ]
            },
            colors: { type: "#ffffff", time: "#ffa500", dest: "#ffa500", cars: "#ffa500", platform: "#ffa500", info: "#ffa500", doors: "#ffa500", green: "#00ff00", first: "#ffa500", line: "#ffffff", trainName: "#ffffff", spare: "#ffa500", gou: "#ff0000", approach: "#ff3030", scroll: "#ffa500", ended: "#ffa500" },
            behavior: { advanceDelaySec: 6 },
            approach: { enabled: true, basis: "arrival", startSec: 15, blinkCount: 12, onMs: 900, offMs: 600, row: "last", blinkTrain: false, english: false, offShows: "blank", text: "まもなく　電車が参ります", textEn: "The train is approaching." },
            lang: { enabled: true, jaSec: 3, enSec: 3 },
            // 切り替え表示(路線名・列車名・案内・予備): 盤面の「左から startDigit 桁目から digits 桁分」を、その時間だけ別の表示に重ねる。
            // sequence は表示の順番(base=種別などの通常表示)。overlay の時間は日英別で、base の時間は「全体の日英切り替え時間 − overlay の時間の合計」になる
            overlays: {
                sequence: ["base", "line", "trainName", "info", "spare", "gou"],
                items: {
                    line: { enabled: false, startDigit: 1, digits: 3, jaSec: 1, enSec: 1 },
                    trainName: { enabled: false, startDigit: 1, digits: 3, jaSec: 1, enSec: 1 },
                    info: { enabled: false, startDigit: 1, digits: 3, jaSec: 1, enSec: 1 },
                    spare: { enabled: false, startDigit: 1, digits: 3, jaSec: 1, enSec: 1 },
                    gou: { enabled: false, startDigit: 1, digits: 2, jaSec: 1, enSec: 1 }   // 号数は横幅2桁固定
                }
            },
            // 在線位置表示: 路線・電車の絵と「発車の何秒前に出すか」は led.json の「在線位置」で決める。
            // 電車が動く時刻(各電車の secBefore)になったら holdSec 秒だけ優先表示し、その後は通常表示に戻る
            position: { enabled: false, holdSec: 15, row: "last", digits: 0 },
            scroll: {
                lane: "last", speed: 50, gapDots: 48, color: "#ffa500",
                // font: "e233" または "gothic"(MSゴシック。この端末にMSゴシックが無いと代わりのゴシック体を縮小して使う)
                guide: { enabled: false, intervalSec: 120, font: "e233" },   // 案内スクロール(intervalSec=0なら流しっぱなし)
                // 次停車駅: 到着(ダイヤの到着時刻。無ければ発車のdwellSec秒前)から delaySec 秒たったら流し始める。接近表示の開始までに終わる
                nextStops: { enabled: false, delaySec: 5, dwellSec: 30, loop: true, font: "e233", color: "" } // color: 空欄=スクロール共通の色
            },
            messages: { guide: [], ended: "本日の運転は終わりました", endedEn: "No more trains today.", nextStopsFormat: "{type}　{dest}行き。次の停車駅は{next}です。停車駅は、{stops}です。",
                nextStopsFormatNoStops: "{type}　{dest}行きです。", // 停車駅がダイヤに無い列車に使う(空欄にすると流さない)
                // 種別・行先ごとの次停車駅メッセージ: {type, dest, text}。空欄は「どれでも」。種別+行先 > 行先 > 種別 の順に優先。
                nextStopsRules: [] },
            timetable: []
        };
    };

    function merge(base, over) {
        if (Array.isArray(base) || typeof base !== "object" || base === null) return over === undefined ? base : over;
        const out = {};
        for (const k of Object.keys(base)) out[k] = merge(base[k], over ? over[k] : undefined);
        if (over) for (const k of Object.keys(over)) if (!(k in out)) out[k] = over[k];
        return out;
    }

    // 旧形式(scroll.enabled/sources・列pos・placement)を新形式へ
    BL.migrateConfig = function (cfg) {
        const c = JSON.parse(JSON.stringify(cfg || {}));
        const sc = c.scroll;
        if (sc && (sc.sources || "enabled" in sc) && !sc.guide && !sc.nextStops) {
            const src = sc.sources || [], on = sc.enabled !== false;
            sc.guide = { enabled: on && src.includes("guide"), intervalSec: 0 };
            sc.nextStops = { enabled: on && src.includes("nextStops"), dwellSec: 30, loop: true };
        }
        if (sc) { delete sc.sources; delete sc.enabled; }
        if (c.layout && c.layout.columns) c.layout.columns = c.layout.columns.filter(x => x && x.field !== "pos");
        if (c.position) { delete c.position.placement; delete c.position.secPerCell; }
        if (c.colors) delete c.colors.pos;
        if (c.colors && c.colors.gou === "#ffa500") delete c.colors.gou; // 旧版の初期値(橙)は、赤の初期値に置き換える
        if (c.lineName && !c.overlays) { // 旧: 路線名は種別の列に重ねていた
            const typeCol = (c.layout && c.layout.columns || []).find(x => x.field === "type");
            let start = 1;
            if (typeCol) { start = 1; for (const col of c.layout.columns) { if (col === typeCol) break; start += Math.max(1, col.digits | 0); } }
            c.overlays = { sequence: c.lineName.first === "line" ? ["line", "base", "trainName", "info", "spare"] : ["base", "line", "trainName", "info", "spare"],
                items: { line: { enabled: !!c.lineName.enabled, startDigit: start, digits: typeCol ? Math.max(1, typeCol.digits | 0) : 3, jaSec: c.lineName.jaSec, enSec: c.lineName.enSec } } };
        }
        delete c.lineName;
        return c;
    };

    // 切り替え表示の並び・位置を整える(足りない項目は補う)。ツールが古い設定を読んだときにも使う
    BL.fixOverlays = function (c) {
        const ids = ["line", "trainName", "info", "spare", "gou"], seen = [];
        for (const id of (c.overlays && c.overlays.sequence) || []) if ((id === "base" || ids.includes(id)) && !seen.includes(id)) seen.push(id);
        for (const id of ["base", ...ids]) if (!seen.includes(id)) seen.push(id);
        c.overlays.sequence = seen;
        for (const id of ids) { c.overlays.items[id] = Object.assign({ enabled: false, startDigit: 1, digits: id === "gou" ? 2 : 3, jaSec: 1, enSec: 1 }, c.overlays.items[id]); c.overlays.items[id].withPrev = !!c.overlays.items[id].withPrev; }
        return c;
    };

    BL.withDefaults = cfg => merge(BL.defaultConfig(), BL.migrateConfig(cfg));

    BL.normalizeConfig = function (cfg) {
        const c = BL.withDefaults(cfg);
        c.layout.cols = Math.max(4, Math.min(16, c.layout.cols | 0));
        c.layout.rows = Math.max(1, Math.min(4, c.layout.rows | 0));
        c.layout.timeStyle = normStyle(c.layout.timeStyle);
        c.position.digits = Math.max(0, Math.min(c.layout.cols, c.position.digits | 0)) || c.layout.cols;
        c.position.holdSec = Math.max(1, +c.position.holdSec || 15);
        c.layout.columns = (c.layout.columns || []).filter(col => col && col.field && col.enabled !== false && col.field !== "pos");
        for (const col of c.layout.columns) {
            if (col.field === "time") col.digits = BL.timeDigits(c.layout.timeStyle);
            col.digits = Math.max(1, col.digits | 0);
        }
        const ids = ["line", "trainName", "info", "spare", "gou"], seen = [];
        for (const id of c.overlays.sequence || []) if ((id === "base" || ids.includes(id)) && !seen.includes(id)) seen.push(id);
        for (const id of ["base", ...ids]) if (!seen.includes(id)) seen.push(id);
        c.overlays.sequence = seen;
        BL.fixOverlays(c);
        for (const id of ids) {
            const o = c.overlays.items[id];
            o.startDigit = Math.max(1, Math.min(c.layout.cols, o.startDigit | 0 || 1));
            o.digits = id === "gou" ? Math.min(2, c.layout.cols - o.startDigit + 1) : Math.max(1, Math.min(c.layout.cols - o.startDigit + 1, o.digits | 0 || 1));
        }
        c.timetable = (c.timetable || []).map(r => {
            const o = Object.assign({}, r, { sec: BL.parseTime(r.time) });
            o.arrSec = r.arr ? BL.parseTime(r.arr) : null;
            return o;
        }).filter(r => r.sec != null).sort((a, b) => a.sec - b.sec);
        return c;
    };

    BL.usedCols = cfg => cfg.layout.columns.reduce((s, c) => s + c.digits, 0);
    BL.boardSize = cfg => ({ w: cfg.layout.cols * T, h: cfg.layout.rows * T });

    BL.parseTime = function (s) {
        const m = /^\s*(\d{1,2})\s*[:：]\s*(\d{2})(?:\s*[:：]\s*(\d{2}))?\s*$/.exec(String(s || ""));
        if (!m) return null;
        const h = +m[1], mi = +m[2], se = m[3] ? +m[3] : 0;
        if (h > 29 || mi > 59 || se > 59) return null;
        return h * 3600 + mi * 60 + se;
    };
    // 秒数 → "HH:MM" または "HH:MM:SS"
    BL.formatTime = function (sec) {
        sec = Math.round(sec);
        const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), x = sec % 60, p2 = n => String(n).padStart(2, "0");
        return x ? `${p2(h)}:${p2(m)}:${p2(x)}` : `${p2(h)}:${p2(m)}`;
    };

    /* ---------- 時刻・状態 ---------- */
    // 4時前は前日の続き(24時超)として扱う
    BL.serviceSeconds = function (date) {
        let h = date.getHours();
        const sec = (h < 4 ? h + 24 : h) * 3600 + date.getMinutes() * 60 + date.getSeconds() + date.getMilliseconds() / 1000;
        return sec;
    };

    // assets を渡すと在線位置の優先表示(mode="position")も判定する。優先順位: 接近 > 在線位置 > スクロール > 通常
    // 到着時刻: ダイヤの「到着」があればそれ、無ければ発車の dwellSec 秒前
    BL.arrivalSec = function (cfg, t) {
        return t.arrSec != null ? t.arrSec : t.sec - Math.max(0, +cfg.scroll.nextStops.dwellSec || 0);
    };

    BL.computeState = function (cfg, nowSec, assets) {
        const delay = cfg.behavior.advanceDelaySec;
        const idx = cfg.timetable.findIndex(t => t.sec + delay > nowSec);
        const st = { nowSec, idx, trains: [], secToDep: null, mode: "normal", approachElapsedMs: 0, approachOn: false, approachIdx: [], posSprites: [] };
        if (idx < 0) { st.mode = "ended"; return st; }
        st.trains = cfg.timetable.slice(idx, idx + Math.max(cfg.layout.rows + 1, 3));
        st.secToDep = st.trains[0].sec - nowSec;
        st.posTrains = cfg.timetable.slice(idx, idx + 8); // 在線位置は、路線上にいる複数の列車を同時に出す
        const ap = cfg.approach;
        // 接近表示→到着→(スクロール)→発車。basis="arrival"なら到着の startSec 秒前から、"departure"なら発車の startSec 秒前から始める
        const refSec = t => ap.basis === "departure" ? t.sec : BL.arrivalSec(cfg, t);
        if (ap.enabled) {
            // 表示される各段の列車について接近中かを調べる(発車間隔が短いと2本以上が同時に接近中になる)
            const total = ap.blinkCount * (ap.onMs + ap.offMs), idxs = [];
            let el0 = null;
            st.trains.slice(0, cfg.layout.rows).forEach((t, i) => {
                const el = (ap.startSec - (refSec(t) - nowSec)) * 1000;
                if (el >= 0 && el < total) { idxs.push(i); if (el0 === null) el0 = el; }
            });
            if (idxs.length) {
                st.mode = "approach"; st.approachIdx = idxs; st.approachElapsedMs = el0;
                st.approachOn = (el0 % (ap.onMs + ap.offMs)) < ap.onMs;
                st.approachCycle = Math.floor(el0 / (ap.onMs + ap.offMs));
            }
        }
        if (st.mode === "normal" && assets) {
            const sps = BL.positionActive(cfg, assets, st);
            if (sps) { st.mode = "position"; st.posSprites = sps; }
        }
        return st;
    };

    /* ---------- 列の描画 ---------- */
    function colorOf(cfg, field, train) {
        const own = train && train.colors && train.colors[field];
        return BL.hexToRgb(own || cfg.colors[field], [255, 165, 0]);
    }

    function pickBitmap(assets, category, name, lang) {
        const it = BL.findItemLang(assets.led, category, name, lang);
        return it ? BL.itemBitmap(it, lang) : null;
    }

    // 画像の探し方: 日本語表示=日本語名がダイヤの値と同じ画像 / 英語表示=英語名がダイヤの(英)の値と同じ画像。
    // 無ければ文字から自動生成する
    const EN_SUFFIX = "（英）";
    BL.enKey = (jaText, enText) => enText || (jaText ? jaText + EN_SUFFIX : "");
    const isPlaceholderEn = t => !t || String(t).endsWith(EN_SUFFIX);
    function textField(cfg, assets, category, train, field, jaText, enText, lang, widthDots, align) {
        let bm = null;
        if (lang === "en") {
            bm = pickBitmap(assets, category, BL.enKey(jaText, enText), "en");
            if (!bm) { // 「日本語名の項目に英語画像が付いている」形(文字から作った素材)も使う
                bm = BL.itemBitmap(BL.findItem(assets.led, category, jaText), "en");
            }
            if (!bm && !isPlaceholderEn(enText)) // 「Tokyo」のように実際の英字が書かれていれば文字から作る
                return BL.textBitmap(enText, widthDots, assets.fonts, colorOf(cfg, field, train), { align });
            if (!bm) lang = "ja"; // 英語の素材が無ければ日本語の表示を使う
        }
        if (lang !== "en") {
            bm = pickBitmap(assets, category, jaText, "ja");
            if (!bm) bm = BL.itemBitmap(BL.findItem(assets.led, category, jaText), "ja");
        }
        if (bm) return fitWidth(bm, widthDots, align);
        return BL.textBitmap(jaText, widthDots, assets.fonts, colorOf(cfg, field, train), { align });
    }
    // 両数・番線: 言語の画像(英語は「名前（英）」)→無ければ日本語の画像
    function numberItem(assets, category, key, lang) {
        if (lang === "en") {
            const en = pickBitmap(assets, category, key + EN_SUFFIX, "en") || pickBitmap(assets, category, key, "en")
                || BL.itemBitmap(BL.findItem(assets.led, category, key), "en");
            if (en) return en;
        }
        return pickBitmap(assets, category, key, "ja") || BL.itemBitmap(BL.findItem(assets.led, category, key), "ja");
    }

    BL.renderColumn = function (cfg, assets, col, train, ctx) {
        const wd = col.digits * T, lang = ctx.lang, align = col.align || "left";
        if (!train) return BL.createBitmap(wd, T);
        switch (col.field) {
            case "type": return textField(cfg, assets, "type", train, "type", train.type, train.typeEn, lang, wd, align);
            case "dest": return textField(cfg, assets, "destination", train, "dest", train.dest, train.destEn, lang, wd, align);
            case "info": return textField(cfg, assets, "information", train, "info", lang === "en" && train.infoEn ? train.infoEn : (train.info || ""), train.infoEn, lang, wd, align);
            case "cars": {
                const key = String(train.cars || "");
                if (!key) return BL.createBitmap(wd, T);
                const bm = numberItem(assets, "cars", key, lang);
                if (bm) return fitWidth(bm, wd, align);
                return BL.textBitmap(key + (lang === "en" ? "cars" : "両"), wd, assets.fonts, colorOf(cfg, "cars", train), { align });
            }
            case "platform": {
                const key = String(train.platform || "");
                if (!key) return BL.createBitmap(wd, T);
                const bm = numberItem(assets, "platform", key, lang);
                if (bm) return fitWidth(bm, wd, align);
                const txt = col.digits <= 1 ? key : col.digits === 2 ? key + (lang === "en" ? "" : "番") : key + (lang === "en" ? "" : "番線");
                return BL.textBitmap(txt, wd, assets.fonts, colorOf(cfg, "platform", train), { align });
            }
            case "doors": {
                const key = String(train.doors || "");
                if (!key) return BL.createBitmap(wd, T);
                const bm = numberItem(assets, "doors", key, lang);
                if (bm) return fitWidth(bm, wd, align);
                const txt = /^\d+$/.test(key) ? key + (lang === "en" ? " doors" : "ドア") : key;
                return BL.textBitmap(txt, wd, assets.fonts, colorOf(cfg, "doors", train), { align });
            }
            case "green": return textField(cfg, assets, "green", train, "green", train.green || "", train.greenEn, lang, wd, align);
            case "first": return textField(cfg, assets, "first", train, "first", train.first || "", train.firstEn, lang, wd, align);
            case "time": {
                const h = Math.floor(train.sec / 3600), m = Math.floor((train.sec % 3600) / 60);
                return fitWidth(BL.timeBitmapFor(cfg, assets, h, m, colorOf(cfg, "time", train)), wd, "left");
            }
        }
        return BL.createBitmap(wd, T);
    };

    // 号数(横幅2桁=32ドット固定): 1桁は「全角数字(1〜9)＋号」、2桁は「数字(0〜9)×2＋号」、3桁は「数字(0〜9)×3＋号小」を並べる
    BL.gouItems = function (assets) {
        const cat = assets && assets.led && assets.led.categories && assets.led.categories.find(c => c.id === "gou");
        return cat && cat.items ? cat.items : [];
    };
    // 添付された「数字類」の画像(号数用)。led.json に号数の画像が無いときに、そのまま使う。各行はビット列(左端が最上位ビット)
    BL.GOU_BUILTIN = {"digit":{"0":{"w":8,"rows":[0,120,132,132,132,132,132,132,132,132,132,132,132,132,120,0]},"1":{"w":8,"rows":[0,16,48,80,16,16,16,16,16,16,16,16,16,16,124,0]},"2":{"w":8,"rows":[0,120,132,132,4,4,4,8,16,32,64,128,128,132,252,0]},"3":{"w":8,"rows":[0,120,132,4,4,4,8,48,8,4,4,4,4,132,120,0]},"4":{"w":8,"rows":[0,8,24,40,40,72,72,72,136,136,136,252,8,8,60,0]},"5":{"w":8,"rows":[0,252,128,128,128,128,184,196,132,4,4,4,4,132,120,0]},"6":{"w":8,"rows":[0,120,132,128,128,128,128,184,196,132,132,132,132,132,120,0]},"7":{"w":8,"rows":[0,252,132,132,4,8,8,16,16,16,16,16,16,16,16,0]},"8":{"w":8,"rows":[0,120,132,132,132,132,132,120,132,132,132,132,132,132,120,0]},"9":{"w":8,"rows":[0,120,132,132,132,132,132,132,140,116,4,4,4,132,120,0]}},"single":{"1":{"w":16,"rows":[0,256,768,1280,256,256,256,256,256,256,256,256,256,256,1984,0]},"2":{"w":16,"rows":[0,1984,2080,4112,4112,16,32,64,384,512,1024,2048,4096,4112,8176,0]},"3":{"w":16,"rows":[0,1984,2080,4112,16,16,32,448,32,16,16,16,4112,2080,1984,0]},"4":{"w":16,"rows":[0,64,192,320,320,576,576,1088,2112,2112,4160,8184,64,64,496,0]},"5":{"w":16,"rows":[0,8176,4096,4096,4096,4096,6080,6176,4112,16,16,16,4112,2080,1984,0]},"6":{"w":16,"rows":[0,1984,2080,4112,4096,4096,6080,6176,4112,4112,4112,4112,4112,2080,1984,0]},"7":{"w":16,"rows":[0,8176,4112,4112,4128,32,64,64,128,128,128,256,256,256,256,0]},"8":{"w":16,"rows":[0,1984,2080,4112,4112,4112,2080,1984,2080,4112,4112,4112,4112,2080,1984,0]},"9":{"w":16,"rows":[0,1984,2080,4112,4112,4112,4112,4112,2096,2000,16,16,4112,2080,1984,0]}},"suffix":{"w":16,"rows":[0,8176,4112,4112,4112,8176,0,65534,1024,1024,4080,4112,16,16,32,448]},"suffixSmall":{"w":7,"rows":[0,62,34,34,62,0,127,16,28,2,2,2,2,34,28,0]}};

    function gouBuiltin(role, val, rgb) {
        const t = BL.GOU_BUILTIN[role], e = role === "digit" || role === "single" ? t && t[String(val)] : t;
        if (!e) return null;
        const bm = BL.createBitmap(e.w, T);
        for (let y = 0; y < T; y++) for (let x = 0; x < e.w; x++) if ((e.rows[y] >> (e.w - 1 - x)) & 1) { const o = (y * e.w + x) * 3; bm.d[o] = rgb[0]; bm.d[o + 1] = rgb[1]; bm.d[o + 2] = rgb[2]; }
        return bm;
    }

    // lang="en" のときは「号」「号小」を出さず、数字だけを並べる
    BL.gouBitmap = function (assets, value, rgb, lang) {
        const digits = String(value == null ? "" : value).replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/\D/g, "").slice(0, 3);
        const out = BL.createBitmap(32, T);
        if (!digits) return out;
        const items = BL.gouItems(assets), fonts = assets.fonts;
        const img = (role, val, fallback) => {
            const it = items.find(i => i.gouRole === role && (val == null || i.gouValue === val));
            return (it && BL.itemBitmap(it, "ja")) || gouBuiltin(role, val, rgb) || fallback();
        };
        const gen = (text, w) => BL.textBitmap(text, w, fonts, rgb, { align: "center" });
        const d = [...digits].map(Number);
        const en = lang === "en";
        const parts = d.length === 1 ? [img("single", d[0], () => gen(String(d[0]), 16))].concat(en ? [] : [img("suffix", null, () => gen("号", 16))])
            : d.length === 2 ? [img("digit", d[0], () => gen(String(d[0]), 8)), img("digit", d[1], () => gen(String(d[1]), 8))].concat(en ? [] : [img("suffix", null, () => gen("号", 16))])
            : [img("digit", d[0], () => gen(String(d[0]), 8)), img("digit", d[1], () => gen(String(d[1]), 8)), img("digit", d[2], () => gen(String(d[2]), 8))].concat(en ? [] : [img("suffixSmall", null, () => gen("号", 7))]);
        let x = 0;
        for (const p of parts) { BL.blit(out, p, x, 0); x += p.w; }
        // 号数の色は1色に統一する(画像の色にかかわらず、設定の「号数」の色。初期値は赤)
        for (let i = 0; i < out.d.length; i += 3) if (out.d[i] | out.d[i + 1] | out.d[i + 2]) { out.d[i] = rgb[0]; out.d[i + 1] = rgb[1]; out.d[i + 2] = rgb[2]; }
        return out;
    };

    // 文字で出す項目のうち、桁数に入りきらず潰れて読めなくなるもの(素材の画像がある場合は対象外)を調べる
    BL.squeezeReport = function (cfg, assets) {
        const FIELD = { type: ["種別", "type", t => t.type], dest: ["行先", "destination", t => t.dest], green: ["グリーン", "green", t => t.green],
            first: ["始発", "first", t => t.first], info: ["案内", "information", t => t.info], doors: ["ドア数", "doors", t => /^\d+$/.test(t.doors || "") ? t.doors + "ドア" : t.doors || ""] };
        const out = [], seen = new Set();
        for (const col of cfg.layout.columns) {
            const f = FIELD[col.field]; if (!f) continue;
            for (const t of cfg.timetable) {
                const txt = String(f[2](t) || ""); if (!txt || seen.has(col.field + "|" + txt)) continue;
                seen.add(col.field + "|" + txt);
                if (BL.itemBitmap(BL.findItem(assets.led, f[1], txt), "ja")) continue;
                let w = 0; for (const ch of txt) { const g = BL.glyphFor(ch, assets.fonts); w += g ? g.w : 16; }
                if (w > col.digits * T * 1.35) out.push({ field: f[0], text: txt, digits: col.digits, need: Math.ceil(w / T) });
            }
        }
        return out;
    };

    // 切り替え表示の定義: 見出し・ダイヤの項目名・素材カテゴリ・色キー
    BL.OVERLAYS = {
        line: { label: "路線名", key: "line", enKey: "lineEn", category: "line", color: "line" },
        trainName: { label: "列車名", key: "trainName", enKey: "trainNameEn", category: "trainName", color: "trainName" },
        info: { label: "案内", key: "info", enKey: "infoEn", category: "information", color: "info" },
        spare: { label: "予備", key: "spare", enKey: "spareEn", category: "spare", color: "spare" },
        gou: { label: "号数", key: "gou", enKey: "gou", category: "gou", color: "gou" }
    };

    BL.renderRow = function (cfg, assets, train, ctx) {
        const W = cfg.layout.cols * T, row = BL.createBitmap(W, T);
        let x = 0;
        for (const col of cfg.layout.columns) {
            BL.blit(row, BL.renderColumn(cfg, assets, col, train, ctx), x, 0);
            x += col.digits * T;
        }
        // 切り替え表示の時間なら、指定の位置(左から何桁目から何桁分)をその表示で置き換える。
        // typeShow は "line" のほか、同時に出す "line+trainName" のように「+」でつなげて複数を指定できる
        for (const id of String(ctx.typeShow || "").split("+")) {
            const def = BL.OVERLAYS[id], item = def && cfg.overlays.items[id];
            if (!(def && item && item.enabled && train && train[def.key])) continue;
            const x0 = (item.startDigit - 1) * T, w = item.digits * T;
            for (let y = 0; y < T; y++) for (let xx = x0; xx < Math.min(W, x0 + w); xx++) { const o = (y * W + xx) * 3; row.d[o] = row.d[o + 1] = row.d[o + 2] = 0; }
            const bm = id === "gou" ? BL.gouBitmap(assets, train.gou, colorOf(cfg, "gou", train), ctx.lang) : textField(cfg, assets, def.category, train, def.color, train[def.key], train[def.enKey], ctx.lang, w, "left");
            BL.blit(row, bm, x0, 0);
        }
        return row;
    };

    /* ---------- 段の割り当て ---------- */
    // スクロールは「最後の段(laneで指定)」を一時的に借りて流す。流していない間は通常の列車表示に戻る
    BL.laneRow = function (cfg) {
        const rows = cfg.layout.rows, v = cfg.scroll.lane;
        return (v === "last" || v < 0 || v == null) ? rows - 1 : Math.min(rows - 1, v | 0);
    };
    BL.scrollWanted = cfg => cfg.layout.rows >= 2 && !!(cfg.scroll.guide.enabled || cfg.scroll.nextStops.enabled);
    BL.trainRows = function (cfg, scrollOn) {
        const lane = BL.laneRow(cfg), out = [];
        for (let r = 0; r < cfg.layout.rows; r++) if (!(scrollOn && r === lane)) out.push(r);
        return out;
    };

    /* ---------- 在線位置(led.jsonの路線+橙の電車を組み合わせる) ---------- */
    BL.positionKit = function (led) {
        const cat = led && led.categories && led.categories.find(c => c.id === "position");
        if (!cat) return null;
        const items = cat.items || [];
        const base = items.find(i => i.id === "pos_base") || null;
        const sprites = items.filter(i => i !== base && typeof i.secBefore === "number");
        return base || sprites.length ? { base, sprites } : null;
    };

    // led.json に在線位置データが無ければ、既定のものを幅に合わせて自動生成(幅ごとに1回だけ)
    const autoKits = new Map();
    function kitFor(assets, wd) {
        const real = BL.positionKit(assets && assets.led);
        if (real) return real;
        if (!autoKits.has(wd)) {
            const items = BL.makePositionKit({ digits: Math.max(1, Math.round(wd / T)) });
            autoKits.set(wd, { base: items[0], sprites: items.slice(1) });
        }
        return autoKits.get(wd);
    }

    // 発車まで secToDep 秒のとき出す電車(secBefore が secToDep 以上で最小のもの)
    BL.pickPosition = function (kit, secToDep) {
        if (!kit || secToDep == null) return null;
        const cand = kit.sprites.filter(sp => sp.secBefore >= secToDep);
        return cand.length ? cand.reduce((a, b) => a.secBefore <= b.secBefore ? a : b) : null;
    };

    // 時刻 nowSec に路線上にいる列車(発車が近い順に最大8本)ごとの電車の絵。
    // 同じ位置(同じ絵)に2本以上いるときは、後ろの列車を1つ手前(遠い側)の絵へずらして並べる
    BL.positionSpritesAt = function (cfg, assets, nowSec, trains) {
        const kit = kitFor(assets, cfg.position.digits * T), out = [];
        const sorted = kit.sprites.slice().sort((a, b) => b.secBefore - a.secBefore); // 先頭が一番遠い位置
        const used = new Set();
        for (const t of trains || []) {
            const sec = t.sec - nowSec;
            if (sec <= 0) continue;
            let idx = sorted.indexOf(BL.pickPosition(kit, sec));
            if (idx < 0) continue;
            while (idx >= 0 && used.has(idx)) idx--;   // 前の列車がいる位置なら、1つ手前へ
            if (idx < 0) continue;                      // これ以上手前の絵が無ければ出さない
            used.add(idx); out.push(sorted[idx]);
        }
        return out;
    };

    // 「電車が動いた」瞬間(どれかの列車が、絵の secBefore に達した時)から holdSec 秒の間だけ、路線上の全ての列車を返す
    BL.positionActive = function (cfg, assets, st) {
        if (!cfg.position.enabled || !st.posTrains || !st.posTrains.length) return null;
        const kit = kitFor(assets, cfg.position.digits * T);
        if (!kit.sprites.length) return null;
        let moved = false;
        for (const t of st.posTrains) {
            const sec = t.sec - st.nowSec;
            if (sec <= 0) continue;
            for (const sp of kit.sprites) { const el = sp.secBefore - sec; if (el >= 0 && el < cfg.position.holdSec) moved = true; }
        }
        if (!moved) return null;
        const sprites = BL.positionSpritesAt(cfg, assets, st.nowSec, st.posTrains);
        return sprites.length ? sprites : null;
    };

    // sprites: 出す電車の絵の配列(省略時は secToDep の1本だけ)
    BL.renderPositionBar = function (assets, wd, secToDep, sprites) {
        const bm = BL.createBitmap(wd, T), kit = kitFor(assets, wd);
        if (kit.base) {
            const b = BL.itemBitmap(kit.base, "ja");
            if (b) BL.blit(bm, b, kit.base.x | 0, kit.base.y | 0);
        }
        const list = Array.isArray(sprites) ? sprites : [sprites || BL.pickPosition(kit, secToDep)];
        for (const sp of list) {
            if (!sp) continue;
            const b = BL.itemBitmap(sp, "ja");
            if (b) BL.blit(bm, b, sp.x | 0, sp.y | 0);
        }
        return bm;
    };

    /* 在線位置の素材(路線+各位置の電車)を作る。戻り値は led.json の items 配列 */
    BL.makePositionKit = function (opts) {
        const o = Object.assign({ digits: 12, stations: 4, positions: 6, stepSec: 60,
            lineColor: "#00ff00", homeColor: "#ff0000", trainColor: "#ffa500" }, opts || {});
        const W = Math.max(2, o.digits | 0) * T, S = Math.max(2, o.stations | 0), P = Math.max(1, o.positions | 0);
        const line = BL.hexToRgb(o.lineColor), home = BL.hexToRgb(o.homeColor), trainRgb = BL.hexToRgb(o.trainColor);
        const base = BL.createBitmap(W, T);
        const put = (bm, x, y, rgb) => {
            if (x < 0 || y < 0 || x >= bm.w || y >= bm.h) return;
            const i = (y * bm.w + x) * 3; bm.d[i] = rgb[0]; bm.d[i + 1] = rgb[1]; bm.d[i + 2] = rgb[2];
        };
        const lineY = 12, boxW = 7, boxTop = 10, boxBottom = 14;
        for (let x = 0; x < W; x++) put(base, x, lineY, line);
        for (let k = 0; k < S; k++) {
            const x0 = Math.round(1 + k * ((W - boxW - 1) - 1) / (S - 1)), last = k === S - 1;
            for (let y = boxTop; y <= boxBottom; y++) for (let x = 0; x < boxW; x++) {
                const edge = x === 0 || x === boxW - 1 || y === boxTop || y === boxBottom;
                if (last) put(base, x0 + x, y, home);
                else if (edge) put(base, x0 + x, y, line);
                else put(base, x0 + x, y, [0, 0, 0]);
            }
            if (last) { // 自駅の赤い目印(下向き三角)
                const cx = x0 + 3;
                for (let d = 0; d < 3; d++) for (let x = cx - (2 - d); x <= cx + (2 - d); x++) put(base, x, 5 + d, home);
            }
        }
        const art = ["..#####..", "#########", "#.#.#.#.#", "#########", "#########", ".##...##."];
        const sw = 9, sh = art.length, spriteTop = 6;
        const spriteBitmap = () => {
            const bm = BL.createBitmap(sw, sh);
            art.forEach((row, y) => [...row].forEach((c, x) => { if (c === "#") put(bm, x, y, trainRgb); }));
            return bm;
        };
        const toView = (bm, name) => ({ name, width: bm.w, height: bm.h, data: Array.from(bm.d) });
        const items = [{ id: "pos_base", x: 0, y: 0, view: { normal: { ja: toView(base, "線路") } } }];
        const xmin = 0, xmax = (W - boxW - 1) - sw - 1;
        for (let i = 0; i < P; i++) {
            const sec = (P - i) * o.stepSec, x = P === 1 ? xmax : Math.round(xmin + i * (xmax - xmin) / (P - 1));
            const label = `${Math.round(sec / 6) / 10}分前`;
            items.push({ id: "pos_" + String(i + 1).padStart(2, "0"), secBefore: sec, x, y: spriteTop,
                view: { normal: { ja: toView(spriteBitmap(), label) } } });
        }
        return items;
    };

    function specialBitmap(cfg, assets, key, lang, text, textEn, colorKey, W) {
        let bm = null;
        if (lang === "en") bm = pickBitmap(assets, "special", key + EN_SUFFIX, "en") || BL.itemBitmap(BL.findItem(assets.led, "special", key), "en");
        if (!bm) bm = pickBitmap(assets, "special", key, "ja") || BL.itemBitmap(BL.findItem(assets.led, "special", key), "ja");
        if (bm) return fitWidth(bm, W, "center");
        return BL.textBitmap(lang === "en" && textEn ? textEn : text, W, assets.fonts, BL.hexToRgb(cfg.colors[colorKey], [255, 48, 48]), { align: "center" });
    }

    /* 1シーン分(静止画)を作る。ctx: {lang, state, approachShown(bool), scrollOn(bool)} */
    BL.buildScene = function (cfg, assets, ctx) {
        const { w, h } = BL.boardSize(cfg), bm = BL.createBitmap(w, h);
        const st = ctx.state, rows = BL.trainRows(cfg, !!ctx.scrollOn);
        if (st.mode === "ended") {
            BL.blit(bm, specialBitmap(cfg, assets, "ended", ctx.lang, cfg.messages.ended, cfg.messages.endedEn, "ended", w), 0, 0);
            return bm;
        }
        const pick = v => (v === "last" || v < 0 || v == null) ? rows.length - 1 : Math.min(rows.length - 1, v | 0);
        const apIdx = pick(cfg.approach.row);
        const posIdx = pick(cfg.position.row);
        const apList = st.mode === "approach" ? (st.approachIdx && st.approachIdx.length ? st.approachIdx : [0]) : [];
        // 接近メッセージを出す段に、接近中の列車がいるときはメッセージで隠さない(2本同時に接近中のとき)
        const useMessage = st.mode === "approach" && !apList.includes(apIdx);
        const apBm = useMessage && ctx.approachShown ? specialBitmap(cfg, assets, "approach", ctx.lang, cfg.approach.text, cfg.approach.textEn, "approach", w) : null;
        const rctx = { lang: ctx.lang, typeShow: ctx.typeShow || "type" };
        rows.forEach((r, i) => {
            let rowBm;
            if (useMessage && i === apIdx) {
                if (apBm) rowBm = apBm;
                else rowBm = cfg.approach.offShows !== "train" ? BL.createBitmap(w, T) : BL.renderRow(cfg, assets, st.trains[i], Object.assign({ rowIndex: i }, rctx)); // 消灯中は黒
            }
            else if (st.mode === "position" && i === posIdx) rowBm = BL.renderPositionBar(assets, cfg.position.digits * T, st.secToDep, st.posSprites);
            else if (st.mode === "approach" && !ctx.approachShown && apList.includes(i) && (!useMessage || (i === 0 && cfg.approach.blinkTrain))) rowBm = BL.createBitmap(w, T); // 接近中の列車の段を点滅
            else rowBm = BL.renderRow(cfg, assets, st.trains[i], Object.assign({ rowIndex: i }, rctx));
            BL.blit(bm, rowBm, 0, r * T);
        });
        return bm;
    };

    /* 英語シーンを作る意味があるか(先頭2本のどれかに英語表記がある) */
    BL.hasEnglish = function (cfg, assets, st) {
        const has = (cat, ja, en) => !!(pickBitmap(assets, cat, BL.enKey(ja, en), "en") || BL.itemBitmap(BL.findItem(assets.led, cat, ja), "en") || (en && !isPlaceholderEn(en)));
        return st.trains.slice(0, cfg.layout.rows).some(t => has("type", t.type, t.typeEn) || has("destination", t.dest, t.destEn));
    };

    // 通常表示の切り替え順を作る。例(種別が先): 日本語種別 → 日本語路線名 → 英語種別 → 英語路線名
    // 路線名の時間は日英別。種別の時間は「全体の日英切り替え時間 − 路線名の時間」
    BL.displaySchedule = function (cfg, assets, st) {
        const L = cfg.lang, OV = cfg.overlays;
        const useEn = !!L.enabled && BL.hasEnglish(cfg, assets, st);
        const rows = st.trains.slice(0, cfg.layout.rows);
        // 使う切り替え表示: 有効で、表示中のどれかの列車にその項目が入っているもの
        const active = id => id !== "base" && OV.items[id] && OV.items[id].enabled && rows.some(t => t[BL.OVERLAYS[id].key]);
        // 順番の並びを「同時に出す組」にまとめる(withPrev=前の項目と同時。通常の表示と同時にもできる)
        const groups = [];
        for (const id of OV.sequence) {
            if (id === "base") { groups.push({ base: true, ids: [] }); continue; }
            if (!active(id)) continue;
            if (OV.items[id].withPrev && groups.length) groups[groups.length - 1].ids.push(id);
            else groups.push({ base: false, ids: [id] });
        }
        if (!groups.some(g => g.base)) groups.unshift({ base: true, ids: [] });
        const per = lang => {
            const total = Math.max(0.2, +(lang === "ja" ? L.jaSec : L.enSec) || 3) * 1000;
            const sec = id => Math.max(0, +(lang === "ja" ? OV.items[id].jaSec : OV.items[id].enSec) || 0) * 1000;
            const ms = groups.map(g => g.base ? 0 : Math.max(0, ...g.ids.map(sec)));
            const used = ms.reduce((a, b) => a + b, 0), k = used > total ? total / used : 1; // 合計が全体を超えたら比例して縮める
            const out = [];
            groups.forEach((g, i) => {
                const t = g.base ? Math.max(0, total - Math.min(used, total)) : ms[i] * k;
                if (t > 0) out.push({ lang, show: g.ids.join("+") || "type", ms: t });
            });
            return out.length ? out : [{ lang, show: "type", ms: total }];
        };
        const out = per("ja");
        if (useEn) out.push(...per("en"));
        return out;
    };

    BL.schedulePick = function (schedule, ms) {
        const total = schedule.reduce((a, p) => a + p.ms, 0);
        if (schedule.length <= 1 || total <= 0) return schedule[0];
        let t = ((ms % total) + total) % total;
        for (const p of schedule) { if (t < p.ms) return p; t -= p.ms; }
        return schedule[0];
    };

    // 接近表示中に出す言語(英語切り替えONなら点灯ごとに日本語/英語を交互に)
    BL.approachLang = (cfg, st) => cfg.approach.english && st.mode === "approach" && (st.approachCycle || 0) % 2 === 1 ? "en" : "ja";



    // E233フォント(256ビット/字)を base64 に詰めた形から復元(単体HTMLに埋め込む用)
    BL.unpackKanji = function (packed) {
        const out = {};
        for (const ch of Object.keys(packed)) {
            const bin = atob(packed[ch]), a = new Array(256);
            for (let i = 0; i < 256; i++) a[i] = (bin.charCodeAt(i >> 3) >> (7 - (i & 7))) & 1;
            out[ch] = a;
        }
        return out;
    };

    /* ---------- スクロール(案内 / 駅到着後の次停車駅) ---------- */
    const scrollCache = new Map();

    /* MSゴシック(16ドット)の字形。このPC/端末の "MS Gothic" をcanvasで描いてドット化する。
       無い端末では代わりのゴシック体を4倍で描いて縮小する(細い線が残りやすい)。ブラウザ専用。 */
    const gothicCache = new Map();
    BL.gothicFonts = function (asciiFont) {
        if (typeof document === "undefined") return null;
        if (gothicCache.has(asciiFont)) return gothicCache.get(asciiFont);
        const stack = '"MS Gothic","ＭＳ ゴシック","MS PGothic","ＭＳ Ｐゴシック",sans-serif';
        const cv = document.createElement("canvas");
        const probe = fam => { const c = document.createElement("canvas"); c.width = c.height = 32; const x = c.getContext("2d"); x.font = "32px " + fam; x.fillText("鬱", 0, 26); x.fillText("ABab", 0, 12); return c.toDataURL(); };
        const real = probe('"MS Gothic","ＭＳ ゴシック",sans-serif') !== probe("sans-serif");
        const k = real ? 1 : 4;
        const raster = (ch, w) => {
            cv.width = w * k; cv.height = 16 * k;
            const c = cv.getContext("2d", { willReadFrequently: true });
            c.clearRect(0, 0, cv.width, cv.height);
            c.font = `${16 * k}px ${stack}`; c.textBaseline = "alphabetic"; c.fillStyle = "#000"; c.fillText(ch, 0, 14 * k);
            const d = c.getImageData(0, 0, cv.width, cv.height).data, bits = new Array(w * 16);
            let any = false;
            for (let y = 0; y < 16; y++) for (let x = 0; x < w; x++) {
                let on;
                if (k === 1) on = d[(y * w + x) * 4 + 3] >= 110;
                else { let sum = 0; for (let yy = 0; yy < k; yy++) for (let xx = 0; xx < k; xx++) sum += d[((y * k + yy) * w * k + x * k + xx) * 4 + 3]; on = sum / (255 * k * k) >= 0.34; }
                bits[y * w + x] = on ? 1 : 0; if (on) any = true;
            }
            return any ? bits : null;
        };
        const kc = {}, ac = {};
        const fonts = {
            real,
            kanji: new Proxy({}, { get: (t, ch) => typeof ch === "string" ? (ch in kc ? kc[ch] : (kc[ch] = raster(ch, 16))) : undefined }),
            ascii: { width: 8, height: 16, glyphs: new Proxy({}, { get: (t, ch) => {
                if (typeof ch !== "string" || ch.length !== 1) return undefined;
                if (!(ch in ac)) ac[ch] = raster(ch, 8) || (ch === " " ? new Array(128).fill(0) : ((asciiFont && asciiFont.glyphs && asciiFont.glyphs[ch]) || new Array(128).fill(0)));
                return ac[ch];
            } }) }
        };
        gothicCache.set(asciiFont, fonts);
        return fonts;
    };

    // texts: 文字列、または {text, color} の配列(文字ごとに色を変えられる)。fontKind: "e233" | "gothic"
    function scrollBitmap(cfg, assets, texts, fontKind) {
        const list = texts.map(t => typeof t === "string" ? { text: t, color: "" } : { text: t.text || "", color: t.color || "" });
        const key = fontKind + "|" + list.map(t => t.text + "@" + t.color).join("\n") + "|" + cfg.scroll.color + "|" + cfg.scroll.gapDots;
        if (scrollCache.has(key)) return scrollCache.get(key);
        const gap = cfg.scroll.gapDots;
        const fonts = fontKind === "gothic" ? (BL.gothicFonts(assets.fonts.ascii) || assets.fonts) : assets.fonts;
        const parts = list.map(t => BL.textBitmap(t.text, null, fonts, BL.hexToRgb(t.color || cfg.scroll.color, [255, 165, 0])));
        // 複数の文は空白を空けずに全部つなげる。gapDots は流れ終わって繰り返すときの末尾の空きだけに使う
        const total = parts.reduce((sum, p) => sum + p.w, 0) + gap;
        const bm = BL.createBitmap(Math.max(1, total), T);
        let x = 0;
        for (const p of parts) { BL.blit(bm, p, x, 0); x += p.w; }
        if (scrollCache.size > 24) scrollCache.clear();
        scrollCache.set(key, bm);
        return bm;
    }
    BL.scrollBitmapFor = scrollBitmap; // ツールのプレビュー用

    // 次停車駅のメッセージと色。種別+行先 > 行先 > 種別 の順に規則を探し、無ければ既定の文面(停車駅が無い列車は専用の文面。それも空なら null)
    BL.nextStopsMessage = function (cfg, t) {
        const stops = t.stops || [];
        const fill = fmt => String(fmt || "").replace(/\{type\}/g, t.type || "").replace(/\{dest\}/g, t.dest || "")
            .replace(/\{line\}/g, t.line || "").replace(/\{next\}/g, stops[0] || "").replace(/\{stops\}/g, stops.join("、"));
        const base = cfg.scroll.nextStops.color || "";
        let best = null, bestScore = 0;
        for (const r of cfg.messages.nextStopsRules || []) {
            if (!r || !r.text) continue;
            if (r.type && r.type !== t.type) continue;
            if (r.dest && r.dest !== t.dest) continue;
            const score = (r.type ? 1 : 0) + (r.dest ? 2 : 0) + 0.01; // 種別+行先(3) > 行先(2) > 種別(1) > どれでも
            if (score > bestScore) { best = r; bestScore = score; }
        }
        if (best) return { text: fill(best.text), color: best.color || base };
        if (stops.length) return { text: fill(cfg.messages.nextStopsFormat), color: base };
        const alt = cfg.messages.nextStopsFormatNoStops;
        return alt ? { text: fill(alt), color: base } : null;
    };
    BL.nextStopsText = function (cfg, t) { const m = BL.nextStopsMessage(cfg, t); return m ? m.text : null; };

    // 次停車駅スクロールの時間帯(到着+delaySec 〜 発車+進段の遅れ)。接近表示が始まるとそちらが優先される
    BL.nextStopsWindow = function (cfg, t) {
        const ns = cfg.scroll.nextStops;
        const arr = BL.arrivalSec(cfg, t);
        const start = arr + Math.max(0, +ns.delaySec || 0);
        let end = t.sec; // 発車まで流す
        // 接近表示が発車基準(従来)のときだけ、接近表示の開始までに終える
        if (cfg.approach.enabled && cfg.approach.basis === "departure") end = Math.min(end, t.sec - cfg.approach.startSec);
        return { arr, start, end };
    };

    BL.scrollPlan = function (cfg, assets, st, nowSec) {
        if (!st || st.mode !== "normal" || !st.trains.length || !BL.scrollWanted(cfg)) return null;
        const sc = cfg.scroll, W = cfg.layout.cols * T, speed = Math.max(1, +sc.speed || 50), t0 = st.trains[0];
        if (sc.nextStops.enabled) {
            const w = BL.nextStopsWindow(cfg, t0);
            if (nowSec >= w.start && nowSec < w.end) {
                const msg = BL.nextStopsMessage(cfg, t0);
                if (msg) {
                    const bm = scrollBitmap(cfg, assets, [msg], sc.nextStops.font || "e233");
                    if (sc.nextStops.loop || nowSec - w.start < (bm.w + W) / speed) return { kind: "nextStops", bm, startSec: w.start, loop: !!sc.nextStops.loop, key: "n|" + (sc.nextStops.font || "e233") + "|" + msg.color + "|" + msg.text };
                }
            }
        }
        const guides = (cfg.messages.guide || []).map(g => typeof g === "string" ? { text: g, color: "" } : g).filter(g => g && g.text);
        if (sc.guide.enabled && guides.length) {
            const gf = sc.guide.font || "e233";
            const bm = scrollBitmap(cfg, assets, guides, gf), pass = (bm.w + W) / speed, P = Math.max(0, +sc.guide.intervalSec || 0);
            const key = "g|" + gf + "|" + guides.map(g => g.text + "@" + (g.color || "")).join("|");
            if (P <= 0 || P <= pass) return { kind: "guide", bm, startSec: 0, loop: true, key };
            const phase = nowSec % P;
            if (phase < pass) return { kind: "guide", bm, startSec: nowSec - phase, loop: false, key: key + "|" + Math.floor(nowSec / P) };
        }
        return null;
    };

    // 盤面左端を基準にした、スクロール文字列の左端x(ドット)
    BL.scrollX = function (plan, nowSec, W, speed) {
        const total = plan.bm.w + W;
        let d = (nowSec - plan.startSec) * speed;
        if (plan.loop) d = ((d % total) + total) % total;
        return Math.round(W - d);
    };

    /* ---------- led.json 用の素材づくり(led作成ツール/サンプル生成共通) ---------- */
    function toView(bm, name) { return { name, width: bm.w, height: bm.h, data: Array.from(bm.d) }; }

    // 文字列から素材アイテムを作る。digits=桁数。enName があれば英語ビューも作る
    BL.makeTextItem = function (fonts, id, name, enName, digits, rgbJa, rgbEn, align) {
        const w = digits * T, view = {};
        view.ja = toView(BL.textBitmap(name, w, fonts, rgbJa, { align: align || "left" }), name);
        if (enName) view.en = toView(BL.textBitmap(enName, w, fonts, rgbEn || rgbJa, { align: align || "left" }), enName);
        return { id, view: { normal: view } };
    };

    // 標準の数字で「時刻」素材一式(時00〜24・ゼロ埋め無し0〜9・コロン・分00〜59)を作る
    BL.makeDefaultTimeSet = function (style, rgb) {
        style = style === "4" ? "4" : "3";
        const st = BL.TIME_STYLES[style], items = [], pre = "time" + style + "_";
        const mk = (id, role, name, bm) => items.push({ id: pre + id, timeRole: role, timeStyle: style, view: { normal: { ja: toView(bm, name) } } });
        for (let h = 0; h <= 24; h++) mk("h_" + String(h).padStart(2, "0"), "hour", String(h).padStart(2, "0"), genDigits(String(h).padStart(2, "0"), st.hh, rgb, false));
        for (let h = 0; h < 10; h++) mk("h_" + h, "hour", String(h), genDigits("0" + h, st.hh, rgb, true));
        mk("colon", "colon", ":", bitsToBitmap(BL.colonBits(st.colon, T), st.colon, T, rgb));
        for (let m = 0; m < 60; m++) mk("m_" + String(m).padStart(2, "0"), "minute", String(m).padStart(2, "0"), genDigits(String(m).padStart(2, "0"), st.mm, rgb, false));
        return items;
    };

    // 言語別の素材を1枚作る。lang="en" のときは英語ビューだけを持つ項目になる(名前は「日本語名（英）」)
    BL.makeLangItem = function (fonts, id, lang, name, text, digits, rgb, align) {
        const bm = BL.textBitmap(text == null || text === "" ? name : text, digits * T, fonts, rgb, { align: align || "left" });
        return { id, view: { normal: { [lang]: toView(bm, name) } } };
    };

    BL.emptyLed = function () {
        return {
            format: "atos-board-led", version: 1,
            categories: [
                { id: "type", name: "種別", items: [] },
                { id: "destination", name: "行先", items: [] },
                { id: "cars", name: "両数", items: [] },
                { id: "platform", name: "番線", items: [] },
                { id: "doors", name: "ドア数", items: [] },
                { id: "green", name: "グリーン", items: [] },
                { id: "first", name: "始発", items: [] },
                { id: "line", name: "路線名", items: [] },
                { id: "trainName", name: "列車名", items: [] },
                { id: "spare", name: "予備", items: [] },
                { id: "gou", name: "号数(gouRole: single=1桁用/digit=2・3桁用/suffix=号/suffixSmall=号小)", items: [] },
                { id: "information", name: "案内", items: [] },
                { id: "time", name: "時刻(timeRole: hour=左2桁 / colon=: / minute=右2桁)", items: [] },
                { id: "position", name: "在線位置(pos_base=線路 / secBefore=発車の何秒前から出すか)", items: [] },
                { id: "special", name: "特殊表示(approach=接近 / ended=終了)", items: [] }
            ]
        };
    };

    if (typeof module !== "undefined" && module.exports) module.exports = BL;
    else root.BoardLib = BL;
})(typeof window !== "undefined" ? window : globalThis);
