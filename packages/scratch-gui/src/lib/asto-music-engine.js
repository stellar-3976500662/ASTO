/**
 * ASTO 原生音乐引擎。
 *
 * 不再依赖任何内嵌 HTML：音频、队列、收藏、最近播放、音谱全部在这里。
 * 收藏键沿用 reflect_stellar_v1，旧桌面 HTML 的喜欢列表能直接读出来。
 * 本地音频存 IndexedDB，刷新后仍能播放；网页 file:// 下不可用时退化为会话内播放。
 */
import netease from './asto-netease';

const DATA_KEY = 'reflect_stellar_v1';
const PREF_KEY = 'asto_music_prefs_v1';
const DB_NAME = 'asto_music_local';
const MAX_HISTORY = 60;
const LEVEL_BARS = 48;

function readJSON (key, fallback) {
    try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
        return fallback;
    }
}

function writeJSON (key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* 隐私模式下忽略 */ }
}

function normalizeSong (raw) {
    if (!raw) return null;
    if (typeof raw === 'string') {
        return {id: raw, title: raw, artist: '未知演绎', album: '', cover: '', duration: 0, source: 'netease', nid: ''};
    }
    const id = raw.id || raw.nid || '';
    if (!id) return null;
    const source = raw.source || (raw.local ? 'local' : 'netease');
    return {
        id: String(id),
        nid: String(raw.nid || (String(id).indexOf('nc') === 0 ? String(id).slice(2) : '')),
        title: raw.title || raw.name || '未知曲目',
        artist: raw.artist || raw.singer || '未知演绎',
        album: raw.album || '',
        cover: raw.cover || raw.pic || '',
        picId: String(raw.picId || raw.pic_id || ''),
        duration: Number(raw.duration) || 0,
        source: source,
        url: raw.url || '',
        src: raw.src || ''
    };
}

function brief (song) {
    return {
        id: song.id,
        nid: song.nid || '',
        title: song.title,
        artist: song.artist,
        album: song.album || '',
        cover: song.cover || '',
        picId: song.picId || '',
        duration: song.duration || 0,
        source: song.source || 'netease',
        url: song.url || '',
        src: song.src || ''
    };
}

class MusicEngine {
    constructor () {
        this.listeners = new Set();
        this.levelListeners = new Set();
        this.levels = new Array(LEVEL_BARS).fill(0);
        this.raf = 0;
        this.lastFrame = 0;
        this.ctx = null;
        this.analyser = null;
        this.freq = null;
        this.db = null;
        this.dbFailed = false;
        this.retryingRemote = false;
        this.corsSafe = false;
        this.switching = false;
        this.errorRetryId = '';
        this.playToken = 0;

        const legacy = readJSON(DATA_KEY, {}) || {};
        const prefs = readJSON(PREF_KEY, {}) || {};
        const liked = (Array.isArray(legacy.liked) ? legacy.liked : []).map(normalizeSong).filter(Boolean);
        const recent = (Array.isArray(legacy.recent) ? legacy.recent : []).map(normalizeSong).filter(Boolean);

        this.state = {
            queue: [],
            index: -1,
            playing: false,
            loading: false,
            currentTime: 0,
            duration: 0,
            volume: typeof prefs.volume === 'number' ? Math.max(0, Math.min(1, prefs.volume)) : 0.8,
            mode: prefs.mode || 'loop',
            quality: prefs.quality || 320,
            liked: liked,
            recent: recent,
            local: [],
            error: '',
            netease: null
        };

        this.initAudio();
        this.loadLocalFiles();
    }

    // ---------------- 音频骨架 ----------------

    initAudio () {
        const audio = new Audio();
        audio.preload = 'metadata';
        audio.volume = this.state.volume;
        audio.addEventListener('timeupdate', () => {
            // 切歌过渡期旧音源的进度事件会晚到，直接丢掉，免得进度条先跳一下再归零
            if (this.switching) return;
            this.patch({currentTime: audio.currentTime || 0});
        });
        audio.addEventListener('loadedmetadata', () => {
            if (this.switching) return;
            const d = isFinite(audio.duration) ? audio.duration : 0;
            if (d > 0) this.patch({duration: d});
        });
        audio.addEventListener('play', () => {
            this.errorRetryId = '';
            // 只有拿到 CORS 许可的音源才能接 MediaElementSource：
            // 跨域音频一旦被接到 AudioContext，浏览器会按规范输出静音，
            // 宁可不给音谱，也不能把声音吞掉。
            if (this.corsSafe) this.ensureContext();
            this.patch({playing: true});
            if (this.corsSafe) this.pumpLevels();
        });
        audio.addEventListener('pause', () => this.patch({playing: false}));
        audio.addEventListener('ended', () => this.onEnded());
        audio.addEventListener('error', () => this.onAudioError());
        this.audio = audio;
    }

