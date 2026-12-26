/**
 * ASTO 实时协作内核 —— 完整移植自 Bilup 协作服务（collaboration service）。
 *
 * 包含 Bilup 原版的全部协作能力：
 *  - 工业级 OP 协议（block-event / sprite / costume / sound / extension / blocks-share）
 *  - Host/Client 序列号会话、OP 日志与断点续传、严格按序应用与缺帧恢复
 *  - 作品与素材快照分块传输、审批与踢人、房间公开/私有、成员列表
 *  - 实时协作光标、编辑活动提示、协作聊天（快捷键唤起）
 *  - 连接心跳、断线重连、房主重新加入
 *
 * 与 Bilup 的区别：传输层由第三方 PeerJS 信令服务改成 ASTO 自己的
 * MQTT 节点（见 ./mqtt-peer.js），协作逻辑与协议保持原样；MQTT 节点配置
 * 与积木 OP 频率限制均直接写在本源码的类与常量实现中。
 */
import MqttPeer from './mqtt-peer';
import {CURSOR_ICON, parseShortcut, getAvatarUrl, createSafetyRestorePoint} from './helpers';

"use strict";

var o = class {
    constructor() {
        this._listeners = new Map;
    }
    on(e, t) {
        return this._listeners.has(e) || this._listeners.set(e, []), this._listeners.get(e).push(t), 
        this;
    }
    off(e, t) {
        const n = this._listeners.get(e);
        if (!n) return this;
        const o = n.indexOf(t);
        return -1 !== o && n.splice(o, 1), 0 === n.length && this._listeners.delete(e), 
        this;
    }
    once(e, t) {
        var n = this;
        const o = function() {
            n.off(e, o), t(...arguments);
        };
        return this.on(e, o);
    }
    emit(e) {
        for (var t = arguments.length, n = new Array(t > 1 ? t - 1 : 0), o = 1; o < t; o++) n[o - 1] = arguments[o];
        const a = this._listeners.get(e);
        return !!a && (a.slice().forEach(t => {
            try {
                t(...n);
            } catch (t) {
                console.error('[Collab] Listener for "'.concat(e, '" threw:'), t);
            }
        }), !0);
    }
    removeAllListeners(e) {
        return void 0 === e ? this._listeners.clear() : this._listeners.delete(e), this;
    }
    listenerCount(e) {
        const t = this._listeners.get(e);
        return t ? t.length : 0;
    }
};

const i = "op", s = "propose", l = "reject", c = "ctrl", d = "snapshot", u = "asset", p = "presence", m = {
    BLOCK_EVENT: "block-event",
    BLOCKS_SHARE: "blocks-share",
    TARGET_UPDATE: "target-update",
    SPRITE_ADD: "sprite-add",
    SPRITE_DELETE: "sprite-delete",
    SPRITE_RENAME: "sprite-rename",
    SPRITE_REORDER: "sprite-reorder",
    COSTUME_ADD: "costume-add",
    COSTUME_DELETE: "costume-delete",
    COSTUME_RENAME: "costume-rename",
    COSTUME_SELECT: "costume-select",
    COSTUME_REORDER: "costume-reorder",
    COSTUME_DUPLICATE: "costume-duplicate",
    COSTUME_UPDATE: "costume-update",
    SOUND_ADD: "sound-add",
    SOUND_DELETE: "sound-delete",
    SOUND_RENAME: "sound-rename",
    SOUND_REORDER: "sound-reorder",
    SOUND_DUPLICATE: "sound-duplicate",
    SOUND_UPDATE: "sound-update",
    EXTENSION_LOAD: "extension-load",
    EXTENSION_REMOVE: "extension-remove",
    EXTENSION_REORDER: "extension-reorder"
}, h = {
    HELLO: "hello",
    JOIN_REQUEST: "join-request",
    JOIN_APPROVED: "join-approved",
    JOIN_DENIED: "join-denied",
    JOIN_CANCELLED: "join-cancelled",
    USERS_LIST: "users-list",
    USER_JOINED: "user-joined",
    USER_LEFT: "user-left",
    USERNAME_CHANGE: "username-change",
    KICK: "kick",
    PRIVACY_CHANGED: "privacy-changed",
    OPS_REQUEST: "ops-request",
    RESYNC_REQUIRED: "resync-required",
    SESSION_READY: "session-ready",
    HOST_LOADING_START: "host-loading-start",
    HOST_LOADING_PROGRESS: "host-loading-progress",
    HOST_LOADING_COMPLETE: "host-loading-complete",
    PING: "ping",
    PONG: "pong"
}, g = {
    OP_REJECT: "op-reject"
}, b = {
    REQUEST: "snapshot-request",
    BEGIN: "snapshot-begin",
    CHUNK: "snapshot-chunk",
    ACK: "snapshot-ack",
    COMPLETE: "snapshot-complete",
    PUSH: "snapshot-push",
    PUSH_COMPLETE: "snapshot-push-complete"
}, f = {
    REQUEST: "asset-request",
    BEGIN: "asset-begin",
    CHUNK: "asset-chunk",
    UNAVAILABLE: "asset-unavailable"
}, y = {
    CURSOR: "cursor",
    CURSOR_LEAVE: "cursor-leave",
    CURSOR_CHAT: "cursor-chat",
    EDITING_TARGET: "editing-target"
}, v = {
    [i]: new Set(Object.values(m)),
    [s]: new Set(Object.values(m)),
    [l]: new Set(Object.values(g)),
    [c]: new Set(Object.values(h)),
    [d]: new Set(Object.values(b)),
    [u]: new Set(Object.values(f)),
    [p]: new Set(Object.values(y))
}, w = 1024, _ = 60, k = 64, S = 500, x = 200, M = 128, E = 1048576, C = 8388608, I = 262144, j = 65536, T = 536870912, N = 512, O = 128, D = 16384, A = e => !("object" != typeof e || null === e || Array.isArray(e) || e instanceof ArrayBuffer || ArrayBuffer.isView(e)), R = (e, t) => "string" == typeof e && e.length > 0 && e.length <= t, L = (e, t) => void 0 === e || "string" == typeof e && e.length <= t, P = e => "number" == typeof e && Number.isInteger(e) && e >= 0, z = e => "number" == typeof e && isFinite(e), B = e => (e => e instanceof ArrayBuffer || ArrayBuffer.isView(e))(e) ? (e => (ArrayBuffer, 
e.byteLength))(e) <= I : "string" == typeof e && e.length <= Math.ceil(1.4 * I), U = e => A(e) && R(e.id, M) && R(e.username, _) && L(e.handle, _) && "boolean" == typeof e.isHost, F = e => "string" == typeof e && /^[a-f0-9]{32}\.[a-z0-9]{1,10}$/i.test(e), G = e => void 0 === e || Array.isArray(e) && e.length <= N && e.every(F), W = {
    [m.BLOCK_EVENT]: e => A(e.event) ? R(e.event.type, w) ? L(e.event.xml, E) ? L(e.targetId, M) ? null : "invalid targetId" : "block event xml too large" : "block event missing type" : "block-event requires an event object",
    [m.TARGET_UPDATE]: e => {
        if (!R(e.targetId, M)) return "target-update requires targetId";
        if (!A(e.props)) return "target-update requires props object";
        const t = [ "x", "y", "direction", "size", "visible", "rotationStyle", "draggable" ];
        for (const n of Object.keys(e.props)) {
            if (-1 === t.indexOf(n)) return "target-update prop not allowed: ".concat(n);
            const o = e.props[n];
            if (!("visible" === n || "draggable" === n ? "boolean" == typeof o : "rotationStyle" === n ? R(o, w) : z(o))) return "target-update prop invalid: ".concat(n);
        }
        return null;
    },
    [m.SPRITE_ADD]: e => R(e.targetId, M) ? A(e.spriteJson) || R(e.spriteJson, E) ? G(e.assetRefs) ? null : "invalid assetRefs" : "sprite-add requires spriteJson" : "sprite-add requires targetId",
    [m.SPRITE_DELETE]: e => R(e.targetId, M) ? null : "sprite-delete requires targetId",
    [m.SPRITE_RENAME]: e => R(e.targetId, M) ? R(e.name, w) ? null : "sprite-rename requires name" : "sprite-rename requires targetId",
    [m.SPRITE_REORDER]: e => R(e.targetId, M) ? P(e.newIndex) ? null : "sprite-reorder requires newIndex" : "sprite-reorder requires targetId",
    [m.COSTUME_ADD]: e => R(e.targetId, M) ? A(e.costume) ? G(e.assetRefs) ? null : "invalid assetRefs" : "costume-add requires costume object" : "costume-add requires targetId",
    [m.COSTUME_DELETE]: e => R(e.targetId, M) ? P(e.index) ? null : "costume-delete requires index" : "costume-delete requires targetId",
    [m.COSTUME_RENAME]: e => R(e.targetId, M) ? P(e.index) ? R(e.name, w) ? null : "costume-rename requires name" : "costume-rename requires index" : "costume-rename requires targetId",
    [m.COSTUME_SELECT]: e => R(e.targetId, M) ? P(e.index) ? null : "costume-select requires index" : "costume-select requires targetId",
    [m.COSTUME_REORDER]: e => R(e.targetId, M) ? P(e.oldIndex) ? P(e.newIndex) ? null : "costume-reorder requires newIndex" : "costume-reorder requires oldIndex" : "costume-reorder requires targetId",
    [m.SOUND_ADD]: e => R(e.targetId, M) ? A(e.sound) ? G(e.assetRefs) ? null : "invalid assetRefs" : "sound-add requires sound object" : "sound-add requires targetId",
    [m.SOUND_DELETE]: e => R(e.targetId, M) ? P(e.index) ? null : "sound-delete requires index" : "sound-delete requires targetId",
    [m.SOUND_RENAME]: e => R(e.targetId, M) ? P(e.index) ? R(e.name, w) ? null : "sound-rename requires name" : "sound-rename requires index" : "sound-rename requires targetId",
    [m.SOUND_REORDER]: e => R(e.targetId, M) ? P(e.oldIndex) ? P(e.newIndex) ? null : "sound-reorder requires newIndex" : "sound-reorder requires oldIndex" : "sound-reorder requires targetId",
    [m.COSTUME_DUPLICATE]: e => R(e.targetId, M) ? P(e.index) ? null : "costume-duplicate requires index" : "costume-duplicate requires targetId",
    [m.SOUND_DUPLICATE]: e => R(e.targetId, M) ? P(e.index) ? null : "sound-duplicate requires index" : "sound-duplicate requires targetId",
    [m.COSTUME_UPDATE]: e => {
        if (!R(e.targetId, M)) return "costume-update requires targetId";
        if (!P(e.index)) return "costume-update requires index";
        if ("boolean" != typeof e.isVector) return "costume-update requires isVector";
        if (e.isVector) {
            if (!R(e.svg, C)) return "costume-update requires svg";
        } else if (!R(e.bitmapData, C)) return "costume-update requires bitmapData";
        return null;
    },
    [m.SOUND_UPDATE]: e => R(e.targetId, M) ? P(e.index) ? A(e.audioData) ? !P(e.audioData.numberOfChannels) || 0 === e.audioData.numberOfChannels || e.audioData.numberOfChannels > 8 ? "sound-update invalid channel count" : Array.isArray(e.audioData.channels) ? null : "sound-update requires channels" : "sound-update requires audioData" : "sound-update requires index" : "sound-update requires targetId",
    [m.BLOCKS_SHARE]: e => R(e.targetId, M) ? A(e.blocks) || Array.isArray(e.blocks) ? null : "blocks-share requires blocks" : "blocks-share requires targetId",
    [m.EXTENSION_LOAD]: e => R(e.extensionId, w) ? null : "extension-load requires extensionId",
    [m.EXTENSION_REMOVE]: e => R(e.extensionId, w) ? null : "extension-remove requires extensionId",
    [m.EXTENSION_REORDER]: e => R(e.extensionId, w) ? P(e.newIndex) ? null : "extension-reorder requires newIndex" : "extension-reorder requires extensionId",
    [g.OP_REJECT]: e => P(e.clientOpId) ? L(e.reason, x) ? null : "op-reject reason too long" : "op-reject requires clientOpId",
    [h.HELLO]: e => P(e.protocolVersion) ? R(e.username, _) ? L(e.handle, _) ? R(e.roomId, k) ? void 0 === e.lastAppliedSeq || P(e.lastAppliedSeq) ? null : "hello lastAppliedSeq must be a non-negative integer" : "hello requires roomId" : "hello handle must be a string" : "hello requires username" : "hello requires protocolVersion",
    [h.JOIN_REQUEST]: e => R(e.username, _) ? null : "join-request requires username",
    [h.JOIN_APPROVED]: e => R(e.hostUsername, _) ? null : "join-approved requires hostUsername",
    [h.JOIN_DENIED]: e => L(e.reason, x) ? null : "join-denied reason too long",
    [h.USERS_LIST]: e => !Array.isArray(e.users) || e.users.length > O ? "users-list requires users array" : e.users.every(U) ? null : "users-list contains invalid user",
    [h.USER_JOINED]: e => U(e.user) ? null : "user-joined requires user info",
    [h.USER_LEFT]: e => R(e.id, M) ? null : "user-left requires id",
    [h.USERNAME_CHANGE]: e => R(e.username, _) ? null : "username-change requires username",
    [h.KICK]: e => L(e.reason, x) ? null : "kick reason too long",
    [h.PRIVACY_CHANGED]: e => "public" === e.privacy || "private" === e.privacy ? null : "privacy-changed requires public|private",
    [h.OPS_REQUEST]: e => P(e.fromSeq) ? null : "ops-request requires fromSeq",
    [h.HOST_LOADING_PROGRESS]: e => z(e.progress) ? null : "host-loading-progress requires progress",
    [b.BEGIN]: e => {
        if (!R(e.transferId, M)) return "snapshot-begin requires transferId";
        if (!P(e.totalBytes) || e.totalBytes > T) return "snapshot-begin invalid totalBytes";
        if (!P(e.chunkCount) || e.chunkCount > j) return "snapshot-begin invalid chunkCount";
        if (!P(e.atSeq)) return "snapshot-begin requires atSeq";
        if (void 0 !== e.targetIds) {
            if (!Array.isArray(e.targetIds) || e.targetIds.length > 1e3) return "snapshot-begin invalid targetIds";
            for (const t of e.targetIds) if (!A(t) || !R(t.id, M) || !R(t.name, w) || "boolean" != typeof t.isStage) return "snapshot-begin invalid targetIds entry";
        }
        if (void 0 !== e.extensions) {
            if (!Array.isArray(e.extensions) || e.extensions.length > 64) return "snapshot-begin invalid extensions";
            for (const t of e.extensions) if (!A(t) || !R(t.id, D) || !L(t.url, D)) return "snapshot-begin invalid extensions entry";
        }
        return null;
    },
    [b.CHUNK]: e => R(e.transferId, M) ? P(e.index) ? B(e.data) ? null : "snapshot-chunk invalid data" : "snapshot-chunk requires index" : "snapshot-chunk requires transferId",
    [b.ACK]: e => R(e.transferId, M) ? P(e.index) ? null : "snapshot-ack requires index" : "snapshot-ack requires transferId",
    [b.COMPLETE]: e => R(e.transferId, M) ? null : "snapshot-complete requires transferId",
    [b.PUSH]: e => R(e.transferId, M) ? !P(e.totalBytes) || e.totalBytes > T ? "snapshot-push invalid totalBytes" : !P(e.chunkCount) || e.chunkCount > j ? "snapshot-push invalid chunkCount" : null : "snapshot-push requires transferId",
    [b.PUSH_COMPLETE]: e => R(e.transferId, M) ? null : "snapshot-push-complete requires transferId",
    [f.REQUEST]: e => !Array.isArray(e.md5exts) || 0 === e.md5exts.length || e.md5exts.length > N ? "asset-request requires md5exts array" : e.md5exts.every(F) ? null : "asset-request contains invalid md5ext",
    [f.BEGIN]: e => F(e.md5ext) ? !P(e.totalBytes) || e.totalBytes > T ? "asset-begin invalid totalBytes" : !P(e.chunkCount) || e.chunkCount > j ? "asset-begin invalid chunkCount" : null : "asset-begin requires md5ext",
    [f.CHUNK]: e => F(e.md5ext) ? P(e.index) ? B(e.data) ? null : "asset-chunk invalid data" : "asset-chunk requires index" : "asset-chunk requires md5ext",
    [f.UNAVAILABLE]: e => !Array.isArray(e.md5exts) || 0 === e.md5exts.length || e.md5exts.length > N ? "asset-unavailable requires md5exts array" : e.md5exts.every(F) ? null : "asset-unavailable contains invalid md5ext",
    [y.CURSOR]: e => z(e.x) && z(e.y) ? L(e.targetId, M) ? L(e.targetName, w) ? null : "cursor invalid targetName" : "cursor invalid targetId" : "cursor requires x/y",
    [y.CURSOR_CHAT]: e => L(e.text, S) ? null : "cursor-chat text too long",
    [y.EDITING_TARGET]: e => L(e.targetId, M) ? void 0 === e.tab || P(e.tab) ? void 0 === e.assetIndex || P(e.assetIndex) ? null : "editing-target invalid assetIndex" : "editing-target invalid tab" : "editing-target invalid targetId"
}, H = (e, t, n, o) => Object.assign({
    v: 1,
    kind: e,
    type: t,
    ts: Date.now(),
    payload: n || {}
}, o), q = (e, t, n) => {
    let o = n.seq, a = n.clientId, r = n.clientOpId;
    return H(i, e, t, {
        seq: o,
        clientId: a,
        clientOpId: r
    });
}, V = (e, t) => H(c, e, t), Z = (e, t) => H(d, e, t), Y = (e, t) => H(u, e, t);

var Q = {
    APP_NAME: "ASTO"
};

/** ASTO: MQTT 节点直接读取协作弹窗保存的配置，缺失时回退默认节点 */
const __astoCollabConfig = (() => {
    try {
        return JSON.parse(localStorage.getItem("asto:collab:server-config") || "null");
    } catch (e) {
        return null;
    }
})();

