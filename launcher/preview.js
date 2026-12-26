'use strict';

// 源码预览管线（带缓存版本）
//
// 设计目标：源码改了就重编，源码没改就秒开。
//   1. 指纹：把 packages/*/src、scratch-gui/static、webpack 配置、内核产物全走一遍，
//      用 (路径 + 大小 + mtime) 算出 sha1。源码一改，指纹就变。
//   2. 缓存：编译结果落在 %LOCALAPPDATA%\StartEditor\preview\<指纹>\
//      —— 不在项目目录里，也不会污染源码。
//   3. 命中：直接起个本地静态服务器，1 秒内开窗。
//   4. 未命中：用「只编 editor 入口 + 不生成 sourcemap + babel 磁盘缓存」的
//      精简配置重编，比整包全量编译快一大截。

const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const https = require('https');
const net = require('net');
const crypto = require('crypto');
const URLClass = require('url').URL;

const IS_WIN = process.platform === 'win32';
const SKIP_DIRS = new Set(['node_modules', '.git', 'coverage', '.cache', 'build-old']);

let server = null;
let serverDir = null;
let port = 0;
let child = null;
let childTail = '';
const procs = new Set();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const exists = (p) => {
    try { return fs.existsSync(p); } catch (e) { return false; }
};

// ---------------------------------------------------------------- 定位源码

function findGuiDir(bases) {
    const suffixes = [
        path.join('源码', 'packages', 'scratch-gui'),
        path.join('StartEditor', 'packages', 'scratch-gui'),
        path.join('packages', 'scratch-gui')
    ];
    for (const base of bases) {
        for (const suffix of suffixes) {
            const dir = path.join(base, suffix);
            if (exists(path.join(dir, 'webpack.config.js'))) return dir;
        }
    }
    return null;
}

function projectRootOf(guiDir) {
    return path.dirname(path.dirname(guiDir));
}

// ---------------------------------------------------------------- 工具链
//
// 这台机器上可能根本没装 Node。启动器本身是 Electron 应用，Electron 里就带了一个
// 完整的 Node 运行时（ELECTRON_RUN_AS_NODE=1 启动自己就能当 node 用），所以编译
// 不需要系统 node / npm / npx —— 直接把 webpack 的 JS 入口喂给自带的 node 跑。

const NODE_ENV_BASE = { FORCE_COLOR: '0', CI: '1', NODE_ENV: 'development' };

function probe(cmd, args, env) {
    try {
        const r = spawnSync(cmd, args, {
            encoding: 'utf8',
            timeout: 20000,
            windowsHide: true,
            env: Object.assign({}, process.env, env || {})
        });
        if (r.status === 0) {
            const out = (r.stdout || '').trim();
            if (/^v\d+\.\d+\.\d+/.test(out)) return out.split(/\r?\n/)[0];
        }
    } catch (e) { /* 忽略 */ }
    return null;
}

function candidateNodeExes() {
    const list = [];
    const push = (p) => { if (p && !list.includes(p)) list.push(p); };
    const pf = process.env.ProgramFiles || 'C:\\Program Files';
    const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const lad = process.env.LOCALAPPDATA || '';

    push(path.join(pf, 'nodejs', 'node.exe'));
    push(path.join(pf86, 'nodejs', 'node.exe'));
    if (lad) push(path.join(lad, 'Programs', 'nodejs', 'node.exe'));

    // nvm-windows：C:\nvm 或 %NVM_HOME% 下是版本号目录
    for (const base of [process.env.NVM_HOME, process.env.NVM_SYMLINK, 'C:\\nvm', lad ? path.join(lad, 'nvm') : null]) {
        if (!base) continue;
        push(path.join(base, 'node.exe'));
        try {
            fs.readdirSync(base)
                .filter((n) => /^v?\d+\.\d+/.test(n))
                .sort()
                .reverse()
                .slice(0, 3)
                .forEach((n) => push(path.join(base, n, 'node.exe')));
        } catch (e) { /* 不是 nvm 目录 */ }
    }
    return list;
}

let nodeToolCache = null;

