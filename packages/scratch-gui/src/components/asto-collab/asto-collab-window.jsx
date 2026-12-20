import React from 'react';
import classNames from 'classnames';

import styles from './asto-collab-window.css';
import AstoWindow from '../asto-window/asto-window.jsx';
import {getCollabEngine, PERMISSION_KEYS, PERMISSION_LABELS} from '../../lib/asto-collab';
import {on as busOn} from '../../lib/asto-tools-bus';

/* ---------- 图标：BILUP 线性图标风格，颜色跟随主题 currentColor ---------- */
const LinkIcon = ({size = 20, className}) => (
    <svg className={className} viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
        <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </svg>
);
const UserIcon = ({size = 18, className}) => (
    <svg className={className} viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" />
    </svg>
);
const EditIcon = ({size = 14, className}) => (
    <svg className={className} viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" /><path d="M18.5 2.5a2.12 2.12 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
    </svg>
);
const CrownIcon = ({size = 12, className}) => (
    <svg className={className} viewBox="0 0 24 24" width={size} height={size} fill="currentColor"><path d="M3 7l4 4 5-6 5 6 4-4-2 12H5z" /></svg>
);
const CheckIcon = ({size = 16, className}) => (
    <svg className={className} viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
);
const WarnIcon = ({size = 16, className}) => (
    <svg className={className} viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
        <line x1="12" y1="9" x2="12" y2="13" /><line x1="12" y1="17" x2="12.01" y2="17" />
    </svg>
);
const CopyIcon = ({size = 16, className}) => (
    <svg className={className} viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="9" y="9" width="13" height="13" rx="2" ry="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
);
const KickIcon = ({size = 12, className}) => (
    <svg className={className} viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" />
        <line x1="17" y1="8" x2="23" y2="14" /><line x1="23" y1="8" x2="17" y2="14" />
    </svg>
);
const CloseIcon = ({size = 18, className}) => (
    <svg className={className} viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
);
const SettingsIcon = ({size = 18, className}) => (
    <svg className={className} viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
);

class AstoCollabWindow extends React.Component {
    constructor (props) {
        super(props);
        this.engine = getCollabEngine();
        this.state = {
            open: false,
            snap: this.engine.snapshot(),
            roomName: '',
            password: '',
            joinName: '',
            joinPassword: '',
            type: 'edit',
            editingName: false,
            nameDraft: '',
            copied: false,
            confirmKick: null,
            syncProgress: null,
            showSettings: false
        };
        [
            'onEngine', 'onPanel', 'create', 'join', 'leave', 'saveName', 'copyUrl',
            'kickUser', 'closePanel', 'respondJoin', 'showSettings', 'closeSettings'
        ].forEach(k => { this[k] = this[k].bind(this); });
    }

    componentDidMount () {
        this.unsub = this.engine.subscribe(this.onEngine);
        this.unsubPanel = busOn('collab:open', this.onPanel);
        this.unsubProgress = this.engine.on('sync-progress', p => this.setState({syncProgress: p}));
        const m = location.hash.match(/asto-collab=([^&]+)/);
        if (m) this.setState({joinName: decodeURIComponent(m[1])});
    }

    componentWillUnmount () {
        if (this.unsub) this.unsub();
        if (this.unsubPanel) this.unsubPanel();
        if (this.unsubProgress) this.unsubProgress();
    }

    onEngine (snap) {
        this.setState({snap});
    }

    onPanel () {
        this.setState({open: true});
    }

    create () {
        const {roomName, password, type} = this.state;
        if (!roomName.trim()) return;
        this.engine.createRoom({roomName, password, type});
    }

    join () {
        const {joinName, joinPassword} = this.state;
        if (!joinName.trim()) return;
        this.engine.joinRoom({roomName: joinName, password: joinPassword});
    }

    leave () {
        this.engine.leave();
        this.setState({confirmKick: null, showSettings: false, editingName: false});
    }

    saveName () {
        this.engine.setUsername(this.state.nameDraft);
        this.setState({editingName: false});
    }

    copyUrl () {
        const url = this.engine.inviteUrl();
        if (navigator.clipboard) navigator.clipboard.writeText(url).catch(() => {});
        this.setState({copied: true});
        setTimeout(() => this.setState({copied: false}), 1800);
    }

    kickUser (id) {
        if (this.state.confirmKick !== id) {
            this.setState({confirmKick: id});
            return;
        }
        this.engine.kick(id);
        this.setState({confirmKick: null});
    }

    respondJoin (id, accept) {
        this.engine.respondJoin(id, accept);
    }

