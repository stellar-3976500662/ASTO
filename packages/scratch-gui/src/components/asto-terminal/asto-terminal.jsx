import React from 'react';
import PropTypes from 'prop-types';
import {connect} from 'react-redux';
import bindAll from 'lodash.bindall';
import {Terminal} from '@xterm/xterm';
import {FitAddon} from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';

import AstoWindow from '../asto-window/asto-window.jsx';
import CrashMessage from '../crash-message/crash-message.jsx';
import {on, emit as busEmit} from '../../lib/asto-tools-bus';
import {ASTO_COLORS} from '../../lib/themes/accent/astoColors';
import {GUI_DARK, GUI_LIGHT} from '../../lib/themes';
import {persistTheme} from '../../lib/themes/themePersistance';
import {setTheme} from '../../reducers/theme';
import {setCustomStageSize} from '../../reducers/custom-stage-size';
import {
    getWindows, closeAllWindows, minimizeAllWindows, maximizeAllWindows,
    restoreAllWindows, findLaunchable, openWindowById, openAllWindows,
    OPENABLE_WINDOWS
} from '../../lib/asto-window-registry';
import styles from './asto-terminal.css';

/** 与 Bilup 终端一致：从主题 CSS 变量解析颜色，并用 canvas 校验合法性 */
const canvasColor = (value, fallback) => {
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.fillStyle = fallback;
    ctx.fillStyle = String(value || '').trim() || fallback;
    return ctx.fillStyle;
};

const termTheme = () => {
    const css = getComputedStyle(document.documentElement);
    const bg = canvasColor(css.getPropertyValue('--ui-white'), '#111111');
    const fg = canvasColor(css.getPropertyValue('--text-primary'), '#eeeeee');
    const sel = canvasColor(css.getPropertyValue('--ui-black-transparent'), '#ffffff26');
    return {
        background: bg,
        foreground: fg,
        cursor: fg,
        cursorAccent: bg,
        selectionBackground: sel
    };
};

const HELP_LINES = [
    'ASTO 终端命令：',
    '  help                     显示本帮助',
    '  clear / cls              清空终端',
    '  status / detect / 检测    查看编辑器状态（线程、克隆、帧率等）',
    '  run / start              运行项目（绿旗）',
    '  stop                     停止全部脚本',
    '  theme <颜色名|ID>        切换主题色，如 theme 天蓝 / theme asto-red',
    '  dark / light             切换深色 / 浅色模式',
    '  stage <宽> <高>          设置自定义舞台尺寸',
    '  fullscreen               切换全屏',
    '  targets                  列出舞台与角色',
    '  bsod / bluescreen / 蓝屏  进入报错界面',
    '  vm <表达式>              求值 JS 表达式，如 vm vm.runtime.targets.length',
    '  windows / 窗口            列出当前打开的弹窗与数量',
    '  open                     一键打开编辑器中全部弹窗',
    '  open all / 打开全部       一键打开编辑器中全部弹窗',
    '  open <名称>              打开指定弹窗，如 open 打包器 / open 终端',
    '  close all / 关闭全部      关闭全部弹窗',
    '  close <名称>             关闭指定弹窗',
    '  max all / 最大化全部      最大化全部弹窗（可写 max <名称>）',
    '  min all / 最小化全部      最小化全部弹窗（可写 min <名称>）',
    '  restore all / 还原全部    还原全部最小化弹窗',
    '  reload                   重载编辑器',
    '  close / exit             关闭终端（close all 关闭全部弹窗）',
    '  可打开弹窗: ' + OPENABLE_WINDOWS.map(e => e.title).join('、')
];

/**
 * ASTO 终端 —— UI 与交互照搬 Bilup Fractch Terminal（xterm.js + FitAddon + 主题跟随），
 * 命令集为 ASTO 自研，用来直接控制编辑器。
 */
class AstoTerminal extends React.Component {
    constructor (props) {
        super(props);
        bindAll(this, [
            'handleOpen',
            'handleClose',
            'handleDismissCrash',
            'mountTerminal',
            'disposeTerminal',
            'prompt',
            'write',
            'redrawLine',
            'runCommand',
            'matchOpenWindow',
            'exec'
        ]);
        this.state = {open: false, crash: false};
        this.term = null;
        this.fitAddon = null;
        this.resizeObserver = null;
        this.busy = false;
        this.line = '';
        this.cursor = 0;
        this.history = [];
        this.historyIndex = 0;
        this.dataSub = null;
    }

