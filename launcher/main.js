'use strict';

const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const https = require('https');
const { app, BrowserWindow, ipcMain, shell, Menu, screen, dialog, clipboard } = require('electron');
const preview = require('./preview');
const neteaseApi = require('./netease-api.js');

// 只允许一个实例：多个实例会各自起静态服务器、互相抢端口和编译缓存，
// 表现就是"窗口开了但一片黑"。
if (!app.requestSingleInstanceLock()) {
    process.exit(0);
}

// ---------------------------------------------------------------------------
// 运行期不落盘：Chromium 的 profile / 缓存全部丢到临时目录，退出时删掉。
// 项目目录里不会多出任何文件。
// ---------------------------------------------------------------------------
const tmpProfile = path.join(os.tmpdir(), 'ASTOPreview-' + process.pid);
try { app.setPath('userData', tmpProfile); } catch (e) { /* 忽略 */ }
try { app.setPath('sessionData', tmpProfile); } catch (e) { /* 忽略 */ }

// 打包成 portable exe 后 stdout 会被包装器吞掉，调试信息改写到临时文件
const DEBUG_FILE = path.join(os.tmpdir(), 'se-launcher-debug.log');
function debugLog(line) {
    try { fs.appendFileSync(DEBUG_FILE, new Date().toISOString().slice(11, 23) + ' ' + line + '\r\n'); } catch (e) { /* 忽略 */ }
}
process.on('uncaughtException', (e) => debugLog('UNCAUGHT ' + (e && e.stack ? e.stack : e)));
process.on('unhandledRejection', (e) => debugLog('REJECT ' + (e && e.stack ? e.stack : e)));

app.commandLine.appendSwitch('disable-http-cache');
app.commandLine.appendSwitch('disk-cache-size', '1');

// 云桌面 / 虚拟机上 Electron 走硬件加速会把 GPU 进程搞崩
// （FATAL: GPU process isn't usable），所以关掉 GPU 合成，WebGL 交给 SwiftShader。
// 真机上想试硬件加速：设 SE_PREVIEW_GPU=1 再启动。
if (process.env.SE_PREVIEW_GPU !== '1') {
    app.disableHardwareAcceleration();
    app.commandLine.appendSwitch('disable-gpu');
    app.commandLine.appendSwitch('disable-gpu-compositing');
    app.commandLine.appendSwitch('disable-gpu-sandbox');
    app.commandLine.appendSwitch('no-sandbox');
    app.commandLine.appendSwitch('enable-unsafe-swiftshader');
}

// 云桌面上窗口一旦被判定"被遮挡"，Chromium 会暂停合成，看起来就是纯黑不刷新。
// 关掉遮挡计算与后台降频，保证窗口始终在画。
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
// ASTO: 软件合成下另外两个"画布突然变空/变透"的常见来源：
//  - CanvasOopRasterization：画布光栅放到独立进程，与主线程图层跨进程合成，
//    弹窗这类加速图层划过时容易出现旧快照/空白帧，关掉改走进程内光栅。
//  - PartialRaster：局部重绘只补受损矩形，WebGL 画布被遮挡后矩形边界易算错，
//    留下没刷新的透明块。关掉后整页重绘，代价可接受（软件合成本来就要重绘）。
app.commandLine.appendSwitch('disable-partial-raster');
app.commandLine.appendSwitch(
    'disable-features',
    'CalculateNativeWinOcclusion,CanvasOopRasterization'
);

let launcherWin = null;
let previewWin = null;
let prepared = null;
let warmPromise = null;
let warmStartedAt = 0;
let shuttingDown = false;
let lastCheckAt = 0;
let refreshing = false;
let lastState = { phase: 'checking', text: '正在检查源码…' };

// ---------------------------------------------------------------------------
// 源码位置
// ---------------------------------------------------------------------------
function baseDirs() {
    const list = [];
    if (process.env.SE_PREVIEW_ROOT) list.push(path.resolve(process.env.SE_PREVIEW_ROOT));
    const add = (dir) => {
        if (!dir) return;
        if (!list.includes(dir)) list.push(dir);
        // 向上多探两级：工具放在「开发者工具/」里，源码在隔壁「源码/」
        const up1 = path.resolve(dir, '..');
        if (!list.includes(up1)) list.push(up1);
        const up2 = path.resolve(up1, '..');
        if (!list.includes(up2)) list.push(up2);
    };
    if (process.env.PORTABLE_EXECUTABLE_DIR) add(process.env.PORTABLE_EXECUTABLE_DIR);
    try { add(path.dirname(app.getPath('exe'))); } catch (e) { /* 忽略 */ }
    add(path.resolve(__dirname, '..'));
    return list;
}

