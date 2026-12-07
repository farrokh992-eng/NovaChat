"use strict";
const C = window.BIPOLAR_CONFIG;
const sb = supabase.createClient(C.SUPABASE_URL, C.SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const hue = s => [...String(s)].reduce((a, c) => a + c.charCodeAt(0), 0) % 360;
const fT = d => new Date(d).toLocaleTimeString("fa-IR", { hour: "2-digit", minute: "2-digit" });
const fD = d => new Date(d).toLocaleDateString("fa-IR", { weekday: "long", day: "numeric", month: "long" });
let me = null, chats = [], cur = null, msgs = [], reply = null, editing = null, rc = null, rec = null, mode = "login", hasEdit = true, kind = "private", lastTyping = 0, tt, live;

function toast(t) { const e = $("toast"); e.textContent = t; e.classList.add("on"); clearTimeout(toast.t); toast.t = setTimeout(() => e.classList.remove("on"), 3000); }
function av(n, u, s = 46) {
  const st = `width:${s}px;height:${s}px`;
  return u ? `<img class="av" style="${st}" src="${esc(u)}" alt="">` : `<span class="av" style="${st};background:hsl(${hue(n)} 55% 50%)">${esc([...(n || "?")][0])}</span>`;
}
const FA = [["Invalid login", "ایمیل یا رمز عبور اشتباه است."], ["already registered", "این ایمیل قبلاً ثبت شده است."], ["Email not confirmed", "ابتدا ایمیل خود را تأیید کنید."], ["rate limit", "تعداد تلاش‌ها زیاد است؛ کمی بعد دوباره امتحان کنید."], ["username already", "این نام کاربری قبلاً گرفته شده."], ["Failed to fetch", "اتصال اینترنت را بررسی کنید."]];
const fa = m => (FA.find(([k]) => String(m).includes(k)) || [0, m || "خطای ناشناخته"])[1];

/* ---------- auth ---------- */
function setMode(m) {
  mode = m; $("name").hidden = m !== "signup"; $("authBtn").textContent = m === "login" ? "ورود" : "ساخت حساب";
  $("tabLogin").classList.toggle("on", m === "login"); $("tabSignup").classList.toggle("on", m === "signup");
  $("password").autocomplete = m === "login" ? "current-password" : "new-password";
}
function authMsg(t, ok) { $("authErr").textContent = t || ""; $("authErr").classList.toggle("ok", !!ok); }
$("tabLogin").onclick = () => setMode("login"); $("tabSignup").onclick = () => setMode("signup");
$("authForm").onsubmit = async e => {
  e.preventDefault(); authMsg(); const email = $("email").value.trim(), pw = $("password").value, btn = $("authBtn"); btn.disabled = true;
  try {
    if (mode === "login") { const { error } = await sb.auth.signInWithPassword({ email, password: pw }); if (error) throw error; }
    else {
      if (pw.length < 12 || !/[a-z]/.test(pw) || !/[A-Z]/.test(pw) || !/\d/.test(pw)) throw { message: "رمز باید حداقل ۱۲ کاراکتر و شامل حرف کوچک، بزرگ و عدد باشد." };
      const { data, error } = await sb.auth.signUp({ email, password: pw, options: { data: { display_name: $("name").value.trim() || "کاربر" }, emailRedirectTo: location.origin } });
      if (error) throw error; if (!data.session) authMsg("ایمیل تأیید ارسال شد؛ پس از تأیید وارد شوید.", true);
    }
  } catch (x) { authMsg(fa(x.message)); } finally { btn.disabled = false; }
};
$("forgotBtn").onclick = async () => {
  const email = $("email").value.trim(); if (!email) return authMsg("ابتدا ایمیل را وارد کنید.");
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin }); authMsg(error ? fa(error.message) : "لینک بازیابی ارسال شد.", !error);
};
$("googleBtn").onclick = () => sb.auth.signInWithOAuth({ provider: "google", options: { redirectTo: location.origin } });
sb.auth.onAuthStateChange((ev, s) => {
  if (ev === "PASSWORD_RECOVERY") { const p = prompt("رمز جدید (حداقل ۱۲ کاراکتر):"); if (p) sb.auth.updateUser({ password: p }).then(r => toast(r.error ? fa(r.error.message) : "رمز تغییر کرد.")); return; }
  if (s?.user) { if (!me || me.id !== s.user.id) setTimeout(() => start(s.user), 0); } else { me = null; stop(); }
});

