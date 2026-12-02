// Servicio de resultados de Administraritza.
// POST /api/resultados  -> guarda una sesión de estudio (sin clave)
// GET  /api/resultados  -> lista las sesiones (requiere cabecera x-clave = CLAVE_LECTURA)
// Variables de entorno: DATABASE_URL, CLAVE_LECTURA, ORIGEN_PERMITIDO (coma-separado)
const http = require('http');
const { Pool } = require('pg');

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 3, ssl: { rejectUnauthorized: true } });
const CLAVE = process.env.CLAVE_LECTURA || '';
const ORIGENES = (process.env.ORIGEN_PERMITIDO || '').split(',').map(s => s.trim()).filter(Boolean);
const MAX_BODY = 300 * 1024;

function cors(req, res) {
  const o = req.headers.origin;
  if (o && (ORIGENES.length === 0 || ORIGENES.includes(o))) {
    res.setHeader('Access-Control-Allow-Origin', o);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'content-type,x-clave');
    res.setHeader('Access-Control-Max-Age', '86400');
  }
}
function send(res, code, obj) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > MAX_BODY) { reject(new Error('demasiado grande')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
const str = (v, max) => String(v ?? '').slice(0, max);
const int = v => { const n = Number.parseInt(v, 10); return Number.isFinite(n) && n >= 0 && n < 100000 ? n : 0; };
const fecha = v => { const d = new Date(v); return Number.isNaN(d.getTime()) ? new Date() : d; };

async function guardar(req, res) {
  let b;
  try { b = JSON.parse(await readBody(req)); } catch { return send(res, 400, { error: 'JSON no válido' }); }
  if (!b || typeof b !== 'object' || !b.sesion_id || !['aprender', 'test'].includes(b.modo)) return send(res, 400, { error: 'faltan datos' });
  const detalle = Array.isArray(b.detalle) ? b.detalle.slice(0, 500) : [];
  await pool.query(
    `INSERT INTO resultados (sesion_id, inicio, fin, modo, tema, total, aciertos, fallos, dudas, detalle, completo)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
     ON CONFLICT (sesion_id) DO UPDATE SET fin=EXCLUDED.fin, total=EXCLUDED.total, aciertos=EXCLUDED.aciertos,
       fallos=EXCLUDED.fallos, dudas=EXCLUDED.dudas, detalle=EXCLUDED.detalle, completo=EXCLUDED.completo, recibido=now()
     WHERE NOT resultados.completo`,
    [str(b.sesion_id, 80), fecha(b.inicio), fecha(b.fin), b.modo, str(b.tema, 200), int(b.total), int(b.aciertos), int(b.fallos), int(b.dudas), JSON.stringify(detalle), b.completo !== false]
  );
  send(res, 201, { ok: true });
}

async function listar(req, res, url) {
  if (!CLAVE || req.headers['x-clave'] !== CLAVE) return send(res, 401, { error: 'clave incorrecta' });
  const limit = Math.min(int(url.searchParams.get('limit')) || 200, 1000);
  const { rows } = await pool.query(
    `SELECT sesion_id, inicio, fin, modo, tema, total, aciertos, fallos, dudas, detalle, completo
       FROM resultados ORDER BY fin DESC LIMIT $1`, [limit]);
  send(res, 200, { resultados: rows });
}

http.createServer(async (req, res) => {
  cors(req, res);
  const url = new URL(req.url, 'http://x');
  try {
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    if (url.pathname === '/health') return send(res, 200, { ok: true });
    if (url.pathname === '/api/resultados' && req.method === 'POST') return await guardar(req, res);
    if (url.pathname === '/api/resultados' && req.method === 'GET') return await listar(req, res, url);
    send(res, 404, { error: 'no encontrado' });
  } catch (e) {
    console.error(e);
    send(res, 500, { error: 'error del servidor' });
  }
}).listen(process.env.PORT || 10000, () => console.log('API de resultados escuchando'));
