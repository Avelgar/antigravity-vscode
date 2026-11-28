import * as vscode from 'vscode';
import WebSocket from 'ws';
import * as path from 'path';
import * as fs from 'fs';
import { spawn } from 'child_process';
import { DAEMON_PORT, DAEMON_VERSION } from './types';
import { getHtmlForWebview } from './webview/html';

export function activate(context: vscode.ExtensionContext) {
    const provider = new AntigravityViewProvider(context);
    context.subscriptions.push(
        vscode.window.registerWebviewViewProvider("antigravity.chatView", provider)
    );

    context.subscriptions.push(
        vscode.commands.registerCommand("antigravity.openFullChat", () => {
            provider.createFullTab();
        })
    );
}

class AntigravityViewProvider implements vscode.WebviewViewProvider {
    private _view?: vscode.WebviewView;
    private _fullPanel?: vscode.WebviewPanel;
    private _daemonWs?: WebSocket;
    private _daemonConnectPromise: Promise<void> | null = null;
    private _webviewActiveChats: Map<vscode.Webview, string> = new Map();

    constructor(private readonly _context: vscode.ExtensionContext) {}

    private _getCurrentWorkspace(): string {
        return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || "";
    }

    private _postToAll(msg: any) {
        this._view?.webview.postMessage(msg);
        this._fullPanel?.webview.postMessage(msg);
    }

    private _syncVisibleChatsToDaemon() {
        const visible: string[] = [];
        if (this._view && this._view.visible) {
            const cid = this._webviewActiveChats.get(this._view.webview);
            if (cid) visible.push(cid);
        }
        if (this._fullPanel && this._fullPanel.visible) {
            const cid = this._webviewActiveChats.get(this._fullPanel.webview);
            if (cid) visible.push(cid);
        }
        this._sendToDaemon({ type: 'visible_chats_update', chatIds: visible });
    }

    private _tryConnectOnce(): Promise<{ ws: WebSocket; earlyMessages: string[] }> {
        return new Promise((resolve, reject) => {
            const ws = new WebSocket(`ws://127.0.0.1:${DAEMON_PORT}`);
            const earlyMessages: string[] = [];
            const earlyListener = (raw: any) => earlyMessages.push(raw.toString());
            ws.on('message', earlyListener);

            const timer = setTimeout(() => {
                ws.off('message', earlyListener);
                try { ws.terminate(); } catch {}
                reject(new Error('timeout'));
            }, 800);

            ws.once('open', () => {
                clearTimeout(timer);
                ws.off('message', earlyListener);
                resolve({ ws, earlyMessages });
            });
            ws.once('error', (err) => {
                clearTimeout(timer);
                ws.off('message', earlyListener);
                reject(err);
            });
        });
    }

    private _spawnDaemon() {
        const daemonPath = path.join(this._context.extensionPath, 'out', 'daemon.js');
        const child = spawn(process.execPath, [daemonPath], {
            detached: true,
            stdio: 'ignore',
            windowsHide: true,
            env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
        });
        child.unref();
    }

    private async _ensureDaemon(): Promise<void> {
        if (this._daemonWs && this._daemonWs.readyState === WebSocket.OPEN) {
            return;
        }
        if (this._daemonConnectPromise) {
            return this._daemonConnectPromise;
        }

        this._daemonConnectPromise = (async () => {
            let conn: { ws: WebSocket; earlyMessages: string[] } | null = null;
            try {
                conn = await this._tryConnectOnce();
            } catch {
                this._spawnDaemon();
                for (let i = 0; i < 30; i++) {
                    await new Promise(r => setTimeout(r, 150));
                    try {
                        conn = await this._tryConnectOnce();
                        break;
                    } catch {}
                }
            }

            if (!conn) {
                throw new Error("Не удалось запустить фоновый демон Antigravity");
            }

            this._bindDaemonSocket(conn.ws, conn.earlyMessages);
        })();

        try {
            await this._daemonConnectPromise;
        } finally {
            this._daemonConnectPromise = null;
        }
    }

