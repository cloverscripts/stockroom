// Gemeinsames Unterschriftsfeld für den Lager-PC und das exportierte Webformular.
window.StockroomSignature = (canvas, clearButton) => {
  const ctx = canvas.getContext('2d');
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp';
  input.hidden = true;
  const browse = document.createElement('button');
  browse.type = 'button';
  browse.className = 'btn sm';
  browse.textContent = 'Unterschrift aus Datei wählen';
  const actions = document.createElement('div');
  actions.className = 'sig-actions';
  const status = document.createElement('p');
  status.className = 'sig-status';
  status.setAttribute('role', 'status');
  canvas.after(actions, status);
  actions.append(browse, clearButton, input);
  let pointer = null, last, drawn = false, loading = false, revision = 0;
  function clear() {
    revision++; loading = false; drawn = false; pointer = null;
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    input.value = ''; status.textContent = '';
  }
  clear();
  ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#111';
  const point = e => {
    const rect = canvas.getBoundingClientRect();
    return [(e.clientX-rect.left)*canvas.width/rect.width, (e.clientY-rect.top)*canvas.height/rect.height];
  };
  canvas.addEventListener('pointerdown', e => {
    if (pointer !== null || e.button !== 0 || loading) return;
    pointer = e.pointerId; last = point(e); canvas.setPointerCapture(pointer); e.preventDefault();
  });
  canvas.addEventListener('pointermove', e => {
    if (pointer !== e.pointerId) return;
    const pos = point(e);
    if (pos[0] === last[0] && pos[1] === last[1]) return;
    ctx.beginPath(); ctx.moveTo(...last); ctx.lineTo(...pos); ctx.stroke(); last = pos; drawn = true;
  });
  const stop = e => { if (pointer === e.pointerId) pointer = null; };
  canvas.addEventListener('lostpointercapture', stop);
  canvas.addEventListener('pointercancel', stop);
  canvas.addEventListener('pointerup', stop);
  clearButton.onclick = clear;
  browse.onclick = () => input.click();
  input.onchange = async () => {
    const file = input.files[0]; input.value = '';
    if (!file) return;
    const id = ++revision;
    loading = true; pointer = null; status.textContent = 'Bild wird geladen …';
    let bitmap;
    try {
      if (file.size > 20*1024*1024) throw Error('Bitte ein Bild mit höchstens 20 MB wählen.');
      const head = new Uint8Array(await file.slice(0,12).arrayBuffer());
      const prefix = String.fromCharCode(...head);
      if (!(prefix.startsWith('\x89PNG\r\n\x1a\n') || (head[0]===255 && head[1]===216 && head[2]===255) ||
            (prefix.startsWith('RIFF') && prefix.slice(8)==='WEBP'))) throw Error('Bitte PNG, JPG oder WebP wählen.');
      bitmap = await createImageBitmap(file);
      if (id !== revision || !canvas.isConnected) return;
      const preview = document.createElement('canvas');
      preview.width = canvas.width; preview.height = canvas.height;
      const g = preview.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0,0,preview.width,preview.height);
      const scale = Math.min((preview.width-12)/bitmap.width, (preview.height-12)/bitmap.height);
      const w = bitmap.width*scale, h = bitmap.height*scale;
      g.drawImage(bitmap,(preview.width-w)/2,(preview.height-h)/2,w,h);
      const pixels = g.getImageData(0,0,preview.width,preview.height).data;
      let visible = false;
      for (let i=0; i<pixels.length; i+=4) {
        if (Math.min(pixels[i],pixels[i+1],pixels[i+2]) < 242) { visible = true; break; }
      }
      if (!visible) throw Error('Das Bild enthält keine sichtbare Unterschrift.');
      ctx.drawImage(preview,0,0); drawn = true;
      status.textContent = file.name + ' übernommen.';
    } catch (e) {
      if (id === revision) status.textContent = e.name === 'Error' ? e.message : 'Das Bild konnte nicht gelesen werden.';
    } finally { bitmap?.close(); if (id === revision) loading = false; }
  };
  function isEmpty() {
    if (loading) throw Error('Bitte warten, bis das Bild geladen ist.');
    return !drawn;
  }
  function png() {
    if (isEmpty()) return '';
    // Foto auf das bestehende PNG-Limit von Desktop und Webformular bringen.
    let image = canvas;
    let data = image.toDataURL('image/png');
    while (data.length > 390000) {
      const small = document.createElement('canvas');
      small.width = Math.max(1,Math.floor(image.width*.75));
      small.height = Math.max(1,Math.floor(image.height*.75));
      small.getContext('2d').drawImage(image,0,0,small.width,small.height);
      image = small; data = image.toDataURL('image/png');
    }
    return data;
  }
  return {isEmpty, png, clear};
};
