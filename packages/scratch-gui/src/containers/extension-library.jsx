import bindAll from 'lodash.bindall';
import PropTypes from 'prop-types';
import React from 'react';
import VM from 'scratch-vm';
import {injectIntl, intlShape} from 'react-intl';
import log from '../lib/log';

import extensionLibraryContent from '../lib/libraries/extensions/index.jsx';
import Modal from './modal.jsx';
import AstoExtensionHub from '../components/asto-extension-hub/asto-extension-hub.jsx';

const MY_EXTENSIONS_KEY = 'asto:my-extensions';
const FAVORITES_KEY = 'asto:extension-favorites';

const readList = key => {
    try {
        const parsed = JSON.parse(localStorage.getItem(key) || '[]');
        return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
        return [];
    }
};

const writeList = (key, list) => {
    try {
        localStorage.setItem(key, JSON.stringify(list));
    } catch (e) { /* 隐私模式忽略 */ }
};

const textOf = (node, intl) => {
    if (typeof node === 'string') return node;
    if (node && node.props) {
        const {id, defaultMessage, values} = node.props;
        try {
            return intl.formatMessage({id, defaultMessage}, values);
        } catch (e) {
            return defaultMessage || '';
        }
    }
    return '';
};

/* ASTO: 接入多个 Scratch 系编辑器的公开扩展库，每个编辑器独立分区 */
const SOURCES = {
    tw: {source: 'TurboWarp', color: '#FF8C1A', group: 'turboWarp'},
    lab: {source: 'Scratch Lab', color: '#4C97FF', group: 'scratch'},
    engine02: {source: '02Engine', color: '#00B8D9', group: 'engine02'},
    penguin: {source: 'PenguinMod', color: '#51D3F4', group: 'penguin'},
    astra: {source: 'Astra', color: '#9B6BFF', group: 'astra'},
    mist: {source: 'Mist', color: '#F06595', group: 'mist'},
    shark: {source: 'SharkPool', color: '#37B24D', group: 'shark'}
};

const GALLERY_URLS = {
    tw: 'https://extensions.turbowarp.org/generated-metadata/extensions-v0.json',
    engine02: 'https://extensions.02engine.02studio.xyz/extensions.json',
    astra: 'https://editors.astras.top/extensions/generated-metadata/extensions-v0.json',
    mist: 'https://mistiumextensions.02studio.xyz/generated-metadata/extensions-v0.json',
    shark: 'https://sharkpoolextensions.02studio.xyz/Gallery%20Files/Extension-Keys.json',
    penguin: 'https://fastly.jsdelivr.net/gh/PuzzlingGGG/pm-exts@main/src/lib/extensions.js'
};

const translateFields = (extension, locale) => {
    const lang = String(locale || '').toLowerCase();
    const short = lang.split('-')[0];
    const pick = (translations, fallback) =>
        (translations && (translations[lang] || translations[short])) || fallback;
    return {
        name: pick(extension.nameTranslations, extension.name),
        description: pick(extension.descriptionTranslations, extension.description)
    };
};

