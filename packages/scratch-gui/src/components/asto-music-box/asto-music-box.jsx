import React from 'react';
import PropTypes from 'prop-types';

import styles from './asto-music-box.css';
import host from '../../lib/asto-music-host';
import {on as busOn} from '../../lib/asto-tools-bus';
import AstoWindow from '../asto-window/asto-window.jsx';
import AstoMusicWaveform from './asto-music-waveform.jsx';

const fmtTime = t => {
    if (!isFinite(t) || t < 0) return '0:00';
    const m = Math.floor(t / 60);
    const s = Math.floor(t % 60);
    return `${m}:${s < 10 ? '0' : ''}${s}`;
};

const MODE_LABEL = {loop: '列表循环', shuffle: '随机播放', one: '单曲循环'};
const errText = e => (e && e.message ? e.message : String(e || '出错了'));

const DiscIcon = ({size}) => (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="10.5" cy="12.5" r="6.5" />
        <circle cx="10.5" cy="12.5" r="1.5" />
        <path d="M17 5.5 21 3v11" />
        <path d="M18.8 14a2.6 2.6 0 1 1-5.2 1" />
    </svg>
);
const FolderIcon = ({size}) => (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    </svg>
);
const CloudIcon = ({size}) => (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M7 18h10a4 4 0 0 0 .4-8A5.5 5.5 0 0 0 6.5 9.5 4.3 4.3 0 0 0 7 18z" />
        <path d="M10 14.5c1.4-1.2 2.6-1.2 4 0" />
    </svg>
);
const ClockIcon = ({size}) => (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" />
    </svg>
);
const HeartIcon = ({size, filled}) => (
    <svg viewBox="0 0 24 24" width={size} height={size} fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 20S3.8 15 3.8 9.4A4.5 4.5 0 0 1 12 6.8a4.5 4.5 0 0 1 8.2 2.6C20.2 15 12 20 12 20z" />
    </svg>
);
const PlayIcon = ({size}) => (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l10-6.5z" /></svg>
);
const PauseIcon = ({size}) => (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden="true"><path d="M7.5 5h3v14h-3zM13.5 5h3v14h-3z" /></svg>
);
const PrevIcon = ({size}) => (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden="true"><path d="M7 5h2v14H7zM19 5v14l-9-7z" /></svg>
);
const NextIcon = ({size}) => (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden="true"><path d="M15 5h2v14h-2zM5 5v14l9-7z" /></svg>
);
const BackIcon = ({size}) => (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M4 12a8 8 0 1 0 2.6-5.9" /><path d="M4 4v4.5h4.5" /><text x="8.6" y="15.2" fontSize="7.4" fill="currentColor" stroke="none">10</text>
    </svg>
);
const ForwardIcon = ({size}) => (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M20 12a8 8 0 1 1-2.6-5.9" /><path d="M20 4v4.5h-4.5" /><text x="7.6" y="15.2" fontSize="7.4" fill="currentColor" stroke="none">10</text>
    </svg>
);
const SearchIcon = ({size}) => (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
        <circle cx="10.5" cy="10.5" r="6.5" /><path d="m15.5 15.5 4 4" />
    </svg>
);
const TrashIcon = ({size}) => (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5" />
    </svg>
);
const WaveIcon = ({size}) => (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
        <path d="M3 12h2M8 7v10M12 4v16M16 8v8M20 11h2" />
    </svg>
);

[DiscIcon, FolderIcon, CloudIcon, ClockIcon, PlayIcon, PauseIcon, PrevIcon, NextIcon,
    BackIcon, ForwardIcon, SearchIcon, TrashIcon, WaveIcon].forEach(c => { c.propTypes = {size: PropTypes.number}; });
HeartIcon.propTypes = {size: PropTypes.number, filled: PropTypes.bool};

const NAV = [
    {key: 'local', label: '本地音乐', Icon: FolderIcon},
    {key: 'netease', label: '网易云', Icon: CloudIcon},
    {key: 'recent', label: '最近播放', Icon: ClockIcon},
    {key: 'liked', label: '收藏', Icon: HeartIcon}
];

