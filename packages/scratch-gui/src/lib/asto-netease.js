/**
 * ASTO 网易云音源客户端。
 *
 * 连接策略（按优先级）：
 *  1. Electron 主进程代理 —— 渲染进程只发 IPC，不产生任何跨域请求；
 *  2. 同源代理 /api/netease —— 网页部署时把同源反代配好即可；
 *  3. 公共 API 直连 —— 仅前两者都不可用时的兜底（该服务本身带 CORS 头）。
 *
 * 接口约定（公共音源 music-api.gdstudio.xyz）：
 *  - 搜索：types=search&source=netease&name=关键词&count=30&pages=1
 *  - 直链：types=url&source=netease&id=歌曲ID&br=320      ← 注意是 types，不是 type
 *  - 封面：types=pic&source=netease&id=封面ID&size=300
 *  - 歌单：types=playlist&id=歌单ID
 * 搜索与歌单接口只给 pic_id（封面标识），封面地址要单独换一次，这里做缓存。
 */

const PUBLIC_API = 'https://music-api.gdstudio.xyz/api.php';
const URL_TTL = 18 * 60 * 1000;
const COVER_TTL = 6 * 60 * 60 * 1000;
/** 网易云「热歌榜」——没有搜索时用它填满推荐列表。 */
const HOT_PLAYLIST = '3778678';
const HOT_TTL = 10 * 60 * 1000;

const urlCache = new Map();
const coverCache = new Map();
const searchCache = new Map();
const SEARCH_TTL = 5 * 60 * 1000;
let hotCache = null;

/* 封面地址会持久化，第二次打开音乐盒不再重复请求；最多留 300 条。 */
const COVER_KEY = 'asto_music_covers_v1';
const COVER_MAX = 300;

function loadCoverStore () {
    try {
        const raw = localStorage.getItem(COVER_KEY);
        const obj = raw ? JSON.parse(raw) : null;
        if (obj && typeof obj === 'object') {
            Object.keys(obj).forEach(k => coverCache.set(k, {url: obj[k], at: Date.now()}));
        }
    } catch (e) { /* 隐私模式下忽略 */ }
}

function saveCoverStore () {
    try {
        const obj = {};
        let n = 0;
        coverCache.forEach((v, k) => {
            if (v && v.url && n < COVER_MAX) { obj[k] = v.url; n++; }
        });
        localStorage.setItem(COVER_KEY, JSON.stringify(obj));
    } catch (e) { /* 忽略 */ }
}

loadCoverStore();

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/* 公共音源被限流/宕机时先熔断一段时间，别让每次点歌都卡在超时上 */
let publicDownUntil = 0;
const PUBLIC_COOLDOWN = 60 * 1000;

function withTimeout (promise, ms, message) {
    let timer = 0;
    const timeout = new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(new Error(message || '请求超时')), ms);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function callNative (payload, ms) {
    const native = nativeApi();
    if (!native) return Promise.reject(new Error('没有原生接口'));
    return withTimeout(Promise.resolve(native(payload)), ms || 8000, '原生接口响应超时');
}

async function fetchWithTimeout (url, ms) {
    const ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = setTimeout(() => { if (ac) ac.abort(); }, ms || 8000);
    try {
        return await fetch(url, ac ? {signal: ac.signal} : undefined);
    } finally {
        clearTimeout(timer);
    }
}

function bridge () {
    try {
        if (window.astoMusic && typeof window.astoMusic.netease === 'function') {
            return window.astoMusic.netease;
        }
    } catch (e) { /* 非浏览器环境 */ }
    return null;
}

/**
 * 桌面端原生网易云桥（走 music.163.com 官方 weapi）。
 * 比公共音源快一个量级（实测 50–160ms），而且自带封面地址，
 * 所以只要它在，就优先用它；公共音源只当备份。
 */
function nativeApi () {
    try {
        if (window.astoShell && typeof window.astoShell.netease === 'function') {
            return window.astoShell.netease;
        }
    } catch (e) { /* 非桌面环境 */ }
    return null;
}

const hasNative = () => !!nativeApi();

function fromNative (o) {
    if (!o || !o.id) return null;
    const rawDur = Number(o.duration) || 0;
    const cover = httpsify(o.pic);
    return {
        id: 'nc' + o.id,
        nid: String(o.id),
        source: 'netease',
        title: o.name || '未知曲目',
        artist: o.artists || '未知演绎',
        album: o.album || '网易云音乐',
        cover: cover,
        picId: cover ? '' : String(o.pic || ''),
        duration: rawDur > 36000 ? Math.round(rawDur / 1000) : Math.round(rawDur),
        src: ''
    };
}