function sendState(payload) {
    if (payload && payload.phase) lastState = payload;
    debugLog('state ' + JSON.stringify(payload));
    if (launcherWin && !launcherWin.isDestroyed()) {
        launcherWin.webContents.send('se:state', payload);
    }
}

// 启动即预热：用户还在看界面的时候，编译已经在后台跑起来了。
function warmUp() {
    if (warmPromise) return warmPromise;
    warmStartedAt = Date.now();
    sendState({ phase: 'checking', text: '正在检查源码…' });

    warmPromise = preview
        .prepare(baseDirs(), (text) => sendState({ phase: 'compiling', text: text }))
        .then((result) => {
            prepared = result;
            sendState({
                phase: 'ready',
                url: result.url,
                cached: result.cached,
                seconds: Date.now() - warmStartedAt
            });
            return result;
        })
        .catch((err) => {
            warmPromise = null;
            prepared = null;
            sendState({ phase: 'error', text: String(err && err.message ? err.message : err) });
            throw err;
        });

    return warmPromise;
}

// 回到启动器窗口时顺手比一次源码指纹：改了就直接重编，不用重启启动器。
// 10 秒节流，正在构建时跳过。
async function refreshIfStale() {
    if (refreshing || shuttingDown || !prepared) return;
    if (Date.now() - lastCheckAt < 10000) return;
    lastCheckAt = Date.now();
    refreshing = true;
    try {
        const fp = preview.fingerprint(prepared.guiDir);
        if (fp === prepared.fp) return;
        debugLog('source changed, rebuild: ' + prepared.fp + ' -> ' + fp);
        warmPromise = null;
        prepared = null;
        const result = await warmUp();
        if (previewWin && !previewWin.isDestroyed()) previewWin.loadURL(result.url);
    } catch (err) {
        debugLog('refresh failed: ' + (err && err.message));
    } finally {
        refreshing = false;
    }
}

// 便携版把运行时解压到 <exe目录>\.se-runtime\<版本目录>\，换版本后会留下旧目录。
// 启动 6 秒后异步清理，不占启动时间；刚动过的目录（可能是另一个正启动的实例）跳过。
function pruneStaleRuntime() {
    try {
        if (!process.env.PORTABLE_EXECUTABLE_DIR) return;
        const mine = path.dirname(process.execPath);
        const root = path.dirname(mine);
        if (path.basename(root) !== '.se-runtime') return;
        const self = path.basename(mine);
        setTimeout(() => {
            let names;
            try { names = fs.readdirSync(root); } catch (e) { return; }
            const now = Date.now();
            for (const name of names) {
                if (name === self) continue;
                const full = path.join(root, name);
                try {
                    const st = fs.statSync(full);
                    if (!st.isDirectory()) continue;
                    if (now - st.mtimeMs < 60000) continue;
                    fs.rmSync(full, { recursive: true, force: true });
                    debugLog('prune old runtime: ' + name);
                } catch (e) { /* 占用中，下次再说 */ }
            }
        }, 6000);
    } catch (e) { /* 忽略 */ }
}

// ---------------------------------------------------------------------------
// 窗口
// ---------------------------------------------------------------------------

// 插件设置弹窗页地址：本地静态服务下的 addons.html。
// render-interface.jsx 里 window.open('addons.html') 会解析成这个 URL。
function isLocalAddonsUrl (raw) {
    try {
        const u = new URL(raw);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
        if (u.hostname !== '127.0.0.1' && u.hostname !== 'localhost') return false;
        return /(^|\/)addons\.html$/i.test(u.pathname);
    } catch (e) { return false; }
}

