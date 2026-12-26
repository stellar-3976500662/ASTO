/**
 * ASTO: 窗口 / DOCK 枢纽注册表。
 *
 * 弹窗通过 Portal 渲染到 body，而菜单栏、DOCK 在 GUI 组件树里，二者无法直接通信。
 * 这个模块作为桥梁：
 *  - 最小化弹窗注册/恢复（兼容旧接口）
 *  - 活跃窗口快照（DOCK 显示运行程序、状态点、点击切换）
 *  - DOCK 图标锚点坐标（最小化吸入 / 恢复弹出的精准落点）
 *  - 启动来源坐标（新弹窗从菜单选项 / DOCK 图标处飞出）
 *  - 固定应用与最近文档持久化
 */
import {emit as busEmit} from './asto-tools-bus';

const listeners = new Set();
let windows = [];
let nextId = 1;

const emit = () => {
    const snapshot = windows.slice();
    listeners.forEach(listener => listener(snapshot));
};

/** 订阅最小化窗口列表变化，返回取消订阅函数 */
const subscribe = listener => {
    listeners.add(listener);
    listener(windows.slice()); // 立即同步当前值
    return () => listeners.delete(listener);
};

/** 注册一个最小化窗口，返回它的 id（用于后续注销）
 *  icon 为 React 节点（弹窗标题栏图标），DOCK 直接复用，保证图标一致。 */
const registerMinimized = ({title, icon, onRestore, key}) => {
    const id = nextId++;
    windows = [...windows, {id, key, title, icon, onRestore}];
    emit();
    return id;
};

/** 注销一个最小化窗口 */
const unregisterMinimized = id => {
    windows = windows.filter(w => w.id !== id);
    emit();
};

/** 恢复一个最小化窗口（点击 DOCK 图标时调用） */
const restoreMinimized = id => {
    const target = windows.find(w => w.id === id);
    if (target) {
        windows = windows.filter(w => w.id !== id);
        emit();
        target.onRestore();
    }
};

/* ---- ASTO: 活跃窗口层级与 DOCK 运行态 ---- */
const activeListeners = new Set();
const countListeners = new Set();
const windowListeners = new Set();
const pulseListeners = new Set();
const dockAnchors = new Map(); // key -> getRect

let activeWindows = new Map(); // id -> {z, onChange, getRect, title, icon, minimized, ...}
let nextActiveId = 1;
let broadcastScheduled = false;
let launchOrigin = null;
let lastPointer = null;

/** 当前打开的弹窗数量（舞台据此决定是否持续补绘） */
const getActiveCount = () => activeWindows.size;

const notifyCount = () => {
    const count = activeWindows.size;
    countListeners.forEach(listener => listener(count));
};

/** 订阅打开弹窗数量变化 */
const subscribeActiveCount = listener => {
    countListeners.add(listener);
    listener(activeWindows.size);
    return () => countListeners.delete(listener);
};

const getWindowSnapshot = () => {
    const list = [];
    activeWindows.forEach((w, id) => {
        list.push({
            id,
            key: w.key || `win-${id}`,
            title: w.title || '弹窗',
            icon: w.icon || null,
            minimized: !!w.minimized,
            z: w.z,
            onFocus: w.onFocus || null,
            onRestore: w.onRestore || null,
            onMinimize: w.onMinimize || null,
            onMaximize: w.onMaximize || null,
            onClose: w.onClose || null,
            preview: w.preview || null
        });
    });
    return list;
};

const notifyWindows = () => {
    const snapshot = getWindowSnapshot();
    windowListeners.forEach(listener => listener(snapshot));
};

/** 订阅全部活跃窗口（含最小化），DOCK 用来渲染运行程序与状态点 */
const subscribeWindows = listener => {
    windowListeners.add(listener);
    listener(getWindowSnapshot());
    return () => windowListeners.delete(listener);
};

/** 更新某个窗口的元信息（标题、图标、最小化状态等） */
const updateWindowMeta = (id, patch) => {
    const w = activeWindows.get(id);
    if (!w) return;
    Object.assign(w, patch);
    notifyWindows();
};

const topZ = () => {
    let top = -Infinity;
    activeWindows.forEach(w => { if (w.z > top) top = w.z; });
    return top;
};

/** 合帧广播当前顶层窗口 id，避免多个窗口点击时反复通知 */
const broadcastActive = () => {
    if (broadcastScheduled) return;
    broadcastScheduled = true;
    Promise.resolve().then(() => {
        broadcastScheduled = false;
        const top = topZ();
        let topId = -1;
        activeWindows.forEach((w, id) => { if (w.z === top) topId = id; });
        activeWindows.forEach(w => { if (w.onChange) w.onChange(topId); });
        activeListeners.forEach(listener => listener(topId));
    });
};

