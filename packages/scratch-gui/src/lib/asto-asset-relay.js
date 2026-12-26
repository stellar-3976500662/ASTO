/**
 * ASTO 素材中继站（前端适配层）
 *
 * 造型库/舞台/音效素材统一连接 BILUP 素材库（assets.r2.bilup.org）。
 * 桌面端编辑器由本地 HTTP 服务器以同源方式提供，
 * 因此把素材地址改写成同源的 /asto-asset/<md5ext>，由本地服务器做
 * 磁盘缓存 + 上游竞速（见 launcher/preview.js）。
 *
 * 只有在桌面端（本地预览服务器）下才启用中继；网页版或其它来源
 * 直接走 BILUP 素材库地址。
 */

const RELAY_PREFIX = '/asto-asset/';
const BILUP_ASSET_HOST = 'https://assets.r2.bilup.org';

/**
 * 当前页面是否由本地中继服务器提供。
 * 桌面端预览地址形如 http://127.0.0.1:8601/editor.html。
 */
const isRelayAvailable = () => {
    if (typeof window === 'undefined' || !window.location) return false;
    const {protocol, hostname} = window.location;
    if (protocol !== 'http:' && protocol !== 'https:') return false;
    return hostname === '127.0.0.1' || hostname === 'localhost';
};

/**
 * 把素材 md5ext 转成最终加载地址。
 * @param {string} md5ext 形如 b5f19cd58597e8e7e9c8e0fdf9c5e2f4.svg
 * @param {boolean} useCdnSubDomain 保留兼容参数，BILUP 素材库统一主域
 * @param {string} [fallbackBase] 非桌面端兜底 host，缺省为 BILUP 素材库
 * @returns {string}
 */
const getAssetURL = (md5ext, useCdnSubDomain, fallbackBase) => {
    if (!md5ext) return '';
    if (isRelayAvailable()) return `${RELAY_PREFIX}${md5ext}`;
    const host = fallbackBase || BILUP_ASSET_HOST;
    return `${host.replace(/\/+$/, '')}/${md5ext}`;
};

export {isRelayAvailable, getAssetURL};
export default getAssetURL;