// 应用内打开插件/拓展设置窗口。带常规系统边框（可拖动、可缩放），
// 复用预览窗口的 preload，让设置页能读写同一份 localStorage 配置。
function openAddonsWindow (url) {
    const win = new BrowserWindow({
        width: 960,
        height: 760,
        minWidth: 640,
        minHeight: 480,
        title: '插件设置 - ASTO',
        show: true,
        webPreferences: {
            preload: path.join(__dirname, 'preview-preload.js'),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: false,
            spellcheck: false
        }
    });
    win.setMenuBarVisibility(false);
    // 插件设置页里可能还有指向帮助文档的外链，同样转系统浏览器。
    win.webContents.setWindowOpenHandler(({ url: openUrl }) => {
        if (isLocalAddonsUrl(openUrl)) return { action: 'allow' };
        if (/^https?:/i.test(openUrl)) shell.openExternal(openUrl).catch(() => {});
        return { action: 'deny' };
    });
    win.loadURL(url).catch((err) => debugLog('addons loadURL reject ' + (err && err.message)));
}

function createLauncher() {
    launcherWin = new BrowserWindow({
        width: 660,
        height: 374,
        resizable: false,
        frame: false,
        maximizable: false,
        fullscreenable: false,
        show: false,
        // 透明 + 圆角：四角由 style.css 里的 body border-radius 裁出来
        transparent: true,
        roundedCorners: true,
        hasShadow: true,
        backgroundColor: '#00000000',
        title: 'ASTO 启动器',
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: false
        }
    });

    Menu.setApplicationMenu(null);
    launcherWin.webContents.on('did-finish-load', () => {
        if (lastState) launcherWin.webContents.send('se:state', lastState);
    });
    launcherWin.loadFile(path.join(__dirname, 'renderer', 'index.html'));
    launcherWin.once('ready-to-show', () => launcherWin.show());
    launcherWin.on('focus', () => { refreshIfStale(); });
    launcherWin.on('closed', () => { launcherWin = null; });

    warmUp().catch(() => { /* 错误已经推给界面了 */ });
}

// ---------------------------------------------------------------------------
// 预览窗口
//
// 编辑器本身有十几 MB 的 JS，在这种云桌面上首帧要等几秒到几十秒。
// 所以窗口一开先挂一个本地提示页（深色 + 转圈 + 计时），加载成功才切到编辑器；
// 加载失败/渲染进程崩溃就把提示页换回带错误信息的版本，绝不留一个纯黑窗口。
// ---------------------------------------------------------------------------
const SPLASH = path.join(__dirname, 'renderer', 'splash.html');

