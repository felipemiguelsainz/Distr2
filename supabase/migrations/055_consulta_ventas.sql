-- Consulta flexible de ventas para el asistente: agrupa por vendedor/equipo/rubro/marca/articulo/cliente/dia/mes/total,
-- con filtros de rango, rubro, articulos (patrones ILIKE) y vendedores permitidos (NULL = todos).
-- Solo la llama el servidor (service role), despues de aplicar el alcance del usuario.
CREATE OR REPLACE FUNCTION consulta_ventas(
  p_desde date, p_hasta date, p_group text, p_rubro text, p_articulos text[], p_vendedores text[],
  p_orden text DEFAULT 'neto', p_limit int DEFAULT 30)
RETURNS TABLE(clave text, clientes bigint, neto numeric, kilos numeric, unidades numeric)
LANGUAGE sql STABLE AS $$
  WITH x AS (
    SELECT
      CASE p_group
        WHEN 'vendedor' THEN v.vendedor
        WHEN 'equipo'   THEN COALESCE(ve.equipo, '(sin equipo)')
        WHEN 'rubro'    THEN v.rubro
        WHEN 'marca'    THEN v.marca
        WHEN 'articulo' THEN v.articulo
        WHEN 'cliente'  THEN v.pdv_id || ' ' || COALESCE(v.razon_social, '')
        WHEN 'dia'      THEN to_char(v.fecha, 'YYYY-MM-DD')
        WHEN 'mes'      THEN to_char(v.fecha, 'YYYY-MM')
        ELSE 'total' END AS k,
      v.pdv_id, SUM(v.unidades) u, SUM(v.neto) n, SUM(v.kilos) kg
    FROM ventas v LEFT JOIN vendedores ve ON ve.nombre = v.vendedor
    WHERE v.fecha >= p_desde AND v.fecha < p_hasta + 1
      AND (p_rubro IS NULL OR p_rubro = '' OR v.rubro ILIKE '%' || p_rubro || '%')
      AND (p_articulos IS NULL OR v.articulo ILIKE ANY (p_articulos))
      AND (p_vendedores IS NULL OR v.vendedor = ANY (p_vendedores))
    GROUP BY 1, v.pdv_id
  )
  SELECT k, COUNT(*) FILTER (WHERE u > 0), COALESCE(SUM(n),0), COALESCE(SUM(kg),0), COALESCE(SUM(u),0)
  FROM x GROUP BY k
  ORDER BY CASE WHEN p_group IN ('dia','mes') THEN k END ASC,
           CASE p_orden WHEN 'clientes' THEN COUNT(*) FILTER (WHERE u > 0) WHEN 'kilos' THEN SUM(kg) ELSE SUM(n) END DESC NULLS LAST
  LIMIT LEAST(GREATEST(p_limit, 1), 200);
$$;
REVOKE ALL ON FUNCTION consulta_ventas(date, date, text, text, text[], text[], text, int) FROM PUBLIC, anon, authenticated;
