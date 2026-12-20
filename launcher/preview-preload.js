'use strict';

// 桌面端预览窗口的 preload。只做两件事：
//   1) 通过 contextBridge 暴露 window.astoShell，供编辑器菜单栏画窗口按钮；
//   2) 给 <html> 打上 asto-desktop / asto-maximized 状态类。
//
// 不注入任何 CSS —— 窗口透明底、圆角、最小化宽度等样式全部在编辑器源码
// (components/gui/gui.css) 里，用这些状态类作作用域。网页版没有这些类，
// 行为完全不变。

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('astoShell', {
    platform: process.platform,
    minimize: () => ipcRenderer.send('pwin:min'),
    toggleMaximize: () => ipcRenderer.send('pwin:max'),
    close: () => ipcRenderer.send('pwin:close'),
    feedback: () => ipcRenderer.invoke('asto:feedback'),
    // 网易云 API（主进程代理，无跨域）：astoShell.netease({action:'search', keyword:'周杰伦'})
    netease: args => ipcRenderer.invoke('asto:netease', args)
});

// 音乐盒音源桥：与构建器产物保持同一契约 window.astoMusic.netease(查询串)。
// 音源接口不带 CORS 头，必须走主进程，否则渲染进程一律被浏览器拦下。
contextBridge.exposeInMainWorld('astoMusic', {
    netease: query => ipcRenderer.invoke('asto:music', query)
});

function markDesktop () {
    const root = document.documentElement;
    if (root) root.classList.add('asto-desktop');
}

function syncMaxState (isMax) {
    const root = document.documentElement;
    if (root) root.classList.toggle('asto-maximized', !!isMax);
}

ipcRenderer.on('pwin:maxstate', (event, isMax) => syncMaxState(isMax));
setTimeout(() => {
    try {
        const p = ipcRenderer.invoke('pwin:ismax');
        if (p && typeof p.then === 'function') p.then(syncMaxState).catch(() => {});
    } catch (e) { /* 忽略 */ }
}, 200);

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', markDesktop, { once: true });
} else {
    markDesktop();
}