function nodeTool() {
    if (nodeToolCache) return nodeToolCache;

    let version = probe('node', ['-v']);
    if (version) {
        nodeToolCache = { cmd: 'node', asNode: false, version: version };
        return nodeToolCache;
    }

    for (const exe of candidateNodeExes()) {
        if (!exists(exe)) continue;
        version = probe(exe, ['-v']);
        if (version) {
            nodeToolCache = { cmd: exe, asNode: false, version: version };
            return nodeToolCache;
        }
    }

    // 兜底：Electron 自己就是 node
    const version2 = probe(process.execPath, ['-v'], { ELECTRON_RUN_AS_NODE: '1' });
    nodeToolCache = { cmd: process.execPath, asNode: true, version: version2 };
    return nodeToolCache;
}

function nodeEnv(extraEnv) {
    const tool = nodeTool();
    const env = Object.assign({}, process.env, NODE_ENV_BASE);
    if (tool.asNode) {
        env.ELECTRON_RUN_AS_NODE = '1';
        env.ELECTRON_NO_ASAR = '1';
    }
    return Object.assign(env, extraEnv || {});
}

function toolVersions() {
    const tool = nodeTool();
    return {
        node: tool.version || null,
        npm: probe('npm', ['-v']),
        builtin: tool.asNode,
        runtime: tool.asNode ? 'Electron 内置 Node' : '系统 Node'
    };
}

// 在 node_modules 里逐层向上找一个模块文件（workspaces 会把依赖提升到仓库根）
function findModule(startDir, rel) {
    let dir = startDir;
    for (let i = 0; i < 8; i++) {
        const p = path.join(dir, 'node_modules', rel);
        if (exists(p)) return p;
        const up = path.dirname(dir);
        if (up === dir) break;
        dir = up;
    }
    return null;
}

function webpackCli(dir) {
    return findModule(dir, path.join('webpack-cli', 'bin', 'cli.js'))
        || findModule(dir, path.join('webpack', 'bin', 'webpack.js'));
}

// ---------------------------------------------------------------- 指纹

function hashTree(hash, dir, depth) {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    entries.sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (SKIP_DIRS.has(entry.name)) continue;
            hashTree(hash, full, depth + 1);
        } else if (entry.isFile()) {
            let st;
            try { st = fs.statSync(full); } catch (e) { continue; }
            hash.update(full);
            hash.update('|' + st.size + '|' + Math.round(st.mtimeMs) + '\n');
        }
    }
}

// 影响网页产物的所有输入
function fingerprint(guiDir) {
    const root = projectRootOf(guiDir);
    const hash = crypto.createHash('sha1');
    hash.update('v4\n');

    // 编辑器源码 + 静态资源
    hashTree(hash, path.join(guiDir, 'src'), 0);
    hashTree(hash, path.join(guiDir, 'static'), 0);
    for (const f of ['webpack.config.js', 'package.json', '.babelrc', 'babel.config.js']) {
        const p = path.join(guiDir, f);
        if (!exists(p)) continue;
        const st = fs.statSync(p);
        hash.update(f + '|' + st.size + '|' + Math.round(st.mtimeMs) + '\n');
    }

    // 六个内核包：源码 + 预编译产物（dist/web 是被 gui 直接引用的）
    for (const pkg of ['scratch-vm', 'scratch-render', 'scratch-blocks', 'scratch-paint', 'scratch-audio', 'scratch-parser']) {
        const dir = path.join(root, 'packages', pkg);
        if (!exists(dir)) continue;
        hashTree(hash, path.join(dir, 'src'), 0);
        hashTree(hash, path.join(dir, 'dist'), 0);
        // ASTO: scratch-blocks 的 core/（含 css.js 菜单/图标样式）直接参与 gui 编译，
        // 必须纳入指纹，否则只改 core 样式时缓存会误命中、改动不生效。
        if (pkg === 'scratch-blocks') hashTree(hash, path.join(dir, 'core'), 0);
        for (const f of ['package.json', 'blocks_compressed.js', 'vertical.js', 'shim']) {
            const p = path.join(dir, f);
            if (exists(p) && fs.statSync(p).isFile()) {
                const st = fs.statSync(p);
                hash.update(p + '|' + st.size + '|' + Math.round(st.mtimeMs) + '\n');
            }
        }
    }

    return hash.digest('hex').slice(0, 16);
}

// ---------------------------------------------------------------- 缓存目录

function cacheRoot() {
    const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(base, 'ASTO', 'preview');
}

function cacheDirFor(fp) {
    return path.join(cacheRoot(), fp);
}

