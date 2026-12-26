import React from 'react';
import PropTypes from 'prop-types';

import styles from './asto-music-box.css';
import {on as busOn} from '../../lib/asto-tools-bus';
import AstoWindow from '../asto-window/asto-window.jsx';

/**
 * ASTO 八音盒：内嵌本地「河映星宇 ReflectStellar」单文件页面，去掉旧版音乐引擎与灵动岛。
 * 仍沿用 music:panel 事件从菜单栏打开，入口与关闭逻辑不变。
 */
const MUSIC_SITE = './reflect-stellar.html';

const DiscIcon = ({size}) => (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="10.5" cy="12.5" r="6.5" />
        <circle cx="10.5" cy="12.5" r="1.5" />
        <path d="M17 5.5 21 3v11" />
        <path d="M18.8 14a2.6 2.6 0 1 1-5.2 1" />
    </svg>
);
DiscIcon.propTypes = {size: PropTypes.number};
DiscIcon.defaultProps = {size: 20};

class AstoMusicBox extends React.Component {
    constructor (props) {
        super(props);
        this.state = {open: false};
        this.onPanel = this.onPanel.bind(this);
        this.closePanel = this.closePanel.bind(this);
    }

    componentDidMount () {
        this.unsubPanel = busOn('music:panel', this.onPanel);
    }

    componentWillUnmount () {
        if (this.unsubPanel) this.unsubPanel();
    }

    onPanel ({open}) {
        this.setState({open: !!open});
    }

    closePanel () {
        this.setState({open: false});
    }

    render () {
        if (!this.state.open) return null;
        return (
            <AstoWindow
                title="音乐盒"
                icon={<DiscIcon />}
                initialWidth={960}
                initialHeight={640}
                minWidth={520}
                minHeight={380}
                onRequestClose={this.closePanel}
            >
                <iframe
                    className={styles.embed}
                    src={MUSIC_SITE}
                    title="音乐盒"
                    allow="autoplay; fullscreen"
                    referrerPolicy="no-referrer"
                />
            </AstoWindow>
        );
    }
}

AstoMusicBox.propTypes = {};

export default AstoMusicBox;
