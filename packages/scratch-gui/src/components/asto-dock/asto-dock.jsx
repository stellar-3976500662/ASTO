import React from 'react';
import ReactDOM from 'react-dom';
import PropTypes from 'prop-types';
import classNames from 'classnames';
import bindAll from 'lodash.bindall';

import WindowGlyph, {glyphKindForTitle} from '../../lib/asto-glyph.jsx';

import {
    subscribeWindows,
    subscribePulse,
    registerDockAnchor,
    getDockPins,
    setDockPins,
    subscribeBackpackOffset,
    appKeyForTitle,
    setLaunchOrigin,
    pulseDockItem
} from '../../lib/asto-window-registry';
import {emit as busEmit} from '../../lib/asto-tools-bus';

import styles from './asto-dock.css';

/** 固定应用清单：每个应用使用与弹窗一致的专属 IconPark outline 图标 */
const APPS = {
    packager: {id: 'packager', title: '打包器', kind: 'packager'},
    addons: {id: 'addons', title: '插件设置', kind: 'addons'},
    settings: {id: 'settings', title: '高级设置', kind: 'settings'},
    terminal: {id: 'terminal', title: '终端', kind: 'terminal'},
    musicbox: {id: 'musicbox', title: '音乐盒', kind: 'music'},
    collab: {id: 'collab', title: '实时协作', kind: 'collab'}
};

const DRAG_MIME = 'application/x-asto-dock';

/**
 * ASTO: 底部悬浮 DOCK。
 * 固定应用与运行窗口用分隔线区分；图标点击启动或切换窗口，
 * 支持拖拽添加/移除/重排，鼠标掠过时按距离衰减做波浪联动与弹性回弹。
 */
class AstoDock extends React.Component {
    constructor (props) {
        super(props);
        this.state = {
            running: [],
            pins: getDockPins(),
            hovered: null,
            contextKey: null,
            contextPos: {x: 0, y: 0},
            dragOverPins: false,
            backpackOffset: 0
        };
        this.itemRefs = new Map(); // key -> button element
        this.menuRef = React.createRef();
        this.anchorCleanups = [];
        this.spring = new Map(); // element -> {s, v, target}
        this.springRaf = 0;
        this.lastFrame = 0;
        this.clickTimer = null;
        this.pendingClick = null;
        this.bounceTimers = new Map();
        this.dockRef = React.createRef();

        bindAll(this, [
            'handleMouseMove',
            'handleMouseLeave',
            'handleDocDrop',
            'handleDocClick',
            'syncAnchors'
        ]);
    }

    componentDidMount () {
        this.unsubWindows = subscribeWindows(running => {
            this.setState({running}, this.syncAnchors);
        });
        this.unsubBackpack = subscribeBackpackOffset(backpackOffset => this.setState({backpackOffset}));
        this.unsubPulse = subscribePulse(key => this.triggerFeedback(key, 'is-pulse', 480));
        window.addEventListener('drop', this.handleDocDrop);
        window.addEventListener('click', this.handleDocClick);
        this.syncAnchors();
    }

    componentDidUpdate (prevProps, prevState) {
        if (prevState.pins !== this.state.pins || prevState.running !== this.state.running) {
            this.syncAnchors();
        }
    }

    componentWillUnmount () {
        if (this.unsubWindows) this.unsubWindows();
        if (this.unsubBackpack) this.unsubBackpack();
        if (this.unsubPulse) this.unsubPulse();
        window.removeEventListener('drop', this.handleDocDrop);
        window.removeEventListener('click', this.handleDocClick);
        if (this.springRaf) cancelAnimationFrame(this.springRaf);
        if (this.clickTimer) clearTimeout(this.clickTimer);
        this.anchorCleanups.forEach(fn => fn());
        this.bounceTimers.forEach(timer => clearTimeout(timer));
    }

    /** 把每个图标的 DOM 矩形注册为窗口吸入/弹出的精准落点 */
    syncAnchors () {
        this.anchorCleanups.forEach(fn => fn());
        this.anchorCleanups = [];
        const getRect = el => () => (el && el.isConnected ? el.getBoundingClientRect() : null);
        this.state.pins.forEach(id => {
            const el = this.itemRefs.get(`pin:${id}`);
            if (el) this.anchorCleanups.push(registerDockAnchor(id, getRect(el)));
        });
        this.state.running.forEach(w => {
            const el = this.itemRefs.get(`win:${w.id}`);
            if (!el) return;
            this.anchorCleanups.push(registerDockAnchor(`win-${w.id}`, getRect(el)));
            const appKey = appKeyForTitle(w.title);
            if (appKey && !this.state.pins.includes(appKey)) {
                this.anchorCleanups.push(registerDockAnchor(appKey, getRect(el)));
            }
        });
    }

