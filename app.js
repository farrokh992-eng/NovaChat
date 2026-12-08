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
  await loadMe();
  await loadChats(); subscribe();
}
function stop() {
  $("app").hidden = true; $("authView").hidden = false; chats = []; cur = null; msgs = [];
  if (live) sb.removeChannel(live); if (live2) sb.removeChannel(live2); if (rc) sb.removeChannel(rc); live = live2 = rc = null;
}

/* ---------- chat list ---------- */
const partner = c => c.conversation_members?.map(m => m.profiles).find(p => p && p.id !== me.id);
const ctitle = c => c.kind === "private" ? (partner(c)?.display_name || c.bot?.display_name || c.title || "پیام‌های ذخیره‌شده") : (c.title || "گروه");
const cpic = c => c.kind === "private" ? (partner(c)?.avatar_url || c.bot?.avatar_url) : null;
const prev = m => !m ? "" : m.message_type === "voice" ? "پیام صوتی" : m.message_type === "file" && m.body === "فایل" ? "فایل" : (m.body || "").slice(0, 60);
async function loadChats() {
  await Promise.all(["ensure_notification_chat", "ensure_saved_messages_chat"].map(f => sb.rpc(f).then(() => {}, () => {})));
  const { data, error } = await sb.from("conversation_members").select("conversations(id,title,description,kind,username,is_verified,owner_id,conversation_members(user_id,profiles(id,display_name,username,avatar_url,is_verified)))").eq("user_id", me.id);
  if (error) return toast("گفتگوها بارگذاری نشدند.");
  const old = Object.fromEntries(chats.map(c => [c.id, c.unread]));
  chats = (data || []).map(r => r.conversations).filter(Boolean);
  await Promise.all(chats.map(async c => {
    c.unread = old[c.id] || 0;
    const { data: l } = await sb.from("messages").select("body,message_type,created_at,sender_id,bot_id").eq("conversation_id", c.id).order("created_at", { ascending: false }).limit(1);
    c.last = l?.[0] || null; if (c.last?.bot_id && !bcache[c.last.bot_id]) await hydrate([c.last]); c.bot = c.last?.bot_id ? bcache[c.last.bot_id] : null;
  }));
  renderChats();
}
/* ---------- messages ---------- */
const SEL = () => "id,conversation_id,sender_id,bot_id,body,message_type,file_url,file_name,mime_type,duration_seconds,reply_to_id,created_at" + (hasEdit ? ",edited_at" : "");
const pcache = {}, bcache = {};
async function hydrate(arr) {
  (chats || []).forEach(c => (c.conversation_members || []).forEach(m => m.profiles && (pcache[m.profiles.id] = m.profiles)));
  if (me?.profile) pcache[me.id] = me.profile;
  const pid = [...new Set(arr.map(m => m.sender_id).filter(x => x && !pcache[x]))], bid = [...new Set(arr.map(m => m.bot_id).filter(x => x && !bcache[x]))];
  await Promise.all([
    pid.length && sb.from("profiles").select("id,display_name,username,avatar_url").in("id", pid).then(r => (r.data || []).forEach(p => pcache[p.id] = p)),
    bid.length && sb.from("bot_accounts").select("id,display_name,username,avatar_url").in("id", bid).then(r => (r.data || []).forEach(b => bcache[b.id] = b))]);
  arr.forEach(m => { m.profiles = pcache[m.sender_id] || null; m.bot = bcache[m.bot_id] || null; });
  return arr;
}
async function fetchMsgs(id, before) {
  const run = () => { let q = sb.from("messages").select(SEL()).eq("conversation_id", id).order("created_at", { ascending: false }).limit(60); if (before) q = q.lt("created_at", before); return q; };
  let { data, error } = await run();
  if (error && /edited_at/.test(error.message)) { hasEdit = false; ({ data, error } = await run()); }
  if (error) { toast("پیام‌ها بارگذاری نشدند."); return []; }
  return hydrate((data || []).reverse());
}
async function openChat(id) {
  const c = chats.find(x => x.id === id); if (!c) return; cur = c; c.unread = 0; reply = editing = null; ctxUpdate();
  $("app").classList.add("open"); if (history.state !== "chat") history.pushState("chat", "");
  $("title").innerHTML = esc(ctitle(c)) + (isV(c) ? VF : ""); chatQ = ""; $("sbar").hidden = true; $("emo").hidden = true; $("headAv").innerHTML = av(ctitle(c), cpic(c), 40); head();
  $("composer").hidden = true; canPost(c).then(ok => { if (cur?.id === c.id) { $("composer").hidden = !ok; if (!ok) $("sub").textContent = "فقط مدیران می‌توانند پیام بفرستند"; } });
  $("msgs").innerHTML = '<div class="empty">در حال بارگذاری…</div>'; renderChats();
  const mine = id; const m = await fetchMsgs(id); if (cur?.id !== mine) return; msgs = m; renderMsgs(true); room(id); loadRx();
  if (innerWidth > 760) $("input").focus();
}
function head() {
  if (!cur) return; const n = cur.conversation_members?.length || 0;
  $("sub").textContent = cur.kind === "private" ? (partner(cur)?.username ? "\u2066@" + partner(cur).username + "\u2069" : "") : cur.kind === "channel" ? "کانال" : `${n.toLocaleString("fa-IR")} عضو`;
}
function bubble(m, p) {
  const own = m.sender_id === me.id, nm = m.profiles?.display_name || m.bot?.display_name || "";
  let h = !p || new Date(p.created_at).toDateString() !== new Date(m.created_at).toDateString() ? `<div class="day"><span>${fD(m.created_at)}</span></div>` : "";
  const r = m.reply_to_id && msgs.find(x => x.id === m.reply_to_id); let media = "";
  if (m.file_url) {
    const mt = m.mime_type || "";
    media = mt.startsWith("image/") ? `<img class="mi" src="${esc(m.file_url)}" loading="lazy" alt="">` : m.message_type === "voice" || mt.startsWith("audio/") ? `<audio controls preload="none" src="${esc(m.file_url)}"></audio>` : `<a class="fl" href="${esc(m.file_url)}" target="_blank" rel="noopener">${esc(m.file_name || "فایل")}</a>`;
  }
  const t = m.file_url && ["فایل", "پیام صوتی"].includes(m.body) ? "" : m.body;
  return h + `<div class="b ${own ? "own" : ""} ${m.pending ? "pend" : ""}" data-id="${m.id}">${!own && cur.kind !== "private" && nm ? `<b class="nm" style="color:hsl(${hue(nm)} 60% 48%)">${esc(nm)}</b>` : ""}${r ? `<div class="rp">${esc((r.body || "").slice(0, 80))}</div>` : ""}${media}${t ? `<span class="tx">${link(esc(t))}</span>` : ""}${rxHtml(m)}<i class="mt">${m.edited_at ? "ویرایش‌شده " : ""}${fT(m.created_at)}</i></div>`;
}
function renderMsgs(bottom) {
  const el = $("msgs"), near = el.scrollHeight - el.scrollTop - el.clientHeight < 140;
  const L = list(); el.innerHTML = L.length ? L.map((m, i) => bubble(m, L[i - 1])).join("") : '<div class="empty">هنوز پیامی نیست</div>';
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
  if (error) { renderMsgs(); toast(error.message || "ارسال نشد."); $("input").value = t; grow(); } else { await hydrate([data]); addMsg(data); }
}
function grow() { const i = $("input"); i.style.height = "auto"; i.style.height = Math.min(i.scrollHeight, 140) + "px"; const e = !i.value.trim(); $("sendBtn").hidden = e; $("micBtn").hidden = !e; }
$("input").oninput = () => { grow(); typing(); };
$("input").onkeydown = e => { if (e.key === "Enter" && !e.shiftKey && innerWidth > 760 && cfg.enter) { e.preventDefault(); send(); } };
$("sendBtn").onclick = send;
function ctxUpdate() {
  const m = editing || reply; $("ctx").hidden = !m;
  if (m) $("ctxTxt").textContent = (editing ? "ویرایش: " : "پاسخ: ") + (m.body || "").slice(0, 70);
}
$("ctxX").onclick = () => { reply = editing = null; ctxUpdate(); };

