import {Theme} from '.';
import AddonHooks from '../../addons/hooks';
import './global-styles.css';

const BLOCK_COLOR_NAMES = [
    // Corresponds to the name of the object in blockColors
    'motion',
    'looks',
    'sounds',
    'control',
    'event',
    'sensing',
    'pen',
    'operators',
    'data',
    'data_lists',
    'more',
    'addons'
];

/**
 * @param {string} css CSS color or var(--...)
 * @returns {string} evaluated CSS
 */
const evaluateCSS = css => {
    const variableMatch = css.match(/^var\(([\w-]+)\)$/);
    if (variableMatch) {
        return document.documentElement.style.getPropertyValue(variableMatch[1]);
    }
    return css;
};

// ASTO: 圆形揭幕主题切换——用原生 View Transitions API 在合成层做动画，
// 不再给成百上千个元素逐帧加 CSS transition（那会把主线程拖垮）。
// 全局记录最近指针位置，作为揭幕圆心；passive 监听，仅两次数字赋值，开销可忽略。
let revealOrigin = null;
if (typeof window !== 'undefined') {
    const trackPointer = e => {
        if (e && typeof e.clientX === 'number') {
            revealOrigin = {x: e.clientX, y: e.clientY};
        }
    };
    window.addEventListener('pointerdown', trackPointer, {capture: true, passive: true});
    window.addEventListener('pointermove', trackPointer, {capture: true, passive: true});
}

// 当前正在进行的揭幕动画；连续快速切换时先跳过上一个，避免堆积
let activeReveal = null;

// 揭幕「免疫期」：View Transitions 会用快照覆盖真实 DOM，导致 :hover 短暂丢失；
// 快照移除时浏览器还会重算 hover 再派发一次 mouseleave。这两种情况都会让菜单误判为
// 「鼠标移开」而关闭面板。菜单组件据此在这段时间内冻结「移开自动关闭」逻辑。
// 用一个时间戳变量（而非布尔标记）表示免疫截止时刻，避免压缩工具对跨模块布尔量的错误优化。
const REVEAL_DURATION = 420;
const REVEAL_COOLDOWN = 700;
let revealImmuneUntil = 0;
const isThemeRevealing = () => Date.now() < revealImmuneUntil;

/**
 * 以圆形揭幕的方式提交一次主题变更。
 * @param {Function} commit 同步更新 DOM（CSS 变量）的回调
 */
const runThemeReveal = commit => {
    const reduceMotion = typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    // 不支持 View Transitions / 用户要求减少动画：直接提交，无动画
    if (typeof document.startViewTransition !== 'function' || reduceMotion) {
        commit();
        return;
    }

    if (activeReveal) {
        try {
            activeReveal.skipTransition();
        } catch (e) {
            // 已结束的 transition 可能抛错，忽略
        }
    }

    const w = window.innerWidth;
    const h = window.innerHeight;
    const inView = revealOrigin &&
        revealOrigin.x >= 0 && revealOrigin.x <= w &&
        revealOrigin.y >= 0 && revealOrigin.y <= h;
    const origin = inView ? revealOrigin : {x: w / 2, y: h / 2};
    // 半径取圆心到视口四角的最大距离，保证揭幕覆盖全屏
    const radius = Math.hypot(
        Math.max(origin.x, w - origin.x),
        Math.max(origin.y, h - origin.y)
    );

    const transition = document.startViewTransition(() => {
        commit();
    });
    activeReveal = transition;
    // 揭幕期间免疫关闭（用 Infinity 表示动画进行中）
    revealImmuneUntil = Infinity;

    transition.ready.then(() => {
        // 只对「新快照」做 clip-path 扩散：旧主题保持静止，新主题从圆心揭开覆盖
        document.documentElement.animate(
            {
                clipPath: [
                    `circle(0px at ${origin.x}px ${origin.y}px)`,
                    `circle(${radius}px at ${origin.x}px ${origin.y}px)`
                ]
            },
            {
                duration: 420,
                easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
                pseudoElement: '::view-transition-new(root)'
            }
        );
    }).catch(() => {
        // startViewTransition 被跳过时 ready 会 reject，忽略
    });

    const finishReveal = () => {
        if (activeReveal === transition) {
            activeReveal = null;
            // 揭幕结束，进入冷却期：快照移除时浏览器重算 hover 派发的 mouseleave 也不关闭
            revealImmuneUntil = Date.now() + REVEAL_COOLDOWN;
        }
    };
    transition.finished.then(finishReveal).catch(finishReveal);
};

/**
 * ASTO: 由当前主题色生成半透明强调色，供弹窗高亮 / 焦点环使用。
 * 渐变主题色取第一个色标，保证变量始终是合法 rgba。
 */
