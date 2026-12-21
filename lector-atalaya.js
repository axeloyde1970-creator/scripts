/*!
 * lector-atalaya.js — Lector de artículos de La Atalaya (wol.jw.org) para la consola del navegador.
 * VERSIÓN AUTÓNOMA: el HTML resultante no tiene ni un solo enlace; todo el contenido va dentro.
 *
 * CÓMO USARLO
 *   1. Abre el artículo en jw.org o en https://wol.jw.org (un artículo de estudio de La Atalaya
 *      o una reunión de Vida y Ministerio Cristianos).
 *   2. Abre la consola del navegador (F12 → Consola) y pega TODO este archivo. Pulsa Enter.
 *   3. El archivo HTML se descarga solo, sin ventanas emergentes ni pestañas nuevas.
 *
 * QUÉ LLEVA EL HTML (todo dentro del archivo, sin enlaces)
 *   - Bloques del artículo: títulos, preguntas, párrafos e imágenes.
 *   - Cada imagen con su descripción debajo, tomada del alt, title, aria, atributos data-*,
 *     el figcaption o la leyenda más cercana.
 *   - Imágenes incrustadas dentro del propio HTML (base64) cuando el navegador lo permite.
 *   - Citas bíblicas con el texto de cada versículo.
 *   - Citas dentro de las citas, hasta tres niveles: página → cita → cita de la cita →
 *     cita de esa otra cita, con su texto y sus propias notas y referencias.
 *   - Cada párrafo va seguido de la lista de sus citas, en orden y etiquetadas: versículos
 *     citados (con su pasaje), parte a/b/c, nota de estudio y referencia, con el número de
 *     párrafo al que pertenecen.
 *   - Referencias de la propia página inicial (guía de estudio y publicaciones), con su
 *     título completo en lugar de la abreviatura, y su texto en el anexo.
 *   - Notas del artículo (Parte a, b, c…) y notas de estudio ("Nota *").
 *   - Referencias marginales con su texto.
 *   - Guía de estudio y referencias a publicaciones: su texto se añade en el anexo final.
 *
 * EN LA CONSOLA QUEDA DISPONIBLE
 *   window.__estudio        → los datos extraídos (JSON)
 *   window.__estudioHtml    → el HTML generado
 *   window.leerArticulo(url) → volver a extraer otro artículo
 */
