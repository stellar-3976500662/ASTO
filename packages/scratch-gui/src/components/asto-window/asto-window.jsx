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

/* ASTO 菜单栏实际高度 2rem = 32px，最大化窗口贴着它铺满工作区 */
const MENU_BAR_HEIGHT = 32;

/* 与 Bilup class h 的动画时长保持一致 */
const OPEN_MS = 200;
const CLOSE_MS = 180;
const MAX_MS = 250;

/* Bilup addResizeHandles 的 8 个方向手柄样式，逐项照搬 */
const RESIZE_DIRS = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'];
const RESIZE_HANDLE_STYLE = {
    n: {top: '0', left: '8px', right: '8px', height: '4px', cursor: 'n-resize'},
    ne: {top: '0', right: '0', width: '8px', height: '8px', cursor: 'ne-resize'},
    e: {right: '0', top: '8px', bottom: '8px', width: '4px', cursor: 'e-resize'},
    se: {bottom: '0', right: '0', width: '8px', height: '8px', cursor: 'se-resize'},
    s: {bottom: '0', left: '8px', right: '8px', height: '4px', cursor: 's-resize'},
    sw: {bottom: '0', left: '0', width: '8px', height: '8px', cursor: 'sw-resize'},
    w: {left: '0', top: '8px', bottom: '8px', width: '4px', cursor: 'w-resize'},
    nw: {top: '0', left: '0', width: '8px', height: '8px', cursor: 'nw-resize'}
};

