/* ASTO 工程文件管理器：轻量语法高亮分词器（返回纯文本片段，不注入 HTML） */

const HIGHLIGHT_LIMIT = 300000;

const JSON_RE = /("(?:\\.|[^"\\])*")(\s*:)?|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|(\b(?:true|false|null)\b)|([{}\[\],:])/g;
const JS_RE = /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|(\b(?:class|extends|const|let|var|function|return|new|if|else|for|while|async|await|static|get|set|this|super|import|export|default|true|false|null|undefined|typeof|try|catch|throw|switch|case|break|continue)\b)|(\b\d+(?:\.\d+)?\b)|([{}[\]();:,.<>+*\/=<>!?&|-])/g;
const XML_RE = /(<!--[\s\S]*?-->)|(<\/?[A-Za-z][\w:.-]*)|(\/?>)|([A-Za-z_:][\w:.-]*(?==))|("[^"]*"|'[^']*')/g;

const pushPlain = (out, text) => {
    if (!text) return;
    const last = out[out.length - 1];
    if (last && !last.cls) last.text += text;
    else out.push({text, cls: ''});
};

const tokenize = (text, re, classify) => {
    const out = [];
    let cursor = 0;
    re.lastIndex = 0;
    let match;
    while ((match = re.exec(text)) !== null) {
        if (match.index > cursor) pushPlain(out, text.slice(cursor, match.index));
        const cls = classify(match);
        if (cls) out.push({text: match[0], cls});
        else pushPlain(out, match[0]);
        cursor = re.lastIndex;
        if (match[0].length === 0) re.lastIndex++;
    }
    if (cursor < text.length) pushPlain(out, text.slice(cursor));
    return out;
};

const highlightJSON = text => tokenize(text, JSON_RE, m => {
    if (m[1]) return m[2] ? 'tokKey' : 'tokStr';
    if (m[3]) return 'tokNum';
    if (m[4]) return 'tokBool';
    if (m[5]) return 'tokPunct';
    return '';
});

const highlightJS = text => tokenize(text, JS_RE, m => {
    if (m[1]) return 'tokComment';
    if (m[2]) return 'tokStr';
    if (m[3]) return 'tokKeyword';
    if (m[4]) return 'tokNum';
    if (m[5]) return 'tokPunct';
    return '';
});

const highlightXML = text => tokenize(text, XML_RE, m => {
    if (m[1]) return 'tokComment';
    if (m[2]) return 'tokTag';
    if (m[3]) return 'tokTag';
    if (m[4]) return 'tokAttr';
    if (m[5]) return 'tokStr';
    return '';
});

export default function highlightText (text, ext) {
    if (!text) return [];
    if (text.length > HIGHLIGHT_LIMIT) return [{text, cls: ''}];
    const lower = String(ext || '').toLowerCase();
    if (lower === 'json') return highlightJSON(text);
    if (lower === 'js' || lower === 'mjs' || lower === 'ts') return highlightJS(text);
    if (lower === 'svg' || lower === 'xml' || lower === 'html') return highlightXML(text);
    return [{text, cls: ''}];
}

export function languageOf (ext) {
    const lower = String(ext || '').toLowerCase();
    if (lower === 'json') return 'JSON';
    if (lower === 'js' || lower === 'mjs') return 'JavaScript';
    if (lower === 'svg') return 'SVG';
    if (lower === 'xml' || lower === 'html') return 'XML';
    if (lower === 'txt' || lower === 'md') return '文本';
    if (lower === 'png' || lower === 'jpg' || lower === 'jpeg' || lower === 'gif' || lower === 'webp') return '图片';
    if (lower === 'wav' || lower === 'mp3' || lower === 'ogg') return '声音';
    return (lower || '文件').toUpperCase();
}
