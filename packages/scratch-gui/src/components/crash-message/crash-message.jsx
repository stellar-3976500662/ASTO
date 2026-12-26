import PropTypes from 'prop-types';
import React from 'react';
import {FormattedMessage} from 'react-intl';

import AstoLogo from '../menu-bar/asto-logo.jsx';
import styles from './crash-message.css';
import qrAsto from './qr-asto.png';
import qrScratch from './qr-scratch.png';

const GROUPS = [
    {
        name: '【ASTO】星辰用户群',
        number: '1130344496',
        link: 'https://qm.qq.com/q/njBos9vsbe',
        qr: qrAsto
    },
    {
        name: 'Scratch讨论群',
        number: '1104255610',
        link: 'https://qm.qq.com/q/x3bXC4PTfq',
        qr: qrScratch
    }
];

const ERROR_CODE = 'ASTO-UNKNOWN-001';

/**
 * ASTO: 报错界面 —— 主题色背景 + 半透明 ASTO LOGO 水印，
 * 分层信息 + 重启 / 下载作品按钮 + 两个 QQ 群帮助入口。
 */
class CrashMessage extends React.Component {
    constructor (props) {
        super(props);
        this.state = {downloadNote: ''};
        this.handleDownload = this.handleDownload.bind(this);
    }

    handleDownload () {
        const vm = typeof window !== 'undefined' && window.vm;
        if (!vm || typeof vm.saveProjectSb3 !== 'function') {
            this.setState({downloadNote: '当前无法读取作品数据'});
            return;
        }
        vm.saveProjectSb3().then(blob => {
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'ASTO-作品.sb3';
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            setTimeout(() => URL.revokeObjectURL(url), 10000);
            this.setState({downloadNote: '作品已下载'});
        }).catch(() => {
            this.setState({downloadNote: '作品下载失败，请尝试重启'});
        });
    }

    render () {
        return (
            <div className={styles.crashWrapper}>
                <AstoLogo className={styles.watermarkLogo} />
                <div className={styles.content}>
                    <div className={styles.title}>
                        <FormattedMessage
                            defaultMessage="编辑器崩溃了"
                            description="Crash Message title"
                            id="gui.crashMessage.label"
                        />
                    </div>
                    <div className={styles.subtitle}>
                        我们只收集错误日志，然后你可以尝试重启
                    </div>

                    <div className={styles.codePill}>
                        <span className={styles.codePillLabel}>错误代码</span>
                        <span className={styles.codePillValue}>{ERROR_CODE}</span>
                        <span className={styles.codePillDot}>·</span>
                        <span className={styles.codePillCategory}>未分类：未分类的编辑器异常</span>
                    </div>

                    {this.props.errorMessage && (
                        <div className={styles.errorDetail}>
                            <span className={styles.detailLabel}>错误详情：</span>
                            <span className={styles.detailText}>{this.props.errorMessage}</span>
                        </div>
                    )}

                    <div className={styles.actionRow}>
                        <button
                            className={styles.primaryAction}
                            onClick={this.props.onReload}
                        >
                            重启编辑器
                        </button>
                        <button
                            className={styles.secondaryAction}
                            onClick={this.handleDownload}
                        >
                            下载作品
                        </button>
                        {this.state.downloadNote && (
                            <span className={styles.downloadNote}>{this.state.downloadNote}</span>
                        )}
                    </div>

                    <div className={styles.groups}>
                        {GROUPS.map(group => (
                            <div
                                className={styles.groupCard}
                                key={group.number}
                            >
                                <img
                                    className={styles.qrImage}
                                    src={group.qr}
                                    alt={`${group.name} 加群二维码`}
                                    draggable={false}
                                />
                                <div className={styles.groupInfo}>
                                    <div className={styles.groupName}>{group.name}</div>
                                    <div className={styles.groupNumber}>
                                        群号 <strong>{group.number}</strong>
                                    </div>
                                    <a
                                        className={styles.groupLink}
                                        href={group.link}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                    >
                                        {group.link}
                                    </a>
                                </div>
                            </div>
                        ))}
                    </div>

                    {this.props.eventId && (
                        <p className={styles.errorId}>
                            终止代码：{this.props.eventId}
                        </p>
                    )}
                </div>
            </div>
        );
    }
}

CrashMessage.propTypes = {
    eventId: PropTypes.string,
    errorMessage: PropTypes.string,
    onReload: PropTypes.func.isRequired
};

export default CrashMessage;
