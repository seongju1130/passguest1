/* PASS 사용자 정보 동기화 + 초대 코드 + 차단 처리
   - 앱을 처음 열면 초대 코드를 입력해야 들어갈 수 있음
   - 어떤 코드가 어느 기기에서 쓰였는지 기록 → 유포 추적
   - 관리자가 사용자 또는 코드를 차단하면 즉시 차단 화면 */
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, signInAnonymously, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, doc, getDoc, setDoc, updateDoc, onSnapshot, serverTimestamp, arrayUnion } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const cfg = window.PASS_FIREBASE;
const BKEY = "pass_blocked";
const CKEY = "pass_code";
function hashCode() {
  try {
    const m = (location.hash + "&" + location.search).match(/code=([A-Za-z0-9]{4,16})/);
    return m ? m[1].toUpperCase() : "";
  } catch (e) { return ""; }
}

/* ---------- 차단 화면 ---------- */
function showBlock(reason) {
  let el = document.getElementById("pass-block");
  if (!el) {
    el = document.createElement("div");
    el.id = "pass-block";
    el.setAttribute("role", "alertdialog");
    el.style.cssText = "position:fixed;inset:0;z-index:2147483647;background:#0f1115;color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:32px;text-align:center;font-family:-apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo',sans-serif;";
    el.innerHTML =
      '<div style="font-size:52px;line-height:1;margin-bottom:18px">⛔</div>' +
      '<div style="font-size:21px;font-weight:700;margin-bottom:10px">이용이 제한되었습니다</div>' +
      '<div id="pass-block-reason" style="font-size:15px;opacity:.75;line-height:1.5;max-width:320px"></div>';
    document.documentElement.appendChild(el);
    ["touchstart", "touchmove", "click", "keydown"].forEach(t =>
      el.addEventListener(t, e => e.stopPropagation(), { capture: true }));
  }
  el.querySelector("#pass-block-reason").textContent = reason || "관리자에게 문의해 주세요.";
  el.style.display = "flex";
}
function hideBlock() {
  const el = document.getElementById("pass-block");
  if (el) el.style.display = "none";
}

/* ---------- 초대 코드 입력 화면 ---------- */
let onCodeSubmit = null;
function showGate(err) {
  let el = document.getElementById("pass-gate");
  if (!el) {
    el = document.createElement("div");
    el.id = "pass-gate";
    el.style.cssText = "position:fixed;inset:0;z-index:2147483646;background:#0f1115;color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:32px;text-align:center;font-family:-apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo',sans-serif;";
    el.innerHTML =
      '<div style="font-size:21px;font-weight:700;margin-bottom:8px">초대 코드 입력</div>' +
      '<div style="font-size:14px;opacity:.7;margin-bottom:22px;line-height:1.5">받으신 초대 코드를 입력해 주세요.</div>' +
      '<input id="pass-gate-input" inputmode="latin" autocapitalize="characters" autocomplete="off" maxlength="16" placeholder="예: A3F9K2" ' +
      'style="width:100%;max-width:260px;font-size:20px;letter-spacing:3px;text-align:center;text-transform:uppercase;padding:14px;border:1px solid #3a3f4a;border-radius:12px;background:#1b1e25;color:#fff;box-sizing:border-box;">' +
      '<div id="pass-gate-err" style="color:#ff6b6b;font-size:14px;min-height:20px;margin-top:12px"></div>' +
      '<button id="pass-gate-btn" style="width:100%;max-width:260px;font-size:16px;font-weight:700;border:0;border-radius:12px;padding:14px;margin-top:6px;background:#3b6ef5;color:#fff;cursor:pointer">입장</button>';
    document.documentElement.appendChild(el);
    // 버블 단계에서만 막아 앱으로 전파를 차단 (capture 로 막으면 내부 버튼 클릭까지 삼켜짐)
    ["touchstart", "touchmove", "click", "keydown"].forEach(t =>
      el.addEventListener(t, e => e.stopPropagation()));
    const go = () => {
      const v = (el.querySelector("#pass-gate-input").value || "").trim().toUpperCase();
      if (!v) return;
      if (onCodeSubmit) onCodeSubmit(v);
    };
    el.querySelector("#pass-gate-btn").addEventListener("click", go);
    el.querySelector("#pass-gate-input").addEventListener("keydown", e => { if (e.key === "Enter") go(); });
  }
  const hc = hashCode();
  if (hc) { const inp = el.querySelector("#pass-gate-input"); if (inp && !inp.value) inp.value = hc; }
  el.querySelector("#pass-gate-err").textContent = err || "";
  el.style.display = "flex";
}
function hideGate() {
  const el = document.getElementById("pass-gate");
  if (el) el.style.display = "none";
}

/* 저장된 상태로 화면을 즉시 복원 (깜빡임 방지) */
try {
  const b = JSON.parse(localStorage.getItem(BKEY) || "null");
  if (b && b.blocked) showBlock(b.reason);
} catch (e) {}

