// Abre las páginas una por una, a la vista, en una ventana dentro de wol.jw.org
function crearNavegador(textoBoton, alEmpezar) {
  if (location.hostname !== "wol.jw.org") {
    console.error("Abre https://wol.jw.org/es/ y pega esto en la consola de esa página.");
    return null;
  }
  const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
  document.getElementById("disfrute-panel")?.remove();

  const panel = document.createElement("div");
  panel.id = "disfrute-panel";
  panel.style.cssText = "position:fixed;inset:16px;z-index:2147483647;display:flex;flex-direction:column;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 0 0 100vmax #0008";
  const barra = document.createElement("div");
  barra.style.cssText = "display:flex;gap:12px;align-items:center;justify-content:space-between;padding:12px 16px;background:#2f2a24;color:#fff;font:600 14px system-ui";
  const texto = document.createElement("span");
  texto.textContent = "Pulsa el botón para empezar";
  const boton = document.createElement("button");
  boton.textContent = textoBoton;
  boton.style.cssText = "padding:10px 20px;border:0;border-radius:999px;background:#f3e7d2;color:#2f2a24;font:600 14px system-ui;cursor:pointer";
  // Tres ventanas a la vez; más podría hacer que el sitio bloquee
  const marcos = [1, 2, 3].map(() => {
    const marco = document.createElement("iframe");
    marco.style.cssText = "flex:1;height:100%;border:0;border-left:1px solid #ddd";
    return marco;
  });
  const vista = document.createElement("div");
  vista.style.cssText = "flex:1;display:flex;min-height:0";
  vista.append(...marcos);
  barra.append(texto, boton);
  panel.append(barra, vista);
  document.body.appendChild(panel);

  const libres = [...marcos].reverse();
  const cola = [];

  async function abrir(url, selector) {
    const marco = libres.pop() || (await new Promise((r) => cola.push(r)));
    try {
      return await cargar(marco, url, selector);
    } finally {
      const siguiente = cola.shift();
      if (siguiente) siguiente(marco);
      else libres.push(marco);
    }
  }

  // Devuelve una copia de la página ya cargada, o null si no cargó
  async function cargar(marco, url, selector) {
    for (let intento = 1; intento <= 2; intento += 1) {
      const anterior = marco.contentDocument;
      marco.src = url;
      for (let espera = 0; espera < 450; espera += 1) {
        await dormir(100);
        const doc = marco.contentDocument;
        if (!doc || doc === anterior || doc.readyState === "loading" || !doc.querySelector(selector)) continue;
        await dormir(200);
        const listo = marco.contentDocument;
        return {
          doc: new DOMParser().parseFromString(listo.documentElement.outerHTML, "text/html"),
          url: marco.contentWindow.location.href,
        };
      }
      console.warn(`No cargó (intento ${intento} de 2): ${url}`);
    }
    return null;
  }

  const estado = (mensaje) => {
    texto.textContent = mensaje;
    console.log(mensaje);
  };

  boton.onclick = () => {
    boton.remove();
    alEmpezar({ abrir, estado });
  };
  return { abrir, estado };
}
/* global crearNavegador */ // viene de navegador.js, que se copia antes
(function lectorDisfrute() {
  let nav = null;

  const SECCIONES = [
    { id: 1, desde: 1, hasta: 12 },
    { id: 2, desde: 13, hasta: 33 },
    { id: 3, desde: 34, hasta: 47 },
    { id: 4, desde: 48, hasta: 60 },
  ];
  const CALIDAD = "480p";
  const UN_CAPITULO = [31, 57, 63, 64, 65]; // Abdías, Filemón, 2 y 3 Juan, Judas

  const limpio = (s) => String(s || "").replace(/\s+/g, " ").trim();
  const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const absoluta = (u) => new URL(u, "https://wol.jw.org").href;
  const citasLeidas = new Map();

  // Texto de un elemento; las llamadas a notas quedan visibles como [nota a]
  const textoDe = (el) => {
    const copia = el.cloneNode(true);
    copia.querySelectorAll("a.fn").forEach((a) => a.replaceWith(` [nota ${limpio(a.textContent)}]`));
    copia.querySelectorAll(".pageNum, sup, script, style, .screenReaderText").forEach((x) => x.remove());
    return limpio(copia.textContent);
  };

  /* ---------- Notas al pie ---------- */
  async function leerNota(enlace, doc) {
    let nodo = doc.getElementById(`footnote${enlace.dataset.fnid}`);
    if (!nodo) {
      const pagina = await nav.abrir(absoluta(enlace.getAttribute("href")), ".fn-ref");
      nodo = pagina && pagina.doc.querySelector(".fn-ref");
    }
    if (!nodo) return null;
    const copia = nodo.cloneNode(true);
    copia.querySelectorAll(".fn-symbol").forEach((x) => x.remove());
    return { letra: limpio(enlace.textContent), texto: textoDe(copia) };
  }

  /* ---------- Citas bíblicas + notas de estudio ---------- */
  function versiculosPedidos(etiqueta, libro, cap, disponibles) {
    const t = etiqueta.replace(/[–—]/g, "-").replace(/[.;,)\s]+$/, "");
    const cruzada = t.match(/(\d+):(\d+)\s*-\s*(\d+):(\d+)/);
    if (cruzada) {
      return disponibles.filter((v) => (cap !== +cruzada[1] || v >= +cruzada[2]) && (cap !== +cruzada[3] || v <= +cruzada[4]));
    }
    const lista = t.includes(":") ? t.slice(t.lastIndexOf(":") + 1) : (t.match(/\d[\d\s,-]*$/) || [""])[0];
    if (!t.includes(":") && !UN_CAPITULO.includes(libro) && +lista === cap) return disponibles;
    const pedidos = [];
    for (const parte of lista.split(",")) {
      const [a, b] = parte.split("-").map((n) => parseInt(n, 10));
      if (a) for (let v = a; v <= (b || a); v += 1) pedidos.push(v);
    }
    return pedidos;
  }

  // Cada cita se abre una sola vez, aunque se repita
  function leerCita(enlace) {
    const etiqueta = limpio(enlace.textContent);
    // Sin nombre de libro ("12:3") la etiqueta no basta para identificarla
    const clave = /\p{L}{2}.*\d+:\d+/u.test(etiqueta) ? etiqueta : `${enlace.getAttribute("href")} ${etiqueta}`;
    if (!citasLeidas.has(clave)) {
      citasLeidas.set(clave, abrirCita(enlace).then((cita) => {
        if (!cita.versos.length) citasLeidas.delete(clave);
        return cita;
      }));
    }
    return citasLeidas.get(clave);
  }

  async function abrirCita(enlace) {
    const etiqueta = limpio(enlace.textContent);
    const url = absoluta(enlace.getAttribute("href"));
    const fallo = { etiqueta, url, versos: [] };
    nav.estado(`Abriendo cita: ${etiqueta}`);
    const pagina = await nav.abrir(url, "article span.v");
    const m = pagina && pagina.url.match(/\/(\d+)\/(\d+)(?:[?#].*)?$/);
    if (!m) return fallo;
    const libro = +m[1];
    const cap = +m[2];
    const { doc } = pagina;
    const disponibles = [...new Set([...doc.querySelectorAll(`[id^="v${libro}-${cap}-"]`)].map((x) => +x.id.split("-")[2]))];
    const versos = [];

    for (const v of versiculosPedidos(etiqueta, libro, cap, disponibles)) {
      const trozos = [...doc.querySelectorAll(`[id^="v${libro}-${cap}-${v}-"]`)];
      if (!trozos.length) continue;
      const notas = [];
      const textos = [];
      for (const trozo of trozos) {
        for (const fn of trozo.querySelectorAll("a.fn")) {
          const nota = await leerNota(fn, doc);
          if (nota) notas.push(nota);
        }
        const copia = trozo.cloneNode(true);
        copia.querySelectorAll("a.b, a.vl, a.cl, a.vp").forEach((x) => x.remove());
        textos.push(textoDe(copia));
      }
      const estudio = [...doc.querySelectorAll(`.section[data-key="${libro}-${cap}-${v}"] .studyNote p`)].map(textoDe).filter(Boolean);
      versos.push({ numero: v, texto: limpio(textos.join(" ")), notas, estudio });
    }
    return { etiqueta, url, versos };
  }

  /* ---------- Imágenes: se abren y se guardan dentro del archivo ---------- */
  async function incrustar(src) {
    try {
      const img = new Image();
      img.src = src;
      await img.decode();
      const lienzo = document.createElement("canvas");
      lienzo.width = Math.min(img.naturalWidth, 1200);
      lienzo.height = Math.round((img.naturalHeight * lienzo.width) / img.naturalWidth);
      lienzo.getContext("2d").drawImage(img, 0, 0, lienzo.width, lienzo.height);
      return lienzo.toDataURL("image/jpeg", 0.85);
    } catch (e) {
      return src;
    }
  }

  /* ---------- Videos + transcripción ---------- */
  function idVideo(a) {
    let s = `${a.getAttribute("href") || ""} ${a.getAttribute("data-video") || ""}`;
    try { s = decodeURIComponent(s); } catch (e) { /* se usa tal cual */ }
    const doc = s.match(/lank=docid-(\d+)_(\d+)_VIDEO/);
    if (doc) return `docid=${doc[1]}&track=${doc[2]}`;
    const pub = s.match(/lank=pub-([a-zA-Z0-9-]+?)(?:_(\d{6,8}))?_(\d+)_VIDEO/);
    if (pub) return `pub=${pub[1]}${pub[2] ? `&issue=${pub[2]}` : ""}&track=${pub[3]}`;
    const web = s.match(/webpubvid:\/\/\/?\?([^\s&]+(?:&[^\s&]+)*)/);
    return web ? web[1] : null;
  }

  async function transcripcion(url) {
    try {
      const vtt = await (await fetch(url, { credentials: "omit" })).text();
      return limpio(vtt.split(/\r?\n/)
        .filter((l) => l.trim() && !/^WEBVTT|-->|^\d+$/.test(l))
        .join(" ")
        .replace(/<[^>]+>/g, ""));
    } catch (e) {
      return "";
    }
  }

  async function leerVideo(id, enlace) {
    try {
      const api = `https://b.jw-cdn.org/apis/pub-media/GETPUBMEDIALINKS?output=json&langwritten=S&fileformat=mp4&${id}`;
      const datos = await (await fetch(api, { credentials: "omit" })).json();
      const archivos = datos.files.S.MP4;
      const elegido = archivos.find((f) => f.label === CALIDAD) || archivos[archivos.length - 1];
      return {
        titulo: elegido.title,
        url: elegido.file.url,
        texto: elegido.subtitles && elegido.subtitles.url ? await transcripcion(elegido.subtitles.url) : "",
      };
    } catch (e) {
      return { titulo: limpio(enlace.textContent) || "Video", url: "", pagina: enlace.href, texto: "" };
    }
  }

  /* ---------- Armado del HTML ---------- */
  const notaHtml = (n) => `<div class="nota"><b>Nota ${esc(n.letra)}:</b> ${esc(n.texto)}</div>`;

  function citaHtml(c) {
    if (!c.versos.length) return `<div class="cita"><b>${esc(c.etiqueta)}</b> — <a href="${esc(c.url)}">no se pudo leer, abrir en la web</a></div>`;
    const versos = c.versos.map((v) => `<p><sup>${v.numero}</sup> ${esc(v.texto)}</p>${v.notas.map(notaHtml).join("")}${v.estudio.length
      ? `<div class="estudio"><b>Notas de estudio (v. ${v.numero})</b>${v.estudio.map((e) => `<p>${esc(e)}</p>`).join("")}</div>` : ""}`).join("");
    return `<div class="cita"><b>Cita: ${esc(c.etiqueta)}</b>${versos}</div>`;
  }

  function videoHtml(v, codigo) {
    const reproductor = v.url
      ? `<video controls preload="metadata" src="${esc(v.url)}"></video>`
      : `<p><a href="${esc(v.pagina)}">Abrir video en la web</a></p>`;
    const texto = v.texto ? `<div class="transcripcion"><b>Lo que se dice en el video ${codigo}</b><p>${esc(v.texto)}</p></div>` : "";
    return `<div class="video"><b>Video ${codigo}: ${esc(v.titulo)}</b>${reproductor}${texto}</div>`;
  }

  // Todo lo que cuelga de un bloque: notas, citas y videos
  async function extras(el, ctx) {
    let salida = "";
    for (const a of el.querySelectorAll("a.fn")) {
      const nota = await leerNota(a, ctx.doc);
      if (nota) salida += notaHtml(nota);
    }
    for (const a of el.querySelectorAll("a.b")) salida += citaHtml(await leerCita(a));
    for (const a of el.querySelectorAll('a[data-video], a[href*="_VIDEO"]')) {
      const id = idVideo(a);
      if (id && !ctx.videos.has(id)) ctx.videos.set(id, { video: await leerVideo(id, a), marca: `<!--video:${id}-->` });
      else continue;
      salida += ctx.videos.get(id).marca;
    }
    return salida;
  }

  async function leerLeccion(doc, numero) {
    const art = doc.querySelector("article#article") || doc.querySelector("article");
    if (!art) return null;
    const h1 = art.querySelector("h1");
    const titulo = limpio(h1 ? h1.textContent : "") || `Lección ${numero}`;
    const ctx = { doc, videos: new Map() };
    const piezas = [];
    const IGNORAR = /alternatePresentation|screenReaderText|pageNum|footnote|bottomLinks|publicationNav|groupFootnote/i;
    const NO = ["script", "style", "nav", "aside", "form", "button", "select", "input", "textarea", "video", "audio", "iframe", "svg"];

    const recorrer = async (nodo) => {
      for (const el of nodo.children) {
        const tag = el.tagName.toLowerCase();
        const cls = typeof el.className === "string" ? el.className : "";
        if (NO.includes(tag) || IGNORAR.test(cls)) continue;
        if (/^h[2-5]$/.test(tag)) {
          const nivel = { 2: "h3", 3: "h4 class=\"pregunta\"" }[tag[1]] || "h5";
          const texto = textoDe(el);
          if (texto) piezas.push(`<${nivel}>${esc(texto)}</${nivel.split(" ")[0]}>`, await extras(el, ctx));
          continue;
        }
        if (tag === "p") {
          const texto = textoDe(el);
          piezas.push(texto ? `<p>${esc(texto)}</p>` : "", await extras(el, ctx));
          continue;
        }
        if (tag === "ul" || tag === "ol") {
          let items = "";
          for (const li of el.querySelectorAll(":scope > li")) items += `<li>${esc(textoDe(li))}${await extras(li, ctx)}</li>`;
          if (items) piezas.push(`<ul>${items}</ul>`);
          continue;
        }
        if (tag === "figure") {
          const img = el.querySelector("img");
          const cap = el.querySelector("figcaption");
          const src = img ? img.getAttribute("src") : "";
          const desc = limpio((cap ? textoDe(cap) : "") || (img && img.getAttribute("alt")) || "");
          // Las miniaturas de video no hacen falta: ya va el reproductor
          if (src && !el.querySelector("a[data-video]")) {
            piezas.push(`<figure><img src="${esc(await incrustar(absoluta(src)))}" alt="${esc(desc)}"><figcaption>${esc(desc)}</figcaption></figure>`);
          }
          piezas.push(await extras(el, ctx));
          continue;
        }
        await recorrer(el);
      }
    };
    await recorrer(art);

    let cuerpo = piezas.filter(Boolean).join("\n");
    const lista = [...ctx.videos.values()];
    lista.forEach(({ video, marca }, i) => {
      const codigo = `${numero}${lista.length > 1 ? String.fromCharCode(97 + i) : ""}`;
      cuerpo = cuerpo.replace(marca, () => videoHtml(video, codigo));
    });

    return {
      numero,
      titulo,
      html: `<section class="leccion" id="leccion-${numero}">
  <div class="lec-cab">
    <span class="lec-num">Lección ${String(numero).padStart(2, "0")}</span>
    <h2 class="lec-ttl">${esc(titulo)}</h2>
  </div>
${cuerpo}
</section>`,
    };
  }

  const ESTILOS = `
:root { color-scheme: light; }
* { box-sizing: border-box; }
body { margin: 0; background: #fffbf2; color: #352d25; font: 16px/1.72 Georgia, "Times New Roman", serif; }
.hoja { max-width: 760px; margin: 0 auto; padding: 40px 20px 90px; }
.portada { border-bottom: 2px solid #e6d9c3; padding-bottom: 26px; margin-bottom: 26px; }
.obra { font: 600 .7rem/1.4 system-ui, sans-serif; letter-spacing: .16em; text-transform: uppercase; color: #a98a63; margin: 0 0 14px; }
.portada h1 { font-size: 2.1rem; line-height: 1.12; margin: 0 0 8px; }
.rango { font: 500 .85rem/1.5 system-ui, sans-serif; color: #8a7a63; margin: 0; }
.indice { background: #fff; border: 1px solid #e6d9c3; border-radius: 14px; padding: 18px 20px; margin: 0 0 40px; }
.indice-t { font: 700 .64rem/1.4 system-ui, sans-serif; letter-spacing: .12em; text-transform: uppercase; color: #a98a63; margin: 0 0 12px; }
.indice ol { list-style: none; margin: 0; padding: 0; }
.indice li { border-top: 1px solid #f2e9d8; margin: 0; }
.indice li:first-child { border-top: 0; }
.indice a { display: flex; gap: 12px; padding: 7px 0; text-decoration: none; color: #4a4034; font: 400 .9rem/1.45 system-ui, sans-serif; }
.tnum { flex: 0 0 2.1rem; color: #b08a5e; font-weight: 600; }
.leccion { padding: 34px 0 0; }
.leccion + .leccion { border-top: 1px solid #e6d9c3; margin-top: 46px; }
.lec-num { display: inline-block; font: 700 .64rem/1 system-ui, sans-serif; letter-spacing: .14em; text-transform: uppercase; color: #946b45; background: #f3e7d2; border-radius: 999px; padding: 6px 11px; }
.lec-ttl { font-size: 1.65rem; line-height: 1.2; margin: 14px 0 18px; }
h3 { font: 600 1rem/1.35 system-ui, sans-serif; text-transform: uppercase; letter-spacing: .06em; color: #946b45; margin: 34px 0 10px; }
h4 { font: 600 1.02rem/1.4 system-ui, sans-serif; color: #3f3428; margin: 22px 0 8px; }
h4.pregunta { background: #f4ead8; border-radius: 10px; padding: 11px 14px; color: #5c452c; }
h5 { font: 600 .95rem/1.4 system-ui, sans-serif; color: #6b573e; margin: 18px 0 6px; }
p { margin: 0 0 14px; }
ul { margin: 0 0 16px; padding-left: 22px; }
li { margin: 0 0 7px; }
figure { margin: 22px 0; }
figure img, video { display: block; width: 100%; height: auto; border-radius: 12px; }
figcaption { font: 400 .8rem/1.55 system-ui, sans-serif; color: #6f6252; margin-top: 9px; border-left: 3px solid #e6d9c3; padding-left: 11px; }
.cita, .nota, .estudio, .transcripcion { font-size: .92rem; border-radius: 10px; padding: 11px 14px; margin: 0 0 14px; }
.cita { background: #fff; border: 1px solid #e6d9c3; }
.cita p { margin: 6px 0; }
.nota { background: #f3f0ea; }
.estudio { background: #eef4f1; margin: 8px 0; }
.video { margin: 20px 0; }
.video video { margin: 10px 0; background: #000; }
.transcripcion { background: #f6efe2; }
@media print { body { background: #fff; } video { display: none; } .leccion + .leccion { break-before: page; } }
`;

  function documentoSeccion(seccion, lecciones) {
    const indice = lecciones.map((l) => `<li><a href="#leccion-${l.numero}"><span class="tnum">${String(l.numero).padStart(2, "0")}</span><span>${esc(l.titulo)}</span></a></li>`).join("\n      ");
    return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Disfrute de la vida · Sección ${seccion.id}</title>
<style>${ESTILOS}</style>
</head>
<body>
<div class="hoja">
  <header class="portada">
    <p class="obra">¡Disfrute de la vida para siempre! · Curso interactivo de la Biblia</p>
    <h1>Sección ${seccion.id}</h1>
    <p class="rango">Lecciones ${seccion.desde} a ${seccion.hasta} · ${lecciones.length} lecciones</p>
  </header>
  <nav class="indice">
    <p class="indice-t">Lecciones de esta sección</p>
    <ol>
      ${indice}
    </ol>
  </nav>
  <main>
${lecciones.map((l) => l.html).join("\n")}
  </main>
</div>
</body>
</html>`;
  }

  function descargar(texto, nombre) {
    const url = URL.createObjectURL(new Blob([texto], { type: "text/html;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = nombre;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  async function empezar(navegador) {
    nav = navegador;
    const fallos = [];
    let leidas = 0;

    // Cada sección se descarga apenas está lista
    for (const s of SECCIONES) {
      const lecciones = [];
      for (let n = s.desde; n <= s.hasta; n += 1) {
        nav.estado(`Abriendo lección ${n} de 60 (sección ${s.id})`);
        const pagina = await nav.abrir(`https://wol.jw.org/es/wol/d/r4/lp-s/${1102021200 + n}`, "article#article h1");
        // Adelanta las citas de la lección, de a tres
        if (pagina) await Promise.all([...pagina.doc.querySelectorAll("article#article a.b")].map(leerCita));
        const leccion = pagina ? await leerLeccion(pagina.doc, n) : null;
        if (leccion) {
          lecciones.push(leccion);
          leidas += 1;
        } else {
          fallos.push(n);
          console.warn(`Lección ${n}: no se pudo leer.`);
        }
      }
      if (lecciones.length) descargar(documentoSeccion(s, lecciones), `disfrute-de-la-vida-seccion-${s.id}.html`);
    }

    nav.estado(`Listo: ${leidas} de 60 lecciones.` + (fallos.length ? ` Fallaron: ${fallos.join(", ")}.` : ""));
  }

  crearNavegador("Empezar lecciones", empezar);
})();