    private async _handleDaemonMessage(ws: WebSocket, rawStr: string) {
        try {
            const msg = JSON.parse(rawStr);

            if (msg.type === 'daemon_hello') {
                if (msg.version !== DAEMON_VERSION && msg.activeCount === 0) {
                    ws.send(JSON.stringify({ type: 'daemon_shutdown' }));
                    setTimeout(() => {
                        try { ws.close(); } catch {}
                        this._daemonWs = undefined;
                        this._ensureDaemon().then(() => {
                            this._sendToDaemon({ type: 'get_chats', silent: false, workspacePath: this._getCurrentWorkspace() });
                        }).catch(() => {});
                    }, 250);
                    return;
                }
                return;
            }

            if (msg.type === 'fm_need_save_dialog') {
                const uri = await vscode.window.showSaveDialog({
                    defaultUri: vscode.Uri.file(path.basename(msg.relPath))
                });
                if (uri) {
                    const resp = await fetch(msg.url);
                    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
                    const buf = Buffer.from(await resp.arrayBuffer());
                    fs.writeFileSync(uri.fsPath, buf);
                    vscode.window.showInformationMessage(`Файл сохранён: ${path.basename(uri.fsPath)}`);
                }
                return;
            }

            if (msg.type === 'sync_no_workspace') {
                vscode.window.showErrorMessage("Откройте папку проекта в VS Code (Файл -> Открыть папку), чтобы синхронизировать в неё файлы.");
                return;
            }

            if (msg.type === 'sync_nothing') {
                vscode.window.showInformationMessage("В этом диалоге нет файлов для синхронизации.");
                return;
            }

            if (msg.type === 'manual_sync_done') {
                if (msg.syncedNow > 0) {
                    vscode.window.showInformationMessage(`Синхронизировано файлов: ${msg.syncedNow} в папку '${path.basename(msg.targetDir)}'`);
                } else {
                    vscode.window.showInformationMessage("Все актуальные файлы из этого диалога уже синхронизированы.");
                }
                return;
            }

            this._postToAll(msg);
        } catch {}
    }

    private _bindDaemonSocket(ws: WebSocket, earlyMessages: string[]) {
        this._daemonWs = ws;

        this._sendToDaemon({
            type: 'local_hello',
            workspacePath: this._getCurrentWorkspace()
        });
        this._syncVisibleChatsToDaemon();

        ws.on('message', (raw) => {
            void this._handleDaemonMessage(ws, raw.toString());
        });

        for (const early of earlyMessages) {
            void this._handleDaemonMessage(ws, early);
        }

        ws.on('close', () => {
            if (this._daemonWs === ws) {
                this._daemonWs = undefined;
            }
        });
    }

    private _sendToDaemon(obj: any) {
        if (this._daemonWs && this._daemonWs.readyState === WebSocket.OPEN) {
            this._daemonWs.send(JSON.stringify(obj));
        }
    }

    createFullTab() {
        if (this._fullPanel) {
            this._fullPanel.reveal(vscode.ViewColumn.One);
            return;
        }
        this._fullPanel = vscode.window.createWebviewPanel(
            "antigravity.fullChat",
            "Antigravity Chat (Full)",
            vscode.ViewColumn.One,
            { enableScripts: true, retainContextWhenHidden: true }
        );
        this._fullPanel.webview.html = getHtmlForWebview();
        this._attachMessageHandler(this._fullPanel.webview);
        this._fullPanel.onDidChangeViewState(() => this._syncVisibleChatsToDaemon());
        this._fullPanel.onDidDispose(() => {
            if (this._fullPanel) {
                this._webviewActiveChats.delete(this._fullPanel.webview);
            }
            this._fullPanel = undefined;
            this._syncVisibleChatsToDaemon();
        });
        this._ensureDaemon().then(() => {
            this._sendToDaemon({ type: "get_chats", silent: false, workspacePath: this._getCurrentWorkspace() });
        }).catch(() => {});
    }

    resolveWebviewView(webviewView: vscode.WebviewView) {
        this._view = webviewView;
        webviewView.webview.options = { enableScripts: true };
        webviewView.webview.html = getHtmlForWebview();
        this._attachMessageHandler(webviewView.webview);
        webviewView.onDidChangeVisibility(() => this._syncVisibleChatsToDaemon());
        webviewView.onDidDispose(() => {
            this._webviewActiveChats.delete(webviewView.webview);
            this._syncVisibleChatsToDaemon();
        });

        this._ensureDaemon().then(() => {
            this._sendToDaemon({ type: "get_chats", silent: false, workspacePath: this._getCurrentWorkspace() });
        }).catch(() => {});
    }