const accentRgba = (value, alpha, fallback) => {
    const hex = String(value || '').match(/#([0-9a-f]{6}|[0-9a-f]{3})\b/i);
    let r = 41, g = 182, b = 246;
    if (hex) {
        let h = hex[1];
        if (h.length === 3) h = h.split('').map(c => c + c).join('');
        r = parseInt(h.slice(0, 2), 16);
        g = parseInt(h.slice(2, 4), 16);
        b = parseInt(h.slice(4, 6), 16);
    } else if (fallback) {
        return fallback;
    }
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
};

/**
 * ASTO: 把弹窗内容区与 Win10 顶栏的配色令牌同步到当前主题。
 * 深浅模式切换 / 更换主题色时，所有弹窗一次性跟随，不再出现深色界面里的白底弹窗。
 */
const applyAstoWindowTokens = (doc, guiColors) => {
    const dark = guiColors['color-scheme'] === 'dark';
    const accent = guiColors['looks-secondary'];
    const tokens = dark ? {
        'asto-surface': '#1e1e1e',
        'asto-surface-subtle': '#262626',
        'asto-border': '#3a3a3a',
        'asto-border-strong': '#4d4d4d',
        'asto-text': '#eeeeee',
        'asto-text-muted': '#a6a6a6',
        'asto-icon-filter': 'none',
        'asto-titlebar-inactive': '#2b2b2b',
        'asto-titlebar-inactive-text': '#9a9a9a',
        'asto-title-hover': 'rgba(255, 255, 255, 0.09)',
        'asto-title-active': 'rgba(255, 255, 255, 0.14)',
        'asto-hover': 'rgba(255, 255, 255, 0.07)',
        'asto-warning-bg': '#332a14',
        'asto-warning-border': '#5c4a1f',
        'asto-warning-text': '#f0d68a',
        'asto-danger-bg': '#3a1e20',
        'asto-accent-faint': accentRgba(accent, 0.12, 'rgba(41, 182, 246, 0.12)'),
        'asto-accent-soft': accentRgba(accent, 0.26, 'rgba(41, 182, 246, 0.26)'),
        'asto-accent-ring': accentRgba(accent, 0.28, 'rgba(41, 182, 246, 0.28)')
    } : {
        'asto-surface': '#ffffff',
        'asto-surface-subtle': '#f7f8fa',
        'asto-border': '#dfe3e8',
        'asto-border-strong': '#c6ccd4',
        'asto-text': '#1f2329',
        'asto-text-muted': '#5c626b',
        'asto-icon-filter': 'invert(1)',
        'asto-titlebar-inactive': '#f2f2f2',
        'asto-titlebar-inactive-text': '#8a8a8a',
        'asto-title-hover': 'rgba(0, 0, 0, 0.08)',
        'asto-title-active': 'rgba(0, 0, 0, 0.12)',
        'asto-hover': 'rgba(0, 0, 0, 0.06)',
        'asto-warning-bg': '#fff8e1',
        'asto-warning-border': '#f0d68a',
        'asto-warning-text': '#6b4e00',
        'asto-danger-bg': '#fff4f2',
        'asto-accent-faint': accentRgba(accent, 0.08, 'rgba(41, 182, 246, 0.08)'),
        'asto-accent-soft': accentRgba(accent, 0.16, 'rgba(41, 182, 246, 0.16)'),
        'asto-accent-ring': accentRgba(accent, 0.2, 'rgba(41, 182, 246, 0.2)')
    };
    for (const [name, value] of Object.entries(tokens)) {
        doc.style.setProperty(`--${name}`, value);
    }
};

/**
 * @param {Theme} theme the theme
 */
const applyGuiColors = theme => {
    const doc = document.documentElement;

    // ASTO: 首次应用（页面加载）直接设置，不做揭幕动画
    const isFirstApply = !doc.style.getPropertyValue('--looks-secondary');

    // 把真正的 DOM 更新抽成同步 commit，供 View Transition 快照回调使用
    const commit = () => {
        const defaultGuiColors = Theme.light.getGuiColors();
        for (const [name, value] of Object.entries(defaultGuiColors)) {
            doc.style.setProperty(`--${name}-default`, value);
        }

        const guiColors = theme.getGuiColors();
        for (const [name, value] of Object.entries(guiColors)) {
            doc.style.setProperty(`--${name}`, value);
        }
        applyAstoWindowTokens(doc, guiColors);

        const blockColors = theme.getBlockColors();
        doc.style.setProperty('--editorTheme3-blockText', blockColors.text);
        doc.style.setProperty('--editorTheme3-inputColor', blockColors.textField);
        doc.style.setProperty('--editorTheme3-inputColor-text', blockColors.textFieldText);
        for (const color of BLOCK_COLOR_NAMES) {
            doc.style.setProperty(`--editorTheme3-${color}-primary`, blockColors[color].primary);
            doc.style.setProperty(`--editorTheme3-${color}-secondary`, blockColors[color].secondary);
            doc.style.setProperty(`--editorTheme3-${color}-tertiary`, blockColors[color].tertiary);
            doc.style.setProperty(`--editorTheme3-${color}-field-background`, blockColors[color].quaternary);
        }

        // Some browsers will color their interfaces to match theme-color, so if we make it the same color as our
        // menu bar, it'll look pretty cool.
        let metaThemeColor = document.head.querySelector('meta[name=theme-color]');
        if (!metaThemeColor) {
            metaThemeColor = document.createElement('meta');
            metaThemeColor.setAttribute('name', 'theme-color');
            document.head.appendChild(metaThemeColor);
        }
        metaThemeColor.setAttribute('content', evaluateCSS(guiColors['menu-bar-background']));

        // a horrible hack for icons...
        window.Recolor = {
            primary: guiColors['looks-secondary']
        };
        AddonHooks.recolorCallbacks.forEach(i => i());
    };

    if (isFirstApply) {
        commit();
    } else {
        runThemeReveal(commit);
    }
};

export {
    applyGuiColors,
    isThemeRevealing
};
