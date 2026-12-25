import React from 'react';
import ReactDOM from 'react-dom';
import PropTypes from 'prop-types';
import classNames from 'classnames';

import styles from './asto-window.css';
import WindowGlyph, {glyphKindForTitle} from '../../lib/asto-glyph.jsx';
import {
    registerMinimized,
    unregisterMinimized,
    restoreMinimized,
    registerActive,
    updateActiveZ
} from '../../lib/asto-window-registry';
import {emit as busEmit} from '../../lib/asto-tools-bus';

/* ASTO: 菜单栏实际高度 2rem = 32px。最大化窗口贴着它，不留缝。 */
const MENU_BAR_HEIGHT = 32;
const MOTION_MS = 220;

/**
 * ASTO: Win11 风格的可拖动窗口容器。
 * 覆盖所有遮罩弹窗（库、设置、插件等），提供：
 *  - 标题栏拖动（纯 JS，避免与 Electron 无边框 drag 区冲突）
 *  - 最小化 / 最大化还原 / 关闭
 *  - 右下角拖拽缩放
 *  - Win11 风格圆角、阴影、亚克力质感
 *  - 点击窗口置顶（z-index 递增）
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
            closing: false,
            minimizing: false,
            restoring: false,
            animating: false,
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
        this.motionRaf = null;
        this.motionTimer = null;
        this.closeTimer = null;
        this.minTimer = null;
        this.drag = null;
        this.resize = null;
        // ASTO: 舞台强制重绘的引用计数（拖拽/缩放/各类动画叠加时保证配对）
        this.motionDepth = 0;
        this.windowRef = React.createRef();
        this.titleTextRef = React.createRef();
        // ASTO: 拖拽期间用 rAF 合帧并直接改 DOM 样式，保证跟手且不重新渲染整个弹窗内容。
        this.pendingRect = null;
        this.lastRect = null;
        this.rafId = null;
        this.registryId = null;
        this.setIframesInteractive = this.setIframesInteractive.bind(this);

        this.onTitlePointerDown = this.onTitlePointerDown.bind(this);
        this.onTitleClick = this.onTitleClick.bind(this);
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
        this.setDragging = this.setDragging.bind(this);
        this.runMotion = this.runMotion.bind(this);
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
        // ASTO: 入场动画。用 scale/opacity，不碰 transform（transform 用于定位）。
        const el = this.windowRef.current;
        if (el) {
            el.classList.add(styles.opening);
            // ASTO: 入场动画期间合成层在变化，护住舞台 WebGL canvas
            this.setStageMotion(true);
            this.openTimer = setTimeout(() => {
                if (this.windowRef.current) this.windowRef.current.classList.remove(styles.opening);
                this.setStageMotion(false);
                this.openTimer = null;
            }, MOTION_MS);
        }
        // ASTO: 注册到活跃窗口表，用于判断顶层/非顶层视觉。
        this.activeHandle = registerActive(this.state.z, this.onActiveChange);
        this.syncTitleText();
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
        if (this.motionRaf !== null) cancelAnimationFrame(this.motionRaf);
        [this.openTimer, this.motionTimer, this.closeTimer, this.minTimer].forEach(timer => {
            if (timer !== null) clearTimeout(timer);
        });
        // ASTO: 卸载时兜底释放仍挂着的舞台重绘引用，避免引用计数泄漏导致舞台一直重绘
        while (this.motionDepth > 0) this.setStageMotion(false);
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
     * ASTO: 拖拽期间把弹窗内的 iframe 设为 pointer-events:none。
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

    /**
     * ASTO: 通知舞台进入/退出"弹窗活动"状态，触发 WebGL canvas 强制重绘。
     * 用 this.motionDepth 引用计数：同一个窗口的多个动画（如拖拽中又触发缩放）
     * 嵌套时，只有全部结束才发 active:false，避免中途掐断重绘。
     */
    setStageMotion (active) {
        if (active) {
            if (this.motionDepth === 0) busEmit('stage:forceRedraw', {active: true});
            this.motionDepth += 1;
        } else {
            this.motionDepth = Math.max(0, this.motionDepth - 1);
            if (this.motionDepth === 0) busEmit('stage:forceRedraw', {active: false});
        }
    }

    /** 拖拽期间关掉大阴影，避免移动时反复重绘覆盖 WebGL 舞台造成撕裂 */
    setDragging (on) {
        const el = this.windowRef.current;
        if (!el) return;
        el.classList.toggle(styles.dragging, !!on);
        // ASTO: 通知舞台在拖拽期间强制重绘，即时修复 GPU 合成造成的 canvas 撕裂。
        this.setStageMotion(on);
    }

    /**
     * 最大化/还原时给矩形变化加过渡；拖拽时不会用到，保持跟手。
     *
     * animating 必须由 React state 渲染进 className：以前用 classList.add 手动挂类，
     * 随后的 setState 改变 maximized 时 React 会全量重写 className，把 animating 冲掉，
     * 于是 CSS transition 从未生效，表现为「最大化直接跳过去、没有动画」。
     * 分两帧：先挂过渡类并强制回流让浏览器记住旧矩形，再提交新矩形。
     */
    runMotion (update) {
        if (this.motionTimer !== null) clearTimeout(this.motionTimer);
        if (this.motionRaf !== null) cancelAnimationFrame(this.motionRaf);
        // ASTO: 最大化/还原有矩形过渡动画，期间护住舞台 canvas
        this.setStageMotion(true);
        this.setState({animating: true}, () => {
            const el = this.windowRef.current;
            if (el) void el.offsetWidth;
            this.motionRaf = requestAnimationFrame(() => {
                this.motionRaf = null;
                this.setState(update, () => {
                    this.motionTimer = setTimeout(() => {
                        this.setState({animating: false});
                        this.setStageMotion(false);
                        this.motionTimer = null;
                    }, MOTION_MS);
                });
            });
        });
    }

    /** 把计算好的矩形直接写到 DOM，避免每帧 setState 造成整棵子树重渲染 */
    applyRect (rect) {
        const el = this.windowRef.current;
        if (!el) return;
        if ('x' in rect) this.currentX = rect.x;
        if ('y' in rect) this.currentY = rect.y;
        // ASTO: 用合成层位移移动窗口，不再每帧改 left/top。
        // 学习 Bilup：弹窗不动用页面重排时，软件合成器不会在舞台 WebGL 画布上
        // 反复计算「扫过的损伤矩形」，也就不会出现划过即变黑/透明的空洞。
        el.style.transform = `translate3d(${this.currentX}px, ${this.currentY}px, 0)`;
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
        // ASTO: 在标题栏上锁定指针，后续 move/up 一定回到本元素，不会被 iframe 吞掉。
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch (err) { /* 老浏览器忽略 */ }
        this.setIframesInteractive(false);
        this.setDragging(true);
        this.drag = {
            pointerId: e.pointerId,
            startX: e.clientX,
            startY: e.clientY,
            originX: this.state.x,
            originY: this.state.y
        };
        e.preventDefault();
    }

    onTitleClick (e) {
        // 双击最大化逻辑已在 onDoubleClick；此处仅避免最小化恢复后误触
        if (this.state.minimized) this.restoreInternal();
    }

    onResizePointerDown (e) {
        if (e.button !== 0) return;
        this.handleFocus();
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch (err) { /* 老浏览器忽略 */ }
        this.setIframesInteractive(false);
        this.setDragging(true);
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
            const dx = e.clientX - this.drag.startX;
            const dy = e.clientY - this.drag.startY;
            const maxX = window.innerWidth - 80;
            const maxY = window.innerHeight - 40;
            this.scheduleRect({
                x: Math.min(maxX, Math.max(0, this.drag.originX + dx)),
                y: Math.min(maxY, Math.max(0, this.drag.originY + dy))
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
        this.setDragging(false);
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
        this.setState({minimizing: true});
        this.setStageMotion(true);
        if (this.minTimer !== null) clearTimeout(this.minTimer);
        this.minTimer = setTimeout(() => {
            this.setState({minimized: true, minimizing: false});
            this.setStageMotion(false);
            this.minTimer = null;
        }, 190);
        if (this.props.onMinimize) this.props.onMinimize();
    }

    /** 内部恢复（双击标题栏/点标题栏等），同时注销注册表 */
    restoreInternal () {
        if (this.registryId !== null) {
            unregisterMinimized(this.registryId);
            this.registryId = null;
        }
        this.setState({minimized: false, restoring: true});
        this.setStageMotion(true);
        if (this.openTimer !== null) clearTimeout(this.openTimer);
        this.openTimer = setTimeout(() => {
            this.setState({restoring: false});
            this.setStageMotion(false);
            this.openTimer = null;
        }, MOTION_MS);
    }

    handleMaximize () {
        this.runMotion(oldState => {
            if (oldState.maximized) {
                const rect = oldState.prevRect || {
                    x: oldState.x, y: oldState.y, w: oldState.w, h: oldState.h
                };
                this.currentX = rect.x;
                this.currentY = rect.y;
                return {
                    maximized: false,
                    x: rect.x,
                    y: rect.y,
                    w: rect.w,
                    h: rect.h,
                    prevRect: null
                };
            }
            // 最大化时只避开菜单栏（实际 32px），贴着工作区顶部铺满
            this.currentX = 0;
            this.currentY = MENU_BAR_HEIGHT;
            return {
                maximized: true,
                prevRect: {x: oldState.x, y: oldState.y, w: oldState.w, h: oldState.h},
                x: 0,
                y: MENU_BAR_HEIGHT,
                w: window.innerWidth,
                h: window.innerHeight - MENU_BAR_HEIGHT
            };
        });
    }

    handleClose () {
        if (this.state.closing) return;
        if (this.registryId !== null) {
            unregisterMinimized(this.registryId);
            this.registryId = null;
        }
        this.setState({closing: true});
        this.setStageMotion(true);
        if (this.closeTimer !== null) clearTimeout(this.closeTimer);
        this.closeTimer = setTimeout(() => {
            if (this.props.onRequestClose) this.props.onRequestClose();
            this.setStageMotion(false);
            this.closeTimer = null;
        }, 170);
    }

    restore () {
        this.restoreInternal();
    }

    render () {
        const {x, y, w, h, minimized, maximized, closing, minimizing, restoring, animating, active, z} = this.state;
        // ASTO: 最小化动画结束后窗口完全隐藏，收进左侧标签栏
        if (minimized) return null;
        // ASTO: 位置走合成层 transform（不碰 left/top 重排），
        // 最大化/还原时对 transform 与尺寸一起做过渡。
        const style = {
            left: 0,
            top: 0,
            transform: `translate3d(${x || 0}px, ${y || 0}px, 0)`,
            width: w,
            height: h,
            zIndex: z
        };

        // ASTO: 用 Portal 渲染到 body，脱离 GUI 组件树的 stacking context。
        // 否则舞台的 WebGL canvas 独立合成层会盖住弹窗（图层 bug）。
        // 注意：不要包一层全屏 fixed overlay——它会覆盖舞台 WebGL canvas，
        // 触发 GPU 合成冲突，导致舞台渲染撕裂/变黑。窗口自身 fixed 定位即可。
        return ReactDOM.createPortal(
                <div
                    className={classNames(styles.window, {
                        [styles.active]: active,
                        [styles.maximized]: maximized,
                        [styles.closing]: closing,
                        [styles.minimizing]: minimizing,
                        [styles.restoring]: restoring,
                        [styles.animating]: animating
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