/** 注册一个活跃窗口，返回 id 和注销函数。getRect 供新弹窗做级联偏移定位。 */
const registerActive = (z, onChange, getRect, meta) => {
    const id = nextActiveId++;
    activeWindows.set(id, Object.assign({z, onChange, getRect}, meta || {}));
    notifyCount();
    notifyWindows();
    broadcastActive();
    return {id, unregister: () => {
        activeWindows.delete(id);
        notifyCount();
        notifyWindows();
        broadcastActive();
    }};
};

/** 更新某个活跃窗口的 z（点击置顶/恢复时调用） */
const updateActiveZ = (id, z) => {
    const w = activeWindows.get(id);
    if (!w) return;
    w.z = z;
    broadcastActive();
};

/** 订阅顶层窗口 id 变化（可选，供其它 UI 使用） */
const subscribeActive = listener => {
    activeListeners.add(listener);
    return () => activeListeners.delete(listener);
};

/** 取最近注册的活跃窗口几何，供新弹窗向右下级联偏移，避免遮挡上一个弹窗 */
const getLastWindowRect = () => {
    let last = null;
    activeWindows.forEach(w => {
        if (w.getRect) last = w.getRect();
    });
    return last;
};

/* ---- ASTO: DOCK 图标锚点与落点反馈 ---- */
const registerDockAnchor = (key, getRect) => {
    dockAnchors.set(key, getRect);
    return () => {
        if (dockAnchors.get(key) === getRect) dockAnchors.delete(key);
    };
};

/** 返回 DOCK 图标中心坐标（含原始 rect），供窗口吸气/弹出定位 */
const getDockAnchor = key => {
    const fn = dockAnchors.get(key);
    if (!fn) return null;
    const rect = fn();
    if (!rect) return null;
    return {
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
        rect
    };
};

/** 弹窗标题 → DOCK 固定应用 key，用于「从 DOCK 图标飞出」精准匹配 */
const APP_KEYS = {
    '打包器': 'packager',
    '插件设置': 'addons',
    '高级设置': 'settings',
    '终端': 'terminal',
    '音乐盒': 'musicbox',
    '八音盒': 'musicbox',
    '实时协作': 'collab'
};

const appKeyForTitle = title => APP_KEYS[title] || title || '';

const pulseDockItem = key => {
    pulseListeners.forEach(fn => fn(key));
};

const subscribePulse = listener => {
    pulseListeners.add(listener);
    return () => pulseListeners.delete(listener);
};

/* ---- ASTO: 新弹窗飞出起点（菜单选项 / DOCK 图标） ---- */
const setLaunchOrigin = point => {
    launchOrigin = point && typeof point.x === 'number' && typeof point.y === 'number' ?
        {x: point.x, y: point.y} : null;
};

const consumeLaunchOrigin = () => {
    const origin = launchOrigin || lastPointer;
    launchOrigin = null;
    return origin;
};

if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('pointerdown', e => {
        lastPointer = {x: e.clientX, y: e.clientY};
    }, true);
}

/* ---- ASTO: 书包展开高度联动 DOCK ---- */
const backpackListeners = new Set();
let backpackOffset = 0;

const setBackpackOffset = px => {
    const next = Math.max(0, Number(px) || 0);
    if (next === backpackOffset) return;
    backpackOffset = next;
    backpackListeners.forEach(fn => fn(backpackOffset));
};

const subscribeBackpackOffset = listener => {
    backpackListeners.add(listener);
    listener(backpackOffset);
    return () => backpackListeners.delete(listener);
};

/* ---- ASTO: 固定应用持久化（DOCK 不再显示最近文件） ---- */
const DOCK_PINS_KEY = 'asto:dock-pins';
const DOCK_RECENT_KEY = 'asto:dock-recent';
const DEFAULT_PINS = ['packager', 'addons', 'settings', 'terminal', 'musicbox', 'collab'];

const readJSON = (key, fallback) => {
    try {
        const raw = localStorage.getItem(key);
        if (!raw) return fallback;
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : fallback;
    } catch (e) {
        return fallback;
    }
};

const writeJSON = (key, value) => {
    try {
        localStorage.setItem(key, JSON.stringify(value));
    } catch (e) { /* 隐私模式忽略 */ }
};

const getDockPins = () => readJSON(DOCK_PINS_KEY, DEFAULT_PINS);
const setDockPins = pins => writeJSON(DOCK_PINS_KEY, pins.slice());
const getRecentDocs = () => [];
const subscribeRecentDocs = () => () => {};
/** DOCK 不再显示最近文件：清空历史记录，避免旧数据残留 */
const pushRecentDoc = () => {
    try {
        localStorage.removeItem(DOCK_RECENT_KEY);
    } catch (e) { /* 隐私模式忽略 */ }
};

/** 不再缓存作品二进制供最近文件重载，避免无谓内存占用 */
const pushRecentProject = () => {
    pushRecentDoc();
};

const getRecentProjectData = () => null;

const removeRecentDoc = () => {
    pushRecentDoc();
};

/* ---- ASTO: 终端批量窗口控制与一键打开全部弹窗 ---- */
const getWindows = () => getWindowSnapshot();

