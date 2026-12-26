import React from 'react';
import PropTypes from 'prop-types';

import Music from '@icon-park/react/es/icons/Music';

import styles from './asto-music-box.css';
import {on as busOn} from '../../lib/asto-tools-bus';
import AstoWindow from '../asto-window/asto-window.jsx';

/**
 * ASTO 八音盒：内嵌本地「河映星宇 ReflectStellar」单文件页面，去掉旧版音乐引擎与灵动岛。
 * 仍沿用 music:panel 事件从菜单栏打开，入口与关闭逻辑不变。
 */
const MUSIC_SITE = './reflect-stellar.html';

const DiscIcon = ({size}) => (
    <Music size={size} strokeWidth={7} theme="outline" aria-hidden="true" focusable="false" />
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
