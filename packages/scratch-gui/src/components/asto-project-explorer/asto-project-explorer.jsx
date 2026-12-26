import React from 'react';
import PropTypes from 'prop-types';
import JSZip from '@turbowarp/jszip';

import Down from '@icon-park/react/es/icons/Down';
import Right from '@icon-park/react/es/icons/Right';
import Folder from '@icon-park/react/es/icons/Folder';
import FolderOpen from '@icon-park/react/es/icons/FolderOpen';
import FileDoc from '@icon-park/react/es/icons/FileDoc';
import FileCode from '@icon-park/react/es/icons/FileCode';
import FileZip from '@icon-park/react/es/icons/FileZip';
import FileText from '@icon-park/react/es/icons/FileText';
import Setting from '@icon-park/react/es/icons/Setting';
import highlightText, {languageOf} from './highlight';
import {validateCode} from './suggestions';
import styles from './asto-project-explorer.css';

const TEXT_DECODER = new TextDecoder('utf-8');
const TEXT_ENCODER = new TextEncoder();

const BINARY_EXTS = new Set([
    'png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'ico',
    'wav', 'mp3', 'ogg', 'm4a', 'aac', 'flac',
    'woff', 'woff2', 'ttf', 'otf', 'eot', 'pdf', 'zip'
]);

const IMAGE_MIMES = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
    gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml'
};

const SETTINGS_KEY = 'asto:project-explorer-settings';
const DEFAULT_SETTINGS = {
    fontSize: 13,
    wordWrap: false,
    formatOnApply: true
};

const EXTENSION_TEMPLATE = `class MyExtension {
    constructor () {
        this._adapter = null;
    }

    getInfo () {
        return {
            id: 'myExt',
            name: '我的扩展',
            color: '#4c97ff',
            blocks: [
                {
                    opcode: 'hello',
                    blockType: Scratch.BlockType.REPORTER,
                    text: '你好 [name]',
                    arguments: {
                        name: {
                            type: Scratch.ArgumentType.STRING,
                            defaultValue: 'ASTO'
                        }
                    }
                }
            ]
        };
    }

    hello ({name}) {
        return '你好，' + name + '！';
    }
}

Scratch.extensions.register(new MyExtension());
`;

