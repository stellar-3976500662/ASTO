/**
 * Bilup 协作内核的传输适配：用 ASTO 自己的 MQTT 节点替代第三方 PeerJS 信令服务。
 *
 * 对外提供 PeerJS 的 Peer / DataConnection 接口，因此 Bilup 的协作内核
 * （协议、房间会话、OP 同步、快照分块、光标、聊天、审批）可以原样使用，
 * 不需要为了传输层改动任何协作逻辑。
 *
 * 服务器来自 asto-collab-mqtt.js 的 DEFAULT_SERVER（EMQX 节点，可配置回退），
 * 不连接 Bilup 原版的第三方 PeerJS 信令服务或公共云信令。
 */
import {MqttClient, DEFAULT_SERVER, roomTopic, randId} from '../asto-collab-mqtt';

const FALLBACK_SERVERS = [
    DEFAULT_SERVER,
    'wss://broker-cn.emqx.io:8084/mqtt',
    'wss://broker.hivemq.com:8884/mqtt'
];

/** 从 Bilup 生成的 peer id 中解析房间号，用于 MQTT topic 隔离 */
function roomFromPeerId (id) {
    const match = /^ASTO-collab-(.+)-(?:host|user-)/.exec(String(id || ''));
    return match ? match[1] : '';
}

function serversFromConfig (config) {
    if (config && config.host) {
        const secure = config.secure !== false;
        const scheme = secure ? 'wss' : 'ws';
        const port = config.port ? ':' + config.port : (secure ? ':443' : ':80');
        const path = config.path && config.path !== '/' ? config.path : '/mqtt';
        return [`${scheme}://${config.host}${port}${path}`].concat(FALLBACK_SERVERS);
    }
    return FALLBACK_SERVERS.slice();
}

class MqttDataConnection {
    constructor (peerId, metadata, peer) {
        this.peer = peerId;
        this.metadata = metadata || {};
        this.open = false;
        this.dataChannel = null;
        this.bufferSize = 0;
        this._mqttPeer = peer;
        this._listeners = new Map();
    }

    on (event, fn) {
        if (!this._listeners.has(event)) this._listeners.set(event, new Set());
        this._listeners.get(event).add(fn);
        return this;
    }

    off (event, fn) {
        const set = this._listeners.get(event);
        if (set) set.delete(fn);
        return this;
    }

    emit (event, ...args) {
        const set = this._listeners.get(event);
        if (set) set.forEach(fn => {
            try {
                fn(...args);
            } catch (e) {
                console.error('[Collab/MQTT] connection listener error', e);
            }
        });
    }

    send (data) {
        if (!this.open) return false;
        return this._mqttPeer._sendData(this, data);
    }

    close () {
        if (!this.open && !this._mqttPeer._conns.has(this.peer)) return;
        this.open = false;
        this._mqttPeer._closeConn(this);
    }
}

export default class MqttPeer {
    constructor (id, config) {
        this.id = id;
        this.destroyed = false;
        this._room = roomFromPeerId(id);
        this._topic = roomTopic(this._room || 'asto-collab');
        this._servers = serversFromConfig(config);
        this._serverIndex = 0;
        this._client = null;
        this._conns = new Map();
        this._pendingDials = new Map();
        this._listeners = new Map();
        this._clientId = 'asto-c-' + randId();
        this._open();
    }

    on (event, fn) {
        if (!this._listeners.has(event)) this._listeners.set(event, new Set());
        this._listeners.get(event).add(fn);
        return this;
    }

    off (event, fn) {
        const set = this._listeners.get(event);
        if (set) set.delete(fn);
        return this;
    }

    emit (event, ...args) {
        const set = this._listeners.get(event);
        if (set) set.forEach(fn => {
            try {
                fn(...args);
            } catch (e) {
                console.error('[Collab/MQTT] peer listener error', e);
            }
        });
    }

