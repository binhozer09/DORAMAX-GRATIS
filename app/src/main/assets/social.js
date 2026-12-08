(() => {
  "use strict";
  if (window.__doramaxSocialLoaded) return;
  window.__doramaxSocialLoaded = true;

  const API = "https://qbwsaahlkovrejwliefv.supabase.co";
  const API_KEY = "sb_publishable_IUeH0RsYhkHpsBflAPo1WQ_1VVPbsAK";
  const DEVICE_KEY = "doramax_social_device_v1";
  const GUEST_LIKES_KEY = "doramax_social_guest_likes_v1";
  const USER_LIKES_CACHE_KEY = "doramax_social_user_likes_cache_v1";
  const counts = new Map();
  const liked = new Set();
  window.doramaxGetLikedIds = () => Array.from(liked);
  window.doramaxIsLiked = id => liked.has(String(id || ""));
  let activeUserId = null;
  let likesLoadedForUser = false;
  let refreshPromise = null;

  function uuid() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") return window.crypto.randomUUID();
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, c => {
      const r = Math.random() * 16 | 0;
      return (c === "x" ? r : (r & 3 | 8)).toString(16);
    });
  }
  function deviceId() {
    try {
      let id = localStorage.getItem(DEVICE_KEY);
      if (!id) { id = uuid(); localStorage.setItem(DEVICE_KEY, id); }
      return id;
    } catch (_) { return uuid(); }
  }
  const installId = deviceId();

  function identity() {
    try { return window.doramaxGetSocialIdentity?.() || {}; }
    catch (_) { return {}; }
  }
  function headers(extra = {}) {
    const session = identity();
    return {
      apikey: API_KEY,
      Authorization: "Bearer " + (session.accessToken || API_KEY),
      "Content-Type": "application/json",
      ...extra
    };
  }
  function formatCount(value) {
    const n = Math.max(0, Number(value) || 0);
    if (n >= 1000000) return Math.floor(n / 1000000) + "M";
    if (n >= 1000) return Math.floor(n / 1000) + "K";
    return String(n);
  }
  function videoId(card) {
    const frame = card?.querySelector("iframe");
    const src = frame?.getAttribute("src") || frame?.dataset?.src || "";
    const match = src.match(/youtube\.com\/embed\/([^?&]+)/);
    return match ? decodeURIComponent(match[1]) : "";
  }
  function guestLikes() {
    try {
      const data = JSON.parse(localStorage.getItem(GUEST_LIKES_KEY) || "[]");
      return new Set(Array.isArray(data) ? data : []);
    } catch (_) { return new Set(); }
  }
  function saveGuestLikes(set) {
    try { localStorage.setItem(GUEST_LIKES_KEY, JSON.stringify([...set])); } catch (_) {}
  }
  function cachedUserLikes(userId) {
    try {
      const all = JSON.parse(localStorage.getItem(USER_LIKES_CACHE_KEY) || "{}");
      const ids = all && Array.isArray(all[userId]) ? all[userId] : [];
      return new Set(ids.filter(id => typeof id === "string" && id));
    } catch (_) { return new Set(); }
  }
  function saveUserLikes(userId, set) {
    try {
      const all = JSON.parse(localStorage.getItem(USER_LIKES_CACHE_KEY) || "{}");
      all[userId] = [...set];
      localStorage.setItem(USER_LIKES_CACHE_KEY, JSON.stringify(all));
    } catch (_) {}
  }
  function renderCard(card) {
    const id = videoId(card);
    const controls = card.querySelector(".social-actions");
    if (!controls) return;
    const likeButton = controls.querySelector(".social-like");
    const likeCount = controls.querySelector(".social-like .social-action-count");
    const shareCount = controls.querySelector(".social-share .social-action-count");
    const row = counts.get(id) || { likes_count: 0, shares_count: 0 };
    // Não recria nós de texto quando o valor já está correto: o feed é
    // observado por MutationObserver e essa escrita repetida causava um
    // ciclo infinito de mutações, congelando todos os toques na tela inicial.
    const likeValue = formatCount(row.likes_count);
    const shareValue = formatCount(row.shares_count);
    if (likeCount && likeCount.textContent !== likeValue) likeCount.textContent = likeValue;
    if (shareCount && shareCount.textContent !== shareValue) shareCount.textContent = shareValue;
    const isLiked = liked.has(id);
    if (likeButton) {
      likeButton.classList.toggle("is-liked", isLiked);
      const icon = likeButton.querySelector(".social-action-icon");
      const iconValue = isLiked ? "♥" : "♡";
      if (icon && icon.textContent !== iconValue) icon.textContent = iconValue;
      likeButton.setAttribute("aria-label", isLiked ? "Dorama curtido" : "Curtir dorama");
    }
  }
  function updateVideoCards() {
    document.querySelectorAll("#feed .video").forEach(card => {
      if (card.querySelector(".social-actions")) { renderCard(card); return; }
      const actions = document.createElement("div");
      actions.className = "social-actions";
      actions.innerHTML = '<button class="social-action social-like" type="button" aria-label="Curtir dorama"><svg class="social-action-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78Z"/></svg><span class="social-action-count">0</span></button><button class="social-action social-share" type="button" aria-label="Compartilhar dorama"><svg class="social-action-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.59 13.51 6.83 3.98M15.41 6.51 8.59 10.49"/></svg><span class="social-action-count">0</span></button>';
      const likeButton = actions.querySelector(".social-like");
      const shareButton = actions.querySelector(".social-share");
      likeButton.addEventListener("click", event => {
        event.preventDefault(); event.stopPropagation();
        window.doramaxRevealPlayerControls?.();
        addLike(card, likeButton);
      });
      shareButton.addEventListener("click", event => {
        event.preventDefault(); event.stopPropagation();
        window.doramaxRevealPlayerControls?.();
        shareVideo(card, shareButton);
      });
      card.appendChild(actions);
      renderCard(card);
    });
  }
  async function refreshCounts() {
    if (!navigator.onLine) return;
    if (refreshPromise) return refreshPromise;
    refreshPromise = (async () => {
      try {
        const response = await fetch(API + "/rest/v1/video_social_counts?select=video_id,likes_count,shares_count&limit=1000", {
          headers: headers(), cache: "no-store"
        });
        if (!response.ok) throw new Error("HTTP " + response.status);
        const rows = await response.json();
        if (Array.isArray(rows)) rows.forEach(row => counts.set(row.video_id, row));
        window.doramaxGetLikeCount = id => Number(counts.get(String(id))?.likes_count || 0);
        updateVideoCards();
        window.dispatchEvent(new Event("doramax:counts-updated"));
      } catch (error) {
        console.warn("[DORAMAX] Não foi possível carregar as contagens sociais:", error);
      } finally { refreshPromise = null; }
    })();
    return refreshPromise;
  }
  async function refreshMyLikes() {
    const session = identity();
    const userId = session.userId || null;
    if (userId === activeUserId && likesLoadedForUser) return;
    activeUserId = userId;
    likesLoadedForUser = false;
    liked.clear();
    let loadedSuccessfully = true;
    if (userId) {
      // Mostra o último estado confirmado imediatamente, inclusive sem rede.
      cachedUserLikes(userId).forEach(id => liked.add(id));
      try {
        const response = await fetch(API + "/rest/v1/video_likes?select=video_id&user_id=eq." + encodeURIComponent(userId) + "&limit=1000", {
          headers: headers(), cache: "no-store"
        });
        if (!response.ok) throw new Error("HTTP " + response.status);
        const rows = await response.json();
        liked.clear();
        if (Array.isArray(rows)) rows.forEach(row => { if (row && row.video_id) liked.add(row.video_id); });
        saveUserLikes(userId, liked);
      } catch (error) {
        loadedSuccessfully = false;
        console.warn("[DORAMAX] Não foi possível recuperar as curtidas da conta; mantendo a última cópia salva e tentando novamente:", error);
      }
    } else {
      guestLikes().forEach(id => liked.add(id));
    }
    // Descarta uma resposta atrasada se a conta mudou durante a consulta.
    if ((identity().userId || null) !== userId) return refreshMyLikes();
    likesLoadedForUser = loadedSuccessfully;
    updateVideoCards();
    window.dispatchEvent(new Event('doramax:likes-updated'));
  }
  async function addLike(card, button) {
    const id = videoId(card);
    if (!id || liked.has(id) || button.disabled) return false;
    button.disabled = true;
    const session = identity();
    const payload = session.userId
      ? { video_id: id, user_id: session.userId }
      : { video_id: id, device_id: installId };
    let saved = false;
    try {
      const response = await fetch(API + "/rest/v1/video_likes", {
        method: "POST", headers: headers({ Prefer: "return=minimal" }),
        body: JSON.stringify(payload)
      });
      if (response.status === 201 || response.status === 200) {
        saved = true;
        liked.add(id);
        if (session.userId) saveUserLikes(session.userId, liked); else saveGuestLikes(liked);
        const row = counts.get(id) || { video_id: id, likes_count: 0, shares_count: 0 };
        row.likes_count = Number(row.likes_count || 0) + 1;
        counts.set(id, row);
        window.dispatchEvent(new Event("doramax:counts-updated"));
      } else if (response.status === 409) {
        saved = true;
        liked.add(id);
        if (session.userId) saveUserLikes(session.userId, liked); else saveGuestLikes(liked);
      } else {
        const message = await response.text();
        throw new Error("HTTP " + response.status + " " + message.slice(0, 180));
      }
      renderCard(card);
      window.dispatchEvent(new Event('doramax:likes-updated'));
    } catch (error) {
      console.warn("[DORAMAX] Falha ao registrar curtida:", error);
    } finally { button.disabled = false; }
    return saved;
  }
  window.doramaxAddToMyList = async function (videoIdValue) {
    const id = String(videoIdValue || "").trim();
    if (!id) return false;
    if (liked.has(id)) return true;
    const card = [...document.querySelectorAll("#feed .video")].find(item => videoId(item) === id);
    if (card) {
      const likeButton = card.querySelector(".social-like");
      if (likeButton) return addLike(card, likeButton);
    }
    const session = identity();
    const payload = session.userId ? { video_id: id, user_id: session.userId } : { video_id: id, device_id: installId };
    try {
      const response = await fetch(API + "/rest/v1/video_likes", {
        method: "POST", headers: headers({ Prefer: "return=minimal" }), body: JSON.stringify(payload)
      });
      if (response.status !== 201 && response.status !== 200 && response.status !== 409) {
        throw new Error("HTTP " + response.status + " " + (await response.text()).slice(0, 180));
      }
      liked.add(id);
      if (!session.userId) saveGuestLikes(liked);
      const row = counts.get(id) || { video_id: id, likes_count: 0, shares_count: 0 };
      if (response.status !== 409) row.likes_count = Number(row.likes_count || 0) + 1;
      counts.set(id, row);
      updateVideoCards();
      window.dispatchEvent(new Event("doramax:likes-updated"));
      window.dispatchEvent(new Event("doramax:counts-updated"));
      return true;
    } catch (error) {
      console.warn("[DORAMAX] Não foi possível adicionar à Minha Lista:", error);
      return false;
    }
  };
  async function recordShare(id) {
    const session = identity();
    const payload = session.userId
      ? { video_id: id, user_id: session.userId }
      : { video_id: id, device_id: installId };
    const response = await fetch(API + "/rest/v1/video_shares", {
      method: "POST", headers: headers({ Prefer: "return=minimal" }),
      body: JSON.stringify(payload)
    });
    if (!response.ok) throw new Error("HTTP " + response.status + " " + (await response.text()).slice(0, 180));
    const row = counts.get(id) || { video_id: id, likes_count: 0, shares_count: 0 };
    row.shares_count = Number(row.shares_count || 0) + 1;
    counts.set(id, row);
    const card = [...document.querySelectorAll("#feed .video")].find(item => videoId(item) === id);
    if (card) renderCard(card);
  }
  async function shareVideo(card, button) {
    const id = videoId(card);
    if (!id || button.disabled) return;
    const title = (card.querySelector(".title")?.textContent || "Dorama completo").trim().slice(0, 180);
    button.disabled = true;
    let opened = false;
    try {
      if (window.DoramaxAndroid && typeof window.DoramaxAndroid.shareDorama === "function") {
        opened = window.DoramaxAndroid.shareDorama(title, id) === true;
      } else if (navigator.share) {
        const text = title + "\n\nAssista ao dorama: https://www.youtube.com/watch?v=" + encodeURIComponent(id) +
          "\nBaixe o DORAMAX GRÁTIS: https://doramax-gratis-site.vercel.app/";
        await navigator.share({ title: "DORAMAX GRÁTIS", text });
        opened = true;
      } else {
        const text = title + "\nhttps://www.youtube.com/watch?v=" + encodeURIComponent(id) +
          "\nBaixe o DORAMAX GRÁTIS: https://doramax-gratis-site.vercel.app/";
        if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); opened = true; }
      }
      if (opened) {
        try { await recordShare(id); }
        catch (error) { console.warn("[DORAMAX] Compartilhamento aberto, mas a contagem não foi sincronizada:", error); }
      }
    } catch (error) {
      if (error?.name !== "AbortError") console.warn("[DORAMAX] Não foi possível compartilhar:", error);
    } finally { button.disabled = false; }
  }

  const feed = document.getElementById("feed");
  if (feed) {
    updateVideoCards();
    new MutationObserver(() => updateVideoCards()).observe(feed, { childList: true, subtree: true });
  }
  refreshCounts();
  refreshMyLikes();
  window.addEventListener("doramax:account-state", () => refreshMyLikes());
  window.addEventListener("online", () => { refreshCounts(); refreshMyLikes(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { refreshCounts(); refreshMyLikes(); } });
  window.setInterval(refreshCounts, 60000);
})();