/* message actions */
$("msgs").onclick = e => {
  const rc2 = e.target.closest(".rx button"); if (rc2) return react(rc2.dataset.m, rc2.dataset.e);
  const b = e.target.closest(".b"); if (!b || e.target.closest("a,audio,img")) return;
  const m = msgs.find(x => x.id === b.dataset.id); if (!m || m.pending) return;
  const own = m.sender_id === me.id, acts = [["پاسخ", () => { reply = m; editing = null; ctxUpdate(); $("input").focus(); }], ["کپی", () => navigator.clipboard?.writeText(m.body).then(() => toast("کپی شد"))]];
  acts.push(["بازارسال", () => fwd(m)]);
  if (!own) acts.push(["گزارش", () => report("message", m.id, m.conversation_id, m.id)]);
  if (!own && me.level !== "user") acts.push(["حذف (مدیر)", async () => { if (!confirm("پیام برای همه حذف شود؟")) return; const { error } = await sb.rpc("admin_delete_message", { mid: m.id }); if (error) toast("انجام نشد؛ upgrade.sql را اجرا کنید."); else { msgs = msgs.filter(x => x.id !== m.id); renderMsgs(); } }, 1]);
  if (own && !m.file_url) acts.push(["ویرایش", () => { editing = m; reply = null; ctxUpdate(); $("input").value = m.body; grow(); $("input").focus(); }]);
  if (own) acts.push(["حذف", async () => { if (!confirm("این پیام حذف شود؟")) return; const { error } = await sb.from("messages").delete().eq("id", m.id); if (error) toast("حذف انجام نشد (upgrade.sql اجرا شده؟)"); else { msgs = msgs.filter(x => x.id !== m.id); renderMsgs(); } }]);
  const row = document.createElement("div"); row.className = "rxr"; ["👍", "❤️", "😂", "😮", "😢", "🔥"].forEach(x => { const y = document.createElement("button"); y.textContent = x; y.onclick = () => { $("sheet").hidden = true; react(m.id, x); }; row.append(y); }); sheet(acts, row);
};
$("sheet").onclick = e => { if (e.target.id === "sheet") e.target.hidden = true; };

