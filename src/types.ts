import { ChildProcess } from 'child_process';

export const SERVER_URL = "wss://friday-assistant.ru/ws";
export const UPLOAD_URL = "https://friday-assistant.ru/api/upload";
export const DAEMON_PORT = 48922;
export const DAEMON_VERSION = 5;

export interface SyncedFileMeta {
    url: string;
    size?: number | null;
    sha256?: string | null;
}

export const IGNORE_DIRS = new Set([
    ".git", "build", ".gradle", "__pycache__", "venv", ".idea", "node_modules", "out", "dist"
]);

export interface UserAccount {
    user_token: string;
    username: string;
}

export interface AttachmentPayload {
    type: 'screenshot' | 'file';
    name: string;
    fsPath?: string;
    size?: number;
    base64?: string;
    dataUrl?: string;
}

export interface ActiveActionSnapshot {
    actionId: string;
    status: 'ok' | 'err' | 'warn' | 'running';
    title: string;
    meta: string;
    details: string;
}

export interface ChatState {
    isBusy: boolean;
    isCancelled: boolean;
    startedAt: number | null;
    statusText: string;
    streamingText?: string;
    unreadResult: boolean;
    hasError: boolean;
    activeAction: ActiveActionSnapshot | null;
    runningProc?: ChildProcess;
}

export interface ChatStatusSnapshot {
    isBusy: boolean;
    startedAt: number | null;
    statusText: string;
    unreadResult: boolean;
    hasError: boolean;
}
