
(()=>{
 const root=document.documentElement;
 const toggle=document.getElementById('motion-toggle');
 const english=document.documentElement.lang.toLowerCase().startsWith('en');
 const labels=english?['Motion reduced','Play motion','Pause motion']:['动态已减少','播放动效','暂停动效'];
 const reduced=matchMedia('(prefers-reduced-motion: reduce)');
 let paused=false;
 function sync(){
  const stop=paused||reduced.matches||document.hidden;
  root.toggleAttribute('data-motion-paused',stop);
  if(!toggle)return;
  toggle.disabled=reduced.matches;
  toggle.setAttribute('aria-pressed',String(paused||reduced.matches));
  toggle.textContent=reduced.matches?labels[0]:paused?labels[1]:labels[2];
 }
 toggle?.addEventListener('click',()=>{paused=!paused;sync()});
 reduced.addEventListener('change',sync);
 document.addEventListener('visibilitychange',sync);
 const cards=document.querySelectorAll('.essay-card');
 if('IntersectionObserver' in window){
  const observer=new IntersectionObserver(entries=>entries.forEach(e=>e.target.classList.toggle('is-in-view',e.isIntersecting)),{rootMargin:'100px'});
  cards.forEach(c=>observer.observe(c));
 }else cards.forEach(c=>c.classList.add('is-in-view'));
 sync();
})();
