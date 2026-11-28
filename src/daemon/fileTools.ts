import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { IGNORE_DIRS, SyncedFileMeta, UPLOAD_URL } from '../types';
import { formatBytes } from '../utils/markdown';
import { UpstreamWsClient } from './wsClient';

export function scanTree(rootDir: string): string {
    if (!rootDir || rootDir === "." || !fs.existsSync(rootDir)) {
        return "Папка проекта не открыта в VS Code";
    }
    const treeLines: string[] = [];
    const walk = (dir: string, level: number) => {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        const indent = ' '.repeat(4 * level);
        for (const entry of entries) {
            if (IGNORE_DIRS.has(entry.name)) { continue; }
            if (entry.isDirectory()) {
                treeLines.push(`${indent}${entry.name}/`);
                walk(path.join(dir, entry.name), level + 1);
            } else {
                treeLines.push(`${indent}${entry.name}`);
            }
        }
    };
    try { walk(rootDir, 0); } catch { return "Ошибка сканирования папки"; }
    return treeLines.join("\n");
}

export async function uploadToStorage(
    chatId: string,
    filename: string,
    dataOrPath: Buffer | string,
    fileSize: number | undefined,
    onError: (msg: string) => void
): Promise<string | null> {
    try {
        const b64Name = Buffer.from(filename, 'utf-8').toString('base64');
        let body: any = dataOrPath;
        let contentLength = fileSize;

        if (typeof dataOrPath === 'string') {
            contentLength = contentLength ?? fs.statSync(dataOrPath).size;
            body = fs.createReadStream(dataOrPath);
        } else {
            contentLength = contentLength ?? dataOrPath.length;
        }

        const resp = await fetch(UPLOAD_URL, {
            method: "POST",
            headers: {
                "Content-Type": "application/octet-stream",
                "Content-Length": String(contentLength),
                "X-Filename": encodeURIComponent(filename),
                "X-Filename-B64": b64Name,
                "X-Chat-Uid": chatId
            },
            body: body,
            duplex: 'half'
        } as any);

        if (!resp.ok) {
            const errTxt = await resp.text();
            throw new Error(`HTTP ${resp.status}: ${errTxt.slice(0, 150)}`);
        }
        const json: any = await resp.json();
        return json?.url || null;
    } catch (e: any) {
        onError(`Ошибка загрузки ${filename}: ${e.message}`);
        return null;
    }
}

