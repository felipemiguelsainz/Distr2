-- consolidado_por_producto suma la columna `unidades` (para el Excel de Concursos). El resto no cambia.
DROP FUNCTION IF EXISTS concurso_resultado(date, date, text[], text);
DROP FUNCTION IF EXISTS consolidado_por_producto(date, date, text, text[]);

CREATE FUNCTION consolidado_por_producto(
  p_desde DATE, p_hasta DATE, p_equipo TEXT, p_articulos TEXT[] DEFAULT NULL
)
RETURNS TABLE (vendedor TEXT, kilos NUMERIC, neto NUMERIC, ccc INT, unidades NUMERIC)
LANGUAGE sql STABLE AS $$
  WITH filtradas AS (
    SELECT v.vendedor, v.pdv_id, v.rubro, v.kilos, v.neto, v.unidades
    FROM ventas v
    JOIN vendedores vd ON vd.nombre = v.vendedor
    WHERE v.fecha BETWEEN p_desde AND p_hasta
      AND (p_equipo IS NULL OR vd.equipo = p_equipo)
      AND (p_articulos IS NULL OR array_length(p_articulos, 1) IS NULL
           OR v.articulo = ANY(p_articulos))
  ),
  compradores AS (
    SELECT vendedor, COUNT(DISTINCT pdv_id)::INT AS ccc
    FROM filtradas
    WHERE pdv_id IS NOT NULL AND es_compra(kilos, neto)
    GROUP BY vendedor
  )
  SELECT f.vendedor, SUM(f.kilos)::NUMERIC, SUM(f.neto)::NUMERIC, COALESCE(c.ccc, 0)::INT, COALESCE(SUM(f.unidades), 0)::NUMERIC
  FROM filtradas f
  LEFT JOIN compradores c ON c.vendedor = f.vendedor
  GROUP BY f.vendedor, c.ccc
  ORDER BY f.vendedor;
$$;

CREATE FUNCTION concurso_resultado(p_desde date, p_hasta date, p_articulos text[], p_equipo text)
RETURNS TABLE(vendedor text, equipo text, clientes bigint, neto numeric, kilos numeric, unidades numeric)
LANGUAGE sql STABLE AS $$
  SELECT c.vendedor, vd.equipo::text, c.ccc::bigint, c.neto, c.kilos, c.unidades
  FROM consolidado_por_producto(p_desde, p_hasta, NULLIF(p_equipo, ''), p_articulos) c
  JOIN vendedores vd ON vd.nombre = c.vendedor
  ORDER BY c.ccc DESC, c.neto DESC;
$$;
REVOKE ALL ON FUNCTION concurso_resultado(date, date, text[], text) FROM PUBLIC, anon, authenticated;
