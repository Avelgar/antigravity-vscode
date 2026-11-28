import WebSocket, { WebSocketServer } from 'ws';
import * as fs from 'fs';
import * as path from 'path';
import { DAEMON_PORT, DAEMON_VERSION, SyncedFileMeta } from './types';
import { getOrCreateAccount } from './utils/account';
import {
    buildSystemLogHtml,
    buildToolHtml,
    escapeHtml,
    formatBytes,
    isLegacyToolText,
    renderMarkdownMessage,
    stripActionTags
} from './utils/markdown';
import { UpstreamWsClient } from './daemon/wsClient';
import { AgentRunner } from './daemon/agentRunner';
import { downloadSingleFileToDir, isLocalFileDifferent, uploadToStorage } from './daemon/fileTools';

interface LocalClientMeta {
    ws: WebSocket;
    workspacePath: string;
    visibleChats: Set<string>;
}

const account = getOrCreateAccount();
const localClients: Map<WebSocket, LocalClientMeta> = new Map();

const pendingChatsQueue: Array<{ ws: WebSocket; silent: boolean }> = [];
const pendingHistoryQueue: WebSocket[] = [];
const pendingCreateQueue: WebSocket[] = [];
const pendingEnvDownloads: Map<string, { ws: WebSocket; workspacePath: string }> = new Map();

function sendToClient(ws: WebSocket, obj: any) {
    if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(obj));
    }
}

function broadcastToClients(obj: any) {
    const raw = JSON.stringify(obj);
    for (const client of localClients.keys()) {
        if (client.readyState === WebSocket.OPEN) {
            client.send(raw);
        }
    }
}

function isChatVisibleAnywhere(chatId: string): boolean {
    for (const meta of localClients.values()) {
        if (meta.visibleChats.has(chatId)) return true;
    }
    return false;
}

let runner: AgentRunner;

function notifyUnsyncedForAllClients(chatId: string) {
    for (const meta of localClients.values()) {
        const info = runner.getUnsyncedForWorkspace(chatId, meta.workspacePath);
        sendToClient(meta.ws, { type: 'sync_button_update', ...info });
    }
}

const upstream = new UpstreamWsClient(
    account,
    (chatId, status) => runner.postStatus(chatId, status),
    (chatId, delta) => runner.postChunk(chatId, delta),
    (json) => handleUpstreamEvent(json)
);

runner = new AgentRunner(
    account,
    upstream,
    broadcastToClients,
    isChatVisibleAnywhere,
    notifyUnsyncedForAllClients
);

function formatHistoryMessages(rawMessages: any[]): any[] {
    const formatted: any[] = [];
    for (const m of rawMessages) {
        if (m.role === 'agent') {
            const cleanAgentText = stripActionTags(m.text || '');
            if (!cleanAgentText) continue;
            formatted.push({
                role: 'agent',
                html: renderMarkdownMessage(cleanAgentText),
                rawText: cleanAgentText,
                isActivity: false
            });
        } else if (m.role === 'system') {
            formatted.push({
                role: 'system',
                html: buildSystemLogHtml(m.text || ''),
                isActivity: true
            });
        } else if (m.role === 'tool' || (m.role === 'user' && isLegacyToolText(m.text || ''))) {
            formatted.push({
                role: 'tool',
                html: buildToolHtml(m.text || ''),
                isActivity: true
            });
        } else {
            const rawUser = m.text || '';
            const screenshots: string[] = [];
            const attachedFiles: Array<{ name: string; url: string }> = [];

            let cleanText = rawUser.replace(/\[Прикреплен скриншот:\s*([^\]]+)\]\s*Ссылка:\s*(https?:\/\/[^\s]+)(?:\s*Скачай через:[^\n]+)?/g, (_, name, url) => {
                screenshots.push(`<br><img src="${url}" alt="${escapeHtml(name)}">`);
                return '';
            });

            cleanText = cleanText.replace(/\[Прикреплен файл:\s*([^\]]+)\]\s*Ссылка:\s*(https?:\/\/[^\s]+)(?:\s*Скачай через:[^\n]+)?/g, (_, name, url) => {
                const ext = path.extname(name).toLowerCase();
                if (['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp'].includes(ext)) {
                    screenshots.push(`<br><img src="${url}" alt="${escapeHtml(name)}">`);
                } else {
                    attachedFiles.push({ name, url });
                }
                return '';
            });

            cleanText = cleanText.trim();
            let html = escapeHtml(cleanText).replace(/\n/g, '<br>');
            if (attachedFiles.length > 0) {
                html += attachedFiles.map(f => `<br><span class="file-link-badge">Файл: <a href="${f.url}">${escapeHtml(f.name)}</a></span>`).join('');
            }
            if (screenshots.length > 0) {
                html += screenshots.join('');
            }
            formatted.push({ role: 'user', html, rawText: rawUser, isActivity: false });
        }
    }
    return formatted;
}