    componentDidMount () {
        this.unsubOpen = on('terminal:open', this.handleOpen);
        this.unsubBsod = on('terminal:bsod', () => this.showCrash());
    }

    componentDidUpdate (prevProps) {
        if (this.term && prevProps.theme !== this.props.theme) {
            this.term.options.theme = termTheme();
        }
    }

    componentWillUnmount () {
        if (this.unsubOpen) this.unsubOpen();
        if (this.unsubBsod) this.unsubBsod();
        this.disposeTerminal();
    }

    showCrash () {
        this.setState({crash: true});
        busEmit('terminal:bsod-shown');
    }

    handleDismissCrash () {
        this.setState({crash: false});
        busEmit('terminal:bsod-closed');
    }

    handleOpen () {
        this.setState({open: true}, () => {
            if (this.term) {
                this.fitAddon && this.fitAddon.fit();
                this.term.focus();
            }
        });
    }

    handleClose () {
        this.setState({open: false});
        busEmit('terminal:closed');
    }

    mountTerminal (container) {
        if (!container) {
            this.disposeTerminal();
            return;
        }
        this.disposeTerminal();
        const term = new Terminal({
            convertEol: true,
            cursorBlink: true,
            fontFamily: '"JetBrains Mono", ui-monospace, Menlo, Consolas, monospace',
            fontSize: 12,
            lineHeight: 1,
            theme: termTheme()
        });
        const fit = new FitAddon();
        term.loadAddon(fit);
        term.open(container);
        this.term = term;
        this.fitAddon = fit;
        try {
            fit.fit();
        } catch (e) { /* 容器尚未完成布局时忽略 */ }

        this.resizeObserver = new ResizeObserver(() => {
            try {
                fit.fit();
            } catch (e) { /* ignore */ }
        });
        this.resizeObserver.observe(container);

        this.write('ASTO Terminal — 输入 help 查看命令，输入 bsod 进入报错界面', '36');
        this.write('');
        this.prompt();

        this.dataSub = term.onData(data => {
            if (this.busy) return;
            if (data === '\r') {
                this.runCommand();
            } else if (data === '\x7f') {
                if (this.cursor > 0) {
                    this.line = this.line.slice(0, this.cursor - 1) + this.line.slice(this.cursor);
                    this.cursor -= 1;
                    this.redrawLine();
                }
            } else if (data === '\x03') {
                this.line = '';
                this.cursor = 0;
                this.term.write('^C\r\n');
                this.prompt();
            } else if (data === '\x1b[D') {
                if (this.cursor > 0) {
                    this.cursor -= 1;
                    this.term.write('\x1b[D');
                }
            } else if (data === '\x1b[C') {
                if (this.cursor < this.line.length) {
                    this.cursor += 1;
                    this.term.write('\x1b[C');
                }
            } else if (data === '\x1b[A') {
                if (this.historyIndex > 0) {
                    this.historyIndex -= 1;
                    this.redrawLine(this.history[this.historyIndex]);
                }
            } else if (data === '\x1b[B') {
                if (this.historyIndex < this.history.length - 1) {
                    this.historyIndex += 1;
                    this.redrawLine(this.history[this.historyIndex]);
                } else if (this.historyIndex === this.history.length - 1) {
                    this.historyIndex = this.history.length;
                    this.redrawLine('');
                }
            } else if (data >= ' ' && !data.startsWith('\x1b')) {
                this.line = this.line.slice(0, this.cursor) + data + this.line.slice(this.cursor);
                this.cursor += data.length;
                this.redrawLine();
            }
        });
        term.focus();
    }

    disposeTerminal () {
        if (this.dataSub) {
            this.dataSub.dispose();
            this.dataSub = null;
        }
        if (this.resizeObserver) {
            this.resizeObserver.disconnect();
            this.resizeObserver = null;
        }
        if (this.term) {
            try {
                this.term.dispose();
            } catch (e) { /* ignore */ }
            this.term = null;
        }
        this.fitAddon = null;
    }