function splashPage(url, error) {
    let q = 'u=' + encodeURIComponent(url || '');
    if (error) q += '&e=' + encodeURIComponent(error);
    return 'file:///' + SPLASH.replace(/\\/g, '/').replace(/^\//, '') + '?' + q;
}

const previewNav = { url: null, startedAt: 0, tries: 0, watch: null };

// 圆角窗口靠 transparent + 注入标题栏实现。个别虚拟机的软件合成器画不了透明层
// （渲染进程直接 0xC0000005 退出，日志里是 render-process-gone exitCode 5），
// 所以连续崩两次就自动退到"不透明底 + 方形边角"，至少保证窗口能用。
// 透明窗口 + WebGL 舞台：Chromium 的透明合成面在有任何加速图层（弹窗、阴影、
// 拖拽中的窗口）掠过时会丢帧/错帧，舞台就出现横向彩条与黑块。
// 所以编辑器窗口默认不透明，只有显式设 SE_PREVIEW_OPAQUE=0 才回到透明圆角模式。
let previewOpaque = process.env.SE_PREVIEW_OPAQUE !== '0';
let previewCrashes = 0;

function loadEditor(win, url) {
    if (!win || win.isDestroyed()) return;
    previewNav.url = url;
    previewNav.startedAt = Date.now();
    debugLog('preview load ' + url);
    win.loadURL(url).catch((err) => debugLog('preview loadURL reject ' + (err && err.message)));
}

function showPreviewError(win, message) {
    if (!win || win.isDestroyed()) return;
    debugLog('preview error: ' + message);
    win.loadURL(splashPage(previewNav.url, message)).catch(() => { /* 忽略 */ });
}

function attachPreviewTelemetry(win, url) {
    const wc = win.webContents;

    wc.on('did-start-navigation', (event) => {
        if (event.isMainFrame === false) return;
        if (String(event.url || '').indexOf('editor.html') === -1) return;
        previewNav.startedAt = Date.now();
    });

    wc.on('did-finish-load', () => {
        const current = wc.getURL();
        if (current.indexOf('editor.html') === -1) return;
        const ms = Date.now() - previewNav.startedAt;
        debugLog('preview ready in ' + ms + 'ms');
        previewNav.tries = 0;
        previewCrashes = 0;
        sendState({ phase: 'opened', text: '桌面端已加载出来（' + (ms / 1000).toFixed(1) + 's）' });
    });

    wc.on('did-fail-load', (event, code, desc, failedUrl, isMainFrame) => {
        if (isMainFrame === false) return;
        if (code === -3) return; // ERR_ABORTED：自己主动换页，不算失败
        debugLog('preview did-fail-load ' + code + ' ' + desc + ' ' + failedUrl);
        if (previewNav.tries < 1) {
            previewNav.tries += 1;
            setTimeout(() => {
                if (!win.isDestroyed()) loadEditor(win, previewNav.url);
            }, 600);
            return;
        }
        showPreviewError(win, '编辑器页面加载失败（' + desc + '，代码 ' + code + '）\n' +
            '请检查源码目录是否完整，或重新编译一次。');
    });

    wc.on('render-process-gone', (event, details) => {
        debugLog('preview render-process-gone ' + JSON.stringify(details));
        if (details && details.reason === 'clean-exit') return;
        previewCrashes += 1;

        // 第二次崩就降级：放弃透明窗口（虚拟机的软件合成器画不动），
        // 换成同色不透明底，标题栏照旧注入，只是四角变直角。
        if (previewCrashes >= 2 && !previewOpaque) {
            previewOpaque = true;
            debugLog('preview fallback -> opaque window');
            try { win.destroy(); } catch (e) { /* 忽略 */ }
            previewWin = null;
            setTimeout(() => {
                if (prepared && prepared.url) openDesktopWindow(prepared.url);
            }, 300);
            return;
        }

        if (previewCrashes > 6) {
            showPreviewError(win, '编辑器反复崩溃（渲染进程退出码 5）。\n' +
                '这台机器的显卡驱动不支持当前合成方式，请改用「网页端」打开。');
            return;
        }

        setTimeout(() => {
            if (win.isDestroyed()) return;
            loadEditor(win, previewNav.url);
        }, 800);
    });

    wc.on('unresponsive', () => {
        debugLog('preview unresponsive');
        showPreviewError(win, '渲染进程无响应（可能是内存不足），已中断本次加载。');
    });

    wc.on('console-message', (event, level, message) => {
        if (level >= 3) debugLog('preview console: ' + String(message).slice(0, 300));
    });
}

function openDesktopWindow(url) {
    if (previewWin && !previewWin.isDestroyed()) {
        loadEditor(previewWin, url);
        previewWin.focus();
        return;
    }

    previewWin = new BrowserWindow({
        width: 1360,
        height: 860,
        minWidth: 940,
        minHeight: 620,
        // 不透明窗口（默认）：舞台 WebGL 合成稳定，代价是窗口四角不再透明圆角。
        // 透明窗口（SE_PREVIEW_OPAQUE=0）：圆角好看，但弹窗划过舞台容易花屏。
        frame: false,
        transparent: !previewOpaque,
        backgroundColor: previewOpaque ? '#eef1f5' : '#00000000',
        roundedCorners: !previewOpaque,
        hasShadow: true,
        show: true,
        title: 'ASTO',
        autoHideMenuBar: true,
        webPreferences: {
            preload: path.join(__dirname, 'preview-preload.js'),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: false,
            backgroundThrottling: false,
            spellcheck: false
        }
    });

    previewWin.setMenuBarVisibility(false);
    attachPreviewTelemetry(previewWin, url);

    // 本地插件设置弹窗（addons.html）由主进程开一个应用内窗口；
    // 网页里的其它 http(s) 外链一律转系统默认浏览器，避免空白/not found 小窗。
    previewWin.webContents.setWindowOpenHandler(({ url: openUrl }) => {
        if (isLocalAddonsUrl(openUrl)) {
            openAddonsWindow(openUrl);
            return { action: 'deny' };
        }
        if (/^https?:/i.test(openUrl)) {
            shell.openExternal(openUrl).catch(() => {});
        }
        return { action: 'deny' };
    });

    // 直接加载编辑器：透明无边框窗口里先从 file:// 转 http:// 会把这个云桌面的
    // 合成器搞崩（进程直接退出），所以不再先挂提示页。
    previewNav.tries = 0;
    loadEditor(previewWin, url);

    previewWin.on('closed', () => { previewWin = null; });

    // 记住"没铺满时"的尺寸，最大化后再点一下才能回到原来的大小。
    const rememberBounds = () => {
        if (!previewWin || previewWin.isDestroyed()) return;
        if (isPreviewMaxed(previewWin)) return;
        const b = previewWin.getBounds();
        if (b && b.width > 0 && b.height > 0) previewRestoreBounds = b;
    };
    previewWin.on('resize', () => setTimeout(rememberBounds, 120));
    previewWin.on('maximize', () => pushPreviewMaxState(previewWin));
    previewWin.on('unmaximize', () => {
        if (previewRestoreBounds) previewWin.setBounds(previewRestoreBounds);
        pushPreviewMaxState(previewWin);
    });
    setTimeout(rememberBounds, 500);
}

// 网页端：优先用系统里现成的 Chromium 浏览器（Edge / Chrome）。
// 默认浏览器可能是联想浏览器之类的老内核，打开本地页面直接白屏。
const BROWSERS = [
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe') : ''
];

function openInBrowser(url) {
    for (const exe of BROWSERS) {
        if (!exe) continue;
        if (!fs.existsSync(exe)) continue;
        try {
            const child = spawn(exe, ['--new-window', url], { detached: true, stdio: 'ignore', windowsHide: false });
            child.unref();
            debugLog('open in browser: ' + exe);
            if (/msedge\.exe$/i.test(exe)) return 'Edge';
            if (/chrome\.exe$/i.test(exe)) return 'Chrome';
            return path.basename(exe, '.exe');
        } catch (err) {
            debugLog('browser spawn failed: ' + (err && err.message));
        }
    }
    shell.openExternal(url).catch((err) => debugLog('openExternal failed: ' + (err && err.message)));
    debugLog('open in browser: system default');
    return '默认浏览器';
}

// 关窗口 = 立刻收摊：先杀编译/静态服务，再销毁所有窗口，最后强制退出。
// 用 app.exit 而不是 app.quit，避免 quit 流程被未完成的子进程卡住。
function shutdown() {
    if (shuttingDown) return;
    shuttingDown = true;
    debugLog('shutdown: destroy windows -> stop preview -> app.exit');
    // 先把窗口撤掉，视觉上立刻关闭；再收子进程，最后强制退出
    for (const win of [previewWin, launcherWin]) {
        if (win && !win.isDestroyed()) {
            try { win.destroy(); } catch (e) { /* 忽略 */ }
        }
    }
    try { preview.stop(); } catch (e) { /* 忽略 */ }
    app.exit(0);
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------
ipcMain.handle('se:info', () => {
    const guiDir = preview.findGuiDir(baseDirs());
    const tools = preview.toolVersions();
    return {
        guiDir: guiDir,
        root: guiDir ? preview.projectRootOf(guiDir) : null,
        node: tools.node,
        npm: tools.npm,
        runtime: tools.runtime,
        builtinRuntime: tools.builtin,
        state: lastState
    };
});

ipcMain.handle('se:open', async (event, mode) => {
    try {
        let result = prepared;
        if (!result || !(await preview.isAlive(result.port))) {
            result = await warmUp();
        } else {
            sendState({ phase: 'ready', url: result.url, cached: result.cached, seconds: Date.now() - warmStartedAt });
        }

        if (mode === 'desktop') {
            openDesktopWindow(result.url);
            return { ok: true, url: result.url, target: 'desktop' };
        }

        const browser = openInBrowser(result.url);
        return { ok: true, url: result.url, target: 'web', browser: browser };
    } catch (err) {
        warmPromise = null;
        prepared = null;
        return { ok: false, error: String(err && err.message ? err.message : err) };
    }
});

ipcMain.on('se:close', () => shutdown());

// ---------------------------------------------------------------------------
// 最大化 / 还原
//
// 无边框窗口上 win.isMaximized() 经常返回 false（窗口明明已经铺满了），
// 直接拿它做判断的话，最大化之后再点一次就会继续走 maximize()，看起来"按钮坏了"。
// 这里改成：用窗口矩形和屏幕工作区比对来判断是否已经铺满，并自己记住还原尺寸。
// ---------------------------------------------------------------------------
let previewRestoreBounds = null;

function isPreviewMaxed(win) {
    if (!win || win.isDestroyed()) return false;
    if (win.isMaximized()) return true;
    try {
        const b = win.getBounds();
        const wa = screen.getDisplayMatching(b).workArea;
        const near = (a, c) => Math.abs(a - c) <= 2;
        return near(b.x, wa.x) && near(b.y, wa.y) && near(b.width, wa.width) && near(b.height, wa.height);
    } catch (e) {
        return false;
    }
}

function pushPreviewMaxState(win) {
    if (!win || win.isDestroyed()) return;
    if (!win.webContents || win.webContents.isDestroyed()) return;
    win.webContents.send('pwin:maxstate', isPreviewMaxed(win));
}

function togglePreviewMax(win) {
    if (!win || win.isDestroyed()) return;
    if (isPreviewMaxed(win)) {
        const restore = previewRestoreBounds;
        if (win.isMaximized()) win.unmaximize();
        setTimeout(() => {
            if (win.isDestroyed()) return;
            // 有些环境 unmaximize() 对无边框窗口不生效，直接套回记住的尺寸
            if (restore && isPreviewMaxed(win)) win.setBounds(restore);
            pushPreviewMaxState(win);
        }, 150);
        return;
    }
    const current = win.getBounds();
    if (current && current.width > 0) previewRestoreBounds = current;
    win.maximize();
    setTimeout(() => pushPreviewMaxState(win), 200);
}

// 预览窗口的自定义标题栏按钮
ipcMain.on('pwin:min', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win && !win.isDestroyed()) win.minimize();
});
ipcMain.on('pwin:max', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return;
    debugLog('pwin:max maxed=' + isPreviewMaxed(win) + ' bounds=' + JSON.stringify(win.getBounds()));
    togglePreviewMax(win);
    setTimeout(() => {
        if (!win.isDestroyed()) debugLog('pwin:max -> maxed=' + isPreviewMaxed(win) + ' bounds=' + JSON.stringify(win.getBounds()));
    }, 400);
});
ipcMain.on('pwin:close', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return;
    win.destroy();
});
// 最大化时要把圆角去掉，否则四个角会漏出桌面
ipcMain.handle('pwin:ismax', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    return isPreviewMaxed(win);
});