export function isLocalFileDifferent(targetDir: string, relPath: string, meta: SyncedFileMeta): boolean {
    if (!targetDir || targetDir === ".") return true;
    const normRel = relPath.replace(/\\/g, '/').replace(/^\.\//, '');
    const fullPath = path.join(targetDir, normRel);
    if (!fs.existsSync(fullPath)) return true;

    try {
        const st = fs.statSync(fullPath);
        if (!st.isFile()) return true;
        if (typeof meta.size === 'number' && st.size !== meta.size) {
            return true;
        }
        if (meta.sha256 && st.size <= 50 * 1024 * 1024) {
            const localHash = crypto.createHash('sha256').update(fs.readFileSync(fullPath)).digest('hex');
            return localHash !== meta.sha256;
        }
        return false;
    } catch {
        return true;
    }
}

export interface UnsyncedInfo {
    chatId: string;
    unsyncedCount: number;
    tooltip: string;
}

export function computeUnsyncedInfo(
    chatId: string,
    targetDir: string,
    allFiles: Record<string, SyncedFileMeta>
): UnsyncedInfo {
    const entries = Object.entries(allFiles);
    if (entries.length === 0) {
        return { chatId, unsyncedCount: 0, tooltip: "" };
    }

    if (!targetDir) {
        return {
            chatId,
            unsyncedCount: entries.length,
            tooltip: "Откройте папку проекта в VS Code для синхронизации"
        };
    }

    let unsyncedCount = 0;
    for (const [relPath, meta] of entries) {
        if (isLocalFileDifferent(targetDir, relPath, meta)) {
            unsyncedCount++;
        }
    }

    return {
        chatId,
        unsyncedCount,
        tooltip: "Синхронизировать отличающиеся или недостающие файлы в текущую папку"
    };
}

export async function syncFilesToDir(params: {
    chatId: string;
    targetDir: string;
    isAuto: boolean;
    onlyPaths?: string[];
    chatFilesMap: Map<string, Record<string, SyncedFileMeta>>;
    upstream: UpstreamWsClient;
    onStatus: (chatId: string, status: string) => void;
    onAction: (chatId: string, status: 'ok' | 'err' | 'warn', title: string, meta?: string, details?: string, persist?: boolean) => void;
    onUnsyncedRefresh: (chatId: string) => void;
}): Promise<number> {
    const { chatId, targetDir, isAuto, onlyPaths, chatFilesMap, upstream, onStatus, onAction, onUnsyncedRefresh } = params;
    if (!targetDir || targetDir === ".") return 0;

    const allFiles = chatFilesMap.get(chatId) || {};
    const onlySet = onlyPaths ? new Set(onlyPaths.map(p => p.replace(/\\/g, '/').replace(/^\.\//, ''))) : null;

    const filesToSync = Object.entries(allFiles).filter(([relPath, meta]) => {
        const normRel = relPath.replace(/\\/g, '/').replace(/^\.\//, '');
        if (onlySet && !onlySet.has(normRel)) return false;
        return isAuto ? true : isLocalFileDifferent(targetDir, normRel, meta);
    });

    if (filesToSync.length === 0) {
        onUnsyncedRefresh(chatId);
        return 0;
    }

    const wsName = path.basename(targetDir);
    onStatus(chatId, `${isAuto ? 'Автосинхронизация' : 'Синхронизация'} (${filesToSync.length}) в '${wsName}'...`);

    let syncedNow = 0;
    for (const [relPath, meta] of filesToSync) {
        const normRel = relPath.replace(/\\/g, '/').replace(/^\.\//, '');
        try {
            onStatus(chatId, `Скачивание: ${normRel}...`);
            const fileResp = await fetch(meta.url);

            if (fileResp.status === 404) {
                const chatMap = chatFilesMap.get(chatId);
                if (chatMap) {
                    delete chatMap[relPath];
                    delete chatMap[normRel];
                }
                upstream.sendRaw({ type: "delete_synced_file", chat_uid: chatId, file_path: normRel });
                onAction(chatId, 'warn', `Файл отсутствует на сервере (404), очищен из списка: ${normRel}`, '', '', true);
                continue;
            }

            if (!fileResp.ok) throw new Error(`HTTP ${fileResp.status}`);
            const buf = Buffer.from(await fileResp.arrayBuffer());
            const fullPath = path.join(targetDir, normRel);
            fs.mkdirSync(path.dirname(fullPath), { recursive: true });
            fs.writeFileSync(fullPath, buf);

            meta.size = buf.length;
            meta.sha256 = buf.length <= 50 * 1024 * 1024
                ? crypto.createHash('sha256').update(buf).digest('hex')
                : null;
            syncedNow++;

            const label = isAuto
                ? `Автосинхронизация (${wsName}): ${normRel}`
                : `Синхронизация (${wsName}): ${normRel}`;
            onAction(chatId, 'ok', label, formatBytes(buf.length), '', true);
        } catch (err: any) {
            const errLabel = `Ошибка синхронизации (${normRel}): ${err.message}`;
            onStatus(chatId, errLabel);
            onAction(chatId, 'err', errLabel, '', '', true);
        }
    }

    onStatus(chatId, isAuto ? "Автосинхронизация завершена" : "Синхронизация завершена");
    onUnsyncedRefresh(chatId);
    return syncedNow;
}

export async function downloadSingleFileToDir(
    targetDir: string,
    relPath: string,
    fileUrl: string
): Promise<{ size: number; sha256: string | null }> {
    const safeRel = path.normalize(relPath).replace(/^(\.\.[\/\\])+/, '').replace(/\\/g, '/');
    const resolvedRoot = path.resolve(targetDir);
    const fullPath = path.resolve(resolvedRoot, safeRel);
    if (!fullPath.startsWith(resolvedRoot + path.sep) && fullPath !== resolvedRoot) {
        throw new Error("Некорректный путь файла");
    }

    const resp = await fetch(fileUrl);
    if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
    }
    const buf = Buffer.from(await resp.arrayBuffer());
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, buf);

    const sha256 = buf.length <= 50 * 1024 * 1024
        ? crypto.createHash('sha256').update(buf).digest('hex')
        : null;
    return { size: buf.length, sha256 };
}