    showSettings () {
        this.setState({showSettings: true, nameDraft: this.state.snap.username, editingName: false});
    }

    closeSettings () {
        this.setState({showSettings: false});
    }

    closePanel () {
        this.setState({open: false});
    }

    /* ---------- BILUP：顶部警示条 ---------- */
    renderAlphaBanner () {
        return (
            <div className={styles.alphaBanner}>
                <div className={styles.bannerIcon}><WarnIcon size={16} /></div>
                <div className={styles.bannerContent}>
                    <strong>提示：</strong> P2P 直连协作 · 作品与积木实时同步 · 加入需房主同意
                </div>
            </div>
        );
    }

    /* ---------- BILUP：用户头像 ---------- */
    renderUserIcon (user, isHost) {
        if (user && user.avatar) {
            return <img className={styles.avatar} src={user.avatar} alt="" draggable={false} />;
        }
        return (
            <span className={classNames(styles.avatar, styles.avatarText)} style={{background: (user && user.color) || 'var(--ui-black-transparent)'}}>
                {isHost ? <CrownIcon size={12} /> : String((user && user.name) || '?').slice(0, 1)}
            </span>
        );
    }

    /* ---------- BILUP：身份描述行 ---------- */
    renderDescription () {
        const {snap} = this.state;
        return (
            <div className={styles.description}>
                {this.renderUserIcon({name: snap.username, color: snap.me && snap.me.color}, false)}
                {this.state.editingName ? (
                    <div className={styles.nameEdit}>
                        <input
                            className={styles.input}
                            value={this.state.nameDraft}
                            onChange={e => this.setState({nameDraft: e.target.value})}
                            onKeyDown={e => { if (e.key === 'Enter') this.saveName(); }}
                            autoFocus
                        />
                        <button className={styles.editUsernameButton} onClick={this.saveName} title="保存昵称"><CheckIcon size={16} /></button>
                    </div>
                ) : (
                    <>
                        <span>你将以 <strong>{snap.username}</strong> 的身份加入</span>
                        <button className={styles.editUsernameButton} onClick={() => this.setState({editingName: true, nameDraft: snap.username})} title="修改昵称"><EditIcon size={16} /></button>
                    </>
                )}
            </div>
        );
    }

    /* ---------- BILUP：加入页（加入 + 创建） ---------- */
    renderJoinStep () {
        const {snap} = this.state;
        const {type} = this.state;
        return (
            <div className={styles.body}>
                {this.renderAlphaBanner()}
                <div className={styles.header}>
                    <LinkIcon size={22} className={styles.headerIcon} />
                    <h2 className={styles.headerText}>实时协作</h2>
                    <button className={styles.settingsButton} onClick={this.showSettings} title="连接设置"><SettingsIcon size={18} /></button>
                </div>
                {this.renderDescription()}

                <div className={styles.roomActions}>
                    <div className={styles.joinSection}>
                        <h3 className={styles.sectionTitle}>加入已有房间</h3>
                        <div className={styles.inputGroup}>
                            <label className={styles.label}>房间 ID</label>
                            <input
                                className={styles.input}
                                placeholder="输入房主分享的房间 ID…"
                                value={this.state.joinName}
                                onChange={e => this.setState({joinName: e.target.value})}
                            />
                        </div>
                        <div className={styles.inputGroup}>
                            <label className={styles.label}>密码 <span className={styles.optional}>（如有）</span></label>
                            <input
                                className={styles.input}
                                type="password"
                                placeholder="输入房间密码…"
                                value={this.state.joinPassword}
                                onChange={e => this.setState({joinPassword: e.target.value})}
                                onKeyDown={e => { if (e.key === 'Enter') this.join(); }}
                            />
                        </div>
                        <button className={styles.primaryButton} onClick={this.join} disabled={!this.state.joinName.trim()}>加入房间</button>
                        {snap.error && <div className={styles.joinError}>{snap.error}</div>}
                        <div className={styles.privacyNotice}>
                            <div className={styles.privacyNoticeIcon}><WarnIcon size={14} /></div>
                            <div>房主可以看到你的 IP 地址，其他成员无法看到。</div>
                        </div>
                    </div>

                    <div className={styles.sectionDivider} />

                    <div className={styles.createSection}>
                        <h3 className={styles.sectionTitle}>创建新房间</h3>
                        <div className={styles.createDescription}>创建房间后分享房间 ID，邀请伙伴一起编辑。</div>
                        <div className={styles.inputGroup}>
                            <label className={styles.label}>房间名</label>
                            <input
                                className={styles.input}
                                placeholder="给房间起个名字…"
                                value={this.state.roomName}
                                onChange={e => this.setState({roomName: e.target.value})}
                                maxLength={24}
                            />
                        </div>
                        <div className={styles.inputGroup}>
                            <label className={styles.label}>密码 <span className={styles.optional}>（可选）</span></label>
                            <input
                                className={styles.input}
                                type="password"
                                placeholder="留空则凭房间名即可加入"
                                value={this.state.password}
                                onChange={e => this.setState({password: e.target.value})}
                            />
                        </div>
                        <div className={styles.privacySelector} role="radiogroup">
                            <button
                                className={classNames(styles.privacyOption, {[styles.privacyOptionActive]: type === 'edit'})}
                                role="radio"
                                aria-checked={type === 'edit'}
                                onClick={() => this.setState({type: 'edit'})}
                            >
                                <div className={styles.privacyCardTitle}>协同编辑</div>
                                <div className={styles.privacyCardDesc}>成员可以修改作品，积木与造型实时同步。</div>
                            </button>
                            <button
                                className={classNames(styles.privacyOption, {[styles.privacyOptionActive]: type === 'view'})}
                                role="radio"
                                aria-checked={type === 'view'}
                                onClick={() => this.setState({type: 'view'})}
                            >
                                <div className={styles.privacyCardTitle}>仅供参观</div>
                                <div className={styles.privacyCardDesc}>成员只能观看与游玩，无法编辑作品。</div>
                            </button>
                        </div>
                        <button className={styles.secondaryButton} onClick={this.create} disabled={!this.state.roomName.trim()}>创建房间</button>
                        <div className={styles.privacyNotice}>
                            <div className={styles.privacyNoticeIcon}><WarnIcon size={14} /></div>
                            <div>加入者在进入前需要你同意；加入后可以看到彼此的 IP 地址。</div>
                        </div>
                    </div>
                </div>
            </div>
        );
    }