// 只留最近两份，其余尽力删除
function pruneCaches(keep) {
    const root = cacheRoot();
    let names;
    try { names = fs.readdirSync(root); } catch (e) { return; }
    const dirs = names
        .filter((n) => /^[0-9a-f]{16}$/.test(n))
        .map((n) => {
            const full = path.join(root, n);
            let t = 0;
            try { t = fs.statSync(full).mtimeMs; } catch (e) { /* 忽略 */ }
            return { n: n, t: t, full: full };
        })
        .sort((a, b) => b.t - a.t);

    for (const d of dirs) {
        if (keep.includes(d.n)) continue;
        try { fs.rmSync(d.full, { recursive: true, force: true }); } catch (e) { /* 忽略 */ }
    }
}

// ---------------------------------------------------------------- 内核产物

function maxMtime(dir, acc) {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return acc; }
    for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (SKIP_DIRS.has(entry.name) || entry.name === 'dist' || entry.name === 'build') continue;
            acc = maxMtime(full, acc);
        } else if (entry.isFile()) {
            try {
                const t = fs.statSync(full).mtimeMs;
                if (t > acc) acc = t;
            } catch (e) { /* 忽略 */ }
        }
    }
    return acc;
}

function isStale(pkgDir, outRel) {
    const out = path.join(pkgDir, outRel);
    if (!exists(out)) return true;
    const src = path.join(pkgDir, 'src');
    if (!exists(src)) return false;
    let outTime;
    try { outTime = fs.statSync(out).mtimeMs; } catch (e) { return true; }
    return maxMtime(src, 0) > outTime;
}

// ---------------------------------------------------------------- 子进程

function runCmd(cwd, cmd, args, timeoutMs, extraEnv) {
    return new Promise((resolve, reject) => {
        const ps = spawn(cmd, args, {
            cwd: cwd,
            env: nodeEnv(extraEnv),
            windowsHide: true
        });

        let tail = '';
        const timer = setTimeout(() => {
            try { ps.kill(); } catch (e) { /* 忽略 */ }
            reject(new Error('命令超时：' + cmd + ' ' + args.join(' ')));
        }, timeoutMs || 300000);

        const collect = (buf) => { tail = (tail + buf.toString()).slice(-3000); };
        procs.add(ps);
        ps.stdout.on('data', collect);
        ps.stderr.on('data', collect);
        ps.on('error', (err) => { clearTimeout(timer); procs.delete(ps); reject(err); });
        ps.on('exit', (code) => {
            clearTimeout(timer);
            procs.delete(ps);
            if (code === 0) resolve(tail);
            else reject(new Error(cmd + ' ' + args.join(' ') + ' 失败（退出码 ' + code + '）：' + tail.slice(-600)));
        });
    });
}

// ---------------------------------------------------------------- 精简编译配置

const CONFIG_NAME = '.se-preview.config.js';

function previewConfigSource() {
    return `/* 由 StartEditor 启动器临时生成，编译完即删除 */
const path = require('path');
const os = require('os');
const list = require('./webpack.config.js');
const configs = Array.isArray(list) ? list : [list];
const base = configs.find((c) => c.entry && c.entry.editor);
if (!base) throw new Error('webpack.config.js 里没有 editor 入口');

const babelCache = path.join(os.tmpdir(), 'ASTO-babel-cache');
const outDir = process.env.SE_PREVIEW_OUT;

// 给 babel-loader 挂磁盘缓存：第二次编译省掉大半转译时间
const withBabelCache = (rules) => rules.map((rule) => {
    const use = rule && rule.use;
    if (!use) return rule;
    const arr = Array.isArray(use) ? use : [use];
    let hit = false;
    const next = arr.map((item) => {
        const name = typeof item === 'string' ? item : (item && (item.loader || item.loaders));
        if (typeof name !== 'string' || name.indexOf('babel-loader') === -1) return item;
        hit = true;
        const opts = (item && (item.options || item.query)) || {};
        return {
            loader: (item && item.loader) || 'babel-loader',
            options: Object.assign({}, opts, { cacheDirectory: babelCache, cacheCompression: false })
        };
    });
    if (!hit) return rule;
    return Object.assign({}, rule, { use: Array.isArray(use) ? next : next[0] });
});

// 保留 editor 与 addons 两个 HTML 模板：editor 是主编辑器，addons 是「插件/拓展设置」
// 弹窗页（render-interface.jsx 里 window.open('addons.html') 会打开它）。
// 其余页面的 HtmlWebpackPlugin 会因为没有对应 entry 而报错，因此过滤掉。
const KEEP_HTML = ['editor.html', 'addons.html'];
const plugins = (base.plugins || []).filter((plugin) => {
    const name = plugin && plugin.constructor && plugin.constructor.name;
    if (name !== 'HtmlWebpackPlugin') return true;
    return plugin.options && KEEP_HTML.indexOf(plugin.options.filename) !== -1;
});

// addon-settings 入口必须一起编进去，否则 addons.html 引用的 JS 会 404。
const keepEntries = {};
['editor', 'addon-settings'].forEach((key) => {
    if (base.entry && base.entry[key]) keepEntries[key] = base.entry[key];
});

module.exports = Object.assign({}, base, {
    mode: 'development',
    devtool: false,
    entry: keepEntries,
    module: Object.assign({}, base.module, { rules: withBabelCache(base.module.rules) }),
    output: Object.assign({}, base.output, {
        path: outDir,
        filename: 'js/[name].js',
        chunkFilename: 'js/[name].js',
        publicPath: ''
    }),
    plugins: plugins,
    performance: { hints: false },
    stats: 'errors-warnings'
});
`;
}