async function start(user) {
  me = { id: user.id, profile: null }; $("authView").hidden = true; $("app").hidden = false;
  const { data } = await sb.from("profiles").select("id,display_name,username,bio,avatar_url,role").eq("id", user.id).single(); me.profile = data;
  await loadChats(); subscribe();
}
function stop() {
  $("app").hidden = true; $("authView").hidden = false; chats = []; cur = null; msgs = [];
  if (live) sb.removeChannel(live); if (rc) sb.removeChannel(rc); live = rc = null;
}

/* ---------- chat list ---------- */
const partner = c => c.conversation_members?.map(m => m.profiles).find(p => p && p.id !== me.id);
const ctitle = c => c.kind === "private" ? (partner(c)?.display_name || c.title || "پیام‌های ذخیره‌شده") : (c.title || "گروه");
const cpic = c => c.kind === "private" ? partner(c)?.avatar_url : null;
const prev = m => !m ? "" : m.message_type === "voice" ? "پیام صوتی" : m.message_type === "file" && m.body === "فایل" ? "فایل" : (m.body || "").slice(0, 60);
async function loadChats() {
  await Promise.all(["ensure_notification_chat", "ensure_saved_messages_chat"].map(f => sb.rpc(f).then(() => {}, () => {})));
  const { data, error } = await sb.from("conversation_members").select("conversations(id,title,description,kind,username,is_verified,owner_id,conversation_members(user_id,profiles(id,display_name,username,avatar_url)))").eq("user_id", me.id);
  if (error) return toast("گفتگوها بارگذاری نشدند.");
  const old = Object.fromEntries(chats.map(c => [c.id, c.unread]));
  chats = (data || []).map(r => r.conversations).filter(Boolean);
  await Promise.all(chats.map(async c => {
    c.unread = old[c.id] || 0;
    const { data: l } = await sb.from("messages").select("body,message_type,created_at,sender_id").eq("conversation_id", c.id).order("created_at", { ascending: false }).limit(1);
    c.last = l?.[0] || null;
  }));
  renderChats();
}
function renderChats() {
  const q = $("q").value.trim().toLowerCase();
  const l = chats.filter(c => !q || ctitle(c).toLowerCase().includes(q)).sort((a, b) => new Date(b.last?.created_at || 0) - new Date(a.last?.created_at || 0));
  $("chatlist").innerHTML = l.map(c => `<button class="row ${cur?.id === c.id ? "on" : ""}" data-id="${c.id}">${av(ctitle(c), cpic(c))}<div class="m"><b><span>${esc(ctitle(c))}</span><span class="t">${c.last ? fT(c.last.created_at) : ""}</span></b><small><span>${esc(prev(c.last))}</span>${c.unread ? `<span class="badge">${c.unread}</span>` : ""}</small></div></button>`).join("") || `<div class="empty" style="margin:20px auto;display:table">گفتگویی نیست</div>`;
}
$("chatlist").onclick = e => { const r = e.target.closest(".row"); if (r) openChat(r.dataset.id); };
$("q").oninput = renderChats;

