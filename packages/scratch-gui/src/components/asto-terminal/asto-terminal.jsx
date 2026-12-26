import React from 'react';
import PropTypes from 'prop-types';
import {connect} from 'react-redux';
import bindAll from 'lodash.bindall';

import AstoWindow from '../asto-window/asto-window.jsx';
import {on, emit as busEmit} from '../../lib/asto-tools-bus';
import {ASTO_COLORS} from '../../lib/themes/accent/astoColors';
import {GUI_DARK, GUI_LIGHT} from '../../lib/themes';
import {persistTheme} from '../../lib/themes/themePersistance';
import {setTheme} from '../../reducers/theme';
import {setCustomStageSize} from '../../reducers/custom-stage-size';
import styles from './asto-terminal.css';

const HELP_LINES = [
    '可用命令：',
    '  help                     显示本帮助',
    '  clear / cls              清空终端',
    '  status                   查看编辑器状态',
    '  run / start              运行项目（绿旗）',
    '  stop                     停止全部脚本',
    '  theme <颜色名|ID>        切换主题色，如 theme 天蓝 / theme asto-red',
    '  dark / light             切换深色 / 浅色模式',
    '  stage <宽> <高>          设置自定义舞台尺寸',
    '  fullscreen               切换全屏',
    '  targets                  列出舞台与角色',
    '  bsod / bluescreen / 蓝屏  手动蓝屏',
    '  vm <表达式>              求值 JS 表达式，如 vm vm.runtime.targets.length',
    '  reload                   重载编辑器',
    '  close / exit             关闭终端'
];

/** 经典蓝屏覆盖层：仅用于演示/手动触发，按任意键或点击即可退出，不锁死编辑器 */
class AstoBsodOverlay extends React.Component {
    constructor (props) {
        super(props);
        bindAll(this, ['handleDismiss', 'handleKeyDown']);
    }

    componentDidMount () {
        window.addEventListener('keydown', this.handleKeyDown);
    }

    componentWillUnmount () {
        window.removeEventListener('keydown', this.handleKeyDown);
    }

    handleKeyDown () {
        this.props.onDismiss();
    }

    handleDismiss () {
        this.props.onDismiss();
    }

    render () {
        return (
            <div
                className={styles.bsod}
                onClick={this.handleDismiss}
                role="button"
                tabIndex={0}
            >
                <div className={styles.bsodInner}>
                    <div className={styles.bsodFace}>:(</div>
                    <div className={styles.bsodTitle}>你的编辑器遇到了一个问题</div>
                    <div className={styles.bsodText}>
                        这是由 ASTO 终端手动触发的蓝屏演示。<br />
                        按任意键或点击屏幕任意位置返回编辑器。
                    </div>
                    <div className={styles.bsodTech}>
                        <div>STOP: 0x000000ASTO (MANUAL_BLUE_SCREEN)</div>
                        <div>主题: {this.props.accentName} · 模式: {this.props.gui === GUI_DARK ? '深色' : '浅色'}</div>
                        <div>正在收集错误信息… 不需要，点一下就回来了。</div>
                    </div>
                    <button
                        className={styles.bsodBack}
                        type="button"
                    >
                        返回编辑器
                    </button>
                </div>
            </div>
        );
    }
}

AstoBsodOverlay.propTypes = {
    accentName: PropTypes.string,
    gui: PropTypes.string,
    onDismiss: PropTypes.func
};

class AstoTerminal extends React.Component {
    constructor (props) {
        super(props);
        bindAll(this, [
            'handleOpen',
            'handleClose',
            'handleInputChange',
            'handleKeyDown',
            'handleSubmit',
            'handleDismissBsod',
            'append'
        ]);
        this.state = {
            open: false,
            bsod: false,
            input: '',
            history: [],
            historyIndex: -1,
            lines: [{kind: 'sys', text: 'ASTO 终端 v1.0 — 输入 help 查看可用命令'}]
        };
        this.lineId = 0;
        this.outputRef = null;
        this.inputRef = null;
    }

    componentDidMount () {
        this.unsubOpen = on('terminal:open', this.handleOpen);
        this.unsubBsod = on('terminal:bsod', () => this.setState({bsod: true}));
    }

    componentWillUnmount () {
        if (this.unsubOpen) this.unsubOpen();
        if (this.unsubBsod) this.unsubBsod();
    }