class AstoMusicBox extends React.Component {
    constructor (props) {
        super(props);
        this.state = {
            snap: host.getState(),
            open: false,
            page: 'local',
            keyword: '',
            results: [],
            featured: [],
            feedLoading: false,
            searching: false,
            netStatus: null,
            spectrum: host.getSpectrum(),
            peek: false,
            error: '',
            toast: ''
        };
        this.importRef = React.createRef();
        this.archiveRef = React.createRef();
        this.toastTimer = 0;
        this.peekTimer = 0;
        this.onIslandEnter = this.onIslandEnter.bind(this);
        this.onIslandLeave = this.onIslandLeave.bind(this);

        this.onState = this.onState.bind(this);
        this.onPanel = this.onPanel.bind(this);
        this.openPanel = this.openPanel.bind(this);
        this.closePanel = this.closePanel.bind(this);
        this.doSearch = this.doSearch.bind(this);
        this.loadFeatured = this.loadFeatured.bind(this);
        this.onSearchKey = this.onSearchKey.bind(this);
        this.onFile = this.onFile.bind(this);
        this.onArchive = this.onArchive.bind(this);
        this.exportArchive = this.exportArchive.bind(this);
        this.toggleSpectrum = this.toggleSpectrum.bind(this);
        this.toggleLike = this.toggleLike.bind(this);
        this.removeLocal = this.removeLocal.bind(this);
    }

    componentDidMount () {
        this.unsubState = host.subscribe(this.onState);
        this.unsubPanel = busOn('music:panel', this.onPanel);
        this.unsubSpectrum = host.subscribeSpectrum(on => this.setState({spectrum: !!on}));
        this.loadFeatured();
    }

    componentWillUnmount () {
        if (this.unsubState) this.unsubState();
        if (this.unsubPanel) this.unsubPanel();
        if (this.unsubSpectrum) this.unsubSpectrum();
        clearTimeout(this.toastTimer);
        clearTimeout(this.peekTimer);
    }

    /* 悬停意图：鼠标只是路过时不展开，停留 260ms 才弹控制器，避免划一下就跳出来。 */
    onIslandEnter () {
        clearTimeout(this.peekTimer);
        this.peekTimer = setTimeout(() => this.setState({peek: true}), 260);
    }

    onIslandLeave () {
        clearTimeout(this.peekTimer);
        this.setState({peek: false});
    }

    onState (snap) { this.setState({snap}); }
    onPanel ({open}) { this.setState({open: !!open}); }
    openPanel () { this.setState({open: true}); }
    closePanel () { this.setState({open: false}); }

    run (fn, ...args) {
        try {
            const result = fn(...args);
            if (result && typeof result.catch === 'function') {
                result.catch(e => this.setState({error: errText(e)}));
            }
            return result;
        } catch (e) {
            this.setState({error: errText(e)});
            return null;
        }
    }

    notice (text) {
        this.setState({toast: text, error: ''});
        clearTimeout(this.toastTimer);
        this.toastTimer = setTimeout(() => this.setState({toast: ''}), 2400);
    }

    playAt (song, list) {
        // 用引擎的最新状态判断，别读 React 里的旧快照，否则连点两下会误判成暂停
        const snap = host.getState();
        if (snap.current && snap.current.id === song.id) {
            if (snap.playing) { this.run(host.toggle); return; }
            this.run(host.toggle);
            return;
        }
        const queue = list && list.length ? list : [song];
        const index = Math.max(0, queue.findIndex(s => s.id === song.id));
        this.run(() => host.playList(queue, index));
    }

    toggleLike (song) { this.run(host.like, song); }

    doSearch () {
        const keyword = this.state.keyword.trim();
        if (!keyword) return;
        this.setState({searching: true, error: '', results: []});
        host.search(keyword).then(list => {
            this.setState({results: list || [], searching: false});
            this.drainCovers(list || []);
        }).catch(e => this.setState({results: [], searching: false, error: errText(e)}));
    }