/* ---------- 사진 축소 ---------- */
function shrink(dataUrl) {
  return new Promise(res => {
    if (!dataUrl || !/^data:image\//.test(dataUrl)) return res("");
    const img = new Image();
    img.onload = () => {
      const w = 150, h = 200, c = document.createElement("canvas");
      c.width = w; c.height = h;
      const s = Math.max(w / img.width, h / img.height);
      const dw = img.width * s, dh = img.height * s;
      c.getContext("2d").drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
      try { res(c.toDataURL("image/jpeg", 0.7)); } catch (e) { res(""); }
    };
    img.onerror = () => res("");
    img.src = dataUrl;
  });
}

function pick(card) {
  card = card || {};
  const f = k => String(card[k] == null ? "" : card[k]).slice(0, 200);
  return { name: f("name"), birth: f("birth"), place: f("place"), no: f("no"),
           issued: f("issued"), home: f("home"), issuer: f("issuer"), phone: f("phone") };
}

if (cfg && cfg.apiKey && !/여기에/.test(cfg.apiKey)) {
  const app = initializeApp(cfg);
  const auth = getAuth(app);
  const db = getFirestore(app);
  let ref = null, lastSent = "", timer = null;
  let myCode = "";            // 입장에 쓴 코드
  let codeUnsub = null;
  let blkUser = null, blkCode = null;   // 개별 차단 / 코드 차단

  /* 코드가 아직 없으면 바로 입력 화면 (깜빡임 방지) */
  try { myCode = (localStorage.getItem(CKEY) || "").toUpperCase(); } catch (e) {}
  if (!myCode) showGate("");

  function refreshBlock() {
    const on = (blkUser && blkUser.on) || (blkCode && blkCode.on);
    if (on) {
      const reason = (blkUser && blkUser.on ? blkUser.reason : "") || (blkCode && blkCode.on ? blkCode.reason : "");
      showBlock(reason);
      try { localStorage.setItem(BKEY, JSON.stringify({ blocked: true, reason: reason || "" })); } catch (e) {}
    } else {
      hideBlock();
      try { localStorage.removeItem(BKEY); } catch (e) {}
    }
  }

  function watchCode(code) {
    if (codeUnsub) { codeUnsub(); codeUnsub = null; }
    if (!code) return;
    codeUnsub = onSnapshot(doc(db, "codes", code), s => {
      const d = s.exists() ? (s.data() || {}) : {};
      blkCode = { on: !!d.blocked, reason: d.blockReason || "" };
      refreshBlock();
    }, () => {});
  }

  async function getIp() {
    try {
      const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 4000);
      const r = await fetch("https://api.ipify.org?format=json", { cache: "no-store", signal: ctl.signal });
      clearTimeout(to);
      const j = await r.json();
      return /^[0-9a-fA-F:.]{3,45}$/.test(j.ip || "") ? j.ip : "";
    } catch (e) { return ""; }
  }

  async function push(card, first, withIp) {
    if (!ref || !myCode) return;
    const data = pick(card);
    const photo = await shrink(card && card.photo);
    data.photo = photo;
    data.photoIsVideo = !!(card && /^idb:/.test(card.photo || ""));
    const sig = JSON.stringify(data);
    if (sig === lastSent && !first) return;
    lastSent = sig;
    data.updatedAt = serverTimestamp();
    data.lastSeen = serverTimestamp();
    data.ua = navigator.userAgent.slice(0, 200);
    if (withIp) {
      const ip = await getIp();
      if (ip) { data.ip = ip; data.ipAt = serverTimestamp(); data.ips = arrayUnion(ip); }
    }
    try { await setDoc(ref, data, { merge: true }); } catch (e) { lastSent = ""; }
  }

  window.passSync = function (card) {
    if (!myCode) return;
    clearTimeout(timer);
    const copy = JSON.parse(JSON.stringify(card || {}));
    timer = setTimeout(() => push(copy, false, true), 800);
  };

  /* 입장 버튼 처리 */
  onCodeSubmit = async function (code) {
    const errEl = () => document.getElementById("pass-gate-err");
    if (!ref) { if (errEl()) errEl().textContent = "잠시 후 다시 눌러 주세요."; return; }
    if (errEl()) errEl().textContent = "확인 중…";
    try {
      const cs = await getDoc(doc(db, "codes", code));
      if (!cs.exists()) { if (errEl()) errEl().textContent = "코드가 올바르지 않아요."; return; }
      if (cs.data() && cs.data().blocked) { if (errEl()) errEl().textContent = "사용이 중지된 코드예요."; return; }
      await setDoc(ref, { code: code, codeAt: serverTimestamp(), lastSeen: serverTimestamp() }, { merge: true });
      myCode = code;
      try { localStorage.setItem(CKEY, code); } catch (e) {}
      watchCode(code);
      hideGate();
      const card = typeof window.passGetCard === "function" ? window.passGetCard() : null;
      push(card, true, true);
    } catch (e) {
      if (errEl()) errEl().textContent = "연결에 실패했어요. 인터넷을 확인해 주세요.";
    }
  };

  onAuthStateChanged(auth, async user => {
    if (!user) { signInAnonymously(auth).catch(() => {}); return; }
    ref = doc(db, "users", user.uid);
    try {
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        await setDoc(ref, { createdAt: serverTimestamp() });
      } else {
        const d = snap.data() || {};
        if (d.code) { myCode = String(d.code).toUpperCase(); try { localStorage.setItem(CKEY, myCode); } catch (e) {} }
        updateDoc(ref, { lastSeen: serverTimestamp() }).catch(() => {});
      }
    } catch (e) {}

    if (myCode) { hideGate(); watchCode(myCode); }
    else { showGate(""); const hc = hashCode(); if (hc) onCodeSubmit(hc); }

    if (myCode) {
      const card = typeof window.passGetCard === "function" ? window.passGetCard() : null;
      if (card) push(card, true);
    }

    onSnapshot(ref, s => {
      const d = s.data() || {};
      blkUser = { on: !!d.blocked, reason: d.blockReason || "" };
      if (d.code && !myCode) { myCode = String(d.code).toUpperCase(); try { localStorage.setItem(CKEY, myCode); } catch (e) {} hideGate(); watchCode(myCode); }
      refreshBlock();
    }, () => {});
  });
}
