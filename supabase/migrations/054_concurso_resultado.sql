-- Concursos: por vendedor, clientes con compra (unidades netas > 0 en el rango), facturacion y kg
-- de un conjunto de articulos. Solo la llama el servidor (service role) despues de autorizar.
CREATE OR REPLACE FUNCTION concurso_resultado(p_desde date, p_hasta date, p_articulos text[], p_equipo text)
RETURNS TABLE(vendedor text, equipo text, clientes bigint, neto numeric, kilos numeric, unidades numeric)
LANGUAGE sql STABLE AS $$
  WITH x AS (
    SELECT v.vendedor, v.pdv_id, SUM(v.unidades) u, SUM(v.neto) n, SUM(v.kilos) k
    FROM ventas v
    WHERE v.fecha >= p_desde AND v.fecha < p_hasta + 1 AND v.articulo = ANY(p_articulos)
    GROUP BY v.vendedor, v.pdv_id
  )
  SELECT x.vendedor::text, ve.equipo::text, COUNT(*) FILTER (WHERE x.u > 0), COALESCE(SUM(x.n),0), COALESCE(SUM(x.k),0), COALESCE(SUM(x.u),0)
  FROM x LEFT JOIN vendedores ve ON ve.nombre = x.vendedor
  WHERE p_equipo IS NULL OR p_equipo = '' OR ve.equipo = p_equipo
  GROUP BY x.vendedor, ve.equipo
  ORDER BY 3 DESC, 4 DESC;
$$;
REVOKE ALL ON FUNCTION concurso_resultado(date, date, text[], text) FROM PUBLIC, anon, authenticated;