const J = {
    host: __astoCollabConfig && __astoCollabConfig.host || "broker.emqx.io",
    port: Number(__astoCollabConfig && __astoCollabConfig.port) || 8084,
    path: __astoCollabConfig && __astoCollabConfig.path || "/mqtt",
    secure: __astoCollabConfig ? __astoCollabConfig.secure !== false : !0,
    config: {
        iceServers: [ {
            urls: "stun:vpn.mikedev101.cc:5349"
        }, {
            urls: "turn:vpn.mikedev101.cc:5349",
            username: "free",
            credential: "free"
        }, {
            urls: "stun:stun.l.google.com:19302"
        }, {
            urls: "stun:freeturn.net:3478"
        }, {
            urls: "stun:freeturn.net:5349"
        }, {
            urls: "turn:freeturn.net:3478",
            username: "free",
            credential: "free"
        }, {
            urls: "turns:freeturn.net:5349",
            username: "free",
            credential: "free"
        } ],
        iceCandidatePoolSize: 10,
        iceTransportPolicy: "all"
    },
    debug: 1
}, X = e => String(e || "").replace(/[^a-zA-Z0-9]/g, "").toLowerCase(), K = (e, t) => {
    const n = new Error(t);
    return n.collabCode = e, n;
}, $ = e => X(e) ? null : K("INVALID_ROOM", "A room code needs at least one letter or number."), ee = e => "".concat(Q.APP_NAME, "-collab-").concat(X(e), "-host"), te = e => {
    const t = Math.random().toString(36).substring(2, 11);
    return "".concat(Q.APP_NAME, "-collab-").concat(X(e), "-user-").concat(Date.now(), "-").concat(t);
};

class ne extends o {
    constructor() {
        let e = arguments.length > 0 && void 0 !== arguments[0] ? arguments[0] : {};
        super(), this._peerConfig = e.peerConfig || J, this._createPeer = e.createPeer || ((e, t) => new MqttPeer(e, t)), 
        this._heartbeatIntervalMs = e.heartbeatIntervalMs || 1e4, this._deadPeerTimeoutMs = e.deadPeerTimeoutMs || 3e4, 
        this._dialTimeoutMs = e.dialTimeoutMs || 15e3, this.peer = null, this.isHost = !1, 
        this.roomId = null, this.hostPeerId = null, this.destroyed = !1, this.droppedMessageCount = 0, 
        this._connections = new Map, this._heartbeatTimer = null, this._reconnectTimer = null, 
        this._reconnectAttempts = 0, this._reconnectAborted = !1, this._joinMetadata = null, 
        this._onPeerUnavailable = null;
    }
    _describeError(e) {
        switch (e && e.type) {
          case "unavailable-id":
            return K("ROOM_TAKEN", 'Room "'.concat(this.roomId, '" is already being hosted. Join it instead of creating it.'));

          case "network":
          case "server-error":
          case "socket-error":
          case "socket-closed":
            return K("SERVER_UNREACHABLE", "Could not reach the collaboration server. Check your connection and try again.");

          case "browser-incompatible":
            return K("BROWSER_UNSUPPORTED", "This browser cannot use collaboration; it does not support WebRTC data channels.");

          default:
            return e instanceof Error ? e : new Error(String(e));
        }
    }
    get id() {
        return this.peer ? this.peer.id : null;
    }
    peers() {
        return Array.from(this._connections.keys());
    }
    isOpen(e) {
        const t = this._connections.get(e);
        return Boolean(t && t.conn.open);
    }
    host(e) {
        const t = $(e);
        return t ? Promise.reject(t) : (this.isHost = !0, this.roomId = e, this._openPeer(ee(e)).then(e => (this.hostPeerId = e, 
        this.peer.on("connection", e => this._wireConnection(e)), this._startHeartbeat(), 
        e)));
    }
    join(e, t) {
        const n = $(e);
        return n ? Promise.reject(n) : (this.isHost = !1, this.roomId = e, this.hostPeerId = ee(e), 
        this._joinMetadata = t || {}, this._openPeer(te(e)).then(() => this._dialHost()).then(() => (this._startHeartbeat(), 
        this.peer.id)));
    }
    send(e, t) {
        const n = this._connections.get(e);
        if (!n || !n.conn.open) return !1;
        try {
            return n.conn.send(t), !0;
        } catch (e) {
            return !1;
        }
    }
    sendToHost(e) {
        return !(this.isHost || !this.hostPeerId) && this.send(this.hostPeerId, e);
    }
    bufferedAmount(e) {
        const t = this._connections.get("host" === e ? this.hostPeerId : e);
        if (!t) return 0;
        const n = t.conn.dataChannel;
        return (n ? n.bufferedAmount : 0) + (t.conn.bufferSize || 0);
    }
    broadcast(e, t) {
        this._connections.forEach((n, o) => {
            if (o !== t && n.conn.open) try {
                n.conn.send(e);
            } catch (e) {}
        });
    }
    closeConnection(e) {
        const t = this._connections.get(e);
        if (t) {
            this._connections.delete(e);
            try {
                t.conn.close();
            } catch (e) {}
        }
    }
    destroy() {
        if (this.destroyed = !0, this._onPeerUnavailable = null, this._stopHeartbeat(), 
        this._reconnectTimer && (clearTimeout(this._reconnectTimer), this._reconnectTimer = null), 
        this._connections.forEach(e => {
            try {
                e.conn.close();
            } catch (e) {}
        }), this._connections.clear(), this.peer) {
            try {
                this.peer.destroy();
            } catch (e) {}
            this.peer = null;
        }
        this.removeAllListeners();
    }
    _openPeer(e) {
        return new Promise((t, n) => {
            let o = !1;
            const a = this._createPeer(e, this._peerConfig);
            this.peer = a, a.on("open", e => {
                o || (o = !0, t(e));
            }), a.on("error", e => {
                if (!o) return o = !0, void n(this._describeError(e));
                this.destroyed || (e && "peer-unavailable" === e.type ? this._onPeerUnavailable && this._onPeerUnavailable() : this.emit("fatal", {
                    error: this._describeError(e)
                }));
            }), a.on("disconnected", () => {
                if (!this.destroyed && !a.destroyed) try {
                    a.reconnect();
                } catch (e) {
                    this.emit("fatal", {
                        error: e
                    });
                }
            });
        });
    }
    _dialHost() {
        return new Promise((e, t) => {
            let n = null, o = null;
            const a = (a, r) => {
                if (null !== o) {
                    if (clearTimeout(o), o = null, this._onPeerUnavailable = null, !a) return this._registerConnection(r), 
                    this.emit("connected"), void e();
                    if (n) try {
                        n.close();
                    } catch (e) {}
                    t(a);
                }
            };
            o = setTimeout(() => a(K("DIAL_TIMEOUT", 'Room "'.concat(this.roomId, '" did not respond. The host may have a slow or blocked connection.'))), this._dialTimeoutMs), 
            this._onPeerUnavailable = () => a(K("ROOM_NOT_FOUND", 'Nobody is hosting room "'.concat(this.roomId, '" right now.')));
            try {
                n = this.peer.connect(this.hostPeerId, {
                    label: "collaboration",
                    metadata: this._joinMetadata,
                    reliable: !0
                });
            } catch (e) {
                return void a(this._describeError(e));
            }
            n.on("open", () => a(null, n)), n.on("error", e => a(this._describeError(e || new Error('Could not connect to room "'.concat(this.roomId, '".')))));
        });
    }
    _wireConnection(e) {
        e.open ? (this._registerConnection(e), this.emit("peer-connected", e.peer, e.metadata || {})) : e.on("open", () => {
            this.destroyed || (this._registerConnection(e), this.emit("peer-connected", e.peer, e.metadata || {}));
        }), e.on("error", () => {
            this._handleConnectionDown(e.peer);
        });
    }
    _registerConnection(e) {
        this._connections.set(e.peer, {
            conn: e,
            lastSeen: Date.now()
        }), e.on("data", t => {
            if (this.destroyed) return;
            const n = this._connections.get(e.peer);
            n && (n.lastSeen = Date.now());
            const o = (e => {
                if (!A(e)) return "envelope is not an object";
                if (1 !== e.v) return "unsupported protocol version: ".concat(e.v);
                const t = v[e.kind];
                if (!t) return "unknown kind: ".concat(e.kind);
                if (!t.has(e.type)) return "unknown type for ".concat(e.kind, ": ").concat(e.type);
                if (!A(e.payload)) return "payload is not an object";
                if (e.kind === i) {
                    if (!P(e.seq)) return "op requires seq";
                    if (!R(e.clientId, M)) return "op requires clientId";
                    if (!P(e.clientOpId)) return "op requires clientOpId";
                }
                if (e.kind === s && !P(e.clientOpId)) return "propose requires clientOpId";
                const n = W[e.type];
                if (n) {
                    const t = n(e.payload);
                    if (t) return t;
                }
                return null;
            })(t);
            if (o) return this.droppedMessageCount++, void this.emit("invalid-message", {
                peerId: e.peer,
                error: o
            });
            t.kind !== c || t.type !== h.PING ? t.kind === c && t.type === h.PONG || this.emit("message", e.peer, t) : this.send(e.peer, V(h.PONG, {}));
        }), e.on("close", () => {
            this._handleConnectionDown(e.peer);
        });
    }
    _handleConnectionDown(e) {
        this.destroyed || this._connections.has(e) && (this._connections.delete(e), this.emit("peer-disconnected", e), 
        this.isHost || e !== this.hostPeerId || this._scheduleReconnect());
    }
    abortReconnect() {
        this._reconnectAborted = !0, this._reconnectTimer && (clearTimeout(this._reconnectTimer), 
        this._reconnectTimer = null);
    }
    _scheduleReconnect() {
        if (this.destroyed || this._reconnectAborted || this._reconnectTimer) return;
        if (this._reconnectAttempts++, this._reconnectAttempts > 10) return void this.emit("fatal", {
            error: new Error("Unable to establish a stable connection after multiple attempts. Please check your network connection and try again.")
        });
        const e = Math.min(1e3 * Math.pow(2, this._reconnectAttempts - 1), 16e3);
        this.emit("reconnecting", {
            attempt: this._reconnectAttempts,
            delayMs: e
        }), this._reconnectTimer = setTimeout(() => {
            this._reconnectTimer = null, this.destroyed || this._redial();
        }, e);
    }
    _redial() {
        const e = () => this._dialHost().then(() => {
            this._reconnectAttempts = 0, this.emit("reconnected");
        });
        let t;
        t = !this.peer || this.peer.destroyed ? this._openPeer(te(this.roomId)).then(e) : e(), 
        t.catch(() => {
            this.destroyed || this._scheduleReconnect();
        });
    }
    _startHeartbeat() {
        this._heartbeatTimer || (this._heartbeatTimer = setInterval(() => {
            const e = Date.now();
            this._connections.forEach((t, n) => {
                if (e - t.lastSeen > this._deadPeerTimeoutMs) {
                    try {
                        t.conn.close();
                    } catch (e) {}
                    this._handleConnectionDown(n);
                } else if (t.conn.open) try {
                    t.conn.send(V(h.PING, {}));
                } catch (e) {}
            });
        }, this._heartbeatIntervalMs));
    }
    _stopHeartbeat() {
        this._heartbeatTimer && (clearInterval(this._heartbeatTimer), this._heartbeatTimer = null);
    }
}

var oe = class extends o {
    constructor(e) {
        let t = e.transport, n = e.applier, o = e.roomId, a = e.username, r = e.handle, i = e.privacy;
        super(), this.transport = t, this.applier = n, this.roomId = o, this.username = a, 
        this.handle = r || null, this.privacy = "private" === i ? "private" : "public", 
        this.seq = 0, this.opLog = [], this.users = new Map, this.pendingJoinRequests = new Map, 
        this.pendingSyncs = new Set, this._clientOpCounter = 0, this._started = !1, this._bannedPeers = new Map, 
        this._onMessage = this._onMessage.bind(this), this._onPeerDisconnected = this._onPeerDisconnected.bind(this);
    }
    async start() {
        const e = await this.transport.host(this.roomId);
        this._started = !0, this.transport.on("message", this._onMessage), this.transport.on("peer-disconnected", this._onPeerDisconnected);
        const t = {
            id: e,
            username: this.username,
            isHost: !0
        };
        return this.handle && (t.handle = this.handle), this.users.set(e, t), this.emit("user-joined", t), 
        this._emitUsersUpdated(), e;
    }
    destroy() {
        if (this._started) try {
            this.transport.broadcast(V(h.USER_LEFT, {
                id: this.id
            }));
        } catch (e) {}
        this._started = !1, this.transport.off("message", this._onMessage), this.transport.off("peer-disconnected", this._onPeerDisconnected), 
        this.users.clear(), this.pendingJoinRequests.clear(), this.pendingSyncs.clear(), 
        this._bannedPeers.clear(), this.removeAllListeners();
    }
    get id() {
        return this.transport.id;
    }
    getUsers() {
        return Array.from(this.users.values());
    }
    getPendingJoinRequests() {
        return Array.from(this.pendingJoinRequests.values()).map(e => ({
            id: e.id,
            username: e.username,
            handle: e.handle
        }));
    }
    isClientApproved(e) {
        return this.users.has(e) && e !== this.id;
    }
    submitLocal(e, t) {
        this._clientOpCounter++;
        const n = q(e, t, {
            seq: ++this.seq,
            clientId: this.id,
            clientOpId: this._clientOpCounter
        });
        return this._appendToLog(n), this.transport.broadcast(n), n;
    }
    submitLocalPresence(e) {
        e.payload.userId = this.id, this.transport.broadcast(e);
    }
    approveJoinRequest(e) {
        const t = this.pendingJoinRequests.get(e);
        t && (this.pendingJoinRequests.delete(e), this._admitClient(e, t.username, t.lastAppliedSeq, t.handle));
    }
    denyJoinRequest(e) {
        let t = arguments.length > 1 && void 0 !== arguments[1] ? arguments[1] : "Host denied your request";
        const n = this.pendingJoinRequests.get(e);
        this.pendingJoinRequests.delete(e), this.transport.send(e, V(h.JOIN_DENIED, {
            reason: t
        })), this.transport.closeConnection(e), n && this.emit("join-request-cancelled", {
            requesterId: e,
            requesterUsername: n.username
        });
    }
    kickUser(e) {
        let t = arguments.length > 1 && void 0 !== arguments[1] ? arguments[1] : "You were removed from the room";
        if (e === this.id) return;
        this._bannedPeers.set(e, Date.now() + 6e4), this.transport.send(e, V(h.KICK, {
            reason: t
        })), this.transport.closeConnection(e);
        const n = this.pendingJoinRequests.get(e);
        n && (this.pendingJoinRequests.delete(e), this.emit("join-request-cancelled", {
            requesterId: e,
            requesterUsername: n.username
        })), this._removeClient(e);
    }
    changeRoomPrivacy(e) {
        if ("public" !== e && "private" !== e) throw new Error('Privacy must be either "public" or "private"');
        this.privacy = e, this.transport.broadcast(V(h.PRIVACY_CHANGED, {
            privacy: e
        })), this.emit("room-privacy-changed", e), "public" === e && Array.from(this.pendingJoinRequests.keys()).forEach(e => this.approveJoinRequest(e));
    }
    changeUsername(e) {
        this.username = e;
        const t = this.users.get(this.id);
        t && (t.username = e), this._broadcastUsersList(), this._emitUsersUpdated();
    }
    markClientSynced(e) {
        this.pendingSyncs.has(e) && (this.pendingSyncs.delete(e), 0 === this.pendingSyncs.size && (this.transport.broadcast(V(h.SESSION_READY, {})), 
        this.emit("session-ready")));
    }
    opsSince(e) {
        if (e > this.seq) return [];
        const t = this.opLog.length > 0 ? this.opLog[0].seq : this.seq + 1;
        return e < t ? null : this.opLog.filter(t => t.seq >= e);
    }
    _appendToLog(e) {
        this.opLog.push(e), this.opLog.length > 512 && this.opLog.shift();
    }
    _emitUsersUpdated() {
        this.emit("users-updated", {
            users: this.getUsers()
        });
    }
    _broadcastUsersList() {
        this.transport.broadcast(V(h.USERS_LIST, {
            users: this.getUsers()
        }));
    }
    _onMessage(e, t) {
        switch (t.kind) {
          case c:
            this._onCtrl(e, t);
            break;

          case s:
            this._onPropose(e, t);
            break;

          case p:
            this._onPresence(e, t);
            break;

          case d:
            if (!this.isClientApproved(e)) return;
            t.type === b.COMPLETE && this.markClientSynced(e), this.emit("snapshot-message", e, t);
            break;

          case u:
            if (!this.isClientApproved(e)) return;
            this.emit("asset-message", e, t);
        }
    }
    _onCtrl(e, t) {
        switch (t.type) {
          case h.HELLO:
            this._onHello(e, t.payload);
            break;

          case h.JOIN_CANCELLED:
            {
                const t = this.pendingJoinRequests.get(e);
                t && (this.pendingJoinRequests.delete(e), this.emit("join-request-cancelled", {
                    requesterId: e,
                    requesterUsername: t.username
                })), this.transport.closeConnection(e);
                break;
            }

          case h.USERNAME_CHANGE:
            {
                if (!this.isClientApproved(e)) return;
                const n = this.users.get(e);
                n && (n.username = t.payload.username), this._broadcastUsersList(), this._emitUsersUpdated();
                break;
            }

          case h.OPS_REQUEST:
            {
                if (!this.isClientApproved(e)) return;
                const n = this.opsSince(t.payload.fromSeq);
                null === n ? this.transport.send(e, V(h.RESYNC_REQUIRED, {})) : n.forEach(t => this.transport.send(e, t));
                break;
            }
        }
    }
    _onHello(e, t) {
        return 1 !== t.protocolVersion ? (this.transport.send(e, V(h.JOIN_DENIED, {
            reason: "This room is running a different version of the app. Make sure everyone is on the latest version."
        })), void this.transport.closeConnection(e)) : this._isBanned(e) ? (this.transport.send(e, V(h.JOIN_DENIED, {
            reason: "You were removed from the room"
        })), void this.transport.closeConnection(e)) : void (this.users.has(e) || "public" === this.privacy ? this._admitClient(e, t.username, t.lastAppliedSeq, t.handle) : (this.pendingJoinRequests.set(e, {
            id: e,
            username: t.username,
            handle: t.handle || null,
            lastAppliedSeq: t.lastAppliedSeq
        }), this.emit("join-request-received", {
            requesterId: e,
            requesterUsername: t.username
        })));
    }
    _admitClient(e, t, n, o) {
        const a = {
            id: e,
            username: t,
            isHost: !1
        };
        if (o && (a.handle = o), this.users.set(e, a), this.transport.send(e, V(h.JOIN_APPROVED, {
            hostUsername: this.username
        })), this.transport.send(e, V(h.USERS_LIST, {
            users: this.getUsers()
        })), this.transport.broadcast(V(h.USER_JOINED, {
            user: a
        }), e), this.emit("user-joined", a), this._emitUsersUpdated(), this.pendingSyncs.add(e), 
        "number" == typeof n) {
            const t = this.opsSince(n + 1);
            if (null !== t) return t.forEach(t => this.transport.send(e, t)), this.markClientSynced(e), 
            void this.emit("snapshot-skipped", {
                peerId: e
            });
        }
        this.emit("snapshot-needed", {
            peerId: e
        });
    }
    _onPropose(e, t) {
        if (!this.isClientApproved(e)) return;
        try {
            "function" == typeof this.applier.validate && this.applier.validate(t.type, t.payload), 
            this.applier.apply(t.type, t.payload, {
                clientId: e
            });
        } catch (a) {
            return void this.transport.send(e, (n = t.clientOpId, o = a && a.message ? a.message.slice(0, 200) : "rejected", 
            H(l, g.OP_REJECT, {
                clientOpId: n,
                reason: o
            })));
        }
        var n, o;
        const a = q(t.type, t.payload, {
            seq: ++this.seq,
            clientId: e,
            clientOpId: t.clientOpId
        });
        this._appendToLog(a), this.transport.broadcast(a), this.emit("op-applied", a);
    }
    _onPresence(e, t) {
        this.isClientApproved(e) && (t.payload.userId = e, this.transport.broadcast(t, e), 
        this.emit("presence", e, t));
    }
    _isBanned(e) {
        const t = this._bannedPeers.get(e);
        return void 0 !== t && (!(t < Date.now()) || (this._bannedPeers.delete(e), !1));
    }
    _onPeerDisconnected(e) {
        const t = this.pendingJoinRequests.get(e);
        if (t) return this.pendingJoinRequests.delete(e), void this.emit("join-request-cancelled", {
            requesterId: e,
            requesterUsername: t.username
        });
        this._removeClient(e);
    }
    _removeClient(e) {
        const t = this.users.get(e);
        t && (this.users.delete(e), this.markClientSynced(e), this.transport.broadcast(V(h.USER_LEFT, {
            id: e
        })), this.emit("user-left", t), this._emitUsersUpdated());
    }
};

