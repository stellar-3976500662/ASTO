import React from 'react';
import ReactDOM from 'react-dom';
import PropTypes from 'prop-types';
import classNames from 'classnames';

import styles from './asto-window.css';
import WindowGlyph, {glyphKindForTitle} from '../../lib/asto-glyph.jsx';
import {
    registerMinimized,
    unregisterMinimized,
    registerActive,
    updateActiveZ
} from '../../lib/asto-window-registry';

/* ASTO: 菜单栏实际高度 2rem = 32px。最大化窗口贴着它，不留缝。 */
const MENU_BAR_HEIGHT = 32;
const OPEN_MS = 200;
const CLOSE_MS = 180;
const MAX_MS = 250;

/** 与 Bilup 的窗口系统一致：尊重系统「减少动态效果」，关掉动画时直接切状态 */
const motionEnabled = () => {
    try {
        return !window.matchMedia ||
            !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch (err) {
        return true;
    }
};

/**
 * ASTO: 可拖动窗口容器（弹窗外壳）。
 *
 * 实现方式对齐 Bilup 的 .addon-window：
 *  - position: fixed，位置/尺寸直接写 element.style.left/top/width/height
 *  - 标题栏 pointerdown + setPointerCapture 拖动，rAF 合帧直接改 style
 *  - 打开 / 关闭 / 最小化 / 最大化 的动画都用 inline style 临时设置
 *    transition + transform，结束后清空（不留常驻 will-change / transform / 动画类）
 *  - 不使用 CSS keyframes、isolation、常驻合成层
 * 功能与之前保持一致：拖动、右下角缩放、最小化到左侧标签、最大化/还原、
 * 关闭、点击置顶、Esc 关闭、双击最大化、点击标题栏恢复。
 */
class AstoWindow extends React.Component {
    constructor (props) {
        super(props);
        this.state = {
            x: props.initialX,
            y: props.initialY,
            w: props.initialWidth,
            h: props.initialHeight,
            minimized: false,
            maximized: false,
            prevRect: null,
            active: true,
            z: AstoWindow.topZ++,
            // 标题是 React 节点（FormattedMessage 等）时，渲染后回读文本，
            // 供最小化标签与图标语义使用，避免一律叫「弹窗」。
            titleText: typeof props.title === 'string' ? props.title : ''
        };
        this.activeHandle = null;
        this.currentX = typeof props.initialX === 'number' ? props.initialX : 0;
        this.currentY = typeof props.initialY === 'number' ? props.initialY : 0;
        this.openTimer = null;
        this.closeTimer = null;
        this.minTimer = null;
        this.maxTimer = null;
        this.drag = null;
        this.resize = null;
        this.closing = false;
        this.windowRef = React.createRef();
        this.titleTextRef = React.createRef();
        // 拖拽/缩放期间用 rAF 合帧并直接改 DOM 样式，保证跟手且不重渲染弹窗内容。
        this.pendingRect = null;
        this.lastRect = null;
        this.rafId = null;
        this.registryId = null;
        this.setIframesInteractive = this.setIframesInteractive.bind(this);

        this.onTitlePointerDown = this.onTitlePointerDown.bind(this);
        this.onResizePointerDown = this.onResizePointerDown.bind(this);
        this.onPointerMove = this.onPointerMove.bind(this);
        this.onPointerUp = this.onPointerUp.bind(this);
        this.onKeyDown = this.onKeyDown.bind(this);
        this.handleMinimize = this.handleMinimize.bind(this);
        this.handleMaximize = this.handleMaximize.bind(this);
        this.handleClose = this.handleClose.bind(this);
        this.handleFocus = this.handleFocus.bind(this);
        this.restoreFromRegistry = this.restoreFromRegistry.bind(this);
        this.restoreInternal = this.restoreInternal.bind(this);
        this.onActiveChange = this.onActiveChange.bind(this);
    }

    componentDidMount () {
        window.addEventListener('pointermove', this.onPointerMove);
        window.addEventListener('pointerup', this.onPointerUp);
        window.addEventListener('pointercancel', this.onPointerUp);
        window.addEventListener('keydown', this.onKeyDown);
        // 首次居中（若未指定坐标）
        if (this.props.initialX === null || this.props.initialY === null) {
            this.center();
        }
        this.activeHandle = registerActive(this.state.z, this.onActiveChange);
        this.syncTitleText();
        this.playOpen();
    }

    componentDidUpdate () {
        this.syncTitleText();
    }

    /** 回读标题栏文本：标题为 React 节点时也能拿到可读名称 */
    syncTitleText () {
        const el = this.titleTextRef.current;
        const text = el ?
            String(el.textContent || '').trim() :
            (typeof this.props.title === 'string' ? this.props.title : '');
        if (text && text !== this.state.titleText) this.setState({titleText: text});
    }

    componentWillUnmount () {
        if (this.activeHandle) {
            this.activeHandle.unregister();
            this.activeHandle = null;
        }
        window.removeEventListener('pointermove', this.onPointerMove);
        window.removeEventListener('pointerup', this.onPointerUp);
        window.removeEventListener('pointercancel', this.onPointerUp);
        window.removeEventListener('keydown', this.onKeyDown);
        if (this.rafId !== null) cancelAnimationFrame(this.rafId);
        [this.openTimer, this.closeTimer, this.minTimer, this.maxTimer].forEach(timer => {
            if (timer !== null) clearTimeout(timer);
        });
        this.openTimer = null;
        this.closeTimer = null;
        this.minTimer = null;
        this.maxTimer = null;
        this.setIframesInteractive(true);
        if (this.registryId !== null) {
            unregisterMinimized(this.registryId);
            this.registryId = null;
        }
    }

    /** 顶层窗口 id 变化时更新自己的 active 状态（只在值变化时 setState） */
    onActiveChange (topId) {
        const nextActive = !!this.activeHandle && topId === this.activeHandle.id;
        if (this.state.active !== nextActive) this.setState({active: nextActive});
    }

    /** 从注册表恢复（点击左侧标签按钮） */
    restoreFromRegistry () {
        const z = AstoWindow.topZ++;
        this.setState({z});
        if (this.activeHandle) updateActiveZ(this.activeHandle.id, z);
        this.restoreInternal();
    }

    /**
     * 拖拽期间把弹窗内的 iframe 设为 pointer-events:none。
     * 否则鼠标滑过 iframe（打包器/插件等）时 pointermove 会被 iframe 吞掉，
     * 导致窗口跟不上鼠标。松手后恢复。
     */
    setIframesInteractive (interactive) {
        const el = this.windowRef.current;
        if (!el) return;
        const iframes = el.querySelectorAll('iframe');
        for (let i = 0; i < iframes.length; i++) {
            iframes[i].style.pointerEvents = interactive ? '' : 'none';
        }
    }

    /** 清理 JS 临时挂上的动画样式（对应 Bilup 的 _finish*Animation） */
    clearMotionStyle () {
        const el = this.windowRef.current;
        if (!el) return;
        el.style.transition = 'none';
        el.style.willChange = '';
        el.style.transform = '';
        el.style.transformOrigin = '';
        el.style.opacity = '';
        el.style.pointerEvents = '';
        el.style.transition = '';
    }

    /** 入场动画：opacity 0 → 1、scale 0.92 → 1，结束后清掉 inline 动画样式 */
    playOpen () {
        const el = this.windowRef.current;
        if (!el || !motionEnabled()) return;
        if (this.openTimer !== null) clearTimeout(this.openTimer);
        el.style.transition = 'none';
        el.style.willChange = 'transform, opacity';
        el.style.opacity = '0';
        el.style.transform = 'scale(0.92)';
        void el.offsetHeight;
        el.style.transition = `opacity ${OPEN_MS}ms ease-out, transform ${OPEN_MS}ms ease-out`;
        el.style.opacity = '1';
        el.style.transform = 'scale(1)';
        this.openTimer = setTimeout(() => {
            this.openTimer = null;
            this.clearMotionStyle();
        }, OPEN_MS + 20);
    }

    /** 关闭动画：结束后再通知上层卸载 */
    playClose (done) {
        const el = this.windowRef.current;
        if (!el || !motionEnabled()) {
            done();
            return;
        }
        el.style.pointerEvents = 'none';
        el.style.transition = 'none';
        void el.offsetHeight;
        el.style.willChange = 'transform, opacity';
        el.style.transition = `opacity ${CLOSE_MS}ms ease-in, transform ${CLOSE_MS}ms ease-in`;
        void el.offsetHeight;
        el.style.opacity = '0';
        el.style.transform = 'scale(0.92)';
        this.closeTimer = setTimeout(() => {
            this.closeTimer = null;
            done();
        }, CLOSE_MS + 20);
    }

    /** 最小化动画：缩一下淡出，再真正隐藏进左侧标签栏 */
    playMinimize (done) {
        const el = this.windowRef.current;
        if (!el || !motionEnabled()) {
            done();
            return;
        }
        el.style.pointerEvents = 'none';
        el.style.transition = 'none';
        void el.offsetHeight;
        el.style.willChange = 'transform, opacity';
        el.style.transformOrigin = 'left center';
        el.style.transition = `opacity ${CLOSE_MS}ms ease-in, transform ${CLOSE_MS}ms ease-in`;
        void el.offsetHeight;
        el.style.opacity = '0';
        el.style.transform = 'scale(0.8)';
        this.minTimer = setTimeout(() => {
            this.minTimer = null;
            done();
        }, CLOSE_MS + 10);
    }

    /** 最大化/还原的 FLIP 动画（与 Bilup 相同）：先跳到目标矩形，再用 transform 拉回原位过渡 */
    playRectMotion (from, to) {
        const el = this.windowRef.current;
        if (!el || !motionEnabled()) return;
        if (this.maxTimer !== null) clearTimeout(this.maxTimer);
        const dx = from.x - to.x;
        const dy = from.y - to.y;
        const sx = from.w / to.w;
        const sy = from.h / to.h;
        el.style.left = `${to.x}px`;
        el.style.top = `${to.y}px`;
        el.style.width = `${to.w}px`;
        el.style.height = `${to.h}px`;
        el.style.transformOrigin = '0 0';
        el.style.willChange = 'transform';
        el.style.transition = 'none';
        el.style.transform = `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`;
        void el.offsetHeight;
        el.style.transition = `transform ${MAX_MS}ms cubic-bezier(0.25, 0.8, 0.25, 1)`;
        el.style.transform = 'translate(0, 0) scale(1, 1)';
        this.maxTimer = setTimeout(() => {
            this.maxTimer = null;
            this.clearMotionStyle();
        }, MAX_MS + 20);
    }

    /** 把计算好的矩形直接写到 DOM，避免每帧 setState 造成整棵子树重渲染 */
    applyRect (rect) {
        const el = this.windowRef.current;
        if (!el) return;
        if ('x' in rect) {
            this.currentX = rect.x;
            el.style.left = `${rect.x}px`;
        }
        if ('y' in rect) {
            this.currentY = rect.y;
            el.style.top = `${rect.y}px`;
        }
        if ('w' in rect) el.style.width = `${rect.w}px`;
        if ('h' in rect) el.style.height = `${rect.h}px`;
    }

    /** 用 requestAnimationFrame 合帧，把最新矩形一次性提交到 DOM */
    scheduleRect (rect) {
        this.pendingRect = rect;
        this.lastRect = rect;
        if (this.rafId !== null) return;
        this.rafId = requestAnimationFrame(() => {
            this.rafId = null;
            if (this.pendingRect) {
                this.applyRect(this.pendingRect);
                this.pendingRect = null;
            }
        });
    }

    onKeyDown (e) {
        if (e.key === 'Escape' && this.props.onRequestClose) {
            this.handleClose();
        }
    }

    center () {
        const w = Math.min(this.props.initialWidth, window.innerWidth - 40);
        const h = Math.min(this.props.initialHeight, window.innerHeight - 40);
        const x = Math.max(20, (window.innerWidth - w) / 2);
        const y = Math.max(20, (window.innerHeight - h) / 2);
        this.currentX = x;
        this.currentY = y;
        this.setState({x, y, w, h});
    }

    handleFocus () {
        if (this.closing) return;
        const z = AstoWindow.topZ++;
        this.setState({z});
        if (this.activeHandle) updateActiveZ(this.activeHandle.id, z);
    }

    onTitlePointerDown (e) {
        if (e.button !== 0) return;
        if (e.target.closest('button')) return;
        this.handleFocus();
        // 最小化状态下点击标题栏恢复
        if (this.state.minimized) {
            this.restoreInternal();
            return;
        }
        if (this.state.maximized) return;
        // 锁定指针，后续 move/up 一定回到本元素，不会被 iframe 吞掉。
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch (err) { /* 老浏览器忽略 */ }
        this.setIframesInteractive(false);
        const el = this.windowRef.current;
        if (el) el.classList.add(styles.dragging);
        this.drag = {
            pointerId: e.pointerId,
            offsetX: e.clientX - this.currentX,
            offsetY: e.clientY - this.currentY
        };
        e.preventDefault();
    }

    onResizePointerDown (e) {
        if (e.button !== 0) return;
        this.handleFocus();
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch (err) { /* 老浏览器忽略 */ }
        this.setIframesInteractive(false);
        const el = this.windowRef.current;
        if (el) el.classList.add(styles.dragging);
        this.resize = {
            pointerId: e.pointerId,
            startX: e.clientX,
            startY: e.clientY,
            originW: this.state.w,
            originH: this.state.h
        };
        e.stopPropagation();
        e.preventDefault();
    }

    onPointerMove (e) {
        if (this.drag && e.pointerId === this.drag.pointerId) {
            const maxX = window.innerWidth - 80;
            const maxY = window.innerHeight - 40;
            this.scheduleRect({
                x: Math.min(maxX, Math.max(0, e.clientX - this.drag.offsetX)),
                y: Math.min(maxY, Math.max(0, e.clientY - this.drag.offsetY))
            });
        } else if (this.resize && e.pointerId === this.resize.pointerId) {
            const dx = e.clientX - this.resize.startX;
            const dy = e.clientY - this.resize.startY;
            // 缩放上限考虑窗口当前左上角，避免拖出屏幕右侧/底部
            this.scheduleRect({
                w: Math.max(this.props.minWidth, Math.min(window.innerWidth - this.state.x - 8, this.resize.originW + dx)),
                h: Math.max(this.props.minHeight, Math.min(window.innerHeight - this.state.y - 8, this.resize.originH + dy))
            });
        }
    }

    onPointerUp (e) {
        const wasDragging = this.drag && e.pointerId === this.drag.pointerId;
        const wasResizing = this.resize && e.pointerId === this.resize.pointerId;
        if (!wasDragging && !wasResizing) return;

        // 合并最后一帧，并把最终矩形同步回 state（拖拽期间只改 DOM，避免整棵子树重渲染）
        if (this.rafId !== null) {
            cancelAnimationFrame(this.rafId);
            this.rafId = null;
        }
        const finalRect = this.pendingRect || this.lastRect;
        if (finalRect) {
            this.applyRect(finalRect);
            this.setState(finalRect);
        }
        const el = this.windowRef.current;
        if (el) el.classList.remove(styles.dragging);
        this.pendingRect = null;
        this.lastRect = null;

        // Pointer Capture 在 pointerup 时浏览器会自动释放，这里显式兜底
        try {
            if (e.target.hasPointerCapture && e.target.hasPointerCapture(e.pointerId)) {
                e.target.releasePointerCapture(e.pointerId);
            }
        } catch (err) { /* ignore */ }
        if (wasDragging) this.drag = null;
        if (wasResizing) this.resize = null;
        this.setIframesInteractive(true);
    }

    handleMinimize () {
        if (this.registryId === null) {
            const title = this.state.titleText ||
                (typeof this.props.title === 'string' ? this.props.title : '') ||
                '弹窗';
            this.registryId = registerMinimized({
                title,
                // 复用标题栏图标，左侧标签栏不再只是一个空方块
                icon: this.props.icon ||
                    <WindowGlyph kind={glyphKindForTitle(title)} size={16} />,
                onRestore: this.restoreFromRegistry
            });
        }
        this.playMinimize(() => {
            this.setState({minimized: true});
        });
        if (this.props.onMinimize) this.props.onMinimize();
    }

    /** 内部恢复（双击标题栏/点标题栏等），同时注销注册表 */
    restoreInternal () {
        if (this.registryId !== null) {
            unregisterMinimized(this.registryId);
            this.registryId = null;
        }
        if (!this.state.minimized) return;
        this.setState({minimized: false}, () => {
            this.playOpen();
        });
    }

    handleMaximize () {
        const from = {x: this.currentX, y: this.currentY, w: this.state.w, h: this.state.h};
        let to;
        let prevRect;
        if (this.state.maximized) {
            const r = this.state.prevRect || from;
            to = {x: r.x, y: r.y, w: r.w, h: r.h};
            prevRect = null;
        } else {
            // 最大化时只避开菜单栏（实际 32px），贴着工作区顶部铺满
            to = {x: 0, y: MENU_BAR_HEIGHT, w: window.innerWidth, h: window.innerHeight - MENU_BAR_HEIGHT};
            prevRect = from;
        }
        this.currentX = to.x;
        this.currentY = to.y;
        this.setState({
            maximized: !this.state.maximized,
            prevRect,
            x: to.x,
            y: to.y,
            w: to.w,
            h: to.h
        }, () => {
            this.playRectMotion(from, to);
        });
    }

    handleClose () {
        if (this.closing) return;
        this.closing = true;
        if (this.registryId !== null) {
            unregisterMinimized(this.registryId);
            this.registryId = null;
        }
        this.playClose(() => {
            if (this.props.onRequestClose) this.props.onRequestClose();
        });
    }

    restore () {
        this.restoreInternal();
    }

    render () {
        const {x, y, w, h, minimized, maximized, active, z} = this.state;
        // 最小化后窗口完全隐藏，唯一入口是左侧标签栏里的标签
        if (minimized) return null;
        // 位置/尺寸走普通 fixed 布局（left/top/width/height），不使用 transform 定位
        const style = {
            left: x || 0,
            top: y || 0,
            width: w,
            height: h,
            zIndex: z
        };

        // 用 Portal 渲染到 body，脱离 GUI 组件树的 stacking context。
        // 注意：不要包一层全屏 fixed overlay——窗口自身 fixed 定位即可。
        return ReactDOM.createPortal(
                <div
                    className={classNames(styles.window, {
                        [styles.active]: active,
                        [styles.maximized]: maximized
                    })}
                    ref={this.windowRef}
                    style={style}
                    onPointerDown={this.handleFocus}
                >
                    <div
                        className={styles.titleBar}
                        onPointerDown={this.onTitlePointerDown}
                        onDoubleClick={this.handleMaximize}
                    >
                        <div className={styles.titleLeft}>
                            {this.props.headerLeft}
                            <div className={styles.titleIcon}>
                                {this.props.icon ||
                                    <WindowGlyph kind={glyphKindForTitle(this.state.titleText)} size={16} />}
                            </div>
                        </div>
                        <div
                            className={styles.titleText}
                            ref={this.titleTextRef}
                        >
                            {this.props.title}
                        </div>
                        <div className={styles.titleButtons}>
                            <button
                                className={classNames(styles.titleButton, styles.minimizeBtn)}
                                title="最小化"
                                onClick={this.handleMinimize}
                            >
                                <span />
                            </button>
                            <button
                                className={classNames(styles.titleButton, styles.maximizeBtn)}
                                title={maximized ? '还原' : '最大化'}
                                onClick={this.handleMaximize}
                            >
                                <span />
                            </button>
                            <button
                                className={classNames(styles.titleButton, styles.closeBtn)}
                                title="关闭"
                                onClick={this.handleClose}
                            >
                                <span />
                            </button>
                        </div>
                    </div>
                    <div className={styles.content}>
                        {this.props.children}
                    </div>
                    {!maximized && (
                        <div
                            className={styles.resizeHandle}
                            onPointerDown={this.onResizePointerDown}
                        />
                    )}
                </div>,
            document.body
        );
    }
}

AstoWindow.topZ = 600; /* 高于菜单栏(491)，低于右键菜单(10000) */

AstoWindow.propTypes = {
    children: PropTypes.node,
    headerLeft: PropTypes.node,
    icon: PropTypes.node,
    initialHeight: PropTypes.number,
    initialWidth: PropTypes.number,
    initialX: PropTypes.number,
    initialY: PropTypes.number,
    minHeight: PropTypes.number,
    minWidth: PropTypes.number,
    onMinimize: PropTypes.func,
    onRequestClose: PropTypes.func,
    title: PropTypes.node
};

AstoWindow.defaultProps = {
    initialX: null,
    initialY: null,
    initialWidth: 720,
    initialHeight: 560,
    minWidth: 400,
    minHeight: 300
};

export default AstoWindow;