async function compile(guiDir, outDir, onProgress) {
    const cli = webpackCli(guiDir);
    if (!cli) {
        throw new Error('源码目录里没有 webpack（node_modules 未安装），请先在 源码/ 执行一次 npm install');
    }
    const cfgPath = path.join(guiDir, CONFIG_NAME);
    fs.writeFileSync(cfgPath, previewConfigSource(), 'utf8');
    try {
        onProgress('正在编译当前源码…');
        await runCmd(guiDir, nodeTool().cmd, [cli, '--config', CONFIG_NAME], 12 * 60000, { SE_PREVIEW_OUT: outDir });
    } finally {
        try { fs.rmSync(cfgPath, { force: true }); } catch (e) { /* 忽略 */ }
    }
    // ASTO: 轻量语法检测——只做一次性的关键错误扫描，不做完整二次 lint，
    // 避免重复解析源码浪费资源（缓存命中时本函数根本不会执行）。
    // webpack 编译产物里若含这些标记，说明源码有语法/模块错误，提前友好报错。
    const mainBundle = path.join(outDir, 'js', 'editor.js');
    if (exists(mainBundle)) {
        try {
            const head = fs.readFileSync(mainBundle, 'utf8').slice(0, 4096);
            if (head.includes('Module build failed') || head.includes('SyntaxError:')) {
                throw new Error('源码存在语法错误，编译未通过。请检查最近修改的 JS/JSX 文件。');
            }
        } catch (e) {
            if (e.message.includes('语法错误')) throw e;
            // 读取失败不影响主流程，继续用下面的 editor.html 检查兜底
        }
    }
    if (!exists(path.join(outDir, 'editor.html'))) {
        throw new Error('编译结束但没有生成 editor.html');
    }
    // addons.html 是插件设置弹窗页，缺失时只记日志，不阻断主编辑器启动。
    if (!exists(path.join(outDir, 'addons.html'))) {
        onProgress('警告：未生成 addons.html（插件设置弹窗可能不可用）');
    }
}

// ---------------------------------------------------------------- 静态服务器

const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.ico': 'image/x-icon',
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.ogg': 'audio/ogg',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.ttf': 'font/ttf',
    '.map': 'application/json; charset=utf-8',
    '.wasm': 'application/wasm',
    '.hex': 'text/plain; charset=utf-8',
    '.sb3': 'application/zip'
};

// ---------------------------------------------------------------- 素材中继站
//
// ASTO: 造型库/舞台/音效素材统一连接 BILUP 素材库（assets.r2.bilup.org），
// 借鉴 bilup 桌面版的「素材本地化 + 本地 HTTP 服务」思路做成按需缓存：
// 前端把素材地址改成本地同源的 /asto-asset/<md5ext>，
// 本地服务器先查磁盘缓存，未命中再向 BILUP 上游拉取并落盘，之后所有请求都是本地秒开。
//
// 上游优先级（可配置）：
//   1) %LOCALAPPDATA%\ASTO\asset-mirrors.json —— 自定义镜像地址数组
//   2) 进程环境变量 ASTO_ASSET_MIRRORS —— 逗号分隔，便于临时覆盖
//   3) BILUP 素材库默认上游
// 镜像条目支持：含 {id} 的完整模板，或纯 host（自动补 BILUP 风格 /{id}）。
// 多个上游并发竞速，谁先拿到 200 用谁；全部失败再 302 回 BILUP，交给浏览器直连兜底。

