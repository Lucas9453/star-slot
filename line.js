/* LINE 正式版模式(index.html?line=1 才載入)。
   - 身分:LIFF 拿 LINE 的 ID token,每次呼叫伺服器都帶著，伺服器自己去 LINE 驗，只認驗回來的人
   - 次數、結果、記帳都在伺服器(/slot/api/*);這裡只負責畫面
   - 請求送不出去(fetch 丟錯,多半是手機網路斷)→ NET 那句;伺服器回維護中 / 回的不是 JSON → MAINT 那句
   */
(function () {
  "use strict";
  const QS = new URLSearchParams(location.search);
  /* 兩個入口(綁好再點卡片不能重綁、不出現機台):
     卡片 → LIFF「好利連連來綁定」(endpoint 帶 mode=bind),只管綁定;選單 → LIFF「好利連連來拉霸」,玩。
     兩個 LIFF 在同一個 LINE Login 頻道底下
     */
  const BIND_MODE = QS.get("mode") === "bind";
  const LIFF_ID = BIND_MODE ? "2012697933-r4l8Cx0x" : "2012697933-4BH2qxI8";
  /* 本機測試才有的開關:localhost 上可用 &api= 指到本機假伺服器、&mockliff=<假 token> 跳過 LINE 登入 */
  const LOCAL = location.hostname === "localhost" || location.hostname === "127.0.0.1";
  const API = LOCAL && QS.get("api") ? QS.get("api") : "https://baton-alkalize-tamale.ngrok-free.dev/slot/api/";
  if (LOCAL && QS.get("mockliff")) {
    window.liff = { init: async () => {}, isLoggedIn: () => true, getIDToken: () => QS.get("mockliff"), login() {}, logout() {} };
  }
  const A = window.__slotApi;
  const SHOPN = A.SHOP.name;
  const CS = SHOPN + "客服";   /* 客服一律寫商號客服，不用通稱 */
  const MAINT = "系統維護中,請稍後再試。您的拉霸次數都保留著,不會減少。如有問題請洽" + CS;
  const NET = "目前網路連線異常,請稍後再試。如持續發生，歡迎聯繫" + CS + "，我們將協助老闆處理。";
  const st = A.state, el = A.el;
  const acct = { ready: false, bound: false, status: "", role: "", total: 0, used: 0, remaining: 0, coinUnit: 0, sums: null };
  let idToken = "", busy = false, auto = false, sessionSpins = 0, sessionPrize = 0, sessionWins = 0;
  let toAck = null;   /* 斷線補看:這一轉動畫播完後要告訴主機「看過了」 */
  /* 跳過:按「拉!」那一刻剩 SKIP_MIN 轉以上才有;有了就留到轉完。伺服器要有三個數(won)才算支援一次抽完 */
  const SKIP_MIN = 5;
  let skipShown = false, skipping = false, pendingSums = null;
  const UNIT = () => acct.coinUnit || 500;   /* 每滿幾元 1 次:伺服器給的(coinUnit),舊伺服器沒給才用 500 */

  /* ---------- 樣式與元件 ---------- */
  const css = document.createElement("style");
  css.textContent = `
  .lineinfo { position: fixed; left: 50%; transform: translateX(-50%); width: calc(var(--w) * 0.92); z-index: 1;
              top: max(6px, calc(var(--vh) - var(--h) * 0.994)); padding: 0.25em 0.4em; border-radius: 1em; text-align: center; font-size: 0.92em;
              color: #fff3c8; letter-spacing: 0.03em; background: rgba(90, 8, 26, 0.72); border: 0.1em solid #f7c53199; white-space: nowrap; overflow: hidden; }
  .lineinfo:empty { display: none; }
  .lineinfo b { color: #ffd83d; }
  .autobtn { display: block; width: 100%; margin-top: 0.4em; border: 0; cursor: pointer; font: inherit; font-size: 1em; padding: 0.4em 0;
             color: #e8d4ff; background: #3a1626; box-shadow: inset 0 -0.2em 0 #00000055; letter-spacing: 0.1em; }
  .autobtn:disabled { opacity: 0.4; cursor: default; }
  .lm-ov { position: fixed; inset: 0; z-index: 8; background: rgba(15, 5, 25, 0.88); display: flex; align-items: center; justify-content: center; padding: 16px; }
  .lm-card { width: min(92vw, 420px); max-height: 88vh; overflow: auto; background: #2a1020; border: 4px solid #f7c531; box-shadow: 0 0 0 4px #7a3b00;
             padding: 18px 16px; color: #f6e9c8; font-size: 15px; font-weight: 700; line-height: 1.6; }
  .lm-card h2 { margin: 0 0 10px; color: #ffd83d; font-size: 20px; text-align: center; letter-spacing: 0.08em; }
  .lm-card h2.glow { margin: 2px 0 14px; font-size: clamp(23px, 6.8vw, 27px); font-weight: 900; letter-spacing: 0.12em; color: #ffe27a; -webkit-text-stroke: 0.7px #ffe27a; text-shadow: 0 2px 0 #7a3b00, 0 0 6px rgba(255, 216, 61, 0.95), 0 0 16px rgba(255, 170, 0, 0.8), 0 0 30px rgba(255, 120, 0, 0.55); animation: lmglow 2.2s ease-in-out infinite alternate; }
  @keyframes lmglow { from { text-shadow: 0 2px 0 #7a3b00, 0 0 4px rgba(255, 216, 61, 0.8), 0 0 10px rgba(255, 170, 0, 0.55), 0 0 18px rgba(255, 120, 0, 0.3); } to { text-shadow: 0 2px 0 #7a3b00, 0 0 8px rgba(255, 236, 140, 1), 0 0 20px rgba(255, 190, 40, 0.95), 0 0 38px rgba(255, 130, 0, 0.7); } }
  @media (prefers-reduced-motion: reduce) { .lm-card h2.glow { animation: none; } }
  .lm-card .terms { background: #160a14; padding: 10px 12px; font-size: 13px; font-weight: 500; max-height: 34vh; overflow: auto; }
  .lm-card .terms p { margin: 0 0 8px; }
  .lm-card .terms p.ti { margin-top: 14px; }
  .lm-card .hint { font-size: 13px; font-weight: 500; opacity: 0.85; }
  .lm-card #lmgo { font-size: clamp(15px, 4.6vw, 18px); letter-spacing: 0.04em; white-space: nowrap; }
  .lm-card .terms .th { color: #ffd83d; }
  .lm-card label { display: flex; gap: 8px; align-items: flex-start; margin: 12px 0; }
  .lm-card input[type=text] { width: 100%; font: inherit; font-size: 17px; padding: 8px; border: 2px solid #f7c531; background: #fff; color: #222; }
  .lm-card button { display: block; width: 100%; margin-top: 12px; border: 0; font: inherit; font-size: 18px; padding: 10px 0; cursor: pointer;
                    color: #4a2500; background: #f7c531; box-shadow: inset 0 -4px 0 #b8860b; letter-spacing: 0.15em; }
  .lm-card button:disabled { background: #7a6a5a; color: #3a3030; box-shadow: none; }
  .lm-card .err { color: #ff8a8a; min-height: 1.4em; margin-top: 6px; }
  /* 綁定畫面專用的樣子(酒紅金框、招財貓圓章、說明在內框裡捲)。只有 showBind 會加 lm-bind,其他小視窗不受影響 */
  .lm-ov.lm-bind { background: linear-gradient(rgba(43, 7, 22, 0.3), rgba(32, 7, 19, 0.68)), url(assets/poster_bg.jpg?v=1) center 35% / cover no-repeat #2e0c17;
                   padding: max(14px, env(safe-area-inset-top)) max(12px, env(safe-area-inset-right)) max(14px, env(safe-area-inset-bottom)) max(12px, env(safe-area-inset-left)); }
  .lm-bind .lm-card, .lm-bind .lm-card * { box-sizing: border-box; }
  .lm-bind .lm-card { display: flex; flex-direction: column; width: min(100%, 418px); max-height: 100%; padding: 0 5px; border: 1px solid #dfb46c; border-radius: 20px; color: #ffeddb; font-weight: 500; line-height: 1.7;
                      background: linear-gradient(145deg, #841c35, #541126 65%, #390e1c); overscroll-behavior: contain;
                      box-shadow: 0 16px 60px rgba(25, 0, 13, 0.85), inset 0 0 0 4px #61152a, inset 0 0 0 5px rgba(212, 155, 94, 0.38); }
  .lm-bind .bhead { flex: none; text-align: center; padding: 18px 18px 15px; }
  .lm-bind .bcat { display: block; width: 64px; height: 64px; margin: 0 auto 8px; border-radius: 50%; border: 2px solid #e6bc76; box-shadow: 0 0 0 3px #60192a, 0 0 0 4px #b78655;
                   background: #c64045 url(assets/poster_bg.jpg?v=1) center 27% / 178% auto; }
  .lm-bind h2.glow { margin: 0; }
  .lm-bind .brule { display: block; width: 78%; height: 9px; margin: 10px auto 0; background: linear-gradient(90deg, transparent, #ddac68 40%, transparent 48%, transparent 52%, #ddac68 60%, transparent) center / 100% 1px no-repeat; }
  .lm-bind .brule::after { content: ""; display: block; width: 6px; height: 6px; margin: auto; background: #ffd497; border: 1px solid #c29357; transform: translateY(1px) rotate(45deg); }
  .lm-bind .terms { background: #3a1020; border: 1px solid #b47c56; border-radius: 10px; padding: 14px 16px; margin: 0 14px; flex: 0 1 auto; min-height: 104px; max-height: 36vh; max-height: 36dvh; font-size: 15px; font-weight: 500;
                    box-shadow: inset 0 2px 8px rgba(37, 6, 18, 0.6); overflow-wrap: anywhere; }
  .lm-bind .terms p { margin: 0 0 0.9em; }
  .lm-bind .terms p:last-child { margin-bottom: 0; }
  .lm-bind .terms > p:first-child { font-weight: 700; color: #ffe2b1; }
  .lm-bind .terms p.ti { margin-top: 15px; padding-top: 13px; border-top: 1px solid rgba(230, 173, 113, 0.24); }
  .lm-bind .terms .th { color: #ffdb88; font-weight: 800; }
  .lm-bind .bfoot { flex: none; padding: 5px 15px 20px; }
  .lm-bind .bneed { flex: none; position: relative; height: 38px; margin: -39px 15px 1px; padding-top: 15px; border-radius: 0 0 9px 9px; text-align: center; font-size: 13px; font-weight: 700; line-height: 22px;
                    color: #ffdb88; pointer-events: none; background: linear-gradient(rgba(42, 9, 22, 0), rgba(42, 9, 22, 0.98) 38%); transition: opacity 0.25s, visibility 0s 0.25s; }
  .lm-bind .bneed.ok { opacity: 0; visibility: hidden; }
  .lm-bind .bneed.flash { animation: lmneed 0.8s ease-out; }
  @keyframes lmneed { 0%, 40%, 80% { color: #fff; text-shadow: 0 0 10px #ffb400, 0 0 18px #ff7a00; } 20%, 60%, 100% { color: #ffdb88; text-shadow: none; } }
  .lm-bind .bagree.locked { opacity: 0.6; }
  .lm-bind .bagree { display: flex; align-items: center; gap: 10px; min-height: 48px; margin: 0; line-height: 1.55; font-size: 14px; font-weight: 500; cursor: pointer; }
  .lm-bind #lmagree { width: 21px; height: 21px; margin: 0; flex: none; accent-color: #ffce71; }
  .lm-bind .bask { margin: 7px 0 6px; font-weight: 700; line-height: 1.5; }
  .lm-bind .hint { display: block; font-size: 13px; font-weight: 400; color: #efd0d1; opacity: 1; }
  .lm-bind #lmrole { display: block; width: 100%; height: 46px; padding: 8px 12px; border-radius: 8px; border: 1px solid #cda16d; background: #fff5e7; color: #351a21; font-size: 16px; }
  .lm-bind #lmrole::placeholder { color: #706565; }
  .lm-bind #lmgo { min-height: 46px; margin-top: 12px; padding: 0; border-radius: 9px; border: 1px solid #ffdf9d; background: linear-gradient(#ffe09a, #edb24e); color: #51112a;
                   font-size: 16px; font-weight: 800; letter-spacing: 0.04em; box-shadow: none; white-space: nowrap; }
  .lm-bind #lmgo:disabled { background: #ae8764; color: #39231e; border-color: #bb9877; }
  @media (max-height: 700px) { .lm-bind .bhead { padding: 10px 10px 8px; } .lm-bind .bcat { width: 40px; height: 40px; margin-bottom: 4px; } .lm-bind .brule { margin-top: 6px; } .lm-bind .bfoot { padding: 2px 15px 12px; } .lm-bind .bagree { min-height: 44px; } .lm-bind #lmgo { margin-top: 6px; } }
  .lm-big { font-size: 34px; color: #ffd83d; text-align: center; margin: 8px 0; }
  .lm-list { margin: 8px 0; padding: 0; list-style: none; }
  .lm-list li { padding: 6px 4px; border-bottom: 1px dashed #7a3b00; }
  .lm-list .win { color: #ffd83d; }
  .lm-list .no { color: #c9b8a8; font-weight: 500; }
  .sums { position: absolute; left: 10.5%; width: 79%; top: 65.6%; display: none; }
  .sums.on { display: block; }
  .sums .cells { display: flex; background: rgba(110, 10, 34, 0.86); border: 0.13em solid #f7c531; border-radius: 0.7em; box-shadow: 0 0.15em 0.4em #0005; }
  .sums .cell { flex: 1; text-align: center; padding: 0.3em 0 0.25em; }
  .sums .cell + .cell { border-left: 0.1em solid #f7c53166; }
  .sums .cell b { display: block; font-size: 1.3em; color: #ffd83d; letter-spacing: 0.03em; }
  .sums .cell.g b { color: #8ff5b4; }
  .sums .cell span { font-size: 0.72em; color: #fff0e0; letter-spacing: 0.05em; }
  .sums .unit { text-align: right; font-size: 0.68em; color: #fff3c8; margin-top: 0.15em; text-shadow: 0 0 0.3em #6e0c22; }
  .skipbtn { position: absolute; left: 50%; transform: translateX(-50%); top: 92.2%; border: 0.12em solid #f7c531; border-radius: 1.2em; cursor: pointer;
             font: inherit; font-size: 0.95em; letter-spacing: 0.06em; padding: 0.35em 1em; color: #6e0c22; background: #fff6d8; box-shadow: 0 0.15em 0.4em #0005; }
  .skipbtn[hidden] { display: none; }
  .skipbtn:disabled { color: #a0707a; cursor: default; }
  .lm-sum { text-align: center; font-size: 17px; line-height: 1.9; }
  .lm-sum b { color: #ffd83d; }
  .lm-sum .big { font-size: 30px; }`;
  document.head.appendChild(css);

  const info = document.createElement("div");
  info.className = "lineinfo"; info.id = "lineinfo";
  const stage = document.querySelector(".stage");
  const stageEl = stage;
  stageEl.style.visibility = "hidden";          /* 先藏拉霸機:確認是「已綁定且通過」才露出來 */
  stage.insertBefore(info, stage.firstChild);
  /* 三個數(累計中獎 / 已發 / 還沒發,單位星幣):放「還剩幾轉」那排下面、獎品槽上面;伺服器沒給就不顯示 */
  const sums = document.createElement("div");
  sums.className = "sums"; sums.id = "sums";
  sums.innerHTML = '<div class="cells"><div class="cell"><b id="sumWon">0</b><span>累計中獎</span></div>' +
    '<div class="cell"><b id="sumGiven">0</b><span>已發</span></div><div class="cell g"><b id="sumUngiven">0</b><span>還沒發</span></div></div>' +
    '<div class="unit">單位:星幣</div>';
  el("tray").parentNode.insertBefore(sums, el("tray"));
  function drawSums(s) {
    if (!s) return;
    const f = n => Number(n || 0).toLocaleString("en-US");
    el("sumWon").textContent = f(s.won); el("sumGiven").textContent = f(s.given); el("sumUngiven").textContent = f(s.ungiven);
    sums.classList.add("on");
  }
  /* 跳過小按鈕:只在自動轉的時候出現(剩 SKIP_MIN 轉以上才有),按下顯示「結算中…」 */
  const skipBtn = document.createElement("button");
  skipBtn.className = "skipbtn"; skipBtn.id = "skip"; skipBtn.hidden = true; skipBtn.textContent = "跳過，直接看結果 ▶▶";
  skipBtn.addEventListener("click", () => pullAll(true));
  stage.appendChild(skipBtn);
  /* 拉桿拉一次就把剩下的次數全部自動轉完。
     跳過只有跳過小按鈕(fromBtn)會觸發,拉桿不會 */
  function pullAll(fromBtn) {
    if (auto && skipShown && fromBtn === true) { skipRest(); return; }
    if (!acct.ready || busy || st.spinning || auto || skipping || acct.remaining <= 0) return;
    skipShown = !!acct.sums && acct.remaining >= SKIP_MIN;
    auto = true; A.audio(); pull();
  }

  function overlay(html) {
    closeOverlay();
    const ov = document.createElement("div"); ov.className = "lm-ov"; ov.id = "lmov";
    ov.innerHTML = '<div class="lm-card">' + html + "</div>";
    document.body.appendChild(ov);
    return ov;
  }
  function closeOverlay() { const o = document.getElementById("lmov"); if (o) o.remove(); }
  function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }

  /* ---------- 呼叫伺服器 ---------- */
  async function api(path, body, tries) {
    tries = tries || 2;
    for (let i = 0; i < tries; i++) {
      try {
        const r = await fetch(API + path, {
          method: "POST", mode: "cors", cache: "no-store",
          headers: { "Content-Type": "application/json", "ngrok-skip-browser-warning": "1" },
          body: JSON.stringify(Object.assign({ idToken: idToken, shop: A.SHOP_ID }, body || {}))
        });
        let j = {};
        try { j = await r.json(); } catch (e) { j = { ok: false, error: MAINT }; }   /* 伺服器沒開時回的是網頁不是 JSON */
        j._status = r.status;
        if (r.status === 401 && j.relogin && i === 0) { liff.logout(); liff.login({ redirectUri: location.href }); return j; }
        return j;
      } catch (e) {
        if (i === tries - 1) return { ok: false, error: NET, _status: 0 };   /* 請求沒到伺服器:網路問題,不是維護 */
        await new Promise(res => setTimeout(res, 1200));
      }
    }
  }
  /* defer = 這一轉的動畫還沒播完:三個數先收著,播完(afterFinish)才更新,免得先露出結果 */
  function apply(j, defer) {
    acct.bound = !!j.bound; acct.status = j.status || ""; acct.role = j.role || "";
    if (typeof j.total === "number") { acct.total = j.total; acct.used = j.used; acct.remaining = j.remaining; }
    if (typeof j.coinUnit === "number" && j.coinUnit > 0) acct.coinUnit = j.coinUnit;
    if (typeof j.won === "number") {
      const s = { won: j.won, given: j.given, ungiven: j.ungiven };
      if (defer) pendingSums = s; else { acct.sums = s; drawSums(s); }
    }
    st.used = acct.used; A.setLimit(acct.total);
  }
  function flushSums() { if (pendingSums) { acct.sums = pendingSums; drawSums(pendingSums); pendingSums = null; } }

  /* ---------- 畫面 ---------- */
  function refresh() {
    if (!acct.ready) { skipBtn.hidden = true; A.setLeverOn(false); return; }
    const n = acct.total, y = acct.remaining, x = Math.min(acct.used + (st.spinning ? 0 : 1), n);
    el("counter").textContent = y > 0 ? "還剩 " + y + " 轉" : "轉完了";
    info.innerHTML = acct.role ? esc(acct.role) + "|" + (y > 0 ? "第 <b>" + x + "</b> 轉 / 共 " + n + " 轉 還剩 <b>" + y + "</b> 轉" + (y === 1 && !st.spinning ? "(最後一轉)" : "")
                                                       : "共 " + n + " 轉，已全部轉完") : "";
    const skipMode = auto && skipShown && !skipping;
    A.setLeverOn(!(st.spinning || busy || auto || skipping || y <= 0));
    skipBtn.hidden = !(skipMode || skipping);
    skipBtn.disabled = skipping;
    skipBtn.textContent = skipping ? "結算中…" : "跳過，直接看結果 ▶▶";
  }

  async function pull() {
    if (!auto || !acct.ready || busy || st.spinning || skipping || acct.remaining <= 0) return;
    busy = true; refresh();
    A.hideJackpot(); A.audio(); A.sfx.pull();
    A.setMsg("轉動中…");
    const reqId = Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    const j = await api("spin", { reqId: reqId }, 3);
    busy = false;
    if (!j.ok || !j.result) {
      auto = false;
      if (typeof j.remaining === "number") apply(j);
      A.setMsg(j.error || "這一轉沒成功，請再按一次"); refresh(); return;
    }
    apply(j, true); sessionSpins++; sessionPrize += j.result.prize || 0;
    if (j.result.win || j.result.prize > 0) sessionWins++;
    toAck = j.spinNo || null;
    if (skipping) { flushSums(); refresh(); return; }   /* 跳過已經按下:這一轉不播動畫,結果算進總結 */
    A.startSpin(j.result);
  }

  /* 跳過:等在途那一轉回來 → 輪子立刻停住(不播特效)→ 剩下的請伺服器一次抽完(每次最多 100 轉,剩多少打到 0)→ 總結視窗 */
  const sleep = ms => new Promise(res => setTimeout(res, ms));
  async function skipRest() {
    if (skipping) return;
    skipping = true; auto = false; refresh();
    while (busy) await sleep(50);
    if (st.spinning && A.stopSpin) A.stopSpin();
    A.hideJackpot();
    flushSums();
    if (toAck) { ackSeen([toAck]); toAck = null; }
    const base = Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    let k = 0, err = "";
    while (acct.remaining > 0 && k < 50) {
      const j = await api("spin_rest", { reqId: base + "-" + k }, 3);
      if (!j.ok) { if (typeof j.remaining === "number") apply(j); err = j.error || "沒有成功，請再按一次"; break; }
      apply(j); sessionSpins += j.n || 0; sessionWins += j.wins || 0; sessionPrize += j.prize || 0; k++;
      if (!j.n) break;
    }
    skipping = false; skipShown = false; refresh();
    if (err) { A.setMsg(err); return; }
    A.setMsg(sessionPrize > 0 ? "轉完了！本次獲得星幣 " + sessionPrize : "轉完了，下次再來", sessionPrize > 0);
    overlay("<h2>這次的結果</h2><div class=\"lm-sum\">轉了 <b>" + sessionSpins + "</b> 轉<br>中了 <b>" + sessionWins + "</b> 轉<br>" +
      "共得 <b class=\"big\">" + sessionPrize + "</b> 星幣</div>" +
      (sessionPrize > 0 ? "<div>中獎回饋會由" + CS + "確認後發放。</div>" : "") + '<button id="lmclose">好</button>');
    document.getElementById("lmclose").onclick = closeOverlay;
  }

  /* 斷線補看:動畫播完才算客人看過;送失敗沒關係,下次打開會再補跳 */
  function ackSeen(nos) {
    nos = (nos || []).filter(n => n);
    if (!nos.length) return Promise.resolve();
    return api("seen", { spinNos: nos }, 1).catch(() => {});
  }

  function afterFinish(res) {
    flushSums();
    if (toAck) { ackSeen([toAck]); toAck = null; }
    if (skipping) { refresh(); return; }
    if (acct.remaining <= 0) {
      auto = false; skipShown = false;
      setTimeout(() => {
        A.setMsg(sessionPrize > 0 ? "轉完了！本次獲得星幣 " + sessionPrize : "轉完了，下次再來", sessionPrize > 0);
        overlay('<h2>謝謝您的參與</h2><div class="lm-big">' + (sessionPrize > 0 ? "星幣 " + sessionPrize : "下次再來") + "</div>" +
          (sessionPrize > 0
            ? "<div>本次共轉 " + sessionSpins + " 次，獲得星幣 " + sessionPrize + "。中獎回饋會由" + CS + "確認後發放。</div>"
            : "<div>本次共轉 " + sessionSpins + " 次，這次運氣稍微害羞了一點。每筆儲值滿 " + UNIT() + " 元會再送次數，下次再來試試手氣！</div>") +
          '<button id="lmclose">好</button>');
        document.getElementById("lmclose").onclick = closeOverlay;
      }, res.win && res.symbols[0] === 0 ? 4800 : 1400);
    } else if (auto) {
      setTimeout(pull, res.win ? (res.symbols[0] === 0 ? 4800 : 1800) : 900);
    } else if (acct.remaining === 1) {
      setTimeout(() => A.setMsg("剩最後一轉！"), 1400);
    }
    refresh();
  }

  /* 還有次數就離開:跳提醒(次數不會過期，下次進來還在) */
  addEventListener("beforeunload", e => { if (acct.ready && acct.remaining > 0) { e.preventDefault(); e.returnValue = ""; } });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && acct.ready && acct.remaining > 0 && !st.spinning && !busy && !auto)
      A.setMsg("還剩 " + acct.remaining + " 次，次數為您保留到 12/31 23:59");
  });

  /* ---------- 綁定 ---------- */
  /* 活動說明與同意事項:照定稿原文,一字不改。
     一段 = 一行(字串)或幾行(陣列,段內換行);段跟段之間空一行。一條 = [標題, [段, 段…]]。
     ① 的 500 / 1 次 / 2 次照定稿寫死:改了開單系統的單價或倍數,這裡要跟著改字。 */
  const TERMS_INTRO = [
    "親愛的老闆，您好！❤️",
    "感謝老闆一直以來對" + SHOPN + "的長期支持與陪伴！為了讓每一份回饋都能順利送到老闆手上，綁定前請花一分鐘閱讀以下說明，確認並同意後，就可以完成角色綁定，開心迎接好運囉！"
  ];
  const TERMS_ITEMS = () => [
    ["① 回饋次數怎麼算？", [
      "這是" + SHOPN + "為老闆準備的專屬回饋贈禮，參加無須另外付費！每筆儲值金額每滿 500 元，即可獲得 1 次拉霸機會。",
      ["🎁 活動期間限定，代幣加倍送！", "每滿 500 元即可獲得 2 次拉霸機會，讓老闆的好運加倍、驚喜也加倍！"]
    ]],
    ["② 老闆的資料會用在哪裡？", [
      "為了保障老闆的回饋權益，我們會使用 LINE 顯示名稱及識別碼，確認角色綁定身分並記錄回饋結果。",
      "相關資料僅用於本次活動的身分確認、回饋發放及客服查核，請老闆放心。"
    ]],
    ["③ 綁定後想更換 LINE 帳號怎麼辦？", [
      "每個遊戲角色限綁定一個 LINE 帳號。日後若有更換帳號的需求，別擔心！歡迎隨時聯繫" + CS + "，我們會協助老闆處理。"
    ]],
    ["④ 中獎後怎麼領取？", [
      "恭喜老闆，好運降臨囉！🎉",
      "中獎星幣將由" + CS + "確認後發放。如收到任何自稱可以「代領」或「代辦」的訊息，請老闆千萬別輕信，以免受騙。如有任何疑問，歡迎隨時向" + CS + "確認。"
    ]],
    ["⑤ 這次沒轉完，下次可以接著轉嗎？", [
      "老闆別擔心！只要活動規則允許保留剩餘次數，下次從" + SHOPN + " LINE 選單進入活動，就能接著轉，繼續迎接驚喜囉！",
      "每次活動的回饋方式、次數保留及獎勵領取期限可能有所不同，實際規定以當次活動公告為準。",
      "💛 " + SHOPN + "貼心提醒： 請老闆留意各活動的使用及領獎期限，別讓屬於自己的好運悄悄溜走囉！"
    ]],
    ["⑥ 活動規則與異常處理", [
      "為了維護每位老闆的參與權益，回饋內容及活動規則均以" + SHOPN + "公告為準。",
      "如遇系統異常或回饋未正常發放，歡迎聯繫" + CS + "，我們將協助查核及處理。",
      "如經查證有冒用他人身分、不當操作或違反活動規定等情形，" + SHOPN + "得取消參與資格及相關回饋。若遇特殊情況，" + SHOPN + "保留依公平合理原則調整、暫停或終止活動的權利，相關異動將另行公告。"
    ]],
    ["⑦ 防詐騙貼心提醒", [
      "🛡️ 老闆的帳號安全，" + SHOPN + "和您一起守護！",
      SHOPN + "絕不會以任何理由要求老闆提供密碼或驗證碼。請務必從" + SHOPN + " LINE 選單進入活動，切勿點擊來路不明的連結。",
      "如收到可疑訊息或來電，請先聯繫" + CS + "確認，或撥打 165 反詐騙專線，保護自己的帳號與財產安全。"
    ]]
  ];
  const BIND_AGREE = "我已閱讀並同意以上活動說明及相關規定";
  const BIND_ASK = "請輸入老闆的遊戲角色名稱", BIND_HINT = "（只需綁定一次，往後參加本次活動就更方便囉！）";
  const BIND_PH = "請輸入遊戲角色名稱", BIND_GO = "確認綁定，開啟好利連連來";
  const BIND_NEED = "請先將上方說明滑到最底，再勾選同意";   // 說明還沒滑到底時疊在說明框下緣的提示(滑到底過一次才能打勾)
  const TPARA = g => [].concat(g).map(esc).join("<br>");
  const TERMS = () => TERMS_INTRO.map(g => "<p>" + TPARA(g) + "</p>").join("") +
    TERMS_ITEMS().map(t => '<p class="ti"><b class="th">' + esc(t[0]) + "</b><br>" + TPARA(t[1][0]) + "</p>" +
      t[1].slice(1).map(g => "<p>" + TPARA(g) + "</p>").join("")).join("");

  function showBind(note) {
    overlay('<div class="bhead"><i class="bcat" aria-hidden="true"></i><h2 class="glow">贈禮回饋綁定</h2><i class="brule" aria-hidden="true"></i></div>' +
      '<div class="terms">' + TERMS() + "</div>" +
      '<div class="bneed" id="lmneed">' + esc(BIND_NEED) + '</div>' +
      '<div class="bfoot"><label class="bagree locked"><input type="checkbox" id="lmagree" aria-disabled="true"> ' + esc(BIND_AGREE) + '</label>' +
      '<div class="bask">' + esc(BIND_ASK) + '<span class="hint">' + esc(BIND_HINT) + '</span></div>' +
      '<input type="text" id="lmrole" maxlength="30" autocomplete="off" placeholder="' + esc(BIND_PH) + '">' +
      '<div class="err" id="lmerr">' + esc(note || "") + '</div><button id="lmgo" disabled>' + esc(BIND_GO) + '</button></div>').classList.add("lm-bind");
    const agree = document.getElementById("lmagree"), role = document.getElementById("lmrole"), go = document.getElementById("lmgo");
    const terms = document.querySelector("#lmov .terms"), need = document.getElementById("lmneed");
    let read = false;   // 說明滑到最底過一次才算看完;不用滑就看得完的畫面直接算。解開後往回滑不會再鎖
    const upd = () => { go.disabled = !(read && agree.checked && role.value.trim()); };
    const seen = () => {
      if (read || terms.scrollHeight - terms.clientHeight - terms.scrollTop > 8) return;
      read = true; need.classList.add("ok"); agree.removeAttribute("aria-disabled"); agree.closest("label").classList.remove("locked");
    };
    terms.addEventListener("scroll", seen, { passive: true });
    if (window.ResizeObserver) new ResizeObserver(seen).observe(terms);
    seen();
    agree.addEventListener("click", e => {   // 還沒滑完:勾不上去,提示閃一下
      if (read) return;
      e.preventDefault(); need.classList.remove("flash"); void need.offsetWidth; need.classList.add("flash");
    });
    agree.onchange = upd; role.oninput = upd;
    go.onclick = async () => {
      go.disabled = true; go.textContent = "核對中…";
      const j = await api("bind", { role: role.value.trim(), consent: true, shop: A.SHOP_ID });
      go.textContent = BIND_GO;
      if (!j.ok) { document.getElementById("lmerr").textContent = j.error || "送出失敗，請再試一次"; upd(); return; }
      apply(j);
      if (j.bound && j.status === "通過") bindDone();
      else showWait(j.status === "衝突");
    };
  }
  /* 送出綁定後不出現拉霸畫面 → 綁好只顯示完成與次數,要玩從選單再進來 */
  function bindDone(already) {
    acct.ready = false; refresh();
    overlay("<h2>" + (already ? "您已完成綁定" : "綁定完成") + "</h2><div class=\"lm-big\">" + esc(acct.role) + "</div>" +
      "<div>" + (already ? "您的 LINE 帳號已經綁定這個遊戲角色囉！如需更換，請聯繫" + CS + "。" : "您的遊戲角色已經和 LINE 帳號完成綁定囉！") +
      (acct.remaining > 0 ? "目前可以轉 " + acct.remaining + " 次，" : "目前還沒有回饋次數，儲值滿 " + UNIT() + " 元後就會自動增加，") +
      "請從" + SHOPN + " LINE 下方選單進入拉霸，就可以開始轉囉！</div>" +
      '<button id="lmclose">好</button>');
    document.getElementById("lmclose").onclick = () => {
      try { if (window.liff && liff.closeWindow) { liff.closeWindow(); return; } } catch (e) {}
      overlay("<h2>綁定完成</h2><div>可以關閉這個頁面了。</div>");
    };
  }
  function showWait(conflict) {
    acct.ready = false; refresh();
    el("counter").textContent = "核對中"; A.setMsg("核對中，請稍候");
    if (conflict) overlay("<h2>需要" + CS + "協助</h2><div>這個角色已經綁定過了。我們已通知" + CS + "，會盡快協助您確認。</div>");
    else overlay("<h2>收到囉</h2><div>謝謝您！我們正在幫您核對資料，確認好之後，從" + SHOPN + " LINE 選單進來就可以開始。</div>");
  }
  /* 斷線補看:主機記了、客人沒看到的轉(連線中斷),打開時先逐筆列出,按「好」才進正常畫面 */
  function showUnseen(list, then) {
    const won = list.filter(u => u.win || u.prize > 0);
    const sum = won.reduce((a, u) => a + (u.prize || 0), 0);
    overlay("<h2>上次連線中斷時的結果</h2>" +
      (sum > 0 ? '<div class="lm-big">中獎 星幣 ' + sum + "</div>" : "") +
      "<div>上次轉的時候網路斷了，下面這 " + list.length + " 轉的結果都有記錄下來：</div>" +
      '<ul class="lm-list">' + list.map(u => "<li>" + esc((u.names || []).join(" ")) + "，" +   /* 不顯示全站序號 */
        (u.win || u.prize > 0 ? '<span class="win">中 ' + esc(u.prize) + " 星幣</span>" : '<span class="no">沒中</span>') + "</li>").join("") + "</ul>" +
      (sum > 0 ? "<div>中獎回饋會由" + CS + "確認後發放。</div>" : "") +
      '<button id="lmseen">好</button>');
    document.getElementById("lmseen").onclick = async (e) => {
      e.target.disabled = true;
      await ackSeen(list.map(u => u.spinNo));
      then();
    };
  }

  function welcome() {
    stageEl.style.visibility = "visible";        /* 通過的人才看得到拉霸機 */
    acct.ready = true; refresh();
    if (acct.remaining > 0) {
      A.setMsg("拉下金球，開始轉動");
      overlay("<h2>" + esc(acct.role) + "</h2><div class=\"lm-big\">您可以轉 " + acct.remaining + " 次</div>" +
        "<div style=\"text-align:center\">共 " + acct.total + " 次，已轉 " + acct.used + " 次。祝您好運！</div><button id=\"lmstart\">開始</button>");
      document.getElementById("lmstart").onclick = () => { closeOverlay(); A.audio(); };
    } else {
      A.setMsg("目前還沒有回饋次數");
      overlay("<h2>" + esc(acct.role) + "</h2><div class=\"lm-big\">目前 0 次</div><div>目前還沒有回饋次數。儲值滿 " + UNIT() + " 元後就會自動增加，到時再從" + SHOPN + " LINE 選單進來就可以囉。</div>" +
        '<button id="lmclose">好</button>');
      document.getElementById("lmclose").onclick = closeOverlay;
    }
  }

  /* ---------- 開始 ---------- */
  window.LINEMODE = { pull: pullAll, refresh: refresh, afterFinish: afterFinish, acct: acct };
  function fail(msg) { el("counter").textContent = "無法開始"; A.setMsg(msg); overlay("<h2>無法開始</h2><div>" + esc(msg) + "</div>"); }

  async function start() {
    overlay("<h2>" + esc(SHOPN) + "</h2><div style=\"text-align:center\">正在確認您的 LINE…</div>");
    try {
      await liff.init({ liffId: LIFF_ID });
      if (!liff.isLoggedIn()) { liff.login({ redirectUri: location.href }); return; }
      idToken = liff.getIDToken() || "";
      if (!idToken) { fail("拿不到 LINE 身分，請從" + SHOPN + " LINE 選單重新進來"); return; }
      const j = await api("me");
      if (!j.ok) { fail(j.error || MAINT); return; }
      apply(j);
      if (!j.bound) { el("counter").textContent = "請先綁定"; A.setMsg("請先綁定遊戲角色"); showBind(); }
      else if (j.status === "通過" && BIND_MODE) bindDone(true);   /* 卡片入口:已綁定就只告知,不給重綁、不出機台 */
      else if (j.status === "通過" && j.unseen && j.unseen.length) showUnseen(j.unseen, welcome);
      else if (j.status === "通過") welcome();
      else showWait(j.status === "衝突");
    } catch (e) {
      fail("LINE 登入沒成功(" + (e && e.message ? e.message : e) + "),請從" + SHOPN + " LINE 選單重新進來");
    }
  }
  if (window.liff) start();
  else {
    const sdk = document.createElement("script");
    sdk.src = "https://static.line-scdn.net/liff/edge/2/sdk.js";
    sdk.onerror = () => fail("LINE 元件載入失敗，請關掉重開");
    sdk.onload = start;
    document.head.appendChild(sdk);
  }
  refresh();
})();