const ae = (e, t) => {
    switch (e) {
      case m.BLOCK_EVENT:
        {
            const e = t.event || {}, n = t.targetId || "", o = e.blockId || "";
            switch (e.type) {
              case "change":
                return [ "block:".concat(n, ":").concat(o, ":").concat(e.element || "", ":").concat(e.name || "") ];

              case "move":
              case "dragOutside":
              case "endDrag":
                return [ "block:".concat(n, ":").concat(o, ":pos") ];

              case "var_create":
              case "var_delete":
              case "var_rename":
                return [ "var:".concat(e.varId || "") ];

              case "comment_create":
              case "comment_delete":
              case "comment_change":
              case "comment_move":
                return [ "comment:".concat(n, ":").concat(e.commentId || "") ];

              default:
                return [ "block:".concat(n, ":").concat(o) ];
            }
        }

      case m.TARGET_UPDATE:
        return Object.keys(t.props || {}).map(e => "target:".concat(t.targetId, ":").concat(e));

      case m.SPRITE_ADD:
      case m.SPRITE_DELETE:
      case m.SPRITE_RENAME:
      case m.SPRITE_REORDER:
        return [ "sprite:".concat(t.targetId) ];

      case m.COSTUME_ADD:
      case m.COSTUME_DELETE:
      case m.COSTUME_RENAME:
      case m.COSTUME_SELECT:
      case m.COSTUME_REORDER:
      case m.COSTUME_DUPLICATE:
      case m.COSTUME_UPDATE:
        return [ "costumes:".concat(t.targetId) ];

      case m.SOUND_ADD:
      case m.SOUND_DELETE:
      case m.SOUND_RENAME:
      case m.SOUND_REORDER:
      case m.SOUND_DUPLICATE:
      case m.SOUND_UPDATE:
        return [ "sounds:".concat(t.targetId) ];

      case m.BLOCKS_SHARE:
        return [ "sprite:".concat(t.targetId) ];

      case m.EXTENSION_LOAD:
      case m.EXTENSION_REMOVE:
      case m.EXTENSION_REORDER:
        return [ "extensions" ];

      default:
        return [];
    }
};

var re = class extends o {
    constructor(e) {
        let t = e.transport, n = e.applier, o = e.roomId, a = e.username, r = e.handle, i = e.hasAsset;
        super(), this.transport = t, this.applier = n, this.roomId = o, this.username = a, 
        this.handle = r || null, this._hasAsset = i || null, this._blockedOp = null, this.lastAppliedSeq = null, 
        this.users = new Map, this.pendingOps = [], this.isApproved = !1, this._denied = !1, 
        this._stop = !1, this._settleTimer = null, this._onboarding = !1, this._opBuffer = new Map, 
        this._clientOpCounter = 0, this._gapRequestTimer = null, this._gapResyncTimer = null, 
        this._pruneTimer = null, this._assetBlockTimer = null, this._assetBlockedSince = 0, 
        this._onMessage = this._onMessage.bind(this), this._onPeerDisconnected = this._onPeerDisconnected.bind(this), 
        this._onReconnecting = this._onReconnecting.bind(this), this._onReconnected = this._onReconnected.bind(this), 
        this._onFatal = this._onFatal.bind(this);
    }
    async connect() {
        const e = await this.transport.join(this.roomId, {
            username: this.username
        });
        return this.transport.on("message", this._onMessage), this.transport.on("peer-disconnected", this._onPeerDisconnected), 
        this.transport.on("reconnecting", this._onReconnecting), this.transport.on("reconnected", this._onReconnected), 
        this.transport.on("fatal", this._onFatal), this._pruneTimer = setInterval(() => this._prunePendingOps(), 1e4), 
        this._sendHello(), e;
    }
    destroy() {
        this.transport && this.transport.abortReconnect(), this.transport.off("message", this._onMessage), 
        this.transport.off("peer-disconnected", this._onPeerDisconnected), this.transport.off("reconnecting", this._onReconnecting), 
        this.transport.off("reconnected", this._onReconnected), this.transport.off("fatal", this._onFatal), 
        this._clearGapTimers(), this._settleTimer && (clearTimeout(this._settleTimer), this._settleTimer = null), 
        this._clearAssetBlockTimer(), this._pruneTimer && (clearInterval(this._pruneTimer), 
        this._pruneTimer = null), this.users.clear(), this.pendingOps = [], this._blockedOp = null, 
        this._opBuffer.clear(), this.removeAllListeners();
    }
    get id() {
        return this.transport.id;
    }
    getUsers() {
        return Array.from(this.users.values());
    }
    submitLocal(e, t) {
        this._clientOpCounter++;
        const n = this._clientOpCounter;
        return this.pendingOps.push({
            clientOpId: n,
            type: e,
            payload: t,
            keys: ae(e, t),
            submittedAt: Date.now()
        }), this.transport.sendToHost(((e, t, n) => H(s, e, t, {
            clientOpId: n
        }))(e, t, n)), n;
    }
    submitLocalPresence(e) {
        this.transport.sendToHost(e);
    }
    changeUsername(e) {
        this.username = e, this.transport.sendToHost(V(h.USERNAME_CHANGE, {
            username: e
        }));
    }
    cancelJoinRequest() {
        this._stopReconnect(), this.transport.sendToHost(V(h.JOIN_CANCELLED, {}));
    }
    setBaseSeq(e) {
        this.pendingOps = [], this._onboarding = !1, this.lastAppliedSeq = e, this._drainBuffer(), 
        this._armSettleCheck();
    }
    resumeApply() {
        if (!this._blockedOp) return;
        const e = this._blockedOp;
        this._blockedOp = null, this._clearAssetBlockTimer(), this._applyOp(e), this._drainBuffer();
    }
    beginResync() {
        this.lastAppliedSeq = null, this.pendingOps = [], this._blockedOp = null, this._clearAssetBlockTimer(), 
        this._opBuffer.clear(), this._clearGapTimers(), this._onboarding = !1, this._settleTimer && (clearTimeout(this._settleTimer), 
        this._settleTimer = null);
    }
    _sendHello() {
        const e = {
            protocolVersion: 1,
            username: this.username,
            roomId: this.roomId
        };
        this.handle && (e.handle = this.handle), null !== this.lastAppliedSeq && (e.lastAppliedSeq = this.lastAppliedSeq), 
        this.transport.sendToHost(V(h.HELLO, e)), this.emit("awaiting-approval");
    }
    _onMessage(e, t) {
        switch (t.kind) {
          case i:
            this._onOp(t);
            break;

          case l:
            this._onReject(t);
            break;

          case c:
            this._onCtrl(t);
            break;

          case d:
            t.type === b.BEGIN && (this._onboarding = !0), this.emit("snapshot-message", t);
            break;

          case u:
            this.emit("asset-message", t);
            break;

          case p:
            this.emit("presence", t.payload.userId, t);
        }
    }
    _onOp(e) {
        if (null === this.lastAppliedSeq || this._blockedOp) this._bufferOp(e); else if (!(e.seq <= this.lastAppliedSeq)) {
            if (e.seq === this.lastAppliedSeq + 1) return this._applyOp(e), void this._drainBuffer();
            this._bufferOp(e), this._scheduleGapRecovery();
        }
    }
    _bufferOp(e) {
        if (this._opBuffer.size >= 5e3) return this._opBuffer.clear(), void this.emit("resync-needed", "op buffer overflow");
        this._opBuffer.set(e.seq, e);
    }
    _drainBuffer() {
        for (;!this._blockedOp && this._opBuffer.has(this.lastAppliedSeq + 1); ) {
            const e = this._opBuffer.get(this.lastAppliedSeq + 1);
            this._opBuffer.delete(e.seq), this._applyOp(e);
        }
        this._blockedOp && !this._assetBlockTimer && this._armAssetBlockTimer(), this._opBuffer.forEach((e, t) => {
            t <= this.lastAppliedSeq && this._opBuffer.delete(t);
        }), 0 === this._opBuffer.size ? this._clearGapTimers() : this._scheduleGapRecovery();
    }
    _armAssetBlockTimer() {
        this._assetBlockTimer && clearTimeout(this._assetBlockTimer), this._assetBlockedSince = Date.now(), 
        this._assetBlockTimer = setTimeout(() => {
            this._assetBlockTimer = null, this._blockedOp && this.emit("resync-needed", "assets for the next op never arrived from the host");
        }, 3e4);
    }
    _clearAssetBlockTimer() {
        this._assetBlockTimer && (clearTimeout(this._assetBlockTimer), this._assetBlockTimer = null), 
        this._assetBlockedSince = 0;
    }
    _applyOp(e) {
        if (e.clientId === this.id) {
            const t = this.pendingOps.findIndex(t => t.clientOpId === e.clientOpId);
            if (-1 !== t) return this.lastAppliedSeq = e.seq, void this.pendingOps.splice(t, 1);
        }
        if (this._hasAsset && Array.isArray(e.payload.assetRefs)) {
            const t = e.payload.assetRefs.filter(e => !this._hasAsset(e));
            if (t.length > 0) return this._blockedOp = e, this._armAssetBlockTimer(), void this.emit("assets-needed", t);
        }
        this.lastAppliedSeq = e.seq;
        try {
            this.applier.apply(e.type, e.payload, {
                clientId: e.clientId,
                seq: e.seq
            });
        } catch (t) {
            return void this.emit("resync-needed", "failed to apply op ".concat(e.seq, ": ").concat(t.message));
        }
        this.emit("op-applied", e);
        const t = ae(e.type, e.payload);
        0 !== t.length && this.pendingOps.forEach(e => {
            if (e.keys.some(e => -1 !== t.indexOf(e))) try {
                this.applier.apply(e.type, e.payload, {
                    clientId: this.id
                });
            } catch (e) {}
        });
    }
    _onReject(e) {
        const t = e.payload, n = t.clientOpId, o = t.reason, a = this.pendingOps.findIndex(e => e.clientOpId === n);
        -1 !== a && this.pendingOps.splice(a, 1), this.emit("op-rejected", {
            clientOpId: n,
            reason: o
        });
    }
    _onCtrl(e) {
        const t = e.payload;
        switch (e.type) {
          case h.JOIN_APPROVED:
            this.isApproved = !0, this.emit("join-approved", {
                hostUsername: t.hostUsername
            });
            break;

          case h.JOIN_DENIED:
            this._denied = !0, this.transport && this.transport.abortReconnect(), this.emit("join-denied", t.reason || "Join request was denied");
            break;

          case h.USERS_LIST:
            this.users.clear(), t.users.forEach(e => this.users.set(e.id, e)), this.emit("users-updated", {
                users: this.getUsers()
            });
            break;

          case h.USER_JOINED:
            this.users.set(t.user.id, t.user), this.emit("user-joined", t.user), this.emit("users-updated", {
                users: this.getUsers()
            });
            break;

          case h.USER_LEFT:
            {
                if (t.id === this.transport.hostPeerId) {
                    this.emit("host-left");
                    break;
                }
                const e = this.users.get(t.id);
                e && (this.users.delete(t.id), this.emit("user-left", e), this.emit("users-updated", {
                    users: this.getUsers()
                }));
                break;
            }

          case h.KICK:
            this._stopReconnect(), this.emit("kicked", t.reason || "You were removed from the room");
            break;

          case h.PRIVACY_CHANGED:
            this.emit("room-privacy-changed", t.privacy);
            break;

          case h.RESYNC_REQUIRED:
            this.emit("resync-needed", "host op log no longer covers our position");
            break;

          case h.SESSION_READY:
            this.emit("session-ready");
            break;

          case h.HOST_LOADING_START:
            this.emit("host-loading-start");
            break;

          case h.HOST_LOADING_PROGRESS:
            this.emit("host-loading-progress", {
                progress: t.progress
            });
            break;

          case h.HOST_LOADING_COMPLETE:
            this.emit("host-loading-complete");
        }
    }
    _scheduleGapRecovery() {
        this._gapRequestTimer || this._gapResyncTimer || (this._gapRequestTimer = setTimeout(() => {
            this._gapRequestTimer = null, 0 !== this._opBuffer.size && null !== this.lastAppliedSeq && (this.transport.sendToHost(V(h.OPS_REQUEST, {
                fromSeq: this.lastAppliedSeq + 1
            })), this._gapResyncTimer = setTimeout(() => {
                this._gapResyncTimer = null, this._opBuffer.size > 0 && this.emit("resync-needed", "gap replay did not arrive");
            }, 1e4));
        }, 3e3));
    }
    _clearGapTimers() {
        this._gapRequestTimer && (clearTimeout(this._gapRequestTimer), this._gapRequestTimer = null), 
        this._gapResyncTimer && (clearTimeout(this._gapResyncTimer), this._gapResyncTimer = null);
    }
    _prunePendingOps() {
        const e = Date.now(), t = this.pendingOps.length;
        this.pendingOps = this.pendingOps.filter(t => e - t.submittedAt < 3e4), this.pendingOps.length < t && this.emit("resync-needed", "local ops were never acknowledged by the host");
    }
    _onPeerDisconnected(e) {
        e === this.transport.hostPeerId && (this._denied || this._stop || (this.isApproved = !1, 
        this.emit("host-connection-lost")));
    }
    _onReconnecting(e) {
        this._denied || this._stop || this.emit("reconnecting", e);
    }
    _onReconnected() {
        this._denied || this._stop || (this._sendHello(), this.emit("reconnected"), this._armSettleCheck());
    }
    _stopReconnect() {
        this._stop = !0, this.transport && this.transport.abortReconnect();
    }
    _armSettleCheck() {
        this._settleTimer && clearTimeout(this._settleTimer), this._settleTimer = setTimeout(() => {
            this._settleTimer = null, this._onboarding || this.pendingOps.length > 0 && this.emit("resync-needed", "local ops were never confirmed after reconnect");
        }, 3e3);
    }
    _onFatal(e) {
        let t = e.error;
        this.emit("connection-failed", {
            error: t && t.message ? t.message : String(t)
        });
    }
};

const ie = [ "create", "delete", "change", "move", "var_create", "var_delete", "var_rename", "comment_create", "comment_delete", "comment_change", "comment_move" ], se = new WeakMap, le = e => {
    let t = se.get(e);
    return t || (t = new Map, se.set(e, t)), t;
}, ce = (e, t) => {
    if (!e || !e.runtime) return null;
    for (const n of e.runtime.targets) {
        const e = n.sprite;
        if (e) {
            for (const n of e.costumes || []) if (n.md5 === t && n.asset) return n.asset;
            for (const n of e.sounds || []) if (n.md5 === t && n.asset) return n.asset;
        }
    }
    return null;
}, de = (e, t) => {
    const n = le(e).get(t);
    if (n) return n;
    const o = ce(e, t);
    if (o && o.data) return o.data;
    try {
        const n = e.runtime && e.runtime.storage;
        if (n && "function" == typeof n.get) {
            const e = t.lastIndexOf("."), o = -1 === e ? t : t.slice(0, e), a = n.get(o);
            if (a && a.data) return a.data;
        }
    } catch (e) {}
    return null;
}, ue = (e, t, n) => {
    le(e).set(t, n);
}, pe = (e, t) => {
    const n = ce(e, t);
    if (n) return n;
    const o = le(e).get(t);
    if (!o) return null;
    const a = e.runtime.storage;
    if (!a) return null;
    const r = t.lastIndexOf("."), i = t.slice(0, r), s = t.slice(r + 1).toLowerCase();
    let l;
    if ("svg" === s) l = a.AssetType.ImageVector; else if ("png" === s || "jpg" === s || "jpeg" === s || "bmp" === s || "gif" === s) l = a.AssetType.ImageBitmap; else {
        if ("wav" !== s && "mp3" !== s) return null;
        l = a.AssetType.Sound;
    }
    return a.createAsset(l, s, o, i, !1);
};

