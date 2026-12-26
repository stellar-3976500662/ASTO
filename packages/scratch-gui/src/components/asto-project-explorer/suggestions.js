/* ASTO 工程文件管理器：代码语法校验（回车生效前拦截语法错误） */

export function validateCode (value, ext, path) {
    const lower = String(ext || '').toLowerCase();
    if (lower === 'json') {
        let parsed;
        try {
            parsed = JSON.parse(value);
        } catch (err) {
            return `JSON 语法错误，未生效：${err.message}`;
        }
        if (path === 'project.json' && (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.targets))) {
            return 'project.json 缺少 targets 数组，未生效';
        }
        return null;
    }
    if (lower === 'js' || lower === 'mjs') {
        try {
            // 仅做语法解析，不执行代码；避免非法扩展导致作品加载崩溃
            // eslint-disable-next-line no-new-func
            new Function(value);
        } catch (err) {
            return `JavaScript 语法错误，未生效：${err.message}`;
        }
        return null;
    }
    return null;
}
