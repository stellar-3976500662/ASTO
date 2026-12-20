import React from 'react';
import classNames from 'classnames';

import styles from './asto-collab-chat.css';
import AstoWindow from '../asto-window/asto-window.jsx';
import {getCollabEngine} from '../../lib/asto-collab';
import {on as busOn, emit as busEmit} from '../../lib/asto-tools-bus';

const ChatIcon = () => (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
    </svg>
);
const SendIcon = () => (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <line x1="22" y1="2" x2="11" y2="13" /><polygon points="22 2 15 22 11 13 2 9 22 2" />
    </svg>
);

function formatTime (ts) {
    try { return new Date(ts).toLocaleTimeString('zh-CN', {hour: '2-digit', minute: '2-digit'}); } catch (e) { return ''; }
}

/**
 * 左侧工具栏里的消息按钮（作为 TabList 子元素渲染）。
 * 仅协作中显示。
 */
export class AstoCollabChatButton extends React.Component {
    constructor (props) {
        super(props);
        this.engine = getCollabEngine();
        this.state = {active: false, unread: 0};
    }

    componentDidMount () {
        this.unsub = this.engine.subscribe(snap => {
            const active = snap.status === 'connected';
            if (active !== this.state.active) this.setState({active});
        });
        this.unsubUnread = busOn('collab:unread', ({count}) => this.setState({unread: count}));
    }

    componentWillUnmount () {
        if (this.unsub) this.unsub();
        if (this.unsubUnread) this.unsubUnread();
    }

    render () {
        if (!this.state.active) return null;
        return (
            <button
                className={styles.railButton}
                title="协作消息"
                onClick={() => busEmit('collab:chat-open')}
            >
                <ChatIcon />
                {this.state.unread > 0 && <span className={styles.unreadBadge}>{this.state.unread}</span>}
            </button>
        );
    }
}

/**
 * 聊天主组件：弹窗 + / 键跟随鼠标输入框 + 左上角消息气泡。
 */
class AstoCollabChat extends React.Component {
    constructor (props) {
        super(props);
        this.engine = getCollabEngine();
        this.state = {
            open: false,
            snap: this.engine.snapshot(),
            input: '',
            quickInput: '',
            quick: null, // {x, y}
            bubbles: [] // 左上角气泡
        };
        ['onEngine', 'onOpen', 'onChat', 'onKeyDown', 'onMouseMove', 'submit', 'submitQuick'].forEach(k => { this[k] = this[k].bind(this); });
        this.unread = 0;
        this.state.quick = null;
    }

    componentDidMount () {
        this.unsub = this.engine.subscribe(this.onEngine);
        this.unsubOpen = busOn('collab:chat-open', this.onOpen);
        this.unsubChat = this.engine.on('chat', this.onChat);
        window.addEventListener('keydown', this.onKeyDown);
    }

    componentWillUnmount () {
        if (this.unsub) this.unsub();
        if (this.unsubOpen) this.unsubOpen();
        if (this.unsubChat) this.unsubChat();
        window.removeEventListener('keydown', this.onKeyDown);
    }

    onEngine (snap) {
        this.setState({snap});
    }

    onOpen () {
        this.unread = 0;
        busEmit('collab:unread', {count: 0});
        this.setState({open: true});
    }

    onChat (msg) {
        if (msg.mine) return;
        // 左上角气泡（若弹窗没开）
        if (!this.state.open) {
            const bubble = {...msg, id: msg.id + '-b'};
            this.setState(s => ({bubbles: [...s.bubbles.slice(-2), bubble]}));
            setTimeout(() => this.setState(s => ({bubbles: s.bubbles.filter(b => b.id !== bubble.id)})), 6000);
            this.unread += 1;
            busEmit('collab:unread', {count: this.unread});
        }
    }

    onMouseMove (e) {
        if (this.state.quick) this.setState({quick: {x: e.clientX, y: e.clientY}});
    }

