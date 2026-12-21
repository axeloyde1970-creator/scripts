/*!
 * lector-atalaya.js — Lector de artículos y reuniones de jw.org (jw.org / wol.jw.org).
 * VERSIÓN AUTÓNOMA: el HTML resultante no tiene ni un solo enlace; todo el contenido va dentro.
 *
 * CÓMO SE USA
 *   1. Abre el artículo o la reunión en jw.org o en wol.jw.org.
 *   2. Abre la consola del navegador (F12 → Consola) y pega TODO este archivo. Pulsa Enter.
 *   3. No hay que pegar ningún enlace: se lee la página que tienes abierta y el HTML se descarga solo.
 *
 * QUÉ LLEVA EL HTML (todo dentro del archivo, sin enlaces)
 *   - Bloques del artículo: títulos, preguntas, párrafos e imágenes.
 *   - Cada imagen con su descripción debajo, tomada del alt, title, aria, atributos data-*,
 *     el figcaption o la leyenda más cercana.
 *   - Imágenes incrustadas dentro del propio HTML (base64) cuando el navegador lo permite.
 *   - Cada párrafo va seguido de sus citas, numeradas y etiquetadas: los versículos citados
 *     con su texto, las partes a/b/c, las notas de estudio y las referencias marginales.
 *   - Los textos bíblicos se abren con el rango exacto de versículos que cita la página
 *     (atributo data-targetverses, el enlace o el propio texto), no el capítulo entero.
 *   - Las citas a publicaciones (por ejemplo "wcg cap. 22", "rr 67, 68") se traen con su
 *     contenido dentro: párrafos, versículos citados y demás referencias.
 *   - Las referencias bíblicas que la página muestra como texto sin enlace también se abren.
 *   - Anexo final con el texto de las publicaciones citadas.
 *
 * EN LA CONSOLA QUEDA DISPONIBLE
 *   window.__estudio     → los datos extraídos (JSON)
 *   window.__estudioHtml → el HTML generado
 */
