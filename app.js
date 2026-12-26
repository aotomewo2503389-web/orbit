import {SAMPLE, COURSES, COURSES_BY_PROGRAM_LEVEL, UNIVERSITY_LOGOS, LANDING_COURSES, DIFFS, DIFF_N, DEFAULT_PREFS} from "./app/orbit-data.js";
import {createOnboarding} from "./app/onboarding.js";
import {createPracticeModule} from "./app/practice.js";

const NOTE_BANK_COURSES = new Set(["MTH213","PHY211","GST211","PHY111"]);
const LS_KEY = "orbit-cu-v2";
let state = {onboard:null, courses:{}};
const banks = {}; const realBank = {};
let saveTimer = null, saveChain = Promise.resolve();
let authed = false, uid = null, authUser = null, entering = null, pendingAuthError = "";
let roomNS = null;
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
const $ = id => document.getElementById(id);
function esc(s){ return String(s == null ? "" : s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
function cs(code){ state.courses[code] = state.courses[code] || {attempts:{}, tags:{}, sessions:0, prefs:{}}; return state.courses[code]; }
function prefsFor(code){ return Object.assign({}, DEFAULT_PREFS, cs(code).prefs); }
function bankFor(code){ return banks[code] && banks[code].length ? banks[code] : SAMPLE; }
function myName(){ return (state.onboard && state.onboard.name) || "You"; }
function courseMark(course, extraClass = ""){
  const code = String(course.code || course.name || "ORBIT").replace(/[^A-Z0-9]/gi, "").slice(0, 4).toUpperCase();
  const icon = String(course.icon || "general");
  const paths = {
    maths:`<circle cx="16" cy="16" r="11"/><path d="M10 11h12M13 8v16M19 8v16"/>`,
    physics:`<ellipse cx="16" cy="16" rx="13" ry="5"/><ellipse cx="16" cy="16" rx="5" ry="13"/><circle cx="16" cy="16" r="2"/>`,
    computing:`<rect x="5" y="7" width="22" height="15" rx="3"/><path d="M10 27h12M16 22v5M10 12l3 3-3 3M17 18h5"/>`,
    engineering:`<path d="M8 25V13l8-5 8 5v12M12 25v-8h8v8M16 8V4M13 4h6"/>`,
    chemistry:`<path d="M13 6h6M14 6v7l-6 10a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3l-6-10V6"/><path d="M11 20h10"/>`,
    biology:`<path d="M16 28V12M16 12c-5 0-8-3-8-7 5 0 8 3 8 7Zm0 5c5 0 8-3 8-7-5 0-8 3-8 7Zm0 5c-4 0-7-2-7-6-5 1-7 5-5 9 2 3 6 4 12 3Z"/>`,
    general:`<circle cx="16" cy="16" r="11"/><path d="M16 9v14M9 16h14"/><circle cx="16" cy="16" r="4"/>`
  };
  return `<span class="course-mark ${esc(extraClass)}" aria-hidden="true"><svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round">${paths[icon] || paths.general}</svg></span>`;
}
const PROFILE_EQUIPMENT = [
  {id:"hint-potion", name:"Hint Potion", description:"A hint-themed loadout cosmetic"},
  {id:"study-compass", name:"Study Compass", description:"A suggestion-themed loadout cosmetic"},
  {id:"focus-lens", name:"Focus Lens", description:"A focus-themed loadout cosmetic"}
];
const PROFILE_RANKS = [
  {name:"Recruit", matches:0},
  {name:"Cadet", matches:3},
  {name:"Specialist", matches:8},
  {name:"Sergeant", matches:15},
  {name:"Captain", matches:25},
  {name:"Elite", matches:50}
];
function ensureProfile(){
  if(!state.profile || typeof state.profile !== "object") state.profile = {};
  const profile = state.profile;
  if(!profile.challengeResults || typeof profile.challengeResults !== "object" || Array.isArray(profile.challengeResults)) profile.challengeResults = {};
  if(!PROFILE_EQUIPMENT.some(item => item.id === profile.equipped)) profile.equipped = PROFILE_EQUIPMENT[0].id;
  if(!Number.isSafeInteger(profile.avatarSeed)){
    let seed = 2166136261;
    for(const char of String(uid || myName())) seed = Math.imul(seed ^ char.charCodeAt(0), 16777619);
    profile.avatarSeed = seed >>> 0;
  }
  return profile;
}
function challengeProfileStats(results = ensureProfile().challengeResults){
  const isSnapshot = results && results.snapshot === true;
  const values = isSnapshot ? [] : Object.values(results).filter(value => ["win","loss","draw"].includes(value));
  const count = key => isSnapshot && Number.isSafeInteger(results[key]) ? Math.max(0, Math.min(1000000, results[key])) : 0;
  const wins = isSnapshot ? count("wins") : values.filter(value => value === "win").length;
  const losses = isSnapshot ? count("losses") : values.filter(value => value === "loss").length;
  const draws = isSnapshot ? count("draws") : values.filter(value => value === "draw").length;
  const matches = isSnapshot ? wins + losses + draws : values.length;
  const decisive = wins + losses;
  const winRate = decisive ? wins / decisive * 100 : null;
  const plaidScore = Math.round((winRate || 0) * .8 + Math.min(wins / 100, 1) * 20);
  const rankIndex = PROFILE_RANKS.reduce((rank, item, index) => matches >= item.matches ? index : rank, 0);
  const rank = PROFILE_RANKS[rankIndex];
  const nextRank = PROFILE_RANKS[rankIndex + 1] || null;
  const progress = nextRank ? (matches - rank.matches) / (nextRank.matches - rank.matches) * 100 : 100;
  return {wins, losses, draws, matches, winRate, plaidScore, rank, nextRank, progress};
}

/* ===================== Supabase: auth + data ===================== */
const SUPABASE_URL = "https://mwipfbehdmeeainlumgx.supabase.co";
const SUPABASE_KEY = "sb_publishable_EWfrcpXNVJoOoozI2bIP1A_A6dJfjMK"; // publishable key: safe in the browser, row-level security protects the data
(function(){
  try{
    const q = new URLSearchParams(location.search), h = new URLSearchParams(location.hash.replace(/^#/, ""));
    pendingAuthError = q.get("error_description") || h.get("error_description") || "";
  }catch(e){}
})();
let sb = null;
try{
  if(window.supabase) sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {auth:{persistSession:true, autoRefreshToken:true, detectSessionInUrl:true, flowType:"pkce"}});
}catch(e){ console.warn("Orbit: Supabase didn’t start", e); }
if(sb) roomNS = {join:joinSupabaseRoom};

const lsKey = () => LS_KEY + ":" + uid;   // local cache is per account, so shared devices don’t mix progress
function loadLocal(){
  try{
    const raw = localStorage.getItem(lsKey());
    if(raw){ const p = JSON.parse(raw); if(p && typeof p === "object") state = Object.assign({onboard:null, courses:{}}, p); }
  }catch(e){}
}
function save(){
  if(!uid) return;
  try{ localStorage.setItem(lsKey(), JSON.stringify(state)); }catch(e){}
  clearTimeout(saveTimer); saveTimer = setTimeout(pushRemote, 600);
}
function pushRemote(){
  saveTimer = null;
  if(!sb || !uid) return saveChain;
  const owner = uid, body = JSON.parse(JSON.stringify(state));
  saveChain = saveChain.then(async () => {
    if(owner !== uid) return;
    const {error} = await sb.from("progress").upsert({user_id:owner, data:body, updated_at:new Date().toISOString()}, {onConflict:"user_id"});
    if(error) console.warn("Orbit: couldn’t save progress", error);
  }).catch(() => {});
  return saveChain;
}
function flushSave(){ if(saveTimer){ clearTimeout(saveTimer); return pushRemote(); } return saveChain; }
document.addEventListener("visibilitychange", () => { if(document.visibilityState === "hidden" && saveTimer) flushSave(); });

async function loadProgress(){
  const owner = uid;
  const {data, error} = await sb.from("progress").select("data").eq("user_id", owner).maybeSingle();
  if(error) throw error;
  if(owner !== uid) return;
  state = {onboard:null, courses:{}};
  loadLocal();
  if(data && data.data && typeof data.data === "object"){
    state = Object.assign({onboard:null, courses:{}}, data.data);
    try{ localStorage.setItem(lsKey(), JSON.stringify(state)); }catch(e){}
  } else if(state.onboard || Object.keys(state.courses || {}).length){ save(); }
  if(!state.courses || typeof state.courses !== "object") state.courses = {};
}
async function loadBanks(){
  Object.keys(banks).forEach(k => delete banks[k]); Object.keys(realBank).forEach(k => delete realBank[k]);
  const size = 1000; let from = 0;
  const loadedIds = new Set();
  const addQuestion = (q, pastQuestion = true) => {
    if(!q || !q.id || !q.prompt || !Array.isArray(q.options) || q.options.length < 2 || !q.options.some(o => o && o.ok)) return;
    q.topic = q.topic || "General"; q.explain = q.explain || "";
    const code = String(q.course || "").toUpperCase();
    if(!code || loadedIds.has(String(q.id))) return;
    // Ignore legacy rows and cached copies of the previous PHY211 bank.
    if(code === "PHY211") {
      if(!String(q.id).startsWith("PHY211-CURRENT-")) return;
      pastQuestion = false;
      q.source = "current_notes";
    }
    q.pastQuestion = pastQuestion;
    loadedIds.add(String(q.id));
    (banks[code] = banks[code] || []).push(q);
    if(pastQuestion) realBank[code] = true;
  };
  try{
    for(;;){
      const {data, error} = await sb.from("questions").select("id,course,topic,prompt,d,options,explain").order("id").range(from, from + size - 1);
      if(error) throw error;
      (data || []).forEach(q => addQuestion(q, String(q.course || "").toUpperCase() !== "MTH213"));
      if(!data || data.length < size) break;
      from += size;
    }
  }catch(e){ console.warn("Orbit: couldn’t load questions, using the sample set", e); }
  for(const code of NOTE_BANK_COURSES){
    try{
      const response = await fetch(`questions/${code.toLowerCase()}.json`);
      if(!response.ok) throw new Error(`Question bank request failed (${response.status})`);
      const localQuestions = await response.json();
      if(!Array.isArray(localQuestions)) throw new Error(`${code} question bank must be a JSON array`);
      localQuestions.forEach(q => addQuestion(q, q?.source === "past"));
    }catch(e){ console.warn(`Orbit: couldn’t load the bundled ${code} question bank`, e); }
  }
}
async function connectRoom(){   // Prefer the embedded room when available; Supabase Realtime is the web fallback.
  if(!window.claude || typeof window.claude.use !== "function") return;
  try{ roomNS = await window.claude.use("room"); if(current === "v-duel") renderDuel(); }catch(e){}
}

/* ===================== Router ===================== */
let current = "v-boot", activeCourse = null;
let landingStartUnlocked = false;
const heroStartObserver = new IntersectionObserver(entries => {
  if(entries.some(entry => entry.isIntersecting)){
    landingStartUnlocked = true;
    if(current === "v-landing") $("navStart").hidden = false;
    heroStartObserver.disconnect();
  }
}, {threshold:.15});
heroStartObserver.observe($("heroStart"));
const PUBLIC_VIEWS = ["v-landing", "v-signin", "v-boot", "v-profile"];
const viewHistory = [];
function go(id, opts = {}){
  // Signed-in users can never be sent to the landing or sign-in pages; signed-out users can never reach the app.
  if(authed && (id === "v-landing" || id === "v-signin")) id = hasCompletedOnboarding() ? "v-system" : "v-onboard";
  if(authed && !hasCompletedOnboarding() && id !== "v-onboard" && id !== "v-boot" && id !== "v-profile") id = "v-onboard";
  if(!authed && !PUBLIC_VIEWS.includes(id)) id = "v-signin";
  if(id !== current && !opts.fromHistory && !opts.replaceHistory && current !== "v-boot") viewHistory.push(current);
  const swap = () => {
    document.querySelectorAll(".view").forEach(v => {
      v.hidden = v.id !== id;
      v.classList.remove("view-enter");
    });
    const activeView = $(id);
    if(activeView && !reduce){
      activeView.classList.add("view-enter");
      const enteringContent = activeView.querySelector(":scope > .app-wrap, :scope > .hero");
      if(enteringContent) enteringContent.addEventListener("animationend", () => activeView.classList.remove("view-enter"), {once:true});
    }
    current = id;
    document.body.classList.toggle("in-app", id !== "v-landing");
    $("navStart").hidden = id !== "v-landing";
    $("navOut").hidden = !authed;
    $("navProfile").hidden = !authed || !hasCompletedOnboarding() || id === "v-practice" || id === "v-duel";
    $("navBack").hidden = !viewHistory.length || id === "v-boot";
    if(id === "v-signin") renderSignin();
    window.scrollTo(0, 0);
    if(id === "v-onboard") renderOnboard();
    if(id === "v-system") renderGrid();
    if(id === "v-course") renderCoursePage(activeCourse);
    if(id === "v-dash") renderDash();
    if(id === "v-duel") renderDuel();
  };
  if(id !== "v-practice") stopTimer();
  if(!opts.instant && document.startViewTransition && !reduce) document.startViewTransition(swap); else swap();
}
function startFlow(){ go(authed ? (hasCompletedOnboarding() ? "v-system" : "v-onboard") : "v-signin"); }
document.querySelectorAll("[data-start]").forEach(b => b.addEventListener("click", e => { e.preventDefault(); startFlow(); }));
$("navStart").addEventListener("click", startFlow);
$("navProfile").addEventListener("click", () => renderProfile());
$("navBack").addEventListener("click", () => {
  appBack();
});
$("logoHome").addEventListener("click", e => { e.preventDefault(); leaveDuel(); go("v-landing"); });
function setTheme(theme, persist = true){
  const selected = theme === "dark" ? "dark" : "light";
  document.documentElement.dataset.theme = selected;
  const toggle = $("navTheme"), dark = selected === "dark";
  if(toggle){
    toggle.setAttribute("aria-pressed", String(dark));
    toggle.setAttribute("aria-label", `Switch to ${dark ? "light" : "dark"} mode`);
    toggle.title = `Switch to ${dark ? "light" : "dark"} mode`;
  }
  if(persist){
    try{ localStorage.setItem("orbit-theme", selected); }
    catch(error){ console.warn("Orbit couldn’t save the theme preference", error); }
  }
}
document.querySelectorAll("[data-theme-set]").forEach(a => a.addEventListener("click", e => {
  e.preventDefault();
  setTheme(a.dataset.themeSet);
}));
let pendingInstallPrompt = null;
const installButton = $("navInstall");
window.addEventListener("beforeinstallprompt", event => {
  event.preventDefault();
  pendingInstallPrompt = event;
  installButton.hidden = false;
});
window.addEventListener("appinstalled", () => {
  pendingInstallPrompt = null;
  installButton.hidden = true;
});
installButton.addEventListener("click", async () => {
  if(!pendingInstallPrompt) return;
  const prompt = pendingInstallPrompt;
  pendingInstallPrompt = null;
  installButton.disabled = true;
  try{
    await prompt.prompt();
    await prompt.userChoice;
    installButton.hidden = true;
  }catch(error){
    console.error("Orbit couldn’t open the install prompt.", error);
  }finally{
    installButton.disabled = false;
  }
});
if("serviceWorker" in navigator && window.isSecureContext){
  navigator.serviceWorker.register("/sw.js").catch(error => {
    console.error("Orbit couldn’t register offline support.", error);
  });
}
try{
  const savedTheme = localStorage.getItem("orbit-theme");
  setTheme(savedTheme === "dark" ? "dark" : "light", false);
}catch(error){
  setTheme("light", false);
  console.warn("Orbit couldn’t read the saved theme preference", error);
}

document.addEventListener("pointermove", e => {
  const g = e.target.closest && e.target.closest(".glass"); if(!g) return;
  const r = g.getBoundingClientRect();
  g.style.setProperty("--mx", (e.clientX - r.left) + "px"); g.style.setProperty("--my", (e.clientY - r.top) + "px");
}, {passive:true});

(function(){
  const rail = $("rail"); let down = false, sx = 0, sl = 0;
  if(!rail) return;
  rail.addEventListener("pointerdown", e => { if(e.pointerType !== "mouse") return; down = true; sx = e.clientX; sl = rail.scrollLeft; rail.classList.add("dragging"); });
  window.addEventListener("pointermove", e => { if(down) rail.scrollLeft = sl - (e.clientX - sx); });
  window.addEventListener("pointerup", () => { if(!down) return; down = false; rail.classList.remove("dragging"); });
})();

$("lineup").innerHTML = [
  ...LANDING_COURSES.map(c => `<article class="course-tile glass">${courseMark(c)}<strong>${c.name}</strong></article>`),
  '<article class="course-tile course-more glass" aria-label="And more courses"><span class="more-dots" aria-hidden="true"><i></i><i></i><i></i></span><strong>And more</strong></article>'
].join("");
const landingRevealObserver = reduce ? null : new IntersectionObserver(es => es.forEach(e => {
  if(e.isIntersecting){ e.target.classList.add("in"); landingRevealObserver.unobserve(e.target); }
}), {threshold:.12, rootMargin:"0px 0px -48px 0px"});
function observeLanding(el){
  if(!landingRevealObserver) return;
  el.classList.add("reveal");
  landingRevealObserver.observe(el);
}
document.querySelectorAll(".section-head h2, .statement h2, .statement p, .closing h2 span, .story, .university-tile, .course-tile").forEach(observeLanding);
document.querySelectorAll("#v-landing .walkthrough-visual").forEach(observeLanding);
document.querySelectorAll("[data-start]").forEach(button => button.addEventListener("click", event => {
  if(typeof navigator.vibrate === "function") navigator.vibrate(12);
  if(reduce) return;
  const bounds = button.getBoundingClientRect();
  const originX = event.clientX || bounds.left + bounds.width / 2;
  const originY = event.clientY || bounds.top + bounds.height / 2;
  for(let i = 0; i < 14; i++){
    const particle = document.createElement("i");
    const angle = (Math.PI * 2 * i) / 14;
    const distance = 24 + Math.random() * 34;
    particle.className = "button-confetti";
    particle.style.left = `${originX}px`;
    particle.style.top = `${originY}px`;
    particle.style.setProperty("--x", `${Math.cos(angle) * distance}px`);
    particle.style.setProperty("--y", `${Math.sin(angle) * distance}px`);
    particle.style.setProperty("--h", `${(i * 29) % 360}`);
    document.body.append(particle);
    particle.addEventListener("animationend", () => particle.remove(), {once:true});
  }
}));

/* ===================== Onboarding ===================== */
const onboarding = createOnboarding({
  $,
  getState:() => state,
  save,
  go:(...args) => go(...args),
  esc,
  reduce,
  universityLogoPath:code => "/universities/" + UNIVERSITY_LOGOS[code]
});
const {renderOnboard, hasCompletedOnboarding, profileProgramTag} = onboarding;
/* ===================== Course grid + decorative orbit band ===================== */
(function buildBand(){
  const svg = $("band"); const cx = 380, cy = 90; const rings = [[160,46],[262,64],[362,84]];
  let out = rings.map(([rx, ry]) => `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}"/>`).join("");
  out += `<circle cx="${cx}" cy="${cy}" r="26" fill="var(--ink)" opacity=".82"/>`;
  COURSES.forEach((c, i) => {
    const ring = i % 3, [rx, ry] = rings[ring], slot = Math.floor(i / 3);
    const dur = [26, 40, 58][ring], r = [7, 8.5, 10][ring];
    const path = `M ${cx + rx} ${cy} A ${rx} ${ry} 0 1 1 ${cx - rx} ${cy} A ${rx} ${ry} 0 1 1 ${cx + rx} ${cy}`;
    const start = (slot / 3 + ring * .11) % 1;
    const x = cx + rx * Math.cos(start * 2 * Math.PI), y = cy + ry * Math.sin(start * 2 * Math.PI);
    out += `<circle r="${r}" fill="var(--ink)" opacity=".62" ${reduce ? `cx="${x}" cy="${y}"` : ""}>` +
      (reduce ? "" : `<animateMotion dur="${dur}s" repeatCount="indefinite" begin="-${(start * dur).toFixed(2)}s" path="${path}"/>`) + `</circle>`;
  });
  svg.innerHTML = out;
})();
function topicStats(code){
  const bank = bankFor(code), att = cs(code).attempts, topics = {};
  bank.forEach(q => { const t = topics[q.topic] = topics[q.topic] || {topic:q.topic, seen:0, wrong:0}; const a = att[q.id]; if(a){ t.seen += a.seen; t.wrong += a.wrong; } });
  return Object.values(topics).map(t => Object.assign(t, {acc: t.seen ? (t.seen - t.wrong) / t.seen : null}));
}
function weakTopics(code){ return topicStats(code).filter(t => t.seen && t.acc < .85).sort((a, b) => a.acc - b.acc).slice(0, 2).map(t => t.topic); }
function courseAcc(code){ const st = topicStats(code); const s = st.reduce((x, t) => x + t.seen, 0), w = st.reduce((x, t) => x + t.wrong, 0); return s ? (s - w) / s : null; }
function comingSoonCard(program, level){
  const label = [level, program].filter(Boolean).join(" · ");
  return `<article class="catalog-coming glass">
    <span class="catalog-coming-mark" aria-hidden="true"><svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M25 5c-7 2-13 8-15 16l10 10c8-2 14-8 16-15l-11-11Z"/><path d="m10 21-5 3 8 8m14-5 3 8 3-5M17 34c-2 5-6 7-10 8 1-4 3-8 8-10"/><circle cx="27" cy="16" r="3"/></svg></span>
    <span class="catalog-coming-label">Coming soon</span>
    <h3>${esc(label || "More courses")}</h3>
    <p>We’re preparing this course collection for Orbit. Check back soon for your courses.</p>
  </article>`;
}
function isCarryover(code){
  const level = state.onboard?.level;
  return code === "PHY111" && level && level !== "100 level";
}
function renderGrid(){
  $("sysHello").textContent = state.onboard && state.onboard.name ? `Welcome back, ${state.onboard.name}` : "Your courses";
  $("sysProgramTag").innerHTML = profileProgramTag();
  const program = state.onboard && state.onboard.program;
  const level = state.onboard && state.onboard.level;
  if(!program || !level){
    $("grid").innerHTML = comingSoonCard(program, level);
    return;
  }
  const availableCodes = new Set(COURSES_BY_PROGRAM_LEVEL[program]?.[level]);
  availableCodes.add("PHY111");
  const query = $("courseSearch").value.trim().toLocaleLowerCase().replace(/^phy\s+/, "phy");
  const filteredCourses = COURSES.filter(c => availableCodes.has(c.code) && `${c.code} ${c.name || ""} ${c.category || ""} ${isCarryover(c.code) ? "carryover" : ""}`.toLocaleLowerCase().includes(query));
  $("grid").innerHTML = filteredCourses.length ? filteredCourses.map((c, i) => {
    const acc = courseAcc(c.code);
    const count = banks[c.code] ? banks[c.code].length : 0;
    const st = count ? `${count} ${c.code === "PHY211" ? "questions from current notes" : NOTE_BANK_COURSES.has(c.code) ? "practice questions" : "past questions"}` : "Sample set for now";
    const details = [c.credits === undefined ? "" : `${c.credits} credits`, c.category || "", isCarryover(c.code) ? "Carryover" : ""].filter(Boolean).join(" · ");
    return `<button class="ccard glass" data-code="${c.code}" style="animation-delay:${reduce ? 0 : i * 40}ms">${courseMark(c, "course-mark--large")}<strong>${c.code}</strong>${c.name ? `<span class="course-name">${esc(c.name)}</span>` : ""}${details ? `<span class="course-details">${esc(details)}</span>` : ""}<span class="st">${acc === null ? st : Math.round(acc * 100) + "% accuracy"}</span>${acc === null ? "" : `<div class="meter"><i style="width:${Math.round(acc * 100)}%;background:var(--ink)"></i></div>`}</button>`;
  }).join("") : `<p class="grid-empty">No ${esc(program)} ${esc(level)} courses match “${esc($("courseSearch").value.trim())}”.</p>`;
  $("grid").querySelectorAll(".ccard").forEach(b => b.addEventListener("click", () => openCoursePage(b.dataset.code)));
}
function openCoursePage(code){
  if(!COURSES.some(course => course.code === code)) return;
  activeCourse = code;
  go("v-course", {instant:true});
}
function filterCourses(event){
  event.preventDefault();
  renderGrid();
}
$("courseSearchForm").addEventListener("submit", filterCourses);
$("courseSearch").addEventListener("input", renderGrid);

/* ===================== Dedicated course pages ===================== */
async function renderCoursePage(code){
  const {renderDedicatedCoursePage} = await import("./app/course-page.js");
  await renderDedicatedCoursePage(code, {
    $, COURSES, NOTE_BANK_COURSES, DIFFS, realBank, reduce, isCarryover,
    esc, prefsFor, bankFor, topicStats, courseAcc, weakTopics, courseMark, cs, save, seg, layoutThumbs,
    startSolo, openDuel: () => { duel = null; duelTab = "live"; go("v-duel"); }
  });
}

/* ===================== Preferences sheet ===================== */
function seg(key, options, value, disabled = []){
  return `<div class="seg" data-key="${key}"><span class="thumb"></span>${options.map(([v, l]) => `<button data-v="${v}" aria-pressed="${String(v) === String(value)}" ${disabled.includes(v) ? "disabled" : ""}>${l}</button>`).join("")}</div>`;
}
function layoutThumbs(root){
  root.querySelectorAll(".seg").forEach(s => {
    const on = s.querySelector('button[aria-pressed="true"]'), th = s.querySelector(".thumb");
    if(!on){ th.style.width = "0"; return; }
    th.style.width = on.offsetWidth + "px"; th.style.transform = `translateX(${on.offsetLeft}px)`;
  });
}
function openSheet(code){
  activeCourse = code; const c = COURSES.find(x => x.code === code); const p = prefsFor(code);
  const weak = weakTopics(code); if(p.focus === "weak" && !weak.length) p.focus = "all";
  const topics = [...new Set(bankFor(code).map(q => q.topic).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  if(p.source === "topic" && !topics.includes(p.topic)) p.topic = "";
  if(p.source === "past" && !realBank[code]) p.source = "all";
  const questionCount = banks[code] ? banks[code].length : 0;
  const questionSummary = questionCount
    ? `${questionCount} ${NOTE_BANK_COURSES.has(code) ? "practice questions" : "past questions"}`
    : "Sample questions";
  const sourceOptions = [
    ["all",code === "PHY211" ? "Current notes" : NOTE_BANK_COURSES.has(code) ? "All questions" : "All"],
    ...(bankFor(code).some(q => q.source === "week1") ? [["week1","Week 1"]] : []),
    ...(realBank[code] ? [["past","Past questions"]] : []),
    ["topic","A topic"]
  ];
  const sheet = $("sheet");
  sheet.innerHTML = `<div class="grab"></div>
    <div class="sheet-head">${courseMark(c, "course-mark--sheet")}<div><strong>${code}</strong><span>${questionSummary}</span></div>
      <button class="close" id="sheetClose" aria-label="Close"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
    ${NOTE_BANK_COURSES.has(code) ? `<p class="notice">Original practice questions based on your ${code} lecture notes.</p>` : realBank[code] ? "" : `<p class="notice">No ${code} past questions have been added yet, so you’ll practise the sample set until they are.</p>`}
    <div class="pref"><label>Questions from</label>${seg("source", sourceOptions, p.source, realBank[code] ? [] : ["past"])}</div>
    <label class="topic-select-wrap" id="topicSelectWrap" ${p.source === "topic" ? "" : "hidden"}><span>Choose a topic</span><select class="topic-select" id="topicSelect"><option value="">Select a topic</option>${topics.map(topic => `<option value="${esc(topic)}" ${p.topic === topic ? "selected" : ""}>${esc(topic)}</option>`).join("")}</select></label>
    <div class="pref"><label>Questions</label>${seg("count", [[5,"5"],[10,"10"],[15,"15"],[20,"20"],[60,"60"]], p.count)}</div>
    <div class="pref"><label>Session timer</label>${seg("timer", [[0,"Off"],[600,"10m"],[1200,"20m"],[1800,"30m"],[3600,"60m"]], p.timer)}</div>
    <div class="pref"><label>Difficulty</label>${seg("diff", Object.entries(DIFFS), p.diff)}</div>
    <div class="pref"><label>Focus</label>${seg("focus", [["all","All topics"],["weak", "Weak spots"]], p.focus, weak.length ? [] : ["weak"])}</div>
    <div class="pref"><label>Explanations</label>${seg("explain", [["each","After each"],["end","At the end"]], p.explain)}</div>
    <div class="sheet-actions"><button class="btn btn-primary" id="sheetStart" ${p.source === "topic" && !p.topic ? "disabled" : ""}>Start practice</button><button class="btn btn-soft" id="sheetDuel">Duel a friend</button></div>
    <button class="sheet-link" id="sheetDash">See weak spots for ${code}</button>`;
  sheet.querySelectorAll(".seg").forEach(s => s.addEventListener("click", e => {
    const b = e.target.closest("button"); if(!b || b.disabled) return;
    const key = s.dataset.key; let v = b.dataset.v; if(key === "count" || key === "timer") v = +v;
    cs(code).prefs = Object.assign(prefsFor(code), {[key]: v}); save();
    s.querySelectorAll("button").forEach(x => x.setAttribute("aria-pressed", x === b)); layoutThumbs(s.parentElement);
    if(key === "source"){
      $("topicSelectWrap").hidden = v !== "topic";
      $("sheetStart").disabled = v === "topic" && !$("topicSelect").value;
    }
  }));
  $("topicSelect").addEventListener("change", event => {
    cs(code).prefs = Object.assign(prefsFor(code), {topic:event.target.value}); save();
    $("sheetStart").disabled = !event.target.value;
  });
  $("sheetClose").onclick = closeSheet;
  $("sheetStart").onclick = () => { closeSheet(); startSolo(code); };
  $("sheetDuel").onclick = () => { closeSheet(); duel = null; duelTab = "live"; go("v-duel"); };
  $("sheetDash").onclick = () => { closeSheet(); go("v-dash"); };
  $("scrim").classList.add("on"); sheet.classList.add("on");
  requestAnimationFrame(() => { layoutThumbs(sheet); setTimeout(() => layoutThumbs(sheet), 80); $("sheetStart").focus({preventScroll:true}); });
}
function closeSheet(){ $("scrim").classList.remove("on"); $("sheet").classList.remove("on"); }
$("scrim").addEventListener("click", closeSheet);
document.addEventListener("keydown", e => { if(e.key === "Escape" && $("sheet").classList.contains("on")) closeSheet(); });
window.addEventListener("resize", () => { if($("sheet").classList.contains("on")) layoutThumbs($("sheet")); });

/* ===================== Practice ===================== */
let session = null;
const practice = createPracticeModule({
  $, esc, reduce, COURSES, DIFFS, DIFF_N, bankFor, banks, realBank, weakTopics, cs, topicStats, prefsFor, save, go,
  currentView:() => current, renderHud, pushDuelProgress, recordChallengeOutcome, syncCodeChallenge,
  setActiveCourse:code => { activeCourse = code; }, setSession:value => { session = value; },
  renderSummary:() => renderSummary(), appBack
});
const {buildSet, startSolo, stopTimer} = practice;
practice.bindEvents();

/* ===================== Summary ===================== */
function recordChallengeOutcome(){
  let key, outcome;
  if(session.mode === "live" && duel){
    const other = opponent();
    if(!other || other.presence.phase !== "done") return;
    key = `live:${duel.code}`;
    outcome = session.correct > (other.presence.score || 0) ? "win" : session.correct < (other.presence.score || 0) ? "loss" : "draw";
  }else return;
  const profile = ensureProfile();
  if(profile.challengeResults[key]) return;
  profile.challengeResults[key] = outcome;
  save();
}
let challengeSyncPromise = null, challengePollTimer = null;
function applyChallengeResult(match){
  if(!uid || match.status !== "completed") return false;
  const mineIsCreator = match.creator_user_id === uid;
  if(!mineIsCreator && match.opponent_user_id !== uid) return false;
  const myScore = mineIsCreator ? match.creator_score : match.opponent_score;
  const theirScore = mineIsCreator ? match.opponent_score : match.creator_score;
  if(!Number.isSafeInteger(myScore) || !Number.isSafeInteger(theirScore)) return false;
  const outcome = myScore > theirScore ? "win" : myScore < theirScore ? "loss" : "draw";
  const profile = ensureProfile();
  const key = `match:${match.id}`;
  if(profile.challengeResults[key]) return false;
  profile.challengeResults[key] = outcome;
  save();
  return true;
}
function syncChallengeResults(){
  if(challengeSyncPromise) return challengeSyncPromise;
  if(!sb || !uid) return Promise.resolve(false);
  const owner = uid;
  challengeSyncPromise = (async () => {
    const {data, error} = await sb.from("challenge_matches")
      .select("id,creator_user_id,opponent_user_id,creator_score,opponent_score,status")
      .eq("status", "completed")
      .or(`creator_user_id.eq.${owner},opponent_user_id.eq.${owner}`);
    if(error) throw error;
    if(uid !== owner) return false;
    return (data || []).reduce((changed, match) => applyChallengeResult(match) || changed, false);
  })().finally(() => { challengeSyncPromise = null; });
  return challengeSyncPromise;
}
function watchChallengeResult(matchId){
  clearInterval(challengePollTimer);
  const watchSession = session;
  challengePollTimer = setInterval(async () => {
    if(session !== watchSession || uid !== watchSession.challengeOwnerId){
      clearInterval(challengePollTimer);
      challengePollTimer = null;
      return;
    }
    try{
      const {data, error} = await sb.from("challenge_matches")
        .select("id,creator_user_id,opponent_user_id,creator_score,opponent_score,opponent_name,status")
        .eq("id", matchId).maybeSingle();
      if(error){ console.warn("Orbit couldn’t check the challenge result yet.", error); return; }
      if(!data || data.status !== "completed") return;
      applyChallengeResult(data);
      watchSession.challengeResult = data;
      clearInterval(challengePollTimer);
      challengePollTimer = null;
      if(current === "v-summary") renderSummary();
    }catch(error){
      console.warn("Orbit couldn’t check the challenge result yet.", error);
    }
  }, 3500);
}
function youtubeSearchUrl(answer){
  const query = `${answer.q.topic || session.code} ${answer.q.prompt} explained`;
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
}
function questionRecapsHtml(answers){
  if(!answers.length) return "";
  return `<section class="question-recaps" aria-labelledby="recaps-title">
    <div class="recaps-heading"><p class="eyebrow">Review your misses</p><h3 class="h3" id="recaps-title">Question recaps</h3>
      <p class="sub">Review the key idea and working for each missed question, or search YouTube for a video explanation.</p></div>
    ${answers.map((answer, index) => {
      const correct = answer.q.options.find(option => option.ok);
      const picked = answer.pick ? answer.pick.t : "Time ran out";
      const keyIdea = answer.tag || answer.why || "Apply the core principle";
      return `<article class="question-recap glass" data-question-recap>
        <div class="recap-top"><span class="recap-number">Missed question ${index + 1}</span><span class="recap-topic">${esc(answer.q.topic || session.code)}</span></div>
        <h4>${esc(answer.q.prompt)}</h4>
        <div class="recap-visual" aria-label="Visual recap: your answer, key idea, correct answer">
          <svg class="recap-orbit" viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="10" /><ellipse cx="16" cy="16" rx="15" ry="6" /><circle class="recap-orbit-dot" cx="28" cy="10" r="2.5" /></svg>
          <div class="recap-flow">
            <div class="recap-step"><span>Your answer</span><b>${esc(picked)}</b></div><span class="recap-connector" aria-hidden="true">→</span>
            <div class="recap-step recap-step--idea"><span>Key idea</span><b>${esc(keyIdea)}</b></div><span class="recap-connector" aria-hidden="true">→</span>
            <div class="recap-step recap-step--answer"><span>Correct answer</span><b>${esc(correct ? correct.t : "See working below")}</b></div>
          </div>
        </div>
        ${answer.why ? `<p class="recap-mistake"><b>Why it missed:</b> ${esc(answer.why)}</p>` : ""}
        <p class="recap-working"><b>Work it through:</b> ${esc(answer.q.explain || "Use the key idea above to check the correct answer.")}</p>
        <a class="youtube-link" href="${youtubeSearchUrl(answer)}" target="_blank" rel="noopener noreferrer">Search YouTube for a video explanation <span aria-hidden="true">↗</span></a>
      </article>`;
    }).join("")}
  </section>`;
}
async function animateQuestionRecaps(){
  if(reduce) return;
  try{
    const {animate, stagger} = await import("motion");
    document.querySelectorAll("[data-question-recap]").forEach(recap => {
      animate(recap.querySelectorAll(".recap-step"), {opacity:[0,1], y:[12,0]}, {delay:stagger(.1), duration:.42, ease:"easeOut"});
      animate(recap.querySelector(".recap-orbit"), {rotate:360}, {duration:18, repeat:Infinity, ease:"linear"});
    });
  }catch(error){
    console.error("Orbit couldn’t animate the question recaps.", error);
  }
}
function profileAvatar(seed, label){
  let squares = "";
  for(let y = 0; y < 5; y++){
    for(let x = 0; x < 3; x++){
      const cellSeed = Math.imul((seed ^ Math.imul(y + 1, 0x45d9f3b)) ^ Math.imul(x + 1, 0x27d4eb2d), 0x45d9f3b) >>> 0;
      if((cellSeed >>> 28) % 2){
        squares += `<rect x="${x * 12 + 2}" y="${y * 12 + 2}" width="9" height="9" rx="2"/><rect x="${(4 - x) * 12 + 2}" y="${y * 12 + 2}" width="9" height="9" rx="2"/>`;
      }
    }
  }
  return `<svg class="profile-avatar" viewBox="0 0 64 64" role="img" aria-label="${esc(label)}’s default profile picture"><rect class="avatar-bg" width="64" height="64" rx="18"/><g class="avatar-cells">${squares}</g></svg>`;
}
function readSharedProfile(){
  const raw = new URLSearchParams(location.search).get("profile");
  if(!raw) return null;
  try{
    const data = JSON.parse(raw);
    if(!data || data.version !== 1 || typeof data.name !== "string") return null;
    const name = data.name.trim().slice(0, 24);
    if(!name) return null;
    const rawStats = data.challengeStats || {};
    const results = {snapshot:true};
    for(const key of ["wins","losses","draws"]){
      if(!Number.isSafeInteger(rawStats[key]) || rawStats[key] < 0 || rawStats[key] > 1000000) return null;
      results[key] = rawStats[key];
    }
    const avatarSeed = Number.isSafeInteger(data.avatarSeed) && data.avatarSeed >= 0 && data.avatarSeed <= 4294967295 ? data.avatarSeed : 1;
    return {name, avatarSeed, challengeResults:results};
  }catch(error){
    console.warn("Orbit couldn’t read this shared profile.", error);
    return null;
  }
}
function renderProfile(sharedProfile = null){
  const personal = !sharedProfile;
  const profile = personal ? ensureProfile() : sharedProfile;
  const stats = challengeProfileStats(profile.challengeResults);
  const name = personal ? myName() : profile.name;
  const equipped = personal ? profile.equipped : "";
  const nextRankText = stats.nextRank
    ? `${stats.nextRank.matches - stats.matches} more completed challenge${stats.nextRank.matches - stats.matches === 1 ? "" : "s"} to ${stats.nextRank.name}`
    : "Top rank reached";
  $("profilePanel").innerHTML = `
    <div class="profile-hero">${profileAvatar(profile.avatarSeed, name)}<div class="profile-identity"><p class="eyebrow">${personal ? "Your player profile" : "Shared player profile"}</p><h2 class="title">${esc(name)}</h2><span class="profile-rank">${stats.rank.name} · Level ${PROFILE_RANKS.indexOf(stats.rank) + 1}</span></div></div>
    ${sharedProfile ? `<p class="profile-snapshot-note">Shared snapshot · Stats reflect when this link was created.</p>` : ""}
    <div class="profile-stats">
      <div class="profile-stat"><b>${stats.winRate === null ? "—" : `${Math.round(stats.winRate)}%`}</b><span>Challenge win rate</span></div>
      <div class="profile-stat"><b>${stats.wins}</b><span>Players defeated</span></div>
      <div class="profile-stat"><b>${stats.plaidScore}%</b><span>Plaid Score</span></div>
    </div>
    <div class="plaid-explainer"><strong>Plaid Score</strong><span>80% of your challenge win rate + up to 20 points for 100 wins.</span><small>${stats.matches} decided challenge${stats.matches === 1 ? "" : "s"}${stats.draws ? ` · ${stats.draws} drawn` : ""}</small></div>
    <div class="profile-level"><div class="profile-level-heading"><strong>${stats.rank.name}</strong><span>${nextRankText}</span></div><div class="meter"><i style="width:${Math.round(stats.progress)}%"></i></div></div>
    <section class="profile-loadout"><p class="eyebrow">${personal ? "Equipped loadout" : "Loadout"}</p><h3 class="h3">Study equipment</h3>
      <p class="sub">Equipment is cosmetic only and does not change questions or challenge results.</p>
      <div class="equipment-list">${PROFILE_EQUIPMENT.map(item => `<button class="equipment-item" type="button" data-equipment="${item.id}" ${personal ? "" : "disabled"} aria-pressed="${equipped === item.id}"><span class="equipment-mark" aria-hidden="true">${item.id === "hint-potion" ? "H" : item.id === "study-compass" ? "S" : "F"}</span><span><b>${item.name}</b><small>${item.description}</small></span>${personal ? `<i>${equipped === item.id ? "Equipped" : "Equip"}</i>` : ""}</button>`).join("")}</div>
    </section>
    ${personal ? `<div class="profile-tools"><button class="btn btn-primary" id="shareProfile">Copy shareable profile link</button><span id="profileShareStatus" role="status" aria-live="polite"></span><input id="profileShareLink" class="profile-share-link" type="url" readonly aria-label="Shareable profile link" hidden>
      <p class="profile-snapshot-note">The link contains your display name and challenge stats as a snapshot. Only share it if you’re comfortable making those details public.</p>
      <p class="profile-snapshot-note">Challenge results update automatically for both players when a shared challenge is finished.</p>
      <section class="profile-delete"><h3 class="h3">Delete account</h3><p class="sub">Permanently delete your Orbit account and cloud progress. This can’t be undone.</p><button class="btn btn-danger" id="deleteAccount" type="button">Delete my account</button><p id="deleteAccountStatus" class="profile-form-status" role="status" aria-live="polite"></p></section>
    </div>` : ""}
    <div class="stack"><button class="action glass" id="profileHome"><div><strong>${personal ? "Back to courses" : "Open Orbit"}</strong><span>${personal ? "Keep practising and building your record" : "Practise with Orbit"}</span></div><i class="go">${arrow}</i></button></div>`;
  if(personal){
    $("profilePanel").querySelectorAll("[data-equipment]").forEach(button => button.addEventListener("click", () => {
      profile.equipped = button.dataset.equipment;
      save();
      renderProfile();
    }));
    $("shareProfile").onclick = async () => {
      const currentStats = challengeProfileStats(profile.challengeResults);
      const snapshot = {version:1, name, avatarSeed:profile.avatarSeed, challengeStats:{wins:currentStats.wins, losses:currentStats.losses, draws:currentStats.draws}};
      const url = new URL(location.origin + location.pathname);
      url.searchParams.set("profile", JSON.stringify(snapshot));
      const input = $("profileShareLink"), status = $("profileShareStatus");
      input.value = url.href;
      input.hidden = false;
      try{
        await navigator.clipboard.writeText(url.href);
        status.textContent = "Profile link copied.";
      }catch(error){
        input.focus();
        input.select();
        status.textContent = "Select and copy the link to share your profile.";
        console.warn("Orbit couldn’t copy the profile link automatically.", error);
      }
    };
    $("deleteAccount").onclick = async () => {
      const button = $("deleteAccount"), status = $("deleteAccountStatus");
      if(!window.confirm("Permanently delete your Orbit account and all cloud progress? This cannot be undone.")) return;
      if(!sb){ status.textContent = "Account deletion is unavailable because sign-in is not connected."; return; }
      button.disabled = true;
      status.textContent = "Deleting your account…";
      try{
        const {data, error} = await sb.auth.getSession();
        if(error) throw error;
        const accessToken = data.session && data.session.access_token;
        if(!accessToken) throw new Error("Your sign-in session expired. Sign in again and retry.");
        const response = await fetch("/api/account/delete", {
          method:"POST",
          headers:{"Content-Type":"application/json", Authorization:`Bearer ${accessToken}`},
          body:JSON.stringify({confirmation:"DELETE"})
        });
        if(!response.ok){
          const result = await response.json().catch(() => ({}));
          throw new Error(result.error || "The account could not be deleted. Please try again.");
        }
        localStorage.removeItem(lsKey());
        const {error: signOutError} = await sb.auth.signOut({scope:"local"});
        if(signOutError) console.error("Orbit deleted the account but couldn’t clear the local sign-in session.", signOutError);
        leave();
      }catch(error){
        console.error("Orbit couldn’t delete the account.", error);
        status.textContent = error instanceof Error ? error.message : "The account could not be deleted. Please try again.";
        button.disabled = false;
      }
    };
  }
  $("profileHome").onclick = () => {
    if(!personal){ go("v-landing", {replaceHistory:true}); return; }
    if(viewHistory.length){ appBack(); return; }
    go("v-system", {replaceHistory:true});
  };
  go("v-profile");
  if(personal) syncChallengeResults().then(changed => {
    if(changed && current === "v-profile") renderProfile();
  }).catch(error => console.error("Orbit couldn’t sync challenge results.", error));
}
function reviewHtml(){
  return `<div class="review"><p class="sub" style="margin-bottom:6px">Review your answers</p>${session.answers.map((a, i) => `
    <details class="${a.ok ? "r" : "w"}"><summary><i>${a.ok ? "✓" : "✕"}</i><span>${i + 1}. ${esc(a.q.prompt)}</span></summary>
    ${a.ok ? "" : `<p>${a.tag ? `<span class="mtag">${esc(a.tag)}</span><br>` : ""}${a.pick ? "You picked " + esc(a.pick.t) + ". " : ""}${esc(a.why || "")}</p>`}
    <p><b style="color:var(--ink)">The working:</b> ${esc(a.q.explain)}</p></details>`).join("")}</div>`;
}
function renderSummary(){
  const n = session.items.length, c = session.correct, pct = n ? Math.round(c / n * 100) : 0, C = 2 * Math.PI * 62;
  const failedAnswers = session.answers.filter(answer => !answer.ok);
  const tags = Object.entries(session.tags).sort((a, b) => b[1] - a[1]);
  let duelBlock = "";
  if(session.mode === "live") duelBlock = `<div id="liveResult">${liveResultHtml()}</div>`;
  if(session.mode === "code-accept"){
    const result = session.challengeResult;
    duelBlock = `${result
      ? versusHtml(c, result.creator_name, result.creator_score, true)
      : versusHtml(c, session.challenge.creatorName, session.challenge.creatorScore, true)}
      <p class="sub challenge-result-copy" id="challengeUploadStatus">${session.challengeSyncError ? esc(session.challengeSyncError) : result ? "Challenge result saved for both players." : "Saving your result for both players…"}</p>
      ${session.challengeSyncError ? `<button class="btn btn-soft" id="retryChallengeSync" type="button">Retry result sync</button>` : ""}`;
  }
  if(session.mode === "code-create"){
    const code = session.challengeCode;
    const result = session.challengeResult;
    duelBlock = `${result ? versusHtml(c, result.opponent_name, result.opponent_score, true) : ""}
      <p class="sub" style="margin-top:6px" id="challengeUploadStatus">${session.challengeSyncError ? esc(session.challengeSyncError) : code ? "Send this code to a friend. Their result will update here and on both profiles automatically." : "Making your brainrot code…"}</p>
      ${session.challengeSyncError ? `<button class="btn btn-soft" id="retryChallengeSync" type="button">Retry challenge sync</button>` : ""}
      ${code ? `<div class="codebox"><code id="chCode">${esc(code)}</code><button class="btn btn-primary" id="copyCode" style="min-height:40px">Copy</button></div>` : ""}`;
  }
  $("summaryPanel").innerHTML = `
    <p class="eyebrow">${esc(session.code)} ${session.mode === "solo" ? "session" : "duel"} complete</p><h2 class="title">${c} of ${n} correct</h2>
    ${session.mode === "live" || session.mode === "code-accept" ? "" : `<div class="ring-score"><svg width="150" height="150" viewBox="0 0 150 150"><circle class="bg" cx="75" cy="75" r="62"/><circle class="fg" id="ringFg" cx="75" cy="75" r="62" stroke-dasharray="${C}" stroke-dashoffset="${C}"/></svg><b>${pct}%</b></div>`}
    ${duelBlock}
    ${tags.length ? `<p class="sub" style="margin:18px 0 10px">Mistakes to watch</p><div class="tag-list" style="justify-content:center">${tags.map(([t, k]) => `<span class="mtag">${esc(t)}${k > 1 ? ` <em>×${k}</em>` : ""}</span>`).join("")}</div>` : ""}
    ${questionRecapsHtml(failedAnswers)}
    ${session.explainEnd ? reviewHtml() : ""}
    <div class="stack" style="text-align:left">
      <button class="action glass" id="sumAgain"><div><strong>Practise again</strong><span>A fresh ${esc(session.code)} set, weighted to what you missed</span></div><i class="go">${arrow}</i></button>
      <button class="action glass secondary" id="sumDash"><div><strong>See weak spots</strong><span>Accuracy by topic and repeat mistakes</span></div><i class="go">${arrow}</i></button>
    </div>`;
  animateQuestionRecaps();
  setTimeout(() => { const f = $("ringFg"); if(f) f.style.strokeDashoffset = C * (1 - (n ? c / n : 0)); }, 350);
  $("sumAgain").onclick = () => { leaveDuel(); startSolo(session.code); };
  $("sumDash").onclick = () => { activeCourse = session.code; go("v-dash"); };
  const cp = $("copyCode"); if(cp) cp.onclick = () => copyText($("chCode").textContent, cp);
  const retry = $("retryChallengeSync"); if(retry) retry.onclick = () => syncCodeChallenge(session);
}
const arrow = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M9 6l6 6-6 6"/></svg>`;
function versusHtml(mine, oppName, oppScore, oppFinished){
  const n = session.items.length;
  const verdict = !oppFinished ? `Waiting for ${esc(oppName)} to finish` : mine > oppScore ? "You win" : mine < oppScore ? `${esc(oppName)} wins` : "It’s a draw";
  return `<h3 class="h3" style="margin-top:8px">${verdict}</h3><div class="versus">
    <div class="${oppFinished && mine > oppScore ? "win" : ""}"><b>${mine}</b><span>${esc(myName())}</span></div><em>vs</em>
    <div class="${oppFinished && oppScore > mine ? "win" : ""}"><b>${oppFinished ? oppScore : (oppScore || 0)}</b><span>${esc(oppName)}${oppFinished ? "" : " (playing)"}</span></div></div><p class="sub" style="font-size:14px">Out of ${n} questions</p>`;
}
async function copyText(t, btn, targetId = "chCode"){
  try{ await navigator.clipboard.writeText(t); btn.textContent = "Copied"; }
  catch(e){ const target = $(targetId); const r = document.createRange(); r.selectNodeContents(target); const s = getSelection(); s.removeAllRanges(); s.addRange(r); btn.textContent = "Selected"; }
  setTimeout(() => btn.textContent = "Copy", 1600);
}

/* ===================== Dashboard ===================== */
function renderDash(){
  const code = activeCourse || COURSES[0].code; const stats = topicStats(code); const c = cs(code);
  const seen = stats.reduce((s, t) => s + t.seen, 0), wrong = stats.reduce((s, t) => s + t.wrong, 0);
  const acc = seen ? Math.round((seen - wrong) / seen * 100) + "%" : "–";
  const tried = stats.filter(t => t.seen).sort((a, b) => a.acc - b.acc), untried = stats.filter(t => !t.seen);
  const tags = Object.entries(c.tags).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const color = a => a < .5 ? "var(--bad)" : a < .8 ? "var(--amber)" : "var(--good)";
  const weak = weakTopics(code);
  $("dashPanel").innerHTML = `
    <div class="profile-program">${profileProgramTag()}</div><p class="eyebrow">${esc(code)}</p><h2 class="title">Your weak spots</h2>
    <div class="kpis"><div class="kpi"><b>${seen}</b><span>Answered</span></div><div class="kpi"><b>${acc}</b><span>Accuracy</span></div><div class="kpi"><b>${c.sessions || 0}</b><span>Sessions</span></div></div>
    <h3 class="h3">Accuracy by topic, weakest first</h3>
    ${tried.length ? tried.map(t => `<div class="topic-row"><span>${esc(t.topic)}</span><div class="meter"><i data-w="${Math.round(t.acc * 100)}" style="background:${color(t.acc)}"></i></div><span class="pct">${Math.round(t.acc * 100)}%</span></div>`).join("") : `<p class="empty">Answer a few questions and your topics will show up here.</p>`}
    ${untried.length ? `<p class="empty" style="margin-top:12px">Not tried yet: ${untried.map(t => esc(t.topic)).join(", ")}</p>` : ""}
    <h3 class="h3">Mistakes you repeat</h3>
    ${tags.length ? `<div class="tag-list">${tags.map(([t, k]) => `<span class="mtag">${esc(t)} <em>×${k}</em></span>`).join("")}</div>` : `<p class="empty">No mistakes logged yet.</p>`}
    <div class="stack"><button class="action glass" id="dashWeak" ${weak.length ? "" : "disabled style='opacity:.55'"}><div><strong>Practise weak spots</strong><span>${weak.length ? "Focus on " + esc(weak.join(" and ")) : "Nothing below 85% right now"}</span></div><i class="go">${arrow}</i></button></div>`;
  setTimeout(() => document.querySelectorAll("#dashPanel .meter i").forEach(i => i.style.width = i.dataset.w + "%"), 200);
  if(weak.length) $("dashWeak").onclick = () => { const p = prefsFor(code); cs(code).prefs = Object.assign(p, {focus:"weak"}); save(); startSolo(code); };
}

/* ===================== Head to head ===================== */
let duel = null, duelTab = "live", duelRoom = null, duelUnsub = null;
const BRAINROT_CODES = ["RIZZ","GYAT","SKIB","OHIO","SIGM","MOGG","FANU","YAPP","AURA","GOAT","YEET","LORE","COOK","MAXX","CHAD","BOZO","DRIP","VIBE","SIMP","NPCS","BETA","SUSY","DUPE","WILD","BAWK","BEEP","BOPP","YOIN","SLAY","ZOOM"];
function randCode(){ return Math.random() < .85 ? BRAINROT_CODES[Math.floor(Math.random() * BRAINROT_CODES.length)] : String(1000 + Math.floor(Math.random() * 9000)); }
function makeChallengeCode(attempt = 0){
  return attempt < 4
    ? BRAINROT_CODES[Math.floor(Math.random() * BRAINROT_CODES.length)]
    : String(1000 + Math.floor(Math.random() * 9000));
}
function randSeed(){ return Math.floor(Math.random() * 1679615) + 1; }
function cleanName(n){ return String(n || "Friend").replace(/[^\p{L}\p{N} ]/gu, "").trim().slice(0, 16) || "Friend"; }
function makeRequestId(){
  if(crypto.randomUUID) return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, char => {
    const random = Math.random() * 16 | 0;
    return (char === "x" ? random : (random & 3 | 8)).toString(16);
  });
}
async function joinSupabaseRoom(name){
  if(!sb || !uid) throw new Error("Sign in again before starting a live duel.");
  const clientId = makeRequestId();
  const channel = sb.channel(name, {config:{private:true, presence:{key:clientId}}});
  const listeners = new Set();
  let trackedPresence = {};
  const notifyPeers = () => listeners.forEach(listener => listener());
  channel
    .on("presence", {event:"sync"}, notifyPeers)
    .on("presence", {event:"join"}, notifyPeers)
    .on("presence", {event:"leave"}, notifyPeers);
  const ready = new Promise((resolve, reject) => {
    channel.subscribe(status => {
      if(status === "SUBSCRIBED") resolve();
      else if(status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED"){
        reject(new Error("Couldn’t connect to live duels. Check your connection and try again."));
      }
    });
  });
  const room = {
    async presence(next){
      await ready;
      trackedPresence = {...trackedPresence, ...next, clientId};
      const status = await channel.track(trackedPresence);
      if(status !== "ok") throw new Error("Couldn’t sync your live duel status. Try reconnecting.");
    },
    peers(){
      return Object.values(channel.presenceState()).flatMap(presences => presences.map(presence => ({
        isMe:presence.clientId === clientId,
        presence
      })));
    },
    onPeers(callback){
      listeners.add(callback);
      return () => listeners.delete(callback);
    },
    async leave(){
      await ready;
      const status = await channel.unsubscribe();
      if(status !== "ok" && status !== "timed out") throw new Error("Couldn’t disconnect from the live duel cleanly.");
    }
  };
  await ready;
  return room;
}
async function syncCodeChallenge(target){
  if(target.challengeSyncPromise) return target.challengeSyncPromise;
  target.challengeSyncError = "";
  target.challengeSyncPromise = (async () => {
    try{
      if(!sb || !uid) throw new Error("Sign in again before syncing this challenge.");
      if(target.mode === "code-create"){
        target.challengeRequestId = target.challengeRequestId || makeRequestId();
        let created = null;
        for(let attempt = 0; attempt < 12 && !created; attempt++){
          const {data, error} = await sb.rpc("orbit_create_challenge", {
            p_request_id:target.challengeRequestId,
            p_code:makeChallengeCode(attempt),
            p_course:target.code,
            p_seed:target.seed,
            p_question_count:target.items.length,
            p_difficulty:target.diff,
            p_timer_seconds:target.timer,
            p_creator_score:target.correct,
            p_creator_name:cleanName(myName())
          });
          if(error) throw error;
          if(data && data.id && data.code) created = data;
        }
        if(!created) throw new Error("Couldn’t find an unused brainrot code. Try syncing again.");
        target.challengeId = created.id;
        target.challengeCode = created.code;
        target.challengeOwnerId = uid;
        if(current === "v-summary" && session === target) renderSummary();
        watchChallengeResult(target.challengeId);
      }else{
        const {data, error} = await sb.rpc("orbit_submit_challenge_score", {
          p_match_id:target.challenge.id,
          p_score:target.correct,
          p_opponent_name:cleanName(myName())
        });
        if(error) throw error;
        if(!data || data.status !== "completed") throw new Error("The result wasn’t confirmed. Try syncing again.");
        target.challengeResult = data;
        applyChallengeResult(data);
        if(current === "v-summary" && session === target) renderSummary();
      }
    }catch(error){
      console.error("Orbit couldn’t sync the challenge result.", error);
      target.challengeSyncError = error instanceof Error ? error.message : "Challenge sync failed. Check your connection and retry.";
      if(current === "v-summary" && session === target) renderSummary();
    }finally{
      target.challengeSyncPromise = null;
    }
  })();
  return target.challengeSyncPromise;
}
function sessionFrom(cfg, mode, extra = {}){
  const {items, note} = buildSet(cfg.code, {count:cfg.count, diff:cfg.diff, focus:"all", seed:cfg.seed});
  session = Object.assign({mode, code:cfg.code, seed:cfg.seed, diff:cfg.diff, items, note, i:0, correct:0, tags:{}, answers:[], timer:cfg.timer, explainEnd:true}, extra);
  practice.session = session;
  practice.beginSession();
}
function renderDuel(){
  const code = activeCourse || COURSES[0].code; const p = prefsFor(code);
  const panel = $("duelPanel");
  if(duel && duel.kind === "live"){ renderLobby(); return; }
  const liveBody = roomNS
    ? `<p class="sub">Play the same questions at the same time. Your friend needs access to this Orbit page to join.</p>
       <div class="stack"><button class="action glass" id="hostLive"><div><strong>Create a live duel</strong><span>Get a short brainrot code to share</span></div><i class="go">${arrow}</i></button></div>
       <div class="pref"><label>Or join with a code</label><div style="display:flex;gap:8px"><input class="field code" id="joinCode" maxlength="4" placeholder="RIZZ or 4826" style="margin:0;text-transform:uppercase" autocomplete="off"><button class="btn btn-primary" id="joinLive">Join</button></div></div><p class="err" id="duelErr"></p>`
    : `<p class="notice">Live duels aren’t available in this view. Use a challenge code instead: it works anywhere, even if your friend plays later.</p>`;
  const codeBody = `<p class="sub">Play first, then share a short brainrot code. Your friend gets the same questions, and results sync to both profiles automatically.</p>
    <div class="stack"><button class="action glass" id="createCh"><div><strong>Play and create a code</strong><span>Uses your ${esc(code)} settings, exam style</span></div><i class="go">${arrow}</i></button></div>
    <div class="pref"><label>Got a code from a friend?</label><div style="display:flex;gap:8px"><input class="field code" id="chInput" maxlength="4" placeholder="RIZZ or 4826" style="margin:0;text-transform:uppercase" autocomplete="off"><button class="btn btn-primary" id="acceptCh">Play</button></div></div><p class="err" id="chErr"></p>`;
  panel.innerHTML = `<p class="eyebrow">${esc(code)}</p><h2 class="title">Duel a friend</h2>
    <div class="tabs">${seg("tab", [["live","Live"],["code","Challenge code"]], duelTab)}</div>
    <div class="step-in">${duelTab === "live" ? liveBody : codeBody}</div>
    <p class="sub" style="font-size:14px;margin-top:18px">Duels run exam style: ${p.count} questions, ${p.timer ? p.timer + "s timer" : "no timer"}, ${DIFFS[p.diff].toLowerCase()} difficulty, explanations at the end.</p>`;
  requestAnimationFrame(() => layoutThumbs(panel));
  panel.querySelector(".seg").onclick = e => { const b = e.target.closest("button"); if(!b) return; duelTab = b.dataset.v; renderDuel(); };
  if(duelTab === "live" && roomNS){
    $("hostLive").onclick = () => hostLive(code, p);
    $("joinLive").onclick = () => joinLive($("joinCode").value);
    $("joinCode").addEventListener("keydown", e => { if(e.key === "Enter") joinLive($("joinCode").value); });
  }
  if(duelTab === "code"){
    $("createCh").onclick = () => sessionFrom({code, seed:randSeed(), count:p.count, diff:p.diff, timer:p.timer}, "code-create");
    const accept = async () => {
      const input = $("chInput"), button = $("acceptCh"), errorNode = $("chErr");
      const codeValue = String(input.value || "").trim().toUpperCase();
      if(!/^[A-Z0-9]{4}$/.test(codeValue)){ errorNode.textContent = "Enter the 4-character brainrot code."; return; }
      if(!sb){ errorNode.textContent = "Challenge sync is unavailable. Try again later."; return; }
      button.disabled = true; errorNode.textContent = "Finding that challenge…";
      try{
        const {data, error} = await sb.rpc("orbit_join_challenge", {p_code:codeValue, p_opponent_name:cleanName(myName())});
        if(error) throw error;
        const course = COURSES.find(item => item.code === data?.course);
        const diff = data && ["mixed","easy","standard","hard"].includes(data.difficulty) ? data.difficulty : null;
        if(!data || !data.id || !course || !diff || !Number.isSafeInteger(data.seed) ||
          !Number.isSafeInteger(data.question_count) || !Number.isSafeInteger(data.timer_seconds) ||
          !Number.isSafeInteger(data.creator_score) || data.creator_score < 0 || data.creator_score > data.question_count){
          throw new Error("That code is invalid, expired, or already joined.");
        }
        sessionFrom({code:course.code, seed:data.seed, count:data.question_count, diff, timer:data.timer_seconds}, "code-accept", {
          challenge:{id:data.id, creatorName:cleanName(data.creator_name), creatorScore:data.creator_score}
        });
      }catch(error){
        console.error("Orbit couldn’t join the challenge.", error);
        errorNode.textContent = error instanceof Error && error.message
          ? error.message
          : "That code is invalid, expired, or already joined.";
        button.disabled = false;
      }
    };
    $("acceptCh").onclick = accept;
    $("chInput").addEventListener("keydown", e => { if(e.key === "Enter") accept(); });
  }
}
function opponent(){
  if(!duelRoom) return null;
  return duelRoom.peers().find(pr => !pr.isMe && pr.presence && pr.presence.role && pr.presence.role !== duel.role) || null;
}
function oppDone(){ const o = opponent(); return !!(o && o.presence.phase === "done"); }
async function hostLive(code, p){
  const c = randCode();
  try{
    duelRoom = await roomNS.join("duel-" + c.toLowerCase());
    duel = {kind:"live", role:"host", code:c, cfg:{code, seed:randSeed(), count:p.count, diff:p.diff, timer:p.timer}, started:false};
    await duelRoom.presence({role:"host", name:cleanName(myName()), cfg:duel.cfg, phase:"lobby", i:0, score:0});
    watchRoom(); renderLobby();
  }catch(error){
    console.error("Orbit couldn’t open a live duel.", error);
    if(duelRoom) duelRoom.leave().catch(leaveError => console.error("Orbit couldn’t leave the live duel room.", leaveError));
    duelRoom = null; duel = null;
    $("duelErr").textContent = error instanceof Error ? error.message : "Couldn’t open a live duel. Try a challenge code instead.";
  }
}
async function joinLive(raw){
  const c = String(raw || "").trim().toUpperCase();
  if(!/^[A-Z0-9]{4}$/.test(c)){ $("duelErr").textContent = "Enter the 4-character brainrot code."; return; }
  try{
    duelRoom = await roomNS.join("duel-" + c.toLowerCase());
    duel = {kind:"live", role:"guest", code:c, cfg:null, started:false};
    await duelRoom.presence({role:"guest", name:cleanName(myName()), phase:"lobby", i:0, score:0});
    watchRoom(); renderLobby();
  }catch(error){
    console.error("Orbit couldn’t join the live duel.", error);
    if(duelRoom) duelRoom.leave().catch(leaveError => console.error("Orbit couldn’t leave the live duel room.", leaveError));
    duelRoom = null; duel = null;
    $("duelErr").textContent = error instanceof Error ? error.message : "Couldn’t join that duel. Check the code and try again.";
  }
}
function watchRoom(){
  if(duelUnsub) duelUnsub();
  duelUnsub = duelRoom.onPeers(() => {
    const o = opponent();
    if(duel.role === "guest" && o && o.presence.cfg && !duel.cfg) duel.cfg = o.presence.cfg;
    if(duel.role === "guest" && o && o.presence.phase === "play" && !duel.started) startLive();
    if(current === "v-duel") renderLobby();
    if(current === "v-practice") renderHud();
    if(current === "v-summary" && session && session.mode === "live" && oppDone()){
      recordChallengeOutcome();
      $("liveResult").innerHTML = liveResultHtml();
    }
  }, () => {});
}
function renderLobby(){
  const o = opponent(); const p = $("duelPanel");
  const oName = o ? cleanName(o.presence.name) : null;
  let status, btn = "";
  if(duel.role === "host"){
    status = o ? `<div class="status"><span class="dot on"></span>${esc(oName)} is in. Ready when you are.</div>` : `<div class="status"><span class="dot"></span>Waiting for your friend to join</div>`;
    btn = `<button class="btn btn-primary wide" id="startLive" ${o ? "" : "disabled"}>Start duel</button>`;
  } else {
    status = o ? `<div class="status"><span class="dot on"></span>Waiting for ${esc(oName)} to start</div>` : `<div class="status"><span class="dot"></span>Looking for the duel host</div>`;
  }
  const cfg = duel.cfg;
  p.innerHTML = `<p class="eyebrow">Live duel${cfg ? " in " + esc(cfg.code) : ""}</p><h2 class="title">${duel.role === "host" ? "Share this code" : "You’re in"}</h2>
    <div class="big-code">${esc(duel.code)}</div>${status}
    ${cfg ? `<p class="sub" style="text-align:center;font-size:14px">${cfg.count} questions, ${cfg.timer ? cfg.timer + "s each" : "no timer"}, ${DIFFS[cfg.diff].toLowerCase()} difficulty</p>` : ""}
    <p class="err" id="duelErr"></p><div class="stack">${btn}<button class="btn btn-soft wide" id="cancelLive">Leave duel</button></div>`;
  const s = $("startLive"); if(s) s.onclick = async () => {
    s.disabled = true;
    try{ await duelRoom.presence({phase:"play"}); startLive(); }
    catch(error){
      console.error("Orbit couldn’t start the live duel.", error);
      $("duelErr").textContent = error instanceof Error ? error.message : "Couldn’t start the live duel.";
      s.disabled = false;
    }
  };
  $("cancelLive").onclick = () => { leaveDuel(); renderDuel(); };
}
function startLive(){
  if(!duel || !duel.cfg || duel.started) return;
  duel.started = true; activeCourse = duel.cfg.code;
  if(duel.role !== "host"){
    duelRoom.presence({phase:"play", i:0, score:0}).catch(error => console.error("Orbit couldn’t sync live duel progress.", error));
  }
  sessionFrom(duel.cfg, "live");
}
function pushDuelProgress(){
  if(!session || session.mode !== "live" || !duelRoom) return;
  duelRoom.presence({i:session.answers.length, score:session.correct, phase:session.done ? "done" : "play"})
    .catch(error => console.error("Orbit couldn’t sync live duel progress.", error));
}
function renderHud(){
  const hud = $("hud");
  if(!session || session.mode === "solo" || session.mode === "code-create"){ hud.hidden = true; return; }
  const n = session.items.length; let oName, oI, oScore;
  if(session.mode === "live"){ const o = opponent(); oName = o ? cleanName(o.presence.name) : "Friend"; oI = o ? (o.presence.i || 0) : 0; oScore = o ? (o.presence.score || 0) : 0; }
  else { oName = session.challenge.creatorName; oI = n; oScore = session.challenge.creatorScore; }
  hud.hidden = false;
  hud.innerHTML = `<div><span>${esc(myName())}</span><div class="meter"><i style="width:${session.answers.length / n * 100}%"></i></div><b>${session.correct}</b></div>
    <div class="opp"><span>${esc(oName)}</span><div class="meter"><i style="width:${Math.min(1, oI / n) * 100}%"></i></div><b>${session.mode === "code-accept" ? oScore : oScore}</b></div>`;
}
function liveResultHtml(){
  const o = opponent();
  if(!o) return `<p class="notice">Your friend left the duel before finishing.</p>`;
  return versusHtml(session.correct, cleanName(o.presence.name), o.presence.score || 0, o.presence.phase === "done");
}
function leaveDuel(){
  if(duelUnsub){ duelUnsub(); duelUnsub = null; }
  if(duelRoom){ duelRoom.leave().catch(error => console.error("Orbit couldn’t leave the live duel room.", error)); duelRoom = null; }
  duel = null;
}

/* ===================== Landing text motion ===================== */
/* ===================== Auth, route guards, boot ===================== */
function renderBoot(err){
  const p = $("bootPanel");
  if(!err){ p.innerHTML = `<div class="launch"><div class="planet ringed"></div><h2 class="title">Getting things ready</h2></div>`; return; }
  p.innerHTML = `<div class="step-in" style="text-align:center"><h2 class="title">Couldn’t load your account</h2><p class="sub">Check your connection and try again.</p><p class="muted-err">${esc(err && err.message ? err.message : err)}</p><div class="stack"><button class="btn btn-primary wide" id="bootRetry">Try again</button></div></div>`;
  $("bootRetry").onclick = () => { if(authUser) enter(authUser); };
}
function renderSignin(){
  $("signinPanel").innerHTML = `<div class="planet ringed signin-planet"></div>
    <h2 class="title">Sign in to Orbit</h2>
    <p class="sub">Your progress, weak spots and mistake history are saved to your account, so they follow you from phone to laptop.</p>
    <button class="btn btn-google wide" id="googleBtn"><svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg><span>Continue with Google</span></button>
    <p class="err" id="signinErr"></p>`;
  $("googleBtn").onclick = googleSignIn;
}
function showSigninError(m){ const e = $("signinErr"); if(e) e.textContent = m; }
async function googleSignIn(){
  const btn = $("googleBtn"), label = btn.querySelector("span");
  showSigninError("");
  if(!sb){ showSigninError("Sign-in didn’t load. Check your connection and refresh the page."); return; }
  if(location.protocol === "file:"){ showSigninError("Google sign-in only works from the page’s web address, not from a file on your computer."); return; }
  btn.disabled = true; label.textContent = "Opening Google…";
  const {error} = await sb.auth.signInWithOAuth({provider:"google", options:{redirectTo: location.origin + location.pathname, queryParams:{prompt:"select_account"}}});
  if(error){ btn.disabled = false; label.textContent = "Continue with Google"; showSigninError("Couldn’t start Google sign-in. Please try again."); }
}
function firstName(u){
  const m = (u && u.user_metadata) || {};
  return String(m.given_name || (m.full_name || m.name || "").split(" ")[0] || "").slice(0, 24);
}

function enter(user){
  if(uid === user.id && entering) return entering;
  viewHistory.length = 0;
  uid = user.id; authUser = user; authed = true;
  entering = (async () => {
    renderBoot(); go("v-boot", {instant:true, replaceHistory:true});
    try{ await Promise.all([loadProgress(), loadBanks()]); }
    catch(err){ if(uid === user.id){ entering = null; renderBoot(err); } return; }
    if(uid !== user.id) return;   // signed out while loading
    armBackGuard();
    syncChallengeResults().catch(error => console.error("Orbit couldn’t sync challenge results.", error));
    const sharedProfile = readSharedProfile();
    if(sharedProfile){ renderProfile(sharedProfile); return; }
    if(hasCompletedOnboarding()){
      go("v-system", {instant:true, replaceHistory:true});
      return;
    }
    onboarding.initialize(state.onboard || {}, firstName(user));
    go("v-onboard", {instant:true, replaceHistory:true});
  })();
  return entering;
}
function leave(){   // the only way back to the landing page: signing out
  if(!authed) return;
  clearTimeout(saveTimer); saveTimer = null;
  clearInterval(challengePollTimer); challengePollTimer = null;
  viewHistory.length = 0;
  authed = false; uid = null; authUser = null; entering = null;
  state = {onboard:null, courses:{}}; onboarding.reset();
  Object.keys(banks).forEach(k => delete banks[k]); Object.keys(realBank).forEach(k => delete realBank[k]);
  stopTimer(); leaveDuel(); closeSheet(); session = null; practice.session = null; activeCourse = null;
  go("v-landing", {instant:true, replaceHistory:true});
}
async function syncSession(){
  if(!sb) return;
  const {data} = await sb.auth.getSession();
  const u = data && data.session && data.session.user;
  if(u) await enter(u); else if(authed) leave();
}

/* Browser Back: once signed in, it stays inside the app and never reaches the landing page. */
let guardArmed = false;
function armBackGuard(){
  if(guardArmed) return; guardArmed = true;
  let done = false;
  const push = () => { if(done) return; done = true; if(authed){ try{ history.pushState({orbit:"app"}, ""); }catch(e){} } };
  // browsers ignore history entries added before the person has touched the page, so arm on first interaction
  if(navigator.userActivation && navigator.userActivation.hasBeenActive) push();
  else { addEventListener("pointerdown", push, {once:true, passive:true}); addEventListener("keydown", push, {once:true}); }
}
function appBack(){
  if(!viewHistory.length) return;
  if(current === "v-practice" || current === "v-duel") leaveDuel();
  const previous = viewHistory.pop();
  go(previous, {fromHistory:true});
}
addEventListener("popstate", () => {
  if(!authed) return;
  try{ history.pushState({orbit:"app"}, ""); }catch(e){}
  appBack();
});
addEventListener("pageshow", e => {   // restored from the back/forward cache: re-check who is signed in
  if(!e.persisted) return;
  syncSession().catch(() => {});
  if(current === "v-signin") renderSignin();
});

$("navOut").addEventListener("click", async () => {
  const b = $("navOut"); b.disabled = true;
  try{ await flushSave(); }catch(e){}
  try{ if(sb) await sb.auth.signOut({scope:"local"}); }catch(e){}
  b.disabled = false; leave();
});
if(sb) sb.auth.onAuthStateChange((event, sess) => {
  setTimeout(() => {   // deferred: supabase-js must not be called from inside this callback
    if(sess && sess.user) enter(sess.user);
    else if(event === "SIGNED_OUT") leave();
  }, 0);
});

async function boot(){
  const sharedProfile = readSharedProfile();
  if(sharedProfile){ renderProfile(sharedProfile); return; }
  if(!sb){ go("v-landing", {instant:true}); return; }
  try{ await syncSession(); }catch(e){ console.warn("Orbit: couldn’t check the session", e); }
  try{ if(/[?&#](code|error|error_description|access_token)=/.test(location.search + location.hash)) history.replaceState(null, "", location.pathname); }catch(e){}
  if(authed) return;
  if(pendingAuthError){ go("v-signin", {instant:true}); showSigninError("Google sign-in didn’t complete. " + pendingAuthError); }
  else go("v-landing", {instant:true});
}

/* ===================== Boot ===================== */
connectRoom();
boot();

export {};
