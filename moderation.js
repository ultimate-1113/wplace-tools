async function api(path, options) {
  const response = await fetch("/api/" + path, { cache: "no-store", ...options });
  const data = await response.json();
  if (!response.ok) throw Error(data.error);
  return data;
}

function element(tag, text, classes) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (classes) node.className = classes;
  return node;
}

let loading;
function turnstile() {
  if (!loading) loading = new Promise((resolve, reject) => {
    const script = element("script");
    const fail = () => {
      clearTimeout(timer);
      script.remove();
      loading = null;
      reject(Error("送信確認サービスに接続できません"));
    };
    const timer = setTimeout(fail, 15000);
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.onerror = fail;
    script.onload = () => {
      if (!window.turnstile?.ready) return fail();
      window.turnstile.ready(() => {
        clearTimeout(timer);
        resolve(window.turnstile);
      });
    };
    document.head.append(script);
  });
  return loading;
}

async function challenge(sitekey, action) {
  const dialog = element("dialog", null, "submission-check");
  const widget = element("div");
  const cancel = element("button", "キャンセル");
  dialog.setAttribute("aria-label", "送信確認");
  dialog.append(element("h2", "送信確認"), widget, cancel);
  document.body.append(dialog);
  let provider, handle, timeout;
  try {
    dialog.showModal();
    return await new Promise((resolve, reject) => {
      cancel.onclick = () => dialog.close();
      dialog.onclose = () => reject(Error("送信をキャンセルしました"));
      const fail = () => reject(Error("送信確認に失敗しました。もう一度お試しください"));
      timeout = setTimeout(fail, 300000);
      turnstile().then(service => {
        if (!dialog.open) return;
        provider = service;
        handle = service.render(widget, {
          sitekey, action, size: "compact", callback: resolve,
          "error-callback": fail, "expired-callback": fail, "timeout-callback": fail,
        });
      }).catch(reject);
    });
  } finally {
    clearTimeout(timeout);
    if (handle != null) provider.remove(handle);
    dialog.close();
    dialog.remove();
  }
}

function csrf(user) {
  return user ? { "X-CSRF-Token": user.csrf } : {};
}

async function headersFor({ user, siteKey }, action) {
  if (siteKey === false) throw Error("送信確認の設定が不完全です");
  const headers = csrf(user);
  if (siteKey) headers["X-Turnstile-Token"] = await challenge(siteKey, action);
  return headers;
}

// Only the template page has a displayed account to compare against.
let displayed;
export async function submissionHeaders(listed) {
  const expected = displayed;
  const config = await api("auth/session");
  if (expected !== displayed) throw Error("送信をキャンセルしました");
  if (expected && (expected.user?.id !== config.user?.id || expected.user?.login !== config.user?.login)) {
    expected.refresh(config);
    throw Error("送信をキャンセルしました");
  }
  // A fresh login by the same user can rotate the CSRF token.
  if (expected?.user) expected.user.csrf = config.user.csrf;
  const headers = await headersFor(config, listed ? "publish" : "share");
  if (expected !== displayed) throw Error("送信をキャンセルしました");
  return headers;
}

const reasons = { spam: "スパム", abuse: "不適切な内容", rights: "権利侵害", other: "その他" };

// A suspended tab can miss more than one change. Keep only the latest notice
// per ID, not a blacklist: a later successful submission can use the same ID.
const noticeKey = "rc:moderated";
function validNotice(item) {
  return typeof item?.id === "string" && /^[\w-]{16}$/.test(item.id) &&
    (item.action === "hide" || item.action === "delete") && typeof item.token === "string";
}
function notices() {
  try {
    return JSON.parse(localStorage.getItem(noticeKey) || "[]").filter(validNotice);
  } catch { return []; }
}
const seen = new Set();
function emit(notice, remote, more = false) {
  const { id, action, token } = notice;
  if (seen.has(token)) return;
  seen.add(token);
  document.dispatchEvent(new CustomEvent("template-moderated", { detail: { id, action, remote, more } }));
}
function syncModeration() {
  const updates = notices().filter(item => !seen.has(item.token));
  updates.forEach((item, i) => emit(item, true, i + 1 < updates.length));
}
let channel;
if (typeof window !== "undefined") {
  for (const { token } of notices()) seen.add(token);
  window.addEventListener("storage", event => {
    if (event.key === noticeKey) syncModeration();
  });
  // Reconcile before the catalog's own return-to-tab refresh.
  window.addEventListener("pageshow", syncModeration, true);
  document.addEventListener("visibilitychange", syncModeration, true);
  document.addEventListener("template-check", syncModeration);
  try {
    channel = new BroadcastChannel(noticeKey);
    channel.onmessage = ({ data }) => { if (validNotice(data)) emit(data, true); };
  } catch { /* Storage events still work without BroadcastChannel. */ }
}
function notify(id, action) {
  const notice = { id, action, token: crypto.randomUUID() };
  try {
    const recent = notices().filter(item => item.id !== id).slice(-49);
    localStorage.setItem(noticeKey, JSON.stringify([...recent, notice]));
  } catch { channel?.postMessage(notice); }
  emit(notice, false);
}

