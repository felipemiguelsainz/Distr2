// Verifica que resumen_clientes_pdv y resumen_diario no esten atrasados respecto de ventas
// (mes actual y anterior). Si falla: node -e "select recalcular_resumen_clientes_pdv(array['AAAA-MM'])".
//   npm run check:resumen
const { Pool } = require('pg');
const fs = require('fs');
for (const l of fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)) { const m = l.match(/^([A-Z0-9_]+)=(.*)$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2]; }
(async () => {
  const p = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  p.on('error', () => {});
  const hoy = new Date(); let fallas = 0;
  for (let d = 0; d < 2; d++) {
    const ini = new Date(hoy.getFullYear(), hoy.getMonth() - d, 1);
    const y = ini.getFullYear(), m = ini.getMonth() + 1, desde = `${y}-${String(m).padStart(2, '0')}-01`;
    const [a, b, c, e] = await Promise.all([
      p.query("select count(*) n from (select distinct vendedor,pdv_id,rubro from ventas where fecha>=$1::date and fecha<$1::date+interval '1 month' and pdv_id is not null and rubro is not null and vendedor is not null) x", [desde]),
      p.query('select count(*) n from resumen_clientes_pdv where anio=$1 and mes=$2', [y, m]),
      p.query("select round(sum(neto)) n from ventas where fecha>=$1::date and fecha<$1::date+interval '1 month'", [desde]),
      p.query("select round(sum(neto)) n from resumen_diario where fecha>=$1::date and fecha<$1::date+interval '1 month'", [desde]),
    ]);
    const ok1 = a.rows[0].n === b.rows[0].n, ok2 = c.rows[0].n === e.rows[0].n;
    console.log(`${desde.slice(0, 7)}  clientes_pdv ${b.rows[0].n}/${a.rows[0].n} ${ok1 ? '✓' : '✗'} · resumen_diario $${e.rows[0].n}/$${c.rows[0].n} ${ok2 ? '✓' : '✗'}`);
    if (!ok1 || !ok2) fallas++;
  }
  await p.end();
  console.log(fallas ? '✗ resumen atrasado' : '✓ resumenes al dia');
  process.exit(fallas ? 1 : 0);
})();