/* realtime */
function subscribe() {
  live = sb.channel("msgs").on("postgres_changes", { event: "*", schema: "public", table: "messages" }, async p => {
    if (p.eventType === "DELETE") { msgs = msgs.filter(x => x.id !== p.old.id); if (cur) renderMsgs(); return; }
    const id = p.new.conversation_id, c = chats.find(x => x.id === id); if (!c) { loadChats(); return; }
    if (p.eventType === "INSERT") { c.last = p.new; if (p.new.bot_id && !c.bot) { await hydrate([p.new]); c.bot = p.new.bot; } notify(p.new, c); if ((!cur || cur.id !== id) && p.new.sender_id !== me.id) c.unread++; }
    if (cur?.id === id) { const { data } = await sb.from("messages").select(SEL()).eq("id", p.new.id).single(); if (data) await hydrate([data]); if (data) p.eventType === "UPDATE" ? (msgs = msgs.map(x => x.id === data.id ? data : x), renderMsgs()) : addMsg(data); }
    renderChats();
  }).subscribe();
  live2 = sb.channel("rx").on("postgres_changes", { event: "*", schema: "public", table: "message_reactions" }, () => { clearTimeout(rxT); rxT = setTimeout(loadRx, 300); }).subscribe();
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
    sb.from("profiles").select("id,display_name,username,avatar_url,is_verified").neq("id", me.id).or(`username.ilike.%${q}%,display_name.ilike.%${q}%`).limit(10),
    sb.from("conversations").select("id,title,username,kind").eq("is_public", true).ilike("username", `%${q}%`).limit(5)]);
  $("res").innerHTML = (u.data || []).map(p => `<button class="row" data-u="${p.id}">${av(p.display_name, p.avatar_url, 40)}<div class="m"><b><span>${esc(p.display_name)}</span></b><small><span>${p.username ? at(p.username) : ""}</span></small></div></button>`).join("") +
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

/* profile edit */
$("pSave").onclick = async () => {
  const { data, error } = await sb.rpc("update_my_profile", { p_display_name: $("pn").value.trim(), p_username: $("pu").value.trim().replace(/^@/, "").toLowerCase(), p_bio: $("pb").value.trim() });
  if (error) return toast(fa(error.message)); me.profile = { ...me.profile, ...data }; dP.close(); toast("ذخیره شد"); renderProfile();
};
/* navigation (Android back button) */
$("back").onclick = () => history.state === "chat" ? history.back() : closeChat();
function closeChat() { $("app").classList.remove("open"); cur = null; chatQ = ""; renderChats(); }
addEventListener("popstate", () => { if ($("app").classList.contains("open")) closeChat(); });
setMode("login"); grow();

/* ================= v7.1: settings, themes, tabs, profile, admin ================= */
const cfg = Object.assign({ theme: "auto", wall: 0, fs: 15, notif: true, sound: true, enter: true, pin: {}, mute: {}, arch: {} }, JSON.parse(localStorage.getItem("cfg") || "{}"));
const saveCfg = () => localStorage.setItem("cfg", JSON.stringify(cfg));
const WALLS = ["radial-gradient(circle at 20% 10%,#ffffff55,transparent 50%)", "linear-gradient(160deg,#ffffff22,#0000001a)", "radial-gradient(circle at 80% 90%,color-mix(in srgb,var(--ac) 30%,transparent),transparent 60%)", "none"];
const THEMES = [["auto", "خودکار (سیستم)", "#fff", "#17212b"], ["sky", "آسمانی", "#f1f4f8", "#3390ec"], ["rose", "گل‌سرخی", "#faf1f4", "#e8457a"], ["mint", "نعنایی", "#eff7f4", "#14a37f"], ["sand", "شنی", "#f7f2ea", "#c9822b"], ["night", "شب", "#17212b", "#5eb5f7"], ["amoled", "آمولد", "#000", "#5eb5f7"], ["violet", "بنفش", "#1b1630", "#a78bfa"], ["forest", "جنگل", "#14211c", "#4ade9c"]];
function applyCfg() {
  const d = document.documentElement; if (cfg.theme === "auto") d.removeAttribute("data-theme"); else d.dataset.theme = cfg.theme;
  d.style.setProperty("--fs", cfg.fs + "px"); d.style.setProperty("--wall", WALLS[cfg.wall] || "none");
}
applyCfg();
const at = u => `<bdi dir="ltr">@${esc(u)}</bdi>`;
const VF = '<svg class="vf" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="currentColor"/><path d="M7.5 12.5l3 3 6-6.5" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const isV = c => c.kind === "private" ? partner(c)?.is_verified : c.is_verified;
const link = h => h.replace(/(https?:\/\/[^\s<]+)/g, '<a class="fl" href="$1" target="_blank" rel="noopener">$1</a>');
async function loadMe() {
  me.level = await sb.rpc("my_admin_level").then(r => r.data || "user", () => "user");
  if (me.level === "user") await sb.rpc("claim_owner").then(async () => { me.level = await sb.rpc("my_admin_level").then(r => r.data || "user", () => "user"); }, () => {});
  for (const S of ["id,display_name,username,bio,avatar_url,role,is_verified,created_at", "id,display_name,username,avatar_url,role,is_verified", "id,display_name,username,avatar_url"]) {
    const r = await sb.from("profiles").select(S).eq("id", me.id).single(); if (!r.error && r.data) { me.profile = r.data; break; }
  }
  if (me.level !== "user") sb.rpc("ensure_reports_chat").then(() => {}, () => {});
}
function sheet(acts, top) {
  const s = $("sheet"); s.innerHTML = "<div></div>"; const d = s.firstChild; if (top) d.append(top);
  acts.forEach(([n, f, dg]) => { const x = document.createElement("button"); x.textContent = n; if (dg) x.className = "danger"; x.onclick = () => { s.hidden = true; f(); }; d.append(x); }); s.hidden = false;
}

