import PropTypes from 'prop-types';
import React from 'react';
import Box from '../box/box.jsx';
import {FormattedMessage} from 'react-intl';

import styles from './crash-message.css';
import reloadIcon from './reload.svg';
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

const CrashMessage = props => (
    <div className={styles.crashWrapper}>
        <Box className={styles.body}>
            <div className={styles.accentBar} />
            <div className={styles.head}>
                <img
                    className={styles.reloadIcon}
                    src={reloadIcon}
                    draggable={false}
                />
                <div className={styles.headText}>
                    <p className={styles.header}>
                        <FormattedMessage
                            defaultMessage="Oops! Something went wrong."
                            description="Crash Message title"
                            id="gui.crashMessage.label"
                        />
                    </p>
                    <p className={styles.description}>
                        <FormattedMessage
                            defaultMessage={'We are so sorry, but it looks like the page has crashed.' +
                                ' Please refresh your page to try' +
                                ' again.'}
                            description="Message to inform the user that page has crashed."
                            id="tw.gui.crashMessage.description"
                        />
                    </p>
                </div>
            </div>

            <div className={styles.groups}>
                {GROUPS.map(group => (
                    <div
                        className={styles.groupCard}
                        key={group.number}
                    >
                        <div className={styles.groupName}>{group.name}</div>
                        <div className={styles.groupNumber}>
                            <span className={styles.groupNumberLabel}>群号</span>
                            <span className={styles.groupNumberValue}>{group.number}</span>
                        </div>
                        <div className={styles.qrFrame}>
                            <img
                                className={styles.qrImage}
                                src={group.qr}
                                alt={`${group.name} 加群二维码`}
                                draggable={false}
                            />
                        </div>
                        <a
                            className={styles.groupLink}
                            href={group.link}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={group.link}
                        >
                            {group.link}
                        </a>
                    </div>
                ))}
            </div>

            {props.errorMessage && (
                <p className={styles.errorMessage}>
                    {props.errorMessage}
                </p>
            )}
            {props.eventId && (
                <p className={styles.errorId}>
                    <FormattedMessage
                        defaultMessage="Your error was logged with id {errorId}"
                        description="Message to inform the user that page has crashed."
                        id="gui.crashMessage.errorNumber"
                        values={{
                            errorId: props.eventId
                        }}
                    />
                </p>
            )}

            <button
                className={styles.reloadButton}
                onClick={props.onReload}
            >
                <FormattedMessage
                    defaultMessage="Reload"
                    description="Button to reload the page when page crashes"
                    id="gui.crashMessage.reload"
                />
            </button>
        </Box>
    </div>
);

CrashMessage.propTypes = {
    eventId: PropTypes.string,
    errorMessage: PropTypes.string,
    onReload: PropTypes.func.isRequired
};

export default CrashMessage;