    componentDidUpdate () {
        if (this.outputRef) {
            this.outputRef.scrollTop = this.outputRef.scrollHeight;
        }
    }

    append (kind, text) {
        const lines = String(text).split('\n').map(line => ({
            id: ++this.lineId,
            kind,
            text: line
        }));
        this.setState(state => ({lines: state.lines.concat(lines).slice(-400)}));
    }

    handleOpen () {
        this.setState({open: true}, () => {
            if (this.inputRef) this.inputRef.focus();
        });
    }

    handleClose () {
        this.setState({open: false});
        busEmit('terminal:closed');
    }

    handleDismissBsod () {
        this.setState({bsod: false});
        busEmit('terminal:bsod-closed');
    }

    handleInputChange (e) {
        this.setState({input: e.target.value});
    }

    handleKeyDown (e) {
        const {history, historyIndex} = this.state;
        if (e.key === 'ArrowUp' && history.length) {
            e.preventDefault();
            const next = Math.min(historyIndex + 1, history.length - 1);
            this.setState({historyIndex: next, input: history[history.length - 1 - next]});
        } else if (e.key === 'ArrowDown' && history.length) {
            e.preventDefault();
            const next = Math.max(historyIndex - 1, -1);
            this.setState({
                historyIndex: next,
                input: next < 0 ? '' : history[history.length - 1 - next]
            });
        }
    }

    handleSubmit (e) {
        if (e) e.preventDefault();
        const raw = this.state.input.trim();
        if (!raw) return;
        this.append('cmd', '> ' + raw);
        this.setState(state => ({
            input: '',
            historyIndex: -1,
            history: state.history.concat(raw).slice(-100)
        }));
        this.exec(raw);
    }

