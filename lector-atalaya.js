/*!
 * lector-atalaya.js — Lector de artículos de La Atalaya (wol.jw.org) para la consola del navegador.
 *
 * CÓMO USARLO
 *   1. Abre el artículo en https://wol.jw.org (por ejemplo, un artículo de estudio de La Atalaya).
 *   2. Abre la consola del navegador (F12 → Consola) y pega TODO este archivo. Pulsa Enter.
 *   3. Se abrirá una pestaña nueva con el documento completo y ordenado: cada párrafo indica sus
 *      citas; cada cita indica sus versículos, las notas de cada pasaje (Parte a, b, c…) y las
 *      notas de estudio (*); y cada publicación citada se expande con sus propias citas bíblicas
 *      y referencias.
 *
 *   Si el navegador bloquea la ventana emergente, el archivo se descarga automáticamente.
 *   Si ejecutas el script desde otra página, te pedirá el enlace del artículo (el navegador
 *   solo permite leer wol.jw.org cuando el script se ejecuta desde wol.jw.org).
 *
 * QUÉ EXTRAE
 *   - Bloques del artículo: títulos, preguntas, párrafos (con sus marcas de cita) e imágenes con
 *     su descripción.
 *   - Citas bíblicas: cada versículo con su pasaje y su texto.
 *   - Notas del artículo (Parte a, b, c…) indicando el párrafo al que pertenecen.
 *   - Notas de cada pasaje (Parte a, b, c…) y notas de estudio (*) indicando el pasaje y el
 *     versículo al que pertenecen.
 *   - Referencias marginales (otros pasajes) con su texto.
 *   - Guía de estudio (artículos de La Atalaya, ¡Despertad!, etc.).
 *   - Índice de las publicaciones (referencias como w05, w09, g17.4…) y, además, las citas
 *     bíblicas y referencias de esas publicaciones cuando se pueden abrir.
 *
 *   Por límite de peticiones solo se abren las primeras publicaciones citadas (ver MAX_GUIA y
 *   MAX_PUBLICACIONES al inicio del script); las demás quedan como enlace a la Biblioteca en línea.
 *
 * EN LA CONSOLA QUEDA DISPONIBLE
 *   window.__estudio        → los datos extraídos (JSON)
 *   window.__estudioHtml    → el HTML generado
 *   window.leerArticulo(url) → volver a extraer otro artículo
 */