var me = class extends class {
    constructor() {
        this._remoteApplyDepth = 0;
    }
    get isApplyingRemote() {
        return this._remoteApplyDepth > 0;
    }
    withRemoteApply(e) {
        this._remoteApplyDepth++;
        try {
            return e();
        } finally {
            this._remoteApplyDepth--;
        }
    }
    apply(e, t) {
        let n = arguments.length > 2 && void 0 !== arguments[2] ? arguments[2] : {};
        return this.withRemoteApply(() => this._apply(e, t, n));
    }
    _apply() {
        throw new Error("OpApplier subclass must implement _apply");
    }
} {
    constructor(e) {
        let t = e.vm, n = e.getWorkspace;
        super(), this.vm = t, this.getWorkspace = n, this._recentlyCreatedProcedureBlocks = new Map, 
        this._currentlyCreatingBlocks = new Set, this._procedureWindowStart = 0, this._timers = new Set, 
        this._chain = Promise.resolve();
    }
    apply(e, t) {
        let n = arguments.length > 2 && void 0 !== arguments[2] ? arguments[2] : {};
        return this._chain = this._chain.then(async () => {
            this._remoteApplyDepth++;
            try {
                await this._apply(e, t, n);
            } catch (t) {
                console.warn("[Collab] Failed to apply ".concat(e, ":"), t);
            } finally {
                this._remoteApplyDepth--;
            }
        }), this._chain;
    }
    validate(e, t) {
        if (-1 !== [ m.TARGET_UPDATE, m.SPRITE_DELETE, m.SPRITE_RENAME, m.COSTUME_DELETE, m.COSTUME_RENAME, m.COSTUME_SELECT, m.COSTUME_REORDER, m.COSTUME_DUPLICATE, m.COSTUME_UPDATE, m.SOUND_DELETE, m.SOUND_RENAME, m.SOUND_REORDER, m.SOUND_DUPLICATE, m.SOUND_UPDATE ].indexOf(e)) {
            if (!this.vm.runtime.getTargetById(t.targetId)) throw new Error("no such target: ".concat(t.targetId));
        }
    }
    destroy() {
        this._timers.forEach(e => clearTimeout(e)), this._timers.clear(), this._recentlyCreatedProcedureBlocks.clear(), 
        this._currentlyCreatingBlocks.clear(), this._procedureWindowStart = 0;
    }
    isInProcedureCreationWindow() {
        return 0 !== this._procedureWindowStart && (Date.now() - this._procedureWindowStart < 5e3 || (this._procedureWindowStart = 0, 
        !1));
    }
    isRecentlyCreatedProcedureBlock(e) {
        if (!e) return !1;
        const t = this._recentlyCreatedProcedureBlocks.get(e);
        return !!t && (Date.now() - t < 5e3 || (this._recentlyCreatedProcedureBlocks.delete(e), 
        !1));
    }
    isCurrentlyCreatingBlock(e) {
        return Boolean(e) && this._currentlyCreatingBlocks.has(e);
    }
    _apply(e, t) {
        switch (e) {
          case m.BLOCK_EVENT:
            return this._applyBlockEvent(t);

          case m.TARGET_UPDATE:
            return this._applyTargetUpdate(t);

          case m.SPRITE_ADD:
          case m.SPRITE_DELETE:
          case m.SPRITE_RENAME:
          case m.SPRITE_REORDER:
          case m.COSTUME_ADD:
          case m.COSTUME_DELETE:
          case m.COSTUME_RENAME:
          case m.COSTUME_SELECT:
          case m.COSTUME_REORDER:
          case m.COSTUME_DUPLICATE:
          case m.COSTUME_UPDATE:
          case m.SOUND_ADD:
          case m.SOUND_DELETE:
          case m.SOUND_RENAME:
          case m.SOUND_REORDER:
          case m.SOUND_DUPLICATE:
          case m.SOUND_UPDATE:
          case m.BLOCKS_SHARE:
          case m.EXTENSION_LOAD:
          case m.EXTENSION_REMOVE:
          case m.EXTENSION_REORDER:
            return this._applyAssetOp(e, t);

          default:
            return;
        }
    }
    _findTarget(e) {
        const t = this.vm.runtime;
        if (e.targetId) {
            const n = t.getTargetById(e.targetId);
            if (n) return n;
        }
        const n = e.targetName || e.event && e.event.targetName;
        return n && t.targets.find(e => e.getName() === n) || null;
    }
    _applyBlockEvent(e) {
        const t = this._findTarget(e);
        if (!t) return;
        const n = this.getWorkspace(), o = ((e, t) => {
            if (!t || !e) return null;
            const n = window.ScratchBlocks;
            if (!n || !n.Events || !n.Events.fromJson) return null;
            try {
                const o = n.Events.fromJson(t, e);
                if ("move" === o.type && t.oldCoordinate) {
                    const e = t.oldCoordinate.split(",");
                    o.oldCoordinate = {
                        x: parseFloat(e[0]),
                        y: parseFloat(e[1])
                    };
                }
                if ("move" === o.type && t.oldParentId && (o.oldParentId = t.oldParentId), "move" === o.type && t.oldInputName && (o.oldInputName = t.oldInputName), 
                "change" === o.type && (void 0 !== t.newValue && (o.newValue = t.newValue), void 0 !== t.oldValue && (o.oldValue = t.oldValue), 
                t.name && (o.name = t.name), t.element && (o.element = t.element)), "comment_create" === o.type && (t.xy && (o.xy = t.xy), 
                t.commentId && (o.commentId = t.commentId), t.blockId && (o.blockId = t.blockId), 
                void 0 !== t.text && (o.text = t.text), void 0 !== t.width && (o.width = t.width), 
                void 0 !== t.height && (o.height = t.height), void 0 !== t.minimized && (o.minimized = t.minimized), 
                t.xml && !o.xml)) try {
                    o.xml = n.Xml.textToDom("<xml>".concat(t.xml, "</xml>")).firstChild;
                } catch (e) {}
                if ("comment_delete" === o.type && (t.commentId && (o.commentId = t.commentId), 
                t.blockId && (o.blockId = t.blockId)), "comment_move" === o.type && (t.commentId && (o.commentId = t.commentId), 
                t.newCoordinate)) {
                    const e = t.newCoordinate.split(",");
                    o.newCoordinate_ = {
                        x: parseFloat(e[0]),
                        y: parseFloat(e[1])
                    }, o.newCoordinate = o.newCoordinate_;
                }
                return "comment_change" === o.type && (void 0 !== t.oldContents && (o.oldContents_ = t.oldContents), 
                void 0 !== t.newContents && (o.newContents_ = t.newContents), t.commentId && (o.commentId = t.commentId)), 
                "var_create" !== o.type && "var_delete" !== o.type || (void 0 !== t.varType && (o.varType = t.varType), 
                void 0 !== t.varName && (o.varName = t.varName), void 0 !== t.isLocal && (o.isLocal = t.isLocal), 
                void 0 !== t.isCloud && (o.isCloud = t.isCloud), t.varId && (o.varId = t.varId)), 
                "var_rename" === o.type && (void 0 !== t.oldName && (o.oldName = t.oldName), void 0 !== t.newName && (o.newName = t.newName), 
                t.varId && (o.varId = t.varId)), o;
            } catch (e) {
                return null;
            }
        })(n, e.event);
        if (!o) return;
        o._syncOriginated = !0;
        try {
            t.blocks && t.blocks.blocklyListen && t.blocks.blocklyListen(o);
        } catch (e) {}
        if (!(t === this.vm.editingTarget) || !n) return;
        const a = window.ScratchBlocks;
        if (a) try {
            switch (o.type) {
              case "create":
                this._applyCreateUI(o, n, a);
                break;

              case "delete":
                this._applyDeleteUI(o, n, a);
                break;

              case "move":
                this._applyMoveUI(o, n, a);
                break;

              case "change":
                "mutation" === o.element ? this._applyMutationChangeUI(o, n, a) : this._applyChangeUI(o, n, a);
                break;

              case "comment_create":
                this._applyCommentCreateUI(o, n, a);
                break;

              case "comment_delete":
                this._applyCommentDeleteUI(o, n, a);
                break;

              case "comment_move":
                this._applyCommentMoveUI(o, n, a);
                break;

              case "comment_change":
                this._applyCommentChangeUI(o, n, a);
                break;

              case "var_create":
              case "var_delete":
              case "var_rename":
                this._applyVariableUI(o, n);
            }
        } catch (e) {}
    }
    _withEventsDisabled(e, t) {
        const n = e.Events.isEnabled();
        e.Events.disable();
        try {
            t();
        } finally {
            n && e.Events.enable();
        }
    }
    _applyCreateUI(e, t, n) {
        if (!e.xml || !n.Xml) return;
        let o;
        if ("string" == typeof e.xml) {
            const t = n.Xml.textToDom("<xml>".concat(e.xml, "</xml>"));
            o = t ? t.firstChild : null;
        } else o = e.xml;
        if (!o) return;
        const a = o.getAttribute && o.getAttribute("id");
        a && t.getBlockById(a) || this._withEventsDisabled(n, () => {
            a && this._currentlyCreatingBlocks.add(a);
            const e = n.Xml.domToBlock(o, t), r = e ? e.id : a;
            e && this._currentlyCreatingBlocks.add(e.id);
            if (e && ("procedures_definition" === e.type || "procedures_prototype" === e.type) && (this._recentlyCreatedProcedureBlocks.set(e.id, Date.now()), 
            0 === this._procedureWindowStart && (this._procedureWindowStart = Date.now()), this.vm.emitWorkspaceUpdate && this.vm.emitWorkspaceUpdate(), 
            t.toolbox_ && t.toolbox_.refreshSelection && t.toolbox_.refreshSelection()), r) {
                const e = setTimeout(() => {
                    this._currentlyCreatingBlocks.delete(r), this._timers.delete(e);
                }, 1e3);
                this._timers.add(e);
            }
        });
    }
    _applyDeleteUI(e, t, n) {
        const o = e.blockId || e.id, a = t.getBlockById(o);
        if (!a) return;
        ("procedures_definition" === a.type || "procedures_prototype" === a.type) && this.isRecentlyCreatedProcedureBlock(o) || this._withEventsDisabled(n, () => {
            a.dispose(!1, !0);
        });
    }
    _applyMoveUI(e, t, n) {
        const o = e.blockId || e.id, a = t.getBlockById(o);
        a && this._withEventsDisabled(n, () => {
            if (a.getParent() && a.unplug(!1), e.newCoordinate) {
                const t = a.getRelativeToSurfaceXY();
                a.moveBy(e.newCoordinate.x - t.x, e.newCoordinate.y - t.y);
            } else if (e.newParentId) {
                const n = t.getBlockById(e.newParentId);
                if (!n) return;
                const o = a.outputConnection || a.previousConnection;
                let r = null;
                if (e.newInputName) {
                    const t = n.getInput(e.newInputName);
                    t && (r = t.connection);
                } else o && n.nextConnection && (r = n.nextConnection);
                r && o && r.connect(o);
            }
        });
    }
    _applyChangeUI(e, t, n) {
        if (!e.blockId || !e.name || "field" !== e.element) return;
        const o = t.getBlockById(e.blockId);
        if (!o) return;
        const a = o.getField(e.name);
        a && "newValue" in e && this._withEventsDisabled(n, () => {
            a.setValue(e.newValue);
        });
    }
    _applyMutationChangeUI(e, t, n) {
        if (!e.blockId || "mutation" !== e.element) return;
        const o = t.getBlockById(e.blockId);
        o && "function" == typeof o.domToMutation && void 0 !== e.newValue && this._withEventsDisabled(n, () => {
            const a = n.Xml.textToDom("<xml>".concat(e.newValue, "</xml>"));
            a && a.firstChild && (o.domToMutation(a.firstChild), o.rendered && o.initSvg && !o.isInsertionMarker() && (o.initSvg(), 
            o.render()), this.vm.editingTarget && this.vm.editingTarget.blocks && this.vm.editingTarget.blocks.populateProcedureCache(), 
            t.toolbox_ && t.toolbox_.refreshSelection());
        });
    }
    _applyCommentCreateUI(e, t, n) {
        n.Xml && this._withEventsDisabled(n, () => {
            if (e.xml) {
                let o;
                if ("string" == typeof e.xml ? o = e.xml : n.Xml.domToText ? o = n.Xml.domToText(e.xml) : e.xml.outerHTML && (o = e.xml.outerHTML), 
                o) {
                    const e = n.Xml.textToDom("<xml>".concat(o, "</xml>"));
                    return void n.Xml.domToWorkspace(e, t);
                }
            }
            if (e.blockId) {
                const n = t.getBlockById(e.blockId);
                if (n && n.setCommentText) {
                    const t = e.xy ? e.xy.x : 0, o = e.xy ? e.xy.y : 0;
                    n.setCommentText(e.text || "", e.commentId, t, o, e.minimized || !1), n.comment && e.width && e.height && n.comment.setSize(e.width, e.height);
                }
            } else if (n.WorkspaceComment) {
                const o = new n.WorkspaceComment(t, e.text || "", e.height || 100, e.width || 200, e.minimized || !1, e.commentId);
                e.xy && o.moveTo(e.xy.x, e.xy.y);
            }
        });
    }
    _applyCommentDeleteUI(e, t, n) {
        const o = t.getCommentById(e.commentId);
        o && this._withEventsDisabled(n, () => {
            o.dispose(!1, !1);
        });
    }
    _applyCommentMoveUI(e, t, n) {
        const o = t.getCommentById(e.commentId);
        o && this._withEventsDisabled(n, () => {
            if (e.newCoordinate_) o.moveTo(e.newCoordinate_.x, e.newCoordinate_.y); else if (e.newCoordinate) {
                const t = "string" == typeof e.newCoordinate ? e.newCoordinate.split(",").map(parseFloat) : [ e.newCoordinate.x, e.newCoordinate.y ];
                o.moveTo(t[0], t[1]);
            }
        });
    }
    _applyCommentChangeUI(e, t, n) {
        const o = t.getCommentById(e.commentId);
        o && this._withEventsDisabled(n, () => {
            const t = e.newContents_ || e.newContents;
            t && (void 0 !== t.minimized && o.setMinimized && o.setMinimized(t.minimized), t.width && t.height && o.setSize && o.setSize(t.width, t.height), 
            t.text && o.setText && o.setText(t.text));
        });
    }
    _applyVariableUI(e, t) {
        if (e.run && "function" == typeof e.run) if ("var_delete" === e.type) {
            const n = t.getVariableById(e.varId);
            if (!n) return;
            const o = t.variableMap_.getVariableUsesById(e.varId);
            o && o.length > 0 ? t.deleteVariableInternal_(n, o) : t.variableMap_.deleteVariable(n);
        } else e.run(!0);
    }
    _applyTargetUpdate(e) {
        const t = this.vm.runtime.getTargetById(e.targetId);
        if (!t) return;
        const n = e.props;
        "number" != typeof n.x && "number" != typeof n.y || t.setXY("number" == typeof n.x ? n.x : t.x, "number" == typeof n.y ? n.y : t.y), 
        "number" == typeof n.direction && t.setDirection(n.direction), "number" == typeof n.size && t.setSize(n.size), 
        "boolean" == typeof n.visible && t.setVisible(n.visible), "string" == typeof n.rotationStyle && t.setRotationStyle(n.rotationStyle), 
        "boolean" == typeof n.draggable && t.setDraggable(n.draggable), this.vm.runtime.requestTargetsUpdate(t);
    }
    async _applyAssetOp(e, t) {
        const n = this.vm, o = n.runtime;
        switch (e) {
          case m.SPRITE_ADD:
            {
                if (o.getTargetById(t.targetId)) return;
                let e;
                try {
                    e = JSON.parse(JSON.stringify(t.spriteJson));
                } catch (e) {
                    return void console.warn("[Collab] Dropping SPRITE_ADD op: malformed spriteJson payload", e);
                }
                if (!e || "object" != typeof e || "costumes" in e && !Array.isArray(e.costumes) || "sounds" in e && !Array.isArray(e.sounds)) return void console.warn("[Collab] Dropping SPRITE_ADD op: invalid sprite structure");
                this._attachAssets(e.costumes || []), this._attachAssets(e.sounds || []);
                const a = n.editingTarget ? n.editingTarget.id : null, r = new Set(o.targets.map(e => e.id));
                await n.addSprite(e);
                const i = o.targets.find(e => !r.has(e.id));
                return i && (i.id = t.targetId), a && o.getTargetById(a) && n.setEditingTarget(a), 
                void n.emitTargetsUpdate(!1);
            }

          case m.SPRITE_DELETE:
            if (!o.getTargetById(t.targetId)) return;
            return void n.deleteSprite(t.targetId);

          case m.SPRITE_RENAME:
            if (!o.getTargetById(t.targetId)) return;
            return void n.renameSprite(t.targetId, t.name);

          case m.SPRITE_REORDER:
            {
                const e = o.targets.findIndex(e => e.id === t.targetId);
                if (-1 === e) return;
                return void n.reorderTarget(e, t.newIndex);
            }

          case m.EXTENSION_LOAD:
            {
                const e = n.extensionManager;
                if (!e) return;
                const o = t.extensionId;
                if (e.isExtensionLoaded(o)) return;
                if ("string" == typeof o && /^(https?:|data:|file:)/i.test(o) && "function" == typeof e.getExtensionURLs) {
                    const t = e.getExtensionURLs(), n = Object.keys(t).find(e => t[e] === o);
                    if (n && e.isExtensionLoaded(n)) return;
                }
                return void await e.loadExtensionURL(o);
            }

          case m.EXTENSION_REMOVE:
            return void (n.extensionManager && "function" == typeof n.extensionManager.removeExtension && n.extensionManager.removeExtension(t.extensionId));

          case m.EXTENSION_REORDER:
            if (n.extensionManager && "function" == typeof n.extensionManager.reorderExtension) {
                const e = Array.from(n.extensionManager._loadedExtensions.keys()).indexOf(t.extensionId);
                -1 !== e && n.extensionManager.reorderExtension(e, t.newIndex);
            }
            return;
        }
        const a = o.getTargetById(t.targetId);
        if (!a) return;
        const r = n.editingTarget ? n.editingTarget.id : null, i = r !== t.targetId;
        i && n.setEditingTarget(t.targetId);
        try {
            await this._applyEditingTargetOp(e, t, a);
        } finally {
            i && r && o.getTargetById(r) && n.setEditingTarget(r);
        }
    }
    async _applyEditingTargetOp(e, t, n) {
        const o = this.vm;
        switch (e) {
          case m.COSTUME_ADD:
            {
                const e = t.costume;
                if (n.getCostumes().some(t => t.md5 === e.md5)) return;
                const a = pe(o, e.md5), r = {
                    name: e.name,
                    md5: e.md5,
                    dataFormat: e.dataFormat,
                    rotationCenterX: e.rotationCenterX,
                    rotationCenterY: e.rotationCenterY,
                    bitmapResolution: e.bitmapResolution,
                    assetId: e.assetId
                };
                return a && (r.asset = a), void await o.addCostume(e.md5, r, t.targetId);
            }

          case m.COSTUME_DELETE:
            return void (n.getCostumes()[t.index] && o.deleteCostume(t.index));

          case m.COSTUME_RENAME:
            return void (n.getCostumes()[t.index] && o.renameCostume(t.index, t.name));

          case m.COSTUME_REORDER:
            return void (n.getCostumes()[t.oldIndex] && o.reorderCostume(t.targetId, t.oldIndex, t.newIndex));

          case m.COSTUME_DUPLICATE:
            return void (n.getCostumes()[t.index] && await o.duplicateCostume(t.index));

          case m.COSTUME_SELECT:
            return void (n.getCostumes()[t.index] && (n.setCostume(t.index), o.runtime.requestTargetsUpdate(n)));

          case m.COSTUME_UPDATE:
            if (!n.getCostumes()[t.index]) return;
            return t.isVector ? void o.updateSvg(t.index, t.svg, t.rotationCenterX, t.rotationCenterY) : void await this._applyBitmapUpdate(t);

          case m.SOUND_ADD:
            {
                const e = t.sound;
                if (n.getSounds().some(t => t.md5 === e.md5)) return;
                const a = pe(o, e.md5), r = {
                    name: e.name,
                    md5: e.md5,
                    dataFormat: e.dataFormat,
                    assetId: e.assetId,
                    rate: e.rate,
                    sampleCount: e.sampleCount
                };
                return a && (r.asset = a), void await o.addSound(r, t.targetId);
            }

          case m.SOUND_DELETE:
            return void (n.getSounds()[t.index] && o.deleteSound(t.index));

          case m.SOUND_RENAME:
            return void (n.getSounds()[t.index] && o.renameSound(t.index, t.name));

          case m.SOUND_REORDER:
            return void (n.getSounds()[t.oldIndex] && o.reorderSound(t.targetId, t.oldIndex, t.newIndex));

          case m.SOUND_DUPLICATE:
            return void (n.getSounds()[t.index] && await o.duplicateSound(t.index));

          case m.SOUND_UPDATE:
            {
                if (!n.getSounds()[t.index]) return;
                const e = t.audioData, a = window.AudioContext || window.webkitAudioContext;
                if (!a) return;
                const r = (new a).createBuffer(e.numberOfChannels, e.length, e.sampleRate);
                for (let t = 0; t < e.numberOfChannels; t++) {
                    const n = r.getChannelData(t), o = e.channels[t] || [];
                    for (let e = 0; e < o.length; e++) n[e] = o[e];
                }
                return void o.updateSoundBuffer(t.index, r);
            }

          case m.BLOCKS_SHARE:
            return void await o.shareBlocksToTarget(t.blocks, t.targetId);
        }
    }
    _applyBitmapUpdate(e) {
        return new Promise(t => {
            const n = new Image;
            n.onload = () => {
                try {
                    const o = document.createElement("canvas");
                    o.width = n.width, o.height = n.height;
                    const a = o.getContext("2d");
                    a.drawImage(n, 0, 0);
                    const r = a.getImageData(0, 0, o.width, o.height);
                    this.vm.updateBitmap(e.index, r, e.rotationCenterX, e.rotationCenterY, e.bitmapResolution || 2);
                } finally {
                    t();
                }
            }, n.onerror = () => t(), n.src = e.bitmapData;
        });
    }
    _attachAssets(e) {
        e.forEach(e => {
            if (!e.md5ext) return;
            const t = pe(this.vm, e.md5ext);
            t && (e.asset = t, e.assetId = t.assetId);
        });
    }
};

