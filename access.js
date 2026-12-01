/* DORAMAX access control - Supabase client-side integration.
   The publishable key is intended for client apps. Never put a service_role/secret key here. */
(() => {
  "use strict";

  // Impede que o fallback local e o script remoto inicializem o app duas vezes.
  if (window.__doramaxAccessLoaded) return;
  window.__doramaxAccessLoaded = true;
  window.__doramaxAccessSource = "local";
  window.__doramaxAccessVersion = "2026.11.28-rewarded-session-v1";

  const SUPABASE_URL = "https://qbwsaahlkovrejwliefv.supabase.co";
  const SUPABASE_KEY = "sb_publishable_IUeH0RsYhkHpsBflAPo1WQ_1VVPbsAK";
  const STORAGE_KEY = "doramax_session_v1";
  const REMOTE_SETTINGS_CACHE_KEY = "doramax_remote_settings_v1";

  // Remove o aviso temporário de teste do topo do aplicativo.
  const TEST_BANNER_TEXT = "DORAMAX: atualização remota funcionando!";
  const cleanBannerText = (value) => String(value || "").replace(/\s+/g, " ").trim();
  const removeTestBanner = (root = document) => {
    const elements = [];
    if (root.nodeType === 1) elements.push(root);
    root.querySelectorAll?.("*").forEach((el) => elements.push(el));
    for (const el of elements) {
      const text = cleanBannerText(el.innerText || el.textContent);
      if (!text.includes(TEST_BANNER_TEXT)) continue;
      const childContains = [...el.children].some((child) =>
        cleanBannerText(child.innerText || child.textContent).includes(TEST_BANNER_TEXT)
      );
      if (childContains) continue;
      let target = el;
      let parent = el.parentElement;
      while (parent && parent !== document.body && parent !== document.documentElement) {
        const marker = ((parent.id || "") + " " +
          (typeof parent.className === "string" ? parent.className : "")).toLowerCase();
        if (/(banner|toast|notice|alert|message|status|test)/.test(marker) &&
            cleanBannerText(parent.innerText || parent.textContent).includes(TEST_BANNER_TEXT)) {
          target = parent;
        }
        parent = parent.parentElement;
      }
      target.remove();
    }
  };
  const installTestBannerCleanup = () => {
    if (!document.documentElement || window.__doramaxBannerCleanup) return;

    // A varredura completa acontece somente na instalação. Depois disso,
    // o observador examina apenas os nós que realmente receberam conteúdo.
    removeTestBanner(document);
    window.__doramaxBannerCleanup = new MutationObserver((records) => {
      const candidates = new Set();
      for (const record of records) {
        if (record.type === "characterData") {
          if (record.target.parentElement) candidates.add(record.target.parentElement);
        }
        for (const node of record.addedNodes) {
          if (node.nodeType === 1) candidates.add(node);
          else if (node.parentElement) candidates.add(node.parentElement);
        }
      }

      // Evita examinar duas vezes uma mesma subárvore quando o navegador
      // reporta alterações tanto no contêiner quanto em seus descendentes.
      for (const candidate of candidates) {
        let parent = candidate.parentElement;
        let coveredByAncestor = false;
        while (parent) {
          if (candidates.has(parent)) {
            coveredByAncestor = true;
            break;
          }
          parent = parent.parentElement;
        }
        if (!coveredByAncestor && candidate.isConnected) removeTestBanner(candidate);
      }
    });
    window.__doramaxBannerCleanup.observe(document.documentElement, {
      childList: true, characterData: true, subtree: true
    });
  };
  installTestBannerCleanup();
  document.addEventListener("DOMContentLoaded", installTestBannerCleanup, { once: true });
  window.addEventListener("load", installTestBannerCleanup, { once: true });

  const feed = document.getElementById("feed");
  let cards = [...document.querySelectorAll("#feed .video")];
  if (!feed || cards.length < 3) return;


  let session = null;
  // O token da sessão é exposto somente para autenticar o envio de diagnósticos.
  // A chave publicável não é segredo e nunca expõe a chave administrativa.
  window.doramaxGetDiagnosticAuthToken = () => session?.access_token || "";
  window.doramaxGetDiagnosticApiKey = () => SUPABASE_KEY;
  let currentUser = null;
  let isAdmin = false;
  let unlocked = false;
  let authMode = "login";

  const apiHeaders = (token) => ({
    "apikey": SUPABASE_KEY,
    "Authorization": "Bearer " + (token || SUPABASE_KEY),
    "Content-Type": "application/json"
  });

  async function api(path, options = {}, token) {
    const response = await fetch(SUPABASE_URL + path, {
      ...options,
      headers: { ...apiHeaders(token), ...(options.headers || {}) }
    });
    const raw = await response.text();
    let data = null;
    try { data = raw ? JSON.parse(raw) : null; } catch (_) { data = raw; }
    if (!response.ok) {
      const message = data && (data.msg || data.message || data.error_description || data.error)
        ? (data.msg || data.message || data.error_description || data.error)
        : "Erro ao comunicar com o servidor (" + response.status + ").";
      throw new Error(message);
    }
    return data;
  }

  let authStateVersion = 0;

  function saveSession(value, options = {}) {
    if (options.preserveCheckVersion !== true) authStateVersion += 1;
    session = value;
    if (value) {
      if (!value.expires_at && value.expires_in) {
        value.expires_at = Math.floor(Date.now() / 1000) + Number(value.expires_in);
      }
      localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
      // Supabase includes the user in its saved session; show that local identity
      // immediately while token and access permissions are revalidated in background.
      if (value.user && typeof value.user === "object") currentUser = value.user;
    } else {
      localStorage.removeItem(STORAGE_KEY);
      currentUser = null;
      isAdmin = false;
      unlocked = false;
    }
    updateLoggedAs();
  }

  function updateLoggedAs() {
    const email = currentUser && currentUser.email || "";
    const metadata = currentUser && currentUser.user_metadata || {};
    const name = metadata.full_name || metadata.name || metadata.display_name || metadata.nome || "";
    window.dispatchEvent(new CustomEvent("doramax:account-state", { detail: { email, name, loggedIn: !!email, isAdmin, unlocked } }));
  }

  async function refreshSessionIfNeeded() {
    if (!session || !session.refresh_token) return;
    const expiresAt = Number(session.expires_at || 0);
    if (expiresAt && expiresAt > Math.floor(Date.now() / 1000) + 60) return;
    try {
      const refreshed = await api("/auth/v1/token?grant_type=refresh_token", {
        method: "POST",
        body: JSON.stringify({ refresh_token: session.refresh_token })
      });
      if (!refreshed || !refreshed.access_token || !refreshed.refresh_token) {
        throw new Error("O Supabase não retornou uma nova sessão válida.");
      }
      saveSession(refreshed, { preserveCheckVersion: true });
    } catch (error) {
      const message = String(error?.message || error || "");
      if (/invalid refresh token|refresh_token_not_found|refresh token not found/i.test(message)) {
        saveSession(null, { preserveCheckVersion: true });
        updateGate();
        throw new Error("Sua sessão expirou. Entre novamente com seu e-mail e senha para acessar sua conta.");
      }
      throw error;
    }
  }

  function addStyles() {
    const style = document.createElement("style");
    style.textContent = `
      .dm-btn{display:block;width:100%;border:0;border-radius:12px;padding:14px 16px;margin:9px 0;background:#e62e49;color:#fff;font-size:15px;font-weight:800}
      .dm-btn.secondary{background:#292929;border:1px solid #555}
      .dm-btn.green{background:#159b60}
      .dm-modal-backdrop{position:fixed!important;inset:0!important;z-index:2147483647!important;display:none;align-items:center;justify-content:center;padding:18px;background:#000d;isolation:isolate;transform:none!important;contain:none!important}
      .dm-modal{width:min(100%,420px);max-height:90dvh;overflow:auto;padding:24px 20px;border:1px solid #ffffff26;border-radius:20px;background:#141414;color:#fff;box-shadow:0 15px 60px #000}
      .dm-modal input{display:block;width:100%;padding:14px;margin:10px 0;border-radius:10px;border:1px solid #555;background:#090909;color:#fff;font-size:16px}
      .dm-modal .dm-small{font-size:12px;color:#aaa}
      .dm-modal .dm-error{color:#ff8292;min-height:18px;font-size:13px}
      .dm-close{float:right;border:0;background:transparent;color:#fff;font-size:25px;padding:0 5px}
      .dm-admin-list{margin-top:16px;text-align:left}
      .dm-user{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 0;border-bottom:1px solid #333;font-size:13px}
      .dm-user button{border:0;border-radius:9px;padding:10px 12px;background:#d71920;color:#fff;font-size:11px;font-weight:800;white-space:normal;min-width:150px}.dm-user{align-items:flex-start}.dm-user span{flex:1;overflow-wrap:anywhere}
      .dm-user button.lock{background:#b52b3f}
      .dm-status{font-size:12px;color:#bbb;margin:8px 0}
      .dm-cover{position:absolute;inset:0;z-index:30;display:flex;align-items:center;justify-content:center;padding:26px;background:rgba(0,0,0,.94);color:#fff;text-align:center;pointer-events:auto}
      .dm-cover-content{width:min(100%,360px);display:flex;flex-direction:column;align-items:center;gap:14px}
      .dm-cover-title{margin:0;font-size:clamp(23px,6vw,32px);font-weight:900;line-height:1.15}
      .dm-cover-description{margin:0;color:#eee;font-size:15px;line-height:1.5}
      .dm-cover-button{width:100%;max-width:340px;min-height:58px;border:0;border-radius:14px;padding:14px 18px;background:#159b60;color:#fff;font-size:16px;font-weight:900;line-height:1.25;box-shadow:0 6px 22px #0009;cursor:pointer}
      .dm-cover-button:disabled{opacity:.65}

      .dm-logged-as{max-width:112px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:9px;font-weight:600;color:#fff;background:#0009;border:1px solid #ffffff30;border-radius:12px;padding:4px 6px;pointer-events:none}
      
    `;
    document.head.appendChild(style);
  }

  function createModal() {
    const backdrop = document.createElement("div");
    backdrop.className = "dm-modal-backdrop";
    backdrop.id = "dmModal";
    backdrop.innerHTML = `
      <section class="dm-modal" role="dialog" aria-modal="true" aria-label="Conta DORAMAX">
        <button class="dm-close" id="dmClose" aria-label="Fechar">×</button>
        <h2 id="dmModalTitle">Entrar no DORAMAX</h2>
        <p id="dmModalDesc">Entre com sua conta para consultar seu acesso.</p>
        <form id="dmAuthForm">
          <input id="dmEmail" type="email" autocomplete="email" placeholder="Seu e-mail" required>
          <input id="dmPassword" type="password" autocomplete="current-password" placeholder="Sua senha" minlength="6" required>
          <button class="dm-btn" id="dmSubmit" type="submit">Entrar</button>
        </form>
        <button class="dm-btn secondary" id="dmSwitch" type="button">Criar uma conta</button>
        <button class="dm-btn secondary" id="dmLogout" type="button" style="display:none">Sair da conta</button>
        <div class="dm-error" id="dmError" role="status"></div>
        <div class="dm-status" id="dmStatus"></div>
        <p class="dm-small" id="dmPaymentInfo">Todos os doramas são gratuitos. Os vídeos são liberados por anúncios premiados durante a sessão.</p>
      </section>`;
    // Mantém o modal fora de stacking contexts criados pelo conteúdo do app/WebView.
    (document.documentElement || document.body).appendChild(backdrop);
    document.getElementById("dmClose").onclick = closeModal;
    backdrop.addEventListener("click", e => { if (e.target === backdrop) closeModal(); });
    document.getElementById("dmSwitch").onclick = () => {
      authMode = authMode === "login" ? "signup" : "login";
      updateAuthMode();
    };
    document.getElementById("dmAuthForm").addEventListener("submit", submitAuth);
    document.getElementById("dmLogout").onclick = logout;
  }

  function updateAuthMode() {
    const signup = authMode === "signup";
    document.getElementById("dmModalTitle").textContent = signup ? "Criar conta" : "Entrar no DORAMAX";
    document.getElementById("dmModalDesc").textContent = signup
      ? "Cadastre seu e-mail e crie uma senha para sua conta DORAMAX."
      : "Entre com sua conta DORAMAX." ;
    document.getElementById("dmSubmit").textContent = signup ? "Criar conta" : "Entrar";
    document.getElementById("dmSwitch").textContent = signup ? "Já tenho uma conta" : "Criar uma conta";
    document.getElementById("dmPassword").autocomplete = signup ? "new-password" : "current-password";
  }

  function openModal(mode = "login") {
    authMode = mode;
    updateAuthMode();
    document.getElementById("dmError").textContent = "";
    const loggedIn = !!(session && currentUser);
    document.getElementById("dmAuthForm").style.display = loggedIn ? "none" : "block";
    document.getElementById("dmSwitch").style.display = loggedIn ? "none" : "block";
    document.getElementById("dmLogout").style.display = loggedIn ? "block" : "none";
    document.getElementById("dmModalTitle").textContent = loggedIn ? "Minha conta" : (mode === "signup" ? "Criar conta" : "Entrar no DORAMAX");
    document.getElementById("dmModalDesc").textContent = loggedIn
      ? "Logado com " + (currentUser.email || "sua conta") + "."
      : (mode === "signup" ? "Cadastre seu e-mail e crie uma senha para usar sua conta e o suporte." : "Entre com sua conta para acessar o suporte.");
    document.getElementById("dmStatus").textContent = loggedIn
      ? "Sua conta está conectada ao DORAMAX."
      : "";
    const paymentInfo = document.getElementById("dmPaymentInfo");
    if (paymentInfo) paymentInfo.hidden = !!(unlocked || isAdmin);
    document.getElementById("dmModal").style.display = "flex";
  }

  function closeModal() {
    document.getElementById("dmModal").style.display = "none";
  }

  function setError(message) {
    document.getElementById("dmError").textContent = message || "";
  }

  // Os desbloqueios existem apenas na memória desta sessão do aplicativo.
  // Ao encerrar o processo e abrir novamente, os conjuntos começam vazios.
  const rewardedUnlockedVideoIds = new Set();
  const rewardedPendingVideoIds = new Set();
  // Conta somente tentativas feitas pelo botão TENTAR NOVAMENTE que retornaram NO_FILL.
  const rewardedNoFillRetryCounts = new Map();
  const rewardedNoFillRetryAllowedIds = new Set();
  const rewardedPendingRetryAttempts = new Map();

  function getRewardedVideoId(card) {
    const frame = card && card.querySelector("iframe");
    if (!frame) return "";
    if (typeof videoId === "function") return videoId(frame);
    const source = frame.dataset.src || frame.getAttribute("src") || "";
    const match = source.match(/youtube\.com\/embed\/([^?&]+)/);
    return match ? decodeURIComponent(match[1]) : "";
  }

  function createGateCover(card) {
    const player = card.querySelector(".player");
    const id = getRewardedVideoId(card);
    if (!player || !id) return;
    const cover = document.createElement("div");
    cover.className = "dm-cover";
    cover.setAttribute("role", "dialog");
    cover.setAttribute("aria-label", "Anúncio premiado para liberar vídeo");

    const content = document.createElement("div");
    content.className = "dm-cover-content";
    const title = document.createElement("h2");
    title.className = "dm-cover-title";
    title.textContent = "LIBERE ESTE VÍDEO GRÁTIS";
    const description = document.createElement("p");
    description.className = "dm-cover-description";
    description.textContent = "Assista a um anúncio premiado para liberar este vídeo durante esta sessão.";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "dm-cover-button";
    button.textContent = "▶ ASSISTIR 1 ANÚNCIO";
    button.addEventListener("click", () => {
      if (rewardedPendingVideoIds.has(id) || rewardedUnlockedVideoIds.has(id)) return;
      const bridge = window.DoramaxAndroid;
      const nativeRewarded = !!(bridge && typeof bridge.requestRewardedVideo === "function");
      if (!nativeRewarded && typeof window.doramaxRequestWebRewardedAd !== "function") {
        description.textContent = "O sistema de anúncio premiado para iOS ainda não foi carregado. Atualize a página e tente novamente.";
        return;
      }
      const isNoFillRetry = rewardedNoFillRetryAllowedIds.has(id);
      const retryAttempt = isNoFillRetry ? (rewardedNoFillRetryCounts.get(id) || 0) + 1 : null;
      rewardedNoFillRetryAllowedIds.delete(id);
      rewardedPendingRetryAttempts.set(id, retryAttempt);
      rewardedPendingVideoIds.add(id);
      button.disabled = true;
      button.textContent = "CARREGANDO ANÚNCIO...";
      description.textContent = isNoFillRetry
        ? "Tentativa " + retryAttempt + "/10: verificando se há anúncio disponível..."
        : "Aguarde o anúncio carregar. O vídeo será liberado após a recompensa.";
      try {
        if (nativeRewarded) {
          bridge.requestRewardedVideo(id);
        } else {
          const started = window.doramaxRequestWebRewardedAd(id);
          if (started !== true) {
            rewardedPendingVideoIds.delete(id);
            rewardedPendingRetryAttempts.delete(id);
            button.disabled = false;
            button.textContent = "TENTAR NOVAMENTE";
            description.textContent = "Anúncio premiado para iOS ainda não configurado. O site precisa de um bloco de anúncio premiado do Google Ad Manager.";
          }
        }
      } catch (error) {
        rewardedPendingVideoIds.delete(id);
        rewardedPendingRetryAttempts.delete(id);
        button.disabled = false;
        button.textContent = "TENTAR NOVAMENTE";
        description.textContent = "Não foi possível abrir o anúncio. Tente novamente.";
      }
    });

    content.append(title, description, button);
    cover.appendChild(content);
    player.appendChild(cover);
  }

  function isRewardedVideoUnlocked(card, id = getRewardedVideoId(card)) {
    return !!id && (
      rewardedUnlockedVideoIds.has(id) ||
      card?.dataset?.doramaxRewardUnlocked === "true" ||
      card?.querySelector("iframe")?.dataset?.doramaxRewardUnlocked === "true"
    );
  }

  function markRewardedVideoUnlocked(id, card) {
    if (!id) return;
    rewardedUnlockedVideoIds.add(id);
    if (card) {
      card.dataset.doramaxRewardUnlocked = "true";
      const frame = card.querySelector("iframe");
      if (frame) frame.dataset.doramaxRewardUnlocked = "true";
      card.querySelector(".dm-cover")?.remove();
    }
  }

  function updateGate() {
    cards = [...document.querySelectorAll("#feed .video")];
    cards.forEach(card => {
      const id = getRewardedVideoId(card);
      card.querySelector(".dm-cover")?.remove();
      if (id && !isRewardedVideoUnlocked(card, id)) createGateCover(card);
    });
  }

  window.doramaxCanPlayCard = function (card) {
    return isRewardedVideoUnlocked(card);
  };
  window.doramaxRefreshAccessGate = updateGate;
  window.doramaxResetRewardSession = function () {
    rewardedUnlockedVideoIds.clear();
    rewardedPendingVideoIds.clear();
    rewardedNoFillRetryCounts.clear();
    rewardedNoFillRetryAllowedIds.clear();
    rewardedPendingRetryAttempts.clear();
    updateGate();
  };

  // Chamado pelo Android somente depois de o AdMob confirmar a recompensa.
  window.doramaxRewardResult = function (videoId, earned, message, noAdAvailable = false) {
    const id = String(videoId || "");
    rewardedPendingVideoIds.delete(id);
    const retryAttempt = rewardedPendingRetryAttempts.get(id);
    rewardedPendingRetryAttempts.delete(id);
    const card = cards.find(item => getRewardedVideoId(item) === id) ||
      [...document.querySelectorAll("#feed .video")].find(item => getRewardedVideoId(item) === id);
    if (earned === true) {
      markRewardedVideoUnlocked(id, card);
      rewardedNoFillRetryCounts.delete(id);
      rewardedNoFillRetryAllowedIds.delete(id);
      updateGate();
      if (card && typeof window.doramaxPlayUnlockedCard === "function") {
        window.doramaxPlayUnlockedCard(card);
      }
      return;
    }

    const cover = card?.querySelector(".dm-cover");
    const button = cover?.querySelector(".dm-cover-button");
    const description = cover?.querySelector(".dm-cover-description");

    // Somente NO_FILL conta. Fechar anúncio sem recompensa, erro de rede,
    // falha ao exibir e outros erros nunca liberam o vídeo por esta regra.
    if (noAdAvailable === true) {
      rewardedNoFillRetryAllowedIds.add(id);
      if (retryAttempt !== null) rewardedNoFillRetryCounts.set(id, retryAttempt);
      const count = rewardedNoFillRetryCounts.get(id) || 0;
      if (count >= 10) {
        // A 10ª tentativa NO_FILL concede o mesmo desbloqueio de uma recompensa.
        // Registra no estado da sessão e no próprio card para o player/observer
        // não voltar a tratar este vídeo como bloqueado durante a reprodução.
        markRewardedVideoUnlocked(id, card);
        rewardedNoFillRetryCounts.delete(id);
        rewardedNoFillRetryAllowedIds.delete(id);
        updateGate();
        if (card && typeof window.doramaxPlayUnlockedCard === "function") {
          window.doramaxPlayUnlockedCard(card);
        }
        return;
      }
      if (button) {
        button.disabled = false;
        button.textContent = "TENTAR NOVAMENTE";
      }
      if (description) {
        description.textContent = (count > 0
          ? "Nenhum anúncio disponível. Tentativas sem anúncio: " + count + "/10. "
          : "Nenhum anúncio disponível neste momento. ")
          + "Toque em TENTAR NOVAMENTE para verificar de novo. Ao chegar a 10 tentativas sem anúncio, este vídeo será liberado automaticamente.\n"
          + "SE O ANÚNCIO NÃO APARECEU, APERTE VÁRIAS VEZES RÁPIDO EM TENTAR NOVAMENTE.";
      }
      return;
    }

    rewardedNoFillRetryAllowedIds.delete(id);
    if (button) {
      button.disabled = false;
      button.textContent = "TENTAR NOVAMENTE";
    }
    if (description) {
      description.textContent = (message || "O vídeo não foi liberado. Assista ao anúncio até receber a recompensa.") +
        "\nA contagem de 10 tentativas só vale quando nenhum anúncio estiver disponível.";
    }
  };

  function applyRemoteSettings(settings) {
    const appConfig = settings.app_config || {};
    const remoteConfig = settings.remote_config || {};
    window.__doramaxAppConfig = appConfig;
    window.__doramaxRemoteConfig = remoteConfig;
    const webAds = remoteConfig.ads || {};
    window.__doramaxWebRewardedAdUnitPath = String(
      remoteConfig.web_rewarded_ad_unit_path ||
      remoteConfig.webRewardedAdUnitPath ||
      webAds.web_rewarded_ad_unit_path ||
      webAds.webRewardedAdUnitPath ||
      ""
    ).trim();

    const accent = remoteConfig.theme && remoteConfig.theme.accentColor;
    if (typeof accent === "string" && /^#[0-9a-f]{6}$/i.test(accent)) {
      document.documentElement.style.setProperty("--accent", accent);
    }

    const hiddenSelectors = remoteConfig.visibility && remoteConfig.visibility.hideSelectors;
    if (Array.isArray(hiddenSelectors)) {
      hiddenSelectors.forEach(selector => {
        if (typeof selector !== "string" || !selector.trim()) return;
        try {
          document.querySelectorAll(selector).forEach(element => { element.style.display = "none"; });
        } catch (error) {
          console.warn("[DORAMAX] Seletor remoto inválido:", selector, error);
        }
      });
    }

    const notice = remoteConfig.notice || {};
    const noticeText = typeof notice.text === "string" ? notice.text.trim() : "";
    if (notice.enabled === true && noticeText && !document.getElementById("dmRemoteNotice")) {
      const banner = document.createElement("div");
      banner.id = "dmRemoteNotice";
      banner.setAttribute("role", "status");
      banner.style.cssText = "position:fixed;z-index:2000;top:0;left:0;right:0;padding:12px 42px 12px 14px;background:#202020;color:#fff;text-align:center;font-size:13px;font-weight:700;box-shadow:0 3px 14px #0009;";
      if (notice.type === "warning") banner.style.background = "#79520b";
      if (notice.type === "error") banner.style.background = "#8b1e2d";
      const message = document.createElement("span");
      message.textContent = noticeText;
      banner.appendChild(message);
      if (notice.dismissible !== false) {
        const close = document.createElement("button");
        close.type = "button";
        close.textContent = "×";
        close.setAttribute("aria-label", "Fechar aviso");
        close.style.cssText = "position:absolute;right:10px;top:4px;border:0;background:transparent;color:#fff;font-size:25px;padding:2px 8px;";
        close.addEventListener("click", () => banner.remove());
        banner.appendChild(close);
      }
      document.body.appendChild(banner);
    }
  }

  async function loadRemoteSettings() {
    // Aplica primeiro a última configuração salva: a tela não depende da rede para iniciar.
    try {
      const cached = localStorage.getItem(REMOTE_SETTINGS_CACHE_KEY);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (parsed && typeof parsed === "object") applyRemoteSettings(parsed);
      }
    } catch (cacheError) {
      console.warn("[DORAMAX] Cache local de configurações indisponível:", cacheError);
    }

    // Atualiza em segundo plano quando houver conexão.
    if (!navigator.onLine) return;
    try {
      const rows = await api("/rest/v1/app_settings?select=key,value&key=in.(app_config,remote_config)", { method: "GET" });
      const settings = Object.fromEntries((Array.isArray(rows) ? rows : []).map(row => [row.key, row.value || {}]));
      const normalized = {
        app_config: settings.app_config || {},
        remote_config: settings.remote_config || {},
        savedAt: Date.now(),
        schemaVersion: 1
      };
      try { localStorage.setItem(REMOTE_SETTINGS_CACHE_KEY, JSON.stringify(normalized)); }
      catch (cacheError) { console.warn("[DORAMAX] Não foi possível salvar as configurações localmente:", cacheError); }
      applyRemoteSettings(normalized);
    } catch (error) {
      console.warn("[DORAMAX] Não foi possível atualizar as configurações do Supabase; mantendo o cache:", error);
    }
  }

  async function performAccessCheck(expectedVersion) {
    if (expectedVersion !== authStateVersion) return false;
    if (!session || !session.access_token) {
      currentUser = null;
      isAdmin = false;
      unlocked = false;
      updateLoggedAs();
      updateGate();
      return;
    }
    try {
      await refreshSessionIfNeeded();
      if (expectedVersion !== authStateVersion || !session || !session.access_token) return false;
      const verifiedUser = await api("/auth/v1/user", { method: "GET" }, session.access_token);
      if (expectedVersion !== authStateVersion || !session || !session.access_token) return false;
      currentUser = verifiedUser;
      updateLoggedAs();
      const uid = currentUser.id;

      // A liberação feita pelo DORAMAX ADM é gravada em access_grants.
      // Ela deve continuar válida mesmo se a consulta separada de admin_users falhar.
      const [grantResult, adminResult] = await Promise.allSettled([
        api("/rest/v1/access_grants?select=is_unlocked&user_id=eq." + encodeURIComponent(uid), { method: "GET" }, session.access_token),
        api("/rest/v1/admin_users?select=user_id&user_id=eq." + encodeURIComponent(uid), { method: "GET" }, session.access_token)
      ]);

      const grantRows = grantResult.status === "fulfilled" ? grantResult.value : [];
      if (expectedVersion !== authStateVersion || !session || !session.access_token) return false;
      const adminRows = adminResult.status === "fulfilled" ? adminResult.value : [];
      isAdmin = Array.isArray(adminRows) && adminRows.length > 0;
      const adminGrant = Array.isArray(grantRows) && grantRows.some(row => row && row.is_unlocked === true);
      unlocked = isAdmin || adminGrant;

      updateLoggedAs();
      updateGate();
      document.getElementById("dmLogout").style.display = "block";

      // Falha isolada na consulta de admin_users não pode revogar nem esconder
      // uma liberação já confirmada em access_grants.
      const paymentInfo = document.getElementById("dmPaymentInfo");
      if (paymentInfo) paymentInfo.hidden = unlocked;
      if (unlocked) {
        document.getElementById("dmStatus").textContent = "Acesso liberado. Aproveite todos os vídeos!";
        setError("");
      } else if (grantResult.status === "rejected") {
        document.getElementById("dmStatus").textContent = "Não foi possível confirmar sua liberação agora. Tente novamente quando a conexão voltar.";
        setError("Falha ao consultar a liberação de acesso: " + (grantResult.reason?.message || "erro desconhecido"));
      } else {
        document.getElementById("dmStatus").textContent = "Conta conectada. Os vídeos são liberados por anúncios premiados.";
        setError("");
      }
    } catch (error) {
      // Uma resposta atrasada de uma sessão anterior não pode sobrescrever o estado atual.
      if (expectedVersion !== authStateVersion) return false;
      // Erro de rede/perfil não apaga a sessão salva nem encerra o login.
      isAdmin = false;
      unlocked = false;
      updateLoggedAs();
      updateGate();
      document.getElementById("dmStatus").textContent = "Não foi possível verificar sua liberação: " + (error.message || "erro desconhecido");
      setError(error.message || "Não foi possível verificar sua conta.");
      return false;
    }
    return true;
  }

  // Compartilha uma única verificação por sessão: o refresh token do Supabase
  // é de uso único, então verificações simultâneas poderiam disputar sua renovação.
  let accessCheckPromise = null;
  let accessCheckVersion = -1;

  async function loadAccess() {
    const requestedVersion = authStateVersion;
    if (accessCheckPromise) {
      if (accessCheckVersion === requestedVersion) return accessCheckPromise;
      try { await accessCheckPromise; } catch (_) {}
      return loadAccess();
    }

    const pending = performAccessCheck(requestedVersion);
    accessCheckPromise = pending;
    accessCheckVersion = requestedVersion;
    try {
      return await pending;
    } finally {
      if (accessCheckPromise === pending) {
        accessCheckPromise = null;
        accessCheckVersion = -1;
      }
    }
  }

  async function submitAuth(event) {
    event.preventDefault();
    setError("");
    const email = document.getElementById("dmEmail").value.trim().toLowerCase();
    const password = document.getElementById("dmPassword").value;
    const signup = authMode === "signup";
    const button = document.getElementById("dmSubmit");
    button.disabled = true;
    button.textContent = "Aguarde...";
    try {
      if (signup) {
        const result = await api("/auth/v1/signup", {
          method: "POST",
          body: JSON.stringify({ email, password })
        });
        if (result && result.access_token) {
          saveSession(result);
          const checked = await loadAccess();
          if (checked && !isAdmin) {
            closeModal();
            updateGate();
            setError("");
          }
        } else {
          authMode = "login";
          updateAuthMode();
          document.getElementById("dmEmail").value = email;
          document.getElementById("dmStatus").textContent = "Cadastro recebido. Se a confirmação por e-mail estiver ativada, confirme seu e-mail e entre na conta. Agora você pode assistir aos vídeos liberados por anúncios premiados.";
          setError("");
        }
      } else {
        const result = await api("/auth/v1/token?grant_type=password", {
          method: "POST",
          body: JSON.stringify({ email, password })
        });
        saveSession(result);
        const accessChecked = await loadAccess();
        if (!accessChecked) {
          // loadAccess already displayed the precise verification error.
        } else {
          closeModal();
          updateGate();
        }
      }
    } catch (error) {
      setError(error.message || "Não foi possível entrar. Confira e-mail e senha.");
    } finally {
      button.disabled = false;
      updateAuthMode();
    }
  }

  async function searchUser() {
    if (!isAdmin || !session) return;
    const email = document.getElementById("dmSearch").value.trim().toLowerCase();
    const target = document.getElementById("dmAdminResult");
    target.textContent = "Buscando...";
    if (!email) { target.textContent = "Digite o e-mail cadastrado."; return; }
    try {
      const profiles = await api("/rest/v1/profiles?select=user_id,email&email=ilike." + encodeURIComponent(email), { method: "GET" }, session.access_token);
      if (!profiles.length) { target.textContent = "Usuário não encontrado. Ele precisa criar uma conta no aplicativo primeiro."; return; }
      target.innerHTML = "";
      for (const profile of profiles) await renderAdminUser(profile, target);
    } catch (error) {
      target.textContent = "Erro ao buscar: " + error.message;
    }
  }

  async function renderAdminUser(profile, target) {
    const grants = await api("/rest/v1/access_grants?select=is_unlocked&user_id=eq." + encodeURIComponent(profile.user_id), { method: "GET" }, session.access_token);
    const isUnlocked = !!(grants[0] && grants[0].is_unlocked);
    const row = document.createElement("div");
    row.className = "dm-user";
    const label = document.createElement("span");
    label.textContent = profile.email + " — " + (isUnlocked ? "ACESSO COMPLETO LIBERADO" : "🔔 AGUARDANDO APROVAÇÃO");
    const button = document.createElement("button");
    button.className = isUnlocked ? "lock" : "";
    button.textContent = isUnlocked ? "BLOQUEAR ACESSO COMPLETO" : "DESBLOQUEAR ACESSO COMPLETO";
    button.onclick = async () => {
      button.disabled = true;
      try {
        await api("/rest/v1/access_grants?user_id=eq." + encodeURIComponent(profile.user_id), {
          method: "PATCH",
          headers: { "Prefer": "return=representation" },
          body: JSON.stringify({ is_unlocked: !isUnlocked })
        }, session.access_token);
        const updated = await api("/rest/v1/access_grants?select=user_id,is_unlocked&user_id=eq." + encodeURIComponent(profile.user_id), { method: "GET" }, session.access_token);
        if (!updated.length || updated[0].is_unlocked !== !isUnlocked) {
          throw new Error("Nenhum registro de acesso foi atualizado. Verifique se o usuário possui registro em access_grants.");
        }
        await listUsers();
      } catch (error) {
        button.disabled = false;
        setError("Não foi possível alterar o acesso: " + error.message);
      }
    };
    row.append(label, button);
    target.appendChild(row);
  }

  async function listUsers() {
    if (!isAdmin || !session) return;
    const target = document.getElementById("dmAdminResult");
    target.textContent = "Carregando usuários...";
    try {
      const profiles = await api("/rest/v1/profiles?select=user_id,email&order=created_at.desc&limit=100", { method: "GET" }, session.access_token);
      const pending = await api("/rest/v1/access_grants?select=user_id&is_unlocked=eq.false", { method: "GET" }, session.access_token);
      const notice = document.getElementById("dmPendingNotice");
      if (notice) notice.textContent = "🔔 " + pending.length + " solicitação(ões) aguardando sua aprovação.";
      target.innerHTML = "";
      if (!profiles.length) { target.textContent = "Ainda não há usuários cadastrados."; return; }
      for (const profile of profiles) await renderAdminUser(profile, target);
    } catch (error) {
      target.textContent = "Erro ao listar: " + error.message;
    }
  }

  async function logout() {
    try {
      if (session && session.access_token) {
        await api("/auth/v1/logout", { method: "POST" }, session.access_token);
      }
    } catch (_) {}
    saveSession(null);
    currentUser = null;
    isAdmin = false;
    unlocked = false;
    document.getElementById("dmAuthForm").style.display = "block";
    document.getElementById("dmSwitch").style.display = "block";
    document.getElementById("dmLogout").style.display = "none";
    updateGate();
    closeModal();
  }


  function installAdminEntry() {
    window.addEventListener("doramax:open-account", () => openModal("login"));
    window.addEventListener("doramax:request-account-state", updateLoggedAs);
  }

  addStyles();
  createModal();
  installAdminEntry();
  updateGate();

  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) saveSession(JSON.parse(saved));
  } catch (_) { saveSession(null); }

  loadAccess();
  loadRemoteSettings();
  setInterval(() => {
    if (!document.hidden && session) {
      loadAccess();
    }
  }, 15000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && session) {
      loadAccess();
    }
  });
})();