/* tabs */
let page = "chats", filt = "all", chatQ = "", rx = {}, rxT, live2;
function go(p) {
  page = p; document.querySelector(".side").dataset.page = p;
  document.querySelectorAll(".nav button").forEach(b => b.classList.toggle("on", b.dataset.p === p));
  ["Chats", "Contacts", "Settings", "Profile"].forEach(n => $("pg" + n).hidden = n.toLowerCase() !== p);
  $("chips").hidden = p !== "chats"; $("q").hidden = !(p === "chats" || p === "contacts"); $("newBtn").hidden = p !== "chats";
  $("sideTitle").textContent = { chats: "گفتگوها", contacts: "مخاطبین", settings: "تنظیمات", profile: "پروفایل" }[p];
  if (p === "contacts") renderContacts(); if (p === "settings") renderSettings(); if (p === "profile") renderProfile();
}
document.querySelectorAll(".nav button").forEach(b => b.onclick = () => go(b.dataset.p));
const CH = [["all", "همه"], ["private", "خصوصی"], ["group", "گروه‌ها"], ["channel", "کانال‌ها"], ["unread", "خوانده‌نشده"], ["arch", "بایگانی"]];
$("chips").innerHTML = CH.map(([k, n]) => `<button data-k="${k}" class="${k === "all" ? "on" : ""}">${n}</button>`).join("");
$("chips").onclick = e => { const b = e.target.closest("button"); if (!b) return; filt = b.dataset.k; [...$("chips").children].forEach(x => x.classList.toggle("on", x === b)); renderChats(); };
$("q").oninput = () => page === "contacts" ? renderContacts() : renderChats();

function renderChats() {
  const q = $("q").value.trim().toLowerCase();
  let l = chats.filter(c => !q || ctitle(c).toLowerCase().includes(q)).filter(c => filt === "arch" ? cfg.arch[c.id] : !cfg.arch[c.id]).filter(c => filt === "all" || filt === "arch" || (filt === "unread" ? c.unread : c.kind === filt));
  l.sort((a, b) => (!!cfg.pin[b.id] - !!cfg.pin[a.id]) || new Date(b.last?.created_at || 0) - new Date(a.last?.created_at || 0));
  $("pgChats").innerHTML = l.map(c => `<button class="row ${cur?.id === c.id ? "on" : ""}" data-id="${c.id}">${av(ctitle(c), cpic(c))}<div class="m"><b><span>${esc(ctitle(c))}${isV(c) ? VF : ""}</span><span class="t">${cfg.pin[c.id] ? "📌 " : ""}${cfg.mute[c.id] ? "🔇 " : ""}${c.last ? fT(c.last.created_at) : ""}</span></b><small><span>${esc(prev(c.last))}</span>${c.unread ? `<span class="badge">${c.unread}</span>` : ""}</small></div></button>`).join("") || `<div class="empty" style="margin:24px auto;display:table">گفتگویی نیست</div>`;
}
$("pgChats").onclick = e => { const r = e.target.closest(".row"); if (!r) return; if (r.dataset.lp) { delete r.dataset.lp; return; } openChat(r.dataset.id); };
let lp;
$("pgChats").oncontextmenu = e => { const r = e.target.closest(".row"); if (r) { e.preventDefault(); chatMenu(chats.find(c => c.id === r.dataset.id)); } };
$("pgChats").ontouchstart = e => { const r = e.target.closest(".row"); if (r) lp = setTimeout(() => { r.dataset.lp = 1; chatMenu(chats.find(c => c.id === r.dataset.id)); }, 550); };
$("pgChats").ontouchend = $("pgChats").ontouchmove = () => clearTimeout(lp);