var he = class {
    constructor(e) {
        let t = e.vm, n = e.applier, o = e.onLocalOp;
        this.vm = t, this.applier = n, this.onLocalOp = o, this.workspace = null, this._suppressed = !1, 
        this._suppressUntil = 0, this._pendingCreates = new Map, this._pendingMoves = new Map, 
        this._textDebounces = new Map, this._syncedProcedureBlocks = new Set, this._blockListener = this._blockListener.bind(this), 
        this._onWorkspaceUpdate = () => {
            this._suppressUntil = Date.now() + 500;
        }, this.vm && this.vm.on("workspaceUpdate", this._onWorkspaceUpdate);
    }
    setSuppressed(e) {
        this._suppressed = e;
    }
    attach(e) {
        e && this.workspace !== e && (this.detach(), this.workspace = e, this._suppressUntil = Date.now() + 500, 
        e.addChangeListener(this._blockListener), e.getAllBlocks(!0).forEach(e => {
            "procedures_definition" === e.type && this._syncedProcedureBlocks.add(e.id);
        }));
    }
    detach() {
        if (this.workspace) try {
            this.workspace.removeChangeListener(this._blockListener);
        } catch (e) {}
        this.workspace = null, this._clearTimers();
    }
    destroy() {
        this.detach(), this.vm && this.vm.removeListener("workspaceUpdate", this._onWorkspaceUpdate), 
        this._syncedProcedureBlocks.clear();
    }
    flush() {
        this._pendingCreates.forEach((e, t) => {
            clearTimeout(e.timer), this._flushCreate(t);
        }), this._pendingMoves.forEach((e, t) => {
            clearTimeout(e.timer), this._pendingMoves.delete(t), this._emit(e.payload);
        });
    }
    syncProcedureBlocks() {
        if (!this.workspace || this._isSuppressed()) return;
        const e = window.ScratchBlocks;
        e && e.Xml && this.workspace.getAllBlocks(!0).forEach(t => {
            if ("procedures_definition" === t.type && !this._syncedProcedureBlocks.has(t.id)) {
                this._syncedProcedureBlocks.add(t.id);
                try {
                    const n = e.Xml.blockToDom(t), o = e.Xml.domToText(n);
                    this._emit({
                        event: {
                            type: "create",
                            blockId: t.id,
                            xml: o,
                            recordUndo: !1
                        },
                        targetId: this._editingTargetId()
                    });
                } catch (e) {}
            }
        });
    }
    _editingTargetId() {
        return this.vm && this.vm.editingTarget ? this.vm.editingTarget.id : null;
    }
    isSuppressed() {
        return this._suppressed || this.applier.isApplyingRemote || Date.now() < this._suppressUntil;
    }
    isVmCaptureSuppressed() {
        return this._suppressed || this.applier.isApplyingRemote;
    }
    _isSuppressed() {
        return this.isSuppressed();
    }
    _emit(e) {
        this.onLocalOp(m.BLOCK_EVENT, e);
    }
    _blockListener(e) {
        if (this._isSuppressed() || e._syncOriginated) return;
        if (!(e => !(!e || !e.type) && (-1 !== ie.indexOf(e.type) && (("change" !== e.type || "select" !== e.element && "click" !== e.element) && ("create" !== e.type || !e.xml || "object" != typeof e.xml || "shadow" !== e.xml.nodeName))))(e)) return;
        const t = e.blockId || e.id;
        if (!(this.applier.isCurrentlyCreatingBlock(t) || this.applier.isInProcedureCreationWindow() && this._isProcedureBlockEvent(e, t))) {
            if ("change" === e.type && "field" === e.element && e.name && t) {
                const n = this.workspace && this.workspace.getBlockById ? this.workspace.getBlockById(t) : null, o = n && n.getField(e.name);
                if (o && o.constructor && ("FieldTextInput" === o.constructor.name || "FieldTextInputRepeatable" === o.constructor.name || "FieldNumber" === o.constructor.name)) {
                    const n = "".concat(t, "-").concat(e.name), o = this._textDebounces.get(n);
                    return o && clearTimeout(o), void this._textDebounces.set(n, setTimeout(() => {
                        if (this._textDebounces.delete(n), !this.workspace) return;
                        const o = this.workspace.getBlockById(t), a = o && o.getField(e.name);
                        a && (e.newValue = a.getValue(), this._capture(e, t));
                    }, 300));
                }
            }
            this._capture(e, t);
        }
    }
    _isProcedureBlockEvent(e, t) {
        if (t && this.workspace) {
            const e = this.workspace.getBlockById(t);
            if (e && ("procedures_definition" === e.type || "procedures_prototype" === e.type)) return !0;
        }
        return !(!e.xml || "string" != typeof e.xml || !e.xml.includes("procedures_definition") && !e.xml.includes("procedures_prototype"));
    }
    _capture(e, t) {
        const n = {
            event: ((e, t) => {
                const n = t.toJson();
                if ("move" === t.type && (t.oldParentId && (n.oldParentId = t.oldParentId), t.oldInputName && (n.oldInputName = t.oldInputName), 
                t.oldCoordinate && (n.oldCoordinate = "".concat(Math.round(t.oldCoordinate.x), ",").concat(Math.round(t.oldCoordinate.y)))), 
                "change" === t.type && (void 0 !== t.newValue && (n.newValue = t.newValue), void 0 !== t.oldValue && (n.oldValue = t.oldValue), 
                t.name && (n.name = t.name), t.element && (n.element = t.element)), "comment_create" === t.type && (t.xy && (n.xy = {
                    x: t.xy.x,
                    y: t.xy.y
                }), t.commentId && (n.commentId = t.commentId), t.blockId && (n.blockId = t.blockId), 
                void 0 !== t.text && (n.text = t.text), void 0 !== t.width && (n.width = t.width), 
                void 0 !== t.height && (n.height = t.height), void 0 !== t.minimized && (n.minimized = t.minimized), 
                t.xml)) {
                    const e = window.ScratchBlocks;
                    e && e.Xml && e.Xml.domToText ? n.xml = e.Xml.domToText(t.xml) : t.xml.outerHTML && (n.xml = t.xml.outerHTML);
                }
                "comment_delete" === t.type && (t.commentId && (n.commentId = t.commentId), t.blockId && (n.blockId = t.blockId)), 
                "comment_move" === t.type && (t.commentId && (n.commentId = t.commentId), t.newCoordinate_ && (n.newCoordinate = "".concat(Math.round(t.newCoordinate_.x), ",").concat(Math.round(t.newCoordinate_.y)))), 
                "comment_change" === t.type && (void 0 !== t.oldContents_ && (n.oldContents = t.oldContents_), 
                void 0 !== t.newContents_ && (n.newContents = t.newContents_), void 0 !== t.oldContents && (n.oldContents = t.oldContents), 
                void 0 !== t.newContents && (n.newContents = t.newContents), t.commentId && (n.commentId = t.commentId)), 
                "var_create" !== t.type && "var_delete" !== t.type || (void 0 !== t.varType && (n.varType = t.varType), 
                void 0 !== t.varName && (n.varName = t.varName), void 0 !== t.isLocal && (n.isLocal = t.isLocal), 
                void 0 !== t.isCloud && (n.isCloud = t.isCloud), t.varId && (n.varId = t.varId)), 
                "var_rename" === t.type && (void 0 !== t.oldName && (n.oldName = t.oldName), void 0 !== t.newName && (n.newName = t.newName), 
                t.varId && (n.varId = t.varId));
                const o = e && e.editingTarget;
                return o && (n.targetName = o.getName()), n;
            })(this.vm, e),
            targetId: this._editingTargetId()
        };
        if ("create" === e.type) {
            e.xml && e.xml;
            const o = this._pendingCreates.get(t);
            return o && clearTimeout(o.timer), this._pendingCreates.set(t, {
                payload: n,
                timer: setTimeout(() => this._flushCreate(t), 150)
            }), void (t && this._syncedProcedureBlocks.add(t));
        }
        if ("move" === e.type) {
            if (this._pendingCreates.has(t)) {
                const e = this._pendingMoves.get(t);
                return e && e.timer && clearTimeout(e.timer), void this._pendingMoves.set(t, {
                    payload: n,
                    timer: null
                });
            }
            const e = this._pendingMoves.get(t);
            return e && e.timer && clearTimeout(e.timer), void this._pendingMoves.set(t, {
                payload: n,
                timer: setTimeout(() => {
                    const e = this._pendingMoves.get(t);
                    e && (this._pendingMoves.delete(t), this._emit(e.payload));
                }, 50)
            });
        }
        if ("delete" === e.type) {
            const e = this._pendingCreates.get(t);
            if (e) {
                clearTimeout(e.timer), this._pendingCreates.delete(t);
                const n = this._pendingMoves.get(t);
                return n && n.timer && clearTimeout(n.timer), void this._pendingMoves.delete(t);
            }
        }
        if (this._pendingCreates.has(t)) {
            const e = this._pendingCreates.get(t);
            clearTimeout(e.timer), this._flushCreate(t);
        }
        this._emit(n);
    }
    _flushCreate(e) {
        const t = this._pendingCreates.get(e);
        if (!t) return;
        if (this._pendingCreates.delete(e), this.workspace && !this.workspace.getBlockById(e)) {
            const t = this._pendingMoves.get(e);
            return void (t && (t.timer && clearTimeout(t.timer), this._pendingMoves.delete(e)));
        }
        this._emit(t.payload);
        const n = this._pendingMoves.get(e);
        n && (n.timer && clearTimeout(n.timer), this._pendingMoves.delete(e), this._emit(n.payload));
    }
    _clearTimers() {
        this._pendingCreates.forEach(e => clearTimeout(e.timer)), this._pendingCreates.clear(), 
        this._pendingMoves.forEach(e => {
            e.timer && clearTimeout(e.timer);
        }), this._pendingMoves.clear(), this._textDebounces.forEach(e => clearTimeout(e)), 
        this._textDebounces.clear();
    }
};

var ge = class {
    constructor() {
        this._patches = [];
    }
    patch(e, t, n) {
        if (!e || "function" != typeof e[t]) throw new Error("cannot patch missing method: ".concat(t));
        if (this._patches.some(n => n.obj === e && n.method === t)) throw new Error("method already patched: ".concat(t));
        const o = e[t], a = n(o.bind(e));
        e[t] = a, this._patches.push({
            obj: e,
            method: t,
            original: o,
            wrapper: a
        });
    }
    unpatchAll() {
        for (;this._patches.length > 0; ) {
            const e = this._patches.pop(), t = e.obj, n = e.method, o = e.original, a = e.wrapper;
            t[n] === a ? t[n] = o : console.warn("[Collab] ".concat(n, " was re-patched by someone else; not restoring"));
        }
    }
    get patchCount() {
        return this._patches.length;
    }
};

const be = e => ({
    name: e.name,
    md5: e.md5,
    dataFormat: e.dataFormat,
    rotationCenterX: e.rotationCenterX,
    rotationCenterY: e.rotationCenterY,
    bitmapResolution: e.bitmapResolution,
    assetId: e.assetId
}), fe = e => ({
    name: e.name,
    md5: e.md5,
    dataFormat: e.dataFormat,
    assetId: e.assetId,
    rate: e.rate,
    sampleCount: e.sampleCount
}), ye = e => {
    const t = document.createElement("canvas");
    return t.width = e.width, t.height = e.height, t.getContext("2d").putImageData(e, 0, 0), 
    t.toDataURL();
}, ve = e => {
    const t = [];
    for (let n = 0; n < e.numberOfChannels; n++) t.push(Array.from(e.getChannelData(n)));
    return {
        numberOfChannels: e.numberOfChannels,
        length: e.length,
        sampleRate: e.sampleRate,
        channels: t
    };
};

