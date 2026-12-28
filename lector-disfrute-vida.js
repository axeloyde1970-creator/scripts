/*!
 * lector-disfrute-vida.js — Lector de las 60 lecciones de
 * "¡Disfrute de la vida para siempre!" (lff) para wol.jw.org.
 *
 * CÓMO SE USA
 *   1. Abre wol.jw.org en el navegador (cualquier página del sitio).
 *   2. Abre la consola (F12 → Consola) y pega TODO este archivo. Pulsa Enter.
 *   3. Espera unos minutos: se descarga disfrute-de-la-vida.zip con 4 HTML,
 *      uno por sección, con las lecciones encadenadas.
 *
 * QUÉ LLEVA CADA HTML
 *   - El texto completo de cada lección, con sus títulos, preguntas y listas.
 *   - Las citas: el texto de los versículos citados y el contenido de las
 *     publicaciones citadas (Atalaya, ¡Despertad!, etc.).
 *   - Las imágenes con su descripción, incrustadas dentro del archivo.
 *   - Los videos con título, duración y enlace directo al MP4.
 *
 * OPCIONES: cambia los valores de OPCIONES aquí abajo antes de pegarlo.
 */
(async function lectorDisfrute() {
  "use strict";

  const OPCIONES = { imagenes: true, citas: true, videos: true };
  const ORIGEN = "https://wol.jw.org";
  const SECCIONES = [
    { id: 1, desde: 1, hasta: 12 },
    { id: 2, desde: 13, hasta: 33 },
    { id: 3, desde: 34, hasta: 47 },
    { id: 4, desde: 48, hasta: 60 },
  ];
  const MAX_CITAS = 14;
  const MAX_IMAGENES = 8;
  const MAX_VIDEOS = 6;
  const MAX_BYTES_IMAGEN = 260000;
  const MAX_TEXTO_DOC = 4500;
  const CONC = 2;

  /* ------------------------------- parser HTML ------------------------------ */

  const VOID = new Set(["area","base","br","col","embed","hr","img","input","link","meta","param","source","track","wbr"]);
  const RAW = new Set(["script", "style", "textarea", "noscript"]);
  const NAMED = {
    amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
    hellip: "…", mdash: "—", ndash: "–", laquo: "«", raquo: "»",
    ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’", middot: "·",
    aacute: "á", eacute: "é", iacute: "í", oacute: "ó", uacute: "ú", ntilde: "ñ",
    Aacute: "Á", Eacute: "É", Iacute: "Í", Oacute: "Ó", Uacute: "Ú", Ntilde: "Ñ",
    uuml: "ü", Uuml: "Ü", ordf: "ª", ordm: "º", deg: "°", times: "×",
  };

  function decodeEntities(s) {
    if (!s || s.indexOf("&") === -1) return s;
    return s.replace(/&(#\d+|#x[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (todo, code) => {
      if (code[0] === "#") {
        const n = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
        return Number.isFinite(n) ? String.fromCodePoint(n) : todo;
      }
      return NAMED[code] ?? todo;
    });
  }

  function parseAttrs(texto) {
    const attrs = {};
    const re = /([^\s=/]+)(?:\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
    let m;
    while ((m = re.exec(texto))) attrs[m[1].toLowerCase()] = decodeEntities(m[3] ?? m[4] ?? m[5] ?? "");
    return attrs;
  }

  function parseHtml(html) {
    const root = { tag: "#root", attrs: {}, children: [] };
    const stack = [root];
    const top = () => stack[stack.length - 1];
    let i = 0;
    const addText = (raw) => {
      if (!raw) return;
      const texto = decodeEntities(raw);
      if (texto) top().children.push({ text: texto });
    };
    while (i < html.length) {
      const lt = html.indexOf("<", i);
      if (lt === -1) { addText(html.slice(i)); break; }
      if (lt > i) addText(html.slice(i, lt));
      if (html.startsWith("<!--", lt)) {
        const end = html.indexOf("-->", lt + 4);
        i = end === -1 ? html.length : end + 3;
        continue;
      }
      const siguiente = html[lt + 1];
      if (siguiente === "!" || siguiente === "?") {
        const end = html.indexOf(">", lt);
        i = end === -1 ? html.length : end + 1;
        continue;
      }
      let j = lt + 1;
      let quote = null;
      while (j < html.length) {
        const ch = html[j];
        if (quote) { if (ch === quote) quote = null; }
        else if (ch === '"' || ch === "'") quote = ch;
        else if (ch === ">") break;
        j += 1;
      }
      const crudo = html.slice(lt + 1, j);
      i = j + 1;
      const cierre = crudo.startsWith("/");
      const cuerpo = cierre ? crudo.slice(1) : crudo;
      const nombre = cuerpo.match(/^([a-zA-Z0-9:-]+)/);
      if (!nombre) continue;
      const tag = nombre[1].toLowerCase();
      if (cierre) {
        for (let k = stack.length - 1; k > 0; k -= 1) {
          if (stack[k].tag === tag) { stack.length = k; break; }
        }
        continue;
      }
      const node = { tag, attrs: parseAttrs(cuerpo.slice(nombre[0].length)), children: [] };
      top().children.push(node);
      if (VOID.has(tag) || cuerpo.trimEnd().endsWith("/")) continue;
      if (RAW.has(tag)) {
        const resto = html.slice(i);
        const m = resto.match(new RegExp("</" + tag + "\\s*>", "i"));
        i = m ? i + m.index + m[0].length : html.length;
        continue;
      }
      stack.push(node);
    }
    return root;
  }

  /* ------------------------------- utilidades ------------------------------- */

  const clean = (s) => String(s || "").replace(/[\u200b\u00ad]/g, "").replace(/\s+/g, " ").replace(/\s+([,.;:!?…»”])/g, "$1").trim();
  const clases = (n) => String((n && n.attrs && n.attrs.class) || "").split(/\s+/).filter(Boolean);

  function find(node, pred) {
    if (!node || node.tag === undefined) return null;
    if (pred(node)) return node;
    for (const child of node.children || []) {
      const hit = find(child, pred);
      if (hit) return hit;
    }
    return null;
  }

  function findAll(node, pred, out = []) {
    if (!node || node.tag === undefined) return out;
    if (pred(node)) out.push(node);
    for (const child of node.children || []) findAll(child, pred, out);
    return out;
  }

  function textoDe(node) {
    let out = "";
    const walk = (n) => {
      if (n.text !== undefined) { out += n.text; return; }
      if (n.tag === "script" || n.tag === "style" || n.tag === "noscript") return;
      if (n.tag === "br") { out += " "; return; }
      for (const c of n.children || []) walk(c);
    };
    for (const c of node.children || []) walk(c);
    return out;
  }

  const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

  const abs = (href) => {
    try { const u = new URL(href, ORIGEN + "/"); return u.href; } catch { return ""; }
  };

  async function mapLimit(items, limit, fn) {
    let i = 0;
    const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (i < items.length) { const item = items[i]; i += 1; await fn(item); }
    });
    await Promise.all(runners);
  }

  async function pedir(url, tipo = "text") {
    const control = new AbortController();
    const t = setTimeout(() => control.abort(), 25000);
    try {
      const res = await fetch(url, { credentials: "omit", signal: control.signal, redirect: "follow" });
      if (!res.ok) return null;
      return tipo === "text" ? await res.text() : res;
    } catch { return null; } finally { clearTimeout(t); }
  }

  async function jsonSeguro(url) {
    const res = await pedir(url, "res");
    if (!res) return null;
    try { return await res.json(); } catch { return null; }
  }

  function base64De(buffer) {
    const bytes = new Uint8Array(buffer);
    let bin = "";
    const paso = 0x8000;
    for (let i = 0; i < bytes.length; i += paso) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + paso));
    return btoa(bin);
  }

  function inlineHtml(node, alAncla) {
    let out = "";
    for (const child of node.children || []) {
      if (child.text !== undefined) { out += esc(child.text); continue; }
      const t = child.tag;
      if (t === "script" || t === "style" || t === "noscript") continue;
      if (t === "br") { out += " "; continue; }
      if (clases(child).includes("pageNum")) continue;
      if (t === "sup") continue;
      if (t === "a") {
        const texto = clean(textoDe(child));
        const marca = alAncla ? alAncla(child, texto) : esc(texto);
        out += marca || "";
        continue;
      }
      if (t === "strong" || t === "b") { out += "<strong>" + inlineHtml(child, alAncla) + "</strong>"; continue; }
      if (t === "em" || t === "i") { out += "<em>" + inlineHtml(child, alAncla) + "</em>"; continue; }
      out += inlineHtml(child, alAncla);
    }
    return out;
  }

  /* ---------------------------------- citas --------------------------------- */

  function parsearReferencia(texto, ultima) {
    const t = clean(texto);
    let m = t.match(/^((?:\d\s*)?[^\d:]{2,30}?)\s*(\d+):(\d+)(?:\s*[-,y]\s*(\d+))?/);
    if (m) return { libro: clean(m[1]), capitulo: Number(m[2]), desde: Number(m[3]), hasta: Number(m[4] || m[3]) };
    m = t.match(/vers[íi]culos?\s+(\d+)(?:\s*(?:y|,|-|a)\s*(\d+))?/i);
    if (m && ultima) return { libro: ultima.libro, capitulo: ultima.capitulo, desde: Number(m[1]), hasta: Number(m[2] || m[1]) };
    return null;
  }

  function textoDeVersiculo(span) {
    const partes = [];
    const walk = (n) => {
      if (n.text !== undefined) { partes.push(n.text); return; }
      const t = n.tag;
      if (t === "script" || t === "style" || t === "sup") return;
      if (t === "br") { partes.push(" "); return; }
      if (t === "a") {
        const cls = clases(n);
        const txt = clean(textoDe(n));
        if (cls.includes("vl") || cls.includes("vn") || cls.includes("study")) return;
        if (/^\d+$/.test(txt) || txt === "+") return;
        partes.push(txt);
        return;
      }
      for (const c of n.children || []) walk(c);
    };
    for (const c of span.children || []) walk(c);
    return clean(partes.join(""));
  }

  function versiculosDe(html, ref) {
    const arbol = parseHtml(html);
    const art = find(arbol, (n) => n.tag === "article") || arbol;
    const capitulos = new Map();
    const spans = findAll(art, (n) => n.tag === "span" && /^v\d+-\d+-\d+-\d+$/.test((n.attrs && n.attrs.id) || ""));
    for (const span of spans) {
      const [, cap, ver] = span.attrs.id.split("-").map(Number);
      const texto = textoDeVersiculo(span);
      if (!texto) continue;
      if (!capitulos.has(cap)) capitulos.set(cap, new Map());
      const mapa = capitulos.get(cap);
      mapa.set(ver, (mapa.get(ver) ? mapa.get(ver) + " " : "") + texto);
    }
    if (!capitulos.size) return [];
    const cap = capitulos.has(ref.capitulo) ? ref.capitulo : [...capitulos.entries()].sort((a, b) => b[1].size - a[1].size)[0][0];
    const mapa = capitulos.get(cap);
    const salida = [];
    const desde = Math.max(1, ref.desde);
    const hasta = Math.min(ref.hasta, desde + 39);
    for (let v = desde; v <= hasta; v += 1) {
      const texto = mapa.get(v);
      if (texto) salida.push({ n: v, texto: clean(texto) });
    }
    return salida;
  }

  async function leerPublicacion(url) {
    const html = await pedir(url);
    if (!html) return null;
    const arbol = parseHtml(html);
    const art = find(arbol, (n) => n.tag === "article") || arbol;
    const h1 = find(art, (n) => n.tag === "h1");
    const info = find(arbol, (n) => n.attrs && n.attrs.id === "documentCitationInformation");
    const fuente = info ? clean(textoDe(info)).slice(0, 160) : "";
    const parrafos = [];
    let largo = 0;
    for (const p of findAll(art, (n) => n.tag === "p")) {
      const t = clean(textoDe(p));
      if (t.length < 40) continue;
      parrafos.push(t);
      largo += t.length;
      if (largo > MAX_TEXTO_DOC || parrafos.length >= 20) break;
    }
    return { titulo: h1 ? clean(textoDe(h1)) : "", fuente, parrafos };
  }

  /* --------------------------------- videos --------------------------------- */

  function datosDeVideo(ref) {
    const q = new URLSearchParams((ref.split("?")[1] || "").replace(/&amp;/g, "&"));
    return { ref, pub: q.get("pub") || "", track: q.get("track") || "", docid: q.get("docid") || "" };
  }

  function datosDeLank(enlace) {
    const m = String(enlace || "").match(/lank=pub-([a-z0-9]+)_(\d+)_(\d+)_VIDEO/i);
    return m ? { pub: m[1], issue: m[2], track: m[3] } : null;
  }

  async function resolverVideo(v) {
    const intentos = [];
    if (v.pub && v.track) intentos.push({ pub: v.pub, track: v.track });
    if (v.docid && v.track) intentos.push({ docid: v.docid, track: v.track });
    const lank = datosDeLank(v.enlace);
    if (lank) intentos.push(lank);
    for (const intento of intentos) {
      const params = new URLSearchParams({ output: "json", fileformat: "MP4", alllangs: "0", langwritten: "S" });
      if (intento.pub) params.set("pub", intento.pub);
      if (intento.docid) params.set("docid", intento.docid);
      if (intento.issue) params.set("issue", intento.issue);
      if (intento.track) params.set("track", intento.track);
      const datos = await jsonSeguro("https://b.jw-cdn.org/apis/pub-media/GETPUBMEDIALINKS?" + params.toString());
      const lista = (datos && datos.files && datos.files.S && datos.files.S.MP4) || [];
      if (!lista.length) continue;
      const elegido = lista.find((f) => (f.frameHeight || 0) >= 480) || lista.find((f) => (f.frameHeight || 0) >= 360) || lista[0];
      return {
        titulo: elegido.title || "",
        duracion: elegido.duration || 0,
        mp4: (elegido.file && elegido.file.url) || "",
        poster: (elegido.trackImage && elegido.trackImage.url) || "",
      };
    }
    return null;
  }

  function mmss(seg) {
    const s = Math.round(Number(seg) || 0);
    if (!s) return "";
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  }

  /* -------------------------------- lecciones ------------------------------- */

  const SALTAR = new Set(["script","style","noscript","textarea","input","select","option","button","form","svg","iframe","video","audio","nav","aside"]);
  const IGNORAR = /alternatePresentation|playerwrapper|screenReaderText|pageNum|tooltip|superscription|groupFootnote|footnoteResult|bottomLinks|publicationNav/;

  async function leerLeccion(numero) {
    const docid = String(1102021200 + Number(numero));
    const html = await pedir(`${ORIGEN}/es/wol/d/r4/lp-s/${docid}`);
    if (!html) throw new Error(`No se pudo abrir la lección ${numero}.`);
    const arbol = parseHtml(html);
    const articulo = find(arbol, (n) => n.tag === "article" && n.attrs && n.attrs.id === "article") || find(arbol, (n) => n.tag === "article");
    if (!articulo) throw new Error(`La lección ${numero} llegó vacía.`);

    const bloques = [];
    const citas = [];
    const porUrl = new Map();
    const videosRef = [];
    const videosPorRef = new Map();
    const colaVideos = [];
    let titulo = "";
    let ultimaRef = null;
    let imagenesUsadas = 0;

    const flushVideos = () => { while (colaVideos.length) bloques.push({ tipo: "video", ref: colaVideos.shift() }); };

    const registrarVideo = (ref, texto, href) => {
      if (!OPCIONES.videos || !ref || videosRef.length >= MAX_VIDEOS) return;
      if (videosPorRef.has(ref)) return;
      const v = datosDeVideo(ref);
      v.texto = clean(texto);
      v.enlace = href ? abs(href) : "";
      videosPorRef.set(ref, v);
      videosRef.push(v);
      colaVideos.push(ref);
    };

    const registrarCita = (href, texto, tipo, marcas) => {
      if (!OPCIONES.citas) return esc(texto);
      const clave = href;
      let cita = porUrl.get(clave);
      if (!cita) {
        if (citas.length >= MAX_CITAS) return esc(texto);
        const ref = tipo === "versiculo" ? parsearReferencia(texto, ultimaRef) : null;
        if (tipo === "versiculo" && ref) ultimaRef = ref;
        cita = { n: citas.length + 1, tipo, titulo: clean(texto), url: abs(href), ref };
        porUrl.set(clave, cita);
        citas.push(cita);
      } else if (texto && texto.length > cita.titulo.length && /\d+:\d+/.test(texto)) {
        cita.titulo = clean(texto);
        if (cita.tipo === "versiculo") cita.ref = parsearReferencia(texto, ultimaRef);
      }
      marcas.push(cita.n);
      return `<sup class="cn">${cita.n}</sup>`;
    };

    const ancla = (a, texto) => {
      const href = (a.attrs && a.attrs.href) || "";
      const dataVideo = (a.attrs && a.attrs["data-video"]) || "";
      if (dataVideo) { registrarVideo(dataVideo, texto, href); return esc(texto); }
      if (!href || texto === "+" || !texto) return esc(texto);
      if (/\/bc\//.test(href)) return registrarCita(href, texto, "versiculo", ancla.marcas);
      if (/\/pc\//.test(href)) return registrarCita(href, texto, "documento", ancla.marcas);
      if (/rslink|finder\?lank=pub-/.test(href)) {
        if (!OPCIONES.citas) return esc(texto);
        const clave = "ref:" + href;
        if (!porUrl.has(clave)) {
          if (citas.length >= MAX_CITAS) return esc(texto);
          const cita = { n: citas.length + 1, tipo: "referencia", titulo: clean(texto), url: abs(href) };
          porUrl.set(clave, cita);
          citas.push(cita);
        }
        const c = porUrl.get(clave);
        ancla.marcas.push(c.n);
        return `<sup class="cn">${c.n}</sup>`;
      }
      return esc(texto);
    };

    const recorrer = (nodo) => {
      for (const child of nodo.children || []) {
        if (child.text !== undefined) continue;
        const t = child.tag;
        if (!t || SALTAR.has(t)) continue;
        if (clases(child).some((c) => IGNORAR.test(c))) continue;

        if (t === "h1") {
          const texto = clean(textoDe(child));
          if (texto && !titulo) titulo = texto;
          continue;
        }
        if (t === "h2" || t === "h3" || t === "h4") {
          const texto = clean(textoDe(child));
          if (texto) bloques.push({ tipo: "titulo", nivel: Number(t[1]), texto });
          continue;
        }
        if (t === "p") {
          ancla.marcas = [];
          const interior = inlineHtml(child, ancla);
          const marcas = ancla.marcas;
          if (clean(interior.replace(/<[^>]+>/g, ""))) bloques.push({ tipo: "parrafo", html: interior, citas: marcas });
          flushVideos();
          continue;
        }
        if (t === "ul" || t === "ol") {
          const items = [];
          for (const li of findAll(child, (n) => n.tag === "li")) {
            ancla.marcas = [];
            const interior = inlineHtml(li, ancla);
            const texto = clean(interior.replace(/<[^>]+>/g, ""));
            if (texto) items.push({ html: interior, citas: ancla.marcas });
          }
          if (items.length) bloques.push({ tipo: "lista", items });
          flushVideos();
          continue;
        }
        if (t === "figure") {
          const conVideo = find(child, (n) => n.tag === "a" && n.attrs && n.attrs["data-video"]);
          if (conVideo) {
            registrarVideo(conVideo.attrs["data-video"], clean(textoDe(conVideo)), conVideo.attrs.href || "");
            flushVideos();
            continue;
          }
          const img = find(child, (n) => n.tag === "img");
          if (!img || !OPCIONES.imagenes) continue;
          const cap = find(child, (n) => n.tag === "figcaption");
          const leyenda = cap ? clean(textoDe(cap)) : "";
          const alt = clean((img.attrs && img.attrs.alt) || "");
          const desc = leyenda || alt;
          const src = abs((img.attrs && img.attrs.src) || "");
          if (!src || !desc || imagenesUsadas >= MAX_IMAGENES) continue;
          imagenesUsadas += 1;
          bloques.push({ tipo: "imagen", src, desc, alt });
          continue;
        }
        if (child.attrs && child.attrs["data-bg-image"]) {
          const desc = clean(child.attrs["data-bg-image-label"] || "");
          const src = abs(child.attrs["data-bg-image"]);
          if (desc && src && OPCIONES.imagenes && imagenesUsadas < MAX_IMAGENES) {
            imagenesUsadas += 1;
            bloques.push({ tipo: "imagen", src, desc, alt: desc });
          }
          recorrer(child);
          continue;
        }
        if (t === "legend") {
          const texto = clean(textoDe(child));
          if (texto) bloques.push({ tipo: "titulo", nivel: 4, texto });
          continue;
        }
        if (t === "label") {
          const texto = clean(textoDe(child));
          if (texto) bloques.push({ tipo: "campo", texto });
          continue;
        }
        recorrer(child);
      }
    };
    recorrer(articulo);
    flushVideos();

    const generico = (t) => !t || /^(vean|vea|ver)\s+el\s+v[ií]deo\.?$/i.test(t) || /^v[ií]deo\.?$/i.test(t);
    for (let k = 0; k < bloques.length; k += 1) {
      const b = bloques[k];
      if (b.tipo !== "video") continue;
      const v = videosPorRef.get(b.ref);
      if (!v || (v.titulo && !generico(v.titulo))) continue;
      for (let m = k + 1; m < Math.min(bloques.length, k + 4); m += 1) {
        const s = bloques[m];
        if (s.tipo !== "parrafo") continue;
        const texto = clean(s.html.replace(/<[^>]+>/g, ""));
        const mm = texto.match(/^VIDEO:\s*(.+)$/i);
        if (mm) { v.titulo = clean(mm[1]); v.texto = ""; break; }
      }
    }

    const cacheDocs = new Map();
    await mapLimit(citas, 3, async (c) => {
      if (c.tipo === "versiculo") {
        const htmlBc = await pedir(c.url);
        if (!htmlBc) return;
        if (c.ref) {
          const versiculos = versiculosDe(htmlBc, c.ref);
          if (versiculos.length) { c.versiculos = versiculos; return; }
        }
        const arbolBc = parseHtml(htmlBc);
        const h1 = find(arbolBc, (n) => n.tag === "h1");
        if (h1) c.nota = `Capítulo de ${clean(textoDe(h1))}`;
      } else if (c.tipo === "documento") {
        if (!cacheDocs.has(c.url)) cacheDocs.set(c.url, await leerPublicacion(c.url));
        const doc = cacheDocs.get(c.url);
        if (doc) c.documento = doc;
      }
    });

    if (OPCIONES.imagenes) {
      await mapLimit(bloques.filter((b) => b.tipo === "imagen"), 2, async (b) => {
        const res = await pedir(b.src, "res");
        if (!res) return;
        const tipo = (res.headers.get("content-type") || "").split(";")[0];
        if (!/^image\//.test(tipo)) return;
        const largo = Number(res.headers.get("content-length") || 0);
        if (largo > MAX_BYTES_IMAGEN) return;
        const buffer = await res.arrayBuffer();
        if (buffer.byteLength > MAX_BYTES_IMAGEN) return;
        b.data = `data:${tipo};base64,${base64De(buffer)}`;
      });
    }

    if (OPCIONES.videos) {
      await mapLimit(videosRef, 2, async (v) => {
        const datos = await resolverVideo(v);
        if (datos) Object.assign(v, datos);
      });
    }

    const etiquetaCita = { versiculo: "Versículos citados", documento: "Cita de una publicación", referencia: "Referencia" };

    const citaHtml = (c) => {
      const partes = [`<div class="cita" data-tipo="${esc(c.tipo)}"><div class="et">${c.n} · ${etiquetaCita[c.tipo] || "Referencia"}</div><div class="tit">${esc(c.titulo)}</div>`];
      for (const v of c.versiculos || []) partes.push(`<p class="v"><b>${esc(v.n)}</b> ${esc(v.texto)}</p>`);
      if (c.nota) partes.push(`<p class="nota-min">${esc(c.nota)}</p>`);
      if (c.documento) {
        if (c.documento.fuente) partes.push(`<div class="dfuente">${esc(c.documento.fuente)}</div>`);
        for (const p of c.documento.parrafos || []) partes.push(`<p>${esc(p)}</p>`);
      }
      partes.push("</div>");
      return partes.join("");
    };

    const citasBloque = (marcas) => {
      const lista = (marcas || []).map((n) => citas.find((c) => c.n === n)).filter(Boolean);
      if (!lista.length) return "";
      return '<div class="citas-parrafo"><div class="et-citas">Citas de este apartado</div>' + lista.map(citaHtml).join("") + "</div>";
    };

    const bloqueHtml = (b) => {
      if (b.tipo === "titulo") {
        if (b.nivel === 2) return `<h3>${esc(b.texto)}</h3>`;
        if (b.nivel === 3) return `<h4 class="pregunta">${esc(b.texto)}</h4>`;
        return `<h5>${esc(b.texto)}</h5>`;
      }
      if (b.tipo === "campo") return `<p class="campo">${esc(b.texto)}</p>`;
      if (b.tipo === "parrafo") return `<p>${b.html}</p>${citasBloque(b.citas)}`;
      if (b.tipo === "lista") {
        return "<ul>" + b.items.map((i) => `<li>${i.html}${citasBloque(i.citas).replace('<div class="citas-parrafo">', '<div class="citas-parrafo anidada">')}</li>`).join("") + "</ul>";
      }
      if (b.tipo === "imagen") {
        const src = b.data || b.src;
        return '<figure class="figura"><img src="' + esc(src) + '" alt="' + esc(b.desc || "") + '"><figcaption>' + esc(b.desc) + "</figcaption></figure>";
      }
      if (b.tipo === "video") {
        const v = videosPorRef.get(b.ref) || {};
        const tituloVideo = v.titulo || (generico(v.texto) ? "Video" : v.texto) || "Video";
        const duracion = mmss(v.duracion);
        const meta = [duracion, v.texto && !generico(v.texto) && v.texto !== tituloVideo ? v.texto : ""].filter(Boolean).join(" · ");
        const enlace = v.mp4 || v.enlace || "";
        return '<figure class="video">' +
          (v.mp4 ? `<video controls preload="none" playsinline src="${esc(v.mp4)}"${v.poster ? ` poster="${esc(v.poster)}"` : ""}></video>` : '<div class="video-sin"><span>Video de jw.org</span></div>') +
          '<figcaption><span class="vtag">Video</span><strong>' + esc(tituloVideo) + "</strong>" +
          (meta ? `<span class="vmeta">${esc(meta)}</span>` : "") +
          (enlace ? `<span class="vurl">${esc(enlace)}</span>` : "") +
          "</figcaption></figure>";
      }
      return "";
    };

    const cuerpo = bloques.map(bloqueHtml).join("\n");
    return {
      numero: Number(numero),
      titulo: titulo || `Lección ${numero}`,
      html: `<section class="leccion" id="leccion-${numero}" data-leccion="${numero}">
  <div class="lec-cab">
    <span class="lec-num">Lección ${String(numero).padStart(2, "0")}</span>
    <h2 class="lec-ttl">${esc(titulo || `Lección ${numero}`)}</h2>
  </div>
${cuerpo}
</section>`,
    };
  }

  /* ------------------------------ documento HTML ---------------------------- */

  const ESTILOS = `
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #fffbf2; color: #352d25; font: 16px/1.72 Georgia, "Times New Roman", serif; }
  .hoja { max-width: 760px; margin: 0 auto; padding: 40px 20px 90px; }
  .portada { border-bottom: 2px solid #e6d9c3; padding-bottom: 26px; margin-bottom: 26px; }
  .obra { font: 600 .7rem/1.4 system-ui, -apple-system, sans-serif; letter-spacing: .16em; text-transform: uppercase; color: #a98a63; margin: 0 0 14px; }
  .portada h1 { font-size: 2.1rem; line-height: 1.12; margin: 0 0 8px; letter-spacing: -.015em; }
  .rango { font: 500 .85rem/1.5 system-ui, sans-serif; color: #8a7a63; margin: 0; }
  .aviso { font: 400 .78rem/1.5 system-ui, sans-serif; color: #9c8b73; margin: 14px 0 0; border-left: 3px solid #e6d9c3; padding-left: 10px; }
  .indice { background: #fff; border: 1px solid #e6d9c3; border-radius: 14px; padding: 18px 20px; margin: 0 0 40px; }
  .indice-t { font: 700 .64rem/1.4 system-ui, sans-serif; letter-spacing: .12em; text-transform: uppercase; color: #a98a63; margin: 0 0 12px; }
  .indice ol { list-style: none; margin: 0; padding: 0; }
  .indice li { border-top: 1px solid #f2e9d8; }
  .indice li:first-child { border-top: 0; }
  .indice a { display: flex; gap: 12px; padding: 7px 0; text-decoration: none; color: #4a4034; font: 400 .9rem/1.45 system-ui, sans-serif; }
  .indice a:hover { color: #946b45; }
  .tnum { flex: 0 0 2.1rem; color: #b08a5e; font-weight: 600; font-variant-numeric: tabular-nums; }
  .leccion { padding: 34px 0 0; }
  .leccion + .leccion { border-top: 1px solid #e6d9c3; margin-top: 46px; }
  .lec-cab { margin: 0 0 18px; }
  .lec-num { display: inline-block; font: 700 .64rem/1 system-ui, sans-serif; letter-spacing: .14em; text-transform: uppercase; color: #946b45; background: #f3e7d2; border-radius: 999px; padding: 6px 11px; }
  .lec-ttl { font-size: 1.65rem; line-height: 1.2; letter-spacing: -.01em; margin: 14px 0 0; color: #2f261e; }
  h3 { font: 600 1rem/1.35 system-ui, sans-serif; text-transform: uppercase; letter-spacing: .06em; color: #946b45; margin: 34px 0 10px; }
  h4 { font: 600 1.02rem/1.4 system-ui, sans-serif; color: #3f3428; margin: 22px 0 8px; }
  h4.pregunta { background: #f4ead8; border-radius: 10px; padding: 11px 14px; color: #5c452c; }
  h5 { font: 600 .95rem/1.4 system-ui, sans-serif; color: #6b573e; margin: 18px 0 6px; }
  p { margin: 0 0 14px; }
  ul { margin: 0 0 16px; padding-left: 22px; }
  li { margin: 0 0 7px; }
  li > ul { margin-top: 7px; }
  strong { color: #2f261e; }
  .campo { font: 400 .88rem/1.5 system-ui, sans-serif; color: #7a6a55; border-left: 3px solid #e6d9c3; padding-left: 10px; }
  sup.cn { color: #a98a63; font: 700 .68em/1 system-ui, sans-serif; vertical-align: super; margin-left: 2px; }
  .citas-parrafo { margin: 4px 0 22px; }
  .citas-parrafo.anidada { margin: 8px 0 6px; }
  .et-citas { font: 700 .6rem/1.4 system-ui, sans-serif; letter-spacing: .12em; text-transform: uppercase; color: #b08a5e; margin: 0 0 7px; }
  .cita { border: 1px solid #e9dcc6; background: #fff; border-radius: 12px; padding: 13px 15px; margin: 0 0 9px; font-size: .93rem; }
  .cita .et { font: 700 .58rem/1 system-ui, sans-serif; letter-spacing: .1em; text-transform: uppercase; color: #a98a63; }
  .cita .tit { font: 600 .94rem/1.35 system-ui, sans-serif; color: #4a3a28; margin: 5px 0 7px; }
  .cita p { margin: 0 0 7px; }
  .cita p:last-child { margin-bottom: 0; }
  .cita p.v b { color: #946b45; margin-right: 5px; font-family: system-ui, sans-serif; font-size: .82rem; }
  .cita .dfuente { font: 700 .6rem/1.4 system-ui, sans-serif; letter-spacing: .1em; text-transform: uppercase; color: #a08a6a; margin: 2px 0 8px; }
  .cita .nota-min { font: 400 .82rem/1.5 system-ui, sans-serif; color: #8a7a63; }
  figure { margin: 22px 0; }
  figure img { display: block; width: 100%; height: auto; border-radius: 12px; }
  figcaption { font: 400 .8rem/1.55 system-ui, sans-serif; color: #6f6252; margin-top: 9px; border-left: 3px solid #e6d9c3; padding-left: 11px; }
  figure.video { border: 1px solid #e6d9c3; background: #fff; border-radius: 14px; padding: 10px 12px 12px; }
  figure.video video { display: block; width: 100%; border-radius: 9px; background: #1d1712; }
  figure.video .video-sin { display: flex; align-items: center; justify-content: center; min-height: 90px; border-radius: 9px; background: #2f261e; color: #f3e7d2; font: 600 .78rem/1.4 system-ui, sans-serif; letter-spacing: .08em; text-transform: uppercase; }
  figure.video figcaption { border: 0; padding: 0; margin-top: 10px; display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px; }
  .vtag { font: 700 .58rem/1 system-ui, sans-serif; letter-spacing: .1em; text-transform: uppercase; color: #fff; background: #946b45; border-radius: 999px; padding: 4px 8px; }
  figure.video strong { font: 600 .9rem/1.4 system-ui, sans-serif; color: #3f3428; }
  .vmeta { font: 400 .8rem/1.4 system-ui, sans-serif; color: #8a7a63; }
  .vurl { flex: 1 0 100%; font: 400 .7rem/1.4 ui-monospace, monospace; color: #a08a6a; word-break: break-all; }
  @media print { body { background: #fff; } .hoja { padding: 0; max-width: none; } .cita, .indice, figure, figure.video { break-inside: avoid; } .leccion + .leccion { break-before: page; } }
`;

  function documentoSeccion(seccion, lecciones) {
    const ordenadas = [...lecciones].sort((a, b) => a.numero - b.numero);
    const indice = ordenadas
      .map((l) => `<li><a href="#leccion-${l.numero}"><span class="tnum">${String(l.numero).padStart(2, "0")}</span><span>${esc(l.titulo)}</span></a></li>`)
      .join("\n      ");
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
    <p class="rango">Lecciones ${seccion.desde} a ${seccion.hasta} · ${ordenadas.length} lecciones</p>
    <p class="aviso">Documento de estudio generado a partir de wol.jw.org. Reúne el texto de las lecciones, sus citas con el texto de los versículos y de las publicaciones citadas, las imágenes con su descripción y los videos.</p>
  </header>
  <nav class="indice">
    <p class="indice-t">Lecciones de esta sección</p>
    <ol>
      ${indice}
    </ol>
  </nav>
  <main>
${ordenadas.map((l) => l.html).join("\n")}
  </main>
</div>
</body>
</html>`;
  }

  /* ---------------------------------- ZIP ---------------------------------- */

  const TABLA_CRC = (() => {
    const tabla = new Uint32Array(256);
    for (let i = 0; i < 256; i += 1) {
      let c = i;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      tabla[i] = c >>> 0;
    }
    return tabla;
  })();

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i += 1) crc = TABLA_CRC[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  }

  function crearZip(archivos) {
    const codificador = new TextEncoder();
    const locales = [];
    const centrales = [];
    let offset = 0;
    for (const archivo of archivos) {
      const datos = codificador.encode(archivo.texto);
      const nombre = codificador.encode(archivo.nombre);
      const crc = crc32(datos);
      const cabecera = new Uint8Array(30 + nombre.length);
      const dv = new DataView(cabecera.buffer);
      dv.setUint32(0, 0x04034b50, true);
      dv.setUint16(4, 20, true);
      dv.setUint16(6, 0x0800, true);
      dv.setUint16(8, 0, true);
      dv.setUint16(10, 0, true);
      dv.setUint16(12, 0x0021, true);
      dv.setUint32(14, crc, true);
      dv.setUint32(18, datos.length, true);
      dv.setUint32(22, datos.length, true);
      dv.setUint16(26, nombre.length, true);
      dv.setUint16(28, 0, true);
      cabecera.set(nombre, 30);
      locales.push(cabecera, datos);
      const central = new Uint8Array(46 + nombre.length);
      const dv2 = new DataView(central.buffer);
      dv2.setUint32(0, 0x02014b50, true);
      dv2.setUint16(4, 20, true);
      dv2.setUint16(6, 20, true);
      dv2.setUint16(8, 0x0800, true);
      dv2.setUint16(10, 0, true);
      dv2.setUint16(12, 0, true);
      dv2.setUint16(14, 0x0021, true);
      dv2.setUint32(16, crc, true);
      dv2.setUint32(20, datos.length, true);
      dv2.setUint32(24, datos.length, true);
      dv2.setUint16(28, nombre.length, true);
      dv2.setUint16(30, 0, true);
      dv2.setUint16(32, 0, true);
      dv2.setUint16(34, 0, true);
      dv2.setUint16(36, 0, true);
      dv2.setUint32(38, 0, true);
      dv2.setUint32(42, offset, true);
      central.set(nombre, 46);
      centrales.push(central);
      offset += cabecera.length + datos.length;
    }
    const tamCentral = centrales.reduce((n, c) => n + c.length, 0);
    const fin = new Uint8Array(22);
    const dv3 = new DataView(fin.buffer);
    dv3.setUint32(0, 0x06054b50, true);
    dv3.setUint16(8, archivos.length, true);
    dv3.setUint16(10, archivos.length, true);
    dv3.setUint32(12, tamCentral, true);
    dv3.setUint32(16, offset, true);
    return new Blob([...locales, ...centrales, fin], { type: "application/zip" });
  }

  function descargar(blob, nombre) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = nombre;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  /* --------------------------------- inicio -------------------------------- */

  if (!/jw\.org$/.test(location.hostname)) {
    console.error(
      "Este lector funciona en wol.jw.org. Abre https://wol.jw.org/es/ en el navegador y pega el script ahí.",
    );
    return;
  }

  console.log("%cLector Disfrute de la Vida", "font:600 14px system-ui;color:#946b45");
  console.log("Se leerán las 60 lecciones. Puede tardar unos minutos.");

  const porSeccion = new Map(SECCIONES.map((s) => [s.id, []]));
  const pendientes = Array.from({ length: 60 }, (_, i) => i + 1);
  const fallos = [];
  let hechas = 0;

  const procesar = async (numero) => {
    const seccion = SECCIONES.find((s) => numero >= s.desde && numero <= s.hasta);
    const leccion = await leerLeccion(numero);
    porSeccion.get(seccion.id).push(leccion);
    hechas += 1;
    console.log(`Lección ${numero} lista (${hechas}/60) · Sección ${seccion.id}`);
  };

  let i = 0;
  await Promise.all(
    Array.from({ length: CONC }, async () => {
      while (i < pendientes.length) {
        const numero = pendientes[i];
        i += 1;
        try {
          await procesar(numero);
        } catch (e) {
          console.warn(`Lección ${numero}: ${(e && e.message) || e}`);
          fallos.push(numero);
        }
      }
    }),
  );

  for (const numero of [...fallos]) {
    try {
      await procesar(numero);
      fallos.splice(fallos.indexOf(numero), 1);
    } catch (e) {
      console.warn(`Lección ${numero} sigue fallando.`);
    }
  }

  if (fallos.length) {
    console.warn("Lecciones que no se pudieron leer:", fallos.join(", "));
  }

  const archivos = SECCIONES.map((s) => ({
    nombre: `disfrute-de-la-vida-seccion-${s.id}.html`,
    texto: documentoSeccion(s, porSeccion.get(s.id)),
  }));

  const zip = crearZip(archivos);
  descargar(zip, "disfrute-de-la-vida.zip");

  console.log(
    `%cListo: disfrute-de-la-vida.zip (${(zip.size / 1024 / 1024).toFixed(1)} MB) con ${archivos.length} archivos HTML.`,
    "font:600 13px system-ui;color:#946b45",
  );
})();