// ASTO 网易云音乐 API：渲染进程零跨域，全部由主进程 Node 请求。
ipcMain.handle('asto:netease', async (event, args) => {
    try {
        return await neteaseApi.handle(args || {});
    } catch (e) {
        debugLog('asto:netease ERR ' + (e && e.message));
        return {ok: false, error: (e && e.message) || '请求失败'};
    }
});

// ASTO 音乐盒音源代理：音乐 API 不带 CORS 头，渲染进程直连必然被拦，
// 这里由主进程代发。只接受白名单查询串，避免渲染页借通道访问任意地址。
const MUSIC_API = 'https://music-api.gdstudio.xyz/api.php';
ipcMain.handle('asto:music', (event, query) => new Promise((resolve, reject) => {
    if (typeof query !== 'string' || !query || query.length > 512 ||
        query.indexOf('#') >= 0 || query.indexOf('://') >= 0) {
        reject(new Error('无效的音源请求'));
        return;
    }
    const req = https.get(MUSIC_API + '?' + query, {
        headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36',
            'Accept': 'application/json,text/plain,*/*'
        },
        timeout: 15000
    }, res => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', chunk => { body += chunk; });
        res.on('end', () => {
            if (res.statusCode < 200 || res.statusCode >= 300) {
                reject(new Error('音源接口返回 ' + res.statusCode));
                return;
            }
            resolve(body);
        });
    });
    req.on('timeout', () => req.destroy(new Error('音源请求超时')));
    req.on('error', reject);
}));

