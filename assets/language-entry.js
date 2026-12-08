/* Explicit locale URLs win; existing Physical AI share URLs stay English. */
(()=>{
  const routes=new Set(window.AINEMA_LANGUAGE_ROUTES||[]);
  let path=location.pathname.replace(/\/index\.html$/,'/');
  if(!/\.[^/]+$/.test(path)&&!path.endsWith('/'))path+='/';
  const match=path.match(/^\/(en|zh)(\/.*)$/);
  const base=match?match[2]:path;
  if(!routes.has(base))return;
  if(match){try{localStorage.setItem('ainema-language',match[1]);}catch{}return;}
  let lang='zh';
  if(base.startsWith('/physical-ai/'))lang='en';
  else{try{if(localStorage.getItem('ainema-language')==='en')lang='en';}catch{}}
  if(lang==='en'){
    const url=new URL(location.href);url.pathname='/en'+base;location.replace(url.href);
  }
})();
