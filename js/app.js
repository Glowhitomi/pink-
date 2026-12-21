(function (global) {
  'use strict';

  var storage = global.PinkDesk.storage;
  var vault = global.PinkDesk.vault;
  var reminders = global.PinkDesk.reminders;
  var gemini = global.PinkDesk.gemini;

  var state = storage.loadState();
  var activeFilter = 'all';
  var taskSearchQuery = '';
  var memoSearchQuery = '';
  var completedCollapsed = false;
  var selectedMemoColor = 'pink';
  var meetingMemoColor = 'pink';
  var editMemoColor = 'pink';
  var memoMode = 'note';
  var meetingDraftAttachments = [];
  var objectUrlCache = {};
  var mediaRecorder = null;
  var recordingStream = null;
  var recordingChunks = [];
  var recordTimerInterval = null;
  var recordSeconds = 0;
  var recordIsPaused = false;
  var speechRecognizer = null;
  var speechActive = false;
  var lastJustAddedIds = {};

  var ATTACHMENT_ICON = {
    audio: '🎙️',
    image: '🖼️',
    pdf: '📄',
    word: '📘',
    excel: '📊',
    web: '🌐',
    other: '📎'
  };

  var PRIORITY_META = {
    high: { label: '🍓 紧急重要', cls: 'badge-high' },
    medium: { label: '🌸 普通日常', cls: 'badge-medium' },
    low: { label: '☁️ 缓缓再做', cls: 'badge-low' }
  };

  function $(id) {
    return document.getElementById(id);
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) {
      node.className = className;
    }
    if (text !== undefined && text !== null) {
      node.textContent = String(text);
    }
    return node;
  }

  function clearEl(node) {
    while (node.firstChild) {
      node.removeChild(node.firstChild);
    }
  }

  function showToast(message, type, actionLabel, onAction) {
    var container = $('toast-container');
    var toast = el('div', 'toast' + (type ? ' toast-' + type : ''));
    var textSpan = el('span', '', message);
    toast.appendChild(textSpan);

    if (actionLabel && typeof onAction === 'function') {
      var btn = el('button', 'mini-pill-btn', actionLabel);
      btn.type = 'button';
      btn.addEventListener('click', function () {
        onAction();
        if (toast.parentNode) {
          toast.parentNode.removeChild(toast);
        }
      });
      toast.appendChild(btn);
    }

    container.appendChild(toast);
    setTimeout(function () {
      if (toast.parentNode) {
        toast.parentNode.removeChild(toast);
      }
    }, actionLabel ? 6500 : 3200);
  }

  function triggerSparkles(targetEl) {
    var layer = $('sparkle-layer');
    var rect = targetEl ? targetEl.getBoundingClientRect() : { left: window.innerWidth / 2, top: window.innerHeight / 2, width: 0, height: 0 };
    var cx = rect.left + rect.width / 2;
    var cy = rect.top + rect.height / 2;
    var icons = ['✨', '🌸', '💗', '⭐', '🍓'];

    for (var i = 0; i < 8; i++) {
      var p = el('span', 'sparkle-particle', icons[i % icons.length]);
      var angle = (Math.PI * 2 * i) / 8;
      var dist = 28 + Math.random() * 28;
      p.style.left = cx + 'px';
      p.style.top = cy + 'px';
      p.style.setProperty('--tx', Math.round(Math.cos(angle) * dist) + 'px');
      p.style.setProperty('--ty', Math.round(Math.sin(angle) * dist) + 'px');
      layer.appendChild(p);
      (function (node) {
        setTimeout(function () {
          if (node.parentNode) {
            node.parentNode.removeChild(node);
          }
        }, 800);
      })(p);
    }
  }

  function updateClockAndGreeting() {
    var now = new Date();
    var hour = now.getHours();
    var name = state.settings.userName || '小甜心';
    var greeting;
    if (hour < 6) {
      greeting = '夜深啦，' + name + '，记得早点休息哦';
    } else if (hour < 12) {
      greeting = '早安 ' + name + '，今天也要元气满满呀';
    } else if (hour < 14) {
      greeting = '午安 ' + name + '，记得按时吃午饭呀';
    } else if (hour < 18) {
      greeting = '下午好 ' + name + '，一项一项慢慢搞定吧';
    } else {
      greeting = '晚上好 ' + name + '，辛苦啦，别忘了看看今日提醒';
    }

    var weekdays = ['日', '一', '二', '三', '四', '五', '六'];
    var clockStr =
      (now.getMonth() + 1) +
      '月' +
      now.getDate() +
      '日 周' +
      weekdays[now.getDay()] +
      ' ' +
      storage.pad2(now.getHours()) +
      ':' +
      storage.pad2(now.getMinutes());

    $('greeting-text').textContent = greeting;
    $('live-clock').textContent = clockStr;
  }

  function updateHeaderStatus() {
    var notifyState = reminders.getNotificationState();
    var notifyBtn = $('btn-notify-toggle');
    var notifyText = $('notify-status-text');
    notifyBtn.classList.remove('active-state');

    if (notifyState === 'granted') {
      notifyText.textContent = '桌面提醒已开启';
      notifyBtn.classList.add('active-state');
    } else if (notifyState === 'denied') {
      notifyText.textContent = '提醒已被拦截';
    } else if (notifyState === 'file_restricted') {
      notifyText.textContent = '本地模式(建议localhost)';
    } else if (notifyState === 'unsupported') {
      notifyText.textContent = '不支持桌面通知';
    } else {
      notifyText.textContent = '开启桌面提醒';
    }

    var soundOn = state.settings.soundEnabled !== false;
    $('sound-icon').textContent = soundOn ? '🎵' : '🔇';
    $('sound-status-text').textContent = soundOn ? '提示音开' : '已静音';

    var hasKey = Boolean(state.settings.apiKey);
    var dot = $('api-dot');
    dot.classList.toggle('connected', hasKey);

    var banner = $('api-status-banner');
    clearEl(banner);
    banner.className = 'api-banner ' + (hasKey ? 'ready' : 'missing');
    if (hasKey) {
      banner.appendChild(el('span', '', '🟢 已连接模型：' + state.settings.model));
      var changeBtn = el('button', 'ghost-btn small-btn', '切换模型');
      changeBtn.type = 'button';
      changeBtn.addEventListener('click', function () {
        openModal('modal-settings');
      });
      banner.appendChild(changeBtn);
    } else {
      banner.appendChild(el('span', '', '🌸 还没填 API Key 哦，可先点右侧「设置」或使用「📋 聊天导入」'));
      var setBtn = el('button', 'secondary-btn small-btn', '去填写 Key');
      setBtn.type = 'button';
      setBtn.addEventListener('click', function () {
        openModal('modal-settings');
      });
      banner.appendChild(setBtn);
    }
  }

  function renderReminders() {
    var container = $('reminder-list');
    clearEl(container);
    var list = reminders.getReminderTasks(state.tasks, new Date());
    $('reminder-count').textContent = String(list.length);

    if (list.length === 0) {
      var empty = el(
        'div',
        'reminder-empty',
        '🌸 太棒啦！目前没有已置顶或今日到期的紧急事项，安心推进手头工作吧～'
      );
      container.appendChild(empty);
      return;
    }

    list.forEach(function (entry) {
      var task = entry.task;
      var dueInfo = entry.dueInfo;

      var cardClass = 'reminder-card';
      if (dueInfo.status === 'overdue') {
        cardClass += ' is-overdue';
      } else if (dueInfo.status === 'soon') {
        cardClass += ' is-soon';
      }

      var card = el('div', cardClass);
      var main = el('div', 'reminder-card-main');
      main.appendChild(el('p', 'reminder-card-title', task.title));

      var meta = el('div', 'reminder-meta');
      var pMeta = PRIORITY_META[task.priority] || PRIORITY_META.medium;
      meta.appendChild(el('span', 'meta-badge ' + pMeta.cls, pMeta.label));

      if (dueInfo.label) {
        meta.appendChild(
          el(
            'span',
            'meta-badge badge-due' + (dueInfo.status === 'overdue' ? ' overdue' : ''),
            '⏰ ' + dueInfo.label
          )
        );
      }
      if (task.pinned) {
        meta.appendChild(el('span', 'meta-badge badge-tag', '📌 置顶'));
      }
      main.appendChild(meta);

      var actions = el('div', 'reminder-actions');
      var doneBtn = el('button', 'icon-action-btn', '✅');
      doneBtn.type = 'button';
      doneBtn.title = '标记为已完成';
      doneBtn.addEventListener('click', function (e) {
        toggleTaskComplete(task.id, e.currentTarget);
      });

      var unpinBtn = el('button', 'icon-action-btn', task.pinned ? '📌' : '✏️');
      unpinBtn.type = 'button';
      unpinBtn.title = task.pinned ? '取消置顶' : '编辑任务';
      unpinBtn.addEventListener('click', function () {
        if (task.pinned) {
          task.pinned = false;
          storage.saveState(state);
          renderAll();
          showToast('已从提醒区取消置顶');
        } else {
          openEditTaskModal(task.id);
        }
      });

      actions.appendChild(doneBtn);
      actions.appendChild(unpinBtn);
      card.appendChild(main);
      card.appendChild(actions);
      container.appendChild(card);
    });
  }

  function formatShortDate(isoStr) {
    if (!isoStr) {
      return '';
    }
    var d = new Date(isoStr);
    if (isNaN(d.getTime())) {
      return '';
    }
    var now = new Date();
    var time = storage.pad2(d.getHours()) + ':' + storage.pad2(d.getMinutes());
    if (reminders.isSameLocalDay(d, now)) {
      return '今天 ' + time;
    }
    return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + time;
  }

  function matchesTaskFilter(task, now) {
    if (taskSearchQuery) {
      var q = taskSearchQuery.toLowerCase();
      var hay = (task.title + ' ' + (task.tag || '')).toLowerCase();
      if (hay.indexOf(q) === -1) {
        return false;
      }
    }
    if (activeFilter === 'high') {
      return task.priority === 'high';
    }
    if (activeFilter === 'gemini') {
      return task.source === 'gemini';
    }
    if (activeFilter === 'today') {
      var due = reminders.evaluateDueStatus(task, now);
      return due.status === 'today' || due.status === 'soon' || due.status === 'overdue';
    }
    return true;
  }

  function buildTaskElement(task, now) {
    var dueInfo = reminders.evaluateDueStatus(task, now);
    var li = el(
      'li',
      'task-item priority-' +
        task.priority +
        (task.completed ? ' is-completed' : '') +
        (dueInfo.status === 'overdue' && !task.completed ? ' is-overdue' : '') +
        (lastJustAddedIds[task.id] ? ' just-added' : '')
    );

    var left = el('div', 'task-left');

    var checkBtn = el('button', 'cute-check' + (task.completed ? ' checked' : ''));
    checkBtn.type = 'button';
    checkBtn.setAttribute('aria-label', task.completed ? '取消完成' : '标记完成');
    if (task.completed) {
      checkBtn.innerHTML =
        '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="3.5 8.5 6.5 11.5 12.5 4.5"/></svg>';
    }
    checkBtn.addEventListener('click', function (e) {
      toggleTaskComplete(task.id, e.currentTarget);
    });

    var body = el('div', 'task-body');
    body.appendChild(el('div', 'task-title', task.title));

    var meta = el('div', 'task-meta');
    var pMeta = PRIORITY_META[task.priority] || PRIORITY_META.medium;
    meta.appendChild(el('span', 'meta-badge ' + pMeta.cls, pMeta.label));

    if (dueInfo.label && !task.completed) {
      meta.appendChild(
        el(
          'span',
          'meta-badge badge-due' + (dueInfo.status === 'overdue' ? ' overdue' : ''),
          '⏰ ' + dueInfo.label
        )
      );
    }

    if (task.completed && task.completedAt) {
      meta.appendChild(el('span', 'meta-badge badge-done-time', '✓ 完成于 ' + formatShortDate(task.completedAt)));
    }

    if (task.tag) {
      meta.appendChild(el('span', 'meta-badge badge-tag', '#' + task.tag));
    }

    if (task.source === 'gemini') {
      meta.appendChild(el('span', 'meta-badge badge-gemini', '✨ Gemini'));
    }

    body.appendChild(meta);
    left.appendChild(checkBtn);
    left.appendChild(body);

    var actions = el('div', 'task-actions');

    if (!task.completed) {
      var pinBtn = el('button', 'icon-action-btn' + (task.pinned ? ' pinned' : ''), '📌');
      pinBtn.type = 'button';
      pinBtn.title = task.pinned ? '取消置顶提醒' : '置顶到顶部提醒区';
      pinBtn.addEventListener('click', function () {
        task.pinned = !task.pinned;
        storage.saveState(state);
        renderAll();
      });
      actions.appendChild(pinBtn);
    }

    var editBtn = el('button', 'icon-action-btn', '✏️');
    editBtn.type = 'button';
    editBtn.title = '编辑任务';
    editBtn.addEventListener('click', function () {
      openEditTaskModal(task.id);
    });

    var delBtn = el('button', 'icon-action-btn', '🗑️');
    delBtn.type = 'button';
    delBtn.title = '删除任务';
    delBtn.addEventListener('click', function () {
      state.tasks = state.tasks.filter(function (t) {
        return t.id !== task.id;
      });
      storage.saveState(state);
      renderAll();
      showToast('已删除任务');
    });

    actions.appendChild(editBtn);
    actions.appendChild(delBtn);

    li.appendChild(left);
    li.appendChild(actions);
    return li;
  }

  function renderTasks() {
    var now = new Date();
    var pendingEl = $('pending-list');
    var completedEl = $('completed-list');
    clearEl(pendingEl);
    clearEl(completedEl);

    var allPending = state.tasks.filter(function (t) {
      return !t.completed;
    });
    var allCompleted = state.tasks.filter(function (t) {
      return t.completed;
    });

    var totalCount = state.tasks.length;
    var doneCount = allCompleted.length;
    var pct = totalCount === 0 ? 0 : Math.round((doneCount / totalCount) * 100);
    $('progress-text').textContent = '完成度 ' + doneCount + '/' + totalCount + ' (' + pct + '%)';
    $('progress-fill').style.width = pct + '%';

    var priorityOrder = { high: 3, medium: 2, low: 1 };
    var visiblePending = allPending
      .filter(function (t) {
        return matchesTaskFilter(t, now);
      })
      .sort(function (a, b) {
        if (a.pinned !== b.pinned) {
          return a.pinned ? -1 : 1;
        }
        var pa = priorityOrder[a.priority] || 0;
        var pb = priorityOrder[b.priority] || 0;
        if (pa !== pb) {
          return pb - pa;
        }
        if (a.dueAt && b.dueAt) {
          return a.dueAt.localeCompare(b.dueAt);
        }
        if (a.dueAt !== b.dueAt) {
          return a.dueAt ? -1 : 1;
        }
        return (b.createdAt || '').localeCompare(a.createdAt || '');
      });

    var visibleCompleted = allCompleted
      .filter(function (t) {
        return matchesTaskFilter(t, now);
      })
      .sort(function (a, b) {
        return (b.completedAt || '').localeCompare(a.completedAt || '');
      });

    $('pending-count').textContent = String(visiblePending.length);
    $('completed-count').textContent = String(visibleCompleted.length);

    if (visiblePending.length === 0) {
      pendingEl.appendChild(
        el('li', 'empty-state', '🎀 当前筛选下没有待完成事项啦，可以在上方添加或让 Gemini 帮你生成～')
      );
    } else {
      visiblePending.forEach(function (task) {
        pendingEl.appendChild(buildTaskElement(task, now));
      });
    }

    if (visibleCompleted.length === 0) {
      completedEl.appendChild(el('li', 'empty-state', '还没有已完成记录，完成一项后会乖乖躺在这里✨'));
    } else {
      visibleCompleted.forEach(function (task) {
        completedEl.appendChild(buildTaskElement(task, now));
      });
    }

    completedEl.classList.toggle('hidden', completedCollapsed);
    $('completed-chevron').classList.toggle('collapsed', completedCollapsed);
    $('btn-toggle-completed').setAttribute('aria-expanded', String(!completedCollapsed));
  }

  function renderMemos() {
    var container = $('memo-list');
    clearEl(container);

    var filtered = state.memos
      .filter(function (m) {
        if (!memoSearchQuery) {
          return true;
        }
        var q = memoSearchQuery.toLowerCase();
        return (m.title + ' ' + m.content).toLowerCase().indexOf(q) !== -1;
      })
      .sort(function (a, b) {
        if (a.pinned !== b.pinned) {
          return a.pinned ? -1 : 1;
        }
        return (b.updatedAt || '').localeCompare(a.updatedAt || '');
      });

    $('memo-count').textContent = String(state.memos.length);

    if (filtered.length === 0) {
      var empty = el('div', 'empty-state', '🍓 还没有相关备忘，随时在上面贴一张小便签吧～');
      empty.style.gridColumn = '1 / -1';
      container.appendChild(empty);
      return;
    }

    filtered.forEach(function (memo) {
      var card = el('article', 'memo-card color-' + memo.color);

      var header = el('div', 'memo-card-header');
      var titleWrap = el('div', 'memo-title-wrap');
      titleWrap.appendChild(
        el(
          'h4',
          'memo-card-title',
          memo.title || (memo.isMeeting ? '🎙️ 会议记录' : memo.pinned ? '📌 置顶便签' : '🍓 小便签')
        )
      );
      if (memo.isMeeting) {
        titleWrap.appendChild(el('span', 'meeting-badge', '🎙️ 会议'));
      }
      header.appendChild(titleWrap);

      var pinBtn = el('button', 'icon-action-btn' + (memo.pinned ? ' pinned' : ''), '📌');
      pinBtn.type = 'button';
      pinBtn.title = memo.pinned ? '取消置顶' : '置顶便签';
      pinBtn.addEventListener('click', function () {
        memo.pinned = !memo.pinned;
        memo.updatedAt = new Date().toISOString();
        storage.saveState(state);
        renderMemos();
      });
      header.appendChild(pinBtn);
      card.appendChild(header);

      if (memo.content) {
        card.appendChild(el('p', 'memo-card-content', memo.content));
      }

      if (Array.isArray(memo.attachments) && memo.attachments.length > 0) {
        var attBox = el('div', 'memo-attachments');
        renderAttachmentList(attBox, memo.attachments, { removable: false });
        card.appendChild(attBox);
      }

      var footer = el('div', 'memo-card-footer');
      footer.appendChild(el('span', 'memo-date', formatShortDate(memo.updatedAt || memo.createdAt)));

      var actions = el('div', 'memo-actions');
      var convertBtn = el('button', 'mini-pill-btn', '转为待办');
      convertBtn.type = 'button';
      convertBtn.title = '把这条备忘转为待完成任务';
      convertBtn.addEventListener('click', function () {
        var baseText = memo.content || memo.title || '查看会议资料';
        var title = memo.title && memo.content ? memo.title + '：' + memo.content : baseText;
        var newTask = storage.normalizeTask({
          id: storage.uid('task'),
          title: title.slice(0, 160),
          priority: 'medium',
          tag: memo.isMeeting ? '会议待办' : '备忘转化',
          source: memo.source || 'manual'
        });
        state.tasks.unshift(newTask);
        lastJustAddedIds = {};
        lastJustAddedIds[newTask.id] = true;
        storage.saveState(state);
        renderAll();
        showToast('已转为待完成任务 ✨', 'success');
      });

      var editBtn = el('button', 'icon-action-btn', '✏️');
      editBtn.type = 'button';
      editBtn.title = '编辑便签';
      editBtn.addEventListener('click', function () {
        openEditMemoModal(memo.id);
      });

      var delBtn = el('button', 'icon-action-btn', '🗑️');
      delBtn.type = 'button';
      delBtn.title = '删除便签';
      delBtn.addEventListener('click', function () {
        var removedIds = (memo.attachments || [])
          .filter(function (a) { return a.kind !== 'web'; })
          .map(function (a) { return a.id; });
        revokeCachedUrls(removedIds);
        vault.deleteBlobs(removedIds);
        state.memos = state.memos.filter(function (m) {
          return m.id !== memo.id;
        });
        storage.saveState(state);
        renderMemos();
        showToast('已撕掉这条便签');
      });

      actions.appendChild(convertBtn);
      actions.appendChild(editBtn);
      actions.appendChild(delBtn);
      footer.appendChild(actions);
      card.appendChild(footer);
      container.appendChild(card);
    });
  }

  function formatDurationTimer(sec) {
    var total = Math.max(0, Math.floor(Number(sec) || 0));
    var mins = Math.floor(total / 60);
    var secs = total % 60;
    return storage.pad2(mins) + ':' + storage.pad2(secs);
  }

  function revokeCachedUrls(ids) {
    (ids || []).forEach(function (id) {
      if (objectUrlCache[id]) {
        if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
          URL.revokeObjectURL(objectUrlCache[id]);
        }
        delete objectUrlCache[id];
      }
    });
  }

  function getOrLoadBlobUrl(attId) {
    if (objectUrlCache[attId]) {
      return Promise.resolve(objectUrlCache[attId]);
    }
    return vault.getBlob(attId).then(function (blob) {
      if (!blob || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
        return '';
      }
      var url = URL.createObjectURL(blob);
      objectUrlCache[attId] = url;
      return url;
    });
  }

  function triggerBlobDownload(att) {
    getOrLoadBlobUrl(att.id).then(function (url) {
      if (!url) {
        showToast('未找到本地文件数据（可能已被清理）', 'error');
        return;
      }
      var a = document.createElement('a');
      a.href = url;
      a.download = att.name || 'attachment';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    });
  }

  function openAttachmentPreview(att) {
    getOrLoadBlobUrl(att.id).then(function (url) {
      if (!url) {
        showToast('未找到本地文件数据（可能已被清理）', 'error');
        return;
      }
      $('preview-title').textContent = (ATTACHMENT_ICON[att.kind] || '📎') + ' ' + att.name;
      var body = $('preview-body');
      clearEl(body);

      if (att.kind === 'image') {
        var img = document.createElement('img');
        img.src = url;
        img.alt = att.name;
        img.className = 'preview-img';
        body.appendChild(img);
      } else if (att.kind === 'pdf') {
        var frame = document.createElement('iframe');
        frame.src = url;
        frame.title = att.name;
        frame.className = 'preview-pdf';
        body.appendChild(frame);
      } else if (att.kind === 'audio') {
        var audio = document.createElement('audio');
        audio.src = url;
        audio.controls = true;
        audio.className = 'att-audio-player';
        body.appendChild(audio);
      } else {
        body.appendChild(el('p', 'modal-desc', '该文件类型请点击下方「⬇️ 下载保存」用本机应用打开查看～'));
      }

      var dl = $('preview-download-btn');
      dl.href = url;
      dl.download = att.name || 'file';
      openModal('modal-preview');
    });
  }

  function renderAttachmentList(container, attachments, options) {
    clearEl(container);
    var opts = options || {};

    attachments.forEach(function (att, index) {
      var row = el('div', 'att-chip-row');
      var main = el('div', 'att-chip-main');
      var icon = ATTACHMENT_ICON[att.kind] || '📎';

      if (att.kind === 'web' && att.url) {
        main.appendChild(el('span', '', icon));
        var link = document.createElement('a');
        link.href = att.url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.className = 'att-link-btn';
        link.textContent = att.name || att.url;
        main.appendChild(link);
        row.appendChild(main);
        row.appendChild(el('span', 'att-meta', '网页'));
      } else if (att.kind === 'audio') {
        var audioWrap = el('div', '', '');
        audioWrap.style.width = '100%';
        var topLine = el('div', 'att-chip-main');
        topLine.appendChild(el('span', '', icon));
        var audioTitle = el('button', 'att-link-btn', att.name);
        audioTitle.type = 'button';
        audioTitle.addEventListener('click', function () {
          triggerBlobDownload(att);
        });
        topLine.appendChild(audioTitle);
        topLine.appendChild(
          el(
            'span',
            'att-meta',
            (att.durationSec ? formatDurationTimer(att.durationSec) + ' · ' : '') +
              vault.formatFileSize(att.size)
          )
        );
        audioWrap.appendChild(topLine);

        var player = document.createElement('audio');
        player.controls = true;
        player.className = 'att-audio-player';
        getOrLoadBlobUrl(att.id).then(function (url) {
          if (url) {
            player.src = url;
          }
        });
        audioWrap.appendChild(player);
        row.appendChild(audioWrap);
      } else if (att.kind === 'image') {
        var thumb = document.createElement('img');
        thumb.className = 'att-thumb';
        thumb.alt = att.name;
        getOrLoadBlobUrl(att.id).then(function (url) {
          if (url) {
            thumb.src = url;
          }
        });
        main.appendChild(thumb);
        var imgBtn = el('button', 'att-link-btn', att.name);
        imgBtn.type = 'button';
        imgBtn.addEventListener('click', function () {
          openAttachmentPreview(att);
        });
        main.appendChild(imgBtn);
        row.appendChild(main);
        row.appendChild(el('span', 'att-meta', vault.formatFileSize(att.size)));
      } else {
        main.appendChild(el('span', '', icon));
        var fileBtn = el('button', 'att-link-btn', att.name);
        fileBtn.type = 'button';
        fileBtn.addEventListener('click', function () {
          if (att.kind === 'pdf') {
            openAttachmentPreview(att);
          } else {
            triggerBlobDownload(att);
          }
        });
        main.appendChild(fileBtn);
        row.appendChild(main);
        var kindLabel = att.kind === 'pdf' ? 'PDF' : att.kind === 'word' ? 'Word' : att.kind === 'excel' ? 'Excel' : '文件';
        row.appendChild(el('span', 'att-meta', kindLabel + ' · ' + vault.formatFileSize(att.size)));
      }

      if (opts.removable && typeof opts.onRemove === 'function') {
        var rmBtn = el('button', 'icon-action-btn', '✕');
        rmBtn.type = 'button';
        rmBtn.title = '移除附件';
        rmBtn.addEventListener('click', function () {
          opts.onRemove(att, index);
        });
        row.appendChild(rmBtn);
      }

      container.appendChild(row);
    });
  }

  function renderMeetingDraftAttachments() {
    var box = $('meeting-draft-attachments');
    if (meetingDraftAttachments.length === 0) {
      box.classList.add('hidden');
      clearEl(box);
      return;
    }
    box.classList.remove('hidden');
    renderAttachmentList(box, meetingDraftAttachments, {
      removable: true,
      onRemove: function (att, idx) {
        meetingDraftAttachments.splice(idx, 1);
        if (att.kind !== 'web') {
          revokeCachedUrls([att.id]);
          vault.deleteBlobs([att.id]);
        }
        renderMeetingDraftAttachments();
      }
    });
  }

  function setMemoMode(mode) {
    memoMode = mode === 'meeting' ? 'meeting' : 'note';
    $('btn-memo-mode-note').classList.toggle('active', memoMode === 'note');
    $('btn-memo-mode-meeting').classList.toggle('active', memoMode === 'meeting');
    $('memo-form').classList.toggle('hidden', memoMode !== 'note');
    $('meeting-mode-box').classList.toggle('hidden', memoMode !== 'meeting');
  }

  function renderAll() {
    updateHeaderStatus();
    renderReminders();
    renderTasks();
    renderMemos();
    lastJustAddedIds = {};
  }

  function toggleTaskComplete(taskId, anchorEl) {
    var target = state.tasks.find(function (t) {
      return t.id === taskId;
    });
    if (!target) {
      return;
    }
    target.completed = !target.completed;
    target.completedAt = target.completed ? new Date().toISOString() : '';
    storage.saveState(state);
    if (target.completed) {
      triggerSparkles(anchorEl);
      showToast('太棒了！又完成了一项任务 🎉', 'success');
    }
    renderAll();
  }

  /* Modal Helpers */
  function openModal(modalId) {
    var backdrop = $('modal-backdrop');
    backdrop.classList.remove('hidden');
    var cards = backdrop.querySelectorAll('.modal-card');
    for (var i = 0; i < cards.length; i++) {
      cards[i].classList.toggle('hidden', cards[i].id !== modalId);
    }

    if (modalId === 'modal-settings') {
      populateSettingsModal();
    }
  }

  function closeModal() {
    $('modal-backdrop').classList.add('hidden');
  }

  function openEditTaskModal(taskId) {
    var task = state.tasks.find(function (t) {
      return t.id === taskId;
    });
    if (!task) {
      return;
    }
    $('edit-task-id').value = task.id;
    $('edit-task-title').value = task.title;
    $('edit-task-priority').value = task.priority;
    $('edit-task-tag').value = task.tag || '';
    $('edit-task-due').value = task.dueAt || '';
    $('edit-task-pin').checked = Boolean(task.pinned);
    openModal('modal-edit-task');
  }

  function openEditMemoModal(memoId) {
    var memo = state.memos.find(function (m) {
      return m.id === memoId;
    });
    if (!memo) {
      return;
    }
    $('edit-memo-id').value = memo.id;
    $('edit-memo-title').value = memo.title || '';
    $('edit-memo-content').value = memo.content || '';
    $('edit-memo-pin').checked = Boolean(memo.pinned);
    editMemoColor = memo.color || 'pink';
    updateColorDots($('edit-memo-colors'), editMemoColor);
    openModal('modal-edit-memo');
  }

  function updateColorDots(container, activeColor) {
    var dots = container.querySelectorAll('.color-dot');
    for (var i = 0; i < dots.length; i++) {
      dots[i].classList.toggle('active', dots[i].dataset.color === activeColor);
    }
  }

  function populateModelDropdown(modelsList, currentModel) {
    var select = $('setting-model-select');
    var customInput = $('setting-model-custom');
    clearEl(select);

    var defaults = ['gemini-3.5-flash-lite', 'gemini-3.5-flash'];
    var combined = [];
    var seen = {};
    (modelsList && modelsList.length ? modelsList : defaults).forEach(function (m) {
      if (!seen[m]) {
        seen[m] = true;
        combined.push(m);
      }
    });
    if (currentModel && !seen[currentModel] && currentModel !== 'custom') {
      combined.unshift(currentModel);
    }

    combined.forEach(function (m) {
      var opt = document.createElement('option');
      opt.value = m;
      opt.textContent = m;
      select.appendChild(opt);
    });

    var customOpt = document.createElement('option');
    customOpt.value = 'custom';
    customOpt.textContent = '手动输入其他模型名...';
    select.appendChild(customOpt);

    if (currentModel && combined.indexOf(currentModel) !== -1) {
      select.value = currentModel;
      customInput.classList.add('hidden');
    } else {
      select.value = 'custom';
      customInput.value = currentModel || '';
      customInput.classList.remove('hidden');
    }
  }

  function populateSettingsModal() {
    $('setting-username').value = state.settings.userName || '';
    $('setting-api-key').value = state.settings.apiKey || '';
    $('setting-api-key').type = 'password';
    $('btn-toggle-key-vis').textContent = '👁️ 显示';
    $('settings-test-result').classList.add('hidden');
    populateModelDropdown(state.settings.cachedModels, state.settings.model);
  }

  /* Batch Preview & Undo Result UI */
  function commitBatchAndRenderResult(batch, containerEl, sourceLabel) {
    var summary = storage.applyBatchItems(state, batch, sourceLabel);
    lastJustAddedIds = {};
    summary.addedTaskIds.forEach(function (id) {
      lastJustAddedIds[id] = true;
    });
    renderAll();

    clearEl(containerEl);
    containerEl.classList.remove('hidden');

    var row = el('div', 'result-summary-row');
    row.appendChild(
      el(
        'span',
        '',
        '✨ 已自动加入：待办 ' +
          summary.addedTodoCount +
          ' 条 · 已完成 ' +
          summary.addedDoneCount +
          ' 条 · 备忘 ' +
          summary.addedMemoCount +
          ' 条'
      )
    );

    var undoBtn = el('button', 'ghost-btn small-btn danger-text', '↩️ 撤销本次新增');
    undoBtn.type = 'button';
    undoBtn.addEventListener('click', function () {
      if (storage.undoBatch(state, summary.historyId)) {
        containerEl.classList.add('hidden');
        renderAll();
        showToast('已撤销刚才的新增内容');
      }
    });
    row.appendChild(undoBtn);
    containerEl.appendChild(row);
    showToast('已同步新增到工作台！🎀', 'success');
  }

  function renderBatchPreview(batch, containerEl, sourceLabel) {
    clearEl(containerEl);
    containerEl.classList.remove('hidden');

    var total = batch.todos.length + batch.done.length + batch.memos.length;
    if (total === 0) {
      containerEl.appendChild(el('div', '', '没有识别到可导入的条目，换一种列表格式试试看～'));
      return;
    }

    var header = el('div', 'result-summary-row');
    header.appendChild(el('span', '', '👀 预览识别结果（勾选需要加入的项）：'));
    containerEl.appendChild(header);

    var list = el('div', 'preview-list');
    var selections = { todos: [], done: [], memos: [] };

    function addPreviewRow(groupKey, item, badgeText, labelText) {
      var row = el('label', 'preview-item');
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = true;
      row.appendChild(cb);
      row.appendChild(el('span', 'meta-badge badge-medium', badgeText));
      row.appendChild(el('span', '', labelText));
      list.appendChild(row);
      selections[groupKey].push({ cb: cb, item: item });
    }

    batch.todos.forEach(function (t) {
      addPreviewRow('todos', t, '待完成', t.title + (t.dueAt ? ' (' + t.dueAt.replace('T', ' ') + ')' : ''));
    });
    batch.done.forEach(function (d) {
      addPreviewRow('done', d, '已完成', d.title);
    });
    batch.memos.forEach(function (m) {
      addPreviewRow('memos', m, '备忘录', (m.title ? m.title + '：' : '') + m.content);
    });

    containerEl.appendChild(list);

    var footer = el('div', 'gemini-action-row');
    var cancelBtn = el('button', 'ghost-btn small-btn', '取消');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', function () {
      containerEl.classList.add('hidden');
    });

    var confirmBtn = el('button', 'primary-btn small-btn', '✅ 确认加入选中的事项');
    confirmBtn.type = 'button';
    confirmBtn.addEventListener('click', function () {
      var chosen = {
        todos: selections.todos.filter(function (s) { return s.cb.checked; }).map(function (s) { return s.item; }),
        done: selections.done.filter(function (s) { return s.cb.checked; }).map(function (s) { return s.item; }),
        memos: selections.memos.filter(function (s) { return s.cb.checked; }).map(function (s) { return s.item; })
      };
      commitBatchAndRenderResult(chosen, containerEl, sourceLabel);
    });

    footer.appendChild(cancelBtn);
    footer.appendChild(confirmBtn);
    containerEl.appendChild(footer);
  }

  /* Event Bindings */
  function bindEvents() {
    // Header buttons
    $('btn-notify-toggle').addEventListener('click', function () {
      var current = reminders.getNotificationState();
      if (current === 'file_restricted') {
        showToast('提示：直接双击打开本地文件会被浏览器限制弹窗提醒，建议用 localhost 或 GitHub Pages 打开哦～', 'error');
        return;
      }
      if (current === 'denied') {
        showToast('浏览器通知权限已被禁用，请点击地址栏左侧的锁/设置图标开启通知权限', 'error');
        return;
      }
      reminders.requestDesktopPermission().then(function (perm) {
        updateHeaderStatus();
        if (perm === 'granted') {
          reminders.sendDesktopNotification('PinkDesk 桌面提醒已就绪 🎀', '重要任务到期时我会弹窗提醒你哦～');
          showToast('桌面提醒已开启！🔔', 'success');
        } else {
          showToast('未能获取桌面通知权限，页面内强提醒依然会正常显示');
        }
      });
    });

    $('btn-sound-toggle').addEventListener('click', function () {
      state.settings.soundEnabled = !state.settings.soundEnabled;
      storage.saveState(state);
      updateHeaderStatus();
      if (state.settings.soundEnabled) {
        reminders.playGentleChime();
      }
    });

    $('btn-backup').addEventListener('click', function () {
      openModal('modal-backup');
    });

    $('btn-settings').addEventListener('click', function () {
      openModal('modal-settings');
    });

    $('btn-guide').addEventListener('click', function () {
      openModal('modal-guide');
    });

    $('btn-test-reminder').addEventListener('click', function () {
      if (state.settings.soundEnabled) {
        reminders.playGentleChime();
      }
      var sent = reminders.sendDesktopNotification('PinkDesk 提醒测试 ✨', '这是一条测试提醒，到点就会这样通知你哦！');
      if (sent) {
        showToast('已发送测试桌面通知并播放提示音 🔔', 'success');
      } else {
        showToast('已播放提示音！如需桌面弹窗，请先点击顶部「🔔 开启桌面提醒」');
      }
    });

    // Quick time preset chips
    var presetBtns = document.querySelectorAll('.preset-chips .chip-btn');
    for (var i = 0; i < presetBtns.length; i++) {
      presetBtns[i].addEventListener('click', function (e) {
        var preset = e.currentTarget.dataset.preset;
        var now = new Date();
        if (preset === 'clear') {
          $('task-due-input').value = '';
          return;
        }
        var target = now;
        if (preset === '30m') {
          target = new Date(now.getTime() + 30 * 60 * 1000);
        } else if (preset === 'today18') {
          target = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 18, 0, 0);
        } else if (preset === 'tomorrow10') {
          target = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 10, 0, 0);
        }
        $('task-due-input').value = storage.toLocalDatetimeValue(target);
      });
    }

    // Quick Add Task Form
    $('quick-add-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var title = $('task-title-input').value.trim();
      if (!title) {
        return;
      }
      var newTask = storage.normalizeTask({
        id: storage.uid('task'),
        title: title,
        priority: $('task-priority-input').value,
        dueAt: $('task-due-input').value,
        tag: $('task-tag-input').value.trim(),
        pinned: $('task-pin-input').checked,
        source: 'manual'
      });
      state.tasks.unshift(newTask);
      lastJustAddedIds = {};
      lastJustAddedIds[newTask.id] = true;
      storage.saveState(state);

      $('task-title-input').value = '';
      $('task-pin-input').checked = false;
      renderAll();
      showToast('已记下新任务 ✨', 'success');
    });

    // Search & Filter
    $('task-search-input').addEventListener('input', function (e) {
      taskSearchQuery = e.target.value.trim();
      renderTasks();
    });

    var filterTabs = document.querySelectorAll('.filter-tab');
    for (var f = 0; f < filterTabs.length; f++) {
      filterTabs[f].addEventListener('click', function (e) {
        for (var j = 0; j < filterTabs.length; j++) {
          filterTabs[j].classList.remove('active');
        }
        e.currentTarget.classList.add('active');
        activeFilter = e.currentTarget.dataset.filter;
        renderTasks();
      });
    }

    $('btn-toggle-completed').addEventListener('click', function () {
      completedCollapsed = !completedCollapsed;
      renderTasks();
    });

    $('btn-clear-completed').addEventListener('click', function () {
      var doneCount = state.tasks.filter(function (t) { return t.completed; }).length;
      if (doneCount === 0) {
        showToast('暂时没有已完成事项需要清理～');
        return;
      }
      if (!global.confirm('确定要清空所有 ' + doneCount + ' 条已完成事项吗？')) {
        return;
      }
      state.tasks = state.tasks.filter(function (t) {
        return !t.completed;
      });
      storage.saveState(state);
      renderAll();
      showToast('已完成列表已清空 🧹');
    });

    // Gemini Mode Tabs
    function switchGeminiMode(mode) {
      var targetMode = mode === 'import' ? 'import' : 'api';
      var geminiTabs = document.querySelectorAll('.gemini-panel .mode-tab');
      for (var k = 0; k < geminiTabs.length; k++) {
        geminiTabs[k].classList.toggle('active', geminiTabs[k].dataset.mode === targetMode);
      }
      $('panel-gemini-api').classList.toggle('hidden', targetMode !== 'api');
      $('panel-gemini-import').classList.toggle('hidden', targetMode !== 'import');
    }

    var geminiTabs = document.querySelectorAll('.gemini-panel .mode-tab');
    for (var m = 0; m < geminiTabs.length; m++) {
      geminiTabs[m].addEventListener('click', function (e) {
        switchGeminiMode(e.currentTarget.dataset.mode);
      });
    }

    // Example prompt chips
    var exampleChips = document.querySelectorAll('.example-chips .chip-btn');
    for (var ex = 0; ex < exampleChips.length; ex++) {
      exampleChips[ex].addEventListener('click', function (e) {
        $('gemini-prompt-input').value = e.currentTarget.dataset.example;
        $('gemini-prompt-input').focus();
      });
    }

    // Mode A: Call Gemini API
    function triggerGeminiGenerate() {
      var btn = $('btn-gemini-generate');
      var input = $('gemini-prompt-input').value;
      var autoApply = $('gemini-auto-apply').checked;
      var resultBox = $('gemini-result-box');

      btn.disabled = true;
      btn.textContent = '✨ Gemini 思考中...';
      resultBox.classList.add('hidden');

      gemini
        .callGeminiGenerate(input, state.settings)
        .then(function (batch) {
          if (autoApply) {
            commitBatchAndRenderResult(batch, resultBox, 'Gemini API');
            $('gemini-prompt-input').value = '';
          } else {
            renderBatchPreview(batch, resultBox, 'Gemini API');
          }
        })
        .catch(function (err) {
          showToast(err.message || '生成失败，请重试', 'error');
        })
        .finally(function () {
          btn.disabled = false;
          btn.textContent = '✨ 生成并同步';
        });
    }

    $('btn-gemini-generate').addEventListener('click', triggerGeminiGenerate);

    // Mode C: Copy Magic Prompt & Smart Import
    $('btn-copy-magic-prompt').addEventListener('click', function () {
      var promptText = gemini.getMagicPrompt();
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard
          .writeText(promptText)
          .then(function () {
            showToast('已复制魔法指令！去粘贴给 Gemini 吧 📋', 'success');
          })
          .catch(function () {
            $('import-raw-input').value = promptText;
            showToast('已将指令放到下方输入框，可直接全选复制');
          });
      } else {
        $('import-raw-input').value = promptText;
        showToast('已将指令放到下方输入框，可直接全选复制');
      }
    });

    function runImportParse(previewOnly) {
      var raw = $('import-raw-input').value.trim();
      if (!raw) {
        showToast('请先粘贴 Gemini 的回复内容～', 'error');
        return;
      }
      var batch = gemini.parseImportedText(raw, new Date());
      var resultBox = $('import-result-box');
      if (!batch.todos.length && !batch.done.length && !batch.memos.length) {
        showToast('未能识别出有效的任务或备忘格式，请检查文本内容', 'error');
        return;
      }
      if (previewOnly) {
        renderBatchPreview(batch, resultBox, 'Gemini 聊天导入');
      } else {
        commitBatchAndRenderResult(batch, resultBox, 'Gemini 聊天导入');
        $('import-raw-input').value = '';
      }
    }

    $('btn-import-parse').addEventListener('click', function () {
      runImportParse(false);
    });

    $('btn-import-preview').addEventListener('click', function () {
      runImportParse(true);
    });

    // Memos
    var memoColorsContainer = document.querySelector('#memo-form .color-dots');
    memoColorsContainer.addEventListener('click', function (e) {
      if (e.target.classList.contains('color-dot')) {
        selectedMemoColor = e.target.dataset.color;
        updateColorDots(memoColorsContainer, selectedMemoColor);
      }
    });

    $('memo-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var content = $('memo-content-input').value.trim();
      if (!content) {
        return;
      }
      var memo = storage.normalizeMemo({
        id: storage.uid('memo'),
        title: $('memo-title-input').value.trim(),
        content: content,
        color: selectedMemoColor,
        source: 'manual'
      });
      state.memos.unshift(memo);
      storage.saveState(state);
      $('memo-title-input').value = '';
      $('memo-content-input').value = '';
      renderMemos();
      showToast('已贴上新便签 🍓', 'success');
    });

    $('memo-search-input').addEventListener('input', function (e) {
      memoSearchQuery = e.target.value.trim();
      renderMemos();
    });

    // Meeting Mode Switch & Quick Tools
    $('btn-memo-mode-note').addEventListener('click', function () {
      setMemoMode('note');
    });

    $('btn-memo-mode-meeting').addEventListener('click', function () {
      setMemoMode('meeting');
      $('meeting-notes-input').focus();
    });

    function insertTextIntoMeetingNotes(snippet) {
      var area = $('meeting-notes-input');
      var start = typeof area.selectionStart === 'number' ? area.selectionStart : area.value.length;
      var end = typeof area.selectionEnd === 'number' ? area.selectionEnd : area.value.length;
      var prefix = start > 0 && area.value[start - 1] !== '\n' ? '\n' : '';
      var inserted = prefix + snippet;
      area.value = area.value.slice(0, start) + inserted + area.value.slice(end);
      var cursor = start + inserted.length;
      if (typeof area.setSelectionRange === 'function') {
        area.setSelectionRange(cursor, cursor);
      }
      area.focus();
    }

    $('btn-insert-timestamp').addEventListener('click', function () {
      var now = new Date();
      insertTextIntoMeetingNotes('[' + storage.pad2(now.getHours()) + ':' + storage.pad2(now.getMinutes()) + '] ');
    });

    $('btn-insert-bullet').addEventListener('click', function () {
      insertTextIntoMeetingNotes('• ');
    });

    $('meeting-color-dots').addEventListener('click', function (e) {
      if (e.target.classList.contains('color-dot')) {
        meetingMemoColor = e.target.dataset.color;
        updateColorDots($('meeting-color-dots'), meetingMemoColor);
      }
    });

    // Audio Recording
    function resetRecordingUi() {
      if (recordTimerInterval) {
        clearInterval(recordTimerInterval);
        recordTimerInterval = null;
      }
      recordSeconds = 0;
      recordIsPaused = false;
      $('record-timer').textContent = '00:00';
      $('record-status-pill').classList.remove('is-recording', 'is-paused');
      $('btn-record-toggle').classList.remove('btn-recording-active');
      $('btn-record-toggle').textContent = '🎙️ 开始录音';
      $('btn-record-pause').classList.add('hidden');
      $('btn-record-pause').textContent = '⏸️ 暂停';
    }

    function pickSupportedAudioMimeType() {
      if (typeof global.MediaRecorder === 'undefined' || typeof global.MediaRecorder.isTypeSupported !== 'function') {
        return '';
      }
      var candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
      for (var i = 0; i < candidates.length; i++) {
        if (global.MediaRecorder.isTypeSupported(candidates[i])) {
          return candidates[i];
        }
      }
      return '';
    }

    function stopRecordingSession() {
      if (!mediaRecorder || mediaRecorder.state === 'inactive') {
        return;
      }
      mediaRecorder.stop();
    }

    $('btn-record-toggle').addEventListener('click', function () {
      if (mediaRecorder && mediaRecorder.state !== 'inactive') {
        stopRecordingSession();
        return;
      }
      if (
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function' ||
        typeof global.MediaRecorder === 'undefined'
      ) {
        showToast('当前浏览器环境不支持录音，建议用 Chrome/Safari 通过 https 或 localhost 打开并允许麦克风权限', 'error');
        return;
      }

      navigator.mediaDevices
        .getUserMedia({ audio: true })
        .then(function (stream) {
          recordingStream = stream;
          recordingChunks = [];
          recordSeconds = 0;
          recordIsPaused = false;

          var mimeType = pickSupportedAudioMimeType();
          mediaRecorder = mimeType
            ? new global.MediaRecorder(stream, { mimeType: mimeType })
            : new global.MediaRecorder(stream);

          mediaRecorder.ondataavailable = function (event) {
            if (event.data && event.data.size > 0) {
              recordingChunks.push(event.data);
            }
          };

          mediaRecorder.onstop = function () {
            var finalDuration = recordSeconds;
            var actualType = (mediaRecorder && mediaRecorder.mimeType) || mimeType || 'audio/webm';
            var blob = new Blob(recordingChunks, { type: actualType });
            if (recordingStream) {
              recordingStream.getTracks().forEach(function (track) {
                track.stop();
              });
              recordingStream = null;
            }
            mediaRecorder = null;
            resetRecordingUi();

            if (blob.size === 0) {
              showToast('未录到声音内容，请检查麦克风设置', 'error');
              return;
            }

            var ext = actualType.indexOf('mp4') !== -1 ? 'm4a' : actualType.indexOf('ogg') !== -1 ? 'ogg' : 'webm';
            var now = new Date();
            var attId = storage.uid('att');
            var label =
              '会议录音 ' +
              storage.pad2(now.getHours()) +
              ':' +
              storage.pad2(now.getMinutes()) +
              '.' +
              ext;

            vault.saveBlob(attId, blob).then(function (res) {
              meetingDraftAttachments.push({
                id: attId,
                kind: 'audio',
                name: label,
                mimeType: actualType,
                size: blob.size,
                durationSec: finalDuration,
                createdAt: now.toISOString()
              });
              renderMeetingDraftAttachments();
              if (!res.persistent) {
                showToast('录音已加入草稿（注意：隐私模式下刷新后不会保留文件）');
              } else {
                showToast('会议录音已添加到下方附件 🎙️', 'success');
              }
            });
          };

          mediaRecorder.start(1000);
          $('btn-record-toggle').classList.add('btn-recording-active');
          $('btn-record-toggle').textContent = '⏹️ 结束录音';
          $('btn-record-pause').classList.remove('hidden');
          $('record-status-pill').classList.add('is-recording');
          $('record-timer').textContent = '00:00';

          recordTimerInterval = setInterval(function () {
            if (!recordIsPaused) {
              recordSeconds += 1;
              $('record-timer').textContent = formatDurationTimer(recordSeconds);
            }
          }, 1000);
        })
        .catch(function () {
          showToast('无法使用麦克风，请检查浏览器权限是否已允许录音', 'error');
        });
    });

    $('btn-record-pause').addEventListener('click', function () {
      if (!mediaRecorder || mediaRecorder.state === 'inactive') {
        return;
      }
      if (mediaRecorder.state === 'recording') {
        mediaRecorder.pause();
        recordIsPaused = true;
        $('btn-record-pause').textContent = '▶️ 继续';
        $('record-status-pill').classList.remove('is-recording');
        $('record-status-pill').classList.add('is-paused');
      } else if (mediaRecorder.state === 'paused') {
        mediaRecorder.resume();
        recordIsPaused = false;
        $('btn-record-pause').textContent = '⏸️ 暂停';
        $('record-status-pill').classList.remove('is-paused');
        $('record-status-pill').classList.add('is-recording');
      }
    });

    // Optional Live Speech-to-Text
    $('btn-speech-toggle').addEventListener('click', function () {
      var SpeechCtor = global.SpeechRecognition || global.webkitSpeechRecognition;
      if (!SpeechCtor) {
        showToast('当前浏览器不支持实时语音转文字（Chrome/Edge 支持较好），上方「🎙️ 开始录音」可正常录制音频！');
        return;
      }
      if (speechActive && speechRecognizer) {
        speechActive = false;
        speechRecognizer.stop();
        $('btn-speech-toggle').textContent = '🗣️ 边说边转文字';
        $('btn-speech-toggle').classList.remove('btn-recording-active');
        return;
      }
      speechRecognizer = new SpeechCtor();
      speechRecognizer.lang = 'zh-CN';
      speechRecognizer.continuous = true;
      speechRecognizer.interimResults = false;

      speechRecognizer.onresult = function (event) {
        var transcript = '';
        for (var i = event.resultIndex; i < event.results.length; i++) {
          if (event.results[i].isFinal) {
            transcript += event.results[i][0].transcript;
          }
        }
        if (transcript.trim()) {
          insertTextIntoMeetingNotes('• ' + transcript.trim());
        }
      };

      speechRecognizer.onerror = function () {
        speechActive = false;
        $('btn-speech-toggle').textContent = '🗣️ 边说边转文字';
        $('btn-speech-toggle').classList.remove('btn-recording-active');
      };

      speechRecognizer.onend = function () {
        if (speechActive) {
          try {
            speechRecognizer.start();
          } catch (err) {
            speechActive = false;
            $('btn-speech-toggle').textContent = '🗣️ 边说边转文字';
            $('btn-speech-toggle').classList.remove('btn-recording-active');
          }
        }
      };

      try {
        speechActive = true;
        speechRecognizer.start();
        $('btn-speech-toggle').textContent = '🛑 停止转写';
        $('btn-speech-toggle').classList.add('btn-recording-active');
        showToast('已开启实时语音转文字，说话即可自动记入会议要点 🗣️', 'success');
      } catch (err) {
        speechActive = false;
        showToast('未能启动语音识别，请确认麦克风权限', 'error');
      }
    });

    // File Upload & Drag-and-Drop (PDF / Word / Excel / Image / HTML / Shortcut)
    function handleMeetingFiles(fileList) {
      var files = Array.prototype.slice.call(fileList || []);
      if (!files.length) {
        return;
      }
      var tasks = files.map(function (file) {
        return vault.parseWebShortcut(file).then(function (extractedUrl) {
          if (extractedUrl) {
            meetingDraftAttachments.push({
              id: storage.uid('att'),
              kind: 'web',
              name: file.name.replace(/\.(webloc|url)$/i, ''),
              url: extractedUrl,
              size: 0,
              createdAt: new Date().toISOString()
            });
            return;
          }
          var attId = storage.uid('att');
          var kind = vault.classifyFile(file);
          return vault.saveBlob(attId, file).then(function () {
            meetingDraftAttachments.push({
              id: attId,
              kind: kind,
              name: file.name,
              mimeType: file.type || '',
              size: file.size || 0,
              createdAt: new Date().toISOString()
            });
          });
        });
      });

      Promise.all(tasks).then(function () {
        renderMeetingDraftAttachments();
        showToast('已添加 ' + files.length + ' 份资料到当前会议记录 📎', 'success');
      });
    }

    $('meeting-file-input').addEventListener('change', function (e) {
      handleMeetingFiles(e.target.files);
      e.target.value = '';
    });

    var dropzone = $('meeting-dropzone');
    dropzone.addEventListener('dragover', function (e) {
      e.preventDefault();
      dropzone.classList.add('drag-over');
    });
    dropzone.addEventListener('dragleave', function () {
      dropzone.classList.remove('drag-over');
    });
    dropzone.addEventListener('drop', function (e) {
      e.preventDefault();
      dropzone.classList.remove('drag-over');
      if (e.dataTransfer && e.dataTransfer.files) {
        handleMeetingFiles(e.dataTransfer.files);
      }
    });

    function addMeetingWebsiteLink() {
      var rawUrl = $('meeting-link-url').value;
      var validUrl = vault.normalizeWebsiteUrl(rawUrl);
      if (!validUrl) {
        showToast('请输入有效的网站地址（如 https://example.com）', 'error');
        return;
      }
      var customTitle = $('meeting-link-title').value.trim();
      var fallbackName = validUrl;
      try {
        fallbackName = new URL(validUrl).hostname;
      } catch (err) {
        // Keep full URL string.
      }
      meetingDraftAttachments.push({
        id: storage.uid('att'),
        kind: 'web',
        name: customTitle || fallbackName,
        url: validUrl,
        size: 0,
        createdAt: new Date().toISOString()
      });
      $('meeting-link-title').value = '';
      $('meeting-link-url').value = '';
      renderMeetingDraftAttachments();
      showToast('已添加参考网站链接 🌐', 'success');
    }

    $('btn-add-meeting-link').addEventListener('click', addMeetingWebsiteLink);
    $('meeting-link-url').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        addMeetingWebsiteLink();
      }
    });

    $('btn-save-meeting').addEventListener('click', function () {
      if (mediaRecorder && mediaRecorder.state !== 'inactive') {
        showToast('请先点击「⏹️ 结束录音」，等录音生成附件后再保存会议记录哦～', 'error');
        return;
      }
      var rawTitle = $('meeting-title-input').value.trim();
      var rawContent = $('meeting-notes-input').value.trim();
      if (!rawTitle && !rawContent && meetingDraftAttachments.length === 0) {
        showToast('先写点会议要点、录段音或传份资料再保存吧～', 'error');
        return;
      }
      var now = new Date();
      var defaultTitle =
        '会议记录 ' +
        storage.pad2(now.getMonth() + 1) +
        '/' +
        storage.pad2(now.getDate()) +
        ' ' +
        storage.pad2(now.getHours()) +
        ':' +
        storage.pad2(now.getMinutes());

      var memo = storage.normalizeMemo({
        id: storage.uid('memo'),
        title: rawTitle || defaultTitle,
        content: rawContent,
        color: meetingMemoColor,
        isMeeting: true,
        meetingTime: storage.toLocalDatetimeValue(now),
        attachments: meetingDraftAttachments.slice(),
        source: 'manual'
      });

      state.memos.unshift(memo);
      storage.saveState(state);

      $('meeting-title-input').value = '';
      $('meeting-notes-input').value = '';
      meetingDraftAttachments = [];
      renderMeetingDraftAttachments();
      renderMemos();
      showToast('会议记录已保存到备忘录 🎙️💗', 'success');
    });

    $('btn-meeting-to-gemini').addEventListener('click', function () {
      var title = $('meeting-title-input').value.trim();
      var notes = $('meeting-notes-input').value.trim();
      if (!notes && !title) {
        showToast('请先输入会议要点，再让 Gemini 帮你提取待办哦～', 'error');
        return;
      }
      var attSummary = meetingDraftAttachments.length
        ? '\n附带资料：' +
          meetingDraftAttachments
            .map(function (a) {
              return a.kind === 'web' ? a.name + '(' + a.url + ')' : a.name;
            })
            .join('、')
        : '';
      var combined = (title ? '会议主题：' + title + '\n' : '') + notes + attSummary;

      if (state.settings.apiKey) {
        switchGeminiMode('api');
        $('gemini-prompt-input').value = '请帮我从以下会议记录中提取待完成事项、已完成事项和重点备忘：\n' + combined;
        triggerGeminiGenerate();
      } else {
        switchGeminiMode('import');
        $('import-raw-input').value = notes || title;
        runImportParse(true);
        showToast('未配置 API Key，已用智能导入为你预览会议条目（可勾选确认加入）');
      }
    });

    // Modals close
    var closeBtns = document.querySelectorAll('[data-close-modal]');
    for (var c = 0; c < closeBtns.length; c++) {
      closeBtns[c].addEventListener('click', closeModal);
    }

    $('modal-backdrop').addEventListener('click', function (e) {
      if (e.target === $('modal-backdrop')) {
        closeModal();
      }
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        closeModal();
      }
    });

    // Edit Task Submit
    $('edit-task-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var id = $('edit-task-id').value;
      var task = state.tasks.find(function (t) { return t.id === id; });
      if (!task) {
        closeModal();
        return;
      }
      task.title = $('edit-task-title').value.trim() || task.title;
      task.priority = $('edit-task-priority').value;
      task.tag = $('edit-task-tag').value.trim();
      var newDue = $('edit-task-due').value;
      if (newDue !== task.dueAt) {
        task.notifiedAt = '';
      }
      task.dueAt = newDue;
      task.pinned = $('edit-task-pin').checked;
      storage.saveState(state);
      closeModal();
      renderAll();
      showToast('任务修改已保存 ✨', 'success');
    });

    // Edit Memo Submit
    $('edit-memo-colors').addEventListener('click', function (e) {
      if (e.target.classList.contains('color-dot')) {
        editMemoColor = e.target.dataset.color;
        updateColorDots($('edit-memo-colors'), editMemoColor);
      }
    });

    $('edit-memo-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var id = $('edit-memo-id').value;
      var memo = state.memos.find(function (m) { return m.id === id; });
      if (!memo) {
        closeModal();
        return;
      }
      memo.title = $('edit-memo-title').value.trim();
      memo.content = $('edit-memo-content').value.trim() || memo.content;
      memo.color = editMemoColor;
      memo.pinned = $('edit-memo-pin').checked;
      memo.updatedAt = new Date().toISOString();
      storage.saveState(state);
      closeModal();
      renderMemos();
      showToast('便签已更新 💗', 'success');
    });

    // Settings Modal Logic
    $('btn-toggle-key-vis').addEventListener('click', function () {
      var input = $('setting-api-key');
      var isHidden = input.type === 'password';
      input.type = isHidden ? 'text' : 'password';
      $('btn-toggle-key-vis').textContent = isHidden ? '🙈 隐藏' : '👁️ 显示';
    });

    $('setting-model-select').addEventListener('change', function (e) {
      var isCustom = e.target.value === 'custom';
      $('setting-model-custom').classList.toggle('hidden', !isCustom);
      if (isCustom) {
        $('setting-model-custom').focus();
      }
    });

    function runModelFetchAndTest(isTestButton) {
      var key = $('setting-api-key').value.trim();
      var resultEl = $('settings-test-result');
      resultEl.classList.remove('hidden', 'ok', 'err');
      resultEl.textContent = '正在连接 Gemini 并拉取可用模型列表...';

      gemini
        .fetchAvailableModels(key)
        .then(function (models) {
          if (models.length === 0) {
            throw new Error('已连接但未返回支持 generateContent 的模型');
          }
          state.settings.cachedModels = models;
          var currentSelection =
            $('setting-model-select').value === 'custom'
              ? $('setting-model-custom').value.trim()
              : $('setting-model-select').value;
          var isLegacySelection = /^gemini-2\.[05]-flash|banana/i.test(currentSelection);
          var nextModel = !isLegacySelection && models.indexOf(currentSelection) !== -1 ? currentSelection : models[0];
          populateModelDropdown(models, nextModel);

          resultEl.classList.add('ok');
          resultEl.textContent =
            (isTestButton ? '连接成功！' : '已刷新！') +
            '获取到 ' +
            models.length +
            ' 个可用模型，当前选中：' +
            nextModel;
        })
        .catch(function (err) {
          resultEl.classList.add('err');
          resultEl.textContent = err.message || '连接失败';
        });
    }

    $('btn-fetch-models').addEventListener('click', function () {
      runModelFetchAndTest(false);
    });

    $('btn-test-api').addEventListener('click', function () {
      runModelFetchAndTest(true);
    });

    $('settings-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var selected = $('setting-model-select').value;
      var chosenModel =
        selected === 'custom' ? $('setting-model-custom').value.trim() || 'gemini-3.5-flash-lite' : selected;

      state.settings.userName = $('setting-username').value.trim() || '小甜心';
      state.settings.apiKey = $('setting-api-key').value.trim();
      state.settings.model = chosenModel;
      storage.saveState(state);
      closeModal();
      updateClockAndGreeting();
      updateHeaderStatus();
      showToast('设置已保存 ✨', 'success');
    });

    // Backup & Restore
    $('btn-export-json').addEventListener('click', function () {
      var json = storage.exportBackupPayload(state);
      var blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var now = new Date();
      var filename =
        'pinkdesk-backup-' +
        now.getFullYear() +
        '-' +
        storage.pad2(now.getMonth() + 1) +
        '-' +
        storage.pad2(now.getDate()) +
        '.json';
      var a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showToast('备份文件已开始下载 💾', 'success');
    });

    $('input-import-json').addEventListener('change', function (e) {
      var file = e.target.files && e.target.files[0];
      if (!file) {
        return;
      }
      var reader = new FileReader();
      reader.onload = function () {
        try {
          var res = storage.mergeBackupPayload(state, String(reader.result || ''));
          closeModal();
          renderAll();
          showToast(
            '恢复成功！新增 ' + res.addedTasks + ' 条任务，' + res.addedMemos + ' 条备忘 🎀',
            'success'
          );
        } catch (err) {
          showToast('备份文件格式不对，恢复失败', 'error');
        } finally {
          e.target.value = '';
        }
      };
      reader.readAsText(file, 'utf-8');
    });

    $('btn-reset-all').addEventListener('click', function () {
      if (!global.confirm('确定要清空所有任务和备忘吗？建议先点「导出 JSON 备份文件」再清空哦！')) {
        return;
      }
      revokeCachedUrls(Object.keys(objectUrlCache));
      meetingDraftAttachments = [];
      renderMeetingDraftAttachments();
      vault.clearAll();
      var preservedSettings = state.settings;
      state = storage.createEmptyState();
      state.settings = preservedSettings;
      storage.saveState(state);
      closeModal();
      renderAll();
      showToast('工作台已清空，祝你全新出发 🌸');
    });
  }

  function runHeartbeat() {
    updateClockAndGreeting();
    var triggered = reminders.checkDueNotifications(state.tasks, state.settings, function (tasks) {
      tasks.forEach(function (t) {
        showToast('⏰ 到时间啦：' + t.title);
      });
    });
    if (triggered.length > 0) {
      storage.saveState(state);
    }
    renderReminders();
    renderTasks();
  }

  function init() {
    bindEvents();
    updateClockAndGreeting();
    renderAll();
    runHeartbeat();
    setInterval(runHeartbeat, 15000);
  }

  document.addEventListener('DOMContentLoaded', init);
})(window);