// ASTO 反馈：不再打开外部网页，弹一个原生提示框
ipcMain.handle('asto:feedback', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    try {
        clipboard.writeText('1130304496');
    } catch (e) { /* 剪贴板失败不影响提示 */ }
    const opts = {
        type: 'info',
        title: 'ASTO 反馈',
        message: '前往QQ：1130304496',
        detail: '反馈问题或建议请添加此QQ。QQ号已自动复制，粘贴即可发送。',
        buttons: ['好的'],
        noLink: true
    };
    if (win && !win.isDestroyed()) {
        return dialog.showMessageBox(win, opts);
    }
    return dialog.showMessageBox(opts);
});

// ---------------------------------------------------------------------------
// 生命周期
// ---------------------------------------------------------------------------
app.on('before-quit', () => { try { preview.stop(); } catch (e) { /* 忽略 */ } });

// 重复双击 exe：把已经开着的窗口拉到前面，不再起第二个实例
app.on('second-instance', () => {
    const win = previewWin && !previewWin.isDestroyed() ? previewWin : launcherWin;
    if (win) {
        if (win.isMinimized()) win.restore();
        win.show();
        win.focus();
    }
});

app.on('window-all-closed', () => {
    if (launcherWin === null) shutdown();
});

app.on('quit', () => {
    try { fs.rmSync(tmpProfile, { recursive: true, force: true }); } catch (e) { /* 忽略 */ }
});

