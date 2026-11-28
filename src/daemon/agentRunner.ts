import * as fs from 'fs';
import * as path from 'path';
import { exec } from 'child_process';
import { AttachmentPayload, ChatState, ChatStatusSnapshot, SyncedFileMeta, UserAccount } from '../types';
import { formatBytes, getActionableText, renderMarkdownMessage, stripActionTags } from '../utils/markdown';
import { UpstreamWsClient } from './wsClient';
import { computeUnsyncedInfo, scanTree, syncFilesToDir, uploadToStorage } from './fileTools';

export class AgentRunner {
    readonly chatStates: Map<string, ChatState> = new Map();
    readonly chatFiles: Map<string, Record<string, SyncedFileMeta>> = new Map();
    // Папка запоминается ТОЛЬКО в RAM демона на время активной сессии/запроса
    readonly runtimeChatWorkspaces: Map<string, string> = new Map();

    constructor(
        private readonly _account: UserAccount,
        private readonly _upstream: UpstreamWsClient,
        private readonly _broadcast: (msg: any) => void,
        private readonly _isChatVisibleAnywhere: (chatId: string) => boolean,
        private readonly _notifyUnsyncedForAllClients: (chatId: string) => void
    ) {}

    getOrCreateState(chatId: string): ChatState {
        let st = this.chatStates.get(chatId);
        if (!st) {
            st = {
                isBusy: false,
                isCancelled: false,
                startedAt: null,
                statusText: '',
                streamingText: '',
                unreadResult: false,
                hasError: false,
                activeAction: null
            };
            this.chatStates.set(chatId, st);
        }
        return st;
    }

    getActiveCount(): number {
        let count = 0;
        for (const st of this.chatStates.values()) {
            if (st.isBusy) count++;
        }
        return count;
    }

    broadcastStatuses() {
        const statuses: Record<string, ChatStatusSnapshot & { activeWorkspace?: string }> = {};
        for (const [cid, st] of this.chatStates.entries()) {
            const ws = this.runtimeChatWorkspaces.get(cid);
            statuses[cid] = {
                isBusy: st.isBusy,
                startedAt: st.startedAt,
                statusText: st.statusText,
                unreadResult: st.unreadResult,
                hasError: st.hasError,
                activeWorkspace: st.isBusy && ws ? path.basename(ws) : undefined
            };
        }
        this._broadcast({ type: 'chat_statuses_update', statuses });
    }

    postStatus(chatId: string, status: string) {
        const st = this.getOrCreateState(chatId);
        st.statusText = status;
        this._broadcast({ type: 'status_update', chatId, status });
    }

    postChunk(chatId: string, delta: string) {
        if (!delta) return;
        const st = this.getOrCreateState(chatId);
        st.streamingText = (st.streamingText || '') + delta;
        this._broadcast({
            type: 'agent_chunk',
            chatId,
            delta,
            fullText: st.streamingText
        });
    }