const ASSET_RELAY_PREFIX = '/asto-asset/';
const ASSET_ID_RE = /^[0-9a-f]{32}\.[a-z0-9]+$/i;
const DEFAULT_ASSET_UPSTREAMS = [
    'https://assets.r2.bilup.org/{id}'
];
const assetInflight = new Map(); // id -> Promise，合并同一素材的并发请求

function assetCacheDir() {
    const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(base, 'ASTO', 'asset-cache');
}

function assetMirrorConfigPath() {
    const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(base, 'ASTO', 'asset-mirrors.json');
}

function readAssetUpstreams() {
    let list = null;
    try {
        const cfg = assetMirrorConfigPath();
        if (exists(cfg)) {
            const raw = JSON.parse(fs.readFileSync(cfg, 'utf8'));
            const arr = Array.isArray(raw) ? raw : (raw && raw.mirrors);
            if (Array.isArray(arr) && arr.length) list = arr;
        }
    } catch (e) { /* 配置损坏则忽略 */ }

    const envList = process.env.ASTO_ASSET_MIRRORS;
    if (envList) {
        const arr = String(envList).split(/[,;]/).map(s => s.trim()).filter(Boolean);
        if (arr.length) list = arr;
    }
    if (!list || !list.length) return DEFAULT_ASSET_UPSTREAMS.slice();

    return list.map((entry) => {
        const s = String(entry).trim();
        if (!s) return null;
        if (s.indexOf('{id}') !== -1) return s;
        return s.replace(/\/+$/, '') + '/{id}';
    }).filter(Boolean);
}

function fetchAssetOnce(url, redirects) {
    return new Promise((resolve, reject) => {
        let done = false;
        const finish = (fn, v) => { if (!done) { done = true; fn(v); } };
        let req;
        try {
            const client = url.indexOf('http://') === 0 ? http : https;
            req = client.get(url, {
                timeout: 15000,
                headers: { 'User-Agent': 'ASTO-Editor-AssetRelay/1.0' }
            }, (res) => {
                const code = res.statusCode || 0;
                if (code >= 300 && code < 400 && res.headers.location) {
                    res.resume();
                    if ((redirects || 0) >= 4) return finish(reject, new Error('too many redirects'));
                    let next = res.headers.location;
                    try { next = new URLClass(next, url).href; } catch (e) { /* 保持原样 */ }
                    return fetchAssetOnce(next, (redirects || 0) + 1)
                        .then(v => finish(resolve, v), e => finish(reject, e));
                }
                if (code !== 200) {
                    res.resume();
                    return finish(reject, new Error('HTTP ' + code));
                }
                const chunks = [];
                res.on('data', (c) => chunks.push(c));
                res.on('end', () => {
                    const buf = Buffer.concat(chunks);
                    if (!buf.length) return finish(reject, new Error('empty body'));
                    finish(resolve, buf);
                });
                res.on('error', (e) => finish(reject, e));
            });
        } catch (e) { return finish(reject, e); }
        req.on('timeout', () => { try { req.destroy(); } catch (e) { /* 忽略 */ } finish(reject, new Error('timeout')); });
        req.on('error', (e) => finish(reject, e));
    });
}

function fetchAssetRelay(id) {
    const templates = readAssetUpstreams();
    const attempts = templates.map(tp => fetchAssetOnce(tp.replace('{id}', id), 0));
    return new Promise((resolve, reject) => {
        let settled = false;
        let remaining = attempts.length;
        const errs = [];
        attempts.forEach((p) => {
            p.then((buf) => {
                if (!settled) { settled = true; resolve(buf); }
            }).catch((e) => {
                errs.push(e && e.message);
                remaining -= 1;
                if (!settled && remaining === 0) {
                    reject(new Error(errs.join('; ') || 'all upstreams failed'));
                }
            });
        });
    });
}

