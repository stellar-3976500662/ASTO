/**
 * Bilup 协作内核所需的轻量辅助函数。
 * 光标图标、快捷键解析、头像、加入前安全还原点、活动描述。
 */
import RestorePointAPI from '../tw-restore-point-api';

const CURSOR_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">' +
    '<path d="M4 2.5L4 19.5L8.8 15.2L12 22L14.8 20.7L11.6 14L18 14Z" ' +
    'fill="#ffffff" stroke="#1a1a1a" stroke-width="1.6" stroke-linejoin="round"/>' +
    '</svg>';
export const CURSOR_ICON = 'data:image/svg+xml;base64,' + btoa(CURSOR_SVG);

/** 解析快捷键字符串，例如 "Ctrl+Shift+C" 或 "/" */
export function parseShortcut (combo) {
    const parts = String(combo || '').toLowerCase().split('+').map(s => s.trim()).filter(Boolean);
    const result = {ctrl: false, alt: false, shift: false, key: ''};
    parts.forEach(part => {
        if (part === 'ctrl' || part === 'control' || part === 'cmd' || part === 'meta') result.ctrl = true;
        else if (part === 'alt' || part === 'option') result.alt = true;
        else if (part === 'shift') result.shift = true;
        else result.key = part;
    });
    return result;
}

/** 根据 handle 生成确定性本地头像，不依赖外部服务 */
export function getAvatarUrl (user) {
    const handle = user && user.handle;
    if (typeof handle !== 'string' || !handle) return null;
    let hash = 0;
    for (let i = 0; i < handle.length; i++) {
        hash = (Math.imul(31, hash) + handle.charCodeAt(i)) | 0;
    }
    const hue = Math.abs(hash) % 360;
    const initial = handle.slice(0, 1).toUpperCase();
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">` +
        `<rect width="32" height="32" rx="16" fill="hsl(${hue}, 58%, 52%)"/>` +
        `<text x="16" y="22" text-anchor="middle" font-family="sans-serif" font-size="16" fill="#fff">${initial}</text>` +
        '</svg>';
    return 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(svg)));
}

/** 加入协作房间前自动创建一个安全还原点，避免同步异常时丢失本地作品 */
export async function createSafetyRestorePoint (vm, label) {
    if (!vm || typeof vm.saveProjectSb3DontZip !== 'function') return;
    try {
        await RestorePointAPI.createRestorePoint(vm, label || 'Before joining collaboration', 1);
    } catch (e) {
        console.warn('[Collab] 无法创建安全还原点：', e);
    }
}

/** 描述成员正在编辑的内容（角色 / 代码 / 造型 / 声音） */
export function describeActivity (vm, activity, formatMessage) {
    if (!activity || !vm || !vm.runtime) return '';
    const targetId = activity.targetId;
    const target = targetId && vm.runtime.getTargetById
        ? vm.runtime.getTargetById(targetId)
        : null;
    const name = target ? target.getName() : '';
    const tab = activity.tab || 0;
    const tabNames = ['代码', '造型', '声音'];
    if (name) {
        return `${name} · ${tabNames[tab] || tabNames[0]}`;
    }
    return tabNames[tab] || '';
}
