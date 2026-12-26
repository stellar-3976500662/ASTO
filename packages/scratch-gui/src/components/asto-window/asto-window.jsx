import React from 'react';
import ReactDOM from 'react-dom';
import PropTypes from 'prop-types';
import classNames from 'classnames';

import Minus from '@icon-park/react/es/icons/Minus';
import Square from '@icon-park/react/es/icons/Square';
import Copy from '@icon-park/react/es/icons/Copy';
import Close from '@icon-park/react/es/icons/Close';

import styles from './asto-window.css';
import WindowGlyph, {glyphKindForTitle} from '../../lib/asto-glyph.jsx';
import {
    registerMinimized,
    unregisterMinimized,
    registerActive,
    updateActiveZ,
    updateWindowMeta,
    getLastWindowRect,
    getDockAnchor,
    pulseDockItem,
    appKeyForTitle,
    consumeLaunchOrigin
} from '../../lib/asto-window-registry';

/* ASTO 菜单栏高度 32px：最大化窗口贴着菜单栏铺满工作区 */
const MENU_BAR_HEIGHT = 32;

/* 动效时长：短促利落，结束立即清理临时样式 */
const ANIM = {
    open: 160,
    close: 140,
    rect: 220
};

/* 八方向缩放手柄：边 4px、角 8px，命中区互不重叠 */
const RESIZE_DIRS = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'];
const RESIZE_GEOMETRY = {
    n: {top: 0, left: 8, right: 8, height: 4, cursor: 'n-resize'},
    ne: {top: 0, right: 0, width: 8, height: 8, cursor: 'ne-resize'},
    e: {right: 0, top: 8, bottom: 8, width: 4, cursor: 'e-resize'},
    se: {bottom: 0, right: 0, width: 8, height: 8, cursor: 'se-resize'},
    s: {bottom: 0, left: 8, right: 8, height: 4, cursor: 's-resize'},
    sw: {bottom: 0, left: 0, width: 8, height: 8, cursor: 'sw-resize'},
    w: {left: 0, top: 8, bottom: 8, width: 4, cursor: 'w-resize'},
    nw: {top: 0, left: 0, width: 8, height: 8, cursor: 'nw-resize'}
};