/* chat menu: pin / mute / archive / leave / delete / search */
function tog(k, id) { cfg[k][id] ? delete cfg[k][id] : cfg[k][id] = 1; saveCfg(); renderChats(); }
async function rpcDo(fn, c, msg) {
  if (!confirm(msg)) return; const { error } = await sb.rpc(fn, { cid: c.id });
  if (error) return toast(/not allowed/.test(error.message) ? "اجازه‌ی این کار را ندارید." : "انجام نشد؛ فایل upgrade.sql را اجرا کنید.");
  if (cur?.id === c.id) history.state === "chat" ? history.back() : closeChat(); await loadChats(); toast("انجام شد");
}
function chatMenu(c, withSearch) {
  if (!c) return; const own = c.owner_id === me.id || me.level === "owner", a = [];
  if (withSearch) a.push(["جستجو در گفتگو", toggleSearch]);
  a.push([cfg.pin[c.id] ? "برداشتن سنجاق" : "سنجاق گفتگو", () => tog("pin", c.id)], [cfg.mute[c.id] ? "صدادار کردن" : "بی‌صدا کردن", () => tog("mute", c.id)], [cfg.arch[c.id] ? "خروج از بایگانی" : "بایگانی", () => tog("arch", c.id)]);
  if (!c.bot && !(c.kind === "private" && !partner(c))) a.push(["گزارش", () => report(c.kind === "private" ? "user" : "conversation", c.kind === "private" ? partner(c).id : c.id, c.id)]);
  if (c.kind === "private" || !own) a.push([c.kind === "private" ? "حذف گفتگو" : "ترک " + (c.kind === "channel" ? "کانال" : "گروه"), () => rpcDo("leave_conversation", c, "مطمئنید؟"), 1]);
  if (c.kind !== "private" && own) a.push(["حذف کامل برای همه", () => rpcDo("delete_conversation", c, "این " + (c.kind === "channel" ? "کانال" : "گروه") + " و همه‌ی پیام‌هایش برای همیشه حذف شود؟"), 1]);
  sheet(a);
}
$("moreBtn").onclick = () => cur && chatMenu(cur, true);
function toggleSearch() { const h = !$("sbar").hidden; $("sbar").hidden = h; chatQ = ""; $("cq").value = ""; if (!h) $("cq").focus(); else renderMsgs(true); }
$("cq").oninput = e => { chatQ = e.target.value.trim().toLowerCase(); renderMsgs(true); };
const list = () => chatQ ? msgs.filter(m => (m.body || "").toLowerCase().includes(chatQ)) : msgs;
async function canPost(c) {
  if (c.kind !== "channel" || c.owner_id === me.id || me.level !== "user") return true;
  const { data } = await sb.from("conversation_admins").select("user_id").eq("conversation_id", c.id).eq("user_id", me.id).maybeSingle(); return !!data;
}

/* reports */
function report(type, target, conv, mid) {
  sheet(["اسپم", "محتوای نامناسب", "توهین یا آزار", "کلاهبرداری", "سایر"].map(r => [r, async () => {
    const { error } = await sb.rpc("submit_report", { p_type: type, p_target: target, p_conversation: conv || null, p_message: mid || null, p_reason: r });
    toast(error ? "گزارش ثبت نشد." : "گزارش برای مدیران ارسال شد.");
  }]));
}
/* reactions, forward, emoji */
async function loadRx() {
  const ids = msgs.filter(m => !String(m.id).startsWith("tmp")).map(m => m.id); if (!cur || !ids.length) return;
  const { data, error } = await sb.from("message_reactions").select("message_id,user_id,emoji").in("message_id", ids); if (error) return;
  rx = {}; (data || []).forEach(r => (rx[r.message_id] ??= []).push(r)); renderMsgs();
}
const rxHtml = m => { const g = {}; (rx[m.id] || []).forEach(r => (g[r.emoji] ??= []).push(r.user_id)); const k = Object.keys(g); return k.length ? `<div class="rx">${k.map(e => `<button data-m="${m.id}" data-e="${e}" class="${g[e].includes(me.id) ? "me" : ""}">${e} ${g[e].length > 1 ? g[e].length : ""}</button>`).join("")}</div>` : ""; };
async function react(mid, e) {
  const mine = (rx[mid] || []).some(r => r.user_id === me.id && r.emoji === e);
  const { error } = await (mine ? sb.from("message_reactions").delete().match({ message_id: mid, user_id: me.id, emoji: e }) : sb.from("message_reactions").insert({ message_id: mid, user_id: me.id, emoji: e }));
  if (error) toast("ری‌اکشن ثبت نشد (upgrade.sql اجرا شده؟)"); loadRx();
}
function fwd(m) {
  sheet(chats.filter(c => c.kind !== "channel" || c.owner_id === me.id).map(c => [ctitle(c), async () => {
    const { error } = await sb.from("messages").insert({ conversation_id: c.id, sender_id: me.id, body: m.file_url ? m.body : "↪ " + m.body, message_type: m.message_type || "text", file_url: m.file_url || null, file_name: m.file_name || null, mime_type: m.mime_type || null });
    toast(error ? "بازارسال نشد" : "بازارسال شد");
  }]));
}
const EM = "😀😂😍🥰😎🤔😢😡👍👎🙏👏🔥❤️💔🎉✨💯😴🤝👀🙌😅🥲".match(/\p{Extended_Pictographic}\uFE0F?/gu);
$("emo").innerHTML = EM.map(e => `<button>${e}</button>`).join("");
$("emoBtn").onclick = () => $("emo").hidden = !$("emo").hidden;
$("emo").onclick = e => { if (e.target.tagName === "BUTTON") { const i = $("input"); i.value += e.target.textContent; grow(); i.focus(); } };