    bindItem = key => el => {
        if (el) this.itemRefs.set(key, el);
        else this.itemRefs.delete(key);
    };

    /** 阻尼联动：光标附近按距离衰减放大，移开后平滑收束（无过冲回弹） */
    handleMouseMove (e) {
        const nodes = Array.from(this.itemRefs.values());
        nodes.forEach(el => {
            const r = el.getBoundingClientRect();
            const dx = e.clientX - (r.left + r.width / 2);
            const dy = e.clientY - (r.top + r.height / 2);
            const dist = Math.sqrt(dx * dx + dy * dy);
            const target = 1 + 0.3 * Math.exp(-(dist * dist) / (2 * 76 * 76));
            let st = this.spring.get(el);
            if (!st) {
                st = {s: 1, v: 0, target};
                this.spring.set(el, st);
            }
            st.target = target;
        });
        this.startSpring();
    }

    handleMouseLeave () {
        this.spring.forEach(st => { st.target = 1; });
        this.startSpring();
        // 右键菜单已 Portal 到 body，移出 DOCK 时只收起介绍栏，不能关闭菜单
        this.setState({hovered: null});
    }

    startSpring () {
        if (this.springRaf) return;
        this.lastFrame = performance.now();
        this.spring.forEach((st, el) => { el.style.willChange = 'transform'; });
        const tick = now => {
            const dt = Math.min(0.032, Math.max(0.004, (now - this.lastFrame) / 1000));
            this.lastFrame = now;
            let moving = false;
            this.spring.forEach((st, el) => {
                // 临界阻尼（2*sqrt(240)≈31）：跟随灵敏，收束不越过目标，无回弹
                const acc = (st.target - st.s) * 240 - st.v * 32;
                st.v += acc * dt;
                st.s += st.v * dt;
                if ((st.target > 1 && st.s > st.target) || (st.target < 1 && st.s < 1)) {
                    st.s = st.target;
                    st.v = 0;
                }
                if (Math.abs(st.target - st.s) > 0.0008 || Math.abs(st.v) > 0.004) {
                    moving = true;
                } else {
                    st.s = st.target;
                    st.v = 0;
                }
                const lift = (st.s - 1) * -28;
                el.style.transform = `translate3d(0, ${lift.toFixed(1)}px, 0) scale(${Math.max(0.5, st.s).toFixed(4)})`;
                el.style.zIndex = st.s > 1.02 ? '2' : '';
            });
            if (moving) {
                this.springRaf = requestAnimationFrame(tick);
            } else {
                this.springRaf = 0;
                this.spring.forEach((st, el) => { el.style.willChange = ''; });
            }
        };
        this.springRaf = requestAnimationFrame(tick);
    }

    /** 最小化落点高亮反馈：作用于内部图标，不与外层波浪 transform 冲突 */
    triggerFeedback (key, className, duration) {
        const el = this.itemRefs.get(key);
        if (!el) return;
        const icon = el.querySelector('[data-dock-icon]');
        if (!icon) return;
        icon.classList.remove(className);
        void icon.offsetWidth;
        icon.classList.add(className);
        clearTimeout(this.bounceTimers.get(`${key}:${className}`));
        this.bounceTimers.set(`${key}:${className}`, setTimeout(() => {
            icon.classList.remove(className);
        }, duration));
    }

    /** 介绍栏即时跟随，不做任何延迟 */
    setHover (key) {
        if (this.state.hovered !== key) this.setState({hovered: key});
    }

