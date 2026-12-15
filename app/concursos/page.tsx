import { redirect } from 'next/navigation';
import { AppShell } from '@/components/layout/AppShell';
import { createClient, createServiceClient } from '@/lib/supabase/server';
import { veTodaLaEmpresa } from '@/lib/auth/alcance';
import { fetchCatalogoProductos } from '@/lib/calculations/productos';
import { ConcursosClient } from './ConcursosClient';

export default async function ConcursosPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/login');
  const { data: profile } = await supabase
    .from('profiles').select('rol, vendedor_nombre, equipo, ve_empresa').eq('id', user.id).single();
  if (!profile || profile.rol === 'vendedor') redirect('/');

  // Admin / ve_empresa: todos los equipos. Supervisor: el suyo (la API lo fuerza igual).
  const svc = createServiceClient();
  const todo = veTodaLaEmpresa(profile);
  let equipos: string[] = [];
  if (todo) {
    const { data } = await svc.from('vendedores').select('equipo').eq('activo', true).not('equipo', 'is', null);
    equipos = [...new Set((data ?? []).map((v: { equipo: string }) => v.equipo))].sort();
  }
  const catalogo = await fetchCatalogoProductos();

  return (
    <AppShell>
      <div className="bg-[#f4f4f5] -mx-4 -my-6 lg:-mx-6 lg:-my-8 min-h-full px-4 py-6 lg:px-8 lg:py-8">
        <div className="max-w-5xl mx-auto">
          <ConcursosClient equipos={equipos} todaLaEmpresa={todo} catalogo={catalogo} />
        </div>
      </div>
    </AppShell>
  );
}