(async function lectorAtalaya() {
  "use strict";

  const HOSTS = ["jw.org", "www.jw.org", "wol.jw.org"];
  const MAX_CITAS = 200;
  const MAX_DOCUMENTOS = 8;
  const MAX_VERSICULOS = 40;
  const MAX_IMAGENES = 80;
  const MAX_TEXTO_DOC = 7000;
  const MAX_ANEXO = 40;
  const CONC = 6;

  /* ----------------------------- mini parser HTML ---------------------------- */

  const VOID = new Set([
    "area", "base", "br", "col", "embed", "hr", "img", "input",
    "link", "meta", "param", "source", "track", "wbr",
  ]);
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

  const compactar = (nums) => {
    const s = [...new Set(nums)].filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
    const partes = [];
    let i = 0;
    while (i < s.length) {
      let j = i;
      while (j + 1 < s.length && s[j + 1] === s[j] + 1) j += 1;
      if (j > i + 1) partes.push(s[i] + "-" + s[j]);
      else if (j === i + 1) partes.push(s[i] + "," + s[j]);
      else partes.push(String(s[i]));
      i = j + 1;
    }
    return partes.join(",");
  };

  /* --------------------------------- los libros ------------------------------ */

  const LIBROS = [
    [1, "Génesis", "génesis", "gn gen génesis genesis"],
    [2, "Éxodo", "éxodo", "ex éxodo exodo"],
    [3, "Levítico", "levítico", "lv le lev levítico levitico"],
    [4, "Números", "números", "nm núm num números numeros"],
    [5, "Deuteronomio", "deuteronomio", "dt deu deuteronomio"],
    [6, "Josué", "josué", "jos josué josue"],
    [7, "Jueces", "jueces", "jue jc jueces"],
    [8, "Rut", "rut", "rt rut"],
    [9, "1 Samuel", "1-samuel", "1sa 1s 1 samuel"],
    [10, "2 Samuel", "2-samuel", "2sa 2s 2 samuel"],
    [11, "1 Reyes", "1-reyes", "1re 1r 1 reyes"],
    [12, "2 Reyes", "2-reyes", "2re 2r 2 reyes"],
    [13, "1 Crónicas", "1-crónicas", "1cr 1 crónicas 1 cronicas"],
    [14, "2 Crónicas", "2-crónicas", "2cr 2 crónicas 2 cronicas"],
    [15, "Esdras", "esdras", "esd esdras"],
    [16, "Nehemías", "nehemías", "neh nehemías nehemias"],
    [17, "Ester", "ester", "est ester"],
    [18, "Job", "job", "job"],
    [19, "Salmos", "salmos", "sl sal salmo salmos ps"],
    [20, "Proverbios", "proverbios", "pr pro proverbios"],
    [21, "Eclesiastés", "eclesiastés", "ec ecl eclesiastés eclesiastes"],
    [22, "Cantares", "cantares", "cnt can cantares"],
    [23, "Isaías", "isaías", "is isa isaías isaias"],
    [24, "Jeremías", "jeremías", "jer jeremías jeremias"],
    [25, "Lamentaciones", "lamentaciones", "lam lamentaciones"],
    [26, "Ezequiel", "ezequiel", "eze ez ezequiel"],
    [27, "Daniel", "daniel", "dn dan daniel"],
    [28, "Oseas", "oseas", "os oseas"],
    [29, "Joel", "joel", "jl joel"],
    [30, "Amós", "amós", "am amós amos"],
    [31, "Abdías", "abdías", "abd abdías abdias"],
    [32, "Jonás", "jonás", "jon jonás jonas"],
    [33, "Miqueas", "miqueas", "miq miqueas"],
    [34, "Nahúm", "nahúm", "nah nahúm nahum"],
    [35, "Habacuc", "habacuc", "hab habacuc"],
    [36, "Sofonías", "sofonías", "sof sofonías sofonias"],
    [37, "Hageo", "hageo", "hag hageo"],
    [38, "Zacarías", "zacarías", "zac zacarías zacarias"],
    [39, "Malaquías", "malaquías", "mal malaquías malaquias"],
    [40, "Mateo", "mateo", "mt mat mateo"],
    [41, "Marcos", "marcos", "mr mar marcos"],
    [42, "Lucas", "lucas", "lu luc lucas"],
    [43, "Juan", "juan", "jn jua juan"],
    [44, "Hechos", "hechos", "hch hech hechos"],
    [45, "Romanos", "romanos", "ro rom romanos"],
    [46, "1 Corintios", "1-corintios", "1co 1 corintios"],
    [47, "2 Corintios", "2-corintios", "2co 2 corintios"],
    [48, "Gálatas", "gálatas", "gá gal gálatas galatas"],
    [49, "Efesios", "efesios", "ef efe efesios"],
    [50, "Filipenses", "filipenses", "flp fil filipenses"],
    [51, "Colosenses", "colosenses", "col colosenses"],
    [52, "1 Tesalonicenses", "1-tesalonicenses", "1ts 1 tesalonicenses"],
    [53, "2 Tesalonicenses", "2-tesalonicenses", "2ts 2 tesalonicenses"],
    [54, "1 Timoteo", "1-timoteo", "1ti 1 timoteo"],
    [55, "2 Timoteo", "2-timoteo", "2ti 2 timoteo"],
    [56, "Tito", "tito", "tit tito"],
    [57, "Filemón", "filemón", "flm filemón filemon"],
    [58, "Hebreos", "hebreos", "heb hebreos"],
    [59, "Santiago", "santiago", "snt sant santiago"],
    [60, "1 Pedro", "1-pedro", "1pe 1 pedro"],
    [61, "2 Pedro", "2-pedro", "2pe 2 pedro"],
    [62, "1 Juan", "1-juan", "1jn 1 juan"],
    [63, "2 Juan", "2-juan", "2jn 2 juan"],
    [64, "3 Juan", "3-juan", "3jn 3 juan"],
    [65, "Judas", "judas", "jud judas"],
    [66, "Revelación", "revelación", "ap rev revelación revelacion apocalipsis"],
  ];

  const LIBRO_POR_NUMERO = new Map();
  const LIBRO_POR_ABREV = new Map();
  for (const [n, nombre, slug, abreviaturas] of LIBROS) {
    const libro = { n, nombre, slug };
    LIBRO_POR_NUMERO.set(n, libro);
    for (const a of abreviaturas.split(" ")) {
      if (a) LIBRO_POR_ABREV.set(a.replace(/\./g, "").toLowerCase(), libro);
    }
    LIBRO_POR_ABREV.set(nombre.toLowerCase(), libro);
  }

  const libroPorNombre = (texto) => {
    const t = clean(texto).replace(/\.$/, "").toLowerCase();
    if (!t) return null;
    if (LIBRO_POR_ABREV.has(t)) return LIBRO_POR_ABREV.get(t);
    const sinPunto = t.replace(/\./g, "");
    return LIBRO_POR_ABREV.get(sinPunto) || null;
  };

  /* capítulos de cada libro, para desarmar el número de jw.org (libro + capítulo + versículo) */
  const CAPITULOS = [
    50, 40, 27, 36, 34, 24, 21, 4, 31, 24, 22, 25, 29, 36, 10, 13, 10, 42, 150, 31, 12, 8,
    66, 52, 5, 48, 12, 14, 3, 9, 1, 4, 7, 3, 3, 3, 2, 14, 4, 28, 16, 24, 21, 28, 16, 16,
    13, 6, 6, 4, 4, 5, 3, 6, 4, 3, 1, 13, 5, 5, 3, 5, 5, 1, 1, 22,
  ];

  function datosDeNumero(valor) {
    const d = String(valor || "").replace(/\D/g, "");
    if (d.length < 5 || d.length > 9) return null;
    const v = Number(d.slice(-3));
    const resto = d.slice(0, -3);
    if (!v || resto.length < 2) return null;
    const cap = Number(resto.slice(-3));
    const n = Number(resto.slice(0, -3));
    const tope = CAPITULOS[n - 1];
    if (!n || !cap || !tope || cap > tope) return null;
    return { n, cap, v };
  }

  /* identificadores de versículo: "v19100002" (jw.org) y "v19-100-2" (wol) */
  function datosDeId(id) {
    const t = String(id || "");
    if (!/^v\d/.test(t)) return null;
    if (/^v\d+-\d+-\d+/.test(t)) {
      const m = t.match(/^v(\d+)-(\d+)-(\d+)/);
      if (!m) return null;
      return { n: Number(m[1]), cap: Number(m[2]), v: Number(m[3]) };
    }
    return datosDeNumero(t.slice(1));
  }

  /* "3014001-3014057,3015001" → lista de versículos */
  function versiculosDeObjetivos(texto) {
    const salida = [];
    for (const parte of String(texto || "").split(",")) {
      const p = parte.trim();
      if (!p) continue;
      const m = p.match(/^(\d+)(?:\s*-\s*(\d+))?$/);
      if (!m) continue;
      const a = datosDeNumero(m[1]);
      if (!a) continue;
      const b = m[2] ? datosDeNumero(m[2]) : a;
      if (b && a.n === b.n && a.cap === b.cap && b.v >= a.v) {
        for (let v = a.v; v <= b.v && v - a.v < 200; v += 1) {
          salida.push({ n: a.n, cap: a.cap, v });
        }
      } else {
        salida.push(a);
      }
    }
    return salida;
  }

  /* "Sl 100:2" / "Salmo 100:2,3" / "Le 15:13-15" → {n, cap, vers} */
  function referenciaDeTexto(texto) {
    const t = clean(texto).replace(/\u00a0/g, " ").replace(/[.,;]+$/, "");
    const m = t.match(
      /^((?:[1-3]\s*)?[A-Za-zÁÉÍÓÚÜÑáéíóúüñ.]{1,18}\.?)\s*(\d+)(?::\s*([\d\s,–\-]+))?$/,
    );
    if (!m) return null;
    const libro = libroPorNombre(m[1]);
    if (!libro) return null;
    const cap = Number(m[2]);
    if (!cap) return null;
    const vers = [];
    const resto = m[3] || "";
    for (const parte of resto.split(",")) {
      const p = parte.trim();
      if (!p) continue;
      const r = p.match(/^(\d+)\s*[-–]\s*(\d+)$/);
      if (r) {
        for (let v = Number(r[1]); v <= Number(r[2]) && v - Number(r[1]) < 60; v += 1) {
          vers.push(v);
        }
      } else if (/^\d+$/.test(p)) {
        vers.push(Number(p));
      }
    }
    return { n: libro.n, cap, vers };
  }

  /* direcciones posibles de un capítulo bíblico, la primera que responda se usa */
  function urlsDeBiblia(n, cap, href) {
    const libro = LIBRO_POR_NUMERO.get(n);
    const lista = [];
    if (href && /^https?:/i.test(href)) lista.push(href);
    if (libro) {
      lista.push(
        "https://www.jw.org/es/biblioteca/biblia/biblia-estudio/libros/" +
          encodeURIComponent(libro.slug) +
          "/" +
          cap +
          "/",
      );
    }
    lista.push("https://wol.jw.org/es/wol/b/r4/lp-s/nwt/" + n + "/" + cap);
    return [...new Set(lista)];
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

  const srcDeImg = (img, base) => {
    const directo = img.attrs.src || img.attrs["data-src"] || img.attrs["data-lazy-src"] || "";
    if (directo && !/^data:image\/gif/i.test(directo)) return abs(directo, base);
    const srcset = img.attrs.srcset || img.attrs["data-srcset"] || "";
    const primero = srcset.split(",")[0].trim().split(/\s+/)[0];
    return primero ? abs(primero, base) : "";
  };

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

  /* -------------------------- leer el texto de una cita ---------------------- */

  const SALTAR = new Set([
    "script", "style", "noscript", "textarea", "label", "input",
    "button", "form", "select", "svg",
  ]);

  const CLASES_IGNORADAS =
    /^(noPrint|jsPinnedAudioPlayer|jsAudioPlayer|video-js|actionBar|actionBarData|sbNavBar|jsLockedChrome|lnc-firstRunPopup|screenReaderNavLinkTop|vjs-|jsEmbeddedContentPoster|pubRefs)$/;

  const esIgnorado = (n) => {
    const cls = clases(n);
    if (cls.some((c) => c && CLASES_IGNORADAS.test(c))) return true;
    if (n.tag === "div" && n.attrs.id === "streamingAudio") return true;
    return false;
  };

  /* texto de un párrafo, con la lista de citas que contiene */
  function citasDelNodo(nodo) {
    const citas = [];
    const walk = (n) => {
      if (n.text !== undefined) return;
      if (n.tag === "a") {
        const cita = citaDeAncla(n);
        if (cita) citas.push(cita);
        return;
      }
      for (const c of n.children || []) walk(c);
    };
    walk(nodo);
    return citas;
  }

  function citaDeAncla(a) {
    const cls = clases(a);
    const href = a.attrs.href || "";
    const texto = clean(renderTexto(a));
    const fnid = a.attrs["data-fnid"];
    if (fnid) return { tipo: "nota", texto: texto || "*", fnid: String(fnid), href };

    const objetivos = a.attrs["data-targetverses"] || "";
    const esBiblia =
      Boolean(objetivos) ||
      cls.some((c) => /jsBibleLink|bibleLink|biblia|scripture/i.test(c)) ||
      /\/biblioteca\/biblia|biblia-estudio|\/wol\/bc\/|\/wol\/b\//i.test(href) ||
      /#v\d/.test(href);
    if (esBiblia && (texto || objetivos)) {
      return { tipo: "versiculo", texto, href, objetivos };
    }

    if (
      texto &&
      !/^canci[oó]n\b/i.test(texto) &&
      /\/biblioteca\/|\/wol\/(d|pc|p)\//i.test(href) &&
      !/\/biblioteca\/biblia\//i.test(href) &&
      !/\/m[uú]sica/i.test(href)
    ) {
      return { tipo: "documento", texto, href };
    }
    return null;
  }

  /* ---------------------- versículos dentro de una página -------------------- */

  function textoDeVersiculos(doc) {
    const versos = new Map();
    let actual = null;
    let parar = false;

    const push = (t) => {
      if (!actual) return;
      const x = String(t || "");
      if (x.trim()) actual.partes.push(x);
    };

    const walk = (n) => {
      if (parar) return;
      if (n.text !== undefined) {
        push(n.text);
        return;
      }
      const t = n.tag;
      if (t === "script" || t === "style" || t === "noscript" || t === "textarea") return;
      const cls = clases(n);
      if (actual && t !== "a" && cls.some((c) => /^(footnote|footnotes|studyNote|studyNotes|sbFootnote|gen-field)/i.test(c))) {
        parar = true;
        return;
      }
      if (t === "br") {
        push(" ");
        return;
      }
      if (cls.includes("verseNum") || cls.includes("chapterNum") || cls.includes("superscription")) {
        return;
      }
      if (t === "a") {
        const anchor = String(n.attrs["data-anchor"] || "");
        const nota = n.attrs["data-fnid"] || (anchor.match(/#(fn\w+)/) || [])[1];
        if (nota) {
          if (actual) actual.notas.push(String(nota));
          return;
        }
        if (cls.some((c) => /xrefLink|jsHighlightOnly|fn-symbol/i.test(c))) return;
        const txt = clean(renderTexto(n));
        if (txt) push(" " + txt + " ");
        return;
      }
      if (n.attrs && (n.attrs["data-fnid"] || n.attrs["data-extract-id"])) return;
      if (n.attrs && /^fn[0-9a-z]+$/i.test(String(n.attrs.id || ""))) return;
      const datos = datosDeId(n.attrs && n.attrs.id);
      if (datos && !versos.has(datos.v)) {
        actual = { n: datos.v, cap: datos.cap, libro: datos.n, partes: [], notas: [] };
        versos.set(datos.v, actual);
        for (const c of n.children || []) {
          if (c.text !== undefined && /^\s*\d+\s*$/.test(c.text)) continue;
          walk(c);
        }
        return;
      }
      for (const c of n.children || []) walk(c);
    };

    const raiz =
      find(doc, (n) => n.tag === "div" && clases(n).includes("bodyTxt")) ||
      find(doc, (n) => n.tag === "div" && n.attrs.id === "bibleText") ||
      find(doc, (n) => n.tag === "article") ||
      doc;
    walk(raiz);

    const salida = new Map();
    for (const [n, v] of versos) {
      const texto = clean(v.partes.join("")).replace(/^\d+\s*/, "");
      if (texto) salida.set(n, { n, texto, notas: v.notas || [] });
    }
    return salida;
  }

  function notaDePagina(doc, fnid) {
    const id = String(fnid);
    const div =
      find(doc, (n) => n.tag !== "a" && n.attrs && n.attrs["data-fnid"] === id) ||
      find(doc, (n) => n.attrs && n.attrs["data-extract-id"] === "verseFootnote-" + id) ||
      find(doc, (n) => n.attrs && n.attrs.id === id);
    if (!div) return "";
    const texto = clean(plainText(div));
    return texto.length > 1 ? texto : "";
  }

  /* -------------------------- contenido de publicaciones --------------------- */

  function bloquesDeDocumento(doc, baseUrl) {
    const raiz =
      find(doc, (n) => n.tag === "article" && n.attrs.id === "article") ||
      find(doc, (n) => n.tag === "article") ||
      find(doc, (n) => n.attrs.id === "content") ||
      doc;
    const h1 = find(raiz, (n) => n.tag === "h1");
    const info = find(doc, (n) => n.attrs.id === "documentCitationInformation");
    const divs = info ? (info.children || []).filter((c) => c.tag === "div") : [];
    const salida = {
      titulo: h1 ? clean(plainText(h1)) : "",
      fuente: divs[0] ? clean(plainText(divs[0])) : "",
      bloques: [],
    };

    let largo = 0;
    const recorrer = (nodo) => {
      for (const child of nodo.children || []) {
        if (largo > MAX_TEXTO_DOC) return;
        if (child.text !== undefined) continue;
        if (SALTAR.has(child.tag) || esIgnorado(child)) continue;
        const cls = clases(child);
        if (cls.some((c) => /groupFootnote|footnoteResult|alternatePresentation/.test(c))) continue;

        if (/^h[2-6]$/.test(child.tag)) {
          const texto = clean(plainText(child));
          if (texto) {
            salida.bloques.push({ tipo: "titulo", texto });
            largo += texto.length;
          }
          continue;
        }
        if (child.tag === "p") {
          const texto = clean(plainText(child));
          if (!texto) continue;
          salida.bloques.push({
            tipo: /\bqu\b/.test(String(child.attrs.class || "")) ? "pregunta" : "parrafo",
            texto,
            citas: citasDelNodo(child),
          });
          largo += texto.length;
          continue;
        }
        if (child.tag === "figure") {
          const cap = find(child, esLeyenda);
          const leyenda = cap ? clean(plainText(cap)) : "";
          const imgs = findAll(child, (n) => n.tag === "img");
          for (const img of imgs) {
            const src = srcDeImg(img, baseUrl);
            if (!src || BAD_IMG.test(src)) continue;
            const desc = leyenda || descripcionImagen(img, [child], [], "");
            if (!desc) continue;
            salida.bloques.push({ tipo: "imagen", src, desc });
          }
          continue;
        }
        recorrer(child);
      }
    };
    recorrer(raiz);
    return salida;
  }

  function textoPlanoDocumento(doc) {
    const b = bloquesDeDocumento(doc, location.href);
    return b.bloques
      .filter((x) => x.tipo !== "imagen")
      .map((x) => x.texto)
      .join("\n")
      .slice(0, MAX_TEXTO_DOC);
  }

  /* --------------------------------- fetching -------------------------------- */

  const enDominio = (url) => {
    try {
      return HOSTS.includes(new URL(url).hostname);
    } catch {
      return false;
    }
  };

  async function fetchText(url) {
    if (!enDominio(url)) throw new Error("Fuera de jw.org");
    const u = new URL(url);
    u.hash = "";
    const res = await fetch(u.href, { credentials: "omit" });
    if (!res.ok) throw new Error("No se pudo abrir la página (" + res.status + ")");
    return await res.text();
  }

  const cache = new Map();
  const getDoc = (u) => {
    if (!cache.has(u)) cache.set(u, fetchText(u).then(parseHtml));
    return cache.get(u);
  };

  /* --------------------------------- documento -------------------------------- */

  async function construirEstudio(urlPagina, htmlPagina) {
    const root = parseHtml(htmlPagina);
    const articulo =
      find(root, (n) => n.tag === "article" && n.attrs.id === "article") ||
      find(root, (n) => n.tag === "article") ||
      find(root, (n) => n.attrs.id === "content") ||
      find(root, (n) => n.tag === "main") ||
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
    const documentos = new Map();
    let contador = 0;

    const nuevaCita = (tipo, grupo) => {
      contador += 1;
      const id = "c" + contador;
      citas[id] = {
        id,
        tipo,
        titulo: "",
        texto: "",
        versiculos: [],
        notas: [],
        referencias: [],
        pedidos: [],
        enlaces: [],
        documento: null,
      };
      orden.push(id);
      if (grupo) grupos.set(grupo, id);
      return id;
    };

    const bloques = [];
    const anexo = [];
    const refsArticulo = { publicaciones: [], guia: [] };

    const sumarRef = (lista, item) => {
      const clave = (item.texto || item.titulo || "") + "|" + (item.url || "");
      if (!item.texto && !item.titulo) return;
      if (lista.some((x) => (x.texto || x.titulo || "") + "|" + (x.url || "") === clave)) return;
      lista.push(item);
    };

    /* ---------- párrafo: texto + marcas de cita en orden de aparición ---------- */

    const renderParrafo = (node, vistos) => {
      let out = "";
      let pendiente = null;
      const flush = () => {
        if (pendiente) {
          out += "{{" + pendiente + "}}";
          pendiente = null;
        }
      };

      const agregar = (cita) => {
        const grupo = cita.grupo || "";
        const clave = grupo ? "g:" + grupo : "";
        const existente = clave ? grupos.get(clave) : null;
        const id = existente || nuevaCita(cita.tipo, clave || null);
        const c = citas[id];
        c.enlaces.push(cita);
        if (!vistos.includes(id)) vistos.push(id);
        if (pendiente !== id) {
          flush();
          pendiente = id;
        }
        return id;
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
          const cita = citaDeAncla(n);
          const txt = clean(renderTexto(n));
          if (cita) {
            agregar({
              ...cita,
              grupo: String(n.attrs["data-bid"] || n.attrs["data-page-id"] || "").split("-")[0] || "",
            });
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

    /* ---------------- referencias bíblicas escritas como texto ---------------- */

    const REF_TEXTO =
      /((?:[1-3]\s*)?[A-ZÁÉÍÓÚÜÑ][a-záéíóúüñ]{1,14}\.?\s+\d+(?::\d+(?:\s*[-,–]\s*\d+)*)?)/g;

    const citasDeTexto = (texto, yaVistas) => {
      const out = [];
      const vistos = new Set(yaVistas.map((t) => clean(t).toLowerCase()));
      let m;
      REF_TEXTO.lastIndex = 0;
      while ((m = REF_TEXTO.exec(texto))) {
        const bruto = clean(m[1]);
        if (vistos.has(bruto.toLowerCase())) continue;
        const ref = referenciaDeTexto(bruto);
        if (!ref) continue;
        vistos.add(bruto.toLowerCase());
        out.push({
          tipo: "versiculo",
          texto: bruto,
          href: "",
          objetivos: "",
          ref,
          grupo: "t:" + bruto.toLowerCase(),
        });
      }
      return out;
    };

    /* ------------------------------ recorrer bloques --------------------------- */

    const walkBlocks = (node, ancestros) => {
      const hijos = node.children || [];
      for (let idx = 0; idx < hijos.length; idx += 1) {
        const child = hijos[idx];
        if (child.text !== undefined) continue;
        const t = child.tag;
        if (SALTAR.has(t) || esIgnorado(child)) continue;
        if (clases(child).some((c) => /groupFootnote|footnoteResult/.test(c))) continue;

        if (/^h[1-4]$/.test(t)) {
          const texto = clean(plainText(child));
          const enlaces = citasDelNodo(child);
          const vistos = [];
          const limpio = renderParrafo(child, vistos);
          if (texto && texto !== titulo) bloques.push({ tipo: "titulo", texto: limpio || texto, citas: vistos });
          else if (vistos.length) bloques.push({ tipo: "titulo", texto: "", citas: vistos });
          continue;
        }

        if (t === "p" || (t === "div" && clases(child).includes("p"))) {
          const vistos = [];
          const texto = renderParrafo(child, vistos);
          if (!texto) continue;
          if (!vistos.length) {
            const extra = citasDeTexto(texto, []);
            for (const c of extra) {
              const id = grupos.get(c.grupo) || nuevaCita("versiculo", c.grupo);
              citas[id].enlaces.push(c);
              vistos.push(id);
            }
          }
          const num = find(child, (n) => clases(n).includes("parNum"));
          bloques.push({
            tipo: /\bqu\b/.test(String(child.attrs.class || "")) ? "pregunta" : "parrafo",
            texto,
            numero: num ? String(num.attrs["data-pnum"] || "") : "",
            citas: vistos,
          });
          continue;
        }

        if (t === "figure") {
          const cap = find(child, esLeyenda);
          const leyenda = cap ? clean(plainText(cap)) : "";
          const dentro = ancestros.concat([node, child]);
          const enlace = find(child, (n) => n.tag === "a");
          const vinculo = enlace ? descDeAtributos(enlace) : [];
          const imgs = findAll(child, (n) => n.tag === "img");
          if (!imgs.length && leyenda) bloques.push({ tipo: "imagen", src: "", desc: leyenda });
          for (const img of imgs) {
            const src = srcDeImg(img, urlPagina);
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
          const src = srcDeImg(child, urlPagina);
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

    /* ------------------------------- resolver citas ---------------------------- */

    const pedidosDe = (cita) => {
      const lista = [];
      for (const en of cita.enlaces) {
        if (en.tipo !== "versiculo") continue;
        const objetivos = versiculosDeObjetivos(en.objetivos);
        const porTexto = en.ref || referenciaDeTexto(en.texto);
        if (porTexto) {
          const vers = porTexto.vers || [];
          if (vers.length) {
            for (const v of vers) lista.push({ n: porTexto.n, cap: porTexto.cap, v });
          } else {
            const delMismo = objetivos
              .filter((o) => o.n === porTexto.n && o.cap === porTexto.cap)
              .map((o) => o.v);
            if (delMismo.length) {
              for (const v of delMismo) lista.push({ n: porTexto.n, cap: porTexto.cap, v });
            } else {
              lista.push({ n: porTexto.n, cap: porTexto.cap, v: 0 });
            }
          }
          continue;
        }
        if (objetivos.length) {
          lista.push(...objetivos);
          continue;
        }
        const porHash = String(en.href || "").match(/#v(\d+)/);
        if (porHash) {
          const d = datosDeNumero(porHash[1]);
          if (d) lista.push(d);
        }
      }
      return lista;
    };

    const abrirBiblia = async (pedidos, href) => {
      const porCapitulo = new Map();
      for (const p of pedidos) {
        const clave = p.n + ":" + p.cap;
        if (!porCapitulo.has(clave)) porCapitulo.set(clave, { n: p.n, cap: p.cap, vers: [] });
        if (p.v) porCapitulo.get(clave).vers.push(p.v);
      }
      const salida = { titulo: "", versiculos: [], notas: [], referencias: [], publicaciones: [], guia: [] };
      const titulos = [];

      for (const grupo of [...porCapitulo.values()].slice(0, 6)) {
        const libro = LIBRO_POR_NUMERO.get(grupo.n);
        let doc = null;
        for (const u of urlsDeBiblia(grupo.n, grupo.cap, href)) {
          try {
            doc = await getDoc(u);
            if (doc) break;
          } catch {
            doc = null;
          }
        }
        if (!doc) continue;
        const mapa = textoDeVersiculos(doc);
        if (!mapa.size) continue;

        const numeros = grupo.vers.length
          ? grupo.vers.filter((v) => mapa.has(v))
          : [...mapa.keys()].slice(0, MAX_VERSICULOS);
        const usar = numeros.length ? numeros.slice(0, MAX_VERSICULOS) : [...mapa.keys()].slice(0, MAX_VERSICULOS);

        const nombre = libro ? libro.nombre : "Texto bíblico";
        titulos.push(nombre + " " + grupo.cap + (usar.length ? ":" + compactar(usar) : ""));

        for (const v of usar) {
          const dato = mapa.get(v);
          if (!dato || !dato.texto) continue;
          salida.versiculos.push({ n: v, texto: dato.texto });
          for (const fnid of dato.notas || []) {
            const nota = notaDePagina(doc, fnid);
            if (nota) salida.notas.push({ titulo: "Nota del versículo " + v, texto: nota });
          }
        }
        const sec = find(doc, (n) => n.tag === "ul" && clases(n).some((c) => /footnote|marginal|ref-dx|ref-rsg/i.test(c)));
        if (sec) {
          for (const li of findAll(sec, (n) => n.tag === "li")) {
            const cls = clases(li);
            const titulo = clean(plainText(li));
            if (!titulo) continue;
            if (cls.some((c) => /marginal/i.test(c))) salida.referencias.push({ titulo, texto: "" });
            else if (cls.some((c) => /ref-rsg/i.test(c))) salida.guia.push({ titulo, url: "" });
            else if (cls.some((c) => /ref-dx/i.test(c))) salida.publicaciones.push({ texto: titulo, url: "" });
          }
        }
      }

      salida.titulo = [...new Set(titulos)].join("; ");
      return salida;
    };

    const abrirDocumento = async (url) => {
      let doc;
      try {
        doc = await getDoc(url);
      } catch {
        return null;
      }
      const extraido = bloquesDeDocumento(doc, url);
      if (!extraido.bloques.length) return null;
      for (const b of extraido.bloques) {
        if (!b.citas || !b.citas.length) continue;
        const versos = [];
        for (const c of b.citas) {
          if (c.tipo !== "versiculo") continue;
          const objetivos = versiculosDeObjetivos(c.objetivos);
          const ref = c.ref || referenciaDeTexto(c.texto);
          const pedidos = objetivos.length
            ? objetivos
            : ref
              ? (ref.vers.length ? ref.vers.map((v) => ({ n: ref.n, cap: ref.cap, v })) : [{ n: ref.n, cap: ref.cap, v: 0 }])
              : [];
          if (!pedidos.length) continue;
          const abierto = await abrirBiblia(pedidos, c.href);
          if (!abierto.versiculos.length) continue;
          versos.push({ titulo: abierto.titulo, versiculos: abierto.versiculos });
        }
        b.citas = versos;
      }
      return extraido;
    };

    await mapLimit(orden.slice(0, MAX_CITAS), CONC, async (id) => {
      const cita = citas[id];
      if (!cita.enlaces.length) return;
      const primero = cita.enlaces[0];

      if (primero.tipo === "nota") {
        cita.titulo = "Nota " + (primero.texto || "*");
        const u = primero.href ? abs(primero.href, urlPagina) : "";
        const local = notaDePagina(root, primero.fnid);
        if (local) {
          cita.texto = local;
          return;
        }
        if (!u || u === urlPagina) return;
        try {
          const doc = await getDoc(u);
          cita.texto = notaDePagina(doc, primero.fnid);
        } catch {
          cita.texto = "";
        }
        return;
      }

      if (primero.tipo === "documento") {
        const u = abs(primero.href, urlPagina);
        cita.titulo = clean(primero.texto) || "Referencia";
        if (!u || documentos.size >= MAX_DOCUMENTOS) {
          cita.texto = "";
          return;
        }
        const extraido = await abrirDocumento(u);
        if (!extraido) return;
        cita.documento = extraido;
        if (extraido.titulo && extraido.titulo !== titulo) cita.titulo += " · " + extraido.titulo;
        sumarRef(refsArticulo.publicaciones, { texto: clean(primero.texto), titulo: extraido.titulo, url: u });
        if (!documentos.has(u)) documentos.set(u, extraido);
        return;
      }

      const pedidos = pedidosDe(cita);
      if (!pedidos.length) {
        cita.titulo = clean(primero.texto) || "Referencia";
        return;
      }
      const abierto = await abrirBiblia(pedidos, primero.href ? abs(primero.href, urlPagina) : "");
      cita.titulo = abierto.titulo || clean(primero.texto);
      cita.versiculos = abierto.versiculos;
      cita.notas = abierto.notas;
      cita.referencias = abierto.referencias;
    });

    /* -------- anexo: texto completo de las publicaciones citadas -------------- */

    for (const [, doc] of documentos) {
      if (anexo.length >= MAX_ANEXO) break;
      const texto = doc.bloques
        .filter((b) => b.tipo !== "imagen")
        .map((b) => (b.tipo === "titulo" ? "## " + b.texto : b.texto))
        .join("\n");
      if (!texto) continue;
      anexo.push({
        n: anexo.length + 1,
        titulo: doc.titulo || "Referencia",
        fuente: doc.fuente || "",
        texto,
      });
    }

    const totalCitas = Object.values(citas).filter(
      (c) => c.texto || c.versiculos.length || c.documento,
    ).length;

    return {
      titulo,
      fuente,
      url: urlPagina,
      bloques,
      citas,
      totalCitas,
      anexo,
      referenciasArticulo: refsArticulo,
    };
  }

  /* ------------------- imágenes dentro del propio HTML (base64) --------------- */

  async function incrustarImagenes(bloques, citas) {
    const lista = (bloques || []).filter((b) => b.tipo === "imagen" && b.src);
    for (const cita of Object.values(citas || {})) {
      for (const b of (cita.documento && cita.documento.bloques) || []) {
        if (b.tipo === "imagen" && b.src) lista.push(b);
      }
    }
    lista.splice(MAX_IMAGENES);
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

  const conMarcas = (texto, orden) =>
    esc(texto).replace(/\{\{([\w-]+)\}\}/g, (_, id) => {
      const n = orden && orden.has(id) ? orden.get(id) : "";
      return n ? '<sup class="cn">' + n + "</sup>" : "";
    });

  const figuraHtml = (b) => {
    if (!b.src) return b.desc ? '<p class="cap">' + esc(b.desc) + "</p>" : "";
    return (
      '<figure><img src="' +
      esc(b.data || b.src) +
      '" alt="' +
      esc(b.desc || "") +
      '">' +
      (b.desc ? "<figcaption>" + esc(b.desc) + "</figcaption>" : "") +
      "</figure>"
    );
  };

  const documentoHtml = (d) => {
    const partes = [];
    if (d.fuente) partes.push('<div class="dfuente">' + esc(d.fuente) + "</div>");
    for (const b of d.bloques || []) {
      if (b.tipo === "titulo") partes.push("<h3>" + esc(b.texto) + "</h3>");
      else if (b.tipo === "pregunta") partes.push('<p class="dq">' + esc(b.texto) + "</p>");
      else if (b.tipo === "parrafo") partes.push("<p>" + esc(b.texto) + "</p>");
      else if (b.tipo === "imagen") partes.push(figuraHtml(b));
      for (const c of b.citas || []) {
        partes.push(
          '<div class="dsub"><div class="dtit">' +
            esc(c.titulo) +
            "</div>" +
            (c.versiculos || [])
              .map((v) => '<p class="v"><b>' + esc(v.n) + "</b> " + esc(v.texto) + "</p>")
              .join("") +
            "</div>",
        );
      }
    }
    return '<div class="doc">' + partes.join("") + "</div>";
  };

  const ETIQUETA = {
    versiculo: "Versículos citados",
    nota: "Nota",
    documento: "Cita de una publicación",
  };

  const citaHtml = (cita, indice) => {
    const tipo = cita.tipo === "versiculo" && !cita.versiculos.length ? "referencia" : cita.tipo;
    const etiqueta = ETIQUETA[tipo] || "Referencia";
    const partes = [
      '<div class="cita" data-tipo="' +
        esc(tipo) +
        '" data-referencia="' +
        esc(cita.titulo) +
        '"><div class="et">' +
        (indice ? indice + " · " : "") +
        etiqueta +
        '</div><div class="tit">' +
        esc(cita.titulo || "Referencia") +
        "</div>",
    ];
    if (cita.texto) partes.push("<p>" + esc(cita.texto) + "</p>");
    if (cita.documento) partes.push(documentoHtml(cita.documento));
    for (const v of cita.versiculos || []) {
      partes.push('<p class="v"><b>' + esc(v.n) + "</b> " + esc(v.texto) + "</p>");
    }
    for (const nota of cita.notas || []) {
      partes.push(
        '<div class="nota"><div class="ntit">' +
          esc(nota.titulo) +
          "</div><p>" +
          esc(nota.texto) +
          "</p></div>",
      );
    }
    for (const ref of cita.referencias || []) {
      partes.push(
        '<div class="ref"><b>' + esc(ref.titulo) + "</b>" + (ref.texto ? " — " + esc(ref.texto) : "") + "</div>",
      );
    }
    partes.push("</div>");
    return partes.join("");
  };

  const anexoHtml = (doc) => {
    const lista = doc.anexo || [];
    if (!lista.length) return "";
    return (
      '<section class="anexo"><h2>Contenido de las publicaciones citadas</h2>' +
      lista
        .map(
          (a) =>
            '<div class="anx"><div class="anx-t">R' +
            a.n +
            " · " +
            esc(a.titulo) +
            (a.fuente ? ' <span class="alias">(' + esc(a.fuente) + ")</span>" : "") +
            "</div>" +
            a.texto
              .split("\n")
              .filter(Boolean)
              .map((p) =>
                p.startsWith("## ")
                  ? "<h3>" + esc(p.slice(3)) + "</h3>"
                  : "<p>" + esc(p) + "</p>",
              )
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
        const ids = b.citas || [];
        const lista = ids.map((id) => citas[id]).filter(Boolean);
        const orden = new Map(ids.map((id, i) => [id, i + 1]));
        let html = "";
        if (b.tipo === "titulo") {
          html += b.texto ? "<h2>" + conMarcas(b.texto, orden) + "</h2>" : "";
        } else if (b.tipo === "pregunta") {
          html += '<p class="q">' + conMarcas(b.texto, orden) + "</p>";
        } else if (b.tipo === "parrafo") {
          html +=
            "<p>" +
            (b.numero ? '<sup class="pn">' + esc(b.numero) + "</sup> " : "") +
            conMarcas(b.texto, orden) +
            "</p>";
        } else if (b.tipo === "imagen") {
          html += figuraHtml(b);
        }
        if (lista.length) {
          html +=
            '<div class="citas-parrafo"><div class="et-citas">' +
            (b.numero ? "Citas del párrafo " + esc(b.numero) : "Citas de este apartado") +
            " · " +
            lista.length +
            "</div>" +
            lista.map((c, i) => citaHtml(c, i + 1)).join("") +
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
  .citas-parrafo{margin:0 0 18px}
  .et-citas{font:700 .62rem/1.4 system-ui,sans-serif;letter-spacing:.1em;text-transform:uppercase;color:#b08a5e;margin:0 0 6px}
  .cita{border:1px solid #e6d9c3;background:#fff;border-radius:12px;padding:12px 14px;margin:0 0 10px;font-size:.94rem}
  .cita .et{font:700 .62rem/1 system-ui,sans-serif;letter-spacing:.1em;text-transform:uppercase;color:#946b45}
  .cita .tit{font:600 .95rem/1.35 system-ui,sans-serif;margin:4px 0 6px}
  .cita p{margin:0 0 8px}
  .cita p.v b{color:#946b45;margin-right:4px}
  .nota{border-left:3px solid #d8c3a2;padding-left:10px;margin:8px 0 0}
  .nota .ntit{font:700 .68rem/1.4 system-ui,sans-serif;text-transform:uppercase;letter-spacing:.06em;color:#946b45}
  .nota p{margin:2px 0 0;font-size:.9rem;color:#4a4034}
  .ref{margin:6px 0 0;font-size:.9rem;color:#4a4034}
  .ref b{color:#946b45;font-family:system-ui,sans-serif;font-size:.82rem}
  figure{margin:16px 0}
  img{max-width:100%;border-radius:10px}
  figcaption{font:400 .78rem/1.45 system-ui,sans-serif;color:#6f6252;margin-top:8px;border-left:3px solid #e6d9c3;padding-left:10px}
  .anexo{margin-top:40px;border-top:2px solid #e6d9c3;padding-top:12px}
  .anx{border:1px solid #e6d9c3;background:#fff;border-radius:12px;padding:12px 14px;margin:0 0 12px;font-size:.92rem}
  .anx-t{font:700 .72rem/1.4 system-ui,sans-serif;letter-spacing:.05em;text-transform:uppercase;color:#946b45;margin-bottom:6px}
  .anx-t .alias{font-weight:400;text-transform:none;letter-spacing:0;color:#8a7a63}
  .anx p{margin:0 0 8px}
  .doc{margin:10px 0 0;border-top:1px solid #eee2cc;padding-top:10px}
  .dfuente{font:700 .66rem/1.4 system-ui,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#a08a6a;margin:0 0 8px}
  .doc h3{font:700 .82rem/1.35 system-ui,sans-serif;text-transform:uppercase;letter-spacing:.04em;color:#7a5a38;margin:16px 0 6px}
  .doc p{margin:0 0 10px}
  .doc p.dq{background:#f7f0e2;padding:8px 12px;border-radius:8px;font-style:italic}
  .dsub{margin:4px 0 12px;padding:8px 10px;border-left:3px solid #e6d9c3;background:#fdfaf3;border-radius:0 8px 8px 0}
  .dsub .dtit{font:700 .74rem/1.4 system-ui,sans-serif;color:#946b45;margin-bottom:4px}
  .dsub p{margin:0 0 4px;font-size:.9rem}
  .dsub p.v b{color:#946b45;margin-right:4px}
  @media print{body{background:#fff;padding:0}.cita,.anx,.dsub{break-inside:avoid}}
</style></head>
<body>
<h1>${esc(doc.titulo)}</h1>
${doc.fuente ? '<p class="fuente">' + esc(doc.fuente) + "</p>" : ""}
${cuerpo}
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

  if (!HOSTS.includes(location.hostname)) {
    console.error(
      "Este lector funciona en la página del artículo: abre el artículo en jw.org o en wol.jw.org y pega el script ahí mismo.",
    );
    return;
  }

  const url = location.href;
  const html = document.documentElement.outerHTML;

  let estudio;
  try {
    estudio = await construirEstudio(url, html);
  } catch (e) {
    console.error("No se pudo leer el artículo:", e && e.message ? e.message : e);
    return;
  }

  window.__estudio = estudio;

  console.log("Preparando imágenes…");
  await incrustarImagenes(estudio.bloques, estudio.citas);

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
      " · Citas abiertas: " + estudio.totalCitas +
      " · Versículos: " + suma("versiculos") +
      " · Notas: " + suma("notas") +
      " · Anexo: " + (estudio.anexo || []).length +
      "\nImágenes: " + imagenes.length +
      " (" + conDesc + " con descripción, " + incrustadas + " incrustadas)" +
      "\nArchivo descargado: " + archivo + " (sin enlaces, todo el contenido dentro)",
  );
  console.log("Datos completos en window.__estudio; HTML en window.__estudioHtml.");
})();