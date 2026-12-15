// Verifica que Concursos (concurso_resultado) y Producto (consolidado_por_producto) den lo mismo:
// clientes, kg y $ por vendedor, para varios conjuntos de articulos y los 2 ultimos meses.
//   npm run check:concursos
const { Pool } = require('pg');
const fs = require('fs');
for (const l of fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)) { const m = l.match(/^([A-Z0-9_]+)=(.*)$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2]; }
(async () => {
  const p = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  const hoy = new Date(); let fallas = 0, casos = 0;
  const { rows: arts } = await p.query("select articulo from catalogo_productos order by random() limit 12");
  const sets = [arts.slice(0, 1), arts.slice(1, 4), arts.slice(4, 12)].map((s) => s.map((x) => x.articulo));
  for (let d = 0; d < 2; d++) {
    const ini = new Date(hoy.getFullYear(), hoy.getMonth() - d, 1), fin = new Date(hoy.getFullYear(), hoy.getMonth() - d + 1, 0);
    const f = (x) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
    for (const A of sets) for (const eq of [null, 'CARLOS SIMONELLI']) {
      const a = (await p.query('select vendedor, ccc, round(neto) n, round(kilos) k from consolidado_por_producto($1,$2,$3,$4)', [f(ini), f(fin), eq, A])).rows;
      const b = new Map((await p.query("select vendedor, clientes, round(neto) n, round(kilos) k from concurso_resultado($1,$2,$4,coalesce($3,''))", [f(ini), f(fin), eq, A])).rows.map((r) => [r.vendedor, r]));
      casos++;
      if (a.length !== b.size) { fallas++; console.log('DISTINTA CANTIDAD DE VENDEDORES', f(ini), eq, a.length, b.size); }
      for (const x of a) { const y = b.get(x.vendedor); if (!y || Number(y.clientes) !== x.ccc || y.n !== x.n || y.k !== x.k) { fallas++; console.log('DIF', f(ini), eq, x, y); } }
    }
  }
  await p.end();
  console.log(fallas ? `✗ ${fallas} diferencias en ${casos} casos` : `✓ Concursos == Producto en ${casos} casos`);
  process.exit(fallas ? 1 : 0);
})();