/* ---------- messages ---------- */
const SEL = () => "id,conversation_id,sender_id,body,message_type,file_url,file_name,mime_type,duration_seconds,reply_to_id,created_at" + (hasEdit ? ",edited_at" : "") + ",profiles(id,display_name,username,avatar_url),bot_accounts(display_name)";
async function fetchMsgs(id, before) {
  const run = () => { let q = sb.from("messages").select(SEL()).eq("conversation_id", id).order("created_at", { ascending: false }).limit(60); if (before) q = q.lt("created_at", before); return q; };
  let { data, error } = await run();
  if (error && /edited_at/.test(error.message)) { hasEdit = false; ({ data, error } = await run()); }
  if (error) { toast("پیام‌ها بارگذاری نشدند."); return []; }
  return (data || []).reverse();
}
async function openChat(id) {
  const c = chats.find(x => x.id === id); if (!c) return; cur = c; c.unread = 0; reply = editing = null; ctxUpdate();
  $("app").classList.add("open"); if (history.state !== "chat") history.pushState("chat", "");
  $("title").textContent = ctitle(c); $("headAv").innerHTML = av(ctitle(c), cpic(c), 40); head();
  $("composer").hidden = c.kind === "channel" && c.owner_id !== me.id;
  $("msgs").innerHTML = '<div class="empty">در حال بارگذاری…</div>'; renderChats();
  const mine = id; const m = await fetchMsgs(id); if (cur?.id !== mine) return; msgs = m; renderMsgs(true); room(id);
  if (innerWidth > 760) $("input").focus();
}
function head() {
  if (!cur) return; const n = cur.conversation_members?.length || 0;
  $("sub").textContent = cur.kind === "private" ? (partner(cur)?.username ? "@" + partner(cur).username : "") : cur.kind === "channel" ? "کانال" : `${n.toLocaleString("fa-IR")} عضو`;
}
function bubble(m, p) {
  const own = m.sender_id === me.id, nm = m.profiles?.display_name || m.bot_accounts?.display_name || "";
  let h = !p || new Date(p.created_at).toDateString() !== new Date(m.created_at).toDateString() ? `<div class="day"><span>${fD(m.created_at)}</span></div>` : "";
  const r = m.reply_to_id && msgs.find(x => x.id === m.reply_to_id); let media = "";
  if (m.file_url) {
    const mt = m.mime_type || "";
    media = mt.startsWith("image/") ? `<img class="mi" src="${esc(m.file_url)}" loading="lazy" alt="">` : m.message_type === "voice" || mt.startsWith("audio/") ? `<audio controls preload="none" src="${esc(m.file_url)}"></audio>` : `<a class="fl" href="${esc(m.file_url)}" target="_blank" rel="noopener">${esc(m.file_name || "فایل")}</a>`;
  }
  const t = m.file_url && ["فایل", "پیام صوتی"].includes(m.body) ? "" : m.body;
  return h + `<div class="b ${own ? "own" : ""} ${m.pending ? "pend" : ""}" data-id="${m.id}">${!own && cur.kind !== "private" && nm ? `<b class="nm" style="color:hsl(${hue(nm)} 60% 48%)">${esc(nm)}</b>` : ""}${r ? `<div class="rp">${esc((r.body || "").slice(0, 80))}</div>` : ""}${media}${t ? `<span class="tx">${esc(t)}</span>` : ""}<i class="mt">${m.edited_at ? "ویرایش‌شده " : ""}${fT(m.created_at)}</i></div>`;
}
function renderMsgs(bottom) {
  const el = $("msgs"), near = el.scrollHeight - el.scrollTop - el.clientHeight < 140;
  el.innerHTML = msgs.length ? msgs.map((m, i) => bubble(m, msgs[i - 1])).join("") : '<div class="empty">هنوز پیامی نیست</div>';
  if (bottom || near) el.scrollTop = el.scrollHeight;
}
function addMsg(m) { if (msgs.some(x => x.id === m.id)) return; msgs.push(m); msgs.sort((a, b) => new Date(a.created_at) - new Date(b.created_at)); renderMsgs(m.sender_id === me.id); }
$("msgs").onscroll = async e => {
  const el = e.target; if (el.scrollTop > 40 || !cur || !msgs.length || el.dataset.busy) return; el.dataset.busy = 1;
  const id = cur.id, h = el.scrollHeight, o = await fetchMsgs(id, msgs[0].created_at);
  if (cur?.id === id && o.length) { msgs = o.concat(msgs); renderMsgs(); el.scrollTop = el.scrollHeight - h; }
  setTimeout(() => delete el.dataset.busy, o.length ? 200 : 4000);
};
async function send() {
  const t = $("input").value.trim(); if (!t || !cur) return;
  if (editing) {
    const id = editing.id; editing = null; ctxUpdate(); $("input").value = ""; grow();
    const { error } = await sb.from("messages").update({ body: t, edited_at: new Date().toISOString() }).eq("id", id); if (error) toast("ویرایش انجام نشد (upgrade.sql اجرا شده؟)"); return;
  }
  const row = { conversation_id: cur.id, sender_id: me.id, body: t }; if (reply) row.reply_to_id = reply.id;
  reply = null; ctxUpdate(); $("input").value = ""; grow();
  const tid = "tmp" + Date.now(); msgs.push({ ...row, id: tid, created_at: new Date().toISOString(), profiles: me.profile, pending: 1 }); renderMsgs(true);
  const { data, error } = await sb.from("messages").insert(row).select(SEL()).single();
  msgs = msgs.filter(x => x.id !== tid);
  if (error) { renderMsgs(); toast(error.message || "ارسال نشد."); $("input").value = t; grow(); } else addMsg(data);
}
function grow() { const i = $("input"); i.style.height = "auto"; i.style.height = Math.min(i.scrollHeight, 140) + "px"; const e = !i.value.trim(); $("sendBtn").hidden = e; $("micBtn").hidden = !e; }
$("input").oninput = () => { grow(); typing(); };
$("input").onkeydown = e => { if (e.key === "Enter" && !e.shiftKey && innerWidth > 760) { e.preventDefault(); send(); } };
$("sendBtn").onclick = send;
function ctxUpdate() {
  const m = editing || reply; $("ctx").hidden = !m;
  if (m) $("ctxTxt").textContent = (editing ? "ویرایش: " : "پاسخ: ") + (m.body || "").slice(0, 70);
}
$("ctxX").onclick = () => { reply = editing = null; ctxUpdate(); };