/* notifications */
let ac; function beep() { try { ac ??= new AudioContext(); const o = ac.createOscillator(), g = ac.createGain(); o.connect(g); g.connect(ac.destination); o.frequency.value = 880; g.gain.setValueAtTime(.08, ac.currentTime); g.gain.exponentialRampToValueAtTime(.001, ac.currentTime + .25); o.start(); o.stop(ac.currentTime + .25); } catch {} }
function notify(m, c) {
  if (!cfg.notif || cfg.mute[c.id] || m.sender_id === me.id || (cur?.id === c.id && !document.hidden)) return; if (cfg.sound) beep();
  if (document.hidden && window.Notification && Notification.permission === "granted") new Notification(ctitle(c), { body: prev(m), icon: "icon-192.png" });
}

/* contacts */
const userRow = p => `<button class="row" data-u="${p.id}">${av(p.display_name, p.avatar_url, 44)}<div class="m"><b><span>${esc(p.display_name)}${p.is_verified ? VF : ""}</span></b><small><span>${p.username ? at(p.username) : ""}</span></small></div></button>`;
async function renderContacts() {
  const q = $("q").value.trim().replace(/^@/, "").replace(/[,()%*\\]/g, ""), mine = new Map();
  chats.filter(c => c.kind === "private").forEach(c => { const p = partner(c); if (p) mine.set(p.id, p); });
  const l = [...mine.values()].filter(p => !q || (p.display_name + (p.username || "")).toLowerCase().includes(q.toLowerCase())).sort((a, b) => a.display_name.localeCompare(b.display_name, "fa"));
  let h = `<div class="grp"><button class="it" id="inv"><span>دعوت دوستان</span></button></div>` + (l.map(userRow).join("") || '<div class="empty" style="margin:20px auto;display:table">مخاطبی نیست؛ نام یا آیدی را جستجو کنید</div>');
  if (q.length >= 2) {
    const { data } = await sb.from("profiles").select("id,display_name,username,avatar_url,is_verified").neq("id", me.id).or(`username.ilike.%${q}%,display_name.ilike.%${q}%`).limit(15);
    const x = (data || []).filter(p => !mine.has(p.id)); if (x.length) h += `<div class="grp"><h4>نتایج جستجو</h4></div>` + x.map(userRow).join("");
  }
  if (page === "contacts") $("pgContacts").innerHTML = h;
}
$("pgContacts").onclick = async e => {
  if (e.target.closest("#inv")) { navigator.share ? navigator.share({ title: "BipolarChat", text: "بیا تو BipolarChat", url: location.href }).catch(() => {}) : navigator.clipboard?.writeText(location.href).then(() => toast("لینک کپی شد")); return; }
  const r = e.target.closest("[data-u]"); if (!r) return; const { data, error } = await sb.rpc("create_private_conversation", { other_user: r.dataset.u }); if (error) return toast(fa(error.message));
  await loadChats(); go("chats"); openChat(data);
};