    postAction(
        chatId: string,
        status: 'ok' | 'err' | 'warn' | 'running',
        title: string,
        meta: string = '',
        details: string = '',
        actionId?: string,
        persistToDb: boolean = false
    ) {
        const resolvedId = actionId || `act_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const st = this.getOrCreateState(chatId);
        if (status === 'running') {
            st.activeAction = { actionId: resolvedId, status, title, meta, details };
        } else if (st.activeAction?.actionId === resolvedId) {
            st.activeAction = null;
        }

        this._broadcast({
            type: 'activity_upsert',
            chatId,
            actionId: resolvedId,
            status,
            title,
            meta,
            details
        });

        if (persistToDb && chatId && title.trim()) {
            const dbLine = details ? `${title}\n${details}` : title;
            this._upstream.sendRaw({
                type: "save_system_log",
                chat_uid: chatId,
                text: dbLine.trim()
            });
        }
    }

    cancelChat(chatId: string) {
        const st = this.getOrCreateState(chatId);
        st.isCancelled = true;
        st.isBusy = false;
        st.startedAt = null;
        st.streamingText = '';
        st.activeAction = null;
        if (st.runningProc) {
            try { st.runningProc.kill(); } catch {}
            st.runningProc = undefined;
        }
        const cancelledUiMsgId = this._upstream.cancelChatTasks(chatId);
        this._upstream.sendRaw({ type: "cancel_task", chat_id: chatId, ui_msg_id: cancelledUiMsgId });
        this.broadcastStatuses();
    }

    deleteChat(chatId: string) {
        const st = this.chatStates.get(chatId);
        if (st) {
            st.isCancelled = true;
            st.isBusy = false;
            st.streamingText = '';
            if (st.runningProc) {
                try { st.runningProc.kill(); } catch {}
            }
            this.chatStates.delete(chatId);
        }
        this._upstream.cancelChatTasks(chatId);
        this.chatFiles.delete(chatId);
        this.runtimeChatWorkspaces.delete(chatId);
        this._upstream.sendRaw({ type: "delete_chat", chat_uid: chatId });
        this.broadcastStatuses();
    }

    getUnsyncedForWorkspace(chatId: string, workspacePath: string) {
        return computeUnsyncedInfo(
            chatId,
            workspacePath,
            this.chatFiles.get(chatId) || {}
        );
    }

    async runSyncToWorkspace(chatId: string, targetDir: string, isAuto: boolean, onlyPaths?: string[]): Promise<number> {
        return syncFilesToDir({
            chatId,
            targetDir,
            isAuto,
            onlyPaths,
            chatFilesMap: this.chatFiles,
            upstream: this._upstream,
            onStatus: (cid, s) => this.postStatus(cid, s),
            onAction: (cid, st, t, m, d, p) => this.postAction(cid, st, t, m, d, undefined, p),
            onUnsyncedRefresh: (cid) => this._notifyUnsyncedForAllClients(cid)
        });
    }

    async handleUserPrompt(prompt: string, chatId: string, originWorkspace: string, attachments: AttachmentPayload[]) {
        const state = this.getOrCreateState(chatId);
        if (state.isBusy) {
            this.postStatus(chatId, "В этом чате задача уже выполняется.");
            return;
        }

        state.isBusy = true;
        state.isCancelled = false;
        state.startedAt = Date.now();
        state.unreadResult = false;
        state.hasError = false;
        state.activeAction = null;
        state.streamingText = '';

        if (originWorkspace) {
            this.runtimeChatWorkspaces.set(chatId, originWorkspace);
        } else {
            this.runtimeChatWorkspaces.delete(chatId);
        }
        this.broadcastStatuses();

        try {
            await this._upstream.ensureConnected();
            const targetDir = originWorkspace || ".";

            let promptPrefix = "";

            if (attachments && attachments.length > 0) {
                this.postStatus(chatId, `Загрузка вложений (${attachments.length})...`);
                for (const att of attachments) {
                    if (att.type === 'screenshot' && att.base64) {
                        const buf = Buffer.from(att.base64, 'base64');
                        const url = await uploadToStorage(chatId, att.name, buf, buf.length, m => this.postStatus(chatId, m));
                        if (url) {
                            promptPrefix += `[Прикреплен скриншот: ${att.name}]\nСсылка: ${url}\nСкачай через: curl -sL "${url}" -o "${att.name}"\n\n`;
                        }
                    } else if (att.type === 'file' && att.fsPath && fs.existsSync(att.fsPath)) {
                        const stats = fs.statSync(att.fsPath);
                        const url = await uploadToStorage(chatId, att.name, att.fsPath, stats.size, m => this.postStatus(chatId, m));
                        if (url) {
                            promptPrefix += `[Прикреплен файл: ${att.name}]\nСсылка: ${url}\nСкачай через: curl -sL "${url}" -o "${att.name}"\n\n`;
                        }
                    }
                }
            }

            let currentPrompt = promptPrefix ? (promptPrefix + prompt) : prompt;
            let isToolResponse = false;
            let currentDbSummary = "";

            this.postStatus(chatId, "Агент приступил к работе...");

            while (!state.isCancelled) {
                state.streamingText = '';
                const task: any = {
                    type: "antigravity_task",
                    prompt: currentPrompt,
                    is_tool_response: isToolResponse,
                    db_summary: currentDbSummary || undefined,
                    chat_id: chatId,
                    user_token: this._account.user_token,
                    ui_msg_id: `vscode_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
                };

                const response = await this._upstream.sendTask(task);
                if (state.isCancelled || response?.type === 'antigravity_cancelled') {
                    this.postAction(chatId, 'warn', 'Задача прервана пользователем', '', '', undefined, true);
                    this._broadcast({ type: 'antigravity_cancelled', chatId });
                    break;
                }
                if (!response) {
                    state.hasError = true;
                    this.postStatus(chatId, "Сервер не ответил или вернул ошибку.");
                    this._broadcast({ type: 'antigravity_error', chatId, error: "Сбой запроса к AI. Проверьте логи сервера." });
                    break;
                }

                const text = response.text || "";