const prefersReducedMotion = () => {
    try {
        return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (err) {
        return false;
    }
};

/* 阻尼缓动：快速起步、柔和收束，单调收敛无过冲回弹 */
const easeOutCubic = t => 1 - Math.pow(1 - t, 3);

/** 窗口控制按钮图标：取自 IconPark 官方 outline 图标集 */
const SYS_ICONS = {
    min: Minus,
    max: Square,
    restore: Copy,
    close: Close
};

const SysGlyph = ({kind}) => {
    const Icon = SYS_ICONS[kind] || Close;
    return (
        <Icon size={12} strokeWidth={6} theme="outline" aria-hidden="true" focusable="false" />
    );
};

SysGlyph.propTypes = {
    kind: PropTypes.oneOf(['min', 'max', 'restore', 'close']).isRequired
};

/**
 * ASTO 自研窗口内核。
 *
 * 架构分三层，互相独立、便于拓展：
 *  1. 几何层：唯一真相源 this.rect，commitRect 只写真正变化的 DOM 样式，
 *     React 不参与几何渲染，重渲染不会打断拖动与动画。
 *  2. 指针会话层：拖动与八方向缩放共用一套 pointer capture + rAF 合帧会话，
 *     会话内自动屏蔽 iframe；新增交互只需扩展一种会话求解函数。
 *  3. 动效层：临时 inline 过渡，结束立即清空，根元素常驻 transition:none，
 *     不留常驻合成层；尊重系统减少动态效果偏好。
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

        this.rect = {
            x: typeof props.initialX === 'number' ? props.initialX : 0,
            y: typeof props.initialY === 'number' ? props.initialY : 0,
            w: props.initialWidth,
            h: props.initialHeight
        };
        this.savedRect = null;
        this.closing = false;
        this.registryId = null;
        this.activeHandle = null;
        this.activeId = null;
        this.dockKey = '';
        this.scrollRaf = 0;
        this.previewRaf = 0;
        this.previewObserver = null;
        this.curlRef = React.createRef();
        this.contentRef = React.createRef();

        /* 当前指针会话：{kind, pointerId, target, origin, pending, raf} */
        this.session = null;
        this.animTimer = null;

        this.windowRef = React.createRef();
        this.titleBarRef = React.createRef();
        this.titleTextRef = React.createRef();

        this.handleFocus = this.handleFocus.bind(this);
        this.onKeyDown = this.onKeyDown.bind(this);
        this.onWindowResize = this.onWindowResize.bind(this);
        this.onTitlePointerDown = this.onTitlePointerDown.bind(this);
        this.onResizePointerDown = this.onResizePointerDown.bind(this);
        this.onSessionMove = this.onSessionMove.bind(this);
        this.onSessionEnd = this.onSessionEnd.bind(this);
        this.handleMinimize = this.handleMinimize.bind(this);
        this.handleMaximize = this.handleMaximize.bind(this);
        this.handleClose = this.handleClose.bind(this);
        this.restoreFromRegistry = this.restoreFromRegistry.bind(this);
        this.restoreInternal = this.restoreInternal.bind(this);
        this.onActiveChange = this.onActiveChange.bind(this);
        this.publishPreview = this.publishPreview.bind(this);
    }

    componentDidMount () {
        window.addEventListener('keydown', this.onKeyDown);
        window.addEventListener('resize', this.onWindowResize);
        if (this.props.initialX === null || this.props.initialY === null) {
            this.cascade();
        }
        this.commitRect(this.rect);
        const title = this.state.titleText || this.props.title || '弹窗';
        this.activeHandle = registerActive(
            this.state.z,
            this.onActiveChange,
            () => ({...this.rect}),
            {
                key: appKeyForTitle(title),
                title,
                icon: this.props.icon || <WindowGlyph kind={glyphKindForTitle(title)} size={20} />,
                minimized: false,
                onFocus: this.handleFocus,
                onRestore: this.restoreFromRegistry,
                onMinimize: this.handleMinimize,
                onMaximize: this.handleMaximize,
                onClose: this.handleClose
            }
        );
        this.activeId = this.activeHandle.id;
        this.dockKey = `win-${this.activeId}`;
        this.syncTitleText();
        this.animateLaunch();
        this.publishPreview();
        if (this.contentRef.current && typeof MutationObserver !== 'undefined') {
            this.previewObserver = new MutationObserver(this.publishPreview);
            this.previewObserver.observe(this.contentRef.current, {
                childList: true, subtree: true, characterData: true
            });
        }
    }

    componentDidUpdate () {
        this.syncTitleText();
        this.publishPreview();
    }

    componentWillUnmount () {
        window.removeEventListener('keydown', this.onKeyDown);
        window.removeEventListener('resize', this.onWindowResize);
        if (this.previewObserver) {
            this.previewObserver.disconnect();
            this.previewObserver = null;
        }
        if (this.previewRaf) cancelAnimationFrame(this.previewRaf);
        this.endSession();
        this.clearAnim();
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

    /* ---------------- 几何层 ---------------- */

    /** 只写发生变化的样式；DOM 尚未写入时即使数值未变也必须落盘，避免被内容撑开 */
    commitRect (patch) {
        const el = this.windowRef.current;
        if (!el) return;
        const keys = [
            ['x', 'left'],
            ['y', 'top'],
            ['w', 'width'],
            ['h', 'height']
        ];
        for (let i = 0; i < keys.length; i++) {
            const [k, css] = keys[i];
            if (k in patch && (patch[k] !== this.rect[k] || !el.style[css])) {
                this.rect[k] = patch[k];
                el.style[css] = `${patch[k]}px`;
            }
        }
    }

    /** 新弹窗向右下级联偏移，避开上一个弹窗；触边回绕，始终留在视口内 */
    cascade () {
        const step = 30;
        const margin = 20;
        const top = 40; // 让开 32px 菜单栏
        const vw = document.documentElement.clientWidth || window.innerWidth;
        const vh = document.documentElement.clientHeight || window.innerHeight;
        const minW = Math.min(this.props.minWidth || 400, vw - margin * 2);
        const minH = Math.min(this.props.minHeight || 300, vh - top - margin);
        const w = Math.max(minW, Math.min(this.rect.w, vw - margin * 2));
        const h = Math.max(minH, Math.min(this.rect.h, vh - top - margin));
        const maxX = Math.max(margin, vw - w - margin);
        const maxY = Math.max(top, vh - h - margin);
        const prev = getLastWindowRect();
        let x = prev ? prev.x + step : Math.max(margin, (vw - w) / 2);
        let y = prev ? prev.y + step : Math.max(top, (top + vh - h) / 2);
        if (x > maxX) x = margin + ((x - margin) % Math.max(1, maxX - margin));
        if (y > maxY) y = top + ((y - top) % Math.max(1, maxY - top));
        this.commitRect({x, y, w, h});
    }

    /** 会话内屏蔽弹窗中的 iframe，避免指针被 iframe 吞掉 */
    setIframesInteractive (interactive) {
        const el = this.windowRef.current;
        if (!el) return;
        const iframes = el.querySelectorAll('iframe');
        for (let i = 0; i < iframes.length; i++) {
            iframes[i].style.pointerEvents = interactive ? '' : 'none';
        }
    }

    /* ---------------- 指针会话层 ---------------- */

    /** 统一启动拖动 / 缩放会话 */
    startSession (e, kind, target, extra) {
        this.endSession();
        const session = {
            kind,
            pointerId: e.pointerId,
            target,
            origin: {
                x: e.clientX,
                y: e.clientY,
                rect: {...this.rect}
            },
            extra: extra || {},
            pending: null,
            raf: 0
        };
        try { target.setPointerCapture(e.pointerId); } catch (err) { /* 兼容不支持capture的环境 */ }
        target.addEventListener('pointermove', this.onSessionMove);
        target.addEventListener('pointerup', this.onSessionEnd);
        target.addEventListener('pointercancel', this.onSessionEnd);
        this.session = session;
        this.setIframesInteractive(false);
        e.preventDefault();
    }

    /** 按会话类型求解目标矩形，rAF 合帧写 DOM */
    onSessionMove (e) {
        const s = this.session;
        if (!s || e.pointerId !== s.pointerId) return;
        const dx = e.clientX - s.origin.x;
        const dy = e.clientY - s.origin.y;
        let next;
        if (s.kind === 'move') {
            const o = s.origin.rect;
            next = {
                x: Math.max(-(o.w - 50), Math.min(o.x + dx, window.innerWidth - 50)),
                y: Math.max(0, Math.min(o.y + dy, window.innerHeight - 50))
            };
        } else if (s.kind === 'resize') {
            next = this.solveResize(s.origin.rect, s.extra.dir, dx, dy);
        } else {
            return;
        }
        s.pending = next;
        if (!s.raf) {
            s.raf = requestAnimationFrame(() => {
                s.raf = 0;
                if (s.pending && this.session === s) {
                    this.commitRect(s.pending);
                    s.pending = null;
                }
            });
        }
    }

    /** 八方向缩放求解：先按方向变形，再做最小/最大尺寸夹紧并补偿锚点 */
    solveResize (o, dir, dx, dy) {
        let x = o.x;
        let y = o.y;
        let w = o.w;
        let h = o.h;
        if (dir.indexOf('e') !== -1) w += dx;
        if (dir.indexOf('s') !== -1) h += dy;
        if (dir.indexOf('w') !== -1) { w -= dx; x += dx; }
        if (dir.indexOf('n') !== -1) { h -= dy; y += dy; }

        const minW = this.props.minWidth;
        const minH = this.props.minHeight;
        const maxW = this.props.maxWidth || window.innerWidth - 16;
        const maxH = this.props.maxHeight || window.innerHeight - 16;
        const cw = Math.max(minW, Math.min(maxW, w));
        const ch = Math.max(minH, Math.min(maxH, h));
        if (dir.indexOf('w') !== -1) x += (w - cw);
        if (dir.indexOf('n') !== -1) y += (h - ch);
        return {x, y, w: cw, h: ch};
    }

    /** 提交最后一帧并释放指针捕获与 iframe 屏蔽 */
    endSession () {
        const s = this.session;
        if (!s) return;
        this.session = null;
        if (s.raf) {
            cancelAnimationFrame(s.raf);
            s.raf = 0;
        }
        if (s.pending) this.commitRect(s.pending);
        try { s.target.releasePointerCapture(s.pointerId); } catch (err) { /* ignore */ }
        s.target.removeEventListener('pointermove', this.onSessionMove);
        s.target.removeEventListener('pointerup', this.onSessionEnd);
        s.target.removeEventListener('pointercancel', this.onSessionEnd);
        this.setIframesInteractive(true);
    }

    onSessionEnd (e) {
        if (e && this.session && e.pointerId !== this.session.pointerId) return;
        this.endSession();
    }

    onTitlePointerDown (e) {
        if (e.button !== 0 || e.target.closest('button')) return;
        this.handleFocus();
        if (this.state.minimized) {
            this.restoreInternal();
            return;
        }
        if (this.state.maximized) return;
        this.startSession(e, 'move', this.titleBarRef.current);
    }

    onResizePointerDown (e, dir) {
        if (e.button !== 0) return;
        e.stopPropagation();
        this.handleFocus();
        this.startSession(e, 'resize', e.currentTarget, {dir});
    }

    /* ---------------- 动效层 ---------------- */

    clearAnim () {
        if (this.animTimer !== null) {
            clearTimeout(this.animTimer);
            this.animTimer = null;
        }
        if (this.scrollRaf) {
            cancelAnimationFrame(this.scrollRaf);
            this.scrollRaf = 0;
        }
        const el = this.windowRef.current;
        if (!el) return;
        el.style.transition = 'none';
        el.style.transform = '';
        el.style.transformOrigin = '';
        el.style.willChange = '';
        el.style.opacity = '';
        el.style.filter = '';
        el.style.clipPath = '';
        el.style.pointerEvents = '';
    }

    /** 通用临时过渡：运行期间短暂提升，结束立即清零，绝不留存合成层 */
    runAnim (fromStyle, toStyle, duration, done) {
        const el = this.windowRef.current;
        if (!el || prefersReducedMotion() || duration <= 0) {
            this.clearAnim();
            if (done) done();
            return;
        }
        if (this.animTimer !== null) {
            clearTimeout(this.animTimer);
            this.animTimer = null;
        }
        this.clearAnim();
        Object.assign(el.style, fromStyle);
        void el.offsetHeight;
        Object.assign(el.style, toStyle);
        this.animTimer = setTimeout(() => {
            this.animTimer = null;
            this.clearAnim();
            if (done) done();
        }, duration + 20);
    }

    /**
     * ASTO: 魔术卷轴收卷 / 展开动画。
     * 沿二次弧线向 DOCK 图标移动，同时两侧边缘向内翻卷（clip-path inset），
     * 内容横向压缩成细窄残影并逐渐模糊、淡出；恢复时反向铺开。
     * 全程 rAF 合帧，结束立即清空临时样式，避免软件合成残影。
     */
    runScrollAnim ({origin, direction, arc = 56, duration = 460, done}) {
        const el = this.windowRef.current;
        if (!el || !origin || prefersReducedMotion() || duration <= 0) {
            this.clearAnim();
            if (done) done();
            return;
        }
        this.endSession();
        this.clearAnim();
        const cx = this.rect.x + this.rect.w / 2;
        const cy = this.rect.y + this.rect.h / 2;
        const dx = origin.x - cx;
        const dy = origin.y - cy;
        const isIn = direction === 'in';
        el.style.transformOrigin = 'center center';
        el.style.willChange = 'transform, opacity, filter, clip-path';
        el.style.transition = 'none';
        this.setState({curl: true});
        const start = performance.now();
        const frame = now => {
            const raw = Math.min(1, (now - start) / duration);
            // 收卷轻微加速；展开阻尼收敛，无回弹
            const progress = isIn ? Math.pow(raw, 2.1) : easeOutCubic(raw);
            const p = Math.max(0, Math.min(1, isIn ? progress : 1 - progress));
            const curl = 49 * p;
            const sx = 1 - 0.95 * p;
            const sy = 1 - 0.86 * p;
            const lift = -arc * Math.sin(Math.PI * raw);
            const tx = dx * p;
            const ty = dy * p + lift;
            const opacity = isIn ?
                (raw < 0.25 ? 1 : Math.max(0, 1 - (raw - 0.25) / 0.75)) :
                Math.min(1, 0.18 + raw * 1.5);
            const blur = isIn ?
                Math.max(0, (raw - 0.25) / 0.75 * 14) :
                Math.max(0, (0.55 - raw) / 0.55 * 14);
            el.style.clipPath = `inset(0 ${curl.toFixed(2)}% 0 ${curl.toFixed(2)}%)`;
            el.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${Math.max(0.01, sx).toFixed(4)}, ${Math.max(0.01, sy).toFixed(4)})`;
            el.style.opacity = String(Math.max(0, Math.min(1, opacity)));
            el.style.filter = blur > 0.2 ? `blur(${blur.toFixed(1)}px)` : 'none';
            if (this.curlRef.current) {
                this.curlRef.current.style.opacity = (Math.sin(Math.PI * raw) * 0.85).toFixed(3);
            }
            if (raw < 1) {
                this.scrollRaf = requestAnimationFrame(frame);
            } else {
                this.scrollRaf = 0;
                this.clearAnim();
                this.setState({curl: false});
                if (done) done();
            }
        };
        this.scrollRaf = requestAnimationFrame(frame);
    }

    /** 打开时：优先从 DOCK 对应图标卷轴展开，否则从菜单选项处展开 */
    animateLaunch () {
        const appKey = appKeyForTitle(this.state.titleText || this.props.title || '');
        const pointerOrigin = consumeLaunchOrigin();
        const anchor = getDockAnchor(this.dockKey) || getDockAnchor(appKey);
        const origin = anchor || pointerOrigin;
        if (!origin) return;
        this.runScrollAnim({origin, direction: 'out', arc: 38, duration: 430});
    }

    /** 恢复时：从 DOCK 图标反向卷开并放大回原窗口 */
    animatePop () {
        const appKey = appKeyForTitle(this.state.titleText || this.props.title || '');
        const anchor = getDockAnchor(this.dockKey) || getDockAnchor(appKey);
        if (!anchor) return;
        this.runScrollAnim({origin: anchor, direction: 'out', arc: 48, duration: 480});
    }

    /** 最小化时：像被魔术卷轴收走，卷成细窄残影收束到 DOCK 图标 */
    animateSuck (origin, done) {
        this.runScrollAnim({origin, direction: 'in', arc: 64, duration: 460, done});
    }

    animateOut (done) {
        this.runAnim(
            {pointerEvents: 'none', opacity: '1', transform: 'scale(1)', transition: 'none', willChange: 'transform, opacity'},
            {opacity: '0', transform: 'scale(0.96)', transition: `opacity ${ANIM.close}ms ease-in, transform ${ANIM.close}ms ease-in`},
            ANIM.close,
            done
        );
    }

    /** FLIP 矩形过渡：先按 from 反推变换，再过渡到目标矩形 */
    animateRect (from, to) {
        const el = this.windowRef.current;
        if (!el || prefersReducedMotion() || !to.w || !to.h) return;
        const dx = from.x - to.x;
        const dy = from.y - to.y;
        const sx = from.w / to.w;
        const sy = from.h / to.h;
        this.runAnim(
            {transformOrigin: '0 0', transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`,
                transition: 'none', willChange: 'transform'},
            {transform: 'translate(0, 0) scale(1, 1)',
                transition: `transform ${ANIM.rect}ms cubic-bezier(0.16, 1, 0.3, 1)`},
            ANIM.rect,
            () => this.commitRect(to)
        );
    }

    /* ---------------- 窗口状态与层级 ---------------- */

    /** 实时提取窗口内容摘要供 DOCK 介绍栏展示；rAF 合帧，不引入人为延迟 */
    publishPreview () {
        if (this.previewRaf || !this.activeId || this.state.minimized) return;
        this.previewRaf = requestAnimationFrame(() => {
            this.previewRaf = 0;
            const el = this.contentRef.current;
            const lines = [];
            if (el && el.childElementCount < 400) {
                const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
                let node;
                while ((node = walker.nextNode()) && lines.length < 6) {
                    const txt = String(node.textContent || '').replace(/\s+/g, ' ').trim();
                    if (txt.length > 1 && txt !== lines[lines.length - 1]) {
                        lines.push(txt.slice(0, 48));
                    }
                }
            }
            updateWindowMeta(this.activeId, {preview: lines.length ? lines : null});
        });
    }

    syncTitleText () {
        const el = this.titleTextRef.current;
        const text = el ?
            String(el.textContent || '').trim() :
            (typeof this.props.title === 'string' ? this.props.title : '');
        if (text && text !== this.state.titleText) {
            this.setState({titleText: text});
            updateWindowMeta(this.activeId, {
                title: text,
                key: appKeyForTitle(text),
                icon: this.props.icon || <WindowGlyph kind={glyphKindForTitle(text)} size={20} />
            });
        }
    }

    onActiveChange (topId) {
        const nextActive = !!this.activeHandle && topId === this.activeHandle.id;
        if (this.state.active !== nextActive) this.setState({active: nextActive});
    }

    handleFocus () {
        if (this.closing) return;
        const z = AstoWindow.topZ++;
        this.setState({z});
        if (this.activeHandle) updateActiveZ(this.activeHandle.id, z);
    }

    restoreFromRegistry () {
        const z = AstoWindow.topZ++;
        this.setState({z});
        if (this.activeHandle) updateActiveZ(this.activeHandle.id, z);
        this.restoreInternal();
    }

    onKeyDown (e) {
        if (e.key !== 'Escape' || !this.props.onRequestClose || this.closing) return;
        if (!this.state.active || this.state.minimized) return;
        this.handleClose();
    }

    /** ASTO: 最大化窗口跟随宿主视口尺寸变化，避免拉伸后内容留白或错位 */
    onWindowResize () {
        if (!this.state.maximized || this.closing) return;
        const vw = document.documentElement.clientWidth || window.innerWidth;
        const vh = document.documentElement.clientHeight || window.innerHeight;
        this.commitRect({
            x: 0,
            y: MENU_BAR_HEIGHT,
            w: vw,
            h: Math.max(0, vh - MENU_BAR_HEIGHT)
        });
    }

    handleMinimize () {
        const title = this.state.titleText ||
            (typeof this.props.title === 'string' ? this.props.title : '') ||
            '弹窗';
        const appKey = appKeyForTitle(title);
        const key = this.dockKey || appKey;
        if (this.registryId === null) {
            this.registryId = registerMinimized({
                title,
                key,
                icon: this.props.icon ||
                    <WindowGlyph kind={glyphKindForTitle(title)} size={20} />,
                onRestore: this.restoreFromRegistry
            });
        }
        updateWindowMeta(this.activeId, {minimized: true, title, key: appKey});
        const anchor = getDockAnchor(key) || getDockAnchor(appKey);
        const origin = anchor || {
            x: this.rect.x + this.rect.w / 2,
            y: window.innerHeight - 30
        };
        this.animateSuck(origin, () => {
            const el = this.windowRef.current;
            if (el) el.style.display = 'none';
            this.setState({minimized: true});
            // 落点反馈：DOCK 图标短暂高亮弹动
            pulseDockItem(key);
            pulseDockItem(appKey);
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
            if (el) el.style.display = 'flex';
            updateWindowMeta(this.activeId, {minimized: false});
            this.animatePop();
        });
    }

    handleMaximize () {
        if (this.state.maximized) this.restore();
        else this.maximize();
    }

    maximize () {
        if (this.state.maximized) return;
        this.endSession();
        this.clearAnim();
        const from = {...this.rect};
        this.savedRect = from;
        const vw = document.documentElement.clientWidth || window.innerWidth;
        const vh = document.documentElement.clientHeight || window.innerHeight;
        const to = {
            x: 0,
            y: MENU_BAR_HEIGHT,
            w: vw,
            h: Math.max(0, vh - MENU_BAR_HEIGHT)
        };
        this.setState({maximized: true});
        this.commitRect(to);
        this.animateRect(from, to);
        if (this.props.onMaximize) this.props.onMaximize();
    }

    restore () {
        if (!this.state.maximized) return;
        this.endSession();
        this.clearAnim();
        const saved = this.savedRect || {
            x: 100, y: 80, w: this.props.initialWidth, h: this.props.initialHeight
        };
        const from = {
            x: 0,
            y: MENU_BAR_HEIGHT,
            w: document.documentElement.clientWidth || window.innerWidth,
            h: Math.max(0, (document.documentElement.clientHeight || window.innerHeight) - MENU_BAR_HEIGHT)
        };
        this.setState({maximized: false});
        this.commitRect(saved);
        this.animateRect(from, saved);
    }

    handleClose () {
        if (this.closing) return;
        this.closing = true;
        if (this.registryId !== null) {
            unregisterMinimized(this.registryId);
            this.registryId = null;
        }
        this.animateOut(() => {
            if (this.props.onRequestClose) this.props.onRequestClose();
        });
    }

    render () {
        const {minimized, maximized, active, z} = this.state;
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
                                    <WindowGlyph kind={glyphKindForTitle(this.state.titleText)} size={20} />}
                            </div>
                        </div>
                        <div className={styles.titleText} ref={this.titleTextRef}>
                            {this.props.title}
                        </div>
                        <div className={styles.titleButtons}>
                            <button
                                type="button"
                                className={classNames(styles.titleButton, styles.minimizeBtn)}
                                title="最小化"
                                onPointerDown={stopBubble}
                                onClick={this.handleMinimize}
                            >
                                <SysGlyph kind="min" />
                            </button>
                            <button
                                type="button"
                                className={classNames(styles.titleButton, styles.maximizeBtn)}
                                title={maximized ? '还原' : '最大化'}
                                onPointerDown={stopBubble}
                                onClick={this.handleMaximize}
                            >
                                <SysGlyph kind={maximized ? 'restore' : 'max'} />
                            </button>
                            <button
                                type="button"
                                className={classNames(styles.titleButton, styles.closeBtn)}
                                title="关闭"
                                onPointerDown={stopBubble}
                                onClick={this.handleClose}
                            >
                                <SysGlyph kind="close" />
                            </button>
                        </div>
                    </div>
                    <div className={styles.content} ref={this.contentRef}>
                        {this.props.children}
                    </div>
                    {this.state.curl ? (
                        <div className={styles.scrollCurl} ref={this.curlRef} aria-hidden="true" />
                    ) : null}
                    {!maximized && RESIZE_DIRS.map(dir => (
                        <div
                            key={dir}
                            className={styles.resizeHandle}
                            style={RESIZE_GEOMETRY[dir]}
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
