(function (global) {
  'use strict';

  var STORAGE_KEY = 'pinkdesk_workbench_v1';
  var memoryFallback = null;

  var VALID_PRIORITIES = { high: true, medium: true, low: true };
  var VALID_COLORS = { pink: true, peach: true, lavender: true, butter: true };
  var VALID_ATTACHMENT_KINDS = {
    audio: true,
    image: true,
    pdf: true,
    word: true,
    excel: true,
    web: true,
    other: true
  };

  function pad2(num) {
    return String(num).padStart(2, '0');
  }

  /**
   * Formats a Date object as local YYYY-MM-DDTHH:mm (safe for datetime-local inputs).
   */
  function toLocalDatetimeValue(date) {
    if (!(date instanceof Date) || isNaN(date.getTime())) {
      return '';
    }
    return (
      date.getFullYear() +
      '-' +
      pad2(date.getMonth() + 1) +
      '-' +
      pad2(date.getDate()) +
      'T' +
      pad2(date.getHours()) +
      ':' +
      pad2(date.getMinutes())
    );
  }

  /**
   * Parses local YYYY-MM-DDTHH:mm or ISO datetime strings into a Date object, or null.
   */
  function parseLocalDate(str) {
    if (!str || typeof str !== 'string') {
      return null;
    }
    var trimmed = str.trim();
    var match = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/.exec(trimmed);
    if (match) {
      var year = Number(match[1]);
      var month = Number(match[2]) - 1;
      var day = Number(match[3]);
      var hour = match[4] !== undefined ? Number(match[4]) : 9;
      var minute = match[5] !== undefined ? Number(match[5]) : 0;
      var second = match[6] !== undefined ? Number(match[6]) : 0;
      var dt = new Date(year, month, day, hour, minute, second);
      return isNaN(dt.getTime()) ? null : dt;
    }
    var fallback = new Date(trimmed);
    return isNaN(fallback.getTime()) ? null : fallback;
  }

  function uid(prefix) {
    return (
      (prefix || 'id') +
      '_' +
      Date.now().toString(36) +
      '_' +
      Math.random().toString(36).slice(2, 7)
    );
  }

  function normalizeDueAt(raw) {
    if (!raw) {
      return '';
    }
    var parsed = parseLocalDate(String(raw));
    return parsed ? toLocalDatetimeValue(parsed) : '';
  }

  function normalizeTask(raw) {
    var nowIso = new Date().toISOString();
    var completed = Boolean(raw && raw.completed);
    return {
      id: raw && raw.id ? String(raw.id) : uid('task'),
      title: raw && raw.title ? String(raw.title).trim().slice(0, 160) : '未命名任务',
      completed: completed,
      completedAt: completed ? (raw && raw.completedAt ? String(raw.completedAt) : nowIso) : '',
      priority: raw && VALID_PRIORITIES[raw.priority] ? raw.priority : 'medium',
      dueAt: normalizeDueAt(raw && raw.dueAt),
      pinned: Boolean(raw && raw.pinned),
      tag: raw && raw.tag ? String(raw.tag).trim().slice(0, 20) : '',
      source: raw && raw.source === 'gemini' ? 'gemini' : 'manual',
      createdAt: raw && raw.createdAt ? String(raw.createdAt) : nowIso,
      notifiedAt: raw && raw.notifiedAt ? String(raw.notifiedAt) : ''
    };
  }

  function normalizeAttachment(raw) {
    if (!raw || typeof raw !== 'object') {
      return null;
    }
    var kind = VALID_ATTACHMENT_KINDS[raw.kind] ? raw.kind : 'other';
    return {
      id: raw.id ? String(raw.id) : uid('att'),
      kind: kind,
      name: raw.name ? String(raw.name).trim().slice(0, 120) : '未命名附件',
      mimeType: raw.mimeType ? String(raw.mimeType).slice(0, 120) : '',
      size: Number(raw.size) || 0,
      url: raw.url ? String(raw.url).trim() : '',
      durationSec: Number(raw.durationSec) || 0,
      createdAt: raw.createdAt ? String(raw.createdAt) : new Date().toISOString()
    };
  }

  function hasMemoPayload(m) {
    return Boolean(
      (m && m.content && m.content.length > 0) ||
      (m && m.title && m.title.length > 0) ||
      (m && Array.isArray(m.attachments) && m.attachments.length > 0)
    );
  }

  function normalizeMemo(raw) {
    var nowIso = new Date().toISOString();
    var rawAttachments = Array.isArray(raw && raw.attachments) ? raw.attachments : [];
    var attachments = rawAttachments.map(normalizeAttachment).filter(Boolean);
    return {
      id: raw && raw.id ? String(raw.id) : uid('memo'),
      title: raw && raw.title ? String(raw.title).trim().slice(0, 60) : '',
      content: raw && raw.content ? String(raw.content).trim() : '',
      color: raw && VALID_COLORS[raw.color] ? raw.color : 'pink',
      pinned: Boolean(raw && raw.pinned),
      isMeeting: Boolean(raw && raw.isMeeting),
      meetingTime: raw && raw.meetingTime ? String(raw.meetingTime) : '',
      attachments: attachments,
      source: raw && raw.source === 'gemini' ? 'gemini' : 'manual',
      createdAt: raw && raw.createdAt ? String(raw.createdAt) : nowIso,
      updatedAt: raw && raw.updatedAt ? String(raw.updatedAt) : nowIso
    };
  }

  function defaultSettings() {
    return {
      apiKey: '',
      model: 'gemini-3.5-flash-lite',
      cachedModels: [],
      soundEnabled: true,
      userName: '小甜心'
    };
  }

  function normalizeState(raw) {
    var defaults = defaultSettings();
    var rawSettings = (raw && raw.settings) || {};
    var tasks = Array.isArray(raw && raw.tasks) ? raw.tasks.map(normalizeTask) : [];
    var memos = Array.isArray(raw && raw.memos)
      ? raw.memos.map(normalizeMemo).filter(hasMemoPayload)
      : [];

    return {
      version: 1,
      tasks: tasks,
      memos: memos,
      settings: {
        apiKey: typeof rawSettings.apiKey === 'string' ? rawSettings.apiKey.trim() : defaults.apiKey,
        model: typeof rawSettings.model === 'string' && rawSettings.model.trim()
          ? rawSettings.model.trim()
          : defaults.model,
        cachedModels: Array.isArray(rawSettings.cachedModels) ? rawSettings.cachedModels : [],
        soundEnabled: rawSettings.soundEnabled !== false,
        userName: typeof rawSettings.userName === 'string' && rawSettings.userName.trim()
          ? rawSettings.userName.trim().slice(0, 20)
          : defaults.userName
      },
      geminiHistory: Array.isArray(raw && raw.geminiHistory) ? raw.geminiHistory.slice(0, 8) : []
    };
  }

  /**
   * Generates friendly starter items only on the very first visit.
   */
  function createStarterState() {
    var now = new Date();
    var inTwoHours = new Date(now.getTime() + 2 * 60 * 60 * 1000);
    var todayEvening = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 18, 0, 0);
    if (todayEvening.getTime() <= now.getTime()) {
      todayEvening = new Date(now.getTime() + 4 * 60 * 60 * 1000);
    }

    return normalizeState({
      tasks: [
        {
          id: uid('task'),
          title: '点击右上角「🔔 开启桌面提醒」，重要截止时间就不会忘记啦',
          completed: false,
          priority: 'high',
          dueAt: toLocalDatetimeValue(inTwoHours),
          pinned: true,
          tag: '新手指引',
          source: 'manual'
        },
        {
          id: uid('task'),
          title: '试试右侧「Gemini 联动小助手」，把工作内容拆成待办与已完成',
          completed: false,
          priority: 'medium',
          dueAt: toLocalDatetimeValue(todayEvening),
          pinned: false,
          tag: '工作',
          source: 'gemini'
        },
        {
          id: uid('task'),
          title: '开启自己的专属粉色工作台',
          completed: true,
          completedAt: now.toISOString(),
          priority: 'low',
          tag: '日常',
          source: 'manual'
        }
      ],
      memos: [
        {
          id: uid('memo'),
          title: '欢迎来到 PinkDesk ✨',
          content: '记不住的小事就丢进备忘录！鼠标点一下「转为待办」就能立刻变成任务表里的执行项～',
          color: 'pink',
          pinned: true
        },
        {
          id: uid('memo'),
          title: 'Gemini 双模式提示',
          content: '• 有 API Key：点「AI 直接生成」\n• 无 Key 用官网聊天：切到「聊天导入」一键解析！',
          color: 'peach',
          pinned: false
        }
      ],
      settings: defaultSettings()
    });
  }

  function loadState() {
    try {
      var raw = global.localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        var starter = createStarterState();
        saveState(starter);
        return starter;
      }
      return normalizeState(JSON.parse(raw));
    } catch (err) {
      if (memoryFallback) {
        return normalizeState(memoryFallback);
      }
      memoryFallback = createStarterState();
      return memoryFallback;
    }
  }

  function saveState(state) {
    var normalized = normalizeState(state);
    memoryFallback = normalized;
    try {
      global.localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
    } catch (err) {
      // Ignore storage quota / privacy mode errors cleanly; memoryFallback keeps session alive.
    }
    return normalized;
  }

  /**
   * Inserts a parsed batch of todos, completed tasks, and memos into state, recording an undo entry.
   */
  function applyBatchItems(state, batch, sourceLabel) {
    var nowIso = new Date().toISOString();
    var addedTaskIds = [];
    var addedMemoIds = [];
    var addedTodoCount = 0;
    var addedDoneCount = 0;
    var addedMemoCount = 0;

    var todos = Array.isArray(batch.todos) ? batch.todos : [];
    var done = Array.isArray(batch.done) ? batch.done : [];
    var memos = Array.isArray(batch.memos) ? batch.memos : [];

    for (var i = todos.length - 1; i >= 0; i--) {
      var t = todos[i];
      if (!t || !String(t.title || '').trim()) {
        continue;
      }
      var task = normalizeTask({
        id: uid('task'),
        title: t.title,
        completed: false,
        priority: t.priority || 'medium',
        dueAt: t.dueAt || '',
        pinned: Boolean(t.remind || t.pinned),
        tag: t.tag || 'Gemini',
        source: 'gemini',
        createdAt: nowIso
      });
      state.tasks.unshift(task);
      addedTaskIds.push(task.id);
      addedTodoCount += 1;
    }

    for (var j = done.length - 1; j >= 0; j--) {
      var d = done[j];
      if (!d || !String(d.title || '').trim()) {
        continue;
      }
      var doneTask = normalizeTask({
        id: uid('task'),
        title: d.title,
        completed: true,
        completedAt: nowIso,
        priority: d.priority || 'medium',
        dueAt: '',
        pinned: false,
        tag: d.tag || 'Gemini',
        source: 'gemini',
        createdAt: nowIso
      });
      state.tasks.unshift(doneTask);
      addedTaskIds.push(doneTask.id);
      addedDoneCount += 1;
    }

    for (var k = memos.length - 1; k >= 0; k--) {
      var m = memos[k];
      if (!m || !String(m.content || m.title || '').trim()) {
        continue;
      }
      var memo = normalizeMemo({
        id: uid('memo'),
        title: m.title || '',
        content: m.content || m.title || '',
        color: m.color || 'pink',
        pinned: Boolean(m.pinned),
        source: 'gemini',
        createdAt: nowIso,
        updatedAt: nowIso
      });
      state.memos.unshift(memo);
      addedMemoIds.push(memo.id);
      addedMemoCount += 1;
    }

    var historyEntry = {
      id: uid('batch'),
      timestamp: nowIso,
      label: sourceLabel || 'Gemini',
      taskIds: addedTaskIds,
      memoIds: addedMemoIds
    };
    state.geminiHistory.unshift(historyEntry);
    state.geminiHistory = state.geminiHistory.slice(0, 8);

    saveState(state);

    return {
      historyId: historyEntry.id,
      addedTodoCount: addedTodoCount,
      addedDoneCount: addedDoneCount,
      addedMemoCount: addedMemoCount,
      addedTaskIds: addedTaskIds,
      addedMemoIds: addedMemoIds
    };
  }

  function undoBatch(state, historyId) {
    var idx = state.geminiHistory.findIndex(function (h) {
      return h.id === historyId;
    });
    if (idx === -1) {
      return false;
    }
    var entry = state.geminiHistory[idx];
    var taskIdSet = {};
    var memoIdSet = {};
    entry.taskIds.forEach(function (id) {
      taskIdSet[id] = true;
    });
    entry.memoIds.forEach(function (id) {
      memoIdSet[id] = true;
    });

    state.tasks = state.tasks.filter(function (t) {
      return !taskIdSet[t.id];
    });
    state.memos = state.memos.filter(function (m) {
      return !memoIdSet[m.id];
    });
    state.geminiHistory.splice(idx, 1);
    saveState(state);
    return true;
  }

  function exportBackupPayload(state) {
    return JSON.stringify(
      {
        app: 'PinkDesk',
        exportedAt: new Date().toISOString(),
        version: 1,
        tasks: state.tasks,
        memos: state.memos,
        settings: {
          userName: state.settings.userName,
          model: state.settings.model,
          soundEnabled: state.settings.soundEnabled
          // Intentionally omit apiKey from exported backup file for safety.
        }
      },
      null,
      2
    );
  }

  function mergeBackupPayload(state, jsonText) {
    var parsed = JSON.parse(jsonText);
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('备份文件格式无效');
    }
    var incomingTasks = Array.isArray(parsed.tasks) ? parsed.tasks.map(normalizeTask) : [];
    var incomingMemos = Array.isArray(parsed.memos)
      ? parsed.memos.map(normalizeMemo).filter(hasMemoPayload)
      : [];

    var existingTaskIds = {};
    state.tasks.forEach(function (t) {
      existingTaskIds[t.id] = true;
    });
    var existingMemoIds = {};
    state.memos.forEach(function (m) {
      existingMemoIds[m.id] = true;
    });

    var addedTasks = 0;
    incomingTasks.forEach(function (t) {
      if (!existingTaskIds[t.id]) {
        state.tasks.push(t);
        addedTasks += 1;
      }
    });

    var addedMemos = 0;
    incomingMemos.forEach(function (m) {
      if (!existingMemoIds[m.id]) {
        state.memos.push(m);
        addedMemos += 1;
      }
    });

    saveState(state);
    return { addedTasks: addedTasks, addedMemos: addedMemos };
  }

  global.PinkDesk = global.PinkDesk || {};
  global.PinkDesk.storage = {
    uid: uid,
    pad2: pad2,
    toLocalDatetimeValue: toLocalDatetimeValue,
    parseLocalDate: parseLocalDate,
    normalizeTask: normalizeTask,
    normalizeMemo: normalizeMemo,
    loadState: loadState,
    saveState: saveState,
    createEmptyState: function () {
      return normalizeState({
        tasks: [],
        memos: [],
        settings: defaultSettings()
      });
    },
    applyBatchItems: applyBatchItems,
    undoBatch: undoBatch,
    exportBackupPayload: exportBackupPayload,
    mergeBackupPayload: mergeBackupPayload
  };
})(window);