                if (response.file_urls && Object.keys(response.file_urls).length > 0) {
                    const existing = this.chatFiles.get(chatId) || {};
                    const fileMeta: Record<string, SyncedFileMeta> = response.file_meta || {};
                    for (const [rel, url] of Object.entries(response.file_urls as Record<string, string>)) {
                        const normRel = rel.replace(/\\/g, '/').replace(/^\.\//, '');
                        existing[normRel] = fileMeta[normRel] || { url };
                    }
                    this.chatFiles.set(chatId, existing);

                    const newPaths = Object.keys(response.file_urls);
                    if (originWorkspace) {
                        await this.runSyncToWorkspace(chatId, originWorkspace, true, newPaths);
                    } else {
                        this._notifyUnsyncedForAllClients(chatId);
                    }
                }

                const actionable = getActionableText(text);
                const deleteMatches = Array.from(actionable.matchAll(/\[DELETE:\s*([^\]]+)\]/g));
                const cmdMatch = actionable.match(/\[RUN_COMMAND:\s*(.*?)\]/);
                const hasGetTree = actionable.includes("[GET_TREE]");
                const getFilesMatch = actionable.match(/\[GET_FILES:\s*([^\]]+)\]/);
                const hasContinuingAction = !!(cmdMatch || hasGetTree || getFilesMatch);

                const cleanStepText = stripActionTags(text);

                if (hasContinuingAction && cleanStepText) {
                    this._broadcast({
                        type: 'agent_response_step',
                        html: renderMarkdownMessage(cleanStepText),
                        rawText: cleanStepText,
                        chatId
                    });
                }

                if (deleteMatches.length > 0 && targetDir && targetDir !== ".") {
                    for (const match of deleteMatches) {
                        const relPath = match[1].trim().replace(/\\/g, '/');
                        const safeRel = path.normalize(relPath).replace(/^(\.\.[\/\\])+/, '').replace(/\\/g, '/');
                        const fullPath = path.join(targetDir, safeRel);

                        if (fullPath.startsWith(targetDir)) {
                            if (fs.existsSync(fullPath)) {
                                try {
                                    fs.rmSync(fullPath, { recursive: true, force: true });
                                    this.postAction(chatId, 'ok', `Удалён файл проекта: ${safeRel}`, '', '', undefined, true);
                                } catch (delErr: any) {
                                    this.postAction(chatId, 'err', `Ошибка удаления ${safeRel}: ${delErr.message}`, '', '', undefined, true);
                                }
                            }
                            const chatMap = this.chatFiles.get(chatId);
                            if (chatMap) { delete chatMap[safeRel]; }
                            this._upstream.sendRaw({ type: "delete_synced_file", chat_uid: chatId, file_path: safeRel });
                            this._notifyUnsyncedForAllClients(chatId);
                        }
                    }
                }

                if (cmdMatch) {
                    const cmd = cmdMatch[1].trim().replace(/^python3\s+/, "python ");

                    if (/^(cmd|powershell|bash|sh|python|node)(\.exe)?\s*$/i.test(cmd)) {
                        const errMsg = `Ошибка: Интерактивный запуск '${cmd}' не поддерживается в неинтерактивном режиме. Передавайте конкретную команду с аргументами.`;
                        this.postAction(chatId, 'err', `Заблокирован интерактивный запуск: ${cmd}`);
                        currentPrompt = errMsg;
                        currentDbSummary = errMsg;
                        isToolResponse = true;
                        continue;
                    }

                    const actId = `cmd_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
                    const wsLabel = targetDir !== "." ? path.basename(targetDir) : "проект";
                    this.postAction(chatId, 'running', `Команда (${wsLabel}): ${cmd}`, 'выполняется', '', actId, false);
                    this.postStatus(chatId, `Выполняется: ${cmd.length > 55 ? cmd.slice(0, 52) + '...' : cmd}`);

                    const finalCmd = process.platform === 'win32' ? `chcp 65001 >nul && ${cmd}` : cmd;

                    const execResult = await new Promise<{ code: number; log: string }>((resolve) => {
                        const child = exec(finalCmd, { cwd: targetDir, timeout: 900000, maxBuffer: 20 * 1024 * 1024 }, (error, stdout, stderr) => {
                            if (state.runningProc === child) {
                                state.runningProc = undefined;
                            }
                            const code = error ? (typeof error.code === 'number' ? error.code : 1) : 0;
                            const out = ((stdout || "") + "\n" + (stderr || "")).trim();
                            const sliced = out.length > 20000 ? "...[обрезано начало]...\n" + out.slice(-20000) : out;
                            resolve({ code, log: sliced });
                        });
                        state.runningProc = child;
                    });

                    if (state.isCancelled) {
                        this.postAction(chatId, 'warn', `Команда остановлена: ${cmd}`, 'прервано', execResult.log, actId, true);
                        this._broadcast({ type: 'antigravity_cancelled', chatId });
                        break;
                    }

                    const fullToolText = `Команда \`${cmd}\` завершена (код ${execResult.code}).\nЛоги:\n${execResult.log}`;
                    this.postAction(
                        chatId,
                        execResult.code === 0 ? 'ok' : 'err',
                        `Команда: ${cmd}`,
                        `код ${execResult.code}`,
                        execResult.log || '(пустой вывод)',
                        actId,
                        false
                    );

                    this.postStatus(chatId, "Агент анализирует вывод терминала...");
                    currentPrompt = fullToolText;
                    currentDbSummary = fullToolText;
                    isToolResponse = true;
                    continue;
                }

                if (hasGetTree) {
                    const tree = scanTree(targetDir);
                    const linesCount = tree ? tree.split('\n').length : 0;
                    const wsName = targetDir !== "." ? path.basename(targetDir) : "проект";
                    this.postAction(chatId, 'ok', `Структура проекта (${wsName})`, `${linesCount} поз.`, tree);
                    currentPrompt = `Вот структура проекта:\n${tree}`;
                    currentDbSummary = `Структура проекта (${wsName}):\n${tree}`;
                    isToolResponse = true;
                    continue;
                }

                if (getFilesMatch) {
                    const rawFiles = getFilesMatch[1]
                        .split(",")
                        .map(rf => rf.trim().replace(/\\/g, '/').replace(/^\.\//, ''))
                        .filter(Boolean);

                    const readSummaries: string[] = [];
                    const fileLines: string[] = [];
                    const curlCmds: string[] = [];

                    this.postStatus(chatId, `Загрузка файлов на сервер (${rawFiles.length})...`);

                    const uploadOne = async (cleanRf: string) => {
                        const fullPath = path.join(targetDir, cleanRf);
                        if (!fs.existsSync(fullPath)) {
                            return { cleanRf, ok: false, reason: 'не найден в проекте' };
                        }
                        const stats = fs.statSync(fullPath);
                        if (!stats.isFile()) {
                            return { cleanRf, ok: false, reason: 'это директория' };
                        }
                        const flatName = cleanRf.includes('/')
                            ? `${Date.now().toString(36)}_${cleanRf.replace(/\//g, '__')}`
                            : path.basename(cleanRf);
                        const url = await uploadToStorage(chatId, flatName, fullPath, stats.size, m => this.postStatus(chatId, m));
                        if (!url) {
                            return { cleanRf, ok: false, reason: 'ошибка загрузки на сервер' };
                        }
                        return { cleanRf, ok: true, size: stats.size, url };
                    };

                    const results: Array<{ cleanRf: string; ok: boolean; size?: number; url?: string; reason?: string }> = [];
                    for (let i = 0; i < rawFiles.length; i += 4) {
                        const batch = rawFiles.slice(i, i + 4);
                        const batchRes = await Promise.all(batch.map(uploadOne));
                        results.push(...batchRes);
                    }

                    for (const r of results) {
                        if (r.ok) {
                            readSummaries.push(`${r.cleanRf} (${formatBytes(r.size!)})`);
                            fileLines.push(`=== FILE: ${r.cleanRf} (${formatBytes(r.size!)}) ===\nURL: ${r.url}`);
                            curlCmds.push(`curl -sL --create-dirs "${r.url}" -o "${r.cleanRf}"`);
                        } else {
                            readSummaries.push(`${r.cleanRf} (${r.reason})`);
                            fileLines.push(`=== FILE: ${r.cleanRf} ===\nОшибка: ${r.reason}`);
                        }
                    }

                    const summaryText = `Прочитаны файлы: ${readSummaries.join(', ') || 'нет'}`;
                    this.postAction(chatId, 'ok', summaryText);

                    let promptBody = "Вот запрошенные файлы (переданы через сервер):\n" + fileLines.join("\n\n");
                    if (curlCmds.length > 0) {
                        promptBody += `\n\nСкачай их в /workspace одной командой:\n${curlCmds.join(" && ")}`;
                    }

                    currentPrompt = promptBody;
                    currentDbSummary = summaryText;
                    isToolResponse = true;
                    continue;
                }

                if (!this._isChatVisibleAnywhere(chatId)) {
                    state.unreadResult = true;
                }

                this._broadcast({
                    type: 'agent_response',
                    html: cleanStepText ? renderMarkdownMessage(cleanStepText) : '',
                    rawText: cleanStepText,
                    chatId
                });
                break;
            }
        } catch (err: any) {
            state.hasError = true;
            this.postStatus(chatId, `Ошибка: ${err?.message || err}`);
            this._broadcast({ type: 'antigravity_error', chatId, error: err?.message || 'Ошибка выполнения' });
        } finally {
            state.isBusy = false;
            state.startedAt = null;
            state.statusText = '';
            state.streamingText = '';
            state.activeAction = null;
            state.runningProc = undefined;
            this.broadcastStatuses();
        }
    }
}