/** 对应 Bilup 的 WebAnimations.getAnimationsEnabled()，尊重系统减少动态效果 */
const motionEnabled = () => {
    try {
        return !window.matchMedia ||
            !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch (err) {
        return true;
    }
};

/**
 * ASTO 可拖动窗口外壳，逐条照搬 Bilup.html 中 DOM 弹窗 class h 的逻辑：
 *  - createWindow: position:fixed + 一次性写 left/top/width/height，常驻 transition:none
 *  - addDragFunctionality / handleDrag: 标题栏 pointerdown + setPointerCapture，
 *    pointermove 绑在标题栏自身，rAF 合帧只写 style.left/top，不碰 transform
 *  - addResizeHandles / handleResize: 8 方向手柄，pointer capture + rAF 合帧
 *  - show / hide / destroy: 临时 inline willChange + opacity + scale 过渡，结束即清
 *  - maximize / restore / _animateMaximizeRestore: FLIP 过渡，结束即清
 *
 * 几何由 this.x/y/width/height 与 DOM inline style 维护，不进 React state，
 * 因此 React 重渲染不会覆盖动画或拖动中的窗口位置，也不会产生常驻合成层。
 */
class AstoWindow extends React.Component {
    constructor (props) {
        super(props);
        this.state = {
            minimized: false,
            maximized: false,
            active: true,
            z: AstoWindow.topZ++,
            titleText: typeof props.title === 'string' ? props.title : ''
        };

        this.x = typeof props.initialX === 'number' ? props.initialX : 0;
        this.y = typeof props.initialY === 'number' ? props.initialY : 0;
        this.width = props.initialWidth;
        this.height = props.initialHeight;
        this.savedState = null;
        this.closing = false;
        this.registryId = null;
        this.activeHandle = null;

        this.isDragging = false;
        this.dragPointerId = null;
        this.dragOffset = {x: 0, y: 0};
        this._pendingDragPos = null;
        this._dragRaf = null;

        this.isResizing = false;
        this.resizePointerId = null;
        this.resizeDirection = null;
        this.resizeStart = null;
        this.resizeHandle = null;
        this._pendingResize = null;
        this._resizeRaf = null;

        this._animTimer = null;
        this.windowRef = React.createRef();
        this.titleBarRef = React.createRef();
        this.titleTextRef = React.createRef();

        this.handleDrag = this.handleDrag.bind(this);
        this.handleDragEnd = this.handleDragEnd.bind(this);
        this.handleResize = this.handleResize.bind(this);
        this.handleResizeEnd = this.handleResizeEnd.bind(this);
        this.handleFocus = this.handleFocus.bind(this);
        this.onKeyDown = this.onKeyDown.bind(this);
        this.onTitlePointerDown = this.onTitlePointerDown.bind(this);
        this.onResizePointerDown = this.onResizePointerDown.bind(this);
        this.handleMinimize = this.handleMinimize.bind(this);
        this.handleMaximize = this.handleMaximize.bind(this);
        this.handleClose = this.handleClose.bind(this);
        this.restoreFromRegistry = this.restoreFromRegistry.bind(this);
        this.restoreInternal = this.restoreInternal.bind(this);
        this.onActiveChange = this.onActiveChange.bind(this);
    }

    componentDidMount () {
        window.addEventListener('keydown', this.onKeyDown);
        // Bilup createWindow：常驻 transition: none，杜绝任何 CSS 过渡残留
        if (this.windowRef.current) this.windowRef.current.style.transition = 'none';
        if (this.props.initialX === null || this.props.initialY === null) {
            this.center();
        }
        this.applyRect({x: this.x, y: this.y, w: this.width, h: this.height});
        this.activeHandle = registerActive(this.state.z, this.onActiveChange);
        this.syncTitleText();
        this.playOpen();
    }

    componentDidUpdate () {
        this.syncTitleText();
    }

    componentWillUnmount () {
        window.removeEventListener('keydown', this.onKeyDown);
        this.detachDragListeners();
        this.detachResizeListeners();
        if (this._dragRaf !== null) {
            cancelAnimationFrame(this._dragRaf);
            this._dragRaf = null;
        }
        if (this._resizeRaf !== null) {
            cancelAnimationFrame(this._resizeRaf);
            this._resizeRaf = null;
        }
        if (this._animTimer !== null) {
            clearTimeout(this._animTimer);
            this._animTimer = null;
        }
        if (this.activeHandle) {
            this.activeHandle.unregister();
            this.activeHandle = null;
        }
        if (this.registryId !== null) {
            unregisterMinimized(this.registryId);
            this.registryId = null;
        }
        this.setIframesInteractive(true);
    }

    /** 回读标题栏文本：标题为 React 节点时也能拿到可读名称 */
    syncTitleText () {
        const el = this.titleTextRef.current;
        const text = el ?
            String(el.textContent || '').trim() :
            (typeof this.props.title === 'string' ? this.props.title : '');
        if (text && text !== this.state.titleText) this.setState({titleText: text});
    }

    /** 顶层窗口 id 变化时更新自己的 active 状态 */
    onActiveChange (topId) {
        const nextActive = !!this.activeHandle && topId === this.activeHandle.id;
        if (this.state.active !== nextActive) this.setState({active: nextActive});
    }

    /** 点击左侧标签栏恢复 */
    restoreFromRegistry () {
        const z = AstoWindow.topZ++;
        this.setState({z});
        if (this.activeHandle) updateActiveZ(this.activeHandle.id, z);
        this.restoreInternal();
    }

    /** ASTO 特有：拖动期间屏蔽弹窗内的 iframe，避免指针被 iframe 吞掉 */
    setIframesInteractive (interactive) {
        const el = this.windowRef.current;
        if (!el) return;
        const iframes = el.querySelectorAll('iframe');
        for (let i = 0; i < iframes.length; i++) {
            iframes[i].style.pointerEvents = interactive ? '' : 'none';
        }
    }

    /** 把矩形直接写到 DOM，React 不参与几何渲染 */
    applyRect (rect) {
        const el = this.windowRef.current;
        if (!el) return;
        if ('x' in rect) {
            this.x = rect.x;
            el.style.left = `${rect.x}px`;
        }
        if ('y' in rect) {
            this.y = rect.y;
            el.style.top = `${rect.y}px`;
        }
        if ('w' in rect) {
            this.width = rect.w;
            el.style.width = `${rect.w}px`;
        }
        if ('h' in rect) {
            this.height = rect.h;
            el.style.height = `${rect.h}px`;
        }
    }

    center () {
        const w = Math.min(this.width, window.innerWidth - 40);
        const h = Math.min(this.height, window.innerHeight - 40);
        this.applyRect({
            x: Math.max(20, (window.innerWidth - w) / 2),
            y: Math.max(20, (window.innerHeight - h) / 2),
            w,
            h
        });
    }

    /** 以下动画方法与 Bilup class h 的 show / hide / destroy / _animate* 一一对应 */

    finishMaximizeRestoreAnimation () {
        this._animTimer = null;
        const el = this.windowRef.current;
        if (!el) return;
        el.style.transition = 'none';
        el.style.willChange = '';
        el.style.transformOrigin = '';
        el.style.transform = '';
    }

    abortAnimation () {
        const el = this.windowRef.current;
        if (!el) return;
        if (this._animTimer !== null) {
            clearTimeout(this._animTimer);
            this._animTimer = null;
        }
        this.finishMaximizeRestoreAnimation();
        if (!this.state.minimized) el.style.display = 'flex';
        el.style.opacity = '1';
        el.style.transform = '';
        el.style.pointerEvents = '';
        el.style.willChange = '';
        el.style.transition = 'none';
    }

    playOpen () {
        const el = this.windowRef.current;
        if (!el || !motionEnabled()) {
            if (el) {
                el.style.opacity = '1';
                el.style.transform = '';
                el.style.pointerEvents = '';
                el.style.transition = 'none';
            }
            return;
        }
        if (this._animTimer !== null) {
            clearTimeout(this._animTimer);
            this._animTimer = null;
        }
        this.finishMaximizeRestoreAnimation();
        el.style.willChange = 'transform, opacity';
        el.style.opacity = '0';
        el.style.transform = 'scale(0.92)';
        el.style.transition = `opacity ${OPEN_MS}ms ease-out, transform ${OPEN_MS}ms ease-out`;
        void el.offsetHeight;
        el.style.opacity = '1';
        el.style.transform = 'scale(1)';
        this._animTimer = setTimeout(() => {
            this._animTimer = null;
            if (!el) return;
            el.style.transition = 'none';
            el.style.willChange = '';
            el.style.transform = '';
            el.style.transformOrigin = '';
            el.style.opacity = '';
        }, OPEN_MS + 20);
    }

    /** 对应 Bilup hide() / destroy() 的淡出收尾，结束后由 done 决定卸载或隐藏 */
    playClose (done) {
        const el = this.windowRef.current;
        if (!el || !motionEnabled()) {
            done();
            return;
        }
        if (this._animTimer !== null) {
            clearTimeout(this._animTimer);
            this._animTimer = null;
        }
        this.finishMaximizeRestoreAnimation();
        el.style.pointerEvents = 'none';
        el.style.transition = 'none';
        void el.offsetHeight;
        el.style.willChange = 'transform, opacity';
        el.style.transition = `opacity ${CLOSE_MS}ms ease-in, transform ${CLOSE_MS}ms ease-in`;
        void el.offsetHeight;
        el.style.opacity = '0';
        el.style.transform = 'scale(0.92)';
        this._animTimer = setTimeout(() => {
            this._animTimer = null;
            done();
        }, CLOSE_MS + 20);
    }

    /** 对应 Bilup _animateMaximizeRestore(from, to) 的 FLIP 过渡 */
    playRectMotion (from, to) {
        const el = this.windowRef.current;
        if (!el || !motionEnabled()) return;
        if (this._animTimer !== null) {
            clearTimeout(this._animTimer);
            this._animTimer = null;
        }
        this.finishMaximizeRestoreAnimation();
        const dx = from.x - to.x;
        const dy = from.y - to.y;
        const sx = from.w / to.w;
        const sy = from.h / to.h;
        el.style.transformOrigin = '0 0';
        el.style.willChange = 'transform';
        el.style.transition = 'none';
        el.style.transform = `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`;
        void el.offsetHeight;
        el.style.transition = `transform ${MAX_MS}ms cubic-bezier(0.25, 0.8, 0.25, 1)`;
        el.style.transform = 'translate(0, 0) scale(1, 1)';
        this._animTimer = setTimeout(() => {
            this.finishMaximizeRestoreAnimation();
        }, MAX_MS + 10);
    }

    /** 对应 Bilup addDragFunctionality */
    onTitlePointerDown (e) {
        if (e.button !== 0) return;
        if (e.target.closest('button')) return;
        this.handleFocus();
        if (this.state.minimized) {
            this.restoreInternal();
            return;
        }
        if (this.state.maximized) return;
        this.isDragging = true;
        this.dragPointerId = e.pointerId;
        const left = parseInt(this.windowRef.current.style.left, 10) || this.x;
        const top = parseInt(this.windowRef.current.style.top, 10) || this.y;
        this.dragOffset = {x: e.clientX - left, y: e.clientY - top};
        const header = this.titleBarRef.current;
        try { header.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
        this.setIframesInteractive(false);
        header.addEventListener('pointermove', this.handleDrag);
        header.addEventListener('pointerup', this.handleDragEnd);
        header.addEventListener('pointercancel', this.handleDragEnd);
        e.preventDefault();
    }

    /** 对应 Bilup handleDrag */
    handleDrag (e) {
        if (!this.isDragging) return;
        if (this.dragPointerId !== null && e.pointerId !== this.dragPointerId) return;
        const tx = e.clientX - this.dragOffset.x;
        const ty = e.clientY - this.dragOffset.y;
        const x = Math.max(-(this.width - 50), Math.min(tx, window.innerWidth - 50));
        const y = Math.max(0, Math.min(ty, window.innerHeight - 50));
        this._pendingDragPos = {x, y};
        if (!this._dragRaf) {
            this._dragRaf = requestAnimationFrame(() => {
                this._dragRaf = null;
                if (this._pendingDragPos) {
                    const pos = this._pendingDragPos;
                    this._pendingDragPos = null;
                    this.applyRect(pos);
                }
            });
        }
    }

    /** 对应 Bilup handleDragEnd */
    handleDragEnd (e) {
        if (e && this.dragPointerId !== null && e.pointerId !== this.dragPointerId) return;
        this.isDragging = false;
        if (this._dragRaf) {
            cancelAnimationFrame(this._dragRaf);
            this._dragRaf = null;
        }
        if (this._pendingDragPos) {
            const pos = this._pendingDragPos;
            this._pendingDragPos = null;
            this.applyRect(pos);
        }
        if (this.dragPointerId !== null) {
            const header = this.titleBarRef.current;
            try { header.releasePointerCapture(this.dragPointerId); } catch (err) { /* ignore */ }
            this.dragPointerId = null;
        }
        this.detachDragListeners();
        this.setIframesInteractive(true);
    }

    detachDragListeners () {
        const header = this.titleBarRef.current;
        if (!header) return;
        header.removeEventListener('pointermove', this.handleDrag);
        header.removeEventListener('pointerup', this.handleDragEnd);
        header.removeEventListener('pointercancel', this.handleDragEnd);
    }

    /** 对应 Bilup addResizeHandles / startResize */
    onResizePointerDown (e, dir) {
        if (e.button !== 0) return;
        e.stopPropagation();
        this.handleFocus();
        this.isResizing = true;
        this.resizeDirection = dir;
        this.resizePointerId = e.pointerId;
        this.resizeHandle = e.currentTarget;
        const rect = this.windowRef.current.getBoundingClientRect();
        this.resizeStart = {
            x: e.clientX,
            y: e.clientY,
            width: rect.width,
            height: rect.height,
            left: rect.left,
            top: rect.top
        };
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
        this.setIframesInteractive(false);
        this.resizeHandle.addEventListener('pointermove', this.handleResize);
        this.resizeHandle.addEventListener('pointerup', this.handleResizeEnd);
        this.resizeHandle.addEventListener('pointercancel', this.handleResizeEnd);
        e.preventDefault();
    }

    /** 对应 Bilup handleResize */
    handleResize (e) {
        if (!this.isResizing) return;
        if (this.resizePointerId !== null && e.pointerId !== this.resizePointerId) return;
        const dx = e.clientX - this.resizeStart.x;
        const dy = e.clientY - this.resizeStart.y;
        const dir = this.resizeDirection;
        let w = this.resizeStart.width;
        let h = this.resizeStart.height;
        let x = this.resizeStart.left;
        let y = this.resizeStart.top;
        if (dir.includes('e')) w += dx;
        if (dir.includes('w')) { w -= dx; x = this.resizeStart.left + dx; }
        if (dir.includes('s')) h += dy;
        if (dir.includes('n')) { h -= dy; y = this.resizeStart.top + dy; }
        const rawW = w;
        const rawH = h;
        w = Math.max(this.props.minWidth, w);
        h = Math.max(this.props.minHeight, h);
        const maxW = this.props.maxWidth || window.innerWidth - 16;
        const maxH = this.props.maxHeight || window.innerHeight - 16;
        w = Math.min(maxW, w);
        h = Math.min(maxH, h);
        if (dir.includes('w') && w !== rawW) x = this.resizeStart.left + (this.resizeStart.width - w);
        if (dir.includes('n') && h !== rawH) y = this.resizeStart.top + (this.resizeStart.height - h);
        this._pendingResize = {x, y, w, h};
        if (!this._resizeRaf) {
            this._resizeRaf = requestAnimationFrame(() => {
                this._resizeRaf = null;
                if (this._pendingResize) {
                    const rect = this._pendingResize;
                    this._pendingResize = null;
                    this.applyRect(rect);
                }
            });
        }
    }

    /** 对应 Bilup handleResizeEnd */
    handleResizeEnd (e) {
        if (e && this.resizePointerId !== null && e.pointerId !== this.resizePointerId) return;
        this.isResizing = false;
        if (this._resizeRaf) {
            cancelAnimationFrame(this._resizeRaf);
            this._resizeRaf = null;
        }
        if (this._pendingResize) {
            const rect = this._pendingResize;
            this._pendingResize = null;
            this.applyRect(rect);
        }
        if (this.resizeHandle && this.resizePointerId !== null) {
            try { this.resizeHandle.releasePointerCapture(this.resizePointerId); } catch (err) { /* ignore */ }
        }
        this.detachResizeListeners();
        this.resizePointerId = null;
        this.resizeHandle = null;
        this.setIframesInteractive(true);
    }

    detachResizeListeners () {
        const handle = this.resizeHandle;
        if (!handle) return;
        handle.removeEventListener('pointermove', this.handleResize);
        handle.removeEventListener('pointerup', this.handleResizeEnd);
        handle.removeEventListener('pointercancel', this.handleResizeEnd);
    }

    onKeyDown (e) {
        if (e.key !== 'Escape' || !this.props.onRequestClose || this.closing) return;
        // Bilup escapeHandler：只有顶层可见窗口响应 Esc
        if (!this.state.active || this.state.minimized) return;
        this.handleClose();
    }

    handleFocus () {
        if (this.closing) return;
        const z = AstoWindow.topZ++;
        this.setState({z});
        if (this.activeHandle) updateActiveZ(this.activeHandle.id, z);
    }

    /** 对应 Bilup minimize() -> hide()：隐藏 DOM 但保留节点，恢复时复用 */
    handleMinimize () {
        if (this.registryId === null) {
            const title = this.state.titleText ||
                (typeof this.props.title === 'string' ? this.props.title : '') ||
                '弹窗';
            this.registryId = registerMinimized({
                title,
                icon: this.props.icon ||
                    <WindowGlyph kind={glyphKindForTitle(title)} size={16} />,
                onRestore: this.restoreFromRegistry
            });
        }
        this.playClose(() => {
            const el = this.windowRef.current;
            if (el) {
                el.style.display = 'none';
                el.style.transition = 'none';
                el.style.willChange = '';
            }
            this.setState({minimized: true});
        });
        if (this.props.onMinimize) this.props.onMinimize();
    }

    restoreInternal () {
        if (this.registryId !== null) {
            unregisterMinimized(this.registryId);
            this.registryId = null;
        }
        if (!this.state.minimized) return;
        this.setState({minimized: false}, () => {
            const el = this.windowRef.current;
            if (el) {
                el.style.display = 'flex';
                el.style.pointerEvents = 'auto';
            }
            this.playOpen();
        });
    }

    /** 对应 Bilup maximize() / restore() */
    handleMaximize () {
        if (this.state.maximized) this.restore();
        else this.maximize();
    }

    maximize () {
        if (this.state.maximized) return;
        this.abortAnimation();
        const from = {x: this.x, y: this.y, w: this.width, h: this.height};
        this.savedState = from;
        // Bilup 用 100vw/100vh；ASTO 保留 32px 菜单栏，贴着工作区铺满
        const to = {x: 0, y: MENU_BAR_HEIGHT, w: window.innerWidth, h: window.innerHeight - MENU_BAR_HEIGHT};
        this.setState({maximized: true});
        this.applyRect(to);
        this.playRectMotion(from, to);
        if (this.props.onMaximize) this.props.onMaximize();
    }

    restore () {
        if (!this.state.maximized) return;
        this.abortAnimation();
        const r = this.savedState || {
            x: 100, y: 80, w: this.props.initialWidth, h: this.props.initialHeight
        };
        const from = {
            x: 0, y: MENU_BAR_HEIGHT, w: window.innerWidth, h: window.innerHeight - MENU_BAR_HEIGHT
        };
        const to = {x: r.x, y: r.y, w: r.w, h: r.h};
        this.setState({maximized: false});
        this.applyRect(to);
        this.playRectMotion(from, to);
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

    render () {
        const {minimized, maximized, active, z} = this.state;
        // 几何完全由 componentDidMount 与各交互直接写 DOM inline style，
        // render 只管 zIndex 与显示状态，避免 React 覆盖 FLIP 动画
        const style = {
            zIndex: z,
            display: minimized ? 'none' : 'flex'
        };
        const stopBubble = e => e.stopPropagation();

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
                        ref={this.titleBarRef}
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
                                onPointerDown={stopBubble}
                                onClick={this.handleMinimize}
                            >
                                <span />
                            </button>
                            <button
                                className={classNames(styles.titleButton, styles.maximizeBtn)}
                                title={maximized ? '还原' : '最大化'}
                                onPointerDown={stopBubble}
                                onClick={this.handleMaximize}
                            >
                                <span />
                            </button>
                            <button
                                className={classNames(styles.titleButton, styles.closeBtn)}
                                title="关闭"
                                onPointerDown={stopBubble}
                                onClick={this.handleClose}
                            >
                                <span />
                            </button>
                        </div>
                    </div>
                    <div className={styles.content}>
                        {this.props.children}
                    </div>
                    {!maximized && RESIZE_DIRS.map(dir => (
                        <div
                            key={dir}
                            className={styles.resizeHandle}
                            style={{...RESIZE_HANDLE_STYLE[dir], position: 'absolute',
                                backgroundColor: 'transparent', zIndex: 10, touchAction: 'none'}}
                            onPointerDown={e => this.onResizePointerDown(e, dir)}
                        />
                    ))}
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
    maxHeight: PropTypes.number,
    maxWidth: PropTypes.number,
    minHeight: PropTypes.number,
    minWidth: PropTypes.number,
    onMaximize: PropTypes.func,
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