    /** 点击图标：启动应用或切换/恢复对应窗口；顶层可见窗口单击最小化、快速双击关闭 */
    handleItemClick (item, e) {
        const el = this.itemRefs.get(item.key);
        const rect = el && el.getBoundingClientRect();
        if (rect) {
            setLaunchOrigin({x: rect.left + rect.width / 2, y: rect.top + rect.height / 2});
        }
        const top = this.topWindow();
        const w = item.kind === 'app' ?
            this.state.running.find(r => appKeyForTitle(r.title) === item.app.id) :
            item.window;
        const isTopVisible = !!w && !w.minimized && top && w.id === top.id;

        if (isTopVisible) {
            const isDouble = !!(e && e.detail >= 2);
            if (isDouble && this.pendingClick && this.pendingClick.key === item.key) {
                clearTimeout(this.clickTimer);
                this.clickTimer = null;
                this.pendingClick = null;
                if (w.onClose) w.onClose();
            } else if (isDouble) {
                clearTimeout(this.clickTimer);
                this.clickTimer = null;
                this.pendingClick = null;
                if (w.onClose) w.onClose();
            } else {
                this.pendingClick = {key: item.key, window: w};
                clearTimeout(this.clickTimer);
                this.clickTimer = setTimeout(() => {
                    const pending = this.pendingClick;
                    this.clickTimer = null;
                    this.pendingClick = null;
                    if (pending && pending.window && pending.window.onMinimize) {
                        pending.window.onMinimize();
                    }
                }, 240);
            }
        } else if (item.kind === 'app') {
            this.openApp(item.app);
        } else if (item.kind === 'window') {
            if (w.minimized && w.onRestore) w.onRestore();
            else if (w.onFocus) w.onFocus();
            pulseDockItem(`win-${w.id}`);
        }
        this.setState({contextKey: null});
    }

    topWindow () {
        return this.state.running.reduce((top, w) => (!top || w.z > top.z ? w : top), null);
    }

    openApp (app) {
        const match = this.state.running.find(w => appKeyForTitle(w.title) === app.id);
        if (match) {
            if (match.minimized && match.onRestore) match.onRestore();
            else if (match.onFocus) match.onFocus();
            pulseDockItem(`win-${match.id}`);
            return;
        }
        if (app.id === 'terminal') busEmit('terminal:open');
        else if (app.id === 'musicbox') busEmit('music:panel', {open: true});
        else if (app.id === 'collab') busEmit('collab:open');
        else if (app.id === 'packager' && this.props.onOpenPackager) this.props.onOpenPackager();
        else if (app.id === 'addons' && this.props.onOpenAddons) this.props.onOpenAddons();
        else if (app.id === 'settings' && this.props.onOpenSettings) this.props.onOpenSettings();
    }

    handleDragStart (e, payload) {
        e.dataTransfer.effectAllowed = 'copyMove';
        try {
            e.dataTransfer.setData(DRAG_MIME, JSON.stringify(payload));
        } catch (err) { /* ignore */ }
    }

