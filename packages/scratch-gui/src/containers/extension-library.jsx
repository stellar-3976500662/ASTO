import bindAll from 'lodash.bindall';
import PropTypes from 'prop-types';
import React from 'react';
import VM from 'scratch-vm';
import {defineMessages, injectIntl, intlShape} from 'react-intl';
import log from '../lib/log';
import {can as collabCan, isCollabActive} from '../lib/asto-collab-bridge';

import extensionLibraryContent, {
    galleryError,
    galleryLoading,
    galleryMore
} from '../lib/libraries/extensions/index.jsx';
import astoExtensions from '../lib/libraries/extensions/asto.js';
import extensionTags from '../lib/libraries/tw-extension-tags';

import LibraryComponent from '../components/library/library.jsx';
import extensionIcon from '../components/action-menu/icon--sprite.svg';

const messages = defineMessages({
    extensionTitle: {
        defaultMessage: 'Choose an Extension',
        description: 'Heading for the extension library',
        id: 'gui.extensionLibrary.chooseAnExtension'
    }
});

// ASTO: 个人拓展库上传卡片。点击后触发文件选择，加载用户自己的拓展脚本。
const PERSONAL_UPLOAD_ID = 'personal_upload';
const PERSONAL_STORAGE_KEY = 'asto:personal-extensions';
// ASTO 内置拓展的真实注册 id。个人拓展一旦用了同名 id，VM 会按 id 判重，
// 把内置拓展误判成「已加载」，分类就会串到个人拓展那边。这里做硬隔离。
const ASTO_BUILTIN_IDS = new Set(astoExtensions.map(e => e.realExtensionId).filter(Boolean));
// 只比 id 不够：老数据里的 realId 可能是内部 id、或者根本没存 realId，
// 还会按名字漏网。名字 + 代码里的 id 字面量一起查，才算真正拦住。
const ASTO_BUILTIN_NAMES = new Set(astoExtensions.map(e => String(e.name || '').trim()).filter(Boolean));
const BUILTIN_ID_LIST = Array.from(ASTO_BUILTIN_IDS);

const isBuiltinPersonalEntry = (entry, realId) => {
    if (!entry) return false;
    if (realId && ASTO_BUILTIN_IDS.has(realId)) return true;
    const name = String(entry.name || '').trim();
    if (name && ASTO_BUILTIN_NAMES.has(name)) return true;
    const code = String(entry.code || '');
    if (!code) return false;
    return BUILTIN_ID_LIST.some(id =>
        code.indexOf("'" + id + "'") >= 0 || code.indexOf('"' + id + '"') >= 0
    );
};
const personalUploadCard = {
    name: '上传拓展',
    extensionId: PERSONAL_UPLOAD_ID,
    iconURL: 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHBhdGggZmlsbD0iI2ZmZiIgZD0iTTkgMTZoNnYtMmgtNnYybTAtOGgydjRoLTJ2LThtLTcgMTJoMTRjMS4xIDAgMi0uOSAyLTJWNmMyLTEuMS0uOS0yLTItMkgxMmw0IDRoNnYySDh2LTJtMCA4aDh2LTJIOHYyWiIvPjwvc3ZnPg==',
    description: '选择本地 .js 拓展文件（可同时选择一张图片作为封面），加载到你自己的拓展库（保存在本机）',
    tags: ['personal'],
    featured: true
};

// ASTO: 从拓展脚本元信息中提取真实 id / 名称 / 描述 / 封面，供个人拓展库使用。
// 关键：VM 按 getInfo().id 注册扩展并决定分类，上传后必须选中这个真实 id，
// 否则积木区不会显示该拓展（之前用假的 personal-xxx id，导致"上传后不显示"）。
const extractExtensionMeta = (code, fileName) => {
    let name = fileName.replace(/\.js$/i, '');
    let realId = null;
    let iconURL = null;
    let color = '#FF9800';
    let description = null;
    const nm = code.match(/\/\/\s*@?name:\s*(.+)/i);
    if (nm) name = nm[1].trim();
    const dm = code.match(/\/\/\s*@?description:\s*(.+)/i);
    if (dm) description = dm[1].trim();
    const im = code.match(/\/\/\s*@?iconURL:\s*(.+)/i);
    if (im) iconURL = im[1].trim();
    let m = code.match(/id\s*:\s*['"]([A-Za-z0-9_]+)['"]/);
    if (!m) m = code.match(/(?:const|let|var)\s+EXT_ID\s*=\s*['"]([A-Za-z0-9_]+)['"]/);
    if (m) realId = m[1];
    if (!realId) realId = 'personal_' + name.replace(/[^\w]/g, '_');
    return {name, realId, iconURL, color, description};
};

// ASTO: 个人拓展默认矢量封面（用户未提供封面图时使用）
const makeCoverDataURL = (name, color) => {
    const ch = (name || '拓').trim().charAt(0) || '拓';
    const safe = str => String(str).replace(/[<>&"']/g, c => ({
        '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;'
    })[c]);
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="180" viewBox="0 0 240 180">' +
        '<rect width="240" height="180" rx="18" fill="' + (color || '#FF9800') + '"/>' +
        '<text x="120" y="112" font-size="78" font-family="sans-serif" font-weight="700" fill="#fff" text-anchor="middle">' + safe(ch) + '</text>' +
        '<text x="120" y="150" font-size="16" font-family="sans-serif" fill="#fff" opacity="0.85" text-anchor="middle">' + safe(String(name).slice(0, 12)) + '</text></svg>';
    return 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(svg)));
};

// ASTO: 封面图压缩到 240x180 JPEG，避免 localStorage 超限
const resizeCover = dataURL => new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
        try {
            const canvas = document.createElement('canvas');
            canvas.width = 240;
            canvas.height = 180;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0, 240, 180);
            resolve(canvas.toDataURL('image/jpeg', 0.82));
        } catch (e) {
            resolve(dataURL);
        }
    };
    img.onerror = () => resolve(dataURL);
    img.src = dataURL;
});