    ensureContext () {
        if (this.ctx) {
            if (this.ctx.state === 'suspended' && this.ctx.resume) this.ctx.resume();
            return;
        }
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        try {
            this.ctx = new AC();
            this.analyser = this.ctx.createAnalyser();
            this.analyser.fftSize = 128;
            this.analyser.smoothingTimeConstant = 0.72;
            this.freq = new Uint8Array(this.analyser.frequencyBinCount);
            const src = this.ctx.createMediaElementSource(this.audio);
            src.connect(this.analyser);
            this.analyser.connect(this.ctx.destination);
        } catch (e) {
            // 音频上下文不可用时播放仍然正常，只是没有音谱
            this.ctx = null;
            this.analyser = null;
        }
    }

    pumpLevels () {
        if (this.raf || !this.analyser) return;
        const tick = ts => {
            if (!this.state.playing || this.levelListeners.size === 0) {
                this.raf = 0;
                return;
            }
            if (ts - this.lastFrame >= 42) {
                this.lastFrame = ts;
                this.analyser.getByteFrequencyData(this.freq);
                const bins = this.freq.length;
                for (let i = 0; i < LEVEL_BARS; i++) {
                    const from = Math.floor(i * bins / LEVEL_BARS);
                    const to = Math.max(from + 1, Math.floor((i + 1) * bins / LEVEL_BARS));
                    let sum = 0;
                    for (let j = from; j < to; j++) sum += this.freq[j] || 0;
                    this.levels[i] = Math.min(100, Math.round(sum / (to - from) * 1.55));
                }
                const copy = this.levels.slice();
                this.levelListeners.forEach(fn => {
                    try { fn(copy); } catch (e) { /* 忽略单个订阅者异常 */ }
                });
            }
            this.raf = requestAnimationFrame(tick);
        };
        this.raf = requestAnimationFrame(tick);
    }

    // ---------------- 状态广播 ----------------

    snapshot () {
        const cur = this.current();
        return Object.assign({}, this.state, {
            current: cur,
            title: cur ? cur.title : '',
            artist: cur ? cur.artist : '',
            cover: cur ? cur.cover : '',
            levels: this.levels
        });
    }

    patch (part) {
        Object.assign(this.state, part);
        const snap = this.snapshot();
        this.listeners.forEach(fn => {
            try { fn(snap); } catch (e) { /* 忽略 */ }
        });
    }

    subscribe (fn) {
        this.listeners.add(fn);
        fn(this.snapshot());
        return () => this.listeners.delete(fn);
    }

    subscribeLevels (fn) {
        this.levelListeners.add(fn);
        this.pumpLevels();
        return () => this.levelListeners.delete(fn);
    }

    getState () { return this.snapshot(); }

    current () {
        const q = this.state.queue;
        return this.state.index >= 0 && this.state.index < q.length ? q[this.state.index] : null;
    }

    // ---------------- 播放控制 ----------------

    resolveSrc (song) {
        if (!song) return Promise.resolve('');
        if (song.source === 'local') {
            const fresh = this.state.local.find(s => s.id === song.id);
            return Promise.resolve((fresh && fresh.url) || song.url || '');
        }
        return netease.songUrl(song, this.state.quality);
    }

    applySrc (src, remote) {
        const a = this.audio;
        this.retryingRemote = false;
        // 网易云 CDN 不带 Access-Control-Allow-Origin，加 crossOrigin 会直接取不到音频，
        // 所以在线音源一律按普通媒体加载；本地文件属于同源，可以安全接音谱。
        this.corsSafe = !remote;
        try { a.crossOrigin = null; } catch (e) { /* 某些浏览器拒绝修改 */ }
        a.src = src;
        a.load();
    }

    async play (song, list) {
        if (!song) return;
        const token = ++this.playToken;
        const queue = list && list.length ? list.slice() : this.state.queue;
        const index = queue.findIndex(s => s.id === song.id);
        const nextIndex = index >= 0 ? index : this.state.index;
        // 切歌立刻换 UI（标题/封面/进度归零），不等网络——否则会出现
        // “点了下一首，灵动岛还挂着上一首”的错位。
        this.switching = true;
        this.patch({
            queue: queue,
            index: nextIndex,
            currentTime: 0,
            duration: song.duration || 0,
            playing: false,
            loading: true,
            error: ''
        });
        this.pushRecent(song);
        if (song.source !== 'local' && !song.cover && song.picId) {
            this.ensureCover(song).catch(() => {});
        }
        try {
            const src = await this.resolveSrc(song);
            if (token !== this.playToken) return;
            if (!src) throw new Error('找不到可播放的音源');
            this.applySrc(src, song.source !== 'local');
            await this.audio.play();
            if (token !== this.playToken) return;
            this.switching = false;
            this.patch({loading: false, playing: true});
            // 顺手把后面两首的直链预热好，切歌就没延迟了
            if (queue.length > 1) netease.prefetch(queue.slice(nextIndex + 1), 2);
        } catch (e) {
            if (token !== this.playToken) return;
            this.switching = false;
            this.patch({loading: false, playing: false, error: e && e.message ? e.message : '播放失败'});
        }
    }

