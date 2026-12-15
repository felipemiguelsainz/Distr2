import { NextRequest, NextResponse } from 'next/server';
import { createClient, createServiceClient } from '@/lib/supabase/server';
import { veTodaLaEmpresa } from '@/lib/auth/alcance';

export const maxDuration = 60;

// Resultado de un concurso: por vendedor, clientes con compra / facturación / kg de los
// artículos elegidos en un rango. Admin y ve_empresa: cualquier equipo; supervisor: el suyo.
export async function POST(req: NextRequest) {
  try {
    const auth = await createClient();
    const { data: { user } } = await auth.auth.getUser();
    if (!user) return NextResponse.json({ error: 'No autorizado.' }, { status: 401 });
    const { data: p } = await auth.from('profiles').select('rol, vendedor_nombre, equipo, ve_empresa').eq('id', user.id).single();
    if (!p || p.rol === 'vendedor') return NextResponse.json({ error: 'Prohibido.' }, { status: 403 });

    const b = await req.json() as { desde: string; hasta: string; articulos: string[]; equipo: string; detalle?: boolean };
    const fecha = /^\d{4}-\d{2}-\d{2}$/;
    if (!fecha.test(b.desde) || !fecha.test(b.hasta) || !Array.isArray(b.articulos) || b.articulos.length === 0 || b.articulos.length > 200) {
      return NextResponse.json({ error: 'Parámetros inválidos.' }, { status: 400 });
    }

    const svc = createServiceClient();
    let equipo = b.equipo ?? '';
    if (!veTodaLaEmpresa(p)) {
      equipo = p.equipo ?? '';
      if (!equipo && p.vendedor_nombre) {
        const { data: me } = await svc.from('vendedores').select('equipo').eq('nombre', p.vendedor_nombre).single();
        equipo = me?.equipo ?? '';
      }
      if (!equipo) return NextResponse.json({ error: 'Sin equipo asignado.' }, { status: 403 });
    }

    const { data, error } = await svc.rpc('concurso_resultado', { p_desde: b.desde, p_hasta: b.hasta, p_articulos: b.articulos, p_equipo: equipo });
    if (error) throw error;
    // Detalle por artículo (para el Excel): mismo cálculo, un artículo por vez.
    let detalle: { articulo: string; filas: unknown[] }[] | undefined;
    if (b.detalle && b.articulos.length <= 30) {
      detalle = await Promise.all(b.articulos.map(async (articulo) => {
        const r = await svc.rpc('concurso_resultado', { p_desde: b.desde, p_hasta: b.hasta, p_articulos: [articulo], p_equipo: equipo });
        if (r.error) throw r.error;
        return { articulo, filas: r.data as unknown[] };
      }));
    }
    return NextResponse.json({ filas: data, detalle });
  } catch (e) {
    console.error('[concursos]', e);
    return NextResponse.json({ error: 'Error interno del servidor.' }, { status: 500 });
  }
}
