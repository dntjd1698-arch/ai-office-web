/* AI 비서실 대시보드
 * - Google 로그인 게이트, 세션 토큰은 sessionStorage에만 둔다.
 * - 탭 1(비서실 지시): 대상(피과장·뮤대리·듀주임) 선택 -> 1회 질문, 25초 폴링, 화면에 띄우면 즉시 ack.
 * - 탭 2(에이전트 채팅방): 28초 피드 동기화, 말풍선 대화, 자동 회의 참여 AI 선택(2명/3명).
 * - 프런트엔드에는 비밀값이 없다(config.js의 클라이언트 ID·릴레이 주소뿐).
 */
(function () {
  "use strict";

  var CFG = window.AI_OFFICE_CONFIG || {};
  var RELAY = String(CFG.RELAY_URL || "").replace(/\/+$/, "");
  var CLIENT_ID = String(CFG.GOOGLE_CLIENT_ID || "");

  var STORE_KEYS = {
    session: "aiOffice.session",
    turns: "aiOffice.meetingTurns",
    members: "aiOffice.meetingMembers",
    hidden: "aiOffice.hiddenIds",
    office: "aiOffice.officeItems",
  };
  var OFFICE_POLL_MS = 25000; // 25초
  var CHAT_POLL_MS = 28000; // 28초
  // 1회 질문 대상: 화면 값 -> 서버 source / 이름표 / 기다리는 시간 안내
  var TARGETS = {
    pickle: { source: "pickle", label: "피과장", wait: "피과장(5분)" },
    muse: { source: "web", label: "뮤대리", wait: "뮤대리(60초)" },
    duet: { source: "duet", label: "듀주임", wait: "듀주임" },
  };
  // 말하는 AI: 서버 source -> 말풍선 class / 이름표 / 아바타
  var SPEAKERS = {
    "agent-room": { key: "muse", label: "뮤대리", avatar: "🎵" },
    web: { key: "muse", label: "뮤대리", avatar: "🎵" },
    pickle: { key: "pickle", label: "피과장", avatar: "🥒" },
    duet: { key: "duet", label: "듀주임", avatar: "🎼" },
  };
  var MEMBERS = [
    { source: "agent-room", avatar: "🎵", label: "뮤대리" },
    { source: "pickle", avatar: "🥒", label: "피과장" },
    { source: "duet", avatar: "🎼", label: "듀주임" },
  ];
  var DEFAULT_MEMBERS = ["agent-room", "pickle", "duet"];
  // 2인 회의는 예전 그대로 4/6/8턴, 3인 회의는 3/6/9턴
  var TURN_CHOICES_TWO = [4, 6, 8];
  var TURN_CHOICES_THREE = [3, 6, 9];
  var DEFAULT_TURNS = 6;
  var HEADER_RE = /^\[자동 회의 (\d+)\/(\d+)\]\s*주제:\s*([^\n]*)(?:\n+([\s\S]*))?$/;

  var state = {
    session: null,
    tab: "office",
    mode: "once",
    turns: DEFAULT_TURNS,
    members: DEFAULT_MEMBERS.slice(),
    hintTimer: null,
    hidden: new Set(),
    officeItems: [],
    lastItems: [],
    chatRendered: false,
    chatNeedsBottom: true,
    officeTimer: null,
    chatTimer: null,
  };

  // ------------------------------------------------------------------ utils
  function el(id) {
    return document.getElementById(id);
  }

  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
    });
  }

  function speakerOf(source) {
    return SPEAKERS[source] || SPEAKERS["agent-room"];
  }

  function targetOf(value) {
    return TARGETS[value] || TARGETS.pickle;
  }

  function selectedMembers() {
    return MEMBERS.filter(function (member) {
      return state.members.indexOf(member.source) !== -1;
    }).map(function (member) {
      return member.source;
    });
  }

  function turnChoices() {
    return selectedMembers().length >= 3 ? TURN_CHOICES_THREE : TURN_CHOICES_TWO;
  }

  function firstLine(text) {
    var lines = String(text || "").split("\n");
    for (var i = 0; i < lines.length; i += 1) {
      var line = lines[i].trim();
      if (line) return line.slice(0, 120);
    }
    return "";
  }

  function formatTime(value) {
    if (!value) return "";
    var date = new Date(value);
    if (isNaN(date.getTime())) return "";
    var hours = String(date.getHours()).padStart(2, "0");
    var minutes = String(date.getMinutes()).padStart(2, "0");
    return hours + ":" + minutes;
  }

  function parseMessage(message) {
    var text = String(message || "").trim();
    var match = HEADER_RE.exec(text);
    if (!match) return { text: text, topic: text, body: "" };
    return {
      turn: Number(match[1]),
      max: Number(match[2]),
      topic: match[3].trim(),
      body: String(match[4] || "").trim(),
      text: match[3].trim(),
    };
  }

  function readJSON(key) {
    try {
      var raw = sessionStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (error) {
      return null;
    }
  }

  function writeJSON(key, value) {
    try {
      sessionStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
      /* 저장 공간이 없어도 화면은 계속 동작한다 */
    }
  }

  function removeKey(key) {
    try {
      sessionStorage.removeItem(key);
    } catch (error) {
      /* ignore */
    }
  }

  // -------------------------------------------------------------------- api
  function ApiError(status, message, data) {
    this.status = status;
    this.message = message;
    this.data = data;
  }
  ApiError.prototype = Object.create(Error.prototype);

  function api(path, options) {
    options = options || {};
    var headers = { Accept: "application/json" };
    if (options.body !== undefined) headers["Content-Type"] = "application/json";
    if (options.auth !== false && state.session) headers.Authorization = "Bearer " + state.session.token;

    if (!RELAY || RELAY.indexOf("PUT-") !== -1) {
      return Promise.reject(new ApiError(0, "config.js에 RELAY_URL을 먼저 넣어 주세요."));
    }

    return fetch(RELAY + path, {
      method: options.method || "GET",
      headers: headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    })
      .catch(function () {
        throw new ApiError(0, "서버에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.");
      })
      .then(function (response) {
        if (response.status === 401 && options.auth !== false) {
          signOut("세션이 만료됐어요. 다시 로그인해 주세요.");
          throw new ApiError(401, "세션이 만료됐어요.");
        }
        return response
          .json()
          .catch(function () {
            return null;
          })
          .then(function (data) {
            if (!response.ok) {
              var message = "요청을 처리하지 못했어요.";
              if (data && data.detail) {
                if (typeof data.detail === "string") message = data.detail;
                else if (data.detail.code === "email_not_allowed") message = "허용되지 않은 계정이에요.";
                else if (data.detail.code === "rate_limited") message = "요청이 너무 많아요. 잠시 뒤 다시 시도해 주세요.";
                else if (data.detail.code === "meeting_turn_pending") message = "이미 진행 중인 회의 턴이 있어요.";
              }
              throw new ApiError(response.status, message, data);
            }
            return data || {};
          });
      });
  }

  // ---------------------------------------------------------------- session
  function loadSession() {
    var saved = readJSON(STORE_KEYS.session);
    if (!saved || !saved.token) return null;
    if (saved.expires_at && saved.expires_at * 1000 <= Date.now()) {
      removeKey(STORE_KEYS.session);
      return null;
    }
    return saved;
  }

  function signOut(message) {
    state.session = null;
    removeKey(STORE_KEYS.session);
    // 화면에만 두는 값들도 함께 비운다(다음 로그인에 남지 않게).
    removeKey(STORE_KEYS.office);
    removeKey(STORE_KEYS.hidden);
    state.officeItems = [];
    state.hidden = new Set();
    state.lastItems = [];
    state.chatRendered = false;
    state.chatNeedsBottom = true;
    stopTimers();
    el("app-screen").hidden = true;
    el("login-screen").hidden = false;
    showLoginError(message || "");
  }

  function showLoginError(message) {
    var node = el("login-error");
    if (!message) {
      node.hidden = true;
      node.textContent = "";
      return;
    }
    node.hidden = false;
    node.textContent = message;
  }

  var loginPollTimer = null;

  function initLogin() {
    if (!CLIENT_ID || CLIENT_ID.indexOf("PUT_") === 0) {
      showLoginError("config.js에 GOOGLE_CLIENT_ID를 먼저 넣어 주세요.");
      return;
    }
    if (!RELAY || RELAY.indexOf("PUT-") !== -1) {
      showLoginError("config.js에 RELAY_URL을 먼저 넣어 주세요.");
      return;
    }
    if (loginPollTimer) clearInterval(loginPollTimer);
    el("gsi-button").innerHTML = "";
    var tries = 0;
    var timer = setInterval(function () {
      tries += 1;
      if (window.google && window.google.accounts && window.google.accounts.id) {
        clearInterval(timer);
        loginPollTimer = null;
        window.google.accounts.id.initialize({
          client_id: CLIENT_ID,
          callback: onGoogleCredential,
          auto_select: false,
          cancel_on_tap_outside: true,
          ux_mode: "popup",
        });
        window.google.accounts.id.renderButton(el("gsi-button"), {
          type: "standard",
          theme: "outline",
          size: "large",
          shape: "pill",
          text: "signin_with",
          locale: "ko",
        });
      } else if (tries > 50) {
        clearInterval(timer);
        loginPollTimer = null;
        showLoginError("Google 로그인 스크립트를 불러오지 못했어요. 네트워크를 확인해 주세요.");
      }
    }, 200);
    loginPollTimer = timer;
  }

  function onGoogleCredential(response) {
    if (!response || !response.credential) return;
    showLoginError("");
    api("/api/auth/google", { method: "POST", body: { credential: response.credential }, auth: false })
      .then(function (data) {
        var session = {
          token: data.session_token,
          email: data.email,
          expires_at: data.expires_at,
        };
        state.session = session;
        writeJSON(STORE_KEYS.session, session);
        enterApp();
      })
      .catch(function (error) {
        showLoginError(
          error.status === 403 ? "허용된 계정이 아니에요." : "로그인하지 못했어요. (" + (error.status || "연결 오류") + ")"
        );
      });
  }

  // ------------------------------------------------------------------- app
  function enterApp() {
    el("login-screen").hidden = true;
    el("app-screen").hidden = false;
    el("who-email").textContent = (state.session && state.session.email) || "";

    var savedOffice = readJSON(STORE_KEYS.office);
    state.officeItems = Array.isArray(savedOffice) ? savedOffice : [];
    var savedHidden = readJSON(STORE_KEYS.hidden);
    state.hidden = new Set(Array.isArray(savedHidden) ? savedHidden : []);
    el("tidy-btn").hidden = state.hidden.size > 0;
    el("restore-btn").hidden = state.hidden.size === 0;

    var savedMembers = readJSON(STORE_KEYS.members);
    setMembers(Array.isArray(savedMembers) ? savedMembers : DEFAULT_MEMBERS, true);
    var savedTurns = Number(sessionStorage.getItem(STORE_KEYS.turns));
    setTurns(savedTurns || DEFAULT_TURNS, true);
    setMode("once", true);
    renderOffice();
    updateOfficeStatus();

    startTimers();
    setTab("office");
    syncChat();
  }

  function startTimers() {
    stopTimers();
    state.officeTimer = setInterval(function () {
      if (state.tab === "office" && !document.hidden) pollOffice();
    }, OFFICE_POLL_MS);
    state.chatTimer = setInterval(function () {
      if (state.tab === "chat" && !document.hidden) syncChat();
    }, CHAT_POLL_MS);
  }

  function stopTimers() {
    if (state.officeTimer) clearInterval(state.officeTimer);
    if (state.chatTimer) clearInterval(state.chatTimer);
    state.officeTimer = null;
    state.chatTimer = null;
  }

  function setTab(tab) {
    state.tab = tab;
    Array.prototype.forEach.call(document.querySelectorAll(".tab"), function (button) {
      var active = button.dataset.tab === tab;
      button.classList.toggle("active", active);
      button.setAttribute("aria-selected", active ? "true" : "false");
    });
    el("tab-office").hidden = tab !== "office";
    el("tab-chat").hidden = tab !== "chat";
    if (tab === "office") pollOffice();
    else {
      // 채팅방을 열 때마다 최신 대화가 보이게 내린다.
      state.chatNeedsBottom = true;
      syncChat();
    }
  }

  // ---------------------------------------------------------------- office
  function addOfficeItem(item) {
    var entry = {
      id: item.id,
      message: item.message,
      target: item.target,
      created_at: item.created_at,
      status: item.status,
      reply: item.reply || null,
      replied_at: item.replied_at || null,
      shownAcked: false,
    };
    state.officeItems.unshift(entry);
    state.officeItems = state.officeItems.slice(0, 30);
    writeJSON(STORE_KEYS.office, state.officeItems);
    renderOffice();
  }

  function renderOffice() {
    var list = el("office-list");
    if (!state.officeItems.length) {
      list.innerHTML = '<li class="empty">보낸 지시가 여기에 쌓여요.</li>';
      return;
    }
    list.innerHTML = state.officeItems
      .map(function (entry) {
        var target = targetOf(entry.target);
        var targetLabel = target.label;
        var body = parseMessage(entry.message).topic || entry.message;
        var stateTag =
          entry.status === "done"
            ? '<span class="tag done">답변 도착</span>'
            : '<span class="tag waiting">답변 기다리는 중</span>';
        var answer =
          entry.status === "done" && entry.reply
            ? '<p class="a">' + esc(entry.reply).replace(/\n/g, "<br>") + "</p>"
            : "";
        return (
          '<li class="office-item">' +
          '<div class="meta">' +
          '<span class="tag ' + (entry.target === "duet" ? "duet" : entry.target === "muse" ? "muse" : "pickle") + '">' + targetLabel + "</span>" +
          stateTag +
          "<span>" + esc(formatTime(entry.created_at)) + " 보냄</span>" +
          "</div>" +
          '<p class="q">' + esc(body).replace(/\n/g, "<br>") + "</p>" +
          answer +
          "</li>"
        );
      })
      .join("");
  }

  function updateOfficeStatus(errorMessage) {
    var node = el("office-status");
    node.classList.remove("waiting", "error");
    if (errorMessage) {
      node.classList.add("error");
      node.textContent = errorMessage;
      return;
    }
    var waiting = state.officeItems.filter(function (entry) {
      return entry.status !== "done";
    });
    if (!waiting.length) {
      node.textContent = state.officeItems.length ? "모든 지시에 답변이 왔어요." : "아직 보낸 지시가 없어요.";
      return;
    }
    var oldest = waiting[waiting.length - 1];
    node.classList.add("waiting");
    node.textContent = "다음 답변을 기다려요 · " + targetOf(oldest.target).wait;
  }

  function sendOffice() {
    var input = el("office-message");
    var text = input.value.trim();
    if (!text) {
      input.focus();
      return;
    }
    var choice = el("office-target").value;
    var target = TARGETS[choice] ? choice : "pickle";
    var button = el("office-send");
    button.disabled = true;
    updateOfficeStatus();
    api("/api/muse-chat/send", {
      method: "POST",
      body: {
        message: text,
        meeting_turns: 1,
        source: targetOf(target).source,
      },
    })
      .then(function (data) {
        input.value = "";
        var item = data.item || {};
        addOfficeItem({
          id: item.id,
          message: item.message || text,
          target: target,
          created_at: item.created_at,
          status: item.status || "pending",
        });
        updateOfficeStatus();
        setTimeout(pollOffice, 2500);
      })
      .catch(function (error) {
        updateOfficeStatus(error.message);
      })
      .then(function () {
        button.disabled = false;
      });
  }

  function pollOffice() {
    if (!state.session) return;
    var waiting = state.officeItems.filter(function (entry) {
      return entry.status !== "done";
    });
    if (!waiting.length) {
      updateOfficeStatus();
      return;
    }
    api("/api/muse-chat/replies?limit=100")
      .then(function (data) {
        var byId = {};
        (data.items || []).forEach(function (item) {
          byId[item.id] = item;
        });
        var changed = false;
        var toAck = [];
        state.officeItems.forEach(function (entry) {
          var reply = byId[entry.id];
          if (reply && reply.reply && entry.status !== "done") {
            entry.status = "done";
            entry.reply = reply.reply;
            entry.replied_at = reply.replied_at;
            changed = true;
          }
          // 화면에 띄우자마자 바로 확인 처리
          if (entry.status === "done" && !entry.shownAcked) {
            entry.shownAcked = true;
            toAck.push(entry.id);
          }
        });
        if (changed) {
          writeJSON(STORE_KEYS.office, state.officeItems);
          renderOffice();
        }
        updateOfficeStatus();
        if (toAck.length) {
          api("/api/muse-chat/ack", { method: "POST", body: { ids: toAck } }).catch(function () {
            /* 확인 처리 실패는 화면을 막지 않는다 */
          });
        }
      })
      .catch(function (error) {
        if (error.status !== 401) updateOfficeStatus(error.message);
      });
  }

  // ------------------------------------------------------------------ chat
  function syncChat() {
    if (!state.session) return;
    api("/api/agent-chat/feed?limit=100")
      .then(function (data) {
        var items = data.items || [];
        state.lastItems = items;
        el("chat-error").hidden = true;
        renderChat(items, state.chatNeedsBottom);
        state.chatNeedsBottom = false;
        state.chatRendered = true;
        updateChatStatus(items);
        var toAck = items
          .filter(function (item) {
            return item.status === "done" && item.reply && item.acked !== true;
          })
          .map(function (item) {
            return item.id;
          });
        if (toAck.length) {
          api("/api/muse-chat/ack", { method: "POST", body: { ids: toAck } }).catch(function () {
            /* ignore */
          });
        }
      })
      .catch(function (error) {
        if (error.status === 401) return;
        var node = el("chat-error");
        node.hidden = false;
        node.textContent = error.message;
      });
  }

  function updateChatStatus(items) {
    var node = el("chat-status");
    node.classList.remove("waiting");
    var pending = items.filter(function (item) {
      return item.status === "pending";
    });
    if (!pending.length) {
      node.textContent = "대기 중인 답변이 없어요.";
      return;
    }
    var latest = pending[pending.length - 1];
    node.classList.add("waiting");
    node.textContent =
      "다음 답변을 기다려요" +
      (latest.meeting_id ? " · 회의 " + latest.turn_index + "/" + latest.max_turns : "") +
      " · " + speakerOf(latest.source).label + " 차례";
  }

  function renderChat(items, forceBottom) {
    var log = el("chat-log");
    var visible = items.filter(function (item) {
      return !state.hidden.has(item.id);
    });
    var nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 90;
    log.innerHTML = "";
    if (!visible.length) {
      var empty = document.createElement("p");
      empty.className = "empty";
      empty.textContent = state.hidden.size
        ? "화면을 정리했어요. ‘되돌리기’를 누르면 다시 보여요."
        : "아직 대화가 없어요. 아래에서 1회 질문을 보내거나 자동 회의를 시작해 보세요.";
      log.appendChild(empty);
      return;
    }
    visible.forEach(function (item) {
      log.appendChild(renderItem(item));
    });
    // 처음 여는 화면과 바닥 근처에 있을 때는 최신 대화가 보이게 내린다.
    // 탭을 막 열어 레이아웃이 아직 계산되지 않았을 수 있어 다음 프레임에 맞춘다.
    if (forceBottom || nearBottom) {
      requestAnimationFrame(function () {
        requestAnimationFrame(function () {
          log.scrollTop = log.scrollHeight;
        });
      });
    }
  }

  function renderItem(item) {
    var fragment = document.createDocumentFragment();
    var meeting = Boolean(item.meeting_id);
    var turn = Number(item.turn_index || 1);
    var max = Number(item.max_turns || 1);
    var parsed = parseMessage(item.message);
    var chip = meeting ? "회의 " + turn + "/" + max : null;
    var speaker = speakerOf(item.source);

    if (meeting && turn >= 2) {
      // 2턴 이후 중계문은 노란 말풍선 대신 가운데 한 줄 배지로 접는다.
      fragment.appendChild(relayBadge(turn, max, speaker.label));
    } else {
      fragment.appendChild(
        bubble({
          mine: true,
          who: "me",
          name: "사장님",
          text: meeting ? parsed.topic : parsed.text,
          chip: chip,
          at: item.created_at,
        })
      );
    }

    if (item.reply) {
      fragment.appendChild(
        bubble({
          mine: false,
          who: speaker.key,
          avatar: speaker.avatar,
          name: speaker.label,
          text: item.reply,
          chip: chip,
          at: item.replied_at || item.created_at,
        })
      );
    }
    return fragment;
  }

  function bubble(options) {
    var node = document.createElement("div");
    node.className = "msg " + (options.mine ? "me" : "them") + " " + options.who;
    var avatar = options.avatar || (options.mine ? "🙋" : "🎵");
    node.innerHTML =
      '<div class="avatar" aria-hidden="true">' + avatar + "</div>" +
      '<div class="body">' +
      '<div class="name">' + esc(options.name) +
      (options.chip ? '<span class="chip">' + esc(options.chip) + "</span>" : "") +
      "</div>" +
      '<div class="bubble">' + esc(options.text).replace(/\n/g, "<br>") + "</div>" +
      '<div class="time">' + esc(formatTime(options.at)) + "</div>" +
      "</div>";
    return node;
  }

  function relayBadge(turn, max, target) {
    var node = document.createElement("div");
    node.className = "relay-badge";
    node.textContent = "🤝 회의 " + turn + "/" + max + " · " + target + "에게 전달 중";
    return node;
  }

  function scrollChatToBottom() {
    var log = el("chat-log");
    log.scrollTop = log.scrollHeight;
  }

  function sendChat() {
    var input = el("chat-input");
    var text = input.value.trim();
    if (!text) {
      input.focus();
      return;
    }
    var button = el("chat-send");
    button.disabled = true;
    var body =
      state.mode === "meeting"
        ? {
            message: text,
            meeting_turns: state.turns,
            topic: firstLine(text),
            participants: selectedMembers(),
          }
        : { message: text, meeting_turns: 1, source: "web" };

    api("/api/muse-chat/send", { method: "POST", body: body })
      .then(function () {
        input.value = "";
        input.style.height = "auto";
        return syncChat();
      })
      .then(function () {
        scrollChatToBottom();
      })
      .catch(function (error) {
        if (error.status === 401) return;
        var node = el("chat-error");
        node.hidden = false;
        node.textContent = error.message;
      })
      .then(function () {
        button.disabled = false;
      });
  }

  function tidyChat() {
    state.lastItems.forEach(function (item) {
      state.hidden.add(item.id);
    });
    writeJSON(STORE_KEYS.hidden, Array.from(state.hidden));
    el("tidy-btn").hidden = true;
    el("restore-btn").hidden = false;
    renderChat(state.lastItems);
  }

  function restoreChat() {
    state.hidden.clear();
    removeKey(STORE_KEYS.hidden);
    el("tidy-btn").hidden = false;
    el("restore-btn").hidden = true;
    syncChat();
  }

  // -------------------------------------------------------------- composer
  function setMode(mode, silent) {
    state.mode = mode === "meeting" ? "meeting" : "once";
    el("mode-once").classList.toggle("active", state.mode === "once");
    el("mode-meeting").classList.toggle("active", state.mode === "meeting");
    el("turn-pills").hidden = state.mode !== "meeting";
    el("members").hidden = state.mode !== "meeting";
    updateComposerHint();
    if (!silent) el("chat-input").focus();
  }

  function renderTurnPills() {
    el("turn-pills").innerHTML = turnChoices()
      .map(function (value) {
        return (
          '<button type="button" class="pill' +
          (value === state.turns ? " active" : "") +
          '" data-turns="' +
          value +
          '">' +
          value +
          "턴</button>"
        );
      })
      .join("");
  }

  function renderMembers() {
    Array.prototype.forEach.call(document.querySelectorAll("#members .member"), function (label) {
      var input = label.querySelector("input");
      if (!input) return;
      var on = state.members.indexOf(input.value) !== -1;
      input.checked = on;
      label.classList.toggle("on", on);
    });
  }

  function setMembers(list, silent) {
    var wanted = Array.isArray(list) ? list : [];
    var picked = MEMBERS.filter(function (member) {
      return wanted.indexOf(member.source) !== -1;
    }).map(function (member) {
      return member.source;
    });
    // 두 명 미만이면 기본 3인으로 돌아간다(회의는 최소 2명).
    state.members = picked.length >= 2 ? picked : DEFAULT_MEMBERS.slice();
    renderMembers();
    if (turnChoices().indexOf(state.turns) === -1) state.turns = DEFAULT_TURNS;
    renderTurnPills();
    if (!silent) writeJSON(STORE_KEYS.members, state.members);
    updateComposerHint();
  }

  function setTurns(turns, silent) {
    var choices = turnChoices();
    var value = Number(turns);
    state.turns = choices.indexOf(value) !== -1 ? value : DEFAULT_TURNS;
    if (!silent) {
      try {
        sessionStorage.setItem(STORE_KEYS.turns, String(state.turns));
      } catch (error) {
        /* ignore */
      }
    }
    renderTurnPills();
    updateComposerHint();
  }

  function toggleMember(source, checked) {
    var next = state.members.slice();
    var index = next.indexOf(source);
    if (checked && index === -1) next.push(source);
    if (!checked && index !== -1) next.splice(index, 1);
    if (next.length < 2) {
      renderMembers();
      flashHint("회의는 두 명 이상 참여해야 해요.");
      return;
    }
    setMembers(next);
  }

  function flashHint(text) {
    var hint = el("mode-hint");
    hint.textContent = text;
    if (state.hintTimer) clearTimeout(state.hintTimer);
    state.hintTimer = setTimeout(function () {
      state.hintTimer = null;
      updateComposerHint();
    }, 2600);
  }

  function updateComposerHint() {
    var hint = el("mode-hint");
    var input = el("chat-input");
    if (state.mode === "meeting") {
      var order = selectedMembers()
        .map(function (source) {
          return speakerOf(source).label;
        })
        .join(" → ");
      hint.textContent =
        state.turns +
        "턴 회의예요. " +
        order +
        " 순서로 돌아가며 답하고, 마지막 턴이 끝나면 멈춰요.";
      input.placeholder = "회의 주제를 적어주세요 (" + state.turns + "턴)";
    } else {
      hint.textContent = "한 번만 물어보고 답을 받아요.";
      input.placeholder = "한 번만 물어볼 내용을 적어주세요";
    }
  }

  function autoGrow(textarea) {
    textarea.style.height = "auto";
    textarea.style.height = Math.min(textarea.scrollHeight, 118) + "px";
  }

  // ------------------------------------------------------------------ init
  function bindEvents() {
    el("logout-btn").addEventListener("click", function () {
      signOut("");
      el("login-screen").hidden = false;
      el("app-screen").hidden = true;
      initLogin();
    });

    Array.prototype.forEach.call(document.querySelectorAll(".tab"), function (button) {
      button.addEventListener("click", function () {
        setTab(button.dataset.tab);
      });
    });

    el("office-send").addEventListener("click", sendOffice);
    el("office-message").addEventListener("keydown", function (event) {
      if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        sendOffice();
      }
    });
    el("office-target").addEventListener("change", function () {
      updateOfficeStatus();
      pollOffice();
    });

    el("mode-once").addEventListener("click", function () {
      setMode("once");
    });
    el("mode-meeting").addEventListener("click", function () {
      setMode("meeting");
    });
    // 알약은 참여 인원에 따라 다시 그리므로 위임으로 받는다.
    el("turn-pills").addEventListener("click", function (event) {
      var button = event.target.closest(".pill");
      if (!button) return;
      setTurns(button.dataset.turns);
    });

    el("members").addEventListener("change", function (event) {
      var input = event.target;
      if (!input || input.type !== "checkbox") return;
      toggleMember(input.value, input.checked);
    });
    el("chat-send").addEventListener("click", sendChat);
    el("chat-input").addEventListener("input", function (event) {
      autoGrow(event.target);
    });
    el("chat-input").addEventListener("keydown", function (event) {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        sendChat();
      }
    });

    el("tidy-btn").addEventListener("click", tidyChat);
    el("restore-btn").addEventListener("click", restoreChat);

    document.addEventListener("visibilitychange", function () {
      if (document.hidden) return;
      if (state.tab === "office") pollOffice();
      else syncChat();
    });
  }

  document.addEventListener("DOMContentLoaded", function () {
    bindEvents();
    state.session = loadSession();
    if (state.session) {
      enterApp();
    } else {
      el("login-screen").hidden = false;
      initLogin();
    }
  });
})();
