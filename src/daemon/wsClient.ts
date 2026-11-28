import WebSocket from 'ws';
import { SERVER_URL, UserAccount } from '../types';

export interface PendingTask {
    chatId: string;
    uiMsgId: string;
    resolve: (val: any) => void;
    resetTimeout: () => void;
}

export class UpstreamWsClient {
    private _ws?: WebSocket;
    private _connectingPromise: Promise<void> | null = null;
    private _reconnectTimer?: NodeJS.Timeout;
    private _pinger?: NodeJS.Timeout;
    private _pendingTasks: Map<string, PendingTask> = new Map();

    constructor(
        private readonly _account: UserAccount,
        private readonly _onStatus: (chatId: string, status: string) => void,
        private readonly _onChunk: (chatId: string, delta: string) => void,
        private readonly _onEvent: (json: any) => void
    ) {}

    ensureConnected(): Promise<void> {
        if (this._ws && this._ws.readyState === WebSocket.OPEN) {
            return Promise.resolve();
        }
        if (this._connectingPromise) {
            return this._connectingPromise;
        }

        this._connectingPromise = new Promise((resolve, reject) => {
            if (this._ws && this._ws.readyState === WebSocket.OPEN) {
                this._connectingPromise = null;
                return resolve();
            }

            if (this._ws) {
                try { this._ws.terminate(); } catch {}
            }

            const ws = new WebSocket(SERVER_URL);
            this._ws = ws;

            ws.on('open', () => {
                this._connectingPromise = null;
                if (this._reconnectTimer) {
                    clearTimeout(this._reconnectTimer);
                    this._reconnectTimer = undefined;
                }
                if (this._pinger) { clearInterval(this._pinger); }
                this._pinger = setInterval(() => {
                    if (this._ws?.readyState === WebSocket.OPEN) {
                        this.sendRaw({ type: "ping" });
                    }
                }, 20000);

                this.sendRaw({ type: "register_client", user_token: this._account.user_token });
                resolve();
            });

            ws.on('message', (raw: any) => {
                try {
                    const decoded = Buffer.from(raw.toString(), 'base64').toString('utf-8');
                    const json = JSON.parse(decoded);

                    if (['antigravity_status', 'antigravity_chunk', 'antigravity_result', 'antigravity_cancelled', 'antigravity_error'].includes(json.type)) {
                        let pending = json.ui_msg_id ? this._pendingTasks.get(json.ui_msg_id) : undefined;
                        if (!pending && json.chat_id) {
                            for (const p of this._pendingTasks.values()) {
                                if (p.chatId === json.chat_id) { pending = p; break; }
                            }
                        }

                        if (pending) {
                            if (json.type === 'antigravity_status') {
                                pending.resetTimeout();
                                this._onStatus(pending.chatId, `${json.status || 'Обработка'}...`);
                                return;
                            } else if (json.type === 'antigravity_chunk') {
                                pending.resetTimeout();
                                this._onChunk(pending.chatId, json.delta || '');
                                return;
                            } else if (json.type === 'antigravity_result' || json.type === 'antigravity_cancelled') {
                                pending.resolve(json);
                                return;
                            } else if (json.type === 'antigravity_error') {
                                this._onStatus(pending.chatId, `Ошибка агента: ${json.error}`);
                                pending.resolve(null);
                                return;
                            }
                        }
                    }

                    this._onEvent(json);
                } catch {}
            });

            ws.on('close', () => {
                if (this._ws === ws) {
                    this._connectingPromise = null;
                    if (this._pinger) { clearInterval(this._pinger); this._pinger = undefined; }
                    if (this._pendingTasks.size > 0 && !this._reconnectTimer) {
                        this._reconnectTimer = setTimeout(() => {
                            this._reconnectTimer = undefined;
                            this.ensureConnected().catch(() => {});
                        }, 2000);
                    }
                }
            });

            ws.on('error', (err: any) => {
                if (this._ws === ws) {
                    this._connectingPromise = null;
                    if (this._pinger) { clearInterval(this._pinger); this._pinger = undefined; }
                }
                reject(err);
            });
        });

        return this._connectingPromise;
    }

    sendRaw(obj: any) {
        if (this._ws && this._ws.readyState === WebSocket.OPEN) {
            const encoded = Buffer.from(JSON.stringify(obj)).toString('base64');
            this._ws.send(encoded);
        }
    }

    cancelChatTasks(chatId: string): string | null {
        let cancelledUiMsgId: string | null = null;
        for (const [uiId, taskObj] of this._pendingTasks.entries()) {
            if (taskObj.chatId === chatId) {
                cancelledUiMsgId = uiId;
                taskObj.resolve({ type: 'antigravity_cancelled', chatId, ui_msg_id: uiId });
            }
        }
        return cancelledUiMsgId;
    }

    sendTask(task: any): Promise<any> {
        return new Promise((resolve) => {
            if (!this._ws || this._ws.readyState !== WebSocket.OPEN) {
                return resolve(null);
            }

            let timeout: NodeJS.Timeout | undefined;
            const cleanup = () => {
                if (timeout) { clearTimeout(timeout); }
                this._pendingTasks.delete(task.ui_msg_id);
            };

            const wrappedResolve = (val: any) => {
                cleanup();
                resolve(val);
            };

            const resetTimeout = () => {
                if (timeout) { clearTimeout(timeout); }
                timeout = setTimeout(() => {
                    this._onStatus(task.chat_id, "Сервер перестал отвечать (нет статуса > 5 минут).");
                    wrappedResolve(null);
                }, 300000);
            };

            this._pendingTasks.set(task.ui_msg_id, {
                chatId: task.chat_id,
                uiMsgId: task.ui_msg_id,
                resolve: wrappedResolve,
                resetTimeout
            });

            resetTimeout();
            this.sendRaw(task);
        });
    }
}
