/* Small progressive enhancements: keyboard destinations and announced feedback. */
(()=>{
  const main=document.querySelector('main');
  if(main&&!main.hasAttribute('tabindex'))main.setAttribute('tabindex','-1');
  let printDetails=[];
  const preparePrint=()=>{
    printDetails=[...document.querySelectorAll('details:not([open])')];
    printDetails.forEach(el=>el.open=true);
    document.querySelectorAll('img[loading="lazy"]').forEach(img=>img.loading='eager');
  };
  window.addEventListener('beforeprint',preparePrint);
  window.addEventListener('afterprint',()=>{printDetails.forEach(el=>el.open=false);printDetails=[];});
  document.querySelectorAll('[data-access-status],.copy-status').forEach(status=>{
    if(!status.hasAttribute('role'))status.setAttribute('role','status');
    if(!status.hasAttribute('aria-live'))status.setAttribute('aria-live','polite');
    status.setAttribute('aria-atomic','true');
  });
})();