    /** 彩色输出，颜色码与 Bilup 终端一致使用 ANSI 转义 */
    write (text, color) {
        if (!this.term) return;
        const body = String(text).replace(/\r?\n/g, '\r\n');
        this.term.write(color ? `\x1b[${color}m${body}\x1b[0m` : body);
    }

    prompt () {
        if (!this.term) return;
        this.term.write('\x1b[36mAsto\x1b[0m $ ');
    }

    redrawLine (next) {
        if (!this.term) return;
        if (typeof next === 'string') {
            this.line = next;
            this.cursor = next.length;
        }
        this.term.write('\r\x1b[2K\x1b[36mAsto\x1b[0m $ ' + this.line);
        const back = this.line.length - this.cursor;
        if (back > 0) this.term.write(`\x1b[${back}D`);
    }

    runCommand () {
        const raw = this.line.trim();
        this.line = '';
        this.cursor = 0;
        this.term.write('\r\n');
        if (raw) {
            this.history.push(raw);
            this.historyIndex = this.history.length;
        }
        this.busy = true;
        try {
            this.exec(raw);
        } catch (e) {
            this.write(String(e && e.message || e), '31');
        }
        this.busy = false;
        this.prompt();
    }

    /** 按名称/别名匹配已打开的弹窗，支持中文与英文 */
    matchOpenWindow (query) {
        const norm = s => String(s || '').trim().toLowerCase().replace(/\s+/g, '');
        const q = norm(query);
        if (!q) return null;
        const entry = findLaunchable(q);
        const keys = entry ? [entry.title, entry.id, ...entry.aliases] : [q];
        return getWindows().find(w => keys.some(k => {
            const n = norm(k);
            return n && (norm(w.title).indexOf(n) !== -1 || norm(w.key).indexOf(n) !== -1);
        })) || null;
    }