    _open () {
        if (this.destroyed) return;
        const url = this._servers[this._serverIndex % this._servers.length];
        const client = new MqttClient(url, this._clientId);
        this._client = client;
        let switched = false;
        const fallback = err => {
            if (this.destroyed || switched) return;
            switched = true;
            try {
                client.close();
            } catch (e) { /* ignore */ }
            if (this._serverIndex < this._servers.length - 1) {
                this._serverIndex++;
                this._open();
            } else {
                this.emit('error', {type: 'server-error', message: err && err.message || '无法连接协作服务器'});
            }
        };
        client.onOpen = () => client.subscribe(this._topic);
        client.onSubscribed = () => this.emit('open', this.id);
        client.onMessage = (_topic, payload) => this._onMessage(payload);
        client.onClose = () => {
            if (this.destroyed) return;
            this.emit('disconnected');
        };
        client.onError = fallback;
        client.connect().catch(fallback);
    }

    reconnect () {
        if (this.destroyed) return;
        try {
            if (this._client) this._client.close();
        } catch (e) { /* ignore */ }
        this._open();
    }

    destroy () {
        if (this.destroyed) return;
        this.destroyed = true;
        this._conns.forEach(conn => this._publish({t: 'close', from: this.id, to: conn.peer}));
        this._pendingDials.forEach(entry => clearTimeout(entry.timer));
        this._pendingDials.clear();
        this._conns.clear();
        try {
            if (this._client) this._client.close();
        } catch (e) { /* ignore */ }
        this._client = null;
        this._listeners.clear();
    }

    connect (remoteId, options) {
        const opts = options || {};
        const conn = new MqttDataConnection(remoteId, opts.metadata, this);
        const timer = setTimeout(() => {
            this._pendingDials.delete(remoteId);
            conn.emit('error', {type: 'peer-unavailable'});
        }, 12000);
        this._pendingDials.set(remoteId, {conn, timer});
        this._publish({t: 'dial', from: this.id, to: remoteId, metadata: opts.metadata || {}});
        return conn;
    }

    _publish (msg) {
        if (!this._client || !this._client.connected) return false;
        try {
            return this._client.publish(this._topic, JSON.stringify(msg));
        } catch (e) {
            return false;
        }
    }

    _sendData (conn, data) {
        return this._publish({t: 'data', from: this.id, to: conn.peer, data});
    }

    _closeConn (conn) {
        this._publish({t: 'close', from: this.id, to: conn.peer});
        this._conns.delete(conn.peer);
        conn.emit('close');
    }

    _ensureIncoming (from, metadata) {
        let conn = this._conns.get(from);
        if (conn) return conn;
        conn = new MqttDataConnection(from, metadata, this);
        conn.open = true;
        this._conns.set(from, conn);
        this.emit('connection', conn);
        return conn;
    }

    _onMessage (payload) {
        if (this.destroyed) return;
        let msg;
        try {
            msg = JSON.parse(payload);
        } catch (e) {
            return;
        }
        if (!msg || msg.to !== this.id || !msg.from) return;
        switch (msg.t) {
            case 'dial': {
                const conn = this._ensureIncoming(msg.from, msg.metadata);
                this._publish({t: 'dial-ack', from: this.id, to: msg.from});
                return conn;
            }
            case 'dial-ack': {
                const entry = this._pendingDials.get(msg.from);
                if (!entry) return;
                clearTimeout(entry.timer);
                this._pendingDials.delete(msg.from);
                entry.conn.open = true;
                this._conns.set(msg.from, entry.conn);
                entry.conn.emit('open');
                return;
            }
            case 'data': {
                const conn = this._ensureIncoming(msg.from, {});
                conn.emit('data', msg.data);
                return;
            }
            case 'close': {
                const conn = this._conns.get(msg.from);
                if (conn) {
                    conn.open = false;
                    this._conns.delete(msg.from);
                    conn.emit('close');
                }
                return;
            }
        }
    }
}