const readFileAsText = file => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file, 'utf-8');
});

const readFileAsDataURL = file => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
});

const toLibraryItem = extension => {
    if (typeof extension === 'object') {
        return ({
            rawURL: extension.iconURL || extensionIcon,
            ...extension
        });
    }
    return extension;
};

const translateGalleryItem = (extension, locale) => ({
    ...extension,
    name: extension.nameTranslations[locale] || extension.name,
    description: extension.descriptionTranslations[locale] || extension.description
});

let cachedGallery = null;

const fetchLibrary = async () => {
    const res = await fetch('https://extensions.turbowarp.org/generated-metadata/extensions-v0.json');
    if (!res.ok) {
        throw new Error(`HTTP status ${res.status}`);
    }
    const data = await res.json();
    return data.extensions.map(extension => ({
        name: extension.name,
        nameTranslations: extension.nameTranslations || {},
        description: extension.description,
        descriptionTranslations: extension.descriptionTranslations || {},
        extensionId: extension.id,
        extensionURL: `https://extensions.turbowarp.org/${extension.slug}.js`,
        iconURL: `https://extensions.turbowarp.org/${extension.image || 'images/unknown.svg'}`,
        tags: ['tw'],
        credits: [
            ...(extension.original || []),
            ...(extension.by || [])
        ].map(credit => {
            if (credit.link) {
                return (
                    <a
                        href={credit.link}
                        target="_blank"
                        rel="noreferrer"
                        key={credit.name}
                    >
                        {credit.name}
                    </a>
                );
            }
            return credit.name;
        }),
        docsURI: extension.docs ? `https://extensions.turbowarp.org/${extension.slug}` : null,
        samples: extension.samples ? extension.samples.map(sample => ({
            href: `${process.env.ROOT}editor?project_url=https://extensions.turbowarp.org/samples/${encodeURIComponent(sample)}.sb3`,
            text: sample
        })) : null,
        incompatibleWithScratch: !extension.scratchCompatible,
        featured: true
    }));
};

