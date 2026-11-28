import { WEBVIEW_STYLES } from './styles';
import { WEBVIEW_SCRIPT } from './clientScript';

export function getHtmlForWebview(): string {
    return `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.8/dist/katex.min.css">
<style>${WEBVIEW_STYLES}</style>
</head>
<body>
<div class="app-layout">
  <div class="header">
    <div class="header-left">
      <button id="chat-picker-btn" class="chat-picker-btn" title="Выбрать диалог">
        <span id="picker-status-dot" class="status-dot dot-neutral"></span>
        <span id="picker-title">Новый диалог</span>
        <span id="bg-count-badge" class="bg-badge" style="display:none;"></span>
        <span class="chevron">▾</span>
      </button>
    </div>
    <div class="header-actions">
      <button id="sync-btn" title="Синхронизировать новые файлы в проект" style="display:none;">Синхр.</button>
      <button id="files-btn" title="Файлы сервера и песочницы">Файлы</button>
      <button id="new-chat-btn">+ Чат</button>
      <button id="del-chat-btn">Удалить</button>
    </div>
  </div>

  <div id="chat-drawer" class="chat-drawer">
    <div class="drawer-search-wrap">
      <input id="drawer-search" class="drawer-search" type="text" placeholder="Поиск по диалогам...">
    </div>
    <div id="drawer-list" class="drawer-list"></div>
  </div>

  <div id="files-modal" class="fm-overlay">
    <div class="fm-panel">
      <div class="fm-header">
        <span class="fm-title">Файлы диалога</span>
        <button id="fm-close-btn" class="fm-close-btn" title="Закрыть">×</button>
      </div>
      <div class="fm-tabs">
        <button id="fm-tab-server" class="fm-tab active">Сервер (VPS)</button>
        <button id="fm-tab-sandbox" class="fm-tab">Песочница (Agent)</button>
      </div>
      <div class="fm-toolbar">
        <span id="fm-env-label" class="fm-env-id"></span>
        <div class="fm-toolbar-actions">
          <button id="fm-upload-btn" class="fm-btn-sm">Загрузить</button>
          <button id="fm-refresh-btn" class="fm-btn-sm">Обновить</button>
        </div>
      </div>
      <div id="fm-list" class="fm-list"></div>
      <div id="fm-status" class="fm-status"></div>
    </div>
  </div>

  <div id="chat-container"></div>

  <div class="status-wrapper">
    <span id="timer-badge"><span class="status-dot dot-running"></span><span id="timer-text">0:00</span></span>
    <span id="status-bar" style="white-space:nowrap; overflow:hidden; text-overflow:ellipsis;"></span>
  </div>

  <div class="input-area" id="input-area-box">
    <div id="attachments-bar"></div>
    <textarea id="prompt-input" placeholder="Задача или вопрос... (Enter отправка, Shift+Enter перенос, Ctrl+V вставка изображений)"></textarea>
    <div class="btn-row">
      <button id="attach-file-btn">Прикрепить</button>
      <button id="cancel-btn" style="display:none;">Остановить</button>
      <button id="send-btn">Отправить</button>
    </div>
  </div>
</div>
<script>${WEBVIEW_SCRIPT}</script>
</body>
</html>`;
}