/** 原生搜索：搜索接口只给封面标识，再用详情接口补真实封面（一次可带 20 首）。 */
async function nativeSearch (keyword, count) {
    const res = await callNative({action: 'search', keyword: keyword, limit: count, type: 1});
    const songs = ((res && res.songs) || []).map(fromNative).filter(Boolean);
    if (!songs.length) return [];
    const need = songs.filter(s => !s.cover && s.picId);
    for (let i = 0; i < need.length; i += 20) {
        const chunk = need.slice(i, i + 20);
        try {
            const detail = await callNative({action: 'detail', ids: chunk.map(s => Number(s.nid))});
            const map = new Map(((detail && detail.songs) || []).map(o => [String(o.id), o]));
            chunk.forEach(song => {
                const hit = map.get(song.nid);
                const url = hit && httpsify(hit.pic);
                if (url) { song.cover = url; song.picId = ''; }
            });
        } catch (e) { /* 补封面失败不影响列表 */ }
    }
    return songs;
}

function parseBody (text) {
    if (typeof text !== 'string') return text;
    const trimmed = text.trim();
    if (!trimmed || trimmed.charAt(0) === '<') {
        throw new Error('音源接口暂时不可用，请稍后重试');
    }
    try {
        return JSON.parse(trimmed);
    } catch (e) {
        throw new Error('音源接口返回的不是有效数据');
    }
}

async function request (query) {
    // 熔断期内直接用原生接口的调用方兜底，不再空等公共音源
    if (Date.now() < publicDownUntil) throw new Error('音源服务正在恢复中，请稍后重试');

    const ipc = bridge();
    if (ipc) {
        const data = await withTimeout(Promise.resolve(ipc(query)), 8000, '本地代理响应超时');
        return parseBody(data);
    }

    // 网页端：优先同源代理，避免跨域
    try {
        const local = await fetchWithTimeout('/api/netease?' + query, 6000);
        if (local.ok) return parseBody(await local.text());
    } catch (e) { /* 没配同源代理，继续兜底 */ }

    let res;
    try {
        res = await fetchWithTimeout(PUBLIC_API + '?' + query, 8000);
    } catch (e) {
        publicDownUntil = Date.now() + PUBLIC_COOLDOWN;
        throw new Error('音源连接超时，已切到备用通道');
    }
    // 429 限流 / 5xx 源站抽风：退一步重试一次，别让用户直接看到失败
    if (res.status === 429 || res.status >= 500) {
        await sleep(700);
        let retry;
        try {
            retry = await fetchWithTimeout(PUBLIC_API + '?' + query, 8000);
        } catch (e) {
            publicDownUntil = Date.now() + PUBLIC_COOLDOWN;
            throw new Error('音源连接超时，已切到备用通道');
        }
        if (retry.ok) return parseBody(await retry.text());
        publicDownUntil = Date.now() + PUBLIC_COOLDOWN;
        if (res.status === 429) throw new Error('音源接口限流，稍等片刻再试');
        throw new Error('音源服务暂时不可用（' + res.status + '）');
    }
    if (!res.ok) {
        publicDownUntil = Date.now() + PUBLIC_COOLDOWN;
        throw new Error('音源接口不可用（' + res.status + '）');
    }
    return parseBody(await res.text());
}

function pickArtists (value) {
    if (Array.isArray(value)) {
        return value.map(a => {
            if (!a) return '';
            return typeof a === 'string' ? a : (a.name || '');
        }).filter(Boolean).join(' / ');
    }
    if (value && typeof value === 'object') return value.name || '';
    return value ? String(value) : '';
}

