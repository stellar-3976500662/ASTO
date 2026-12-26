/**
 * ASTO: 最小化弹窗注册表。
 *
 * 弹窗通过 Portal 渲染到 body，而左侧标签栏在 GUI 组件树里，二者无法直接通信。
 * 这个模块作为桥梁：弹窗最小化时把自己注册进来，GUI 标签栏订阅列表并在左侧
 * 渲染对应的标签按钮；点击标签调用 restore() 让弹窗恢复。
 */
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
 *  icon 为 React 节点（弹窗标题栏图标），标签栏直接复用，保证图标一致。 */
const registerMinimized = ({title, icon, onRestore}) => {
    const id = nextId++;
    windows = [...windows, {id, title, icon, onRestore}];
    emit();
    return id;
};

/** 注销一个最小化窗口 */
const unregisterMinimized = id => {
    windows = windows.filter(w => w.id !== id);
    emit();
};

/** 恢复一个最小化窗口（点击左侧标签时调用） */
const restoreMinimized = id => {
    const target = windows.find(w => w.id === id);
    if (target) {
        windows = windows.filter(w => w.id !== id);
        emit();
        target.onRestore();
    }
};

/* ---- ASTO: 活跃窗口层级跟踪。用于判断哪个窗口是顶层（显示正常），
   其余窗口标题栏灰化、内容半透明。所有 AstoWindow 实例共享这里的最高 z。 ---- */
const activeListeners = new Set();
const countListeners = new Set();
let activeWindows = new Map(); // id -> {z, onChange}
let nextActiveId = 1;
let broadcastScheduled = false;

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
const registerActive = (z, onChange, getRect) => {
    const id = nextActiveId++;
    activeWindows.set(id, {z, onChange, getRect});
    notifyCount();
    broadcastActive();
    return {id, unregister: () => {
        activeWindows.delete(id);
        notifyCount();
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

export {
    subscribe, registerMinimized, unregisterMinimized, restoreMinimized,
    registerActive, updateActiveZ, subscribeActive, getActiveCount,
    subscribeActiveCount, getLastWindowRect
};
