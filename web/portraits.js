function portrait(img,src){
 img.alt='';img.loading='lazy';img.decoding='async';img.fetchPriority='low';
 img.onerror=()=>{img.removeAttribute('src');img.style.opacity='0'};
 img.onload=()=>{img.style.opacity='1'};
 img.dataset.portrait=src;
 if(portraitObserver)portraitObserver.observe(img);else img.src=src;
 return img
}
const portraitObserver=new IntersectionObserver((entries,watch)=>{
 for(const {target:img,isIntersecting} of entries){
  if(!img.isConnected){watch.unobserve(img);continue}
  if(!isIntersecting)continue;
  watch.unobserve(img);img.src=img.dataset.portrait
 }
});
window.addEventListener('online',()=>{
 for(const img of document.querySelectorAll('img[data-portrait]'))if(!img.hasAttribute('src'))portraitObserver.observe(img)
});
portrait($('emptyImg'),ART.avatar['GLM']);