    onKeyDown (e) {
        const active = this.engine.status === 'connected';
        if (!active) return;
        const tag = (e.target && e.target.tagName || '').toLowerCase();
        const typing = tag === 'input' || tag === 'textarea' || (e.target && e.target.isContentEditable);
        // 空闲时按 / 弹出跟随鼠标输入框
        if (e.key === '/' && !typing && !this.state.quick && !this.state.open) {
            e.preventDefault();
            this.setState({quick: {x: 200, y: 200}, quickInput: ''});
            window.addEventListener('mousemove', this.onMouseMove);
            setTimeout(() => this.quickInputRef && this.quickInputRef.focus(), 0);
            return;
        }
        if (this.state.quick) {
            if (e.key === 'Escape') {
                this.closeQuick();
            } else if (e.key === 'Enter') {
                e.preventDefault();
                this.submitQuick();
            }
        }
    }

    closeQuick () {
        window.removeEventListener('mousemove', this.onMouseMove);
        this.setState({quick: null, quickInput: ''});
    }

    submit () {
        if (!this.state.input.trim()) return;
        this.engine.sendChat(this.state.input);
        this.setState({input: ''});
    }

    submitQuick () {
        if (this.state.quickInput.trim()) this.engine.sendChat(this.state.quickInput);
        this.closeQuick();
    }

    renderBubbles () {
        if (!this.state.bubbles.length) return null;
        return (
            <div className={styles.bubbleLayer}>
                {this.state.bubbles.map(b => (
                    <div className={styles.bubble} key={b.id} onClick={() => { this.setState(s => ({bubbles: s.bubbles.filter(x => x.id !== b.id)})); this.onOpen(); }}>
                        <div className={styles.bubbleName}>{b.name}</div>
                        <div className={styles.bubbleText}>{b.text}</div>
                    </div>
                ))}
            </div>
        );
    }

    renderQuick () {
        if (!this.state.quick) return null;
        const style = {left: Math.min(this.state.quick.x, window.innerWidth - 280), top: Math.min(this.state.quick.y, window.innerHeight - 80)};
        return (
            <div className={styles.quickInput} style={style}>
                <span className={styles.quickSlash}>/</span>
                <input
                    ref={ref => { this.quickInputRef = ref; }}
                    value={this.state.quickInput}
                    onChange={e => this.setState({quickInput: e.target.value})}
                    placeholder="输入消息，回车发送…"
                />
                <button onClick={this.submitQuick} title="发送"><SendIcon /></button>
            </div>
        );
    }

    render () {
        const {snap} = this.state;
        return (
            <React.Fragment>
                {this.renderBubbles()}
                {this.renderQuick()}
                {this.state.open && (
                    <AstoWindow
                        title="协作消息"
                        icon={<ChatIcon />}
                        initialWidth={380}
                        initialHeight={520}
                        minWidth={320}
                        minHeight={360}
                        onRequestClose={() => this.setState({open: false})}
                    >
                        <div className={styles.chat}>
                            <div className={styles.messages}>
                                {snap.messages.length === 0 && <div className={styles.empty}>暂无消息，发送一条打个招呼吧</div>}
                                {snap.messages.map(m => (
                                    <div className={classNames(styles.msg, {[styles.mine]: m.mine})} key={m.id}>
                                        <div className={styles.meta}>
                                            <span className={styles.name}>{m.name}</span>
                                            <span className={styles.time}>{formatTime(m.ts)}</span>
                                        </div>
                                        <div className={styles.bubble}>{m.text}</div>
                                    </div>
                                ))}
                            </div>
                            <div className={styles.inputRow}>
                                <input
                                    value={this.state.input}
                                    onChange={e => this.setState({input: e.target.value})}
                                    onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); this.submit(); } }}
                                    placeholder="输入消息，回车发送…"
                                />
                                <button onClick={this.submit} title="发送"><SendIcon /></button>
                            </div>
                        </div>
                    </AstoWindow>
                )}
            </React.Fragment>
        );
    }
}

export default AstoCollabChat;