const sanitizeName = name => String(name || '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim() || '未命名';

/** 所有进入工程编辑器/文件树的文本统一强制为字符串，避免异常状态导致整页崩溃 */
const asText = value => typeof value === 'string' ? value : (value == null ? '' : String(value));

const formatSize = bytes => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

const extOf = name => {
    const i = String(name || '').lastIndexOf('.');
    return i >= 0 ? name.slice(i + 1).toLowerCase() : '';
};

const makeFile = (path, bytes, extra) => {
    const name = path.split('/').pop();
    const ext = extOf(name);
    const isBinary = BINARY_EXTS.has(ext) || (bytes.length > 0 && bytes[0] === 0x89 && ext === 'png');
    return Object.assign({
        path,
        name,
        ext,
        binary: isBinary,
        bytes,
        text: isBinary ? '' : asText(TEXT_DECODER.decode(bytes)),
        size: bytes.length,
        source: 'asset',
        assetPath: path
    }, extra || {});
};

const buildTree = files => {
    const root = {type: 'folder', path: '', name: '', children: []};
    const folders = new Map([['', root]]);
    Object.keys(files).sort().forEach(path => {
        const parts = path.split('/');
        let parent = root;
        let acc = '';
        for (let i = 0; i < parts.length - 1; i++) {
            acc = acc ? `${acc}/${parts[i]}` : parts[i];
            let node = folders.get(acc);
            if (!node) {
                node = {type: 'folder', path: acc, name: parts[i], children: []};
                folders.set(acc, node);
                parent.children.push(node);
            }
            parent = node;
        }
        parent.children.push({type: 'file', path, name: parts[parts.length - 1], file: files[path]});
    });
    const compareNames = (a, b) => {
        // 数字文件名按自然顺序：1.svg、2.svg、10.svg，而不是 1、10、11、2
        const na = parseInt(a, 10);
        const nb = parseInt(b, 10);
        if (!isNaN(na) && !isNaN(nb) && na !== nb) return na - nb;
        return a.localeCompare(b, 'zh-CN', {numeric: true});
    };
    const sortNodes = nodes => {
        nodes.sort((a, b) => {
            if (a.name === 'project.json') return -1;
            if (b.name === 'project.json') return 1;
            if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
            return compareNames(a.name, b.name);
        });
        nodes.forEach(n => {
            if (n.type === 'folder') sortNodes(n.children);
        });
    };
    sortNodes(root.children);
    return root;
};

const loadSettings = () => {
    try {
        const raw = localStorage.getItem(SETTINGS_KEY);
        if (raw) return Object.assign({}, DEFAULT_SETTINGS, JSON.parse(raw));
    } catch (e) { /* ignore */ }
    return Object.assign({}, DEFAULT_SETTINGS);
};

export default class AstoProjectExplorer extends React.Component {
    constructor (props) {
        super(props);
        this.state = {
            files: {},
            selectedPath: 'project.json',
            search: '',
            expanded: {},
            dirty: false,
            busy: false,
            status: null,
            settings: loadSettings(),
            settingsOpen: false,
            addMenuOpen: false,
            newFileName: '',
            draftPath: null,
            draftText: null,
            syntaxError: null,
            renderError: null
        };
        this.textareaRef = React.createRef();
        this.highlightRef = React.createRef();
        this.gutterRef = React.createRef();
        this.minimapTrackRef = React.createRef();
        this.minimapViewportRef = React.createRef();
        this.importInputRef = React.createRef();
        this.previewUrl = null;
        this.statusTimer = null;
        this.minimapDrag = null;

        this.syncScroll = this.syncScroll.bind(this);
        this.handleMinimapPointerDown = this.handleMinimapPointerDown.bind(this);
        this.handleMinimapPointerMove = this.handleMinimapPointerMove.bind(this);
        this.handleMinimapPointerUp = this.handleMinimapPointerUp.bind(this);
        this.handleEdit = this.handleEdit.bind(this);
        this.handleEditorKeyDown = this.handleEditorKeyDown.bind(this);
        this.commitDraft = this.commitDraft.bind(this);
        this.writeText = this.writeText.bind(this);
        this.handleRefresh = this.handleRefresh.bind(this);
        this.handleApply = this.handleApply.bind(this);
        this.handleDownload = this.handleDownload.bind(this);
        this.handleFormat = this.handleFormat.bind(this);
        this.handleCopy = this.handleCopy.bind(this);
        this.handleClear = this.handleClear.bind(this);
        this.handleToggleFolder = this.handleToggleFolder.bind(this);
        this.handleSelectFile = this.handleSelectFile.bind(this);
        this.handleAddUserFile = this.handleAddUserFile.bind(this);
        this.handleImportFiles = this.handleImportFiles.bind(this);
        this.handleProjectLoaded = this.handleProjectLoaded.bind(this);
        this.handleProjectChanged = this.handleProjectChanged.bind(this);
        this.changeTimer = null;
        this.applying = false;
    }

    // 局部错误隔离：工程标签异常只影响本面板，绝不把整个编辑器带进报错页
    static getDerivedStateFromError (error) {
        return {renderError: String(error && error.message || error)};
    }

    componentDidCatch (error) {
        try {
            console.error('AstoProjectExplorer render error:', error);
        } catch (e) { /* ignore */ }
    }

    componentDidMount () {
        const vm = this.getVM();
        if (vm && vm.runtime && vm.runtime.on) {
            vm.runtime.on('PROJECT_LOADED', this.handleProjectLoaded);
            vm.runtime.on('PROJECT_CHANGED', this.handleProjectChanged);
        }
        this.loadFromVM();
    }

    componentDidUpdate (prevProps) {
        if (this.props.active && !prevProps.active) {
            // 切回工程标签时，若没有未保存改动则同步作品最新状态
            if (!this.state.dirty) this.loadFromVM();
            requestAnimationFrame(this.syncScroll);
        }
        if (this.props.projectTitle && this.props.projectTitle !== prevProps.projectTitle) {
            this.loadFromVM();
        }
        // 兜底：若工程文件状态异常（例如历史版本写入了非字符串文本），自动从当前作品重建
        const currentFile = this.state.files[this.state.selectedPath];
        const {draftPath, draftText, selectedPath} = this.state;
        const badDraft = draftPath === selectedPath && draftText !== null && typeof draftText !== 'string';
        const badFile = currentFile && !currentFile.binary && typeof currentFile.text !== 'string';
        if (badDraft || badFile) this.loadFromVM();
        requestAnimationFrame(this.syncScroll);
    }

    componentWillUnmount () {
        const vm = this.getVM();
        if (vm && vm.runtime && vm.runtime.off) {
            vm.runtime.off('PROJECT_LOADED', this.handleProjectLoaded);
            vm.runtime.off('PROJECT_CHANGED', this.handleProjectChanged);
        }
        if (this.changeTimer) clearTimeout(this.changeTimer);
        this.revokePreview();
        if (this.statusTimer) clearTimeout(this.statusTimer);
    }

    handleProjectLoaded () {
        // 加载新作品时始终重建文件树：即使之前有未应用草稿，也不能让旧状态污染新作品
        if (!this.applying) this.loadFromVM();
    }

    handleProjectChanged () {
        if (this.applying || this.state.dirty) return;
        // 作品内容变化时合帧刷新，避免逐次编辑触发重复序列化
        if (this.changeTimer) return;
        this.changeTimer = setTimeout(() => {
            this.changeTimer = null;
            if (!this.applying && !this.state.dirty) this.loadFromVM();
        }, 160);
    }

    revokePreview () {
        if (this.previewUrl) {
            URL.revokeObjectURL(this.previewUrl);
            this.previewUrl = null;
        }
    }

    getVM () {
        return this.props.vm || (this.context && this.context.vm);
    }

    setStatus (type, message) {
        if (this.statusTimer) clearTimeout(this.statusTimer);
        this.setState({status: message ? {type, message, at: Date.now()} : null});
        if (message) {
            this.statusTimer = setTimeout(() => {
                this.statusTimer = null;
                this.setState({status: null});
            }, 4500);
        }
    }

    saveSettings (patch) {
        const settings = Object.assign({}, this.state.settings, patch);
        try {
            localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
        } catch (e) { /* ignore */ }
        this.setState({settings});
    }

    loadFromVM () {
        const vm = this.getVM();
        if (!vm || typeof vm.saveProjectSb3DontZip !== 'function') {
            this.setStatus('err', '当前虚拟机不支持导出工程文件');
            return;
        }
        try {
            const packed = vm.saveProjectSb3DontZip();
            const files = {};
            const used = new Set();
            const aliases = new Map();

            const uniquePath = (dir, base) => {
                let candidate = dir ? `${dir}/${base}` : base;
                let i = 2;
                while (used.has(candidate)) {
                    const dot = base.lastIndexOf('.');
                    const stem = dot > 0 ? base.slice(0, dot) : base;
                    const ext = dot > 0 ? base.slice(dot) : '';
                    candidate = dir ? `${dir}/${stem} (${i++})${ext}` : `${stem} (${i++})${ext}`;
                }
                used.add(candidate);
                return candidate;
            };

            let projectJSON = null;
            if (packed['project.json']) {
                const jsonText = TEXT_DECODER.decode(packed['project.json']);
                files['project.json'] = makeFile('project.json', packed['project.json'], {source: 'packed'});
                used.add('project.json');
                try {
                    projectJSON = JSON.parse(jsonText);
                } catch (e) { /* 保留原始文本，允许用户在编辑器里修复 */ }
            }

            if (projectJSON && Array.isArray(projectJSON.targets)) {
                projectJSON.targets.forEach(target => {
                    const folder = target.isStage ? 'stage' : sanitizeName(target.name || 'Sprite');
                    ['costumes', 'sounds'].forEach(kind => {
                        (target[kind] || []).forEach(item => {
                            const key = item.md5ext ||
                                (item.assetId && item.dataFormat ? `${item.assetId}.${item.dataFormat}` : '');
                            if (!key || aliases.has(key) || !packed[key]) return;
                            const ext = item.dataFormat || extOf(key);
                            const dir = target.isStage ? folder : `${folder}/${kind}`;
                            const displayPath = uniquePath(dir, `${sanitizeName(item.name || key)}.${ext}`);
                            aliases.set(key, displayPath);
                        });
                    });
                });
            }

            Object.keys(packed).forEach(assetPath => {
                if (assetPath === 'project.json') return;
                const displayPath = aliases.get(assetPath) || uniquePath('未引用资源', assetPath);
                files[displayPath] = makeFile(displayPath, packed[assetPath], {
                    source: aliases.has(assetPath) ? 'packed' : 'unreferenced',
                    assetPath
                });
            });

            const paths = Object.keys(files);
            const expanded = {};
            paths.forEach(p => {
                const parts = p.split('/');
                let acc = '';
                for (let i = 0; i < parts.length - 1; i++) {
                    acc = acc ? `${acc}/${parts[i]}` : parts[i];
                    expanded[acc] = true;
                }
            });

            const selectedPath = files[this.state.selectedPath] ? this.state.selectedPath : 'project.json';
            this.revokePreview();
            this.setState({
                files,
                selectedPath,
                expanded,
                dirty: false,
                draftPath: null,
                draftText: null,
                syntaxError: null,
                renderError: null,
                status: null
            }, () => requestAnimationFrame(this.syncScroll));
        } catch (err) {
            this.setStatus('err', `读取工程文件失败：${err.message || err}`);
        }
    }

    syncScroll () {
        const ta = this.textareaRef.current;
        if (!ta) return;
        const top = ta.scrollTop;
        const left = ta.scrollLeft;
        if (this.highlightRef.current) {
            this.highlightRef.current.scrollTop = top;
            this.highlightRef.current.scrollLeft = left;
        }
        if (this.gutterRef.current) this.gutterRef.current.scrollTop = top;
        const vp = this.minimapViewportRef.current;
        if (vp && ta.scrollHeight > 0) {
            const total = Math.max(1, ta.scrollHeight);
            const height = Math.min(100, Math.max(1, ta.clientHeight / total * 100));
            const position = Math.min(100 - height, Math.max(0, top / total * 100));
            vp.style.height = `${height}%`;
            vp.style.top = `${position}%`;
        }
    }

    // 拖动右侧总览的灰色显示区，直接移动代码视图
    handleMinimapPointerDown (e) {
        if (e.button !== 0) return;
        const track = this.minimapTrackRef.current;
        const ta = this.textareaRef.current;
        if (!track || !ta) return;
        e.preventDefault();
        const rect = track.getBoundingClientRect();
        const y = Math.min(rect.height, Math.max(0, e.clientY - rect.top));
        const ratio = rect.height > 0 ? y / rect.height : 0;
        const vp = this.minimapViewportRef.current;
        const vpTop = vp ? parseFloat(vp.style.top || '0') / 100 : 0;
        const vpHeight = vp ? parseFloat(vp.style.height || '0.1') / 100 : 0.1;
        const insideViewport = y >= vpTop * rect.height && y <= (vpTop + vpHeight) * rect.height;
        const maxScroll = Math.max(1, ta.scrollHeight - ta.clientHeight);

        this.minimapDrag = {
            pointerY: e.clientY,
            startScroll: ta.scrollTop,
            trackHeight: rect.height,
            viewportRatio: Math.min(0.95, Math.max(0.01, vpHeight)),
            maxScroll
        };
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }

        if (!insideViewport) {
            // 点灰色显示区外，先把该位置移到显示区中央，再进入拖动
            const target = Math.min(1, Math.max(0, ratio - this.minimapDrag.viewportRatio / 2));
            ta.scrollTop = target * maxScroll;
            this.minimapDrag.startScroll = ta.scrollTop;
            this.minimapDrag.pointerY = e.clientY;
            this.syncScroll();
        }
    }

    handleMinimapPointerMove (e) {
        const drag = this.minimapDrag;
        if (!drag) return;
        const ta = this.textareaRef.current;
        if (!ta) return;
        const delta = e.clientY - drag.pointerY;
        const usable = Math.max(1, drag.trackHeight * (1 - drag.viewportRatio));
        ta.scrollTop = Math.min(drag.maxScroll, Math.max(0,
            drag.startScroll + delta / usable * drag.maxScroll));
        this.syncScroll();
    }

    handleMinimapPointerUp (e) {
        if (!this.minimapDrag) return;
        this.minimapDrag = null;
        try { e.currentTarget.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    }

    getDisplayText (file) {
        if (!file || file.binary) return '';
        const {draftPath, draftText, selectedPath} = this.state;
        return asText(draftPath === selectedPath && draftText !== null ? draftText : file.text);
    }

    hasDraft () {
        const {draftPath, draftText, selectedPath} = this.state;
        return draftPath === selectedPath && draftText !== null;
    }

    // 输入期间仅更新草稿，按回车且语法校验通过后才写入工程文件（即“生效”）
    handleEdit (e) {
        // 同时兼容 React 事件对象与直接传入的字符串，杜绝把事件对象写进文件导致崩溃
        const value = asText(typeof e === 'string' ? e : (e && e.target ? e.target.value : ''));
        this.setState({
            draftPath: this.state.selectedPath,
            draftText: value,
            syntaxError: null,
            status: null
        });
    }

    handleEditorKeyDown (e) {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (e.key !== 'Enter') return;
        e.preventDefault();
        const path = this.state.selectedPath;
        const file = this.state.files[path];
        if (!file || file.binary) return;
        const display = this.getDisplayText(file);
        const ta = this.textareaRef.current;
        const start = ta ? ta.selectionStart : display.length;
        const end = ta ? ta.selectionEnd : display.length;
        const value = `${display.slice(0, start)}\n${display.slice(end)}`;
        const putCaret = () => {
            requestAnimationFrame(() => {
                if (this.textareaRef.current) {
                    try { this.textareaRef.current.setSelectionRange(start + 1, start + 1); } catch (err) { /* ignore */ }
                }
            });
        };
        try {
            const error = validateCode(value, file.ext, path);
            if (error) {
                this.setState({
                    draftPath: path,
                    draftText: value,
                    syntaxError: error
                }, () => {
                    this.setStatus('err', error);
                    putCaret();
                });
                return;
            }
            if (this.writeText(value)) putCaret();
        } catch (err) {
            this.setStatus('err', `编辑未生效：${err.message || err}`);
        }
    }

    writeText (rawValue, baseFiles) {
        const value = asText(rawValue);
        const path = this.state.selectedPath;
        const current = baseFiles || this.state.files;
        const file = current[path];
        if (!file || file.binary) return null;
        let bytes;
        try {
            bytes = TEXT_ENCODER.encode(value);
        } catch (err) {
            this.setStatus('err', `编码失败，未生效：${err.message || err}`);
            return null;
        }
        const updated = Object.assign({}, file, {
            text: value,
            bytes,
            size: bytes.length,
            source: file.source === 'packed' ? 'edited' : file.source
        });
        const files = Object.assign({}, current, {[path]: updated});
        this.setState({
            files,
            draftPath: null,
            draftText: null,
            syntaxError: null,
            dirty: true,
            status: null,
        }, () => requestAnimationFrame(this.syncScroll));
        return files;
    }

    commitDraft () {
        const {draftPath, draftText, selectedPath, files} = this.state;
        if (draftPath !== selectedPath || draftText === null) return null;
        const file = files[selectedPath];
        if (!file || file.binary) return null;
        const text = asText(draftText);
        const error = validateCode(text, file.ext, selectedPath);
        if (error) {
            this.setState({syntaxError: error});
            this.setStatus('err', error);
            return null;
        }
        return this.writeText(text);
    }

    handleSelectFile (path) {
        this.revokePreview();
        this.setState({
            selectedPath: path,
            draftPath: null,
            draftText: null,
            syntaxError: null,
            status: null
        }, () => requestAnimationFrame(this.syncScroll));
    }

    handleToggleFolder (path) {
        this.setState(prev => ({
            expanded: Object.assign({}, prev.expanded, {[path]: !prev.expanded[path]})
        }));
    }

    handleFormat () {
        if (this.hasDraft() && !this.commitDraft()) return;
        const file = this.state.files[this.state.selectedPath];
        if (!file || file.binary) return;
        if (file.ext !== 'json') {
            this.setStatus('err', '仅 JSON 文件支持格式化');
            return;
        }
        try {
            const pretty = JSON.stringify(JSON.parse(file.text), null, 2);
            this.writeText(pretty);
            this.setStatus('ok', 'JSON 已格式化');
        } catch (err) {
            this.setStatus('err', `JSON 语法错误，未生效：${err.message}`);
        }
    }

    handleCopy () {
        const file = this.state.files[this.state.selectedPath];
        if (!file || file.binary) return;
        const text = this.getDisplayText(file);
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text)
                .then(() => this.setStatus('ok', '已复制到剪贴板'))
                .catch(() => this.setStatus('err', '复制失败'));
        } else {
            const ta = this.textareaRef.current;
            if (ta) {
                ta.focus();
                ta.select();
                try {
                    document.execCommand('copy');
                    this.setStatus('ok', '已复制到剪贴板');
                } catch (e) {
                    this.setStatus('err', '复制失败');
                }
            }
        }
    }

    handleClear () {
        const file = this.state.files[this.state.selectedPath];
        if (!file || file.binary) return;
        const error = validateCode('', file.ext, this.state.selectedPath);
        if (error) {
            this.setState({
                draftPath: this.state.selectedPath,
                draftText: '',
                syntaxError: error,
            });
            this.setStatus('err', error);
            return;
        }
        this.writeText('');
    }

    handleRefresh () {
        if (this.state.dirty && !window.confirm('当前有未应用的修改，刷新将丢弃这些修改，确定继续吗？')) {
            return;
        }
        this.setState({draftPath: null, draftText: null, syntaxError: null, renderError: null});
        this.loadFromVM();
        this.setStatus('ok', '已从当前作品重新读取工程文件');
    }

    collectExtensionFiles (files) {
        return Object.keys(files).filter(path => {
            const f = files[path];
            return f.ext === 'js' && !f.binary && (f.source === 'user' || path.indexOf('extensions/') === 0);
        });
    }

    buildZip (files, {formatOnApply = false} = {}) {
        const zip = new JSZip();
        let projectJSON = null;
        try {
            projectJSON = JSON.parse(asText(files['project.json'].text));
        } catch (err) {
            throw new Error(`project.json 解析失败：${err.message}`);
        }
        if (!projectJSON || typeof projectJSON !== 'object' || !Array.isArray(projectJSON.targets)) {
            throw new Error('project.json 缺少 targets 数组，无法构建工程');
        }

        // 自定义扩展 JS 文件自动注册到 extensionURLs，让“写代码”直接成为作品可用的扩展
        const jsPaths = this.collectExtensionFiles(files);
        if (jsPaths.length) {
            const extensionURLs = Object.assign({}, projectJSON.extensionURLs || {});
            const extensions = Array.isArray(projectJSON.extensions) ? projectJSON.extensions.slice() : [];
            jsPaths.forEach(path => {
                const file = files[path];
                const jsText = asText(file.text);
                const error = validateCode(jsText, file.ext, path);
                if (error) throw new Error(`${path} ${error}`);
                const id = sanitizeName(file.name.replace(/\.js$/i, '')).replace(/[^A-Za-z0-9_]/g, '_');
                if (!id) return;
                extensionURLs[id] = `data:text/javascript;charset=utf-8,${encodeURIComponent(jsText)}`;
                if (extensions.indexOf(id) === -1) extensions.push(id);
            });
            projectJSON.extensionURLs = extensionURLs;
            projectJSON.extensions = extensions;
        }

        const projectText = formatOnApply ? JSON.stringify(projectJSON, null, 2) : asText(files['project.json'].text);
        zip.file('project.json', projectText);

        Object.keys(files).forEach(path => {
            if (path === 'project.json') return;
            const file = files[path];
            const entry = (file.source === 'user' || file.source === 'custom') ? path : (file.assetPath || path);
            zip.file(entry, file.bytes);
        });

        return zip;
    }

    async handleApply () {
        if (this.state.busy) return;
        const vm = this.getVM();
        if (!vm) return;
        this.setState({busy: true});
        this.applying = true;
        let files = null;
        try {
            files = this.hasDraft() ? this.commitDraft() : this.state.files;
            if (!files) {
                this.setState({busy: false});
                return;
            }
            const zip = this.buildZip(files, {formatOnApply: this.state.settings.formatOnApply});
            const blob = await zip.generateAsync({type: 'blob', compression: 'DEFLATE'});
            await vm.loadProject(blob);
            this.setState({dirty: false, busy: false});
            try { this.loadFromVM(); } catch (e) { /* 刷新文件树失败不影响已应用的作品 */ }
            this.setStatus('ok', `已应用到作品（${Object.keys(files).length} 个文件）`);
        } catch (err) {
            // 作品已加载完成（有舞台），说明应用本身成功；报错来自扩展/恢复点等异步副作用
            const targets = vm && vm.runtime && vm.runtime.targets;
            const applied = Array.isArray(targets) && targets.length > 0 &&
                targets.some(t => t && t.isStage);
            if (applied) {
                this.setState({dirty: false, busy: false});
                try { this.loadFromVM(); } catch (e) { /* ignore */ }
                this.setStatus('ok', `已应用到作品（${Object.keys(files || this.state.files).length} 个文件）`);
            } else {
                this.setState({busy: false});
                this.setStatus('err', `应用失败：${err.message || err}`);
            }
        } finally {
            this.applying = false;
        }
    }

    async handleDownload () {
        if (this.state.busy) return;
        this.setState({busy: true});
        try {
            const files = this.hasDraft() ? this.commitDraft() : this.state.files;
            if (!files) {
                this.setState({busy: false});
                return;
            }
            const zip = this.buildZip(files, {formatOnApply: false});
            const blob = await zip.generateAsync({type: 'blob', compression: 'DEFLATE'});
            const title = (this.props.projectTitle && sanitizeName(this.props.projectTitle)) || 'project';
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `${title}.sb3`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            setTimeout(() => URL.revokeObjectURL(url), 10000);
            this.setState({busy: false});
            this.setStatus('ok', '项目文件已下载');
        } catch (err) {
            this.setState({busy: false});
            this.setStatus('err', `下载失败：${err.message || err}`);
        }
    }

    handleAddUserFile (path, content, source) {
        const safePath = String(path || '').replace(/^\/+/, '').trim();
        if (!safePath) return;
        const bytes = typeof content === 'string' ? TEXT_ENCODER.encode(content) : (content || new Uint8Array(0));
        const files = Object.assign({}, this.state.files);
        let finalPath = safePath;
        let i = 2;
        while (files[finalPath]) {
            const dot = safePath.lastIndexOf('.');
            const stem = dot > 0 ? safePath.slice(0, dot) : safePath;
            const ext = dot > 0 ? safePath.slice(dot) : '';
            finalPath = `${stem} (${i++})${ext}`;
        }
        files[finalPath] = makeFile(finalPath, bytes, {source: source || 'user', assetPath: finalPath});
        this.revokePreview();
        this.setState({
            files,
            selectedPath: finalPath,
            dirty: true,
            draftPath: null,
            draftText: null,
            syntaxError: null,
            addMenuOpen: false,
            newFileName: ''
        }, () => requestAnimationFrame(this.syncScroll));
    }

    handleImportFiles (e) {
        const list = Array.from(e.target.files || []);
        if (!list.length) return;
        Promise.all(list.map(f => f.arrayBuffer().then(buf => ({
            path: extOf(f.name) === 'js' ? `extensions/${f.name}` : `自定义/${f.name}`,
            bytes: new Uint8Array(buf)
        })))).then(items => {
            const files = Object.assign({}, this.state.files);
            let lastPath = this.state.selectedPath;
            items.forEach(({path, bytes}) => {
                let finalPath = path;
                let i = 2;
                while (files[finalPath]) {
                    const dot = path.lastIndexOf('.');
                    const stem = dot > 0 ? path.slice(0, dot) : path;
                    const ext = dot > 0 ? path.slice(dot) : '';
                    finalPath = `${stem} (${i++})${ext}`;
                }
                files[finalPath] = makeFile(finalPath, bytes, {source: 'user', assetPath: finalPath});
                lastPath = finalPath;
            });
            this.revokePreview();
            this.setState({
                files,
                selectedPath: lastPath,
                dirty: true,
                draftPath: null,
                draftText: null,
                syntaxError: null,
            });
            this.setStatus('ok', `已导入 ${items.length} 个文件`);
        }).catch(err => this.setStatus('err', `导入失败：${err.message || err}`));
        e.target.value = '';
    }

    renderTree (node, search, visiblePaths, depth = 0) {
        const children = node.children.filter(child => {
            if (child.type === 'file') return visiblePaths.has(child.path);
            return this.hasVisibleFile(child, visiblePaths);
        });
        if (!children.length) return null;
        const rowStyle = {paddingLeft: `${0.45 + depth * 0.85}rem`};
        return children.map(child => {
            if (child.type === 'folder') {
                const open = !!search || !!this.state.expanded[child.path];
                return (
                    <div key={child.path} className={styles.treeFolder}>
                        <button
                            className={styles.treeRow}
                            style={rowStyle}
                            onClick={() => this.handleToggleFolder(child.path)}
                            title={child.path}
                        >
                            <span className={styles.caret}>
                                {open ? (
                                    <Down size={12} strokeWidth={6} theme="outline" aria-hidden="true" focusable="false" />
                                ) : (
                                    <Right size={12} strokeWidth={6} theme="outline" aria-hidden="true" focusable="false" />
                                )}
                            </span>
                            <span className={styles.folderGlyph}>
                                {open ? (
                                    <FolderOpen size={14} strokeWidth={6} theme="outline" aria-hidden="true" focusable="false" />
                                ) : (
                                    <Folder size={14} strokeWidth={6} theme="outline" aria-hidden="true" focusable="false" />
                                )}
                            </span>
                            <span className={styles.treeName}>{child.name}</span>
                        </button>
                        {open ? this.renderTree(child, search, visiblePaths, depth + 1) : null}
                    </div>
                );
            }
            const file = child.file;
            const selected = child.path === this.state.selectedPath;
            return (
                <button
                    key={child.path}
                    className={`${styles.treeRow} ${selected ? styles.treeRowSelected : ''}`}
                    style={rowStyle}
                    onClick={() => this.handleSelectFile(child.path)}
                    title={child.path}
                >
                    <span className={styles.caret} />
                    <span className={`${styles.fileGlyph} ${styles[`glyph_${file.ext}`] || ''}`}>
                        {React.createElement(
                            file.ext === 'json' ? FileDoc :
                                file.ext === 'js' ? FileCode :
                                    file.binary ? FileZip : FileText,
                            {size: 14, strokeWidth: 6, theme: 'outline', 'aria-hidden': true, focusable: 'false'}
                        )}
                    </span>
                    <span className={styles.treeName}>{child.name}</span>
                    {(file.source === 'user' || file.source === 'edited') ? (
                        <span className={styles.modifiedDot} title="已修改" />
                    ) : null}
                </button>
            );
        });
    }

    hasVisibleFile (node, visiblePaths) {
        if (node.type === 'file') return visiblePaths.has(node.path);
        return node.children.some(c => this.hasVisibleFile(c, visiblePaths));
    }

    renderEditor (file) {
        if (!file) {
            return <div className={styles.emptyEditor}>从左侧选择一个工程文件</div>;
        }
        if (file.binary) {
            if (IMAGE_MIMES[file.ext]) {
                if (!this.previewUrl) {
                    this.previewUrl = URL.createObjectURL(new Blob([file.bytes], {type: IMAGE_MIMES[file.ext]}));
                }
                return (
                    <div className={styles.binaryView}>
                        <div className={styles.binaryMeta}>
                            {languageOf(file.ext)} · {formatSize(file.size)} · {file.assetPath}
                        </div>
                        <img src={this.previewUrl} alt={file.name} className={styles.imagePreview} />
                    </div>
                );
            }
            return (
                <div className={styles.emptyEditor}>
                    <div>{file.name}</div>
                    <div className={styles.binaryMeta}>{languageOf(file.ext)} · {formatSize(file.size)}（二进制文件，不可直接编辑）</div>
                </div>
            );
        }

        const text = asText(this.getDisplayText(file));
        const lines = text.split('\n');
        let tokens;
        try {
            tokens = highlightText(text, file.ext);
        } catch (err) {
            tokens = [{text, cls: ''}];
        }
        const fontSize = this.state.settings.fontSize;
        const codeStyle = {
            fontSize: `${fontSize}px`,
            lineHeight: `${Math.round(fontSize * 1.55)}px`
        };
        const wrapClass = this.state.settings.wordWrap ? styles.wrapOn : styles.wrapOff;
        const minimapLines = lines.slice(0, 4000);
        const miniRowHeight = `${(100 / Math.max(1, minimapLines.length)).toFixed(4)}%`;

        return (
            <div className={styles.editor} style={codeStyle}>
                <div className={styles.gutter} ref={this.gutterRef}>
                    {lines.map((_, i) => <div key={i} className={styles.lineNo}>{i + 1}</div>)}
                </div>
                <div className={styles.codeArea}>
                    <pre
                        className={`${styles.highlightLayer} ${wrapClass}`}
                        ref={this.highlightRef}
                        aria-hidden="true"
                    >
                        {tokens.map((t, i) => (
                            t.cls ? <span key={i} className={styles[t.cls]}>{t.text}</span> : <React.Fragment key={i}>{t.text}</React.Fragment>
                        ))}
                        {'\n'}
                    </pre>
                    <textarea
                        ref={this.textareaRef}
                        className={`${styles.codeInput} ${wrapClass}`}
                        value={text}
                        onChange={this.handleEdit}
                        onKeyDown={this.handleEditorKeyDown}
                        onScroll={this.syncScroll}
                        spellCheck={false}
                        autoCapitalize="off"
                        autoComplete="off"
                        autoCorrect="off"
                        wrap={this.state.settings.wordWrap ? 'soft' : 'off'}
                    />
                </div>
                <div className={styles.minimap}>
                    <div
                        className={styles.minimapTrack}
                        ref={this.minimapTrackRef}
                        onPointerDown={this.handleMinimapPointerDown}
                        onPointerMove={this.handleMinimapPointerMove}
                        onPointerUp={this.handleMinimapPointerUp}
                        onPointerCancel={this.handleMinimapPointerUp}
                        title="拖动灰色显示区，直接移动代码"
                    >
                        <div className={styles.minimapRows} aria-hidden="true">
                            {minimapLines.map((line, i) => {
                                const trimmed = line.trim();
                                const kind = !trimmed ? '' : trimmed.startsWith('//') ? 'mComment' :
                                    trimmed.startsWith('"') ? 'mKey' : /^[{}\[\]]/.test(trimmed) ? 'mPunct' : 'mCode';
                                const width = Math.min(100, Math.max(trimmed ? 8 : 0, trimmed.length * 1.4));
                                return (
                                    <div key={i} className={styles.minimapRow} style={{height: miniRowHeight}}>
                                        <span
                                            className={kind ? styles[kind] : undefined}
                                            style={{width: `${width}%`}}
                                        />
                                    </div>
                                );
                            })}
                        </div>
                        <div className={styles.minimapViewport} ref={this.minimapViewportRef} />
                    </div>
                </div>
            </div>
        );
    }

    render () {
        if (this.state.renderError) {
            return (
                <div className={styles.root}>
                    <div className={styles.emptyEditor}>
                        <div>工程文件面板已隔离异常：{this.state.renderError}</div>
                        <button
                            className={styles.bottomButton}
                            onClick={() => {
                                this.setState({
                                    renderError: null,
                                    draftPath: null,
                                    draftText: null,
                                    syntaxError: null,
                                                    });
                                this.loadFromVM();
                            }}
                        >重新读取当前作品</button>
                    </div>
                </div>
            );
        }
        const {files, selectedPath, search, settings, status, busy} = this.state;
        const allPaths = Object.keys(files);
        const query = search.trim().toLowerCase();
        const visiblePaths = new Set(query ? allPaths.filter(p => p.toLowerCase().indexOf(query) !== -1) : allPaths);
        const tree = buildTree(files);
        const file = files[selectedPath];
        const saved = this.state.settings;

        return (
            <div className={styles.root}>
                <div className={styles.topBar}>
                    <div className={styles.topTitle}>工程文件</div>
                    {this.props.projectTitle ? (
                        <div className={styles.topProject} title={`当前作品：${this.props.projectTitle}`}>
                            {this.props.projectTitle}
                        </div>
                    ) : null}
                    {this.state.dirty ? <span className={styles.dirtyBadge}>未应用</span> : null}
                    <div className={styles.topCount}>共 {allPaths.length} 个文件</div>
                </div>
                <div className={styles.workspace}>
                    <div className={styles.sidebar}>
                        <div className={styles.searchRow}>
                            <input
                                className={styles.searchInput}
                                placeholder="搜索文件..."
                                value={search}
                                onChange={e => this.setState({search: e.target.value})}
                            />
                            <button
                                className={styles.addButton}
                                title="新建或导入工程文件"
                                onClick={() => this.setState(prev => ({
                                    addMenuOpen: !prev.addMenuOpen,
                                    settingsOpen: false
                                }))}
                            >+</button>
                            {this.state.addMenuOpen ? (
                                <div className={styles.popover}>
                                    <div className={styles.popoverTitle}>新建文件</div>
                                    <input
                                        className={styles.popoverInput}
                                        placeholder="文件名，如 myExt.js"
                                        value={this.state.newFileName}
                                        onChange={e => this.setState({newFileName: e.target.value})}
                                        onKeyDown={e => {
                                            if (e.key === 'Enter' && this.state.newFileName.trim()) {
                                                const name = this.state.newFileName.trim();
                                                this.handleAddUserFile(
                                                    extOf(name) === 'js' && name.indexOf('/') === -1 ? `extensions/${name}` : name,
                                                    extOf(name) === 'js' ? EXTENSION_TEMPLATE : ''
                                                );
                                            }
                                        }}
                                    />
                                    <button
                                        className={styles.popoverItem}
                                        onClick={() => this.handleAddUserFile(
                                            'extensions/myExt.js',
                                            EXTENSION_TEMPLATE
                                        )}
                                    >新建扩展 JS 代码</button>
                                    <button
                                        className={styles.popoverItem}
                                        onClick={() => this.importInputRef.current && this.importInputRef.current.click()}
                                    >导入本地文件...</button>
                                </div>
                            ) : null}
                        </div>
                        <div className={styles.fileCount}>
                            {visiblePaths.size} / {allPaths.length} 个文件
                        </div>
                        <div className={styles.tree}>
                            {this.renderTree(tree, query, visiblePaths)}
                        </div>
                        <input
                            ref={this.importInputRef}
                            type="file"
                            multiple
                            style={{display: 'none'}}
                            onChange={this.handleImportFiles}
                        />
                    </div>

                    <div className={styles.editorPane}>
                        <div className={styles.editorHeader}>
                            <div className={styles.fileName}>{file ? file.name : '未选择文件'}</div>
                            {this.state.syntaxError ? (
                                <span className={styles.errorBadge} title={this.state.syntaxError}>语法错误，未生效</span>
                            ) : this.hasDraft() ? (
                                <span className={styles.draftBadge}>按 Enter 生效</span>
                            ) : null}
                            <div className={styles.editorActions}>
                                <button
                                    className={styles.actionButton}
                                    onClick={this.handleFormat}
                                    disabled={!file || file.binary || file.ext !== 'json'}
                                >格式化</button>
                                <button
                                    className={styles.actionButton}
                                    onClick={this.handleCopy}
                                    disabled={!file || file.binary}
                                >复制</button>
                                <button
                                    className={styles.actionButton}
                                    onClick={this.handleClear}
                                    disabled={!file || file.binary}
                                >清空</button>
                                <span className={styles.langBadge}>
                                    {file ? languageOf(file.ext) : '文件'} ({formatSize(file ? file.size : 0)})
                                </span>
                            </div>
                        </div>
                        {this.renderEditor(file)}
                        {status ? (
                            <div className={`${styles.toast} ${styles[`toast_${status.type}`]}`}>
                                {status.message}
                            </div>
                        ) : null}
                    </div>
                </div>

                <div className={styles.bottomBar}>
                    <div className={styles.bottomLeft}>
                        <button className={styles.bottomButton} onClick={this.handleRefresh} disabled={busy}>刷新</button>
                        <button
                            className={`${styles.bottomButton} ${styles.primaryButton}`}
                            onClick={this.handleApply}
                            disabled={busy}
                        >应用到作品</button>
                        <button className={styles.bottomButton} onClick={this.handleDownload} disabled={busy}>下载项目</button>
                        <button className={styles.bottomButton} onClick={this.props.onClose}>关闭</button>
                    </div>
                    <div className={styles.settingsWrap}>
                        <button
                            className={styles.settingsButton}
                            title="编辑器设置"
                            onClick={() => this.setState(prev => ({
                                settingsOpen: !prev.settingsOpen,
                                addMenuOpen: false
                            }))}
                        >
                            <Setting size={16} strokeWidth={6} theme="outline" aria-hidden="true" focusable="false" />
                        </button>
                        {this.state.settingsOpen ? (
                            <div className={styles.settingsPopover}>
                                <div className={styles.popoverTitle}>编辑器设置</div>
                                <label className={styles.settingRow}>
                                    <span>字号</span>
                                    <span className={styles.stepper}>
                                        <button onClick={() => this.saveSettings({
                                            fontSize: Math.max(10, saved.fontSize - 1)
                                        })}>-</button>
                                        <b>{saved.fontSize}px</b>
                                        <button onClick={() => this.saveSettings({
                                            fontSize: Math.min(24, saved.fontSize + 1)
                                        })}>+</button>
                                    </span>
                                </label>
                                <label className={styles.settingRow}>
                                    <span>自动换行</span>
                                    <input
                                        type="checkbox"
                                        checked={saved.wordWrap}
                                        onChange={e => this.saveSettings({wordWrap: e.target.checked})}
                                    />
                                </label>
                                <label className={styles.settingRow}>
                                    <span>应用时格式化 JSON</span>
                                    <input
                                        type="checkbox"
                                        checked={saved.formatOnApply}
                                        onChange={e => this.saveSettings({formatOnApply: e.target.checked})}
                                    />
                                </label>
                                <div className={styles.settingHint}>
                                    新建或导入的 .js 文件会自动注册为作品扩展，点击「应用到作品」即可加载。
                                </div>
                            </div>
                        ) : null}
                    </div>
                </div>
            </div>
        );
    }
}

AstoProjectExplorer.propTypes = {
    vm: PropTypes.object,
    active: PropTypes.bool,
    projectTitle: PropTypes.string,
    onClose: PropTypes.func
};
