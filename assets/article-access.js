(()=>{
  const editable=target=>target instanceof Element&&!!target.closest('input,textarea,[contenteditable="true"]');
  const english=document.documentElement.lang.toLowerCase().startsWith('en');
  document.addEventListener('copy',event=>{
    if(!editable(event.target)){
      event.preventDefault();
      event.clipboardData?.setData('text/plain','');
    }
  });
  document.addEventListener('cut',event=>{if(!editable(event.target))event.preventDefault()});
  document.querySelectorAll('[data-copy-url]').forEach(button=>button.addEventListener('click',async()=>{
    let status=button.parentElement?.querySelector('[data-access-status]');
    if(!status){
      status=document.createElement('span');
      status.setAttribute('data-access-status','');
      button.after(status);
    }
    status.setAttribute('role','status');
    status.setAttribute('aria-live','polite');
    status.setAttribute('aria-atomic','true');
    try{
      await navigator.clipboard.writeText(location.href);
      status.textContent=english?'Link copied.':'链接已复制';
    }catch{
      status.textContent=english?'Please copy the link from your browser’s address bar.':'请从浏览器地址栏复制链接。';
    }
  }));
  document.querySelectorAll('[data-print-page]').forEach(button=>button.addEventListener('click',async()=>{
    const images=[...document.images];
    images.forEach(img=>img.loading='eager');
    await Promise.race([Promise.allSettled(images.map(img=>img.decode?.())),new Promise(resolve=>setTimeout(resolve,3000))]);
    window.print();
  }));
})();
