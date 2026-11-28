export const WEBVIEW_STYLES = `
  * { box-sizing: border-box; }
  html, body { height: 100%; width: 100%; margin: 0; padding: 0; overflow: hidden; background: var(--vscode-sideBar-background); color: var(--vscode-foreground); font-family: var(--vscode-font-family); }
  .app-layout { position: relative; display: flex; flex-direction: column; height: 100%; padding: 8px 10px; }

  .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid var(--vscode-panel-border, #2b313a); padding-bottom: 6px; margin-bottom: 8px; flex-shrink: 0; gap: 6px; }
  .header-left { position: relative; flex: 1; min-width: 0; }
  .header-actions { display: flex; gap: 4px; align-items: center; flex-shrink: 0; }
  button { background: var(--vscode-button-secondaryBackground, #21262d); color: var(--vscode-button-secondaryForeground, #c9d1d9); border: 1px solid var(--vscode-panel-border, #30363d); padding: 4px 8px; cursor: pointer; border-radius: 3px; font-size: 12px; }
  button:hover { background: var(--vscode-button-secondaryHoverBackground, #30363d); color: #ffffff; }
  #send-btn { background: var(--vscode-button-background, #007acc); color: var(--vscode-button-foreground, #ffffff); border-color: transparent; }
  #send-btn:hover { background: var(--vscode-button-hoverBackground, #0062a3); }

  .chat-picker-btn { width: 100%; display: flex; align-items: center; gap: 6px; text-align: left; background: var(--vscode-input-background, #0d1117); border: 1px solid var(--vscode-input-border, #30363d); padding: 4px 8px; border-radius: 4px; min-width: 0; }
  .chat-picker-btn:hover { border-color: #58a6ff; background: var(--vscode-input-background, #131720); }
  #picker-title { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; color: var(--vscode-foreground); }
  .bg-badge { font-size: 10px; padding: 1px 5px; border-radius: 3px; background: rgba(55, 148, 255, 0.16); color: #79c0ff; border: 1px solid rgba(55, 148, 255, 0.35); flex-shrink: 0; }
  .chevron { color: #8b949e; font-size: 10px; flex-shrink: 0; }

  .chat-drawer { position: absolute; top: 42px; left: 10px; right: 10px; max-height: 62vh; background: #14171f; border: 1px solid #30363d; border-radius: 6px; box-shadow: 0 10px 28px rgba(0, 0, 0, 0.55); z-index: 100; display: none; flex-direction: column; overflow: hidden; }
  .chat-drawer.open { display: flex; }
  .drawer-search-wrap { padding: 6px; border-bottom: 1px solid #262b36; }
  .drawer-search { width: 100%; background: #0d1015; color: #e1e4e8; border: 1px solid #2b313a; border-radius: 3px; padding: 4px 7px; font-size: 12px; outline: none; }
  .drawer-search:focus { border-color: #007acc; }
  .drawer-list { overflow-y: auto; max-height: calc(62vh - 40px); padding: 4px; display: flex; flex-direction: column; gap: 2px; }
  .drawer-empty { padding: 12px; text-align: center; font-size: 12px; color: #6e7681; }
  .drawer-item { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-radius: 4px; cursor: pointer; border: 1px solid transparent; }
  .drawer-item:hover { background: rgba(255, 255, 255, 0.05); }
  .drawer-item.active { background: rgba(0, 122, 204, 0.16); border-color: rgba(0, 122, 204, 0.4); }
  .drawer-item-body { flex: 1; min-width: 0; }
  .drawer-title { font-size: 12px; color: #e6edf3; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .drawer-meta { font-size: 10px; color: #8b949e; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-top: 1px; }
  .drawer-del-btn { background: transparent; border: none; color: #6e7681; font-size: 13px; line-height: 1; padding: 2px 5px; border-radius: 3px; opacity: 0.5; flex-shrink: 0; }
  .drawer-item:hover .drawer-del-btn { opacity: 1; }
  .drawer-del-btn:hover { background: rgba(248, 81, 73, 0.18); color: #f85149; }

  #sync-btn { font-weight: 500; transition: all 0.2s; }
  #sync-btn.foreign { background: rgba(210, 153, 34, 0.15); border-color: #9e6a03; color: #e3b341; }
  #sync-btn.synced { background: rgba(46, 160, 67, 0.2); border-color: #2ea043; color: #7ee787; }

  #chat-container { flex: 1; overflow-y: auto; overflow-x: hidden; display: flex; flex-direction: column; gap: 8px; padding-right: 4px; user-select: text !important; -webkit-user-select: text !important; }

  .msg-wrapper { display: flex; flex-direction: column; max-width: 92%; }
  .msg-wrapper.user { align-self: flex-end; }
  .msg-wrapper.agent { align-self: flex-start; width: 100%; max-width: 98%; }

  .msg { padding: 9px 12px; border-radius: 5px; font-size: 13px; line-height: 1.5; word-break: break-word; user-select: text !important; -webkit-user-select: text !important; cursor: text; }
  .user .msg { background: #1c2d42; color: #f0f6fc; border: 1px solid #2b4564; }
  .agent .msg { background: #161920; color: #e1e4e8; border: 1px solid #262b36; }
  .msg p:first-child { margin-top: 0; }
  .msg p:last-child { margin-bottom: 0; }
  .msg img { max-width: 100%; max-height: 280px; border-radius: 4px; margin-top: 6px; border: 1px solid rgba(255,255,255,0.1); display: block; }
  .file-link-badge a { color: #58a6ff; text-decoration: underline; }

  .msg-wrapper.activity { align-self: flex-start; width: 100%; max-width: 98%; margin: 0; }
  .msg-wrapper.activity .msg { background: transparent; padding: 0; border: none; box-shadow: none; }

  .status-dot { width: 6px; height: 6px; border-radius: 50%; display: inline-block; flex-shrink: 0; }
  .dot-ok { background: #3fb950; }
  .dot-err { background: #f85149; }
  .dot-warn { background: #d29922; }
  .dot-neutral { background: #6e7681; }
  .dot-running { background: #3794ff; animation: pulseDot 1.1s infinite ease-in-out; }
  @keyframes pulseDot {
    0%, 100% { opacity: 1; transform: scale(1); }
    50% { opacity: 0.35; transform: scale(0.8); }
  }

  .action-chip { display: inline-flex; align-items: center; gap: 7px; background: rgba(255, 255, 255, 0.025); border: 1px solid var(--vscode-panel-border, #262b36); padding: 4px 9px; border-radius: 4px; font-size: 11px; color: #9da5b4; align-self: flex-start; word-break: break-word; }
  .action-details { background: rgba(255, 255, 255, 0.025); border: 1px solid var(--vscode-panel-border, #262b36); border-radius: 4px; padding: 4px 9px; font-size: 11px; color: #9da5b4; width: 100%; }
  .action-details summary { display: flex; align-items: center; gap: 7px; cursor: pointer; user-select: none; outline: none; list-style: none; }
  .action-details summary::-webkit-details-marker { display: none; }
  .action-details summary::before { content: '▸'; font-size: 10px; color: #6e7681; transition: transform 0.15s; }
  .action-details[open] summary::before { transform: rotate(90deg); }
  .action-details summary:hover .action-title { color: #e6edf3; }
  .action-title { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--vscode-editor-font-family, monospace); }
  .action-meta { color: #6e7681; font-size: 10px; flex-shrink: 0; }
  .action-details pre { max-height: 240px; overflow: auto; margin: 6px 0 2px 0; padding: 7px; background: #0d1015; border: 1px solid #1f242d; border-radius: 3px; color: #c9d1d9; font-size: 11px; line-height: 1.45; white-space: pre-wrap; word-break: break-word; }

  .ask-box { background: rgba(55, 148, 255, 0.08); border: 1px solid #2b4f78; border-radius: 5px; padding: 8px 10px; margin: 8px 0; }
  .ask-question { font-weight: 600; margin-bottom: 8px; color: #79c0ff; font-size: 12px; }
  .ask-options { display: flex; flex-wrap: wrap; gap: 6px; }
  .ask-btn { background: #21262d; border: 1px solid #30363d; color: #c9d1d9; padding: 4px 10px; border-radius: 3px; font-size: 12px; cursor: pointer; }
  .ask-btn:hover { background: #007acc; color: #ffffff; border-color: #007acc; }

  .katex { font-size: 1.05em; color: #f0f6fc; }
  .katex-block { margin: 8px 0; overflow-x: auto; padding: 6px 0; text-align: center; background: rgba(0,0,0,0.2); border-radius: 4px; }

  .code-block { margin: 8px 0; border-radius: 4px; overflow: hidden; background: #0d1015; border: 1px solid #262b36; }
  .code-header { display: flex; justify-content: space-between; align-items: center; background: #151921; padding: 4px 8px; font-size: 11px; color: #8b949e; border-bottom: 1px solid #262b36; }
  .code-actions { display: flex; gap: 6px; }
  .code-btn { background: transparent; border: 1px solid #30363d; color: #9da5b4; font-size: 11px; cursor: pointer; padding: 1px 6px; border-radius: 3px; }
  .code-btn:hover { background: #21262d; color: #fff; }
  .code-block pre { margin: 0; padding: 10px; overflow-x: auto; font-family: var(--vscode-editor-font-family, Consolas, monospace); font-size: 12px; line-height: 1.5; color: #e6edf3; }

  .hljs-keyword, .hljs-selector-tag { color: #ff7b72; font-weight: bold; }
  .hljs-string, .hljs-attribute { color: #a5d6ff; }
  .hljs-number, .hljs-literal { color: #79c0ff; }
  .hljs-comment { color: #8b949e; font-style: italic; }
  .hljs-title, .hljs-function { color: #d2a8ff; }
  .hljs-params { color: #ffa657; }
  .hljs-type, .hljs-class { color: #7ee787; }

  .msg-footer { display: flex; justify-content: flex-end; margin-top: 2px; }
  .copy-btn { background: transparent; border: none; color: #6e7681; font-size: 11px; cursor: pointer; padding: 2px 4px; }
  .copy-btn:hover { background: transparent; color: #c9d1d9; }

  .status-wrapper { display: flex; align-items: center; gap: 7px; font-size: 11px; color: #8b949e; margin-top: 4px; min-height: 20px; flex-shrink: 0; }
  #timer-badge { display: none; align-items: center; gap: 5px; color: #58a6ff; font-weight: 600; font-variant-numeric: tabular-nums; }

  #attachments-bar { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 4px; max-height: 60px; overflow-y: auto; }
  .attachment-chip { display: flex; align-items: center; gap: 5px; background: #1c2128; border: 1px solid #30363d; color: #c9d1d9; padding: 2px 7px; border-radius: 3px; font-size: 11px; }
  .attachment-chip img { max-height: 20px; border-radius: 2px; }
  .attachment-chip .remove-btn { cursor: pointer; font-weight: bold; margin-left: 2px; color: #8b949e; }
  .attachment-chip .remove-btn:hover { color: #f85149; }

  .input-area { display: flex; flex-direction: column; gap: 6px; margin-top: 4px; flex-shrink: 0; border: 1px dashed transparent; border-radius: 4px; transition: border-color 0.2s; }
  .input-area.dragover { border-color: #007acc; }

  textarea { background: var(--vscode-input-background, #0d1117); color: var(--vscode-input-foreground, #c9d1d9); border: 1px solid var(--vscode-input-border, #30363d); resize: vertical; min-height: 60px; max-height: 250px; height: 75px; padding: 7px; font-family: inherit; font-size: 13px; border-radius: 4px; }
  textarea:focus { outline: 1px solid #007acc; border-color: #007acc; }
  textarea:disabled { opacity: 0.6; cursor: not-allowed; }

  .btn-row { display: flex; gap: 6px; justify-content: flex-end; }
  #cancel-btn { background: rgba(218, 54, 51, 0.2); color: #f85149; font-weight: 600; border: 1px solid #da3633; }
  #cancel-btn:hover { background: #da3633; color: #fff; }

  .fm-overlay { position: absolute; inset: 0; background: rgba(10, 12, 16, 0.88); z-index: 200; display: none; flex-direction: column; padding: 10px; }
  .fm-overlay.open { display: flex; }
  .fm-panel { flex: 1; display: flex; flex-direction: column; background: #14171f; border: 1px solid #30363d; border-radius: 6px; overflow: hidden; }
  .fm-header { display: flex; justify-content: space-between; align-items: center; padding: 8px 10px; border-bottom: 1px solid #262b36; background: #181c26; }
  .fm-title { font-size: 12px; font-weight: 600; color: #e6edf3; }
  .fm-close-btn { background: transparent; border: none; color: #8b949e; font-size: 16px; line-height: 1; padding: 2px 6px; }
  .fm-close-btn:hover { color: #ffffff; background: rgba(255,255,255,0.08); }
  .fm-tabs { display: flex; border-bottom: 1px solid #262b36; background: #11141b; }
  .fm-tab { flex: 1; background: transparent; border: none; border-bottom: 2px solid transparent; border-radius: 0; padding: 7px 10px; font-size: 12px; color: #8b949e; }
  .fm-tab.active { color: #e6edf3; border-bottom-color: #007acc; background: rgba(0, 122, 204, 0.08); }
  .fm-toolbar { display: flex; justify-content: space-between; align-items: center; gap: 6px; padding: 7px 10px; border-bottom: 1px solid #262b36; }
  .fm-toolbar-actions { display: flex; gap: 5px; }
  .fm-env-id { font-size: 10px; color: #6e7681; font-family: monospace; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .fm-list { flex: 1; overflow-y: auto; padding: 6px; display: flex; flex-direction: column; gap: 4px; }
  .fm-empty { padding: 18px; text-align: center; font-size: 12px; color: #6e7681; }
  .fm-row { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border: 1px solid #232834; border-radius: 4px; background: rgba(255, 255, 255, 0.02); }
  .fm-row:hover { border-color: #353c4d; background: rgba(255, 255, 255, 0.04); }
  .fm-file-info { flex: 1; min-width: 0; }
  .fm-file-path { font-size: 12px; color: #e6edf3; font-family: var(--vscode-editor-font-family, monospace); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .fm-file-meta { font-size: 10px; color: #8b949e; margin-top: 1px; }
  .fm-row-actions { display: flex; gap: 4px; flex-shrink: 0; }
  .fm-btn-sm { font-size: 11px; padding: 2px 7px; }
  .fm-btn-danger:hover { background: rgba(248, 81, 73, 0.2); border-color: #f85149; color: #f85149; }
  .fm-status { padding: 5px 10px; border-top: 1px solid #262b36; font-size: 11px; color: #8b949e; min-height: 24px; }
  .fm-row.unsynced { border-color: rgba(210, 153, 34, 0.45); background: rgba(210, 153, 34, 0.06); }
  .fm-file-title-row { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .fm-badge { font-size: 10px; padding: 1px 5px; border-radius: 3px; border: 1px solid #30363d; color: #8b949e; }
  .fm-badge-warn { border-color: rgba(210, 153, 34, 0.5); color: #e3b341; background: rgba(210, 153, 34, 0.12); }
  .fm-badge-ok { border-color: rgba(63, 185, 80, 0.4); color: #7ee787; background: rgba(63, 185, 80, 0.1); }
  .streaming-msg { white-space: pre-wrap; }
`;