var we = e => {
    let t = e.vm, n = e.patcher, o = e.isSuppressed, a = e.onLocalOp, r = e.onProjectLoaded;
    const i = t.runtime, s = () => t.editingTarget ? t.editingTarget.id : null, l = () => {
        const e = t.editingTarget;
        if (!e || !e.sprite || e.isStage) return;
        const n = ((e, t) => {
            const n = JSON.parse(e.toJSON(t));
            return {
                spriteJson: n,
                assetRefs: [].concat(n.costumes || [], n.sounds || []).map(e => e.md5ext).filter(Boolean)
            };
        })(t, e.id), o = n.spriteJson, r = n.assetRefs;
        a(m.SPRITE_ADD, {
            targetId: e.id,
            spriteJson: o,
            assetRefs: r
        });
    };
    n.patch(t, "addSprite", e => function() {
        const t = e(...arguments);
        return !o() && t && t.then && t.then(() => {
            l();
        }), t;
    }), n.patch(t, "duplicateSprite", e => function() {
        const t = e(...arguments);
        return !o() && t && t.then && t.then(() => {
            l();
        }), t;
    }), n.patch(t, "deleteSprite", e => t => {
        const n = Boolean(i.getTargetById(t)), r = e(t);
        return !o() && n && a(m.SPRITE_DELETE, {
            targetId: t
        }), r;
    }), n.patch(t, "renameSprite", e => (t, n) => {
        const r = e(t, n);
        if (!o()) {
            const e = i.getTargetById(t);
            a(m.SPRITE_RENAME, {
                targetId: t,
                name: e ? e.getName() : n
            });
        }
        return r;
    }), n.patch(t, "reorderTarget", e => (t, n) => {
        const r = e(t, n);
        if (!o() && r) {
            const e = i.targets[n];
            e && a(m.SPRITE_REORDER, {
                targetId: e.id,
                newIndex: n
            });
        }
        return r;
    });
    const c = (e, t) => {
        !o() && e && e.then && e.then(() => {
            const e = t || s(), n = e ? i.getTargetById(e) : null;
            if (!n) return;
            const o = n.getCostumes(), r = o[n.currentCostume] || o[o.length - 1];
            r && r.md5 && a(m.COSTUME_ADD, {
                targetId: e,
                costume: be(r),
                assetRefs: [ r.md5 ]
            });
        });
    };
    n.patch(t, "addCostume", e => (t, n, o, a) => {
        const r = e(t, n, o, a);
        return c(r, o), r;
    }), "function" == typeof t.addCostumeFromLibrary && n.patch(t, "addCostumeFromLibrary", e => (t, n) => {
        const o = e(t, n);
        return c(o, null), o;
    }), n.patch(t, "deleteCostume", e => t => {
        const n = s(), r = e(t);
        return !o() && n && a(m.COSTUME_DELETE, {
            targetId: n,
            index: t
        }), r;
    }), n.patch(t, "renameCostume", e => (t, n) => {
        const r = e(t, n), i = s();
        return !o() && i && a(m.COSTUME_RENAME, {
            targetId: i,
            index: t,
            name: n
        }), r;
    }), n.patch(t, "reorderCostume", e => (t, n, r) => {
        const i = e(t, n, r);
        return !o() && i && a(m.COSTUME_REORDER, {
            targetId: t,
            oldIndex: n,
            newIndex: r
        }), i;
    }), n.patch(t, "duplicateCostume", e => t => {
        const n = s(), r = e(t);
        return !o() && n && a(m.COSTUME_DUPLICATE, {
            targetId: n,
            index: t
        }), r;
    }), n.patch(t, "addSound", e => (t, n) => {
        const r = e(t, n);
        return !o() && r && r.then && r.then(() => {
            const e = n || s(), t = e ? i.getTargetById(e) : null;
            if (!t) return;
            const o = t.getSounds(), r = o[o.length - 1];
            r && r.md5 && a(m.SOUND_ADD, {
                targetId: e,
                sound: fe(r),
                assetRefs: [ r.md5 ]
            });
        }), r;
    }), n.patch(t, "deleteSound", e => t => {
        const n = s(), r = e(t);
        return !o() && n && a(m.SOUND_DELETE, {
            targetId: n,
            index: t
        }), r;
    }), n.patch(t, "renameSound", e => (t, n) => {
        const r = e(t, n), i = s();
        return !o() && i && a(m.SOUND_RENAME, {
            targetId: i,
            index: t,
            name: n
        }), r;
    }), n.patch(t, "reorderSound", e => (t, n, r) => {
        const i = e(t, n, r);
        return !o() && i && a(m.SOUND_REORDER, {
            targetId: t,
            oldIndex: n,
            newIndex: r
        }), i;
    }), n.patch(t, "duplicateSound", e => t => {
        const n = s(), r = e(t);
        return !o() && n && a(m.SOUND_DUPLICATE, {
            targetId: n,
            index: t
        }), r;
    }), n.patch(t, "updateSvg", e => (t, n, r, i) => {
        const l = e(t, n, r, i), c = s();
        return !o() && c && a(m.COSTUME_UPDATE, {
            targetId: c,
            index: t,
            isVector: !0,
            svg: n,
            rotationCenterX: r,
            rotationCenterY: i
        }), l;
    }), n.patch(t, "updateBitmap", e => (t, n, r, i, l) => {
        const c = e(t, n, r, i, l), d = s();
        if (!o() && d) try {
            a(m.COSTUME_UPDATE, {
                targetId: d,
                index: t,
                isVector: !1,
                bitmapData: ye(n),
                rotationCenterX: r,
                rotationCenterY: i,
                bitmapResolution: l || 2
            });
        } catch (e) {}
        return c;
    }), "function" == typeof t.updateSoundBuffer && n.patch(t, "updateSoundBuffer", e => (t, n, r) => {
        const i = e(t, n, r), l = s();
        if (!o() && l && n) try {
            a(m.SOUND_UPDATE, {
                targetId: l,
                index: t,
                audioData: ve(n)
            });
        } catch (e) {}
        return i;
    }), n.patch(t, "shareBlocksToTarget", e => (t, n, r) => {
        const i = e(t, n, r);
        return o() || a(m.BLOCKS_SHARE, {
            targetId: n,
            blocks: t
        }), i;
    }), t.extensionManager && (n.patch(t.extensionManager, "loadExtensionURL", e => function(t) {
        for (var n = arguments.length, r = new Array(n > 1 ? n - 1 : 0), i = 1; i < n; i++) r[i - 1] = arguments[i];
        const s = e(t, ...r);
        return o() || a(m.EXTENSION_LOAD, {
            extensionId: String(t)
        }), s;
    }), "function" == typeof t.extensionManager.removeExtension && n.patch(t.extensionManager, "removeExtension", e => function(t) {
        for (var n = arguments.length, r = new Array(n > 1 ? n - 1 : 0), i = 1; i < n; i++) r[i - 1] = arguments[i];
        const s = e(t, ...r);
        return o() || a(m.EXTENSION_REMOVE, {
            extensionId: String(t)
        }), s;
    }), "function" == typeof t.extensionManager.reorderExtension && n.patch(t.extensionManager, "reorderExtension", e => (n, r) => {
        const i = Array.from(t.extensionManager._loadedExtensions.keys())[n], s = e(n, r);
        return !o() && i && a(m.EXTENSION_REORDER, {
            extensionId: i,
            newIndex: r
        }), s;
    }));
    let d = new Map, u = null;
    "function" == typeof t.loadProject && n.patch(t, "loadProject", e => function(n) {
        d.clear();
        const a = o();
        for (var i = arguments.length, s = new Array(i > 1 ? i - 1 : 0), l = 1; l < i; l++) s[l - 1] = arguments[l];
        const c = e.call(t, n, ...s);
        return c && c.then && !a && r && c.then(() => {
            r();
        }).catch(() => {}), c;
    });
    const p = () => {
        if (o()) return;
        const e = t.editingTarget;
        if (!e) return;
        const n = d.get(e.id), r = e.currentCostume;
        n !== r && (d.set(e.id, r), void 0 !== n && (u && clearTimeout(u), u = setTimeout(() => {
            u = null, !o() && t.editingTarget && a(m.COSTUME_SELECT, {
                targetId: t.editingTarget.id,
                index: t.editingTarget.currentCostume
            });
        }, 200)));
    };
    t.on("targetsUpdate", p);
    const h = new Map, g = (e, t) => {
        if (o()) return;
        if (!e || !t) return;
        const n = {};
        if ([ "x", "y", "direction", "size", "visible", "rotationStyle" ].forEach(e => {
            void 0 !== t[e] && (n[e] = t[e]);
        }), 0 === Object.keys(n).length) return;
        const r = h.get(e.id);
        r ? Object.assign(r.props, n) : h.set(e.id, {
            props: n,
            timer: setTimeout(() => {
                const t = h.get(e.id);
                h.delete(e.id), t && !o() && a(m.TARGET_UPDATE, {
                    targetId: e.id,
                    props: t.props
                });
            }, 100)
        });
    };
    return i.on("SPRITE_INFO_CHANGED", g), () => {
        t.removeListener("targetsUpdate", p), i.removeListener("SPRITE_INFO_CHANGED", g), 
        u && clearTimeout(u), h.forEach(e => clearTimeout(e.timer)), h.clear(), d = null;
    };
};

const _e = e => {
    const t = new Uint8Array(e);
    let n = "";
    for (let e = 0; e < t.byteLength; e++) n += String.fromCharCode(t[e]);
    return btoa(n);
}, ke = e => {
    if (e instanceof ArrayBuffer) return e;
    if (ArrayBuffer.isView(e)) return e.buffer.slice(e.byteOffset, e.byteOffset + e.byteLength);
    if ("string" == typeof e) return (e => {
        const t = atob(e), n = new Uint8Array(t.length);
        for (let e = 0; e < t.length; e++) n[e] = t.charCodeAt(e);
        return n.buffer;
    })(e);
    throw new Error("snapshot data must be binary");
};

class Se extends o {
    constructor(e) {
        let t = e.session, n = e.transport, o = e.getProjectData, a = e.getTargetIds, r = e.getExtensions;
        super(), this.session = t, this.transport = n, this.getProjectData = o, this.getTargetIds = a || null, 
        this.getExtensions = r || null, this._transfers = new Map, this._pushes = new Map, 
        this._transferCounter = 0, this._onSnapshotNeeded = e => {
            let t = e.peerId;
            this.startTransfer(t);
        }, this._onSnapshotMessage = (e, t) => {
            t.type === b.ACK ? this._onAck(e, t.payload) : t.type === b.REQUEST ? this.startTransfer(e) : t.type === b.PUSH ? this._onPushBegin(e, t.payload) : t.type === b.CHUNK ? this._onPushChunk(e, t.payload) : t.type === b.PUSH_COMPLETE && this._onPushComplete(e, t.payload);
        }, this._onUserLeft = e => {
            this._transfers.delete(e.id), this._pushes.delete(e.id);
        }, t.on("snapshot-needed", this._onSnapshotNeeded), t.on("snapshot-message", this._onSnapshotMessage), 
        t.on("user-left", this._onUserLeft);
    }
    destroy() {
        this.session.off("snapshot-needed", this._onSnapshotNeeded), this.session.off("snapshot-message", this._onSnapshotMessage), 
        this.session.off("user-left", this._onUserLeft), this._transfers.clear(), this._pushes.clear(), 
        this.removeAllListeners();
    }
    async startTransfer(e) {
        this._transferCounter++;
        const t = "snapshot-".concat(this._transferCounter);
        let n, o, a, r;
        this._transfers.set(e, {
            transferId: t,
            starting: !0
        }), this.emit("upload-start", {
            peerId: e
        });
        try {
            o = this.session.seq, n = ke(await this.getProjectData()), a = this.getTargetIds ? this.getTargetIds() : null, 
            r = this.getExtensions ? this.getExtensions() : null;
        } catch (t) {
            return this._transfers.delete(e), void this.emit("upload-error", {
                peerId: e,
                error: t
            });
        }
        const i = this._transfers.get(e);
        if (!i || i.transferId !== t) return;
        const s = Math.max(1, Math.ceil(n.byteLength / 65536)), l = {
            transferId: t,
            buffer: n,
            chunkCount: s,
            nextIndex: 0,
            ackedCount: 0
        };
        this._transfers.set(e, l);
        const c = {
            transferId: t,
            totalBytes: n.byteLength,
            chunkCount: s,
            atSeq: o
        };
        a && (c.targetIds = a), r && (c.extensions = r), this.transport.send(e, Z(b.BEGIN, c));
        for (let t = 0; t < 4; t++) this._sendNextChunk(e, l);
    }
    _sendNextChunk(e, t) {
        if (t.nextIndex >= t.chunkCount) return;
        const n = t.nextIndex++, o = 65536 * n, a = t.buffer.slice(o, Math.min(o + 65536, t.buffer.byteLength)), r = _e(a);
        this.transport.send(e, Z(b.CHUNK, {
            transferId: t.transferId,
            index: n,
            data: r
        }));
    }
    _onAck(e, t) {
        let n = t.transferId;
        const o = this._transfers.get(e);
        if (o && o.transferId === n && !o.starting) {
            if (o.ackedCount++, this.emit("upload-progress", {
                peerId: e,
                sent: Math.min(65536 * o.ackedCount, o.buffer.byteLength),
                total: o.buffer.byteLength
            }), o.ackedCount >= o.chunkCount) return this._transfers.delete(e), void this.emit("upload-complete", {
                peerId: e
            });
            this._sendNextChunk(e, o);
        }
    }
    _onPushBegin(e, t) {
        let n = t.transferId, o = t.totalBytes, a = t.chunkCount;
        this._pushes.set(e, {
            transferId: n,
            totalBytes: o,
            chunkCount: a,
            chunks: new Array(a),
            receivedCount: 0,
            receivedBytes: 0
        });
    }
    _onPushChunk(e, t) {
        let n = t.transferId, o = t.index, a = t.data;
        const r = this._pushes.get(e);
        r && r.transferId === n && (o >= r.chunkCount || r.chunks[o] || (r.chunks[o] = ke(a), 
        r.receivedCount++, r.receivedBytes += r.chunks[o].byteLength));
    }
    _onPushComplete(e, t) {
        let n = t.transferId;
        const o = this._pushes.get(e);
        if (!o || o.transferId !== n) return;
        if (this._pushes.delete(e), o.receivedCount !== o.chunkCount || o.receivedBytes !== o.totalBytes) return;
        const a = new Uint8Array(o.receivedBytes);
        let r = 0;
        o.chunks.forEach(e => {
            a.set(new Uint8Array(e), r), r += e.byteLength;
        }), this.emit("project-pushed", {
            peerId: e,
            buffer: a.buffer
        });
    }
}

class xe extends o {
    constructor(e) {
        let t = e.session, n = e.transport, o = e.applyProjectData, a = e.remapTargetIds, r = e.loadExtensions;
        super(), this.session = t, this.transport = n, this.applyProjectData = o, this.remapTargetIds = a || null, 
        this.loadExtensions = r || null, this._incoming = null, this._timeout = null, this._resyncAttempts = 0, 
        this._onSnapshotMessage = e => {
            e.type === b.BEGIN ? this._onBegin(e.payload) : e.type === b.CHUNK && this._onChunk(e.payload);
        }, this._onResyncNeeded = () => {
            this.requestResync();
        }, t.on("snapshot-message", this._onSnapshotMessage), t.on("resync-needed", this._onResyncNeeded);
    }
    destroy() {
        this.session.off("snapshot-message", this._onSnapshotMessage), this.session.off("resync-needed", this._onResyncNeeded), 
        this._clearTimeout(), this._incoming = null, this.removeAllListeners();
    }
    requestResync() {
        if (this._resyncAttempts++, this._resyncAttempts > 5) {
            const e = new Error("Failed to synchronize with the host after multiple attempts");
            return this._resyncAttempts = 0, void this.emit("download-error", {
                error: e
            });
        }
        this.session.beginResync(), this.transport.sendToHost(Z(b.REQUEST, {}));
    }
    pushProject(e) {
        if (!e || 0 === e.byteLength) return;
        const t = "push-".concat(Date.now(), "-").concat(Math.random().toString(36).slice(2, 10)), n = Math.max(1, Math.ceil(e.byteLength / 65536));
        this.transport.sendToHost(Z(b.PUSH, {
            transferId: t,
            totalBytes: e.byteLength,
            chunkCount: n
        }));
        for (let o = 0; o < n; o++) {
            const n = 65536 * o, a = e.slice(n, Math.min(n + 65536, e.byteLength));
            this.transport.sendToHost(Z(b.CHUNK, {
                transferId: t,
                index: o,
                data: _e(a)
            }));
        }
        this.transport.sendToHost(Z(b.PUSH_COMPLETE, {
            transferId: t
        }));
    }
    _onBegin(e) {
        let t = e.transferId, n = e.totalBytes, o = e.chunkCount, a = e.atSeq, r = e.targetIds, i = e.extensions;
        this._incoming = {
            transferId: t,
            totalBytes: n,
            chunkCount: o,
            atSeq: a,
            targetIds: r || null,
            extensions: i || null,
            chunks: new Array(o),
            receivedCount: 0,
            receivedBytes: 0
        }, this._armTimeout(), this.emit("download-start", {
            totalBytes: n
        });
    }
    _onChunk(e) {
        let t = e.transferId, n = e.index, o = e.data;
        const a = this._incoming;
        a && a.transferId === t && (n >= a.chunkCount || a.chunks[n] || (a.chunks[n] = ke(o), 
        a.receivedCount++, a.receivedBytes += a.chunks[n].byteLength, this._armTimeout(), 
        this.transport.sendToHost(Z(b.ACK, {
            transferId: t,
            index: n
        })), this.emit("download-progress", {
            loaded: a.receivedBytes,
            total: a.totalBytes
        }), a.receivedCount === a.chunkCount && this._finish(a)));
    }
    async _finish(e) {
        this._incoming = null, this._clearTimeout();
        const t = new Uint8Array(e.receivedBytes);
        let n = 0;
        if (e.chunks.forEach(e => {
            t.set(new Uint8Array(e), n), n += e.byteLength;
        }), t.byteLength !== e.totalBytes) {
            const n = new Error("snapshot size mismatch: expected ".concat(e.totalBytes, ", got ").concat(t.byteLength));
            return this.emit("download-error", {
                error: n
            }), void this.requestResync();
        }
        this.emit("download-complete");
        try {
            await this.applyProjectData(t.buffer);
        } catch (e) {
            return this.emit("download-error", {
                error: e
            }), void this.requestResync();
        }
        if (this._resyncAttempts = 0, e.targetIds && this.remapTargetIds) try {
            this.remapTargetIds(e.targetIds);
        } catch (e) {}
        if (e.extensions && this.loadExtensions) try {
            await this.loadExtensions(e.extensions);
        } catch (e) {}
        this.session.setBaseSeq(e.atSeq), this.transport.sendToHost(Z(b.COMPLETE, {
            transferId: e.transferId
        }));
    }
    _armTimeout() {
        this._clearTimeout(), this._timeout = setTimeout(() => {
            const e = new Error("snapshot transfer stalled");
            this._incoming = null, this.emit("download-error", {
                error: e
            });
        }, 6e4);
    }
    _clearTimeout() {
        this._timeout && (clearTimeout(this._timeout), this._timeout = null);
    }
}

const Me = e => {
    const t = new Uint8Array(e);
    let n = "";
    for (let e = 0; e < t.byteLength; e++) n += String.fromCharCode(t[e]);
    return btoa(n);
}, Ee = e => {
    if (e instanceof ArrayBuffer) return e;
    if (ArrayBuffer.isView(e)) return e.buffer.slice(e.byteOffset, e.byteOffset + e.byteLength);
    if ("string" == typeof e) return (e => {
        const t = atob(e), n = new Uint8Array(t.length);
        for (let e = 0; e < t.length; e++) n[e] = t.charCodeAt(e);
        return n.buffer;
    })(e);
    throw new Error("asset data must be binary");
};

