
    const ROOMS = {
      warroom:{x:8,y:28,w:24,h:28}, kitchen:{x:34,y:8,w:22,h:16},
      "desk-a":{x:34,y:28,w:24,h:16}, "desk-b":{x:34,y:46,w:24,h:16}, "desk-c":{x:34,y:64,w:24,h:14},
      lounge:{x:36,y:80,w:26,h:12}, racks:{x:68,y:8,w:24,h:22}, studio:{x:68,y:52,w:24,h:26}
    };
    const BUILDINGS = {
      warroom: { name: "Command Center", sub: "мостик", cls: "cc" },
      kitchen: { name: "Refinery", sub: "энергия", cls: "refinery" },
      "desk-a": { name: "Barracks", sub: "ops", cls: "barracks" },
      "desk-b": { name: "Factory", sub: "ops", cls: "factory" },
      "desk-c": { name: "Starport", sub: "ops", cls: "starport" },
      lounge: { name: "Bunker", sub: "отдых", cls: "bunker" },
      racks: { name: "Armory", sub: "gateway", cls: "armory" },
      studio: { name: "Science Facility", sub: "archive", cls: "science" }
    };
    // Resource sources on the world map (%, outside building boxes)
    const RESOURCE_NODES = {
      min1:  { x: 5,  y: 58, kind: "minerals", label: "минералы", drop: "warroom" },
      min2:  { x: 16, y: 90, kind: "minerals", label: "минералы", drop: "warroom" },
      min3:  { x: 54, y: 92, kind: "minerals", label: "минералы", drop: "warroom" },
      gas1:  { x: 26, y: 5,  kind: "vespene",  label: "веспен",   drop: "kitchen" },
      gas2:  { x: 94, y: 30, kind: "vespene",  label: "веспен",   drop: "kitchen" },
      tech1: { x: 96, y: 74, kind: "tech",     label: "tech-кэш", drop: "studio" }
    };
    const resources = { minerals: 0, vespene: 0, tech: 0 };
    const fleetStatus = { done: [], plans: [], updatedAt: null };
    const MAX_DONE = 30;
    const MAX_PLANS = 12;
    let resPostTimer = null;
    let statusPostTimer = null;
    const DEFAULT_PLANS = [
      { id: "plan-scout", text: "Разведка периметра · OSINT-скан", agent: null },
      { id: "plan-health", text: "Проверка gateway / health на Armory", agent: null },
      { id: "plan-archive", text: "Сводка в Science Facility · archive", agent: null },
      { id: "plan-brief", text: "Брифинг на мостик · Command Center", agent: null }
    ];
    function cacheResourcesLocal(){
      try { localStorage.setItem("korhal_resources", JSON.stringify(resources)); } catch(_){}
    }
    function readResourcesLocal(){
      try {
        const raw = localStorage.getItem("korhal_resources");
        if(!raw) return null;
        const o = JSON.parse(raw);
        if(o && typeof o === "object") return o;
      } catch(_){}
      return null;
    }
    function scheduleResourcesPost(){
      cacheResourcesLocal();
      clearTimeout(resPostTimer);
      resPostTimer = setTimeout(postResources, 400);
    }
    async function postResources(){
      try {
        await fetch("/api/resources", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            minerals: resources.minerals|0,
            vespene: resources.vespene|0,
            tech: resources.tech|0
          })
        });
      } catch(_){}
    }
    async function loadResources(){
      let ok = false;
      try {
        const res = await fetch("/api/resources", { cache: "no-store" });
        if(res.ok){
          const data = await res.json();
          resources.minerals = data.minerals|0;
          resources.vespene = data.vespene|0;
          resources.tech = data.tech|0;
          ok = true;
          cacheResourcesLocal();
        }
      } catch(_){}
      if(!ok){
        const cached = readResourcesLocal();
        if(cached){
          resources.minerals = cached.minerals|0;
          resources.vespene = cached.vespene|0;
          resources.tech = cached.tech|0;
        }
      }
      updateResourceUI();
    }
    function uid(prefix){
      return prefix + "-" + Date.now().toString(36) + "-" + Math.floor(Math.random()*1e4).toString(36);
    }
    function formatStatusTime(iso){
      if(!iso) return "--:--";
      try {
        const d = new Date(iso);
        if(isNaN(d.getTime())) return "--:--";
        const now = Date.now();
        const diff = Math.max(0, Math.floor((now - d.getTime()) / 1000));
        if(diff < 45) return "сейчас";
        if(diff < 3600) return Math.floor(diff/60) + "м";
        return d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Europe/Moscow" });
      } catch(_){ return "--:--"; }
    }
    function renderStatusUI(){
      const doneEl = document.getElementById("statusDone");
      const plansEl = document.getElementById("statusPlans");
      const recentEl = document.getElementById("resultsRecent");
      if(doneEl){
        if(!fleetStatus.done.length){
          doneEl.innerHTML = '<div class="status-empty">пока пусто</div>';
        } else {
          doneEl.innerHTML = fleetStatus.done.map(it=>{
            const ag = it.agent ? '<div class="sagent">'+escapeHtml(it.agent)+'</div>' : '';
            return '<div class="status-item"><time>'+formatStatusTime(it.at)+'</time><div><div class="stxt">'+escapeHtml(it.text||"")+'</div>'+ag+'</div></div>';
          }).join("");
        }
      }
      if(plansEl){
        if(!fleetStatus.plans.length){
          plansEl.innerHTML = '<div class="status-empty">нет планов</div>';
        } else {
          plansEl.innerHTML = fleetStatus.plans.map(it=>{
            const ag = it.agent ? '<div class="sagent">'+escapeHtml(it.agent)+'</div>' : '';
            return '<div class="status-item"><time>'+formatStatusTime(it.at)+'</time><div><div class="stxt">'+escapeHtml(it.text||"")+'</div>'+ag+'</div></div>';
          }).join("");
        }
      }
      if(recentEl){
        const recent = (fleetStatus.done || []).slice(0, 7);
        if(!recent.length){
          recentEl.innerHTML = '<div class="status-empty">пока пусто</div>';
        } else {
          recentEl.innerHTML = recent.map(it=>{
            const ag = it.agent ? '<div class="rs-ag">'+escapeHtml(it.agent)+'</div>' : '';
            return '<div class="rs-item"><time>'+formatStatusTime(it.at)+'</time><div><div class="rs-txt">'+escapeHtml(it.text||"")+'</div>'+ag+'</div></div>';
          }).join("");
        }
      }
    }
    function escapeHtml(s){
      return String(s).replace(/[&<>"']/g, c=>({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
    }
    function scheduleStatusPost(){
      clearTimeout(statusPostTimer);
      statusPostTimer = setTimeout(postStatus, 400);
    }
    async function postStatus(){
      try {
        await fetch("/api/status", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            done: fleetStatus.done,
            plans: fleetStatus.plans
          })
        });
      } catch(_){}
    }
    async function loadStatus(){
      try {
        const res = await fetch("/api/status", { cache: "no-store" });
        if(res.ok){
          const data = await res.json();
          fleetStatus.done = Array.isArray(data.done) ? data.done : [];
          fleetStatus.plans = Array.isArray(data.plans) ? data.plans : [];
          fleetStatus.updatedAt = data.updatedAt || null;
          ingestStatusPhrases();
          if(!fleetStatus.plans.length){
            const now = new Date().toISOString();
            fleetStatus.plans = DEFAULT_PLANS.map(p=>({ ...p, at: now }));
            scheduleStatusPost();
          }
        }
      } catch(_){
        if(!fleetStatus.plans.length){
          const now = new Date().toISOString();
          fleetStatus.plans = DEFAULT_PLANS.map(p=>({ ...p, at: now }));
        }
      }
      renderStatusUI();
    }
    function appendDone(text, agentName, opts){
      opts = opts || {};
      const item = {
        id: uid("done"),
        text: text,
        at: new Date().toISOString(),
        agent: agentName || null
      };
      fleetStatus.done.unshift(item);
      if(fleetStatus.done.length > MAX_DONE) fleetStatus.done.length = MAX_DONE;
      ingestLivePhrase(liveTalkPhrases, text);
      ingestLivePhrase(liveStorePhrases, text);
      if(agentName) ingestLivePhrase(liveReplyPhrases, String(agentName) + " · готово");
      if(typeof pushEvent === "function" && text){
        const who = agentName ? ("<b>"+escapeHtml(String(agentName).split(" · ")[0])+"</b> · ") : "";
        pushEvent("✓ " + who + escapeHtml(text), {kind:"log"});
      }
      renderStatusUI();
      scheduleStatusPost();
      // VOICE_POLICY_LOGS_ALWAYS_TTS — done-лог всегда в речь, мат только следом
      // skipSpeak: live bridge already spoke once (avoid triple TTS / queue drops)
      if(text && !opts.skipSpeak){
        const whoShort = agentName ? String(agentName).split(" · ")[0] : "";
        const bark = whoShort ? (whoShort + ". " + text) : text;
        speak(bark, "terran", {prio: 3});
        enqueueMatAfterLog(agentName, text, "store");
      }
    }
    function upsertPlan(text, agentName, opts){
      if(!text) return;
      opts = opts || {};
      // drop duplicate texts
      fleetStatus.plans = fleetStatus.plans.filter(p => (p.text||"") !== text);
      fleetStatus.plans.unshift({
        id: uid("plan"),
        text: text,
        at: new Date().toISOString(),
        agent: agentName || null
      });
      if(fleetStatus.plans.length > MAX_PLANS) fleetStatus.plans.length = MAX_PLANS;
      ingestLivePhrase(liveTalkPhrases, text);
      ingestLivePhrase(liveReplyPhrases, text);
      if(typeof pushEvent === "function"){
        const who = agentName ? ("<b>"+escapeHtml(String(agentName).split(" · ")[0])+"</b> · ") : "";
        pushEvent("▸ " + who + escapeHtml(text), {kind:"log"});
      }
      renderStatusUI();
      scheduleStatusPost();
      // VOICE_POLICY_LOGS_ALWAYS_TTS — plan-лог всегда в речь, мат только следом
      if(text && !opts.skipSpeak){
        const whoShort = agentName ? String(agentName).split(" · ")[0] : "";
        const bark = whoShort ? (whoShort + ". " + text) : text;
        speak(bark, "terran", {prio: 3});
        enqueueMatAfterLog(agentName, text, "talk");
      }
    }
    const OUTCOME_BY_BUILDING = {
      "Science Facility": ["сводка в архиве", "знание зафиксировано", "tech-пакет в archive"],
      "Armory": ["health-чек на Armory", "склад пополнен", "ресурсы на периметре"],
      "Command Center": ["доклад на мостик", "сводка командованию", "брифинг готов"],
      "Barracks": ["ops-пакет сдан", "поручение закрыто"],
      "Factory": ["сборка завершена", "контур обновлён"],
      "Starport": ["эстафета доставлена", "канал подтверждён"],
      "Bunker": ["резерв положен", "пауза зафиксирована"],
      "Refinery": ["энергия восстановлена", "канал подпитан"]
    };
    const KIND_RU = { minerals: "минералы", vespene: "веспен", tech: "tech" };
    function outcomePhrase(bname, kind){
      const pool = OUTCOME_BY_BUILDING[bname] || ["пакет сдан", "задача закрыта"];
      let phrase = pool[Math.floor(Math.random()*pool.length)];
      if(kind === "tech" && bname === "Science Facility") phrase = "сводка в архиве";
      if(kind === "minerals" && bname === "Armory") phrase = "health-чек на Armory";
      if(kind === "vespene" && bname === "Armory") phrase = "vespene на Armory";
      return phrase;
    }
    function storeDoneLine(agent, bname, kind, amount){
      const sc = (agent && agent.name) ? agent.name : "агент";
      const role = (agent && agent.role) ? agent.role : "";
      const who = role ? (sc + " (" + role + ")") : sc;
      const what = KIND_RU[kind] || "пакет";
      const amt = (amount|0) > 0 ? ("+" + (amount|0) + " ") : "";
      const outcome = outcomePhrase(bname, kind);
      return who + " · " + amt + what + " → " + bname + " · " + outcome;
    }
    function recordAgentResult(agent, text){
      if(!agent) return;
      agent.lastResult = text;
      agent.lastResultAt = new Date().toISOString();
      ingestLivePhrase(liveStorePhrases, text);
      ingestLivePhrase(liveTalkPhrases, text);
    }
    const FLOW = ["scout","warp-in","psi","strike","archive","report"];
    // Живые фразы из логов + актуальный мат (короткие военные команды).
    // done / plans / task / lastResult подхватываются автоматически и ужимаются.
    const LIVE_PHRASE_MAX = 48;
    const LIVE_POOL_MAX = 100;
    const liveTalkPhrases = [];
    const liveReplyPhrases = [];
    const liveStorePhrases = [];
    // Банк мата: идиомы из словарей (pohuy / russian-swears / народные) + «куб в кубе».
    // Короткие, как приказы на канале. Не в людей — в баги, контур, задачу.
    let MAT_TALK = [];
    let MAT_REPLY = [];
    let MAT_STORE = [];
    // === VOICE POLICY (не ломать баланс лог/мат) ============================
    // 1) Живые логи (task/lastResult/done/plan) ВСЕГДА идут в TTS — без gate «эфир пуст».
    // 2) Мат в ОСНОВНОЙ реплике — редко (LIVE_MAT_RATE ~0.20–0.25).
    // 3) Мат после лога: баббл+TTS всегда (после лога в очереди). Вразнобой: TTS только если очередь короткая.
    // 4) Локальный live-пик: prefer "log". Для mat-after-log: локальный свежий мат.
    // 5) Антиповтор мата: только мат в _recentMat; ~15 мин (RECENT_MAT_MS) + cap RECENT_MAT_WINDOW.
    // Не поднимай LIVE_MAT_RATE и не убирай speak() у логов «ради мата» — это уже ломало эфир.
    const LIVE_MAT_RATE = 0.22;
    // Именованная константа политики (sentinel для тестов). НЕ использовать как gate — мат после лога всегда speak().
    const MAT_AFTER_LOG_TTS_MAX_Q = 3;
    const MAT_SCATTER_TTS_MAX_Q = 2;
    const MAT_SCATTER_MIN_MS = 12000;
    const MAT_SCATTER_JITTER_MS = 14000;
    // Полная база без обрезки; антиповтор ~15 мин (время) + hard cap по числу фраз
    const RECENT_MAT_WINDOW = 280;
    const RECENT_MAT_MS = 15 * 60 * 1000; // ~15 мин — одна фраза почти не повторяется
    // policy markers (local pick; Jev removed)
    const LIVE_PICK_PREFER = "log"; // prefer: "log"
    // LIVE mode: reflect REAL agent actions only — demos invent harvest/store/talk must not run.
    // Override: ?demo=1 in URL enables demo simulators; ?live=0 also enables demos.
    const LIVE_ACTIVITY = (function(){
      try {
        const q = new URLSearchParams(location.search || "");
        if(q.get("demo") === "1" || q.get("live") === "0") return false;
      } catch(_){}
      return true;
    })();
    const _seenLiveEvents = new Set(); // activityEventId dedupe for TTS/logs
    const MAT_PICK_PREFER = "mat";  // prefer: "mat"
    const MAT_SAMPLE_SIZE = 48;
    // Доля пиков из «жёсткого» мата, когда свежий punch-пул не пуст (анти-водянистость)
    const MAT_PUNCH_BIAS = 0.65;
    const MAT_PUNCH_RE = /хуй|хуе|хуё|хуйн|бляд|блять|\bбля\b|еба|ёба|пизд|нахуй|охуе|заеб|выеб|мудак|муда|гандон|сука|ёпт|\bепт\b|\bхер\b|нахеру|нихуя|нихера|похуй|ебать|ёбн|впизд|распизд|ёбалу|пиздец|нахеру|съеб|проеб|уёб/i;
    const _recentMat = [];
    const _recentMatAt = []; // timestamps (ms) parallel to _recentMat
    const _recentMatNorm = new Set();
    const _recentMatStem = new Set();
    let _matPickChain = Promise.resolve();
    function matNorm(s){
      return String(s || "").toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, " ")
        .replace(/\s+/g, " ")
        .trim();
    }
    function matStem(s){
      const n = matNorm(s);
      if(!n) return "";
      return n.split(" ").slice(0, 3).join(" ");
    }
    function isPunchMat(p){
      return MAT_PUNCH_RE.test(String(p || ""));
    }
    function shuffleInPlace(arr){
      for(let i = arr.length - 1; i > 0; i--){
        const j = (Math.random() * (i + 1)) | 0;
        const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
      }
      return arr;
    }
    function rebuildRecentNorm(){
      _recentMatNorm.clear();
      _recentMatStem.clear();
      for(const x of _recentMat){
        const n = matNorm(x);
        if(n) _recentMatNorm.add(n);
        const st = matStem(x);
        if(st) _recentMatStem.add(st);
      }
    }
    function persistRecentMat(){
      try {
        const payload = [];
        const start = Math.max(0, _recentMat.length - RECENT_MAT_WINDOW);
        for(let i = start; i < _recentMat.length; i++){
          payload.push({ p: _recentMat[i], t: _recentMatAt[i]|0 });
        }
        sessionStorage.setItem("korhal_recent_mat", JSON.stringify(payload));
      } catch(_){}
    }
    function pruneExpiredRecent(doPersist){
      if(!_recentMat.length) return false;
      const cutoff = Date.now() - RECENT_MAT_MS;
      let w = 0;
      for(let r = 0; r < _recentMat.length; r++){
        const t = _recentMatAt[r]|0;
        if(t > 0 && t < cutoff) continue;
        if(w !== r){
          _recentMat[w] = _recentMat[r];
          _recentMatAt[w] = _recentMatAt[r];
        }
        w++;
      }
      if(w === _recentMat.length) return false;
      _recentMat.length = w;
      _recentMatAt.length = w;
      rebuildRecentNorm();
      if(doPersist !== false) persistRecentMat();
      return true;
    }
    function restoreRecentMat(){
      try {
        const raw = sessionStorage.getItem("korhal_recent_mat");
        if(!raw) return;
        const arr = JSON.parse(raw);
        if(!Array.isArray(arr)) return;
        _recentMat.length = 0;
        _recentMatAt.length = 0;
        const now = Date.now();
        arr.forEach(x => {
          if(x == null) return;
          if(typeof x === "string"){
            if(!x) return;
            _recentMat.push(x);
            _recentMatAt.push(now);
          } else if(typeof x === "object" && x.p){
            const s = String(x.p || "").trim();
            if(!s) return;
            _recentMat.push(s);
            _recentMatAt.push((x.t|0) || now);
          }
        });
        while(_recentMat.length > RECENT_MAT_WINDOW){
          _recentMat.shift();
          _recentMatAt.shift();
        }
        pruneExpiredRecent(false);
        rebuildRecentNorm();
      } catch(_){}
    }
    restoreRecentMat();
    function rememberMat(phrase){
      if(!phrase) return;
      // если банки уже загружены — пишем только мат (логи не засоряют окно)
      if((MAT_TALK.length || MAT_REPLY.length || MAT_STORE.length) && typeof isMatPhrase === "function" && !isMatPhrase(phrase)) return;
      const n = matNorm(phrase);
      // снять точный и любой нормализованный дубль
      for(let i = _recentMat.length - 1; i >= 0; i--){
        if(_recentMat[i] === phrase || matNorm(_recentMat[i]) === n){
          _recentMat.splice(i, 1);
          _recentMatAt.splice(i, 1);
        }
      }
      _recentMat.push(phrase);
      _recentMatAt.push(Date.now());
      pruneExpiredRecent(false);
      while(_recentMat.length > RECENT_MAT_WINDOW){
        _recentMat.shift();
        _recentMatAt.shift();
      }
      rebuildRecentNorm();
      persistRecentMat();
    }
    function notRecent(p){
      if(!p) return false;
      if(_recentMat.indexOf(p) >= 0) return false;
      const n = matNorm(p);
      if(n && _recentMatNorm.has(n)) return false;
      return true;
    }
    function notRecentStem(p){
      if(!p) return false;
      const st = matStem(p);
      if(!st) return true;
      return !_recentMatStem.has(st);
    }
    function freshPool(list, last, {stem=true}={}){
      pruneExpiredRecent();
      if(!list || !list.length) return [];
      let pool = list.filter(x => x && x !== last && notRecent(x) && (!stem || notRecentStem(x)));
      if(!pool.length && stem){
        pool = list.filter(x => x && x !== last && notRecent(x));
      }
      return pool;
    }
    function pickPunchAware(pool){
      if(!pool || !pool.length) return "";
      const punch = pool.filter(isPunchMat);
      const use = (punch.length && Math.random() < MAT_PUNCH_BIAS) ? punch : pool;
      return pick(use) || "";
    }
    function expireOldestRecent(count){
      let n = Math.max(1, count|0);
      while(n-- > 0 && _recentMat.length){
        _recentMat.shift();
        _recentMatAt.shift();
      }
      rebuildRecentNorm();
      persistRecentMat();
    }
    async function loadMatBanks(){
      try {
        const r = await fetch("/mat_banks.json?t=" + Date.now(), { cache: "no-store" });
        if(!r.ok) return;
        const j = await r.json();
        const dedupe = (arr)=>{
          const out = []; const seen = new Set();
          (arr || []).forEach(x=>{
            const s = String(x || "").trim();
            if(!s) return;
            const n = matNorm(s);
            if(!n || seen.has(n)) return;
            seen.add(n); out.push(s);
          });
          return out;
        };
        // Полный банк без обрезки; каждый hot-reload — свежая перетасовка порядка
        if(Array.isArray(j.talk) && j.talk.length) MAT_TALK = shuffleInPlace(dedupe(j.talk));
        if(Array.isArray(j.reply) && j.reply.length) MAT_REPLY = shuffleInPlace(dedupe(j.reply));
        if(Array.isArray(j.store) && j.store.length) MAT_STORE = shuffleInPlace(dedupe(j.store));
        console.info("[mat] banks", MAT_TALK.length, MAT_REPLY.length, MAT_STORE.length, "punchBias", MAT_PUNCH_BIAS);
      } catch(e){ console.warn("[mat] load failed", e); }
    }
    loadMatBanks();
    setInterval(loadMatBanks, 60000);

    // После каждого лога — локальный мат; плюс мат вразнобой
    const _matJobQ = [];
    let _matJobRunning = false;
    let _lastMatScatter = "";
    function findAgentByName(name){
      if(!state || !state.agents || !state.agents.length) return null;
      if(!name) return state.agents[(Math.random()*state.agents.length)|0];
      const short = String(name).split(" · ")[0].trim();
      return state.agents.find(a => a.name === short || (a.name && String(name).indexOf(a.name) >= 0))
        || state.agents[(Math.random()*state.agents.length)|0];
    }
    function matBankFor(kind){
      return kind === "reply" ? MAT_REPLY : kind === "store" ? MAT_STORE : MAT_TALK;
    }
    function isMatPhrase(phrase){
      if(!phrase) return false;
      return (MAT_TALK||[]).indexOf(phrase) >= 0
        || (MAT_REPLY||[]).indexOf(phrase) >= 0
        || (MAT_STORE||[]).indexOf(phrase) >= 0;
    }
    async function pickMatLocalAsync(agent, kind, last, logContext){
      const run = async ()=>{
        const bank = matBankFor(kind);
        if(!bank || !bank.length){
          await loadMatBanks();
        }
        const liveBank = matBankFor(kind);
        // prefer: "mat" — большой свежий сэмпл из полного банка, true-random + punch bias
        const cands = (typeof sampleFresh === "function")
          ? sampleFresh(liveBank, last, MAT_SAMPLE_SIZE || 48)
          : freshPool(liveBank || [], last).slice(0, MAT_SAMPLE_SIZE || 48);
        let ph = pickPunchAware((cands || []).filter(c => c && c !== last && notRecent(c)));
        if(!ph) ph = pickFresh(liveBank, last) || "";
        // hard-reject recent
        if(ph && !notRecent(ph)){
          ph = pickFresh(liveBank, last) || "";
        }
        if(ph && notRecent(ph)) rememberMat(ph);
        return ph || "";
      };
      const queued = _matPickChain.then(run, run);
      _matPickChain = queued.then(()=>{}, ()=>{});
      return queued;
    }
    async function runMatAfterLog(agent, logText, kind){
      if(!agent) return;
      await new Promise(r => setTimeout(r, 350 + Math.random()*550));
      const matLine = await pickMatLocalAsync(agent, kind || "talk", _lastTalk, logText || agent.task || "");
      if(!matLine) return;
      _lastTalk = matLine;
      holdBubbleResult(agent, matLine, 4200);
      const el = agentElById(agent.id);
      if(el){
        el.classList.add("talk");
        setTimeout(()=> el.classList.remove("talk"), 4200);
      }
      pushEvent(`<b>${agent.name}</b> · ${matLine}`, {kind:"mat"});
      // follow-up мат после лога — всегда в TTS (лог уже стоит раньше в очереди)
      speak(matLine, agent.race, {agent, prio: 2, kind: "mat"});
    }
    function enqueueMatAfterLog(agentOrName, logText, kind){
      const agent = typeof agentOrName === "object" && agentOrName
        ? agentOrName
        : findAgentByName(agentOrName);
      if(!agent) return;
      _matJobQ.push({ agent, logText: logText || "", kind: kind || "talk" });
      // держим больше follow-up матов — после каждой фразы должен быть мат (не срезать до 4)
      while(_matJobQ.length > 16) _matJobQ.shift();
      if(_matJobRunning) return;
      _matJobRunning = true;
      (async ()=>{
        while(_matJobQ.length){
          const job = _matJobQ.shift();
          try { await runMatAfterLog(job.agent, job.logText, job.kind); }
          catch(_){}
          await new Promise(r => setTimeout(r, 350));
        }
        _matJobRunning = false;
      })();
    }
    function scheduleMatScatter(){
      const delay = MAT_SCATTER_MIN_MS + Math.random()*MAT_SCATTER_JITTER_MS;
      setTimeout(async ()=>{
        try {
          if(state && state.agents && state.agents.length){
            const pool = state.agents.filter(a => a._mode !== "harvesting" && a._mode !== "walking");
            const a = (pool.length ? pool : state.agents)[(Math.random()* (pool.length || state.agents.length))|0];
            if(a){
              const ctx = a.task || a.lastResult || "канал флота";
              const line = await pickMatLocalAsync(a, "talk", _lastMatScatter, ctx);
              if(line){
                _lastMatScatter = line;
                holdBubbleResult(a, line, 3800);
                const el = agentElById(a.id);
                if(el){ el.classList.add("talk"); setTimeout(()=>el.classList.remove("talk"), 3800); }
                pushEvent(`<b>${a.name}</b> · ${line}`, {kind:"mat"});
                // bubble always; TTS only if ether short — не забивать очередь логов
                if((speechQueue && speechQueue.length) < MAT_SCATTER_TTS_MAX_Q){
                  /* VOICE_POLICY_SCATTER_TTS_IF_SHORT */ speak(line, a.race, {agent: a, prio: 1, kind: "mat"});
                }
              }
            }
          }
        } catch(_){}
        scheduleMatScatter();
      }, delay);
    }
    // алиасы: живые пулы (мат подмешивается при выборе)
    const TALK_PHRASES = liveTalkPhrases;
    const REPLY_PHRASES = liveReplyPhrases;
    const STORE_LINES = liveStorePhrases;
    function normalizeLivePhrase(text){
      let s = String(text || "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ");
      s = s.replace(/[·•|]+/g, " ").replace(/\s+/g, " ").trim();
      if(!s) return "";
      // убрать служебные хвосты
      s = s.replace(/^(агент|agent)\s*[:\-–—]\s*/i, "");
      // взять первую фразу / до точки / до длинного тире
      const cut = s.split(/(?<=[.!?…])\s+| — | – |; |\|/)[0] || s;
      s = cut.trim();
      // военный ужим: убрать «я/мы/сейчас» водянистость
      s = s.replace(/^(я |мы |сейчас |сегодня |просто |ну )/i, "");
      if(s.length > LIVE_PHRASE_MAX){
        s = s.slice(0, LIVE_PHRASE_MAX);
        const sp = s.lastIndexOf(" ");
        if(sp > 20) s = s.slice(0, sp);
        s = s.replace(/[,\-–—:]+$/, "") + "…";
      }
      return s;
    }
    function toMilitaryBark(text, kind){
      let s = normalizeLivePhrase(text);
      if(!s) return "";
      // если уже коротко — оставить; иначе сжать до команды
      if(s.length <= 28 && !/[.…]/.test(s)) return s;
      // вытащить суть: глагол/результат в начало
      const lower = s.toLowerCase();
      if(/готов|done|закрыт|сдан|выполн/.test(lower)) return kind === "store" ? "Готово. Сдано." : "Цель выполнена";
      if(/план|plan|следующ/.test(lower)) return "План принят";
      if(/ошиб|fail|упал|пиздец|накрыл/.test(lower)) return "Отказ. Доклад.";
      if(/скан|развед|osint|ищу/.test(lower)) return "Разведка идёт";
      if(/синх|sync|флот/.test(lower)) return "Синхрон флота";
      if(/деплой|выклад|релиз/.test(lower)) return "Выкладка";
      if(/тест|smoke|провер/.test(lower)) return "Проверка контура";
      // укоротить до 2–5 слов
      const words = s.replace(/[.…]+$/, "").split(/\s+/).filter(Boolean);
      if(words.length > 5) s = words.slice(0, 5).join(" ");
      return s;
    }
    function ingestLivePhrase(pool, text){
      const s = toMilitaryBark(text, "talk");
      if(!s || s.length < 3) return false;
      const idx = pool.indexOf(s);
      if(idx >= 0) pool.splice(idx, 1);
      pool.unshift(s);
      if(pool.length > LIVE_POOL_MAX) pool.length = LIVE_POOL_MAX;
      return true;
    }
    function ingestStatusPhrases(){
      (fleetStatus.done || []).forEach(it=>{
        if(!it) return;
        const bark = toMilitaryBark(it.text, "store");
        ingestLivePhrase(liveTalkPhrases, bark);
        ingestLivePhrase(liveStorePhrases, bark);
        if(it.agent){
          const shortName = String(it.agent).split(/\s+/)[0];
          ingestLivePhrase(liveReplyPhrases, shortName + ": готово");
        }
      });
      (fleetStatus.plans || []).forEach(it=>{
        if(!it) return;
        const bark = toMilitaryBark(it.text, "talk");
        ingestLivePhrase(liveTalkPhrases, bark);
        ingestLivePhrase(liveReplyPhrases, bark);
      });
      ((state && state.agents) || []).forEach(a=>{
        if(!a) return;
        if(a.task) ingestLivePhrase(liveTalkPhrases, toMilitaryBark(a.task, "talk"));
        if(a.lastResult){
          const bark = toMilitaryBark(a.lastResult, "store");
          ingestLivePhrase(liveStorePhrases, bark);
          ingestLivePhrase(liveTalkPhrases, bark);
        }
      });
    }
    function phrasesForAgent(agent, kind){
      const pool = kind === "reply" ? liveReplyPhrases
        : kind === "store" ? liveStorePhrases
        : liveTalkPhrases;
      const name = (agent && agent.name) || "";
      const role = (agent && agent.role) || "";
      const related = pool.filter(p => (name && p.indexOf(name) >= 0) || (role && p.indexOf(role) >= 0));
      const own = [];
      if(agent){
        // живой текст задачи/результата — без военного сжатия, чтобы логи читались
        if(agent.lastResult) own.push(String(agent.lastResult));
        if(agent.task) own.push(String(agent.task));
      }
      const fallback = kind === "store"
        ? ["Готово. Сдано.", "В архив.", "Рапорт ушёл."]
        : kind === "reply"
          ? ["Принял.", "Есть.", "На связи."]
          : ["Доклад.", "Сектор держу.", "Выполняю."];
      const seen = new Set();
      const out = [];
      // только live: мат берётся отдельно в pickLivePhrase, иначе логи тонут
      for(const c of own.concat(related, pool, fallback)){
        const s = normalizeLivePhrase(c);
        if(!s || seen.has(s)) continue;
        seen.add(s);
        out.push(s);
      }
      return out;
    }
    function pickLivePhrase(agent, kind, last){
      const mat = kind === "reply" ? MAT_REPLY
        : kind === "store" ? MAT_STORE
        : MAT_TALK;
      // Мат редко в основной реплике (~22%) — логи должны читаться.
      if(mat && mat.length && Math.random() < LIVE_MAT_RATE){
        const m = pickFresh(mat, last);
        if(m) return m;
      }
      // Живой статус агента — чтобы done/task не молчали
      if(agent && Math.random() < 0.45){
        const raw = kind === "store"
          ? (agent.lastResult || agent.task)
          : (agent.task || agent.lastResult);
        if(raw){
          const s = normalizeLivePhrase(String(raw));
          if(s && s !== last) return s;
        }
      }
      return pickFresh(phrasesForAgent(agent, kind), last);
    }
    function sampleFresh(list, last, n){
      if(!list || !list.length || n <= 0) return [];
      // строго свежие (+ stem); если пусто — сбросить хвост recent и брать снова
      let pool = freshPool(list, last, {stem:true});
      if(!pool.length){
        expireOldestRecent(Math.min(40, Math.max(10, (RECENT_MAT_WINDOW/4)|0)));
        pool = freshPool(list, last, {stem:true});
      }
      if(!pool.length) pool = freshPool(list, last, {stem:false});
      if(!pool.length) pool = list.filter(x => x && x !== last);
      const src = (pool.length ? pool : list).slice();
      shuffleInPlace(src);
      // punch-first slice: чуть больше жёстких в сэмпле, без выкидывания мягких
      const punch = src.filter(isPunchMat);
      const soft = src.filter(x => !isPunchMat(x));
      const want = Math.min(n, src.length);
      const wantPunch = Math.min(punch.length, Math.max(Math.ceil(want * MAT_PUNCH_BIAS), Math.min(8, punch.length)));
      const mixed = punch.slice(0, wantPunch).concat(soft);
      shuffleInPlace(mixed);
      return mixed.slice(0, want);
    }
    function buildPhraseCandidates(agent, kind, last){
      const mat = kind === "reply" ? MAT_REPLY
        : kind === "store" ? MAT_STORE
        : MAT_TALK;
      const out = [];
      const seen = new Set();
      const pushAll = (arr)=>{
        (arr || []).forEach(s=>{
          const t = String(s || "").trim();
          if(!t || t === last || seen.has(t)) return;
          seen.add(t);
          out.push(t);
        });
      };
      // логи первыми — live-реплика читает работу, не мат
      if(agent){
        const logs = [];
        if(agent.task) logs.push(normalizeLivePhrase(String(agent.task)));
        if(agent.lastResult) logs.push(normalizeLivePhrase(String(agent.lastResult)));
        pushAll(logs.filter(Boolean));
      }
      pushAll(sampleFresh(phrasesForAgent(agent, kind), last, 5));
      pushAll(sampleFresh(mat, last, 2));
      return out.slice(0, 10);
    }
    async function pickLivePhraseAsync(agent, kind, last){
      // локально, без OpenRouter/Jev
      return pickLivePhrase(agent, kind, last);
    }

    // Женские персонажи карты — отдельный TTS-голос / выше pitch.
    const FEMALE_KEYS = [
      "adjutant", "nova", "lockwell", "selendis", "queen",
      "kate", "terra", "web-server", "cic", "dzen", "voice", "nlmk-samari"
    ];
    let state = { host:{name:"GROK BOT HOST"}, agents:[] };
    let activeFlow = 0;
    let muted = true;
    let audioCtx = null;
    const roomKeys = Object.keys(ROOMS);
    const mapViewport = document.getElementById("mapViewport");
    const mapWrap = document.getElementById("mapWrap");
    let userScrollUntil = 0;
    let _followRaf = 0;
    function markUserScroll(){ userScrollUntil = Date.now() + 4000; }
    if(mapViewport){
      ["scroll","wheel","pointerdown","touchstart"].forEach(ev=>{
        mapViewport.addEventListener(ev, markUserScroll, {passive:true});
      });
      // Simple drag-to-pan (skip when clicking an agent)
      let drag = null;
      mapViewport.addEventListener("pointerdown", (e)=>{
        if(e.button !== 0) return;
        if(e.target.closest && e.target.closest(".agent")) return;
        drag = {x: e.clientX, y: e.clientY, sl: mapViewport.scrollLeft, st: mapViewport.scrollTop, pid: e.pointerId};
        try{ mapViewport.setPointerCapture(e.pointerId); }catch(_){}
      });
      mapViewport.addEventListener("pointermove", (e)=>{
        if(!drag || e.pointerId !== drag.pid) return;
        mapViewport.scrollLeft = drag.sl - (e.clientX - drag.x);
        mapViewport.scrollTop = drag.st - (e.clientY - drag.y);
        markUserScroll();
      });
      const endDrag = (e)=>{
        if(!drag) return;
        if(e && drag.pid != null && e.pointerId !== drag.pid) return;
        drag = null;
      };
      mapViewport.addEventListener("pointerup", endDrag);
      mapViewport.addEventListener("pointercancel", endDrag);
    }
    // Optional hard lock onto the Siege Tank (off = free scroll / soft walk follow).
    const CAMERA_LOCK_TANK = false;
    let _tankCamRaf = 0;
    function isTankAgent(agent){
      if(!agent) return false;
      const icon = String(agent.icon || "");
      if(/siege-tank/i.test(icon)) return true;
      if(/swann/i.test(String(agent.id || "") + " " + String(agent.name || ""))) return true;
      return false;
    }
    function getTankAgent(){
      const list = (state && state.agents) || [];
      return list.find(isTankAgent) || null;
    }
    function followAgent(agent, opts){
      if(!mapViewport || !mapWrap || !agent) return;
      opts = opts || {};
      const force = !!opts.force;
      if(!force && Date.now() < userScrollUntil) return;
      // While tank-cam is on, other units must not steal the viewport.
      if(CAMERA_LOCK_TANK && !isTankAgent(agent) && !opts.allowOther){
        const tank = getTankAgent();
        if(tank) return;
      }
      const el = agent.el || (typeof agentElById === "function" ? agentElById(agent.id) : null);
      if(!el) return;
      const smooth = !(opts.instant);
      const wrapRect = mapWrap.getBoundingClientRect();
      const elRect = el.getBoundingClientRect();
      const ax = (elRect.left + elRect.width/2) - wrapRect.left;
      const ay = (elRect.top + elRect.height/2) - wrapRect.top;
      const targetL = ax - mapViewport.clientWidth / 2;
      const targetT = ay - mapViewport.clientHeight / 2;
      const maxL = Math.max(0, mapWrap.offsetWidth - mapViewport.clientWidth);
      const maxT = Math.max(0, mapWrap.offsetHeight - mapViewport.clientHeight);
      const nextL = Math.max(0, Math.min(maxL, targetL));
      const nextT = Math.max(0, Math.min(maxT, targetT));
      if(smooth && typeof mapViewport.scrollTo === "function"){
        mapViewport.scrollTo({left: nextL, top: nextT, behavior: "smooth"});
      } else {
        mapViewport.scrollLeft = nextL;
        mapViewport.scrollTop = nextT;
      }
    }
    function followAgentDuringWalk(agent, ms){
      if(_followRaf) cancelAnimationFrame(_followRaf);
      const t0 = performance.now();
      // Soft camera only. Hard force exists solely for tank lock mode.
      const force = CAMERA_LOCK_TANK && isTankAgent(agent);
      const tick = (now)=>{
        if(!force && Date.now() < userScrollUntil){
          _followRaf = 0;
          return;
        }
        followAgent(agent, {instant: true, force: force});
        if(now - t0 < ms){
          _followRaf = requestAnimationFrame(tick);
        } else {
          _followRaf = 0;
        }
      };
      followAgent(agent, {force: force});
      _followRaf = requestAnimationFrame(tick);
    }
    function tickTankCamera(){
      if(!CAMERA_LOCK_TANK) return;
      const tank = getTankAgent();
      if(tank){
        // Hard lock: always keep the tank centered (user pan only briefly pauses via followAgent).
        followAgent(tank, {instant: true, force: true});
      }
      _tankCamRaf = requestAnimationFrame(tickTankCamera);
    }
    function startTankCamera(){
      if(!CAMERA_LOCK_TANK) return;
      if(_tankCamRaf) cancelAnimationFrame(_tankCamRaf);
      userScrollUntil = 0; // clear any pan pause so focus snaps to tank now
      const tank = getTankAgent();
      if(tank) followAgent(tank, {force: true, instant: true});
      _tankCamRaf = requestAnimationFrame(tickTankCamera);
    }
    const floor = document.getElementById("floor");
    const linksSvg = document.getElementById("links");
    const fxLayer = document.getElementById("fx");
    const roster = document.getElementById("roster");
    const feed = document.getElementById("feed");
    const flowBox = document.getElementById("flow");
    const metrics = document.getElementById("metrics");
    const muteBtn = document.getElementById("muteBtn");
    const buildingsEl = document.getElementById("buildings");
    const resMineralsEl = document.getElementById("resMinerals");
    const resVespeneEl = document.getElementById("resVespene");
    const resTechEl = document.getElementById("resTech");
    const TASKS = {
      warroom:"доклад на мостик · сводка флота",
      kitchen:"пауза в кантине · восстановление",
      "desk-a":"вызов tool · исполнение поручения",
      "desk-b":"пишет в канал · исходящее сообщение",
      "desk-c":"смотрит сессию · мониторинг контура",
      lounge:"ждёт шаг в кантине · готов к приказу",
      racks:"скан health · проверка gateway",
      studio:"обновил архив · фиксация знаний"
    };
    const STATUS_LABEL = {
      idle: "ожидает",
      working: "в работе",
      thinking: "думает",
      walking: "в пути",
      talking: "на связи",
      storing: "складывает",
      harvesting: "добыча"
    };
    const ROLE_BUSY = {
      "WEB Server": ["держит командную витрину флота", "отдаёт статику observatory", "проверяет публичный контур"],
      "web 2": ["сканирует web-контур", "смотрит зеркало сервисов", "сверяет DNS/TLS"],
      "Admin2": ["скрытый audit по системам", "правит доступы", "проверяет конфиги"],
      "admin": ["раздаёт приказы флоту", "утверждает приоритет", "смотрит общий статус"],
      "Chief of Staff": ["собирает утренний дайджест", "сверяет календарь", "готовит брифинг"],
      "Andrey": ["задаёт приоритеты командира", "смотрит сводку", "ждёт доклад"],
      "ЦИК · пруфы взлома": ["собирает пруфы", "верифицирует артефакты", "пакует evidence"],
      "Разведчик": ["OSINT по открытым источникам", "снимок X/новостей", "карточка цели"],
      "NLMK · сводка": ["сводка NLMK", "сжатие фактов", "пакет для штаба"],
      "NLMK · саммари": ["саммари ветки NLMK", "выжимка для мостика", "обновление brief"],
      "NLMK · открытый OSINT": ["OSINT по NLMK", "сбор открытых следов", "карточка находки"],
      "NLMK · LLM утечки": ["поиск LLM-утечек", "сверка паттернов", "алерт в Security"],
      "GPB Mirror 1": ["зеркало потока GPB", "сверка снапшота", "флаг расхождения"],
      "GPB Mirror 2": ["второе зеркало GPB", "дубль проверки", "сверка с primary"],
      "Blockchain intel": ["мониторинг чейна", "разбор транзакции", "флаг аномалии"],
      "Blockchain Project": ["сборка блокчейн-задачи", "проверка контракта", "лог деплоя"],
      "Mail": ["разбор входящих", "черновик ответа", "сортировка тредов"],
      "Hermes": ["маршрутизация сообщений", "доставка пакета", "сверка каналов"],
      "Dzen": ["черновик статьи", "правка для Дзена", "подбор пруфов"],
      "Voice": ["готовит голосовую реплику", "озвучка статуса", "проверка TTS"],
      "Application": ["сборка приложения", "проверка UI", "релизный чеклист"],
      "Downloader": ["качает артефакт", "проверка хэша", "кладёт в склад"],
      "Security": ["скан угроз", "проверка периметра", "разбор алерта"],
      "MrPresident": ["публичный статус", "формулировка позиции", "согласование с штабом"],
      "AI Solo Engineering": ["эволюция соло-контура", "инженерный пайплайн", "сборка модуля"],
      "AI Solo": ["соло-миссия", "автономный проход", "доклад командиру"],
      "Architect": ["схема процесса", "C4/Mermaid чертёж", "границы модулей"]
    };

    function pick(arr){ return arr[Math.floor(Math.random()*arr.length)]; }
    function roomCenter(key){
      const b = ROOMS[key] || ROOMS.studio;
      return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
    }
    function buildingName(key){
      return (BUILDINGS[key] && BUILDINGS[key].name) || key;
    }
    function renderBuildings(){
      if(!buildingsEl) return;
      buildingsEl.innerHTML = "";
      Object.keys(ROOMS).forEach(key=>{
        const r = ROOMS[key];
        const meta = BUILDINGS[key] || { name: key, sub: "", cls: "cc" };
        const el = document.createElement("div");
        el.className = "building " + meta.cls;
        el.dataset.room = key;
        el.style.left = r.x + "%";
        el.style.top = r.y + "%";
        el.style.width = r.w + "%";
        el.style.height = r.h + "%";
        el.innerHTML = '<div class="b-ico" aria-hidden="true"></div><div class="b-name">'+meta.name+'</div><div class="b-sub">'+meta.sub+'</div>';
        buildingsEl.appendChild(el);
      });
    }
    function renderResourceNodes(){
      const layer = document.getElementById("resNodes");
      if(!layer) return;
      layer.innerHTML = "";
      Object.keys(RESOURCE_NODES).forEach(key=>{
        const n = RESOURCE_NODES[key];
        const el = document.createElement("div");
        el.className = "res-node " + n.kind;
        el.dataset.node = key;
        el.style.left = n.x + "%";
        el.style.top = n.y + "%";
        el.innerHTML = '<div class="rn-ico" aria-hidden="true"></div><div class="rn-label">'+n.label+'</div>';
        layer.appendChild(el);
      });
    }
    function updateResourceUI(){
      if(resMineralsEl) resMineralsEl.textContent = String(resources.minerals);
      if(resVespeneEl) resVespeneEl.textContent = String(resources.vespene);
      if(resTechEl) resTechEl.textContent = String(resources.tech);
    }
    function spawnNugget(kind, xPct, yPct){
      if(!fxLayer) return;
      const n = document.createElement("div");
      n.className = "nugget " + kind;
      const jitterX = (Math.random() - 0.5) * 6;
      const jitterY = (Math.random() - 0.5) * 4;
      n.style.left = (xPct + jitterX) + "%";
      n.style.top = (yPct + jitterY) + "%";
      fxLayer.appendChild(n);
      setTimeout(()=> n.remove(), 2500);
    }
    // ZERG_RUSH: classic SC ground swarm — dense pack along terrain, staggered waves (self-drawn SVG)
    const ZERG_RUSH_MIN_MS = 40000;   // 40 с
    const ZERG_RUSH_SPAN_MS = 55000;  // +0..55 → 40–95 с
    const ZERG_RUSH_SRC = "icons/zergling.svg";
    let _zergRushTimer = null;
    function zergRushChirp(){
      // short CC0-style WebAudio beep (not Blizzard VO); skip if muted / TTS busy
      try {
        if(muted || speechBusy || (speechQueue && speechQueue.length)) return;
        ensureAudio();
        if(!audioCtx) return;
        const t0 = audioCtx.currentTime;
        const mk = (freq, start, dur, gain)=>{
          const o = audioCtx.createOscillator();
          const g = audioCtx.createGain();
          o.type = "square";
          o.frequency.setValueAtTime(freq, t0 + start);
          g.gain.setValueAtTime(0.0001, t0 + start);
          g.gain.exponentialRampToValueAtTime(gain, t0 + start + 0.012);
          g.gain.exponentialRampToValueAtTime(0.0001, t0 + start + dur);
          o.connect(g); g.connect(audioCtx.destination);
          o.start(t0 + start); o.stop(t0 + start + dur + 0.02);
        };
        mk(520, 0, 0.07, 0.035);
        mk(380, 0.05, 0.09, 0.028);
        mk(620, 0.12, 0.06, 0.022);
      } catch(_){}
    }
    function spawnOneZergLing(opts){
      const { ltr, y, startX, endX, delay, durMs, scale, lag, burrowMs } = opts;
      const el = document.createElement("div");
      el.className = "zerg-rush-ling" + (ltr ? "" : " flip") + (lag ? " lag" : "");
      el.setAttribute("aria-hidden", "true");
      if(scale && scale !== 1){
        el.style.width = Math.round(40 * scale) + "px";
        el.style.height = Math.round(28 * scale) + "px";
        el.style.marginLeft = Math.round(-20 * scale) + "px";
        el.style.marginTop = Math.round(-22 * scale) + "px";
      }
      const img = document.createElement("img");
      img.src = ZERG_RUSH_SRC;
      img.alt = "";
      img.draggable = false;
      // stagger scuttle phase so pack doesn't bob in sync
      img.style.animationDelay = (-Math.random() * 0.14).toFixed(3) + "s";
      el.appendChild(img);
      el.style.left = startX + "%";
      el.style.top = y + "%";
      el.style.transitionDuration = "0s";
      fxLayer.appendChild(el);
      const emergeAt = delay;
      const runAt = delay + (burrowMs || 0);
      setTimeout(()=>{
        void el.offsetWidth;
        el.style.transitionProperty = "opacity, transform";
        el.style.transitionDuration = "0.18s";
        el.style.transitionTimingFunction = "ease-out";
        el.classList.add("emerged");
      }, emergeAt);
      setTimeout(()=>{
        void el.offsetWidth;
        const runDur = durMs / 1000;
        el.style.transitionProperty = "left, top";
        el.style.transitionDuration = runDur + "s";
        el.style.transitionTimingFunction = "linear";
        el.style.left = endX + "%";
        // slight terrain follow / scuttle wobble in Y
        el.style.top = (y + (Math.random() - 0.5) * 2.2) + "%";
      }, runAt);
      setTimeout(()=>{ try { el.remove(); } catch(_){} }, runAt + durMs + 450);
    }
    function spawnZergRush(){
      if(!fxLayer) return;
      const ltr = Math.random() < 0.5;
      // denser pack than v0156 fly-by: ~18–30 lings in 2–3 staggered waves on ground band
      const waveCount = 2 + (Math.random() < 0.65 ? 1 : 0); // 2 or 3
      const groundY = 78 + Math.random() * 8; // terrain / bottom of Korhal map (not mid-air fly-by)
      const baseDur = 3800 + Math.floor(Math.random() * 1400); // 3.8–5.2 с (scuttle sprint)
      zergRushChirp();
      let waveOffset = 80 + Math.floor(Math.random() * 120); // brief pause before first burrow-out
      for(let w = 0; w < waveCount; w++){
        const n = (w === 0 ? 9 : 6) + Math.floor(Math.random() * (w === 0 ? 6 : 5)); // wave0: 9–14, later: 6–10
        const packTight = 1.1 + Math.random() * 0.7; // horizontal packing
        for(let i = 0; i < n; i++){
          // overlapping / slightly behind: row offset + random lag
          const row = i % 3; // 3 shallow lanes on the ground
          const behind = Math.floor(i / 3);
          const lag = behind >= 2 || Math.random() < 0.22;
          const y = Math.max(72, Math.min(94,
            groundY + (row - 1) * 2.4 + (Math.random() - 0.5) * 1.8 + (w - 1) * 0.6
          ));
          const trail = behind * packTight + (lag ? 1.6 + Math.random() * 2.2 : Math.random() * 0.8);
          const startX = ltr
            ? (-10 - trail - Math.random() * 2.5)
            : (110 + trail + Math.random() * 2.5);
          const endX = ltr
            ? (110 + Math.random() * 5 + behind * 0.4)
            : (-10 - Math.random() * 5 - behind * 0.4);
          const scale = 0.82 + Math.random() * 0.28; // size variance in pack
          const burrowMs = (w === 0 && i < 4) ? (90 + Math.random() * 160) : (40 + Math.random() * 90);
          const delay = waveOffset + i * (28 + Math.random() * 36) + behind * 45;
          const durMs = baseDur + Math.floor((Math.random() - 0.5) * 500) + behind * 120;
          spawnOneZergLing({ ltr, y, startX, endX, delay, durMs, scale, lag, burrowMs });
        }
        // staggered waves: brief pause between packs (burrow-out feel)
        waveOffset += 520 + Math.floor(Math.random() * 380) + n * 30;
      }
    }
    function scheduleZergRush(){
      const ms = ZERG_RUSH_MIN_MS + Math.floor(Math.random() * ZERG_RUSH_SPAN_MS);
      if(_zergRushTimer) clearTimeout(_zergRushTimer);
      _zergRushTimer = setTimeout(()=>{
        spawnZergRush();
        scheduleZergRush();
      }, ms);
    }
    function awardResource(kind, amount, destKey, opts){
      opts = opts || {};
      if(!resources.hasOwnProperty(kind)) kind = "minerals";
      const amt = Math.max(1, amount|0);
      resources[kind] += amt;
      updateResourceUI();
      scheduleResourcesPost();
      const c = roomCenter(destKey || "studio");
      if(opts.nugget !== false) spawnNugget(kind, c.x, c.y);
      const labels = { minerals: "minerals", vespene: "vespene", tech: "tech" };
      const bname = buildingName(destKey || "studio");
      return '<span class="gain">+'+amt+' '+labels[kind]+'</span> · '+bname;
    }
    function updateMuteUI(){
      muteBtn.textContent = muted ? "🔇 Без звука" : "🔊 Звук вкл";
      muteBtn.classList.toggle("on", !muted);
      muteBtn.title = muted ? "Включить фон и речь агентов (нужен клик)" : "Выключить весь звук";
    }
    function ensureAudio(){
      if(!audioCtx){
        const AC = window.AudioContext || window.webkitAudioContext;
        if(AC) audioCtx = new AC();
      }
      if(audioCtx && audioCtx.state === "suspended") audioCtx.resume().catch(()=>{});
    }
    // Фоновый ambient: космический / sci-fi / орбита Korhal + space-EDM pulse (CC0 + self-gen, не Blizzard).
    // AMBIENT_DYNAMIC_POOL: много вариантов + кроссфейд + ротация по времени/активности.
    const STREAM_NO_AMBIENT = /(?:^|[?&])noambient=1(?:&|$)/.test(location.search);
    const STREAM_MODE = /(?:^|[?&])stream=1(?:&|$)/.test(location.search);
    // mood: calm | busy | any — подсказка при выборе по загрузке карты (idle orbit vs active ops)
    const AMBIENT_POOL = [
      { src: "audio/orbital-hum.ogg", mood: "calm" },
      { src: "audio/starfield-pad.ogg", mood: "any" },
      { src: "audio/vacuum-hiss.ogg", mood: "calm" },
      { src: "audio/comet-whisper.ogg", mood: "any" },
      { src: "audio/ion-drift.ogg", mood: "any" },
      { src: "audio/nav-beacon.ogg", mood: "busy" },
      { src: "audio/thruster-idle.ogg", mood: "busy" },
      { src: "audio/crystal-orbit.ogg", mood: "any" },
      { src: "audio/deep-void.ogg", mood: "calm" },
      { src: "audio/life-support.ogg", mood: "any" },
      { src: "audio/shield-hum.ogg", mood: "any" },
      { src: "audio/night-ops.ogg", mood: "calm" },
      { src: "audio/scifi-pulse.ogg", mood: "busy" },
      { src: "audio/consoles-idle.ogg", mood: "any" },
      { src: "audio/power-drone.ogg", mood: "any" },
      { src: "audio/busy-cyberworld.ogg", mood: "busy" },
      { src: "audio/korhal-pulse.ogg", mood: "busy" },
      { src: "audio/cyber-orbit.ogg", mood: "busy" },
      { src: "audio/ion-drive.ogg", mood: "busy" },
      { src: "audio/nebula-beat.ogg", mood: "busy" },
      { src: "audio/warp-arp.ogg", mood: "busy" },
      { src: "audio/plasma-pad.ogg", mood: "busy" },
      { src: "audio/station-drive.ogg", mood: "busy" },
      { src: "audio/starforge.ogg", mood: "busy" }
    ];
    const AMBIENT_TRACKS = AMBIENT_POOL.map(t => t.src);
    const AMBIENT_SRC = AMBIENT_TRACKS[0]; // для тестов/совместимости
    const AMBIENT_VOL = STREAM_NO_AMBIENT ? 0 : 0.48;
    // Duck floor: фон почти не глохнет под TTS (~0.40), речь поверх
    const AMBIENT_DUCK_VOL = Math.min(AMBIENT_VOL, 0.40);
    const AMBIENT_XFADE_MS = 2800;
    const AMBIENT_ROTATE_MIN_MS = 75000;
    const AMBIENT_ROTATE_SPAN_MS = 90000; // 75–165 с
    let ambientEl = null;
    let ambientElB = null;
    let ambientActiveSlot = "A";
    let ambientTrackIdx = -1;
    let ambientXfadeTimer = null;
    let ambientPendingRotate = false;
    function ambientSpeechBusy(){
      // Primary: our queue flags. speechSynthesis.pending can stick on mobile — only trust speaking.
      let busy = !!(speechBusy || (speechQueue && speechQueue.length));
      try {
        if(window.speechSynthesis && window.speechSynthesis.speaking) busy = true;
      } catch(_){}
      try {
        if(novaAudio && !novaAudio.paused && !novaAudio.ended) busy = true;
      } catch(_){}
      return busy;
    }
    function mapAmbientBusy(){
      try {
        if(!state || !Array.isArray(state.agents)) return Math.random() < 0.4;
        const n = state.agents.filter(a => a && a.status && a.status !== "idle").length;
        // Lean busier more often (space-EDM energy); still calm when fleet is quiet.
        if(n >= 2) return true;
        if(n >= 1) return Math.random() < 0.55;
        return Math.random() < 0.35;
      } catch(_){ return Math.random() < 0.4; }
    }
    function pickAmbientTrack(preferDifferent, forceBusy){
      if(!AMBIENT_POOL.length) return AMBIENT_SRC;
      if(AMBIENT_POOL.length === 1){
        ambientTrackIdx = 0;
        return AMBIENT_POOL[0].src;
      }
      const wantBusy = forceBusy ? true : mapAmbientBusy();
      let cand = [];
      for(let i = 0; i < AMBIENT_POOL.length; i++){
        const m = AMBIENT_POOL[i].mood || "any";
        if(wantBusy){
          if(m === "busy" || m === "any") cand.push(i);
        } else {
          if(m === "calm" || m === "any") cand.push(i);
        }
      }
      if(cand.length < 2) cand = AMBIENT_POOL.map((_, i) => i);
      let idx = cand[Math.floor(Math.random() * cand.length)];
      if(preferDifferent && AMBIENT_POOL.length > 1){
        let guard = 0;
        while(idx === ambientTrackIdx && guard++ < 12){
          idx = cand[Math.floor(Math.random() * cand.length)];
        }
        if(idx === ambientTrackIdx){
          idx = (ambientTrackIdx + 1 + Math.floor(Math.random() * (AMBIENT_POOL.length - 1))) % AMBIENT_POOL.length;
        }
      }
      ambientTrackIdx = idx;
      return AMBIENT_POOL[idx].src;
    }
    function makeAmbientEl(slot){
      const el = new Audio();
      el.preload = "auto";
      el.loop = false;
      try { el.playsInline = true; el.setAttribute("playsinline", ""); el.setAttribute("webkit-playsinline", ""); } catch(_){}
      el.dataset.ambientSlot = slot;
      el.addEventListener("ended", ()=>{
        if(STREAM_NO_AMBIENT || muted) return;
        if(el !== ambientEl) return; // только активный слот
        if(ambientSpeechBusy()){
          ambientPendingRotate = true;
          return;
        }
        crossfadeAmbientTo(pickAmbientTrack(true));
      });
      return el;
    }
    function ensureAmbientPair(){
      if(!ambientEl) ambientEl = makeAmbientEl("A");
      if(!ambientElB) ambientElB = makeAmbientEl("B");
      return ambientEl;
    }
    function targetAmbientVol(){
      if(muted || STREAM_NO_AMBIENT) return 0;
      return ambientSpeechBusy() ? AMBIENT_DUCK_VOL : AMBIENT_VOL;
    }
    function loadAmbientTrack(src){
      ensureAmbientPair();
      ambientEl.loop = false;
      try {
        const cur = ambientEl.src || "";
        if(!cur.endsWith(src) && !cur.endsWith(encodeURI(src))){
          ambientEl.src = src;
        }
      } catch(_){ ambientEl.src = src; }
      ambientEl.volume = targetAmbientVol();
      return ambientEl;
    }
    function ensureAmbient(){
      if(STREAM_NO_AMBIENT) return null;
      ensureAmbientPair();
      if(!ambientEl.src){
        // First bed: busy/space-EDM so unmute is clearly audible on phone/stream
        loadAmbientTrack(pickAmbientTrack(false, true));
      }
      return ambientEl;
    }
    function crossfadeAmbientTo(nextSrc){
      if(STREAM_NO_AMBIENT || muted || !nextSrc) return;
      ensureAmbientPair();
      if(ambientXfadeTimer){
        clearInterval(ambientXfadeTimer);
        ambientXfadeTimer = null;
      }
      const from = ambientEl;
      const to = (from === ambientElB) ? ambientEl : ambientElB;
      try {
        to.pause();
      } catch(_){}
      to.loop = false;
      try { to.src = nextSrc; } catch(_){ to.src = nextSrc; }
      to.volume = 0;
      const p = to.play();
      if(p && p.catch) p.catch(()=>{});
      const startVol = targetAmbientVol();
      const steps = 28;
      const stepMs = Math.max(40, Math.floor(AMBIENT_XFADE_MS / steps));
      let i = 0;
      ambientXfadeTimer = setInterval(()=>{
        i++;
        const t = Math.min(1, i / steps);
        const tv = targetAmbientVol();
        try { from.volume = Math.max(0, startVol * (1 - t)); } catch(_){}
        try { to.volume = Math.max(0, tv * t); } catch(_){}
        if(t >= 1){
          clearInterval(ambientXfadeTimer);
          ambientXfadeTimer = null;
          try { from.pause(); } catch(_){}
          try { from.volume = 0; } catch(_){}
          ambientEl = to;
          ambientActiveSlot = to.dataset.ambientSlot || ambientActiveSlot;
          syncAmbientDuck();
        }
      }, stepMs);
    }
    function rotateAmbientSoon(){
      // AMBIENT_DYNAMIC_POOL: смена каждые ~75–165 с; не режем mid-speech
      if(STREAM_NO_AMBIENT || muted) return;
      const ms = AMBIENT_ROTATE_MIN_MS + Math.floor(Math.random() * AMBIENT_ROTATE_SPAN_MS);
      setTimeout(()=>{
        if(STREAM_NO_AMBIENT || muted) return;
        const a = ensureAmbient();
        if(!a){ rotateAmbientSoon(); return; }
        if(ambientSpeechBusy()){
          ambientPendingRotate = true;
        } else {
          ambientPendingRotate = false;
          crossfadeAmbientTo(pickAmbientTrack(true));
        }
        rotateAmbientSoon();
      }, ms);
    }
    function flushAmbientPending(){
      if(!ambientPendingRotate || STREAM_NO_AMBIENT || muted) return;
      if(ambientSpeechBusy()) return;
      ambientPendingRotate = false;
      crossfadeAmbientTo(pickAmbientTrack(true));
    }
    function syncAmbientDuck(){
      // TZ: мягкий duck при речи (пол ~0.15), фон слышен вместе с озвучкой; mute только по кнопке
      if(STREAM_NO_AMBIENT) return;
      ensureAmbientPair();
      const vol = targetAmbientVol();
      if(muted){
        try { ambientEl.pause(); } catch(_){}
        try { ambientElB.pause(); } catch(_){}
        ambientEl.volume = 0;
        ambientElB.volume = 0;
        return;
      }
      // во время кроссфейда громкости крутит таймер — только неактивный слот гасим
      if(!ambientXfadeTimer){
        ambientEl.volume = vol;
        try { if(ambientElB && ambientElB !== ambientEl) ambientElB.volume = 0; } catch(_){}
      }
      if(!ambientEl.paused){
        flushAmbientPending();
        return;
      }
      const p = ambientEl.play();
      if(p && p.catch) p.catch(()=>{
        // autoplay race: retry once after gesture/TTS unlock
        setTimeout(()=>{
          if(muted || STREAM_NO_AMBIENT) return;
          try {
            ambientEl.volume = targetAmbientVol();
            const p2 = ambientEl.play();
            if(p2 && p2.catch) p2.catch(()=>{});
          } catch(_){}
        }, 160);
      });
      flushAmbientPending();
    }
    function setAmbientPlaying(on){
      if(STREAM_NO_AMBIENT) return;
      const a = ensureAmbient();
      if(!a) return;
      if(on){
        syncAmbientDuck();
        const p = a.play();
        if(p && p.catch) p.catch(()=>{});
        if(!window.__ambientRotateStarted){
          window.__ambientRotateStarted = true;
          rotateAmbientSoon();
        }
      } else {
        try { a.pause(); } catch(_){}
        try { if(ambientElB) ambientElB.pause(); } catch(_){}
      }
    }
    // SFX отключены: любой chirp = наложение на речь/фон
    function chirp(/* kind */){
      if(speechBusy || engineBusy() || (speechQueue && speechQueue.length)) return;
      return;
    }
    function agentGender(agentOrKey){
      let blob = "";
      if(agentOrKey && typeof agentOrKey === "object"){
        blob = [agentOrKey.id, agentOrKey.name, agentOrKey.icon, agentOrKey.role].join(" ");
      } else {
        blob = String(agentOrKey || "");
      }
      const s = blob.toLowerCase();
      for(const key of FEMALE_KEYS){
        if(s.includes(key)) return "female";
      }
      return "male";
    }
    function racePitch(race, gender){
      // мягкий сдвиг — стандартные системные голоса, без «экзотики»
      const r = (race || "terran").toLowerCase();
      let base = 1.0;
      if(r === "zerg") base = 0.96;
      else if(r === "protoss") base = 1.03;
      if(gender === "female") return Math.min(1.22, base + 0.10);
      return Math.max(0.88, base - 0.05);
    }
    let speakTimer = null;
    let voicesReady = false;
    let _voiceCache = { male: null, female: null, any: null, stamp: 0 };
    function refreshVoices(){
      try {
        const list = window.speechSynthesis ? window.speechSynthesis.getVoices() : [];
        if(list && list.length){
          voicesReady = true;
          _voiceCache.stamp = Date.now();
        }
        return list || [];
      } catch(_){ return []; }
    }
    if(window.speechSynthesis){
      refreshVoices();
      window.speechSynthesis.addEventListener("voiceschanged", refreshVoices);
      // Только resume если Chrome завис в paused — без pause/resume на живой речи
      setInterval(()=>{
        try {
          if(muted || !window.speechSynthesis) return;
          if(window.speechSynthesis.paused && speechBusy){
            window.speechSynthesis.resume();
          }
        } catch(_){}
      }, 5000);
    }
    function isRuVoice(v){
      if(!v) return false;
      const lang = String(v.lang || "").toLowerCase();
      const name = String(v.name || "").toLowerCase();
      return lang.startsWith("ru") || /russian|русск|milena|irina|tatyana|yuri|pavel|nikolai|dmitri|elena|katya|oksana/.test(name);
    }
    function voiceLooksFemale(v){
      const name = String(v.name || "").toLowerCase();
      return /female|woman|girl|milena|irina|tatyana|tatiana|elena|katya|oksana|anna|maria|alena|женск/.test(name)
        || /\bf\b/.test(name);
    }
    function voiceLooksMale(v){
      const name = String(v.name || "").toLowerCase();
      return /male|man|boy|yuri|pavel|nikolai|dmitri|ivan|sergey|мужск/.test(name)
        || /\bm\b/.test(name);
    }
    // VOICE_POLICY_STANDARD_BROWSER_VOICES — системный speechSynthesis ru-RU (не Nova/экзотика)
    function pickVoice(gender){
      const raw = refreshVoices();
      const ru = raw.filter(isRuVoice);
      const all = ru.length ? ru : raw;
      const want = gender === "female" ? "female" : "male";
      if(_voiceCache[want] && _voiceCache.stamp && (Date.now() - _voiceCache.stamp) < 120000){
        const still = all.find(v => v.voiceURI === _voiceCache[want].voiceURI || v.name === _voiceCache[want].name);
        if(still) return still;
      }
      const score = (v)=>{
        let s = 0;
        try { if(v.localService) s += 50; } catch(_){}
        try { if(v.default) s += 35; } catch(_){}
        const n = String(v.name || "").toLowerCase();
        const uri = String(v.voiceURI || "").toLowerCase();
        // типичные OS/браузерные дефолты
        if(/google|microsoft|apple|samsung|chrome|android|desktop|native|standard|default/.test(n + " " + uri)) s += 18;
        if(isRuVoice(v)) s += 25;
        if(want === "female" && voiceLooksFemale(v)) s += 12;
        if(want === "male" && voiceLooksMale(v)) s += 12;
        if(want === "female" && voiceLooksMale(v)) s -= 10;
        if(want === "male" && voiceLooksFemale(v)) s -= 10;
        // штрафуем явный remote/exotic pack
        if(/nova|eleven|premium|neural|wavenet|studio|exotic/.test(n + " " + uri)) s -= 20;
        return s;
      };
      let pick = null, best = -1e9;
      for(const v of all){
        const sc = score(v);
        if(sc > best){ best = sc; pick = v; }
      }
      if(!pick) pick = all.find(isRuVoice) || all[0] || null;
      if(pick){ _voiceCache[want] = pick; _voiceCache.stamp = Date.now(); }
      return pick;
    }
    function makeUtterance(phrase, race, gender){
      const g = gender === "female" ? "female" : "male";
      const u = new SpeechSynthesisUtterance(phrase);
      u.lang = "ru-RU";
      u.rate = g === "female" ? 1.08 : 0.95;
      u.pitch = racePitch(race, g);
      u.volume = 1;
      const voice = pickVoice(g);
      if(voice) u.voice = voice;
      return u;
    }
    // Жёстко: одна реплика в эфире. Никакого cancel() перед speak — иначе onend
    // отпускает lock и следующий pump стартует поверх текущего голоса (баг Chrome).
    // denser ether: room for log+mat pairs; short gap between phrases
    const SPEECH_QUEUE_MAX = 28;
    const SPEECH_GAP_MS = 420;
    const SPEECH_CANCEL_COOLDOWN_MS = 220;
    let speechQueue = [];
    let speechBusy = false;
    let speechGapTimer = null;
    let speechEpoch = 0;
    let speechCancelUntil = 0;
    const NOVA_TTS_TIMEOUT_MS = 1500;
    const PREFER_BROWSER_TTS = true; // standard browser voices primary; Nova only optional fallback
    let novaAudio = null;
    function stopNovaAudio(){
      try {
        if(novaAudio){
          novaAudio.onended = null;
          novaAudio.onerror = null;
          novaAudio.pause();
          novaAudio.removeAttribute("src");
          try { novaAudio.load(); } catch(_){}
        }
      } catch(_){}
      novaAudio = null;
    }
    function engineBusy(){
      try {
        if(novaAudio && !novaAudio.paused && !novaAudio.ended) return true;
      } catch(_){}
      try {
        return !!(window.speechSynthesis && (window.speechSynthesis.speaking || window.speechSynthesis.pending));
      } catch(_){ return false; }
    }
    function clearSpeechQueue(){
      speechEpoch++;
      speechQueue = [];
      speechBusy = false;
      clearTimeout(speakTimer);
      clearTimeout(speechGapTimer);
      stopNovaAudio();
      try { if(window.speechSynthesis) window.speechSynthesis.cancel(); } catch(_){}
      speechCancelUntil = performance.now() + SPEECH_CANCEL_COOLDOWN_MS;
      syncAmbientDuck();
    }
    function waitEngineIdle(epoch, then, tries){
      if(epoch !== speechEpoch) return;
      if(muted){ speechBusy = false; syncAmbientDuck(); return; }
      if(engineBusy() || performance.now() < speechCancelUntil){
        if((tries|0) > 100){
          stopNovaAudio();
          try { window.speechSynthesis.cancel(); } catch(_){}
          speechCancelUntil = performance.now() + SPEECH_CANCEL_COOLDOWN_MS;
          clearTimeout(speechGapTimer);
          speechGapTimer = setTimeout(()=>waitEngineIdle(epoch, then, 0), SPEECH_CANCEL_COOLDOWN_MS);
          return;
        }
        clearTimeout(speechGapTimer);
        speechGapTimer = setTimeout(()=>waitEngineIdle(epoch, then, (tries|0)+1), 100);
        return;
      }
      then();
    }
    async function fetchNovaTts(phrase, voice){
      const ctrl = new AbortController();
      const timer = setTimeout(()=>ctrl.abort(), NOVA_TTS_TIMEOUT_MS);
      try {
        const res = await fetch("/api/tts", {
          method: "POST",
          headers: {"Content-Type": "application/json"},
          body: JSON.stringify({ text: phrase, voice: voice || "nova" }),
          signal: ctrl.signal,
        });
        if(!res.ok) throw new Error("tts http " + res.status);
        const data = await res.json();
        if(!data || !data.url) throw new Error("tts no url");
        return data;
      } finally {
        clearTimeout(timer);
      }
    }
    function playNovaUrl(url, epoch, onDone){
      stopNovaAudio();
      const a = new Audio(url);
      novaAudio = a;
      let settled = false;
      const finish = ()=>{
        if(epoch !== speechEpoch || settled) return;
        settled = true;
        clearTimeout(speakTimer);
        if(novaAudio === a) novaAudio = null;
        waitEngineIdle(epoch, ()=>{
          if(epoch !== speechEpoch) return;
          speechBusy = false;
          syncAmbientDuck();
          try { if(typeof onDone === "function") onDone(); } catch(_){}
          clearTimeout(speechGapTimer);
          speechGapTimer = setTimeout(pumpSpeechQueue, SPEECH_GAP_MS);
        }, 0);
      };
      a.onended = finish;
      a.onerror = finish;
      const guardMs = 20000;
      clearTimeout(speakTimer);
      speakTimer = setTimeout(finish, guardMs);
      const p = a.play();
      if(p && p.catch) p.catch(()=>finish());
    }
    function speakBrowserFallback(phrase, race, gender, epoch, onDone){
      if(!window.speechSynthesis){
        speechBusy = false;
        syncAmbientDuck();
        if(typeof onDone === "function") try { onDone(); } catch(_){}
        speechGapTimer = setTimeout(pumpSpeechQueue, 160);
        return;
      }
      if(!voicesReady) refreshVoices();
      try {
        const u = makeUtterance(phrase, race, gender);
        let settled = false;
        const finish = (fromGuard)=>{
          if(epoch !== speechEpoch) return;
          if(settled) return;
          if(fromGuard && engineBusy()){
            clearTimeout(speakTimer);
            speakTimer = setTimeout(()=>finish(true), 500);
            return;
          }
          settled = true;
          clearTimeout(speakTimer);
          waitEngineIdle(epoch, ()=>{
            if(epoch !== speechEpoch) return;
            speechBusy = false;
            syncAmbientDuck();
            try { if(typeof onDone === "function") onDone(); } catch(_){}
            clearTimeout(speechGapTimer);
            speechGapTimer = setTimeout(pumpSpeechQueue, SPEECH_GAP_MS);
          }, 0);
        };
        u.onend = ()=>finish(false);
        u.onerror = ()=>finish(false);
        const guardMs = Math.min(20000, 2500 + phrase.length * 160);
        clearTimeout(speakTimer);
        speakTimer = setTimeout(()=>finish(true), guardMs);
        window.speechSynthesis.speak(u);
      } catch(_){
        speechBusy = false;
        syncAmbientDuck();
        speechGapTimer = setTimeout(pumpSpeechQueue, 160);
      }
    }
    function pumpSpeechQueue(){
      if(muted){ speechBusy = false; speechQueue = []; stopNovaAudio(); syncAmbientDuck(); return; }
      if(speechBusy) return;
      if(engineBusy() || performance.now() < speechCancelUntil){
        clearTimeout(speechGapTimer);
        speechGapTimer = setTimeout(pumpSpeechQueue, 140);
        return;
      }
      if(!speechQueue.length){ speechBusy = false; syncAmbientDuck(); return; }
      const job = speechQueue.shift();
      const epoch = speechEpoch;
      speechBusy = true;
      syncAmbientDuck();
      if(PREFER_BROWSER_TTS){
        speakBrowserFallback(job.phrase, job.race, job.gender, epoch, null);
        return;
      }
      const voice = "nova";
      fetchNovaTts(job.phrase, voice).then((data)=>{
        if(epoch !== speechEpoch || muted){ speechBusy = false; syncAmbientDuck(); return; }
        playNovaUrl(data.url, epoch, null);
      }).catch(()=>{
        if(epoch !== speechEpoch || muted){ speechBusy = false; syncAmbientDuck(); return; }
        speakBrowserFallback(job.phrase, job.race, job.gender, epoch, null);
      });
    }
    function speak(text, race, opts){
      if(muted || !text) return;
      const phrase = String(text).trim();
      if(!phrase) return;
      opts = opts || {};
      const gender = opts.gender || agentGender(opts.agent) || "male";
      if(!voicesReady){ refreshVoices(); }

      if(opts.immediate){
        const needCancel = engineBusy() || speechBusy || (speechQueue && speechQueue.length);
        if(needCancel) clearSpeechQueue();
        else {
          speechEpoch++;
          speechQueue = [];
          clearTimeout(speakTimer);
          clearTimeout(speechGapTimer);
          stopNovaAudio();
        }
        const epoch = speechEpoch;
        const startImmediate = ()=>{
          if(epoch !== speechEpoch || muted) return;
          speechBusy = true;
          syncAmbientDuck();
          if(PREFER_BROWSER_TTS){
            speakBrowserFallback(phrase, race, gender, epoch, opts.onDone);
            return;
          }
          fetchNovaTts(phrase, "nova").then((data)=>{
            if(epoch !== speechEpoch || muted){ speechBusy = false; syncAmbientDuck(); return; }
            playNovaUrl(data.url, epoch, opts.onDone);
          }).catch(()=>{
            if(epoch !== speechEpoch || muted){ speechBusy = false; syncAmbientDuck(); return; }
            speakBrowserFallback(phrase, race, gender, epoch, opts.onDone);
          });
        };
        if(needCancel) setTimeout(startImmediate, SPEECH_CANCEL_COOLDOWN_MS);
        else startImmediate();
        return;
      }

      const last = speechQueue[speechQueue.length - 1];
      if(last && last.phrase === phrase) return;
      // prio: 3=log, 2=mat-after-log, 1=scatter/walk — never silently drop logs/mat-after-log
      const prio = (opts.prio|0) || (opts.kind === "mat" ? 2 : 3);
      if(speechQueue.length >= SPEECH_QUEUE_MAX){
        let dropIdx = -1;
        for(let i = 0; i < speechQueue.length; i++){
          if((speechQueue[i].prio|0) < prio){ dropIdx = i; break; }
        }
        if(dropIdx >= 0) speechQueue.splice(dropIdx, 1);
        else if(prio <= 1) return; // scatter/walk may wait
        else speechQueue.shift(); // make room for log / mat-after-log
      }
      speechQueue.push({ phrase, race, gender, prio });
      syncAmbientDuck();
      pumpSpeechQueue();
    }
    // Не повторять одну и ту же фразу подряд
    // Не повторять одну и ту же фразу подряд
    let _lastTalk = "";
    let _lastReply = "";
    let _lastStore = "";
    function pickFresh(list, last){
      if(!list || !list.length) return "";
      if(list.length === 1){
        const only = list[0];
        if(only && isMatPhrase(only)) rememberMat(only);
        return only;
      }
      let pool = freshPool(list, last, {stem:true});
      if(!pool.length){
        expireOldestRecent(Math.min(40, Math.max(10, (RECENT_MAT_WINDOW/4)|0)));
        pool = freshPool(list, last, {stem:true});
      }
      if(!pool.length) pool = freshPool(list, last, {stem:false});
      const src = pool.length ? pool : list.filter(p => p && p !== last);
      const use = src.length ? src : list;
      const s = pickPunchAware(use) || pick(use);
      if(s && isMatPhrase(s)) rememberMat(s);
      return s || "";
    }
    let ambientUnmuteGuardUntil = 0;
    muteBtn.addEventListener("click", ()=>{
      // stream=1 kiosk reload clicks twice — ignore remute for ~2.5s after unmute
      if(muted === false && STREAM_MODE && performance.now() < ambientUnmuteGuardUntil){
        updateMuteUI();
        setAmbientPlaying(true);
        syncAmbientDuck();
        return;
      }
      muted = !muted;
      if(!muted){
        ambientUnmuteGuardUntil = performance.now() + 2500;
        ensureAudio();
        refreshVoices();
        // Фон сразу (громко); unlock-речь в том же жесте — duck почти не глохнет
        setAmbientPlaying(true);
        syncAmbientDuck();
        setTimeout(()=>{ if(!muted) syncAmbientDuck(); }, 120);
        try {
          speak("Канал открыт. Флот на связи.", "terran", {
            immediate: true,
            gender: "male"
          });
        } catch(_){}
        setTimeout(()=>{ if(!muted) syncAmbientDuck(); }, 400);
      } else {
        clearSpeechQueue();
        setAmbientPlaying(false);
      }
      updateMuteUI();
    });
    updateMuteUI();

    function slotsFor(room, count){
      const b = ROOMS[room] || ROOMS["desk-c"];
      const n = Math.max(0, Math.floor(Number(count) || 0));
      if(!n) return [];
      // Keep feet, sprites, and labels inside the building frame. The larger
      // top inset leaves room for the building icon/name above the agents.
      const padX = Math.max(2.2, b.w * 0.14);
      const padTop = Math.max(5.5, b.h * 0.42);
      const padBot = Math.max(1.5, b.h * 0.10);
      const left = b.x + padX, right = b.x + b.w - padX;
      const top = b.y + padTop, bottom = b.y + b.h - padBot;
      const cols = Math.min(3, Math.max(1, Math.ceil(Math.sqrt(n))));
      const rows = Math.max(1, Math.ceil(n / cols));
      const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
      const out = [];
      for(let i=0;i<n;i++){
        const c = i % cols, r = Math.floor(i / cols);
        const x = left + ((right - left) * (c + 0.5) / cols);
        const y = top + ((bottom - top) * (r + 0.5) / rows);
        out.push({ x: clamp(x, left, right), y: clamp(y, top, bottom) });
      }
      return out;
    }
    function assignSpreadPositions(){
      const byRoom = {};
      state.agents.forEach(a=>{
        if(!a.room || a.room==="ops" || !ROOMS[a.room]) a.room = roomKeys[0];
        (byRoom[a.room] = byRoom[a.room] || []).push(a);
      });
      Object.keys(byRoom).forEach(room=>{
        const list = byRoom[room];
        const slots = slotsFor(room, list.length);
        list.forEach((a,i)=>{ a.x = slots[i].x; a.y = slots[i].y; });
      });
      if(typeof separateAgents === "function") separateAgents();
    }
    function recomputeRoomSlots(room){
      if(!room || !ROOMS[room]) return;
      const list = state.agents.filter(a=>a.room===room);
      const slots = slotsFor(room, Math.max(1, list.length));
      list.forEach((a,i)=>{
        const s = slots[Math.min(i, slots.length-1)];
        a.x = s.x; a.y = s.y;
      });
      if(typeof separateAgents === "function") separateAgents({ soft: true });
    }
    function slotForAgent(agent){
      const mates = state.agents.filter(a=>a.room===agent.room);
      let idx = mates.findIndex(a=>a.id===agent.id);
      if(idx < 0) idx = 0;
      const slots = slotsFor(agent.room, Math.max(1, mates.length));
      return slots[Math.min(idx, slots.length-1)] || { x:50, y:50 };
    }
    function roomOccupancy(){
      const o = {}; roomKeys.forEach(k=>o[k]=0);
      state.agents.forEach(a=>{ if(o[a.room]!=null) o[a.room]++; });
      return o;
    }
    function pickSpaciousRoom(exclude){
      const occ = roomOccupancy();
      const ranked = roomKeys.filter(k=>k!==exclude).sort((a,b)=>occ[a]-occ[b]);
      const best = ranked.filter(k=>occ[k] < 3);
      const pool = best.length ? best : ranked.slice(0, 3);
      return pool[Math.floor(Math.random()*pool.length)];
    }
    function renderFlow(){ flowBox.innerHTML = FLOW.map((n,i)=>`<span class="node ${i===activeFlow?"on":""}">${n}</span>`+(i<FLOW.length-1?'<span class="arrow">→</span>':'')).join(""); }
    function pushEvent(text, opts){
      opts = opts || {};
      const t = new Date().toLocaleTimeString("ru-RU",{hour12:false});
      if(feed){
        const el = document.createElement("div");
        el.className = "evt";
        el.innerHTML = `<time>${t}</time>${text}`;
        feed.prepend(el);
        while(feed.children.length > 24) feed.lastChild.remove();
      }
      const list = document.getElementById("phraseList");
      if(list){
        const raw = String(text || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
        let kind = opts.kind || "";
        if(!kind){
          kind = (typeof isMatPhrase === "function" && isMatPhrase(raw)) ? "mat"
            : (typeof isMatPhrase === "function" && /·/.test(raw) && isMatPhrase(raw.split("·").slice(1).join("·").trim())) ? "mat"
            : "log";
        }
        const line = document.createElement("div");
        line.className = "phrase-line " + kind;
        line.innerHTML = `<time>${t}</time>${text}`;
        // убрать плейсхолдер
        const ph = list.querySelector(".phrase-line.log");
        if(ph && list.children.length === 1 && /ждём фразы/.test(ph.textContent || "")) ph.remove();
        list.prepend(line);
        while(list.children.length > 16) list.lastChild.remove();
        list.scrollTop = 0;
      }
    }
    function renderMetrics(ok){ const cpu=18+Math.round(Math.random()*22), ram=41+Math.round(Math.random()*17), sess=3+Math.round(Math.random()*4), tok=12+Math.round(Math.random()*9); metrics.innerHTML=`<div class="metric"><span>Gateway</span><strong>${ok?"LIVE":"DEMO"}</strong><div class="bar"><i style="width:${ok?88:36}%"></i></div></div><div class="metric"><span>CPU</span><strong>${cpu}%</strong><div class="bar"><i style="width:${cpu}%"></i></div></div><div class="metric"><span>RAM</span><strong>${ram}%</strong><div class="bar"><i style="width:${ram}%"></i></div></div><div class="metric"><span>Сессии / токены</span><strong>${sess} · ${tok}k</strong><div class="bar"><i style="width:${30+sess*8}%"></i></div></div>`; }

    function agentElById(id){
      return floor.querySelector('.agent[data-id="'+CSS.escape(id)+'"]');
    }
    function drawLink(a, b, color, opts){
      if(!a || !b || !linksSvg) return;
      opts = opts || {};
      const x1 = a.x ?? 50, y1 = a.y ?? 50;
      const x2 = b.x ?? 50, y2 = b.y ?? 50;
      const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
      line.setAttribute("x1", x1); line.setAttribute("y1", y1);
      line.setAttribute("x2", x2); line.setAttribute("y2", y2);
      line.setAttribute("stroke", color || "var(--cyan)");
      line.style.stroke = color || "#7dd3fc";
      line.style.color = color || "#7dd3fc";
      line.style.strokeWidth = opts.faint ? "0.24" : "0.55";
      if(opts.faint) line.style.opacity = ".48";
      const dx = x2 - x1, dy = y2 - y1;
      const len = Math.max(8, Math.hypot(dx, dy));
      const life = opts.duration || 2400;
      line.style.strokeDasharray = String(len);
      line.style.strokeDashoffset = String(len);
      line.style.animationDuration = life + "ms";
      linksSvg.appendChild(line);
      setTimeout(()=> line.remove(), life + 80);
    }

    function startTalk(from, to){
      if(!from || !to) return;
      void startTalkAsync(from, to);
    }
    async function startTalkAsync(from, to){
      if(!from || !to) return;
      if(from._mode === "harvesting" || to._mode === "harvesting") return;
      if(from._talkPending || to._talkPending) return;
      from._talkPending = true; to._talkPending = true;
      let phrase, reply;
      try {
        [phrase, reply] = await Promise.all([
          pickLivePhraseAsync(from, "talk", _lastTalk),
          pickLivePhraseAsync(to, "reply", _lastReply)
        ]);
      } finally {
        from._talkPending = false; to._talkPending = false;
      }
      if(!phrase) phrase = pickLivePhrase(from, "talk", _lastTalk);
      if(!reply) reply = pickLivePhrase(to, "reply", _lastReply);
      _lastTalk = phrase; _lastReply = reply;
      const color = Math.random() < 0.5 ? "#7dd3fc" : "#a78bfa";
      const talkHoldMs = 5000;
      // не затираем живой task матом — иначе логи в баблах/ленте молчат
      from._savedTask = from.task;
      to._savedTask = to.task;
      from._speechLine = phrase;
      to._speechLine = reply;
      from._mode = "talking"; from._peer = to.name;
      to._mode = "talking"; to._peer = from.name;
      renderRoster();
      const elA = agentElById(from.id);
      const elB = agentElById(to.id);
      document.querySelectorAll(".agent.talk").forEach(n=>n.classList.remove("talk"));
      if(elA){
        elA.classList.add("talk");
        elA.classList.add("has-status");
      }
      if(elB){
        elB.classList.add("talk");
        elB.classList.add("has-status");
      }
      // Держим мат-фразу в баббле дольше, чем раньше (~2.5с)
      holdBubbleResult(from, phrase, talkHoldMs);
      holdBubbleResult(to, reply, talkHoldMs);
      if(elA) elA.classList.add("talk");
      if(elB) elB.classList.add("talk");
      drawLink(from, to, color);
      let gainMsg = "";
      if(Math.random() < 0.35){
        const amt = 8 + Math.floor(Math.random()*18);
        const dest = Math.random() < 0.5 ? from.room : to.room;
        gainMsg = " · " + awardResource("minerals", amt, dest, { nugget: true });
      }
      pushEvent(`<b>${from.name}</b> ⇄ <b>${to.name}</b> · ${phrase}`+gainMsg, {kind: (typeof isMatPhrase==="function" && isMatPhrase(phrase)) ? "mat" : "log"});
      // VOICE_POLICY_LOGS_ALWAYS_TTS — логи всегда в очередь (не gate по пустому эфиру)
      speak(phrase, from.race, {agent: from, prio: 3});
      speak(reply, to.race, {agent: to, prio: 3});
      // мат follow-up после лога — TTS всегда (очередь после лога)
      enqueueMatAfterLog(from, phrase, "talk");
      enqueueMatAfterLog(to, reply, "reply");
      setTimeout(()=>{
        elA && elA.classList.remove("talk");
        elB && elB.classList.remove("talk");
        if(from._mode === "talking") from._mode = null;
        if(to._mode === "talking") to._mode = null;
        from._peer = to._peer = null;
        from._speechLine = null;
        to._speechLine = null;
        // вернуть живой task, не подменять матом
        if(from._savedTask != null){ from.task = from._savedTask; from._savedTask = null; }
        else if(TASKS[from.room]) from.task = TASKS[from.room];
        if(to._savedTask != null){ to.task = to._savedTask; to._savedTask = null; }
        else if(TASKS[to.room]) to.task = TASKS[to.room];
        renderRoster();
        syncAgentBubble(from);
        syncAgentBubble(to);
      }, talkHoldMs);
    }

    function startStore(agent){
      if(!agent || !fxLayer) return;
      void startStoreAsync(agent);
    }
    async function startStoreAsync(agent){
      if(!agent || !fxLayer) return;
      if(agent._mode === "harvesting" || agent._mode === "walking") return;
      if(agent._storePending) return;
      agent._storePending = true;
      const destKey = Math.random() < 0.55 ? "studio" : "racks";
      const dest = roomCenter(destKey);
      const bname = buildingName(destKey);
      // studio archive → tech; racks armory → minerals or vespene
      let kind, amount;
      if(destKey === "studio"){
        kind = "tech";
        amount = 25 + Math.floor(Math.random()*30);
      } else if(Math.random() < 0.55){
        kind = "minerals";
        amount = 30 + Math.floor(Math.random()*35);
      } else {
        kind = "vespene";
        amount = 20 + Math.floor(Math.random()*25);
      }
      const pkt = document.createElement("div");
      pkt.className = "packet";
      pkt.style.left = (agent.x || 50) + "%";
      pkt.style.top = (agent.y || 50) + "%";
      pkt.style.background = agent.color || "#fbbf24";
      pkt.style.boxShadow = `0 0 8px ${agent.color || "#fbbf24"}, 0 0 16px rgba(251,191,36,.45)`;
      fxLayer.appendChild(pkt);
      requestAnimationFrame(()=>{
        requestAnimationFrame(()=>{
          pkt.style.left = dest.x + "%";
          pkt.style.top = dest.y + "%";
        });
      });
      const room = ROOMS[destKey];
      const flash = document.createElement("div");
      flash.className = "zone-flash";
      flash.style.left = room.x + "%";
      flash.style.top = room.y + "%";
      flash.style.width = room.w + "%";
      flash.style.height = room.h + "%";
      fxLayer.appendChild(flash);
      setTimeout(()=> flash.remove(), 1300);
      agent._mode = "storing";
      agent._storeDest = bname;
      agent.task = "пакет → " + bname;
      let storeLine = "";
      try {
        storeLine = await pickLivePhraseAsync(agent, "store", _lastStore);
      } finally {
        agent._storePending = false;
      }
      if(!storeLine) storeLine = pickLivePhrase(agent, "store", _lastStore);
      _lastStore = storeLine;
      agent._speechLine = storeLine;
      renderRoster();
      syncAgentBubble(agent);
      pushEvent(`<b>${agent.name}</b> → ${bname} · ${storeLine}`);
      // без chirp рядом с TTS
      setTimeout(()=>{
        holdBubbleResult(agent, storeLine, 4800);
        const elS = agentElById(agent.id);
        if(elS) elS.classList.add("talk");
        /* VOICE_POLICY_STORE_ALWAYS_TTS */ speak(storeLine, agent.race, {agent, prio: 3});
      }, 400);
      enqueueMatAfterLog(agent, storeLine, "store");
      setTimeout(()=>{
        pkt.classList.add("arrived");
        const gain = awardResource(kind, amount, destKey);
        const doneText = storeDoneLine(agent, bname, kind, amount);
        pushEvent(`📦 ${bname} · ${gain}`);
        appendDone(doneText, (agent.name||"") + (agent.role ? " · "+agent.role : ""));
        recordAgentResult(agent, doneText);
        agent._mode = null;
        agent._storeDest = null;
        agent._speechLine = null;
        if(TASKS[agent.room]) agent.task = TASKS[agent.room];
        renderRoster();
        const elDone = agentElById(agent.id);
        if(elDone) elDone.classList.remove("talk");
        holdBubbleResult(agent, (amount|0) + " " + (KIND_RU[kind]||kind) + " ✓", 3200);
        setTimeout(()=> pkt.remove(), 400);
      }, 1450);
    }

    function demoTalk(){
      if(LIVE_ACTIVITY) return; // real talk comes from live activity bridge, not invented chatter
      const busy = state.agents.filter(a=>a.status !== "idle" && a._mode !== "harvesting" && a._mode !== "walking");
      if(busy.length < 2) return;
      let from = pick(busy);
      let pool = busy.filter(a=>a.id !== from.id);
      const otherRoom = pool.filter(a=>a.room !== from.room);
      if(otherRoom.length) pool = otherRoom;
      const to = pick(pool);
      startTalk(from, to);

      // Keep the primary pair's TTS unchanged, but show the conversation
      // propagating through one or two nearby allies as visual relays.
      const relayPool = busy.filter(a=>a.id !== from.id && a.id !== to.id)
        .sort((a,b)=>Number(b.room === from.room || b.room === to.room) - Number(a.room === from.room || a.room === to.room));
      const relayColor = Math.random() < 0.5 ? "#38bdf8" : "#c4b5fd";
      relayPool.slice(0, Math.min(2, relayPool.length)).forEach((ally, i)=>{
        drawLink(i % 2 ? to : from, ally, relayColor, { faint: true, duration: 2100 });
      });
    }
    function demoStore(){
      if(LIVE_ACTIVITY) return; // no fake mineral packets in live mode
      const workers = state.agents.filter(a=>a.status === "working" && a._mode !== "harvesting" && a._mode !== "walking" && a._mode !== "talking" && a._mode !== "storing");
      if(!workers.length) return;
      startStore(pick(workers));
    }
    function scheduleTalk(){
      // не запускаем новый диалог, пока идёт речь — иначе звук накладывается
      if(!speechBusy && !(speechQueue && speechQueue.length) && !engineBusy()){
        demoTalk();
      }
      setTimeout(scheduleTalk, 7000 + Math.random()*4000);
    }
    function scheduleStore(){
      demoStore();
      setTimeout(scheduleStore, 8000 + Math.random()*2000);
    }

    function agentIconHtml(agent, idx){
      const race=(agent.race||"terran").toLowerCase();
      const src = mapIconSrc(agent) || agent.icon;
      if(src){
        return `<img class="sprite-icon" src="${src}" alt="${agent.name}" width="52" height="52" />`;
      }
      const hair = idx%2 ? "#0b1220" : "#3f2d1c";
      return `<div class="sprite ${race}" style="--color:${agent.color};--hair:${hair}"><div class="hair"></div><div class="head"></div><div class="body"></div><div class="leg l"></div><div class="leg r"></div></div>`;
    }
    // Per-icon upright correction (degrees). Prefer 0 — keep portraits upright.
    // Facing uses view swap (front/side/back), not atan2 rotate on bitmaps.
    const ICON_BASE_DEG = {
      "icons/adjutant.png": 0,
      "icons/artanis.png": 0,
      "icons/dark-templar.png": 0,
      "icons/dropship.png": 0,
      "icons/ghost.png": 0,
      "icons/high-templar.png": 0,
      "icons/horner.png": 0,
      "icons/hydralisk.png": 0,
      "icons/infestor.png": 0,
      "icons/karax.png": 0,
      "icons/lockwell.png": 0,
      "icons/medivac.png": 0,
      "icons/mengsk.png": 0,
      "icons/nova.png": 0,
      "icons/overlord.png": 0,
      "icons/queen.png": 0,
      "icons/raven.png": 0,
      "icons/raynor.png": 0,
      "icons/science-vessel.png": 0,
      "icons/selendis.png": 0,
      "icons/swann.png": 0,
      "icons/siege-tank.png": 0,
      "icons/tychus.png": 0,
      "icons/valerian.png": 0,
      "icons/zeratul.png": 0,
    };
    // Mechanical / flyer icons — idle L/R flip stays stable (no random glance).
    const VEHICLE_ICONS = new Set(["dropship","medivac","raven","science-vessel","overlord","siege-tank"]);
    // All agents use multi-view PNG (front / side / back) — never crude SVG views.
    // Convention: front = nose/face down (south), side = facing right (+ --face-x scaleX for left), back = facing away (north).
    // Keep upright: no rotate-by-atan2 yaw; side left uses CSS --face-x flip only.
    const DIRECTIONAL_ICONS = new Set(["adjutant","artanis","dark-templar","dropship","ghost","high-templar","horner","hydralisk","infestor","karax","lockwell","medivac","mengsk","nova","overlord","queen","raven","raynor","science-vessel","selendis","siege-tank","swann","tychus","valerian","zeratul"]);
    // Movement: turn (~TURN_MS or DIRECTIONAL_TURN_MS), then walk. Collision: AGENT_RADIUS.
    const AGENT_RADIUS = 3.6; // map-% separation radius (~28 agents without stacking)
    const TURN_MS = 160;
    const TANK_TURN_MS = 280; // siege-tank heritage name
    const DIRECTIONAL_TURN_MS = TANK_TURN_MS; // ~280ms turn before walk for ALL multi-view agents
    function baseDegForIcon(icon){
      if(!icon) return 0;
      const v = ICON_BASE_DEG[icon];
      return (v == null ? 0 : v);
    }
    function iconBaseName(icon){
      if(!icon) return null;
      const m = String(icon).match(/icons\/([^\/]+?)\.(?:png|svg)$/i);
      if(!m) return null;
      return m[1].replace(/-(side|back)$/i, "");
    }
    function isVehicleIcon(icon){
      const b = iconBaseName(icon);
      return !!(b && VEHICLE_ICONS.has(b));
    }
    function isDirectionalIcon(icon){
      const b = iconBaseName(icon);
      return !!(b && DIRECTIONAL_ICONS.has(b));
    }
    function directionalSrc(base, view, faceX){
      // front / side / back PNGs only — never SVG side/back.
      let file = "icons/" + base + ".png";
      if(view === "side") file = "icons/" + base + "-side.png";
      else if(view === "back") file = "icons/" + base + "-back.png";
      return file + "?v=dir1";
    }
    function mapIconSrc(agent){
      if(!agent || !agent.icon) return null;
      const basePath = agent.icon.split("?")[0];
      const base = iconBaseName(basePath);
      // All icon bases are multi-view PNG; never fall back to SVG side/back.
      if(base && DIRECTIONAL_ICONS.has(base)){
        const view = agent._view || "front";
        return directionalSrc(base, view, agent._faceX || 1);
      }
      // Unknown icon path: keep original PNG path only (no SVG views).
      return basePath.replace(/\.svg$/i, ".png") + "?v=scpng3";
    }
    function hashFaceX(id){
      const s = String(id || "");
      let h = 0;
      for(let i=0;i<s.length;i++) h = ((h<<5)-h) + s.charCodeAt(i) | 0;
      return (Math.abs(h) % 2 === 0) ? 1 : -1;
    }
    function hashAngle(id){
      const s = String(id || "");
      let h = 0;
      for(let i=0;i<s.length;i++) h = ((h<<5)-h) + s.charCodeAt(i) | 0;
      return (Math.abs(h) % 360) * Math.PI / 180;
    }
    function clampMap(v){ return Math.min(98, Math.max(2, v)); }
    function applyFacing(el, faceX){
      if(!el) return;
      const x = faceX < 0 ? -1 : 1;
      el.style.setProperty("--face-x", String(x));
    }
    function setAgentFacing(agent, el, dx, dy){
      if(!el || !agent) return;
      const adx = Math.abs(dx), ady = Math.abs(dy);
      let faceX = agent._faceX != null ? agent._faceX : 1;
      let view = agent._view || "front";
      if(isDirectionalIcon(agent.icon)){
        // All multi-view PNG units: pick front / side / back from travel vector.
        if(adx >= 0.12 || ady >= 0.12){
          if(adx >= ady){
            view = "side";
            faceX = dx < 0 ? -1 : 1;
          } else if(dy > 0){
            view = "front";
            faceX = 1;
          } else {
            view = "back";
            faceX = 1;
          }
        }
      } else {
        // Portraits / single-view sprites: upright + L/R mirror only.
        if(adx >= 0.15) faceX = dx < 0 ? -1 : 1;
        view = "front";
      }
      agent._faceX = faceX;
      agent._view = view;
      applyFacing(el, faceX);
      const img = el.querySelector(".sprite-icon");
      if(img){
        const src = mapIconSrc(agent);
        if(src && img.getAttribute("src") !== src) img.setAttribute("src", src);
      }
    }
    function applyAgentView(agent, el){
      if(!el || !agent) return;
      if(agent._faceX == null) agent._faceX = hashFaceX(agent.id);
      if(agent._view == null) agent._view = isDirectionalIcon(agent.icon) ? "front" : "front";
      applyFacing(el, agent._faceX);
      const img = el.querySelector(".sprite-icon");
      if(img){
        const src = mapIconSrc(agent);
        if(src && img.getAttribute("src") !== src) img.setAttribute("src", src);
      }
    }
    function setIdleFacing(el, agent, opts){
      if(!el || !agent) return;
      const reroll = !!(opts && opts.reroll);
      if(agent._faceX == null) agent._faceX = hashFaceX(agent.id);
      if(reroll && !isVehicleIcon(agent.icon) && Math.random() < 0.38){
        agent._faceX = -(agent._faceX || 1);
      }
      applyAgentView(agent, el);
    }
    function bindIdleFaceReroll(el, agent){
      const bob = el && el.querySelector(".unit-bob");
      if(!bob || bob.dataset.faceBound) return;
      bob.dataset.faceBound = "1";
      bob.addEventListener("animationiteration", ()=>{
        if(!el.classList.contains("idle") || el.classList.contains("walking") || el.classList.contains("turning")) return;
        if(isVehicleIcon(agent.icon)) return; // vehicles hold stable idle facing
        if(Math.random() < 0.3){
          agent._faceX = -(agent._faceX != null ? agent._faceX : 1);
          applyFacing(el, agent._faceX);
        }
      });
    }
    function separateAgents(opts){
      opts = opts || {};
      const soft = !!opts.soft;
      const R = AGENT_RADIUS;
      const list = (state.agents || []).filter(a=>a && a.x != null && a.y != null);
      for(let iter=0; iter<5; iter++){
        for(let i=0;i<list.length;i++){
          for(let j=i+1;j<list.length;j++){
            const a = list[i], b = list[j];
            if(soft){
              if(a._mode === "walking" || a._mode === "harvesting") continue;
              if(b._mode === "walking" || b._mode === "harvesting") continue;
            }
            let dx = b.x - a.x, dy = b.y - a.y;
            let dist = Math.hypot(dx, dy);
            const minD = 2 * R;
            if(dist >= minD) continue;
            if(dist < 0.05){ dx = 0.05; dy = 0; dist = 0.05; }
            const push = (minD - dist) / 2;
            const ux = dx / dist, uy = dy / dist;
            a.x = clampMap(a.x - ux * push);
            a.y = clampMap(a.y - uy * push);
            b.x = clampMap(b.x + ux * push);
            b.y = clampMap(b.y + uy * push);
          }
        }
      }
      list.forEach(a=>{
        if(a._mode === "walking" || a._mode === "harvesting") return;
        applyQuietPosition(a);
      });
    }
    function ringOffsetAround(cx, cy, agent, radius){
      const ang = hashAngle(agent && agent.id);
      const rad = radius != null ? radius : (2.0 + (Math.abs(hashFaceX(agent && agent.id)) % 3) * 0.55);
      return { x: clampMap(cx + Math.cos(ang) * rad), y: clampMap(cy + Math.sin(ang) * rad) };
    }
    function shortBubbleTask(t){
      const s = String(t || "");
      if(s.length <= 42) return s;
      return s.slice(0, 40) + "…";
    }
    function bubbleStatusText(agent){
      if(!agent) return "";
      if(agent._speechLine) return agent._speechLine;
      const sk = statusKey(agent);
      const label = statusLabel(agent);
      if(sk === "talking") return agent.task || ("на связи" + (agent._peer ? " · " + agent._peer : ""));
      if(sk === "harvesting"){
        const h = agent._harvest || {};
        const kind = KIND_RU[h.kind] || h.kind || "ресурс";
        if(h.phase === "mining") return label + " · " + kind;
        if(h.phase === "to_drop") return label + " · несёт " + kind;
        return label + " · " + shortBubbleTask(agent.task || ("к «" + (h.nodeKey||"источнику") + "»"));
      }
      if(sk === "walking"){
        const b = (typeof buildingName === "function") ? buildingName(agent.room) : (agent.room || "");
        return label + " · " + (b || shortBubbleTask(agent.task) || "маршрут");
      }
      if(sk === "storing") return label + " · " + (agent._storeDest || shortBubbleTask(agent.task) || "архив");
      if(sk === "idle") return shortBubbleTask(agent.task) || label;
      return label + (agent.task ? " · " + shortBubbleTask(agent.task) : "");
    }
    function syncAgentBubble(agent){
      if(!agent) return;
      const el = agentElById(agent.id);
      if(!el) return;
      const bub = el.querySelector(".bubble");
      if(!bub) return;
      if(bub.dataset.holdUntil && Number(bub.dataset.holdUntil) > Date.now()) return;
      const sk = statusKey(agent);
      const text = bubbleStatusText(agent);
      bub.textContent = text || "";
      const show = sk !== "idle" || !!(agent.task && String(agent.task).trim());
      el.classList.toggle("has-status", show && sk !== "idle");
      if(sk === "talking") el.classList.add("talk");
    }
    function holdBubbleResult(agent, text, ms){
      const el = agentElById(agent && agent.id);
      if(!el) return;
      const bub = el.querySelector(".bubble");
      if(!bub) return;
      bub.textContent = text;
      bub.classList.add("has-result");
      el.classList.add("has-status");
      bub.dataset.holdUntil = String(Date.now() + (ms || 2800));
      setTimeout(()=>{
        bub.classList.remove("has-result");
        delete bub.dataset.holdUntil;
        syncAgentBubble(agent);
      }, ms || 2800);
    }

    function syncAgentDom(agent, idx){
      if(!agent.id) agent.id = "a" + (idx ?? 0);
      const race=(agent.race||"terran").toLowerCase();
      let el = agentElById(agent.id);
      if(!el){
        el = document.createElement("div");
        el.className = "agent idle";
        el.dataset.id = agent.id;
        el.style.left = (agent.x||50) + "%";
        el.style.top = (agent.y||50) + "%";
        el.style.setProperty("--base-deg", baseDegForIcon(agent.icon) + "deg");
        el.innerHTML = `<div class="bubble"></div><div class="unit-face"><div class="unit-bob">${agentIconHtml(agent, idx||0)}</div></div><div class="tag">${agent.name}<span class="race">${race[0]}</span></div>`;
        el.onclick = ()=>{
          document.querySelectorAll(".agent").forEach(a=>a.classList.remove("talk"));
          el.classList.add("talk");
          el.classList.add("has-status");
          syncAgentBubble(agent);
          pushEvent(`<b>${agent.name}</b> <span style="color:var(--muted)">(${agent.role})</span> — ${agent.task}`);
        };
        floor.appendChild(el);
        setIdleFacing(el, agent);
        bindIdleFaceReroll(el, agent);
        syncAgentBubble(agent);
      } else {
        el.style.setProperty("--base-deg", baseDegForIcon(agent.icon) + "deg");
        const img = el.querySelector(".sprite-icon");
        const src = mapIconSrc(agent);
        if(img && src && img.getAttribute("src") !== src && !el.classList.contains("walking")){
          img.setAttribute("src", src);
        }
        const tag = el.querySelector(".tag");
        if(tag) tag.innerHTML = `${agent.name}<span class="race">${race[0]}</span>`;
        if(!el.classList.contains("walking") && !el.classList.contains("turning")){
          el.style.left = (agent.x||50) + "%";
          el.style.top = (agent.y||50) + "%";
          el.classList.add("idle");
          el.classList.remove("walking");
          if(!el.dataset.faced){
            setIdleFacing(el, agent);
            el.dataset.faced = "1";
          }
          bindIdleFaceReroll(el, agent);
        }
        syncAgentBubble(agent);
      }
      return el;
    }
    function applyQuietPosition(agent){
      const el = agentElById(agent.id);
      if(!el || el.classList.contains("walking")) return;
      el.style.left = (agent.x||50) + "%";
      el.style.top = (agent.y||50) + "%";
    }
    function moveAgentTo(agent, roomKey){
      if(!agent || !ROOMS[roomKey]) return;
      const oldRoom = agent.room;
      agent.room = roomKey;
      agent.task = TASKS[roomKey] || "на позиции";
      agent._mode = "walking";
      renderRoster();
      if(oldRoom && oldRoom !== roomKey) recomputeRoomSlots(oldRoom);
      recomputeRoomSlots(roomKey);
      const x = agent.x, y = agent.y;
      state.agents.forEach(a=>{
        if(a.id === agent.id) return;
        if(a.room === roomKey || a.room === oldRoom) applyQuietPosition(a);
      });
      let el = agentElById(agent.id);
      if(!el){
        syncAgentDom(agent);
        el = agentElById(agent.id);
        if(!el) return;
      }
      el.classList.remove("idle");
      el.classList.add("walking");
      el.classList.add("turning");
      const curLeft = parseFloat(el.style.left) || 50;
      const curTop = parseFloat(el.style.top) || 50;
      const dx = x - curLeft, dy = y - curTop;
      setAgentFacing(agent, el, dx, dy);
      syncAgentBubble(agent);
      const dist = Math.hypot(dx, dy);
      const ms = Math.min(2800, Math.max(1400, dist * 45));
      clearTimeout(agent._turnT);
      clearTimeout(agent._arriveT);
      const startMove = ()=>{
        el.classList.remove("turning");
        el.style.transitionDuration = ms + "ms";
        el.style.left = x + "%";
        el.style.top = y + "%";
        followAgentDuringWalk(agent, ms);
        agent._arriveT = setTimeout(()=>{
          if(agent.room === roomKey){
            recomputeRoomSlots(roomKey);
            const finalSlot = slotForAgent(agent);
            agent.x = finalSlot.x;
            agent.y = finalSlot.y;
            separateAgents({ soft: true });
            el.style.left = agent.x + "%";
            el.style.top = agent.y + "%";
          }
          el.classList.remove("walking");
          if(agent._mode === "walking") agent._mode = null;
          renderRoster();
          followAgent(agent);
          el.classList.add("idle");
          el.style.transitionDuration = "";
          setIdleFacing(el, agent, {reroll: true});
          el.dataset.faced = "1";
          bindIdleFaceReroll(el, agent);
          syncAgentBubble(agent);
        }, ms + 50);
      };
      agent._turnT = setTimeout(startMove, (isDirectionalIcon(agent.icon) ? DIRECTIONAL_TURN_MS : TURN_MS));
      return ms + (isDirectionalIcon(agent.icon) ? DIRECTIONAL_TURN_MS : TURN_MS);
    }
    function moveAgentToPoint(agent, x, y, opts){
      opts = opts || {};
      if(!agent) return 0;
      const oldRoom = agent.room;
      if(opts.room && ROOMS[opts.room]){
        agent.room = opts.room;
        if(oldRoom && oldRoom !== opts.room) recomputeRoomSlots(oldRoom);
        recomputeRoomSlots(opts.room);
      }
      agent.x = x;
      agent.y = y;
      if(opts.task) agent.task = opts.task;
      agent._mode = opts.mode || "walking";
      renderRoster();
      let el = agentElById(agent.id);
      if(!el){
        syncAgentDom(agent);
        el = agentElById(agent.id);
        if(!el) return 0;
      }
      el.classList.remove("idle");
      el.classList.add("walking");
      el.classList.add("turning");
      const curLeft = parseFloat(el.style.left) || 50;
      const curTop = parseFloat(el.style.top) || 50;
      const dx = x - curLeft, dy = y - curTop;
      setAgentFacing(agent, el, dx, dy);
      syncAgentBubble(agent);
      const dist = Math.hypot(dx, dy);
      const ms = Math.min(3000, Math.max(1200, dist * 42));
      clearTimeout(agent._turnT);
      clearTimeout(agent._arriveT);
      const startMove = ()=>{
        el.classList.remove("turning");
        el.style.transitionDuration = ms + "ms";
        el.style.left = x + "%";
        el.style.top = y + "%";
        followAgentDuringWalk(agent, ms);
        agent._arriveT = setTimeout(()=>{
          agent.x = x;
          agent.y = y;
          separateAgents({ soft: true });
          el.style.left = agent.x + "%";
          el.style.top = agent.y + "%";
          el.classList.remove("walking");
          el.style.transitionDuration = "";
          el.classList.add("idle");
          setIdleFacing(el, agent, {reroll: true});
          el.dataset.faced = "1";
          bindIdleFaceReroll(el, agent);
          followAgent(agent);
          syncAgentBubble(agent);
          if(typeof opts.onArrive === "function"){
            try { opts.onArrive(); } catch(err){ console.warn(err); }
          } else if(agent._mode === "walking" || agent._mode === (opts.mode||"walking")){
            agent._mode = null;
          }
          renderRoster();
          syncAgentBubble(agent);
        }, ms + 50);
      };
      agent._turnT = setTimeout(startMove, (isDirectionalIcon(agent.icon) ? DIRECTIONAL_TURN_MS : TURN_MS));
      return ms + (isDirectionalIcon(agent.icon) ? DIRECTIONAL_TURN_MS : TURN_MS);
    }
    function harvestDoneLine(agent, kind, amount, bname){
      const who = agent.name || "агент";
      const what = KIND_RU[kind] || kind;
      return who + " добыл " + (amount|0) + " " + what + " → " + bname;
    }
    function startHarvest(agent){
      if(!agent) return false;
      if(agent._mode === "harvesting" || agent._mode === "walking" || agent._mode === "talking" || agent._mode === "storing") return false;
      const elBusy = agentElById(agent.id);
      if(elBusy && elBusy.classList.contains("walking")) return false;
      const keys = Object.keys(RESOURCE_NODES);
      const nodeKey = pick(keys);
      const node = RESOURCE_NODES[nodeKey];
      if(!node) return false;
      const jitter = ()=> (Math.random() - 0.5) * 1.2;
      const gather = ringOffsetAround(node.x, node.y, agent, 2.4 + Math.random()*0.8);
      const sx = Math.max(2, Math.min(98, gather.x + jitter()));
      const sy = Math.max(2, Math.min(98, gather.y + jitter()));
      const mineTask = node.kind === "minerals" ? "добывает минералы"
        : node.kind === "vespene" ? "добывает веспен"
        : "собирает tech-кэш";
      agent._mode = "harvesting";
      agent._harvest = { nodeKey, kind: node.kind, drop: node.drop, phase: "to_source" };
      agent.task = "идёт к «" + node.label + "»";
      upsertPlan((agent.name||"агент") + " → добыча " + node.label, agent.name);
      pushEvent(`⛏ <b>${agent.name}</b> → ${node.label}`);
      moveAgentToPoint(agent, sx, sy, {
        task: agent.task,
        mode: "harvesting",
        onArrive: ()=>{
          if(!agent._harvest || agent._harvest.nodeKey !== nodeKey) return;
          agent._harvest.phase = "mining";
          agent.task = mineTask;
          agent._mode = "harvesting";
          renderRoster();
          syncAgentBubble(agent);
          // chirp убран — не накладываем SFX
          const mineMs = 1100 + Math.floor(Math.random()*900);
          clearTimeout(agent._mineT);
          agent._mineT = setTimeout(()=>{
            if(!agent._harvest || agent._harvest.nodeKey !== nodeKey) return;
            agent._harvest.phase = "to_drop";
            const dropC = roomCenter(node.drop);
            const dropP = ringOffsetAround(dropC.x, dropC.y, agent, 2.2);
            const dx = Math.max(3, Math.min(97, dropP.x + jitter()));
            const dy = Math.max(3, Math.min(97, dropP.y + jitter()));
            const bname = buildingName(node.drop);
            agent.task = "несёт " + (KIND_RU[node.kind]||node.kind) + " → " + bname;
            pushEvent(`📦 <b>${agent.name}</b> несёт ${KIND_RU[node.kind]||node.kind} → ${bname}`);
            moveAgentToPoint(agent, dx, dy, {
              room: node.drop,
              task: agent.task,
              mode: "harvesting",
              onArrive: ()=>{
                if(!agent._harvest || agent._harvest.nodeKey !== nodeKey) return;
                const amt = node.kind === "tech"
                  ? (18 + Math.floor(Math.random()*22))
                  : node.kind === "vespene"
                    ? (22 + Math.floor(Math.random()*28))
                    : (28 + Math.floor(Math.random()*36));
                const gain = awardResource(node.kind, amt, node.drop, { nugget: true });
                const doneText = harvestDoneLine(agent, node.kind, amt, bname);
                appendDone(doneText, (agent.name||"") + (agent.role ? " · "+agent.role : ""));
                recordAgentResult(agent, doneText);
                pushEvent(`✓ <b>${agent.name}</b> сдал груз · ${gain}`);
                // chirp убран — не накладываем SFX
                agent._harvest = null;
                agent._mode = null;
                if(TASKS[agent.room]) agent.task = TASKS[agent.room];
                recomputeRoomSlots(node.drop);
                const slot = slotForAgent(agent);
                agent.x = slot.x; agent.y = slot.y;
                applyQuietPosition(agent);
                separateAgents({ soft: true });
                holdBubbleResult(agent, (amt|0) + " " + (KIND_RU[node.kind]||node.kind) + " ✓", 2800);
                renderRoster();
              }
            });
          }, mineMs);
        }
      });
      return true;
    }
    function demoHarvest(){
      if(LIVE_ACTIVITY) return; // live mode: never invent harvest; show real lastResult/task instead
      // Only real busy agents mine — idle fleet must not invent "добыл минералы".
      const pool = state.agents.filter(a=>{
        if(!a) return false;
        if(a._mode === "harvesting" || a._mode === "walking" || a._mode === "talking" || a._mode === "storing") return false;
        const el = agentElById(a.id);
        if(el && el.classList.contains("walking")) return false;
        return a.status === "working" || a.status === "thinking";
      });
      if(!pool.length) return;
      startHarvest(pick(pool));
    }
    function scheduleHarvest(){
      demoHarvest();
      setTimeout(scheduleHarvest, 6500 + Math.random()*3500);
    }
    function statusKey(agent){
      if(agent._mode === "talking") return "talking";
      if(agent._mode === "storing") return "storing";
      if(agent._mode === "harvesting") return "harvesting";
      if(agent._mode === "walking") return "walking";
      return agent.status || "idle";
    }
    function statusLabel(agent){
      const k = statusKey(agent);
      return STATUS_LABEL[k] || k;
    }
    function activityText(agent){
      if(agent._mode === "talking" && agent._peer){
        return "на связи с " + agent._peer + " · «" + (agent.task || "обмен") + "»";
      }
      if(agent._mode === "storing"){
        return "складывает данные → " + (agent._storeDest || "archive") + " · " + (agent.task || "пакет");
      }
      if(agent._mode === "harvesting"){
        return agent.task || "добыча ресурсов";
      }
      if(agent._mode === "walking"){
        return "перемещается к " + (typeof buildingName === "function" ? buildingName(agent.room) : (agent.room||"")) + " · " + (agent.task || "маршрут");
      }
      if(LIVE_ACTIVITY && (agent.lastActivity || agent.lastResult) && (agent.status === "idle" || !agent._mode)){
        if(agent.status === "working" || agent.status === "thinking"){
          return agent.currentTask || agent.task || agent.lastActivity || "в работе";
        }
        const duty = agent.task || "на позиции";
        return duty + " · last: " + (agent.lastActivity || agent.lastResult);
      }
      if(agent.status === "idle"){
        return agent.task || "на позиции · ожидает приказ";
      }
      // working / thinking: prefer live task, else role-specific busy line
      if(agent.task && !Object.values(TASKS).includes(agent.task) && agent.task.length > 8){
        return agent.task;
      }
      if(LIVE_ACTIVITY && (agent.status === "working" || agent.status === "thinking")){
        return agent.currentTask || agent.task || agent.lastActivity || "в работе";
      }
      const pool = ROLE_BUSY[agent.role];
      if(pool && pool.length){
        if(agent._busyIdx == null) agent._busyIdx = Math.floor(Math.random()*pool.length);
        return pool[agent._busyIdx % pool.length] + (agent.task ? " · " + agent.task : "");
      }
      return agent.task || "выполняет задачу флота";
    }
    function whereText(agent){
      const b = (typeof buildingName === "function") ? buildingName(agent.room) : (agent.room || "");
      return b + (agent.room ? " · " + agent.room : "");
    }
    function renderRoster(){
      roster.innerHTML = "";
      state.agents.forEach((agent, idx)=>{
        const race=(agent.race||"terran").toLowerCase();
        const sk = statusKey(agent);
        const rowIcon=agent.icon?`<img class="row-icon" src="${agent.icon}" alt="" />`:`<span style="width:10px;height:10px;border-radius:99px;background:${agent.color}"></span>`;
        const row=document.createElement("div"); row.className="row";
        const lastRes = agent.lastResult ? `<div class="last-result" title="${escapeHtml(agent.lastResult)}">✓ ${escapeHtml(agent.lastResult)}</div>` : "";
        row.innerHTML=`${rowIcon}<div><div class="name">${agent.name}</div><div class="role">${agent.role} · ${race}</div><div class="duty">${activityText(agent)}</div><div class="where">${whereText(agent)}</div>${lastRes}</div><span class="pill ${sk}">${statusLabel(agent)}</span>`;
        roster.appendChild(row);
      });
    }
    function renderAgents(){
      assignSpreadPositions();
      const seen = new Set();
      state.agents.forEach((agent, idx)=>{
        if(!agent.id) agent.id = "a" + idx;
        seen.add(agent.id);
        syncAgentDom(agent, idx);
      });
      floor.querySelectorAll(".agent").forEach(el=>{
        if(!seen.has(el.dataset.id)) el.remove();
      });
      renderRoster();
    }
    function wander(){
      const busy=state.agents.filter(a=>a.status!=="idle" && a._mode!=="harvesting" && a._mode!=="talking" && a._mode!=="storing" && a._mode!=="walking");
      if(!busy.length) return;
      const agent=busy[Math.floor(Math.random()*busy.length)];
      const elW = agentElById(agent.id);
      if(elW && elW.classList.contains("walking")) return;
      const next=pickSpaciousRoom(agent.room);
      moveAgentTo(agent, next);
      renderRoster();
      pushEvent(`${agent.name} → ${buildingName(next)} · ${agent.task}`);
      activeFlow=(activeFlow+1)%FLOW.length; renderFlow();
      // VOICE_POLICY_WALK_MAT — on zone walk: bubble always, TTS if queue short (agent voice/gender)
      void (async ()=>{
        try {
          const ctx = agent.task || ("маршрут → " + buildingName(next));
          const line = await pickMatLocalAsync(agent, "talk", _lastTalk, ctx);
          if(!line) return;
          _lastTalk = line;
          holdBubbleResult(agent, line, 3800);
          const elM = agentElById(agent.id);
          if(elM){ elM.classList.add("talk"); setTimeout(()=>elM.classList.remove("talk"), 3800); }
          pushEvent(`<b>${agent.name}</b> · ${line}`, {kind:"mat"});
          // bubble always; TTS if queue short (не топить логи)
          if((speechQueue && speechQueue.length) < MAT_SCATTER_TTS_MAX_Q){
            /* VOICE_POLICY_WALK_MAT_TTS_IF_SHORT */ speak(line, agent.race, {agent, prio: 1, kind: "mat"});
          }
        } catch(_){}
      })();
      // LIVE: ambiance walk only — do not invent plan lines (real plans come from activity bridge)
      if(LIVE_ACTIVITY) return;
      if(Math.random() < 0.55){
        const planText = (agent.name || "агент") + " → " + buildingName(next) + " · " + (agent.task || "маршрут");
        upsertPlan(planText, agent.name);
      }
    }
    async function boot(){ try{ let res=await fetch("/api/agents",{cache:"no-store"}); if(!res.ok) res=await fetch("./agents.json",{cache:"no-store"}); if(res.ok){ const data=await res.json(); if(data.agents){ state=data; if(data.live) state.live=data.live; if(data.host) state.host=data.host; } applyModeLabelFromLive(data); } }catch(_){ }
      const healthUrl=window.OBSERVATORY?.healthUrl; let hostOk=false;
      if(healthUrl){ try{ const h=await fetch(healthUrl,{cache:"no-store"}); hostOk=h.ok; }catch(_){ hostOk=false; } }
      if(!document.getElementById("modeLabel").textContent || document.getElementById("modeLabel").textContent.indexOf("live") < 0){
        if(hostOk) document.getElementById("modeLabel").textContent="gateway /health live";
      }
      await loadResources();
      await loadStatus();
      assignSpreadPositions(); renderBuildings(); renderResourceNodes(); updateResourceUI(); renderAgents(); renderFlow(); renderMetrics(hostOk); renderStatusUI(); pushEvent("флот на связи · Korhal Command · карта Korhal · источники ресурсов на карте"); setInterval(wander,4200); setInterval(()=>separateAgents({soft:true}), 2200); setInterval(()=>{ state.agents.forEach(a=>syncAgentBubble(a)); }, 4000); setInterval(()=>renderMetrics(hostOk),5000); setInterval(renderStatusUI, 30000);
      setTimeout(scheduleTalk, 2800);
      setTimeout(scheduleMatScatter, 5500);
      setTimeout(scheduleHarvest, 3800);
      setInterval(()=>{
        state.agents.forEach(a=>{
          if(a.status === "working" || a.status === "thinking"){
            const pool = ROLE_BUSY[a.role];
            if(pool && pool.length){
              a._busyIdx = ((a._busyIdx||0) + 1) % pool.length;
            }
          }
        });
        renderRoster();
      }, 9000);
      setTimeout(scheduleStore, 5200);
      setTimeout(scheduleZergRush, 12000); // ZERG_RUSH: первый пробег ~12с, далее 40–95с
      setInterval(pollAgents, 8000);
      // Seed live-event dedupe from current roster so historical lastResult does not TTS-spam on load
      (state.agents||[]).forEach(a=>{ if(a.activityEventId) _seenLiveEvents.add(a.activityEventId); });
      _liveActivityBooted = true;
      if(LIVE_ACTIVITY){
        pushEvent("LIVE · реальные действия агентов · демо-добыча выключена");
      }
      ingestStatusPhrases();
      setInterval(loadStatus, 28000);
      setInterval(ingestStatusPhrases, 12000);
      updateModeLabelCount();
      startTankCamera();
    }
    function applyModeLabelFromLive(data){
      const el = document.getElementById("modeLabel");
      if(!el) return;
      const live = (data && data.live) || state.live || (data && data.host && data.host.liveStatus) || state.host?.liveStatus;
      const n = ((data && data.agents) || state.agents || []).length;
      const hostName = (data && data.host && data.host.name) || state.host?.name || "Korhal";
      if(live && live.source && live.source !== "unavailable"){
        const w = live.workingCount|0, t = live.thinkingCount|0, idle = live.idleCount|0;
        const busyBits = [];
        if(w) busyBits.push(w + " working");
        if(t) busyBits.push(t + " thinking");
        const busyTxt = busyBits.length ? busyBits.join(" · ") : "все idle";
        el.textContent = (LIVE_ACTIVITY ? "LIVE activity · " : "live · ") + "gateway /health · " + busyTxt + " · " + n + " агентов";
      } else if(live && live.source === "unavailable"){
        el.textContent = "live offline · " + hostName + " · " + n + " агентов";
      } else {
        el.textContent = "agents.json · " + hostName + " · " + n + " агентов";
      }
    }
    function updateModeLabelCount(){
      applyModeLabelFromLive({ agents: state.agents, host: state.host, live: state.live });
    }
    function applyLiveActivityEvents(agents){
      if(!LIVE_ACTIVITY || !agents || !agents.length) return;
      agents.forEach(agent=>{
        const eid = agent.activityEventId;
        if(!eid || _seenLiveEvents.has(eid)) return;
        _seenLiveEvents.add(eid);
        // Cap dedupe set
        if(_seenLiveEvents.size > 400){
          const arr = Array.from(_seenLiveEvents);
          arr.slice(0, 120).forEach(x=>_seenLiveEvents.delete(x));
        }
        const text = agent.lastResult || agent.lastActivity || agent.currentTask;
        if(!text) return;
        const who = (agent.name||"") + (agent.role ? " · "+agent.role : "");
        // Seed seen set on first boot without flooding TTS for historical events
        if(!_liveActivityBooted){
          return;
        }
        // UI status only here — TTS once below (appendDone/upsertPlan skipSpeak)
        appendDone(String(text), who, {skipSpeak: true});
        if(agent.status === "working" || agent.status === "thinking"){
          upsertPlan((agent.name||"агент") + " · " + String(text), agent.name, {skipSpeak: true});
        }
        pushEvent("⚡ <b>"+escapeHtml(agent.name||"?")+"</b> · "+escapeHtml(String(text)), {kind:"log"});
        // VOICE_POLICY_LOGS_ALWAYS_TTS — real activity always spoken (once, short bark)
        holdBubbleResult(agent, String(text), 5200);
        const bark = (typeof toMilitaryBark === "function"
          ? (toMilitaryBark(String(text), "store") || "")
          : "") || (typeof normalizeLivePhrase === "function" ? normalizeLivePhrase(String(text)) : "") || String(text);
        speak(bark, agent.race, {agent, prio: 3});
        enqueueMatAfterLog(agent, bark, "store");
        recordAgentResult(agent, String(text));
        syncAgentBubble(agent);
      });
    }
    let _liveActivityBooted = false;
    function mergeAgentsFromServer(data){
      if(!data || !Array.isArray(data.agents)) return { added:0, removed:0 };
      if(data.host) state.host = data.host;
      if(data.live) state.live = data.live;
      const incoming = data.agents;
      const byId = new Map(state.agents.map(a=>[a.id, a]));
      const nextIds = new Set(incoming.map(a=>a.id));
      let added = 0, removed = 0, statusChanged = 0;
      // remove gone
      state.agents = state.agents.filter(a=>{
        if(nextIds.has(a.id)) return true;
        removed++;
        const el = agentElById(a.id);
        if(el) el.remove();
        return false;
      });
      // upsert
      const merged = [];
      incoming.forEach(src=>{
        const prev = byId.get(src.id);
        if(prev){
          // keep runtime fields
          const keep = {
            x: prev.x, y: prev.y, _mode: prev._mode, _peer: prev._peer,
            _storeDest: prev._storeDest, _busyIdx: prev._busyIdx,
            _harvest: prev._harvest, _talkPending: prev._talkPending,
            _storePending: prev._storePending,
            // Prefer server lastResult/activity when present (real bridge); else keep local
            lastResult: src.lastResult || prev.lastResult,
            lastResultAt: src.lastSeenAt || prev.lastResultAt,
            lastActivity: src.lastActivity || prev.lastActivity,
            activityEventId: src.activityEventId || prev.activityEventId,
            lastSeenAt: src.lastSeenAt || prev.lastSeenAt,
            isBusy: (src.isBusy != null) ? src.isBusy : prev.isBusy
          };
          const roomChanged = prev.room !== src.room;
          if(prev.status !== src.status) statusChanged++;
          const prevEvent = prev.activityEventId;
          Object.assign(prev, src, keep);
          // Runtime mode fields must win over server nulls
          if(keep._mode) prev._mode = keep._mode;
          if(roomChanged && !keep._mode){
            // allow room update from sync
            prev.room = src.room;
          }
          merged.push(prev);
        } else {
          merged.push(Object.assign({}, src));
          added++;
          pushEvent("новый бот на карте · <b>"+escapeHtml(src.name||src.id)+"</b> · "+escapeHtml(src.role||""));
        }
      });
      state.agents = merged;
      if(added || removed){
        assignSpreadPositions();
        renderAgents();
        updateModeLabelCount();
      } else if(statusChanged){
        state.agents.forEach(a=>syncAgentDom(a));
        renderRoster();
        updateModeLabelCount();
      } else {
        updateModeLabelCount();
      }
      applyLiveActivityEvents(state.agents);
      return { added, removed, statusChanged };
    }
    async function pollAgents(){
      try {
        let res = await fetch("/api/agents", { cache: "no-store" });
        if(!res.ok) res = await fetch("./agents.json", { cache: "no-store" });
        if(!res.ok) return;
        const data = await res.json();
        mergeAgentsFromServer(data);
      } catch(_){}
    }
    async function loadAppVersion(){
      const el = document.getElementById("appVersion");
      if(!el) return;
      try {
        const r = await fetch("/version.json", { cache: "no-store" });
        if(!r.ok) return;
        const j = await r.json();
        const v = j.version || j.label;
        if(v) el.innerHTML = "build <b>" + String(v).replace(/[<>]/g,"") + "</b>";
      } catch(_){}
    }

    function tickClock(){
      const now = new Date();
      const tz = "Europe/Moscow";
      const dateEl = document.getElementById("clockDate");
      const timeEl = document.getElementById("clock");
      if(dateEl){
        dateEl.textContent = now.toLocaleDateString("ru-RU", {
          weekday: "short", day: "2-digit", month: "long", year: "numeric", timeZone: tz
        });
      }
      if(timeEl){
        timeEl.textContent = now.toLocaleTimeString("ru-RU", {
          hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false, timeZone: tz
        });
      }
    }
    tickClock();
    loadAppVersion();
    setInterval(tickClock, 1000);
    boot();
  