/* settings */
const tgl = (k, n) => `<button class="it" data-t="${k}"><span>${n}</span><i class="tg ${cfg[k] ? "on" : ""}"></i></button>`;
function renderSettings() {
  $("pgSettings").innerHTML = `<div class="grp"><h4>ظاهر</h4><div class="sw">${THEMES.map(([k, n, bg, ac]) => `<button title="${n}" data-th="${k}" class="${cfg.theme === k ? "on" : ""}" style="background:linear-gradient(135deg,${bg} 50%,${ac} 50%)"></button>`).join("")}</div>
  <div class="sw">${WALLS.map((w, i) => `<button title="پس‌زمینه ${i + 1}" data-w="${i}" class="${cfg.wall === i ? "on" : ""}" style="background:${w === "none" ? "var(--chat)" : w + ",var(--chat)"}"></button>`).join("")}</div>
  <div class="it"><span>اندازه متن</span><input type="range" id="fs" min="13" max="20" value="${cfg.fs}"></div></div>
  <div class="grp"><h4>اعلان‌ها و صدا</h4>${tgl("notif", "اعلان پیام جدید")}${tgl("sound", "صدای پیام")}</div>
  <div class="grp"><h4>گفتگو</h4>${tgl("enter", "ارسال با Enter (دسکتاپ)")}</div>
  <div class="grp"><h4>حریم خصوصی و امنیت</h4><button class="it" data-a="pw"><span>تغییر رمز عبور</span></button><button class="it" data-a="others"><span>خروج از سایر دستگاه‌ها</span></button></div>
  <div class="grp"><h4>داده و حافظه</h4><button class="it" data-a="clear"><span>بازنشانی سنجاق، بی‌صدا و بایگانی</span></button></div>
  <div class="grp"><h4>درباره</h4><div class="it"><span>BipolarChat 7.1</span></div><button class="it danger" data-a="out"><span>خروج از حساب</span></button></div>`;
}
$("pgSettings").onclick = async e => {
  const t = e.target.closest("button"); if (!t) return;
  if (t.dataset.th) { cfg.theme = t.dataset.th; applyCfg(); saveCfg(); renderSettings(); }
  else if (t.dataset.w) { cfg.wall = +t.dataset.w; applyCfg(); saveCfg(); renderSettings(); }
  else if (t.dataset.t) { const k = t.dataset.t; cfg[k] = !cfg[k]; if (k === "notif" && cfg[k] && window.Notification && Notification.permission === "default") Notification.requestPermission(); saveCfg(); renderSettings(); }
  else if (t.dataset.a === "pw") { const p = prompt("رمز جدید (حداقل ۱۲ کاراکتر، حرف بزرگ و کوچک و عدد):"); if (!p) return; if (p.length < 12 || !/[a-z]/.test(p) || !/[A-Z]/.test(p) || !/\d/.test(p)) return toast("رمز ضعیف است."); const r = await sb.auth.updateUser({ password: p }); toast(r.error ? fa(r.error.message) : "رمز تغییر کرد."); }
  else if (t.dataset.a === "others") { await sb.auth.signOut({ scope: "others" }); toast("از سایر دستگاه‌ها خارج شدید."); }
  else if (t.dataset.a === "clear") { cfg.pin = {}; cfg.mute = {}; cfg.arch = {}; saveCfg(); toast("بازنشانی شد"); }
  else if (t.dataset.a === "out") sb.auth.signOut();
};
$("pgSettings").oninput = e => { if (e.target.id === "fs") { cfg.fs = +e.target.value; applyCfg(); saveCfg(); } };