/* message actions */
$("msgs").onclick = e => {
  const b = e.target.closest(".b"); if (!b || e.target.closest("a,audio,img")) return;
  const m = msgs.find(x => x.id === b.dataset.id); if (!m || m.pending) return;
  const own = m.sender_id === me.id, acts = [["پاسخ", () => { reply = m; editing = null; ctxUpdate(); $("input").focus(); }], ["کپی", () => navigator.clipboard?.writeText(m.body).then(() => toast("کپی شد"))]];
  if (own && !m.file_url) acts.push(["ویرایش", () => { editing = m; reply = null; ctxUpdate(); $("input").value = m.body; grow(); $("input").focus(); }]);
  if (own) acts.push(["حذف", async () => { if (!confirm("این پیام حذف شود؟")) return; const { error } = await sb.from("messages").delete().eq("id", m.id); if (error) toast("حذف انجام نشد (upgrade.sql اجرا شده؟)"); else { msgs = msgs.filter(x => x.id !== m.id); renderMsgs(); } }]);
  const s = $("sheet"); s.innerHTML = "<div></div>"; acts.forEach(([n, f]) => { const x = document.createElement("button"); x.textContent = n; x.onclick = () => { s.hidden = true; f(); }; s.firstChild.append(x); }); s.hidden = false;
};
$("sheet").onclick = e => { if (e.target.id === "sheet") e.target.hidden = true; };

