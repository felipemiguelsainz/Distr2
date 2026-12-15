-- Una sola definicion, para siempre: Concursos no tiene logica propia, DELEGA en consolidado_por_producto,
-- asi que no puede desincronizarse de la pantalla Producto. El asistente usa la misma regla de "compra"
-- (es_compra) que Producto. Si alguien cambia es_compra, cambian las tres a la vez.
CREATE OR REPLACE FUNCTION es_compra(p_kilos numeric, p_neto numeric)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$ SELECT p_kilos > 0 OR p_neto > 0 $$;

CREATE OR REPLACE FUNCTION consolidado_por_producto(
  p_desde DATE, p_hasta DATE, p_equipo TEXT, p_articulos TEXT[] DEFAULT NULL
)
RETURNS TABLE (vendedor TEXT, kilos NUMERIC, neto NUMERIC, ccc INT)
LANGUAGE sql STABLE AS $$
  WITH filtradas AS (
    SELECT v.vendedor, v.pdv_id, v.rubro, v.kilos, v.neto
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
  SELECT f.vendedor, SUM(f.kilos)::NUMERIC, SUM(f.neto)::NUMERIC, COALESCE(c.ccc, 0)::INT
  FROM filtradas f
  LEFT JOIN compradores c ON c.vendedor = f.vendedor
  GROUP BY f.vendedor, c.ccc
  ORDER BY f.vendedor;
$$;

DROP FUNCTION IF EXISTS concurso_resultado(date, date, text[], text);
CREATE FUNCTION concurso_resultado(p_desde date, p_hasta date, p_articulos text[], p_equipo text)
RETURNS TABLE(vendedor text, equipo text, clientes bigint, neto numeric, kilos numeric)
LANGUAGE sql STABLE AS $$
  SELECT c.vendedor, vd.equipo::text, c.ccc::bigint, c.neto, c.kilos
  FROM consolidado_por_producto(p_desde, p_hasta, NULLIF(p_equipo, ''), p_articulos) c
  JOIN vendedores vd ON vd.nombre = c.vendedor
  ORDER BY c.ccc DESC, c.neto DESC;
$$;
REVOKE ALL ON FUNCTION concurso_resultado(date, date, text[], text) FROM PUBLIC, anon, authenticated;

-- consulta_ventas: misma regla de compra (es_compra) en vez de una copia.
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
      COALESCE(bool_or(es_compra(v.kilos, v.neto)), false) compro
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
