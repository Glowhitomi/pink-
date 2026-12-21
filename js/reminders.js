(function (global) {
  'use strict';

  var PRIORITY_WEIGHT = { high: 3, medium: 2, low: 1 };
  var TWO_HOURS_MS = 2 * 60 * 60 * 1000;
  var ONE_DAY_MS = 24 * 60 * 60 * 1000;

  function isSameLocalDay(a, b) {
    return (
      a.getFullYear() === b.getFullYear() &&
      a.getMonth() === b.getMonth() &&
      a.getDate() === b.getDate()
    );
  }

  function formatTimeShort(date) {
    var pad2 = global.PinkDesk.storage.pad2;
    return pad2(date.getHours()) + ':' + pad2(date.getMinutes());
  }

  function formatDurationShort(ms) {
    var totalMinutes = Math.max(1, Math.round(Math.abs(ms) / 60000));
    if (totalMinutes < 60) {
      return totalMinutes + ' 分钟';
    }
    var hours = Math.floor(totalMinutes / 60);
    var mins = totalMinutes % 60;
    if (hours < 24) {
      return mins > 0 ? hours + ' 小时 ' + mins + ' 分' : hours + ' 小时';
    }
    var days = Math.floor(hours / 24);
    return days + ' 天';
  }

  function evaluateDueStatus(task, now) {
    var current = now || new Date();
    if (!task || !task.dueAt) {
      return { status: 'none', label: '', diffMs: Infinity, dueDate: null };
    }
    var dueDate = global.PinkDesk.storage.parseLocalDate(task.dueAt);
    if (!dueDate) {
      return { status: 'none', label: '', diffMs: Infinity, dueDate: null };
    }

    var diffMs = dueDate.getTime() - current.getTime();
    if (task.completed) {
      return {
        status: 'done',
        label: (dueDate.getMonth() + 1) + '/' + dueDate.getDate() + ' ' + formatTimeShort(dueDate),
        diffMs: diffMs,
        dueDate: dueDate
      };
    }

    if (diffMs < 0) {
      return {
        status: 'overdue',
        label: '已逾期 ' + formatDurationShort(diffMs),
        diffMs: diffMs,
        dueDate: dueDate
      };
    }

    if (diffMs <= TWO_HOURS_MS) {
      return {
        status: 'soon',
        label: '还有 ' + formatDurationShort(diffMs),
        diffMs: diffMs,
        dueDate: dueDate
      };
    }

    if (isSameLocalDay(dueDate, current)) {
      return {
        status: 'today',
        label: '今天 ' + formatTimeShort(dueDate),
        diffMs: diffMs,
        dueDate: dueDate
      };
    }

    var tomorrow = new Date(current.getFullYear(), current.getMonth(), current.getDate() + 1);
    if (isSameLocalDay(dueDate, tomorrow)) {
      return {
        status: 'upcoming',
        label: '明天 ' + formatTimeShort(dueDate),
        diffMs: diffMs,
        dueDate: dueDate
      };
    }

    return {
      status: 'upcoming',
      label: (dueDate.getMonth() + 1) + '/' + dueDate.getDate() + ' ' + formatTimeShort(dueDate),
      diffMs: diffMs,
      dueDate: dueDate
    };
  }

  function getReminderTasks(tasks, now) {
    var current = now || new Date();
    var list = [];

    tasks.forEach(function (task) {
      if (task.completed) {
        return;
      }
      var dueInfo = evaluateDueStatus(task, current);
      var shouldRemind =
        task.pinned ||
        dueInfo.status === 'overdue' ||
        dueInfo.status === 'soon' ||
        dueInfo.status === 'today';

      if (shouldRemind) {
        list.push({ task: task, dueInfo: dueInfo });
      }
    });

    var statusScore = { overdue: 4, soon: 3, today: 2, upcoming: 1, none: 0 };
    list.sort(function (a, b) {
      var sa = statusScore[a.dueInfo.status] || 0;
      var sb = statusScore[b.dueInfo.status] || 0;
      if (sa !== sb) {
        return sb - sa;
      }
      if (a.task.pinned !== b.task.pinned) {
        return a.task.pinned ? -1 : 1;
      }
      if (a.dueInfo.diffMs !== b.dueInfo.diffMs) {
        return a.dueInfo.diffMs - b.dueInfo.diffMs;
      }
      return (PRIORITY_WEIGHT[b.task.priority] || 0) - (PRIORITY_WEIGHT[a.task.priority] || 0);
    });

    return list;
  }

  /**
   * Plays a gentle three-note chime using Web Audio API (no external audio assets needed).
   */
  function playGentleChime() {
    try {
      var AudioCtx = global.AudioContext || global.webkitAudioContext;
      if (!AudioCtx) {
        return;
      }
      var ctx = new AudioCtx();
      var notes = [523.25, 659.25, 783.99]; // C5, E5, G5
      var start = ctx.currentTime;

      notes.forEach(function (freq, index) {
        var osc = ctx.createOscillator();
        var gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, start + index * 0.11);
        gain.gain.setValueAtTime(0.001, start + index * 0.11);
        gain.gain.exponentialRampToValueAtTime(0.075, start + index * 0.11 + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.001, start + index * 0.11 + 0.35);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start + index * 0.11);
        osc.stop(start + index * 0.11 + 0.38);
      });

      setTimeout(function () {
        if (ctx && typeof ctx.close === 'function') {
          ctx.close().catch(function () {});
        }
      }, 1000);
    } catch (err) {
      // AudioContext can be restricted prior to user interaction; fail silently.
    }
  }

  function getNotificationState() {
    if (!('Notification' in global)) {
      return 'unsupported';
    }
    if (!global.isSecureContext && global.location && global.location.protocol === 'file:') {
      return 'file_restricted';
    }
    return global.Notification.permission; // 'default' | 'granted' | 'denied'
  }

  function requestDesktopPermission() {
    if (!('Notification' in global)) {
      return Promise.resolve('unsupported');
    }
    try {
      return global.Notification.requestPermission().catch(function () {
        return getNotificationState();
      });
    } catch (err) {
      return Promise.resolve(getNotificationState());
    }
  }

  function sendDesktopNotification(title, body) {
    if (getNotificationState() !== 'granted') {
      return false;
    }
    try {
      new global.Notification(title, {
        body: body,
        tag: 'pinkdesk-reminder-' + Date.now()
      });
      return true;
    } catch (err) {
      return false;
    }
  }

  /**
   * Checks pending tasks with dueAt and fires due notifications once per task.
   */
  function checkDueNotifications(tasks, settings, onTrigger) {
    var now = new Date();
    var nowMs = now.getTime();
    var triggered = [];

    tasks.forEach(function (task) {
      if (task.completed || !task.dueAt || task.notifiedAt) {
        return;
      }
      var dueDate = global.PinkDesk.storage.parseLocalDate(task.dueAt);
      if (!dueDate) {
        return;
      }
      var diff = dueDate.getTime() - nowMs;
      // Trigger within 60s before due time and up to 24h after due time.
      if (diff <= 60000 && diff > -ONE_DAY_MS) {
        task.notifiedAt = now.toISOString();
        triggered.push(task);
      }
    });

    if (triggered.length > 0) {
      if (settings && settings.soundEnabled) {
        playGentleChime();
      }
      triggered.forEach(function (task) {
        sendDesktopNotification('PinkDesk 任务提醒 🎀', task.title);
      });
      if (typeof onTrigger === 'function') {
        onTrigger(triggered);
      }
    }

    return triggered;
  }

  global.PinkDesk = global.PinkDesk || {};
  global.PinkDesk.reminders = {
    isSameLocalDay: isSameLocalDay,
    evaluateDueStatus: evaluateDueStatus,
    getReminderTasks: getReminderTasks,
    playGentleChime: playGentleChime,
    getNotificationState: getNotificationState,
    requestDesktopPermission: requestDesktopPermission,
    sendDesktopNotification: sendDesktopNotification,
    checkDueNotifications: checkDueNotifications
  };
})(window);