    exec (raw) {
        const parts = raw.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) || [];
        const cmd = (parts[0] || '').toLowerCase();
        const args = parts.slice(1).map(s => s.replace(/^["']|["']$/g, ''));
        const {vm, theme, onChangeTheme, onSetCustomStageSize} = this.props;

        switch (cmd) {
        case 'help':
        case '?':
            this.append('info', HELP_LINES.join('\n'));
            break;
        case 'clear':
        case 'cls':
            this.setState({lines: []});
            break;
        case 'status': {
            const accent = ASTO_COLORS.find(c => c.id === theme.accent);
            this.append('info', [
                '主题色: ' + (accent ? accent.name + ' (' + accent.id + ')' : theme.accent),
                '界面模式: ' + (theme.gui === GUI_DARK ? '深色' : '浅色'),
                '舞台尺寸: ' + this.props.customStageSize.width + ' × ' + this.props.customStageSize.height,
                '角色数量: ' + (vm && vm.runtime && vm.runtime.targets ? vm.runtime.targets.length : 0),
                '运行状态: ' + (vm && vm.runtime && vm.runtime.threadManager &&
                    vm.runtime.threadManager.threads.length ? '运行中' : '已停止')
            ].join('\n'));
            break;
        }
        case 'run':
        case 'start':
        case 'greenflag':
            if (vm && vm.greenFlag) {
                vm.greenFlag();
                this.append('ok', '已触发绿旗运行');
            } else {
                this.append('err', 'VM 未就绪');
            }
            break;
        case 'stop':
            if (vm && vm.stopAll) {
                vm.stopAll();
                this.append('ok', '已停止全部脚本');
            } else {
                this.append('err', 'VM 未就绪');
            }
            break;
        case 'theme': {
            const query = args.join(' ').trim();
            if (!query) {
                this.append('err', '用法: theme <颜色名|ID>，例如 theme 天蓝');
                break;
            }
            const q = query.toLowerCase();
            const entry = ASTO_COLORS.find(c =>
                c.id.toLowerCase() === q || c.name.toLowerCase() === q);
            if (!entry) {
                this.append('err', '未找到主题色 "' + query + '"，输入 theme 查看色板？其实直接打开主题色菜单挑选即可。');
                break;
            }
            const next = theme.set('accent', entry.id);
            onChangeTheme(next);
            persistTheme(next);
            this.append('ok', '主题色已切换为 ' + entry.name + ' (' + entry.color + ')');
            break;
        }
        case 'dark':
        case 'light': {
            const gui = cmd === 'dark' ? GUI_DARK : GUI_LIGHT;
            const next = theme.set('gui', gui);
            onChangeTheme(next);
            persistTheme(next);
            this.append('ok', '已切换为' + (cmd === 'dark' ? '深色' : '浅色') + '模式');
            break;
        }
        case 'stage': {
            const w = parseInt(args[0], 10);
            const h = parseInt(args[1], 10);
            if (!w || !h || w < 100 || h < 100 || w > 4000 || h > 4000) {
                this.append('err', '用法: stage <宽> <高>（100 ~ 4000）');
                break;
            }
            onSetCustomStageSize(w, h);
            this.append('ok', '自定义舞台尺寸已设为 ' + w + ' × ' + h);
            break;
        }
        case 'fullscreen':
            if (document.fullscreenElement) {
                document.exitFullscreen().catch(() => {});
                this.append('ok', '已退出全屏');
            } else if (document.documentElement.requestFullscreen) {
                document.documentElement.requestFullscreen().catch(() => {});
                this.append('ok', '已请求全屏');
            } else {
                this.append('err', '当前环境不支持全屏');
            }
            break;
        case 'targets':
            if (!vm || !vm.runtime || !vm.runtime.targets) {
                this.append('err', 'VM 未就绪');
                break;
            }
            this.append('info', vm.runtime.targets.map((t, i) =>
                '[' + i + '] ' + (t.isStage ? '[舞台] ' : '[角色] ') + t.getName()
            ).join('\n'));
            break;
        case 'bsod':
        case 'bluescreen':
        case '蓝屏':
            this.append('warn', '手动触发蓝屏… 按任意键返回');
            this.setState({bsod: true});
            busEmit('terminal:bsod');
            break;
        case 'reload':
            this.append('sys', '正在重载编辑器…');
            window.location.reload();
            break;
        case 'close':
        case 'exit':
            this.handleClose();
            break;
        case 'vm': {
            const expr = raw.slice(parts[0].length).trim();
            if (!expr) {
                this.append('err', '用法: vm <JS 表达式>，例如 vm vm.runtime.targets.length');
                break;
            }
            try {
                // eslint-disable-next-line no-new-func
                const fn = new Function('vm', 'document', 'window', 'return (' + expr + ');');
                const result = fn(vm, document, window);
                this.append('ok', typeof result === 'string' ? result : JSON.stringify(result));
            } catch (e) {
                this.append('err', String(e && e.message || e));
            }
            break;
        }
        default:
            this.append('err', '未知命令 "' + cmd + '"，输入 help 查看可用命令');
        }
    }

    render () {
        const {theme} = this.props;
        const accent = ASTO_COLORS.find(c => c.id === theme.accent);
        return (
            <React.Fragment>
                {this.state.open && (
                    <AstoWindow
                        title="ASTO 终端"
                        initialWidth={640}
                        initialHeight={400}
                        minWidth={420}
                        minHeight={260}
                        onRequestClose={this.handleClose}
                    >
                        <div className={styles.terminal}>
                            <div
                                className={styles.output}
                                ref={el => { this.outputRef = el; }}
                            >
                                {this.state.lines.map(line => (
                                    <div
                                        key={line.id}
                                        className={styles[line.kind]}
                                    >
                                        {line.text || '\u00a0'}
                                    </div>
                                ))}
                            </div>
                            <form
                                className={styles.inputRow}
                                onSubmit={this.handleSubmit}
                            >
                                <span className={styles.prompt}>ASTO&gt;</span>
                                <input
                                    className={styles.input}
                                    ref={el => { this.inputRef = el; }}
                                    value={this.state.input}
                                    onChange={this.handleInputChange}
                                    onKeyDown={this.handleKeyDown}
                                    spellCheck={false}
                                    autoComplete="off"
                                    placeholder="输入 help 查看命令，或输入 bsod 手动蓝屏"
                                />
                                <button
                                    className={styles.bsodButton}
                                    type="button"
                                    onClick={() => this.exec('bsod')}
                                >
                                    手动蓝屏
                                </button>
                            </form>
                        </div>
                    </AstoWindow>
                )}
                {this.state.bsod && (
                    <AstoBsodOverlay
                        accentName={accent ? accent.name : theme.accent}
                        gui={theme.gui}
                        onDismiss={this.handleDismissBsod}
                    />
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