    exec (raw) {
        const parts = raw.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) || [];
        const cmd = (parts[0] || '').toLowerCase();
        const args = parts.slice(1).map(s => s.replace(/^["']|["']$/g, ''));
        const argText = args.join(' ').trim();
        const wantAll = /^(all|全部|所有|every)$/i.test(argText);
        const forceAll = [
            'openall', '打开全部', '一键打开全部', '打开所有', '全部打开',
            'closeall', '关闭全部', '全部关闭',
            'maxall', '最大化全部', '全部最大化',
            'minall', '最小化全部', '全部最小化',
            'restoreall', '还原全部', '全部还原'
        ].indexOf(cmd) !== -1;
        const {vm, theme, onChangeTheme, onSetCustomStageSize} = this.props;

        switch (cmd) {
        case '':
            break;
        case 'help':
        case '?':
            this.write(HELP_LINES.join('\n'));
            break;
        case 'clear':
        case 'cls':
            this.term.clear();
            break;
        case 'status':
        case 'detect':
        case '检测': {
            const accent = ASTO_COLORS.find(c => c.id === theme.accent);
            const runtime = vm && vm.runtime;
            const threads = runtime && runtime.threads ? runtime.threads : [];
            const activeThreads = threads.filter(t => !t.updateMonitor && t.status !== 4);
            const frameLoop = runtime && runtime.frameLoop;
            this.write([
                '主题色: ' + (accent ? accent.name + ' (' + accent.id + ')' : theme.accent),
                '界面模式: ' + (theme.gui === GUI_DARK ? '深色' : '浅色'),
                '舞台尺寸: ' + this.props.customStageSize.width + ' × ' + this.props.customStageSize.height,
                '目标数量: ' + (runtime && runtime.targets ? runtime.targets.length : 0),
                '克隆体数: ' + (runtime && runtime._cloneCounter || 0),
                '活动线程: ' + activeThreads.length + ' / ' + threads.length,
                '帧率设定: ' + (frameLoop && frameLoop.framerate || 60) + ' FPS',
                '帧循环: ' + (frameLoop && frameLoop.running ? '运行中' : '已停止'),
                '编译器: ' + (runtime && runtime.compilerOptions && runtime.compilerOptions.enabled ? '启用' : '未启用'),
                '运行状态: ' + (activeThreads.length ? '运行中' : '空闲')
            ].join('\n'));
            break;
        }
        case 'run':
        case 'start':
        case 'greenflag':
            if (vm && vm.greenFlag) {
                vm.greenFlag();
                this.write('已触发绿旗运行', '32');
            } else {
                this.write('VM 未就绪', '31');
            }
            break;
        case 'stop':
            if (vm && vm.stopAll) {
                vm.stopAll();
                this.write('已停止全部脚本', '32');
            } else {
                this.write('VM 未就绪', '31');
            }
            break;
        case 'theme': {
            const query = args.join(' ').trim();
            const entry = query && ASTO_COLORS.find(c =>
                c.id.toLowerCase() === query.toLowerCase() ||
                c.name.toLowerCase() === query.toLowerCase());
            if (!entry) {
                this.write('用法: theme <颜色名|ID>，例如 theme 天蓝 / theme asto-red', '31');
                break;
            }
            const next = theme.set('accent', entry.id);
            onChangeTheme(next);
            persistTheme(next);
            this.write('主题色已切换为 ' + entry.name + ' (' + entry.color + ')', '32');
            break;
        }
        case 'dark':
        case 'light': {
            const next = theme.set('gui', cmd === 'dark' ? GUI_DARK : GUI_LIGHT);
            onChangeTheme(next);
            persistTheme(next);
            this.write('已切换为' + (cmd === 'dark' ? '深色' : '浅色') + '模式', '32');
            break;
        }
        case 'stage': {
            const w = parseInt(args[0], 10);
            const h = parseInt(args[1], 10);
            if (!w || !h || w < 100 || h < 100 || w > 4000 || h > 4000) {
                this.write('用法: stage <宽> <高>（100 ~ 4000）', '31');
                break;
            }
            onSetCustomStageSize(w, h);
            this.write('自定义舞台尺寸已设为 ' + w + ' × ' + h, '32');
            break;
        }
        case 'fullscreen':
            if (document.fullscreenElement) {
                document.exitFullscreen().catch(() => {});
                this.write('已退出全屏', '32');
            } else if (document.documentElement.requestFullscreen) {
                document.documentElement.requestFullscreen().catch(() => {});
                this.write('已请求全屏', '32');
            } else {
                this.write('当前环境不支持全屏', '31');
            }
            break;
        case 'targets':
            if (!vm || !vm.runtime || !vm.runtime.targets) {
                this.write('VM 未就绪', '31');
                break;
            }
            this.write(vm.runtime.targets.map((t, i) =>
                '[' + i + '] ' + (t.isStage ? '[舞台] ' : '[角色] ') + t.getName()
            ).join('\n'));
            break;
        case 'bsod':
        case 'bluescreen':
        case '蓝屏':
            this.write('正在进入报错界面…', '33');
            this.showCrash();
            break;
        case 'windows':
        case 'wins':
        case '窗口':
        case '弹窗': {
            const list = getWindows();
            if (!list.length) {
                this.write('当前没有打开的弹窗，输入 open 一键打开全部', '33');
            } else {
                this.write([
                    '当前打开的弹窗（' + list.length + '）：',
                    ...list.map(w => '  ' + (w.minimized ? '[最小化] ' : '[打开] ') + w.title)
                ].join('\n'));
            }
            break;
        }
        case 'open':
        case '打开':
        case 'openall':
        case '打开全部':
        case '一键打开全部':
        case '打开所有':
        case '全部打开':
            if (forceAll || !argText || wantAll) {
                const total = openAllWindows();
                this.write('正在一键打开编辑器中全部 ' + total + ' 个弹窗…', '32');
            } else {
                const entry = findLaunchable(argText);
                if (!entry) {
                    this.write('未知弹窗 "' + argText + '"，输入 windows 查看全部可打开弹窗', '31');
                    break;
                }
                openWindowById(entry.id);
                this.write('已打开 ' + entry.title, '32');
            }
            break;
        case 'close':
        case '关闭':
        case 'closeall':
        case '关闭全部':
        case '全部关闭':
            if (forceAll || wantAll) {
                const total = closeAllWindows();
                this.write('已关闭全部 ' + total + ' 个弹窗', '32');
            } else if (argText) {
                const w = this.matchOpenWindow(argText);
                if (!w) {
                    this.write('未找到已打开的弹窗 "' + argText + '"', '31');
                    break;
                }
                if (w.onClose) w.onClose();
                this.write('已关闭 ' + w.title, '32');
            } else {
                this.handleClose();
            }
            break;
        case 'max':
        case 'maximize':
        case '最大化':
        case 'maxall':
        case '最大化全部':
        case '全部最大化':
            if (forceAll || !argText || wantAll) {
                const total = maximizeAllWindows();
                this.write('已最大化 ' + total + ' 个弹窗', '32');
            } else {
                const w = this.matchOpenWindow(argText);
                if (!w) {
                    this.write('未找到已打开的弹窗 "' + argText + '"', '31');
                    break;
                }
                const id = w.id;
                if (w.minimized && w.onRestore) w.onRestore();
                setTimeout(() => {
                    const live = getWindows().find(item => item.id === id);
                    if (live && live.onMaximize) live.onMaximize();
                }, w.minimized ? 520 : 0);
                this.write('已最大化 ' + w.title, '32');
            }
            break;
        case 'min':
        case 'minimize':
        case '最小化':
        case 'minall':
        case '最小化全部':
        case '全部最小化':
            if (forceAll || !argText || wantAll) {
                const total = minimizeAllWindows();
                this.write('已最小化 ' + total + ' 个弹窗', '32');
            } else {
                const w = this.matchOpenWindow(argText);
                if (!w) {
                    this.write('未找到已打开的弹窗 "' + argText + '"', '31');
                    break;
                }
                if (w.onMinimize) w.onMinimize();
                this.write('已最小化 ' + w.title, '32');
            }
            break;
        case 'restore':
        case '还原':
        case '恢复':
        case 'restoreall':
        case '还原全部':
        case '全部还原':
            if (forceAll || !argText || wantAll) {
                const total = restoreAllWindows();
                this.write('已还原 ' + total + ' 个弹窗', '32');
            } else {
                const w = this.matchOpenWindow(argText);
                if (!w) {
                    this.write('未找到已打开的弹窗 "' + argText + '"', '31');
                    break;
                }
                if (w.onRestore) w.onRestore();
                this.write('已还原 ' + w.title, '32');
            }
            break;
        case 'reload':
            this.write('正在重载编辑器…', '36');
            window.location.reload();
            break;
        case 'close':
        case 'exit':
            this.handleClose();
            break;
        case 'vm': {
            const expr = raw.slice(parts[0].length).trim();
            if (!expr) {
                this.write('用法: vm <JS 表达式>，例如 vm vm.runtime.targets.length', '31');
                break;
            }
            try {
                // eslint-disable-next-line no-new-func
                const fn = new Function('vm', 'document', 'window', 'return (' + expr + ');');
                const result = fn(vm, document, window);
                this.write(typeof result === 'string' ? result : JSON.stringify(result), '32');
            } catch (e) {
                this.write(String(e && e.message || e), '31');
            }
            break;
        }
        default:
            this.write('未知命令 "' + cmd + '"，输入 help 查看可用命令', '31');
        }
    }

    render () {
        return (
            <React.Fragment>
                {this.state.open && (
                    <AstoWindow
                        title="终端"
                        initialWidth={640}
                        initialHeight={430}
                        minWidth={360}
                        minHeight={200}
                        onRequestClose={this.handleClose}
                    >
                        <div
                            className={styles.terminalHost}
                            ref={this.mountTerminal}
                        />
                    </AstoWindow>
                )}
                {this.state.crash && (
                    <div className={styles.crashOverlay}>
                        <CrashMessage
                            errorMessage="手动蓝屏：由 ASTO 终端 bsod 命令触发"
                            onReload={this.handleDismissCrash}
                        />
                    </div>
                )}
            </React.Fragment>
        );
    }
}

AstoTerminal.propTypes = {
    customStageSize: PropTypes.shape({
        width: PropTypes.number,
        height: PropTypes.number
    }),
    onChangeTheme: PropTypes.func,
    onSetCustomStageSize: PropTypes.func,
    theme: PropTypes.shape({
        accent: PropTypes.string,
        gui: PropTypes.string
    }),
    vm: PropTypes.shape({})
};

const mapStateToProps = state => ({
    theme: state.scratchGui.theme.theme,
    customStageSize: state.scratchGui.customStageSize
});

const mapDispatchToProps = dispatch => ({
    onChangeTheme: theme => dispatch(setTheme(theme)),
    onSetCustomStageSize: (width, height) => dispatch(setCustomStageSize(width, height))
});

export default connect(
    mapStateToProps,
    mapDispatchToProps
)(AstoTerminal);