    private _attachMessageHandler(webview: vscode.Webview) {
        webview.onDidReceiveMessage(async (data) => {
            await this._ensureDaemon();
            const currentWs = this._getCurrentWorkspace();

            switch (data.type) {
                case 'active_chat_changed':
                    if (data.chatId) {
                        this._webviewActiveChats.set(webview, data.chatId);
                    } else {
                        this._webviewActiveChats.delete(webview);
                    }
                    this._syncVisibleChatsToDaemon();
                    break;

                case 'get_chats':
                    this._sendToDaemon({ type: "get_chats", silent: Boolean(data.silent), workspacePath: currentWs });
                    break;

                case 'get_chat_history':
                    if (data.chat_uid) {
                        this._webviewActiveChats.set(webview, data.chat_uid);
                        this._syncVisibleChatsToDaemon();
                    }
                    this._sendToDaemon({ type: "get_chat_history", chat_uid: data.chat_uid, workspacePath: currentWs });
                    break;

                case 'create_chat':
                    if (data.chat_uid) {
                        this._webviewActiveChats.set(webview, data.chat_uid);
                        this._syncVisibleChatsToDaemon();
                    }
                    this._sendToDaemon({
                        type: "create_chat",
                        chat_uid: data.chat_uid,
                        title: data.title,
                        manual: Boolean(data.manual),
                        workspacePath: currentWs
                    });
                    break;

                case 'delete_chat':
                    this._sendToDaemon({ type: "delete_chat", chat_uid: data.chat_uid });
                    break;

                case 'cancel_task':
                    this._sendToDaemon({ type: "cancel_task", chatId: data.chatId });
                    break;

                case 'manual_sync_files':
                    this._sendToDaemon({ type: "manual_sync_files", chatId: data.chatId, workspacePath: currentWs });
                    break;

                case 'fm_list_server_files':
                case 'fm_list_env_files':
                case 'fm_delete_server_file':
                case 'fm_download_server_file':
                case 'fm_download_env_file':
                    this._sendToDaemon({ ...data, workspacePath: currentWs });
                    break;

                case 'fm_pick_and_upload': {
                    const uris = await vscode.window.showOpenDialog({
                        canSelectMany: data.target === 'server',
                        openLabel: data.target === 'sandbox' ? "Загрузить в песочницу" : "Загрузить на сервер",
                        filters: { "Все файлы": ["*"] }
                    });
                    if (!uris || uris.length === 0) break;

                    const uploadFiles: Array<{ fsPath: string; name: string; remotePath?: string }> = [];
                    for (const uri of uris) {
                        const name = path.basename(uri.fsPath);
                        if (data.target === 'sandbox') {
                            const remotePath = await vscode.window.showInputBox({
                                prompt: "Путь назначения внутри песочницы",
                                value: `workspace/${name}`
                            });
                            if (!remotePath) continue;
                            uploadFiles.push({ fsPath: uri.fsPath, name, remotePath });
                        } else {
                            uploadFiles.push({ fsPath: uri.fsPath, name });
                        }
                    }

                    if (uploadFiles.length > 0) {
                        this._sendToDaemon({
                            type: 'fm_upload_files',
                            chatId: data.chatId,
                            target: data.target,
                            files: uploadFiles,
                            workspacePath: currentWs
                        });
                    }
                    break;
                }

                case 'insert_code': {
                    const editor = vscode.window.activeTextEditor;
                    if (editor) {
                        editor.edit(editBuilder => {
                            editBuilder.insert(editor.selection.active, data.code);
                        });
                        vscode.window.showInformationMessage("Код вставлен в активный файл.");
                    } else {
                        vscode.window.showWarningMessage("Откройте файл в редакторе, куда нужно вставить код.");
                    }
                    break;
                }

                case 'select_file_dialog': {
                    const uris = await vscode.window.showOpenDialog({
                        canSelectMany: true,
                        openLabel: "Прикрепить к чату",
                        filters: { "Все файлы": ["*"] }
                    });
                    if (uris && uris.length > 0) {
                        const fileList: any[] = [];
                        for (const uri of uris) {
                            const stat = await vscode.workspace.fs.stat(uri);
                            const name = path.basename(uri.fsPath);
                            const ext = path.extname(name).toLowerCase();
                            const isImg = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp'].includes(ext);

                            let base64: string | undefined = undefined;
                            let dataUrl: string | undefined = undefined;
                            if (isImg && stat.size < 12 * 1024 * 1024) {
                                const bytes = await vscode.workspace.fs.readFile(uri);
                                base64 = Buffer.from(bytes).toString('base64');
                                const mime = ext === '.png' ? 'image/png' : (ext === '.webp' ? 'image/webp' : 'image/jpeg');
                                dataUrl = `data:${mime};base64,${base64}`;
                            }

                            fileList.push({
                                type: isImg ? 'screenshot' : 'file',
                                name: name,
                                fsPath: uri.fsPath,
                                size: stat.size,
                                base64: base64,
                                dataUrl: dataUrl
                            });
                        }
                        webview.postMessage({
                            type: 'files_attached_batch',
                            files: fileList
                        });
                    }
                    break;
                }

                case 'send_prompt':
                    if (data.chatId) {
                        this._webviewActiveChats.set(webview, data.chatId);
                        this._syncVisibleChatsToDaemon();
                    }
                    this._sendToDaemon({
                        type: "send_prompt",
                        prompt: data.prompt,
                        chatId: data.chatId,
                        workspacePath: currentWs,
                        attachments: data.attachments || []
                    });
                    break;
            }
        });
    }
}
