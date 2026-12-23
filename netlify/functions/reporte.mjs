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
  if (accion === "precios-periodo" || accion === "precios-fotos" || accion === "val-publicar") {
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
    if (accion === "precios-fotos") {
      const { canal, key, dict, idx } = body;
      if (!/^(TT|MT)$/.test(canal || "") || !key || !Array.isArray(dict) || !Array.isArray(idx)) return json({ error: "Fotos inválidas" }, 400);
      await store.set(`precios/foto/${canal}/${slug(key)}`, JSON.stringify({ dict, idx }));
      return json({ ok: true, fotos: dict.length });
    }
    if (!Array.isArray(body.alerts)) return json({ error: "Sin alertas" }, 400);
    const id = new Date().toISOString().replace(/[^0-9]/g, "").slice(0, 14);
    await store.set(`val/${id}/meta`, JSON.stringify({ id, titulo: body.titulo || "", publicado: new Date().toISOString(), alerts: body.alerts }));
    await store.set("val/actual", id);
    return json({ ok: true, id, alertas: body.alerts.length });
  }

  // ---------- consultar (cliente / supervisores) con REPORTE_KEY
  if (["ver", "publicar", "precios-ver", "precios-fotos-ver", "val-ver", "val-guardar"].includes(accion) && !esCliente()) {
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
    const correcciones = {};
    const vid = await store.get("val/actual");
    if (vid) {
      const { blobs } = await store.list({ prefix: `val/${vid}/sup/` });
      for (const b of blobs) { const s = JSON.parse((await store.get(b.key)) || "{}"); Object.entries(s.items || {}).forEach(([k, v]) => { if (v && v.e === "corr" && v.p != null) correcciones[k] = v.p; }); }
    }
    if (body.indice) return json({ indice, correcciones });
    return json({ periodos: out, correcciones });
  }

  if (accion === "val-ver" || accion === "val-guardar") {
    const vid = await store.get("val/actual");
    if (!vid) return json({ vacio: true });
    if (accion === "val-guardar") {
      if (!body.sup) return json({ error: "Falta el supervisor" }, 400);
      const k = `val/${vid}/sup/${slug(body.sup)}`;
      const cur = JSON.parse((await store.get(k)) || "{}");
      cur.sup = body.sup; cur.items = Object.assign({}, cur.items || {}, body.items || {});
      Object.keys(cur.items).forEach(x => { if (cur.items[x] == null) delete cur.items[x]; });
      cur.actualizado = new Date().toISOString();
      if (body.enviar) cur.enviado = new Date().toISOString();
      await store.set(k, JSON.stringify(cur));
      return json({ ok: true, actualizado: cur.actualizado, enviado: cur.enviado || null });
    }
    const meta = JSON.parse((await store.get(`val/${vid}/meta`)) || "{}");
    const sups = {};
    const { blobs } = await store.list({ prefix: `val/${vid}/sup/` });
    for (const b of blobs) { const s = JSON.parse((await store.get(b.key)) || "{}"); if (s.sup) sups[s.sup] = s; }
    return json({ meta, sups });
  }

  return json({ error: "Acción no válida" }, 404);
};
