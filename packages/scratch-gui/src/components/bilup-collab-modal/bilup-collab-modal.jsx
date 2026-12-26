import React from 'react';
import PropTypes from 'prop-types';
import {injectIntl, intlShape} from 'react-intl';

import AstoWindow from '../asto-window/asto-window.jsx';
import {on as busOn} from '../../lib/asto-tools-bus';
import AddonHooks from '../../addons/hooks.js';
import CollabService from '../../lib/bilup-collab/core';
import {describeActivity} from '../../lib/bilup-collab/helpers';
import styles from './collaboration-modal-styles';
import './collaboration-modal.css';

const USER_KEY = 'asto:collab:username';
const SERVER_KEY = 'asto:collab:server-config';

const DEFAULT_PEER_CONFIG = {
    host: 'broker.emqx.io',
    port: 8084,
    key: '',
    path: '/mqtt',
    secure: true
};

function loadUsername () {
    try {
        let name = localStorage.getItem(USER_KEY);
        if (!name) {
            name = '玩家' + Math.floor(100 + Math.random() * 900);
            localStorage.setItem(USER_KEY, name);
        }
        return name;
    } catch (e) {
        return '玩家' + Math.floor(100 + Math.random() * 900);
    }
}

function loadServerConfig () {
    try {
        const raw = localStorage.getItem(SERVER_KEY);
        if (raw) return Object.assign({}, DEFAULT_PEER_CONFIG, JSON.parse(raw));
    } catch (e) { /* ignore */ }
    return Object.assign({}, DEFAULT_PEER_CONFIG);
}

