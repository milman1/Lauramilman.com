(() => {
  const root = document.querySelector('#ring-studio .lmn-studio');
  const find = selector => root?.querySelector(selector);
  const start = find('.lmn-try__start');
  if (!start || start.dataset.ready) return;
  start.dataset.ready = 'true';
  start.hidden = false;
  const canvas = find('canvas'), stage = find('.lmn-try__stage');
  const controls = find('.lmn-try'), views = find('.lmn-try__views');
  const turn = find('[data-turn]'), photo = find('.lmn-high__photo');
  const shape = find('[data-shape]'), weight = find('[data-weight]');
  const metals = controls.querySelectorAll('button');
  let model, metal = metals[0].value;
  function draw() {
    model.build({title:shape.value+' Solitaire',shape:shape.value},Number(weight.value),metal);
    const url = new URL('/pages/ring-builder',location.origin);
    url.search = new URLSearchParams({view:'ring-studio',from:'home',preview:'solitaire',
      shape:shape.value,alloy:metal,weight:weight.value});
    find('[data-continue]').href = url.href;
    find('.lmn-try__note').textContent = weight.value+' ct '+shape.value+' · '+metal+
      '. Illustration only. Studio shows matching carat ranges. Some metals are by request.';
  }
  function show(open) {
    root.classList.toggle('is-trying',open);
    controls.hidden = canvas.hidden = views.hidden = !open;
    photo.hidden = start.hidden = open;
  }
  start.onclick = async () => {
    start.disabled = true;
    start.textContent = 'Loading preview…';
    try {
      if (!window.ringModel) await new Promise((resolve,reject) => {
        const script = document.createElement('script');
        script.src = stage.dataset.renderer;
        script.onload = resolve;
        script.onerror = reject;
        document.head.append(script);
      });
      model ||= window.ringModel(canvas);
      show(true);
      draw();
      canvas.focus({preventScroll:true});
      start.textContent = 'Try the 360° preview';
    } catch {
      show(false);
      start.textContent = 'Retry 360° preview';
    } finally { start.disabled = false; }
  };
  shape.onchange = weight.onchange = draw;
  for (const button of metals) button.onclick = () => {
    metal = button.value;
    for (const option of metals) option.setAttribute('aria-pressed', String(option===button));
    draw();
  };
  turn.onclick = () => model.toggleTurn(active => {
    turn.textContent = active ? 'Stop' : 'Turn 360°';
    turn.setAttribute('aria-pressed',String(active));
  });
  find('[data-reset]').onclick = () => model.view('Angle');
  find('[data-close]').onclick = () => {
    model.stopTurn();
    show(false);
    start.focus({preventScroll:true});
  };
  document.addEventListener('visibilitychange',()=>{if(document.hidden)model?.stopTurn()});
})();
