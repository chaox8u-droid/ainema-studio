/* Keep local navigation in the selected edition, including dynamically inserted cards. */
(()=>{
  const routes=new Set(window.AINEMA_LANGUAGE_ROUTES||[]);
  const lang=location.pathname.match(/^\/(en|zh)(?:\/|$)/)?.[1]||(document.documentElement.lang.startsWith('zh')?'zh':'en');
  function base(path){path=path.replace(/^\/(en|zh)(?=\/|$)/,'')||'/';path=path.replace(/\/index\.html$/,'/');if(!/\.[^/]+$/.test(path)&&!path.endsWith('/'))path+='/';return path;}
  function rewrite(a){
    if(a.closest('.ainema-language'))return;
    const raw=a.getAttribute('href');if(!raw||raw.startsWith('#'))return;
    let u;try{u=new URL(raw,location.href)}catch{return;}
    if(u.origin!==location.origin)return;
    const path=base(u.pathname);if(!routes.has(path))return;
    const href='/'+lang+path+u.search+u.hash;
    if(raw!==href)a.setAttribute('href',href);
  }
  function update(root){if(root.matches?.('a[href]'))rewrite(root);root.querySelectorAll?.('a[href]').forEach(rewrite);}
  update(document);
  document.querySelectorAll('.ainema-language a[data-language]').forEach(a=>{
    const u=new URL(a.href,location.href);u.search=location.search;u.hash=location.hash;a.href=u.pathname+u.search+u.hash;
    a.addEventListener('click',()=>{const current=new URL(a.href,location.href);current.search=location.search;current.hash=location.hash;a.href=current.pathname+current.search+current.hash;try{localStorage.setItem('ainema-language',a.dataset.language);}catch{}});
  });
  new MutationObserver(records=>{for(const record of records){if(record.type==='attributes')rewrite(record.target);else record.addedNodes.forEach(n=>{if(n.nodeType===1)update(n);});}}).observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['href']});
})();