    playList (list, index) {
        if (!Array.isArray(list) || !list.length) return;
        const i = Math.max(0, Math.min(Number(index) || 0, list.length - 1));
        this.play(list[i], list);
    }

    toggle () {
        if (!this.current()) return;
        // 还在载入时再点一下＝取消这次切歌，不会卡在转圈状态
        if (this.switching) {
            this.playToken++;
            this.switching = false;
            try { this.audio.pause(); } catch (e) { /* 忽略 */ }
            this.patch({loading: false, playing: false, currentTime: 0});
            return;
        }
        if (this.audio.paused) {
            if (this.corsSafe) this.ensureContext();
            this.audio.play().catch(e => this.patch({error: e && e.message ? e.message : '播放失败'}));
        } else {
            this.audio.pause();
        }
    }

    next () {
        const q = this.state.queue;
        if (!q.length) return;
        let i = this.state.index + 1;
        if (this.state.mode === 'shuffle' && q.length > 1) {
            do { i = Math.floor(Math.random() * q.length); } while (i === this.state.index);
        }
        if (i >= q.length) i = 0;
        this.play(q[i], q);
    }

    prev () {
        const q = this.state.queue;
        if (!q.length) return;
        if (this.audio.currentTime > 3) { this.seek(0); return; }
        let i = this.state.index - 1;
        if (i < 0) i = q.length - 1;
        this.play(q[i], q);
    }

    onEnded () {
        if (this.state.mode === 'one') {
            this.audio.currentTime = 0;
            this.audio.play().catch(() => {});
        } else {
            this.next();
        }
    }

    onAudioError () {
        const cur = this.current();
        // 直链有时效（网易云 CDN 签名会过期）：丢掉缓存重取一次，同一首只重试一次
        if (cur && cur.source !== 'local' && this.errorRetryId !== cur.id) {
            this.errorRetryId = cur.id;
            netease.dropUrl(cur);
            this.play(cur, this.state.queue);
            return;
        }
        this.patch({error: '当前音源播放失败，换一首试试'});
    }

    seek (seconds) {
        if (!this.audio || !isFinite(this.audio.duration)) return;
        const t = Math.max(0, Math.min(Number(seconds) || 0, this.audio.duration));
        this.audio.currentTime = t;
        this.patch({currentTime: t});
    }

    setVolume (value) {
        const v = Math.max(0, Math.min(1, Number(value) || 0));
        this.state.volume = v;
        this.audio.volume = v;
        this.savePrefs();
        this.patch({volume: v});
    }

    cycleMode () {
        const order = ['loop', 'shuffle', 'one'];
        const i = order.indexOf(this.state.mode);
        const mode = order[(i + 1) % order.length];
        this.savePrefs();
        this.patch({mode: mode});
        return mode;
    }

    // ---------------- 收藏 / 最近 / 本地 ----------------

    pushRecent (song) {
        const item = brief(song);
        const recent = [item].concat(this.state.recent.filter(s => s.id !== item.id)).slice(0, MAX_HISTORY);
        this.state.recent = recent;
        this.persist();
    }

    toggleLike (song) {
        if (!song) return false;
        const liked = this.state.liked.slice();
        const i = liked.findIndex(s => s.id === song.id);
        let added = true;
        if (i >= 0) { liked.splice(i, 1); added = false; }
        else liked.unshift(brief(song));
        this.patch({liked: liked});
        this.persist();
        return added;
    }

    isLiked (id) {
        return this.state.liked.some(s => s.id === id);
    }

    persist () {
        const legacy = readJSON(DATA_KEY, {}) || {};
        legacy.liked = this.state.liked.map(brief);
        legacy.recent = this.state.recent.map(brief);
        writeJSON(DATA_KEY, legacy);
    }

    savePrefs () {
        writeJSON(PREF_KEY, {
            volume: this.state.volume,
            mode: this.state.mode,
            quality: this.state.quality
        });
    }

