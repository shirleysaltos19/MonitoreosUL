// Reportes para el cliente y validación de supervisores (monitoreosul)
// Ver con la clave REPORTE_KEY · Publicar con la clave de administradora (ADMIN_KEY)
//  Actividades UL|COMP:  POST /api-reporte/publicar {clave, filtros, records} · POST /api-reporte/ver {clave}
//  Insights de precios:  POST /api-reporte/precios-periodo (admin) · POST /api-reporte/precios-ver {clave}
//  Validación precios:   POST /api-reporte/val-publicar (admin) · POST /api-reporte/val-ver {clave} · POST /api-reporte/val-guardar {clave, sup, items, enviar}
import { getStore } from "@netlify/blobs";

export const config = { path: "/api-reporte/*" };

const json = (o, s = 200) => new Response(JSON.stringify(o), {
  status: s, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
});
const igual = (a, b) => {
  a = String(a || ""); b = String(b || "");
  let d = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return d === 0 && a.length > 0;
};
const slug = s => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || "SIN-NOMBRE";
const espera = () => new Promise(r => setTimeout(r, 700));
const MAX_PER = 12; // periodos por canal que se devuelven para las tendencias

export default async (req) => {
  const accion = new URL(req.url).pathname.split("/").filter(Boolean).pop();
  const KEY = Netlify.env.get("REPORTE_KEY"), ADMIN = Netlify.env.get("ADMIN_KEY");
  if (accion === "ping") return json({ ok: true, clave_configurada: !!KEY, admin_configurada: !!ADMIN, precios: true, version: 3 });
  if (!KEY) return json({ error: "Falta configurar REPORTE_KEY en Netlify (y hacer Trigger deploy)." }, 500);
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);
  let body;
  try { body = await req.json(); } catch { return json({ error: "Solicitud inválida" }, 400); }
  body = body || {};
  const store = getStore({ name: "reporte-actividades", consistency: "strong" });
  const esAdmin = () => !!ADMIN && igual(String(req.headers.get("x-admin-key") || "").trim(), String(ADMIN).trim());
  const esCliente = () => igual(body.clave, KEY);

  // ---------- publicar (administradora)
  // precios corregidos por los supervisores (todas las publicaciones; lo último que marcaron es lo que vale)
  async function leerCorrecciones() {
    const correcciones = {};
    const v1 = await store.list({ prefix: "val/" });
    const keys = v1.blobs.map(b => b.key).filter(x => /^val\/\d+\/sup\//.test(x)).sort().concat(v1.blobs.map(b => b.key).filter(x => x.startsWith("val/sup/")));
    for (const key of keys) { const s = JSON.parse((await store.get(key)) || "{}"); Object.entries(s.items || {}).forEach(([k, v]) => { if (v && v.e === "corr" && v.p != null) correcciones[k] = v.p; else if (v && v.e) delete correcciones[k]; }); }
    return correcciones;
  }
  if (accion === "precios-periodo" || accion === "precios-fotos" || accion === "val-publicar" || accion === "precios-excel") {
    if (!ADMIN) return json({ error: "Falta configurar ADMIN_KEY en Netlify (y hacer Trigger deploy)." }, 500);
    if (!esAdmin()) { await espera(); return json({ error: "Clave de administradora incorrecta" }, 401); }
    if (accion === "precios-periodo") {
      const { canal, key, label, sort, data } = body;
      if (!/^(TT|MT)$/.test(canal || "") || !key || !data) return json({ error: "Periodo inválido" }, 400);
      await store.set(`precios/per/${canal}/${slug(key)}`, JSON.stringify({ canal, key, label, sort, data, publicado: new Date().toISOString() }));
      const idx = JSON.parse((await store.get("precios/index")) || "[]").filter(p => !(p.canal === canal && p.key === key));
      idx.push({ canal, key, label, sort, publicado: new Date().toISOString() });
      await store.set("precios/index", JSON.stringify(idx));
      return json({ ok: true, periodos: idx.length });
    }
    if (accion === "precios-excel") {
      // Excel del reporte (mismo formato que descarga la administradora), en partes para no pasar el límite de 6 MB
      const { canal, parte, total, b64, nombre } = body;
      if (!/^(TT|MT)$/.test(canal || "") || !(total > 0) || !(parte >= 0) || typeof b64 !== "string") return json({ error: "Excel inválido" }, 400);
      await store.set(`precios/excel/${canal}/${parte}`, b64);
      if (parte === total - 1) await store.set(`precios/excel/${canal}/meta`, JSON.stringify({ total, nombre: nombre || ("REPORTE PRECIOS " + canal), publicado: new Date().toISOString() }));
      return json({ ok: true });
    }
    if (accion === "precios-fotos") {
      const { canal, key, dict, idx } = body;
      if (!/^(TT|MT)$/.test(canal || "") || !key || !Array.isArray(dict) || !Array.isArray(idx)) return json({ error: "Fotos inválidas" }, 400);
      await store.set(`precios/foto/${canal}/${slug(key)}`, JSON.stringify({ dict, idx }));
      return json({ ok: true, fotos: dict.length });
    }
    if (!Array.isArray(body.alerts)) return json({ error: "Sin alertas" }, 400);
    const id = new Date().toISOString().replace(/[^0-9]/g, "").slice(0, 14);
    await store.set(`val/${id}/meta`, JSON.stringify({ id, titulo: body.titulo || "", publicado: new Date().toISOString(), alerts: body.alerts, paretos: body.paretos || [], pdvTT: body.pdvTT || [], perTT: body.perTT || "", paretosMT: body.paretosMT || [], pdvMT: body.pdvMT || [], perMT: body.perMT || "" }));
    await store.set("val/actual", id);
    return json({ ok: true, id, alertas: body.alerts.length });
  }

  if (accion === "val-correcciones") {
    if (!esAdmin()) { await espera(); return json({ error: "Clave de administradora incorrecta" }, 401); }
    return json({ ok: true, correcciones: await leerCorrecciones() });
  }
  // ---------- paretos: lectura pública (el monitoreo aplica los cambios ya enviados por los supervisores)
  if (accion === "par-ver") {
    const { blobs } = await store.list({ prefix: "paretos/sup/" });
    const sups = {};
    for (const b of blobs) { const cur = JSON.parse((await store.get(b.key)) || "{}"); if (cur.sup) sups[cur.sup] = { items: cur.items || {}, actualizado: cur.actualizado || null }; }
    return json({ ok: true, sups });
  }
  // ---------- paretos: cambios propuestos por supervisores (la administradora los revisa)
  if (accion === "par-cambios" || accion === "par-revisar") {
    if (!esAdmin()) { await espera(); return json({ error: "Clave de administradora incorrecta" }, 401); }
    const { blobs } = await store.list({ prefix: "paretos/sup/" });
    const sups = {};
    for (const b of blobs) {
      const cur = JSON.parse((await store.get(b.key)) || "{}"); if (!cur.sup) continue;
      if (accion === "par-revisar" && Array.isArray(body.marcar)) {
        let cambio = false;
        body.marcar.filter(m => m.sup === cur.sup).forEach(m => { const it = (cur.items || {})[m.key]; if (it) { it.rev = new Date().toISOString(); cambio = true; } });
        if (cambio) await store.set(b.key, JSON.stringify(cur));
      }
      sups[cur.sup] = cur;
    }
    return json({ ok: true, sups });
  }

  // ---------- consultar (cliente / supervisores) con REPORTE_KEY
  if (["ver", "publicar", "precios-ver", "precios-fotos-ver", "precios-excel-ver", "val-ver", "val-guardar", "par-guardar"].includes(accion) && !esCliente() && !(accion === "val-ver" && esAdmin())) {
    await espera(); return json({ error: "Clave incorrecta" }, 401);
  }

  if (accion === "precios-fotos-ver") {
    if (!/^(TT|MT)$/.test(body.canal || "") || !body.key) return json({ error: "Periodo inválido" }, 400);
    const txt = await store.get(`precios/foto/${body.canal}/${slug(body.key)}`);
    return new Response(txt || '{"dict":[],"idx":[]}', { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
  }
  if (accion === "publicar") { // Actividades UL|COMP
    if (!Array.isArray(body.records) || !body.records.length) return json({ error: "No hay fotos para publicar" }, 400);
    const data = { generado: new Date().toISOString(), filtros: body.filtros || {}, records: body.records };
    await store.set("actual", JSON.stringify(data));
    return json({ ok: true, fotos: body.records.length, generado: data.generado });
  }
  if (accion === "ver") {
    const txt = await store.get("actual");
    if (!txt) return json({ vacio: true });
    return new Response(txt, { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
  }

  if (accion === "precios-ver") {
    const idx = JSON.parse((await store.get("precios/index")) || "[]");
    if (!idx.length) return json({ vacio: true });
    if (body.canal && body.key) { // un solo periodo (el tablero los pide de a uno para no superar el límite de 6 MB)
      const t = await store.get(`precios/per/${body.canal}/${slug(body.key)}`);
      return t ? new Response(t, { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } }) : json({ error: "Periodo no encontrado" }, 404);
    }
    const indice = [];
    for (const canal of ["TT", "MT"]) idx.filter(p => p.canal === canal).sort((a, b) => a.sort - b.sort).slice(-MAX_PER).forEach(p => indice.push({ canal, key: p.key }));
    const out = [];
    if (!body.indice) for (const canal of ["TT", "MT"]) {
      const ps = idx.filter(p => p.canal === canal).sort((a, b) => a.sort - b.sort).slice(-MAX_PER);
      for (const p of ps) { const t = await store.get(`precios/per/${canal}/${slug(p.key)}`); if (t) out.push(JSON.parse(t)); }
    }
    const correcciones = await leerCorrecciones();
    if (body.indice) return json({ indice, correcciones });
    return json({ periodos: out, correcciones });
  }

  if (accion === "precios-excel-ver") {
    const canal = /^(TT|MT)$/.test(body.canal || "") ? body.canal : "";
    const meta = canal && JSON.parse((await store.get(`precios/excel/${canal}/meta`)) || "null");
    if (!meta) return json({ error: "La administradora aún no ha publicado el Excel de este canal." }, 404);
    if (body.parte == null) return json({ meta });
    return json({ b64: (await store.get(`precios/excel/${canal}/${+body.parte}`)) || "" });
  }
  if (accion === "par-guardar") {
    if (!body.sup) return json({ error: "Falta el supervisor" }, 400);
    const k = `paretos/sup/${slug(body.sup)}`;
    const cur = JSON.parse((await store.get(k)) || "{}");
    cur.sup = body.sup; cur.items = Object.assign({}, cur.items || {}, body.items || {});
    Object.keys(cur.items).forEach(x => { if (cur.items[x] == null) delete cur.items[x]; });
    cur.actualizado = new Date().toISOString();
    await store.set(k, JSON.stringify(cur));
    return json({ ok: true, actualizado: cur.actualizado });
  }
  if (accion === "val-ver" || accion === "val-guardar") {
    const vid = await store.get("val/actual");
    if (!vid) return json({ vacio: true });
    if (accion === "val-guardar") {
      if (!body.sup) return json({ error: "Falta el supervisor" }, 400);
      // las validaciones se guardan por supervisor (no por publicación) para que no se pierdan al volver a publicar
      const k = `val/sup/${slug(body.sup)}`;
      const cur = JSON.parse((await store.get(k)) || "{}");
      cur.sup = body.sup; cur.items = Object.assign({}, cur.items || {}, body.items || {});
      Object.keys(cur.items).forEach(x => { if (cur.items[x] == null) delete cur.items[x]; });
      cur.actualizado = new Date().toISOString();
      cur.env = cur.env || {};
      if (body.enviar) cur.env[vid] = new Date().toISOString();
      await store.set(k, JSON.stringify(cur));
      return json({ ok: true, actualizado: cur.actualizado, enviado: cur.env[vid] || null });
    }
    const meta = JSON.parse((await store.get(`val/${vid}/meta`)) || "{}");
    const sups = {};
    const { blobs } = await store.list({ prefix: `val/${vid}/sup/` });
    for (const b of blobs) { const s = JSON.parse((await store.get(b.key)) || "{}"); if (s.sup) sups[s.sup] = s; }
    // validaciones guardadas en publicaciones anteriores (formato antiguo) + las actuales por supervisor
    const viejas = await store.list({ prefix: "val/" });
    const ant = viejas.blobs.map(b => b.key).filter(x => /^val\/\d+\/sup\//.test(x) && !x.startsWith(`val/${vid}/`)).sort();
    for (const key of ant) { const s = JSON.parse((await store.get(key)) || "{}"); if (!s.sup) continue; const d = sups[s.sup] || (sups[s.sup] = { sup: s.sup, items: {} }); d.items = Object.assign({}, s.items || {}, d.items || {}); }
    const gl = await store.list({ prefix: "val/sup/" });
    for (const b of gl.blobs) {
      const s = JSON.parse((await store.get(b.key)) || "{}"); if (!s.sup) continue;
      const d = sups[s.sup] || (sups[s.sup] = { sup: s.sup, items: {} });
      d.items = Object.assign({}, d.items || {}, s.items || {}); d.actualizado = s.actualizado;
      if (s.env && s.env[vid]) d.enviado = s.env[vid];
    }
    const pars = {};
    const pl = await store.list({ prefix: "paretos/sup/" });
    for (const b of pl.blobs) { const s = JSON.parse((await store.get(b.key)) || "{}"); if (s.sup) pars[s.sup] = s.items || {}; }
    return json({ meta, sups, pars });
  }

  return json({ error: "Acción no válida" }, 404);
};