    handlePinsDragOver (e) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        if (!this.state.dragOverPins) this.setState({dragOverPins: true});
    }

    handlePinsDragLeave () {
        if (this.state.dragOverPins) this.setState({dragOverPins: false});
    }

    handlePinsDrop (e) {
        e.preventDefault();
        e.stopPropagation();
        this.setState({dragOverPins: false});
        let payload = null;
        try {
            payload = JSON.parse(e.dataTransfer.getData(DRAG_MIME) || 'null');
        } catch (err) { /* ignore */ }
        if (payload && payload.kind === 'window' && payload.appKey) {
            const pins = this.state.pins.filter(id => id !== payload.appKey);
            pins.push(payload.appKey);
            setDockPins(pins);
            this.setState({pins});
            pulseDockItem(payload.appKey);
        } else if (payload && payload.kind === 'pin') {
            const pins = this.state.pins.filter(id => id !== payload.id);
            pins.push(payload.id);
            setDockPins(pins);
            this.setState({pins});
        }
    }

    /** 拖出 DOCK 外移除固定图标 */
    handleDocDrop (e) {
        if (this.dockRef.current && this.dockRef.current.contains(e.target)) return;
        let payload = null;
        try {
            payload = JSON.parse(e.dataTransfer.getData(DRAG_MIME) || 'null');
        } catch (err) { /* ignore */ }
        if (payload && payload.kind === 'pin') {
            const pins = this.state.pins.filter(id => id !== payload.id);
            setDockPins(pins);
            this.setState({pins});
        }
    }

    handleDocClick (e) {
        if (!this.state.contextKey) return;
        if (this.menuRef.current && e.target && this.menuRef.current.contains(e.target)) return;
        this.setState({contextKey: null});
    }

    handleContextMenu (e, key) {
        e.preventDefault();
        e.stopPropagation();
        this.setState({
            hovered: null,
            contextKey: this.state.contextKey === key ? null : key,
            contextPos: {x: e.clientX, y: e.clientY}
        });
    }

    handlePinApp (id) {
        if (!APPS[id] || this.state.pins.includes(id)) return;
        const pins = [...this.state.pins, id];
        setDockPins(pins);
        this.setState({pins, contextKey: null});
        pulseDockItem(id);
    }

    handleRemovePin (id) {
        const pins = this.state.pins.filter(item => item !== id);
        setDockPins(pins);
        this.setState({pins, contextKey: null});
    }

    handleCloseWindow (w) {
        if (w.onClose) w.onClose();
        this.setState({contextKey: null});
    }

    /** 右键菜单：固定 / 移除（按图标类型给出对应操作） */
    menuItemsFor (item) {
        if (item.kind === 'app') {
            const items = [{label: '从 DOCK 移除', onClick: () => this.handleRemovePin(item.app.id)}];
            const win = this.state.running.find(r => appKeyForTitle(r.title) === item.app.id);
            if (win) items.push({label: '关闭窗口', onClick: () => this.handleCloseWindow(win)});
            return items;
        }
        if (item.kind === 'window') {
            const appKey = appKeyForTitle(item.window.title);
            const isKnownApp = !!APPS[appKey];
            const pinned = isKnownApp && this.state.pins.includes(appKey);
            const items = [];
            if (isKnownApp) {
                items.push(pinned ?
                    {label: '从 DOCK 移除', onClick: () => this.handleRemovePin(appKey)} :
                    {label: '固定到 DOCK', onClick: () => this.handlePinApp(appKey)});
            }
            items.push({label: '关闭窗口', onClick: () => this.handleCloseWindow(item.window)});
            return items;
        }
        return [];
    }

    renderIcon (icon, title) {
        if (!icon) return (
            <span className={styles.dockIconFallback}>
                <WindowGlyph kind={glyphKindForTitle(title)} size={20} />
            </span>
        );
        if (typeof icon === 'string') return <img src={icon} draggable={false} alt="" />;
        return icon;
    }

    renderItem (item) {
        const {key, title, icon, active, running, minimized, draggable, payload} = item;
        const menuOpen = this.state.contextKey === key;
        const menuItems = menuOpen ? this.menuItemsFor(item) : [];
        const menuWidth = 132;
        const menuHeight = menuItems.length * 28 + 12;
        const pos = this.state.contextPos;
        const menuStyle = {
            left: Math.max(8, Math.min(window.innerWidth - menuWidth - 8, pos.x - menuWidth / 2)),
            top: Math.max(8, Math.min(window.innerHeight - menuHeight - 8, pos.y - menuHeight - 8))
        };
        return (
            <div
                className={styles.itemWrap}
                key={key}
                onMouseEnter={() => this.setHover(key)}
                onContextMenu={e => this.handleContextMenu(e, key)}
            >
                <button
                    type="button"
                    ref={this.bindItem(key)}
                    className={classNames(styles.dockItem, {
                        [styles.active]: active,
                        [styles.minimized]: minimized
                    })}
                    title={title}
                    aria-label={title}
                    draggable={!!draggable}
                    onDragStart={draggable ? e => this.handleDragStart(e, payload) : undefined}
                    onClick={e => this.handleItemClick(item, e)}
                >
                    <span
                        className={styles.dockIcon}
                        data-dock-icon=""
                    >
                        {this.renderIcon(icon, title)}
                    </span>
                    {(running || minimized) && (
                        <span className={classNames(styles.dockDot, {
                            [styles.dotMinimized]: minimized
                        })} />
                    )}
                </button>
                {menuOpen && menuItems.length > 0 && ReactDOM.createPortal(
                    <div
                        className={styles.contextMenu}
                        style={menuStyle}
                        ref={this.menuRef}
                        onContextMenu={e => e.preventDefault()}
                        onMouseDown={e => e.stopPropagation()}
                        onClick={e => e.stopPropagation()}
                    >
                        {menuItems.map((menu, i) => (
                            <button
                                type="button"
                                key={i}
                                onClick={e => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    menu.onClick();
                                }}
                            >
                                {menu.label}
                            </button>
                        ))}
                    </div>,
                    document.body
                )}
            </div>
        );
    }

    renderPreview () {
        const key = this.state.hovered;
        if (!key) return null;
        const {running} = this.state;
        const top = this.topWindow();
        let icon = null;
        let title = '';
        let w = null;
        let meta = '';
        let lines = null;

        if (key.indexOf('pin:') === 0) {
            const app = APPS[key.slice(4)];
            if (!app) return null;
            icon = <WindowGlyph kind={app.kind} size={20} />;
            title = app.title;
            w = running.find(item => appKeyForTitle(item.title) === app.id);
            if (!w) meta = '点击启动';
        } else if (key.indexOf('win:') === 0) {
            w = running.find(item => `win:${item.id}` === key);
            if (!w) return null;
            icon = this.renderIcon(w.icon, w.title);
            title = w.title;
        } else {
            return null;
        }

        if (w) {
            lines = w.preview;
            if (w.minimized) meta = '已最小化 · 点击还原';
            else if (top && w.id === top.id) meta = '运行中 · 点击最小化 / 双击关闭';
            else meta = '运行中 · 点击切换';
        }

        return (
            <div className={styles.preview}>
                <div className={styles.previewTitle}>
                    {icon}
                    <span>{title}</span>
                </div>
                <div className={styles.previewThumb}>
                    <div className={styles.thumbBar}>
                        <span /><span /><span />
                    </div>
                    <div className={styles.thumbBody}>
                        {lines && lines.length ? lines.map((line, i) => (
                            <div className={styles.thumbLine} key={i}>{line}</div>
                        )) : (
                            <React.Fragment>
                                <div className={styles.thumbSkeleton} />
                                <div className={styles.thumbSkeletonShort} />
                            </React.Fragment>
                        )}
                    </div>
                </div>
                <div className={styles.previewMeta}>{meta}</div>
            </div>
        );
    }

    render () {
        const {pins, running, dragOverPins, backpackOffset} = this.state;
        const topWindow = this.topWindow();
        const pinItems = pins
            .filter(id => APPS[id])
            .map(id => {
                const app = APPS[id];
                const match = running.find(w => appKeyForTitle(w.title) === app.id);
                return {
                    kind: 'app',
                    app,
                    key: `pin:${id}`,
                    title: app.title,
                    icon: <WindowGlyph kind={app.kind} size={20} />,
                    active: !!match && !match.minimized && topWindow && match.id === topWindow.id,
                    running: !!match && !match.minimized,
                    minimized: !!match && match.minimized,
                    draggable: true,
                    payload: {kind: 'pin', id}
                };
            });
        // 已在固定应用中表示的弹窗不再重复渲染一份运行图标，保证 DOCK 上图标唯一
        const pinnedAppIds = new Set(pinItems.map(item => item.app.id));
        const winItems = running
            .filter(w => !pinnedAppIds.has(appKeyForTitle(w.title)))
            .map(w => ({
            kind: 'window',
            window: w,
            key: `win:${w.id}`,
            title: w.title,
            icon: w.icon,
            active: !w.minimized && topWindow && w.id === topWindow.id,
            running: !w.minimized,
            minimized: w.minimized,
            draggable: true,
            payload: {
                kind: 'window',
                id: w.id,
                appKey: appKeyForTitle(w.title),
                title: w.title
            }
        }));
        const hasTail = winItems.length > 0;

        return (
            <div
                className={classNames(styles.dock, {
                    [styles.dockHidden]: this.props.visible === false
                })}
                style={{bottom: `calc(0.65rem + ${backpackOffset}px)`}}
                ref={this.dockRef}
                onMouseMove={this.handleMouseMove}
                onMouseLeave={this.handleMouseLeave}
            >
                {this.renderPreview()}
                <div className={styles.dockInner}>
                    <div
                        className={classNames(styles.section, {
                            [styles.dropTarget]: dragOverPins
                        })}
                        onDragOver={this.handlePinsDragOver}
                        onDragLeave={this.handlePinsDragLeave}
                        onDrop={this.handlePinsDrop}
                    >
                        {pinItems.map(item => this.renderItem(item))}
                    </div>
                    {hasTail && <div className={styles.divider} />}
                    {hasTail && (
                        <div className={styles.section}>
                            {winItems.map(item => this.renderItem(item))}
                        </div>
                    )}
                </div>
            </div>
        );
    }
}

AstoDock.propTypes = {
    visible: PropTypes.bool,
    onOpenPackager: PropTypes.func,
    onOpenAddons: PropTypes.func,
    onOpenSettings: PropTypes.func
};

export default AstoDock;