    /* ---------- BILUP：连接 / 同步中 ---------- */
    renderConnectingStep () {
        const {snap, syncProgress} = this.state;
        let pct = null;
        if (snap.status === 'loading' && syncProgress && syncProgress.total > 0) {
            pct = Math.min(100, Math.round((syncProgress.done / syncProgress.total) * 100));
        }
        return (
            <div className={styles.body}>
                {this.renderAlphaBanner()}
                <div className={styles.connecting}>
                    <div className={styles.spinner} />
                    <div>{snap.status === 'loading' ? '正在同步作品与积木…' : '正在连接房间…'}</div>
                    {pct !== null && (
                        <React.Fragment>
                            <div className={styles.syncBar}><div className={styles.syncFill} style={{width: pct + '%'}} /></div>
                            <div className={styles.serverText}>已同步 {pct}%</div>
                        </React.Fragment>
                    )}
                    <div className={styles.serverText}>信号服务器：{snap.server || '—'}</div>
                    <div className={styles.buttonGroup}>
                        <button className={styles.secondaryButton} onClick={this.leave}>取消</button>
                    </div>
                </div>
            </div>
        );
    }

    /* ---------- BILUP：等待房主审批 ---------- */
    renderPendingApprovalStep () {
        const {snap} = this.state;
        return (
            <div className={styles.body}>
                {this.renderAlphaBanner()}
                <div className={styles.header}>
                    <LinkIcon size={22} className={styles.headerIcon} />
                    <h2 className={styles.headerText}>等待房主同意</h2>
                </div>
                <div className={styles.description}>你加入该房间的请求已发送给房主，请稍候。</div>
                <div className={styles.buttonGroup}>
                    <button className={styles.secondaryButton} onClick={this.leave}>取消请求</button>
                </div>
                {snap.error && <div className={styles.error}>{snap.error}</div>}
            </div>
        );
    }