    /** 没搜索也要有歌：进入音乐盒就拉一份热歌榜推荐。 */
    loadFeatured () {
        if (this.state.featured.length || this.state.feedLoading) return;
        this.setState({feedLoading: true});
        host.featured(40).then(list => {
            this.setState({featured: list || [], feedLoading: false});
            this.drainCovers(list || []);
        }).catch(() => this.setState({feedLoading: false}));
    }

    /** 把还没有封面的行分批补上封面（每批 6 张，不阻塞渲染）。 */
    drainCovers (list) {
        const queue = (list || []).filter(s => s && !s.cover && s.picId);
        if (!queue.length) return;
        const step = () => {
            if (!queue.length) return;
            const batch = queue.splice(0, 9);
            Promise.resolve(host.revealCovers(batch, batch.length)).then(() => {
                this.setState(st => ({results: st.results.slice(), featured: st.featured.slice()}));
                setTimeout(step, 120);
            }).catch(() => {});
        };
        step();
    }

    onSearchKey (e) { if (e.key === 'Enter') this.doSearch(); }

    onFile (e) {
        const files = e.target.files;
        if (!files || !files.length) return;
        this.run(() => host.importFiles(files).then(added => this.notice('已导入 ' + added.length + ' 首本地音乐')));
        e.target.value = '';
    }

    removeLocal (song) {
        this.run(() => host.removeLocal(song.id));
        this.notice('已移除《' + song.title + '》');
    }

    exportArchive () {
        host.exportData().then(data => {
            const blob = new Blob([JSON.stringify(data, null, 2)], {type: 'application/json'});
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'asto-music-favorites.json';
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        }).catch(e => this.setState({error: errText(e)}));
    }

