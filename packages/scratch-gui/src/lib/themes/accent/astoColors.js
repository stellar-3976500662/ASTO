/**
 * ASTO: 主题色（强调色）数据。
 * 图2 那种色板面板：纯色 / 渐变 / 徽章(像素) 多组、几十种颜色。
 * 这里集中定义，index.js 会把它们注册进 ACCENT_MAP，Theme 无需改动即可识别。
 */

const normalizeHex = hex => {
    let h = String(hex).replace('#', '');
    if (h.length === 3) h = h.split('').map(c => c + c).join('');
    return h;
};

const hexToRgba = (hex, alpha) => {
    const h = normalizeHex(hex);
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
};

const darken = (hex, amount) => {
    const h = normalizeHex(hex);
    const r = Math.round(parseInt(h.slice(0, 2), 16) * (1 - amount));
    const g = Math.round(parseInt(h.slice(2, 4), 16) * (1 - amount));
    const b = Math.round(parseInt(h.slice(4, 6), 16) * (1 - amount));
    return `rgb(${r}, ${g}, ${b})`;
};

// 纯色组——按色相规范命名（红→橙→黄→绿→青→蓝→紫→粉→灰阶）
const solid = [
    ['asto-red', '红色', '#ff4c4c'],
    ['asto-astra', '朱红', '#ff5555'],
    ['asto-engine', '橙红', '#ff6b35'],
    ['asto-orange', '橙色', '#ff8c1a'],
    ['asto-yellow', '黄色', '#ffc000'],
    ['asto-green', '绿色', '#4caf50'],
    ['asto-green2', '亮绿', '#3fbf3f'],
    ['asto-darkgreen', '深绿', '#2e7d32'],
    ['asto-greentea', '浅绿', '#66bb6a'],
    ['asto-mcgreen', '草绿', '#43a047'],
    ['asto-refactor', '青色', '#00acc1'],
    ['asto-miku', '青绿', '#00a6a6'],
    ['asto-oubi', '青蓝', '#26c6da'],
    ['asto-lightblue', '浅蓝', '#5bc0eb'],
    ['asto-blue', '蓝色', '#4c97ff'],
    ['asto-yilan', '天蓝', '#29b6f6'],
    ['asto-tian', '蔚蓝', '#1e88e5'],
    ['asto-omblue', '深蓝', '#0288d1'],
    ['asto-purple', '紫色', '#855cd6'],
    ['asto-eggplant', '深紫', '#8e44ad'],
    ['asto-pink', '粉色', '#ff80ab'],
    ['asto-candy', '玫红', '#ff5c8a'],
    ['asto-magenta', '洋红', '#e91e8c'],
    ['asto-cepan', '品红', '#e91e63'],
    ['asto-black', '黑色', '#141414'],
    ['asto-white', '白色', '#e8e8e8']
].map(([id, name, color]) => ({id, name, color, group: '纯色', swatch: color}));

// 渐变组——按色相规范命名
const gradient = [
    ['asto-g-rainbow', '彩虹', '#ff4c4c', 'linear-gradient(90deg, #ff4c4c, #ff8c1a, #ffc000, #4caf50, #4c97ff, #855cd6, #ff00aa)'],
    ['asto-g-stream', '流光', '#ff6b6b', 'linear-gradient(90deg, #ff6b6b, #feca57, #48dbfb, #ff9ff3)'],
    ['asto-g-joy', '浅粉', '#ff9a9e', 'linear-gradient(90deg, #ff9a9e, #fecfef)'],
    ['asto-g-dazzle1', '靛紫', '#667eea', 'linear-gradient(135deg, #667eea, #764ba2)'],
    ['asto-g-dazzle2', '粉紫', '#f093fb', 'linear-gradient(135deg, #f093fb, #f5576c)'],
    ['asto-g-dazzle3', '天青', '#4facfe', 'linear-gradient(135deg, #4facfe, #00f2fe)'],
    ['asto-g-dazzle4', '青绿', '#43e97b', 'linear-gradient(135deg, #43e97b, #38f9d7)'],
    ['asto-g-dazzle5', '橙粉', '#fa709a', 'linear-gradient(135deg, #fa709a, #fee140)'],
    ['asto-g-sunset', '橙黄', '#f83600', 'linear-gradient(90deg, #f83600, #f9d423)'],
    ['asto-g-ocean', '深蓝', '#1e3c72', 'linear-gradient(90deg, #1e3c72, #2a5298)'],
    ['asto-g-aurora', '湖蓝', '#00c6ff', 'linear-gradient(90deg, #00c6ff, #0072ff)'],
    ['asto-g-cosmos', '墨紫', '#360033', 'linear-gradient(90deg, #360033, #0b8793)'],
    ['asto-g-flame', '红粉', '#ff512f', 'linear-gradient(90deg, #ff512f, #dd2476)'],
    ['asto-g-nebula', '紫罗兰', '#7f00ff', 'linear-gradient(90deg, #7f00ff, #e100ff)'],
    ['asto-g-lavender', '淡紫', '#a18cd1', 'linear-gradient(90deg, #a18cd1, #fbc2eb)'],
    ['asto-g-mint', '薄荷绿', '#00b09b', 'linear-gradient(90deg, #00b09b, #96c93d)'],
    ['asto-g-cherry', '樱红', '#eb3349', 'linear-gradient(90deg, #eb3349, #f45c43)'],
    ['asto-g-sky', '蔚蓝', '#56ccf2', 'linear-gradient(90deg, #56ccf2, #2f80ed)'],
    ['asto-g-forest', '墨绿', '#134e5e', 'linear-gradient(90deg, #134e5e, #71b280)'],
    ['asto-g-coral', '珊瑚橙', '#ff7e5f', 'linear-gradient(90deg, #ff7e5f, #feb47b)'],
    ['asto-g-vapor', '粉青', '#ff71ce', 'linear-gradient(90deg, #ff71ce, #01cdfe)'],
    ['asto-g-matrix', '藏蓝', '#004e92', 'linear-gradient(90deg, #000428, #004e92)'],
    ['asto-g-honey', '金黄', '#f9d423', 'linear-gradient(90deg, #f9d423, #ff4e50)']
].map(([id, name, color, swatch]) => ({id, name, color, group: '渐变', swatch}));

// ASTO: 已移除徽章(像素)组
const ASTO_COLORS = [...solid, ...gradient];

const ASTO_GROUPS = ['纯色', '渐变'].map(name => ({
    name,
    colors: ASTO_COLORS.filter(c => c.group === name)
}));

/**
 * 由颜色条目生成 TurboWarp accent 定义（guiColors / blockColors）。
 * 主题色主要影响 looks-secondary 系列与菜单栏背景；
 * 渐变/徽章通过 menu-bar-background-image 生效。
 */
const makeAccent = entry => {
    const {color, swatch, group} = entry;
    const guiColors = {
        'looks-secondary': color,
        'looks-transparent': hexToRgba(color, 0.35),
        'looks-light-transparent': hexToRgba(color, 0.15),
        'looks-secondary-dark': darken(color, 0.15),
        'menu-bar-background-image': group === '纯色' ? 'none' : swatch
    };
    return {guiColors, blockColors: {}};
};

const ASTO_ACCENTS = {};
for (const entry of ASTO_COLORS) {
    ASTO_ACCENTS[entry.id] = makeAccent(entry);
}

// 默认主题色：天蓝
const ASTO_DEFAULT = 'asto-yilan';

export {
    ASTO_COLORS,
    ASTO_GROUPS,
    ASTO_ACCENTS,
    ASTO_DEFAULT,
    hexToRgba,
    darken
};