const safeFetch = async (url, parser, fallback) => {
    try {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP status ${res.status}`);
        return parser(await res.text());
    } catch (error) {
        log.error(`Failed to load extension gallery ${url}:`, error);
        return fallback;
    }
};

/** PenguinMod 清单是 ES module 形式的 JS 对象字面量，容错清洗后按 JSON 解析 */
const parsePenguinModModule = text => {
    const cleaned = String(text || '')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '')
        .replace(/^\s*export\s+default\s*/m, '')
        .replace(/([{,]\s*)([A-Za-z_$][\w$]*)\s*:/g, '$1"$2":')
        .replace(/,\s*([}\]])/g, '$1')
        .replace(/;\s*$/, '');
    const arr = JSON.parse(cleaned);
    return Array.isArray(arr) ? arr : [];
};

const normalize = (list, meta, mapper) => (Array.isArray(list) ? list : [])
    .map(item => {
        const mapped = mapper(item);
        if (!mapped || !mapped.extensionId || !mapped.extensionURL) return null;
        return {
            ...mapped,
            id: mapped.extensionId,
            source: mapped.source || meta.source,
            sourceColor: mapped.sourceColor || meta.color,
            group: mapped.group || meta.group
        };
    })
    .filter(Boolean);

let cachedGallery = null;

const fetchLibrary = async locale => {
    const [tw, engine02, penguin, astra, mist, shark] = await Promise.all([
        safeFetch(GALLERY_URLS.tw, text => JSON.parse(text).extensions || [], []),
        safeFetch(GALLERY_URLS.engine02, text => JSON.parse(text).extensions || [], []),
        safeFetch(GALLERY_URLS.penguin, parsePenguinModModule, []),
        safeFetch(GALLERY_URLS.astra, text => JSON.parse(text).extensions || [], []),
        safeFetch(GALLERY_URLS.mist, text => JSON.parse(text).extensions || [], []),
        safeFetch(GALLERY_URLS.shark, text => JSON.parse(text).extensions || {}, {})
    ]);

    const twItems = normalize(tw, SOURCES.tw, raw => {
        const info = translateFields(raw, locale);
        // Scratch Lab 官方实验扩展归到 Scratch 分类
        const isLab = String(raw.slug || '').indexOf('lab/') === 0;
        const meta = isLab ? SOURCES.lab : SOURCES.tw;
        return {
            ...info,
            extensionId: raw.id,
            extensionURL: `https://extensions.turbowarp.org/${raw.slug}.js`,
            iconURL: `https://extensions.turbowarp.org/${raw.image || 'images/unknown.svg'}`,
            source: meta.source,
            sourceColor: meta.color,
            group: meta.group
        };
    });

    const engineItems = normalize(engine02, SOURCES.engine02, raw => {
        const info = translateFields(raw, locale);
        return {
            ...info,
            extensionId: raw.id,
            extensionURL: `https://extensions.02engine.02studio.xyz/extension/${raw.slug}.js`,
            iconURL: `https://extensions.02engine.02studio.xyz/image/${raw.image || 'images/unknown.svg'}`
        };
    });

    const penguinItems = normalize(penguin, SOURCES.penguin, raw => ({
        name: raw.name,
        description: raw.description,
        extensionId: raw.name,
        extensionURL: `https://extensions.penguinmod.com/extensions/${raw.code}`,
        iconURL: `https://extensions.penguinmod.com/images/${raw.banner || 'images/unknown.svg'}`
    }));

    const astraItems = normalize(astra, SOURCES.astra, raw => {
        const info = translateFields(raw, locale);
        return {
            ...info,
            extensionId: raw.id,
            extensionURL: `https://editors.astras.top/extensions/${raw.slug}.js`,
            iconURL: raw.image ?
                `https://editors.astras.top/extensions/${raw.image}` :
                'https://extensions.turbowarp.org/images/unknown.svg'
        };
    });

    const mistItems = normalize(mist, SOURCES.mist, raw => {
        const info = translateFields(raw, locale);
        return {
            ...info,
            extensionId: raw.id,
            extensionURL: `https://mistiumextensions.02studio.xyz/featured/${encodeURIComponent(raw.filename || raw.name + '.js')}`,
            iconURL: `https://mistiumextensions.02studio.xyz/${raw.image || 'images/unknown.svg'}`
        };
    });

    const sharkItems = normalize(Object.entries(shark).map(([slug, raw]) => ({
        ...raw,
        slug,
        name: slug,
        id: slug
    })), SOURCES.shark, raw => ({
        name: raw.name,
        description: raw.desc,
        extensionId: raw.id,
        extensionURL: `https://sharkpoolextensions.02studio.xyz/extension-code/${raw.url}`,
        iconURL: `https://sharkpoolextensions.02studio.xyz/extension-thumbs/${raw.banner || 'images/unknown.svg'}`
    }));

    return [
        ...twItems,
        ...engineItems,
        ...penguinItems,
        ...astraItems,
        ...mistItems,
        ...sharkItems
    ];
};

const SKIP_IDS = new Set([
    'custom_extension', 'procedures_enable_return', 'galleryMore', 'galleryError', 'galleryLoading', 'tw', 'gallery'
]);

/** 把官方扩展与各在线库归一化成扩展库卡片数据 */
const buildExtensions = (intl, gallery) => {
    const result = [];
    const seen = new Set();
    const push = item => {
        if (!item || !item.id || seen.has(item.id)) return;
        seen.add(item.id);
        result.push(item);
    };
    // 1. Scratch 官方内置扩展（首屏顺序与官方库一致）
    extensionLibraryContent.forEach(ext => {
        if (!ext || typeof ext !== 'object' || SKIP_IDS.has(ext.extensionId)) return;
        push({
            id: ext.extensionId,
            extensionId: ext.extensionId,
            name: textOf(ext.name, intl),
            description: textOf(ext.description, intl),
            iconURL: ext.iconURL || null,
            extensionURL: ext.extensionURL || null,
            color: '#4C97FF',
            source: 'Scratch',
            sourceColor: '#4C97FF',
            group: 'scratch',
            builtin: true
        });
    });
    // 2. 各 Scratch 编辑器公开扩展库
    (gallery || []).forEach(ext => push(ext));
    return result;
};

