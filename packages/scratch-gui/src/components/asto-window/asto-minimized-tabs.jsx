import React from 'react';
import PropTypes from 'prop-types';

import {
    subscribe,
    restoreMinimized
} from '../../lib/asto-window-registry';
import styles from './asto-minimized-tabs.css';

/**
 * ASTO: 左侧标签栏里「最小化弹窗」的标签按钮列表。
 * 订阅全局注册表，最小化窗口会在这里出现；点击标签恢复对应弹窗。
 * 列表为空时不渲染（分隔线也不显示）。
 */
class AstoMinimizedTabs extends React.Component {
    constructor (props) {
        super(props);
        this.state = {windows: []};
    }

    componentDidMount () {
        this.unsubscribe = subscribe(windows => this.setState({windows}));
    }

    componentWillUnmount () {
        if (this.unsubscribe) this.unsubscribe();
    }

    render () {
        const {windows} = this.state;
        if (!windows.length) return null;
        return (
            <React.Fragment>
                {/* 分隔线：把工作区标签与最小化弹窗标签隔开 */}
                <div className={styles.divider} />
                {windows.map(w => (
                    <button
                        className={styles.minimizedTab}
                        key={w.id}
                        title={`恢复：${w.title}`}
                        onClick={() => restoreMinimized(w.id)}
                    >
                        <span className={styles.tabIcon}>
                            {w.icon || <span className={styles.tabIconFallback}>▢</span>}
                        </span>
                        <span className={styles.tabLabel}>{w.title || '弹窗'}</span>
                    </button>
                ))}
            </React.Fragment>
        );
    }
}

AstoMinimizedTabs.propTypes = {};

export default AstoMinimizedTabs;
