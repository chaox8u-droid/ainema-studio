
(()=>{
 const root=document.documentElement;
 const toggle=document.getElementById('motion-toggle');
 const reduced=matchMedia('(prefers-reduced-motion: reduce)');
 let paused=false;
 function sync(){
  const stop=paused||reduced.matches||document.hidden;
  root.toggleAttribute('data-motion-paused',stop);
  toggle.disabled=reduced.matches;
  toggle.setAttribute('aria-pressed',String(paused||reduced.matches));
  toggle.textContent=reduced.matches?'Reduced motion':paused?'Play animations':'Pause animations';
 }
 toggle.addEventListener('click',()=>{paused=!paused;sync()});
 reduced.addEventListener('change',sync);
 document.addEventListener('visibilitychange',sync);
 const cards=document.querySelectorAll('.essay-card');
 if('IntersectionObserver' in window){
  const observer=new IntersectionObserver(entries=>entries.forEach(e=>e.target.classList.toggle('is-in-view',e.isIntersecting)),{rootMargin:'100px'});
  cards.forEach(c=>observer.observe(c));
 }else cards.forEach(c=>c.classList.add('is-in-view'));
 sync();
})();