var Ce = class extends o {
    constructor(e) {
        let t = e.isHost, n = e.session, o = e.transport, a = e.getAsset, r = e.storeAsset;
        super(), this.isHost = t, this.session = n, this.transport = o, this.getAsset = a, 
        this.storeAsset = r, this._incoming = new Map, this._requestedFromHost = new Set, 
        this._pendingServes = new Map, this._destroyed = !1, this._onAssetMessage = t ? (e, t) => this._onMessage(e, t) : e => this._onMessage("host", e), 
        n.on("asset-message", this._onAssetMessage);
    }
    destroy() {
        this._destroyed = !0, this.session.off("asset-message", this._onAssetMessage), this._incoming.clear(), 
        this._requestedFromHost.clear(), this._pendingServes.clear(), this.removeAllListeners();
    }
    async sendAsset(e, t) {
        const n = this.getAsset(t);
        if (!n) return !1;
        const o = Ee(n), a = Math.max(1, Math.ceil(o.byteLength / 65536)), r = t => "host" === e ? this.transport.sendToHost(t) : this.transport.send(e, t);
        r(Y(f.BEGIN, {
            md5ext: t,
            totalBytes: o.byteLength,
            chunkCount: a
        }));
        for (let n = 0; n < a; n++) {
            if (await this._waitForDrain(e), this._destroyed) return !1;
            const a = 65536 * n, i = o.slice(a, Math.min(a + 65536, o.byteLength));
            r(Y(f.CHUNK, {
                md5ext: t,
                index: n,
                data: Me(i)
            }));
        }
        return !0;
    }
    async sendAssets(e, t) {
        for (const n of t) await this.sendAsset(e, n);
    }
    _waitForDrain(e) {
        return this.transport.bufferedAmount(e) < 131072 ? Promise.resolve() : new Promise(t => {
            const n = () => {
                this._destroyed || this.transport.bufferedAmount(e) < 131072 ? t() : setTimeout(n, 50);
            };
            setTimeout(n, 50);
        });
    }
    requestFromHost(e) {
        const t = e.filter(e => !this._requestedFromHost.has(e));
        0 !== t.length && (t.forEach(e => this._requestedFromHost.add(e)), this.transport.sendToHost(Y(f.REQUEST, {
            md5exts: t
        })));
    }
    _onMessage(e, t) {
        switch (t.type) {
          case f.REQUEST:
            {
                if (!this.isHost) return;
                const n = t.payload.md5exts, o = n.filter(e => !this.getAsset(e));
                o.forEach(t => {
                    this._pendingServes.has(t) || this._pendingServes.set(t, new Set), this._pendingServes.get(t).add(e), 
                    this.emit("asset-unavailable", {
                        peerId: e,
                        md5ext: t
                    });
                }), o.length > 0 && this.transport.send(e, Y(f.UNAVAILABLE, {
                    md5exts: o
                })), this.sendAssets(e, n.filter(e => this.getAsset(e)));
                break;
            }

          case f.UNAVAILABLE:
            {
                if (this.isHost) return;
                const e = t.payload.md5exts;
                e.forEach(e => this._requestedFromHost.delete(e)), this.emit("asset-unavailable", {
                    md5exts: e
                });
                break;
            }

          case f.BEGIN:
            {
                const n = t.payload, o = n.md5ext, a = n.totalBytes, r = n.chunkCount;
                this._incoming.set("".concat(e, ":").concat(o), {
                    md5ext: o,
                    totalBytes: a,
                    chunkCount: r,
                    chunks: new Array(r),
                    receivedCount: 0,
                    receivedBytes: 0
                });
                break;
            }

          case f.CHUNK:
            {
                const n = t.payload, o = n.md5ext, a = n.index, r = n.data, i = "".concat(e, ":").concat(o), s = this._incoming.get(i);
                if (!s || a >= s.chunkCount || s.chunks[a]) return;
                s.chunks[a] = Ee(r), s.receivedCount++, s.receivedBytes += s.chunks[a].byteLength, 
                s.receivedCount === s.chunkCount && (this._incoming.delete(i), this._finish(s));
                break;
            }
        }
    }
    async _finish(e) {
        if (e.receivedBytes !== e.totalBytes) return;
        const t = new Uint8Array(e.receivedBytes);
        let n = 0;
        e.chunks.forEach(e => {
            t.set(new Uint8Array(e), n), n += e.byteLength;
        });
        try {
            await this.storeAsset(e.md5ext, t);
        } catch (t) {
            return void this._requestedFromHost.delete(e.md5ext);
        }
        this._requestedFromHost.delete(e.md5ext), this.emit("asset-received", e.md5ext);
        const o = this._pendingServes.get(e.md5ext);
        o && (this._pendingServes.delete(e.md5ext), o.forEach(t => this.sendAsset(t, e.md5ext)));
    }
};

var Ie = class extends o {
    constructor(e) {
        let t = e.session;
        super(), this.session = t, this.activities = new Map, this._lastCursorSentAt = 0, 
        this._pendingCursor = null, this._cursorTimer = null, this._onPresence = (e, t) => {
            if (!e || e === this.session.id) return;
            const n = t.payload;
            switch (t.type) {
              case y.CURSOR:
                this.emit("cursor-move", e, n);
                break;

              case y.CURSOR_LEAVE:
                this.emit("cursor-leave", e);
                break;

              case y.CURSOR_CHAT:
                this.emit("cursor-chat", e, n.text || null);
                break;

              case y.EDITING_TARGET:
                {
                    const t = this.activities.get(e) || null, r = n.targetId ? {
                        targetId: n.targetId,
                        tab: n.tab || 0,
                        assetIndex: n.assetIndex || 0
                    } : null;
                    if ((o = t) === (a = r) || Boolean(o && a && o.targetId === a.targetId && o.tab === a.tab && o.assetIndex === a.assetIndex)) break;
                    null === r ? this.activities.delete(e) : this.activities.set(e, r), this.emit("editing-changed", e, r, t);
                    break;
                }
            }
            var o, a;
        }, this._onUserLeft = e => {
            const t = this.activities.get(e.id) || null;
            this.activities.delete(e.id), t && this.emit("editing-changed", e.id, null, t), 
            this.emit("user-gone", e.id);
        }, t.on("presence", this._onPresence), t.on("user-left", this._onUserLeft);
    }
    destroy() {
        this.session.off("presence", this._onPresence), this.session.off("user-left", this._onUserLeft), 
        this._cursorTimer && (clearTimeout(this._cursorTimer), this._cursorTimer = null), 
        this.activities.clear(), this.removeAllListeners();
    }
    getActivities() {
        return new Map(this.activities);
    }
    _send(e, t) {
        this.session.submitLocalPresence(((e, t) => H(p, e, t))(e, t));
    }
    sendCursor(e) {
        const t = Date.now(), n = t - this._lastCursorSentAt;
        if (n >= 50) return this._lastCursorSentAt = t, void this._send(y.CURSOR, e);
        this._pendingCursor = e, this._cursorTimer || (this._cursorTimer = setTimeout(() => {
            this._cursorTimer = null, this._pendingCursor && (this._lastCursorSentAt = Date.now(), 
            this._send(y.CURSOR, this._pendingCursor), this._pendingCursor = null);
        }, 50 - n));
    }
    sendCursorLeave() {
        this._pendingCursor = null, this._send(y.CURSOR_LEAVE, {});
    }
    sendCursorChat(e) {
        this._send(y.CURSOR_CHAT, e ? {
            text: e.slice(0, 500)
        } : {});
    }
    sendActivity(e) {
        this._send(y.EDITING_TARGET, e && e.targetId ? {
            targetId: e.targetId,
            tab: e.tab || 0,
            assetIndex: e.assetIndex || 0
        } : {});
    }
}, je = {
    a: CURSOR_ICON
}, Te = je, Ne = {
    f: parseShortcut
};

var Oe = class {
    constructor(e) {
        let t = e.vm, n = e.presence, o = e.getUsername, a = e.getAvatarUrl, r = e.getCustomShortcuts, i = e.getTranslations;
        this.vm = t, this.presence = n, this.getUsername = o, this.getAvatarUrl = a || (() => null), 
        this.getCustomShortcuts = r || (() => ({})), this.getTranslations = i || (() => ({})), 
        this.workspace = null, this.layer = null, this.chatInput = null, this.remoteCursors = new Map, 
        this.remotePositions = new Map, this.isChatting = !1, this._lastLocalCursor = null, 
        this._listeners = [], this._origScrollbarSet = null, this._origSetScale = null, 
        this._onCursorMove = (e, t) => this._renderRemoteCursor(e, t), this._onCursorLeave = e => this._hideRemoteCursor(e), 
        this._onCursorChat = (e, t) => this._renderRemoteChat(e, t), this._onUserGone = e => this._removeRemoteCursor(e), 
        n.on("cursor-move", this._onCursorMove), n.on("cursor-leave", this._onCursorLeave), 
        n.on("cursor-chat", this._onCursorChat), n.on("user-gone", this._onUserGone);
    }
    destroy() {
        this.detach(), this.presence.off("cursor-move", this._onCursorMove), this.presence.off("cursor-leave", this._onCursorLeave), 
        this.presence.off("cursor-chat", this._onCursorChat), this.presence.off("user-gone", this._onUserGone);
    }
    attach(e) {
        if (!e || this.workspace === e) return;
        this.detach();
        const t = e.getParentSvg && e.getParentSvg(), n = t && t.parentNode;
        if (!n) return;
        this.workspace = e, this.container = n;
        const o = document.createElement("div");
        o.className = "collaboration-cursor-layer", o.style.position = "absolute", o.style.left = "0", 
        o.style.top = "0", o.style.right = "0", o.style.bottom = "0", o.style.pointerEvents = "none", 
        o.style.zIndex = "999", n.style.position = n.style.position || "relative", n.appendChild(o), 
        this.layer = o, this._buildChatInput(), this._bindLocalEvents(), this._bindViewportSync();
    }
    detach() {
        if (this._listeners.forEach(e => {
            let t = e.target, n = e.event, o = e.handler, a = e.options;
            t.removeEventListener(n, o, a);
        }), this._listeners = [], this.workspace) {
            if (this._workspaceChangeListener) {
                try {
                    this.workspace.removeChangeListener(this._workspaceChangeListener);
                } catch (e) {}
                this._workspaceChangeListener = null;
            }
            this.workspace.scrollbar && this._origScrollbarSet && (this.workspace.scrollbar.set = this._origScrollbarSet, 
            this._origScrollbarSet = null), this._origSetScale && (this.workspace.setScale = this._origSetScale, 
            this._origSetScale = null);
        }
        this.layer && this.layer.parentNode && this.layer.parentNode.removeChild(this.layer), 
        this.layer = null, this.chatInput = null, this.remoteCursors.clear(), this.remotePositions.clear(), 
        this.isChatting = !1, this.workspace = null, this.container = null;
    }
    _listen(e, t, n, o) {
        e.addEventListener(t, n, o), this._listeners.push({
            target: e,
            event: t,
            handler: n,
            options: o
        });
    }
    _buildChatInput() {
        const e = document.createElement("input");
        e.type = "text", e.className = "collaboration-chat-input", e.placeholder = this.getTranslations().chatPlaceholder || "Say something... (max 500 chars)", 
        e.maxLength = 500, e.style.position = "absolute", e.style.display = "none", e.style.zIndex = "1000", 
        e.style.padding = "8px 12px", e.style.borderRadius = "20px", e.style.border = "1px solid var(--ui-modal-overlay)", 
        e.style.background = "var(--ui-white, white)", e.style.color = "var(--text-primary, #575E75)", 
        e.style.boxShadow = "0 4px 12px rgba(0,0,0,0.15)", e.style.fontFamily = '"Helvetica Neue", Helvetica, Arial, sans-serif', 
        e.style.fontSize = "13px", e.style.outline = "none", e.style.minWidth = "120px", 
        e.style.transform = "translate(15px, -15px)", e.style.pointerEvents = "auto", this._listen(e, "mousedown", e => e.stopPropagation()), 
        this._listen(e, "input", e => {
            this.presence.sendCursorChat(e.target.value);
        }), this._listen(e, "keydown", t => {
            t.stopPropagation(), "Enter" !== t.key && "Escape" !== t.key || e.blur();
        }), this._listen(e, "blur", () => {
            e.style.display = "none", e.value = "", this.isChatting = !1, this.presence.sendCursorChat(null);
        }), this.layer.appendChild(e), this.chatInput = e;
    }
    _editingTargetInfo() {
        const e = this.vm && this.vm.editingTarget;
        return {
            targetId: e ? e.id : null,
            targetName: e ? e.getName() : null,
            isStage: !!e && e.isStage
        };
    }
    _sendLocalCursor() {
        if (!this._lastLocalCursor || !this.workspace) return;
        const e = this.workspace.getMetrics && this.workspace.getMetrics(), t = this.workspace.scale || 1, n = this._lastLocalCursor, o = n.x, a = n.y, r = this._editingTargetInfo(), i = r.targetId, s = r.targetName, l = r.isStage;
        this.presence.sendCursor({
            x: e ? (e.viewLeft + o) / t : o,
            y: e ? (e.viewTop + a) / t : a,
            targetId: i,
            targetName: s,
            isStage: l
        });
    }
    _bindLocalEvents() {
        const e = this.container;
        this._listen(e, "mousemove", t => {
            const n = e.getBoundingClientRect(), o = t.clientX - n.left, a = t.clientY - n.top;
            this._lastLocalCursor = {
                x: o,
                y: a
            }, this._sendLocalCursor(), this.isChatting && this.chatInput && (this.chatInput.style.left = "".concat(o, "px"), 
            this.chatInput.style.top = "".concat(a, "px"));
        }), this._listen(e, "mouseleave", () => {
            this.presence.sendCursorLeave();
        }), this._listen(window, "keydown", e => {
            if (this.isChatting || !this._isChatShortcut(e)) return;
            const t = document.activeElement, n = t ? t.tagName : "";
            if (!("INPUT" === n || "TEXTAREA" === n || t && t.isContentEditable) && (e.preventDefault(), 
            this.isChatting = !0, this.chatInput && this._lastLocalCursor)) {
                const e = this._lastLocalCursor, t = e.x, n = e.y;
                this.chatInput.style.left = "".concat(t, "px"), this.chatInput.style.top = "".concat(n, "px"), 
                this.chatInput.style.display = "block", this.chatInput.focus();
            }
        });
    }
    _isChatShortcut(e) {
        const t = this.getCustomShortcuts(), n = t && t.collaborationChat || "/", o = Object(Ne.f)(n);
        return e.ctrlKey === o.ctrl && (e.altKey === o.alt && (e.shiftKey === o.shift && (Boolean(e.key) && e.key.toLowerCase() === o.key.toLowerCase())));
    }
    _bindViewportSync() {
        const e = () => {
            this._repositionAll(), this._sendLocalCursor();
        };
        if (this._listen(this.container, "wheel", e, {
            passive: !0
        }), this._workspaceChangeListener = e, this.workspace.addChangeListener(this._workspaceChangeListener), 
        this.workspace.scrollbar && this.workspace.scrollbar.set) {
            const e = this.workspace.scrollbar;
            this._origScrollbarSet = e.set.bind(e), e.set = (e, t) => {
                this._origScrollbarSet(e, t), this._repositionAll();
            };
        }
        this.workspace.setScale && (this._origSetScale = this.workspace.setScale.bind(this.workspace), 
        this.workspace.setScale = e => {
            this._origSetScale(e), this._repositionAll();
        });
    }
    _ensureRemoteCursor(e) {
        let t = this.remoteCursors.get(e);
        if (t) return t;
        const n = document.createElement("div");
        n.className = "collaboration-remote-cursor", n.style.position = "absolute", n.style.width = "24px", 
        n.style.height = "24px", n.style.pointerEvents = "none";
        const o = document.createElement("img");
        o.src = Te.a, o.className = "collaboration-cursor-icon", o.style.width = "24px", 
        o.style.height = "24px", o.style.filter = "brightness(0) invert(1) drop-shadow(0 1px 2px rgba(0,0,0,0.4))", 
        o.draggable = !1, n.appendChild(o);
        const a = document.createElement("div");
        a.className = "collaboration-cursor-label", a.style.position = "absolute", a.style.top = "26px", 
        a.style.left = "0", a.style.display = "flex", a.style.alignItems = "center", a.style.gap = "4px", 
        a.style.padding = "3px 7px", a.style.background = "var(--looks-secondary)", a.style.color = "var(--accent-foreground, white)", 
        a.style.fontSize = "11px", a.style.fontWeight = "600", a.style.borderRadius = "4px", 
        a.style.whiteSpace = "nowrap", a.style.boxShadow = "0 2px 4px rgba(0,0,0,0.3)";
        const r = document.createElement("img");
        r.className = "collaboration-cursor-avatar", r.style.width = "14px", r.style.height = "14px", 
        r.style.borderRadius = "50%", r.style.objectFit = "cover", r.style.display = "none", 
        r.draggable = !1, a.appendChild(r);
        const i = document.createElement("span");
        a.appendChild(i), n.appendChild(a);
        const s = document.createElement("div");
        return s.className = "collaboration-cursor-chat", s.style.position = "absolute", 
        s.style.bottom = "100%", s.style.left = "10px", s.style.marginBottom = "8px", s.style.padding = "8px 12px", 
        s.style.borderRadius = "16px", s.style.borderBottomLeftRadius = "4px", s.style.background = "var(--ui-white, white)", 
        s.style.color = "var(--text-primary, #575E75)", s.style.boxShadow = "0 2px 8px rgba(0,0,0,0.15)", 
        s.style.fontSize = "13px", s.style.whiteSpace = "normal", s.style.wordWrap = "break-word", 
        s.style.wordBreak = "break-word", s.style.display = "none", s.style.maxWidth = "400px", 
        s.style.minWidth = "200px", s.style.overflow = "hidden", n.appendChild(s), this.layer.appendChild(n), 
        t = {
            el: n,
            label: a,
            labelAvatar: r,
            labelName: i,
            chat: s
        }, this.remoteCursors.set(e, t), t;
    }
    _project(e, t) {
        const n = this._editingTargetInfo(), o = n.targetId, a = n.targetName, r = t.targetId && o && t.targetId !== o, i = t.targetName && a && t.targetName === a;
        if (r && !i) return void (e.el.style.display = "none");
        const s = this.workspace.getMetrics && this.workspace.getMetrics(), l = this.workspace.scale || 1, c = t.x * l - (s ? s.viewLeft : 0), d = t.y * l - (s ? s.viewTop : 0);
        e.el.style.left = "".concat(c, "px"), e.el.style.top = "".concat(d, "px"), e.el.style.display = "block";
    }
    _renderRemoteCursor(e, t) {
        if (!this.layer || !this.workspace) return;
        const n = this._ensureRemoteCursor(e), o = {
            x: t.x,
            y: t.y,
            targetId: t.targetId || null,
            targetName: t.targetName || null
        };
        this.remotePositions.set(e, o), n.labelName.textContent = this.getUsername(e) || "";
        const a = this.getAvatarUrl(e);
        a ? (n.labelAvatar.getAttribute("src") !== a && (n.labelAvatar.src = a), n.labelAvatar.style.display = "block") : n.labelAvatar.style.display = "none", 
        this._project(n, o);
    }
    _renderRemoteChat(e, t) {
        if (!this.layer) return;
        const n = this._ensureRemoteCursor(e);
        t ? (n.chat.textContent = t, n.chat.style.display = "block") : n.chat.style.display = "none";
    }
    _hideRemoteCursor(e) {
        const t = this.remoteCursors.get(e);
        t && (t.el.style.display = "none"), this.remotePositions.delete(e);
    }
    _removeRemoteCursor(e) {
        const t = this.remoteCursors.get(e);
        t && t.el.parentNode && t.el.parentNode.removeChild(t.el), this.remoteCursors.delete(e), 
        this.remotePositions.delete(e);
    }
    _repositionAll() {
        this.workspace && this.layer && this.remoteCursors.forEach((e, t) => {
            const n = this.remotePositions.get(t);
            n && this._project(e, n);
        });
    }
}, De = {
    a: getAvatarUrl
}, Ae = {
    a: {
        createSafetyRestorePoint: createSafetyRestorePoint
    }
};