    /* ---------- BILUP：房间内 ---------- */
    renderConnectedStep () {
        const {snap} = this.state;
        const isHost = snap.role === 'host';
        const pending = snap.joinRequests || [];
        const users = snap.users || [];
        return (
            <div className={styles.body}>
                {this.renderAlphaBanner()}
                <div className={styles.header}>
                    <LinkIcon size={22} className={styles.headerIcon} />
                    <h2 className={styles.headerText}>房间：{snap.config.roomId || snap.config.roomName}</h2>
                    <button className={styles.settingsButton} onClick={this.showSettings} title="连接设置"><SettingsIcon size={18} /></button>
                </div>

                <div className={styles.connectedInfo}>
                    <div className={styles.status}><span className={styles.statusIndicator} /> 已连接 · {users.length} 人在线 · 作品实时同步中</div>
                </div>

                <div className={styles.usersSectionWrapper}>
                    <div className={styles.usersSection}>
                        <h3 className={styles.sectionTitle}>在线成员</h3>
                        <div className={styles.usersList}>
                            {users.map(u => (
                                <div key={u.id} className={classNames(styles.userItem, {[styles.currentUser]: u.isMe})}>
                                    {this.renderUserIcon(u, u.host)}
                                    <span className={styles.username}>
                                        {u.name}
                                        {u.host && <span className={styles.hostBadge}>房主</span>}
                                        {u.isMe && <span className={styles.youBadge}>你</span>}
                                    </span>
                                    <span className={styles.userActivity}>{u.host ? '房主' : (u.mode === 'p2p' ? 'P2P 直连' : '中继连接')}{u.rtt ? ' · ' + u.rtt + 'ms' : ''}</span>
                                    {isHost && !u.isMe && (
                                        <button
                                            className={styles.kickButton}
                                            onClick={() => this.kickUser(u.id)}
                                            title={this.state.confirmKick === u.id ? '再次点击确认踢出' : '踢出房间'}
                                        >
                                            <KickIcon size={12} className={styles.kickIcon} />
                                            {this.state.confirmKick === u.id ? '确认' : '踢出'}
                                        </button>
                                    )}
                                </div>
                            ))}
                        </div>
                        <h4 className={styles.chatHint}>协作时按 <strong>/</strong> 打开聊天</h4>
                    </div>
                </div>

                {isHost && pending.length > 0 && (
                    <div className={styles.requestsSection}>
                        <h3 className={styles.sectionTitle}>待处理的加入申请（{pending.length}）</h3>
                        <div className={styles.requestsList}>
                            {pending.map(req => (
                                <div key={req.id} className={styles.requestItem}>
                                    <div className={styles.requesterInfo}>
                                        {this.renderUserIcon(req, false)}
                                        <span className={styles.username}>{req.name}</span>
                                    </div>
                                    <div className={styles.requestActions}>
                                        <button className={styles.approveButton} onClick={() => this.respondJoin(req.id, true)}>同意</button>
                                        <button className={styles.denyButton} onClick={() => this.respondJoin(req.id, false)}>拒绝</button>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                )}

                <div className={styles.privacySection}>
                    <h3 className={styles.sectionTitle}>协作方式</h3>
                    <div className={styles.privacySelector} role="radiogroup">
                        <div className={classNames(styles.privacyOption, styles.privacyOptionReadonly, {[styles.privacyOptionActive]: snap.config.type !== 'view'})}>
                            <div className={styles.privacyCardTitle}>协同编辑</div>
                            <div className={styles.privacyCardDesc}>成员可以修改作品，积木与造型实时同步。</div>
                        </div>
                        <div className={classNames(styles.privacyOption, styles.privacyOptionReadonly, {[styles.privacyOptionActive]: snap.config.type === 'view'})}>
                            <div className={styles.privacyCardTitle}>仅供参观</div>
                            <div className={styles.privacyCardDesc}>成员只能观看与游玩，无法编辑作品。</div>
                        </div>
                    </div>
                </div>

                <div className={styles.connectedActions}>
                    <div className={styles.primaryActions}>
                        <button className={styles.primaryButton} onClick={this.copyUrl}>
                            <CopyIcon size={16} className={styles.buttonIcon} />
                            {this.state.copied ? '已复制房间链接' : '复制房间链接分享'}
                        </button>
                    </div>
                    <div className={styles.secondaryActions}>
                        <button className={styles.dangerButton} onClick={this.leave}>离开房间</button>
                    </div>
                </div>
            </div>
        );
    }

    /* ---------- BILUP：连接设置 ---------- */
    renderSettingsStep () {
        const {snap} = this.state;
        const isHost = snap.role === 'host' && snap.status === 'connected';
        return (
            <div className={styles.body}>
                <div className={styles.header}>
                    <SettingsIcon size={22} className={styles.headerIcon} />
                    <h2 className={styles.headerText}>连接设置</h2>
                    <button className={styles.closeButton} onClick={this.closeSettings} title="关闭设置"><CloseIcon size={18} /></button>
                </div>

                <div className={styles.settingsSection}>
                    <h3 className={styles.sectionTitle}>昵称</h3>
                    <div className={styles.inputGroup}>
                        <label className={styles.label}>你的昵称</label>
                        <input
                            className={styles.input}
                            value={this.state.nameDraft}
                            onChange={e => this.setState({nameDraft: e.target.value})}
                            onKeyDown={e => { if (e.key === 'Enter') this.saveName(); }}
                        />
                    </div>
                    <div className={styles.buttonGroup}>
                        <button className={styles.primaryButton} onClick={this.saveName}>保存昵称</button>
                    </div>
                </div>

                <div className={styles.settingsSection}>
                    <h3 className={styles.sectionTitle}>信号服务器</h3>
                    <div className={styles.inputGroup}>
                        <label className={styles.label}>当前节点</label>
                        <input className={styles.input} value={snap.server || '—'} readOnly />
                    </div>
                    {snap.config && snap.config.roomName && (
                        <div className={styles.inputGroup}>
                            <label className={styles.label}>房间</label>
                            <input className={styles.input} value={snap.config.roomName} readOnly />
                        </div>
                    )}
                </div>

                {snap.status === 'connected' && (
                    <div className={styles.settingsSection}>
                        <h3 className={styles.sectionTitle}>权限</h3>
                        {isHost ? (
                            <React.Fragment>
                                <div className={styles.inputGroup}>
                                    <label className={styles.label}>全局权限（对未单独设置的成员生效）</label>
                                    <div className={styles.permGrid}>
                                        {PERMISSION_KEYS.map(key => (
                                            <label className={styles.checkboxLabel} key={key}>
                                                <input
                                                    type="checkbox"
                                                    className={styles.checkbox}
                                                    checked={snap.permissions[key] !== false}
                                                    onChange={e => this.engine.setGlobalPermission(key, e.target.checked)}
                                                />
                                                {PERMISSION_LABELS[key]}
                                            </label>
                                        ))}
                                    </div>
                                </div>
                                {(snap.users || []).filter(u => !u.isMe).map(u => (
                                    <div className={styles.inputGroup} key={u.id}>
                                        <label className={styles.label}>{u.name} 的权限</label>
                                        <div className={styles.permGrid}>
                                            {PERMISSION_KEYS.map(key => (
                                                <label className={styles.checkboxLabel} key={key}>
                                                    <input
                                                        type="checkbox"
                                                        className={styles.checkbox}
                                                        checked={(u.permissions || {})[key] !== false}
                                                        onChange={e => this.engine.setUserPermission(u.id, key, e.target.checked)}
                                                    />
                                                    {PERMISSION_LABELS[key]}
                                                </label>
                                            ))}
                                        </div>
                                    </div>
                                ))}
                            </React.Fragment>
                        ) : (
                            <div className={styles.inputGroup}>
                                <label className={styles.label}>我的权限</label>
                                <div className={styles.permGrid}>
                                    {PERMISSION_KEYS.map(key => (
                                        <span className={classNames(styles.permChip, {[styles.permOff]: !((snap.me && snap.me.permissions || {})[key])})} key={key}>
                                            {PERMISSION_LABELS[key]}
                                        </span>
                                    ))}
                                </div>
                            </div>
                        )}
                    </div>
                )}

                <div className={styles.settingsActions}>
                    <button className={styles.secondaryButton} onClick={this.closeSettings}>返回</button>
                </div>
            </div>
        );
    }

    /* ---------- BILUP：错误 ---------- */
    renderErrorStep () {
        const {snap} = this.state;
        return (
            <div className={styles.body}>
                {this.renderAlphaBanner()}
                <div className={styles.connecting}>
                    <div className={styles.error}><WarnIcon size={20} /> {snap.error || '连接失败'}</div>
                    <div className={styles.buttonGroup}>
                        <button className={styles.secondaryButton} onClick={this.leave}>返回</button>
                    </div>
                </div>
            </div>
        );
    }

    render () {
        if (!this.state.open) return null;
        const {snap} = this.state;
        let content;
        if (this.state.showSettings) content = this.renderSettingsStep();
        else if (snap.status === 'idle') content = this.renderJoinStep();
        else if (snap.status === 'joining') content = this.renderPendingApprovalStep();
        else if (snap.status === 'loading') content = this.renderConnectingStep();
        else if (snap.status === 'connected') content = this.renderConnectedStep();
        else content = this.renderErrorStep();

        return (
            <AstoWindow
                title="实时协作"
                icon={<LinkIcon size={18} />}
                initialWidth={600}
                initialHeight={720}
                minWidth={480}
                minHeight={520}
                onRequestClose={this.closePanel}
            >
                <div className={styles.scroll}>{content}</div>
            </AstoWindow>
        );
    }
}

AstoCollabWindow.propTypes = {};
export default AstoCollabWindow;