function loadAssetRelay(id) {
    const cached = path.join(assetCacheDir(), id);
    if (exists(cached)) {
        try { return Promise.resolve(fs.readFileSync(cached)); } catch (e) { /* 读失败则重拉 */ }
    }
    if (assetInflight.has(id)) return assetInflight.get(id);
    const p = fetchAssetRelay(id).then((buf) => {
        try {
            fs.mkdirSync(assetCacheDir(), { recursive: true });
            fs.writeFileSync(cached, buf);
        } catch (e) { /* 缓存失败不影响本次返回 */ }
        assetInflight.delete(id);
        return buf;
    }).catch((e) => {
        assetInflight.delete(id);
        throw e;
    });
    assetInflight.set(id, p);
    return p;
}

function handleAssetRelay(id, req, res) {
    if (!ASSET_ID_RE.test(id)) {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('bad asset id');
        return;
    }
    const ext = path.extname(id).toLowerCase();
    const type = MIME[ext] || 'application/octet-stream';
    loadAssetRelay(id).then((buf) => {
        res.writeHead(200, {
            'Content-Type': type,
            'Content-Length': buf.length,
            'Cache-Control': 'public, max-age=31536000, immutable',
            'Access-Control-Allow-Origin': '*'
        });
        if (req.method === 'HEAD') { res.end(); return; }
        res.end(buf);
    }).catch(() => {
        // 上游全挂：302 到 BILUP 素材库，交给浏览器/系统代理兜底，避免本地缓存里留下坏文件
        res.writeHead(302, {
            'Location': 'https://assets.r2.bilup.org/' + id,
            'Cache-Control': 'no-store'
        });
        res.end();
    });
}

function freePort() {
    return new Promise((resolve) => {
        let p = 8601;
        const tryNext = () => {
            if (p > 8620) return resolve(0);
            const socket = net.connect({ host: '127.0.0.1', port: p });
            let done = false;
            const finish = (free) => {
                if (done) return;
                done = true;
                try { socket.destroy(); } catch (e) { /* 忽略 */ }
                if (free) resolve(p);
                else { p += 1; tryNext(); }
            };
            socket.setTimeout(500);
            socket.once('connect', () => finish(false));
            socket.once('timeout', () => finish(true));
            socket.once('error', () => finish(true));
        };
        tryNext();
    });
}

function serveDir(root) {
    if (server && serverDir === root && port) return Promise.resolve(port);
    if (server) { try { server.close(); } catch (e) { /* 忽略 */ } server = null; }

    return freePort().then((p) => {
        if (!p) throw new Error('8601-8620 端口都被占用了');
        server = http.createServer((req, res) => {
            let urlPath;
            try { urlPath = decodeURIComponent(req.url.split('?')[0]); } catch (e) { urlPath = '/'; }
            if (urlPath === '/' || urlPath === '') urlPath = '/editor.html';

            // ASTO: 素材中继站 —— 同源路由，前端素材 URL 走这里，本地缓存 + 上游竞速
            if (urlPath.indexOf(ASSET_RELAY_PREFIX) === 0) {
                handleAssetRelay(urlPath.slice(ASSET_RELAY_PREFIX.length), req, res);
                return;
            }

            const target = path.normalize(path.join(root, urlPath));
            const rel = path.relative(root, target);
            if (rel.startsWith('..') || path.isAbsolute(rel)) {
                res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
                res.end('forbidden');
                return;
            }

            fs.stat(target, (err, st) => {
                if (err || !st.isFile()) {
                    // 前端路由（/#123456）由客户端处理，其余都当 404
                    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
                    res.end('not found');
                    return;
                }
                const type = MIME[path.extname(target).toLowerCase()] || 'application/octet-stream';
                res.writeHead(200, {
                    'Content-Type': type,
                    'Content-Length': st.size,
                    'Cache-Control': 'no-store',
                    'Document-Isolation-Policy': 'isolate-and-credentialless'
                });
                if (req.method === 'HEAD') { res.end(); return; }
                const stream = fs.createReadStream(target);
                stream.on('error', () => { try { res.destroy(); } catch (e) { /* 忽略 */ } });
                stream.pipe(res);
            });
        });

        return new Promise((resolve, reject) => {
            server.once('error', reject);
            server.listen(p, '127.0.0.1', () => {
                port = p;
                serverDir = root;
                resolve(p);
            });
        });
    });
}

