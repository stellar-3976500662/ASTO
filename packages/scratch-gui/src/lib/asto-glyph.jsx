import React from 'react';
import PropTypes from 'prop-types';
import {DEFAULT_ICON_CONFIGS} from '@icon-park/react/es/runtime';

import Application from '@icon-park/react/es/icons/Application';
import AllApplication from '@icon-park/react/es/icons/AllApplication';
import Browser from '@icon-park/react/es/icons/Browser';
import Box from '@icon-park/react/es/icons/Box';
import Puzzle from '@icon-park/react/es/icons/Puzzle';
import Setting from '@icon-park/react/es/icons/Setting';
import Command from '@icon-park/react/es/icons/Command';
import Music from '@icon-park/react/es/icons/Music';
import EveryUser from '@icon-park/react/es/icons/EveryUser';
import Shop from '@icon-park/react/es/icons/Shop';
import History from '@icon-park/react/es/icons/History';
import Cat from '@icon-park/react/es/icons/Cat';
import Picture from '@icon-park/react/es/icons/Picture';
import PictureAlbum from '@icon-park/react/es/icons/PictureAlbum';
import VolumeNotice from '@icon-park/react/es/icons/VolumeNotice';
import Microphone from '@icon-park/react/es/icons/Microphone';
import FontSize from '@icon-park/react/es/icons/FontSize';
import Book from '@icon-park/react/es/icons/Book';
import FileCode from '@icon-park/react/es/icons/FileCode';
import Code from '@icon-park/react/es/icons/Code';
import User from '@icon-park/react/es/icons/User';
import Shield from '@icon-park/react/es/icons/Shield';
import Caution from '@icon-park/react/es/icons/Caution';
import Info from '@icon-park/react/es/icons/Info';
import Dashboard from '@icon-park/react/es/icons/Dashboard';
import Fork from '@icon-park/react/es/icons/Fork';
import Comment from '@icon-park/react/es/icons/Comment';
import FileDoc from '@icon-park/react/es/icons/FileDoc';
import DocAdd from '@icon-park/react/es/icons/DocAdd';
import Save from '@icon-park/react/es/icons/Save';
import Copy from '@icon-park/react/es/icons/Copy';
import Upload from '@icon-park/react/es/icons/Upload';
import Download from '@icon-park/react/es/icons/Download';
import Time from '@icon-park/react/es/icons/Time';
import Camera from '@icon-park/react/es/icons/Camera';
import Lightning from '@icon-park/react/es/icons/Lightning';
import CloudStorage from '@icon-park/react/es/icons/CloudStorage';
import Link from '@icon-park/react/es/icons/Link';

/**
 * ASTO: 全站共用的线条图标，全部取自 IconPark 官方 outline 图标集
 * （https://iconpark.oceanengine.com/official），不自行绘制路径。
 * 每个弹窗拥有专属图标，窗口标题栏与 DOCK 共用同一份映射，保证不重复。
 * 全部使用 currentColor，活动顶栏白字、非活动顶栏灰字自动适配。
 */

// 全站 IconPark 线条图标统一加粗：默认 4 → 6（48x48 画布）
const ASTO_ICON_CONFIGS = {
    ...DEFAULT_ICON_CONFIGS,
    strokeWidth: 6
};

const ICONS = {
    application: Application,
    window: Browser,
    packager: Box,
    addons: Puzzle,
    settings: Setting,
    terminal: Command,
    music: Music,
    collab: EveryUser,
    extensions: Shop,
    restorePoints: History,
    sprites: Cat,
    costumes: Picture,
    backdrops: PictureAlbum,
    sounds: VolumeNotice,
    recorder: Microphone,
    fonts: FontSize,
    help: Book,
    project: FileCode,
    customExtension: Code,
    user: User,
    security: Shield,
    warning: Caution,
    info: Info,
    telemetry: Dashboard,
    procedure: Fork,
    prompt: Comment,
    connection: Link,
    file: FileDoc,
    new: DocAdd,
    save: Save,
    copy: Copy,
    upload: Upload,
    download: Download,
    history: Time,
    device: Camera,
    bolt: Lightning,
    cloud: CloudStorage,
    // 菜单栏沿用旧 key 的别名，避免菜单图标退化为默认图标
    asto: AllApplication,
    puzzle: Puzzle,
    box: Box,
    fork: Fork,
    gauge: Dashboard,
    book: Book,
    link: Link
};

