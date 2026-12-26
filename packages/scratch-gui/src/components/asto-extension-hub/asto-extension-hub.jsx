import React from 'react';
import PropTypes from 'prop-types';
import classNames from 'classnames';

import Star from '@icon-park/react/es/icons/Star';
import Search from '@icon-park/react/es/icons/Search';
import ViewGridCard from '@icon-park/react/es/icons/ViewGridCard';
import Sort from '@icon-park/react/es/icons/Sort';

import styles from './asto-extension-hub.css';

const SORT_OPTIONS = [
    {id: 'default', label: '默认顺序'},
    {id: 'name', label: '按名称'},
    {id: 'favorites', label: '收藏优先'}
];

const BASE_NAV = [
    {id: 'all', label: '所有', color: null},
    {id: 'favorites', label: '收藏', color: '#FFB300'}
];

const GROUP_ORDER = ['scratch', 'turboWarp', 'engine02', 'penguin', 'astra', 'mist', 'shark'];

/**
 * ASTO: SKY Mods 风格扩展库。
 * 左侧导航包含「所有 / 收藏」及每个编辑器独立分区，右侧卡片网格；
 * 支持安装/删除、收藏、搜索、排序。
 */
class AstoExtensionHub extends React.Component {
    constructor (props) {
        super(props);
        this.state = {
            query: '',
            category: 'all',
            sort: 'default'
        };
    }