/* realtime */
function subscribe() {
  live = sb.channel("msgs").on("postgres_changes", { event: "*", schema: "public", table: "messages" }, async p => {
    if (p.eventType === "DELETE") { msgs = msgs.filter(x => x.id !== p.old.id); if (cur) renderMsgs(); return; }
    const id = p.new.conversation_id, c = chats.find(x => x.id === id); if (!c) { loadChats(); return; }
    if (p.eventType === "INSERT") { c.last = p.new; if ((!cur || cur.id !== id) && p.new.sender_id !== me.id) c.unread++; }
    if (cur?.id === id) { const { data } = await sb.from("messages").select(SEL()).eq("id", p.new.id).single(); if (data) p.eventType === "UPDATE" ? (msgs = msgs.map(x => x.id === data.id ? data : x), renderMsgs()) : addMsg(data); }
    renderChats();
  }).subscribe();
}
function room(id) {
  if (rc) sb.removeChannel(rc);
  rc = sb.channel("room:" + id).on("broadcast", { event: "typing" }, ({ payload }) => { if (payload.u === me.id) return; $("sub").textContent = `${payload.n} در حال نوشتن…`; clearTimeout(tt); tt = setTimeout(head, 2500); }).subscribe();
}
function typing() { if (!rc || Date.now() - lastTyping < 2000) return; lastTyping = Date.now(); rc.send({ type: "broadcast", event: "typing", payload: { u: me.id, n: me.profile?.display_name || "" } }); }

/* media */
async function upload(file, type = "file", dur) {
  if (!cur || !file) return; if (file.size > 50 * 2 ** 20) return toast("حجم فایل نباید بیشتر از ۵۰ مگابایت باشد.");
  toast("در حال ارسال…");
  const path = `${me.id}/${crypto.randomUUID()}-${file.name.replace(/[^\w.-]/g, "_")}`, bk = sb.storage.from("bipolarchat-media");
  const u = await bk.upload(path, file, { contentType: file.type || "application/octet-stream" }); if (u.error) return toast("آپلود انجام نشد؛ دسترسی Storage را بررسی کنید.");
  const s = await bk.createSignedUrl(path, 31536000); if (s.error) return toast("لینک فایل ساخته نشد.");
  const { error } = await sb.from("messages").insert({ conversation_id: cur.id, sender_id: me.id, body: type === "voice" ? "پیام صوتی" : "فایل", message_type: type, file_url: s.data.signedUrl, file_name: file.name, file_size: file.size, mime_type: file.type || null, duration_seconds: dur || null });
  if (error) toast(error.message);
}
$("attachBtn").onclick = () => $("file").click();
$("file").onchange = e => { const f = e.target.files[0]; e.target.value = ""; upload(f); };
$("micBtn").onclick = async () => {
  if (rec) { rec.stop(); return; }
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") return toast("ضبط صدا پشتیبانی نمی‌شود.");
  try {
    const st = await navigator.mediaDevices.getUserMedia({ audio: true }), mt = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find(t => MediaRecorder.isTypeSupported(t)) || "";
    const r = new MediaRecorder(st, mt ? { mimeType: mt } : undefined), ch = [], t0 = Date.now(); rec = r; $("micBtn").classList.add("rec");
    r.ondataavailable = e => e.data.size && ch.push(e.data);
    r.onstop = () => { st.getTracks().forEach(x => x.stop()); rec = null; $("micBtn").classList.remove("rec"); const b = new Blob(ch, { type: r.mimeType || "audio/webm" }); upload(new File([b], `voice-${Date.now()}.${b.type.includes("mp4") ? "m4a" : "webm"}`, { type: b.type }), "voice", Math.max(1, Math.round((Date.now() - t0) / 1000))); };
    r.start();
  } catch { toast("دسترسی میکروفون داده نشد."); }
};