    onArchive (e) {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
            try {
                const data = JSON.parse(String(reader.result));
                this.run(() => host.importLikes(data && data.liked ? data.liked : data));
                this.notice('收藏已导入');
            } catch (err) {
                this.setState({error: '文件不是有效的收藏备份'});
            }
        };
        reader.readAsText(file);
        e.target.value = '';
    }

    toggleSpectrum () { host.setSpectrum(!this.state.spectrum); }

    renderSongRow (song, list) {
        const snap = this.state.snap;
        const active = !!(snap.current && snap.current.id === song.id);
        const liked = host.isLiked(song.id);
        const cover = song.cover ? (
            <img className={styles.rowCover} src={song.cover} alt="" draggable={false} />
        ) : (
            <span className={styles.rowCover}><DiscIcon size={15} /></span>
        );
        return (
            <div key={song.id}
                className={active ? styles.row + ' ' + styles.rowActive : styles.row}
                role="button"
                tabIndex={0}
                title={active && snap.playing ? '暂停' : '播放《' + song.title + '》'}
                onClick={() => this.playAt(song, list)}
                onKeyDown={e => {
                    if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        this.playAt(song, list);
                    }
                }}
            >
                <button className={styles.rowPlay} title="播放" onClick={e => {
                    e.stopPropagation();
                    this.playAt(song, list);
                }}>
                    {active && snap.playing ? <PauseIcon size={14} /> : <PlayIcon size={14} />}
                </button>
                {cover}
                <div className={styles.rowMeta}>
                    <div className={styles.rowTitle}>{song.title}</div>
                    <div className={styles.rowSub}>{song.artist}{song.album ? ' · ' + song.album : ''}</div>
                </div>
                <span className={styles.rowTime}>{fmtTime(song.duration)}</span>
                {song.blocked ? <span className={styles.rowTag}>会员</span> : null}
                <button
                    className={liked ? styles.rowLike + ' ' + styles.liked : styles.rowLike}
                    title={liked ? '取消喜欢' : '加入喜欢'}
                    onClick={e => {
                        e.stopPropagation();
                        this.toggleLike(song);
                    }}
                ><HeartIcon size={15} filled={liked} /></button>
                {song.source === 'local' ? (
                    <button className={styles.rowDel} title="从本地库移除" onClick={e => {
                        e.stopPropagation();
                        this.removeLocal(song);
                    }}>
                        <TrashIcon size={14} />
                    </button>
                ) : null}
            </div>
        );
    }

    renderEmpty (icon, title, hint) {
        return (
            <div className={styles.empty}>
                <div className={styles.emptyIcon}>{icon}</div>
                <div className={styles.emptyTitle}>{title}</div>
                <div className={styles.emptyHint}>{hint}</div>
            </div>
        );
    }

    renderPage () {
        const snap = this.state.snap;
        const page = this.state.page;
        if (page === 'local') {
            const list = snap.local || [];
            return (
                <div className={styles.page}>
                    <div className={styles.pageHead}>
                        <div><div className={styles.pageTitle}>本地音乐</div><div className={styles.pageDesc}>从你的设备导入，保存在这台机器上</div></div>
                        <button className={styles.primaryBtn} onClick={() => this.importRef.current && this.importRef.current.click()}>
                            <FolderIcon size={15} /> 导入音频
                        </button>
                    </div>
                    <div className={styles.list}>
                        {list.length ? list.map(s => this.renderSongRow(s, list)) :
                            this.renderEmpty(<FolderIcon size={30} />, '这里还没有歌', '点右上角「导入音频」，选中电脑里的 mp3 / wav / m4a 即可')}
                    </div>
                </div>
            );
        }
        if (page === 'netease') {
            const results = this.state.results;
            const featured = this.state.featured;
            const status = this.state.netStatus;
            const showResults = results.length > 0;
            const list = showResults ? results : featured;
            return (
                <div className={styles.page}>
                    <div className={styles.pageHead}>
                        <div><div className={styles.pageTitle}>网易云</div><div className={styles.pageDesc}>搜索在线曲目，也可以直接听推荐</div></div>
                        <button className={styles.plainBtn} onClick={() => this.run(() => host.ping().then(s => this.setState({netStatus: s})))}>
                            <span className={status && status.ok ? styles.dotOk : styles.dotIdle} /> 检查音源
                        </button>
                    </div>
                    <div className={styles.searchBar}>
                        <SearchIcon size={17} />
                        <input value={this.state.keyword} onChange={e => this.setState({keyword: e.target.value})} onKeyDown={this.onSearchKey} placeholder="搜索歌曲、歌手" />
                        <button onClick={this.doSearch}>搜索</button>
                    </div>
                    {status ? (
                        <div className={styles.statusLine}>
                            {status.ok ? '音源可用 · ' + status.via : '音源不可用 · ' + (status.error || '请稍后重试')}
                        </div>
                    ) : null}
                    {list.length ? (
                        <div className={styles.listHead}>
                            {showResults ? '搜索结果 · ' + list.length + ' 首' : '热歌推荐 · 不用搜索直接听'}
                            {showResults ? (
                                <button className={styles.listHeadBtn} onClick={() => this.setState({results: [], keyword: ''})}>回到推荐</button>
                            ) : null}
                        </div>
                    ) : null}
                    <div className={styles.list}>
                        {this.state.searching || this.state.feedLoading ?
                            this.renderEmpty(<CloudIcon size={30} />, '正在翻找旋律…', '稍等一下') :
                            list.length ? list.map(s => this.renderSongRow(s, list)) :
                                this.renderEmpty(<CloudIcon size={30} />, '搜一首歌试试', '输入关键词后按回车，搜到的歌可以直接播放和收藏')}
                    </div>
                </div>
            );
        }
        if (page === 'recent') {
            const list = snap.recent || [];
            return (
                <div className={styles.page}>
                    <div className={styles.pageHead}>
                        <div><div className={styles.pageTitle}>最近播放</div><div className={styles.pageDesc}>最近听过的歌都在这里</div></div>
                    </div>
                    <div className={styles.list}>
                        {list.length ? list.map(s => this.renderSongRow(s, list)) :
                            this.renderEmpty(<ClockIcon size={30} />, '还没有播放记录', '播放一首歌后会出现在这里')}
                    </div>
                </div>
            );
        }
        const list = snap.liked || [];
        return (
            <div className={styles.page}>
                <div className={styles.pageHead}>
                    <div><div className={styles.pageTitle}>收藏</div><div className={styles.pageDesc}>网易云与本地音乐都能收进来 · 共 {list.length} 首</div></div>
                    <div className={styles.headActions}>
                        <button className={styles.plainBtn} onClick={() => this.archiveRef.current && this.archiveRef.current.click()}>导入备份</button>
                        <button className={styles.plainBtn} onClick={this.exportArchive}>导出备份</button>
                    </div>
                </div>
                <button className={styles.switchRow} onClick={this.toggleSpectrum}>
                    <WaveIcon size={16} />
                    <span>工作区音谱</span>
                    <span className={styles.switchHint}>{this.state.spectrum ? '开启 · 积木区背景随旋律起伏' : '关闭'}</span>
                    <span className={this.state.spectrum ? styles.switch + ' ' + styles.switchOn : styles.switch}><i /></span>
                </button>
                <div className={styles.list}>
                    {list.length ? list.map(s => this.renderSongRow(s, list)) :
                        this.renderEmpty(<HeartIcon size={30} filled={false} />, '还没有喜欢的歌', '点歌曲右侧的爱心，它就会住在这里')}
                </div>
            </div>
        );
    }

    renderPlayer (snap) {
        const cur = snap.current;
        const liked = !!(cur && host.isLiked(cur.id));
        return (
            <div className={styles.player}>
                <div className={styles.playerCover}>
                    {cur && cur.cover ? <img src={cur.cover} alt="" draggable={false} /> : <DiscIcon size={22} />}
                </div>
                <div className={styles.playerMeta}>
                    <div className={styles.playerTitle}>{cur ? cur.title : '还没有播放歌曲'}</div>
                    <div className={styles.playerArtist}>{cur ? (snap.loading ? '正在载入…' : cur.artist + (cur.source === 'local' ? ' · 本地' : ' · 网易云')) : '选一首歌开始吧'}</div>
                </div>
                <div className={styles.playerCtrl}>
                    <button title="上一首" onClick={() => this.run(host.prev)}><PrevIcon size={16} /></button>
                    <button className={styles.bigCtrl} title={snap.playing ? '暂停' : '播放'} onClick={() => this.run(host.toggle)}>
                        {snap.loading ? <span className={styles.spinner} /> :
                            (snap.playing ? <PauseIcon size={18} /> : <PlayIcon size={18} />)}
                    </button>
                    <button title="下一首" onClick={() => this.run(host.next)}><NextIcon size={16} /></button>
                </div>
                <div className={styles.playerSeek}>
                    <span>{fmtTime(snap.currentTime)}</span>
                    <input type="range" min="0" max={snap.duration || 0} step="0.1" value={snap.currentTime || 0}
                        onChange={e => this.run(host.seek, Number(e.target.value))} />
                    <span>{fmtTime(snap.duration)}</span>
                </div>
                <button className={liked ? styles.playerLike + ' ' + styles.liked : styles.playerLike}
                    title={liked ? '取消喜欢' : '加入喜欢'} onClick={() => cur && this.toggleLike(cur)}>
                    <HeartIcon size={17} filled={liked} />
                </button>
                <input className={styles.volume} type="range" min="0" max="1" step="0.01" value={snap.volume}
                    title="音量" onChange={e => this.run(host.setVolume, Number(e.target.value))} />
                <button className={styles.modeBtn} title="播放模式" onClick={() => this.run(host.cycleMode)}>
                    {MODE_LABEL[snap.mode] || '列表循环'}
                </button>
            </div>
        );
    }

    renderIsland (snap) {
        const cur = snap.current;
        if (!cur) return null;
        const liked = host.isLiked(cur.id);
        const cover = cur.cover ? (
            <img className={styles.islandCover} src={cur.cover} alt="" draggable={false} />
        ) : (
            <span className={styles.islandCover}><DiscIcon size={19} /></span>
        );
        return (
            <div className={this.state.peek ? styles.island + ' ' + styles.islandOpen : styles.island}
                onMouseEnter={this.onIslandEnter}
                onMouseLeave={this.onIslandLeave}>
                {cover}
                <div className={styles.islandBody}>
                    <div className={styles.islandTitle}>{cur.title}<span>{cur.artist}</span></div>
                    <AstoMusicWaveform className={styles.islandWave} bars={18} ink="currentColor" alpha={0.8} notes={false} />
                </div>
                <button className={snap.loading ? styles.islandMiniPlay + ' ' + styles.islandSpinning : styles.islandMiniPlay}
                    title={snap.loading ? '载入中' : (snap.playing ? '暂停' : '播放')}
                    onClick={() => this.run(host.toggle)}>
                    {snap.loading ? <span className={styles.spinner} /> : (snap.playing ? <PauseIcon size={13} /> : <PlayIcon size={13} />)}
                </button>
                <div className={styles.islandPop}>
                    <div className={styles.islandCtrl}>
                        <button className={liked ? styles.liked : ''} title={liked ? '取消喜欢' : '加入喜欢'} onClick={() => this.toggleLike(cur)}><HeartIcon size={15} filled={liked} /></button>
                        <button title="快退 10 秒" onClick={() => this.run(host.seek, (snap.currentTime || 0) - 10)}><BackIcon size={16} /></button>
                        <button className={styles.islandPlay} title={snap.playing ? '暂停' : '播放'} onClick={() => this.run(host.toggle)}>
                            {snap.playing ? <PauseIcon size={15} /> : <PlayIcon size={15} />}
                        </button>
                        <button title="快进 10 秒" onClick={() => this.run(host.seek, (snap.currentTime || 0) + 10)}><ForwardIcon size={16} /></button>
                        <button title="下一首" onClick={() => this.run(host.next)}><NextIcon size={15} /></button>
                    </div>
                    <div className={styles.islandTrack}>
                        <span>{fmtTime(snap.currentTime)}</span>
                        <input type="range" min="0" max={snap.duration || 0} step="0.1" value={snap.currentTime || 0}
                            onChange={e => this.run(host.seek, Number(e.target.value))} />
                        <span>{fmtTime(snap.duration)}</span>
                    </div>
                </div>
            </div>
        );
    }

    render () {
        const snap = this.state.snap;
        return (
            <div className={styles.root}>
                {/* 只要选中过歌就显示（暂停也显示），否则暂停时整块消失，判断就错乱了 */}
                {snap && snap.current ? this.renderIsland(snap) : null}
                {this.state.open ? (
                    <AstoWindow
                        title="音乐盒"
                        icon={<DiscIcon size={16} />}
                        initialWidth={880}
                        initialHeight={580}
                        minWidth={660}
                        minHeight={460}
                        onRequestClose={this.closePanel}
                    >
                        <div className={styles.shell}>
                            <nav className={styles.nav}>
                                <div className={styles.brand}><DiscIcon size={24} /><span>ASTO 音乐</span></div>
                                <div className={styles.navItems}>
                                    {NAV.map(item => {
                                        const ItemIcon = item.Icon;
                                        return (
                                            <button key={item.key}
                                                className={this.state.page === item.key ? styles.navItem + ' ' + styles.navActive : styles.navItem}
                                                onClick={() => {
                                                    this.setState({page: item.key});
                                                    if (item.key === 'netease') this.loadFeatured();
                                                }}>
                                                <ItemIcon size={17} /> <span>{item.label}</span>
                                                {item.key === 'liked' && snap.liked && snap.liked.length ? (
                                                    <em className={styles.badge}>{snap.liked.length}</em>
                                                ) : null}
                                            </button>
                                        );
                                    })}
                                </div>
                                <div className={styles.navFoot}>旋律储藏室<br />v1.0</div>
                            </nav>
                            <div className={styles.main}>
                                {this.renderPage()}
                                {this.renderPlayer(snap)}
                            </div>
                        </div>
                        {this.state.error ? <div className={styles.toastError}>{this.state.error}</div> : null}
                        {this.state.toast ? <div className={styles.toast}>{this.state.toast}</div> : null}
                        <input ref={this.importRef} type="file" accept="audio/*" multiple hidden onChange={this.onFile} />
                        <input ref={this.archiveRef} type="file" accept="application/json,.json" hidden onChange={this.onArchive} />
                    </AstoWindow>
                ) : null}
            </div>
        );
    }
}

AstoMusicBox.propTypes = {};

export default AstoMusicBox;