class Re extends o {
    constructor() {
        super(), this.vm = null, this.isConnected = !1, this.isHost = !1, this.roomId = null, 
        this.username = null, this.handle = null, this.customShortcuts = {}, this.translations = {}, 
        this._transport = null, this._session = null, this._applier = null, this._adapter = null, 
        this._patcher = null, this._snapshot = null, this._assets = null, this._presence = null, 
        this._cursorOverlay = null, this._workspace = null, this._approved = !1, this._sendChain = Promise.resolve(), 
        this._activity = {
            targetId: null,
            tab: 0,
            assetIndex: 0
        };
    }
    init(e) {
        this.vm = e;
    }
    async connectToRoom(e, t) {
        let n = arguments.length > 2 && void 0 !== arguments[2] && arguments[2], o = arguments.length > 3 && void 0 !== arguments[3] ? arguments[3] : "public", a = arguments.length > 4 && void 0 !== arguments[4] ? arguments[4] : null;
        if (!e) throw new Error("roomId is required to connect to a room");
        if (!this.vm) throw new Error("CollabService.init(vm) must be called first");
        this._transport && this.disconnect(), this.roomId = e, this.username = t || "User".concat(Math.floor(1e3 * Math.random())), 
        this.handle = a || null, this.isHost = n, this._transport = new ne, this._applier = new me({
            vm: this.vm,
            getWorkspace: () => this._workspace
        }), this._adapter = new he({
            vm: this.vm,
            applier: this._applier,
            onLocalOp: (e, t) => this._submitLocalOp(e, t)
        }), this._patcher = new ge, this._unwrapVm = we({
            vm: this.vm,
            patcher: this._patcher,
            isSuppressed: () => !this._adapter || this._adapter.isVmCaptureSuppressed(),
            onLocalOp: (e, t) => this._submitLocalOp(e, t),
            onProjectLoaded: () => this._handleProjectLoaded()
        });
        try {
            const t = n ? await this._connectAsHost(e, o) : await this._connectAsClient(e);
            return this.isConnected = !0, this._workspace && this._adapter.attach(this._workspace), 
            t;
        } catch (e) {
            throw this._teardown(), e;
        }
    }
    async _connectAsHost(e, t) {
        const n = new oe({
            transport: this._transport,
            applier: this._applier,
            roomId: e,
            username: this.username,
            handle: this.handle,
            privacy: t
        });
        this._session = n, this._snapshot = new Se({
            session: n,
            transport: this._transport,
            getProjectData: () => this.vm.saveProjectSb3("arraybuffer"),
            getTargetIds: () => this.vm.runtime.targets.filter(e => e.isOriginal).map(e => ({
                id: e.id,
                name: e.getName(),
                isStage: Boolean(e.isStage)
            })),
            getExtensions: () => this._getLoadedExtensions()
        }), this._snapshot.on("project-pushed", e => {
            let t = e.peerId, n = e.buffer;
            return this._adoptPushedProject(t, n);
        }), this._assets = new Ce({
            isHost: !0,
            session: n,
            transport: this._transport,
            getAsset: e => de(this.vm, e),
            storeAsset: (e, t) => ue(this.vm, e, t)
        }), this._relay(n, {
            "user-joined": "user-joined",
            "user-left": "user-left",
            "users-updated": "users-updated",
            "join-request-received": "join-request-received",
            "join-request-cancelled": "join-request-cancelled",
            "room-privacy-changed": "room-privacy-changed",
            "session-ready": "session-ready"
        }), n.on("op-applied", () => this._projectChanged()), this._transport.on("fatal", e => {
            let t = e.error;
            this.emit("connection-failed", {
                error: t && t.message ? t.message : String(t)
            }), this.disconnect();
        }), this._setupPresence(n);
        const o = await n.start();
        return this.emit("room-created", {
            roomId: e,
            hostId: o
        }), this.emit("connected-to-host"), o;
    }
    _connectAsClient(e) {
        const t = new re({
            transport: this._transport,
            applier: this._applier,
            roomId: e,
            username: this.username,
            handle: this.handle,
            hasAsset: e => ((e, t) => null !== de(e, t))(this.vm, e)
        });
        return this._session = t, this._snapshot = new xe({
            session: t,
            transport: this._transport,
            applyProjectData: e => this._loadProjectSuppressed(e),
            remapTargetIds: e => ((e, t) => {
                const n = e.runtime;
                t.forEach(e => {
                    let t = e.id, o = e.name;
                    const a = e.isStage ? n.targets.find(e => e.isStage) : n.targets.find(e => !e.isStage && e.getName() === o);
                    if (!a || a.id === t) return;
                    const r = a.id;
                    a.id = t;
                    try {
                        n._monitorState && "function" == typeof n._monitorState.map && (n._monitorState = n._monitorState.map(e => e.get && e.get("targetId") === r ? e.set("targetId", t) : e));
                    } catch (e) {}
                }), e.emitTargetsUpdate(!1);
            })(this.vm, e),
            loadExtensions: e => this._loadMissingExtensions(e)
        }), this._assets = new Ce({
            isHost: !1,
            session: t,
            transport: this._transport,
            getAsset: e => de(this.vm, e),
            storeAsset: (e, t) => ue(this.vm, e, t)
        }), this._relay(t, {
            "awaiting-approval": "awaiting-approval",
            "user-joined": "user-joined",
            "user-left": "user-left",
            "users-updated": "users-updated",
            "room-privacy-changed": "room-privacy-changed",
            "session-ready": "session-ready",
            "host-loading-start": "host-loading-start",
            "host-loading-progress": "host-loading-progress",
            "host-loading-complete": "host-loading-complete",
            reconnecting: "reconnecting",
            reconnected: "reconnected"
        }), t.on("join-approved", () => {
            this._approved = !0, this.emit("approval-resolved"), this.emit("join-approved"), 
            this.emit("connected-to-host"), this.onEditingTargetChange();
        }), t.on("join-denied", e => {
            this.emit("approval-resolved"), this.emit("join-denied", e), this._teardown();
        }), t.on("kicked", () => {
            this.emit("kicked-from-room", {}), this.disconnect();
        }), t.on("host-left", () => {
            this.emit("host-left"), this.disconnect();
        }), t.on("op-applied", () => this._projectChanged()), t.on("op-rejected", () => {
            this._snapshot && this._snapshot.requestResync();
        }), t.on("assets-needed", e => this._assets.requestFromHost(e)), this._assets.on("asset-received", () => t.resumeApply()), 
        this._assets.on("asset-unavailable", () => {
            this._snapshot && this._snapshot.requestResync();
        }), t.on("connection-failed", e => {
            this.emit("connection-failed", e), this.disconnect();
        }), this._snapshot.on("download-start", e => {
            let t = e.totalBytes;
            this.emit("project-sync-download-start", {
                totalBytes: t
            });
        }), this._snapshot.on("download-progress", e => {
            let t = e.loaded, n = e.total;
            this.emit("project-sync-download-progress", {
                loaded: t,
                total: n,
                progress: n > 0 ? Math.round(t / n * 100) : 0
            });
        }), this._snapshot.on("download-complete", () => {
            this.emit("project-sync-download-complete");
        }), this._snapshot.on("download-error", e => {
            let t = e.error;
            this.emit("project-sync-download-error", {
                error: t
            });
        }), this._setupPresence(t), t.connect();
    }
    _relay(e, t) {
        var n = this;
        Object.keys(t).forEach(o => {
            e.on(o, (function() {
                for (var e = arguments.length, a = new Array(e), r = 0; r < e; r++) a[r] = arguments[r];
                return n.emit(t[o], ...a);
            }));
        });
    }
    _setupPresence(e) {
        this._presence = new Ie({
            session: e
        }), this._cursorOverlay = new Oe({
            vm: this.vm,
            presence: this._presence,
            getCustomShortcuts: () => this.customShortcuts,
            getTranslations: () => this.translations,
            getUsername: t => {
                const n = e.users.get(t);
                return n ? n.username : "";
            },
            getAvatarUrl: t => Object(De.a)(e.users.get(t))
        }), this._presence.on("editing-changed", (t, n) => {
            const o = e.users.get(t);
            this.emit("presence-editing-changed", {
                userId: t,
                username: o ? o.username : "",
                handle: o && o.handle || null,
                activity: n
            });
        }), this._workspace && this._cursorOverlay.attach(this._workspace);
    }
    /** ASTO: 积木 OP 的最小间隔与队列合并，防止高频编辑把 MQTT/P2P 通道冲爆 */
    _astoOpKey(t) {
        const e = t && t.event || {};
        const id = e.blockId || e.id || "";
        return `${t && t.targetId || ""}|${id}|${e.type || ""}|${e.element || ""}|${e.name || ""}`;
    }
    _astoIsCoalescable(t) {
        const type = t && t.event && t.event.type;
        return type === "move" || type === "change";
    }
    _submitLocalOp(e, t) {
        if (!this._session || !this.isConnected) return;
        if (!(this.isHost || this._approved && null !== this._session.lastAppliedSeq)) return;
        // 角色/素材/快照/扩展/权限等非积木 OP 保持原样即时发送
        if (e !== "block-event" || !t || !t.event) {
            this._sendLocalOpNow(e, t);
            return;
        }
        let data = t;
        if (!data.targetId && this.vm && this.vm.editingTarget) {
            data = Object.assign({}, t, {targetId: this.vm.editingTarget.id});
        }
        if (!this._astoOpQueue) {
            this._astoOpQueue = [];
            this._astoOpTimer = null;
            this._astoOpLastAt = 0;
        }
        const queue = this._astoOpQueue;
        const key = this._astoOpKey(data);
        // 只合并尾部连续同键的 move/change，create/delete/endDrag 等关键事件不合并
        if (this._astoIsCoalescable(data) && queue.length) {
            for (let i = queue.length - 1; i >= 0; i--) {
                const prev = queue[i];
                if (prev.key !== key || !this._astoIsCoalescable(prev.payload)) break;
                queue.splice(i, 1);
                break;
            }
        }
        queue.push({type: e, payload: data, key});
        this._astoFlushOps();
    }
    _astoFlushOps() {
        if (this._astoOpTimer) return;
        const queue = this._astoOpQueue;
        if (!queue || !queue.length) return;
        const MIN_INTERVAL = 35;
        const BURST_MAX = 2;
        const QUEUE_MAX = 120;
        const sendBatch = () => {
            this._astoOpTimer = null;
            if (!this._session || !this.isConnected || !queue.length) return;
            const burst = queue.length > QUEUE_MAX ? BURST_MAX * 2 : BURST_MAX;
            for (let i = 0; i < burst && queue.length; i++) {
                const item = queue.shift();
                this._astoOpLastAt = Date.now();
                this._sendLocalOpNow(item.type, item.payload);
            }
            if (queue.length) this._astoFlushOps();
        };
        const wait = Math.max(0, MIN_INTERVAL - (Date.now() - (this._astoOpLastAt || 0)));
        if (wait === 0) sendBatch();
        else this._astoOpTimer = setTimeout(sendBatch, wait);
    }
    _sendLocalOpNow(e, t) {
        const n = !this.isHost && Array.isArray(t.assetRefs) ? t.assetRefs : null;
        this._sendChain = this._sendChain.then(async () => {
            this._session && this.isConnected && (n && this._assets && await this._assets.sendAssets("host", n), 
            this._session && this.isConnected && this._session.submitLocal(e, t));
        }).catch(t => {
            console.warn("[Collab] Could not submit ".concat(e, ":"), t);
        });
    }
    _getLoadedExtensions() {
        const e = this.vm.extensionManager;
        if (!e || !e._loadedExtensions) return [];
        const t = "function" == typeof e.getExtensionURLs ? e.getExtensionURLs() : {};
        return Array.from(e._loadedExtensions.keys()).map(e => {
            const n = {
                id: e
            };
            return t[e] && (n.url = t[e]), n;
        });
    }
    async _loadMissingExtensions(e) {
        const t = this.vm.extensionManager;
        if (t) for (const n of e) {
            const e = n.id, o = n.url;
            if (!t.isExtensionLoaded(e)) try {
                await t.loadExtensionURL(o || e);
            } catch (t) {
                console.warn('[Collab] Could not load host extension "'.concat(e, '":'), t);
            }
        }
    }
    async _loadProjectSuppressed(e) {
        this._backedUpBeforeSync || (this._backedUpBeforeSync = !0, await Ae.a.createSafetyRestorePoint(this.vm, "Before joining collaboration")), 
        this.emit("project-sync-apply-start"), this._adapter.setSuppressed(!0);
        try {
            await this.vm.loadProject(e);
        } finally {
            this._adapter.setSuppressed(!1), this.emit("project-sync-apply-complete");
        }
        this.emit("request-workspace-reattach");
    }
    _projectChanged() {
        this.vm && this.vm.runtime && this.vm.runtime.emitProjectChanged();
    }
    async _handleProjectLoaded() {
        this.isConnected && this._session && (this.isHost ? this._resyncAllClients() : this._approved && null !== this._session.lastAppliedSeq && await this._pushProjectToHost());
    }
    _resyncAllClients() {
        if (!this.isHost || !this._session || !this._transport) return;
        const e = this.getCurrentUserId();
        this._session.getUsers().map(e => e.id).filter(t => t !== e).forEach(e => {
            this._transport.send(e, V(h.RESYNC_REQUIRED, {}));
        });
    }
    async _pushProjectToHost() {
        if (!this._snapshot || "function" != typeof this._snapshot.pushProject) return;
        let e;
        try {
            e = await this.vm.saveProjectSb3("arraybuffer");
        } catch (e) {
            return void console.warn("[Collab] Could not serialize the loaded project for sync:", e);
        }
        this._snapshot.pushProject(e);
    }
    async _adoptPushedProject(e, t) {
        try {
            await this._loadProjectSuppressed(t);
        } catch (e) {
            return void console.warn("[Collab] Could not adopt pushed project:", e);
        }
        this._resyncAllClients();
    }
    disconnect() {
        const e = this.isConnected;
        this._teardown(), e && this.emit("disconnected");
    }
    _teardown() {
        var e;
        if (this._astoOpTimer) {
            clearTimeout(this._astoOpTimer);
            this._astoOpTimer = null;
        }
        if (this._astoOpQueue) this._astoOpQueue.length = 0;
        this._astoOpLastAt = 0;
        this.isConnected = !1, this._approved = !1, this._backedUpBeforeSync = !1, this._adapter && (this._adapter.destroy(), 
        this._adapter = null), this._unwrapVm && (this._unwrapVm(), this._unwrapVm = null), 
        this._patcher && (this._patcher.unpatchAll(), this._patcher = null), this._cursorOverlay && (this._cursorOverlay.destroy(), 
        this._cursorOverlay = null), this._presence && (this._presence.destroy(), this._presence = null), 
        this._assets && (this._assets.destroy(), this._assets = null), this._snapshot && (this._snapshot.destroy(), 
        this._snapshot = null), this._session && (this._session.destroy(), this._session = null), 
        this._transport && (this._transport.destroy(), this._transport = null), this._applier && (this._applier.destroy(), 
        this._applier = null), this.vm && (e = this.vm, se.delete(e)), this.roomId = null, 
        this.isHost = !1;
    }
    attachToWorkspace(e) {
        this._workspace = e, this._adapter && this.isConnected && this._adapter.attach(e), 
        this._cursorOverlay && this.isConnected && this._cursorOverlay.attach(e);
    }
    detachFromWorkspace() {
        this._adapter && this._adapter.detach(), this._cursorOverlay && this._cursorOverlay.detach(), 
        this._workspace = null;
    }
    flushProcedureBlocks() {
        this._adapter && this.isConnected && (this._adapter.syncProcedureBlocks(), this._adapter.flush());
    }
    setActivity(e) {
        const t = this.vm && this.vm.editingTarget, n = Object.assign({}, this._activity, {
            targetId: t ? t.id : null
        }, e);
        e && "number" == typeof e.tab && e.tab !== this._activity.tab && (n.assetIndex = "number" == typeof e.assetIndex ? e.assetIndex : 0), 
        this._activity = n, this._presence && this.isConnected && this._presence.sendActivity(n);
    }
    onEditingTargetChange() {
        this.setActivity({
            assetIndex: 0
        });
    }
    getCurrentUserId() {
        return this._transport ? this._transport.id : null;
    }
    isConnectedToHostPeer() {
        return this.isConnected && (this.isHost || this._approved);
    }
    getConnectedUsers() {
        return this._session ? this._session.getUsers() : [];
    }
    getRoomPrivacy() {
        return this._session && this.isHost ? this._session.privacy : "public";
    }
    getPendingJoinRequests() {
        return this._session && this.isHost ? this._session.getPendingJoinRequests() : [];
    }
    isCurrentUserHost() {
        return Boolean(this.isHost);
    }
    kickUser(e) {
        return !(!this._session || !this.isHost) && this._session.kickUser(e);
    }
    approveJoinRequest(e) {
        return !(!this._session || !this.isHost) && this._session.approveJoinRequest(e);
    }
    denyJoinRequest(e, t) {
        return !(!this._session || !this.isHost) && this._session.denyJoinRequest(e, t);
    }
    changeRoomPrivacy(e) {
        if (!this.isHost) throw new Error("Only the host can change room privacy");
        this._session.changeRoomPrivacy(e);
    }
    cancelJoinRequest() {
        this._session && !this.isHost && this._session.cancelJoinRequest(), this.disconnect();
    }
    changeUsername(e) {
        this.username = e, this._session && (this._session.changeUsername(e), this.isHost || this.emit("username-changed", {
            id: this.getCurrentUserId(),
            username: e
        }));
    }
}

let Le = null;

const Pe = {
    getInstance: () => (Le || (Le = new Re), Le)
};
export default Pe;
export {Pe as CollabService};
