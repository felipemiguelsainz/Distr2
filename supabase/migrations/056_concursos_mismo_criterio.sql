-- Concursos y asistente cuentan "clientes con compra" EXACTAMENTE como consolidado_por_producto (mig. 049):
-- una fila de compra (kilos > 0 o neto > 0), PDV distinto, vendedores del maestro. Hay premios de por medio:
-- los numeros de las dos pantallas tienen que ser iguales. `npm run check:concursos` lo verifica.
CREATE OR REPLACE FUNCTION concurso_resultado(p_desde date, p_hasta date, p_articulos text[], p_equipo text)
RETURNS TABLE(vendedor text, equipo text, clientes bigint, neto numeric, kilos numeric, unidades numeric)
LANGUAGE sql STABLE AS $$
  SELECT v.vendedor::text, vd.equipo::text,
         COUNT(DISTINCT v.pdv_id) FILTER (WHERE v.pdv_id IS NOT NULL AND (v.kilos > 0 OR v.neto > 0)),
         COALESCE(SUM(v.neto),0), COALESCE(SUM(v.kilos),0), COALESCE(SUM(v.unidades),0)
  FROM ventas v JOIN vendedores vd ON vd.nombre = v.vendedor
  WHERE v.fecha BETWEEN p_desde AND p_hasta
    AND (p_equipo IS NULL OR p_equipo = '' OR vd.equipo = p_equipo)
    AND (p_articulos IS NULL OR array_length(p_articulos, 1) IS NULL OR v.articulo = ANY(p_articulos))
  GROUP BY v.vendedor, vd.equipo
  ORDER BY 3 DESC, 4 DESC;
$$;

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
      v.pdv_id, SUM(v.neto) n, SUM(v.kilos) kg, SUM(v.unidades) u,
      COALESCE(bool_or(v.kilos > 0 OR v.neto > 0), false) compro
    FROM ventas v LEFT JOIN vendedores ve ON ve.nombre = v.vendedor
    WHERE v.fecha >= p_desde AND v.fecha < p_hasta + 1
      AND (p_rubro IS NULL OR p_rubro = '' OR v.rubro ILIKE '%' || p_rubro || '%')
      AND (p_articulos IS NULL OR v.articulo ILIKE ANY (p_articulos))
      AND (p_vendedores IS NULL OR v.vendedor = ANY (p_vendedores))
    GROUP BY 1, v.pdv_id
  )
  SELECT k, COUNT(*) FILTER (WHERE compro AND pdv_id IS NOT NULL), COALESCE(SUM(n),0), COALESCE(SUM(kg),0), COALESCE(SUM(u),0)
  FROM x GROUP BY k
  ORDER BY CASE WHEN p_group IN ('dia','mes') THEN k END ASC,
           CASE p_orden WHEN 'clientes' THEN COUNT(*) FILTER (WHERE compro AND pdv_id IS NOT NULL) WHEN 'kilos' THEN SUM(kg) ELSE SUM(n) END DESC NULLS LAST
  LIMIT LEAST(GREATEST(p_limit, 1), 200);
$$;
