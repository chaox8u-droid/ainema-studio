(()=>{
 const row=document.querySelector('.proken-fusion');if(!row)return;
 const stage=row.querySelector('.fusion-stage');if(!stage||!stage.animate)return;
 const pieces=[...stage.querySelectorAll('.fusion-piece')];if(pieces.length!==5)return;
 const fine=matchMedia('(hover:hover) and (pointer:fine)'),reduced=matchMedia('(prefers-reduced-motion: reduce)');
 let animations=[],inside=false;
 const duration=1120,ease='cubic-bezier(.22,1,.36,1)';
 function build(){
  const time=animations[0]?.currentTime||0;animations.forEach(a=>a.cancel());
  const w=stage.clientWidth, widths=pieces.map(e=>e.offsetWidth),gap=Math.min(18,w*.045),total=widths.reduce((a,b)=>a+b,0)+gap*2;
  let x=(w-total)/2;const starts=widths.map((v,i)=>{const at=x;x+=v+((i===1||i===2)?gap:0);return at;});
  const scale=parseFloat(getComputedStyle(row.querySelector('.proken-static b')).fontSize)/parseFloat(getComputedStyle(pieces[0]).fontSize),center=(w-(widths[0]+widths[4])*scale)/2;
  animations=pieces.map((el,i)=>{
   const kept=i===0||i===4,end=i===0?center:i===4?center+widths[0]*scale:starts[i]+(i<2?12:-12);
   const initial={transform:`translate3d(${starts[i]}px,-50%,0) scale(1)`,opacity:1};
   const final={transform:`translate3d(${end}px,-50%,0) scale(${kept?scale:1})`,opacity:kept?1:0};
   const a=el.animate([{...initial,offset:0},{...initial,offset:.24,easing:ease},{...final,offset:kept?.94:.64},{...final,offset:1}],{duration,fill:'both',easing:'linear'});a.pause();a.currentTime=Math.min(time,duration);a.onfinish=()=>{if(!inside&&a.playbackRate<0)row.classList.remove('fusion-active')};return a;
  });
  if(inside)animations.forEach(a=>{a.playbackRate=1;a.play()});
  else if(row.classList.contains('fusion-active')&&time>0)animations.forEach(a=>{a.playbackRate=-2.5;a.play()});
 }
 function enter(e){if(e.pointerType==='touch'||!fine.matches||reduced.matches||document.documentElement.hasAttribute('data-motion-paused'))return;inside=true;row.classList.add('fusion-active');animations.forEach(a=>{a.playbackRate=1;a.play()});}
 function leave(){inside=false;
  if(reduced.matches||document.hidden||!fine.matches||document.documentElement.hasAttribute('data-motion-paused')){row.classList.remove('fusion-active');animations.forEach(a=>{a.pause();a.currentTime=0});return;}
  if(!animations.some(a=>a.currentTime>0))row.classList.remove('fusion-active');
  animations.forEach(a=>{if(a.currentTime>0){a.playbackRate=-2.5;a.play()}});
 }
 row.addEventListener('pointerenter',enter);row.addEventListener('pointerleave',leave);document.addEventListener('visibilitychange',()=>{if(document.hidden)leave()});reduced.addEventListener('change',leave);fine.addEventListener('change',leave);
 new MutationObserver(()=>{if(document.documentElement.hasAttribute('data-motion-paused'))leave()}).observe(document.documentElement,{attributes:true,attributeFilter:['data-motion-paused']});
 if('ResizeObserver' in window)new ResizeObserver(build).observe(stage);else window.addEventListener('resize',build,{passive:true});
 build();if(document.fonts)document.fonts.ready.then(build);
})();