// 每个弹窗按标题匹配专属图标；顺序即优先级（精确规则在前，泛化规则在后）
const RULES = [
    [/打包器|packager/i, 'packager'],
    [/插件设置|addons/i, 'addons'],
    [/高级设置|偏好|选项|settings|preferences/i, 'settings'],
    [/终端|terminal/i, 'terminal'],
    [/音乐盒|八音盒|music\s*box/i, 'music'],
    [/实时协作|collab/i, 'collab'],
    [/扩展库|拓展库|extension\s*library/i, 'extensions'],
    [/还原点|恢复点|restore/i, 'restorePoints'],
    [/角色库|选择角色|sprite/i, 'sprites'],
    [/造型库|选择造型|costume/i, 'costumes'],
    [/背景库|选择背景|backdrop/i, 'backdrops'],
    [/声音库|选择声音|sound\s*library|choose\s*a\s*sound/i, 'sounds'],
    [/录音机|录音|record/i, 'recorder'],
    [/字体|font/i, 'fonts'],
    [/教程|帮助|help|tutorial/i, 'help'],
    [/工程|代码树|explorer/i, 'project'],
    [/加载自定义扩展|自定义扩展|custom\s*extension/i, 'customExtension'],
    [/用户名|username/i, 'user'],
    [/安全|security/i, 'security'],
    [/错误|未知平台|invalid|unknown\s*platform/i, 'warning'],
    [/关于|版本|about|version/i, 'info'],
    [/遥测|webgl|telemetry/i, 'telemetry'],
    [/积木|过程|procedure|my\s*block/i, 'procedure'],
    [/提示|prompt/i, 'prompt'],
    [/连接|分享|link|share/i, 'connection'],
    [/历史|history/i, 'history'],
    [/新建|doc\s*add/i, 'new'],
    [/保存|save/i, 'save'],
    [/复制|copy/i, 'copy'],
    [/上传|upload/i, 'upload'],
    [/下载|download/i, 'download'],
    [/相机|摄像头|麦克风|设备|camera|microphone|device/i, 'device'],
    [/闪电|性能|lightning/i, 'bolt'],
    [/云|cloud/i, 'cloud'],
    [/浏览器|browser/i, 'window'],
    [/文件|打开|file|open/i, 'file']
];

const glyphKindForTitle = text => {
    const title = String(text || '');
    for (let i = 0; i < RULES.length; i++) {
        if (RULES[i][0].test(title)) return RULES[i][1];
    }
    return 'application';
};

const WindowGlyph = ({kind, size, strokeWidth, className}) => {
    const Icon = ICONS[kind] || ICONS.application;
    // IconPark 以 48x48 为画布，原 16x16 的描边宽度乘 3 保持视觉粗细一致
    return (
        <Icon
            className={className}
            size={size}
            strokeWidth={strokeWidth * 3}
            theme="outline"
            aria-hidden="true"
            focusable="false"
        />
    );
};

WindowGlyph.propTypes = {
    className: PropTypes.string,
    kind: PropTypes.string,
    size: PropTypes.number,
    strokeWidth: PropTypes.number
};

WindowGlyph.defaultProps = {
    kind: 'application',
    size: 20,
    strokeWidth: 2
};

const WindowGlyphForTitle = ({title, size, className}) => (
    <WindowGlyph
        className={className}
        kind={glyphKindForTitle(title)}
        size={size}
    />
);

WindowGlyphForTitle.propTypes = {
    className: PropTypes.string,
    size: PropTypes.number,
    title: PropTypes.string
};

WindowGlyphForTitle.defaultProps = {
    size: 20
};

export {ASTO_ICON_CONFIGS, WindowGlyphForTitle, glyphKindForTitle};
export default WindowGlyph;