function httpsify (url) {
    const text = String(url || '');
    if (!text) return '';
    if (/^https?:\/\//i.test(text)) return text.replace(/^http:\/\//i, 'https://');
    // 网易云有时只给 pic 数字标识，这种不是图片地址，交给封面接口换
    return '';
}

function normalize (o) {
    if (!o) return null;
    const nid = String(o.id || o.url_id || '');
    if (!nid) return null;
    const album = o.al || o.album;
    const albumName = album && typeof album === 'object' ? (album.name || '') : (album || '');
    let cover = httpsify(o.pic || o.cover || (album && album.picUrl) || (album && album.pic_str));
    const picId = String(o.pic_id || o.picId || (album && album.pic) || '');
    let duration = Number(o.dt || o.duration || 0);
    // 新版字段是毫秒，旧版个别接口给秒；超过 10 小时的秒值必然是毫秒
    if (duration > 36000) duration = Math.round(duration / 1000);
    return {
        id: 'nc' + nid,
        nid: nid,
        source: 'netease',
        title: o.name || o.title || o.song || '未知曲目',
        artist: pickArtists(o.ar || o.artists || o.artist || o.singer) || '未知演绎',
        album: albumName || '网易云音乐',
        cover: cover,
        picId: cover ? '' : picId,
        duration: Math.round(duration),
        src: httpsify(o.url)
    };
}

function extractList (json) {
    if (Array.isArray(json)) return json;
    if (!json || typeof json !== 'object') return [];
    if (Array.isArray(json.result && json.result.songs)) return json.result.songs;
    if (Array.isArray(json.songs)) return json.songs;
    if (Array.isArray(json.data)) return json.data;
    if (Array.isArray(json.result)) return json.result;
    if (json.playlist && Array.isArray(json.playlist.tracks)) return json.playlist.tracks;
    if (json.result && json.result.playlist && Array.isArray(json.result.playlist.tracks)) {
        return json.result.playlist.tracks;
    }
    return [];
}

/** 把歌曲里的封面标识换成真实图片地址；已缓存过一次的不会重复请求。 */
async function coverOf (song) {
    if (!song) return '';
    if (song.cover && /^https?:/i.test(song.cover)) return song.cover;
    const pid = song.picId;
    if (!pid) return '';
    const hit = coverCache.get(pid);
    if (hit && hit.url && Date.now() - hit.at < COVER_TTL) return hit.url;
    try {
        const json = await request('types=pic&source=netease&id=' + encodeURIComponent(pid) + '&size=300');
        const url = httpsify(json && json.url);
        if (url) {
            coverCache.set(pid, {url: url, at: Date.now()});
            saveCoverStore();
        }
        return url;
    } catch (e) {
        return '';
    }
}

/** 给一批歌曲补齐封面；三张并行、批间留间隔，既快又不触发限流。 */
async function fillCovers (songs, limit) {
    const list = Array.isArray(songs) ? songs : [];
    const max = Math.max(1, Math.min(Number(limit) || 6, 12));
    const pending = list.filter(s => s && !s.cover && s.picId).slice(0, max);
    const BATCH = 3;
    for (let i = 0; i < pending.length; i += BATCH) {
        await Promise.all(pending.slice(i, i + BATCH).map(song =>
            coverOf(song).then(url => { if (url) song.cover = url; }).catch(() => {})
        ));
        if (i + BATCH < pending.length) await sleep(120);
    }
    return list;
}

/** 搜索网易云歌曲，返回归一化后的歌曲数组（含封面地址）。 */
async function search (keyword, limit) {
    const kw = String(keyword || '').trim();
    if (!kw) return [];
    const count = Math.min(Number(limit) || 30, 50);
    const cacheKey = kw + '@' + count;
    const hit = searchCache.get(cacheKey);
    if (hit && Date.now() - hit.at < SEARCH_TTL) return hit.list;

    if (hasNative()) {
        try {
            const list = await nativeSearch(kw, count);
            if (list.length) {
                searchCache.set(cacheKey, {list: list, at: Date.now()});
                return list;
            }
        } catch (e) { /* 原生通道抽风，落到公共音源 */ }
    }

    const query = 'types=search&source=netease&name=' + encodeURIComponent(kw) +
        '&count=' + count + '&pages=1';
    const json = await request(query);
    const list = extractList(json).map(normalize).filter(Boolean);
    if (!list.length) throw new Error('没有搜索到相关歌曲');
    searchCache.set(cacheKey, {list: list, at: Date.now()});
    return list;
}

/**
 * 后台预取直链：点歌时不用再等一次网络往返。
 * 一首一首来、中间留间隔，既不抢用户当前这首的带宽，也不会打出限流。
 */
function prefetch (songs, count) {
    const list = (Array.isArray(songs) ? songs : [])
        .filter(s => s && s.source !== 'local' && s.nid)
        .slice(0, Math.max(1, Math.min(Number(count) || 3, 6)));
    let i = 0;
    const step = () => {
        if (i >= list.length) return;
        const song = list[i++];
        const key = song.nid + '@320';
        const cached = urlCache.get(key);
        if (cached && Date.now() - cached.at < URL_TTL) {
            step();
            return;
        }
        songUrl(song, 320).then(() => {
            song.blocked = false;
        }).catch(() => {
            // 拿不到直链的多半是会员曲，先标出来，列表里给个提示
            song.blocked = true;
        }).then(() => setTimeout(step, 260));
    };
    setTimeout(step, 150);
}

/** 没有搜索时展示的推荐：网易云热歌榜，一首都不用手动搜。 */
async function featured (limit) {
    if (hotCache && Date.now() - hotCache.at < HOT_TTL) return hotCache.songs;
    const count = Math.max(1, Math.min(Number(limit) || 40, 100));

    // 首选：原生「推荐歌单」→ 取前几个歌单的歌，自带封面
    if (hasNative()) {
        try {
            const top = await callNative({action: 'top'}, 8000);
            const playlists = ((top && top.playlists) || []).slice(0, 4);
            const all = [];
            for (let i = 0; i < playlists.length && all.length < count; i++) {
                try {
                    const detail = await callNative({action: 'playlist', id: playlists[i].id}, 8000);
                    ((detail && detail.songs) || []).forEach(o => {
                        const song = fromNative(o);
                        if (song && !all.some(x => x.id === song.id)) all.push(song);
                    });
                } catch (e) { /* 单个歌单失败就跳过 */ }
            }
            if (all.length) {
                const songs = all.slice(0, count);
                hotCache = {songs: songs, at: Date.now()};
                return songs;
            }
        } catch (e) { /* 落到公共音源热歌榜 */ }
    }

    let playlist = {};
    let list = [];
    try {
        const json = await request('types=playlist&id=' + HOT_PLAYLIST);
        playlist = (json && (json.playlist || (json.result && json.result.playlist))) || {};
        list = extractList(json).map(normalize).filter(Boolean);
    } catch (e) {
        // 歌单接口抽风时退回「热歌」关键词搜索，至少别给用户一个空页面
        list = await search('热歌', count).catch(() => []);
    }
    if (!list.length) throw new Error('暂时拿不到推荐歌单');
    const songs = list.slice(0, count);
    // 歌单自带封面；个别缺失的用歌单封面兜底
    const playlistCover = httpsify(playlist.coverImgUrl);
    if (playlistCover) songs.forEach(s => { if (!s.cover) s.cover = playlistCover; });
    hotCache = {songs: songs, at: Date.now()};
    return songs;
}

/** 取可播放直链；带 18 分钟缓存，避免频繁请求导致失效。 */
async function songUrl (song, bitrate) {
    if (!song) throw new Error('歌曲不存在');
    if (song.src && /^https?:/i.test(song.src)) return song.src;
    const br = Number(bitrate) || 320;
    const key = song.nid + '@' + br;
    const hit = urlCache.get(key);
    if (hit && Date.now() - hit.at < URL_TTL) return hit.url;

    // 首选桌面端原生接口：几十毫秒就能给出直链
    if (hasNative() && song.nid) {
        try {
            const res = await callNative({action: 'url', id: Number(song.nid), level: br >= 320 ? 'exhigh' : 'standard'}, 6000);
            const url = httpsify(res && res.url);
            if (url) {
                urlCache.set(key, {url: url, at: Date.now()});
                return url;
            }
        } catch (e) { /* 原生拿不到（版权/会员），走公共音源 */ }
    }

    if (Date.now() < publicDownUntil) throw new Error('这首歌曲没有可用音源');

    // 注意：直链接口是 types=url，写成 server=netease&type=url 会拿到一张 HTML 页面
    const query = 'types=url&source=netease&id=' + encodeURIComponent(song.nid) + '&br=' + br;
    const json = await request(query);
    const url = httpsify(json && json.url);
    if (!url) throw new Error('这首歌曲没有可用音源');
    urlCache.set(key, {url: url, at: Date.now()});
    return url;
}

/** 线路自检：让「网易云」页能显示当前音源状态。 */
async function ping () {
    const via = hasNative() ? '原生接口' : (bridge() ? '本地代理' : '网页接口');
    try {
        const list = await search('晴天', 1);
        return {ok: true, via: via, count: list.length};
    } catch (e) {
        return {ok: false, via: via, error: e && e.message ? e.message : String(e)};
    }
}

/** 丢掉某首歌的直链缓存：CDN 签名过期时用得上。 */
function dropUrl (song) {
    if (!song) return;
    const nid = String(song.nid || '');
    if (!nid) return;
    Array.from(urlCache.keys()).forEach(key => {
        if (key.indexOf(nid + '@') === 0) urlCache.delete(key);
    });
}

export {search, songUrl, featured, coverOf, fillCovers, prefetch, dropUrl, ping, request};
export default {search, songUrl, featured, coverOf, fillCovers, prefetch, dropUrl, ping, request};
