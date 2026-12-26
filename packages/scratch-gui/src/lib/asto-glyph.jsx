import React from 'react';
import PropTypes from 'prop-types';

/**
 * ASTO: 全站共用的粗线矢量图标。
 *
 * 画风对齐 ASTO 菜单里的白色粗线图标（红底白线条），弹窗标题栏、最小化标签、
 * 菜单项等都从这里取图标，保证同一语义只有一种画法，不会和菜单栏割裂。
 * 全部 currentColor，活动顶栏白字、非活动顶栏灰字自动适配。
 */

// 按标题关键词选图标；顺序即优先级
const RULES = [
    [/设置|偏好|选项|settings|preferences/i, 'settings'],
    [/插件|拓展|扩展|addons?|extensions?/i, 'puzzle'],
    [/打包|导出|packager|export/i, 'box'],
    [/协作|房间|连接|分享|collab|room|join/i, 'link'],
    [/音乐|music|audio/i, 'music'],
    [/帮助|说明|help|docs?/i, 'help'],
    [/关于|版本|about|version/i, 'info'],
    [/教程|引导|tutorial|guide/i, 'book'],
    [/相机|摄像头|麦克风|设备|连接|camera|microphone|device/i, 'device'],
    [/文件|打开|保存|file|open|save/i, 'file']
];

const glyphKindForTitle = text => {
    const title = String(text || '');
    for (let i = 0; i < RULES.length; i++) {
        if (RULES[i][0].test(title)) return RULES[i][1];
    }
    return 'window';
};