/* profile + admin panel */
async function renderProfile() {
  const p = me.profile || {}, adm = me.level !== "user", ow = me.level === "owner", { data: { user } } = await sb.auth.getUser();
  $("pgProfile").innerHTML = `<div class="hero ${adm ? "adm" : ""}"><div id="myav">${av(p.display_name, p.avatar_url, 92)}</div><h2>${esc(p.display_name)}${p.is_verified || adm ? VF : ""}</h2><small>${p.username ? at(p.username) : "بدون نام کاربری"}</small><div>${ow ? '<span class="chip gold">👑 مدیر کل</span>' : adm ? '<span class="chip gold">مدیر</span>' : ""}<span class="chip">عضو از ${new Date(p.created_at || Date.now()).toLocaleDateString("fa-IR", { year: "numeric", month: "long" })}</span></div></div>
  <div class="grp"><h4>درباره من</h4><div class="it"><span>${esc(p.bio || "—")}</span></div><div class="it"><small>ایمیل</small><span dir="ltr" style="text-align:end">${esc(user?.email || "")}</span></div><button class="it" data-a="edit"><span>ویرایش پروفایل</span></button></div>${adm ? '<div id="admBox"></div>' : ""}`;
  if (adm) adminPanel(ow);
}
async function adminPanel(ow) {
  const cnt = (t, f) => { const q = sb.from(t).select("id", { count: "exact", head: true }); return f ? f(q) : q; };
  const [u, c, m, us, cs, rp] = await Promise.all([cnt("profiles"), cnt("conversations", q => q.eq("is_public", true)), cnt("messages"),
    sb.from("profiles").select("id,display_name,username,avatar_url,is_verified").limit(40),
    sb.from("conversations").select("id,title,username,kind,is_public").neq("kind", "private").order("created_at", { ascending: false }).limit(40),
    sb.from("reports").select("id,reporter_id,target_type,target_id,message_id,reason,created_at").eq("status", "open").order("created_at", { ascending: false }).limit(30)]);
  const rl = rp.data || []; await hydrate(rl.map(r => ({ sender_id: r.reporter_id })));
  const n = x => (x.count ?? 0).toLocaleString("fa-IR"), b = $("admBox"); if (!b) return; const TF = { message: "پیام", user: "کاربر", conversation: "گفتگو" };
  b.innerHTML = `<div class="grp"><h4>پنل مدیریت</h4><div class="stats"><div><b>${n(u)}</b><small>کاربر</small></div><div><b>${n(c)}</b><small>گروه/کانال عمومی</small></div><div><b>${rl.length.toLocaleString("fa-IR")}</b><small>گزارش باز</small></div></div></div>
  <div class="grp"><h4>ارسال اعلان (ربات Notification)</h4><div class="it" style="flex-direction:column;align-items:stretch"><textarea id="bcText" rows="3" placeholder="متن اعلان برای همه‌ی کاربران"></textarea><button class="primary" data-a="bcAll">ارسال به همه</button></div></div>
  <div class="grp"><h4>گزارش‌ها${rp.error ? " (upgrade.sql را اجرا کنید)" : ""}</h4>${rl.map(r => `<div class="it" style="flex-wrap:wrap"><span>${TF[r.target_type] || ""} — ${esc(r.reason)}<br><small>${esc(pcache[r.reporter_id]?.display_name || "؟")} · ${fT(r.created_at)}</small></span>${r.message_id ? `<button class="chip danger" data-rd="${r.id}" data-del="1">حذف پیام</button>` : ""}${r.target_type === "conversation" ? `<button class="chip danger" data-rd="${r.id}" data-del="1">حذف گفتگو</button>` : ""}<button class="chip" data-rd="${r.id}" data-st="dismissed">رد</button><button class="chip" data-rd="${r.id}" data-st="resolved">بسته</button></div>`).join("") || '<div class="it"><small>گزارش بازی نیست</small></div>'}</div>
  <div class="grp"><h4>کاربران</h4>${(us.data || []).map(p => `<div class="it">${av(p.display_name, p.avatar_url, 34)}<span>${esc(p.display_name)}${p.is_verified ? VF : ""} <small>${p.username ? at(p.username) : ""}</small></span><button class="chip" data-n="${p.id}">اعلان</button>${ow ? `<button class="chip" data-v="${p.id}" data-s="${p.is_verified ? 0 : 1}">${p.is_verified ? "لغو تیک" : "تیک ✓"}</button>` : ""}</div>`).join("")}</div>
  <div class="grp"><h4>گروه‌ها و کانال‌ها (${(cs.data || []).length.toLocaleString("fa-IR")})</h4>${(cs.data || []).map(x => `<div class="it"><span>${esc(x.title || "بدون نام")} <small>${x.username ? at(x.username) + " · " : ""}${x.kind === "channel" ? "کانال" : "گروه"}${x.is_public ? "" : " · خصوصی"}</small></span><button class="chip danger" data-d="${x.id}">حذف</button></div>`).join("") || '<div class="it"><small>موردی نیست</small></div>'}</div>`;
}
$("pgProfile").onclick = async e => {
  if (e.target.closest("#myav")) return $("pav").click();
  const t = e.target.closest("button"); if (!t) return;
  if (t.dataset.a === "edit") openEdit();
  else if (t.dataset.v) { const { error } = await sb.rpc("set_profile_verification", { p_user_id: t.dataset.v, p_verified: t.dataset.s === "1" }); toast(error ? "انجام نشد" : "انجام شد"); adminPanel(true); }
  else if (t.dataset.a === "bcAll") { const x = $("bcText").value.trim(); if (!x) return toast("متن اعلان را بنویسید."); if (!confirm("اعلان برای همه‌ی کاربران ارسال شود؟")) return; const { data, error } = await sb.rpc("admin_broadcast", { p_text: x }); toast(error ? "ارسال نشد؛ upgrade.sql را اجرا کنید." : `برای ${data} کاربر ارسال شد`); if (!error) $("bcText").value = ""; }
  else if (t.dataset.n) { const x = prompt("متن اعلان برای این کاربر:"); if (!x) return; const { error } = await sb.rpc("admin_broadcast", { p_text: x, p_user: t.dataset.n }); toast(error ? "ارسال نشد" : "ارسال شد"); }
  else if (t.dataset.rd) { const { error } = await sb.rpc("admin_resolve_report", { p_id: t.dataset.rd, p_status: t.dataset.st || "resolved", p_delete: !!t.dataset.del }); toast(error ? "انجام نشد" : "انجام شد"); adminPanel(me.level === "owner"); }
  else if (t.dataset.d) { if (!confirm("حذف کامل این گفتگو برای همه؟")) return; const { error } = await sb.rpc("delete_conversation", { cid: t.dataset.d }); toast(error ? "انجام نشد؛ upgrade.sql را اجرا کنید." : "حذف شد"); if (cur?.id === t.dataset.d) closeChat(); await loadChats(); adminPanel(true); }
};
function openEdit() { const p = me.profile || {}; $("pn").value = p.display_name || ""; $("pu").value = p.username || ""; $("pb").value = p.bio || ""; dP.showModal(); }
$("pavBtn").onclick = () => $("pav").click();
$("pav").onchange = async e => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  try {
    const img = await createImageBitmap(f), s = 256, c = document.createElement("canvas"), k = Math.min(img.width, img.height); c.width = c.height = s;
    c.getContext("2d").drawImage(img, (img.width - k) / 2, (img.height - k) / 2, k, k, 0, 0, s, s);
    const url = c.toDataURL("image/jpeg", .82), { error } = await sb.rpc("set_my_avatar", { p_url: url }); if (error) throw error;
    me.profile.avatar_url = url; toast("عکس ذخیره شد"); if (dP.open) dP.close(); renderProfile(); loadChats();
  } catch { toast("عکس ذخیره نشد."); }
};
go("chats");
