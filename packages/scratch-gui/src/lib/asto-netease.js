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

function bridge () {
    try {
        if (window.astoMusic && typeof window.astoMusic.netease === 'function') {
            return window.astoMusic.netease;
        }
    } catch (e) { /* 非浏览器环境 */ }
    return null;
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
    const ipc = bridge();
    if (ipc) {
        const data = await ipc(query);
        return parseBody(data);
    }

    // 网页端：优先同源代理，避免跨域
    try {
        const local = await fetch('/api/netease?' + query, {credentials: 'omit'});
        if (local.ok) return parseBody(await local.text());
    } catch (e) { /* 没配同源代理，继续兜底 */ }

    const res = await fetch(PUBLIC_API + '?' + query);
    if (res.status === 429) {
        // 请求太密被限流：退一步再试一次
        await sleep(900);
        const retry = await fetch(PUBLIC_API + '?' + query);
        if (retry.ok) return parseBody(await retry.text());
        throw new Error('音源接口限流，稍等片刻再试');
    }
    if (!res.ok) throw new Error('音源接口不可用（' + res.status + '）');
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

/** 给一批歌曲补齐封面；一张一张来，中间留间隔，避免把接口打出限流。 */
async function fillCovers (songs, limit) {
    const list = Array.isArray(songs) ? songs : [];
    const max = Math.max(1, Math.min(Number(limit) || 6, 12));
    const pending = list.filter(s => s && !s.cover && s.picId).slice(0, max);
    for (let i = 0; i < pending.length; i++) {
        const song = pending[i];
        song.cover = await coverOf(song);
        if (i < pending.length - 1) await sleep(180);
    }
    return list;
}

/** 搜索网易云歌曲，返回归一化后的歌曲数组（含封面地址）。 */
async function search (keyword, limit) {
    const kw = String(keyword || '').trim();
    if (!kw) return [];
    const count = Math.min(Number(limit) || 30, 50);
    const query = 'types=search&source=netease&name=' + encodeURIComponent(kw) +
        '&count=' + count + '&pages=1';
    const json = await request(query);
    const list = extractList(json).map(normalize).filter(Boolean);
    if (!list.length) throw new Error('没有搜索到相关歌曲');
    return list;
}

/** 没有搜索时展示的推荐：网易云热歌榜，一首都不用手动搜。 */
async function featured (limit) {
    if (hotCache && Date.now() - hotCache.at < HOT_TTL) return hotCache.songs;
    const count = Math.max(1, Math.min(Number(limit) || 40, 100));
    const json = await request('types=playlist&id=' + HOT_PLAYLIST);
    const playlist = (json && (json.playlist || (json.result && json.result.playlist))) || {};
    const list = extractList(json).map(normalize).filter(Boolean);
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
    const via = bridge() ? '本地代理' : '网页接口';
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

export {search, songUrl, featured, coverOf, fillCovers, dropUrl, ping, request};
export default {search, songUrl, featured, coverOf, fillCovers, dropUrl, ping, request};