    getNavItems () {
        const groups = new Map();
        this.props.extensions.forEach(ext => {
            if (!ext || !ext.group) return;
            if (!groups.has(ext.group)) {
                groups.set(ext.group, {
                    id: ext.group,
                    label: ext.source || ext.group,
                    color: ext.sourceColor || '#4C97FF'
                });
            }
        });
        const ordered = Array.from(groups.values()).sort((a, b) => {
            const ia = GROUP_ORDER.indexOf(a.id);
            const ib = GROUP_ORDER.indexOf(b.id);
            return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib);
        });
        return [...BASE_NAV, ...ordered];
    }

    getCategoryLabel (category) {
        const found = this.getNavItems().find(c => c.id === category);
        return found ? found.label : '所有';
    }

    getCount (category) {
        const {extensions, favorites} = this.props;
        if (category === 'all') return extensions.length;
        if (category === 'favorites') return extensions.filter(ext => favorites.includes(ext.id)).length;
        return extensions.filter(ext => ext.group === category).length;
    }

    getVisible () {
        const {extensions, favorites} = this.props;
        const {query, category, sort} = this.state;
        const q = String(query || '').trim().toLowerCase();
        let list = extensions.filter(ext => {
            if (category === 'favorites') {
                if (!favorites.includes(ext.id)) return false;
            } else if (category !== 'all' && ext.group !== category) {
                return false;
            }
            if (q) {
                const hay = `${ext.name || ''} ${ext.description || ''} ${ext.source || ''}`.toLowerCase();
                if (hay.indexOf(q) === -1) return false;
            }
            return true;
        });
        if (sort === 'name') {
            list = list.slice().sort((a, b) => String(a.name).localeCompare(String(b.name), 'zh-CN'));
        } else if (sort === 'favorites') {
            list = list.slice().sort((a, b) =>
                (favorites.includes(b.id) ? 1 : 0) - (favorites.includes(a.id) ? 1 : 0));
        }
        return list;
    }

    renderCard (ext, installed, favorite) {
        const first = String(ext.name || '扩').trim().charAt(0) || '扩';
        return (
            <div className={styles.card} key={ext.id}>
                <div
                    className={styles.cover}
                    style={{backgroundColor: ext.color || '#4C97FF'}}
                >
                    {ext.iconURL ? (
                        <img
                            src={ext.iconURL}
                            alt=""
                            draggable={false}
                            onError={e => { e.currentTarget.style.display = 'none'; }}
                        />
                    ) : (
                        <span className={styles.coverFallback}>{first}</span>
                    )}
                    <span
                        className={styles.badge}
                        style={{backgroundColor: ext.sourceColor || '#FF8C1A'}}
                    >
                        {ext.source || 'Scratch'}
                    </span>
                </div>
                <div className={styles.name} title={ext.name}>{ext.name}</div>
                <div className={styles.description}>{ext.description || '暂无描述'}</div>
                <div className={styles.actions}>
                    <button
                        type="button"
                        className={installed ? styles.removeBtn : styles.installBtn}
                        onClick={() => (installed ? this.props.onRemove(ext) : this.props.onInstall(ext))}
                    >
                        {installed ? '删除' : '安装'}
                    </button>
                    <button
                        type="button"
                        className={classNames(styles.starBtn, {[styles.starActive]: favorite})}
                        title={favorite ? '取消收藏' : '收藏'}
                        aria-label={favorite ? '取消收藏' : '收藏'}
                        onClick={() => this.props.onToggleFavorite(ext.id)}
                    >
                        <Star
                            size={16}
                            strokeWidth={6}
                            theme={favorite ? 'filled' : 'outline'}
                            aria-hidden="true"
                            focusable="false"
                        />
                    </button>
                </div>
            </div>
        );
    }

    render () {
        const {installedIds, favorites, loading} = this.props;
        const {query, category, sort} = this.state;
        const visible = this.getVisible();
        const label = this.getCategoryLabel(category);

        return (
            <div className={styles.root}>
                <aside className={styles.sidebar}>
                    <div className={styles.searchBox}>
                        <span className={styles.searchIcon}>
                            <Search size={14} strokeWidth={6} theme="outline" aria-hidden="true" focusable="false" />
                        </span>
                        <input
                            type="text"
                            placeholder="搜索"
                            value={query}
                            onChange={e => this.setState({query: e.target.value})}
                        />
                    </div>
                    <div className={styles.navList}>
                        {BASE_NAV.map(item => (
                            <button
                                type="button"
                                key={item.id}
                                className={classNames(styles.navItem, {
                                    [styles.navActive]: category === item.id
                                })}
                                onClick={() => this.setState({category: item.id})}
                            >
                                {item.color && (
                                    <span className={styles.navDot} style={{backgroundColor: item.color}} />
                                )}
                                <span className={styles.navLabel}>{item.label}</span>
                                <span className={styles.navCount}>{this.getCount(item.id)}</span>
                            </button>
                        ))}
                        <div className={styles.navDivider} />
                        <div className={styles.navSectionTitle}>编辑器分区</div>
                        {this.getNavItems().slice(BASE_NAV.length).map(item => (
                            <button
                                type="button"
                                key={item.id}
                                className={classNames(styles.navItem, {
                                    [styles.navActive]: category === item.id
                                })}
                                onClick={() => this.setState({category: item.id})}
                            >
                                <span className={styles.navDot} style={{backgroundColor: item.color}} />
                                <span className={styles.navLabel}>{item.label}</span>
                                <span className={styles.navCount}>{this.getCount(item.id)}</span>
                            </button>
                        ))}
                    </div>
                </aside>
                <main className={styles.main}>
                    <div className={styles.contentHeader}>
                        <div className={styles.heading}>
                            <span className={styles.gridIcon}>
                                <ViewGridCard size={16} strokeWidth={6} theme="outline" aria-hidden="true" focusable="false" />
                            </span>
                            <span>{label}</span>
                            <span className={styles.count}>{visible.length}</span>
                        </div>
                        <div className={styles.sortWrap}>
                            <span className={styles.sortIcon}>
                                <Sort size={14} strokeWidth={6} theme="outline" aria-hidden="true" focusable="false" />
                            </span>
                            <select
                                value={sort}
                                onChange={e => this.setState({sort: e.target.value})}
                                aria-label="排序方式"
                            >
                                {SORT_OPTIONS.map(option => (
                                    <option key={option.id} value={option.id}>{option.label}</option>
                                ))}
                            </select>
                        </div>
                    </div>
                    <div className={styles.grid}>
                        {visible.map(ext => this.renderCard(
                            ext,
                            installedIds.includes(ext.id),
                            favorites.includes(ext.id)
                        ))}
                        {visible.length === 0 && (
                            <div className={styles.empty}>
                                {loading ? '正在加载在线扩展库…' :
                                    (category === 'favorites' ? '还没有收藏的扩展，点击卡片右下角星标收藏' : '没有找到匹配的扩展')}
                            </div>
                        )}
                    </div>
                </main>
            </div>
        );
    }
}

AstoExtensionHub.propTypes = {
    extensions: PropTypes.array.isRequired,
    installedIds: PropTypes.array.isRequired,
    favorites: PropTypes.array.isRequired,
    loading: PropTypes.bool,
    onInstall: PropTypes.func.isRequired,
    onRemove: PropTypes.func.isRequired,
    onToggleFavorite: PropTypes.func.isRequired
};

export default AstoExtensionHub;
