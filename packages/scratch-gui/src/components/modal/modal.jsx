import classNames from 'classnames';
import PropTypes from 'prop-types';
import React from 'react';

import Box from '../box/box.jsx';
import WindowGlyph, {glyphKindForTitle} from '../../lib/asto-glyph.jsx';

import helpIcon from '../../lib/assets/icon--help.svg';

import styles from './modal.css';

/**
 * ASTO: 编辑器内所有常规弹窗统一走静止居中模态卡片。
 *
 * 过去把原版弹窗硬套进 AstoWindow 可拖动窗口，拖动时浮层在软件合成下
 * 反复划过 WebGL 舞台，导致画布纹理被擦掉留下黑/透明块；而插件设置、
 * 打包器这类内嵌 iframe 的窗口本身不会触发该问题，继续保留可拖动窗口。
 *
 * 这里不再有拖拽、缩放、最小化或 Portal 位移，只做一层稳定的居中卡片：
 * 与 Bilup 的静态覆盖层一致，既不产生损伤矩形，也让全部弹窗共用同一套
 * 标题栏、图标、圆角、阴影与排版。
 */

/**
 * 从 contentLabel 中提取纯文本标题，用于图标匹配与无障碍标签。
 * contentLabel 可能是字符串、FormattedMessage 元素或 intl 消息对象。
 * @param {*} label - 标题节点
 * @returns {string} 纯文本标题
 */
const titleOf = label => {
    if (typeof label === 'string') return label;
    if (label && typeof label === 'object') {
        if (label.props && typeof label.props === 'object') {
            if (typeof label.props.defaultMessage === 'string') return label.props.defaultMessage;
            if (label.props.children) return titleOf(label.props.children);
        }
        if (typeof label.defaultMessage === 'string') return label.defaultMessage;
    }
    return '';
};

const ModalComponent = props => {
    const title = titleOf(props.contentLabel);
    const glyph = glyphKindForTitle(title);
    const shellStyle = {};
    if (props.windowWidth) shellStyle.width = props.windowWidth;
    if (props.windowHeight) shellStyle.height = props.windowHeight;

    return (
        <div className={styles.overlay}>
            <div
                className={classNames(styles.shell, {
                    [styles.fullScreen]: props.fullScreen
                })}
                style={shellStyle}
                role="dialog"
                aria-label={title || ''}
                aria-modal="true"
            >
                <div className={styles.titleBar}>
                    <WindowGlyph
                        className={styles.titleIcon}
                        kind={glyph}
                        size={16}
                    />
                    <span className={styles.titleText}>{props.contentLabel}</span>
                    <div className={styles.titleActions}>
                        {props.onHelp ? (
                            <button
                                className={styles.titleAction}
                                title="帮助"
                                onClick={props.onHelp}
                            >
                                <img
                                    src={helpIcon}
                                    draggable={false}
                                />
                            </button>
                        ) : null}
                        {props.onRequestClose ? (
                            <button
                                className={classNames(styles.titleAction, styles.closeButton)}
                                title="关闭"
                                onClick={props.onRequestClose}
                            >
                                <svg
                                    width="12"
                                    height="12"
                                    viewBox="0 0 12 12"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="1.5"
                                    strokeLinecap="round"
                                    aria-hidden="true"
                                >
                                    <path d="M2 2l8 8M10 2l-8 8" />
                                </svg>
                            </button>
                        ) : null}
                    </div>
                </div>
                <Box
                    className={classNames(styles.body, props.className)}
                    dir={props.isRtl ? 'rtl' : 'ltr'}
                    direction="column"
                    grow={1}
                >
                    {props.children}
                </Box>
            </div>
        </div>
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
    isRtl: PropTypes.bool,
    onHelp: PropTypes.func,
    onRequestClose: PropTypes.func,
    windowHeight: PropTypes.number,
    windowWidth: PropTypes.number
};

export default ModalComponent;
