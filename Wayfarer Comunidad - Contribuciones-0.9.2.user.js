// ==UserScript==
// @name         Wayfarer Comunidad - Contribuciones
// @namespace    https://wayfarer-comunidad.local/
// @version      0.9.2
// @description  Registro comunitario con control correcto por propuesta
// @match        https://wayfarer.nianticlabs.com/*
// @grant        none
// ==/UserScript==

(function () {
  'use strict';

  /*********************************************************
   * CONFIG
   *********************************************************/
  const GOOGLE_SHEETS_URL =
    'https://script.google.com/macros/s/AKfycbxHvRAWZPYAP9QhWu3hesH161XEET1gRa616SgTvjFyaBec_9kwdzZRjwg2nRBeydpnKQ/exec';

  let currentWayfarerId = null;
  let isSaving = false;

  /*********************************************************
   * USUARIO
   *********************************************************/
  function getUsuario() {
    let user = localStorage.getItem('wf_comunidad_usuario');
    if (!user) {
      user = prompt('Ingrese su usuario comunitario');
      if (!user) throw new Error('Usuario requerido');
      localStorage.setItem('wf_comunidad_usuario', user.trim());
    }
    return user.trim();
  }

  /*********************************************************
   * CSS
   *********************************************************/
  function injectCSS() {
    if (document.getElementById('wf-style')) return;
    const s = document.createElement('style');
    s.id = 'wf-style';
    s.textContent = `
      #wf-community-buttons {
        margin-top: 8px;
        display: flex;
        gap: 8px;
        flex-wrap: wrap;
      }
      .wf-btn {
        padding: 6px 14px;
        border-radius: 16px;
        border: none;
        cursor: pointer;
        color: #fff;
        font-size: 12px;
        font-weight: 600;
        transition: all .2s ease;
      }
      .wf-btn:disabled {
        opacity: 0.65;
        cursor: not-allowed;
      }

      .wf-save { background: #3498db; }
      .wf-reloc { background: #e91e63; }
      .wf-loading { background: #7f8c8d !important; }
      .wf-success,
      .wf-registered { background: #27ae60 !important; }

      /* ===== MODAL REUBICACION ===== */
      #wf-reloc-modal {
        position: fixed;
        inset: 0;
        background: rgba(0,0,0,.65);
        z-index: 99999;
        display: flex;
        align-items: center;
        justify-content: center;
      }
      #wf-reloc-card {
        width: min(900px, 92vw);
        background: #fff;
        border-radius: 14px;
        padding: 12px;
        box-shadow: 0 10px 30px rgba(0,0,0,.35);
      }
      #wf-reloc-head {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 8px;
        margin-bottom: 10px;
      }
      #wf-reloc-head h3 {
        margin: 0;
        font-size: 16px;
      }
      #wf-reloc-close {
        border: none;
        background: #eee;
        border-radius: 10px;
        padding: 6px 10px;
        cursor: pointer;
      }
      #wf-reloc-map {
        width: 100%;
        height: 420px;
        border-radius: 10px;
        overflow: hidden;
        background: #f2f2f2;
      }
      #wf-reloc-footer {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 10px;
        margin-top: 10px;
        flex-wrap: wrap;
      }
      #wf-reloc-coords {
        font-family: monospace;
        font-size: 12px;
        opacity: .85;
      }
      #wf-reloc-actions {
        display: flex;
        gap: 8px;
      }
      #wf-reloc-cancel {
        border: none;
        background: #e5e7eb;
        border-radius: 12px;
        padding: 8px 12px;
        cursor: pointer;
      }
      #wf-reloc-confirm {
        border: none;
        background: #e91e63;
        color: #fff;
        border-radius: 12px;
        padding: 8px 12px;
        cursor: pointer;
        font-weight: 700;
      }
    `;
    document.head.appendChild(s);
  }

  /*********************************************************
   * UTIL
   *********************************************************/
  function getWayfarerId() {
    return new URLSearchParams(location.search).get('id');
  }

  function getProposalImageUrl() {
    const imgs = [...document.querySelectorAll('img')];
    const img = imgs.find(i => i.src && i.src.includes('googleusercontent.com'));
    return img ? img.src : '';
  }

  /*********************************************************
   * BACKEND CHECK (JSONP) POR ID
   *********************************************************/
  function isAlreadyRegistered(wayfarerId) {
    return new Promise(resolve => {
      const cbName = 'wf_check_' + Math.random().toString(36).slice(2);

      const script = document.createElement('script');
      window[cbName] = data => {
        resolve(data && data.registered === true);
        delete window[cbName];
        script.remove();
      };

      script.src = `${GOOGLE_SHEETS_URL}?check=${encodeURIComponent(wayfarerId)}&callback=${cbName}`;
      script.onerror = () => {
        resolve(false);
        delete window[cbName];
        script.remove();
      };

      document.body.appendChild(script);
    });
  }

  /*********************************************************
   * DATOS
   *********************************************************/
  function readData() {
    const pane = document.querySelector('.details-pane');
    if (!pane) return null;

    const paneText = pane.innerText;
    if (/(ACEPTADA|RECHAZADA|DUPLICADA|RETIRADA|REVOCADA)/i.test(paneText)) {
      return null;
    }

    const titulo = pane.querySelector('.details-pane__poiTitle')?.innerText.trim() || '';
    const estado = paneText.match(/EN VOTACIÓN|EN COLA/i)?.[0] || '';
    const tipoText = pane.querySelector('h4')?.innerText.toLowerCase() || '';

    let tipo = 'DESCONOCIDO';
    if (tipoText.includes('propuesta de wayspot')) tipo = 'PROPUESTA_WAYSPOT';
    else if (tipoText.includes('modificación de ubicación')) tipo = 'MODIFICACION_UBICACION';

    const imagen_url = getProposalImageUrl();

    const { lat_original, lng_original, lat_nueva, lng_nueva } =
      extractLocationCoords(pane);

    return {
      wayfarer_id: getWayfarerId(),
      titulo,
      estado,
      tipo,
      lat_original,
      lng_original,
      lat_nueva,
      lng_nueva,
      imagen_url
    };
  }

  /*********************************************************
   * ENVÍO (FORM)
   *********************************************************/
  function send(data, reubicacion, button) {
    if (isSaving) return;
    isSaving = true;

    button.disabled = true;
    button.textContent = '⏳ Guardando...';
    button.classList.add('wf-loading');

    let iframe = document.getElementById('wf_hidden_iframe');
    if (!iframe) {
      iframe = document.createElement('iframe');
      iframe.name = 'wf_hidden_iframe';
      iframe.id = 'wf_hidden_iframe';
      iframe.style.display = 'none';
      document.body.appendChild(iframe);
    }

    const form = document.createElement('form');
    form.method = 'POST';
    form.action = GOOGLE_SHEETS_URL;
    form.target = 'wf_hidden_iframe';

    const payload = {
      ...data,
      reubicacion: reubicacion ? 'SI' : 'NO',
      usuario: getUsuario()
    };

    Object.entries(payload).forEach(([k, v]) => {
      const input = document.createElement('input');
      input.type = 'hidden';
      input.name = k;
      input.value = v ?? '';
      form.appendChild(input);
    });

    document.body.appendChild(form);
    form.submit();
    form.remove();

    setTimeout(() => {
      button.textContent = '✔ Guardado';
      button.classList.remove('wf-loading');
      button.classList.add('wf-success');
      button.disabled = true;
      isSaving = false;
    }, 1200);
  }

  function extractLocationCoords(pane) {
    let lat_original = '';
    let lng_original = '';
    let lat_nueva = '';
    let lng_nueva = '';

    // 1) MODIFICACIÓN DE UBICACIÓN
    const sections = [...pane.querySelectorAll('h5')];
    sections.forEach(h5 => {
      const label = h5.innerText.toLowerCase();
      const nextDiv = h5.nextElementSibling;
      if (!nextDiv) return;

      const text = nextDiv.innerText || '';
      const match = text.match(/\((-?\d+\.\d+),\s*(-?\d+\.\d+)\)/);
      if (!match) return;

      if (label.includes('ubicación de wayspot')) {
        lat_original = match[1];
        lng_original = match[2];
      }
      if (label.includes('tu modificación')) {
        lat_nueva = match[1];
        lng_nueva = match[2];
      }
    });

    // 2) PROPUESTA DE WAYSPOT
    if (!lat_original || !lng_original) {
      const mapEl = pane.querySelector('nia-google-static-map');
      if (mapEl) {
        const style = mapEl.getAttribute('style') || '';
        const urlMatch = style.match(/url\(["']?(https[^"')]+)["']?\)/);
        if (urlMatch) {
          const url = decodeURIComponent(urlMatch[1]);
          const markerMatch = url.match(/markers=[^|]+\|(-?\d+\.\d+),(-?\d+\.\d+)/);
          if (markerMatch) {
            lat_original = markerMatch[1];
            lng_original = markerMatch[2];
          }
        }
      }
    }

    return { lat_original, lng_original, lat_nueva, lng_nueva };
  }

  /*********************************************************
   * MODAL REUBICACIÓN (SIN CAMBIOS FUNCIONALES)
   *********************************************************/
  function openRelocationModal(center, onConfirm) {
    const lat0 = parseFloat(center.lat);
    const lng0 = parseFloat(center.lng);

    if (!Number.isFinite(lat0) || !Number.isFinite(lng0)) {
      alert('❌ No se pudo leer la coordenada original.');
      return;
    }

    document.getElementById('wf-reloc-modal')?.remove();

    const modal = document.createElement('div');
    modal.id = 'wf-reloc-modal';
    modal.innerHTML = `
      <div id="wf-reloc-card">
        <div id="wf-reloc-head">
          <h3>Seleccionar reubicación</h3>
          <button id="wf-reloc-close" type="button">✕</button>
        </div>

        <div id="wf-reloc-map"></div>

        <div id="wf-reloc-footer">
          <div id="wf-reloc-coords">Nueva: (—, —)</div>
          <div id="wf-reloc-actions">
            <button id="wf-reloc-cancel" type="button">Cancelar</button>
            <button id="wf-reloc-confirm" type="button">Confirmar</button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(modal);

    const close = () => modal.remove();

    modal.addEventListener('click', (e) => {
      if (e.target === modal) close();
    });
    modal.querySelector('#wf-reloc-close').onclick = close;
    modal.querySelector('#wf-reloc-cancel').onclick = close;

    const waitMaps = (tries = 0) => new Promise((resolve, reject) => {
      if (window.google && google.maps && typeof google.maps.Map === 'function') return resolve();
      if (tries > 50) return reject(new Error('Google Maps no disponible'));
      setTimeout(() => resolve(waitMaps(tries + 1)), 100);
    });

    waitMaps().then(() => {
      const mapEl = modal.querySelector('#wf-reloc-map');
      const map = new google.maps.Map(mapEl, {
        center: { lat: lat0, lng: lng0 },
        zoom: 19,
        gestureHandling: 'greedy',
        mapTypeId: 'roadmap',
      });

      S2CellDrawer.draw(map, lat0, lng0);

      new google.maps.Marker({
        position: { lat: lat0, lng: lng0 },
        map,
        clickable: false,
        icon: {
          url: 'https://wayfarer.nianticlabs.com/imgpub/marker-orange-64.png',
          scaledSize: new google.maps.Size(64, 64),
          anchor: new google.maps.Point(16, 32)
        },
        title: 'Ubicación original',
      });

      const newMarker = new google.maps.Marker({
        position: { lat: lat0, lng: lng0 },
        map,
        draggable: true,
        icon: {
          url: 'https://wayfarer.nianticlabs.com/imgpub/marker-green-64.png',
          scaledSize: new google.maps.Size(64, 64),
          anchor: new google.maps.Point(16, 32)
        },
        title: 'Nueva ubicación',
      });

      const coordsEl = modal.querySelector('#wf-reloc-coords');
      const updateCoords = () => {
        const p = newMarker.getPosition();
        coordsEl.textContent = `Nueva: (${p.lat().toFixed(7)}, ${p.lng().toFixed(7)})`;
      };
      updateCoords();

      newMarker.addListener('dragend', updateCoords);
      map.addListener('click', (ev) => {
        newMarker.setPosition(ev.latLng);
        updateCoords();
      });

      modal.querySelector('#wf-reloc-confirm').onclick = () => {
        const p = newMarker.getPosition();
        const coords = {
          lat_nueva: p.lat().toFixed(7),
          lng_nueva: p.lng().toFixed(7),
        };
        close();
        onConfirm(coords);
      };
    }).catch(() => {
      alert('❌ No se pudo cargar el mapa en el modal.');
      close();
    });
  }

  /*********************************************************
   * S2 (tu implementación actual)
   *********************************************************/
  const S2CellDrawer = (() => {
    function latLngToPoint(lat, lng) {
      return new google.maps.LatLng(lat, lng);
    }
    function drawCell(map, corners, color) {
      return new google.maps.Polyline({
        path: corners.map(c => latLngToPoint(c.lat, c.lng)),
        strokeColor: color,
        strokeOpacity: 0.9,
        strokeWeight: 2,
        clickable: false,
        map
      });
    }
    return {
      draw(map, lat, lng) {
        if (!window.S2) {
          console.warn('S2 no disponible');
          return;
        }
        const cell17 = S2.S2Cell.FromLatLng(new S2.S2LatLng(lat, lng), 17);
        const cell14 = S2.S2Cell.FromLatLng(new S2.S2LatLng(lat, lng), 14);
        drawCell(map, cell17.getCornerLatLngs(), '#00c853');
        drawCell(map, cell14.getCornerLatLngs(), '#d32f2f');
      }
    };
  })();

  /*********************************************************
   * BOTONES EN CONTRIBUCIONES (solo /new/contributions)
   *********************************************************/
  async function renderButtons() {
    // Importante: NO ejecutar en nominations
  if (
  !location.pathname.includes('/new/nominations') &&
  !location.pathname.includes('/new/contributions')
) return;


    const pane = document.querySelector('.details-pane');
    if (!pane) return;

    const data = readData();

    if (data?.wayfarer_id !== currentWayfarerId) {
      document.getElementById('wf-community-buttons')?.remove();
      currentWayfarerId = data?.wayfarer_id || null;
    }

    if (!data) return;
    if (pane.querySelector('#wf-community-buttons')) return;

    const wrap = document.createElement('div');
    wrap.id = 'wf-community-buttons';

    const btnSave = document.createElement('button');
    btnSave.className = 'wf-btn wf-save';
    btnSave.textContent = 'Guardar';

    isAlreadyRegistered(data.wayfarer_id).then(registered => {
      if (registered) {
        btnSave.textContent = '✔ Ya registrada';
        btnSave.classList.add('wf-registered');
        btnSave.disabled = true;
      }
    });

    btnSave.onclick = () => send(data, false, btnSave);
    wrap.appendChild(btnSave);

    if (data.tipo === 'PROPUESTA_WAYSPOT') {
      const btnRel = document.createElement('button');
      btnRel.className = 'wf-btn wf-reloc';
      btnRel.textContent = '🗺️ Guardar con reubicación';

      btnRel.onclick = () => {
        const d = readData();
        openRelocationModal(
          { lat: d.lat_original, lng: d.lng_original },
          (coords) => {
            d.lat_nueva = coords.lat_nueva;
            d.lng_nueva = coords.lng_nueva;
            send(d, true, btnRel);
          }
        );
      };

      wrap.appendChild(btnRel);
    }

    pane.querySelector('app-submission-tag-set')?.appendChild(wrap);
  }

  /*********************************************************
   * MODAL MAPA – VOTACIÓN (TU FUNCIÓN, SOLO AJUSTADA A GLOBAL)
   *********************************************************/
  window.openReviewMapModal = function openReviewMapModal(data) {
    document.getElementById('wf-review-map-modal')?.remove();

    const modal = document.createElement('div');
    modal.id = 'wf-review-map-modal';
    modal.style.cssText = `
      position: fixed;
      inset: 0;
      background: rgba(0,0,0,.65);
      z-index: 99999;
      display: flex;
      align-items: center;
      justify-content: center;
    `;

    modal.innerHTML = `
      <div style="
        width: min(900px, 92vw);
        background: #fff;
        border-radius: 14px;
        padding: 12px;
      ">
        <div style="display:flex;justify-content:space-between;align-items:center">
          <h3 style="margin:0;font-size:16px">Ubicación registrada</h3>
          <button id="wf-review-map-close">✕</button>
        </div>
        <div id="wf-review-map" style="
          width:100%;
          height:420px;
          margin-top:10px;
          border-radius:10px;
        "></div>
      </div>
    `;

    document.body.appendChild(modal);

    document.getElementById('wf-review-map-close').onclick = () => modal.remove();
    modal.onclick = e => e.target === modal && modal.remove();

    const latO = parseFloat(data.lat_original);
    const lngO = parseFloat(data.lng_original);
    const latN = parseFloat(data.lat_nueva);
    const lngN = parseFloat(data.lng_nueva);

    const wait = setInterval(() => {
      if (!window.google || !google.maps) return;
      clearInterval(wait);

      const map = new google.maps.Map(
        document.getElementById('wf-review-map'),
        {
          center: { lat: latO, lng: lngO },
          zoom: 19,
          mapTypeId: 'roadmap'
        }
      );

      new google.maps.Marker({
        map,
        position: { lat: latO, lng: lngO },
        icon: {
          url: 'https://wayfarer.nianticlabs.com/imgpub/marker-orange-64.png',
          scaledSize: new google.maps.Size(48, 48)
        }
      });

      // Solo si reubicación == SI
      if (String(data.reubicacion || '').trim().toUpperCase() === 'SI' && !isNaN(latN) && !isNaN(lngN)) {
        new google.maps.Marker({
          map,
          position: { lat: latN, lng: lngN },
          icon: {
            url: 'https://wayfarer.nianticlabs.com/imgpub/marker-green-64.png',
            scaledSize: new google.maps.Size(48, 48)
          }
        });
      }
    }, 100);
  };

  /*********************************************************
   * INIT GENERAL
   *********************************************************/
  injectCSS();

// BOTONES solo en NOMINATIONS (y legacy contributions si existiera)
if (
  location.pathname.includes('/new/nominations') ||
  location.pathname.includes('/new/contributions')
) {
  const main = document.querySelector('main') || document.body;
  renderButtons();
  new MutationObserver(renderButtons).observe(main, {
    childList: true,
    subtree: true
  });
}



  /*********************************************************
   * VOTACIÓN – AVISO COMUNIDAD (solo /new/review)
   *********************************************************/
  (function () {
    if (!location.pathname.includes('/new/review')) return;

    let lastCheckedImage = null;
    let checking = false;

    function checkCommunityByImage(imageUrl) {
      return new Promise(resolve => {
        const cb = 'wf_review_' + Math.random().toString(36).slice(2);
        const script = document.createElement('script');

        window[cb] = data => {
          resolve(data || { found: false });
          delete window[cb];
          script.remove();
        };

        script.src =
          `${GOOGLE_SHEETS_URL}?checkImage=${encodeURIComponent(imageUrl)}&callback=${cb}`;
        script.onerror = () => {
          resolve({ found: false });
          delete window[cb];
          script.remove();
        };

        document.body.appendChild(script);
      });
    }

    function getReviewContainer() {
      const h2 = document.querySelector('h2');
      if (!h2) return null;
      // Solo cuando el título real es “Revisar”
      if (h2.innerText.trim() !== 'Revisar') return null;
      return h2.parentElement || null;
    }

    function removeCommunityNotice() {
      document.getElementById('wf-review-notice')?.remove();
    }

    function showLoadingNotice() {
      removeCommunityNotice();
      const container = getReviewContainer();
      if (!container) return;

      const box = document.createElement('div');
      box.id = 'wf-review-notice';
      box.style.cssText = `
        width:100%;
        margin:18px 0;
        padding:18px 24px;
        border-radius:16px;
        border:3px dashed #999;
        background:#f5f5f5;
        font-size:16px;
        font-weight:900;
        color:#555;
      `;
      box.textContent = '⏳ Verificando comunidad Wayfarer Perú…';
      container.appendChild(box);
    }

    function showNotCommunityNotice() {
      removeCommunityNotice();
      const container = getReviewContainer();
      if (!container) return;

      const box = document.createElement('div');
      box.id = 'wf-review-notice';
      box.style.cssText = `
        width:100%;
        margin:20px 0 28px;
        padding:22px 26px;
        border-radius:20px;
        border:4px solid #1976d2;
        background:linear-gradient(135deg,#e3f2fd,#bbdefb);
        color:#0d47a1;
        font-size:20px;
        font-weight:900;
        box-shadow:0 12px 30px rgba(0,0,0,.20);
      `;
      box.textContent = '🔵 Propuesta NO registrada en la Comunidad Wayfarer Perú';
      container.appendChild(box);
    }

    function showCommunityNotice(data) {
      removeCommunityNotice();
      const container = getReviewContainer();
      if (!container) return;

      const isCommunity = data?.found === true;
      const isReport = String(data?.reportar || '').trim().toUpperCase() === 'SI';
      const hasReloc = String(data?.reubicacion || '').trim().toUpperCase() === 'SI';

      // Prioridad: REPORTAR > COMUNIDAD > NO REGISTRADA
      let border = '#2e7d32', bg = 'linear-gradient(135deg,#e8f5e9,#c8e6c9)', icon = '🟢';
      let title = 'Propuesta de la Comunidad Wayfarer Perú';
      let sub = '';

      if (isReport) {
        border = '#c62828';
        bg = 'linear-gradient(135deg,#ffebee,#ffcdd2)';
        icon = '⚠️';
        title = 'PROPUESTA MARCADA PARA REPORTAR';
        sub = 'La comunidad recomienda reportar esta propuesta';
      } else if (!isCommunity) {
        // Si no es comunidad, no usamos este layout
        showNotCommunityNotice();
        return;
      }

      const box = document.createElement('div');
      box.id = 'wf-review-notice';
      box.style.cssText = `
        width:100%;
        margin:20px 0 28px;
        padding:22px 26px;
        border-radius:20px;
        border:4px solid ${border};
        background:${bg};
        color:#333;
        display:flex;
        justify-content:space-between;
        align-items:center;
        gap:24px;
        box-shadow:0 12px 30px rgba(0,0,0,.25);
      `;

      box.innerHTML = `
        <div style="display:flex;align-items:center;gap:18px">
          <div style="
            width:54px;
            height:54px;
            border-radius:50%;
            background:${border};
            display:flex;
            align-items:center;
            justify-content:center;
            color:#fff;
            font-size:28px;
            font-weight:900;
            box-shadow:0 0 0 6px rgba(0,0,0,.06);
          ">${icon}</div>

          <div>
            <div style="font-size:22px;font-weight:900;line-height:1.2">${title}</div>
            ${sub ? `<div style="margin-top:6px;font-size:15px;font-weight:800;opacity:.95">${sub}</div>` : ''}
          </div>
        </div>

        ${
          hasReloc
            ? `<button class="wf-review-map-btn" style="
                border:none;
                background:${border};
                color:#fff;
                padding:14px 22px;
                border-radius:14px;
                cursor:pointer;
                font-size:15px;
                font-weight:900;
                box-shadow:0 6px 14px rgba(0,0,0,.25);
              ">Ver mapa</button>`
            : ''
        }
      `;

      container.appendChild(box);

      const btn = box.querySelector('.wf-review-map-btn');
      if (btn) btn.onclick = () => window.openReviewMapModal(data);
    }

    function watchReviewImage() {
      // Si salimos de /new/review, limpiar
      if (!location.pathname.includes('/new/review')) {
        removeCommunityNotice();
        lastCheckedImage = null;
        checking = false;
        return;
      }

      const img = document.querySelector('img[src*="googleusercontent.com"]');
      if (!img || !img.src) return;

      if (img.src === lastCheckedImage || checking) return;

      lastCheckedImage = img.src;
      checking = true;

      showLoadingNotice();

      checkCommunityByImage(img.src).then(data => {
        checking = false;
        showCommunityNotice(data);
      });
    }

    new MutationObserver(watchReviewImage)
      .observe(document.body, { childList: true, subtree: true });

    setInterval(watchReviewImage, 1200);

  })();

})();