(async function lectorAtalaya() {
  "use strict";

  const HOSTS = new Set(["wol.jw.org", "www.jw.org", "jw.org"]);
  const MAX_CITAS = 60; // citas del artículo principal
  const MAX_SEGMENTOS = 6;
  const MAX_REFERENCIAS = 60; // referencias marginales del artículo principal
  const MAX_GUIA = 10; // artículos de la guía de estudio que se expanden
  const MAX_PUBLICACIONES = 20; // publicaciones citadas que se expanden
  const MAX_CITAS_PUBLICACION = 10; // citas bíblicas por publicación expandida
  const MAX_REFERENCIAS_PUBLICACION = 15;
  const PRESUPUESTO_PAGINAS = 450; // páginas extra para expandir publicaciones
  const CONC = 6;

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

  const tipoDeMarca = (marca) => (/^[a-záéíóúüñ]$/i.test(String(marca || "")) ? "parte" : "estudio");

  const etiquetaNota = (marca, pasaje) => {
    const m = String(marca || "*");
    const prefijo = tipoDeMarca(m) === "parte" ? "Parte " : "Nota ";
    return prefijo + m + (pasaje ? " · " + pasaje : "");
  };

  const notaDePasaje = (marca, pasaje, texto) => {
    const m = String(marca || "*");
    return {
      marca: m,
      tipo: tipoDeMarca(m),
      pasaje: pasaje || "",
      titulo: etiquetaNota(m, pasaje),
      texto,
    };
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

  const unicos = (lista, clave) => {
    const vistas = new Set();
    const out = [];
    for (const item of lista || []) {
      const k = clave(item);
      if (vistas.has(k)) continue;
      vistas.add(k);
      out.push(item);
    }
    return out;
  };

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

  function notaDePaginaFn(doc, fnid, baseUrl) {
    const div = find(doc, (n) => n.tag === "div" && n.attrs["data-fnid"] === String(fnid));
    if (!div) return null;
    const enlaces = [];
    const texto = clean(
      renderTexto(div, (n, txt) => {
        if (clases(n).includes("fn-symbol")) return "";
        if (n.tag === "a" && n.attrs.href) {
          const u = abs(n.attrs.href, baseUrl);
          if (u && txt) enlaces.push({ texto: txt, url: u });
          return txt;
        }
        return txt;
      }),
    );
    return { texto, enlaces: unicos(enlaces, (e) => e.url + "|" + e.texto) };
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

  function agregarPublicaciones(lista, items) {
    const porTexto = new Map(lista.map((p) => [p.texto, p]));
    for (const item of items || []) {
      if (!item || !item.texto) continue;
      const existente = porTexto.get(item.texto);
      if (existente) {
        if (!existente.url && item.url) existente.url = item.url;
        continue;
      }
      const copia = { texto: item.texto, url: item.url || "" };
      porTexto.set(copia.texto, copia);
      lista.push(copia);
    }
  }

  function notasDeSeccion(sec, pasaje, span) {
    if (!sec) return [];
    const lis = findAll(sec, (n) => n.tag === "li" && clases(n).includes("footnote"));
    if (!lis.length) return [];

    const fnids = new Set();
    if (span) {
      findAll(span, (n) => n.tag === "a" && n.attrs["data-fnid"]).forEach((a) =>
        fnids.add(a.attrs["data-fnid"]),
      );
    }

    const notas = [];
    for (const li of lis) {
      const marca = find(li, (n) => n.tag === "span" && clases(n).includes("marker"));
      const cont = hijoDirecto(li, "scalableui") || li;
      const texto = clean(
        renderTexto(cont, (n, txt) => (clases(n).includes("fn-symbol") ? "" : txt)),
      );
      if (!texto) continue;
      const marcaTxt = marca ? clean(plainText(marca)) || "*" : "*";
      const fnid = String(li.attrs["data-extract-id"] || "").replace(/^verseFootnote-/, "");
      // Si el versículo tiene marcas propias, la nota debe corresponder a una de ellas.
      if (fnids.size && !(fnid && fnids.has(fnid))) continue;
      notas.push(notaDePasaje(marcaTxt, pasaje, texto));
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
      refs.push({ titulo, texto: "", url: abs(li.attrs["data-src"] || "", baseUrl) });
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

  function textoDeSpans(raiz) {
    const spans = findAll(raiz, (n) => n.tag === "span" && /^v\d+-\d+-\d+/.test(n.attrs.id || ""));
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

  function textoDeMarginal(doc) {
    return textoDeSpans(doc);
  }

  function pasajesDeMarginal(doc) {
    const lista = find(doc, (n) => n.tag === "ul" && clases(n).includes("results"));
    if (!lista) return [];
    const pasajes = [];
    let titulo = "";
    for (const li of lista.children || []) {
      if (li.text !== undefined) continue;
      const cls = clases(li);
      if (cls.includes("linkCard")) {
        const card = find(li, (n) => n.tag === "div" && clases(n).includes("cardLine1"));
        titulo = card ? clean(plainText(card)) : "";
        continue;
      }
      if (cls.includes("result")) {
        const texto = textoDeSpans(li);
        if (texto) pasajes.push({ titulo, texto });
        titulo = "";
      }
    }
    return pasajes;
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
    let notas = notasDeSeccion(sec, etiqueta, span);
    if (!notas.length) {
      notas = [];
      renderTexto(span, (n, txt) => {
        if (clases(n).includes("fn") && n.attrs["data-fnid"]) {
          const nota = notaDeVersiculo(doc, n.attrs["data-fnid"]);
          if (nota) notas.push(notaDePasaje(txt || "*", etiqueta, nota));
        }
        return "";
      });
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

  /* --------------------------- lectura de un documento ------------------------ */

  function leerBloques(articulo, baseUrl) {
    const citas = {};
    const orden = [];
    const grupos = new Map();
    const bloques = [];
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
        parrafo: "",
        versiculos: [],
        notas: [],
        referencias: [],
        publicaciones: [],
        guia: [],
        enlaces: [],
        segmentos: [],
      };
      orden.push(id);
      if (grupo) grupos.set(grupo, id);
      return id;
    };

    const saltar = new Set([
      "script", "style", "noscript", "textarea", "label", "input",
      "button", "form", "select", "svg",
    ]);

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
        if (saltar.has(t)) return;
        if (t === "br") {
          flush();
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

    const walkBlocks = (node) => {
      for (const child of node.children || []) {
        if (child.text !== undefined) continue;
        const t = child.tag;
        if (saltar.has(t)) continue;
        if (clases(child).includes("groupFootnote") || clases(child).includes("footnoteResult")) {
          continue;
        }
        if (t === "header") continue; // el título y la referencia ya van en la cabecera del documento

        if (/^h[1-4]$/.test(t)) {
          const texto = clean(plainText(child));
          if (texto) bloques.push({ tipo: "titulo", texto });
          continue;
        }
        if (t === "p") {
          const cls = String(child.attrs.class || "");
          if (/pubRefs/.test(cls)) continue;
          const vistos = [];
          const texto = renderParrafo(child, vistos);
          if (!texto) continue;
          const esPregunta = /\bqu\b/.test(cls);
          const num = find(child, (n) => clases(n).includes("parNum"));
          let numero = num ? String(num.attrs["data-pnum"] || "") : "";
          if (!numero && esPregunta) {
            const fuerte = find(child, (n) => n.tag === "strong");
            const m = fuerte ? clean(plainText(fuerte)).match(/^(\d+)\.?$/) : null;
            if (m) numero = m[1];
          }
          bloques.push({
            tipo: esPregunta ? "pregunta" : "parrafo",
            texto: esPregunta && numero ? texto.replace(/^\d+\.\s*/, "") : texto,
            numero,
            citas: vistos,
          });
          for (const id of vistos) if (!citas[id].parrafo) citas[id].parrafo = numero;
          continue;
        }
        if (t === "figure") {
          const imgs = findAll(child, (n) => n.tag === "img");
          const cap = find(child, (n) => n.tag === "figcaption");
          const desc = cap ? clean(plainText(cap)) : "";
          if (!imgs.length) {
            if (desc) bloques.push({ tipo: "imagen", src: "", desc });
          }
          for (const img of imgs) {
            const src = abs(img.attrs.src || img.attrs["data-src"] || "", baseUrl);
            if (!src) continue;
            bloques.push({
              tipo: "imagen",
              src,
              desc: desc || img.attrs.alt || "",
            });
          }
          continue;
        }
        if (t === "img") {
          const src = abs(child.attrs.src || child.attrs["data-src"] || "", baseUrl);
          if (src) bloques.push({ tipo: "imagen", src, desc: child.attrs.alt || "" });
          continue;
        }
        walkBlocks(child);
      }
    };

    walkBlocks(articulo);
    return { bloques, citas, orden };
  }

  /* ------------------------------ resolver citas ----------------------------- */

  async function resolverCitas(citas, orden, baseUrl, opts) {
    const getDocFn = opts.getDoc;
    const rootDoc = opts.rootDoc;
    const maxCitas = opts.maxCitas || MAX_CITAS;
    const maxReferencias = opts.maxReferencias || MAX_REFERENCIAS;

    await mapLimit(orden.slice(0, maxCitas), CONC, async (id) => {
      const cita = citas[id];
      const primero = cita.segmentos[0];
      if (!primero) return;

      if (cita.tipo === "nota") {
        cita.titulo = etiquetaNota(primero.marca);
        const u = abs(primero.href, baseUrl);
        cita.url = u;
        let datos = rootDoc ? notaDePaginaFn(rootDoc, primero.fnid, baseUrl) : null;
        if (!datos || !datos.texto) {
          datos = null;
          if (u) {
            try {
              const doc = await getDocFn(u);
              datos = notaDePaginaFn(doc, primero.fnid, u);
            } catch {
              datos = null;
            }
          }
        }
        if (datos) {
          cita.texto = datos.texto;
          cita.enlaces = datos.enlaces;
          agregarPublicaciones(
            cita.publicaciones,
            (datos.enlaces || [])
              .filter((e) => /\/wol\/(d|pc)\//.test(e.url))
              .map((e) => ({ texto: e.texto, url: e.url })),
          );
        }
        return;
      }

      const titulos = [];
      let previo = null;
      for (const seg of cita.segmentos.slice(0, MAX_SEGMENTOS)) {
        const u = abs(seg.href, baseUrl);
        if (!u) continue;
        let doc;
        try {
          doc = await getDocFn(u);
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
          if (!cita.versiculos.some((v) => v.ref === etiqueta)) {
            cita.versiculos.push({ n, ref: etiqueta, texto: r.texto });
          }
          agregar(cita.notas, r.notas, (x) => x.titulo + "|" + x.texto);
          agregar(cita.referencias, r.referencias, (x) => x.titulo + "|" + (x.url || ""));
          agregarPublicaciones(cita.publicaciones, r.publicaciones);
          agregar(cita.guia, r.guia, (x) => x.titulo + "|" + (x.url || ""));
        }
      }
      cita.titulo = [...new Set(titulos)].join("; ") || "Texto bíblico";
    });

    /* referencias marginales: se divide cada una en sus pasajes con su texto */
    const urlsMarginales = new Set();
    for (const id of orden.slice(0, maxCitas)) {
      for (const ref of citas[id].referencias || []) {
        if (ref.url) urlsMarginales.add(ref.url);
      }
    }
    const marginales = new Map();
    await mapLimit([...urlsMarginales].slice(0, maxReferencias), CONC, async (u) => {
      try {
        const doc = await getDocFn(u);
        const pasajes = pasajesDeMarginal(doc);
        if (pasajes.length) {
          marginales.set(u, pasajes);
        } else {
          const titulo = tituloDeMarginal(doc);
          const texto = textoDeMarginal(doc);
          if (texto) marginales.set(u, [{ titulo: titulo || "", texto }]);
        }
      } catch {
        /* la referencia queda solo con su título */
      }
    });

    for (const id of orden) {
      const cita = citas[id];
      if (!cita.referencias || !cita.referencias.length) continue;
      const nuevas = [];
      for (const ref of cita.referencias) {
        const pasajes = ref.url ? marginales.get(ref.url) : null;
        if (pasajes && pasajes.length) {
          for (const p of pasajes) {
            nuevas.push({ titulo: p.titulo || ref.titulo, texto: p.texto, url: ref.url });
          }
        } else {
          nuevas.push({ titulo: ref.titulo, texto: "", url: ref.url || "" });
        }
      }
      cita.referencias = unicos(nuevas, (x) => x.titulo + "|" + x.texto);
    }
  }

  /* --------------------------------- documento ------------------------------- */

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

    const contextoP = find(articulo, (n) => n.tag === "p" && clases(n).includes("contextTtl"));
    const contexto = contextoP ? clean(plainText(contextoP)) : "";

    const lectura = leerBloques(articulo, url);
    const bloques = lectura.bloques;
    const citas = lectura.citas;
    const orden = lectura.orden;

    /* ------------------------------ citas del artículo ------------------------- */

    const cache = new Map();
    const getDoc = (u) => {
      if (!cache.has(u)) cache.set(u, fetchText(u).then(parseHtml));
      return cache.get(u);
    };
    const presupuesto = { restante: PRESUPUESTO_PAGINAS };
    const getDocExtra = (u) => {
      if (!cache.has(u)) {
        if (presupuesto.restante <= 0) throw new Error("Se alcanzó el límite de páginas extra");
        presupuesto.restante -= 1;
      }
      return getDoc(u);
    };

    await resolverCitas(citas, orden, url, {
      getDoc,
      rootDoc: root,
      maxCitas: MAX_CITAS,
      maxReferencias: MAX_REFERENCIAS,
    });

    /* ------------------------- expandir publicaciones citadas ------------------ */

    const urls = new Map(); // url -> "guia" | "pub" (en orden de aparición)
    const itemsPorUrl = new Map(); // url -> [items de citas distintas]
    const agregarDestino = (grupo, item) => {
      if (!item || !item.url || !/\/wol\/(d|pc)\//.test(item.url)) return;
      if (!itemsPorUrl.has(item.url)) {
        itemsPorUrl.set(item.url, []);
        urls.set(item.url, grupo);
      }
      itemsPorUrl.get(item.url).push(item);
    };
    for (const id of orden) for (const g of citas[id].guia || []) agregarDestino("guia", g);
    for (const id of orden) for (const p of citas[id].publicaciones || []) agregarDestino("pub", p);

    const expandidas = new Map(); // docId -> resultado
    const porUrl = new Map(); // url -> promesa

    const expandir = (u) => {
      if (porUrl.has(u)) return porUrl.get(u);
      const promesa = (async () => {
        let doc;
        try {
          doc = await getDocExtra(u);
        } catch {
          return null;
        }
        const art =
          find(doc, (n) => n.tag === "article" && n.attrs.id === "article") ||
          find(doc, (n) => n.tag === "article") ||
          doc;
        const docId =
          (String((art.attrs && art.attrs.class) || "").match(/docId-(\d+)/) || [])[1] || u;
        if (expandidas.has(docId)) return expandidas.get(docId);

        const h1p = find(art, (n) => n.tag === "h1") || find(doc, (n) => n.tag === "h1");
        const tituloPub = h1p ? clean(plainText(h1p)) : "";
        const infoPub = find(doc, (n) => n.attrs.id === "documentCitationInformation");
        const divsPub = infoPub ? (infoPub.children || []).filter((c) => c.tag === "div") : [];
        const fuentePub = divsPub.length ? clean(plainText(divsPub[divsPub.length - 1])) : "";

        const lecturaPub = leerBloques(art, u);
        await resolverCitas(lecturaPub.citas, lecturaPub.orden, u, {
          getDoc: getDocExtra,
          rootDoc: doc,
          maxCitas: MAX_CITAS_PUBLICACION,
          maxReferencias: MAX_REFERENCIAS_PUBLICACION,
        });
        const resultado = {
          titulo: tituloPub,
          fuente: fuentePub,
          citas: lecturaPub.orden
            .map((cid) => lecturaPub.citas[cid])
            .filter((c) => c.texto || c.versiculos.length)
            .map((c) => {
              const { segmentos: _segmentos, ...resto } = c;
              return resto;
            }),
        };
        expandidas.set(docId, resultado);
        return resultado;
      })();
      porUrl.set(u, promesa);
      return promesa;
    };

    const entradas = [...urls];
    const aExpandir = [
      ...entradas.filter(([, g]) => g === "guia").map(([u]) => u).slice(0, MAX_GUIA),
      ...entradas.filter(([, g]) => g === "pub").map(([u]) => u).slice(0, MAX_PUBLICACIONES),
    ];
    if (aExpandir.length) {
      console.log(
        "Expandiendo citas de " + aExpandir.length + " publicaciones (de " + urls.size + " citadas)…",
      );
    }
    const resultados = new Map();
    let hechas = 0;
    await mapLimit(aExpandir, CONC, async (u) => {
      const r = await expandir(u);
      if (r) resultados.set(u, r);
      hechas += 1;
      if (hechas % 5 === 0 || hechas === aExpandir.length) {
        console.log("  Publicaciones expandidas: " + hechas + "/" + aExpandir.length);
      }
    });

    for (const [u, items] of itemsPorUrl) {
      const r = resultados.get(u);
      if (!r) continue;
      for (const item of items) {
        item.expandida = true;
        item.tituloPublicacion = r.titulo;
        item.fuentePublicacion = r.fuente;
        item.citas = r.citas;
      }
    }

    const totalCitas = Object.values(citas).filter(
      (c) => c.texto || c.versiculos.length,
    ).length;

    return {
      titulo,
      fuente,
      contexto,
      url,
      bloques,
      citas,
      totalCitas,
      publicacionesCitadas: urls.size,
      publicacionesExpandidas: resultados.size,
      publicacionesLimite: MAX_GUIA + MAX_PUBLICACIONES,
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

  /* --------------------------- documento HTML final -------------------------- */

  const esc = (s) =>
    String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  const numCita = (id) => String(id || "").replace(/^c/, "");

  const conMarcas = (texto) =>
    esc(texto).replace(
      /\{\{([\w-]+)\}\}/g,
      (_, id) =>
        '<sup class="marca"><a href="#cita-' + esc(id) + '">' + esc(numCita(id)) + "</a></sup>",
    );

  const versiculosHtml = (cita) => {
    if (!(cita.versiculos || []).length) return "";
    const items = cita.versiculos.map(
      (v) =>
        '<li><span class="vref">' +
        esc(v.ref || v.n) +
        '</span> <span class="vtexto">' +
        esc(v.texto) +
        "</span></li>",
    );
    return '<ul class="versiculos">' + items.join("") + "</ul>";
  };

  const notasHtml = (cita) => {
    if (!(cita.notas || []).length) return "";
    const items = cita.notas.map(
      (n) =>
        '<li><span class="nota-marca">' +
        esc((n.tipo === "parte" ? "Parte " : "Nota de estudio ") + (n.marca || "*")) +
        "</span>" +
        (n.pasaje ? ' <span class="nota-pasaje">(' + esc(n.pasaje) + ")</span>" : "") +
        ": " +
        esc(n.texto) +
        "</li>",
    );
    return '<ul class="notas">' + items.join("") + "</ul>";
  };

  const referenciasHtml = (cita) => {
    if (!(cita.referencias || []).length) return "";
    const items = cita.referencias.map(
      (r) =>
        '<li><span class="rref">' +
        esc(r.titulo) +
        "</span>" +
        (r.texto ? ": " + esc(r.texto) : "") +
        "</li>",
    );
    return '<ul class="referencias">' + items.join("") + "</ul>";
  };

  const publicacionHtml = (pub) => {
    const lista = pub.citas || [];
    if (!lista.length) return "";
    const partes = ['<div class="publicacion">'];
    const cabecera = [pub.tituloPublicacion, pub.fuentePublicacion].filter(Boolean).join(" · ");
    partes.push(
      '<p class="publicacion-cabecera"><span class="et2">Citas de esta publicación</span>' +
        (cabecera ? " " + esc(cabecera) : "") +
        "</p>",
    );
    partes.push('<ol class="publicacion-citas">');
    for (const c of lista) {
      if (c.tipo === "nota") {
        partes.push(
          '<li><p class="pc-titulo">' +
            esc(
              "Nota del artículo" +
                (c.titulo ? " · " + c.titulo : "") +
                (c.parrafo ? " · Párrafo " + c.parrafo : ""),
            ) +
            "</p>" +
            (c.texto ? "<p>" + esc(c.texto) + "</p>" : "") +
            "</li>",
        );
        continue;
      }
      partes.push(
        '<li><p class="pc-titulo">' +
          esc(c.titulo || "Cita bíblica") +
          (c.parrafo ? " · Párrafo " + esc(c.parrafo) : "") +
          "</p>" +
          versiculosHtml(c) +
          notasHtml(c) +
          referenciasHtml(c) +
          "</li>",
      );
    }
    partes.push("</ol></div>");
    return partes.join("");
  };

  const citaHtml = (cita) => {
    const esNota = cita.tipo === "nota";
    const titulo = [];
    if (cita.titulo) titulo.push(cita.titulo);
    if (esNota && cita.parrafo) titulo.push("Párrafo " + cita.parrafo);
    const partes = [];
    partes.push(
      '<article class="cita' +
        (esNota ? " cita-nota" : "") +
        '" id="cita-' +
        esc(cita.id) +
        '" data-tipo="' +
        esc(cita.tipo) +
        '" data-parrafo="' +
        esc(cita.parrafo || "") +
        '">',
    );
    partes.push(
      '<h5><span class="cita-num">' +
        (esNota ? "Nota " : "Cita ") +
        esc(numCita(cita.id)) +
        "</span>" +
        (titulo.length
          ? ' <span class="cita-titulo">' + esc(titulo.join(" · ")) + "</span>"
          : "") +
        "</h5>",
    );
    partes.push('<dl class="campos">');
    if (cita.texto) partes.push("<dt>Texto</dt><dd><p>" + esc(cita.texto) + "</p></dd>");
    if ((cita.versiculos || []).length) {
      partes.push("<dt>Versículos</dt><dd>" + versiculosHtml(cita) + "</dd>");
    }
    if ((cita.notas || []).length) {
      partes.push("<dt>Notas de los pasajes</dt><dd>" + notasHtml(cita) + "</dd>");
    }
    if ((cita.referencias || []).length) {
      partes.push("<dt>Otras referencias</dt><dd>" + referenciasHtml(cita) + "</dd>");
    }
    if ((cita.publicaciones || []).length) {
      partes.push('<dt>Referencias a publicaciones</dt><dd><ul class="publicaciones">');
      for (const pub of cita.publicaciones) {
        partes.push(
          "<li>" +
            (pub.url
              ? '<a href="' + esc(pub.url) + '">' + esc(pub.texto) + "</a>"
              : esc(pub.texto)) +
            publicacionHtml(pub) +
            "</li>",
        );
      }
      partes.push("</ul></dd>");
    }
    if ((cita.guia || []).length) {
      partes.push('<dt>Guía de estudio</dt><dd><ul class="guia">');
      for (const g of cita.guia) {
        partes.push(
          "<li>" +
            (g.url ? '<a href="' + esc(g.url) + '">' + esc(g.titulo) + "</a>" : esc(g.titulo)) +
            (g.fuente ? " (" + esc(g.fuente) + ")" : "") +
            publicacionHtml(g) +
            "</li>",
        );
      }
      partes.push("</ul></dd>");
    }
    partes.push("</dl>");
    if (cita.url) {
      partes.push(
        '<p class="enlace"><a href="' + esc(cita.url) + '">Ver en la Biblioteca en línea</a></p>',
      );
    }
    partes.push("</article>");
    return partes.join("");
  };

  function htmlDelDocumento(doc) {
    const citas = doc.citas || {};
    const todas = Object.values(citas);

    const cuerpo = (doc.bloques || [])
      .map((b, i) => {
        const ids = b.citas || [];
        const refs = ids.map((id) => citas[id]).filter(Boolean);

        if (b.tipo === "titulo") {
          return (
            '<section class="bloque titulo" data-tipo="titulo"><h2>' +
            esc(b.texto) +
            "</h2></section>"
          );
        }
        if (b.tipo === "imagen") {
          if (!b.src && !b.desc) return "";
          return (
            '<section class="bloque imagen" data-tipo="imagen">' +
            (b.src
              ? '<figure><img src="' +
                esc(b.src) +
                '" alt="' +
                esc(b.desc || "") +
                '">' +
                (b.desc ? "<figcaption>" + esc(b.desc) + "</figcaption>" : "") +
                "</figure>"
              : '<p class="descripcion-imagen">' + esc(b.desc) + "</p>") +
            "</section>"
          );
        }

        const esPregunta = b.tipo === "pregunta";
        const nombre = esPregunta ? "Pregunta" : "Párrafo";
        const ancla = (esPregunta ? "pregunta-" : "parrafo-") + (b.numero || i);
        const partes = [];
        partes.push(
          '<section class="bloque ' +
            (esPregunta ? "pregunta" : "parrafo") +
            '" id="' +
            esc(ancla) +
            '" data-tipo="' +
            esc(b.tipo) +
            '" data-numero="' +
            esc(b.numero || "") +
            '" data-citas="' +
            esc(ids.join(" ")) +
            '">',
        );
        partes.push("<h3>" + nombre + (b.numero ? " " + esc(b.numero) : "") + "</h3>");
        partes.push('<p class="texto">' + conMarcas(b.texto) + "</p>");
        if (ids.length) {
          const lista = ids
            .map(
              (id) =>
                "Cita " +
                numCita(id) +
                (citas[id] && citas[id].titulo ? " (" + citas[id].titulo + ")" : ""),
            )
            .join("; ");
          partes.push(
            '<p class="refs-parrafo">Referencias de este ' +
              (esPregunta ? "bloque" : "párrafo") +
              ": " +
              esc(lista) +
              "</p>",
          );
          partes.push('<div class="citas">' + refs.map(citaHtml).join("") + "</div>");
        }
        partes.push("</section>");
        return partes.join("");
      })
      .filter(Boolean)
      .join("\n");

    const suma = (campo) => todas.reduce((n, c) => n + (c[campo] || []).length, 0);
    const notasArticulo = todas.filter((c) => c.tipo === "nota").length;
    const partesNotas = todas.reduce(
      (n, c) => n + (c.notas || []).filter((x) => x.tipo === "parte").length,
      0,
    );
    const notasEstudio = todas.reduce(
      (n, c) => n + (c.notas || []).filter((x) => x.tipo !== "parte").length,
      0,
    );

    const meta = [
      ["Enlace original", doc.url ? '<a href="' + esc(doc.url) + '">' + esc(doc.url) + "</a>" : ""],
      ["Sección", doc.contexto ? esc(doc.contexto) : ""],
      ["Bloques", String((doc.bloques || []).length)],
      ["Citas con texto", String(doc.totalCitas || 0)],
      ["Notas del artículo", String(notasArticulo)],
      ["Partes (notas con letra)", String(partesNotas)],
      ["Notas de estudio (*)", String(notasEstudio)],
      ["Otras referencias", String(suma("referencias"))],
      [
        "Referencias a publicaciones",
        String(suma("publicaciones")) +
          (doc.publicacionesCitadas
            ? " (" +
              (doc.publicacionesExpandidas || 0) +
              " de " +
              doc.publicacionesCitadas +
              " expandidas)"
            : ""),
      ],
      ["Guía de estudio", String(suma("guia"))],
    ].filter(([, v]) => v !== "" && v !== undefined && v !== "0");

    const metaHtml = meta
      .map(([k, v]) => "<dt>" + esc(k) + "</dt><dd>" + v + "</dd>")
      .join("");

    return `<!doctype html>
<html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(doc.titulo)}</title>
<style>
  *{box-sizing:border-box}
  body{font:16px/1.7 Georgia,"Times New Roman",serif;max-width:760px;margin:0 auto;padding:28px 18px 64px;color:#352d25;background:#fffbf0}
  h1{font-size:1.7rem;line-height:1.2;margin:0 0 4px}
  .fuente{font:600 .72rem/1.4 system-ui,sans-serif;letter-spacing:.12em;text-transform:uppercase;color:#946b45;margin:0 0 12px}
  .meta{display:grid;grid-template-columns:max-content 1fr;gap:2px 12px;font:400 .78rem/1.5 system-ui,sans-serif;color:#5b4f41;margin:0 0 12px;padding:10px 12px;background:#f0e6d2;border-radius:10px}
  .meta dt{font-weight:700;color:#946b45}
  .meta dd{margin:0;overflow-wrap:anywhere}
  .leyenda{font:400 .72rem/1.5 system-ui,sans-serif;color:#8a7a63;margin:0 0 18px}
  h2{font:600 1.05rem/1.3 system-ui,sans-serif;text-transform:uppercase;letter-spacing:.05em;color:#946b45;margin:28px 0 8px}
  .bloque{margin:0 0 22px}
  .bloque h3{font:700 .72rem/1.4 system-ui,sans-serif;letter-spacing:.1em;text-transform:uppercase;color:#946b45;margin:0 0 4px}
  p{margin:0 0 12px}
  p.texto{font-size:1.02rem}
  .bloque.pregunta p.texto{background:#f0e6d2;padding:10px 14px;border-radius:10px;font-style:italic}
  sup.marca a{color:#946b45;text-decoration:none;font-weight:700}
  .refs-parrafo{font:400 .74rem/1.5 system-ui,sans-serif;color:#8a7a63;margin:-4px 0 10px}
  .citas{margin:0 0 8px}
  .cita{border:1px solid #e6d9c3;background:#fff;border-radius:12px;padding:12px 14px;margin:0 0 12px;font-size:.94rem}
  .cita.cita-nota{background:#fdf7ea}
  .cita h5{font:600 .95rem/1.35 system-ui,sans-serif;margin:0 0 8px}
  .cita-num{font:700 .68rem/1 system-ui,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#946b45}
  .cita-titulo{font-weight:600}
  .campos{margin:0}
  .campos dt{font:700 .66rem/1.6 system-ui,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#946b45;margin-top:8px}
  .campos dd{margin:0}
  .versiculos,.notas,.referencias,.publicaciones,.guia{margin:0;padding:0 0 0 18px}
  .versiculos li,.notas li,.referencias li,.publicaciones li,.guia li{margin:0 0 6px}
  .vref,.rref,.nota-marca{font:600 .78rem/1.4 system-ui,sans-serif;color:#946b45}
  .nota-pasaje{font:400 .78rem/1.4 system-ui,sans-serif;color:#8a7a63}
  .notas li,.referencias li{font-size:.9rem;color:#4a4034}
  .publicacion{margin:6px 0 0;padding:8px 10px;border-left:3px solid #d8c3a2;background:#fdfaf3;border-radius:0 8px 8px 0;font-size:.88rem}
  .publicacion-cabecera{font:600 .72rem/1.4 system-ui,sans-serif;color:#4a4034;margin:0 0 6px}
  .et2{display:block;font:700 .62rem/1.5 system-ui,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#946b45}
  .pc-titulo{font:600 .84rem/1.35 system-ui,sans-serif;margin:0 0 3px}
  .publicacion-citas{margin:0;padding:0 0 0 16px}
  .publicacion-citas>li{margin:0 0 8px}
  .enlace{font:500 .72rem/1 system-ui,sans-serif;margin:8px 0 0}
  .enlace a{color:#8a7a63}
  a{color:#946b45}
  figure{margin:16px 0}
  img{max-width:100%;border-radius:10px}
  figcaption{font:400 .74rem/1.4 system-ui,sans-serif;color:#8a7a63;margin-top:6px}
  @media print{body{background:#fff;padding:0}.cita,.publicacion{break-inside:avoid}}
</style></head>
<body>
<article id="documento">
<header class="cabecera">
<h1>${esc(doc.titulo)}</h1>
${doc.fuente ? '<p class="fuente">' + esc(doc.fuente) + "</p>" : ""}
<dl class="meta">${metaHtml}</dl>
<p class="leyenda">Estructura: cada bloque (párrafo, pregunta, título o imagen) indica sus citas. Cada cita bíblica muestra sus versículos, las notas de cada pasaje (Parte a, b, c…) y las notas de estudio (*). Las publicaciones citadas incluyen sus propias citas bíblicas y referencias cuando están expandidas.</p>
</header>
${cuerpo}
</article>
</body></html>`;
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
  const salida = htmlDelDocumento(estudio);
  window.__estudioHtml = salida;

  const citas = Object.values(estudio.citas || {});
  const suma = (campo) => citas.reduce((n, c) => n + (c[campo] || []).length, 0);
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
      "\nPublicaciones expandidas: " + estudio.publicacionesExpandidas +
      " de " + estudio.publicacionesCitadas + " citadas",
  );
  console.log("Datos completos en window.__estudio; HTML en window.__estudioHtml.");

  const ventana = window.open("", "_blank");
  if (ventana) {
    ventana.document.open();
    ventana.document.write(salida);
    ventana.document.close();
  } else {
    const nombre =
      String(estudio.titulo || "estudio")
        .replace(/[\\/:*?"<>|]/g, "")
        .slice(0, 60)
        .trim() || "estudio";
    const blob = new Blob([salida], { type: "text/html;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = nombre + ".html";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
})();