const PATHS = {
    window: <g><rect x="2.5" y="3.5" width="11" height="9" rx="1.6" /><path d="M2.5 6.2h11" /></g>,
    settings: (
        <g>
            <circle cx="8" cy="8" r="2.1" />
            <path d="M8 1.8v1.4M8 12.8v1.4M1.8 8h1.4M12.8 8h1.4M3.6 3.6l1 1M11.4 11.4l1 1M12.4 3.6l-1 1M4.6 11.4l-1 1" />
        </g>
    ),
    puzzle: (
        <g>
            <path d="M6 3.2a1.4 1.4 0 0 1 2.8 0V4h1.6a.8.8 0 0 1 .8.8v1.6h-.8a1.4 1.4 0 1 0 0 2.8h.8v1.6a.8.8 0 0 1-.8.8H8.8v-.8a1.4 1.4 0 1 0-2.8 0v.8H4.4a.8.8 0 0 1-.8-.8V9.2h.8a1.4 1.4 0 1 0 0-2.8h-.8V4.8A.8.8 0 0 1 4.4 4H6z" />
        </g>
    ),
    box: (
        <g>
            <path d="M2.6 5.4 8 2.6l5.4 2.8v5.2L8 13.4 2.6 10.6z" />
            <path d="M2.6 5.4 8 8.2l5.4-2.8M8 8.2v5.2" />
        </g>
    ),
    link: (
        <g>
            <path d="M6.6 9.4a2.4 2.4 0 0 1 0-3.4l1.6-1.6a2.4 2.4 0 0 1 3.4 3.4l-.9.9" />
            <path d="M9.4 6.6a2.4 2.4 0 0 1 0 3.4l-1.6 1.6a2.4 2.4 0 0 1-3.4-3.4l.9-.9" />
        </g>
    ),
    music: (
        <g>
            <path d="M6.2 11.4V4.2l5.4-1.2v6.4" />
            <circle cx="4.8" cy="11.6" r="1.5" />
            <circle cx="10.2" cy="10.6" r="1.5" />
        </g>
    ),
    help: (
        <g>
            <circle cx="8" cy="8" r="5.6" />
            <path d="M6.4 6.4a1.7 1.7 0 1 1 2.4 1.6c-.5.3-.8.7-.8 1.3v.3" />
            <path d="M8 11.6h.01" />
        </g>
    ),
    info: (
        <g>
            <circle cx="8" cy="8" r="5.6" />
            <path d="M8 7.2v3.6" />
            <path d="M8 5.3h.01" />
        </g>
    ),
    book: (
        <g>
            <path d="M3 3.4h3.4A1.6 1.6 0 0 1 8 5v7.6L6.6 12H3z" />
            <path d="M13 3.4H9.6A1.6 1.6 0 0 0 8 5v7.6L9.4 12H13z" />
        </g>
    ),
    device: (
        <g>
            <rect x="2.6" y="4.4" width="7.2" height="6" rx="1.2" />
            <circle cx="11.6" cy="6.4" r="1.8" />
            <path d="M6.2 12.4h2" />
        </g>
    ),
    file: (
        <g>
            <path d="M4 2.6h4.2L11.8 6v7.4H4z" />
            <path d="M8.2 2.6V6h3.6" />
        </g>
    ),
    new: (
        <g>
            <path d="M4 2.6h4.2L11.8 6v7.4H4z" />
            <path d="M8.2 2.6V6h3.6" />
            <path d="M8 8.4v3.2M6.4 10h3.2" />
        </g>
    ),
    save: (
        <g>
            <path d="M3.2 3.4h7.4l2.2 2.2v7H3.2z" />
            <path d="M5.6 3.4v3.4h4.8V3.4" />
            <path d="M5.4 9.2h5.2v3.4H5.4z" />
        </g>
    ),
    copy: (
        <g>
            <rect x="5.6" y="2.8" width="7.4" height="7.4" rx="1.2" />
            <path d="M10.4 12.2v.4a1.2 1.2 0 0 1-1.2 1.2H4.2A1.2 1.2 0 0 1 3 12.6V7.6a1.2 1.2 0 0 1 1.2-1.2h.4" />
        </g>
    ),
    upload: (
        <g>
            <path d="M8 10.6V3.4M5.2 6.2 8 3.4l2.8 2.8" />
            <path d="M3 11.4v1.2h10v-1.2" />
        </g>
    ),
    download: (
        <g>
            <path d="M8 3v7.2M5.2 7.4 8 10.2l2.8-2.8" />
            <path d="M3 11.6v1h10v-1" />
        </g>
    ),
    history: (
        <g>
            <path d="M3.2 8a4.8 4.8 0 1 0 1.4-3.4" />
            <path d="M3 3.6v2.6h2.6" />
            <path d="M8 5.4V8l1.9 1.2" />
        </g>
    ),
    fork: (
        <g>
            <circle cx="4.4" cy="3.8" r="1.4" />
            <circle cx="11.6" cy="3.8" r="1.4" />
            <circle cx="8" cy="12.2" r="1.4" />
            <path d="M4.4 5.2v1.4a2 2 0 0 0 2 2h3.2a2 2 0 0 0 2-2V5.2M8 8.6v2.2" />
        </g>
    ),
    bolt: (
        <g>
            <path d="M8.6 2.4 4.6 8.8h2.9l-.8 4.8 4.2-6.6H8z" />
        </g>
    ),
    gauge: (
        <g>
            <path d="M2.9 11.4a5.4 5.4 0 1 1 10.2 0" />
            <path d="M8 11.4 10.4 6.9" />
            <circle cx="8" cy="11.4" r="1" />
        </g>
    ),
    user: (
        <g>
            <circle cx="8" cy="5.6" r="2.4" />
            <path d="M3.6 12.8a4.6 4.6 0 0 1 8.8 0" />
        </g>
    ),
    cloud: (
        <g>
            <path d="M5.2 11.8a2.6 2.6 0 0 1-.2-5.2 3.4 3.4 0 0 1 6.5.7 2.3 2.3 0 0 1-.4 4.5z" />
        </g>
    )
};

const WindowGlyph = ({kind, size, strokeWidth, className}) => (
    <svg
        className={className}
        width={size}
        height={size}
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
    >
        {PATHS[kind] || PATHS.window}
    </svg>
);

WindowGlyph.propTypes = {
    className: PropTypes.string,
    kind: PropTypes.string,
    size: PropTypes.number,
    strokeWidth: PropTypes.number
};

WindowGlyph.defaultProps = {
    kind: 'window',
    size: 20,
    strokeWidth: 2.1
};

export {glyphKindForTitle};
export default WindowGlyph;
