export const WEBVIEW_SCRIPT = String.raw`
  const vscode = acquireVsCodeApi();
  let currentChats = [];
  let chatStatuses = {};
  let activeChatUid = null;
  let currentAttachments = [];
  let timerInterval = null;
  let activeStartedAt = null;
  let isReadingFiles = false;

  let streamPendingText = null;
  let streamFlushTimer = null;

  function updateStreamingBubble(fullText) {
    streamPendingText = fullText;
    if (streamFlushTimer) return;
    streamFlushTimer = setTimeout(() => {
      streamFlushTimer = null;
      if (streamPendingText === null) return;
      const container = document.getElementById('chat-container');
      let wrapper = document.getElementById('streaming-agent-msg');
      if (!wrapper) {
        wrapper = document.createElement('div');
        wrapper.id = 'streaming-agent-msg';
        wrapper.className = 'msg-wrapper agent';
        const div = document.createElement('div');
        div.className = 'msg streaming-msg';
        wrapper.appendChild(div);
        container.appendChild(wrapper);
      }
      const msgDiv = wrapper.querySelector('.msg');
      if (msgDiv) msgDiv.textContent = streamPendingText;
      container.scrollTop = container.scrollHeight;
    }, 60);
  }

  function clearStreamingBubble() {
    if (streamFlushTimer) {
      clearTimeout(streamFlushTimer);
      streamFlushTimer = null;
    }
    streamPendingText = null;
    const el = document.getElementById('streaming-agent-msg');
    if (el) el.remove();
  }

  function formatElapsed(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return m + ':' + (s < 10 ? '0' : '') + s;
  }

  function startTimer(startedAtMs) {
    activeStartedAt = startedAtMs || Date.now();
    const badge = document.getElementById('timer-badge');
    const timerText = document.getElementById('timer-text');
    badge.style.display = 'inline-flex';

    const updateClock = () => {
      const elapsed = Math.max(0, Math.floor((Date.now() - activeStartedAt) / 1000));
      timerText.textContent = formatElapsed(elapsed);
    };
    updateClock();

    document.getElementById('prompt-input').disabled = true;
    document.getElementById('send-btn').style.display = 'none';
    const cancelBtn = document.getElementById('cancel-btn');
    cancelBtn.style.display = 'inline-block';
    cancelBtn.disabled = false;
    cancelBtn.textContent = 'Остановить';

    if (timerInterval) clearInterval(timerInterval);
    timerInterval = setInterval(updateClock, 1000);
  }

  function stopTimer(focusInput = true) {
    if (timerInterval) clearInterval(timerInterval);
    timerInterval = null;
    activeStartedAt = null;
    document.getElementById('timer-badge').style.display = 'none';
    const cancelBtn = document.getElementById('cancel-btn');
    cancelBtn.style.display = 'none';
    cancelBtn.disabled = false;
    cancelBtn.textContent = 'Остановить';
    document.getElementById('send-btn').style.display = 'inline-block';

    const input = document.getElementById('prompt-input');
    input.disabled = false;
    if (focusInput) input.focus();
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function getStatusDotClass(chatUid) {
    const st = chatStatuses[chatUid];
    if (!st) return 'dot-neutral';
    if (st.isBusy) return 'dot-running';
    if (st.unreadResult) return 'dot-ok';
    if (st.hasError) return 'dot-err';
    return 'dot-neutral';
  }

  function renderChatList() {
    const activeChat = currentChats.find(c => c.chat_uid === activeChatUid);
    const pickerTitle = document.getElementById('picker-title');
    pickerTitle.textContent = activeChat ? (activeChat.title || 'Новый диалог') : 'Новый диалог';

    const pickerDot = document.getElementById('picker-status-dot');
    pickerDot.className = 'status-dot ' + getStatusDotClass(activeChatUid);

    let bgRunning = 0;
    let bgUnread = 0;
    for (const [cid, st] of Object.entries(chatStatuses)) {
      if (cid === activeChatUid) continue;
      if (st.isBusy) bgRunning++;
      else if (st.unreadResult) bgUnread++;
    }

    const bgBadge = document.getElementById('bg-count-badge');
    if (bgRunning > 0) {
      bgBadge.style.display = 'inline-block';
      bgBadge.textContent = bgRunning + ' в работе';
    } else if (bgUnread > 0) {
      bgBadge.style.display = 'inline-block';
      bgBadge.textContent = bgUnread + ' готово';
    } else {
      bgBadge.style.display = 'none';
    }

    const drawerList = document.getElementById('drawer-list');
    const query = (document.getElementById('drawer-search').value || '').trim().toLowerCase();
    drawerList.innerHTML = '';

    const filtered = currentChats.filter(c => {
      if (!query) return true;
      return (c.title || '').toLowerCase().includes(query);
    });

    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'drawer-empty';
      empty.textContent = 'Диалоги не найдены';
      drawerList.appendChild(empty);
      return;
    }

    filtered.forEach(c => {
      const item = document.createElement('div');
      item.className = 'drawer-item' + (c.chat_uid === activeChatUid ? ' active' : '');

      const dot = document.createElement('span');
      dot.className = 'status-dot ' + getStatusDotClass(c.chat_uid);

      const body = document.createElement('div');
      body.className = 'drawer-item-body';

      const title = document.createElement('div');
      title.className = 'drawer-title';
      title.textContent = c.title || 'Новый диалог';

      const st = chatStatuses[c.chat_uid];
      const metaParts = [];
      if (st?.activeWorkspace) metaParts.push(st.activeWorkspace);
      if (st?.isBusy) metaParts.push('выполняется');
      else if (st?.unreadResult) metaParts.push('новый ответ');
      else if (st?.hasError) metaParts.push('ошибка');

      const meta = document.createElement('div');
      meta.className = 'drawer-meta';
      meta.textContent = metaParts.join(' · ') || 'готов';

      body.appendChild(title);
      body.appendChild(meta);

      const delBtn = document.createElement('button');
      delBtn.className = 'drawer-del-btn';
      delBtn.title = 'Удалить диалог';
      delBtn.textContent = '×';
      delBtn.onclick = (e) => {
        e.stopPropagation();
        vscode.postMessage({ type: 'delete_chat', chat_uid: c.chat_uid });
      };

      item.appendChild(dot);
      item.appendChild(body);
      item.appendChild(delBtn);

      item.onclick = () => selectChat(c.chat_uid);
      drawerList.appendChild(item);
    });
  }

  function closeDrawer() {
    document.getElementById('chat-drawer').classList.remove('open');
  }

  function toggleDrawer() {
    const drawer = document.getElementById('chat-drawer');
    const isOpen = drawer.classList.toggle('open');
    if (isOpen) {
      renderChatList();
      setTimeout(() => document.getElementById('drawer-search').focus(), 20);
    }
  }

  function notifyActiveChat() {
    vscode.postMessage({ type: 'active_chat_changed', chatId: activeChatUid });
  }

  function selectChat(chatUid) {
    closeDrawer();
    if (!chatUid || chatUid === activeChatUid) return;
    activeChatUid = chatUid;
    notifyActiveChat();
    document.getElementById('sync-btn').style.display = 'none';
    document.getElementById('chat-container').innerHTML = '';
    document.getElementById('status-bar').textContent = 'Загрузка диалога...';
    stopTimer(false);
    renderChatList();
    vscode.postMessage({ type: 'get_chat_history', chat_uid: activeChatUid });
  }

  document.getElementById('chat-picker-btn').onclick = (e) => {
    e.stopPropagation();
    toggleDrawer();
  };

  document.getElementById('drawer-search').oninput = () => renderChatList();

  document.addEventListener('click', (e) => {
    const drawer = document.getElementById('chat-drawer');
    const btn = document.getElementById('chat-picker-btn');
    if (drawer.classList.contains('open') && !drawer.contains(e.target) && !btn.contains(e.target)) {
      closeDrawer();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeDrawer();
  });

  function setSyncButtonState(unsyncedCount, tooltip) {
    const syncBtn = document.getElementById('sync-btn');
    syncBtn.classList.remove('synced', 'foreign');
    if (tooltip) syncBtn.title = tooltip;
    if (unsyncedCount > 0) {
      syncBtn.style.display = 'inline-block';
      syncBtn.textContent = 'Синхр. (' + unsyncedCount + ')';
    } else {
      syncBtn.style.display = 'none';
    }
  }

  document.getElementById('sync-btn').onclick = () => {
    if (!activeChatUid) return;
    const syncBtn = document.getElementById('sync-btn');
    syncBtn.textContent = 'Скачивание...';
    vscode.postMessage({ type: 'manual_sync_files', chatId: activeChatUid });
  };

  document.getElementById('cancel-btn').onclick = () => {
    if (!activeChatUid) return;
    const cancelBtn = document.getElementById('cancel-btn');
    cancelBtn.disabled = true;
    cancelBtn.textContent = 'Остановка...';
    document.getElementById('status-bar').textContent = 'Отмена задачи...';
    vscode.postMessage({ type: 'cancel_task', chatId: activeChatUid });
    setTimeout(() => {
      if (document.getElementById('cancel-btn').style.display !== 'none') {
        stopTimer(true);
        document.getElementById('status-bar').textContent = 'Задача прервана';
      }
    }, 3000);
  };

  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && (e.key === 'c' || e.key === 'C')) {
      const sel = window.getSelection();
      if (sel && sel.toString().trim().length > 0) {
        e.stopPropagation();
        navigator.clipboard.writeText(sel.toString());
      }
    }
  }, true);

  document.addEventListener('paste', async (e) => {
    const items = (e.clipboardData || window.clipboardData)?.items;
    if (!items) return;

    const imageBlobs = [];
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.indexOf('image') !== -1) {
        const blob = items[i].getAsFile();
        if (blob) imageBlobs.push(blob);
      }
    }

    if (imageBlobs.length === 0) return;

    e.preventDefault();
    e.stopPropagation();

    isReadingFiles = true;
    document.getElementById('status-bar').textContent = 'Чтение изображений из буфера (' + imageBlobs.length + ')...';

    const timestamp = Date.now();
    const readPromises = imageBlobs.map((blob, idx) => {
      return new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = (event) => {
          const dataUrl = event.target.result;
          const base64 = dataUrl.split(',')[1];
          const rand = Math.random().toString(36).slice(2, 6);
          const name = 'screenshot_' + timestamp + '_' + (idx + 1) + '_' + rand + '.png';
          resolve({ type: 'screenshot', name, dataUrl, base64 });
        };
        reader.readAsDataURL(blob);
      });
    });

    try {
      const newPhotos = await Promise.all(readPromises);
      currentAttachments.push(...newPhotos);
      renderAttachments();
      document.getElementById('status-bar').textContent = 'Прикреплено изображений: ' + newPhotos.length;
      setTimeout(() => {
        if (!timerInterval) document.getElementById('status-bar').textContent = '';
      }, 2500);
    } finally {
      isReadingFiles = false;
    }
  });

  const dropBox = document.getElementById('input-area-box');
  ['dragenter', 'dragover'].forEach(evt => {
    dropBox.addEventListener(evt, (e) => {
      e.preventDefault();
      e.stopPropagation();
      dropBox.classList.add('dragover');
    }, false);
  });
  ['dragleave', 'drop'].forEach(evt => {
    dropBox.addEventListener(evt, (e) => {
      e.preventDefault();
      e.stopPropagation();
      dropBox.classList.remove('dragover');
    }, false);
  });
  dropBox.addEventListener('drop', async (e) => {
    const files = e.dataTransfer?.files;
    if (!files || files.length === 0) return;

    const imgFiles = Array.from(files).filter(f => f.type.startsWith('image/'));
    if (imgFiles.length === 0) return;

    isReadingFiles = true;
    document.getElementById('status-bar').textContent = 'Чтение файлов (' + imgFiles.length + ')...';
    const timestamp = Date.now();
    const readPromises = imgFiles.map((f, idx) => {
      return new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = (ev) => {
          const dataUrl = ev.target.result;
          const base64 = dataUrl.split(',')[1];
          const rand = Math.random().toString(36).slice(2, 6);
          const name = f.name || ('drop_' + timestamp + '_' + (idx + 1) + '_' + rand + '.png');
          resolve({ type: 'screenshot', name, dataUrl, base64 });
        };
        reader.readAsDataURL(f);
      });
    });

    try {
      const newLoaded = await Promise.all(readPromises);
      currentAttachments.push(...newLoaded);
      renderAttachments();
      document.getElementById('status-bar').textContent = 'Добавлено изображений: ' + newLoaded.length;
      setTimeout(() => {
        if (!timerInterval) document.getElementById('status-bar').textContent = '';
      }, 2500);
    } finally {
      isReadingFiles = false;
    }
  });

  function renderAttachments() {
    const bar = document.getElementById('attachments-bar');
    bar.innerHTML = '';
    currentAttachments.forEach((att, idx) => {
      const chip = document.createElement('div');
      chip.className = 'attachment-chip';
      if (att.type === 'screenshot' && att.dataUrl) {
        chip.innerHTML = '<img src="' + att.dataUrl + '"> <span>' + escapeHtml(att.name) + '</span>';
      } else {
        const sizeStr = att.size ? ' (' + Math.round(att.size / 1024) + ' КБ)' : '';
        chip.innerHTML = '<span>Файл: ' + escapeHtml(att.name) + sizeStr + '</span>';
      }
      const removeBtn = document.createElement('span');
      removeBtn.className = 'remove-btn';
      removeBtn.textContent = '×';
      removeBtn.onclick = () => {
        currentAttachments.splice(idx, 1);
        renderAttachments();
      };
      chip.appendChild(removeBtn);
      bar.appendChild(chip);
    });
  }

  document.getElementById('attach-file-btn').onclick = () => {
    vscode.postMessage({ type: 'select_file_dialog' });
  };

  function copyText(btn, text) {
    navigator.clipboard.writeText(text).then(() => {
      const old = btn.textContent;
      btn.textContent = 'Скопировано';
      setTimeout(() => { btn.textContent = old; }, 2000);
    });
  }

  function copyCodeSnippet(btn) {
    const raw = decodeURIComponent(btn.getAttribute('data-code') || '');
    navigator.clipboard.writeText(raw).then(() => {
      const old = btn.textContent;
      btn.textContent = 'Скопировано';
      setTimeout(() => { btn.textContent = old; }, 2000);
    });
  }

  function insertCodeSnippet(btn) {
    const raw = decodeURIComponent(btn.getAttribute('data-code') || '');
    vscode.postMessage({ type: 'insert_code', code: raw });
    const old = btn.textContent;
    btn.textContent = 'Вставлено';
    setTimeout(() => { btn.textContent = old; }, 2000);
  }

  function answerOption(btn) {
    const answer = decodeURIComponent(btn.getAttribute('data-answer') || '');
    document.getElementById('prompt-input').value = answer;
    send();
  }

  function appendMessageUI(role, content, isHtml = false, rawText = '', isActivity = false) {
    const container = document.getElementById('chat-container');
    const wrapper = document.createElement('div');
    if (isActivity) {
      wrapper.className = 'msg-wrapper activity';
    } else {
      wrapper.className = 'msg-wrapper ' + role;
    }

    const div = document.createElement('div');
    div.className = 'msg';
    if (isHtml) {
      div.innerHTML = content;
    } else {
      div.textContent = content;
    }
    wrapper.appendChild(div);

    if (role === 'agent' && !isActivity) {
      const footer = document.createElement('div');
      footer.className = 'msg-footer';
      const copyBtn = document.createElement('button');
      copyBtn.className = 'copy-btn';
      copyBtn.textContent = 'Копировать';
      const textToCopy = rawText || div.innerText;
      copyBtn.onclick = () => copyText(copyBtn, textToCopy);
      footer.appendChild(copyBtn);
      wrapper.appendChild(footer);
    }

    container.appendChild(wrapper);
    container.scrollTop = container.scrollHeight;
  }

  function upsertActionUI(msg) {
    const container = document.getElementById('chat-container');
    const dotClass = 'dot-' + (msg.status || 'ok');
    const metaHtml = msg.meta ? '<span class="action-meta">' + escapeHtml(msg.meta) + '</span>' : '';
    const hasDetails = Boolean(msg.details && msg.details.trim().length > 0) || msg.status === 'running';

    let wrapper = msg.actionId ? document.getElementById(msg.actionId) : null;
    if (!wrapper) {
      wrapper = document.createElement('div');
      wrapper.className = 'msg-wrapper activity';
      if (msg.actionId) wrapper.id = msg.actionId;
      container.appendChild(wrapper);
    }

    if (hasDetails) {
      const wasOpen = wrapper.querySelector('details')?.hasAttribute('open');
      const bodyHtml = msg.details ? '<pre><code>' + escapeHtml(msg.details) + '</code></pre>' : '<pre><code>Выполнение...</code></pre>';
      wrapper.innerHTML = '<details class="action-details"' + (wasOpen ? ' open' : '') + '><summary><span class="status-dot ' + dotClass + '"></span><span class="action-title">' + escapeHtml(msg.title) + '</span>' + metaHtml + '</summary>' + bodyHtml + '</details>';
    } else {
      wrapper.innerHTML = '<div class="action-chip"><span class="status-dot ' + dotClass + '"></span><span class="action-title">' + escapeHtml(msg.title) + '</span>' + metaHtml + '</div>';
    }

    container.scrollTop = container.scrollHeight;
  }

  function renderMessages(messages) {
    clearStreamingBubble();
    const container = document.getElementById('chat-container');
    container.innerHTML = '';
    messages.forEach(m => {
      appendMessageUI(m.role, m.html || m.text, !!m.html, m.rawText || m.text || '', !!m.isActivity);
    });
  }

  document.getElementById('new-chat-btn').onclick = () => {
    closeDrawer();
    const newUid = 'chat_' + Date.now();
    document.getElementById('sync-btn').style.display = 'none';
    stopTimer(true);
    document.getElementById('status-bar').textContent = '';
    clearStreamingBubble();
    vscode.postMessage({ type: 'create_chat', chat_uid: newUid, title: 'Новый диалог', manual: true });
  };

  document.getElementById('del-chat-btn').onclick = () => {
    closeDrawer();
    if (!activeChatUid) return;
    document.getElementById('sync-btn').style.display = 'none';
    vscode.postMessage({ type: 'delete_chat', chat_uid: activeChatUid });
  };

  function send() {
    if (isReadingFiles) {
      document.getElementById('status-bar').textContent = 'Подождите, изображения ещё загружаются...';
      return;
    }
    if (chatStatuses[activeChatUid]?.isBusy) {
      return;
    }
    const input = document.getElementById('prompt-input');
    const text = input.value.trim();
    if (!text && currentAttachments.length === 0) return;

    if (!activeChatUid) {
      activeChatUid = 'chat_' + Date.now();
      notifyActiveChat();
      currentChats.unshift({ chat_uid: activeChatUid, title: text.slice(0, 25) || 'Новый диалог' });
      renderChatList();
    }

    const payloadAttachments = [...currentAttachments];
    currentAttachments = [];

    let displayHtml = escapeHtml(text).replace(/\n/g, '<br>');
    if (payloadAttachments.length > 0) {
      const imgsHtml = payloadAttachments.map(a => {
        if (a.type === 'screenshot' && a.dataUrl) {
          return '<br><img src="' + a.dataUrl + '">';
        } else {
          return '<br><span>Файл: ' + escapeHtml(a.name) + '</span>';
        }
      }).join('');
      displayHtml += imgsHtml;
    }

    appendMessageUI('user', displayHtml, true);
    input.value = '';
    renderAttachments();

    startTimer(Date.now());
    clearStreamingBubble();

    vscode.postMessage({
      type: 'send_prompt',
      prompt: text || 'Посмотри прикрепленные вложения.',
      chatId: activeChatUid,
      attachments: payloadAttachments
    });
  }

  document.getElementById('send-btn').onclick = send;
  document.getElementById('prompt-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  });

  let fmTab = 'server';
  let fmServerFiles = [];
  let fmEnvFiles = [];
  let fmEnvHas = false;
  let fmEnvId = '';

  function formatFmSize(bytes) {
    if (!bytes) return '0 Б';
    if (bytes < 1024) return bytes + ' Б';
    if (bytes < 1024 * 1024) return Math.max(1, Math.round(bytes / 1024)) + ' КБ';
    return (bytes / (1024 * 1024)).toFixed(1) + ' МБ';
  }

  function refreshFilesTab() {
    if (!activeChatUid) return;
    document.getElementById('fm-status').textContent = 'Загрузка списка...';
    if (fmTab === 'server') {
      vscode.postMessage({ type: 'fm_list_server_files', chatId: activeChatUid });
    } else {
      vscode.postMessage({ type: 'fm_list_env_files', chatId: activeChatUid });
    }
  }

  function renderFilesModal() {
    document.getElementById('fm-tab-server').classList.toggle('active', fmTab === 'server');
    document.getElementById('fm-tab-sandbox').classList.toggle('active', fmTab === 'sandbox');
    const envLabel = document.getElementById('fm-env-label');
    const uploadBtn = document.getElementById('fm-upload-btn');

    if (fmTab === 'server') {
      envLabel.textContent = 'Хранилище VPS';
      uploadBtn.disabled = false;
      uploadBtn.textContent = 'Загрузить на сервер';
    } else {
      envLabel.textContent = fmEnvHas && fmEnvId ? ('Контейнер: ' + fmEnvId.slice(0, 12)) : 'Контейнер не создан';
      uploadBtn.disabled = !fmEnvHas;
      uploadBtn.textContent = 'Загрузить в песочницу';
    }

    const listEl = document.getElementById('fm-list');
    listEl.innerHTML = '';
    const items = fmTab === 'server' ? fmServerFiles : fmEnvFiles;

    if (fmTab === 'sandbox' && !fmEnvHas) {
      const empty = document.createElement('div');
      empty.className = 'fm-empty';
      empty.textContent = 'Песочница ещё не создана — отправьте сообщение агенту в этом чате.';
      listEl.appendChild(empty);
      return;
    }

    if (!items || items.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'fm-empty';
      empty.textContent = 'Файлов нет';
      listEl.appendChild(empty);
      return;
    }

    items.forEach(f => {
      const row = document.createElement('div');
      const isUnsynced = (fmTab === 'server' && (f.syncStatus === 'missing' || f.syncStatus === 'diff'));
      row.className = 'fm-row' + (isUnsynced ? ' unsynced' : '');

      const info = document.createElement('div');
      info.className = 'fm-file-info';

      const titleRow = document.createElement('div');
      titleRow.className = 'fm-file-title-row';

      if (fmTab === 'server') {
        const dot = document.createElement('span');
        const dotCls = f.syncStatus === 'synced' ? 'dot-ok' : (isUnsynced ? 'dot-warn' : 'dot-neutral');
        dot.className = 'status-dot ' + dotCls;
        titleRow.appendChild(dot);
      }

      const pEl = document.createElement('div');
      pEl.className = 'fm-file-path';
      pEl.title = f.path;
      pEl.textContent = f.path;
      titleRow.appendChild(pEl);

      const mEl = document.createElement('div');
      mEl.className = 'fm-file-meta';
      mEl.style.display = 'flex';
      mEl.style.alignItems = 'center';
      mEl.style.gap = '6px';

      const sizeSpan = document.createElement('span');
      sizeSpan.textContent = formatFmSize(f.size);
      mEl.appendChild(sizeSpan);

      if (fmTab === 'server' && f.syncStatus && f.syncStatus !== 'no_ws') {
        const badge = document.createElement('span');
        if (f.syncStatus === 'synced') {
          badge.className = 'fm-badge fm-badge-ok';
          badge.textContent = 'в проекте';
        } else if (f.syncStatus === 'diff') {
          badge.className = 'fm-badge fm-badge-warn';
          badge.textContent = 'отличается';
        } else if (f.syncStatus === 'missing') {
          badge.className = 'fm-badge fm-badge-warn';
          badge.textContent = 'нет в папке';
        }
        mEl.appendChild(badge);
      }

      info.appendChild(titleRow);
      info.appendChild(mEl);

      const acts = document.createElement('div');
      acts.className = 'fm-row-actions';

      const dlBtn = document.createElement('button');
      dlBtn.className = 'fm-btn-sm';
      dlBtn.textContent = 'В проект';
      dlBtn.onclick = () => {
        document.getElementById('fm-status').textContent = 'Скачивание ' + f.path + '...';
        if (fmTab === 'server') {
          vscode.postMessage({ type: 'fm_download_server_file', chatId: activeChatUid, relPath: f.path, url: f.url });
        } else {
          vscode.postMessage({ type: 'fm_download_env_file', chatId: activeChatUid, remotePath: f.path });
        }
      };
      acts.appendChild(dlBtn);

      if (fmTab === 'server') {
        const delBtn = document.createElement('button');
        delBtn.className = 'fm-btn-sm fm-btn-danger';
        delBtn.textContent = 'Удалить';
        delBtn.onclick = () => {
          document.getElementById('fm-status').textContent = 'Удаление ' + f.path + '...';
          vscode.postMessage({ type: 'fm_delete_server_file', chatId: activeChatUid, filePath: f.path });
        };
        acts.appendChild(delBtn);
      }

      row.appendChild(info);
      row.appendChild(acts);
      listEl.appendChild(row);
    });
  }

  document.getElementById('files-btn').onclick = () => {
    closeDrawer();
    document.getElementById('files-modal').classList.add('open');
    renderFilesModal();
    refreshFilesTab();
  };
  document.getElementById('fm-close-btn').onclick = () => {
    document.getElementById('files-modal').classList.remove('open');
  };
  document.getElementById('fm-tab-server').onclick = () => {
    fmTab = 'server';
    renderFilesModal();
    refreshFilesTab();
  };
  document.getElementById('fm-tab-sandbox').onclick = () => {
    fmTab = 'sandbox';
    renderFilesModal();
    refreshFilesTab();
  };
  document.getElementById('fm-refresh-btn').onclick = () => refreshFilesTab();
  document.getElementById('fm-upload-btn').onclick = () => {
    if (!activeChatUid) return;
    vscode.postMessage({ type: 'fm_pick_and_upload', chatId: activeChatUid, target: fmTab });
  };

  vscode.postMessage({ type: 'get_chats', silent: false });

  window.addEventListener('message', (event) => {
    const msg = event.data;

    if (msg.type === 'file_attached') {
      currentAttachments.push({
        type: 'file',
        name: msg.file.name,
        fsPath: msg.file.fsPath,
        size: msg.file.size
      });
      renderAttachments();
    }
    else if (msg.type === 'files_attached_batch') {
      currentAttachments.push(...msg.files);
      renderAttachments();
    }
    else if (msg.type === 'chat_statuses_update') {
      chatStatuses = msg.statuses || {};
      renderChatList();
    }
    else if (msg.type === 'antigravity_chats_list') {
      currentChats = msg.chats || [];
      if (currentChats.length === 0) {
        const initialUid = 'chat_' + Date.now();
        vscode.postMessage({ type: 'create_chat', chat_uid: initialUid, title: 'Новый диалог' });
        return;
      }
      if (!activeChatUid || !currentChats.find(c => c.chat_uid === activeChatUid)) {
        activeChatUid = currentChats[0].chat_uid;
        notifyActiveChat();
      }
      renderChatList();
      if (!msg.silent) {
        vscode.postMessage({ type: 'get_chat_history', chat_uid: activeChatUid });
      }
    }
    else if (msg.type === 'antigravity_chat_history') {
      if (msg.chat_uid === activeChatUid) {
        renderMessages(msg.messages || []);
        const cs = msg.chatState;
        if (cs && cs.activeAction) {
          upsertActionUI(cs.activeAction);
        }
        if (cs && cs.streamingText) {
          updateStreamingBubble(cs.streamingText);
        }
        if (cs && cs.isBusy) {
          startTimer(cs.startedAt);
          document.getElementById('status-bar').textContent = cs.statusText || 'Выполнение...';
        } else {
          stopTimer(false);
          document.getElementById('status-bar').textContent = '';
        }
      }
    }
    else if (msg.type === 'sync_button_update') {
      if (msg.chatId === activeChatUid) {
        setSyncButtonState(msg.unsyncedCount, msg.tooltip);
      }
    }
    else if (msg.type === 'sync_completed') {
      if (msg.chatId === activeChatUid) {
        const syncBtn = document.getElementById('sync-btn');
        syncBtn.classList.remove('foreign');
        syncBtn.classList.add('synced');
        syncBtn.textContent = 'Синхронизировано';
        setTimeout(() => {
          syncBtn.style.display = 'none';
          syncBtn.classList.remove('synced');
        }, 3000);
      }
    }
    else if (msg.type === 'antigravity_chat_created') {
      if (!currentChats.find(c => c.chat_uid === msg.chat.chat_uid)) {
        currentChats.unshift(msg.chat);
      }
      if (msg.isOriginClient !== false) {
        activeChatUid = msg.chat.chat_uid;
        notifyActiveChat();
        renderMessages([]);
        stopTimer(true);
        document.getElementById('status-bar').textContent = '';
        document.getElementById('sync-btn').style.display = 'none';
        clearStreamingBubble();
      }
      renderChatList();
    }
    else if (msg.type === 'antigravity_chat_deleted') {
      const wasActive = (msg.chat_uid === activeChatUid);
      currentChats = currentChats.filter(c => c.chat_uid !== msg.chat_uid);
      delete chatStatuses[msg.chat_uid];
      if (currentChats.length === 0) {
        activeChatUid = null;
        notifyActiveChat();
        clearStreamingBubble();
        vscode.postMessage({ type: 'get_chats', silent: false });
      } else if (wasActive) {
        activeChatUid = currentChats[0].chat_uid;
        notifyActiveChat();
        renderChatList();
        vscode.postMessage({ type: 'get_chat_history', chat_uid: activeChatUid });
      } else {
        renderChatList();
      }
    }
    else if (msg.type === 'status_update') {
      if (!msg.chatId || msg.chatId === activeChatUid) {
        document.getElementById('status-bar').textContent = msg.status || '';
      }
    }
    else if (msg.type === 'activity_upsert') {
      if (!msg.chatId || msg.chatId === activeChatUid) {
        upsertActionUI(msg);
      }
    }
    else if (msg.type === 'agent_chunk') {
      if (msg.chatId === activeChatUid) {
        updateStreamingBubble(msg.fullText || '');
      }
    }
    else if (msg.type === 'antigravity_cancelled') {
      if (!msg.chatId || msg.chatId === activeChatUid) {
        stopTimer(true);
        clearStreamingBubble();
        document.getElementById('status-bar').textContent = 'Задача прервана пользователем';
      }
    }
    else if (msg.type === 'agent_response_step') {
      if (msg.chatId === activeChatUid && msg.html) {
        appendMessageUI('agent', msg.html, true, msg.rawText);
      }
    }
    else if (msg.type === 'agent_response') {
      if (!msg.chatId || msg.chatId === activeChatUid) {
        stopTimer(true);
        clearStreamingBubble();
        document.getElementById('status-bar').textContent = '';
        if (msg.html) {
          appendMessageUI('agent', msg.html, true, msg.rawText);
        }
      }
      vscode.postMessage({ type: 'get_chats', silent: true });
    }
    else if (msg.type === 'antigravity_error') {
      if (!msg.chatId || msg.chatId === activeChatUid) {
        stopTimer(true);
        clearStreamingBubble();
        document.getElementById('status-bar').textContent = msg.error || 'Ошибка';
        appendMessageUI('agent', 'Ошибка выполнения задачи: ' + (msg.error || 'Сервер не ответил'));
      }
    }
    else if (msg.type === 'server_files_list' && msg.chat_uid === activeChatUid) {
      fmServerFiles = msg.files || [];
      document.getElementById('fm-status').textContent = 'Файлов на сервере: ' + fmServerFiles.length;
      if (fmTab === 'server') renderFilesModal();
    }
    else if (msg.type === 'server_file_deleted' && msg.chat_uid === activeChatUid) {
      document.getElementById('fm-status').textContent = 'Удалён: ' + msg.file_path;
      if (document.getElementById('files-modal').classList.contains('open') && fmTab === 'server') {
        refreshFilesTab();
      }
    }
    else if (msg.type === 'env_files_list' && msg.chat_uid === activeChatUid) {
      fmEnvHas = Boolean(msg.has_env);
      fmEnvId = msg.env_id || '';
      fmEnvFiles = msg.files || [];
      document.getElementById('fm-status').textContent = msg.error ? ('Ошибка: ' + msg.error) : ('Файлов в песочнице: ' + fmEnvFiles.length);
      if (fmTab === 'sandbox') renderFilesModal();
    }
    else if (msg.type === 'fm_action_done' && msg.chat_uid === activeChatUid) {
      document.getElementById('fm-status').textContent = msg.message || 'Готово';
      if (document.getElementById('files-modal').classList.contains('open')) {
        refreshFilesTab();
      }
    }
    else if (msg.type === 'fm_error' && (!msg.chat_uid || msg.chat_uid === activeChatUid)) {
      document.getElementById('fm-status').textContent = msg.error || 'Ошибка';
    }
  });
`;