// ---------------------------------------------------------------- 主流程

// 内核预编译产物（vm / render 的 dist/web）是所有产物共用的，缺了或旧了先补
async function ensureKernels(guiDir, onProgress) {
    const root = projectRootOf(guiDir);
    const kernels = [
        { name: 'scratch-render', out: path.join('dist', 'web', 'scratch-render.js') },
        { name: 'scratch-vm', out: path.join('dist', 'web', 'scratch-vm.js') }
    ];
    for (const kernel of kernels) {
        const dir = path.join(root, 'packages', kernel.name);
        if (!exists(dir)) continue;
        if (!isStale(dir, kernel.out)) continue;
        const cli = webpackCli(dir);
        if (!cli) throw new Error(kernel.name + ' 缺少 webpack 依赖（node_modules 未安装）');
        onProgress('源码有更新，正在编译 ' + kernel.name + '…');
        await runCmd(dir, nodeTool().cmd, [cli, '--progress', '--bail'], 8 * 60000);
    }

    const generated = path.join(guiDir, 'src', 'generated', 'microbit-hex-url.cjs');
    if (!exists(generated)) {
        onProgress('正在生成 micro:bit 资源…');
        await runCmd(guiDir, nodeTool().cmd, [path.join(guiDir, 'scripts', 'prepublish.mjs')], 180000);
    }
}

let state = { phase: 'idle', url: null, dir: null, fp: null, cached: false };

async function prepare(bases, onProgress) {
    const guiDir = findGuiDir(bases);
    if (!guiDir) throw new Error('没有找到源码目录：源码/packages/scratch-gui');

    onProgress('检查运行时…');
    const tools = toolVersions();
    if (!tools.node) throw new Error('没有可用的 Node 运行时，无法从源码编译');

    state = { phase: 'checking', url: null, dir: null, fp: null, cached: false };

    // 内核产物不缺且不旧时，这一步几乎零开销
    await ensureKernels(guiDir, onProgress);

    onProgress('比对源码变更…');
    const fp = fingerprint(guiDir);
    state.fp = fp;
    const dir = cacheDirFor(fp);

    if (exists(path.join(dir, 'editor.html'))) {
        onProgress('命中编译缓存，正在启动…');
        state.cached = true;
    } else {
        const tmp = dir + '.tmp-' + process.pid;
        try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* 忽略 */ }
        await compile(guiDir, tmp, onProgress);
        try {
            fs.rmSync(dir, { recursive: true, force: true });
        } catch (e) { /* 忽略 */ }
        fs.mkdirSync(path.dirname(dir), { recursive: true });
        fs.renameSync(tmp, dir);
        pruneCaches([fp]);
        state.cached = false;
    }

    const p = await serveDir(dir);
    const url = 'http://127.0.0.1:' + p + '/editor.html';
    state = { phase: 'ready', url: url, dir: dir, fp: fp, cached: state.cached };
    return { guiDir: guiDir, port: p, url: url, dir: dir, cached: state.cached, fp: fp };
}

function stop() {
    // 编译中的 webpack 进程也要一起收掉，否则关掉启动器后它还在后台跑
    for (const ps of Array.from(procs)) {
        try {
            if (IS_WIN) spawnSync('taskkill', ['/pid', String(ps.pid), '/T', '/F'], { windowsHide: true });
            else ps.kill('SIGTERM');
        } catch (e) { /* 忽略 */ }
    }
    procs.clear();

    if (child && child.pid) {
        try {
            if (IS_WIN) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
            else child.kill('SIGTERM');
        } catch (e) { /* 忽略 */ }
        child = null;
    }
    if (server) {
        try { server.close(); } catch (e) { /* 忽略 */ }
        server = null;
    }
    serverDir = null;
    port = 0;
}

function isAlive(p) {
    return new Promise((resolve) => {
        const req = http.get({ host: '127.0.0.1', port: p, path: '/editor.html', timeout: 2500 }, (res) => {
            res.resume();
            resolve(res.statusCode === 200 || res.statusCode === 304);
        });
        req.on('timeout', () => { req.destroy(); resolve(false); });
        req.on('error', () => resolve(false));
    });
}

module.exports = {
    findGuiDir,
    projectRootOf,
    toolVersions,
    prepare,
    stop,
    isAlive,
    stateOf: () => state,
    cacheRoot,
    fingerprint
};