class ExtensionLibrary extends React.PureComponent {
    constructor (props) {
        super(props);
        bindAll(this, [
            'handleInstall',
            'handleRemove',
            'handleToggleFavorite',
            'collectInstalled'
        ]);
        this.state = {
            gallery: cachedGallery,
            loading: !cachedGallery,
            installedIds: [],
            favorites: readList(FAVORITES_KEY)
        };
    }

    componentDidMount () {
        this.setState({installedIds: this.collectInstalled()});
        if (!cachedGallery) {
            fetchLibrary(this.props.intl.locale)
                .then(gallery => {
                    cachedGallery = gallery;
                    this.setState({gallery});
                })
                .catch(error => log.error(error))
                .then(() => this.setState({loading: false}));
        }
    }

    collectInstalled () {
        const saved = readList(MY_EXTENSIONS_KEY);
        const manager = this.props.vm && this.props.vm.extensionManager;
        const loaded = [];
        if (manager && manager._loadedExtensions) {
            manager._loadedExtensions.forEach((serviceName, id) => loaded.push(id));
        }
        return Array.from(new Set([...saved, ...loaded]));
    }

    async handleInstall (ext) {
        const manager = this.props.vm.extensionManager;
        try {
            const builtinId = ext.builtin && manager.isBuiltinExtension(ext.extensionId || ext.id) ?
                (ext.extensionId || ext.id) : null;
            if (builtinId) {
                if (!manager.isExtensionLoaded(builtinId)) {
                    await manager.loadExtensionURL(builtinId);
                }
            } else if (ext.extensionURL) {
                const urlLoaded = typeof manager.isExtensionURLLoaded === 'function' &&
                    manager.isExtensionURLLoaded(ext.extensionURL);
                if (!manager.isExtensionLoaded(ext.id) && !urlLoaded) {
                    await manager.loadExtensionURL(ext.extensionURL);
                }
            } else {
                await manager.loadExtensionURL(ext.id);
            }
            if (this.props.onCategorySelected) this.props.onCategorySelected(ext.id);
            const installed = Array.from(new Set([...this.collectInstalled(), ext.id]));
            writeList(MY_EXTENSIONS_KEY, installed);
            this.setState({installedIds: installed});
        } catch (err) {
            log.error(err);
            // eslint-disable-next-line no-alert
            alert('安装扩展失败：' + (err && err.message ? err.message : err));
        }
    }

    handleRemove (ext) {
        const manager = this.props.vm.extensionManager;
        if (typeof manager.unloadExtension === 'function') {
            manager.unloadExtension(ext.id);
        }
        const installed = this.collectInstalled().filter(id => id !== ext.id);
        writeList(MY_EXTENSIONS_KEY, installed);
        this.setState({installedIds: installed});
    }

    handleToggleFavorite (id) {
        const favorites = this.state.favorites.includes(id) ?
            this.state.favorites.filter(item => item !== id) :
            [...this.state.favorites, id];
        writeList(FAVORITES_KEY, favorites);
        this.setState({favorites});
    }

    render () {
        const {intl} = this.props;
        const extensions = buildExtensions(intl, this.state.gallery);
        return (
            <Modal
                fullScreen
                contentLabel="扩展库"
                id="extensionLibrary"
                onRequestClose={this.props.onRequestClose}
                windowWidth={980}
                windowHeight={720}
            >
                <AstoExtensionHub
                    extensions={extensions}
                    installedIds={this.state.installedIds}
                    favorites={this.state.favorites}
                    loading={this.state.loading}
                    onInstall={this.handleInstall}
                    onRemove={this.handleRemove}
                    onToggleFavorite={this.handleToggleFavorite}
                />
            </Modal>
        );
    }
}

ExtensionLibrary.propTypes = {
    intl: intlShape.isRequired,
    onCategorySelected: PropTypes.func,
    onRequestClose: PropTypes.func,
    visible: PropTypes.bool,
    vm: PropTypes.instanceOf(VM).isRequired // eslint-disable-line react/no-unused-prop-types
};

export default injectIntl(ExtensionLibrary);