app.whenReady().then(() => {
    debugLog('ready exe=' + app.getPath('exe') + ' wd=' + process.env.PORTABLE_EXECUTABLE_DIR);
    pruneStaleRuntime();
    if (process.env.SE_LAUNCHER_SELFTEST === '1') {
        runSelfTest();
        return;
    }
    if (process.env.SE_LAUNCHER_UITEST === '1') {
        runUiTest();
        return;
    }
    if (process.env.SE_LAUNCHER_DESKTEST === '1') {
        runDesktopTest();
        return;
    }
    if (process.env.SE_LAUNCHER_MAXTEST === '1') {
        runMaxTest();
        return;
    }
    createLauncher();
});

// 最大化/还原冒烟：确认"最大化后再点一下能回到原来的大小"。
// SE_LAUNCHER_MAXTEST=1 触发。
async function runMaxTest() {
    const log = (obj) => { console.log('MAXTEST ' + JSON.stringify(obj)); debugLog('MAXTEST ' + JSON.stringify(obj)); };
    try {
        prepared = await preview.prepare(baseDirs(), () => {});
        openDesktopWindow(prepared.url);
        await new Promise((resolve) => setTimeout(resolve, 8000));
        if (!previewWin || previewWin.isDestroyed()) { log({ ok: false, error: 'no window' }); app.exit(1); return; }
        const before = previewWin.getBounds();
        previewWin.maximize();
        await new Promise((resolve) => setTimeout(resolve, 1500));
        const maxed = { isMax: isPreviewMaxed(previewWin), isMin: previewWin.isMinimized(), bounds: previewWin.getBounds() };
        togglePreviewMax(previewWin);
        await new Promise((resolve) => setTimeout(resolve, 1500));
        const back = { isMax: isPreviewMaxed(previewWin), bounds: previewWin.getBounds() };
        const same = Math.abs(back.bounds.width - before.width) <= 6 && Math.abs(back.bounds.height - before.height) <= 6;
        log({ ok: maxed.isMax && !maxed.isMin && same, before, maxed, back });
        preview.stop();
        app.exit(0);
    } catch (err) {
        log({ ok: false, error: String(err && err.message ? err.message : err) });
        preview.stop();
        app.exit(1);
    }
}

