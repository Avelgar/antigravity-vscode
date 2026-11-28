import { marked } from 'marked';
import hljs from 'highlight.js';
import katex from 'katex';

export function escapeHtml(str: string): string {
    return String(str || '')
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

export function renderMath(text: string): string {
    text = text.replace(/\$\$([\s\S]+?)\$\$/g, (_, math) => {
        try {
            return `<div class="katex-block">${katex.renderToString(math.trim(), { displayMode: true, throwOnError: false })}</div>`;
        } catch { return `$$${math}$$`; }
    });
    text = text.replace(/\$([^\$\n]+?)\$/g, (_, math) => {
        try {
            return katex.renderToString(math.trim(), { displayMode: false, throwOnError: false });
        } catch { return `$${math}$`; }
    });
    return text;
}

export function parseAskUser(text: string): string {
    return text.replace(/\[ASK_USER:\s*([^\]]+)\]/g, (_, content) => {
        const parts = content.split('|').map((p: string) => p.trim());
        const question = parts[0];
        const options = parts.slice(1);
        const btnsHtml = options.map((opt: string) => {
            const safeOpt = encodeURIComponent(opt);
            return `<button class="ask-btn" data-answer="${safeOpt}" onclick="answerOption(this)">${escapeHtml(opt)}</button>`;
        }).join('');
        return `<div class="ask-box">
            <div class="ask-question">Уточнение: ${escapeHtml(question)}</div>
            <div class="ask-options">${btnsHtml}</div>
        </div>`;
    });
}

export function getActionableText(text: string): string {
    return text
        .replace(/```[\s\S]*?```/g, '')
        .replace(/`[^`\n]+`/g, '');
}

export function stripActionTags(text: string): string {
    return text
        .replace(/\[SYNC:\s*[^\]]+\]/g, "")
        .replace(/\[DELETE:\s*[^\]]+\]/g, "")
        .replace(/\[RUN_COMMAND:\s*[^\]]+\]/g, "")
        .replace(/\[GET_TREE\]/g, "")
        .replace(/\[GET_FILES:\s*[^\]]+\]/g, "")
        .trim();
}

export function formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} Б`;
    if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} КБ`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
}

export function isLegacyToolText(raw: string): boolean {
    const t = raw.trim();
    return (
        t.startsWith("Команда `") ||
        t.startsWith("Вот запрошенные файлы:") ||
        t.startsWith("Вот структура проекта:") ||
        t.startsWith("Ошибка: Интерактивный запуск")
    );
}

export function buildToolHtml(raw: string): string {
    const trimmed = raw.trim();
    const lines = trimmed.split('\n');
    const firstLine = lines[0] || 'Действие IDE';

    if (trimmed.startsWith("Команда `")) {
        const codeMatch = firstLine.match(/\(код\s+(\d+)\)/);
        const isOk = !codeMatch || codeMatch[1] === '0';
        const dotClass = isOk ? 'dot-ok' : 'dot-err';
        const shortTitle = firstLine.length > 85 ? firstLine.slice(0, 82) + '...' : firstLine;
        const body = lines.slice(1).join('\n').trim();
        if (!body) {
            return `<div class="action-chip"><span class="status-dot ${dotClass}"></span><span>${escapeHtml(shortTitle)}</span></div>`;
        }
        return `<details class="action-details"><summary><span class="status-dot ${dotClass}"></span><span class="action-title">${escapeHtml(shortTitle)}</span></summary><pre><code>${escapeHtml(body)}</code></pre></details>`;
    }

    if (trimmed.startsWith("Вот структура проекта:") || trimmed.startsWith("Структура проекта")) {
        const body = lines.slice(1).join('\n').trim();
        const count = body ? body.split('\n').length : 0;
        return `<details class="action-details"><summary><span class="status-dot dot-ok"></span><span class="action-title">${escapeHtml(firstLine.replace(/:$/, ''))}</span><span class="action-meta">${count} поз.</span></summary><pre><code>${escapeHtml(body || trimmed)}</code></pre></details>`;
    }

    if (trimmed.startsWith("Прочитаны файлы:")) {
        return `<div class="action-chip"><span class="status-dot dot-ok"></span><span>${escapeHtml(trimmed)}</span></div>`;
    }

    if (trimmed.startsWith("Вот запрошенные файлы:")) {
        return `<details class="action-details"><summary><span class="status-dot dot-ok"></span><span class="action-title">Прочитаны файлы проекта</span></summary><pre><code>${escapeHtml(trimmed)}</code></pre></details>`;
    }

    const isErr = trimmed.toLowerCase().startsWith("ошибка");
    const dotClass = isErr ? 'dot-err' : 'dot-ok';
    if (lines.length === 1) {
        return `<div class="action-chip"><span class="status-dot ${dotClass}"></span><span>${escapeHtml(firstLine)}</span></div>`;
    }
    return `<details class="action-details"><summary><span class="status-dot ${dotClass}"></span><span class="action-title">${escapeHtml(firstLine)}</span></summary><pre><code>${escapeHtml(trimmed)}</code></pre></details>`;
}

export function buildSystemLogHtml(raw: string): string {
    const trimmed = raw.trim();
    const lines = trimmed.split('\n');
    const firstLine = lines[0] || 'Системное событие';
    const lower = trimmed.toLowerCase();

    let dotClass = 'dot-ok';
    if (lower.includes('ошибка') || lower.includes('не найден') || lower.includes('заблокирован')) {
        dotClass = 'dot-err';
    } else if (lower.includes('предупреждение') || lower.includes('прервана') || lower.includes('404')) {
        dotClass = 'dot-warn';
    }

    if (lines.length === 1) {
        return `<div class="action-chip"><span class="status-dot ${dotClass}"></span><span>${escapeHtml(firstLine)}</span></div>`;
    }
    const body = lines.slice(1).join('\n').trim();
    return `<details class="action-details"><summary><span class="status-dot ${dotClass}"></span><span class="action-title">${escapeHtml(firstLine)}</span></summary><pre><code>${escapeHtml(body)}</code></pre></details>`;
}

const renderer = new marked.Renderer();
renderer.code = function(codeOrObj: any, infostring?: any) {
    let code = typeof codeOrObj === 'object' && codeOrObj !== null ? codeOrObj.text : codeOrObj;
    let lang = typeof codeOrObj === 'object' && codeOrObj !== null ? codeOrObj.lang : infostring;
    code = String(code || '');
    lang = String(lang || 'plaintext').trim().toLowerCase();

    const validLang = lang && hljs.getLanguage(lang) ? lang : 'plaintext';
    let highlighted = code;
    try { highlighted = hljs.highlight(code, { language: validLang }).value; } catch {}

    const safeRaw = encodeURIComponent(code);
    return `<div class="code-block">
        <div class="code-header">
            <span class="code-lang">${validLang}</span>
            <div class="code-actions">
                <button class="code-btn" data-code="${safeRaw}" onclick="copyCodeSnippet(this)">Копировать</button>
                <button class="code-btn" data-code="${safeRaw}" onclick="insertCodeSnippet(this)">Вставить</button>
            </div>
        </div>
        <pre><code class="hljs ${validLang}">${highlighted}</code></pre>
    </div>`;
};
marked.use({ renderer });

export function renderMarkdownMessage(cleanText: string): string {
    const withQuestions = parseAskUser(cleanText);
    const withMath = renderMath(withQuestions);
    return marked.parse(withMath) as string;
}