class ExtensionLibrary extends React.PureComponent {
    constructor (props) {
        super(props);
        bindAll(this, [
            'handleItemSelect',
            'handlePersonalFile',
            'loadPersonalExtensions'
        ]);
        this.state = {
            gallery: cachedGallery,
            galleryError: null,
            galleryTimedOut: false,
            personal: []
        };
        this.fileInputRef = React.createRef();
    }
    componentDidMount () {
        this.loadPersonalExtensions();
        if (!this.state.gallery) {
            const timeout = setTimeout(() => {
                this.setState({
                    galleryTimedOut: true
                });
            }, 750);

            fetchLibrary()
                .then(gallery => {
                    cachedGallery = gallery;
                    this.setState({
                        gallery
                    });
                    clearTimeout(timeout);
                })
                .catch(error => {
                    log.error(error);
                    this.setState({
                        galleryError: error
                    });
                    clearTimeout(timeout);
                });
        }
    }
    /** 从 localStorage 恢复个人拓展：把代码转成 blob URL 供 VM 加载 */
    loadPersonalExtensions () {
        let saved = [];
        try {
            saved = JSON.parse(localStorage.getItem(PERSONAL_STORAGE_KEY) || '[]');
        } catch (e) {
            saved = [];
        }
        const cleaned = saved.filter(entry => {
            let realId = entry.realId;
            if (!realId && entry.code) {
                realId = extractExtensionMeta(entry.code, entry.name + '.js').realId;
            }
            // 历史脏数据：曾把 ASTO 内置拓展存进个人库，恢复时直接剔除，
            // 避免它出现在「个人拓展库」标签下，也避免 id 冲突串门。
            // id、名字、代码字面量三重比对，老数据没有 realId 也拦得住。
            return !isBuiltinPersonalEntry(entry, realId);
        });
        // 把清理结果写回存储，脏数据只清一次，之后不再反复过滤。
        if (cleaned.length !== saved.length) {
            try {
                localStorage.setItem(PERSONAL_STORAGE_KEY, JSON.stringify(cleaned));
            } catch (e) {
                // 存储不可用时忽略，本次会话内仍按清理后的列表展示
            }
        }
        const personal = cleaned.map((entry, index) => {
            const blob = new Blob([entry.code], {type: 'text/javascript'});
            // 兼容旧格式：没有 realId 时从代码里解析真实 id
            let realId = entry.realId;
            if (!realId && entry.code) {
                realId = extractExtensionMeta(entry.code, entry.name + '.js').realId;
            }
            return {
                name: entry.name,
                extensionId: entry.id,
                realExtensionId: realId,
                extensionURL: URL.createObjectURL(blob),
                description: entry.description || ('个人拓展 · ' + entry.name),
                iconURL: entry.cover || makeCoverDataURL(entry.name, entry.color),
                color1: entry.color || '#FF9800',
                tags: ['personal'],
                featured: true
            };
        });
        this.setState({personal});
    }