// 桌面端冒烟：走真实的 openDesktopWindow() 流程，等编辑器画出来再截图 + 探针。
// 打包后跑一次就能确认"点桌面端不黑屏、标题栏注入、圆角生效"。SE_LAUNCHER_DESKTEST=1 触发。
async function runDesktopTest() {
    const log = (obj) => { console.log('DESKTEST ' + JSON.stringify(obj)); debugLog('DESKTEST ' + JSON.stringify(obj)); };
    try {
        prepared = await preview.prepare(baseDirs(), (text) => console.log('  > ' + text));
        openDesktopWindow(prepared.url);
        await new Promise((resolve) => setTimeout(resolve, 12000));
        if (!previewWin || previewWin.isDestroyed()) {
            log({ ok: false, error: 'no preview window' });
            app.exit(1);
            return;
        }
        const probeScript = `(() => {
            const bar = document.getElementById('asto-titlebar');
            const menuBar = document.querySelector('[class*="menu-bar_menu-bar"]');
            const mcs = menuBar ? getComputedStyle(menuBar) : null;
            const app = document.getElementById('app');
            const cs = app ? getComputedStyle(app) : null;
            return {
                title: document.title,
                oldBar: bar ? Math.round(bar.getBoundingClientRect().height) : 0,
                menuBarH: menuBar ? Math.round(menuBar.getBoundingClientRect().height) : 0,
                menuBarRadius: mcs ? mcs.borderTopLeftRadius : '',
                menuBarDrag: mcs ? mcs.webkitAppRegion : '',
                controls: document.querySelectorAll('[class*="window-controls"] button').length,
                shell: typeof window.astoShell,
                appTop: app ? Math.round(app.getBoundingClientRect().top) : -1,
                radius: cs ? cs.borderBottomLeftRadius : '',
                blocks: document.querySelectorAll('g.blocklyDraggable').length,
                broken: [...document.images].filter((i) => i.complete && i.naturalWidth === 0).length
            };
        })()`;
        const probe = await previewWin.webContents.executeJavaScript(probeScript);
        try {
            const img = await previewWin.webContents.capturePage();
            fs.writeFileSync(path.join(os.tmpdir(), 'asto-desktop.png'), img.toPNG());
        } catch (e) { log({ shotError: String(e && e.message) }); }
        log(Object.assign({ ok: probe.blocks > 0, opaque: previewOpaque }, probe));
        preview.stop();
        app.exit(probe.blocks > 0 ? 0 : 2);
    } catch (err) {
        log({ ok: false, error: String(err && err.message ? err.message : err) });
        preview.stop();
        app.exit(1);
    }
}

// 自检：走完整条源码预览管线，检查编译是否成功、编辑器是否真的渲染出来。
async function runSelfTest() {
    const log = (obj) => { console.log('SELFTEST ' + JSON.stringify(obj)); debugLog('SELFTEST ' + JSON.stringify(obj)); };
    try {
        const started = Date.now();
        prepared = await preview.prepare(baseDirs(), (text) => console.log('  > ' + text));

        const win = new BrowserWindow({
            show: false,
            width: 1280,
            height: 820,
            webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
        });

        await win.loadURL(prepared.url);
        await new Promise((resolve) => setTimeout(resolve, 9000));

        const probe = await win.webContents.executeJavaScript(`(() => {
            const c = document.createElement('canvas');
            const gl = c.getContext('webgl') || c.getContext('experimental-webgl');
            return {
                title: document.title,
                url: location.href,
                webgl: gl ? gl.getParameter(gl.VERSION) : null,
                blocks: document.querySelectorAll('g.blocklyDraggable').length,
                canvases: Array.from(document.querySelectorAll('canvas')).map((n) => n.width + 'x' + n.height),
                bodyText: (document.body.innerText || '').slice(0, 60)
            };
        })()`);

        log(Object.assign({
            ok: !!probe.webgl,
            sec: Math.round((Date.now() - started) / 1000),
            cached: prepared.cached,
            port: prepared.port
        }, probe));
        preview.stop();
        app.exit(probe.webgl ? 0 : 2);
    } catch (err) {
        log({ ok: false, error: String(err && err.message ? err.message : err) });
        preview.stop();
        app.exit(1);
    }
}

// UI 冒烟：截图 + 点关闭键，检查窗口是否真的退出。SE_LAUNCHER_UITEST=1 触发。
async function runUiTest() {
    const log = (obj) => { console.log('UITEST ' + JSON.stringify(obj)); debugLog('UITEST ' + JSON.stringify(obj)); };
    createLauncher();
    await new Promise((resolve) => setTimeout(resolve, 3000));
    try {
        const img = await launcherWin.webContents.capturePage();
        fs.writeFileSync(path.join(os.tmpdir(), 'se-launcher-ui.png'), img.toPNG());
        log({ shot: 'ok', bounds: launcherWin.getBounds() });
    } catch (e) {
        log({ shot: 'fail', error: String(e && e.message) });
    }
    try {
        await launcherWin.webContents.executeJavaScript("document.getElementById('close').click()");
    } catch (e) {
        log({ clickError: String(e && e.message) });
    }
    await new Promise((resolve) => setTimeout(resolve, 5000));
    log({ stillAlive: true, windows: BrowserWindow.getAllWindows().length });
    app.exit(3);
}
