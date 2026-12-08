(()=>{
 const host=document.getElementById('orb-experience');if(!host)return;
 const message=document.getElementById('orb-message'),top=document.getElementById('orb-top'),bottom=document.getElementById('orb-bottom'),motion=document.getElementById('orb-motion');
 const seen=new Set();let step=0,paused=false;
 const notes={measure:'Measurement: count work that is completed and passes acceptance checks.',distribute:'Distribution: whose ownership determines where the gains go?',relate:'Relationships: who actually gets the time that machines save?',govern:'Governance: greater capability calls for clearer permission, responsibility and exit rights.'};
 const stages=[['PHYSICAL','WORK','The core is awake. Explore the four coordinates.'],['BIT','INFORMATION','BIT: a unit for representing information.'],['TOKEN','MODEL INPUT','TOKEN: a unit in a model sequence, distinct from a cryptocurrency.'],['PROKEN','WORK VERIFIED','PROKEN: a proposal in this series connecting accepted work with records of rights.']];
 host.querySelector('.orb-core').addEventListener('click',()=>{step=(step+1)%stages.length;[top.textContent,bottom.textContent,message.textContent]=stages[step];});
 host.querySelectorAll('[data-orb]').forEach(button=>button.addEventListener('click',()=>{seen.add(button.dataset.orb);button.setAttribute('aria-pressed','true');document.getElementById('orb-count').textContent=seen.size+' / 4';message.textContent=notes[button.dataset.orb];if(seen.size===4){host.classList.add('is-awake');top.textContent='HUMAN';bottom.textContent='PURPOSE';message.textContent='Hidden coordinate unlocked: machine productivity should expand human choice.';}}));
 const reduced=matchMedia('(prefers-reduced-motion: reduce)');function sync(){host.classList.toggle('is-paused',paused||reduced.matches||document.hidden);motion.textContent=reduced.matches?'Reduced motion':paused?'Resume rotation':'Pause rotation';motion.setAttribute('aria-pressed',String(paused||reduced.matches));motion.disabled=reduced.matches;}
 motion.addEventListener('click',()=>{paused=!paused;sync()});document.addEventListener('visibilitychange',sync);reduced.addEventListener('change',sync);sync();
 if('IntersectionObserver' in window)new IntersectionObserver(entries=>host.classList.toggle('is-offscreen',!entries[0].isIntersecting),{rootMargin:'100px'}).observe(host);
})();