export function mountModeration(container, id, opened) {
  const panel = element("section", null, "card moderation");
  const account = element("div", null, "actions");
  const current = element("div", null, "actions");
  const list = element("div");
  const status = element("p");
  status.setAttribute("role", "status");
  panel.append(account, current, status, list);
  panel.hidden = true;
  container.replaceChildren(panel);

  let selected = !container.dataset.templateLocal;
  document.addEventListener("template-local", () => {
    selected = false;
    current.replaceChildren();
    status.textContent = "";
    panel.hidden = !account.childElementCount;
  }, { once: true });

  function button(label, run) {
    const node = element("button", label);
    node.type = "button";
    node.onclick = async () => {
      if (!panel.contains(node)) return;
      node.disabled = true;
      status.textContent = "";
      try {
        await run();
      } catch (error) {
        if (panel.contains(node)) status.textContent = error.message;
      } finally {
        node.disabled = false;
      }
    };
    return node;
  }

  let generation = 0, refreshList;
  document.addEventListener("template-moderated", ({ detail }) => {
    if (detail?.remote && !detail.more && refreshList) {
      list.replaceChildren();
      refreshList();
    }
  });
  async function init(config) {
    const active = ++generation;
    refreshList = undefined;
    const { user } = config;
    account.replaceChildren();
    current.replaceChildren();
    list.replaceChildren();
    status.textContent = "";
    displayed = user || config.oauth !== false ? { user, refresh } : undefined;
    async function post(action, target, reason) {
      const headers = action === "report" ? await headersFor(config, "report") : csrf(user);
      if (active !== generation || (action === "report" && !selected)) return;
      await api("moderation", {
        method: "POST", headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ action, id: target, reason }),
      });
    }

    function controls(row, target, hidden, reported) {
      function add(action, label, prompt) {
        const control = button(label, async () => {
          if (!confirm(target + "\n" + prompt)) return;
          await post(action, target);
          if (action !== "dismiss") notify(target, action);
          if (active !== generation) return;
          list.replaceChildren();
          return refreshList?.();
        });
        if (action === "delete") control.className = "destructive";
        row.append(control);
      }
      if (reported) add("dismiss", "対応済み", "この投稿への通報をすべて閉じますか？");
      if (!hidden) add("hide", "非公開にする", "共有リンクからも閲覧できなくなります。非公開にしますか？");
      add("delete", "削除する", "本文を削除します。元に戻せません。よろしいですか？");
    }

    let revision = 0;
    async function page(view, heading, offset = 0) {
      const ticket = ++revision;
      refreshList = () => page(view, heading, offset);
      let data;
      try {
        data = await api(`moderation?view=${view}&offset=${offset}`);
      } catch (error) {
        if (active === generation && revision === ticket) status.textContent = error.message;
        return;
      }
      if (active !== generation || revision !== ticket) return;
      list.replaceChildren(element("h3", heading));
      if (!data.items.length) list.append(element("p", "該当する投稿はありません"));
      for (const item of data.items) {
        const hidden = item.state === "hidden";
        const row = element("div", null, "actions");
        const name = element(hidden ? "span" : "a", item.name.trim() || item.id);
        name.translate = false;
        if (!hidden) name.href = "/junctionTemplates?id=" + encodeURIComponent(item.id);
        const badge = hidden ? "非公開" : item.listed ? "公開" : "リンク限定";
        row.append(name, element("small", badge));
        if (item.reason) row.append(element("span", reasons[item.reason] + " × " + item.hits));
        controls(row, item.id, hidden, item.reason);
        list.append(row);
      }
      const paging = element("div", null, "actions");
      if (offset) paging.append(button("前へ", () => page(view, heading, offset - 20)));
      if (data.more) paging.append(button("次へ", () => page(view, heading, offset + data.items.length)));
      list.append(paging);
    }

    if (user) {
      const login = element("strong", "@" + user.login);
      login.translate = false;
      account.append(login, button("自分の投稿", () => page("mine", "自分の投稿")));
      if (user.admin) account.append(button("通報一覧", () => page("reports", "通報一覧")));
      account.append(button("ログアウト", async () => {
        await api("auth/logout", { method: "POST", headers: csrf(user) });
        location.reload();
      }));
    } else if (config.oauth) {
      account.append(button("GitHubでログイン", async () => {
        const result = await api("auth/login", {
          method: "POST", headers: { "X-Requested-With": "moderation" },
        });
        location.assign(result.url);
      }), element("small", "ログイン後に新規作成した投稿を管理できます。"));
    }
    panel.hidden = !account.childElementCount;
    if (!selected || !/^[A-Za-z0-9_-]{16}$/.test(id)) return;
    // Only anonymous viewers can infer all their controls from a successful read.
    // Actual reports and mutations always check current permissions server-side.
    const official = user ? undefined : (await opened)?.official;
    if (!selected || active !== generation) return;
    const access = typeof official === "boolean" ? { report: !official } :
      config.access ?? await api("moderation?id=" + id);
    if (!selected || active !== generation) return;
    if (access.manage) controls(current, id, access.hidden, false);
    if (access.report) {
      const reason = element("select");
      reason.setAttribute("aria-label", "通報理由");
      for (const [value, label] of Object.entries(reasons))
        reason.append(new Option(label, value));
      const send = button("この投稿を通報", async () => {
        if (!confirm(id + "\nこの投稿を通報しますか？")) return;
        await post("report", id, reason.value);
        if (!selected || active !== generation) return;
        reason.remove();
        send.remove();
        status.textContent = "通報を受け付けました";
      });
      current.append(reason, send);
    }
    if (current.childElementCount) panel.hidden = false;
  }

  function failed() {
    if (!selected) return;
    status.textContent = "一覧を取得できません";
    panel.hidden = false;
  }
  function refresh(config) {
    const ready = init(config);
    const ticket = generation;
    return ready.catch(() => { if (generation === ticket) failed(); });
  }
  // A submission may have already refreshed the panel before this first read returns.
  const initial = displayed = { refresh };
  const headers = selected && /^[A-Za-z0-9_-]{16}$/.test(id) ? { "X-Template-ID": id } : {};
  return api("auth/session", { headers }).then(
    config => { if (displayed === initial) return refresh(config); },
    () => { if (displayed === initial) failed(); },
  );
}