(async function lectorAtalaya() {
  "use strict";

  const HOSTS = new Set(["wol.jw.org", "www.jw.org", "jw.org"]);
  const MAX_CITAS = 120;
  const MAX_SEGMENTOS = 8;
  const MAX_REFERENCIAS = 80;
  const MAX_AMPLIACIONES = 60;
  const MAX_TEXTO_AMPLIACION = 2600;
  const MAX_TEXTO_TOTAL = 120000;
  const MAX_IMAGENES = 80;
  const CONC = 6;
  const MAX_PROFUNDIDAD = 3;
  const MAX_CITAS_ANIDADAS = 160;
  const MAX_HIJAS_POR_NODO = 6;

  /* ----------------------------- mini parser HTML ---------------------------- */

  const VOID = new Set([
    "area", "base", "br", "col", "embed", "hr", "img", "input",
    "link", "meta", "param", "source", "track", "wbr",
  ]);
  const RAW = new Set(["script", "style", "textarea", "noscript"]);

  const NAMED = {
    amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0",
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
        const n =
          code[1] === "x" || code[1] === "X"
            ? parseInt(code.slice(2), 16)
            : parseInt(code.slice(1), 10);
        return Number.isFinite(n) ? String.fromCodePoint(n) : todo;
      }
      return NAMED[code] ?? todo;
    });
  }

  function parseAttrs(texto) {
    const attrs = {};
    const re = /([^\s=/]+)(?:\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
    let m;
    while ((m = re.exec(texto))) {
      attrs[m[1].toLowerCase()] = decodeEntities(m[3] ?? m[4] ?? m[5] ?? "");
    }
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
      if (lt === -1) {
        addText(html.slice(i));
        break;
      }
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
        if (quote) {
          if (ch === quote) quote = null;
        } else if (ch === '"' || ch === "'") quote = ch;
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
          if (stack[k].tag === tag) {
            stack.length = k;
            break;
          }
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

  /* -------------------------------- utilidades ------------------------------- */

  const clean = (s) =>
    String(s || "")
      .replace(/\s+/g, " ")
      .replace(/\s+([,.;:!?…»”])/g, "$1")
      .trim();

  const clases = (n) => String((n && n.attrs && n.attrs.class) || "").split(/\s+/);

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

  function renderTexto(node, onLink) {
    let out = "";
    const walk = (n) => {
      if (n.text !== undefined) {
        out += n.text;
        return;
      }
      const t = n.tag;
      if (t === "script" || t === "style" || t === "noscript" || t === "textarea") return;
      if (t === "br") {
        out += " ";
        return;
      }
      if (t === "a") {
        const txt = clean(renderTexto(n));
        out += onLink ? onLink(n, txt) || "" : txt;
        return;
      }
      for (const child of n.children || []) walk(child);
    };
    for (const child of node.children || []) walk(child);
    return out;
  }

  const plainText = (node) => renderTexto(node);

  const etiquetaNota = (marca, referencia) => {
    const m = String(marca || "*");
    const prefijo = /^[a-záéíóúüñ]$/i.test(m)
      ? "Parte "
      : /^\d+$/.test(m)
        ? "Nota de estudio "
        : "Nota ";
    return prefijo + m + (referencia ? " · " + referencia : "");
  };

  const abs = (href, base) => {
    try {
      const u = new URL(href, base);
      u.hash = "";
      return u.href;
    } catch {
      return "";
    }
  };

  async function mapLimit(items, limit, fn) {
    let i = 0;
    const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (i < items.length) {
        const item = items[i];
        i += 1;
        await fn(item);
      }
    });
    await Promise.all(runners);
  }

  /* ------------------------ descripciones de las imágenes -------------------- */

  const IMG_EXT = /\.(jpe?g|png|webp|gif)(\?|#|$)/i;
  const BAD_IMG = /icon|sprite|logo|placeholder|blank|spinner/i;
  const JUNK_DESC =
    /^(reproducir|descargar|descargar\s+\w+|compartir|ver más|leer más|imprimir|ampliar|seleccionar idioma|español|english|imagen|imagen \d+|foto|photo|ilustración|gráfico)$/i;
  const ATTRS_DESC = [
    "alt", "title", "aria-label", "aria-description", "data-alt", "data-title",
    "data-caption", "data-description", "data-img-caption", "data-img-alt",
    "data-label", "data-name", "data-desc", "longdesc",
  ];

  function descDeAtributos(node) {
    const out = [];
    if (!node || !node.attrs) return out;
    for (const k of ATTRS_DESC) {
      const v = clean(node.attrs[k] || "");
      if (v) out.push(v);
    }
    for (const k of Object.keys(node.attrs)) {
      if (!/^data-/i.test(k)) continue;
      const v = clean(node.attrs[k] || "");
      if (v.length > 15 && v.length < 400 && !/^https?:\/\//i.test(v) && !IMG_EXT.test(v) && !/^\d+$/.test(v)) {
        out.push(v);
      }
    }
    return out;
  }

  const esLeyenda = (n) =>
    n.tag === "figcaption" || clases(n).some((c) => /caption|credit/i.test(c));

  function mejor(lista) {
    const uniq = [...new Set(lista.map(clean).filter((t) => t && t.length > 2 && !JUNK_DESC.test(t)))];
    return uniq.sort((a, b) => b.length - a.length)[0] || "";
  }

  function descripcionImagen(img, ancestros, hermanos, leyenda, vinculo) {
    const c1 = leyenda ? [leyenda] : [];
    const c2 = descDeAtributos(img);
    const c3 = [];
    for (let i = ancestros.length - 1, k = 0; i >= 0 && k < 3; i--, k += 1) {
      const a = ancestros[i];
      c3.push(...descDeAtributos(a));
      const cap = find(a, esLeyenda);
      if (cap) c3.push(clean(plainText(cap)));
    }
    const c4 = [];
    for (const h of hermanos) {
      if (!h || h.tag === undefined) continue;
      if (!/^(figcaption|small|span|p|div|label)$/.test(h.tag)) continue;
      const t = clean(plainText(h));
      const tope = h.tag === "p" || h.tag === "div" ? 160 : 250;
      if (t.length > 5 && t.length < tope) c4.push(t);
    }
    return mejor(c1) || mejor(c2) || mejor(vinculo || []) || mejor(c3) || mejor(c4) || "";
  }

  /* ------------------- texto de una página enlazada (para el anexo) ---------- */

  const SALTAR = new Set([
    "script", "style", "noscript", "textarea", "label", "input",
    "button", "form", "select", "svg",
  ]);

  function textoDeArticulo(doc) {
    const raiz =
      find(doc, (n) => n.tag === "article" && n.attrs.id === "article") ||
      find(doc, (n) => n.tag === "article") ||
      find(doc, (n) => n.attrs.id === "content") ||
      doc;
    const partes = [];
    let largo = 0;
    const push = (t) => {
      const x = clean(t);
      if (!x || largo > MAX_TEXTO_AMPLIACION) return;
      partes.push(x);
      largo += x.length;
    };
    const recorrer = (n) => {
      for (const c of n.children || []) {
        if (c.text !== undefined || largo > MAX_TEXTO_AMPLIACION) continue;
        if (SALTAR.has(c.tag)) continue;
        if (clases(c).includes("groupFootnote") || clases(c).includes("footnoteResult")) continue;
        if (c.tag === "p") {
          if (/pubRefs/.test(String(c.attrs.class || ""))) continue;
          push(renderTexto(c, (link, txt) => txt));
          continue;
        }
        if (/^h[1-4]$/.test(c.tag) || c.tag === "li") {
          push(plainText(c));
          continue;
        }
        recorrer(c);
      }
    };
    recorrer(raiz);
    const texto = partes.join("\n");
    return largo > MAX_TEXTO_AMPLIACION ? texto + " …" : texto;
  }

  /* --------------------------------- fetching -------------------------------- */

  async function fetchText(url) {
    const u = new URL(url);
    if (!HOSTS.has(u.hostname)) throw new Error("Solo se pueden abrir páginas de wol.jw.org");
    u.hash = "";
    const res = await fetch(u.href);
    if (!res.ok) throw new Error("No se pudo abrir la página (" + res.status + ")");
    return await res.text();
  }

  /* --------------------------- lectura de una cita --------------------------- */

  function refDePagina(doc) {
    const info = find(doc, (n) => n.attrs.id === "documentCitationInformation");
    const divs = info ? (info.children || []).filter((c) => c.tag === "div") : [];
    const rango = divs[1] ? clean(plainText(divs[1])) : "";
    const m = rango.match(/^(.+?)\s+(\d+):(\d+)/);
    if (m) return { nombre: m[1].trim(), capitulo: m[2] };
    const h1 = find(doc, (n) => n.tag === "h1");
    return { nombre: h1 ? clean(plainText(h1)) : "", capitulo: "" };
  }

  function versiculosDeDoc(doc) {
    const mapa = new Map();
    const spans = findAll(doc, (n) => n.tag === "span" && /^v\d+-\d+-\d+/.test(n.attrs.id || ""));
    for (const span of spans) {
      const m = span.attrs.id.match(/^v(\d+)-(\d+)-(\d+)-/);
      if (!m) continue;
      const clave = m[2] + ":" + m[3];
      if (!mapa.has(clave)) mapa.set(clave, span);
    }
    return mapa;
  }

  function listaVersos(txt) {
    const versiculos = [];
    for (const parte of String(txt || "").split(",")) {
      const p = parte.trim();
      if (!p) continue;
      const r = p.match(/^(\d+)\s*[-–]\s*(\d+)$/);
      if (r) {
        for (let v = Number(r[1]); v <= Number(r[2]) && v - Number(r[1]) < 60; v += 1) {
          versiculos.push(v);
        }
      } else if (/^\d+$/.test(p)) {
        versiculos.push(Number(p));
      }
    }
    return versiculos;
  }

  function parseRef(texto, previo, capituloPorDefecto, unSoloCapitulo) {
    const t = clean(texto).replace(/[.,;]+$/, "");
    const conCapitulo = t.match(/^(.*?)(\d+):(.*)$/);
    if (conCapitulo) {
      return { capitulo: conCapitulo[2], versiculos: listaVersos(conCapitulo[3]) };
    }
    const solo = t.match(
      /^(.*?)(\d+(?:\s*[-,–]\s*\d+)?(?:\s*,\s*\d+(?:\s*[-,–]\s*\d+)?)*)$/,
    );
    const capituloPrevio = (previo && previo.capitulo) || capituloPorDefecto;
    if (!solo) return { capitulo: capituloPrevio, versiculos: [] };
    const libro = solo[1].trim();
    const numeros = listaVersos(solo[2]);
    if (!libro) return { capitulo: capituloPrevio, versiculos: numeros };
    if (unSoloCapitulo) return { capitulo: capituloPorDefecto, versiculos: numeros };
    // Sin capítulo y en un libro de varios capítulos: "Romanos 13" es un capítulo completo.
    return { capitulo: String(numeros[0] || capituloPorDefecto), versiculos: [] };
  }

  function notaDeVersiculo(doc, fnid) {
    const li = find(doc, (n) => n.attrs["data-extract-id"] === "verseFootnote-" + fnid);
    const p = li && find(li, (n) => n.tag === "p");
    return p ? clean(plainText(p)) : "";
  }

  function notaDePaginaFn(doc, fnid) {
    const div = find(doc, (n) => n.tag === "div" && n.attrs["data-fnid"] === String(fnid));
    if (!div) return "";
    return clean(renderTexto(div, (n, txt) => (clases(n).includes("fn-symbol") ? "" : txt)));
  }

  function seccionDeVersiculo(doc, span) {
    const m = String((span && span.attrs && span.attrs.id) || "").match(/^v(\d+-\d+-\d+)-/);
    if (!m) return null;
    return find(
      doc,
      (n) => n.tag === "div" && clases(n).includes("section") && n.attrs["data-key"] === m[1],
    );
  }

  const hijoDirecto = (li, clase) =>
    (li.children || []).find((c) => c.tag === "span" && clases(c).includes(clase)) || null;

  function agregar(lista, items, clave) {
    const vistas = new Set(lista.map(clave));
    for (const item of items || []) {
      const k = clave(item);
      if (vistas.has(k)) continue;
      vistas.add(k);
      lista.push(item);
    }
  }

  function notasDeSeccion(sec, etiqueta, baseUrl) {
    if (!sec) return [];
    const notas = [];
    for (const li of findAll(sec, (n) => n.tag === "li" && clases(n).includes("footnote"))) {
      const marca = find(li, (n) => n.tag === "span" && clases(n).includes("marker"));
      const cont = hijoDirecto(li, "scalableui") || li;
      const texto = clean(
        renderTexto(cont, (n, txt) => (clases(n).includes("fn-symbol") ? "" : txt)),
      );
      if (!texto) continue;
      notas.push({
        titulo: etiquetaNota(marca ? clean(plainText(marca)) : "*", etiqueta),
        texto,
        enlaces: enlacesDe(cont, baseUrl),
      });
    }
    return notas;
  }

  function referenciasDeSeccion(sec, baseUrl) {
    if (!sec) return [];
    const refs = [];
    for (const li of findAll(sec, (n) => n.tag === "li" && clases(n).includes("marginal"))) {
      const tit = find(
        li,
        (n) => n.tag === "span" && clases(n).includes("marginal") && clases(n).includes("title"),
      );
      const titulo = tit ? clean(plainText(tit)) : "";
      if (!titulo) continue;
      refs.push({ titulo, url: abs(li.attrs["data-src"] || "", baseUrl) });
    }
    return refs;
  }

  function indicesDeSeccion(sec, baseUrl) {
    const publicaciones = [];
    const guia = [];
    if (!sec) return { publicaciones, guia };

    for (const li of findAll(sec, (n) => n.tag === "li" && clases(n).includes("ref-rsg"))) {
      const cont = hijoDirecto(li, "scalableui");
      if (!cont) continue;
      const enlace = find(cont, (n) => n.tag === "a");
      const fuente = find(cont, (n) => n.tag === "em");
      const titulo = enlace ? clean(renderTexto(enlace)) : clean(plainText(cont));
      if (!titulo) continue;
      guia.push({
        titulo,
        fuente: fuente ? clean(plainText(fuente)) : "",
        url: enlace ? abs(enlace.attrs.href || "", baseUrl) : "",
      });
    }

    for (const li of findAll(sec, (n) => n.tag === "li" && clases(n).includes("ref-dx"))) {
      const cont = hijoDirecto(li, "scalableui");
      if (!cont) continue;
      const walk = (n) => {
        if (n.text !== undefined) {
          for (const parte of n.text.split(";")) {
            const t = clean(parte);
            if (t) publicaciones.push({ texto: t, url: "" });
          }
          return;
        }
        if (n.tag === "a") {
          const t = clean(renderTexto(n)).replace(/[;,.]+$/, "");
          if (t) publicaciones.push({ texto: t, url: abs(n.attrs.href || "", baseUrl) });
          return;
        }
        for (const c of n.children || []) walk(c);
      };
      walk(cont);
    }

    return { publicaciones, guia };
  }

  function tituloDeMarginal(doc) {
    const card = find(doc, (n) => n.tag === "div" && clases(n).includes("cardLine1"));
    return card ? clean(plainText(card)) : "";
  }

  function textoDeMarginal(doc) {
    const spans = findAll(
      doc,
      (n) => n.tag === "span" && /^v\d+-\d+-\d+/.test(n.attrs.id || ""),
    );
    const vistos = new Set();
    const partes = [];
    for (const span of spans) {
      if (vistos.has(span.attrs.id)) continue;
      vistos.add(span.attrs.id);
      const t = clean(
        renderTexto(span, (n, txt) => {
          const cls = clases(n);
          if (
            cls.includes("b") || cls.includes("fn") || cls.includes("vl") ||
            cls.includes("cl") || cls.includes("vx")
          ) {
            return "";
          }
          return txt;
        }),
      );
      if (t) partes.push(t);
    }
    return partes.join(" ");
  }

  /* ------------------- enlaces que se pueden seguir (citas dentro) ------------ */

  const hostPermitido = (url) => {
    try {
      return HOSTS.has(new URL(url).hostname);
    } catch {
      return false;
    }
  };

  function enlacesDe(node, baseUrl, todas = false) {
    const principales = [];
    const otros = [];
    const vistos = new Set();
    const walk = (n) => {
      if (n.text !== undefined) return;
      if (n.tag === "a") {
        const cls = clases(n);
        const fnid = String(n.attrs["data-fnid"] || "");
        const href = n.attrs.href || "";
        const url = href ? abs(href, baseUrl) : "";
        const texto = clean(renderTexto(n));
        const saltar =
          cls.includes("fn-symbol") || cls.includes("vl") ||
          cls.includes("cl") || cls.includes("vx");
        const propio = Boolean(fnid) || cls.includes("b") || cls.includes("fn");
        const seguir = todas || propio || hostPermitido(url);
        if (seguir && !saltar && (url || fnid)) {
          const clave = (fnid ? "fn:" + fnid : "b:" + url) + "|" + texto;
          if (!vistos.has(clave)) {
            vistos.add(clave);
            const enlace = { url, fnid, texto, marca: texto };
            (propio || todas ? principales : otros).push(enlace);
          }
        }
        return;
      }
      for (const c of n.children || []) walk(c);
    };
    walk(node);
    return principales.concat(otros);
  }

  function enlacesDeMarginal(doc, baseUrl) {
    const out = [];
    const vistos = new Set();
    for (const span of findAll(doc, (n) => n.tag === "span" && /^v\d+-\d+-\d+/.test(n.attrs.id || ""))) {
      if (vistos.has(span.attrs.id)) continue;
      vistos.add(span.attrs.id);
      out.push(...enlacesDe(span, baseUrl));
    }
    return out;
  }

  function renderVersiculo(span, doc, etiqueta, baseUrl) {
    const texto = clean(
      renderTexto(span, (n, txt) => {
        const cls = clases(n);
        if (
          cls.includes("fn") || cls.includes("b") || cls.includes("vl") ||
          cls.includes("cl") || cls.includes("vx")
        ) {
          return "";
        }
        return txt;
      }),
    );

    const sec = seccionDeVersiculo(doc, span);
    let notas = notasDeSeccion(sec, etiqueta, baseUrl);
    if (!notas.length) {
      notas = [];
      const vistas = new Set();
      const buscarNotas = (n) => {
        if (n.text !== undefined) return;
        if (n.tag === "a" && clases(n).includes("fn") && n.attrs["data-fnid"]) {
          const fnid = String(n.attrs["data-fnid"]);
          if (vistas.has(fnid)) return;
          vistas.add(fnid);
          const texto = notaDeVersiculo(doc, fnid);
          if (texto) {
            const li = find(doc, (m) => m.attrs["data-extract-id"] === "verseFootnote-" + fnid);
            notas.push({
              titulo: etiquetaNota(clean(renderTexto(n)), etiqueta),
              texto,
              enlaces: li ? enlacesDe(li, baseUrl) : [],
            });
          }
          return;
        }
        for (const c of n.children || []) buscarNotas(c);
      };
      buscarNotas(span);
    }

    const { publicaciones, guia } = indicesDeSeccion(sec, baseUrl);
    return {
      texto,
      notas,
      referencias: referenciasDeSeccion(sec, baseUrl),
      publicaciones,
      guia,
    };
  }

  /* --------------------------------- documento -------------------------------- */

  async function construirEstudio(urlEntrada, htmlArticulo) {
    const url = normalizar(urlEntrada);
    const root = parseHtml(htmlArticulo || (await fetchText(url)));

    const articulo =
      find(root, (n) => n.tag === "article" && n.attrs.id === "article") ||
      find(root, (n) => n.tag === "article") ||
      find(root, (n) => n.attrs.id === "content") ||
      root;

    const tituloPagina = clean(plainText(find(root, (n) => n.tag === "title") || { children: [] }));
    const h1 = find(articulo, (n) => n.tag === "h1");
    const titulo = clean(h1 ? plainText(h1) : tituloPagina.split("—")[0]) || "Artículo";

    const info = find(root, (n) => n.attrs.id === "documentCitationInformation");
    const primerDiv = info ? (info.children || []).find((c) => c.tag === "div") : null;
    const fuente = primerDiv ? clean(plainText(primerDiv)) : "";

    const citas = {};
    const orden = [];
    const grupos = new Map();
    let contador = 0;

    const nuevaCita = (tipo, grupo) => {
      contador += 1;
      const id = "c" + contador;
      citas[id] = {
        id,
        tipo,
        titulo: "",
        texto: "",
        url: "",
        versiculos: [],
        notas: [],
        referencias: [],
        publicaciones: [],
        guia: [],
        segmentos: [],
      };
      orden.push(id);
      if (grupo) grupos.set(grupo, id);
      return id;
    };

    const bloques = [];

    const refsArticulo = { publicaciones: [], guia: [] };
    const sumarRefArticulo = (lista, item) => {
      const clave = (item.texto || item.titulo || "") + "|" + (item.url || "");
      if (!item.texto && !item.titulo) return;
      if (lista.some((x) => (x.texto || x.titulo || "") + "|" + (x.url || "") === clave)) return;
      lista.push(item);
    };

    const renderParrafo = (node, vistos) => {
      let out = "";
      let pendiente = null;
      const flush = () => {
        if (pendiente) {
          out += "{{" + pendiente + "}}";
          pendiente = null;
        }
      };

      const walk = (n) => {
        if (n.text !== undefined) {
          if (n.text.trim()) flush();
          out += n.text;
          return;
        }
        const t = n.tag;
        if (t === "script" || t === "style" || t === "noscript" || t === "textarea") return;
        if (t === "br") {
          out += " ";
          return;
        }
        if (t === "span" && clases(n).includes("parNum")) return;
        if (t === "a") {
          const href = n.attrs.href || "";
          const txt = clean(renderTexto(n));
          const cls = clases(n);
          if (cls.includes("fn") && n.attrs["data-fnid"]) {
            flush();
            const id = nuevaCita("nota");
            citas[id].marca = txt || "*";
            citas[id].segmentos.push({ href, marca: txt || "*", fnid: n.attrs["data-fnid"] });
            vistos.push(id);
            out += "{{" + id + "}}";
            return;
          }
          if (cls.includes("b") && /\/wol\/bc\//.test(href) && txt && !/^[+\-–—*]+$/.test(txt)) {
            const grupo = String(n.attrs["data-bid"] || txt).split("-")[0];
            const id = grupos.get(grupo) || nuevaCita("texto", grupo);
            citas[id].segmentos.push({ href, texto: txt });
            if (!vistos.includes(id)) vistos.push(id);
            if (pendiente !== id) {
              flush();
              pendiente = id;
            }
            out += txt;
            return;
          }
          out += txt;
          return;
        }
        for (const child of n.children || []) walk(child);
      };

      for (const child of node.children || []) walk(child);
      flush();
      return clean(out);
    };

    const walkBlocks = (node, ancestros) => {
      const hijos = node.children || [];
      for (let idx = 0; idx < hijos.length; idx += 1) {
        const child = hijos[idx];
        if (child.text !== undefined) continue;
        const t = child.tag;
        if (SALTAR.has(t)) continue;
        if (clases(child).includes("groupFootnote") || clases(child).includes("footnoteResult")) {
          continue;
        }

        if (/^h[1-4]$/.test(t)) {
          const texto = clean(plainText(child));
          if (texto) bloques.push({ tipo: "titulo", texto });
          continue;
        }
        if (t === "p") {
          const cls = String(child.attrs.class || "");
          if (/pubRefs/.test(cls)) {
            for (const en of enlacesDe(child, url, true)) {
              sumarRefArticulo(refsArticulo.publicaciones, {
                texto: en.texto,
                titulo: en.texto,
                url: en.url,
              });
            }
            continue;
          }
          const vistos = [];
          const texto = renderParrafo(child, vistos);
          if (!texto) continue;
          const num = find(child, (n) => clases(n).includes("parNum"));
          const numero = num ? String(num.attrs["data-pnum"] || "") : "";
          for (const id of vistos) {
            const c = citas[id];
            if (c && c.tipo === "nota" && !c.contexto) c.contexto = numero;
          }
          bloques.push({
            tipo: /\bqu\b/.test(cls) ? "pregunta" : "parrafo",
            texto,
            numero,
            citas: vistos,
          });
          continue;
        }
        if (t === "figure") {
          const imgs = findAll(child, (n) => n.tag === "img");
          const cap = find(child, esLeyenda);
          const leyenda = cap ? clean(plainText(cap)) : "";
          const dentro = ancestros.concat([node, child]);
          const enlace = find(child, (n) => n.tag === "a");
          const vinculo = enlace ? descDeAtributos(enlace) : [];
          if (!imgs.length) {
            if (leyenda) bloques.push({ tipo: "imagen", src: "", desc: leyenda });
          }
          for (const img of imgs) {
            const src = abs(img.attrs.src || img.attrs["data-src"] || "", url);
            if (!src || BAD_IMG.test(src)) continue;
            bloques.push({
              tipo: "imagen",
              src,
              desc: descripcionImagen(img, dentro, [], leyenda, vinculo),
            });
          }
          continue;
        }
        if (t === "img") {
          const src = abs(child.attrs.src || child.attrs["data-src"] || "", url);
          if (src && !BAD_IMG.test(src)) {
            bloques.push({
              tipo: "imagen",
              src,
              desc: descripcionImagen(child, ancestros.concat([node]), [hijos[idx - 1], hijos[idx + 1]]),
            });
          }
          continue;
        }
        walkBlocks(child, ancestros.concat([node]));
      }
    };

    walkBlocks(articulo, []);

    const indicesArticulo = indicesDeSeccion(articulo, url);
    for (const g of indicesArticulo.guia) {
      sumarRefArticulo(refsArticulo.guia, { ...g, texto: g.titulo });
    }
    for (const p of indicesArticulo.publicaciones) {
      sumarRefArticulo(refsArticulo.publicaciones, p);
    }

    /* ------------------------------ resolver citas ----------------------------- */

    const cache = new Map();
    const getDoc = (u) => {
      if (!cache.has(u)) cache.set(u, fetchText(u).then(parseHtml));
      return cache.get(u);
    };

    await mapLimit(orden.slice(0, MAX_CITAS), CONC, async (id) => {
      const cita = citas[id];
      const primero = cita.segmentos[0];
      if (!primero) return;

      if (cita.tipo === "nota") {
        cita.titulo = etiquetaNota(
          primero.marca,
          cita.contexto ? "párrafo " + cita.contexto : "",
        );
        const u = abs(primero.href, url);
        cita.url = u;
        const fnid = String(primero.fnid);
        const local = find(root, (n) => n.tag === "div" && n.attrs["data-fnid"] === fnid);
        if (local) {
          cita.texto = notaDePaginaFn(root, fnid);
          cita.enlaces = enlacesDe(local, url);
          return;
        }
        if (!u) return;
        try {
          const doc = await getDoc(u);
          cita.texto = notaDePaginaFn(doc, fnid);
          const div = find(doc, (n) => n.tag === "div" && n.attrs["data-fnid"] === fnid);
          cita.enlaces = div ? enlacesDe(div, u) : [];
        } catch {
          cita.texto = "";
        }
        return;
      }

      const titulos = [];
      let previo = null;
      for (const seg of cita.segmentos.slice(0, MAX_SEGMENTOS)) {
        const u = abs(seg.href, url);
        if (!u) continue;
        let doc;
        try {
          doc = await getDoc(u);
        } catch {
          continue;
        }
        const mapa = versiculosDeDoc(doc);
        if (!mapa.size) continue;
        const ref = refDePagina(doc);
        const capitulo = ref.capitulo || String([...mapa.keys()][0] || "").split(":")[0];
        const nombre = ref.nombre || "Texto bíblico";
        const textoLimpio = clean(seg.texto).replace(/[.,;]+$/, "");
        const pos = textoLimpio.indexOf(":");
        const conDosPuntos = pos >= 0;
        const rango = (conDosPuntos ? textoLimpio.slice(pos + 1) : textoLimpio).trim();
        if (conDosPuntos) {
          titulos.push(rango ? nombre + " " + capitulo + ":" + rango : nombre + " " + capitulo);
        } else if (/^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ.]/.test(textoLimpio)) {
          // Referencia con nombre de libro y sin capítulo, p. ej. "Judas 9"
          titulos.push(textoLimpio);
        } else if (rango && titulos.length) {
          titulos[titulos.length - 1] += ", " + rango;
        } else if (rango) {
          titulos.push(nombre + " " + capitulo + ":" + rango);
        }

        const parsed = parseRef(seg.texto, previo, capitulo, !ref.capitulo);
        previo = { capitulo: parsed.capitulo || capitulo };
        const encontrados = parsed.versiculos.filter((n) => mapa.has(capitulo + ":" + n));
        const numeros = encontrados.length
          ? encontrados
          : [...mapa.keys()]
              .filter((k) => k.startsWith(capitulo + ":"))
              .map((k) => Number(k.split(":")[1]))
              .slice(0, 40);

        if (!cita.url) cita.url = u;
        for (const n of numeros) {
          const span = mapa.get(capitulo + ":" + n);
          if (!span) continue;
          const etiqueta = nombre + " " + capitulo + ":" + n;
          const r = renderVersiculo(span, doc, etiqueta, u);
          if (!r.texto) continue;
          cita.versiculos.push({ n, texto: r.texto });
          agregar(cita.notas, r.notas, (x) => x.titulo + "|" + x.texto);
          agregar(cita.referencias, r.referencias, (x) => x.titulo);
          agregar(cita.publicaciones, r.publicaciones, (x) => x.texto);
          agregar(cita.guia, r.guia, (x) => x.titulo);
        }
      }
      cita.titulo = [...new Set(titulos)].join("; ") || "Texto bíblico";
    });

    /* textos de las referencias marginales (con límite de peticiones) */
    const porUrl = new Map();
    for (const id of orden) {
      for (const ref of citas[id].referencias || []) {
        if (!ref.url) continue;
        if (!porUrl.has(ref.url)) porUrl.set(ref.url, []);
        porUrl.get(ref.url).push(ref);
      }
    }
    await mapLimit([...porUrl.keys()].slice(0, MAX_REFERENCIAS), CONC, async (u) => {
      try {
        const doc = await getDoc(u);
        const titulo = tituloDeMarginal(doc);
        const texto = textoDeMarginal(doc);
        const enlaces = enlacesDeMarginal(doc, u);
        for (const ref of porUrl.get(u)) {
          if (titulo) ref.titulo = titulo;
          ref.texto = texto;
          ref.enlaces = enlaces;
        }
      } catch {
        /* la referencia queda solo con su título */
      }
    });

    /* -------------------- citas dentro de las citas (hasta 3) ------------------ */

    const estado = { total: 0, vistos: new Set() };

    const nodoVacio = () => ({
      titulo: "",
      marca: "",
      texto: "",
      url: "",
      versiculos: [],
      notas: [],
      referencias: [],
      hijas: [],
    });

    async function resolverEnlace(en, baseUrl, etiqueta, profundidad) {
      if (estado.total >= MAX_CITAS_ANIDADAS) return null;
      const u = en.url || "";
      const clave = (en.fnid ? "fn:" + en.fnid : "b:" + u) + "|" + clean(en.texto || "");
      if (estado.vistos.has(clave)) return null;
      estado.vistos.add(clave);
      estado.total += 1;

      const nodo = nodoVacio();
      nodo.url = u;
      let doc = null;
      if (u) {
        try {
          doc = await getDoc(u);
        } catch {
          doc = null;
        }
      }

      if (en.fnid) {
        nodo.marca = en.marca || en.texto || "*";
        nodo.titulo = etiquetaNota(nodo.marca, etiqueta);
        if (doc) {
          const div = find(doc, (n) => n.tag === "div" && n.attrs["data-fnid"] === String(en.fnid));
          const li = find(doc, (n) => n.attrs["data-extract-id"] === "verseFootnote-" + en.fnid);
          nodo.texto = div ? notaDePaginaFn(doc, en.fnid) : li ? clean(plainText(li)) : "";
          nodo.enlaces = div ? enlacesDe(div, u) : li ? enlacesDe(li, u) : [];
        }
      } else if (doc) {
        const mapa = versiculosDeDoc(doc);
        if (mapa.size) {
          const ref = refDePagina(doc);
          const capitulo = ref.capitulo || String([...mapa.keys()][0] || "").split(":")[0];
          const nombre = ref.nombre || "Texto bíblico";
          const parsed = parseRef(en.texto || "", null, capitulo, !ref.capitulo);
          const encontrados = parsed.versiculos.filter((n) => mapa.has(capitulo + ":" + n));
          const numeros = encontrados.length
            ? encontrados
            : [...mapa.keys()]
                .filter((k) => k.startsWith(capitulo + ":"))
                .map((k) => Number(k.split(":")[1]))
                .slice(0, 12);
          for (const n of numeros) {
            const span = mapa.get(capitulo + ":" + n);
            if (!span) continue;
            const r = renderVersiculo(span, doc, nombre + " " + capitulo + ":" + n, u);
            if (!r.texto) continue;
            nodo.versiculos.push({ n, texto: r.texto });
            agregar(nodo.notas, r.notas, (x) => x.titulo + "|" + x.texto);
            agregar(nodo.referencias, r.referencias, (x) => x.titulo);
          }
          nodo.titulo = clean(en.texto) || nombre + (capitulo ? " " + capitulo : "");
        } else {
          // Publicación, guía de estudio o nota de una página enlazada
          const h1doc = find(doc, (n) => n.tag === "h1");
          const tituloDoc = clean(h1doc ? plainText(h1doc) : "");
          const tituloPestana = clean(
            plainText(find(doc, (n) => n.tag === "title") || { children: [] }),
          ).split("—")[0];
          nodo.titulo = tituloDoc || clean(tituloPestana) || clean(en.texto);
          nodo.texto = textoDeArticulo(doc).replace(/\n+/g, " ").slice(0, 1800);
          const raizDoc =
            find(doc, (n) => n.tag === "article" && n.attrs.id === "article") ||
            find(doc, (n) => n.tag === "article") ||
            find(doc, (n) => n.attrs.id === "content") ||
            doc;
          nodo.enlaces = enlacesDe(raizDoc, u);
        }
      }

      if (!nodo.texto && !nodo.versiculos.length && !nodo.notas.length) return null;
      await profundizarNodo(nodo, u || baseUrl, etiqueta, profundidad);
      return nodo;
    }

    async function profundizarNodo(nodo, baseUrl, etiqueta, profundidad) {
      if (profundidad > MAX_PROFUNDIDAD || estado.total >= MAX_CITAS_ANIDADAS) return;

      const propios = (nodo.enlaces || []).slice(0, MAX_HIJAS_POR_NODO);
      if (propios.length) {
        nodo.hijas = nodo.hijas || [];
        for (const en of propios) {
          const hija = await resolverEnlace(en, baseUrl, etiqueta, profundidad + 1);
          if (hija) nodo.hijas.push(hija);
        }
      }

      for (const ref of nodo.referencias || []) {
        if (ref.texto || !ref.url) continue;
        try {
          const doc = await getDoc(ref.url);
          const titulo = tituloDeMarginal(doc);
          if (titulo) ref.titulo = titulo;
          ref.texto = textoDeMarginal(doc);
          ref.enlaces = enlacesDeMarginal(doc, ref.url);
        } catch {
          /* la referencia queda solo con su título */
        }
      }

      const subs = [...(nodo.notas || []), ...(nodo.referencias || [])];
      for (const sub of subs) {
        const enlaces = (sub.enlaces || []).slice(0, MAX_HIJAS_POR_NODO);
        if (!enlaces.length) continue;
        sub.hijas = sub.hijas || [];
        for (const en of enlaces) {
          const hija = await resolverEnlace(en, baseUrl, etiqueta, profundidad + 1);
          if (hija) sub.hijas.push(hija);
        }
      }
      delete nodo.enlaces;
    }

    await mapLimit(orden.slice(0, MAX_CITAS), 4, async (id) => {
      const cita = citas[id];
      await profundizarNodo(cita, cita.url || url, cita.titulo || "", 1);
    });

    /* -------- anexo: texto completo de la guía de estudio y publicaciones ------ */

    const ampliar = new Map();
    const pedirAmpliacion = (u, titulo, objeto) => {
      if (!u) return;
      let e = ampliar.get(u);
      if (!e) {
        e = { url: u, titulo: "", texto: "", objetos: [] };
        ampliar.set(u, e);
      }
      if (!e.titulo && titulo) e.titulo = titulo;
      e.objetos.push(objeto);
    };
    for (const id of orden) {
      const c = citas[id];
      for (const g of c.guia || []) pedirAmpliacion(g.url, g.titulo || g.fuente, g);
      for (const p of c.publicaciones || []) pedirAmpliacion(p.url, p.texto, p);
    }
    for (const g of refsArticulo.guia) pedirAmpliacion(g.url, g.titulo || g.fuente, g);
    for (const p of refsArticulo.publicaciones) pedirAmpliacion(p.url, p.texto, p);

    const listaAmpliar = [...ampliar.values()].slice(0, MAX_AMPLIACIONES);
    let textoAcumulado = 0;
    await mapLimit(listaAmpliar, CONC, async (e) => {
      try {
        const doc = await getDoc(e.url);
        const h1doc = find(doc, (n) => n.tag === "h1");
        const real = clean(h1doc ? plainText(h1doc) : "");
        if (real) e.tituloReal = real;
        const texto = textoDeArticulo(doc);
        if (!texto || textoAcumulado > MAX_TEXTO_TOTAL) return;
        e.texto = texto;
        textoAcumulado += texto.length;
      } catch {
        /* se queda sin texto */
      }
    });

    const anexo = [];
    for (const e of listaAmpliar) {
      if (!e.texto) continue;
      anexo.push({
        n: anexo.length + 1,
        titulo: e.tituloReal || e.titulo || "Referencia",
        alias: e.tituloReal && e.titulo && e.tituloReal !== e.titulo ? e.titulo : "",
        texto: e.texto,
      });
      for (const objeto of e.objetos) {
        objeto.anexo = anexo.length;
        if (e.tituloReal) objeto.tituloReal = e.tituloReal;
      }
    }

    const totalCitas = Object.values(citas).filter(
      (c) => c.texto || c.versiculos.length,
    ).length;

    return {
      titulo,
      fuente,
      url,
      bloques,
      citas,
      totalCitas,
      anexo,
      referenciasArticulo: refsArticulo,
    };
  }

  function normalizar(entrada) {
    let texto = String(entrada || "").trim();
    if (!texto) throw new Error("Falta el enlace del artículo");
    if (!/^https?:\/\//i.test(texto)) texto = "https://" + texto;
    const u = new URL(texto);
    if (!HOSTS.has(u.hostname)) {
      throw new Error("El enlace debe ser de wol.jw.org (Biblioteca en línea)");
    }
    return u.href;
  }

  /* ------------------- imágenes dentro del propio HTML (base64) --------------- */

  async function incrustarImagenes(bloques) {
    const lista = (bloques || []).filter((b) => b.tipo === "imagen" && b.src).slice(0, MAX_IMAGENES);
    await mapLimit(lista, 4, async (b) => {
      try {
        const res = await fetch(b.src, { credentials: "omit" });
        if (!res.ok) return;
        const blob = await res.blob();
        if (!blob.size || blob.size > 4000000) return;
        b.data = await new Promise((ok, no) => {
          const r = new FileReader();
          r.onload = () => ok(r.result);
          r.onerror = no;
          r.readAsDataURL(blob);
        });
      } catch {
        /* si el navegador no lo permite, queda la dirección de la imagen */
      }
    });
  }

  /* --------------------------- documento HTML final -------------------------- */

  const esc = (s) =>
    String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  const conMarcas = (texto) =>
    esc(texto).replace(/\{\{([\w-]+)\}\}/g, (_, id) => "<sup>" + id.replace(/^c/, "") + "</sup>");

  const marcaAnexo = (n) => "R" + n;

  const hijasHtml = (hijas, nivel) => {
    if (!hijas || !hijas.length) return "";
    return (
      '<div class="ramas">' +
      hijas.map((h) => nodoHtml(h, nivel + 1)).join("") +
      "</div>"
    );
  };

  const tipoDeNodo = (nodo) => {
    if (nodo.tipo === "nota") {
      const marca = String(nodo.marca || "*");
      if (/^[a-záéíóúüñ]$/i.test(marca)) return "parte";
      return /^\d+$/.test(marca) ? "nota-estudio" : "nota";
    }
    if ((nodo.versiculos || []).length) return "versiculo";
    if ((nodo.publicaciones || []).length || (nodo.guia || []).length) return "referencia";
    return "cita";
  };

  const ETIQUETA_TIPO = {
    versiculo: "Versículos citados",
    parte: "Parte",
    "nota-estudio": "Nota de estudio",
    nota: "Nota",
    referencia: "Referencia",
    cita: "Cita",
  };

  const nodoHtml = (nodo, nivel = 1, ctx = {}) => {
    const tipo = nivel > 1 ? "dentro-de-cita" : tipoDeNodo(nodo);
    const et = nivel > 1 ? "Dentro de la cita" : ETIQUETA_TIPO[tipo] || "Cita";
    const attrs =
      ' data-tipo="' +
      tipo +
      '"' +
      (ctx.parrafo ? ' data-parrafo="' + esc(ctx.parrafo) + '"' : "") +
      (nivel > 1 ? ' data-nivel="' + nivel + '"' : "") +
      (nodo.titulo ? ' data-referencia="' + esc(nodo.titulo) + '"' : "");
    const partes = [
      '<div class="cita nivel-' +
        Math.min(nivel, 3) +
        '"' +
        attrs +
        '><div class="et">' +
        (ctx.indice ? ctx.indice + " · " : "") +
        et +
        '</div><div class="tit">' +
        esc(nodo.titulo || "Referencia") +
        "</div>",
    ];
    if (nodo.texto) partes.push("<p>" + esc(nodo.texto) + "</p>");
    for (const v of nodo.versiculos || []) {
      partes.push('<p class="v"><b>' + esc(v.n) + "</b> " + esc(v.texto) + "</p>");
    }
    for (const nota of nodo.notas || []) {
      partes.push(
        '<div class="nota"><div class="ntit">' +
          esc(nota.titulo) +
          "</div>" +
          (nota.texto ? "<p>" + esc(nota.texto) + "</p>" : "") +
          hijasHtml(nota.hijas, nivel) +
          "</div>",
      );
    }
    for (const ref of nodo.referencias || []) {
      partes.push(
        '<div class="ref"><b>' +
          esc(ref.titulo) +
          "</b>" +
          (ref.texto ? " — " + esc(ref.texto) : "") +
          hijasHtml(ref.hijas, nivel) +
          "</div>",
      );
    }
    if ((nodo.publicaciones || []).length) {
      partes.push(
        '<div class="pubs"><span class="et2">Referencias a publicaciones</span> ' +
          nodo.publicaciones
            .map(
              (p) =>
                esc(p.texto) +
                (p.tituloReal && p.tituloReal !== p.texto ? " · " + esc(p.tituloReal) : "") +
                (p.anexo ? " [" + marcaAnexo(p.anexo) + "]" : ""),
            )
            .join("; ") +
          "</div>",
      );
    }
    if ((nodo.guia || []).length) {
      partes.push(
        '<div class="guia"><span class="et2">Guía de estudio</span> ' +
          nodo.guia
            .map(
              (g) =>
                esc(g.titulo) +
                (g.fuente ? " (" + esc(g.fuente) + ")" : "") +
                (g.tituloReal && g.tituloReal !== g.titulo ? " · " + esc(g.tituloReal) : "") +
                (g.anexo ? " [" + marcaAnexo(g.anexo) + "]" : ""),
            )
            .join("; ") +
          "</div>",
      );
    }
    partes.push(hijasHtml(nodo.hijas, nivel));
    partes.push("</div>");
    return partes.join("");
  };

  const refsArticuloHtml = (doc) => {
    const { publicaciones = [], guia = [] } = doc.referenciasArticulo || {};
    if (!publicaciones.length && !guia.length) return "";
    const linea = (item) =>
      "<li>" +
      esc(item.texto || item.titulo || "") +
      (item.fuente ? " (" + esc(item.fuente) + ")" : "") +
      (item.tituloReal && item.tituloReal !== (item.texto || item.titulo)
        ? " · " + esc(item.tituloReal)
        : "") +
      (item.anexo ? " [" + marcaAnexo(item.anexo) + "]" : "") +
      "</li>";
    const bloque = (titulo, lista) =>
      lista.length
        ? '<div class="refs-grupo"><span class="et2">' +
          titulo +
          "</span><ul>" +
          lista.map(linea).join("") +
          "</ul></div>"
        : "";
    return (
      '<section class="refs-articulo"><h2>Referencias del artículo</h2>' +
      bloque("Guía de estudio", guia) +
      bloque("Referencias a publicaciones", publicaciones) +
      "</section>"
    );
  };

  const contarAnidadas = (nodo) => {
    let n = 0;
    for (const h of nodo.hijas || []) n += 1 + contarAnidadas(h);
    for (const x of nodo.notas || []) n += contarAnidadas(x);
    for (const x of nodo.referencias || []) n += contarAnidadas(x);
    return n;
  };

  const anexoHtml = (doc) => {
    const lista = doc.anexo || [];
    if (!lista.length) return "";
    return (
      '<section class="anexo"><h2>Contenido de las referencias</h2>' +
      lista
        .map(
          (a) =>
            '<div class="anx"><div class="anx-t">' +
            marcaAnexo(a.n) +
            " · " +
            esc(a.titulo) +
            (a.alias ? ' <span class="alias">(' + esc(a.alias) + ")</span>" : "") +
            "</div>" +
            a.texto
              .split("\n")
              .filter(Boolean)
              .map((p) => "<p>" + esc(p) + "</p>")
              .join("") +
            "</div>",
        )
        .join("") +
      "</section>"
    );
  };

  function htmlDelDocumento(doc) {
    const citas = doc.citas || {};
    const cuerpo = (doc.bloques || [])
      .map((b) => {
        const refs = (b.citas || []).map((id) => citas[id]).filter(Boolean);
        let html = "";
        if (b.tipo === "titulo") html += "<h2>" + esc(b.texto) + "</h2>";
        else if (b.tipo === "pregunta") html += '<p class="q">' + conMarcas(b.texto) + "</p>";
        else if (b.tipo === "parrafo") {
          html +=
            "<p>" +
            (b.numero ? "<sup>" + esc(b.numero) + "</sup> " : "") +
            conMarcas(b.texto) +
            "</p>";
        } else if (b.tipo === "imagen") {
          if (b.src) {
            html +=
              '<figure><img src="' +
              esc(b.data || b.src) +
              '" alt="' +
              esc(b.desc || "") +
              '">' +
              (b.desc ? "<figcaption>" + esc(b.desc) + "</figcaption>" : "") +
              "</figure>";
          } else if (b.desc) {
            html += '<p class="cap">' + esc(b.desc) + "</p>";
          }
        }
        if (refs.length) {
          html +=
            '<div class="citas-parrafo"><div class="et-citas">' +
            (b.numero ? "Citas del párrafo " + esc(b.numero) : "Citas de este apartado") +
            " · " +
            refs.length +
            "</div>" +
            refs
              .map((c, i) => nodoHtml(c, 1, { parrafo: b.numero, indice: i + 1 }))
              .join("") +
            "</div>";
        }
        return html;
      })
      .join("\n");

    return `<!doctype html>
<html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(doc.titulo)}</title>
<style>
  body{font:16px/1.7 Georgia,"Times New Roman",serif;max-width:720px;margin:0 auto;padding:28px 18px 64px;color:#352d25;background:#fffbf0}
  h1{font-size:1.7rem;line-height:1.2;margin:0 0 4px}
  .fuente{font:600 .72rem/1.4 system-ui,sans-serif;letter-spacing:.12em;text-transform:uppercase;color:#946b45;margin:0 0 22px}
  h2{font:600 1.05rem/1.3 system-ui,sans-serif;text-transform:uppercase;letter-spacing:.05em;color:#946b45;margin:28px 0 8px}
  p{margin:0 0 14px}
  p.q{background:#f0e6d2;padding:10px 14px;border-radius:10px;font-style:italic}
  p.cap{font:400 .78rem/1.45 system-ui,sans-serif;color:#8a7a63;margin-top:-6px}
  sup{color:#946b45;font-size:.68em;font-weight:700;vertical-align:super}
  .cita{border:1px solid #e6d9c3;background:#fff;border-radius:12px;padding:12px 14px;margin:0 0 12px;font-size:.94rem}
  .cita .et{font:700 .62rem/1 system-ui,sans-serif;letter-spacing:.1em;text-transform:uppercase;color:#946b45}
  .cita .tit{font:600 .95rem/1.35 system-ui,sans-serif;margin:4px 0 6px}
  .cita p{margin:0 0 8px}
  .cita p.v b{color:#946b45;margin-right:4px}
  .nota{border-left:3px solid #d8c3a2;padding-left:10px;margin:8px 0 0}
  .nota .ntit{font:700 .68rem/1.4 system-ui,sans-serif;text-transform:uppercase;letter-spacing:.06em;color:#946b45}
  .nota p{margin:2px 0 0;font-size:.9rem;color:#4a4034}
  .ref{margin:6px 0 0;font-size:.9rem;color:#4a4034}
  .ref b{color:#946b45;font-family:system-ui,sans-serif;font-size:.82rem}
  .ramas{margin:10px 0 0;padding-left:12px;border-left:2px dotted #d8c3a2}
  .cita .cita{margin:8px 0 0;background:#fffdf8;border-color:#ece0cb;padding:10px 12px;font-size:.9rem}
  .cita.nivel-2 .tit,.cita.nivel-3 .tit{font-size:.88rem}
  .cita .cita .et{color:#b08a5e}
  .refs-articulo{margin-top:32px;border-top:2px solid #e6d9c3;padding-top:12px}
  .refs-grupo{margin:10px 0 0}
  .refs-articulo ul{margin:4px 0 0;padding-left:20px;font-size:.9rem;color:#4a4034}
  .refs-articulo li{margin:0 0 4px}
  .pubs,.guia{margin:8px 0 0;font-size:.84rem;color:#4a4034}
  .et2{display:block;font:700 .62rem/1.5 system-ui,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#946b45}
  figure{margin:16px 0}
  img{max-width:100%;border-radius:10px}
  figcaption{font:400 .78rem/1.45 system-ui,sans-serif;color:#6f6252;margin-top:8px;padding-left:2px;border-left:3px solid #e6d9c3;padding-left:10px}
  .anexo{margin-top:40px;border-top:2px solid #e6d9c3;padding-top:12px}
  .anx{border:1px solid #e6d9c3;background:#fff;border-radius:12px;padding:12px 14px;margin:0 0 12px;font-size:.92rem}
  .anx-t{font:700 .72rem/1.4 system-ui,sans-serif;letter-spacing:.05em;text-transform:uppercase;color:#946b45;margin-bottom:6px}
  .anx-t .alias{font-weight:400;text-transform:none;letter-spacing:0;color:#8a7a63}
  .anx p{margin:0 0 8px}
  @media print{body{background:#fff;padding:0}.cita,.anx{break-inside:avoid}}
</style></head>
<body>
<h1>${esc(doc.titulo)}</h1>
${doc.fuente ? '<p class="fuente">' + esc(doc.fuente) + "</p>" : ""}
${cuerpo}
${refsArticuloHtml(doc)}
${anexoHtml(doc)}
</body></html>`;
  }

  /* ------------------------------- descarga ---------------------------------- */

  function descargar(html, titulo) {
    const nombre =
      String(titulo || "estudio")
        .replace(/[\\/:*?"<>|]/g, "")
        .replace(/\s+/g, " ")
        .slice(0, 60)
        .trim() || "estudio";
    const blob = new Blob([html], { type: "text/html;charset=utf-8" });
    const enlace = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = enlace;
    a.download = nombre + ".html";
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(enlace), 60000);
    return nombre + ".html";
  }

  /* ---------------------------------- inicio --------------------------------- */

  window.leerArticulo = construirEstudio;

  const mismaPagina = (a, b) => {
    try {
      const ua = new URL(a);
      const ub = new URL(b);
      ua.hash = "";
      ub.hash = "";
      return ua.href.replace(/\/$/, "") === ub.href.replace(/\/$/, "");
    } catch {
      return false;
    }
  };

  const enWol = HOSTS.has(location.hostname);
  const esArticulo = enWol && /\/wol\/d\//.test(location.pathname);

  let url = esArticulo ? location.href : "";
  if (!url) {
    url = window.prompt("Pega el enlace del artículo de wol.jw.org:", "https://wol.jw.org/es/wol/d/");
    url = (url || "").trim();
  }
  if (!url) return;

  let estudio;
  try {
    const html = mismaPagina(url, location.href)
      ? document.documentElement.outerHTML
      : await fetchText(url);
    estudio = await construirEstudio(url, html);
  } catch (e) {
    console.error("No se pudo leer el artículo:", e && e.message ? e.message : e);
    if (!esArticulo) {
      console.warn(
        "Abre el artículo en wol.jw.org y ejecuta el script desde esa misma página: el navegador bloquea las peticiones entre sitios distintos.",
      );
    }
    return;
  }

  window.__estudio = estudio;

  console.log("Preparando imágenes…");
  await incrustarImagenes(estudio.bloques);

  const salida = htmlDelDocumento(estudio);
  window.__estudioHtml = salida;

  const citas = Object.values(estudio.citas || {});
  const suma = (campo) => citas.reduce((n, c) => n + (c[campo] || []).length, 0);
  const imagenes = (estudio.bloques || []).filter((b) => b.tipo === "imagen" && b.src);
  const conDesc = imagenes.filter((b) => b.desc).length;
  const incrustadas = imagenes.filter((b) => b.data).length;
  const archivo = descargar(salida, estudio.titulo);

  console.log(
    "%c«" + estudio.titulo + "»",
    "font-weight:bold;font-size:14px",
    "\n" + (estudio.fuente || "") +
      "\nBloques: " + estudio.bloques.length +
      " · Citas con texto: " + estudio.totalCitas +
      " · Notas de versículo: " + suma("notas") +
      " · Referencias marginales: " + suma("referencias") +
      " · Referencias a publicaciones: " + suma("publicaciones") +
      " · Guía de estudio: " + suma("guia") +
      " · Anexo: " + (estudio.anexo || []).length +
      " · Citas anidadas: " +
      Object.values(estudio.citas || {}).reduce((n, c) => n + contarAnidadas(c), 0) +
      "\nImágenes: " + imagenes.length +
      " (" + conDesc + " con descripción, " + incrustadas + " incrustadas)" +
      "\nArchivo descargado: " + archivo + " (sin enlaces, todo el contenido dentro)",
  );
  console.log("Datos completos en window.__estudio; HTML en window.__estudioHtml.");
})();