async function handleUpstreamEvent(json: any) {
    if (json.type === 'antigravity_chats_list' && Array.isArray(json.chats)) {
        const req = pendingChatsQueue.shift();
        if (req && req.ws.readyState === WebSocket.OPEN) {
            sendToClient(req.ws, { ...json, silent: req.silent });
        } else {
            broadcastToClients(json);
        }
        runner.broadcastStatuses();
        return;
    }

    if (json.type === 'antigravity_chat_created' && json.chat?.chat_uid) {
        const originWs = pendingCreateQueue.shift();
        for (const ws of localClients.keys()) {
            sendToClient(ws, { ...json, isOriginClient: ws === originWs });
        }
        return;
    }

    if (json.type === 'antigravity_chat_history') {
        const metaMap: Record<string, SyncedFileMeta> = {};
        if (json.synced_meta && typeof json.synced_meta === 'object') {
            for (const [k, v] of Object.entries(json.synced_meta as Record<string, SyncedFileMeta>)) {
                metaMap[k.replace(/\\/g, '/').replace(/^\.\//, '')] = v;
            }
        } else if (json.synced_files && typeof json.synced_files === 'object') {
            for (const [k, url] of Object.entries(json.synced_files as Record<string, string>)) {
                metaMap[k.replace(/\\/g, '/').replace(/^\.\//, '')] = { url };
            }
        }
        runner.chatFiles.set(json.chat_uid, metaMap);

        if (json.messages) {
            json.messages = formatHistoryMessages(json.messages);
        }
        const st = runner.getOrCreateState(json.chat_uid);
        json.chatState = {
            isBusy: st.isBusy,
            startedAt: st.startedAt,
            statusText: st.statusText,
            streamingText: st.streamingText || '',
            activeAction: st.activeAction
        };

        const targetClient = pendingHistoryQueue.shift();
        if (targetClient && targetClient.readyState === WebSocket.OPEN) {
            sendToClient(targetClient, json);
            const meta = localClients.get(targetClient);
            const wsPath = meta?.workspacePath || "";
            const info = runner.getUnsyncedForWorkspace(json.chat_uid, wsPath);
            sendToClient(targetClient, { type: 'sync_button_update', ...info });
        } else {
            broadcastToClients(json);
            notifyUnsyncedForAllClients(json.chat_uid);
        }
        return;
    }

    if (json.type === 'server_file_deleted' && json.chat_uid && json.file_path) {
        const chatMap = runner.chatFiles.get(json.chat_uid);
        if (chatMap) {
            delete chatMap[json.file_path];
        }
        notifyUnsyncedForAllClients(json.chat_uid);
        broadcastToClients(json);
        return;
    }

    if (json.type === 'env_file_downloaded' && json.chat_uid) {
        const existing = runner.chatFiles.get(json.chat_uid) || {};
        existing[json.file_path] = { url: json.url, size: json.size };
        runner.chatFiles.set(json.chat_uid, existing);

        const pending = pendingEnvDownloads.get(json.chat_uid);
        pendingEnvDownloads.delete(json.chat_uid);

        const targetDir = pending?.workspacePath || '';
        if (targetDir) {
            try {
                const res = await downloadSingleFileToDir(targetDir, json.file_path, json.url);
                existing[json.file_path] = { url: json.url, size: res.size, sha256: res.sha256 };
                runner.postAction(json.chat_uid, 'ok', `Скачано из песочницы в '${path.basename(targetDir)}': ${json.file_path}`, formatBytes(res.size), '', undefined, true);
                broadcastToClients({ type: 'fm_action_done', chat_uid: json.chat_uid, message: `Скачано: ${json.file_path}`, refresh: 'server' });
                notifyUnsyncedForAllClients(json.chat_uid);
            } catch (e: any) {
                broadcastToClients({ type: 'fm_error', chat_uid: json.chat_uid, error: e.message });
            }
        } else if (pending && pending.ws.readyState === WebSocket.OPEN) {
            sendToClient(pending.ws, { type: 'fm_need_save_dialog', chatId: json.chat_uid, relPath: json.file_path, url: json.url });
        }
        return;
    }

    if (json.type === 'env_file_uploaded' && json.chat_uid) {
        runner.postAction(json.chat_uid, 'ok', `Загружен в песочницу: ${json.remote_path}`, '', '', undefined, true);
        broadcastToClients({ type: 'fm_action_done', chat_uid: json.chat_uid, message: `Загружено в песочницу: ${json.remote_path}`, refresh: 'both' });
        return;
    }

    if (json.type === 'server_files_list' && json.chat_uid) {
        const rawFiles: any[] = json.files || [];
        for (const meta of localClients.values()) {
            const wsPath = meta.workspacePath || '';
            const enriched = rawFiles.map((f) => {
                let syncStatus = 'no_ws';
                if (wsPath) {
                    const normRel = String(f.path || '').replace(/\\/g, '/').replace(/^\.\//, '');
                    const fullPath = path.join(wsPath, normRel);
                    if (!fs.existsSync(fullPath)) {
                        syncStatus = 'missing';
                    } else if (isLocalFileDifferent(wsPath, normRel, { url: f.url, size: f.size, sha256: f.sha256 })) {
                        syncStatus = 'diff';
                    } else {
                        syncStatus = 'synced';
                    }
                }
                return { ...f, syncStatus };
            });
            sendToClient(meta.ws, { ...json, files: enriched });
        }
        return;
    }

    broadcastToClients(json);
}

const wss = new WebSocketServer({ host: '127.0.0.1', port: DAEMON_PORT });

wss.on('error', (err: any) => {
    if (err?.code === 'EADDRINUSE') {
        process.exit(0);
    }
});

wss.on('connection', (ws) => {
    localClients.set(ws, { ws, workspacePath: '', visibleChats: new Set() });

    sendToClient(ws, {
        type: 'daemon_hello',
        version: DAEMON_VERSION,
        activeCount: runner.getActiveCount()
    });

    ws.on('message', async (raw) => {
        try {
            const data = JSON.parse(raw.toString());
            const meta = localClients.get(ws);
            if (!meta) return;

            if (typeof data.workspacePath === 'string') {
                meta.workspacePath = data.workspacePath;
            }

            if (data.type === 'local_hello') {
                await upstream.ensureConnected().catch(() => {});
                runner.broadcastStatuses();
                return;
            }

            if (data.type === 'daemon_shutdown') {
                if (runner.getActiveCount() === 0) {
                    process.exit(0);
                }
                return;
            }

            if (data.type === 'visible_chats_update') {
                meta.visibleChats = new Set(Array.isArray(data.chatIds) ? data.chatIds : []);
                for (const cid of meta.visibleChats) {
                    const st = runner.chatStates.get(cid);
                    if (st && (st.unreadResult || st.hasError)) {
                        st.unreadResult = false;
                        st.hasError = false;
                    }
                }
                runner.broadcastStatuses();
                return;
            }

            await upstream.ensureConnected();

            switch (data.type) {
                case 'get_chats':
                    pendingChatsQueue.push({ ws, silent: Boolean(data.silent) });
                    upstream.sendRaw({
                        type: "get_chats",
                        user_token: account.user_token,
                        username: account.username
                    });
                    break;

                case 'get_chat_history': {
                    if (data.chat_uid) {
                        const st = runner.getOrCreateState(data.chat_uid);
                        st.unreadResult = false;
                        st.hasError = false;
                        runner.broadcastStatuses();
                    }
                    pendingHistoryQueue.push(ws);
                    upstream.sendRaw({ type: "get_chat_history", chat_uid: data.chat_uid });
                    break;
                }

                case 'create_chat': {
                    pendingCreateQueue.push(ws);
                    upstream.sendRaw({
                        type: "create_chat",
                        chat_uid: data.chat_uid,
                        title: data.title,
                        user_token: account.user_token
                    });
                    break;
                }

                case 'delete_chat':
                    runner.deleteChat(data.chat_uid);
                    break;

                case 'cancel_task':
                    runner.cancelChat(data.chatId);
                    break;

                case 'send_prompt': {
                    const wsPath = data.workspacePath ?? meta.workspacePath;
                    void runner.handleUserPrompt(data.prompt, data.chatId, wsPath, data.attachments || []);
                    break;
                }

                case 'manual_sync_files': {
                    const targetDir = data.workspacePath ?? meta.workspacePath;
                    if (!targetDir) {
                        sendToClient(ws, { type: 'sync_no_workspace', chatId: data.chatId });
                        return;
                    }
                    const allFiles = runner.chatFiles.get(data.chatId) || {};
                    if (Object.keys(allFiles).length === 0) {
                        sendToClient(ws, { type: 'sync_nothing', chatId: data.chatId });
                        return;
                    }
                    const syncedNow = await runner.runSyncToWorkspace(data.chatId, targetDir, false);
                    if (syncedNow > 0) {
                        broadcastToClients({ type: 'sync_completed', chatId: data.chatId });
                    }
                    sendToClient(ws, { type: 'manual_sync_done', chatId: data.chatId, syncedNow, targetDir });
                    break;
                }

                case 'fm_list_server_files':
                    upstream.sendRaw({ type: "list_server_files", chat_uid: data.chatId });
                    break;

                case 'fm_delete_server_file':
                    upstream.sendRaw({ type: "delete_server_file", chat_uid: data.chatId, file_path: data.filePath });
                    break;

                case 'fm_list_env_files':
                    upstream.sendRaw({ type: "list_env_files", chat_uid: data.chatId });
                    break;

                case 'fm_download_server_file': {
                    const targetDir = data.workspacePath ?? meta.workspacePath;
                    if (!targetDir) {
                        sendToClient(ws, { type: 'fm_need_save_dialog', chatId: data.chatId, relPath: data.relPath, url: data.url });
                        return;
                    }
                    try {
                        const res = await downloadSingleFileToDir(targetDir, data.relPath, data.url);
                        const existing = runner.chatFiles.get(data.chatId);
                        if (existing && existing[data.relPath]) {
                            existing[data.relPath].size = res.size;
                            existing[data.relPath].sha256 = res.sha256;
                        }
                        runner.postAction(data.chatId, 'ok', `Скачано с сервера в '${path.basename(targetDir)}': ${data.relPath}`, formatBytes(res.size), '', undefined, true);
                        sendToClient(ws, { type: 'fm_action_done', chat_uid: data.chatId, message: `Скачано: ${data.relPath}` });
                        notifyUnsyncedForAllClients(data.chatId);
                    } catch (e: any) {
                        sendToClient(ws, { type: 'fm_error', chat_uid: data.chatId, error: e.message });
                    }
                    break;
                }

                case 'fm_download_env_file': {
                    const targetDir = data.workspacePath ?? meta.workspacePath;
                    pendingEnvDownloads.set(data.chatId, { ws, workspacePath: targetDir || '' });
                    upstream.sendRaw({
                        type: "download_env_file",
                        chat_uid: data.chatId,
                        remote_path: data.remotePath
                    });
                    break;
                }

                case 'fm_upload_files': {
                    const files: Array<{ fsPath: string; name: string; remotePath?: string }> = data.files || [];
                    for (const f of files) {
                        if (!f.fsPath || !fs.existsSync(f.fsPath)) continue;
                        const stats = fs.statSync(f.fsPath);
                        const url = await uploadToStorage(data.chatId, f.name, f.fsPath, stats.size, (err) => {
                            sendToClient(ws, { type: 'fm_error', chat_uid: data.chatId, error: err });
                        });
                        if (!url) continue;

                        if (data.target === 'sandbox') {
                            upstream.sendRaw({
                                type: "upload_env_file",
                                chat_uid: data.chatId,
                                local_filename: f.name,
                                remote_path: f.remotePath || `workspace/${f.name}`
                            });
                        } else {
                            sendToClient(ws, { type: 'fm_action_done', chat_uid: data.chatId, message: `Загружено на сервер: ${f.name}`, refresh: 'server' });
                        }
                    }
                    break;
                }
            }
        } catch {}
    });

    ws.on('close', () => {
        localClients.delete(ws);
    });
});