    openDB () {
        if (this.db) return Promise.resolve(this.db);
        if (this.dbFailed) return Promise.reject(new Error('本地存储不可用'));
        return new Promise((resolve, reject) => {
            let req;
            try { req = indexedDB.open(DB_NAME, 1); }
            catch (e) { this.dbFailed = true; reject(e); return; }
            req.onupgradeneeded = () => {
                const db = req.result;
                if (!db.objectStoreNames.contains('files')) db.createObjectStore('files', {keyPath: 'id'});
            };
            req.onsuccess = () => { this.db = req.result; resolve(this.db); };
            req.onerror = () => { this.dbFailed = true; reject(req.error); };
        });
    }

    putFile (record) {
        return this.openDB().then(db => new Promise((resolve, reject) => {
            const tx = db.transaction('files', 'readwrite');
            tx.objectStore('files').put(record);
            tx.oncomplete = resolve;
            tx.onerror = () => reject(tx.error);
        }));
    }

    deleteFile (id) {
        return this.openDB().then(db => new Promise((resolve, reject) => {
            const tx = db.transaction('files', 'readwrite');
            tx.objectStore('files').delete(id);
            tx.oncomplete = resolve;
            tx.onerror = () => reject(tx.error);
        })).catch(() => {});
    }

    loadLocalFiles () {
        this.openDB().then(db => new Promise((resolve, reject) => {
            const req = db.transaction('files', 'readonly').objectStore('files').getAll();
            req.onsuccess = () => resolve(req.result || []);
            req.onerror = () => reject(req.error);
        })).then(rows => {
            const local = rows.map(row => ({
                id: row.id,
                source: 'local',
                title: String(row.name || '本地音乐').replace(/\.[^.]+$/, ''),
                artist: '本地音乐',
                album: '本地导入',
                cover: '',
                duration: 0,
                url: URL.createObjectURL(row.blob)
            }));
            this.patch({local: local});
        }).catch(() => { /* 会话内仍可导入播放 */ });
    }

    async importFiles (fileList) {
        const files = Array.from(fileList || []).filter(f =>
            f && (f.type.indexOf('audio/') === 0 || /\.(mp3|wav|m4a|ogg|flac|aac|opus)$/i.test(f.name || ''))
        );
        if (!files.length) throw new Error('没有识别到音频文件');
        const added = [];
        for (let i = 0; i < files.length; i++) {
            const file = files[i];
            const id = 'local-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
            const song = {
                id: id,
                source: 'local',
                title: String(file.name || '本地音乐').replace(/\.[^.]+$/, ''),
                artist: '本地音乐',
                album: '本地导入',
                cover: '',
                duration: 0,
                url: URL.createObjectURL(file)
            };
            try { await this.putFile({id: id, name: file.name, blob: file}); } catch (e) { /* 会话内可播 */ }
            added.push(song);
        }
        this.patch({local: added.concat(this.state.local)});
        return added;
    }

    removeLocal (id) {
        const local = this.state.local.filter(s => s.id !== id);
        const target = this.state.local.find(s => s.id === id);
        if (target && target.url) {
            try { URL.revokeObjectURL(target.url); } catch (e) { /* 忽略 */ }
        }
        this.deleteFile(id);
        const liked = this.state.liked.filter(s => s.id !== id);
        const recent = this.state.recent.filter(s => s.id !== id);
        if (this.current() && this.current().id === id) {
            this.audio.pause();
            this.playToken++;
            this.patch({queue: [], index: -1, currentTime: 0, duration: 0});
        }
        this.patch({local: local, liked: liked, recent: recent});
        this.persist();
    }

    // ---------------- 音源接口 ----------------

    search (keyword) {
        return netease.search(keyword, 30).then(list => {
            netease.prefetch(list, 3);
            return list;
        });
    }
    featured (limit) {
        return netease.featured(limit || 40).then(list => {
            netease.prefetch(list, 3);
            return list;
        });
    }
    revealCovers (list, limit) { return netease.fillCovers(list, limit); }
    ping () { return netease.ping(); }

    /** 当前歌曲没有封面时补一张，补到就更新队列里的那一条并广播。 */
    async ensureCover (song) {
        if (!song || song.cover || !song.picId) return '';
        const url = await netease.coverOf(song);
        if (!url) return '';
        song.cover = url;
        const queue = this.state.queue.map(s => (s.id === song.id ? Object.assign({}, s, {cover: url}) : s));
        this.patch({queue: queue});
        return url;
    }

    exportData () {
        return {liked: this.state.liked.map(brief), recent: this.state.recent.map(brief)};
    }

    importLikes (liked) {
        const incoming = (Array.isArray(liked) ? liked : (liked && liked.liked) || []).map(normalizeSong).filter(Boolean);
        const map = new Map();
        this.state.liked.concat(incoming).forEach(s => map.set(s.id, s));
        const merged = Array.from(map.values());
        this.patch({liked: merged});
        this.persist();
        return merged;
    }
}

const engine = new MusicEngine();
export {MusicEngine};
export default engine;