/* ---------- Bilup 协作弹窗使用的线性图标 ---------- */
const Icon = ({kind, size = 16, className}) => (
    <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="none"
        stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {kind === 'collab' && (
            <g>
                <circle cx="9" cy="8" r="3.2" />
                <path d="M3 19c0-3.1 2.7-5.2 6-5.2 1.4 0 2.7.3 3.8.9" />
                <circle cx="17" cy="10" r="2.5" />
                <path d="M15 15.2c2.8-.3 5.5 1.2 5.5 3.8" />
            </g>
        )}
        {kind === 'settings' && (
            <g>
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2 2-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6V21h-2.8v-.1a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1-2-2 .1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.6-1H3v-2.8h.1a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9l-.1-.1 2-2 .1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.6V3h2.8v.1a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1 2 2-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.6 1H21v2.8h-.1a1.7 1.7 0 0 0-1.5 1.2z" />
            </g>
        )}
        {kind === 'close' && <path d="M6 6l12 12M18 6L6 18" />}
        {kind === 'edit' && <path d="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3z" />}
        {kind === 'warning' && (
            <g>
                <path d="M10.3 3.9 2.4 17.4A2 2 0 0 0 4.1 20.4h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
                <path d="M12 9v4M12 17h.01" />
            </g>
        )}
        {kind === 'crown' && <path d="M3 7l4 4 5-6 5 6 4-4-2 11H5L3 7z" />}
        {kind === 'user' && (
            <g>
                <circle cx="12" cy="8" r="4" />
                <path d="M4 21c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5" />
            </g>
        )}
        {kind === 'kick' && <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" />}
        {kind === 'link' && (
            <g>
                <path d="M10 13a5 5 0 0 0 7.1 0l2.1-2.1a5 5 0 0 0-7.1-7.1L10.7 5.2" />
                <path d="M14 11a5 5 0 0 0-7.1 0L4.8 13.1a5 5 0 0 0 7.1 7.1l1.4-1.4" />
            </g>
        )}
    </svg>
);
Icon.propTypes = {kind: PropTypes.string, size: PropTypes.number, className: PropTypes.string};

/**
 * Bilup 实时协作窗口 —— 完整移植 Bilup 的 collaboration-modal 与协作控制器。
 * 所有房间、审批、隐私、成员、聊天、光标、OP 同步能力均来自 Bilup 协作内核，
 * 仅传输服务器替换为 ASTO 自己的 MQTT 节点，顶部栏沿用 ASTO 的 Win10 窗口。
 */
class BilupCollabModal extends React.Component {
    constructor (props) {
        super(props);
        this.service = CollabService.getInstance();
        const urlRoom = typeof window !== 'undefined'
            ? new URLSearchParams(window.location.search).get('room')
            : null;
        this.state = {
            open: false,
            roomId: urlRoom || '',
            isConnecting: false,
            connectionStep: 'join',
            error: null,
            pendingRequests: [],
            showSettings: false,
            peerConfig: loadServerConfig(),
            connectedUsers: [],
            connectionError: null,
            roomPrivacy: 'public',
            userActivity: {},
            username: loadUsername()
        };
        this._autoJoinKey = null;
        this._attachTimer = null;
        this._events = [];
        [
            'onPanel', 'closePanel', 'handleRoomIdChange', 'handleRoomIdKeyPress',
            'handleJoinRoom', 'handleCreateRoom', 'handleLeaveRoom', 'handleKickUser',
            'handleCopyRoomUrl', 'fallbackCopyToClipboard', 'showUrlPrompt',
            'generateRoomCode', 'maybeAutoJoin', 'attemptAutoJoin',
            'handleApproveRequest', 'handleDenyRequest', 'handleCancelJoinRequest',
            'handleChangeCurrentRoomPrivacy', 'handleJoinRequestEvent',
            'handleAwaitingApproval', 'handleApprovalResolved', 'handleJoinDenied',
            'resetToJoinScreen', 'handleCancelClick', 'togglePublicPrivacy',
            'togglePrivatePrivacy', 'handleShowSettings', 'handleCloseSettings',
            'handleSaveConfig', 'updateUsersList', 'tryAttachToWorkspace',
            'describeActivity', 'renderUserIcon', 'renderAlphaBanner',
            'renderJoinStep', 'renderConnectingStep', 'renderConnectedStep',
            'renderPendingApprovalStep', 'renderSettingsStep'
        ].forEach(k => {
            this[k] = this[k].bind(this);
        });
        // Bilup 服务控制器事件
        this._onUserJoined = this._wrap(() => this.updateUsersList());
        this._onUserLeft = this._wrap(e => {
            this.updateUsersList();
            const name = (e && (e.username || e.id)) || '一位成员';
            this.props.intl.formatMessage({id: 'gui.collaboration.userDisconnected', defaultMessage: '{username} 已断开连接'}, {username: name});
        });
        this._onUsersUpdated = this._wrap(() => this.updateUsersList());
        this._onUsernameChanged = this._wrap(() => this.updateUsersList());
        this._onKicked = this._wrap(() => {
            this.setState({connectionStep: 'join', isConnecting: false, error: '你已被房主移出协作房间', connectedUsers: []});
        });
        this._onHostLeft = this._wrap(() => {
            this.setState({connectionStep: 'join', isConnecting: false, error: '房主已离开房间', connectedUsers: []});
        });
        this._onConnected = this._wrap(() => {
            this.setState({connectionStep: 'connected', isConnecting: false, error: null, connectionError: null});
            this.updateUsersList();
            this.tryAttachToWorkspace();
        });
        this._onDisconnected = this._wrap(() => {
            this.setState({connectionStep: 'join', isConnecting: false, connectedUsers: [], pendingRequests: [], userActivity: {}});
            this._autoJoinKey = null;
        });
        this._onConnectionFailed = this._wrap(({error}) => {
            const message = typeof error === 'string' ? error : (error && error.message) || '连接房间失败';
            this.setState({connectionStep: 'join', isConnecting: false, connectionError: message, error: message, connectedUsers: []});
        });
        this._onJoinRequestReceived = this._wrap(() => {
            this.setState({pendingRequests: this.service.getPendingJoinRequests() || []});
        });
        this._onJoinApproved = this._wrap(() => {
            this.setState({connectionStep: this.service.isConnected ? 'connected' : 'connecting', error: null});
        });
        this._onJoinDenied = this._wrap(reason => {
            this.setState({connectionStep: 'join', isConnecting: false, error: '加入请求被拒绝：' + (reason || '')});
        });
        this._onPrivacyChanged = this._wrap(privacy => {
            this.setState({roomPrivacy: privacy});
        });
        this._onReattach = this._wrap(() => this.tryAttachToWorkspace());
        this._onPresenceEditing = this._wrap(({userId, activity}) => {
            this.setState(prev => ({
                userActivity: Object.assign({}, prev.userActivity, {[userId]: activity})
            }));
        });
        this._onSyncStatus = this._wrap(() => { /* Bilup 内核负责快照与 OP 同步，状态由内部处理 */ });
        this._onReconnecting = this._wrap(() => this.setState({isConnecting: true}));
        this._onFatal = this._wrap(({error}) => {
            this.setState({connectionStep: 'join', isConnecting: false, error: error && error.message || '协作连接中断'});
        });
    }

    _wrap (fn) {
        return (...args) => {
            try {
                fn(...args);
            } catch (e) {
                console.error('[BilupCollab]', e);
            }
        };
    }

    componentDidMount () {
        this.unsubPanel = busOn('collab:open', this.onPanel);
        this.service.init(this.props.vm);
        this.service.translations = {chatPlaceholder: '说点什么…（最多 500 字）'};
        this.service.customShortcuts = {collaborationChat: '/'};
        const bindings = [
            ['user-joined', this._onUserJoined],
            ['user-left', this._onUserLeft],
            ['users-updated', this._onUsersUpdated],
            ['username-changed', this._onUsernameChanged],
            ['kicked-from-room', this._onKicked],
            ['host-left', this._onHostLeft],
            ['connected-to-host', this._onConnected],
            ['room-created', this._onConnected],
            ['disconnected', this._onDisconnected],
            ['connection-failed', this._onConnectionFailed],
            ['join-request-received', this._onJoinRequestReceived],
            ['join-approved', this._onJoinApproved],
            ['join-denied', this._onJoinDenied],
            ['awaiting-approval', this.handleAwaitingApproval],
            ['approval-resolved', this.handleApprovalResolved],
            ['room-privacy-changed', this._onPrivacyChanged],
            ['request-workspace-reattach', this._onReattach],
            ['presence-editing-changed', this._onPresenceEditing],
            ['project-sync-download-start', this._onSyncStatus],
            ['project-sync-download-progress', this._onSyncStatus],
            ['project-sync-download-complete', this._onSyncStatus],
            ['project-sync-apply-start', this._onSyncStatus],
            ['project-sync-apply-complete', this._onSyncStatus],
            ['project-sync-download-error', this._onSyncStatus],
            ['host-loading-start', this._onSyncStatus],
            ['host-loading-progress', this._onSyncStatus],
            ['host-loading-complete', this._onSyncStatus],
            ['session-ready', this._onSyncStatus],
            ['reconnecting', this._onReconnecting],
            ['fatal', this._onFatal]
        ];
        bindings.forEach(([event, fn]) => {
            this.service.on(event, fn);
            this._events.push([event, fn]);
        });
    }

    componentWillUnmount () {
        if (this.unsubPanel) this.unsubPanel();
        if (this._attachTimer) clearTimeout(this._attachTimer);
        this._events.forEach(([event, fn]) => this.service.off(event, fn));
        this._events = [];
    }

    componentDidUpdate () {
        this.maybeAutoJoin();
    }

    onPanel () {
        this.setState({open: true});
    }

    closePanel () {
        this.setState({open: false, showSettings: false});
    }

    updateUsersList () {
        this.setState({
            connectedUsers: this.service.getConnectedUsers() || [],
            roomPrivacy: this.service.getRoomPrivacy() || 'public',
            pendingRequests: this.service.getPendingJoinRequests() || []
        });
    }

    tryAttachToWorkspace () {
        if (this._attachTimer) {
            clearTimeout(this._attachTimer);
            this._attachTimer = null;
        }
        const ws = (AddonHooks && AddonHooks.blocklyWorkspace) ||
            (window.Blockly && window.Blockly.getMainWorkspace && window.Blockly.getMainWorkspace());
        if (ws) {
            this.service.attachToWorkspace(ws);
        } else if (this.service.isConnected) {
            this._attachTimer = setTimeout(() => this.tryAttachToWorkspace(), 500);
        }
    }

    resetToJoinScreen () {
        this.setState({connectionStep: 'join', isConnecting: false, error: null});
    }

    handleCancelClick () {
        this.resetToJoinScreen();
        this.service.cancelJoinRequest && this.service.cancelJoinRequest();
    }

    togglePublicPrivacy () {
        this.handleChangeCurrentRoomPrivacy('public');
    }

    togglePrivatePrivacy () {
        this.handleChangeCurrentRoomPrivacy('private');
    }

    handleRoomIdChange (e) {
        this.setState({roomId: e.target.value});
    }

    handleRoomIdKeyPress (e) {
        if (e.key === 'Enter') this.handleJoinRoom();
    }

    async handleJoinRoom () {
        const roomId = this.state.roomId.trim();
        if (!roomId) {
            this.setState({error: '请输入房间 ID'});
            return;
        }
        this._autoJoinKey = `${roomId}-${this.state.username}`;
        this.setState({isConnecting: true, connectionStep: 'connecting', error: null});
        try {
            await this.service.connectToRoom(roomId, this.state.username, false, 'public');
            this.updateUsersList();
            this.tryAttachToWorkspace();
        } catch (e) {
            this.setState({
                error: e && e.collabCode === 'ROOM_NOT_FOUND'
                    ? `房间 "${roomId}" 目前没有房主，你可以在下方创建它。`
                    : (e && e.message) || '加入房间失败',
                isConnecting: false,
                connectionStep: 'join'
            });
        }
    }

    async handleCreateRoom () {
        const roomId = this.state.roomId.trim() || this.generateRoomCode();
        this._autoJoinKey = `${roomId}-${this.state.username}`;
        this.setState({isConnecting: true, connectionStep: 'connecting', error: null});
        try {
            await this.service.connectToRoom(roomId, this.state.username, true, 'public');
            const url = new URL(window.location.href);
            url.searchParams.set('room', roomId);
            url.searchParams.delete('username');
            window.history.replaceState(null, null, url.toString());
            this.setState({roomId, connectionStep: 'connected', error: null});
            this.updateUsersList();
            this.tryAttachToWorkspace();
        } catch (e) {
            this.setState({error: (e && e.message) || '创建房间失败', connectionStep: 'join', isConnecting: false});
        }
    }

    handleLeaveRoom () {
        this.service.disconnect();
        this._autoJoinKey = null;
        const url = new URL(window.location.href);
        url.searchParams.delete('room');
        window.history.replaceState(null, null, url.toString());
        this.setState({
            connectionStep: 'join',
            isConnecting: false,
            roomId: '',
            error: null,
            connectedUsers: [],
            pendingRequests: []
        });
    }

    handleKickUser (id) {
        this.service.kickUser(id);
        this.setState(prev => ({
            pendingRequests: prev.pendingRequests.filter(r => r.id !== id)
        }));
        this.updateUsersList();
    }

    handleCopyRoomUrl () {
        const url = new URL(window.location.href);
        url.searchParams.set('room', this.state.roomId);
        url.searchParams.delete('username');
        const text = url.toString();
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).catch(() => this.fallbackCopyToClipboard(text));
        } else {
            this.fallbackCopyToClipboard(text);
        }
    }

    fallbackCopyToClipboard (text) {
        const area = document.createElement('textarea');
        area.value = text;
        area.style.position = 'fixed';
        area.style.left = '-999999px';
        area.style.top = '-999999px';
        document.body.appendChild(area);
        try {
            area.focus();
            area.select();
            document.execCommand('copy');
        } catch (e) {
            this.showUrlPrompt(text);
        } finally {
            document.body.removeChild(area);
        }
    }

    showUrlPrompt (text) {
        window.prompt('请手动复制房间链接：', text);
    }

    generateRoomCode () {
        const adj = ['cool', 'fun', 'epic', 'wild', 'neat', 'rad', 'hot', 'ice', 'big', 'tiny'];
        const noun = ['cat', 'dog', 'owl', 'fox', 'bee', 'ant', 'fish', 'bird', 'frog', 'duck'];
        const a = adj[Math.floor(Math.random() * adj.length)];
        const b = noun[Math.floor(Math.random() * noun.length)];
        const n = Math.floor(Math.random() * 1000).toString().padStart(3, '0');
        return `${a}-${b}-${n}`;
    }

    maybeAutoJoin () {
        const {roomId, isConnecting, username} = this.state;
        if (!roomId || isConnecting || this.service.roomId) return;
        const key = `${roomId}-${username}`;
        if (this._autoJoinKey !== key) {
            this._autoJoinKey = key;
            this.attemptAutoJoin(roomId, username);
        }
    }

    async attemptAutoJoin (roomId, username) {
        this.setState({isConnecting: true, connectionStep: 'connecting', error: null});
        try {
            await this.service.connectToRoom(roomId, username, false, 'public');
            this.updateUsersList();
            this.tryAttachToWorkspace();
        } catch (e) {
            this.setState({
                roomId,
                error: e && e.collabCode === 'ROOM_NOT_FOUND'
                    ? `房间 "${roomId}" 目前没有房主，你可以在下方创建它。`
                    : (e && e.message) || '加入房间失败',
                isConnecting: false,
                connectionStep: 'join'
            });
        }
    }

    async handleApproveRequest (id, username) {
        try {
            await this.service.approveJoinRequest(id, username);
            this.updateUsersList();
        } catch (e) {
            this.setState({error: '批准加入请求失败'});
        } finally {
            this.setState(prev => ({pendingRequests: prev.pendingRequests.filter(r => r.id !== id)}));
        }
    }

    async handleDenyRequest (id) {
        try {
            await this.service.denyJoinRequest(id);
        } catch (e) {
            this.setState({error: '拒绝加入请求失败'});
        } finally {
            this.setState(prev => ({pendingRequests: prev.pendingRequests.filter(r => r.id !== id)}));
        }
    }

    handleCancelJoinRequest () {
        if (this.service.cancelJoinRequest) this.service.cancelJoinRequest();
        this.service.disconnect();
        this._autoJoinKey = null;
        this.setState({connectionStep: 'join', isConnecting: false, error: null});
    }

    handleAwaitingApproval () {
        this.setState({connectionStep: 'pending-approval', isConnecting: false, error: null});
    }

    handleApprovalResolved () {
        this.setState({connectionStep: this.service.isConnected ? 'connected' : 'connecting', error: null});
    }

    handleJoinDenied (reason) {
        this.setState({connectionStep: 'join', isConnecting: false, error: '加入请求被拒绝：' + (reason || '')});
    }

    async handleChangeCurrentRoomPrivacy (privacy) {
        try {
            await this.service.changeRoomPrivacy(privacy);
            this.setState({roomPrivacy: privacy});
        } catch (e) {
            this.setState({error: '修改房间隐私设置失败'});
        }
    }

    handleJoinRequestEvent () {
        this.setState({pendingRequests: this.service.getPendingJoinRequests() || []});
    }

    handleShowSettings () {
        this.setState({showSettings: true});
    }

    handleCloseSettings () {
        this.setState({showSettings: false});
    }

    handleSaveConfig () {
        try {
            localStorage.setItem(SERVER_KEY, JSON.stringify(this.state.peerConfig));
        } catch (e) { /* ignore */ }
        this.setState({showSettings: false});
    }

    updateConfigField (field, value) {
        this.setState(prev => ({peerConfig: Object.assign({}, prev.peerConfig, {[field]: value})}));
    }

    describeActivity (id) {
        return describeActivity(this.props.vm, (this.state.userActivity || {})[id]);
    }

    renderUserIcon (user, isHost) {
        const avatar = (typeof window !== 'undefined' && window.ASTO_COLLAB_AVATAR)
            ? window.ASTO_COLLAB_AVATAR(user)
            : null;
        return avatar
            ? <img className={styles.avatar} src={avatar} alt="" draggable={false} />
            : <div className={styles.userIcon}><Icon kind={isHost ? 'crown' : 'user'} size={16} /></div>;
    }

    renderAlphaBanner () {
        return (
            <div className={styles.alphaBanner}>
                <div className={styles.bannerIcon}><Icon kind="warning" size={16} /></div>
                <div className={styles.bannerContent}>
                    <strong>Alpha 警告：</strong>{' '}
                    此功能处于早期开发阶段。你的项目可能会损坏或出错，使用风险自负。
                </div>
            </div>
        );
    }

    renderJoinStep () {
        const room = this.state.roomId.trim();
        return (
            <div className={styles.content}>
                {this.renderAlphaBanner()}
                <div className={styles.header}>
                    <Icon kind="collab" className={styles.headerIcon} size={28} />
                    <div className={styles.headerText}>实时协作</div>
                    <button className={styles.settingsButton} onClick={this.handleShowSettings} title="连接设置">
                        <Icon kind="settings" size={20} />
                    </button>
                </div>
                <div className={styles.description}>
                    {this.renderUserIcon({}, false)}
                    <span>你将以 <strong>{this.state.username}</strong> 的身份加入</span>
                    <button
                        className={styles.editUsernameButton}
                        title="修改昵称"
                        onClick={() => {
                            const name = window.prompt('修改协作昵称：', this.state.username);
                            if (name && name.trim()) {
                                this.setState({username: name.trim()});
                                try {
                                    localStorage.setItem(USER_KEY, name.trim());
                                } catch (e) { /* ignore */ }
                                this.service.changeUsername(name.trim());
                            }
                        }}
                    >
                        <Icon kind="edit" size={16} />
                    </button>
                </div>
                <div className={styles.roomActions}>
                    <div className={styles.joinSection}>
                        <h3 className={styles.sectionTitle}>加入现有房间</h3>
                        <div className={styles.inputGroup}>
                            <label className={styles.label}>房间 ID</label>
                            <input
                                className={styles.input}
                                placeholder="输入房间 ID..."
                                value={this.state.roomId}
                                onChange={this.handleRoomIdChange}
                                onKeyPress={this.handleRoomIdKeyPress}
                            />
                        </div>
                        <button className={styles.primaryButton} onClick={this.handleJoinRoom} disabled={this.state.isConnecting}>
                            加入房间
                        </button>
                        {this.state.error && <div className={styles.joinError}>{this.state.error}</div>}
                        <div className={styles.privacyNotice}>
                            <div className={styles.privacyNoticeIcon}><Icon kind="warning" size={14} /></div>
                            <div>房主可以看到您的 IP 地址，其他成员不能。</div>
                        </div>
                    </div>
                    <div className={styles.sectionDivider} />
                    <div className={styles.createSection}>
                        <h3 className={styles.sectionTitle}>创建新房间</h3>
                        <div className={styles.createDescription}>生成新的房间 ID 以开始与他人协作。分享房间 URL 邀请他人。</div>
                        <button className={styles.secondaryButton} onClick={this.handleCreateRoom} disabled={this.state.isConnecting}>
                            {room ? `创建房间 "${room}"` : '创建新房间'}
                        </button>
                        <div className={styles.privacyNotice}>
                            <div className={styles.privacyNoticeIcon}><Icon kind="warning" size={14} /></div>
                            <div>加入的人可以看到您的 IP 地址，您也可以看到他们的。</div>
                        </div>
                    </div>
                </div>
            </div>
        );
    }

    renderConnectingStep () {
        return (
            <div className={styles.content}>
                {this.renderAlphaBanner()}
                <div className={styles.connecting}>
                    <div className={styles.spinner} />
                    <span>正在连接房间...</span>
                    <div className={styles.buttonGroup}>
                        <button className={styles.secondaryButton} onClick={this.handleCancelClick}>取消</button>
                    </div>
                </div>
            </div>
        );
    }

    renderConnectedStep () {
        const users = this.state.connectedUsers || [];
        const me = users.find(u => u.id === this.service.getCurrentUserId());
        const isHost = this.service.isCurrentUserHost() || Boolean(me && me.isHost);
        return (
            <div className={styles.content}>
                {this.renderAlphaBanner()}
                <div className={styles.header}>
                    <Icon kind="collab" className={styles.headerIcon} size={28} />
                    <div className={styles.headerText}>房间：{this.state.roomId}</div>
                </div>
                <div className={styles.connectedInfo}>
                    <div className={styles.status}>
                        <span className={styles.statusIndicator} />
                        已连接 - {users.length} 位用户在线
                    </div>
                </div>
                <div className={styles.usersSectionWrapper}>
                    <div className={styles.usersSection}>
                        <h3 className={styles.sectionTitle}>已连接用户</h3>
                        <div className={styles.usersList}>
                            {users.map(user => (
                                <div
                                    key={user.id}
                                    className={`${styles.userItem} ${user.id === this.service.getCurrentUserId() ? styles.currentUser : ''}`}
                                >
                                    {this.renderUserIcon(user, user.isHost)}
                                    <span className={styles.username}>
                                        {user.username}
                                        {user.isHost && <span className={styles.hostBadge}>房主</span>}
                                        {user.id === this.service.getCurrentUserId() && <span className={styles.youBadge}>你</span>}
                                        {this.describeActivity(user.id) && (
                                            <span className={styles.userActivity}>{this.describeActivity(user.id)}</span>
                                        )}
                                    </span>
                                    {isHost && user.id !== this.service.getCurrentUserId() && (
                                        <button
                                            className={styles.kickButton}
                                            onClick={() => this.handleKickUser(user.id)}
                                        >
                                            <Icon kind="kick" className={styles.kickIcon} size={14} />踢出
                                        </button>
                                    )}
                                </div>
                            ))}
                        </div>
                        <h4>按 / 键可在协作时聊天</h4>
                    </div>
                </div>
                {isHost && this.state.pendingRequests.length > 0 && (
                    <div className={styles.requestsSection}>
                        <h3 className={styles.sectionTitle}>待处理的加入请求（{this.state.pendingRequests.length}）</h3>
                        <div className={styles.requestsList}>
                            {this.state.pendingRequests.map(req => (
                                <div key={req.id} className={styles.requestItem}>
                                    <div className={styles.requesterInfo}>
                                        {this.renderUserIcon(req, false)}
                                        <span className={styles.username}>{req.username}</span>
                                    </div>
                                    <div className={styles.requestActions}>
                                        <button className={styles.approveButton} onClick={() => this.handleApproveRequest(req.id, req.username)}>同意</button>
                                        <button className={styles.denyButton} onClick={() => this.handleDenyRequest(req.id)}>拒绝</button>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                )}
                {isHost && (
                    <div className={styles.privacySection}>
                        <h3 className={styles.sectionTitle}>房间隐私</h3>
                        <div className={styles.privacySelector} role="radiogroup">
                            <button
                                className={`${styles.privacyOption} ${this.state.roomPrivacy === 'public' ? styles.privacyOptionActive : ''}`}
                                role="radio"
                                aria-checked={this.state.roomPrivacy === 'public'}
                                onClick={this.togglePublicPrivacy}
                            >
                                <div className={styles.privacyCardTitle}>公开房间</div>
                                <div className={styles.privacyCardDesc}>任何人无需审批即可加入</div>
                            </button>
                            <button
                                className={`${styles.privacyOption} ${this.state.roomPrivacy === 'private' ? styles.privacyOptionActive : ''}`}
                                role="radio"
                                aria-checked={this.state.roomPrivacy === 'private'}
                                onClick={this.togglePrivatePrivacy}
                            >
                                <div className={styles.privacyCardTitle}>私密房间</div>
                                <div className={styles.privacyCardDesc}>用户需申请并经房主同意后加入</div>
                            </button>
                        </div>
                    </div>
                )}
                <div className={styles.connectedActions}>
                    <div className={styles.primaryActions}>
                        <button className={styles.primaryButton} onClick={this.handleCopyRoomUrl}>
                            <Icon kind="link" className={styles.buttonIcon} size={16} />复制房间链接以分享
                        </button>
                    </div>
                    <button className={styles.dangerButton} onClick={this.handleLeaveRoom}>离开房间</button>
                </div>
            </div>
        );
    }

    renderPendingApprovalStep () {
        return (
            <div className={styles.content}>
                {this.renderAlphaBanner()}
                <div className={styles.header}>
                    <Icon kind="collab" className={styles.headerIcon} size={28} />
                    <div className={styles.headerText}>等待房主批准</div>
                </div>
                <div className={styles.description}>加入私密房间的请求已发送给房主，请等待批准。</div>
                <div className={styles.buttonGroup}>
                    <button className={styles.secondaryButton} onClick={this.handleCancelJoinRequest}>取消请求</button>
                </div>
                {this.state.error && <div className={styles.error}>{this.state.error}</div>}
            </div>
        );
    }

    renderSettingsStep () {
        const cfg = this.state.peerConfig;
        return (
            <div className={styles.content}>
                <div className={styles.alphaBanner}>
                    <div className={styles.bannerIcon}><Icon kind="warning" size={20} /></div>
                    <div className={styles.bannerContent}>
                        <strong>Alpha 警告：</strong> 此功能处于早期开发阶段。你的项目可能会损坏或出错，使用风险自负。
                    </div>
                </div>
                <div className={styles.header}>
                    <Icon kind="settings" className={styles.headerIcon} size={28} />
                    <div className={styles.headerText}>连接设置</div>
                    <button className={styles.closeButton} onClick={this.handleCloseSettings} title="关闭设置">
                        <Icon kind="close" size={20} />
                    </button>
                </div>
                <div className={styles.settingsSection}>
                    <h3 className={styles.sectionTitle}>协作服务器（MQTT 节点）</h3>
                    <div className={styles.inputGroup}>
                        <label className={styles.label}>主机</label>
                        <input className={styles.input} placeholder="输入主机地址..." value={cfg.host}
                            onChange={e => this.updateConfigField('host', e.target.value)} />
                    </div>
                    <div className={styles.inputGroup}>
                        <label className={styles.label}>端口</label>
                        <input className={styles.input} placeholder="输入端口号..." value={cfg.port}
                            onChange={e => this.updateConfigField('port', parseInt(e.target.value, 10) || 443)} />
                    </div>
                    <div className={styles.inputGroup}>
                        <label className={styles.label}>路径</label>
                        <input className={styles.input} placeholder="输入路径..." value={cfg.path}
                            onChange={e => this.updateConfigField('path', e.target.value)} />
                    </div>
                    <div className={styles.inputGroup}>
                        <label className={styles.label}>密钥</label>
                        <input className={styles.input} placeholder="输入 API 密钥..." value={cfg.key}
                            onChange={e => this.updateConfigField('key', e.target.value)} />
                    </div>
                    <div className={styles.inputGroup}>
                        <label className={styles.checkboxLabel}>
                            <input type="checkbox" checked={cfg.secure}
                                onChange={e => this.updateConfigField('secure', e.target.checked)}
                                className={styles.checkbox} />
                            安全连接 (HTTPS/WSS)
                        </label>
                    </div>
                </div>
                <div className={styles.settingsActions}>
                    <button className={styles.secondaryButton} onClick={this.handleCloseSettings}>取消</button>
                    <button className={styles.primaryButton} onClick={this.handleSaveConfig}>保存设置</button>
                </div>
            </div>
        );
    }

    render () {
        if (!this.state.open) return null;
        let body;
        if (this.state.showSettings) body = this.renderSettingsStep();
        else {
            switch (this.state.connectionStep) {
            case 'connecting': body = this.renderConnectingStep(); break;
            case 'connected': body = this.renderConnectedStep(); break;
            case 'pending-approval': body = this.renderPendingApprovalStep(); break;
            default: body = this.renderJoinStep(); break;
            }
        }
        return (
            <AstoWindow
                title="实时协作"
                icon={<Icon kind="collab" size={20} />}
                initialWidth={600}
                initialHeight={720}
                minWidth={480}
                minHeight={380}
                onRequestClose={this.closePanel}
            >
                <div className={styles.body}>{body}</div>
            </AstoWindow>
        );
    }
}

BilupCollabModal.propTypes = {
    intl: intlShape.isRequired,
    vm: PropTypes.object
};

export default injectIntl(BilupCollabModal);
