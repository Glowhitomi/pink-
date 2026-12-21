(function (global) {
  'use strict';

  var API_BASE = 'https://generativelanguage.googleapis.com/v1beta';

  var MAGIC_CHAT_PROMPT = [
    '请把我们刚才讨论的工作内容，整理成我的个人工作台可导入格式。',
    '要求：严格只输出一个 JSON 代码块，包含 3 个数组：',
    '- todos: 待完成事项（每项含 title, priority["high"/"medium"/"low"], dueAt["YYYY-MM-DDTHH:mm" 或 ""], remind[true/false], tag）',
    '- done: 已完成事项（每项含 title, tag）',
    '- memos: 备忘录（每项含 title, content, color["pink"/"peach"/"lavender"/"butter"]）',
    '',
    '格式示例：',
    '```json',
    '{',
    '  "todos": [{"title": "下午3点前发送周报", "priority": "high", "dueAt": "", "remind": true, "tag": "工作"}],',
    '  "done": [{"title": "核对上午数据", "tag": "工作"}],',
    '  "memos": [{"title": "会议要点", "content": "周五前需发确认函给客户", "color": "pink"}]',
    '}',
    '```'
  ].join('\n');

  function getMagicPrompt() {
    return MAGIC_CHAT_PROMPT;
  }

  function extractInlineDueAt(text, referenceDate) {
    var now = referenceDate || new Date();
    var storage = global.PinkDesk.storage;
    var pad2 = storage.pad2;

    // Explicit YYYY-MM-DD HH:mm
    var fullMatch = /(\d{4})-(\d{1,2})-(\d{1,2})[T\s](\d{1,2}):(\d{2})/.exec(text);
    if (fullMatch) {
      return (
        fullMatch[1] +
        '-' +
        pad2(fullMatch[2]) +
        '-' +
        pad2(fullMatch[3]) +
        'T' +
        pad2(fullMatch[4]) +
        ':' +
        fullMatch[5]
      );
    }

    // Relative Chinese day + time like 今天 15:30 / 明天上午10点 / 后天 14:00
    var dayOffset = null;
    if (/今天|今日/.test(text)) {
      dayOffset = 0;
    } else if (/明天|明日/.test(text)) {
      dayOffset = 1;
    } else if (/后天/.test(text)) {
      dayOffset = 2;
    }

    var hmMatch = /(\d{1,2}):(\d{2})/.exec(text);
    var cnHourMatch = /(早上|上午|中午|下午|晚上|晚间)?\s*(\d{1,2})\s*[点时](?:(\d{1,2})分?|半)?/.exec(text);

    var hour = null;
    var minute = 0;

    if (hmMatch) {
      hour = Number(hmMatch[1]);
      minute = Number(hmMatch[2]);
    } else if (cnHourMatch) {
      hour = Number(cnHourMatch[2]);
      var period = cnHourMatch[1] || '';
      if ((period === '下午' || period === '晚上' || period === '晚间') && hour < 12) {
        hour += 12;
      } else if (period === '中午' && hour < 11) {
        hour += 12;
      }
      if (cnHourMatch[3]) {
        minute = Number(cnHourMatch[3]);
      } else if (cnHourMatch[0].indexOf('半') !== -1) {
        minute = 30;
      }
    }

    if (dayOffset !== null || hour !== null) {
      var target = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() + (dayOffset || 0),
        hour !== null ? Math.min(23, Math.max(0, hour)) : 18,
        Math.min(59, Math.max(0, minute)),
        0
      );
      return storage.toLocalDatetimeValue(target);
    }

    return '';
  }

  function normalizePriority(val, textHint) {
    var lower = String(val || '').toLowerCase().trim();
    if (lower === 'high' || lower === 'urgent' || lower === '高' || lower === '紧急') {
      return 'high';
    }
    if (lower === 'low' || lower === '低') {
      return 'low';
    }
    if (lower === 'medium' || lower === 'normal' || lower === '中' || lower === '普通') {
      return 'medium';
    }
    var hint = String(textHint || '');
    if (/【高】|\[高\]|【紧急】|\[紧急\]|紧急|重要|🔥|🍓|!{2,}/.test(hint)) {
      return 'high';
    }
    if (/【低】|\[低\]|缓缓|不急/.test(hint)) {
      return 'low';
    }
    return 'medium';
  }

  function normalizeColor(val) {
    var lower = String(val || '').toLowerCase().trim();
    if (lower === 'peach' || lower === 'lavender' || lower === 'butter' || lower === 'pink') {
      return lower;
    }
    return 'pink';
  }

  function cleanTaskTitle(raw) {
    return String(raw || '')
      .replace(/【(?:高|中|低|紧急|提醒|置顶|重要)】/g, '')
      .replace(/\[(?:高|中|低|紧急|提醒|置顶|重要)\]/g, '')
      .replace(/[📌🔥🍓✅☑]/g, '')
      .trim()
      .slice(0, 160);
  }

  function extractInlineTag(text) {
    var hashMatch = /#([^\s#]{1,16})/.exec(text);
    if (hashMatch) {
      return hashMatch[1];
    }
    var bracketMatch = /【([^】]{1,12})】/.exec(text);
    if (bracketMatch && !/高|中|低|紧急|提醒|置顶|重要/.test(bracketMatch[1])) {
      return bracketMatch[1];
    }
    return '';
  }

  function normalizeBatchObject(obj, referenceDate) {
    var result = { todos: [], done: [], memos: [] };
    if (!obj || typeof obj !== 'object') {
      return result;
    }

    if (Array.isArray(obj)) {
      obj.forEach(function (item) {
        if (!item) {
          return;
        }
        if (typeof item === 'string') {
          result.todos.push({ title: cleanTaskTitle(item), priority: 'medium', dueAt: '', remind: false, tag: 'Gemini' });
          return;
        }
        var kind = String(item.type || item.category || '').toLowerCase();
        var status = String(item.status || '').toLowerCase();
        if (kind === 'memo' || kind === 'note') {
          result.memos.push({
            title: String(item.title || '').trim(),
            content: String(item.content || item.text || item.title || '').trim(),
            color: normalizeColor(item.color)
          });
        } else if (item.completed === true || item.done === true || status === 'done' || status === 'completed') {
          result.done.push({
            title: cleanTaskTitle(item.title || item.content || item.text),
            tag: String(item.tag || 'Gemini').trim()
          });
        } else {
          var rawTitle = String(item.title || item.content || item.text || '').trim();
          if (rawTitle) {
            result.todos.push({
              title: cleanTaskTitle(rawTitle),
              priority: normalizePriority(item.priority, rawTitle),
              dueAt: item.dueAt ? String(item.dueAt) : extractInlineDueAt(rawTitle, referenceDate),
              remind: Boolean(item.remind || item.pinned),
              tag: String(item.tag || 'Gemini').trim()
            });
          }
        }
      });
      return result;
    }

    var rawTodos = obj.todos || obj.todo || obj.pending || obj.tasks || obj['待完成'] || obj['待完成事项'] || obj['待办'] || [];
    var rawDone = obj.done || obj.completed || obj['已完成'] || obj['已完成事项'] || [];
    var rawMemos = obj.memos || obj.memo || obj.notes || obj['备忘录'] || obj['备忘'] || [];

    if (Array.isArray(rawTodos)) {
      rawTodos.forEach(function (item) {
        if (typeof item === 'string') {
          var titleStr = cleanTaskTitle(item);
          if (titleStr) {
            result.todos.push({
              title: titleStr,
              priority: normalizePriority('', item),
              dueAt: extractInlineDueAt(item, referenceDate),
              remind: /提醒|置顶|📌/.test(item),
              tag: extractInlineTag(item) || 'Gemini'
            });
          }
          return;
        }
        if (item && (item.title || item.text || item.content)) {
          var title = cleanTaskTitle(item.title || item.text || item.content);
          if (title) {
            result.todos.push({
              title: title,
              priority: normalizePriority(item.priority, title),
              dueAt: item.dueAt ? String(item.dueAt) : extractInlineDueAt(title, referenceDate),
              remind: Boolean(item.remind || item.pinned),
              tag: String(item.tag || 'Gemini').trim()
            });
          }
        }
      });
    }

    if (Array.isArray(rawDone)) {
      rawDone.forEach(function (item) {
        if (typeof item === 'string') {
          var dTitle = cleanTaskTitle(item);
          if (dTitle) {
            result.done.push({ title: dTitle, tag: extractInlineTag(item) || 'Gemini' });
          }
          return;
        }
        if (item && (item.title || item.text || item.content)) {
          var t = cleanTaskTitle(item.title || item.text || item.content);
          if (t) {
            result.done.push({ title: t, tag: String(item.tag || 'Gemini').trim() });
          }
        }
      });
    }

    if (Array.isArray(rawMemos)) {
      rawMemos.forEach(function (item) {
        if (typeof item === 'string') {
          var c = item.trim();
          if (c) {
            result.memos.push({ title: '', content: c, color: 'pink' });
          }
          return;
        }
        if (item && (item.content || item.text || item.title)) {
          result.memos.push({
            title: String(item.title || '').trim().slice(0, 60),
            content: String(item.content || item.text || item.title || '').trim(),
            color: normalizeColor(item.color)
          });
        }
      });
    }

    return result;
  }

  function tryExtractJson(rawText) {
    var trimmed = String(rawText || '').trim();
    if (!trimmed) {
      return null;
    }

    // Try fenced code blocks first.
    var fenceRegex = /```(?:json)?\s*([\s\S]*?)```/gi;
    var fenceMatch;
    while ((fenceMatch = fenceRegex.exec(trimmed)) !== null) {
      try {
        return JSON.parse(fenceMatch[1].trim());
      } catch (err) {
        // Keep searching next block.
      }
    }

    // Try direct JSON parse.
    if (trimmed[0] === '{' || trimmed[0] === '[') {
      try {
        return JSON.parse(trimmed);
      } catch (err) {
        // Fall through to substring search.
      }
    }

    // Try extracting outermost {...} block.
    var firstBrace = trimmed.indexOf('{');
    var lastBrace = trimmed.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      try {
        return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
      } catch (err) {
        // Not valid JSON.
      }
    }

    return null;
  }

  /**
   * Parses Gemini replies (JSON, Markdown checklists, or plain Chinese lists) into workbench items.
   */
  function parseImportedText(rawText, referenceDate) {
    var refDate = referenceDate || new Date();
    var jsonCandidate = tryExtractJson(rawText);
    if (jsonCandidate) {
      var normalized = normalizeBatchObject(jsonCandidate, refDate);
      if (normalized.todos.length || normalized.done.length || normalized.memos.length) {
        return normalized;
      }
    }

    var result = { todos: [], done: [], memos: [] };
    var lines = String(rawText || '').split(/\r?\n/);
    var currentSection = 'todos';

    lines.forEach(function (rawLine) {
      var line = rawLine.trim();
      if (!line || /^```/.test(line)) {
        return;
      }

      // Check section heading switches.
      var headingCandidate = line.replace(/^#{1,6}\s*/, '').replace(/[:：\s]+$/, '');
      if (
        /^#{1,6}\s+/.test(line) ||
        (/^(待完成(?:事项)?|待办(?:事项)?|工作任务|To-?Do|已完成(?:事项)?|完成事项|Done|Completed|备忘录?|提醒备忘|笔记|Memos?|Notes?)[:：]?$/i.test(
          line
        ))
      ) {
        if (/已完成|完成事项|done|completed/i.test(headingCandidate)) {
          currentSection = 'done';
          return;
        }
        if (/备忘|笔记|memo|note/i.test(headingCandidate)) {
          currentSection = 'memos';
          return;
        }
        if (/待完成|待办|任务|to-?do/i.test(headingCandidate)) {
          currentSection = 'todos';
          return;
        }
      }

      var isChecked = /^(?:[-*+•]|\d+[.、)])?\s*\[[xX]\]|^✅|^☑/.test(line);
      var isUnchecked = /^(?:[-*+•]|\d+[.、)])?\s*\[\s\]|^☐/.test(line);

      // Strip leading list markers & checkboxes.
      var cleaned = line
        .replace(/^(?:[-*+•]|\d+[.、)])\s*/, '')
        .replace(/^\[[xX\s]\]\s*/, '')
        .replace(/^[☐✅☑]\s*/, '')
        .trim();

      if (!cleaned) {
        return;
      }

      if (isChecked || (!isUnchecked && currentSection === 'done')) {
        result.done.push({
          title: cleanTaskTitle(cleaned),
          tag: extractInlineTag(cleaned) || 'Gemini'
        });
        return;
      }

      if (!isUnchecked && currentSection === 'memos') {
        var colonSplit = /^([^：:]{1,22})[：:]\s*(.+)$/.exec(cleaned);
        if (colonSplit) {
          result.memos.push({
            title: colonSplit[1].trim(),
            content: colonSplit[2].trim(),
            color: 'pink'
          });
        } else {
          result.memos.push({
            title: '',
            content: cleaned,
            color: 'pink'
          });
        }
        return;
      }

      // Default to pending todo item.
      var dueAt = extractInlineDueAt(cleaned, refDate);
      var hasRemindHint = /【提醒】|\[提醒\]|【置顶】|\[置顶\]|📌/.test(cleaned);
      var priority = normalizePriority('', cleaned);
      var tag = extractInlineTag(cleaned) || 'Gemini';
      var title = cleanTaskTitle(cleaned);

      if (title) {
        result.todos.push({
          title: title,
          priority: priority,
          dueAt: dueAt,
          remind: hasRemindHint || priority === 'high',
          tag: tag
        });
      }
    });

    return result;
  }

  function buildSystemInstruction(nowDate) {
    var storage = global.PinkDesk.storage;
    var pad2 = storage.pad2;
    var weekdays = ['日', '一', '二', '三', '四', '五', '六'];
    var nowStr =
      nowDate.getFullYear() +
      '-' +
      pad2(nowDate.getMonth() + 1) +
      '-' +
      pad2(nowDate.getDate()) +
      ' ' +
      pad2(nowDate.getHours()) +
      ':' +
      pad2(nowDate.getMinutes()) +
      ' (星期' +
      weekdays[nowDate.getDay()] +
      ')';

    return [
      '你是 PinkDesk 个人工作台的 AI 助理，专门帮容易忘事的用户整理工作内容。',
      '当前本地时间是：' + nowStr + '。',
      '请把用户输入的工作描述、目标或会议记录，精准拆分成三个类别的 JSON：',
      '1. todos（待完成事项）：还未做的工作。若提到时间（如“今天下午3点”“明天上午10点”），请换算为本地时间格式 YYYY-MM-DDTHH:mm 填入 dueAt，没提时间则填空字符串 ""。重要或有明确截止时间的任务将 remind 设为 true，priority 可选 "high" / "medium" / "low"。',
      '2. done（已完成事项）：用户明确表示已经做完的工作内容。',
      '3. memos（备忘录）：需要记住的参考信息、要点、账号/规则提示、灵感等，每条包含简短 title、content 和 color（"pink" / "peach" / "lavender" / "butter"）。',
      '保持条目简洁清晰、中文表述自然、不重复遗漏。'
    ].join('\n');
  }

  function translateApiError(status, message) {
    var msg = String(message || '');
    if (status === 401 || status === 403 || /api key/i.test(msg)) {
      return 'API Key 无效或权限不足，请在「Gemini 设置」里检查 Key 是否粘贴完整。';
    }
    if (status === 404 || /not found/i.test(msg)) {
      return '当前所选模型不可用（' + msg + '）。请打开「Gemini 设置」点击「🔄 自动获取可用模型」重新选择。';
    }
    if (status === 429) {
      if (/limit:\s*0|quota/i.test(msg)) {
        return '当前模型暂无可用免费额度或配额已满，建议点「切换模型」换成带 flash 的模型（或先使用「📋 聊天导入」）。';
      }
      return '请求太频繁或额度暂满，请稍等一会再试（也可换一个 flash 模型或先用「📋 聊天导入」）。';
    }
    if (status === 400) {
      return '请求参数有误：' + (msg || '请检查输入或更换模型重试。');
    }
    return 'Gemini 接口返回错误（' + status + '）：' + (msg || '未知错误');
  }

  function sendGenerateRequest(model, apiKey, payload) {
    var url = API_BASE + '/models/' + encodeURIComponent(model) + ':generateContent';
    return fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey
      },
      body: JSON.stringify(payload)
    }).then(function (res) {
      return res
        .json()
        .catch(function () {
          return {};
        })
        .then(function (data) {
          return { ok: res.ok, status: res.status, data: data };
        });
    });
  }

  function callGeminiGenerate(userInput, settings) {
    var apiKey = settings && settings.apiKey ? settings.apiKey.trim() : '';
    var model = settings && settings.model ? settings.model.trim() : 'gemini-3.5-flash-lite';
    if (!apiKey) {
      return Promise.reject(new Error('还没有配置 Gemini API Key 哦，请先点击右上角「Gemini 设置」填入。'));
    }
    if (!String(userInput || '').trim()) {
      return Promise.reject(new Error('请先输入一些工作内容或想法再生成～'));
    }

    var now = new Date();
    var systemText = buildSystemInstruction(now);

    var responseSchema = {
      type: 'OBJECT',
      properties: {
        todos: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              title: { type: 'STRING' },
              priority: { type: 'STRING', enum: ['high', 'medium', 'low'] },
              dueAt: { type: 'STRING' },
              remind: { type: 'BOOLEAN' },
              tag: { type: 'STRING' }
            },
            required: ['title', 'priority', 'remind']
          }
        },
        done: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              title: { type: 'STRING' },
              tag: { type: 'STRING' }
            },
            required: ['title']
          }
        },
        memos: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              title: { type: 'STRING' },
              content: { type: 'STRING' },
              color: { type: 'STRING', enum: ['pink', 'peach', 'lavender', 'butter'] }
            },
            required: ['content']
          }
        }
      },
      required: ['todos', 'done', 'memos']
    };

    var strictPayload = {
      systemInstruction: { parts: [{ text: systemText }] },
      contents: [{ role: 'user', parts: [{ text: String(userInput).trim() }] }],
      generationConfig: {
        temperature: 0.3,
        responseMimeType: 'application/json',
        responseSchema: responseSchema
      }
    };

    var relaxedPayload = {
      systemInstruction: { parts: [{ text: systemText + '\n只输出合法 JSON 对象。' }] },
      contents: [{ role: 'user', parts: [{ text: String(userInput).trim() }] }],
      generationConfig: {
        temperature: 0.3,
        responseMimeType: 'application/json'
      }
    };

    return sendGenerateRequest(model, apiKey, strictPayload)
      .catch(function () {
        throw new Error('无法连接 Gemini API，请检查网络连接或当前网络是否允许访问 generativelanguage.googleapis.com。');
      })
      .then(function (resp) {
        if (!resp.ok && resp.status === 404) {
          var err404 = resp.data && resp.data.error ? String(resp.data.error.message || '') : '';
          var suggested = /use models\/([a-zA-Z0-9._-]+)/i.exec(err404);
          if (suggested && suggested[1] && suggested[1] !== model) {
            // Auto-fallback when Google suggests the active successor model.
            model = suggested[1];
            return sendGenerateRequest(model, apiKey, strictPayload);
          }
        }
        return resp;
      })
      .then(function (resp) {
        if (!resp.ok && resp.status === 400) {
          // Retry without responseSchema in case a custom model rejects strict schema constraints.
          return sendGenerateRequest(model, apiKey, relaxedPayload);
        }
        return resp;
      })
      .then(function (resp) {
        if (!resp.ok) {
          var errMsg = resp.data && resp.data.error ? resp.data.error.message : '';
          throw new Error(translateApiError(resp.status, errMsg));
        }
        var candidate = resp.data && resp.data.candidates && resp.data.candidates[0];
        var parts = candidate && candidate.content && candidate.content.parts;
        var text = Array.isArray(parts)
          ? parts
              .map(function (p) {
                return p.text || '';
              })
              .join('\n')
          : '';
        if (!text.trim()) {
          throw new Error('Gemini 没有返回有效内容，请换个说法再试试。');
        }
        var parsed = parseImportedText(text, now);
        if (!parsed.todos.length && !parsed.done.length && !parsed.memos.length) {
          throw new Error('未识别出可加入的任务或备忘，请再补充一点具体内容试试。');
        }
        return parsed;
      });
  }

  function fetchAvailableModels(apiKey) {
    var trimmedKey = String(apiKey || '').trim();
    if (!trimmedKey) {
      return Promise.reject(new Error('请先填入 API Key 再获取模型列表。'));
    }
    return fetch(API_BASE + '/models', {
      method: 'GET',
      headers: {
        'x-goog-api-key': trimmedKey
      }
    })
      .catch(function () {
        throw new Error('无法连接 Gemini API，请检查网络状况。');
      })
      .then(function (res) {
        return res
          .json()
          .catch(function () {
            return {};
          })
          .then(function (data) {
            if (!res.ok) {
              var msg = data && data.error ? data.error.message : '';
              throw new Error(translateApiError(res.status, msg));
            }
            var models = Array.isArray(data.models) ? data.models : [];
            var excludedTerms = [
              'embedding',
              'tts',
              'image',
              'imagen',
              'banana',
              'veo',
              'aqa',
              'robotics',
              'computer-use',
              'audio',
              'live'
            ];
            var filtered = models
              .filter(function (m) {
                var methods = m.supportedGenerationMethods || [];
                var name = String(m.name || '').toLowerCase();
                if (methods.indexOf('generateContent') === -1 || name.indexOf('gemini') === -1) {
                  return false;
                }
                return !excludedTerms.some(function (term) {
                  return name.indexOf(term) !== -1;
                });
              })
              .map(function (m) {
                return String(m.name).replace(/^models\//, '');
              });

            // Put Flash text models at the top for fast workbench usage.
            filtered.sort(function (a, b) {
              var aFlash = /flash/i.test(a) ? 0 : 1;
              var bFlash = /flash/i.test(b) ? 0 : 1;
              if (aFlash !== bFlash) {
                return aFlash - bFlash;
              }
              return b.localeCompare(a);
            });

            return filtered;
          });
      });
  }

  global.PinkDesk = global.PinkDesk || {};
  global.PinkDesk.gemini = {
    getMagicPrompt: getMagicPrompt,
    extractInlineDueAt: extractInlineDueAt,
    parseImportedText: parseImportedText,
    callGeminiGenerate: callGeminiGenerate,
    fetchAvailableModels: fetchAvailableModels
  };
})(window);