    /** 用户选择本地文件：.js 拓展 + 可选封面图，保存到 localStorage 并立即加载 */
    async handlePersonalFile (e) {
        const files = Array.from((e.target && e.target.files) || []);
        e.target.value = '';
        if (!files.length) return;
        // ASTO: 协作成员端禁止上传/加载个人拓展
        if (isCollabActive() && !collabCan('loadExtension')) {
            // eslint-disable-next-line no-alert
            alert('当前房间权限不允许加载拓展');
            return;
        }
        const jsFile = files.find(f => /\.js$/i.test(f.name));
        const coverFile = files.find(f => /^image\//i.test(f.type));
        if (!jsFile) {
            // eslint-disable-next-line no-alert
            alert('请选择一个 .js 拓展文件');
            return;
        }
        try {
            const code = await readFileAsText(jsFile);
            const meta = extractExtensionMeta(code, jsFile.name);
            // ASTO 内置拓展不许再进个人库：同名 id 会让 VM 判重，
            // 点内置卡片时反而选中个人拓展的分类。
            if (isBuiltinPersonalEntry({name: meta.name, code}, meta.realId)) {
                // eslint-disable-next-line no-alert
                alert('「' + meta.name + '」是 ASTO 内置拓展，已收录在「ASTO」标签下，无需上传到个人拓展库。');
                return;
            }
            let cover = null;
            if (coverFile) {
                const raw = await readFileAsDataURL(coverFile);
                cover = await resizeCover(raw);
            }
            const id = 'personal-' + Date.now().toString(36);
            let saved = [];
            try {
                saved = JSON.parse(localStorage.getItem(PERSONAL_STORAGE_KEY) || '[]');
            } catch (err) {
                saved = [];
            }
            saved.push({
                id,
                name: meta.name,
                realId: meta.realId,
                code,
                cover,
                color: meta.color,
                description: meta.description
            });
            try {
                localStorage.setItem(PERSONAL_STORAGE_KEY, JSON.stringify(saved));
            } catch (err) {
                // 存储超限：仍可加载本次会话
            }
            this.loadPersonalExtensions();
            // 立即加载刚上传的拓展。关键：加载后选中脚本的真实 id（meta.realId），
            // 而不是假的 personal-xxx，否则积木区不会出现该拓展分类。
            const blob = new Blob([code], {type: 'text/javascript'});
            const url = URL.createObjectURL(blob);
            await this.props.vm.extensionManager.loadExtensionURL(url);
            this.props.onCategorySelected(meta.realId);
        } catch (err) {
            log.error(err);
            // eslint-disable-next-line no-alert
            alert('个人拓展加载失败：' + (err && err.message ? err.message : err));
        }
    }

    handleItemSelect (item) {
        if (item.href) {
            return;
        }

        // ASTO: 协作成员端权限拦截 —— 无「加载拓展」权限时禁止加载
        if (isCollabActive() && !collabCan('loadExtension')) {
            // eslint-disable-next-line no-alert
            alert('当前房间权限不允许加载拓展');
            return;
        }

        const extensionId = item.extensionId;

        if (extensionId === PERSONAL_UPLOAD_ID) {
            if (this.fileInputRef.current) this.fileInputRef.current.click();
            return;
        }

        // ASTO: 内置 ST 拓展与个人拓展用真实 id 加载，加载后选中它的真实扩展分类。
        // 若该 id 已加载（VM 按 getInfo().id 判重），直接选中分类，避免重复加载 blob URL。
        if (item.realExtensionId) {
            if (!item.disabled) {
                const manager = this.props.vm.extensionManager;
                const isAstoBuiltin = ASTO_BUILTIN_IDS.has(item.realExtensionId) ||
                    (item.tags && item.tags.indexOf('asto') >= 0);
                const idLoaded = manager.isExtensionLoaded(item.realExtensionId);
                const urlLoaded = typeof manager.isExtensionURLLoaded === 'function' &&
                    manager.isExtensionURLLoaded(item.extensionURL);
                // 同 id 被别的拓展（多为个人库残留）占着时不要静默选中，
                // 否则点 ASTO 内置卡片会跳到个人拓展的分类里。
                if (isAstoBuiltin && idLoaded && !urlLoaded) {
                    // eslint-disable-next-line no-alert
                    alert('拓展 id「' + item.realExtensionId + '」被另一个拓展占用，请在个人拓展库中删除同名拓展后重试。');
                    return;
                }
                if (idLoaded) {
                    this.props.onCategorySelected(item.realExtensionId);
                } else {
                    manager.loadExtensionURL(item.extensionURL)
                        .then(() => this.props.onCategorySelected(item.realExtensionId))
                        .catch(err => {
                            log.error(err);
                            // eslint-disable-next-line no-alert
                            alert(err);
                        });
                }
            }
            return;
        }

        if (extensionId === 'custom_extension') {
            this.props.onOpenCustomExtensionModal();
            return;
        }

        if (extensionId === 'procedures_enable_return') {
            this.props.onEnableProcedureReturns();
            this.props.onCategorySelected('myBlocks');
            return;
        }

        const url = item.extensionURL ? item.extensionURL : extensionId;
        if (!item.disabled) {
            if (this.props.vm.extensionManager.isExtensionLoaded(extensionId)) {
                this.props.onCategorySelected(extensionId);
            } else {
                this.props.vm.extensionManager.loadExtensionURL(url)
                    .then(() => {
                        this.props.onCategorySelected(extensionId);
                    })
                    .catch(err => {
                        log.error(err);
                        // eslint-disable-next-line no-alert
                        alert(err);
                    });
            }
        }
    }
    render () {
        let library = null;
        if (this.state.gallery || this.state.galleryError || this.state.galleryTimedOut) {
            library = extensionLibraryContent.map(toLibraryItem);
            library.push('---');
            // ASTO: 内置 ST 拓展（local，无跨域）
            library.push(...astoExtensions.map(toLibraryItem));
            library.push('---');
            // ASTO: 个人拓展库（用户上传，默认只有上传卡片）
            library.push(toLibraryItem(personalUploadCard));
            library.push(...this.state.personal.map(toLibraryItem));
            library.push('---');
            if (this.state.gallery) {
                library.push(toLibraryItem(galleryMore));
                const locale = this.props.intl.locale;
                library.push(
                    ...this.state.gallery
                        .filter(i => i.extensionId !== 'faceSensing')
                        .map(i => translateGalleryItem(i, locale))
                        .map(toLibraryItem)
                );
            } else if (this.state.galleryError) {
                library.push(toLibraryItem(galleryError));
            } else {
                library.push(toLibraryItem(galleryLoading));
            }
        }

        return (
            <div style={{display: 'flex', flex: 1, minHeight: 0, flexDirection: 'column'}}>
            <input
                ref={this.fileInputRef}
                type="file"
                accept=".js,text/javascript,application/javascript,image/*"
                multiple
                onChange={this.handlePersonalFile}
                style={{display: 'none'}}
            />
            <LibraryComponent
                data={library}
                filterable
                persistableKey="extensionId"
                id="extensionLibrary"
                tags={extensionTags}
                title={this.props.intl.formatMessage(messages.extensionTitle)}
                visible={this.props.visible}
                onItemSelected={this.handleItemSelect}
                onRequestClose={this.props.onRequestClose}
            />
            </div>
        );
    }
}

ExtensionLibrary.propTypes = {
    intl: intlShape.isRequired,
    onCategorySelected: PropTypes.func,
    onEnableProcedureReturns: PropTypes.func,
    onOpenCustomExtensionModal: PropTypes.func,
    onRequestClose: PropTypes.func,
    visible: PropTypes.bool,
    vm: PropTypes.instanceOf(VM).isRequired // eslint-disable-line react/no-unused-prop-types
};

export default injectIntl(ExtensionLibrary);
