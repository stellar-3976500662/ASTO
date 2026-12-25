import classNames from 'classnames';
import PropTypes from 'prop-types';
import React from 'react';
import {FormattedMessage} from 'react-intl';

import Box from '../box/box.jsx';
import AstoWindow from '../asto-window/asto-window.jsx';

import helpIcon from '../../lib/assets/icon--help.svg';

import styles from './modal.css';

/**
 * ASTO: 所有弹窗底层统一为可拖动 Win11 窗口。
 * 原 modal 的 header（Help / Back / 标题 / 关闭）已整合进 AstoWindow 标题栏：
 *  - Help / Back 按钮 → 标题栏左侧 headerLeft
 *  - 标题 → AstoWindow title
 *  - 关闭 → AstoWindow 标题栏右侧控制按钮
 * 这样不再有双层标题栏，内容区直接适配窗口尺寸。
 */
const ModalComponent = props => {
    // ASTO: 关闭统一由标题栏右侧 ✕ 按钮负责，不再重复放「返回」按钮。
    const headerLeft = props.onHelp ? (
        <button
            className={styles.titleBarAction}
            title="帮助"
            onClick={props.onHelp}
        >
            <img src={helpIcon} draggable={false} />
            <FormattedMessage
                defaultMessage="Help"
                description="Help button in modal"
                id="gui.modal.help"
            />
        </button>
    ) : null;

    return (
        <AstoWindow
            title={props.contentLabel}
            icon={props.headerImage ? <img src={props.headerImage} draggable={false} /> : null}
            headerLeft={headerLeft}
            onRequestClose={props.onRequestClose}
            initialWidth={props.windowWidth}
            initialHeight={props.windowHeight}
        >
            <Box
                className={classNames(styles.modalBody, props.className)}
                dir={props.isRtl ? 'rtl' : 'ltr'}
                direction="column"
                grow={1}
            >
                {props.children}
            </Box>
        </AstoWindow>
    );
};

ModalComponent.propTypes = {
    children: PropTypes.node,
    className: PropTypes.string,
    contentLabel: PropTypes.oneOfType([
        PropTypes.string,
        PropTypes.object
    ]).isRequired,
    fullScreen: PropTypes.bool,
    headerClassName: PropTypes.string,
    headerImage: PropTypes.string,
    isRtl: PropTypes.bool,
    onHelp: PropTypes.func,
    onRequestClose: PropTypes.func,
    windowHeight: PropTypes.number,
    windowWidth: PropTypes.number
};

export default ModalComponent;
