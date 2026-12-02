-- Última compra de una lista de PDVs (mismo criterio que pdvs_ultima_vta, pero
-- con índice por pdv_id: sirve para refrescar las fechas de un insight cacheado).
CREATE OR REPLACE FUNCTION ultimas_compras(p_ids int[])
RETURNS TABLE (pdv_id int, ultima date)
LANGUAGE sql STABLE AS $$
  SELECT v.pdv_id, MAX(v.fecha)::date
  FROM ventas v
  WHERE v.pdv_id = ANY(p_ids) AND (v.kilos > 0 OR v.neto > 0)
  GROUP BY v.pdv_id
$$;
REVOKE EXECUTE ON FUNCTION ultimas_compras(int[]) FROM anon, authenticated;