/** 批量关闭全部已打开弹窗（含最小化窗口） */
const closeAllWindows = () => {
    const list = getWindowSnapshot();
    list.forEach(w => { if (w.onClose) w.onClose(); });
    return list.length;
};

/** 批量最小化全部可见弹窗 */
const minimizeAllWindows = () => {
    const list = getWindowSnapshot().filter(w => !w.minimized);
    list.forEach(w => { if (w.onMinimize) w.onMinimize(); });
    return list.length;
};

/** 批量最大化全部弹窗；已最小化的窗口先还原，卷开动画结束后再最大化 */
const maximizeAllWindows = () => {
    const list = getWindowSnapshot();
    let count = 0;
    list.forEach(w => {
        if (!w.onMaximize) return;
        count += 1;
        if (w.minimized) {
            if (w.onRestore) {
                w.onRestore();
                const id = w.id;
                setTimeout(() => {
                    const live = getWindowSnapshot().find(item => item.id === id);
                    if (live && live.onMaximize) live.onMaximize();
                }, 520);
            }
        } else {
            w.onMaximize();
        }
    });
    return count;
};

/** 批量还原全部最小化弹窗 */
const restoreAllWindows = () => {
    const list = getWindowSnapshot().filter(w => w.minimized);
    list.forEach(w => { if (w.onRestore) w.onRestore(); });
    return list.length;
};

/** 编辑器内可通过终端一键打开的弹窗目录（GUI 负责派发对应 action） */
const OPENABLE_WINDOWS = [
    {id: 'packager', title: '打包器', aliases: ['packager', '打包器', '打包']},
    {id: 'addons', title: '插件设置', aliases: ['addons', '插件', '插件设置', '拓展设置']},
    {id: 'settings', title: '高级设置', aliases: ['settings', '设置', '高级设置']},
    {id: 'terminal', title: '终端', aliases: ['terminal', '终端', '命令行']},
    {id: 'musicbox', title: '音乐盒', aliases: ['musicbox', 'music', '音乐盒', '八音盒']},
    {id: 'collab', title: '实时协作', aliases: ['collab', '协作', '实时协作']},
    {id: 'extensionLibrary', title: '拓展库', aliases: ['extensions', 'extension', '拓展库', '扩展库']},
    {id: 'restorePoints', title: '恢复点', aliases: ['restore', '恢复点']},
    {id: 'spriteLibrary', title: '角色库', aliases: ['sprites', 'sprite', '角色库']},
    {id: 'costumeLibrary', title: '造型库', aliases: ['costumes', 'costume', '造型库', '背景库', 'backdrops']},
    {id: 'soundLibrary', title: '声音库', aliases: ['sounds', 'sound', '声音库']},
    {id: 'soundRecorder', title: '录音机', aliases: ['recorder', '录音机']},
    {id: 'fonts', title: '字体', aliases: ['fonts', '字体']}
];

const normalizeQuery = q => String(q || '').trim().toLowerCase().replace(/\s+/g, '');

const entryMatches = (entry, q) =>
    entry.aliases.some(alias => normalizeQuery(alias) === q) ||
    normalizeQuery(entry.title) === q ||
    normalizeQuery(entry.id) === q ||
    (q.length >= 2 && entry.aliases.some(alias => normalizeQuery(alias).indexOf(q) !== -1));

const findLaunchable = query => {
    const q = normalizeQuery(query);
    if (!q) return null;
    return OPENABLE_WINDOWS.find(entry => entryMatches(entry, q)) || null;
};

/** 请求打开指定弹窗；GUI 监听此事件并派发对应 action */
const openWindowById = id => {
    const entry = OPENABLE_WINDOWS.find(item => item.id === id);
    if (!entry) return false;
    busEmit('asto:open-window', entry.id);
    return true;
};

/** 一键打开编辑器中全部弹窗（逐个让出主线程，避免同时挂载卡顿） */
const openAllWindows = () => {
    busEmit('asto:open-all-windows');
    return OPENABLE_WINDOWS.length;
};

export {
    subscribe, registerMinimized, unregisterMinimized, restoreMinimized,
    registerActive, updateActiveZ, subscribeActive, getActiveCount,
    subscribeActiveCount, getLastWindowRect,
    subscribeWindows, updateWindowMeta, registerDockAnchor, getDockAnchor,
    pulseDockItem, subscribePulse, appKeyForTitle, setLaunchOrigin, consumeLaunchOrigin,
    getDockPins, setDockPins, getRecentDocs, subscribeRecentDocs, pushRecentDoc,
    removeRecentDoc, pushRecentProject, getRecentProjectData,
    setBackpackOffset, subscribeBackpackOffset,
    getWindows, closeAllWindows, minimizeAllWindows, maximizeAllWindows,
    restoreAllWindows, OPENABLE_WINDOWS, findLaunchable, openWindowById, openAllWindows
};