/* new chat / group / channel */
const dN = $("dlgNew"), dP = $("dlgProfile");
document.querySelectorAll("[data-close]").forEach(b => b.onclick = () => b.closest("dialog").close());
$("newBtn").onclick = () => { $("uq").value = ""; $("res").innerHTML = ""; dN.showModal(); };
dN.querySelectorAll(".tabs button").forEach(b => b.onclick = () => { kind = b.dataset.k; dN.querySelectorAll(".tabs button").forEach(x => x.classList.toggle("on", x === b)); $("paneP").hidden = kind !== "private"; $("paneC").hidden = kind === "private"; });
let st;
$("uq").oninput = e => { clearTimeout(st); st = setTimeout(() => find(e.target.value), 300); };
async function find(raw) {
  const q = raw.trim().replace(/^@/, "").replace(/[,()%*\\]/g, ""); if (q.length < 2) { $("res").innerHTML = ""; return; }
  const [u, c] = await Promise.all([
    sb.from("profiles").select("id,display_name,username,avatar_url").neq("id", me.id).or(`username.ilike.%${q}%,display_name.ilike.%${q}%`).limit(10),
    sb.from("conversations").select("id,title,username,kind").eq("is_public", true).ilike("username", `%${q}%`).limit(5)]);
  $("res").innerHTML = (u.data || []).map(p => `<button class="row" data-u="${p.id}">${av(p.display_name, p.avatar_url, 40)}<div class="m"><b><span>${esc(p.display_name)}</span></b><small><span>${p.username ? "@" + esc(p.username) : ""}</span></small></div></button>`).join("") +
    (c.data || []).map(x => `<button class="row" data-c="${x.id}" data-n="${esc(x.username)}">${av(x.title, null, 40)}<div class="m"><b><span>${esc(x.title)}</span></b><small><span>@${esc(x.username)}</span></small></div></button>`).join("") || '<div class="empty" style="margin:12px auto;display:table">نتیجه‌ای نیست</div>';
}
$("res").onclick = async e => {
  const r = e.target.closest(".row"); if (!r) return; let id = r.dataset.c;
  if (r.dataset.u) { const { data, error } = await sb.rpc("create_private_conversation", { other_user: r.dataset.u }); if (error) return toast(fa(error.message)); id = data; }
  else if (!chats.some(c => c.id === id)) { const { error } = await sb.rpc("join_public_channel", { p_username: r.dataset.n }); if (error) return toast(fa(error.message)); }
  dN.close(); await loadChats(); openChat(id);
};
$("gBtn").onclick = async () => {
  const title = $("gt").value.trim(), un = $("gu").value.trim().replace(/^@/, "").toLowerCase();
  if (!title) return toast("عنوان را وارد کنید."); if (un && !/^[a-z0-9_]{3,32}$/.test(un)) return toast("آیدی: ۳ تا ۳۲ حرف a-z، عدد یا _");
  const { data, error } = await sb.rpc("create_community", { p_kind: kind, p_title: title, p_username: un || null, p_description: $("gd").value.trim(), p_is_public: true });
  if (error) return toast(fa(error.message)); ["gt", "gu", "gd"].forEach(i => $(i).value = ""); dN.close(); await loadChats(); openChat(data);
};

/* profile / theme */
$("profileBtn").onclick = () => { const p = me.profile || {}; $("pn").value = p.display_name || ""; $("pu").value = p.username || ""; $("pb").value = p.bio || ""; dP.showModal(); };
$("pSave").onclick = async () => {
  const { data, error } = await sb.rpc("update_my_profile", { p_display_name: $("pn").value.trim(), p_username: $("pu").value.trim().replace(/^@/, "").toLowerCase(), p_bio: $("pb").value.trim() });
  if (error) return toast(fa(error.message)); me.profile = { ...me.profile, ...data }; dP.close(); toast("ذخیره شد");
};
$("outBtn").onclick = () => { dP.close(); sb.auth.signOut(); };
$("themeBtn").onclick = () => { const d = document.documentElement, dark = (d.dataset.theme || (matchMedia("(prefers-color-scheme:dark)").matches ? "dark" : "light")) === "dark"; d.dataset.theme = dark ? "light" : "dark"; localStorage.setItem("theme", d.dataset.theme); };
if (localStorage.getItem("theme")) document.documentElement.dataset.theme = localStorage.getItem("theme");

/* navigation (Android back button) */
$("back").onclick = () => history.state === "chat" ? history.back() : closeChat();
function closeChat() { $("app").classList.remove("open"); cur = null; renderChats(); }
addEventListener("popstate", () => { if ($("app").classList.contains("open")) closeChat(); });
setMode("login"); grow();
