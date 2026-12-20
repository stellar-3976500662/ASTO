/**
 * ASTO 音乐盒门面。
 *
 * 已彻底移除内嵌 iframe：所有能力 delegated 给 asto-music-engine。
 * 对外保持旧接口形状，灵动岛 / 工作区音谱 / 工具栏入口无需改动即可继续工作。
 */
import engine from './asto-music-engine';
import {emit as busEmit} from './asto-tools-bus';

const SPECTRUM_KEY = 'asto_music_spectrum';
const SPECTRUM_EVENT = 'asto:music-spectrum';
const spectrumListeners = new Set();

function getSpectrum () {
    try { return localStorage.getItem(SPECTRUM_KEY) === '1'; } catch (e) { return false; }
}

function setSpectrum (on) {
    try { localStorage.setItem(SPECTRUM_KEY, on ? '1' : '0'); } catch (e) { /* 忽略 */ }
    spectrumListeners.forEach(fn => {
        try { fn(!!on); } catch (err) { /* 忽略 */ }
    });
    busEmit(SPECTRUM_EVENT, !!on);
}

function subscribeSpectrum (fn) {
    spectrumListeners.add(fn);
    fn(getSpectrum());
    return () => spectrumListeners.delete(fn);
}

const host = {
    // 兼容旧调用：引擎已在模块加载时就绪
    ensure: () => {},
    send: () => Promise.reject(new Error('音乐盒已改为原生引擎，不再支持 iframe 指令')),
    subscribe: fn => engine.subscribe(fn),
    subscribeLevels: fn => engine.subscribeLevels(fn),
    subscribeSpectrum: subscribeSpectrum,
    getSpectrum: getSpectrum,
    setSpectrum: setSpectrum,
    getState: () => engine.getState(),
    isReady: () => true,

    search: keyword => engine.search(keyword),
    featured: limit => engine.featured(limit),
    revealCovers: (list, limit) => engine.revealCovers(list, limit),
    playSong: song => engine.play(song),
    playList: (songs, index) => engine.playList(songs, index),
    toggle: () => engine.toggle(),
    next: () => engine.next(),
    prev: () => engine.prev(),
    seek: seconds => engine.seek(seconds),
    setVolume: value => engine.setVolume(value),
    like: song => engine.toggleLike(song),
    cycleMode: () => engine.cycleMode(),
    isLiked: id => engine.isLiked(id),
    ping: () => engine.ping(),

    importFiles: files => engine.importFiles(files),
    removeLocal: id => engine.removeLocal(id),
    exportData: () => Promise.resolve(engine.exportData()),
    importLikes: liked => Promise.resolve(engine.importLikes(liked)),
    refreshAccount: () => Promise.resolve(null),

    engine: engine
};

export {getSpectrum, setSpectrum, SPECTRUM_EVENT};
export default host;
