(() => {
  "use strict";
  if (window.__doramaxWebRewardedInstalled) return;
  window.__doramaxWebRewardedInstalled = true;
  let gptLoadPromise = null, activeRequest = null, servicesEnabled = false;
  function getAdUnitPath() {
    const remote=window.__doramaxRemoteConfig||{}, ads=remote.ads||{};
    return String(window.__doramaxWebRewardedAdUnitPath||remote.web_rewarded_ad_unit_path||remote.webRewardedAdUnitPath||ads.web_rewarded_ad_unit_path||ads.webRewardedAdUnitPath||"").trim();
  }
  function loadGPT() {
    if(window.googletag&&window.googletag.apiReady)return Promise.resolve();
    if(gptLoadPromise)return gptLoadPromise;
    window.googletag=window.googletag||{cmd:[]};
    gptLoadPromise=new Promise((resolve,reject)=>{
      const script=document.createElement("script");
      script.async=true;script.dataset.doramaxGpt="true";
      script.src="https://securepubads.g.doubleclick.net/tag/js/gpt.js";
      script.onload=()=>resolve();
      script.onerror=()=>reject(new Error("Não foi possível carregar o Google Ad Manager."));
      document.head.appendChild(script);
      window.setTimeout(()=>reject(new Error("Tempo esgotado ao carregar o Google Ad Manager.")),12000);
    });
    return gptLoadPromise;
  }
  function finish(req,earned,message,noFill=false) {
    if(!req||req.finished)return;
    req.finished=true;if(req.timeout)clearTimeout(req.timeout);
    try{
      if(req.pubads&&req.handlers){
        req.pubads.removeEventListener("rewardedSlotReady",req.handlers.ready);
        req.pubads.removeEventListener("rewardedSlotGranted",req.handlers.granted);
        req.pubads.removeEventListener("rewardedSlotClosed",req.handlers.closed);
        req.pubads.removeEventListener("slotRenderEnded",req.handlers.render);
      }
      if(req.slot&&window.googletag&&window.googletag.destroySlots)window.googletag.destroySlots([req.slot]);
    }catch(_){}
    if(activeRequest===req)activeRequest=null;
    window.doramaxRewardResult?.(req.videoId,earned===true,message||"",noFill===true);
  }
  window.doramaxRequestWebRewardedAd=function(videoId){
    const id=String(videoId||"").trim(),path=getAdUnitPath();
    if(!id||activeRequest)return false;
    // Sem bloco configurado ou sem caminho de inventário, tratar como ausência de anúncio.
    // Isso permite que o controle do DORAMAX conte até 10 tentativas NO_FILL e então libere o vídeo.
    if(!path){
      window.setTimeout(()=>window.doramaxRewardResult?.(id,false,"Nenhum anúncio premiado configurado/disponível no momento.",true),0);
      return true;
    }
    const req={videoId:id,slot:null,pubads:null,handlers:null,earned:false,finished:false,timeout:null};
    activeRequest=req;
    loadGPT().then(()=>{
      if(activeRequest!==req||req.finished)return;
      window.googletag.cmd.push(()=>{
        if(activeRequest!==req||req.finished)return;
        try{
          const format=window.googletag.enums?.OutOfPageFormat?.REWARDED;
          if(!format)throw new Error("Formato de anúncio premiado não suportado.");
          const slot=window.googletag.defineOutOfPageSlot(path,format);
          if(!slot)throw new Error("Bloco de anúncio premiado indisponível para esta página.");
          req.slot=slot;req.pubads=window.googletag.pubads();slot.addService(req.pubads);
          req.handlers={
            ready:event=>{if(event.slot!==slot||req.finished)return;try{if(!event.makeRewardedVisible())finish(req,false,"Não foi possível exibir o anúncio. Tente novamente.");}catch(error){finish(req,false,error.message||"Falha ao exibir anúncio.");}},
            granted:event=>{if(event.slot===slot&&!req.finished)req.earned=true;},
            closed:event=>{if(event.slot===slot&&!req.finished)finish(req,req.earned,req.earned?"Recompensa confirmada.":"Anúncio fechado antes de receber a recompensa.");},
            render:event=>{if(event.slot===slot&&event.isEmpty&&!req.finished)finish(req,false,"Nenhum anúncio disponível no momento.",true);}
          };
          req.pubads.addEventListener("rewardedSlotReady",req.handlers.ready);
          req.pubads.addEventListener("rewardedSlotGranted",req.handlers.granted);
          req.pubads.addEventListener("rewardedSlotClosed",req.handlers.closed);
          req.pubads.addEventListener("slotRenderEnded",req.handlers.render);
          if(!servicesEnabled){window.googletag.enableServices();servicesEnabled=true;}
          window.googletag.display(slot);
          req.timeout=setTimeout(()=>finish(req,false,"O anúncio demorou para responder. Verifique a conexão e tente novamente."),25000);
        }catch(error){finish(req,false,error.message||"Falha ao solicitar o anúncio premiado.");}
      });
    }).catch(error=>finish(req,false,error.message||"Falha ao carregar o anúncio premiado."));
    return true;
  };
})();