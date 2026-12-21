// Reporte de Actividades (Catálogo de Fotos)
// - POST /api-reporte/publicar  {clave, filtros, records}  -> guarda lo filtrado en el Catálogo
// - POST /api-reporte/ver       {clave}                    -> devuelve el último reporte publicado
// La clave se configura en Netlify como variable de entorno REPORTE_KEY.
import { getStore } from "@netlify/blobs";

export const config = { path: "/api-reporte/*" };

const json = (o, s = 200) => new Response(JSON.stringify(o), {
  status: s, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
});

function igual(a, b) {
  a = String(a || ""); b = String(b || "");
  let d = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return d === 0;
}

export default async (req) => {
  const accion = new URL(req.url).pathname.split("/").filter(Boolean).pop();
  const KEY = Netlify.env.get("REPORTE_KEY");
  if (accion === "ping") return json({ ok: true, clave_configurada: !!KEY });
  if (!KEY) return json({ error: "Falta configurar REPORTE_KEY en Netlify (y hacer Trigger deploy)." }, 500);
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);

  let body;
  try { body = await req.json(); } catch { return json({ error: "Solicitud inválida" }, 400); }
  if (!body || !igual(body.clave, KEY)) {
    await new Promise(r => setTimeout(r, 700));
    return json({ error: "Clave incorrecta" }, 401);
  }

  const store = getStore({ name: "reporte-actividades", consistency: "strong" });

  if (accion === "publicar") {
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

  return json({ error: "Acción no válida" }, 404);
};
